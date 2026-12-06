import { z } from "zod";
import { Id, Slug } from "../domain/slug";

const terminal = z
  .object({
    stageId: Id,
    outcome: Slug,
    evidence: z.enum(["public_youtube", "approved_summary", "bank_confirmation"]),
  })
  .strict();

export const WorkMemoryPolicy = z
  .object({
    mode: z.enum(["disabled", "all", "exceptions"]),
    commitmentDecisionKey: Slug.optional(),
    captureStopped: z.boolean().optional(),
    terminals: z.array(terminal).max(50),
  })
  .strict()
  .refine((p) => new Set(p.terminals.map((t) => t.stageId)).size === p.terminals.length, "Map each stage once")
  .refine(
    (p) => p.terminals.every((t) => t.outcome !== "paid" || t.evidence === "bank_confirmation"),
    "Paid requires bank confirmation",
  );
export type WorkMemoryPolicy = z.infer<typeof WorkMemoryPolicy>;

const excerpt = z.string().trim().min(1).max(800);
export const SubmitWorkMemory = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    sourceRevisionId: Id,
    problem: excerpt,
    details: excerpt,
    observedOutcome: excerpt,
    nominationReason: excerpt.optional(),
    approvalId: Id.optional(),
  })
  .strict();
export type SubmitWorkMemory = z.infer<typeof SubmitWorkMemory>;
