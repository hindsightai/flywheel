import { z } from "zod";
import { Id, Slug } from "../domain/slug";

const terminal = z
  .object({
    stageId: Id,
    outcome: Slug,
    evidence: z.enum(["accepted_observation", "public_youtube", "approved_summary", "bank_confirmation"]),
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

/** Old installed mappings imposed these constraints before final-stage evidence became configurable. */
export function memoryObservationRequirements(evidence: WorkMemoryPolicy["terminals"][number]["evidence"] | undefined):
  { browserOrigin?: string; acceptedValues?: Record<string, string>; approvedRevision?: boolean; receiptKind?: "bank_settlement" } | undefined {
  if (evidence === "public_youtube") return {
    browserOrigin: "https://studio.youtube.com", acceptedValues: { visibility: "public" }, approvedRevision: true,
  };
  if (evidence === "bank_confirmation") return { receiptKind: "bank_settlement" };
  if (evidence === "accepted_observation") return {};
  return undefined;
}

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

/** The person verifies a settlement against a bank statement or a release against the published artifact. */
export const WorkMemoryReceipt = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("bank_settlement"),
    bankTransactionId: z.string().trim().min(1).max(200),
    settledOn: z.iso.date(),
  }),
  z.strictObject({ kind: z.literal("publication"), revisionId: Id, publishedAt: z.iso.datetime({ offset: true }) }),
]);
export type WorkMemoryReceipt = z.infer<typeof WorkMemoryReceipt>;
