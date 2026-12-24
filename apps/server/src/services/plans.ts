import { isNewTeamName } from "@hindsightai/shared";
import { isDeepStrictEqual } from "node:util";
import { resolvePlanDelivery } from "./delivery-scope";
import { functionDefinition } from "../repos/function-definition";
import { and, desc, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import { businessFunctions, newId, requestThreads, taskInteractions, teams, type Database, type Executor, type Tx } from "@hindsightai/db";
import { PLAN_DOCUMENT, AGENT_ROLES, PLAN_MAX_CHARS, type SolutionRole, type ApprovePayload, type BusinessFunctionPlan, type PlanAcceptedNow, type PlanApprovalCreate, type PlanHire, type PlanWrite, type PlanWritten, type RequestEffect, type TaskInteraction } from "@hindsightai/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { reach } from "./milestones";
import { activeNorthStarOf, northStarShown } from "./north-stars";
import { findFunction, findFunctionForUpdate } from "../repos/business-functions";
import { functionOfAgent, leadOfFunction } from "../repos/function-of-task";
import * as documentRepo from "../repos/documents";
import { withOpenRequestAndFunction } from "./held-acts";
import { retryOnLockConflict } from "../db/errors";
import { findRun } from "../repos/runs";
import { appendRequestAttempt, appendRequestMessage, closeRequestAttemptForSource, findRequestThreadBySource } from "../repos/request-threads";
import { planDecisionText, planNotice } from "./request-thread-notices";
import { interactionRequestActions } from "./request-thread-authorship";
import { findOpenApproveForEffect, toTaskInteraction, updateInteraction, type InteractionRow } from "../repos/interactions";
import { insertActivity } from "../repos/task-activity";
import { moveTeamSlug, teamSlugsTaken } from "../repos/teams";
import { listHoldingRules, NO_RULES, type RuleRow } from "../repos/rules";
import { sampleHolds, strictestOf } from "./rule-holds";
import type { AgentApiService, BoundAgent } from "./agent-api";
import type { DocumentService } from "./documents";
import type { InteractionService } from "./interactions";
import { planTaskIdWithin } from "./getting-started";
import { linkOf, NO_REASON_LINK, reasonColumnsOf } from "./reason-links";
import { freeSlug, slugFor, teamSlugFor } from "./solutions";

/** The refusal an agent reads when it is not the lead of the function. */
export const ONLY_THE_LEAD_WRITES_THE_PLAN = "Only the team lead writes the plan. Tell the lead what should change.";
export const PLAN_NEEDS_REASON = "Say why the plan changed.";
/** The refusal of `tests` in write_plan once the plan is accepted. Part C5: change_testing changes it. */
export const TESTING_IS_SET = "Testing is set. Turn it on or off with change_testing. The rules decide whether the boss approves.";
export const PLAN_TOO_LONG = "The plan is too long. Keep it under 20,000 characters.";
/** Part C4: the refusal of a hire while a rule holds the plan of the hiring agent's function. */
export const HIRE_BEFORE_PLAN = (ruleText: string) => `A rule holds every hire until the plan is accepted. The rule says: ${ruleText} Write the plan with write_plan, then ask for approval with request_plan_approval.`;
/** Part C4: what the lead reads when no rule holds the plan, and the server accepts it at once. */
/** Part C4: the note on the plan task when the server accepts the plan at once. */
const ACCEPTED_WITH_NO_RULE = "The plan was accepted. No rule holds it.";
export const PLAN_ACCEPTED_NOW = "No rule holds the plan, so the plan is accepted.";

/** The refusals of a plan while the function has no north star that the boss confirmed. Each one says what the lead does next. */
export const NORTH_STAR_FIRST = "The function has no north star yet. Propose it with propose_north_star_change and wait for the boss to confirm it. Request approval after that.";
export const NORTH_STAR_WAITS = "The north star you proposed waits on the boss. Request approval after the boss confirms it.";
export const NORTH_STAR_SENT_BACK = "The boss sent the north star back with a note. Change what the note says and propose it again with propose_north_star_change. Request approval after the boss confirms it.";

export const PLAN_NEEDS_TEXT = "The plan has no text. Send the whole plan in body.";
export const WRITE_THE_PLAN_FIRST = "Write the plan before you ask.";

/** Part F: true when the body has a line that is not a heading. The server checks no heading. */
export function planHasText(body: string): boolean {
  return body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .some((line) => line.trim().length > 0 && !/^ {0,3}#{1,6}(\s|$)/.test(line));
}

/** The function whose pipeline this is, or null. */
export async function functionOfPipeline(db: Executor, companyId: string, pipelineId: string): Promise<string | null> {
  const [row] = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.pipelineId, pipelineId))).limit(1);
  return row?.id ?? null;
}

