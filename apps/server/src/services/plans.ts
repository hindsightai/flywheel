import { and, desc, eq, ne, sql } from "drizzle-orm";
import { businessFunctions, taskInteractions, teams, type Database, type Executor } from "@hindsight-os/db";
import { ANY_WORK_CATEGORY, START_FROM_NOTHING, PLAN_DOCUMENT, findSolution, defaultTeamName, PLAN_HEADINGS, PLAN_MAX_CHARS, emptyPlanSections, missingPlanHeadings, type ApprovePayload, type BusinessFunctionPlan, type DocumentDetail, type PlanApprovalCreate, type PlanWrite, type RequestEffect, type TaskInteraction } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { reach } from "./milestones";
import { findFunction } from "../repos/business-functions";
import { functionOfAgent, leadOfFunction } from "../repos/function-of-task";
import * as documentRepo from "../repos/documents";
import { toTaskInteraction } from "../repos/interactions";
import type { AgentApiService, BoundAgent } from "./agent-api";
import type { DocumentService } from "./documents";
import type { InteractionService } from "./interactions";
import { freeSlug, slugFor, teamSlugFor } from "./solutions";

/** "New team", or "New team 2" and on: the name of a "Build your own" team before its plan names it. */
function isNewTeamName(name: string): boolean {
  const base = defaultTeamName(ANY_WORK_CATEGORY);
  return name === base || (name.startsWith(`${base} `) && /^[1-9][0-9]*$/.test(name.slice(base.length + 1)));
}

/** The refusal an agent reads when it is not the lead of the function. */
export const ONLY_THE_LEAD_WRITES_THE_PLAN = "Only the team lead writes the plan. Tell the lead what should change.";
export const PLAN_NEEDS_REASON = "Say why the plan changed.";
/** The refusal of a change to testing once the person accepted the plan. */
export const TESTING_IS_SET = "Testing is set. The person changes it in the function's settings.";
/** The refusal of `tests` for a function whose catalog entry sets testing. */
export const CATALOG_SETS_TESTING = "The catalog entry sets testing. The person changes it in the function's settings.";
export const PLAN_TOO_LONG = "The plan is too long. Keep it under 20,000 characters.";
/** The refusal of a hire before the person accepted the plan of the hiring agent's function. */
export const HIRE_BEFORE_PLAN = "Nobody is hired before the person accepts the plan. Write the plan with write_plan, then ask for approval with request_plan_approval.";

/** The sentence for a plan that lacks some of the seven headings. */
export function missingHeadingsSentence(missing: string[]): string {
  return `The plan needs all seven headings. Add: ${missing.map((heading) => JSON.stringify(heading)).join(", ")}.`;
}

/** The function whose pipeline this is, or null. */
export async function functionOfPipeline(db: Executor, companyId: string, pipelineId: string): Promise<string | null> {
  const [row] = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.pipelineId, pipelineId))).limit(1);
  return row?.id ?? null;
}

/**
 * Part 9, Task 9.1: what every agent write of a plan must pass. The lead writes it, with a reason, under the seven
 * headings and within the limit. Both doors use it: `write_plan` and `upsert_document` with key `plan`.
 */
