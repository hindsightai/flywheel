import { OwnerDecisionBaseline } from "./owner-decision";
import { z } from "zod";
import { Id } from "../domain/slug";
import { ActorKind } from "./actors";
import { ArtifactKind } from "./artifacts";
import { BlockedReason } from "./blockers";
import { EvidenceDefinition } from "./work-evidence";
import { DeliverableFields, DeliverableMedia } from "./business-functions";
import { DocumentFormat } from "./documents";
import { MeasureUnit } from "./solutions";
import { TaskIdentifier, TaskStatus } from "./tasks";

/**
 * Work products: what a function delivers or works, such as an article or a ticket. Spec 2026-11-03.
 *
 * A work product is in one stage of its type's stages. A task is one step of it. The Work page, the work product
 * page and the Task Board read these shapes.
 */

/** A query flag. `z.coerce.boolean()` reads "false" as true, so the two words are spelled out. */
const QueryFlag = z.enum(["true", "false"]).transform((value) => value === "true");

const WorkProductTitle = z.string().trim().min(1).max(200);
/** The type's field values, by field name. The server checks them against the type's field list. */
export const WorkProductFields = z.record(z.string(), z.unknown());

export const WORK_PRODUCT_SOURCES = ["agent", "person", "routine", "external"] as const;
export const WorkProductSource = z.enum(WORK_PRODUCT_SOURCES);
export type WorkProductSource = z.infer<typeof WorkProductSource>;

export const WORK_PRODUCT_ACTIVITY_KINDS = ["created", "moved", "sent_back", "sent_out", "closed", "fields_changed", "outcome_corrected", "outcome_confirmed"] as const;
export const WorkProductActivityKind = z.enum(WORK_PRODUCT_ACTIVITY_KINDS);
export type WorkProductActivityKind = z.infer<typeof WorkProductActivityKind>;

export const WorkProductStageRef = z.object({ id: Id, key: z.string(), name: z.string(), position: z.number().int(), isTerminal: z.boolean() }).meta({ id: "WorkProductStageRef" });
export type WorkProductStageRef = z.infer<typeof WorkProductStageRef>;

/** A named thing: an agent, or a person, by id and name. */
const Named = z.object({ id: Id, name: z.string() });

/** The open task of the work product that has a running run, the agent of that run, and when the run started. */
export const WorkProductWorkingNow = z
  .object({ agent: Named, task: z.object({ id: Id, identifier: TaskIdentifier, title: z.string() }), since: z.iso.datetime() })
  .meta({ id: "WorkProductWorkingNow" });
export type WorkProductWorkingNow = z.infer<typeof WorkProductWorkingNow>;

/**
 * One reading about the work product. `hoursAfterSentOut` is the whole hours from the time the work product went out
 * to the reading. It is null when the work product did not go out, or the reading is older. `early` is true for a
 * reading from before the result wait of its kind of work ended. An early reading counts for no value of a measure.
 */
export const WorkProductFact = z
  .object({ id: Id, measureId: Id, measureKey: z.string(), measureName: z.string(), unit: MeasureUnit, currency: z.string().nullable().optional(), value: z.number(), readAt: z.iso.datetime(), taskId: Id.nullable(), hoursAfterSentOut: z.number().int().nonnegative().nullable(), early: z.boolean() })
  .meta({ id: "WorkProductFact" });
export type WorkProductFact = z.infer<typeof WorkProductFact>;

/**
 * The opening of the deliverable document, as a gallery card draws it: its title, its first characters, the agent of
 * its current version, and the newest picture or video of the work product. A work product from before the deliverable
 * document shows its newest text or document artifact.
 */
export const WorkProductPreview = z
  .object({ title: z.string().nullable(), text: z.string(), by: z.string().nullable(), mediaArtifactId: Id.nullable() })
  .meta({ id: "WorkProductPreview" });
export type WorkProductPreview = z.infer<typeof WorkProductPreview>;

export const WorkOutcome = z.object({
  status: z.enum(["unverified", "authorized", "blocked", "uncertain", "draft_uploaded", "handed_over", "scheduled", "published", "completed"]),
  delivery: z.object({
    operation: z.enum(["upload_draft", "publish", "manual_handoff"]), destination: z.string(), account: z.string(),
    actor: z.enum(["stage_owner", "owner"]), blocker: z.string().nullable(), verifiedAt: z.iso.datetime().nullable(),
  }).nullable().optional(),
  revisionId: Id.nullable(),
  handedOverAt: z.iso.datetime().nullable(),
  scheduledFor: z.iso.datetime({ offset: true }).nullable(),
  completedAt: z.iso.datetime().nullable(),
  /** A day is a reported calendar date; observed_by dates the owner's report when the release itself is undated. */
  publicationTimePrecision: z.enum(["instant", "day", "observed_by"]).nullable().optional(),
  confirmedAt: z.iso.datetime().nullable(),
  confirmedBy: Id.nullable(),
  externalReference: z.string().nullable(),
  canConfirmPublication: z.boolean(),
  publicationExpected: z.boolean(),
  open: z.boolean(),
});
export type WorkOutcome = z.infer<typeof WorkOutcome>;

