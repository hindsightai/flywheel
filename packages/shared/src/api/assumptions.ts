import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

/** An assumption stays `open` until a finding confirms or refutes it; the row keeps which, so a refuted one is not quietly forgotten. */
export const AssumptionStatus = z.enum(["open", "confirmed", "refuted"]);
export type AssumptionStatus = z.infer<typeof AssumptionStatus>;

const AssumptionStatement = z.string().trim().min(1).max(1000);

/**
 * P10b: something the company is acting on without knowing it, and the task that will find out.
 *
 * A key result may rest on one, and that is the honest thing to do: a target built on a guess the company has
 * named and given a test is sturdier than one built on a source it does not really have.
 */
export const Assumption = z
  .object({
    id: Id,
    companyId: Id,
    statement: AssumptionStatement,
    /** The work that settles it; null when nobody has been given the question yet. */
    testTaskId: Id.nullable(),
    status: AssumptionStatus,
    /** The finding that settled it, so the chain from a number to its evidence holds after the guess is gone. */
    resolvedByFindingId: Id.nullable(),
    raisedBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "Assumption" });
export type Assumption = z.infer<typeof Assumption>;

export const AssumptionCreate = z
  .object({
    statement: AssumptionStatement,
    testTaskId: Id.optional(),
  })
  .meta({ id: "AssumptionCreate" });
export type AssumptionCreate = z.infer<typeof AssumptionCreate>;
export type AssumptionCreateInput = z.input<typeof AssumptionCreate>;

/**
 * Settling one. `findingId` is optional on purpose: a guess is sometimes refuted by the thing simply not working,
 * and refusing the resolution for want of a row would leave the assumption `open` and the board reading it as live.
 */
export const AssumptionResolve = z
  .object({
    status: z.enum(["confirmed", "refuted"]),
    findingId: Id.optional(),
  })
  .meta({ id: "AssumptionResolve" });
export type AssumptionResolve = z.infer<typeof AssumptionResolve>;
export type AssumptionResolveInput = z.input<typeof AssumptionResolve>;

export const AssumptionList = z.object({ items: z.array(Assumption) }).meta({ id: "AssumptionList" });
export type AssumptionList = z.infer<typeof AssumptionList>;