export async function assertPlanWrite(db: Executor, companyId: string, agentId: string, pipelineId: string, body: string, reason: string | undefined): Promise<void> {
  const functionId = await functionOfPipeline(db, companyId, pipelineId);
  // An agent that reads outside text could be steered into rewriting the whole team's instructions. So only the lead writes it.
  if (!functionId || (await leadOfFunction(db, companyId, functionId)) !== agentId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
  if (!reason?.trim()) throw new ValidationError(PLAN_NEEDS_REASON, { fields: [{ path: "reason", message: "required for the plan" }] });
  if (body.length > PLAN_MAX_CHARS) throw new ValidationError(PLAN_TOO_LONG, { fields: [{ path: "body", message: `at most ${PLAN_MAX_CHARS} characters` }] });
  const missing = missingPlanHeadings(body);
  if (missing.length > 0) throw new ValidationError(missingHeadingsSentence(missing), { fields: [{ path: "body", message: "missing headings" }], missing });
}

/** The hiring agent, as `assertMayHire` reads it. */
export interface Hirer {
  id: string;
  teamId: string | null;
  businessFunctionId: string | null;
}

/**
 * Part 9, Task 9.3: an agent of a function whose plan the person has not accepted hires nobody.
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
  const [waiting] = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), scope, sql`${businessFunctions.planAcceptedAt} is null`))
    .limit(1);
  if (waiting) throw new ConflictError(HIRE_BEFORE_PLAN, { code: "plan_not_accepted", businessFunctionId: waiting.id });
}

/** The newest request to accept the function's plan, in any status. */
async function newestRequest(db: Executor, companyId: string, businessFunctionId: string) {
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
    .orderBy(desc(taskInteractions.createdAt), desc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

export interface PlanServiceDeps {
  db: Database;
  log: Logger;
  documents: Pick<DocumentService, "get">;
  agentApi: Pick<AgentApiService, "upsertDocument">;
  interactions: Pick<InteractionService, "requestFromAgent" | "refreshApprovalWithin">;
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

  /** What the plan card shows and what a yes accepts: the current revision of the plan. */
  async function approvalPayloadOf(companyId: string, fn: typeof businessFunctions.$inferSelect, ex: Executor = db): Promise<ApprovePayload> {
    const doc = await planDocument(companyId, fn.pipelineId, ex);
    const revision = doc?.currentRevisionId ? await documentRepo.findRevisionById(ex, companyId, doc.currentRevisionId) : null;
    if (!doc || !revision) throw new ValidationError(missingHeadingsSentence([...PLAN_HEADINGS]), { field: "body" });
    const missing = missingPlanHeadings(revision.body);
    if (missing.length > 0) throw new ValidationError(missingHeadingsSentence(missing), { field: "body", missing });
    const empty = emptyPlanSections(revision.body);
    if (empty.length > 0) throw new ValidationError(`Write every section of the plan before you ask. Empty: ${empty.map((heading) => JSON.stringify(heading)).join(", ")}.`, { field: "body", empty });
    const previous = revision.revisionNumber > 1 ? await documentRepo.findRevisionByNumber(ex, companyId, doc.id, revision.revisionNumber - 1) : null;
    const strategy = await strategyOf(companyId, fn, ex);
    const effect: RequestEffect = { kind: "accept_plan", businessFunctionId: fn.id, documentId: doc.id, revisionId: revision.id, ...(fn.testsAsked === null ? {} : { tests: fn.testsAsked }) };
    return {
      // The speed check of 2026-11-02, F3: the person accepts the name in the plan, so the request uses it.
      title: `Accept the plan of ${fn.planName ?? fn.name}`,
      detail: `Revision ${revision.revisionNumber}. Nobody is hired before you accept it. Ask for a change to send it back to the team lead with your note.`,
      effect,
      subject: { kind: "plan", businessFunctionId: fn.id, documentId: doc.id, revisionNumber: revision.revisionNumber, title: doc.title, body: revision.body, previousBody: previous?.body ?? null, strategy },
    };
  }

  /**
   * The strategy the entry names, as the lead wrote it. The install seeds it as revision 1 from the template, so it
   * counts as written from revision 2 on. A function whose entry names no strategy has none.
   */
  async function strategyOf(companyId: string, fn: typeof businessFunctions.$inferSelect, ex: Executor) {
    const key = findSolution(fn.solutionKey)?.plan?.strategy;
    if (!key || !fn.pipelineId) return null;
    const doc = await documentRepo.findDocumentByOwnerKey(ex, companyId, "pipeline", fn.pipelineId, key);
    const current = doc?.currentRevisionId ? await documentRepo.findRevisionById(ex, companyId, doc.currentRevisionId) : null;
    if (!doc || !current || current.revisionNumber < 2) throw new ValidationError(`Write the ${doc?.title ?? key} document before you ask. The person accepts it with the plan.`, { field: "strategy", document: key });
    return { documentId: doc.id, title: doc.title, body: current.body };
  }

  return {
    /** The plan as the screens read it: the document, whether the person accepted it, and the newest request. */
    async get(companyId: string, businessFunctionId: string): Promise<BusinessFunctionPlan> {
      const fn = await requireFunction(companyId, businessFunctionId);
      const doc = await planDocument(companyId, fn.pipelineId);
      const accepted = fn.planAcceptedRevisionId ? await documentRepo.findRevisionById(db, companyId, fn.planAcceptedRevisionId) : null;
      const request = await newestRequest(db, companyId, businessFunctionId);
      return {
        businessFunctionId,
        headings: [...PLAN_HEADINGS],
        document: doc ? await deps.documents.get(companyId, doc.id) : null,
        acceptedAt: fn.planAcceptedAt ? fn.planAcceptedAt.toISOString() : null,
        acceptedRevisionNumber: accepted?.revisionNumber ?? null,
        request: request ? toTaskInteraction(request) : null,
      };
    },

    /** Task 9.1: the lead writes the whole plan, with the reason. A revision after acceptance asks for nothing. */
    async write(p: BoundAgent, input: PlanWrite): Promise<DocumentDetail> {
      const fn = await requireFunction(p.companyId, input.businessFunctionId);
      if (!fn.pipelineId) throw new ConflictError("This business function has no pipeline, so it has no plan.", { businessFunctionId: fn.id });
      await assertPlanWrite(db, p.companyId, p.agentId, fn.pipelineId, input.body, input.reason);
      // A catalog entry sets testing itself. Only a function from nothing takes the lead's choice.
      // A catalog function ignores a value equal to its setting and refuses a different one.
      const fromCatalog = fn.solutionKey !== "" && fn.solutionKey !== START_FROM_NOTHING.key;
      if (fromCatalog && input.tests !== undefined && input.tests !== fn.hasArms) throw new ConflictError(CATALOG_SETS_TESTING, { code: "testing_set", businessFunctionId: fn.id });
      if (fromCatalog) input = { ...input, tests: undefined };
      // After the person accepts the plan, the setting belongs to the person.
      if (fn.planAcceptedAt && input.tests !== undefined && input.tests !== fn.hasArms) throw new ConflictError(TESTING_IS_SET, { code: "testing_set", businessFunctionId: fn.id });
      // The document write commits on its own. If the refresh below fails, the next write or the next ask repairs the card.
      const written = await deps.agentApi.upsertDocument(p, { ownerKind: "pipeline", ownerId: fn.pipelineId, key: PLAN_DOCUMENT.key, title: PLAN_DOCUMENT.title, body: input.body, summary: input.reason.trim() });
      // UX fixes, Task 5: the lead's name for the function waits for the person to accept the plan.
      // Teams that test, Task E3: the lead's answer waits here. The person's yes on the plan turns testing on.
      const saveTests = !fn.planAcceptedAt && input.tests !== undefined;
      if (input.name || saveTests) await db.update(businessFunctions).set({ ...(input.name ? { planName: input.name } : {}), ...(saveTests ? { testsAsked: input.tests! } : {}), updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, p.companyId), eq(businessFunctions.id, fn.id)));
      if (!fn.planAcceptedAt) {
        const named = { ...fn, planName: input.name ?? fn.planName, testsAsked: input.tests ?? fn.testsAsked };
        // One transaction: the lock on the card holds until the update, so a yes cannot land between them.
        await db.transaction(async (tx) => {
          const open = await newestRequest(tx, p.companyId, fn.id);
          if (open?.status !== "pending") return;
          // A revision with an empty section leaves the card on the last whole revision. The lead fills the section and writes again.
          const payload = await approvalPayloadOf(p.companyId, named, tx).catch((error: unknown) => {
            if (error instanceof ValidationError) return null;
            throw error;
          });
          if (payload) await deps.interactions.refreshApprovalWithin(tx, p.companyId, open.id, payload);
        });
      }
      await reach(db, log, p.companyId, fn.id, "plan_written", { revisionNumber: written.currentRevision?.revisionNumber ?? null });
      return written;
    },

    /**
     * Task 9.3: the lead asks the person to accept the plan's current revision, on the run's task.
     *
     * One request per task: a request the person sent back goes back to them with the new revision.
     */
    async requestApproval(p: BoundAgent, input: PlanApprovalCreate): Promise<TaskInteraction> {
      const fn = await requireFunction(p.companyId, input.businessFunctionId);
      if ((await leadOfFunction(db, p.companyId, fn.id)) !== p.agentId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
      if (fn.planAcceptedAt) throw new ConflictError(`The person accepted the plan on ${fn.planAcceptedAt.toISOString().slice(0, 10)}. A revision needs no approval. Revise it with write_plan and give the reason.`, { code: "plan_accepted" });
      if (!p.taskId) throw new ValidationError("Ask from a run on the task that writes the plan.", { field: "taskId" });
      const payload = await approvalPayloadOf(p.companyId, fn);
      const request = await deps.interactions.requestFromAgent(p.companyId, p.agentId, p.taskId, p.runId, payload);
      log.info("the lead asked the person to accept the plan", { companyId: p.companyId, businessFunctionId: fn.id, revisionNumber: payload.subject?.kind === "plan" ? payload.subject.revisionNumber : null, requestId: request.id });
      return request;
    },

    /** The yes on a plan request, on the deciding transaction. The first acceptance stands. */
    async acceptWithin(tx: Executor, companyId: string, effect: Extract<RequestEffect, { kind: "accept_plan" }>): Promise<void> {
      const fn = await findFunction(tx, companyId, effect.businessFunctionId);
      if (!fn) throw new Error("That business function no longer exists, so its plan was not accepted.");
      if (fn.planAcceptedAt) return;
      /*
       * UX fixes, Task 5: the function takes the name the lead gave in the plan.
       *
       * Functional teams, Task 8: the team takes the name too when it holds only this function, and its name is
       * the function's name or "New team" with or without a number. A "Build your own" team starts as "New team". A team with another
       * name, such as "Marketing team", keeps it. A team with two functions keeps its name too.
       */
      const name = fn.planName && fn.planName !== fn.name ? fn.planName : fn.name;
      await tx.update(businessFunctions).set({ name, planAcceptedAt: new Date(), planAcceptedRevisionId: effect.revisionId, ...(fn.testsAsked === null ? {} : { hasArms: fn.testsAsked }), updatedAt: new Date() }).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, fn.id)));
      await reach(tx, log, companyId, fn.id, "plan_accepted", { revisionId: effect.revisionId });
      if (name !== fn.name) {
        /*
         * The speed check of 2026-11-02, F3: the team kept the address `new-team-team` after it became "Sales
         * Battlecards". The team's address now follows the name. The app has no redirect, so a link to the old
         * address stops working.
         *
         * The function keeps its slug. Memory tags every item of the function `fn:<slug>`, and the install set the
         * observation strategy and the model "What works" on that tag. A new slug would hide them from the team.
         */
        const [team] = await tx.select({ name: teams.name }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
        const [held] = await tx.select({ count: sql<number>`count(*)::int` }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, fn.teamId)));
        const renames = team !== undefined && held?.count === 1 && (team.name === fn.name || isNewTeamName(team.name));
        if (renames) {
          const others = await tx.select({ slug: teams.slug }).from(teams).where(and(eq(teams.companyId, companyId), ne(teams.id, fn.teamId)));
          const slug = freeSlug(teamSlugFor(slugFor(name, fn.slug)), new Set(others.map((row) => row.slug))).slug;
          await tx.update(teams).set({ name, slug, updatedAt: new Date() }).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
        }
      }
    },
  };
}

export type PlanService = ReturnType<typeof createPlanService>;
