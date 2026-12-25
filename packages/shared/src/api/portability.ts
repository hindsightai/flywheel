import { StoredTaskTitle, TaskReturnMode } from "./tasks";
import { StageReview } from "./stages";
import { z } from "zod";
import { Id, Slug, TaskKey } from "../domain/slug";
import { DeliverableFields, DeliverableMedia, FunctionTraits } from "./business-functions";
import { EvidenceDefinition } from "./work-evidence";
import { RoutineOnMissed, RoutineOnOverlap } from "./routines";

/**
 * A company as a bundle: everything that is the company's own definition, and nothing that is a secret, a
 * session, a key, or a record of what happened.
 *
 * The honest part is the fidelity report: it names what the bundle cannot carry, by count, so an operator
 * who exports a company knows what they will set up again on the other side rather than finding out later.
 */
export const BUNDLE_SCHEMA = "flywheel-company-bundle/2";
const LegacyBundleSchema = z.enum(["flywheel-company-bundle/1", "hindsight-company-bundle/1"]);
export const BundleSchema = z.enum([BUNDLE_SCHEMA, ...LegacyBundleSchema.options]);

export const BundleInclude = z
  .object({
    company: z.boolean().default(true),
    labels: z.boolean().default(true),
    agents: z.boolean().default(true),
    skills: z.boolean().default(true),
    tasks: z.boolean().default(true),
    routines: z.boolean().default(true),
    pipelines: z.boolean().default(true),
    documents: z.boolean().default(true),
  })
  .meta({ id: "BundleInclude" });
export type BundleInclude = z.infer<typeof BundleInclude>;

const Text = z.string().max(200_000);
const Name = z.string().min(1).max(200);
const Dates = { createdAt: z.iso.datetime().optional() };

export const BundleAgent = z
  .object({
    slug: Slug,
    name: Name,
    role: z.string(),
    title: z.string(),
    charter: Text,
    status: z.enum(["active", "paused"]),
    reportsToSlug: Slug.nullable(),
    /** The harness kind and its non-secret config. Keys that looked like credentials were taken out and listed under `envInputs`. */
    harness: z.object({ kind: z.string(), config: z.record(z.string(), z.unknown()) }).nullable(),
    heartbeat: z.record(z.string(), z.unknown()),
    skillSlugs: z.array(Slug),
  })
  .meta({ id: "BundleAgent" });
export const BundleSkill = z.object({ slug: Slug, enabled: z.boolean(), files: z.array(z.object({ path: z.string().min(1).max(200), body: Text })).min(1) }).meta({ id: "BundleSkill" });
const BundleTeam = z.object({ slug: Slug, name: Name, taskKey: TaskKey.optional() });
export const BundleTask = z
  .object({
    identifier: z.string(),
    team: BundleTeam.nullable().optional(),
    title: StoredTaskTitle,
    description: Text,
    status: z.string(),
    priority: z.number().int().min(0).max(4),
    assigneeSlug: Slug.nullable(),
    parentIdentifier: z.string().nullable(),
    returnMode: TaskReturnMode.optional(),
    dueDate: z.string().nullable(),
    labels: z.array(z.string()),
    comments: z.array(z.object({ authorSlug: Slug.nullable(), body: Text, ...Dates })),
    ...Dates,
  })
  .meta({ id: "BundleTask" });
export const BundleRoutine = z
  .object({
    name: Name,
    description: Text,
    instructions: Text,
    taskTitle: Name,
    agentSlug: Slug.nullable(),
    priority: z.number().int().min(0).max(4),
    enabled: z.boolean(),
    skipWhenOpen: z.boolean(),
    /** The delivery policy. A bundle written before the policy has none: import reads `skipWhenOpen` and the defaults. */
    onOverlap: RoutineOnOverlap.optional(),
    onMissed: RoutineOnMissed.default("skip"),
    skipWhenQuiet: z.boolean().default(false),
    /** Plan 2026-11-24, Part B: the slugs of the skills the routine names. A bundle written before Part B has none. */
    skills: z.array(Slug).default([]),
    /** A public trigger travels as its kind and nothing else: the new company mints its own address and secret. */
    triggers: z.array(z.object({ kind: z.string(), schedule: z.record(z.string(), z.unknown()).nullable(), enabled: z.boolean() })),
  })
  .meta({ id: "BundleRoutine" });
export const BundlePipeline = z
  .object({
    key: Slug,
    name: Name,
    description: Text,
    enabled: z.boolean(),
    intakeForm: z.array(z.record(z.string(), z.unknown())),
    /**
     * `automation` is read from an older bundle and ignored. A task moved to a stage goes to the stage's owner.
     * `skillSlug` is the skill of the stage. An older bundle has none.
     */
    stages: z.array(z.object({ key: Slug, name: Name, description: Text, position: z.number().int(), ownerAgentSlug: Slug.nullable(), skillSlug: Slug.nullable().default(null), review: StageReview.nullable().optional(), automation: z.record(z.string(), z.unknown()).optional(), isTerminal: z.boolean(), slaMinutes: z.number().int().nullable() })),
    transitions: z.array(z.object({ fromKey: Slug, toKey: Slug })),
  })
  .meta({ id: "BundlePipeline" });
