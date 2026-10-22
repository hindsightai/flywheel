import { z } from "zod";
import { Actor } from "./actors";
import { Id, Slug } from "../domain/slug";

export const DECISION_STATUSES = ["open", "decided", "dismissed", "cancelled"] as const;
export const DecisionStatus = z.enum(DECISION_STATUSES);
export type DecisionStatus = z.infer<typeof DecisionStatus>;

export const DECISION_URGENCIES = ["whenever", "soon", "now"] as const;
export const DecisionUrgency = z.enum(DECISION_URGENCIES);
export type DecisionUrgency = z.infer<typeof DecisionUrgency>;

export const DecisionOption = z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(120) }).meta({ id: "DecisionOption" });
export type DecisionOption = z.infer<typeof DecisionOption>;

/**
 * What a decision with no options of its own offers: yes, or no.
 *
 * Stored `options` stays empty — the product renders two buttons rather than inventing a list — but the
 * *answer* still has to say which of the two it was. A yes/no answered with nothing recorded would be a
 * decided decision whose record cannot say what was decided, which is the one thing this table is for.
 */
export const YES_NO_OPTION_IDS = ["yes", "no"] as const;

/**
 * One choice waiting on a person.
 *
 * The computed decisions in the inbox stay computed — the thing waiting *is* the approval, and a copy would
 * be a second truth. This is the durable kind: a choice nothing else owns, raised by an agent or an operator,
 * and the record of how it was answered.
 *
 * `options` empty means yes or no, and the product renders two buttons rather than inventing a list.
 */
