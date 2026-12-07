import { z } from "zod";
import { Id, Slug } from "../domain/slug";

const fieldName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/);
const scalar = z.union([z.string().max(8192), z.number().finite(), z.boolean()]);
const fields = z.record(fieldName, scalar);
export const EvidenceDefinition = z
  .strictObject({
    fields: z
      .array(
        z.strictObject({
          name: fieldName,
          kind: z.enum(["text", "number", "boolean", "datetime"]),
          required: z.boolean().optional(),
          choices: z.array(scalar).min(1).max(128).optional(),
        }),
      )
      .min(1)
      .max(64),
    identityFields: z.array(fieldName).min(1).max(8),
    acceptedValues: fields,
    boundValues: fields.optional(),
    reporter: z.enum(["stage_owner", "person", "connector"]),
    requiredWhen: z
      .array(z.strictObject({ field: fieldName, value: scalar, valueField: fieldName }))
      .max(16)
      .optional(),
    requiredBindings: z.array(fieldName).max(16).optional(),
    nextCheckField: fieldName.optional(),
    browserOrigin: z.url({ protocol: /^https$/ }).optional(),
    requireApproval: z.boolean(),
    receipt: z
      .discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("publication") }),
        z.strictObject({ kind: z.literal("bank_settlement"), settledOnField: fieldName }),
      ])
      .optional(),
  })
  .superRefine((definition, ctx) => {
    const names = new Set(definition.fields.map((f) => f.name));
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (names.size !== definition.fields.length || new Set(definition.identityFields).size !== definition.identityFields.length)
      fail("Declare each field once.");
    if (!Object.keys(definition.acceptedValues).length) fail("Declare the values that complete this stage.");
    for (const name of [
      ...definition.identityFields,
      ...(definition.requiredBindings ?? []),
      ...(definition.nextCheckField ? [definition.nextCheckField] : []),
      ...(definition.requiredWhen ?? []).flatMap((rule) => [rule.field, rule.valueField]),
      ...Object.keys(definition.acceptedValues),
      ...Object.keys(definition.boundValues ?? {}),
    ])
      if (!names.has(name)) fail(`Undeclared evidence field: ${name}`);
    for (const f of definition.fields) {
      const accepted = definition.acceptedValues[f.name];
      const bound = definition.boundValues?.[f.name];
      if (accepted !== undefined && bound !== undefined && accepted !== bound) fail(`Conflicting constraint for ${f.name}`);
      if (definition.nextCheckField === f.name && f.kind !== "datetime") fail("The next check field must be a datetime.");
      const conditions = definition.requiredWhen?.filter((rule) => rule.field === f.name).map((rule) => rule.value) ?? [];
      for (const value of [accepted, bound, ...conditions, ...(f.choices ?? [])]) {
        if (value === undefined) continue;
        if (!validEvidenceValue(f.kind, value) || (f.choices && !f.choices.includes(value))) fail(`Invalid value for ${f.name}`);
      }
    }
  });
export type EvidenceDefinition = z.infer<typeof EvidenceDefinition>;
export function validEvidenceValue(kind: string, value: unknown) {
  if (kind === "datetime") return typeof value === "string" && z.iso.datetime({ offset: true }).safeParse(value).success;
  return typeof value === (kind === "text" ? "string" : kind);
}
export const RecordWorkEvidence = z.strictObject({
  evidenceType: Slug,
  revisionId: Id.optional(),
  replacesObservationId: Id.optional(),
  observedAt: z.iso.datetime({ offset: true }),
  values: fields,
  note: z.string().max(4000).optional(),
  observedUrl: z.url().optional(),
  idempotencyKey: z.string().min(1).max(200),
});
export type RecordWorkEvidence = z.infer<typeof RecordWorkEvidence>;

export const ConfigureEvidence = z.strictObject({
  typeId: Id,
  stageId: Id,
  key: Slug,
  definition: EvidenceDefinition,
  expectedVersion: z.number().int().nonnegative(),
  migrateWorkProductIds: z.array(Id).max(100).optional(),
  reason: z.string().trim().min(1).max(1000),
});