export const BundleDocument = z
  .object({ ownerKind: z.enum(["company", "agent", "routine", "pipeline"]), ownerRef: z.string().nullable(), key: z.string(), title: Name, body: Text, purpose: z.string().min(1).max(300).nullable().optional(), maxChars: z.number().int().min(1000).max(50_000).nullable().optional() })
  .meta({ id: "BundleDocument" });
/** A value the company needed that the bundle does not carry: a vault key, by name, and where it was used. */
export const BundleEnvInput = z.object({ key: z.string(), kind: z.literal("secret"), requirement: z.enum(["required", "optional"]), usedBy: z.array(z.string()) }).meta({ id: "BundleEnvInput" });

export const BundleWorkFunction = z.object({
  team:BundleTeam.extend({members:z.array(Slug).optional()}),slug:Slug,name:Name,traits:FunctionTraits,pipelineKey:Slug.nullable(),leadSlug:Slug.nullable(),
  types:z.array(z.object({key:Slug,label:Name,isDeliverable:z.boolean(),pipelineKey:Slug.nullable(),completedBy:z.string().nullable(),
    media:DeliverableMedia.nullable(), maxBytes:z.number().positive().nullable(),resultAfterHours:z.number().nonnegative().nullable(),
    resultReadsAtHours:z.array(z.number().nonnegative()).nullable(),versions:z.array(z.object({version:z.number().int().positive(),fields:DeliverableFields,reason:Text})).min(1),
    policies:z.array(z.object({stageKey:Slug,key:Slug,version:z.number().int().positive(),definition:EvidenceDefinition,reason:Text}))})),
});
export type BundleWorkFunction = z.infer<typeof BundleWorkFunction>;
const CurrentBundle = z
  .object({
    schema: z.literal(BUNDLE_SCHEMA),
    generatedAt: z.iso.datetime(),
    source: z.object({ companyId: Id, companyName: z.string(), companySlug: Slug }),
    includes: BundleInclude,
    company: z.object({ name: Name, slug: Slug, description: Text, taskKey: z.string(), settings: z.record(z.string(), z.unknown()) }).nullable(),
    labels: z.array(z.object({ name: z.string().min(1).max(60), color: z.string() })),
    agents: z.array(BundleAgent),
    skills: z.array(BundleSkill),
    tasks: z.array(BundleTask),
    routines: z.array(BundleRoutine),
    pipelines: z.array(BundlePipeline),
    workFunctions:z.array(BundleWorkFunction).optional(),
    documents: z.array(BundleDocument),
    envInputs: z.array(BundleEnvInput),
  });
const LegacyBundle = CurrentBundle.extend({
  schema: LegacyBundleSchema,
  projects: z.array(z.unknown()).length(0, "Bundles containing retired projects cannot be imported").optional(),
  tasks: z.array(BundleTask.extend({ projectKey: z.null().optional() })),
  routines: z.array(BundleRoutine.extend({ projectKey: z.null().optional() })),
});

export const CompanyBundle = z.discriminatedUnion("schema", [CurrentBundle, LegacyBundle]).transform(bundle => bundle.schema === BUNDLE_SCHEMA ? bundle : CurrentBundle.parse({ ...bundle, schema: BUNDLE_SCHEMA })).meta({ id: "CompanyBundle" });
export type CompanyBundle = z.infer<typeof CompanyBundle>;

export const BUNDLE_COUNT_KEYS = ["labels", "agents", "skills", "tasks", "comments", "routines", "pipelines", "documents"] as const;
export const BundleCounts = z.record(z.enum(BUNDLE_COUNT_KEYS), z.number().int().nonnegative()).meta({ id: "BundleCounts" });
export type BundleCounts = z.infer<typeof BundleCounts>;

/** What the bundle leaves behind, by count. Every key is a thing a company has that cannot travel, and why is in the warning. */
export const FIDELITY_COUNT_KEYS = ["runs", "costEvents", "activity", "approvals", "secrets", "agentApiKeys", "toolConnections", "chatEndpoints", "attachments", "pluginState", "skillSources"] as const;
export const FidelityWarning = z.object({ code: z.string(), severity: z.enum(["info", "warning"]), message: z.string() }).meta({ id: "FidelityWarning" });
export const FidelityReport = z
  .object({ schema: z.enum(["flywheel-export-fidelity/1", "hindsight-export-fidelity/1"]), companyId: Id, counts: z.record(z.enum(FIDELITY_COUNT_KEYS), z.number().int().nonnegative()), warnings: z.array(FidelityWarning), generatedAt: z.iso.datetime() })
  .meta({ id: "FidelityReport" });
export type FidelityReport = z.infer<typeof FidelityReport>;