export const ConfirmPublication = z.strictObject({
  revisionId: Id,
  publishedAt: z.iso.datetime({ offset: true }),
  externalReference: z.string().trim().min(1).max(2000).optional(),
});
export type ConfirmPublication = z.infer<typeof ConfirmPublication>;

/** The lead relays the owner's report and supplies the date and public location they checked. */
export const OwnerPublication = ConfirmPublication.extend({
  ownerTurnId: Id,
  workLinkTurnId: Id.optional(),
  publishedAt: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional(),
  externalReference: z.url({ protocol: /^https?$/ }).max(2000),
  dateSource: z.string().trim().min(1).max(500),
});
export const ProductionPublication = z.strictObject({
  source: z.literal("production"),
  revisionId: Id,
  releaseId: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
});
export const ReconcilePublication = z.union([OwnerPublication, ProductionPublication]);
export type ReconcilePublication = z.infer<typeof ReconcilePublication>;

export const WorkProductListItem = z
  .object({
    id: Id,
    companyId: Id,
    title: z.string(),
    fields: WorkProductFields,
    function: z.object({ id: Id, name: z.string(), slug: z.string() }),
    /** `deliverableMedia`: the category of the required final file. Null when a final file is optional. */
    type: z.object({ id: Id, key: z.string(), label: z.string(), isDeliverable: z.boolean(), deliverableMedia: DeliverableMedia.nullable() }),
    /** Null for a work product of a type with no stages. */
    stage: WorkProductStageRef.nullable(),
    outcome: WorkOutcome.optional(),
    enteredStageAt: z.iso.datetime().nullable(),
    sentOutAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
    /** Why it was stopped before its last stage. Null for a work product that was not stopped. */
    stopReason: z.string().nullable(),
    source: WorkProductSource,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    /** The tasks of the work product so far. `open` counts the tasks that are not done and not cancelled. */
    tasks: z.object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative(), open: z.number().int().nonnegative() }),
    workingNow: WorkProductWorkingNow.nullable(),
    flags: z.object({
      /** An open task of it waits on a person: the same test as a task's `waitsOnPerson`. */
      waitingOnYou: z.boolean(),
      revising: z.boolean().optional(),
      /** An open task of it is blocked. */
      blocked: z.boolean(),
      /** Why the first blocked open task is blocked. Null when no open task carries a reason. */
      blockedReason: BlockedReason.nullable(),
    }),
    /** The newest readings, at most three, newest first. */
    latestFacts: z.array(WorkProductFact),
    /** What a gallery card draws. Null when the work product has nothing to show yet. */
    preview: WorkProductPreview.nullable(),
  })
  .meta({ id: "WorkProductListItem" });
export type WorkProductListItem = z.infer<typeof WorkProductListItem>;

export const WorkProductList = z.object({ items: z.array(WorkProductListItem) }).meta({ id: "WorkProductList" });
export type WorkProductList = z.infer<typeof WorkProductList>;

export const WorkProductHistoryOutcome = z.enum(["all", "completed", "stopped"]);
export type WorkProductHistoryOutcome = z.infer<typeof WorkProductHistoryOutcome>;

export const WorkProductHistoryQuery = z.object({
  teamId: Id,
  typeId: Id,
  outcome: WorkProductHistoryOutcome.default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/).optional(),
});
export type WorkProductHistoryQuery = z.infer<typeof WorkProductHistoryQuery>;

export const WorkProductHistoryItem = z.object({
  id: Id,
  title: z.string(),
  stageName: z.string().nullable(),
  outcome: z.enum(["completed", "stopped", "closed"]),
  finishedAt: z.iso.datetime(),
  stopReason: z.string().nullable(),
}).meta({ id: "WorkProductHistoryItem" });
export type WorkProductHistoryItem = z.infer<typeof WorkProductHistoryItem>;

export const WorkProductHistoryPage = z.object({
  items: z.array(WorkProductHistoryItem),
  nextCursor: z.string().nullable(),
}).meta({ id: "WorkProductHistoryPage" });
export type WorkProductHistoryPage = z.infer<typeof WorkProductHistoryPage>;

