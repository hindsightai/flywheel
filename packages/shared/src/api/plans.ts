import { z } from "zod";
import { Id } from "../domain/slug";
import { ReasonLinkFields } from "./reason-link";
import { DocumentDetail } from "./documents";
import { TaskInteraction } from "./interactions";
import { PLAN_MAX_CHARS } from "./solutions";

/**
 * Part 9: the plan of a business function.
 *
 * The plan is a document with key `plan` on the function's pipeline. The team lead writes it, with a reason on
 * every revision. While a rule with the act `accept_plan` holds it, the person accepts the first version, and nobody of
 * the function is hired by an agent before that. With no such rule, the first written plan is accepted at once.
 */

/**
 * One agent the lead hires after the plan is accepted. `role` is the key of a role of the function's catalog entry,
 * or a kind of agent that `hire_agent` takes. A role of the entry has a name already. Any other hire gives one.
 */
export const PlanHire = z.object({ role: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(120).optional() }).meta({ id: "PlanHire" });
export type PlanHire = z.infer<typeof PlanHire>;

/** What the lead sends to `write_plan`: the whole body, and why it changed. */
export const PlanWrite = z
  .object({
    businessFunctionId: Id,
    baseRevisionId: Id.nullable().optional(),
    body: z.string().max(PLAN_MAX_CHARS * 25),
    reason: z.string().max(500),
    /**
     * The name of the function, from its work. The function and its team take it when the plan is accepted.
     * A team the person renamed keeps its name. A write with no name keeps the name an earlier write gave.
     */
    name: z.string().trim().min(1).max(120).optional(),
    /** Does the team test what it tries? The answer is accepted with the plan. It cannot change after that. */
    tests: z.boolean().optional(),
    /**
     * The agents the lead hires next. The card that asks the boss to accept the plan lists them. An empty list says
     * that the lead hires nobody. A write with no list keeps the list an earlier write gave.
     */
    hires: z.array(PlanHire).max(20).optional(),
    /** PRD 4.11: the hypothesis, goal or test the change names as its reason. */
    ...ReasonLinkFields,
  })
  .meta({ id: "PlanWrite" });
export type PlanWrite = z.infer<typeof PlanWrite>;

/** What the lead sends to `request_plan_approval`. The request goes on the run's task and shows the current revision. */
export const PlanApprovalCreate = z.object({ businessFunctionId: Id }).meta({ id: "PlanApprovalCreate" });
export type PlanApprovalCreate = z.infer<typeof PlanApprovalCreate>;

/**
 * What `write_plan` answers: the current revision. Part C4: when no rule holds the plan and this write accepted it,
 * `accepted` is true and `message` says what the lead does next.
 */
export const PlanWritten = DocumentDetail.extend({ accepted: z.literal(true).optional(), message: z.string().optional() }).meta({ id: "PlanWritten" });
export type PlanWritten = z.infer<typeof PlanWritten>;

/** What `request_plan_approval` answers when no rule holds the plan: the server accepted it at once. */
export const PlanAcceptedNow = z
  .object({ accepted: z.literal(true), revisionNumber: z.number().int(), message: z.string() })
  .meta({ id: "PlanAcceptedNow" });
export type PlanAcceptedNow = z.infer<typeof PlanAcceptedNow>;

/**
 * The plan as the screens read it.
 *
 * `document` is null for a function with no plan yet. Its revisions are at `GET /documents/{id}/revisions`, and a
 * person restores one at `POST /documents/{id}/revisions/{n}/restore`. `request` is the newest request to accept the
 * plan, in any status. `acceptedAt` is null until the person accepts a revision.
 */
export const BusinessFunctionPlan = z
  .object({
    businessFunctionId: Id,
    optionalPlanning: z.boolean().optional(),
    document: DocumentDetail.nullable(),
    acceptedAt: z.iso.datetime().nullable(),
    acceptedRevisionNumber: z.number().int().nullable(),
    request: z.lazy(() => TaskInteraction).nullable(),
  })
  .meta({ id: "BusinessFunctionPlan" });
export type BusinessFunctionPlan = z.infer<typeof BusinessFunctionPlan>;
