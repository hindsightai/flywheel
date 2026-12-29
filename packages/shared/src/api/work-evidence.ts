import { z } from "zod";
import { Id, Slug } from "../domain/slug";

const fieldName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/);
const scalar = z.union([z.string().max(8192), z.number().finite(), z.boolean()]);
const fields = z.record(fieldName, scalar);
const deliveryOperation = z.enum(["manual_handoff", "upload_draft", "publish"]);
/** A function configures its destination through its versioned final-stage policy. */
export const DeliveryDeclaration = z.strictObject({
  operation: deliveryOperation,
  destination: z.string().trim().min(1).max(500),
  account: z.string().trim().min(1).max(200),
  minimumEmbeddedAssets: z.number().int().positive().max(64).optional(),
  browser: z.strictObject({
    identityId: Id, formUrl: z.url({ protocol: /^https$/ }), lookupUrl: z.url({ protocol: /^https$/ }).optional(),
    bodyField: z.string().min(1).max(120), operationKeyField: z.string().min(1).max(120).optional(),
    recordIdField: fieldName.optional(),
    accountSelector: z.string().min(1).max(300), statusSelector: z.string().min(1).max(300),
    savedBodySelector: z.string().min(1).max(300), savedKeySelector: z.string().min(1).max(300).optional(),
    evidenceFields: z.record(fieldName, z.enum(["remoteReference", "remoteId", "account", "statusMarker", "operation"])).optional(),
    receiptPathPrefix: z.string().regex(/^\/[a-zA-Z0-9/_-]*\/$/), accountMarker: z.string().min(1).max(120), statusMarker: z.string().min(1).max(120), submitButton: z.string().min(1).max(120),
  }).optional(),
});
export const DeliveryScope = z.strictObject({
  operation: deliveryOperation, destination: z.string(), account: z.string(),
  actor: z.enum(["stage_owner", "owner"]),
  method: z.enum(["manual", "connector", "browser", "blocked"]), blocker: z.string().nullable(),
  policyId: Id, planRevisionId: Id.nullable(), connectionId: Id.nullable(), identityId: Id.nullable(),
  evidenceType: Slug,
});
export type DeliveryScope = z.infer<typeof DeliveryScope>;
// The recorded identity is encoded only as a query value. The destination comes from the pinned definition.
export const EvidencePublicLink = z.strictObject({
  origin: z.url({ protocol: /^https$/ }).regex(
    /^https:\/\/(?!.*\.(?:internal|local|localhost)(?::|$))(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+(?::[1-9][0-9]{0,4})?$/,
    "Use a bare HTTPS origin with a public hostname.",
  ),
  path: z.string().max(500).regex(/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/),
  queryParameter: fieldName,
  identityField: fieldName,
});
export const EvidenceDefinition = z
  .strictObject({
    fields: z
      .array(
        z.strictObject({
          name: fieldName,
          kind: z.enum(["text", "number", "boolean", "datetime"]),
          description: z.string().trim().min(1).max(1000).optional(),
          allowedWhen: z.strictObject({ field: fieldName, value: scalar }).optional(),
          required: z.boolean().optional(),
          choices: z.array(scalar).min(1).max(128).optional(),
        }),
      )
      .min(1)
      .max(64),
    identityFields: z.array(fieldName).min(1).max(8),
    /** An external ID assigned to one work product across the organization's history in this namespace. */
    exclusiveIdentity: z.strictObject({ namespace: Slug, fields: z.array(fieldName).min(1).max(8) }).optional(),
    acceptedValues: fields,
    boundValues: fields.optional(),
    reporter: z.enum(["stage_owner", "person", "connector"]),
    requiredWhen: z
      .array(z.strictObject({ field: fieldName, value: scalar, valueField: fieldName }))
      .max(16)
      .optional(),
    requiredBindings: z.array(fieldName).max(16).optional(),
    nextCheckField: fieldName.optional(),
    /** The release time accepted by the destination for a scheduling observation. */
    scheduledForField: fieldName.optional(),
    publicLink: EvidencePublicLink.optional(),
    publicationUrlField: fieldName.optional(),
    browserOrigin: z.url({ protocol: /^https$/ }).optional(),
    requireApproval: z.boolean(),
    /** Connector argument names for sending the selected document revision to this destination. */
    delivery: DeliveryDeclaration.optional(),
    deliveryTool: z.strictObject({
      connectionId: Id, name: z.string().min(1).max(256), bodyArgument: fieldName.optional(), assetArgument: fieldName.optional(), operationKeyArgument: fieldName.optional(),
      accountArgument: fieldName.optional(), destinationArgument: fieldName.optional(), lookupTool: z.string().min(1).max(256).optional(),
    }).optional(),
    receipt: z
      .discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("publication"), afterHandoff: z.literal(true).optional(), recordedBy: z.enum(["owner", "owner_or_lead"]).optional() }),
        z.strictObject({ kind: z.literal("bank_settlement"), settledOnField: fieldName }),
      ])
      .optional(),
  })
  .superRefine((definition, ctx) => {
    const names = new Set(definition.fields.map((f) => f.name));
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const binding = definition.deliveryTool;
    if (binding && Boolean(binding.bodyArgument) === Boolean(binding.assetArgument))
      fail("Choose one connector argument for the delivery body or asset.");
    if (binding?.operationKeyArgument && [binding.bodyArgument, binding.assetArgument].includes(binding.operationKeyArgument))
      fail("Use a separate argument for the delivery operation key.");
    if (binding && definition.delivery) {
      const argumentsUsed = [binding.bodyArgument, binding.assetArgument, binding.accountArgument, binding.destinationArgument, binding.operationKeyArgument].filter(Boolean);
      if (argumentsUsed.length !== new Set(argumentsUsed).size) fail("Use distinct names for delivery arguments.");
      if (!binding.accountArgument || !binding.destinationArgument) fail("Bind both the delivery account and destination arguments.");
    }
    if (definition.delivery?.browser?.lookupUrl && definition.delivery.browser.formUrl.split("/")[2] !== definition.delivery.browser.lookupUrl.split("/")[2])
      fail("The browser form and receipt lookup must belong to the same destination origin.");
    if (names.size !== definition.fields.length || new Set(definition.identityFields).size !== definition.identityFields.length)
      fail("Declare each field once.");
    const exclusive = definition.exclusiveIdentity?.fields;
    if (exclusive && (new Set(exclusive).size !== exclusive.length || exclusive.some((field) => !definition.identityFields.includes(field))))
      fail("Exclusive identifiers must use distinct identity fields.");
    if (definition.publicLink && !definition.identityFields.includes(definition.publicLink.identityField))
      fail("The public link must use a declared identity field.");
    if (!Object.keys(definition.acceptedValues).length) fail("Declare the values that complete this stage.");
    for (const name of [
      ...definition.identityFields,
      ...(definition.requiredBindings ?? []),
      ...(definition.nextCheckField ? [definition.nextCheckField] : []),
      ...(definition.scheduledForField ? [definition.scheduledForField] : []),
      ...(definition.requiredWhen ?? []).flatMap((rule) => [rule.field, rule.valueField]),
      ...Object.keys(definition.acceptedValues),
      ...Object.keys(definition.boundValues ?? {}),
    ])
      if (!names.has(name)) fail(`Undeclared evidence field: ${name}`);
    for (const f of definition.fields) {
      if (f.allowedWhen) {
        const condition = f.allowedWhen;
        const source = definition.fields.find((field) => field.name === condition.field);
        if (!source || source.name === f.name || !validEvidenceValue(source.kind, condition.value) ||
          (source.choices && !source.choices.includes(condition.value)))
          fail(`Invalid allowedWhen condition for ${f.name}.`);
        if (f.required || definition.identityFields.includes(f.name))
          fail(`A field required on every observation cannot be conditional: ${f.name}.`);
      }
      const accepted = definition.acceptedValues[f.name];
      const bound = definition.boundValues?.[f.name];
      if (accepted !== undefined && bound !== undefined && accepted !== bound) fail(`Conflicting constraint for ${f.name}`);
      if (definition.scheduledForField === f.name && f.kind !== "datetime") fail("The scheduled release field must be a datetime.");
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

/** Versioned evidence for a destination where the team hands the final copy to a person to publish. */
export const manualPublicationEvidence: EvidenceDefinition = {
  reporter: "person",
  receipt: { kind: "publication", afterHandoff: true, recordedBy: "owner_or_lead" },
  requireApproval: true,
  fields: [
    { name: "revisionId", kind: "text", required: true },
    { name: "status", kind: "text", required: true },
    { name: "externalReference", kind: "text" },
  ],
  identityFields: ["revisionId"],
  acceptedValues: { status: "published" },
};

export function verifiesAfterHandoff(definition: EvidenceDefinition) {
  return definition.receipt?.kind === "publication" && definition.receipt.afterHandoff === true;
}