export const WorkProductListQuery = z.object({
  order: z.enum(["dashboard", "active-first"]).optional(),
  teamId: Id.optional(),
  functionId: Id.optional(),
  typeId: Id.optional(),
  /** Publication work stays open through confirmation. Stopped work is closed. */
  open: QueryFlag.optional(),
  /** true: only the sent-out work products, newest sent out first. false: only those not sent out. */
  sentOut: QueryFlag.optional(),
  published: QueryFlag.optional(),
  library: QueryFlag.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
});
export type WorkProductListQuery = z.infer<typeof WorkProductListQuery>;

/** One stage of the type, in order, with its owner, its description and the slug of its skill. Null: the stage has no skill. */
export const WorkProductStage = WorkProductStageRef.extend({ ownerAgentId: Id.nullable(), ownerAgentName: z.string().nullable(), description: z.string(), skillSlug: z.string().nullable() }).meta({ id: "WorkProductStage" });
export type WorkProductStage = z.infer<typeof WorkProductStage>;

const NamedActor = z.object({ kind: ActorKind, id: Id, name: z.string().nullable() });

export const WorkProductTask = z
  .object({
    id: Id,
    identifier: TaskIdentifier,
    title: z.string(),
    status: TaskStatus,
    assignee: NamedActor.nullable(),
    /** The stage the work product was in when the task was created: the stage the task serves. */
    stageId: Id.nullable(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    waitsOnPerson: z.boolean(),
    /** Why the task waits. Null when nothing blocks it. */
    blockedReason: BlockedReason.nullable(),
  })
  .meta({ id: "WorkProductTask" });
export type WorkProductTask = z.infer<typeof WorkProductTask>;

export const WorkProductActivity = z
  .object({
    id: Id,
    kind: WorkProductActivityKind,
    observationId: Id.nullable().optional(),
    fromStage: Named.nullable(),
    toStage: Named.nullable(),
    actor: NamedActor.nullable(),
    task: z.object({ id: Id, identifier: TaskIdentifier }).nullable(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "WorkProductActivity" });
export type WorkProductActivity = z.infer<typeof WorkProductActivity>;

/** `sha256` is the hash of the artifact's file. Null for an artifact with no file. */
export const WorkProductArtifact = z.object({ id: Id, kind: ArtifactKind, title: z.string(), createdAt: z.iso.datetime(), taskId: Id.nullable(), sha256: z.string().nullable().optional() }).meta({ id: "WorkProductArtifact" });
export type WorkProductArtifact = z.infer<typeof WorkProductArtifact>;

/** The key of the one document a work product owns: its deliverable. */
export const WORK_PRODUCT_DELIVERABLE_KEY = "deliverable";

export const DirectionAccount = z.object({
  baselineId: Id,
  disposition: z.enum(["preserved", "departure"]),
  explanation: z.string().trim().min(1).max(2000),
  passages: z.array(z.string().min(1).max(2000)).min(1).max(12),
});
export type DirectionAccount = z.infer<typeof DirectionAccount>;
export const DirectionAccounts = z.array(DirectionAccount).max(100);

/**
 * One version of the deliverable. `note` says what changed. The body comes from the document revision route.
 * `mediaArtifactId` is the one picture or video of the version. Only the server sets it, from a hand-over with
 * `deliverable: true`. A later version copies it. Null for a version with no file.
 */
export const WorkProductDeliverableRevision = z
  .object({ id: Id, number: z.number().int().min(1), createdAt: z.iso.datetime(), author: NamedActor.nullable(), taskId: Id.nullable(), note: z.string().nullable(),
    mediaArtifactId: Id.nullable(),
    directionAccounts: DirectionAccounts.optional(),
    /** The number of the version the person sent back, when this version says it keeps that version's file. Null otherwise. */
    sameFileAs: z.number().int().min(1).nullable(),
  })
  .meta({ id: "WorkProductDeliverableRevision" });
export type WorkProductDeliverableRevision = z.infer<typeof WorkProductDeliverableRevision>;

/**
 * The work product's own document. Agents write each stage's result into it as a new revision. The body is the
 * current revision. Null until the first write.
 */
export const WorkProductDeliverable = z
  .object({ documentId: Id, title: z.string(), body: z.string(), format: DocumentFormat, revisions: z.array(WorkProductDeliverableRevision) })
  .meta({ id: "WorkProductDeliverable" });
export type WorkProductDeliverable = z.infer<typeof WorkProductDeliverable>;

export const DeliverableWritePreconditions = z.object({
  directionAccounts: DirectionAccounts.optional(),
  baseRevisionId: Id.nullable().optional(),
  operationId: Id.optional(),
});

export const AgentDeliverableRead = z.object({
  producerTaskId: Id.optional(),
  ownerDecisions: z.array(OwnerDecisionBaseline.extend({ id: Id, threadId: Id })).optional(),
  workProductId: Id,
  workProductTitle: z.string(),
  currentRevisionId: Id.nullable(),
  bodyRevisionId: Id.nullable(),
  deliverable: WorkProductDeliverable.nullable(),
});
export type AgentDeliverableRead = z.infer<typeof AgentDeliverableRead>;


export const WorkProductDetail = WorkProductListItem.extend({
  assignment: z.object({identifier:z.string(),sources:z.array(z.object({id:Id,title:z.string()}))}).optional(),
  deliveryDecision: z.object({
    revisionId: Id, number: z.number().int().positive(), kind: z.enum(["review", "policy"]),
    decidedAt: z.iso.datetime().nullable(), reviewerName: z.string().nullable(),
  }).nullable().optional(),
  pendingDocumentReview: z.object({ threadId: Id, attemptId: Id.optional(), taskId: Id, revisionId: Id, revisionNumber: z.number().int().positive() }).nullable().optional(),
  definition:z.object({version:z.number().int().positive(),fields:DeliverableFields,reason:z.string()}).optional(),
  completionEvidence: z.object({
    policyId: Id, evidenceType: z.string(), definition: EvidenceDefinition,
    observationId: Id.nullable(), accepted: z.boolean(),
  }).nullable().optional(),
  evidenceHistory: z.array(z.object({
    id: Id, policyId: Id, revisionId: Id.nullable(), taskId: Id.nullable(), reporter: z.string(), actorId: Id,
    observedAt: z.iso.datetime(), recordedAt: z.iso.datetime(), target: z.record(z.string(), z.unknown()),
    values: z.record(z.string(), z.unknown()), note: z.string().nullable(),
  })).optional(),
  /** The type's stages, first stage first. Empty for a type with no stages. */
  stages: z.array(WorkProductStage),
  /** The edges between the type's stages. A forward move needs one. Empty for a type with no stages. */
  transitions: z.array(z.object({ fromStageId: Id, toStageId: Id })),
  /** Known visits in chronological order, including returns and the current stage. Independent of activity pagination. */
  stageVisits: z.array(z.object({ stageId: Id, stageName: z.string().nullable(), enteredAt: z.iso.datetime().nullable() })),
  /** Every task of the work product, oldest first. */
  tasks: z.object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative(), open: z.number().int().nonnegative(), items: z.array(WorkProductTask) }),
  /** What happened, newest first. */
  activity: z.array(WorkProductActivity),
  /** The artifacts of the work product and of its tasks, newest first. */
  artifacts: z.array(WorkProductArtifact),
  /** Every reading about the work product, newest first. */
  facts: z.array(WorkProductFact),
  /** The deliverable document, revisions newest first. Null when nobody has written it yet. */
  deliverable: WorkProductDeliverable.nullable(),
  /**
   * The version the person approved last, with its file. The publish step uploads this asset and no other file.
   * Null until a person approves a version.
   */
  approved: z.object({ revisionId: Id, number: z.number().int().min(1), mediaArtifactId: Id.nullable(), assetId: Id.nullable(), sha256: z.string().nullable() }).nullable(),
}).meta({ id: "WorkProductDetail" });
export type WorkProductDetail = z.infer<typeof WorkProductDetail>;