export const ExportRequest = z.object({ include: BundleInclude.partial().default({}), agents: z.union([z.literal("all"), z.array(Slug).max(500)]).default("all") }).meta({ id: "ExportRequest" });
export type ExportRequest = z.infer<typeof ExportRequest>;

export const ExportPreview = z.object({ counts: BundleCounts, warnings: z.array(z.string()), fidelity: FidelityReport, bundleBytes: z.number().int() }).meta({ id: "ExportPreview" });
export type ExportPreview = z.infer<typeof ExportPreview>;

export const CompanyExport = z
  .object({ id: Id, companyId: Id, counts: BundleCounts, warnings: z.array(z.string()), fidelity: FidelityReport, bundleBytes: z.number().int(), contentUrl: z.string(), createdBy: Id.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "CompanyExport" });
export type CompanyExport = z.infer<typeof CompanyExport>;
export const CompanyExportList = z.object({ items: z.array(CompanyExport) }).meta({ id: "CompanyExportList" });

export const ImportSource = z
  .discriminatedUnion("type", [z.object({ type: z.literal("inline"), bundle: CompanyBundle }), z.object({ type: z.literal("export"), exportId: Id })])
  .meta({ id: "ImportSource" });
export const ImportTarget = z
  .discriminatedUnion("mode", [z.object({ mode: z.literal("existing_company") }), z.object({ mode: z.literal("new_company"), name: Name.optional(), slug: Slug.optional() })])
  .meta({ id: "ImportTarget" });
export const COLLISION_STRATEGIES = ["rename", "skip"] as const;
export const ImportRequest = z
  .object({
    source: ImportSource,
    include: BundleInclude.partial().default({}),
    target: ImportTarget,
    agents: z.union([z.literal("all"), z.array(Slug).max(500)]).default("all"),
    /** What to do when a slug or key is already taken: `rename` gives it a numbered one, `skip` leaves it out. */
    collisionStrategy: z.enum(COLLISION_STRATEGIES).default("rename"),
    nameOverrides: z.record(Slug, Name).default({}),
    /** Imported routines arrive off and imported agents paused, so nothing starts until somebody looks. */
    pauseAutomations: z.boolean().default(true),
  })
  .meta({ id: "ImportRequest" });
export type ImportRequest = z.infer<typeof ImportRequest>;

const Plan = z.object({ ref: z.string(), action: z.enum(["create", "skip"]), plannedRef: z.string(), reason: z.string().nullable() });
export const ImportPlan = Plan.meta({ id: "ImportPlan" });
export type ImportPlan = z.infer<typeof ImportPlan>;
export const ImportPreview = z
  .object({
    jobId: Id,
    company: z.object({ action: z.enum(["create", "reuse"]), name: z.string(), slug: Slug }),
    labels: z.array(ImportPlan),
    agents: z.array(ImportPlan),
    skills: z.array(ImportPlan),
    tasks: z.object({ create: z.number().int(), skip: z.number().int() }),
    routines: z.array(ImportPlan),
    pipelines: z.array(ImportPlan),
    documents: z.object({ create: z.number().int(), skip: z.number().int() }),
    envInputs: z.array(z.object({ key: z.string(), status: z.enum(["present", "missing"]), usedBy: z.array(z.string()) })),
    warnings: z.array(z.string()),
  })
  .meta({ id: "ImportPreview" });
export type ImportPreview = z.infer<typeof ImportPreview>;

const Outcome = z.object({ ref: z.string(), id: Id.nullable(), action: z.enum(["created", "skipped"]), plannedRef: z.string(), reason: z.string().nullable() });
export const ImportOutcome = Outcome.meta({ id: "ImportOutcome" });
export const ImportResult = z
  .object({
    jobId: Id,
    company: z.object({ id: Id, name: z.string(), slug: Slug, action: z.enum(["created", "reused"]) }),
    labels: z.array(ImportOutcome),
    agents: z.array(ImportOutcome),
    skills: z.array(ImportOutcome),
    tasks: z.array(ImportOutcome),
    routines: z.array(ImportOutcome),
    pipelines: z.array(ImportOutcome),
    documents: z.object({ created: z.number().int(), skipped: z.number().int() }),
    warnings: z.array(z.string()),
  })
  .meta({ id: "ImportResult" });
export type ImportResult = z.infer<typeof ImportResult>;

export const ImportJobStatus = z.enum(["previewed", "applied", "failed"]);
export const ImportJob = z
  .object({ id: Id, companyId: Id, targetCompanyId: Id.nullable(), status: ImportJobStatus, source: z.string(), bundleBytes: z.number().int(), preview: ImportPreview.nullable(), result: ImportResult.nullable(), error: z.string().nullable(), createdBy: Id.nullable(), createdAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable() })
  .meta({ id: "ImportJob" });
export type ImportJob = z.infer<typeof ImportJob>;
export const ImportJobList = z.object({ items: z.array(ImportJob) }).meta({ id: "ImportJobList" });
