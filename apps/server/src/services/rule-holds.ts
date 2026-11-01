import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { approvals, caseEvents, caseTaskLinks, cases, deliverableTypes, newId, taskInteractions, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type Approval, type ApprovalEffect, type HoldDecision, type Rule, type RuleSetting, type ToolRiskLevel } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/rules";
import { scopeOfCall, type CallScope } from "../repos/function-of-task";
import { findTaskOfRun, type TaskRow } from "../repos/tasks";
import type { ApprovalService } from "./approvals";
import { findOpenApproveForTaskEffect, listOverdueRuleRequests } from "../repos/interactions";
import type { HireHoldSeam } from "./agents";
import type { InteractionService } from "./interactions";

export interface RuleHoldServiceDeps {
  db: Database;
  log: Logger;
  /**
   * Where a held act goes: an approval that carries the act, for a person to decide.
   * The sweep also approves and comments through it when nobody answered in time.
   */
  approvals: Pick<ApprovalService, "createWithin" | "reopenWithin" | "approveIfStillPending" | "comment">;
  /**
   * Part 3, Task 3.14: a held deliverable task waits on an `approve` request. The sweep approves through it too.
   * The case hold above keeps the approval until Task 3.19 drops cases.
   */
  requests: Pick<InteractionService, "requestApprovalWithin" | "reopenWithin" | "approveIfStillPending">;
}

/**
 * How many approvals with no change in a row earn the offer to hold a sample.
 *
 * 20 is near the live channel's record of 23 approvals with no change. So the first offer arrives at about the
 * point the channel had already reached by hand.
 */
export const CLEAN_APPROVALS_BEFORE_AN_OFFER_20 = 20;

/**
 * How long the product waits after a person declines the offer, before it offers again.
 *
 * The count keeps climbing in those 30 days, so the next offer rests on a stronger record.
 */
export const QUIET_DAYS_AFTER_AN_OFFER_30 = 30;

/** The sample the offer names: one deliverable in 5 waits for the person. */
export const OFFERED_SAMPLE_ONE_IN_5 = 5;

const A_DAY_IN_MS = 24 * 60 * 60 * 1000;
const AN_HOUR_IN_MS = 60 * 60 * 1000;

/** How many overdue approvals one sweep reads. The next sweep, a minute later, takes the rest. */
const SWEEP_BATCH_200 = 200;

/**
 * The setting the product offers to change this rule to, or null when it offers nothing.
 *
 * Only a current, active rule that holds every deliverable gets an offer. The count has to reach the threshold,
 * and the product has to be out of the quiet period that a decline starts. The offer is the same setting with a
 * sample of one in 5.
 *
 * This answers what to offer. It never writes anything. A person changes the rule, and nothing else does.
 */
export function offerFor(rule: repo.RuleRecord, now: Date = new Date()): RuleSetting | null {
  if (rule.act !== "send_out_deliverable" || rule.status !== "active" || rule.retiredAt !== null) return null;
  if (rule.setting?.sampleOneIn !== undefined) return null;
  if (rule.cleanInARow < CLEAN_APPROVALS_BEFORE_AN_OFFER_20) return null;
  if (rule.lastOfferedAt !== null && now.getTime() - Date.parse(rule.lastOfferedAt) < QUIET_DAYS_AFTER_AN_OFFER_30 * A_DAY_IN_MS) return null;
  return { ...(rule.setting ?? {}), sampleOneIn: OFFERED_SAMPLE_ONE_IN_5 };
}

/** A deliverable task held at done: the sentence the agent reads, the rule, and the request the person decides. */
export interface TaskHold {
  refusal: string;
  ruleId: string;
  requestId: string;
}

/** The rule that holds one tool call, as the approval and the agent read it. */
export interface ToolCallHold {
  ruleId: string;
  act: "delete_outside" | "new_kind_of_act";
  text: string;
  /** The one function, when the server knows it. */
  businessFunctionId: string | null;
  /** The key the "done once" record is filed under. See `CallScope`. */
  scopeKey: string;
}

