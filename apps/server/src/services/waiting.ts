import { and, asc, eq, gte, inArray, isNull } from "drizzle-orm";
import { rules, tasks, teams, type Database } from "@hindsightai/db";
import { ApprovePayload, heldRequestFacts, interactionHoldsTask, isOptionalInteraction, type InteractionKind, type WaitingGroup, type WaitingQuestion, type WaitingQueue, type WaitingReads, type WaitingRule, type WaitingSignIn } from "@hindsightai/shared";
import { NotFoundError } from "../errors";
import { listPendingAccessRequests } from "../repos/access-requests";
import { listAgents } from "../repos/agents";
import { listFunctions } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { listChangeRequestedTaskIds, listPendingInteractions } from "../repos/interactions";
import { offerCountsOf, withLiveOffers, withOffer } from "./rule-holds";

export interface WaitingServiceDeps {
  db: Database;
}

/**
 * Waiting on you.
 *
 * Task 3.15: one read of one question. What does a person owe? A pending request on a task. An `approve` request
 * asks the person to approve, and every other kind asks them to answer. Setup requests are requests too. Each one
 * is grouped under the function its task works for. Beside them sit the rules an agent proposed.
 *
 * Part 1: an optional request is not here. A recommended tool or an ask that does not block is not owed.
 *
 * A task an agent blocked without `needsPerson` is not here. The organization clears it, not the person.
 *
 * A pending sign-in is here too. On 2026-11-18 a Producer asked for a sign-in to its channel and waited for it. The
 * ask was only on the Connectors page, so this list said "Nothing waits on you" and the team slept.
 *
 * This does not replace `services/inbox.ts`, which also counts a spent budget, a held comment and a credential.
 */
/**
 * What a person must see before they decide an `approve` request.
 *
 * `reads` names the thing to read, and `documentId` names the document when there is one. `readFirst` keeps the
 * request out of "Approve all". A plan and a hire start a team's spending. A preview needs the person to open the
 * finished page. Nobody approves an unreadable payload in bulk.
 */
export function readingOfRequest(kind: InteractionKind, rawPayload: unknown): { readFirst: boolean; reads: WaitingReads | null; documentId: string | null } {
  const none = { readFirst: false, reads: null, documentId: null };
  if (kind !== "approve") return none;
  const parsed = ApprovePayload.safeParse(rawPayload);
  if (!parsed.success) return { readFirst: true, reads: null, documentId: null };
  const { effect, subject, detail, revisionId } = parsed.data;
  if (parsed.data.reviewedDocument) return { readFirst: true, reads: "document", documentId: parsed.data.reviewedDocument.documentId };
  if (effect?.kind === "accept_plan") return { readFirst: true, reads: "plan", documentId: effect.documentId };
  if (effect?.kind === "set_goal" || effect?.kind === "decide_goal") return { ...none, reads: "goal" };
  if (effect?.kind === "hire_agent") return { readFirst: true, reads: "hire", documentId: null };
  if (effect?.kind === "send_out" || (effect?.kind === "complete_task" && revisionId)) {
    return { ...none, readFirst: !!revisionId, reads: "deliverable" };
  }
  if (subject?.kind === "document" && subject.documentId && effect?.kind !== "run_tool_call") return { ...none, reads: "document", documentId: subject.documentId };
  if ((subject && subject.kind !== "unrenderable") || detail?.trim()) return { ...none, reads: "action" };
  return none;
}

