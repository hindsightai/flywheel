import { z } from "zod";

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const text = z.string().trim().min(1).max(2000);
const title = text.max(200);
const item = z.object({
  key,
  title,
  purpose: text,
  completionCriteria: z.array(text).min(1).max(20),
  sourceRevisionIds: z.array(z.uuid()).max(50).default([]),
});
export const Responsibility = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bounded") }),
  z.object({ kind: z.literal("setup"), requestedEndState: text }),
  z.object({
    kind: z.literal("ongoing"),
    decision: text.describe("Short recipient-facing decision: the choice, why, expected effect, first action and when to reconsider."),
    decisionRevisionId: z.uuid().optional().describe("Current plan or function document revision required for review."),
    nextTriggerId: z.uuid().describe("Enabled schedule or public trigger ID for the next evaluation, not a routine ID."),
    consideredReturns: z.string().regex(/^[a-f0-9]{64}$/).optional().describe("Copy read_delivery's consideredReturns after weighing the returned evidence."),
  }),
]);
export const ResponsibilityKind = z.enum(["setup", "bounded", "ongoing"]);
export const Obligation = z.enum(["scope", "decision", "operations", "evidence"]);

export const DeliverySpecV1 = z
  .object({
    version: z.literal(1),
    outcome: text,
    recipient: text,
    intendedUse: text,
    responsibility: Responsibility.optional().describe("Required on new assignments. Bounded for requested work, setup only when configuration is the end state, ongoing when accountable for results."),
    outputs: z.array(item).max(100).describe("One entry per independently usable item, even when items share a format. Use one for an integrated result."),
    agentIds: z.array(z.uuid()).max(100).optional().describe("Actual additional team members required by this request, excluding the lead."),
    routineIds: z.array(z.uuid()).max(100).optional().describe("Active scheduled routines created by the team for this function. Exclude built-in routines."),
  })
  .refine((s) => s.responsibility?.kind === "ongoing" || s.outputs.length || s.agentIds?.length || s.routineIds?.length, "Supply a usable result, staffed team or active routine")
  .refine((s) => new Set(s.outputs.map((o) => o.key)).size === s.outputs.length, "Each output needs a distinct key");
export type DeliverySpecV1 = z.infer<typeof DeliverySpecV1>;
const write = { operationId: z.uuid(), baseRevisionId: z.uuid().nullable() };
export const EvidenceRefresh = z.object({
  key, revisionId: z.uuid(), specRevisionId: z.uuid(), sourceRevisionIds: z.array(z.uuid()).max(50),
});

export const deliveryInputs = {
  read_delivery: { key: key.optional() },
  request_delivery_review: {},
  record_delivery_review: {
    reviewedKind: ResponsibilityKind.optional().describe("Your independent reading of the human request. Required on new assignments."),
    finding: Obligation.optional().describe("Non-product correction. Include missingRequirement and explain what must change."),
    evidenceRefresh: z.array(EvidenceRefresh).optional().describe("To accept unchanged content against changed sources, verify the evidence returned by each keyed read_delivery and return its evidenceRefresh tuple."),
    decision: z.enum(["accept", "changes"]),
    requirements: z.array(z.enum(["outputs", "team", "routine", "ongoing"])).min(1).optional()
      .describe("Required to accept. Identify every requested result from the original request independently of the inventory. Team means staffed, routine means a promised schedule, ongoing means continuing responsibility."),
    missingRequirement: text.optional().describe("A missing obligation with no saved result to read. For defects in saved results use affectedKeys instead."),
    affectedKeys: z.array(key).min(1).optional().describe("Saved result keys with material defects, absent for setup alone."),
    assessment: text.describe("Consolidated findings, at most 2,000 characters."),
  },
  set_delivery_spec: { ...write, spec: DeliverySpecV1, reason: text.max(500) },
  save_work_product: {
    ...write,
    key,
    title,
    note: text.max(500),
    body: z.string().trim().min(1).max(500000).optional(),
    path: text.max(1024).optional(),
    description: text.optional(),
    initialSpec: DeliverySpecV1.optional(),
  },
};
export const DeliveryAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read_delivery"), ...deliveryInputs.read_delivery }),
  z.object({ action: z.literal("request_delivery_review") }),
  z.object({ action: z.literal("record_delivery_review"), ...deliveryInputs.record_delivery_review }),
  z.object({ action: z.literal("set_delivery_spec"), ...deliveryInputs.set_delivery_spec }),
  z
    .object({ action: z.literal("save_work_product"), ...deliveryInputs.save_work_product })
    .refine((i) => !!i.path !== !!i.body, "Choose either body or path"),
]);
export type DeliveryAction = z.infer<typeof DeliveryAction>;
