import { deliverableTitleSql } from "../repos/work-product-reads";
import { isDeepStrictEqual } from "node:util";
import { assertDeliveryMaterial, deliveryScopeForProduct, requiresScopedDeliveryReceipt } from "./delivery-scope";
import { and, desc, eq, exists, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { artifacts, businessFunctions, deliverableTypes, newId, pipelineStages, requestThreadAttempts, requestThreadMessages, taskInteractions, tasks, workProducts, type Database, type Executor } from "@hindsightai/db";
import { type RequestEffect, heldRequestTitle, pacingOf, SERVER_HELD_ACTS, SYSTEM_ACTOR, type ActKind, type Actor, type HoldDecision, type Rule, type RuleOffer, type ToolRiskLevel } from "@hindsightai/shared";
import { findWorkProduct, terminalStagePredicate } from "../repos/work-products";
import { findRequestThreadBySource, getOpenRequestAttempt } from "../repos/request-threads";
import type { ReviewOffer, ApprovePayload, TaskInteraction } from "@hindsightai/shared";
import type { RuleService } from "./rules";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/rules";
import { scopeOfCall, type CallScope } from "../repos/function-of-task";
import type { TaskRow } from "../repos/tasks";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { findDeliveryApproval, newFileSinceApproval, findOpenApproveForTaskEffect, listOverdueRuleRequests, findInteraction, toTaskInteraction } from "../repos/interactions";
import type { HireHoldSeam } from "./agents";
import type { InteractionService } from "./interactions";
import { existingReviewThread } from "../repos/request-reviews";
import { nextStageOf, wouldSendOut } from "./stage-graph";
import { assertChangedFile, assertSignOffMediaWithin } from "./version-media";
import { currentDeliverableRevisionId, currentDeliverableRevisionOfTask, deliverableMediaOf } from "../repos/work-product-reads";
import { listRows as listPermissionRows, type ToolPermissionRow } from "../repos/tool-permissions";
import { findConnection } from "../repos/tool-connections";
import { insertAuditEvent } from "../repos/tool-audit-events";
import { setPermission, settingOfRows } from "./tool-permissions";

export interface RuleHoldServiceDeps {
  db: Database;
  log: Logger;
  /** Part 3, Task 3.14: a held deliverable task waits on an `approve` request. The sweep approves through it too. */
  requests: Pick<InteractionService, "requestApprovalWithin" | "reopenWithin" | "approveIfStillPending" | "refreshApprovalWithin" | "publishExistingReviewWithin">;
  /** Task A5: a tool set to Allow lets go the calls that wait for it. The rule service reads each one again. */
  heldCalls?: Pick<RuleService, "releaseCallsOfToolWithin" | "releaseCallsOfToolAfter"> | undefined;
}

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

/** Part E2: the acts of a held tool call. A yes on one can allow its tool, so the product offers that. */
const TOOL_CALL_ACTS: readonly ActKind[] = ["delete_outside", "new_kind_of_act"];

/** What the offers read from a rule. `lastApprovedTool` is on the row only, so the API shape alone offers no allow. */
type OfferInput = Pick<repo.RuleRecord, "act" | "effect" | "status" | "retiredAt" | "setting" | "cleanInARow" | "lastOfferedAt"> & { lastApprovedTool?: repo.RuleRow["lastApprovedTool"] };

/**
 * Part E2: what the product offers to change on this rule. Empty when it offers nothing.
 *
 * Only a current, active rule that holds an act the server holds gets an offer. The count has to reach `cleanApprovals`.
 * That is the `cleanApprovalsBeforeOffer` setting of the rule's function, or of the organization for a rule with no
 * function. The product has to be out of the quiet period that a decline starts. Then every hold offers to stop asking. An
 * act that comes in a sequence also offers the same setting with a sample of one in 5, while it holds no sample. A
 * tool-call hold also offers to allow the tool of the last approval, when that yes could write one Allow row.
 *
 * This answers what to offer. It never writes anything. A person accepts an offer, and nothing else changes the rule.
 */
export function offerFor(rule: OfferInput, cleanApprovals: number, now: Date = new Date()): RuleOffer[] {
  if (rule.effect !== "hold" || rule.act === null || !SERVER_HELD_ACTS.includes(rule.act) || rule.status !== "active" || rule.retiredAt !== null) return [];
  if (rule.cleanInARow < cleanApprovals) return [];
  if (rule.lastOfferedAt !== null && now.getTime() - Date.parse(rule.lastOfferedAt) < QUIET_DAYS_AFTER_AN_OFFER_30 * A_DAY_IN_MS) return [];
  const offers: RuleOffer[] = [];
  if (rule.act === "send_out_deliverable" && rule.setting?.sampleOneIn === undefined) offers.push({ kind: "sample", setting: { ...(rule.setting ?? {}), sampleOneIn: OFFERED_SAMPLE_ONE_IN_5 } });
  if (TOOL_CALL_ACTS.includes(rule.act) && rule.lastApprovedTool) offers.push({ kind: "allow_tool", tool: rule.lastApprovedTool.tool, text: rule.lastApprovedTool.text });
  offers.push({ kind: "stop" });
  return offers;
}

/**
 * Task A5: true when the person's rows already set the offered tool to Allow in the scope of the hold. A rule of one
 * function reads the rows of that function and the rows for every team. A rule for every team reads only the rows for
 * every team. The rows decide as on a call: an Off row at any level wins, else the first level that has a row.
 */
function allowedByRows(tool: Extract<RuleOffer, { kind: "allow_tool" }>["tool"], hold: Pick<Rule, "businessFunctionId">, rows: readonly ToolPermissionRow[]): boolean {
  if (tool.connectionId === null || tool.toolName === null) return false;
  const name = tool.applicationKey === "composio" ? tool.toolName.toUpperCase() : tool.toolName;
  const own = rows.filter((row) => row.connectionId === tool.connectionId);
  return settingOfRows(name, hold.businessFunctionId, own) === "allow";
}

/**
 * Part E3 and Task A5: the rule without an offer to allow a tool that the person already set to Allow. The person took
 * that offer, or set the tool on the Tools page. The other offers stay. `rows` are the person's permission rows of
 * the organization.
 */
export function dropTakenAllows(rule: Rule, rows: readonly ToolPermissionRow[]): Rule {
  const offers = rule.offers.filter((offer) => offer.kind !== "allow_tool" || !allowedByRows(offer.tool, rule, rows));
  return offers.length === rule.offers.length ? rule : { ...rule, offers };
}

/**
 * Part E3: the rules with no offer to allow a tool that the person already set to Allow. The rows are read only when
 * a rule offers an allow. Every route that answers a rule calls it, so the read routes and the write routes agree.
 */
export async function withLiveOffers(db: Executor, companyId: string, list: Rule[]): Promise<Rule[]> {
  if (!list.some((rule) => rule.offers.some((offer) => offer.kind === "allow_tool"))) return list;
  const rows = await listPermissionRows(db, companyId);
  return list.map((rule) => dropTakenAllows(rule, rows));
}

/** A deliverable task held at done: the sentence the agent reads, the rule, and the request the person decides. */
export type DeliveryMove = NonNullable<Extract<RequestEffect, { kind: "send_out" }>["move"]>;

export interface TaskHold {
  preparation?: { revisionId: string | null };
  refusal: string;
  ruleId: string | null;
  requestId?: string;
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
  /** The functions of the scope. An Allow row that a yes writes goes on each of them. */
  functionIds: string[];
  /** Part E1: where the call sits in the sample of the rule. */
  samplePlace: number | null;
}

/**
 * Which rule holds this tool call, or null when no rule holds it.
 *
 * The call path reads this only when the tool's permission is Allow. The permission replaces the tool allow rules
 * and guardrail 3 (`delete_outside`), so this reads neither. A read tool is never held.
 *
 * A rule of the act `new_kind_of_act` (once guardrail 6) holds the first write call of each tool for a team. Since
 * 2026-11-20 no guardrail writes it: a connection the person connected is the team's to use. Only a person's own rule
 * of this act holds. A destructive tool is a write too. The team has done the act once when a person approved a hold
 * of this act for the tool under the same scope key. The approved request is the record. An approved call that fails
 * upstream later still counts as done once: the person said yes to the kind of act. A person who set the tool to
 * Allow has already said yes, so the rule does not ask again. `personAllowed` says so.
 *
 * A scope with more than one function holds the call when any of its functions holds it.
 *
 * The record query has no expression index on `payload->'call'->>'catalogEntryId'`. The index on organization and
 * status already narrows the rows to one organization's answered requests. Add the expression index when that
 * count grows large.
 */
export async function holdsToolCall(
  db: Executor,
  input: {
    companyId: string;
    scope: CallScope;
    tool: { catalogEntryId: string; riskLevel: ToolRiskLevel };
    /** True when a row of the person, or an allow policy for the agent, set the tool to Allow. */
    personAllowed: boolean;
    /** Part E1: `NEW_ACT` for a new call. A rule change reads a waiting call at the place it holds. */
    place: SamplePlace;
    /** The rule rows the read leaves out. A read of what a stop lets go ahead leaves out the rule it would stop. */
    ignore?: ReadonlySet<string>;
  },
): Promise<ToolCallHold | null> {
  const { companyId, scope, tool } = input;
  const ignore = input.ignore ?? repo.NO_RULES;
  if (tool.riskLevel === "read") return null;
  if (input.personAllowed) return null;
  const holdOf = (row: SampledRule, act: ToolCallHold["act"]): ToolCallHold => ({ ruleId: row.id, act, text: row.text, businessFunctionId: scope.businessFunctionId, scopeKey: scope.key, functionIds: scope.functionIds, samplePlace: row.samplePlace });
  const newKind = strictestOf(await repo.listHoldingRules(db, companyId, scope.functionIds, "new_kind_of_act", ignore));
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
  if (done) return null;
  const sampled = await sampledHold(db, companyId, newKind, input.place);
  return sampled ? holdOf(sampled, "new_kind_of_act") : null;
}

/** The rule that holds a hire, as the request and the hiring agent read it. */
export interface HireHold {
  ruleId: string;
  text: string;
  /** The one function, when the server knows it. */
  businessFunctionId: string | null;
  /** Part E1: where the hire sits in the sample of the rule. */
  samplePlace: number | null;
}

/**
 * Task 3.16: which rule holds a hire by this agent, or null when none does.
 *
 * Agents may hire unless a rule forbids it. Only a rule from the person holds `hire_agent`; no guardrail does. The
 * scope is the hiring agent's, read the way a tool call's is: its task's function, then its team's functions.
 */
export async function holdsHire(db: Executor, input: { companyId: string; agentId: string; taskId: string | null; place: SamplePlace; ignore?: ReadonlySet<string> }): Promise<HireHold | null> {
  const scope = await scopeOfCall(db, input.companyId, { agentId: input.agentId, taskId: input.taskId });
  const rule = await sampledHold(db, input.companyId, strictestOf(await repo.listHoldingRules(db, input.companyId, scope.functionIds, "hire_agent", input.ignore)), input.place);
  return rule ? { ruleId: rule.id, text: rule.text, businessFunctionId: scope.businessFunctionId, samplePlace: rule.samplePlace } : null;
}

/**
 * Task 3.16: where a held hire waits. The agent service asks through this seam, because the rules and the
 * request store are built after it.
 */
export function createHireHolds(deps: { requests: Pick<InteractionService, "requestOnNewTaskWithin" | "settleHireWithin"> }): HireHoldSeam {
  return {
    ruleFor: (tx, companyId, requester) => holdsHire(tx, { companyId, agentId: requester.agentId, taskId: requester.taskId, place: NEW_ACT }),
    openWithin: async (tx, companyId, { agent, rule, rationale, requesterId, runId }) => {
      // The title says who wants whom: "Editor wants to hire Ana as Writer".
      const hirer = (await findAgent(tx, companyId, requesterId))?.name ?? null;
      const title = heldRequestTitle({ kind: "hire", name: agent.name, title: agent.title, reason: null, ruleText: null }, hirer);
      const detail = rationale ? `${rationale}\n\nThe rule says: ${rule.text}` : `The rule says: ${rule.text}`;
      return deps.requests.requestOnNewTaskWithin(
        tx,
        companyId,
        { title, description: detail, businessFunctionId: rule.businessFunctionId },
        { title, detail, effect: { kind: "hire_agent", agentId: agent.id }, ruleId: rule.ruleId, ...(rule.samplePlace !== null ? { samplePlace: rule.samplePlace } : {}), subject: { kind: "hire", name: agent.name, role: agent.role, title: agent.title, charter: agent.charter } },
        { kind: "agent", id: requesterId },
        runId,
      );
    },
    settleHireWithin: (tx, companyId, agentId, outcome, by) => deps.requests.settleHireWithin(tx, companyId, agentId, outcome, by),
  };
}

/** The current row of a rule, from any row of its chain. */
async function currentRuleOf(tx: Executor, companyId: string, id: string): Promise<repo.RuleRow | null> {
  let row = await repo.findRule(tx, companyId, id);
  while (row?.retiredAt) row = await repo.findReplacement(tx, companyId, row.id);
  return row;
}

/**
 * Part E1: count one decision on the rule a held request came from, on the caller's transaction.
 *
 * Every act the server holds counts here: a deliverable, a preview, a tool call, a hire, a merge, a plan and the rest.
 * The request carries the id of the row that held the act. A person may have changed the rule since, so the count
 * goes on the current row of the same rule. Null when the rule was dropped or no longer holds an act.
 */
export async function recordDecisionWithin(tx: Executor, log: Logger, companyId: string, ruleId: string, decision: "clean" | "change", approvedTool?: repo.RuleRow["lastApprovedTool"]): Promise<Rule | null> {
  // A change may retire the row between the read and the count. Then the count finds no row, and reads again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await currentRuleOf(tx, companyId, ruleId);
    if (!current || current.status !== "active" || current.effect !== "hold" || current.act === null) return null;
    const updated = decision === "clean" ? await repo.countOneClean(tx, current.id, approvedTool) : await repo.countOneChange(tx, current.id);
    if (updated) return (await withOffers(tx, companyId, [updated]))[0]!;
  }
  log.warn("a decision was not counted, because the rule kept changing", { companyId, ruleId, decision });
  return null;
}