export const Decision = z
  .object({
    id: Id,
    title: z.string(),
    detail: z.string(),
    options: z.array(DecisionOption),
    status: DecisionStatus,
    urgency: DecisionUrgency,
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    raisedBy: Actor.nullable(),
    chosenOptionId: z.string().nullable(),
    reason: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    archivedAt: z.iso.datetime().nullable(),
    /** This person's own triage, which is per person and never the decision's. */
    snoozedUntil: z.iso.datetime().nullable(),
    /**
     * The queues this decision is in, which is where the card's verbs and its identity chip come from.
     *
     * Paperclip's card shows a gate — `release-readiness · v1` in a monospace chip — because its decisions
     * arrive through a named gate that supplies the two button labels. Ours arrive into queues, so the queue
     * is the gate: its key is the chip, and the decision's own options are the verbs.
     */
    queueKeys: z.array(Slug),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Decision" });
export type Decision = z.infer<typeof Decision>;

export const DecisionList = z.object({ items: z.array(Decision) }).meta({ id: "DecisionList" });
export type DecisionList = z.infer<typeof DecisionList>;

export const DecisionCreate = z
  .object({
    title: z.string().min(1).max(200),
    detail: z.string().max(5000).default(""),
    options: z.array(DecisionOption).max(8).default([]),
    urgency: DecisionUrgency.default("soon"),
    taskId: Id.nullable().default(null),
  })
  .meta({ id: "DecisionCreate" });
export type DecisionCreate = z.infer<typeof DecisionCreate>;

/**
 * Answering one.
 *
 * `optionId` must be one the decision offers — one of its own options, or `yes`/`no` when it has none. An
 * option id nobody offered is a record of something that did not happen.
 */
export const DecideRequest = z
  .object({ optionId: z.string().min(1).max(40), reason: z.string().max(5000).default("") })
  .meta({ id: "DecideRequest" });
export type DecideRequest = z.infer<typeof DecideRequest>;

export const DecisionStats = z
  .object({ open: z.number().int().nonnegative(), decidedToday: z.number().int().nonnegative(), oldestOpenAt: z.iso.datetime().nullable() })
  .meta({ id: "DecisionStats" });
export type DecisionStats = z.infer<typeof DecisionStats>;

/**
 * A named place decisions go, addressed by its key.
 *
 * The key is what appears in the URL, because a queue is a thing people link to and talk about — a uuid in
 * that sentence is unusable.
 */
export const DecisionQueue = z
  .object({
    key: Slug,
    name: z.string(),
    description: z.string(),
    seedRule: z.object({ urgency: DecisionUrgency.nullable().default(null), raisedByKind: z.enum(["agent", "user"]).nullable().default(null) }).nullable(),
    position: z.number().int(),
    openCount: z.number().int().nonnegative(),
  })
  .meta({ id: "DecisionQueue" });
export type DecisionQueue = z.infer<typeof DecisionQueue>;

export const DecisionQueueList = z.object({ items: z.array(DecisionQueue) }).meta({ id: "DecisionQueueList" });
export type DecisionQueueList = z.infer<typeof DecisionQueueList>;

export const DecisionQueueCreate = z
  .object({
    key: Slug,
    name: z.string().min(1).max(80),
    description: z.string().max(2000).default(""),
    seedRule: z.object({ urgency: DecisionUrgency.nullable().default(null), raisedByKind: z.enum(["agent", "user"]).nullable().default(null) }).nullable().default(null),
  })
  .meta({ id: "DecisionQueueCreate" });
export type DecisionQueueCreate = z.infer<typeof DecisionQueueCreate>;

export const DecisionQueuePatch = z
  .object({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(2000).optional(),
    seedRule: z.object({ urgency: DecisionUrgency.nullable().default(null), raisedByKind: z.enum(["agent", "user"]).nullable().default(null) }).nullable().optional(),
    position: z.number().int().min(0).optional(),
  })
  .meta({ id: "DecisionQueuePatch" });
export type DecisionQueuePatch = z.infer<typeof DecisionQueuePatch>;

export const TriageDecision = z
  .object({ snoozedUntil: z.iso.datetime().nullable().default(null), note: z.string().max(2000).default("") })
  .meta({ id: "TriageDecision" });
export type TriageDecision = z.infer<typeof TriageDecision>;

/**
 * How a decision was answered, kept so the same question can be answered the same way next time.
 *
 * Not a transcript and not a model's weights: the question, the answer, and the sentence the person gave for
 * it. It copies the text rather than pointing at the decision, because it outlives it.
 */
export const DecisionTrainingExample = z
  .object({ id: Id, decisionId: Id.nullable(), question: z.string(), detail: z.string(), chosenLabel: z.string(), reason: z.string(), createdAt: z.iso.datetime() })
  .meta({ id: "DecisionTrainingExample" });
export type DecisionTrainingExample = z.infer<typeof DecisionTrainingExample>;

export const DecisionTrainingExampleList = z.object({ items: z.array(DecisionTrainingExample) }).meta({ id: "DecisionTrainingExampleList" });
export type DecisionTrainingExampleList = z.infer<typeof DecisionTrainingExampleList>;

/**
 * One answer for several questions at once.
 *
 * Paperclip keeps a `decision_bundles` table: you build a bundle, then answer it. Hindsight has no such
 * table and no such step — the list already groups the questions that look alike, and the bundle is the
 * act of answering them together, not an object to create first. The server refuses a set whose members
 * do not offer the same option, because one answer covering two different questions is not one answer.
 */
export const BundleDecideRequest = z
  .object({ decisionIds: z.array(Id).min(1).max(50), optionId: z.string().min(1).max(40), reason: z.string().max(5000).default("") })
  .meta({ id: "BundleDecideRequest" });
export type BundleDecideRequest = z.infer<typeof BundleDecideRequest>;

export const BundleDecideResult = z.object({ decided: z.array(Decision) }).meta({ id: "BundleDecideResult" });
export type BundleDecideResult = z.infer<typeof BundleDecideResult>;

/**
 * How long answered decisions keep filling the list.
 *
 * `autoArchive` is off by default: hiding somebody's work for them, on a timer nobody set, is the kind of
 * helpfulness that loses things. Off means the product proposes and a person agrees.
 */
export const DecisionRetention = z
  .object({ keepDecidedDays: z.number().int().min(1).max(3650), autoArchive: z.boolean(), updatedAt: z.iso.datetime().nullable() })
  .meta({ id: "DecisionRetention" });
export type DecisionRetention = z.infer<typeof DecisionRetention>;

export const DecisionRetentionPatch = z
  .object({ keepDecidedDays: z.number().int().min(1).max(3650).optional(), autoArchive: z.boolean().optional() })
  .meta({ id: "DecisionRetentionPatch" });
export type DecisionRetentionPatch = z.infer<typeof DecisionRetentionPatch>;

/** What archiving by the policy would do, so a person can agree to it rather than discover it. */
export const DecisionArchiveProposal = z
  .object({ horizon: z.iso.datetime(), keepDecidedDays: z.number().int(), items: z.array(Decision) })
  .meta({ id: "DecisionArchiveProposal" });
export type DecisionArchiveProposal = z.infer<typeof DecisionArchiveProposal>;

export const DecisionArchiveResult = z.object({ archived: z.number().int().nonnegative() }).meta({ id: "DecisionArchiveResult" });
export type DecisionArchiveResult = z.infer<typeof DecisionArchiveResult>;

/**
 * Which harness writes the one-line summary on a decision.
 *
 * Paperclip asks for a provider, a model and a key. Hindsight asks for none of those: the instance already
 * has a configured harness with its credential entered once, and a second credential to summarise a
 * sentence would be a step that buys nothing. `harnessKind` names one this instance already has.
 *
 * Null is a company that has not chosen one, which is the default and stays working: no summary, every
 * endpoint still answers.
 */
export const DecisionModel = z
  .object({ harnessKind: z.string(), model: z.string().nullable(), note: z.string(), chosenAt: z.iso.datetime() })
  .meta({ id: "DecisionModel" });
export type DecisionModel = z.infer<typeof DecisionModel>;

export const DecisionModelSetting = z.object({ current: DecisionModel.nullable() }).meta({ id: "DecisionModelSetting" });
export type DecisionModelSetting = z.infer<typeof DecisionModelSetting>;

export const DecisionModelPut = z
  .object({ harnessKind: z.string().min(1).max(60), model: z.string().min(1).max(120).nullable().default(null), note: z.string().max(500).default("") })
  .meta({ id: "DecisionModelPut" });
export type DecisionModelPut = z.infer<typeof DecisionModelPut>;

export const DecisionModelHistory = z.object({ items: z.array(DecisionModel) }).meta({ id: "DecisionModelHistory" });
export type DecisionModelHistory = z.infer<typeof DecisionModelHistory>;

/** What this instance could be asked to summarise with, and which of those are ready. */
export const DecisionModelAvailability = z
  .object({ items: z.array(z.object({ harnessKind: z.string(), label: z.string(), configured: z.boolean() })) })
  .meta({ id: "DecisionModelAvailability" });
export type DecisionModelAvailability = z.infer<typeof DecisionModelAvailability>;

/**
 * Whether the chosen harness could actually summarise anything right now.
 *
 * `reason` is the machine-readable half and carries why not: no model chosen, an unknown harness kind, or a
 * harness that is known but not configured. A test that answered "ok" without looking would be worse than
 * no test at all.
 */
export const DecisionModelTest = z
  .object({ ok: z.boolean(), harnessKind: z.string().nullable(), reason: z.enum(["ok", "not_configured", "unknown_harness", "no_model_chosen"]) })
  .meta({ id: "DecisionModelTest" });
export type DecisionModelTest = z.infer<typeof DecisionModelTest>;

export const DecisionTrainingExampleCreate = z
  .object({
    question: z.string().min(1).max(200),
    detail: z.string().max(5000).default(""),
    chosenLabel: z.string().min(1).max(120),
    reason: z.string().max(5000).default(""),
  })
  .meta({ id: "DecisionTrainingExampleCreate" });
export type DecisionTrainingExampleCreate = z.infer<typeof DecisionTrainingExampleCreate>;

export const DecisionTrainingExamplePatch = z
  .object({
    question: z.string().min(1).max(200).optional(),
    detail: z.string().max(5000).optional(),
    chosenLabel: z.string().min(1).max(120).optional(),
    reason: z.string().max(5000).optional(),
  })
  .meta({ id: "DecisionTrainingExamplePatch" });
export type DecisionTrainingExamplePatch = z.infer<typeof DecisionTrainingExamplePatch>;

/** The first few lines of the export, so somebody can see the shape before downloading the whole file. */
export const DecisionTrainingPreview = z
  .object({ total: z.number().int().nonnegative(), lines: z.array(z.string()) })
  .meta({ id: "DecisionTrainingPreview" });
export type DecisionTrainingPreview = z.infer<typeof DecisionTrainingPreview>;
