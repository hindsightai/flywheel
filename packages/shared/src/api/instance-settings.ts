import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Settings for the instance as a whole.
 *
 * Both halves are normalised on read rather than validated on write, and that is the whole design: a flag
 * removed from the product in a later version must stop being read without anybody migrating settings, and a
 * flag added must take its default on an instance whose row predates it. `normaliseSettings` below is what
 * does it; the schemas carry the defaults and stay plain, because a Zod `.catch()` has no OpenAPI
 * representation and the document is generated from these.
 */
export const InstanceGeneralSettings = z
  .object({
    /**
     * Whether a person's name is written into run logs. Off by default because a log is a file that gets
     * copied into a bug report, and the name of the operator who triggered a run is rarely what the report
     * is about. The audit trail is unaffected: `agent_action_audit` is not a log.
     */
    censorUsernameInLogs: z.boolean(),
    /** How many database backups to keep. 0 keeps every one, which is a choice somebody has to make deliberately. */
    backupRetention: z.number().int().min(0).max(365),
    /**
     * Where work may run. `any` is unrestricted; `sandboxed` refuses the local and ssh drivers instance-wide,
     * whatever an environment says. A company cannot widen it — that is the point of it being here.
     */
    executionMode: z.enum(["any", "sandboxed"]),
  })
  .meta({ id: "InstanceGeneralSettings" });
export type InstanceGeneralSettings = z.infer<typeof InstanceGeneralSettings>;

/**
 * The surfaces an operator can turn on before they are finished.
 *
 * Deliberately *our* list, not Paperclip's. Paperclip carries about forty flags, most of which name features
 * we either ship unconditionally or do not have; copying them would be shipping settings that control nothing,
 * which is the kind of thing this build removes rather than adds. Every flag here gates a surface that exists.
 */
export const InstanceExperimentalSettings = z
  .object({
    /** W7: a direct chat with one agent, as a task carrying a conversation. */
    enableAgentChat: z.boolean(),
    /** W6: the board-room chat and the artifact gallery. */
    enableBoardChat: z.boolean(),
    /** W8: status cards and the written summaries over them. */
    enableStatusCards: z.boolean(),
    /** W9: the decision inbox and its queues. */
    enableDecisions: z.boolean(),
    /** W10: routines — scheduled and triggered work. */
    enableRoutines: z.boolean(),
    /** W11: cases and the pipelines they move through. */
    enablePipelines: z.boolean(),
    /** W12: skills, their studio, and git-backed sources. */
    enableSkills: z.boolean(),
    /** W13: plugins, their pages and their jobs. */
    enablePlugins: z.boolean(),
  })
  .meta({ id: "InstanceExperimentalSettings" });
export type InstanceExperimentalSettings = z.infer<typeof InstanceExperimentalSettings>;

export const PatchInstanceGeneralSettings = InstanceGeneralSettings.partial().meta({ id: "PatchInstanceGeneralSettings" });
export type PatchInstanceGeneralSettings = z.infer<typeof PatchInstanceGeneralSettings>;

export const PatchInstanceExperimentalSettings = InstanceExperimentalSettings.partial().meta({ id: "PatchInstanceExperimentalSettings" });
export type PatchInstanceExperimentalSettings = z.infer<typeof PatchInstanceExperimentalSettings>;

export const InstanceSettings = z
  .object({ general: InstanceGeneralSettings, experimental: InstanceExperimentalSettings, defaultEnvironmentId: Id.nullable() })
  .meta({ id: "InstanceSettings" });
export type InstanceSettings = z.infer<typeof InstanceSettings>;

export const PatchInstanceSettings = z
  .object({ general: PatchInstanceGeneralSettings.optional(), experimental: PatchInstanceExperimentalSettings.optional(), defaultEnvironmentId: Id.nullable().optional() })
  .meta({ id: "PatchInstanceSettings" });
export type PatchInstanceSettings = z.infer<typeof PatchInstanceSettings>;

/**
 * Draining: finish what is running, admit nothing new.
 *
 * `since` rather than a boolean, because the question an operator asks of a drain that is taking too long is
 * "how long has this been going?" and a boolean cannot answer it. `inFlight` is what is still running, which
 * is the other half of the same question.
 */
export const TaskDrain = z
  .object({ draining: z.boolean(), since: z.iso.datetime().nullable(), reason: z.string().nullable(), inFlight: z.number().int().min(0) })
  .meta({ id: "TaskDrain" });
export type TaskDrain = z.infer<typeof TaskDrain>;