/**
 * Part E1: count a decision that an actor made. A person's decision counts. A system decision counts nothing: a rule
 * change released the request, or nobody answered in time. No person decided.
 */
export async function countDecisionWithin(tx: Executor, log: Logger, companyId: string, ruleId: string | null | undefined, decision: "clean" | "change", by: Actor | null, approvedTool?: repo.RuleRow["lastApprovedTool"]): Promise<Rule | null> {
  if (!ruleId || !by || by.kind === "system") return null;
  const counted = await recordDecisionWithin(tx, log, companyId, ruleId, decision, approvedTool);
  if (counted) log.info("a decision counted on a rule", { companyId, ruleId: counted.id, cleanInARow: counted.cleanInARow, changesAsked: counted.changesAsked });
  return counted;
}

/** The count of clean approvals before an offer, for each function of the organization and for a rule with no function. */
export interface OfferCounts {
  of(businessFunctionId: string | null): number;
  /** The lowest count of any function or the organization. A rule below it offers nothing. */
  lowest: number;
}

/**
 * Plan 2026-11-17, Task B1: the `cleanApprovalsBeforeOffer` setting of every function and of the organization.
 *
 * It reads the organization once and its functions once, so a list of rules costs two reads.
 */
export async function offerCountsOf(db: Executor, companyId: string): Promise<OfferCounts> {
  const organization = await findCompanyById(db, companyId);
  const fns = await db.select({ id: businessFunctions.id, pacing: businessFunctions.pacing }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
  const ofOrganization = pacingOf({}, organization?.pacing).cleanApprovalsBeforeOffer;
  const byFunction = new Map(fns.map((fn) => [fn.id, pacingOf(fn.pacing, organization?.pacing).cleanApprovalsBeforeOffer]));
  return {
    of: (businessFunctionId) => (businessFunctionId === null ? undefined : byFunction.get(businessFunctionId)) ?? ofOrganization,
    lowest: Math.min(ofOrganization, ...byFunction.values()),
  };
}

/** The row as the API shape, with the offers worked out. Every rule the server answers goes through here. */
export function withOffer(row: repo.RuleRow, counts: OfferCounts): Rule {
  const record = repo.toRule(row);
  const offers = offerFor({ ...record, lastApprovedTool: row.lastApprovedTool }, counts.of(row.businessFunctionId));
  const sample = offers.find((offer) => offer.kind === "sample");
  return { ...record, offers, offer: sample?.kind === "sample" ? sample.setting : null };
}

/** The rows as the API shape, with the offers worked out from the settings. The settings are read once. */
export async function withOffers(db: Executor, companyId: string, rows: readonly repo.RuleRow[]): Promise<Rule[]> {
  if (rows.length === 0) return [];
  const counts = await offerCountsOf(db, companyId);
  return rows.map((row) => withOffer(row, counts));
}

/** The rule can appear as a proposal or a live offer with specialized controls. */
export async function isRuleNoticeLive(db: Executor, row: repo.RuleRow): Promise<boolean> {
  if (row.retiredAt) return false;
  if (row.status === "proposed") return true;
  if (row.status !== "active" || row.effect !== "hold") return false;
  const [offered] = await withLiveOffers(db, row.companyId, await withOffers(db, row.companyId, [row]));
  return !!offered?.offers.length;
}

/**
 * Where a held task's work product sits in its function's sequence of that type.
 *
 * The count is the work products of the same type and function that went out, or that had a task a rule held,
 * then this one. A task with no work product only adds to the identifier, so it cannot move the count.
 */
export async function positionOf(tx: Executor, companyId: string, task: { id: string; businessFunctionId: string | null; workProductId: string | null }): Promise<number | null> {
  if (!task.businessFunctionId || !task.workProductId) return null;
  const [own] = await tx.select({ typeId: workProducts.typeId }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, task.workProductId))).limit(1);
  if (!own) return null;
  const held = tx
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .innerJoin(tasks, sql`${taskInteractions.payload}->'effect'->>'taskId' = ${tasks.id}::text`)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`,
        eq(tasks.workProductId, workProducts.id),
      ),
    );
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(workProducts)
    .where(
      and(
        eq(workProducts.companyId, companyId),
        eq(workProducts.businessFunctionId, task.businessFunctionId),
        eq(workProducts.typeId, own.typeId),
        ne(workProducts.id, task.workProductId),
        or(isNotNull(workProducts.sentOutAt), exists(held)),
      ),
    );
  return (row?.count ?? 0) + 1;
}

/** What one rule answers for this task. */
async function decideFor(tx: Executor, companyId: string, rule: repo.RuleRow | null, task: { id: string; businessFunctionId: string | null; workProductId: string | null } | null): Promise<HoldDecision> {
  if (!rule) return "allow";
  return (await sampleHolds(rule, async () => (task === null ? null : positionOf(tx, companyId, task)))) ? "wait" : "sample_allow";
}

/** The rule that holds this deliverable task now, or null. The sample places the task as the hold did. */
export async function taskHold(tx: Executor, companyId: string, task: { id: string; businessFunctionId: string | null; workProductId: string | null }, ignore: ReadonlySet<string> = repo.NO_RULES): Promise<repo.RuleRow | null> {
  if (!task.businessFunctionId) return null;
  const rule = strictestOf(await repo.listHoldingRules(tx, companyId, task.businessFunctionId, "send_out_deliverable", ignore));
  return (await decideFor(tx, companyId, rule, task)) === "wait" ? rule : null;
}

async function currentDeliveryDecision(tx: Executor, companyId: string, workProductId: string, revisionId: string | null, rule: repo.RuleRow | null) {
  if (!revisionId) return null;
  const receipt = await findDeliveryApproval(tx, companyId, workProductId, revisionId, true);
  if (!receipt?.resolvedAt || await newFileSinceApproval(tx, companyId, workProductId, receipt.resolvedAt)) return null;
  if (receipt.resolvedByKind === "system" && rule && receipt.payload.ruleId !== rule.id) return null;
  return receipt;
}

/** Call inside the transaction holding the work product lock before exposing or sending its deliverable. */
export async function deliveryAuthorization(tx: Executor, work: typeof workProducts.$inferSelect) {
  const revision = await currentDeliverableRevisionId(tx, work.companyId, work.id);
  const rule = strictestOf(await repo.listHoldingRules(tx, work.companyId, work.businessFunctionId, "send_out_deliverable"));
  const scope = await deliveryScopeForProduct(tx, work);
  const candidate = await currentDeliveryDecision(tx, work.companyId, work.id, revision, rule);
  const effect = candidate?.payload.effect as { scope?: unknown } | undefined;
  const receipt = !scope || isDeepStrictEqual(effect?.scope, scope) ? candidate : null;
  if (scope && revision) await assertDeliveryMaterial(tx, work, revision, scope);
  if (scope && receipt?.resolvedByKind !== "user" && await requiresScopedDeliveryReceipt(tx, work, scope))
    throw new ConflictError("Approve this revision, operation and destination before delivery.", { code: "delivery_approval_required", revisionId: revision, scope });
  if (!receipt && await decideFor(tx, work.companyId, rule, { id: work.id, businessFunctionId: work.businessFunctionId, workProductId: work.id }) === "wait")
    throw new ConflictError("Review the current deliverable before delivery.", { code: "delivery_approval_required", revisionId: revision });
  return { ...(scope ? { scope } : {}), revisionId: revision, kind: receipt?.resolvedByKind === "user" ? "review" as const : "policy" as const,
    interactionId: receipt?.id ?? null, ruleId: rule?.id ?? null };
}

/**
 * Of the rules that hold one act, the one that holds the most.
 *
 * A rule with no sample holds every one, so it wins. Between two samples, the smaller one holds more.
 */
export function strictestOf(rows: repo.RuleRow[]): repo.RuleRow | null {
  const sampleOf = (row: repo.RuleRow) => row.setting?.sampleOneIn ?? 1;
  return rows.reduce<repo.RuleRow | null>((best, row) => (best === null || sampleOf(row) < sampleOf(best) ? row : best), null);
}

/**
 * Part E1: where a held act sits in the sample of its rule. `new` counts a new act and takes the next place. `at` is
 * the place that a waiting request holds, so a second read of the hold gives the answer the first read gave.
 */
/**
 * Where an act sits in the sample of a rule. `new` takes the next place. `taken` keeps each place that a `new` read took,
 * by act and scope, so a second try of the same act reads the same place again. `at` is a place the act already holds.
 */
export type SamplePlace = { kind: "new"; taken?: Map<string, number> } | { kind: "at"; place: number | null } | { kind: "preview" };
export const NEW_ACT: SamplePlace = { kind: "new" };

/** A new act that may be tried more than once. Each try reads the place that the first try took. */
export const newActForEveryTry = (): SamplePlace => ({ kind: "new", taken: new Map() });

/**
 * The place a waiting request holds. A request made with no sample holds none. A read that may write gives it the next
 * place, as a new act, so a sample added later decides it. A read-only read writes no count, so the request has no
 * place, and a sample holds it.
 */
export const placeOfRequest = (payload: unknown, readOnly = false): SamplePlace => {
  const place = (payload as { samplePlace?: unknown } | null)?.samplePlace;
  if (typeof place === "number") return { kind: "at", place };
  return readOnly ? { kind: "at", place: null } : NEW_ACT;
};

/**
 * Part E1: true when this rule holds the act at this place. This is the one sample test of every held act.
 *
 * A rule with no sample holds every act. A sample of one in N holds the Nth. A sample that cannot place the act holds
 * it, because the other answer lets every act through.
 */
export function sampleWaits(rule: Pick<repo.RuleRow, "setting">, place: number | null): boolean {
  const sampleOneIn = rule.setting?.sampleOneIn;
  if (sampleOneIn === undefined || place === null) return true;
  return place % sampleOneIn === 0;
}

/**
 * Part E1: true when this rule holds an act that counts from its own rows. A rule with no sample holds every act, and
 * reads no place. A rule with a sample reads the place of the act from `place`, and `sampleWaits` decides.
 */
export async function sampleHolds(rule: Pick<repo.RuleRow, "setting">, place: () => Promise<number | null>): Promise<boolean> {
  if (rule.setting?.sampleOneIn === undefined) return true;
  return sampleWaits(rule, await place());
}

/** The scope of the count of acts that a rule's sample reads: its function, or `organization`. */
const sampleScopeOf = (rule: Pick<repo.RuleRow, "businessFunctionId">): string => rule.businessFunctionId ?? "organization";

/**
 * Part E1: a held act that took a place did not happen, so its place goes back. The rule row names the act and the
 * scope. Nothing goes back for an act with no place.
 */
export async function giveBackPlace(db: Executor, companyId: string, ruleId: string, place: number | null): Promise<void> {
  if (place === null) return;
  const rule = await repo.findRule(db, companyId, ruleId);
  if (rule?.act) await repo.giveBackOneAct(db, companyId, rule.act, sampleScopeOf(rule), place);
}

/** A rule that holds an act, with the place of the act in its sample. */
export type SampledRule<R extends repo.RuleRow = repo.RuleRow> = R & { samplePlace: number | null };

/**
 * Part E1: the hold of an act with no sequence of its own, such as a tool call, a hire or a cancel. Null when no rule
 * holds it, or when the sample lets it through.
 *
 * A new act adds one to the count of its kind for the rule's scope, and takes that count as its place. A deliverable,
 * a preview, a merge, a close and a plan count from their own rows, and call `sampleWaits` with that place.
 */
export async function sampledHold<R extends repo.RuleRow>(tx: Executor, companyId: string, rule: R | null, place: SamplePlace): Promise<SampledRule<R> | null> {
  if (!rule || rule.act === null) return null;
  // Only a rule with a sample needs a place. A rule with no sample holds every act and writes no count.
  let at: number | null = null;
  if (place.kind === "at") at = place.place;
  else if (rule.setting?.sampleOneIn !== undefined) {
    const scope = sampleScopeOf(rule);
    at = place.kind === "preview"
      ? await repo.nextActPlace(tx, companyId, rule.act, scope)
      : await takePlace(tx, companyId, rule.act, scope, place);
  }
  return sampleWaits(rule, at) ? { ...rule, samplePlace: at } : null;
}

/** The next place of the act in the scope. A place that an earlier try took is read again, and the count stays. */
async function takePlace(tx: Executor, companyId: string, act: NonNullable<repo.RuleRow["act"]>, scope: string, place: Extract<SamplePlace, { kind: "new" }>): Promise<number> {
  const key = `${act}:${scope}`;
  const earlier = place.taken?.get(key);
  if (earlier !== undefined) return earlier;
  const next = await repo.countOneAct(tx, companyId, act, scope);
  place.taken?.set(key, next);
  return next;
}

/** Every request quotes the rule that holds it after these words. */
export const RULE_SAYS = "The rule says: ";

/**
 * The detail of a request, with the quote of the rule written again from `text`. The quote runs from the last
 * "The rule says: " to the end. The old quote can be any text.
 */
export function quoteRule(detail: string, text: string): string {
  const at = detail.lastIndexOf(RULE_SAYS);
  if (at < 0) return `${detail}\n\n${RULE_SAYS}${text}`;
  return `${detail.slice(0, at)}${RULE_SAYS}${text}`;
}

/** The words for the act a rule holds, from the deliverable type: `Send out the short video`. */
const actWords = (label: string | null) => (label ? `Send out the ${label.toLowerCase()}` : "Send out the deliverable");

/** What the agent reads when a person must answer. It names no request id: an agent copied the id into its task, and a person cannot use one. */
const refusalOf = (sentence: string) => `${sentence} The task stays in review and shows the boss this request. You are woken when the boss approves. Do not block the task for it. Go on with your other work.`;

/**
 * The hold a rule puts on a deliverable.
 *
 * A rule with the act `send_out_deliverable` holds the resolve of a deliverable. An agent that sends one out gets
 * a 409 and an approval a person decides. Owner actions use the same review as agent actions.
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

  /** What one rule answers for one task. A sample places the task among the deliverables of its type. */
  async function decide(tx: Executor, companyId: string, rule: repo.RuleRow | null, taskId: string | null): Promise<HoldDecision> {
    if (!rule) return "allow";
    if (rule.setting?.sampleOneIn === undefined) return "wait";
    const [task] = taskId === null ? [] : await tx.select({ id: tasks.id, businessFunctionId: tasks.businessFunctionId, workProductId: tasks.workProductId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
    return decideFor(tx, companyId, rule, task ?? null);
  }

  /**
   * May a deliverable of this function go out?
   *
   * `allow` when no active rule holds it. `wait` for a rule that holds every one. A rule on a sample of one in N
   * waits on every Nth task and lets the rest go.
   */
  async function checkWithin(tx: Executor, companyId: string, businessFunctionId: string, taskId: string | null): Promise<HoldDecision> {
    return decide(tx, companyId, await holdOf(tx, companyId, businessFunctionId), taskId);
  }

  /** Count one decision on the rule an approval came from, on the caller's transaction. See `recordDecisionWithin`. */
  const recordWithin = (tx: Executor, companyId: string, ruleId: string, decision: "clean" | "change"): Promise<Rule | null> => recordDecisionWithin(tx, log, companyId, ruleId, decision);

  /**
   * Part 3, Task 3.3: the hold on done for a deliverable task, on the caller's transaction.
   *
   * The done of the last task before a terminal stage sends its work product out (spec 2026-11-03, rule 7). An
   * active `send_out_deliverable` rule of its function holds that. This also checks the final delivery task. Null when nothing holds the task.
   *
   * Task 3.14: on a hold it opens an `approve` request on the task, carrying the act, or it uses the one already
   * open. A try after a change was asked sends the same request back to the person. The caller keeps the task open
   * and answers the refusal after its transaction commits.
   */
  async function guardTaskWithin(tx: Executor, companyId: string, task: TaskRow, actor: RequestActor | null, offer?: ReviewOffer, move?: DeliveryMove, forDispatch = false): Promise<TaskHold | null> {
    if (!task.workProductId) return null;
    // Only a done that sends a work product out is held. Other work stays inside the organization.
    if (!move && !forDispatch && !(await wouldSendOut(tx, task))) return null;
    const [type] = await tx
      .select({ title: deliverableTitleSql(), functionId: workProducts.businessFunctionId, label: deliverableTypes.label, fields: deliverableTypes.fields, isDeliverable: deliverableTypes.isDeliverable })
      .from(workProducts)
      .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
      .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, task.workProductId)))
      .limit(1);
    const label = type?.label ?? null;
    if (!type?.isDeliverable) return null;
    const rule = await holdOf(tx, companyId, type.functionId);
    const work = await findWorkProduct(tx, companyId, task.workProductId, { lock: true });
    const delivery = work && await deliveryScopeForProduct(tx, work);
    const needsReceipt = !!work && !!delivery && await requiresScopedDeliveryReceipt(tx, work, delivery);
    if (!rule && !needsReceipt) return null;
    const ruleId = rule?.id ?? null;
    if (forDispatch && delivery && work) {
      const revisionId = await currentDeliverableRevisionId(tx, companyId, work.id);
      const approved = await currentDeliveryDecision(tx, companyId, work.id, revisionId, rule);
      const effect = approved?.payload.effect as ApprovePayload["effect"];
      if (revisionId && effect?.kind === "send_out" && isDeepStrictEqual(effect.scope, delivery) &&
        (!needsReceipt || approved?.resolvedByKind === "user")) {
        await assertDeliveryMaterial(tx, work, revisionId, delivery);
        return null;
      }
    }
    /*
     * A person approves what they can see. On 2026-11-19 the Editor rendered a Short and never handed it over. The
     * Reviewer's done opened "Send out the video", and the review page showed the script and no video. On 2026-11-22
     * the page played a 10 s working clip (MYORGA-818). For a type that declares its media, the newest version must
     * name its file, whatever else is attached. After the person sent a version back, the next request needs another
     * file, or a version that says sameFile (MYORGA-801). A type with a file field and no declared media needs any
     * handed-over file. A written type delivers its document, which the review page always shows.
     */
    await assertSignOffMediaWithin(tx, companyId, task.id);
    await assertChangedFile(tx, companyId, task.id);
    const declared = await deliverableMediaOf(tx, companyId, task.workProductId!);
    const takesAFile = !declared && (type?.fields ?? []).some((field) => (field as { kind?: string }).kind === "file");
    const [shown] = !takesAFile ? [{ id: "" }] : await tx
      .select({ id: artifacts.id })
      .from(artifacts)
      .where(and(eq(artifacts.companyId, companyId), or(eq(artifacts.workProductId, task.workProductId!), inArray(artifacts.taskId, tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.workProductId, task.workProductId!))))))
      .limit(1);
    if (!shown) throw new ConflictError(`${actWords(label)} needs the boss's approval, and the boss sees only what was handed over. Nothing was handed over for this work product. Call hand_over with the path of the finished file and workProductId ${task.workProductId}. Then mark this task done again.`, { code: "nothing_to_approve", taskId: task.id, workProductId: task.workProductId });
    // A second try waits for the request the first opened. Two requests for one act ask the person twice.
    // It is read before the sample, because later sends move the count and must not let a held task go.
    const open = await findOpenApproveForTaskEffect(tx, companyId, "send_out", task.id, delivery);
    const revision = await currentDeliverableRevisionOfTask(tx, companyId, task.id, { lock: true });
    if (!open && revision) {
      const [other] = await tx.select({ id: taskInteractions.id }).from(taskInteractions)
        .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
        .where(and(eq(taskInteractions.companyId, companyId), eq(tasks.workProductId, task.workProductId),
          eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"),
          sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`,
          sql`${taskInteractions.payload}->>'revisionId' = ${revision.revisionId}`,
          sql`coalesce(${taskInteractions.payload}->'effect'->'scope','null'::jsonb) = ${JSON.stringify(delivery)}::jsonb`,
          sql`coalesce(${taskInteractions.payload}->>'checkpoint', ${taskInteractions.payload}->>'reviewedDocument') is null`)).limit(1);
      if (other) return { ruleId, requestId: other.id, refusal: "The current revision is waiting for its delivery review." };
    }
    const approval = await currentDeliveryDecision(tx, companyId, task.workProductId, revision?.revisionId ?? null, rule);
    const approvedEffect = approval?.payload.effect as ApprovePayload["effect"];
    if (!open && approval && approvedEffect?.kind === "send_out" &&
        isDeepStrictEqual(approvedEffect.scope ?? null, delivery) && (!needsReceipt || approval.resolvedByKind === "user")) return null;
    if (!open && !needsReceipt && (await decideFor(tx, companyId, rule, { ...task, businessFunctionId: type.functionId })) !== "wait") return null;

    if (!revision) return { ruleId, preparation: { revisionId: null },
      refusal: "Write the deliverable revision before asking the owner to authorize delivery." };
    const authorId = actor?.kind === "agent" ? actor.id : task.assigneeKind === "agent" ? task.assigneeId : null;
    if (!authorId && revision) throw new ConflictError("Assign an agent to prepare the delivery review.");
    const act = actWords(label);
    // The person reads what an approval starts: the stage it goes to and who works it there.
    const next = await nextStageOf(tx, task);
    if (offer && (!revision || offer.revisionId !== revision.revisionId)) throw new ConflictError("The work changed. Read the current revision before asking for approval.");
    const existingThread = await existingReviewThread(tx, companyId, task.workProductId, task.id, "send_out");
    if (offer?.threadId && offer.threadId !== existingThread) throw new ConflictError("This review belongs to another conversation.");
    const [last] = existingThread ? await tx.select({ id: requestThreadAttempts.id, status: requestThreadAttempts.status })
      .from(requestThreadAttempts).innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
      .where(eq(requestThreadAttempts.threadId, existingThread)).orderBy(desc(requestThreadMessages.sequence)).limit(1) : [];
    if (last?.status === "answered" && (!offer || offer.expectedAttemptId !== last.id || offer.threadId !== existingThread)) {
      throw new ConflictError("Answer the boss in this conversation. Retry completion with reviewOffer, the threadId and expectedAttemptId below.", { threadId: existingThread, expectedAttemptId: last.id, revisionId: revision?.revisionId });
    }
    if (offer?.expectedAttemptId && offer.expectedAttemptId !== last?.id && !open) throw new ConflictError("This review has changed. Read the latest reply.");
    const [policy] = await tx.select({ review: pipelineStages.review, final: terminalStagePredicate() }).from(workProducts)
      .innerJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
      .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, task.workProductId)));
    if (!open && policy?.review?.material === "preview" && (!offer?.previewUrl || !revision)) {
      return { ruleId, preparation: { revisionId: revision?.revisionId ?? null }, refusal: "Prepare the preview for this revision. Retry completion with its URL, revisionId and your message in reviewOffer." };
    }
    const starts = delivery?.operation === "manual_handoff" && delivery.actor === "owner"
      ? " The boss delivers the approved version. Approval does not publish it."
      : next ? (next.owner ? ` Approve moves it to ${next.name}, and ${next.owner} gets the task${next.description ? `: ${next.description.replace(/[.!?]+$/, "")}` : ""}.` : ` Approve moves it to ${next.name}, and it goes out.`) : "";
    const sentence = `${act} waits for the boss.${starts} ${rule ? `The rule says: ${rule.text}` : "The delivery plan requires approval."}`;
    const refusal = refusalOf(sentence);
    const title = type?.title || label || task.title;
    const reviewSubject = `Review ${title}`;
    const reviewBody = delivery?.operation === "manual_handoff"
      ? `Please review ${title}. If you approve, you’ll deliver it yourself. The team won’t publish it.`
      : next
      ? `Review this version of ${title}. Approving moves it to ${next.name}.`
      : `Review this version of ${title} and approve it when it is ready.`;
    const offerReview = async (request: TaskInteraction) => {
      if (!(request.payload as ApprovePayload).revisionId) return;
      const source = { kind: "interaction", id: request.id };
      const thread = await findRequestThreadBySource(tx, companyId, source);
      const attempt = thread && await getOpenRequestAttempt(tx, thread.id);
      if (attempt?.sourceId === request.id) return;
      await deps.requests.publishExistingReviewWithin(tx, companyId, authorId!, request, {
        ...(offer ?? { subject: reviewSubject, body: reviewBody, deliveryKey: newId() }), ...(thread ? { threadId: thread.id } : {}),
      }, { ruleId, requestId: request.id }, !offer);
    };
    if (open) {
      // A try after a change asked is the change made. The same request goes back to the person.
      const thread = await findRequestThreadBySource(tx, companyId, { kind: "interaction", id: open.id });
      const live = thread && await getOpenRequestAttempt(tx, thread.id);
      if (open.status === "change_requested") {
        await offerReview(await deps.requests.reopenWithin(tx, companyId, open.id));
      } else if (!live) {
        await deps.requests.refreshApprovalWithin(tx, companyId, open.id, open.payload as ApprovePayload);
        const refreshed = await findInteraction(tx, companyId, open.id);
        if (refreshed) await offerReview(toTaskInteraction(refreshed));
      }
      return { refusal, ruleId, requestId: open.id };
    }
    const opened = await deps.requests.requestApprovalWithin(
      tx,
      companyId,
      task.id,
      {
        title: reviewSubject,
        detail: reviewBody,
        effect: { kind: "send_out", taskId: task.id, ...(move ? { move } : (policy?.final || forDispatch) ? { resumeDelivery: true } : {}) },
        ...(ruleId ? { ruleId } : {}),
        subject: { kind: "task_action", action: act, taskIdentifier: task.identifier, taskTitle: task.title, taskId: task.id },
      },
      authorId ? { kind: "agent", id: authorId } : null,
      actor?.runId ?? null,
    );
    await offerReview(opened);
    log.info("a rule held a deliverable task", { companyId, taskId: task.id, businessFunctionId: task.businessFunctionId, ruleId, requestId: opened.id });
    return { refusal, ruleId, requestId: opened.id };
  }

  /**
   * A person declines the offer to hold a sample. The rule and its count stay as they are.
   *
   * The product waits 30 days before it offers again. A decline of an offer the product is not making gets 409.
   */
  async function declineOffer(companyId: string, ruleId: string): Promise<Rule> {
    const declined = await db.transaction(async (tx) => {
      const row = await repo.findRule(tx, companyId, ruleId);
      if (!row) throw new NotFoundError("This organization has no rule with that id", { ruleId });
      if (row.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId });
      const counts = await offerCountsOf(tx, companyId);
      const offered = offerFor({ ...repo.toRule(row), lastApprovedTool: row.lastApprovedTool }, counts.of(row.businessFunctionId));
      if (offered.length === 0) throw new ConflictError("This rule has no offer to decline.", { code: "no_offer", ruleId, cleanInARow: row.cleanInARow });
      const updated = await repo.markOffered(tx, row.id, new Date());
      if (!updated) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId });
      log.info("a person declined an offer to hold a sample", { companyId, ruleId, cleanInARow: row.cleanInARow });
      return withOffer(updated, counts);
    });
    return (await withLiveOffers(db, companyId, [declined]))[0]!;
  }

  /**
   * Task A5: a person accepts the offer to allow the tool of the last approval. It sets the tool to Allow for the
   * rule's function. A rule for every team holds the act in every team and counts the yeses of every team, so its
   * offer is for every team, and the row is for every team. It writes no rule, and the rule and its count stay.
   *
   * An offer the product is not making now gets 409, as a decline does.
   */
  async function acceptAllowTool(companyId: string, ruleId: string, by: Actor): Promise<Rule> {
    const { rule, scope, release } = await db.transaction(async (tx) => {
      const row = await repo.findRule(tx, companyId, ruleId);
      if (!row) throw new NotFoundError("This organization has no rule with that id", { ruleId });
      if (row.retiredAt) throw new ConflictError("A later change replaced this rule. Change the current rule.", { ruleId });
      const [live] = await withLiveOffers(tx, companyId, [withOffer(row, await offerCountsOf(tx, companyId))]);
      const offer = live!.offers.find((one) => one.kind === "allow_tool");
      if (offer?.kind !== "allow_tool" || offer.tool.connectionId === null || offer.tool.toolName === null) throw new ConflictError("This rule has no offer to allow a tool.", { code: "no_offer", ruleId });
      if (!(await findConnection(tx, companyId, offer.tool.connectionId))) throw new ConflictError("The connection of this tool is gone, so the tool cannot be allowed.", { ruleId, connectionId: offer.tool.connectionId });
      const toolName = offer.tool.applicationKey === "composio" ? offer.tool.toolName.toUpperCase() : offer.tool.toolName;
      const scope = { companyId, businessFunctionId: row.businessFunctionId, connectionId: offer.tool.connectionId, toolName };
      await setPermission(tx, { ...scope, permission: "allow", setBy: { kind: "person", id: by.id } });
      await insertAuditEvent(tx, { id: newId(), companyId, type: "permission_set", outcome: "success", actorKind: by.kind, actorId: by.id, connectionId: scope.connectionId, toolName, details: { permission: "allow", businessFunctionId: scope.businessFunctionId, toolName, ruleId } });
      // The calls on this connection that wait are read again with the new row, through `holdNowWithin`.
      const release = deps.heldCalls ? await deps.heldCalls.releaseCallsOfToolWithin(tx, companyId, scope.connectionId) : null;
      return { rule: live!, scope, release };
    });
    log.info("a person set a tool to Allow from the offer of a rule", { companyId, ruleId, businessFunctionId: scope.businessFunctionId, connectionId: scope.connectionId, toolName: scope.toolName });
    if (release && deps.heldCalls) await deps.heldCalls.releaseCallsOfToolAfter(companyId, ruleId, release);
    return (await withLiveOffers(db, companyId, [rule]))[0]!;
  }

  /**
   * Send out every deliverable whose approval waited longer than its rule allows.
   *
   * The rule's `publishAfterHours` sets the wait. The rule as it is now decides, so a person who changes the hours
   * changes when the approval goes. Only a pending approval goes: a person who asked for a change has answered.
   *
   * The system approves it, so the decision does not count as a clean approval. The request keeps the sentence that
   * says why it went as its note. Returns how many went out.
   */
  async function sendOutOverdue(now: Date): Promise<number> {
    /** The hours the rule allows now, or null when the rule sends nothing out on its own. */
    const hoursOf = async (companyId: string, ruleId: unknown): Promise<{ hours: number; ruleId: string } | null> => {
      if (typeof ruleId !== "string") return null;
      const rule = await currentRuleOf(db, companyId, ruleId);
      const hours = rule?.status === "active" && rule.act === "send_out_deliverable" ? rule.setting?.publishAfterHours : undefined;
      return hours === undefined || !rule ? null : { hours, ruleId: rule.id };
    };
    const sentenceOf = (hours: number) => `Nobody answered in ${hours} hours, so it went out as the rule says.`;
    let sent = 0;

    // Task 3.14: a held deliverable task waits on an `approve` request.
    // The read computes each due time from the rule. A batch holds only due rows, so an old row cannot hide a due one.
    for (const request of await listOverdueRuleRequests(db, now, SWEEP_BATCH_200)) {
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

    return sent;
  }

  return {
    checkWithin,
    recordDecisionWithin: recordWithin,
    guardTaskWithin,
    declineOffer,
    acceptAllowTool,
    sendOutOverdue,

    /** The same answer as `checkWithin`, on its own read. */
    check(companyId: string, businessFunctionId: string, taskId: string | null): Promise<HoldDecision> {
      return checkWithin(db, companyId, businessFunctionId, taskId);
    },
  };
}

export type RuleHoldService = ReturnType<typeof createRuleHoldService>;
