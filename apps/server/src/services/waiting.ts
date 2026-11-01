import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { approvals, caseTaskLinks, rules, taskApprovals, taskBlockers, tasks, teams, type Database } from "@hindsight-os/db";
import type { ApprovalStatus, Case, WaitingApprovalStep, WaitingGroup, WaitingQuestion, WaitingQueue, WaitingRule } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { NotFoundError } from "../errors";
import { listAgents } from "../repos/agents";
import { listFunctions } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { functionOfTask } from "../repos/function-of-task";
import { listPendingInteractions } from "../repos/interactions";
import type { PipelineService } from "./pipelines";

export interface WaitingServiceDeps {
  db: Database;
  /** The work items themselves. A work item is a case, so the case service answers what is owed. */
  pipelines: Pick<PipelineService, "listCases">;
}

/**
 * Waiting on a person.
 *
 * One read of one question: what does a person owe. A work item owes a person when it carries an ask. So the
 * queue is the open work items whose `asks` is set, and those an act waits on at a rule, grouped by the function
 * that owns them. Beside them sit the questions the team asks: a pending interaction, or a task an agent stopped
 * on. Each one is grouped under the function its task works for. Beside those sit the rules an agent proposed.
 *
 * This does not replace `services/inbox.ts`, which computes a similar list from six sources. P5 looked at the
 * two and kept both. The inbox answers what needs the operator across the whole company, including four
 * sources no stop can answer: a spent budget, a comment held under review, a credential, and an account to
 * connect. This answers which work items and questions a person owes, under which function.
 */