export const StartTaskDrain = z.object({ reason: z.string().max(200).default("") }).meta({ id: "StartTaskDrain" });
export type StartTaskDrain = z.infer<typeof StartTaskDrain>;

/** What the instance is doing right now, for somebody deciding whether it is safe to restart it. */
export const InstanceLifecycle = z
  .object({
    drain: TaskDrain,
    runningRuns: z.number().int().min(0),
    queuedWakes: z.number().int().min(0),
    companies: z.number().int().min(0),
    activeAgents: z.number().int().min(0),
    /** True when nothing is running and nothing is queued: the only state in which a restart loses nothing. */
    quiet: z.boolean(),
  })
  .meta({ id: "InstanceLifecycle" });
export type InstanceLifecycle = z.infer<typeof InstanceLifecycle>;

export const BACKUP_STATUSES = ["running", "succeeded", "failed"] as const;
export const BackupStatus = z.enum(BACKUP_STATUSES);
export type BackupStatus = z.infer<typeof BackupStatus>;

export const DatabaseBackup = z
  .object({
    id: Id,
    path: z.string(),
    sizeBytes: z.number().int().nullable(),
    status: BackupStatus,
    errorCode: z.string().nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "DatabaseBackup" });
export type DatabaseBackup = z.infer<typeof DatabaseBackup>;

export const DatabaseBackupList = z.object({ items: z.array(DatabaseBackup) }).meta({ id: "DatabaseBackupList" });
export type DatabaseBackupList = z.infer<typeof DatabaseBackupList>;

/**
 * A place this instance could be deployed, as the product knows about it.
 *
 * Read-only, and empty on a local install: nothing here provisions anything. It exists so the page that will
 * one day offer a managed deployment has something to render, and so that page is honestly empty today rather
 * than absent.
 */
export const CloudStack = z
  .object({ id: z.string(), name: z.string(), region: z.string(), status: z.enum(["available", "unavailable"]), url: z.string().nullable() })
  .meta({ id: "CloudStack" });
export type CloudStack = z.infer<typeof CloudStack>;

export const CloudStackList = z.object({ items: z.array(CloudStack) }).meta({ id: "CloudStackList" });
export type CloudStackList = z.infer<typeof CloudStackList>;

/**
 * The defaults, written out rather than attached to the fields with `.default()`.
 *
 * Two reasons, both found the hard way. A Zod field carrying a default still supplies it through `.partial()`,
 * so `PatchInstanceExperimentalSettings.parse({ enableDecisions: true })` would return *every* flag with its
 * default — and merging that over the stored object silently turns off everything the operator had turned on.
 * And `.catch()`, which would give the leniency these need, has no OpenAPI representation at all, so the
 * document this package generates refuses to build.
 *
 * So: plain required fields, an explicit default per key, and `normalise*` as the only reader.
 */
export const INSTANCE_GENERAL_DEFAULTS: InstanceGeneralSettings = { censorUsernameInLogs: false, backupRetention: 14, executionMode: "any" };

export const INSTANCE_EXPERIMENTAL_DEFAULTS: InstanceExperimentalSettings = {
  enableAgentChat: false,
  enableBoardChat: false,
  enableStatusCards: false,
  enableDecisions: false,
  enableRoutines: false,
  enablePipelines: false,
  enableSkills: false,
  enablePlugins: false,
};

/**
 * One stored object, read leniently: each field on its own, a bad value falling back to its default.
 *
 * Field by field rather than one `safeParse` over the whole object, because a whole-object fallback throws
 * away the seven settings that were fine along with the one that was not. A row written by a newer build, or
 * hand-edited, should cost at most the field that is wrong.
 *
 * Unknown keys are dropped from the result and — separately, in the service — kept in storage, which is what
 * lets a flag be removed from the product without migrating anybody's settings.
 */
function lenient<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>, defaults: z.infer<z.ZodObject<Shape>>, raw: unknown): z.infer<z.ZodObject<Shape>> {
  const stored = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...defaults };
  for (const [key, field] of Object.entries(schema.shape)) {
    const parsed = (field as z.ZodType).safeParse(stored[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return schema.parse(out);
}

export const normaliseGeneral = (raw: unknown): InstanceGeneralSettings => lenient(InstanceGeneralSettings, INSTANCE_GENERAL_DEFAULTS, raw);
export const normaliseExperimental = (raw: unknown): InstanceExperimentalSettings => lenient(InstanceExperimentalSettings, INSTANCE_EXPERIMENTAL_DEFAULTS, raw);
