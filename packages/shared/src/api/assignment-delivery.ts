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
export const DeliverySpecV1 = z
  .object({
    version: z.literal(1),
    outcome: text,
    recipient: text,
    intendedUse: text,
    outputs: z.array(item).min(1).max(100),
  })
  .refine((s) => new Set(s.outputs.map((o) => o.key)).size === s.outputs.length, "Each output needs a distinct key");
export type DeliverySpecV1 = z.infer<typeof DeliverySpecV1>;
const write = { operationId: z.uuid(), baseRevisionId: z.uuid().nullable() };
export const deliveryInputs = {
  read_delivery: { key: key.optional() },
  request_delivery_review: {},
  record_delivery_review: { decision: z.enum(["accept", "changes"]), assessment: text },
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