export function createWaitingService(deps: WaitingServiceDeps) {
  const { db } = deps;

  /**
   * The approval chain of a set of work items, oldest first.
   *
   * A work item's approvals hang off the tasks doing its work. `case_task_links` names the tasks and
   * `task_approvals` names their approvals. One query covers the whole queue, because a queue of thirteen
   * must not be thirteen round trips.
   *
   * Governance is out of scope for P2, so a chain holds what the work has actually been sent for. A function
   * with no approval rule yet has an empty chain. The screen says so rather than inventing a step.
   */
  async function chains(companyId: string, caseIds: string[]): Promise<Map<string, WaitingApprovalStep[]>> {
    const byCase = new Map<string, WaitingApprovalStep[]>();
    if (caseIds.length === 0) return byCase;
    const viaTasks = await db
      .select({ caseId: caseTaskLinks.caseId, approval: approvals })
      .from(caseTaskLinks)
      .innerJoin(taskApprovals, eq(taskApprovals.taskId, caseTaskLinks.taskId))
      .innerJoin(approvals, eq(approvals.id, taskApprovals.approvalId))
      .where(and(eq(approvals.companyId, companyId), inArray(caseTaskLinks.caseId, caseIds)));
    // A rule's approval names its work item in its effect. A work item an agent filed has no task, so this is
    // the only path from that approval to it.
    const viaEffect = (
      await db
        .select({ approval: approvals })
        .from(approvals)
        .where(and(eq(approvals.companyId, companyId), inArray(sql<string>`${approvals.effect}->>'caseId'`, caseIds)))
    ).map((row) => ({ caseId: row.approval.effect?.kind === "publish_deliverable" ? row.approval.effect.caseId : "", approval: row.approval }));
    const rows = [...viaTasks, ...viaEffect].sort((a, b) => a.approval.createdAt.getTime() - b.approval.createdAt.getTime() || a.approval.id.localeCompare(b.approval.id));
    for (const row of rows) {
      const step: WaitingApprovalStep = {
        approvalId: row.approval.id,
        title: row.approval.title,
        status: row.approval.status as ApprovalStatus,
        decidedBy: toActor(row.approval.decidedByKind, row.approval.decidedById),
        decidedAt: row.approval.decidedAt?.toISOString() ?? null,
        createdAt: row.approval.createdAt.toISOString(),
      };
      const held = byCase.get(row.caseId) ?? [];
      // One approval can cover two of a work item's tasks, and the chain names each step once.
      if (!held.some((other) => other.approvalId === step.approvalId)) held.push(step);
      byCase.set(row.caseId, held);
    }
    return byCase;
  }

  /**
   * The work items an act waits on: each pending approval a stop opened names its work item in its effect.
   *
   * An approval sent back for a change waits on the agent, so it holds nothing here. The stop still reuses it.
   */
  async function heldAtAStop(companyId: string): Promise<Set<string>> {
    const rows = await db
      .select({ caseId: sql<string | null>`${approvals.effect}->>'caseId'` })
      .from(approvals)
      .where(and(eq(approvals.companyId, companyId), eq(approvals.status, "pending")));
    return new Set(rows.flatMap((row) => (row.caseId ? [row.caseId] : [])));
  }

  /**
   * What the team asks the person, by function.
   *
   * Pending interactions and tasks stopped by their agent, oldest first. A task reaches its function through
   * `functionOfTask`. A task under no function lands in the null group with the loose work items.
   */
  async function questions(companyId: string): Promise<Map<string | null, WaitingQuestion[]>> {
    const byFunction = new Map<string | null, WaitingQuestion[]>();
    const agentName = new Map((await listAgents(db, companyId)).map((agent) => [agent.id, agent.name]));
    const nameOf = (agentId: string | null) => (agentId ? (agentName.get(agentId) ?? null) : null);
    const push = async (question: Omit<WaitingQuestion, "caseId">) => {
      const fn = await functionOfTask(db, companyId, question.taskId);
      const key = fn?.functionId ?? null;
      const list = byFunction.get(key) ?? [];
      // Task 3.9: a task names no case. Task 3.17 drops the field from the waiting page.
      list.push({ ...question, caseId: null });
      byFunction.set(key, list);
    };
    for (const row of await listPendingInteractions(db, companyId)) {
      const [task] = await db.select({ identifier: tasks.identifier, title: tasks.title }).from(tasks).where(eq(tasks.id, row.taskId)).limit(1);
      // A deleted task cascades to its interactions, so no pending row is without its task. The guard narrows the type.
      if (!task) continue;
      await push({
        id: row.id,
        kind: row.kind,
        title: row.title,
        taskId: row.taskId,
        taskIdentifier: task.identifier,
        taskTitle: task.title,
        agentId: row.requestedByAgentId,
        agentName: nameOf(row.requestedByAgentId),
        since: row.createdAt.toISOString(),
      });
    }
    const stopped = await db
      .select({ task: tasks, blocker: taskBlockers })
      .from(taskBlockers)
      .innerJoin(tasks, eq(tasks.id, taskBlockers.taskId))
      .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.cause, "agent_blocked"), isNull(taskBlockers.resolvedAt)))
      .orderBy(asc(taskBlockers.since), asc(taskBlockers.id));
    for (const { task, blocker } of stopped) {
      const detail = blocker.params.detail;
      const agentId = task.assigneeKind === "agent" ? task.assigneeId : null;
      await push({
        id: task.id,
        kind: "blocked",
        title: typeof detail === "string" && detail.length > 0 ? detail : task.title,
        taskId: task.id,
        taskIdentifier: task.identifier,
        taskTitle: task.title,
        agentId,
        agentName: nameOf(agentId),
        since: blocker.since.toISOString(),
      });
    }
    // An approval an agent asked for on a task. A rule's publish approval is left out: its work item is listed
    // above, with the approval as its chain. A tool call's approval is the tool layer's.
    const asked = await db
      .select({ approval: approvals, task: tasks })
      .from(approvals)
      .innerJoin(taskApprovals, eq(taskApprovals.approvalId, approvals.id))
      .innerJoin(tasks, eq(tasks.id, taskApprovals.taskId))
      .where(and(eq(approvals.companyId, companyId), eq(approvals.status, "pending"), isNull(approvals.effect), ne(approvals.kind, "tool_action")))
      .orderBy(asc(approvals.createdAt), asc(approvals.id));
    const seen = new Set<string>();
    for (const { approval, task } of asked) {
      if (seen.has(approval.id)) continue;
      seen.add(approval.id);
      const agentId = approval.requestedByKind === "agent" ? approval.requestedById : null;
      await push({
        id: approval.id,
        kind: "approval",
        title: approval.title,
        taskId: task.id,
        taskIdentifier: task.identifier,
        taskTitle: task.title,
        agentId,
        agentName: nameOf(agentId),
        since: approval.createdAt.toISOString(),
      });
    }
    // Oldest first within each function, whichever source a question came from.
    for (const list of byFunction.values()) list.sort((a, b) => a.since.localeCompare(b.since));
    return byFunction;
  }

  /**
   * The rules agents proposed, by function, oldest first.
   *
   * Task 2.5: a proposal is a rule only when the person accepts it. Until then the person owes a decision. The
   * current row of a proposal has status `proposed`. An accept or a drop retires that row, so it leaves the list.
   */
  async function proposedRules(companyId: string, functions: Array<{ id: string; teamId: string | null }>): Promise<Map<string | null, WaitingRule[]>> {
    const byFunction = new Map<string | null, WaitingRule[]>();
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), eq(rules.status, "proposed"), isNull(rules.retiredAt)))
      .orderBy(asc(rules.createdAt), asc(rules.id));
    if (rows.length === 0) return byFunction;
    const agentName = new Map((await listAgents(db, companyId)).map((agent) => [agent.id, agent.name]));
    const teamSlug = new Map((await db.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.companyId, companyId))).map((team) => [team.id, team.slug]));
    const teamOf = new Map(functions.map((fn) => [fn.id, fn.teamId]));
    for (const row of rows) {
      const agentId = row.createdByKind === "agent" ? row.createdById : null;
      const teamId = row.businessFunctionId ? (teamOf.get(row.businessFunctionId) ?? null) : null;
      const key = row.businessFunctionId ?? null;
      const list = byFunction.get(key) ?? [];
      list.push({
        id: row.id,
        kind: "rule",
        text: row.text,
        reason: row.reason,
        agentId,
        agentName: agentId ? (agentName.get(agentId) ?? null) : null,
        teamSlug: teamId ? (teamSlug.get(teamId) ?? null) : null,
        since: row.createdAt.toISOString(),
      });
      byFunction.set(key, list);
    }
    return byFunction;
  }

  return {
    /**
     * Every work item a person owes, grouped by business function.
     *
     * The groups follow the function order, which is by name. So the queue reads the same way as the rail.
     *
     * Work items under no function come last, in one group of their own. They are real work somebody owes, and
     * dropping them would make the queue disagree with the count beside it.
     *
     * P4.3: the items of each group come back longest wait first, read from `waiting_since`. A work item
     * nothing outside the company holds has no time, so it comes after every item that has one.
     */
    async list(companyId: string): Promise<WaitingQueue> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const asking = await deps.pipelines.listCases(companyId, { status: "open", owed: true, sort: "waiting" });
      // A work item also owes a person while an act on it waits at a stop. It asks nothing itself: the approval
      // is the ask. Without this the publish of an agent's deliverable reached no screen.
      const held = await heldAtAStop(companyId);
      const owed =
        held.size === 0
          ? asking
          : [...asking, ...(await deps.pipelines.listCases(companyId, { status: "open", sort: "waiting" })).filter((row) => held.has(row.id) && !asking.some((other) => other.id === row.id))];
      const chain = await chains(
        companyId,
        owed.map((item) => item.id),
      );
      const itemsOf = (rows: Case[]) => rows.map((row) => ({ case: row, chain: chain.get(row.id) ?? [] }));
      const asked = await questions(companyId);
      const functions = await listFunctions(db, companyId);
      const proposed = await proposedRules(companyId, functions);
      const groups: WaitingGroup[] = [];
      for (const row of functions) {
        const mine = owed.filter((item) => item.businessFunctionId === row.id);
        const askedHere = asked.get(row.id) ?? [];
        const rulesHere = proposed.get(row.id) ?? [];
        if (mine.length === 0 && askedHere.length === 0 && rulesHere.length === 0) continue;
        groups.push({
          businessFunctionId: row.id,
          businessFunctionName: row.name,
          businessFunctionSlug: row.slug,
          businessFunctionStatus: row.status,
          teamId: row.teamId,
          items: itemsOf(mine),
          questions: askedHere,
          rules: rulesHere,
        });
      }
      const loose = owed.filter((item) => item.businessFunctionId === null);
      const askedLoose = asked.get(null) ?? [];
      const rulesLoose = proposed.get(null) ?? [];
      if (loose.length > 0 || askedLoose.length > 0 || rulesLoose.length > 0) {
        groups.push({ businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, teamId: null, items: itemsOf(loose), questions: askedLoose, rules: rulesLoose });
      }
      return { groups };
    },
  };
}

export type WaitingService = ReturnType<typeof createWaitingService>;