/**
 * Which rule holds this tool call, or null when no rule holds it.
 *
 * A read tool is never held. Guardrail 3 (`delete_outside`) holds every call of a destructive tool. It never earns
 * trust, so an earlier approval does not let the next call through.
 *
 * Guardrail 6 (`new_kind_of_act`) holds the first write call of each tool for a team. A destructive tool is a write
 * too. The team has done the act once when a person approved a guardrail 6 hold of this tool under the same scope
 * key. The approved request is the record. An approved call that fails upstream later still counts as done once: the person
 * said yes to the kind of act. A person who wrote an explicit allow or earned trust for the tool has already said
 * yes, so guardrail 6 does not ask again.
 *
 * A scope with more than one function holds the call when any of its functions holds it.
 *
 * The record query has no expression index on `payload->'call'->>'catalogEntryId'`. The index on organization and
 * status already narrows the rows to one organization's answered requests. Add the expression index when that
 * count grows large.
 */
export async function holdsToolCall(
  db: Executor,
  input: { companyId: string; scope: CallScope; tool: { catalogEntryId: string; riskLevel: ToolRiskLevel }; personAllowed: boolean },
): Promise<ToolCallHold | null> {
  const { companyId, scope, tool } = input;
  if (tool.riskLevel === "read") return null;
  const holdOf = (row: repo.RuleRow, act: ToolCallHold["act"]): ToolCallHold => ({ ruleId: row.id, act, text: row.text, businessFunctionId: scope.businessFunctionId, scopeKey: scope.key });
  if (tool.riskLevel === "destructive") {
    const [deleting] = await repo.listHoldingRules(db, companyId, scope.functionIds, "delete_outside");
    if (deleting) return holdOf(deleting, "delete_outside");
  }
  if (input.personAllowed) return null;
  const [newKind] = await repo.listHoldingRules(db, companyId, scope.functionIds, "new_kind_of_act");
  if (!newKind) return null;
  // Task 3.16: the record is an approved `approve` request of a held call, in the request store.
  const [done] = await db
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.status, "accepted"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'run_tool_call'`,
        sql`${taskInteractions.payload}->'call'->>'ruleAct' = 'new_kind_of_act'`,
        sql`${taskInteractions.payload}->'call'->>'catalogEntryId' = ${tool.catalogEntryId}`,
        sql`${taskInteractions.payload}->'call'->>'scopeKey' = ${scope.key}`,
      ),
    )
    .limit(1);
  return done ? null : holdOf(newKind, "new_kind_of_act");
}

/** The rule that holds a hire, as the request and the hiring agent read it. */
export interface HireHold {
  ruleId: string;
  text: string;
  /** The one function, when the server knows it. */
  businessFunctionId: string | null;
}

/**
 * Task 3.16: which rule holds a hire by this agent, or null when none does.
 *
 * Agents may hire unless a rule forbids it. Only a rule from the person holds `hire_agent`; no guardrail does. The
 * scope is the hiring agent's, read the way a tool call's is: its task's function, then its team's functions.
 */
export async function holdsHire(db: Executor, input: { companyId: string; agentId: string; taskId: string | null }): Promise<HireHold | null> {
  const scope = await scopeOfCall(db, input.companyId, { agentId: input.agentId, taskId: input.taskId });
  const [rule] = await repo.listHoldingRules(db, input.companyId, scope.functionIds, "hire_agent");
  return rule ? { ruleId: rule.id, text: rule.text, businessFunctionId: scope.businessFunctionId } : null;
}

/**
 * Task 3.16: where a held hire waits. The agent service asks through this seam, because the rules and the
 * request store are built after it.
 */
export function createHireHolds(deps: { requests: Pick<InteractionService, "requestOnNewTaskWithin" | "settleHireWithin"> }): HireHoldSeam {
  return {
    ruleFor: (tx, companyId, requester) => holdsHire(tx, { companyId, agentId: requester.agentId, taskId: requester.taskId }),
    openWithin: (tx, companyId, { agent, rule, rationale, requesterId }) => {
      const title = `Approve hiring ${agent.name}`.slice(0, 200);
      const detail = rationale ? `${rationale}\n\nThe rule says: ${rule.text}` : `The rule says: ${rule.text}`;
      return deps.requests.requestOnNewTaskWithin(
        tx,
        companyId,
        { title, description: detail, businessFunctionId: rule.businessFunctionId },
        { title, detail, effect: { kind: "hire_agent", agentId: agent.id }, ruleId: rule.ruleId, subject: { kind: "hire", name: agent.name, role: agent.role, title: agent.title, charter: agent.charter } },
        { kind: "agent", id: requesterId },
      );
    },
    settleHireWithin: (tx, companyId, agentId, outcome, by) => deps.requests.settleHireWithin(tx, companyId, agentId, outcome, by),
  };
}

/** The row as the API shape, with the offer worked out. Every rule the server answers goes through here. */
export function withOffer(record: repo.RuleRecord): Rule {
  return { ...record, offer: offerFor(record) };
}

/**
 * Where a work item sits in its function's sequence, read from its identifier.
 *
 * `GGA-14` is the fourteenth work item of that pipeline, and the number is allocated under a row lock, so it is
 * the one count already in the row. Null for an identifier with no number on the end.
 */
export function positionOf(identifier: string): number | null {
  const last = identifier.split("-").at(-1) ?? "";
  if (!/^\d+$/.test(last)) return null;
  return Number(last);
}

/**
 * Of the rules that hold one act, the one that holds the most.
 *
 * A rule with no sample holds every one, so it wins. Between two samples, the smaller one holds more.
 */
function strictestOf(rows: repo.RuleRow[]): repo.RuleRow | null {
  const sampleOf = (row: repo.RuleRow) => row.setting?.sampleOneIn ?? 1;
  return rows.reduce<repo.RuleRow | null>((best, row) => (best === null || sampleOf(row) < sampleOf(best) ? row : best), null);
}

/** The words for the act a rule holds, from the deliverable type: `Send out the short video`. */
const actWords = (label: string | null) => (label ? `Send out the ${label.toLowerCase()}` : "Send out the deliverable");

/**
 * The hold a rule puts on a deliverable.
 *
 * A rule with the act `send_out_deliverable` holds the resolve of a deliverable. An agent that sends one out gets
 * a 409 and an approval a person decides. A person sending out their own deliverable is never held.
 *
 * The trust count lives on the rule row. A clean approval adds one. A change asked sets the count in a row back
 * to zero and adds one change. The product offers a sample when the count earns it, and a person accepts by
 * changing the rule.
 */
export function createRuleHoldService(deps: RuleHoldServiceDeps) {
  const { db, log } = deps;

  /** The rule that holds a deliverable of this function, or null when no rule holds one. */
  async function holdOf(tx: Executor, companyId: string, businessFunctionId: string): Promise<repo.RuleRow | null> {
    return strictestOf(await repo.listHoldingRules(tx, companyId, businessFunctionId, "send_out_deliverable"));
  }

  /** The current row of a rule, from any row of its chain. */
  async function currentOf(tx: Executor, companyId: string, id: string): Promise<repo.RuleRow | null> {
    let row = await repo.findRule(tx, companyId, id);
    while (row?.retiredAt) row = await repo.findReplacement(tx, companyId, row.id);
    return row;
  }

  /** What one rule answers for one work item. A sample places the work item by its identifier. */
  async function decide(tx: Executor, companyId: string, rule: repo.RuleRow | null, caseId: string | null): Promise<HoldDecision> {
    if (!rule) return "allow";
    if (rule.setting?.sampleOneIn === undefined) return "wait";
    const identifier = caseId === null ? null : ((await tx.select({ identifier: cases.identifier }).from(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).limit(1))[0]?.identifier ?? null);
    return decideFor(rule, identifier);
  }

  /** What one rule answers for the work with this identifier. */
  function decideFor(rule: repo.RuleRow | null, identifier: string | null): HoldDecision {
    if (!rule) return "allow";
    const sampleOneIn = rule.setting?.sampleOneIn;
    if (sampleOneIn === undefined) return "wait";
    const position = identifier === null ? null : positionOf(identifier);
    // A sample that cannot say which one in five this is has to ask. The alternative lets every act through.
    if (position === null) return "wait";
    return position % sampleOneIn === 0 ? "wait" : "sample_allow";
  }

  /**
   * May a deliverable of this function go out?
   *
   * `allow` when no active rule holds it. `wait` for a rule that holds every one. A rule on a sample of one in N
   * waits on every Nth work item and lets the rest go.
   */
  async function checkWithin(tx: Executor, companyId: string, businessFunctionId: string, caseId: string | null): Promise<HoldDecision> {
    return decide(tx, companyId, await holdOf(tx, companyId, businessFunctionId), caseId);
  }

  /**
   * Count one decision on the rule an approval came from, on the caller's transaction.
   *
   * The approval carries the id of the row that held the act. A person may have changed the rule since, so the count
   * goes on the current row of the same rule. Null when the rule was dropped or no longer holds a deliverable.
   */
  async function recordDecisionWithin(tx: Executor, companyId: string, ruleId: string, decision: "clean" | "change"): Promise<Rule | null> {
    // A change may retire the row between the read and the count. Then the count finds no row, and reads again.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await currentOf(tx, companyId, ruleId);
      if (!current || current.status !== "active" || current.act !== "send_out_deliverable") return null;
      const updated = decision === "clean" ? await repo.countOneClean(tx, current.id) : await repo.countOneChange(tx, current.id);
      if (updated) return withOffer(repo.toRule(updated));
    }
    log.warn("a decision was not counted, because the rule kept changing", { companyId, ruleId, decision });
    return null;
  }

  /**
   * The tasks doing this work item's work, and the task the agent's run works on. The approval links to them, so the
   * review queue shows the step, the run's task says what it waits for, and the approval wakes the agent on it.
   *
   * No organization in the link query: `case_task_links` has no organization column, and the caller has already read
   * the work item under its organization.
   */
  async function taskIdsOf(tx: Executor, caseId: string, companyId: string, runId: string | undefined): Promise<string[]> {
    const rows = await tx.select({ taskId: caseTaskLinks.taskId }).from(caseTaskLinks).where(eq(caseTaskLinks.caseId, caseId));
    const runTaskId = runId ? await findTaskOfRun(tx, companyId, runId) : null;
    const linked = rows.map((row) => row.taskId);
    return (runTaskId && !linked.includes(runTaskId) ? [runTaskId, ...linked] : linked).slice(0, 20);
  }

  /**
   * The hold on the resolve of a deliverable. The resolve route calls it before it acts.
   *
   * A person's act is never held. A rule waits for a person, and the person is already here.
   *
   * On `wait` it opens the approval that carries the act, writes the refusal on the work item's timeline, and throws
   * the 409. The approval and the timeline entry are written together. The throw comes after the transaction
   * commits, because a throw inside it would undo them.
   */
  async function guard(companyId: string, caseId: string, actor: RequestActor | null): Promise<HoldDecision> {
    if (actor?.kind !== "agent") return "allow";
    const [row] = await db
      .select({ businessFunctionId: cases.businessFunctionId, identifier: cases.identifier, title: cases.title, isDeliverable: deliverableTypes.isDeliverable, label: deliverableTypes.label })
      .from(cases)
      .leftJoin(deliverableTypes, eq(deliverableTypes.id, cases.deliverableTypeId))
      .where(and(eq(cases.companyId, companyId), eq(cases.id, caseId)))
      .limit(1);
    // Only a deliverable goes out. Other work stays inside the organization, so no rule holds it here.
    if (!row?.businessFunctionId || row.isDeliverable !== true) return "allow";
    const businessFunctionId = row.businessFunctionId;
    const rule = await holdOf(db, companyId, businessFunctionId);
    const decision = await decide(db, companyId, rule, caseId);
    if (decision !== "wait" || !rule) return decision;

    const act = actWords(row.label);
    const sentence = `${act} waits for a person. The rule says: ${rule.text}`;
    // What the agent reads. It names no approval id: an agent copied the id into its task, and a person cannot use one.
    const refusal = `${sentence} Your task shows the person this approval, and you are woken when they approve. Do not block your task for it. Go on with your other work items.`;
    // A second try waits for the approval the first opened. Two approvals for one act ask the person twice.
    const [open] = await db
      .select({ id: approvals.id, status: approvals.status })
      .from(approvals)
      .where(and(eq(approvals.companyId, companyId), inArray(approvals.status, ["pending", "revision_requested"]), sql`${approvals.effect}->>'caseId' = ${caseId}`))
      .limit(1);
    // A try after a change asked is the change made. The same approval goes back to the person.
    if (open?.status === "revision_requested") await db.transaction((tx) => deps.approvals.reopenWithin(tx, companyId, open.id));
    if (open) throw new ConflictError(refusal, { code: "held", ruleId: rule.id, approvalId: open.id, caseId });
    const effect: ApprovalEffect = { kind: "publish_deliverable", caseId };
    const approval = await db.transaction(async (tx) => {
      const opened = await deps.approvals.createWithin(
        tx,
        companyId,
        {
          title: `${act}: ${row.identifier}`,
          rationale: sentence,
          payload: { ruleId: rule.id, caseId },
          subject: { kind: "task_action", action: act, taskIdentifier: row.identifier, taskTitle: row.title, taskId: null },
          taskIds: await taskIdsOf(tx, caseId, companyId, actor.runId),
          effect,
        },
        { kind: "agent", id: actor.id },
      );
      // The refusal, as a sentence on the work item. The timeline shows a note's words, so a note is enough.
      await tx.insert(caseEvents).values({
        id: newId(),
        companyId,
        caseId,
        kind: "note",
        data: { body: sentence, ruleId: rule.id, approvalId: opened.id, refused: true },
        actorKind: "agent",
        actorId: actor.id,
      });
      return opened;
    });
    log.info("a rule held a deliverable", { companyId, caseId, businessFunctionId, ruleId: rule.id, approvalId: approval.id });
    throw new ConflictError(refusal, { code: "held", ruleId: rule.id, approvalId: approval.id, caseId });
  }

  /**
   * Part 3, Task 3.3: the hold on done for a deliverable task, on the caller's transaction.
   *
   * A deliverable task marked done goes out. An active `send_out_deliverable` rule of its function holds that. A
   * person's act is never held, because the person is already here. Null when nothing holds the task.
   *
   * Task 3.14: on a hold it opens an `approve` request on the task, carrying the act, or it uses the one already
   * open. A try after a change was asked sends the same request back to the person. The caller keeps the task open
   * and answers the refusal after its transaction commits.
   */
  async function guardTaskWithin(tx: Executor, companyId: string, task: TaskRow, actor: RequestActor | null): Promise<TaskHold | null> {
    if (actor?.kind !== "agent" || !task.businessFunctionId || !task.deliverableTypeId) return null;
    const [type] = await tx.select({ isDeliverable: deliverableTypes.isDeliverable, label: deliverableTypes.label }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.id, task.deliverableTypeId))).limit(1);
    // Only a deliverable goes out. Other work stays inside the organization, so no rule holds it here.
    if (type?.isDeliverable !== true) return null;
    const rule = await holdOf(tx, companyId, task.businessFunctionId);
    if (decideFor(rule, task.identifier) !== "wait" || !rule) return null;

    const act = actWords(type.label);
    const sentence = `${act} waits for a person. The rule says: ${rule.text}`;
    // What the agent reads. It names no request id: an agent copied the id into its task, and a person cannot use one.
    const refusal = `${sentence} The task stays in review and shows the person this request. You are woken when they approve. Do not block the task for it. Go on with your other work.`;
    // A second try waits for the request the first opened. Two requests for one act ask the person twice.
    const open = await findOpenApproveForTaskEffect(tx, companyId, "send_out", task.id);
    if (open) {
      // A try after a change asked is the change made. The same request goes back to the person.
      if (open.status === "change_requested") await deps.requests.reopenWithin(tx, companyId, open.id);
      return { refusal, ruleId: rule.id, requestId: open.id };
    }
    const opened = await deps.requests.requestApprovalWithin(
      tx,
      companyId,
      task.id,
      {
        title: `${act}: ${task.identifier}`,
        detail: sentence,
        effect: { kind: "send_out", taskId: task.id },
        ruleId: rule.id,
        subject: { kind: "task_action", action: act, taskIdentifier: task.identifier, taskTitle: task.title, taskId: task.id },
      },
      { kind: "agent", id: actor.id },
      actor.runId ?? null,
    );
    log.info("a rule held a deliverable task", { companyId, taskId: task.id, businessFunctionId: task.businessFunctionId, ruleId: rule.id, requestId: opened.id });
    return { refusal, ruleId: rule.id, requestId: opened.id };
  }

  /**
   * A person declines the offer to hold a sample. The rule and its count stay as they are.
   *
   * The product waits 30 days before it offers again. A decline of an offer the product is not making gets 409.
   */
  async function declineOffer(companyId: string, ruleId: string): Promise<Rule> {
    return db.transaction(async (tx) => {
      const row = await repo.findRule(tx, companyId, ruleId);
      if (!row) throw new NotFoundError("This organization has no rule with that id", { ruleId });
      if (row.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId });
      const offered = offerFor(repo.toRule(row));
      if (offered === null) throw new ConflictError("This rule has no offer to decline.", { code: "no_offer", ruleId, cleanInARow: row.cleanInARow });
      const updated = await repo.markOffered(tx, row.id, new Date());
      if (!updated) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId });
      log.info("a person declined an offer to hold a sample", { companyId, ruleId, cleanInARow: row.cleanInARow });
      return withOffer(repo.toRule(updated));
    });
  }

  /**
   * Send out every deliverable whose approval waited longer than its rule allows.
   *
   * The rule's `publishAfterHours` sets the wait. The rule as it is now decides, so a person who changes the hours
   * changes when the approval goes. Only a pending approval goes: a person who asked for a change has answered.
   *
   * The system approves it, so the decision does not count as a clean approval. A request keeps the sentence that
   * says why it went as its note. A case approval gets the sentence as a comment. Returns how many went out.
   */
  async function sendOutOverdue(now: Date): Promise<number> {
    // The shortest wait a rule can set is one hour, so a younger approval cannot be due.
    const before = new Date(now.getTime() - AN_HOUR_IN_MS);
    /** The hours the rule allows now, or null when the rule sends nothing out on its own. */
    const hoursOf = async (companyId: string, ruleId: unknown): Promise<{ hours: number; ruleId: string } | null> => {
      if (typeof ruleId !== "string") return null;
      const rule = await currentOf(db, companyId, ruleId);
      const hours = rule?.status === "active" && rule.act === "send_out_deliverable" ? rule.setting?.publishAfterHours : undefined;
      return hours === undefined || !rule ? null : { hours, ruleId: rule.id };
    };
    const sentenceOf = (hours: number) => `Nobody answered in ${hours} hours, so it went out as the rule says.`;
    let sent = 0;

    // Task 3.14: a held deliverable task waits on an `approve` request.
    for (const request of await listOverdueRuleRequests(db, before, SWEEP_BATCH_200)) {
      const due = await hoursOf(request.companyId, request.payload.ruleId);
      // The wait counts from when the request last became pending, so a card sent back and made again waits again.
      if (!due || now.getTime() - request.pendingSince.getTime() < due.hours * AN_HOUR_IN_MS) continue;
      const sentence = sentenceOf(due.hours);
      try {
        // The request is decided only while it is still pending under its lock. A person who answered first wins.
        const decided = await deps.requests.approveIfStillPending(request.companyId, request.id, sentence, SYSTEM_ACTOR);
        if (decided === null) continue;
      } catch (err) {
        log.warn("an overdue deliverable did not go out", { companyId: request.companyId, requestId: request.id, error: err instanceof Error ? err.message : String(err) });
        continue;
      }
      sent += 1;
      log.info("a deliverable went out because nobody answered", { companyId: request.companyId, requestId: request.id, ruleId: due.ruleId, hours: due.hours });
    }

    // The case hold still opens approvals until Task 3.19 drops cases.
    const waiting = await db
      .select({ id: approvals.id, companyId: approvals.companyId, payload: approvals.payload, pendingSince: approvals.pendingSince })
      .from(approvals)
      .where(
        and(
          eq(approvals.status, "pending"),
          lte(approvals.pendingSince, before),
          sql`${approvals.effect}->>'kind' in ('publish_deliverable', 'send_out')`,
          sql`${approvals.payload}->>'ruleId' is not null`,
        ),
      )
      .orderBy(asc(approvals.pendingSince))
      .limit(SWEEP_BATCH_200);
    for (const approval of waiting) {
      const due = await hoursOf(approval.companyId, approval.payload.ruleId);
      if (!due || now.getTime() - approval.pendingSince.getTime() < due.hours * AN_HOUR_IN_MS) continue;
      const sentence = sentenceOf(due.hours);
      let decided: Approval | null = null;
      try {
        decided = await deps.approvals.approveIfStillPending(approval.companyId, approval.id, sentence, SYSTEM_ACTOR);
      } catch (err) {
        log.warn("an overdue deliverable did not go out", { companyId: approval.companyId, approvalId: approval.id, error: err instanceof Error ? err.message : String(err) });
        continue;
      }
      if (decided === null) continue;
      sent += 1;
      log.info("a deliverable went out because nobody answered", { companyId: approval.companyId, approvalId: approval.id, ruleId: due.ruleId, hours: due.hours });
      try {
        await deps.approvals.comment(approval.companyId, approval.id, sentence, SYSTEM_ACTOR);
      } catch (err) {
        log.warn("a deliverable went out, and the comment that says why was not written", { companyId: approval.companyId, approvalId: approval.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return sent;
  }

  return {
    checkWithin,
    recordDecisionWithin,
    guard,
    guardTaskWithin,
    declineOffer,
    sendOutOverdue,

    /** The same answer as `checkWithin`, on its own read. The resolve route calls `guard`, which reads it too. */
    check(companyId: string, businessFunctionId: string, caseId: string | null): Promise<HoldDecision> {
      return checkWithin(db, companyId, businessFunctionId, caseId);
    },
  };
}

export type RuleHoldService = ReturnType<typeof createRuleHoldService>;
