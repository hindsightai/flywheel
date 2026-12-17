import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * PRD 4.11: the reason of a change to a skill, a routine or the plan, or of a hire, can name a hypothesis, a goal or a
 * test. "Decisions from results" lists such a change with the change of the north star after it.
 */
export const ReasonLinkFields = {
  hypothesisId: Id.optional(),
  goalId: Id.optional(),
  experimentId: Id.optional(),
};
export const ReasonLink = z.object(ReasonLinkFields).meta({ id: "ReasonLink" });
export type ReasonLink = z.infer<typeof ReasonLink>;