export const WorkProductCreate = z
  .object({ functionId: Id, typeId: Id, title: WorkProductTitle, fields: WorkProductFields.default({}), task: z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(20000) }).optional() })
  .meta({ id: "WorkProductCreate" });
export type WorkProductCreate = z.infer<typeof WorkProductCreate>;

/** A new title, new field values, or both. `fields` updates only the supplied keys and is checked against the type. */
export const WorkProductPatch = z
  .object({ title: WorkProductTitle.optional(), fields: WorkProductFields.optional(), expectedVersion:z.number().int().positive().optional() })
  .refine((patch) => patch.title !== undefined || patch.fields !== undefined, { message: "Send a title or fields" })
  .meta({ id: "WorkProductPatch" });
export type WorkProductPatch = z.infer<typeof WorkProductPatch>;

/** The stage by id, or by key or name. A move to an earlier stage is a send-back, and the note says why. */
export const WorkProductMove = z
  .object({ stageId: Id.optional(), stageKey: z.string().trim().min(1).max(120).optional(), note: z.string().trim().max(5000).optional() })
  .refine((move) => (move.stageId === undefined) !== (move.stageKey === undefined), { message: "Send a stageId or a stageKey, not both" })
  .meta({ id: "WorkProductMove" });
export type WorkProductMove = z.infer<typeof WorkProductMove>;

/** Stop the work product before its last stage. The reason is required and shows in its history. */
export const WorkProductStop = z.object({ reason: z.string().trim().min(1).max(5000) }).meta({ id: "WorkProductStop" });
export type WorkProductStop = z.infer<typeof WorkProductStop>;