/**
 * Part 9, Task 9.1: what every agent write of a plan must pass. The lead writes it, with a reason, with text and
 * within the limit. Part F: the server checks no heading. Both doors use it: `write_plan` and `upsert_document` with
 * key `plan`.
 */
export async function assertPlanWrite(db: Executor, companyId: string, agentId: string, pipelineId: string, body: string, reason: string | undefined): Promise<void> {
  const functionId = await functionOfPipeline(db, companyId, pipelineId);
  // An agent that reads outside text could be steered into rewriting the whole team's instructions. So only the lead writes it.
  if (!functionId || (await leadOfFunction(db, companyId, functionId)) !== agentId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
  if (!reason?.trim()) throw new ValidationError(PLAN_NEEDS_REASON, { fields: [{ path: "reason", message: "required for the plan" }] });
  if (!planHasText(body)) throw new ValidationError(PLAN_NEEDS_TEXT, { fields: [{ path: "body", message: "no text" }] });
  if (body.length > PLAN_MAX_CHARS) throw new ValidationError(PLAN_TOO_LONG, { fields: [{ path: "body", message: `at most ${PLAN_MAX_CHARS} characters` }] });
}

/**
 * No plan before the boss confirms the north star. A north star is written only once it is confirmed, so the function
 * has a confirmed one when it has an active one. With none, the refusal says whether a proposal waits on the boss,
 * came back with a note, or was never made.
 */
/**
 * The agents the lead says it hires next, each with the name the card shows. A role is a role of the function's
 * catalog entry, or a kind of agent that hire_agent takes. Any other role is refused, and so is the lead's own.
 */
function hiresOf(roles: readonly SolutionRole[], hires: readonly PlanHire[]): { role: string; name: string }[] {
  const keys = roles.filter((role) => !role.lead).map((role) => role.key);
  return hires.map((hire, index) => {
    const path = `hires.${index}.role`;
    const role = roles.find((candidate) => candidate.key === hire.role);
    if (role?.lead) throw new ValidationError("You are the lead, and you are hired already. Leave your own role out of hires.", { fields: [{ path, message: "the lead's own role" }] });
    if (role) return { role: role.key, name: hire.name ?? role.name };
    const kinds = AGENT_ROLES as readonly string[];
    if (!kinds.includes(hire.role)) {
      const ofEntry = keys.length > 0 ? `a role of your team's catalog entry (${keys.join(", ")}) or ` : "";
      throw new ValidationError(`No role called ${hire.role}. Give ${ofEntry}a kind of agent that hire_agent takes (${kinds.join(", ")}).`, { fields: [{ path, message: "not a role of the entry or a kind of agent" }] });
    }
    if (!hire.name) throw new ValidationError(`Give a name for the ${hire.role} you hire. Only a role of your team's catalog entry has a name already.`, { fields: [{ path: `hires.${index}.name`, message: "required for this role" }] });
    return { role: hire.role, name: hire.name };
  });
}

export async function assertNorthStarConfirmed(db: Executor, companyId: string, businessFunctionId: string): Promise<void> {
  if (await activeNorthStarOf(db, companyId, businessFunctionId)) return;
  const proposal = await findOpenApproveForEffect(db, companyId, "change_north_star", "businessFunctionId", businessFunctionId);
  const message = proposal?.status === "pending" ? NORTH_STAR_WAITS : proposal ? NORTH_STAR_SENT_BACK : NORTH_STAR_FIRST;
  throw new ConflictError(message, { code: "north_star_not_confirmed", businessFunctionId, ...(proposal ? { requestId: proposal.id } : {}) });
}

/** The hiring agent, as `assertMayHire` reads it. */
export interface Hirer {
  id: string;
  teamId: string | null;
  businessFunctionId: string | null;
}

/**
 * Part C4: where this function's plan sits among the plans of the organization. The count is the functions made
 * before this one whose plan was accepted, or that had a request to accept it, then this one. A later function never
 * moves the place of an earlier one. A function made by hand has no plan revision, so it does not count.
 */
async function planPositionOf(db: Executor, companyId: string, businessFunctionId: string): Promise<number> {
  const [own] = await db.select({ createdAt: businessFunctions.createdAt }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId))).limit(1);
  if (!own) return 1;
  const asked = db
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'accept_plan'`, sql`${taskInteractions.payload}->'effect'->>'businessFunctionId' = ${businessFunctions.id}::text`));
  // Rows made at the same instant are ordered by id, which is time-ordered.
  const earlier = or(lt(businessFunctions.createdAt, own.createdAt), and(eq(businessFunctions.createdAt, own.createdAt), lt(businessFunctions.id, businessFunctionId)));
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), earlier, or(isNotNull(businessFunctions.planAcceptedRevisionId), sql`exists (${asked})`)));
  return (row?.count ?? 0) + 1;
}

/**
 * Part C4: the rule that holds the acceptance of this function's plan, or null when none does.
 *
 * It is the strictest active rule with the act `accept_plan`. A rule with a sample of one in N holds the Nth plan of
 * the organization. With no rule, the server accepts the first written plan at once.
 */
export async function planHold(db: Executor, companyId: string, businessFunctionId: string, ignore: ReadonlySet<string> = NO_RULES): Promise<RuleRow | null> {
  const rule = strictestOf(await listHoldingRules(db, companyId, businessFunctionId, "accept_plan", ignore));
  if (!rule) return null;
  return (await sampleHolds(rule, () => planPositionOf(db, companyId, businessFunctionId))) ? rule : null;
}

/**
 * Part 9, Task 9.3: an agent of a function whose plan waits for the person hires nobody.
 *
 * Part C4: the plan waits only while a rule with the act `accept_plan` holds it. With no such rule, the hire goes on
 * under the other rules.
 *
 * Functional teams, Task 9: the check reads only the hirer's function. That is the function the hirer leads, else
 * the hirer's `business_function_id`. So the second function of a team does not stop the hires of the first. An
 * agent with neither is checked against every function of its team, as before. An agent on no team passes.
 */
export async function assertMayHire(db: Executor, companyId: string, hirer: Hirer | null): Promise<void> {
  if (!hirer) return;
  const functionId = await functionOfAgent(db, companyId, hirer);
  const scope = functionId ? eq(businessFunctions.id, functionId) : hirer.teamId ? eq(businessFunctions.teamId, hirer.teamId) : null;
  if (!scope) return;
  const waiting = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), scope, eq(businessFunctions.optionalPlanning, false), sql`${businessFunctions.planAcceptedAt} is null`));
  for (const fn of waiting) {
    const rule = await planHold(db, companyId, fn.id);
    if (rule) throw new ConflictError(HIRE_BEFORE_PLAN(rule.text), { code: "plan_not_accepted", businessFunctionId: fn.id, ruleId: rule.id });
  }
}

/** An accepted plan takes precedence over a newer duplicate withdrawn in the same transaction. */
async function planRequest(db: Executor, companyId: string, businessFunctionId: string) {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'accept_plan'`,
        sql`${taskInteractions.payload}->'effect'->>'businessFunctionId' = ${businessFunctionId}`,
      ),
    )
    .orderBy(desc(sql`${taskInteractions.status} = 'accepted'`), desc(taskInteractions.createdAt), desc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/** The statuses of a request that the boss decided on. */
const DECIDED: readonly string[] = ["change_requested", "accepted", "rejected"];

export interface PlanServiceDeps {
  db: Database;
  log: Logger;
  documents: Pick<DocumentService, "get">;
  agentApi: Pick<AgentApiService, "upsertDocument">;
  interactions: Pick<InteractionService, "requestApprovalWithin" | "reopenWithin">;
}

export function createPlanService(deps: PlanServiceDeps) {
  const { db, log } = deps;

  async function requireFunction(companyId: string, businessFunctionId: string) {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
    return fn;
  }

  /** The function's plan document, or null when it has none. */
  async function planDocument(companyId: string, pipelineId: string | null, ex: Executor = db) {
    if (!pipelineId) return null;
    return (await documentRepo.listDocumentsByOwner(ex, companyId, "pipeline", pipelineId)).find((row) => row.key === PLAN_DOCUMENT.key) ?? null;
  }

  /**
   * The revision that the card compares the plan with: the one that the boss last decided on. The newest request
   * holds it. A request that the boss decided on showed that revision. A request that still waits, or that the boss
   * decided on at the current revision, keeps the revision it compared with. Null before the first decision.
   *
   * Run of 2026-11-30: the lead wrote the plan 2 times before it asked. The card compared revision 2 with revision 1,
   * which the boss never saw.
   */
  async function decidedRevisionOf(companyId: string, businessFunctionId: string, documentId: string, currentNumber: number, ex: Executor) {
    const request = await planRequest(ex, companyId, businessFunctionId);
    const shown = (request?.payload as { subject?: { kind?: string; revisionNumber?: number; previousRevisionNumber?: number | null } } | undefined)?.subject;
    if (!request || shown?.kind !== "plan" || shown.revisionNumber === undefined) return null;
    const decided = DECIDED.includes(request.status) && shown.revisionNumber !== currentNumber;
    const number = decided ? shown.revisionNumber : (shown.previousRevisionNumber ?? null);
    return number === null ? null : documentRepo.findRevisionByNumber(ex, companyId, documentId, number);
  }

  /** What the plan card shows and what a yes accepts: the current revision of the plan, and the rule that holds it. */
  async function approvalPayloadOf(companyId: string, fn: typeof businessFunctions.$inferSelect, ex: Executor = db, rule: RuleRow | null = null): Promise<ApprovePayload> {
    const doc = await planDocument(companyId, fn.pipelineId, ex);
    const revision = doc?.currentRevisionId ? await documentRepo.findRevisionById(ex, companyId, doc.currentRevisionId) : null;
    // A plan with headings and no text counts as no plan.
    if (!doc || !revision || !planHasText(revision.body)) throw new ValidationError(WRITE_THE_PLAN_FIRST, { field: "body" });
    const previous = await decidedRevisionOf(companyId, fn.id, doc.id, revision.revisionNumber, ex);
    const star = await activeNorthStarOf(ex, companyId, fn.id);
    const deliveryScopes = await resolvePlanDelivery(ex, fn, revision.id);
    const deliveryDetail = deliveryScopes.map(scope => {
      const action = { manual_handoff: "Hand the work to the owner", upload_draft: "Upload a draft", publish: "Publish the approved revision" }[scope.operation];
      return `${action}${scope.operation === "manual_handoff" ? "" : " (requires separate authorization)"}. Destination: ${scope.destination}. Account: ${scope.account}. ${scope.blocker ?? `Method: ${scope.method}.`}`;
    }).join("\n");
    const effect: RequestEffect = { kind: "accept_plan", deliveryScopes, businessFunctionId: fn.id, documentId: doc.id, revisionId: revision.id, ...(fn.testsAsked === null ? {} : { tests: fn.testsAsked }) };
    return {
      // The speed check of 2026-11-02, F3: the person accepts the name in the plan, so the request uses it.
      title: `Review the plan for ${fn.planName ?? fn.name}`,
      detail: (rule
        ? `${previous ? `Revision ${revision.revisionNumber}. ` : ""}Nobody is hired before you accept it, because a rule holds the plan. Ask for a change to send it back to the team lead with your note.\n\nThe rule says: ${rule.text}`
        : `Revision ${revision.revisionNumber}.`) + (deliveryDetail ? "\n\n" + deliveryDetail : ""),
      effect,
      ...(rule ? { ruleId: rule.id } : {}),
      subject: { kind: "plan", businessFunctionId: fn.id, documentId: doc.id, revisionNumber: revision.revisionNumber, title: doc.title, body: revision.body, previousBody: previous?.body ?? null, previousRevisionNumber: previous?.revisionNumber ?? null, northStar: star ? await northStarShown(ex, fn.id, star) : null, hires: fn.planHires ?? [] },
    };
  }

  // The function owns the decision. Keep its original task for delivery, even when another run revises the plan.
  async function replacePlanDecision(tx: Tx, open: InteractionRow, payload: ApprovePayload) {
    const { companyId, id } = open;
    if (open.status === "pending" && isDeepStrictEqual(open.payload, payload)) return toTaskInteraction(open);
    const request = open.status === "change_requested"
      ? await deps.interactions.reopenWithin(tx, companyId, id, { title: payload.title, payload })
      : toTaskInteraction((await updateInteraction(tx, id, { title: payload.title, payload }, "pending"))!);
    const source = { kind: "interaction", id };
    const thread = await findRequestThreadBySource(tx, companyId, source);
    if (!thread || payload.subject?.kind !== "plan" || payload.effect?.kind !== "accept_plan") return request;
    const revision = await documentRepo.findRevisionById(tx, companyId, payload.effect.revisionId);
    const body = planNotice(payload, revision?.summary) ?? payload.detail ?? payload.title;
    await closeRequestAttemptForSource(tx, companyId, source, "superseded", "replaced");
    await tx.update(requestThreads).set({ subject: payload.title }).where(eq(requestThreads.id, thread.id));
    const message = await appendRequestMessage(tx, companyId, thread.id, {
      deliveryKey: newId(), sender: { kind: "system", id: null, role: "System", team: null }, body,
    });
    await appendRequestAttempt(tx, { threadId: thread.id, messageId: message.id, actions: interactionRequestActions(request), source });
    return request;
  }

  /**
   * Part C4: no rule holds the plan, so the server accepts the current revision at once. It does what a person's yes
   * does. It throws a ValidationError while the plan is not written. Null when the plan was accepted.
   */
  async function acceptAtOnce(companyId: string, businessFunctionId: string): Promise<number | null> {
    return db.transaction(async (tx) => {
      const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId);
      if (!fn || fn.optionalPlanning || fn.planAcceptedAt) return null;
      const payload = await approvalPayloadOf(companyId, fn, tx);
      if (payload.effect?.kind !== "accept_plan") return null;
      await acceptWithin(tx, companyId, payload.effect);
      // The plan task shows the acceptance as it shows a person's yes. No person decided, so the row names no actor.
      // Part 3: the task of the plan step, which a cancel can replace. An older function has no step, so its title finds it.
      const planTaskId = await planTaskIdWithin(tx, companyId, fn);
      if (planTaskId) await insertActivity(tx, { id: newId(), companyId, taskId: planTaskId, actorKind: null, actorId: null, kind: "approval_decided", data: { status: "accepted", note: ACCEPTED_WITH_NO_RULE } });
      const revisionNumber = payload.subject?.kind === "plan" ? payload.subject.revisionNumber : null;
      log.info("no rule held the plan, so the server accepted it", { companyId, businessFunctionId, revisionNumber });
      return revisionNumber;
    });
  }

  /** The yes on a plan request, on the deciding transaction. The first acceptance stands. */
  async function acceptWithin(tx: Executor, companyId: string, effect: Extract<RequestEffect, { kind: "accept_plan" }>): Promise<void> {
    const fn = await findFunctionForUpdate(tx, companyId, effect.businessFunctionId);
    if (!fn) throw new Error("That business function no longer exists, so its plan was not accepted.");
    if (fn.optionalPlanning) throw new ConflictError("This function has no plan approval step.");
    if (fn.planAcceptedAt) return;
    /*
     * UX fixes, Task 5: the function takes the name the lead gave in the plan.
     *
     * Functional teams, Task 8: the team takes the name too when it holds only this function, and its name is
     * the function's name or "New team" with or without a number. A "Build your own" team starts as "New team". A team with another
     * name, such as "Marketing team", keeps it. A team with two functions keeps its name too.
     */
    const name = fn.planName && fn.planName !== fn.name ? fn.planName : fn.name;
    const currentScopes = await resolvePlanDelivery(tx, fn, effect.revisionId);
    if (effect.deliveryScopes && !isDeepStrictEqual(effect.deliveryScopes, currentScopes))
      throw new ConflictError("The delivery destination or access changed. Refresh the plan approval before accepting it.");
    const planDeliveryScopes = currentScopes.filter(scope => scope.operation === "manual_handoff");
    await tx.update(businessFunctions).set({ name, planDeliveryScopes, planAcceptedAt: new Date(), planAcceptedRevisionId: effect.revisionId, ...(fn.testsAsked === null ? {} : { hasArms: fn.testsAsked }), updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, fn.id)));
    await reach(tx, log, companyId, fn.id, "plan_accepted", { revisionId: effect.revisionId });
    if (name !== fn.name) {
      /*
       * The speed check of 2026-11-02, F3: the team kept the address `new-team-team` after it became "Sales
       * Battlecards". The team's address now follows the name, unless the boss set it by hand. The old address
       * redirects to the new one. The function keeps its slug.
       */
      const [team] = await tx.select({ name: teams.name, slug: teams.slug, slugSetByHand: teams.slugSetByHand }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
      const [held] = await tx.select({ count: sql<number>`count(*)::int` }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, fn.teamId)));
      const renames = team !== undefined && held?.count === 1 && (team.name === fn.name || isNewTeamName(team.name));
      if (renames && team.slugSetByHand) {
        // The boss chose the team's address in its settings. The team takes the name and keeps that address.
        await tx.update(teams).set({ name, updatedAt: new Date() }).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
      } else if (renames) {
        // The old address is kept, so a link to it opens the team at the new one. Old slugs of other teams are taken.
        const slug = freeSlug(teamSlugFor(slugFor(name, fn.slug)), await teamSlugsTaken(tx, companyId, fn.teamId)).slug;
        await moveTeamSlug(tx, companyId, fn.teamId, team.slug, slug);
        await tx.update(teams).set({ name, slug, updatedAt: new Date() }).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
      }
    }
  }

  return {
    /** The plan as the screens read it: the document, whether the person accepted it, and the corresponding request. */
    async get(companyId: string, businessFunctionId: string): Promise<BusinessFunctionPlan> {
      const fn = await requireFunction(companyId, businessFunctionId);
      const doc = await planDocument(companyId, fn.pipelineId);
      const accepted = fn.planAcceptedRevisionId ? await documentRepo.findRevisionById(db, companyId, fn.planAcceptedRevisionId) : null;
      const request = await planRequest(db, companyId, businessFunctionId);
      return {
        businessFunctionId,
        ...(fn.optionalPlanning && { optionalPlanning: true }),
        document: doc ? await deps.documents.get(companyId, doc.id) : null,
        acceptedAt: fn.planAcceptedAt ? fn.planAcceptedAt.toISOString() : null,
        acceptedRevisionNumber: accepted?.revisionNumber ?? null,
        request: request ? toTaskInteraction(request) : null,
      };
    },

    /** Task 9.1: the lead writes the whole plan, with the reason. A revision after acceptance asks for nothing. */
    async write(p: BoundAgent, input: PlanWrite): Promise<PlanWritten> {
      const fn = await requireFunction(p.companyId, input.businessFunctionId);
      if (!fn.pipelineId) throw new ConflictError("This business function has no pipeline, so it has no plan.", { businessFunctionId: fn.id });
      await assertPlanWrite(db, p.companyId, p.agentId, fn.pipelineId, input.body, input.reason);
      if (fn.optionalPlanning && (input.tests !== undefined || input.hires !== undefined || input.name !== undefined)) {
        throw new ValidationError("An operating plan records strategy only. Omit name, tests and hires.");
      }
      // No catalog entry sets testing. The lead of every function gives its choice with the first plan.
      // After the plan is accepted, change_testing changes the setting, under the rules.
      if (fn.planAcceptedAt && input.tests !== undefined && input.tests !== fn.hasArms) throw new ConflictError(TESTING_IS_SET, { code: "testing_set", businessFunctionId: fn.id });
      const hires = input.hires === undefined ? undefined : hiresOf((await functionDefinition(db, fn.id, fn.solutionKey))?.roles ?? [], input.hires);
      // PRD 4.11: a link to a hypothesis, goal or test of another organization is refused before the write.
      const reason = await reasonColumnsOf(db, p.companyId, linkOf(input));
      // The document write commits on its own, with the reason link on its revision. If the refresh below fails, the next write or the next ask repairs the card.
      const written = await deps.agentApi.upsertDocument(p, { ownerKind: "pipeline", ownerId: fn.pipelineId, key: PLAN_DOCUMENT.key, title: PLAN_DOCUMENT.title, body: input.body, summary: input.reason.trim() }, reason === NO_REASON_LINK ? {} : { reason });
      if (fn.optionalPlanning) return written;
      // UX fixes, Task 5: the lead's name for the function waits until the plan is accepted.
      // Teams that test, Task E3: the lead's answer waits here. The person's yes on the plan turns testing on.
      const saveTests = !fn.planAcceptedAt && input.tests !== undefined;
      // The lead's list of hires waits here too. The card that asks the boss shows it.
      if (input.name || saveTests || hires) await db.update(businessFunctions).set({ ...(input.name ? { planName: input.name } : {}), ...(saveTests ? { testsAsked: input.tests! } : {}), ...(hires ? { planHires: hires } : {}), updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, p.companyId), eq(businessFunctions.id, fn.id)));
      const rule = fn.planAcceptedAt ? null : await planHold(db, p.companyId, fn.id);
      // Part C4: with no rule, the plan is accepted at once.
      const acceptedNow = !fn.planAcceptedAt && !rule ? await acceptAtOnce(p.companyId, fn.id) : null;
      if (rule) {
        await retryOnLockConflict(() => withOpenRequestAndFunction(db, p.companyId, fn.id, "accept_plan", async (tx, current, open) => {
          if (current.planAcceptedAt || open?.status !== "pending") return;
          await replacePlanDecision(tx, open, await approvalPayloadOf(p.companyId, current, tx, rule));
        }));
      }
      await reach(db, log, p.companyId, fn.id, "plan_written", { revisionNumber: written.currentRevision?.revisionNumber ?? null });
      if (acceptedNow !== null) return { ...written, accepted: true, message: PLAN_ACCEPTED_NOW };
      // Give feedback only on the first held draft. Later edits may include details the boss requested.
      if (rule && written.currentRevision?.revisionNumber === 1) {
        const words = Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(input.body))
          .filter(segment => segment.isWordLike).length;
        const scopes = await resolvePlanDelivery(db, fn, written.currentRevision.id);
        const decision = planDecisionText((hires ?? fn.planHires ?? []).map(h => h.name || h.role), scopes);
        const length = words > 90 ? `At ${words} words, use write_plan to reduce this to 60–90 words. Cut background and examples first. ` : "";
        return {
          ...written,
          message: `Draft saved. ${length}Describe what the reader receives and when. Remove repeated steps. Do not promise the order of Inbox messages. Keep mandatory risks and permissions. Leave unverified findings in your notes unless they change this decision. Include a recurring schedule only for ongoing work. Inbox already adds:\n\n${decision}`,
        };
      }
      return written;
    },

    /**
     * Task 9.3: the lead asks the person to accept the plan's current revision, on the run's task.
     *
     * One request per function. A new task can revise the same proposal.
     *
     * Part C4: the request opens only while a rule with the act `accept_plan` holds the plan. With no such rule, the
     * server accepts the plan at once and answers `PlanAcceptedNow`.
     */
    async requestApproval(p: BoundAgent, input: PlanApprovalCreate): Promise<TaskInteraction | PlanAcceptedNow> {
      const fn = await requireFunction(p.companyId, input.businessFunctionId);
      if ((await leadOfFunction(db, p.companyId, fn.id)) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
      if (fn.optionalPlanning) throw new ConflictError("Operating plans need no approval. Ask for the specific decision or permission you need.");
      await assertNorthStarConfirmed(db, p.companyId, fn.id);
      // Part C4: a plan the server accepted has no request. The lead learns that it is accepted.
      if (fn.planAcceptedAt && !(await planRequest(db, p.companyId, fn.id))) {
        const accepted = fn.planAcceptedRevisionId ? await documentRepo.findRevisionById(db, p.companyId, fn.planAcceptedRevisionId) : null;
        return { accepted: true, revisionNumber: accepted?.revisionNumber ?? 0, message: PLAN_ACCEPTED_NOW };
      }
      if (fn.planAcceptedAt) throw new ConflictError(`The plan was accepted on ${fn.planAcceptedAt.toISOString().slice(0, 10)}. A revision needs no approval. Revise it with write_plan and give the reason.`, { code: "plan_accepted" });
      const rule = await planHold(db, p.companyId, fn.id);
      if (!rule) {
        const revisionNumber = await acceptAtOnce(p.companyId, fn.id);
        if (revisionNumber === null) throw new ConflictError("The plan was accepted already. A revision needs no approval. Revise it with write_plan and give the reason.", { code: "plan_accepted" });
        return { accepted: true, revisionNumber, message: PLAN_ACCEPTED_NOW };
      }
      if (!p.taskId) throw new ValidationError("Ask from a run on the task that writes the plan.", { field: "taskId" });
      const taskId = p.taskId;
      const request = await retryOnLockConflict(() => withOpenRequestAndFunction(db, p.companyId, fn.id, "accept_plan", async (tx, current, open) => {
        if (current.planAcceptedAt) throw new ConflictError("The plan was already accepted.", { code: "plan_accepted" });
        if (open?.status === "change_requested" && open.resolvedAt) {
          const run = await findRun(tx, p.companyId, p.runId);
          if (run?.startedAt && run.startedAt < open.resolvedAt) return toTaskInteraction(open);
        }
        const payload = await approvalPayloadOf(p.companyId, current, tx, rule);
        return open ? replacePlanDecision(tx, open, payload)
          : deps.interactions.requestApprovalWithin(tx, p.companyId, taskId, payload, { kind: "agent", id: p.agentId }, p.runId);
      }));
      log.info("the lead asked the person to accept the plan", { companyId: p.companyId, businessFunctionId: fn.id, requestId: request.id });
      return request;
    },

    /** The yes on a plan request, on the deciding transaction. The first acceptance stands. */
    acceptWithin,
  };
}

export type PlanService = ReturnType<typeof createPlanService>;