export function createWaitingService(deps: WaitingServiceDeps) {
  const { db } = deps;

  /** Every pending request, by the function of its task, oldest first. */
  async function requests(companyId: string, now: Date): Promise<Map<string | null, WaitingQuestion[]>> {
    const byFunction = new Map<string | null, WaitingQuestion[]>();
    const pending = (await listPendingInteractions(db, companyId)).filter((row) => !isOptionalInteraction(row.payload));
    if (pending.length === 0) return byFunction;
    const agentName = new Map((await listAgents(db, companyId)).map((agent) => [agent.id, agent.name]));
    // One read for every task the queue names. A queue of thirteen must not be thirteen round trips.
    const taskIds = [...new Set(pending.map((row) => row.taskId))];
    const taskRows = await db
      .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, businessFunctionId: tasks.businessFunctionId })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds)));
    const taskOf = new Map(taskRows.map((row) => [row.id, row]));
    for (const row of pending) {
      const task = taskOf.get(row.taskId);
      // A deleted task cascades to its requests, so no pending row is without its task. The guard narrows the type.
      if (!task) continue;
      const key = task.businessFunctionId ?? null;
      const list = byFunction.get(key) ?? [];
      list.push({
        id: row.id,
        kind: row.kind,
        verb: row.kind === "approve" ? "approve" : "answer",
        ...readingOfRequest(row.kind, row.payload),
        ...(typeof row.payload.requestAttemptId === "string" && { requestAttemptId: row.payload.requestAttemptId }),
        title: row.title,
        held: row.kind === "approve" ? heldRequestFacts(row.payload) : null,
        taskId: task.id,
        taskIdentifier: task.identifier,
        taskTitle: task.title,
        businessFunctionId: task.businessFunctionId,
        agentId: row.requestedByAgentId,
        agentName: row.requestedByAgentId ? (agentName.get(row.requestedByAgentId) ?? null) : null,
        since: row.pendingSince.toISOString(),
        ageSeconds: Math.max(0, Math.floor((now.getTime() - row.pendingSince.getTime()) / 1000)),
      });
      byFunction.set(key, list);
    }
    for (const list of byFunction.values()) list.sort((a, b) => a.since.localeCompare(b.since));
    return byFunction;
  }

  /**
   * Every pending sign-in, by function, oldest first.
   *
   * An ask on a task reads under the task's function. An agent's ask has no task, so it reads under the first
   * function of the agent's team. A task whose own request still waits shows that request, and the ask is part of
   * it. A person's own ask on a done connect task is not here: the tool is connected already.
   */
  async function signIns(companyId: string, functions: Array<{ id: string; teamId: string | null }>): Promise<Map<string | null, WaitingSignIn[]>> {
    const byFunction = new Map<string | null, WaitingSignIn[]>();
    const asks = (await listPendingAccessRequests(db, companyId)).filter((row) => !row.handoff?.ready);
    if (asks.length === 0) return byFunction;
    const pending = await listPendingInteractions(db, companyId);
    // A question that does not stop its task does not hold it, so it hides no sign-in.
    const covered = new Set(pending.filter((row) => interactionHoldsTask(row.payload)).map((row) => row.taskId));
    const taskIds = [...new Set(asks.flatMap((ask) => (ask.taskId ? [ask.taskId] : [])))];
    const taskRows = taskIds.length === 0 ? [] : await db.select({ id: tasks.id, businessFunctionId: tasks.businessFunctionId, status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds)));
    const functionOfTask = new Map(taskRows.map((row) => [row.id, row.businessFunctionId]));
    const doneTasks = new Set(taskRows.filter((row) => row.status === "done").map((row) => row.id));
    const agentRows = await listAgents(db, companyId);
    const agentOf = new Map(agentRows.map((agent) => [agent.id, agent]));
    const firstOfTeam = new Map<string, string>();
    for (const fn of functions) if (fn.teamId && !firstOfTeam.has(fn.teamId)) firstOfTeam.set(fn.teamId, fn.id);
    for (const ask of asks) {
      if (ask.taskId && covered.has(ask.taskId)) continue;
      // A person who opened another way on a connect task that is done connected the tool already. The team waits on nothing.
      if (ask.taskId && doneTasks.has(ask.taskId) && ask.requestedByKind === "user") continue;
      const agent = ask.requestedByKind === "agent" && ask.requestedById ? (agentOf.get(ask.requestedById) ?? null) : null;
      const key = ask.taskId ? (functionOfTask.get(ask.taskId) ?? null) : agent?.teamId ? (firstOfTeam.get(agent.teamId) ?? null) : null;
      const list = byFunction.get(key) ?? [];
      list.push({ id: ask.id, kind: "sign_in", account: ask.shownAs ?? ask.account, purpose: ask.purpose, seenInBrowser: ask.seenInBrowser, agentId: agent?.id ?? null, agentName: agent?.name ?? null, since: ask.createdAt.toISOString() });
      byFunction.set(key, list);
    }
    for (const list of byFunction.values()) list.sort((a, b) => a.since.localeCompare(b.since));
    return byFunction;
  }

  /**
   * The rules agents proposed, then the rules in force that offer to stop asking, by function, oldest first.
   *
   * Task 2.5: a proposal is a rule only when the person accepts it. Until then the person owes a decision. The
   * current row of a proposal has status `proposed`. An accept or a drop retires that row, so it leaves the list.
   */
  async function proposedRules(companyId: string, functions: Array<{ id: string; teamId: string | null }>): Promise<Map<string | null, WaitingRule[]>> {
    const byFunction = new Map<string | null, WaitingRule[]>();
    const proposals = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), eq(rules.status, "proposed"), isNull(rules.retiredAt)))
      .orderBy(asc(rules.createdAt), asc(rules.id));
    // Part E3: a hold with a run of clean approvals can offer to stop asking. The offers decide whether it waits.
    // Task B1: the SQL keeps each hold at or above the lowest count of any function or the organization.
    // Then `withOffer` checks each rule against the count of its own function.
    const counts = await offerCountsOf(db, companyId);
    const trusted = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), eq(rules.status, "active"), eq(rules.effect, "hold"), isNull(rules.retiredAt), gte(rules.cleanInARow, counts.lowest)))
      .orderBy(asc(rules.createdAt), asc(rules.id));
    const offered = (await withLiveOffers(db, companyId, trusted.map((row) => withOffer(row, counts)))).filter((rule) => rule.offers.length > 0);
    const offersOf = new Map(offered.map((rule) => [rule.id, rule.offers]));
    const rows = [...proposals, ...trusted.filter((row) => offersOf.has(row.id))];
    if (rows.length === 0) return byFunction;
    const agentName = new Map((await listAgents(db, companyId)).map((agent) => [agent.id, agent.name]));
    const teamSlug = new Map((await db.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.companyId, companyId))).map((team) => [team.id, team.slug]));
    const teamOf = new Map(functions.map((fn) => [fn.id, fn.teamId]));
    for (const row of rows) {
      const offers = offersOf.get(row.id) ?? null;
      const agentId = offers === null && row.createdByKind === "agent" ? row.createdById : null;
      const teamId = row.businessFunctionId ? (teamOf.get(row.businessFunctionId) ?? null) : null;
      const key = row.businessFunctionId ?? null;
      const list = byFunction.get(key) ?? [];
      list.push({
        id: row.id,
        kind: "rule",
        text: row.text,
        reason: offers === null ? row.reason : null,
        agentId,
        agentName: agentId ? (agentName.get(agentId) ?? null) : null,
        businessFunctionId: row.businessFunctionId,
        teamSlug: teamId ? (teamSlug.get(teamId) ?? null) : null,
        cleanInARow: row.cleanInARow,
        offers: offers ?? [],
        // An offer waits from the last approval that counted.
        since: (offers === null ? row.createdAt : row.updatedAt).toISOString(),
      });
      byFunction.set(key, list);
    }
    return byFunction;
  }

  return {
    /**
     * Every pending request, grouped by business function.
     *
     * The groups follow the function order, which is by name. So the queue reads the same way as the rail.
     * Requests on tasks under no function come last, in one group of their own.
     */
    async list(companyId: string, now: Date = new Date()): Promise<WaitingQueue> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
      const asked = await requests(companyId, now);
      const functions = await listFunctions(db, companyId);
      const proposed = await proposedRules(companyId, functions);
      const signedIn = await signIns(companyId, functions);
      const groups: WaitingGroup[] = [];
      for (const row of functions) {
        const askedHere = asked.get(row.id) ?? [];
        const rulesHere = proposed.get(row.id) ?? [];
        const signInsHere = signedIn.get(row.id) ?? [];
        if (askedHere.length === 0 && rulesHere.length === 0 && signInsHere.length === 0) continue;
        groups.push({
          businessFunctionId: row.id,
          businessFunctionName: row.name,
          businessFunctionSlug: row.slug,
          businessFunctionStatus: row.status,
          teamId: row.teamId,
          questions: askedHere,
          rules: rulesHere,
          signIns: signInsHere,
        });
      }
      const askedLoose = asked.get(null) ?? [];
      const rulesLoose = proposed.get(null) ?? [];
      const signInsLoose = signedIn.get(null) ?? [];
      if (askedLoose.length > 0 || rulesLoose.length > 0 || signInsLoose.length > 0) {
        groups.push({ businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, teamId: null, questions: askedLoose, rules: rulesLoose, signIns: signInsLoose });
      }
      return { groups, changeRequestedTaskIds: await listChangeRequestedTaskIds(db, companyId) };
    },
  };
}

export type WaitingService = ReturnType<typeof createWaitingService>;
