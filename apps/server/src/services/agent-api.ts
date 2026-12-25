import type { DeliveryAction } from "@hindsightai/shared";
import { documents } from "@hindsightai/db";
import { findCompanyById } from "../repos/companies";
import { assignmentPhase } from "../repos/runs";
import { taskResults, priorFindings, REVIEW, directionHash, inspectDelivery, type ReviewRecord, SPEC, PREFIX, digest, deliveryInventory, deliveryDocument, type SpecRecord } from "./assignment-delivery";
import { productBaselines } from "../repos/owner-decision-baselines";
import { notifyOrganization } from "../repos/organization-notify";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { unverifiedLegacyHandoff } from "../repos/unverified-handoffs";
import { pinCurrentEvidencePolicy } from "./work-evidence";
import { deliveryAuthorization } from "./rule-holds";
import { createHash, randomUUID } from "node:crypto";
import { alias } from "drizzle-orm/pg-core";
import { requireIndependentReviewTask, resolveReviewScope } from "./product-review-scope";
import type { RequiredResearchSource, DirectionAccount, RequestEffect, RequestMessageDraft, ReviewScope } from "@hindsightai/shared";
import { tasks, taskComments, agentWakeupRequests, artifacts, assets, runs, deliverableTypes, documentWriteOperations, documentRevisions, newId, workProductCommissions, workProducts, type Database, type Executor } from "@hindsightai/db";
import { checkpointBeforeReview, checkpointOwedWithin } from "./getting-started";
import { and, asc, eq, inArray, lte, ne, notExists, sql } from "drizzle-orm";
import { WORK_PRODUCT_DELIVERABLE_KEY, type AgentDeliverableRead } from "@hindsightai/shared";
import type { Actor, AgentInbox, AgentMe, Artifact, AttachedCount, TaskAttachment, DocumentDetail, DocumentEdited, DocumentOwnerKind, QueuedComment, QueuedCommentCreate, Task, TaskCheckout, TaskComment, TaskDetail, WakeupResult, WorkProductDetail, WorkProductList } from "@hindsightai/shared";
import type { AgentPrincipal, RequestActor } from "../auth/current-actor";
import { toActor } from "../db/actors";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, DomainError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findDeliverableType, findFunctionForUpdate, type DeliverableTypeRow } from "../repos/business-functions";
import { listMeasures } from "../repos/facts";
import { functionOfTask, functionsOfItsTeam, leadOfFunction, scopeOfCall, teamsLedBy } from "../repos/function-of-task";
import { priorAuthoredRequest } from "./request-thread-authorship";
import { findAgentAccessRequestForTask } from "../repos/access-requests";
import { findOpenApproveForTaskEffect, findPendingForTask, lastReviewAcceptedAt } from "../repos/interactions";
import { acceptedCheckpoint, reviewForThread } from "../repos/request-reviews";
import { deleteCheckout, findCheckout, isStaleCheckout, lockCheckout, toTaskCheckout, tryInsertCheckout, updateCheckoutRun } from "../repos/checkouts";
import { discardQueued, insertQueuedComment, listQueuedForTask, markDelivered, nextPosition, queuedForDelivery, setPositions, toQueuedComment } from "../repos/queued-comments";
import { CODEX_UID_MAP_ERROR } from "../runtime/runtime-faults";
import { findRunById, findRunningRunForTask, mergeMarks } from "../repos/runs";
import { insertActivity } from "../repos/task-activity";
import { taskHasOtherWorkHold } from "../repos/task-work-holds";
import { findOpenBlocker } from "../repos/task-blockers";
import { listOpenBlockersForTask, listRelationsForTask, referencedOpenTasks } from "../repos/task-relations";
import { countOpenChildren, findTask, isAgentCapacityWait, lockTask, listChildren, listAssignedTasksForAgent, toTask, toTaskSummary, updateTask, type TaskChanges, type TaskRow } from "../repos/tasks";
import { findWorkProduct, insertWorkProductActivity, isTerminal, openTasksOf, stagesOfPipeline as stagesOfType } from "../repos/work-products";
import type { RunService } from "../runtime/runs";
import { open, realpath, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { basename, dirname, join } from "node:path";
import type { Config } from "../config";
import { restoreFailedTaskFiles } from "./legacy-task-files";
import { ensureAgentWorkDir, readHandoverBytes, resolveHandoverPath } from "../runtime/workdir";
import type { ArtifactService } from "./artifacts";
import { CONTENT_TYPE_BY_EXTENSION, MAX_ASSET_BYTES, MAX_DELIVERABLE_BYTES, type AttachmentService } from "./attachments";
import type { BlockerService } from "./blockers";
import { CHARTER_HAS_ITS_OWN_TOOL, CHARTER_NOT_YOURS, ensureCharter, isCharter } from "./charter";
import { assertDeliverableBase, isPlan, type DocumentChange, type DocumentService, type DocumentWriteOptions } from "./documents";
import type { InteractionService } from "./interactions";
import { assertFixWritten, assertSendBackAnswered, writeCheckFailedHits, type ReviewService } from "./reviews";
import { activeNorthStarOf } from "./north-stars";
import { isPlanTask } from "./setup";
import { identityFieldOf } from "./deliverable-fields";
import { type TaskHoldSeam, STARTS_AT_ITS_TIME, type TaskService } from "./tasks";
import type { TrustService } from "./trust";
import type { WakeService } from "./wakes";
import { graphOf, nextStageFor, waitsForStage, waitsForStageRefusal, wouldSendOut } from "./stage-graph";
import { nextTaskRefusal } from "./stage-refusals";
import type { StageMoves, WrittenStageTask } from "./stage-moves";
import { attachedCountOf } from "./attached-documents";
import { WorkProductCapacityError, type WorkProductService } from "./work-products";
import { assertChangedFile, assertVersionMediaWithin } from "./version-media";

/** An agent principal inside a running run: every action route requires it (`requireRun`). */
export type BoundAgent = AgentPrincipal & { runId: string };

export interface AgentApiServiceDeps {
  holds?: TaskHoldSeam;
  db: Database;
  log: Logger;
  tasks: TaskService;
  runs: RunService;
  wakes: WakeService;
  blockers: BlockerService;
  documents: DocumentService;
  /** A reviewed agent's document is quarantined on the way in, like its comments. */
  trust: TrustService;
  /** Handing over a file: the bytes become an asset, the asset becomes the artifact. */
  attachments: Pick<AttachmentService, "stageUpload" | "upload" | "attach" | "listAttachments" | "openContent" | "restoreFile">;
  artifacts: Pick<ArtifactService, "create" | "get">;
  /** `instanceDir` is how a path an agent names is resolved back to the directory its run was given. */
  config: Pick<Config, "instanceDir">;
  /** Task 3.15: a review is a request to approve, and a block that needs the person is a request to answer. */
  requests: Pick<InteractionService, "requestFromAgent" | "ask">;
  /** Spec 2026-11-03: an agent creates, moves, reads and edits work products through its own door. */
  workProducts: Pick<WorkProductService, "createWithin" | "finishInboxResultWithin" | "openWithIdentity" | "list" | "get" | "patch">;
  moves: Pick<StageMoves, "moveWithin" | "stopWithin" | "afterStop">;
  /** Plan Part F, Task F2: a failed check of a send-back is counted after the commit. */
  reviews?: Pick<ReviewService, "afterFailures"> | undefined;
}

const retryCapacityWait = "Leave this task open and end the run. Retry on this task when the server wakes you. Keep the same approval if you have one. Do not create a dependency or schedule a retry.";

function assertCapacityWaitEnded(task: TaskRow | null) {
  if (isAgentCapacityWait(task)) throw new ConflictError(`This task waits for work product capacity. ${retryCapacityWait}`, { code: "wip_cap", ...task?.blockedReasonParams });
}

/** A server capacity wake can fold into another wake on the task. Its approval still belongs to its function. */
async function approvalForCreate(tx: Executor, p: BoundAgent, functionId: string, supplied?: string) {
  if (!p.taskId) return supplied;
  const [wake] = await tx.select({ payload: agentWakeupRequests.payload }).from(runs)
    .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .where(and(eq(runs.id, p.runId), eq(agentWakeupRequests.companyId, p.companyId),
      eq(agentWakeupRequests.taskId, p.taskId), eq(agentWakeupRequests.agentId, p.agentId)));
  const original = wake?.payload.capacityFunctionId === functionId ? wake.payload.commitmentApprovalId : null;
  if (typeof original !== "string") return supplied;
  if (supplied && supplied !== original) throw new ConflictError("Retry with the original commissioning approval.", { commitmentApprovalId: original });
  return original;
}

/** A Label in the request store is at most 200 characters. */
const LABEL_200 = 200;
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** The `POST /agents/me/artifacts` body as the route validates it (routes/agent-me.ts HandOverBody). */
/**
 * What the gallery draws a handed-over file as.
 *
 * `document` is not an option here: it means a Hindsight document record, and `validateSource` refuses a
 * document artifact that has no `documentId`. A PDF is a `file`, which is what the gallery already draws with a
 * mark and a download link.
 */
function artifactKindFor(contentType: string): "image" | "video" | "file" {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return "file";
}

export interface HandOverInput extends WritePreconditions {
  title: string;
  path?: string | undefined;
  documentId?: string | undefined;
  body?: string | undefined;
  taskId?: string | undefined;
  /** Omitted: the work product of the task, when it has one. */
  workProductId?: string | undefined;
  /**
   * True: the file at `path` is the file of the deliverable. The server writes a new version that names it. Without
   * it, a file is a working file, such as a draft, a clip or a sample, and never the deliverable's file (MYORGA-818).
   */
  deliverable?: boolean | undefined;
  /** With `deliverable`: the text of the new version. Omitted: the text of the newest version carries over. */
  text?: string | undefined;
  /** With `deliverable`: one line that says what changed in this version. */
  note?: string | undefined;
}

/** The `POST /agents/me/tasks` body as the route validates it (routes/agent-me.ts CreateTaskBody). */
export interface CreateTaskInput {
  delegateResearch?: boolean | undefined;
  requiredSource?: RequiredResearchSource | undefined;
  title: string;
  description: string;
  assigneeAgentId?: string | undefined;
  /** Omitted: a subtask of the bound task; null: a top-level task. */
  parentTaskId?: string | null | undefined;
  priority: number;
  blockedByTaskIds: string[];
  businessFunctionId?: string | undefined;
  /** Spec 2026-11-03: the work product this task is one step of. */
  workProductId?: string | undefined;
  /** Part 4: the key of the measure this work moves, in the task's function. */
  moves?: string | undefined;
  /** Part E: with `workProductId`, the key of the next stage. The new task is the task of that stage, and it waits. */
  stageKey?: string | undefined;
  /** The documents that the prompt of the new task marks in its list of documents. */
  documentIds: string[];
}

/** The `POST /agents/me/work-products` body (routes/agent-me.ts CreateWorkProductBody). */
export interface CreateWorkProductInput {
  commitmentApprovalId?: string | undefined;
  /** Omitted: the function of the type, else the agent's own function. */
  functionId?: string | undefined;
  typeId?: string | undefined;
  /** The type by its key, in the function. */
  typeKey?: string | undefined;
  title: string;
  fields: Record<string, unknown>;
  /** The task of the first stage, as the agent wrote it. */
  task?: { title: string; description: string } | undefined;
}

/** The `GET /agents/me/work-products` query. Omitted function: every function of the agent's team. */
export interface ListWorkProductsInput {
  functionId?: string | undefined;
  typeId?: string | undefined;
  typeKey?: string | undefined;
  open?: boolean | undefined;
  limit: number;
}

/** What `read_deliverable` and `write_deliverable` answer. `deliverable` is null until the first write. */
type DeliverableRead = AgentDeliverableRead;

interface WritePreconditions {
  directionAccounts?: DirectionAccount[] | undefined;
  operationId?: string | undefined;
  baseRevisionId?: string | null | undefined;
}

/** The `PUT /agents/me/deliverable` body (routes/agent-me.ts WriteDeliverableBody). */
export interface WriteDeliverableInput extends WritePreconditions {
  additionalResult?: boolean | undefined;
  /** Omitted: the work product of the run's task. */
  workProductId?: string | undefined;
  /** Used on the first write only. Omitted: the work product's title. */
  title?: string | undefined;
  body: string;
  /** One line: what changed in this version. */
  note: string;
  /** True: the version changes the text only and keeps the file on purpose. */
  sameFile?: boolean | undefined;
}

/** The keys that `moves` takes, as a sentence of a refusal. */
const movesTakes = (measures: readonly { key: string }[]) => `Give moves one of these keys: ${measures.map((measure) => measure.key).join(", ")}.`;
/** The refusal a document tool gives for the deliverable of a work product. */
const DELIVERABLE_HAS_ITS_OWN_TOOLS = "A work product has one document, its deliverable. Read it with read_deliverable and write it with write_deliverable.";
/** The refusal `edit_document` gives for the plan. */
const PLAN_HAS_ITS_OWN_TOOL = "edit_document does not change the plan. The team lead writes the plan with write_plan.";
/** The refusal `edit_document` gives for a document whose body the agent may not read. */
const HIDDEN_TEXT_IS_NOT_CHANGED_IN_PART = "This document is hidden from you until the boss publishes it. You cannot change 1 part of a text that you cannot read.";
/** The `POST /agents/me/documents` body (routes/agent-me.ts UpsertDocumentBody). */
export interface UpsertDocumentInput {
  baseRevisionId?: string | null | undefined;
  ownerKind: DocumentOwnerKind;
  /** Omitted: the bound task, the calling agent, or the company, by ownerKind. */
  ownerId?: string | undefined;
  key: string;
  title: string;
  body: string;
  summary?: string | undefined;
}

/** The agent's own views, plus the task lock (checkout, release, force-release) and the operator's queued comments. */
export function createAgentApiService(deps: AgentApiServiceDeps) {
  const { db } = deps;

  /**
   * Part 4: the function a new task works for, as the create will decide it.
   *
   * The body's function, then the type's, then the parent's, then the agent's one function.
   */
  async function functionOfNewTask(p: BoundAgent, input: CreateTaskInput, parentTaskId: string | null): Promise<string | null> {
    if (input.businessFunctionId) return input.businessFunctionId;
    if (input.workProductId) return (await findWorkProduct(db, p.companyId, input.workProductId))?.businessFunctionId ?? null;
    // A routine's child names no function of its own. `functionOfTask` also follows the routine and the team.
    if (parentTaskId) return (await functionOfTask(db, p.companyId, parentTaskId))?.functionId ?? null;
    const scope = await scopeOfCall(db, p.companyId, { agentId: p.agentId, taskId: null });
    return scope.businessFunctionId ?? (scope.functionIds.length === 1 ? (scope.functionIds[0] ?? null) : null);
  }

  /**
   * UX fixes, Task 2: the parent of a task that names no parent field at all.
   *
   * It is the task the run works, unless that task is the lead's plan task. Plan From A Brief 2: the lead filed the
   * work in its plan run, and PLANFR-4 to PLANFR-12 all hung under "Write the plan".
   */
  async function defaultParentOf(p: BoundAgent): Promise<string | null> {
    if (!p.taskId) return null;
    const runTask = await findTask(db, p.companyId, p.taskId);
    return runTask && isPlanTask(runTask) ? null : p.taskId;
  }

  /** The parent a create gives the new task: the one the agent names, or the default for its kind. */
  async function parentOfNewTask(p: BoundAgent, input: CreateTaskInput): Promise<string | null> {
    return input.parentTaskId === undefined ? defaultParentOf(p) : input.parentTaskId;
  }

  /**
   * Part 4: the measure a new task moves, or null.
   *
   * A root task an agent starts on its own names the number it moves. The agent starts one in two cases: it
   * sends `parentTaskId: null`, or its run works a task and the new task has no parent. A run with no task,
   * such as a timer or a check-in, files the work it was woken for, so its tasks need no number. A step of a
   * work product and a child need none. A function that reports no number cannot be named, so a task of it needs none.
   * A function with no north star has no number that the boss confirmed, so a task of it needs none.
   */
  async function movesOf(p: BoundAgent, input: CreateTaskInput, parentTaskId: string | null): Promise<{ measureId: string; businessFunctionId: string } | null> {
    const startedOnItsOwn = input.parentTaskId === null || (p.taskId !== null && parentTaskId === null);
    const initiative = startedOnItsOwn && !input.workProductId;
    if (!input.moves && !initiative) return null;
    const functionId = await functionOfNewTask(p, input, parentTaskId);
    const measures = functionId ? await listMeasures(db, p.companyId, functionId) : [];
    if (!input.moves) {
      if (measures.length === 0 || !functionId || !(await activeNorthStarOf(db, p.companyId, functionId))) return null;
      throw new ValidationError(`Name the number this moves. ${movesTakes(measures)}`, { field: "moves", measureKeys: measures.map((measure) => measure.key) });
    }
    if (!functionId) throw new ValidationError("This task has no business function, so it moves no number.", { field: "moves" });
    const measure = measures.find((candidate) => candidate.key === input.moves);
    if (!measure) throw new ValidationError([`Your function reports no number called ${input.moves}.`, ...(measures.length > 0 ? [movesTakes(measures)] : [])].join(" "), { field: "moves", measureKeys: measures.map((candidate) => candidate.key) });
    return { measureId: measure.id, businessFunctionId: functionId };
  }

  async function assertItsTeam(p: AgentPrincipal, functionId: string, tx: Executor = db): Promise<void> {
    if (!(await functionsOfItsTeam(tx, p.companyId, p.agentId)).includes(functionId)) throw new ForbiddenError("That work product belongs to a business function of another team.", { code: "forbidden", functionId });
  }

  /** The function a work product goes to when the agent names none: the run's task's function, else the agent's one function. */
  async function functionOfRun(p: AgentPrincipal): Promise<string | null> {
    const scope = await scopeOfCall(db, p.companyId, { agentId: p.agentId, taskId: p.taskId });
    return scope.businessFunctionId;
  }

  /** The type by id or by key. With neither, the function's one type. A refusal names the types the function has. */
  async function assignmentType(tx: Executor, companyId: string, functionId: string) {
    const types = await tx.select().from(deliverableTypes).where(and(
      eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId),
      eq(deliverableTypes.completedBy, "internal_assignment")));
    if (types.length !== 1 || !types[0]) throw new ConflictError("Expected one internal assignment type.");
    return types[0];
  }

  async function typeOfNewWorkProduct(p: AgentPrincipal, input: { functionId?: string | undefined; typeId?: string | undefined; typeKey?: string | undefined }, preferInternal = false): Promise<DeliverableTypeRow> {
    if (input.typeId) {
      const type = await findDeliverableType(db, p.companyId, input.typeId);
      if (!type) throw new NotFoundError("Work product type not found in this organization", { field: "typeId", typeId: input.typeId });
      if (input.functionId && type.businessFunctionId !== input.functionId) throw new ValidationError("That work product type belongs to another business function", { field: "typeId" });
      return type;
    }
    const functionId = input.functionId ?? (await functionOfRun(p));
    if (!functionId) throw new ValidationError("Name the business function, because you work for more than one.", { field: "functionId" });
    const types = await db.select().from(deliverableTypes).where(and(eq(deliverableTypes.companyId, p.companyId), eq(deliverableTypes.businessFunctionId, functionId))).orderBy(asc(deliverableTypes.key));
    if (preferInternal && !input.typeKey) {
      const internal = types.filter(type => type.completedBy === "internal_assignment");
      if (internal.length === 1 && internal[0]) return internal[0];
    }
    const wanted = input.typeKey?.trim().toLowerCase();
    const type = wanted ? types.find((candidate) => candidate.key.toLowerCase() === wanted || candidate.label.trim().toLowerCase() === wanted) : types.length === 1 ? types[0] : undefined;
    if (!type) {
      const keys = types.map((candidate) => candidate.key).join(", ") || "none";
      throw new ValidationError(wanted ? `This function has no type ${input.typeKey}. Its types are ${keys}.` : `Name the type. This function's types are ${keys}.`, { field: "typeKey" });
    }
    return type;
  }

  /**
   * Who moves a work product: the owner of its stage, the lead of its function, or an agent that holds one of its
   * open tasks. Run five's Writer moved a card through the Watcher's stage, so anybody else is refused.
   */
  /**
   * The agents that may change a work product: the team lead, the owner of its stage, and an agent with an open task
   * of it. Moving it and writing its deliverable both ask this.
   */
  async function mayChange(p: AgentPrincipal, workProduct: { id: string; businessFunctionId: string; stageId: string | null; typeId: string }, tx: Executor = db): Promise<{ allowed: boolean; stage: { name: string; ownerAgentId: string | null } | undefined }> {
    const type = await findDeliverableType(tx, p.companyId, workProduct.typeId);
    const stages = type?.pipelineId ? await stagesOfType(tx, type.pipelineId) : [];
    const stage = stages.find((candidate) => candidate.id === workProduct.stageId);
    if ((await leadOfFunction(tx, p.companyId, workProduct.businessFunctionId)) === p.agentId) return { allowed: true, stage };
    if (stage?.ownerAgentId === p.agentId) return { allowed: true, stage };
    const open = await openTasksOf(tx, p.companyId, workProduct.id);
    if (open.length > 0) {
      const held = await Promise.all(open.map((task) => findTask(tx, p.companyId, task.id)));
      // Part E: a task that waits for a later stage gives no right to change the work product in this stage.
      if (held.some((task) => task?.assigneeKind === "agent" && task.assigneeId === p.agentId && !waitsForStage(task))) return { allowed: true, stage };
    }
    return { allowed: false, stage };
  }

  async function assertMay(p: AgentPrincipal, workProduct: { id: string; businessFunctionId: string; stageId: string | null; typeId: string }, act: string, tx: Executor = db): Promise<void> {
    const { allowed, stage } = await mayChange(p, workProduct, tx);
    if (allowed) return;
    const owner = stage?.ownerAgentId ? ((await findAgent(tx, p.companyId, stage.ownerAgentId))?.name ?? "its owner") : null;
    throw new ForbiddenError(owner && stage ? `${stage.name} belongs to ${owner}. Only ${owner}, the team lead or an agent with an open task of it ${act}.` : `Only the team lead or an agent with an open task of it ${act}.`, { code: "forbidden", workProductId: workProduct.id });
  }

  const assertMayMove = (p: AgentPrincipal, workProduct: { id: string; businessFunctionId: string; stageId: string | null; typeId: string }) => assertMay(p, workProduct, "moves it");

  /** The work product a deliverable call names, else the work product of the run's task. */
  async function workProductOfCall(p: AgentPrincipal, workProductId: string | undefined) {
    const task = !workProductId && p.taskId ? await findTask(db, p.companyId, p.taskId) : null;
    const results = task && !task.workProductId && !task.conversationAgentId ? await taskResults(db, task) : [];
    if (results.length > 1) throw new ValidationError("This task has several results. Name one with workProductId.", { results });
    const id = workProductId ?? task?.workProductId ?? results[0]?.id;
    if (!id) throw new ValidationError("Your task is not part of a work product. Name the work product with workProductId.", { fields: [{ path: "workProductId", message: "required when the task has no work product" }] });
    const workProduct = await findWorkProduct(db, p.companyId, id);
    if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId: id });
    return workProduct;
  }

  /** What `read_deliverable` and `write_deliverable` answer. A revision number shows that version's body. */
  async function deliverableOf(p: AgentPrincipal, product: { id: string; createdByTaskId: string | null; externalRef: string | null }, revision?: number): Promise<DeliverableRead> {
    const workProductId = product.id;
    const detail = await deps.workProducts.get(p.companyId, workProductId);
    const deliverable = detail.deliverable;
    const currentRevisionId = deliverable?.revisions[0]?.id ?? null;
    const sameTeam = (await functionsOfItsTeam(db, p.companyId, p.agentId)).includes(detail.function.id);
    const decisions = sameTeam ? await productBaselines(db, p.companyId, workProductId) : [];
    const producerTaskId = sameTeam && product.externalRef?.startsWith(PREFIX) && product.createdByTaskId;
    const result = { ...(producerTaskId && { producerTaskId }), ...(decisions.length > 0 && { ownerDecisions: decisions }), workProductId, workProductTitle: detail.title, currentRevisionId, bodyRevisionId: currentRevisionId, deliverable };
    if (!deliverable || revision === undefined || revision === deliverable.revisions[0]?.number) return result;
    const old = await deps.documents.revision(p.companyId, deliverable.documentId, revision);
    return { ...result, bodyRevisionId: old.id, deliverable: { ...deliverable, body: old.body } };
  }

  /**
   * A new revision of the work product's deliverable, on the caller's transaction. The first write creates the
   * document, with the title given, else the work product's title.
   */
  async function writeDeliverableWithin(tx: Executor, p: BoundAgent, workProduct: { id: string; title: string },
    input: WritePreconditions & { title?: string | undefined; body?: string | undefined; note: string; sameFile?: boolean | undefined; reviewedAssignment?: true },
    handover?: { title: string; taskId: string | null; documentId?: string | undefined;
      file?: { path: string; sha256: string; kind: Artifact["kind"]; commit(tx: Executor): Promise<{ id: string }>; namesHash: boolean } }) {
    const locked = await findWorkProduct(tx, p.companyId, workProduct.id, { lock: true });
    if (!locked) throw new NotFoundError("Work product not found");
    await assertItsTeam(p, locked.businessFunctionId, tx);
    const correction = !!locked.closedAt && locked.externalRef?.startsWith(PREFIX);
    if (locked.externalRef?.startsWith(PREFIX)) {
      const producer = p.taskId && locked.createdByTaskId === p.taskId && await findTask(tx, p.companyId, p.taskId);
      if (!producer || producer.assigneeId !== p.agentId || producer.assigneeKind !== "agent" ||
          producer.businessFunctionId !== locked.businessFunctionId || producer.status !== "in_progress" ||
          locked.sentOutAt || locked.finalPolicyId || locked.deliveryAuthorization)
        throw new ConflictError("Edit this result from its original assignment. Reopen that task for corrections.", { producerTaskId: locked.createdByTaskId });
      if (locked.closedAt) {
        // A follow-up task cannot bypass a release or a reviewed delivery.
        // Only a new run on the reopened producer can correct internal text.
        const run = await findRunById(tx, p.runId);
        const type = await findDeliverableType(tx, p.companyId, locked.typeId);
        if (run?.taskId !== producer.id || run.createdAt < locked.closedAt ||
            type?.completedBy !== "internal_assignment" || type.deliverableMedia ||
            !input.body?.trim() || handover || !!input.reviewedAssignment !== !!(await assignmentPhase(tx, p.companyId, producer.id)))
          throw new ConflictError("This finished revision requires its original delivery workflow.");
      }
    } else {
      await assertMay(p, locked, "writes its deliverable", tx);
    }
    if (locked.stopReason) throw new ConflictError("The server wrote no version. That work product is stopped.", { code: "work_product_stopped", workProductId: workProduct.id, stopReason: locked.stopReason });
    const doc = await findDocumentByOwnerKey(tx, p.companyId, "work_product", locked.id, WORK_PRODUCT_DELIVERABLE_KEY);
    const currentRevisionId = doc?.currentRevisionId ?? null;
    if (input.baseRevisionId === undefined || !input.operationId)
      throw new DomainError("validation_failed", 428, "Read the deliverable and send its bodyRevisionId as baseRevisionId (null for creation) and a new operationId.", { currentRevisionId });
    const file = handover?.file;
    const fingerprint = createHash("sha256").update(JSON.stringify([
      input.baseRevisionId, input.title, input.body, input.note, input.sameFile ?? false,
      handover?.title, handover?.taskId, handover?.documentId, file?.path, file?.sha256,
      ...(input.directionAccounts ? [input.directionAccounts] : []),
    ])).digest("hex");
    const [previous] = doc ? await tx.select().from(documentWriteOperations).where(and(eq(documentWriteOperations.documentId, doc.id),
      eq(documentWriteOperations.agentId, p.agentId), eq(documentWriteOperations.operationId, input.operationId))) : [];
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new ConflictError("That operationId was already used for a different write.", { currentRevisionId });
      return previous;
    }
    await assertDeliverableBase(tx, currentRevisionId, input.baseRevisionId);
    if (correction && (!currentRevisionId || (!input.reviewedAssignment && currentRevisionId !== locked.approvedRevisionId) ||
        (await findRevisionById(tx, p.companyId, currentRevisionId))?.mediaArtifactId))
      throw new ConflictError("Only the current internal text revision can be corrected.");
    if (handover) {
      const type = await findDeliverableType(tx, p.companyId, locked.typeId);
      const graph = type?.isDeliverable && await graphOf(tx, type);
      const stage = graph && graph.stages.find(stage => stage.id === locked.stageId);
      if (graph && stage && isTerminal(graph, stage)) throw new ConflictError("The delivery stage requires a transfer of the authorized revision. Reread the work product before handing it over.");
    }
    const artifactId = handover ? newId() : null;
    const artifact = handover && artifactId ? { id: artifactId, workProductId: locked.id, title: handover.title.trim(),
      taskId: handover.taskId, companyId: p.companyId, producedByAgentId: p.agentId, producedByRunId: p.runId } : null;
    if (file && artifact) {
      const asset = await file.commit(tx);
      await tx.insert(artifacts).values({ ...artifact, kind: file.kind, assetId: asset.id });
      if (file.namesHash) await tx.update(workProducts).set({ fields: { ...locked.fields, sha256: file.sha256 } }).where(eq(workProducts.id, locked.id));
    }
    const body = input.body ?? (currentRevisionId && (await findRevisionById(tx, p.companyId, currentRevisionId))?.body) ?? "";
    const stamp = await deps.trust.sourceTrustFor(tx, p.companyId, p.agentId, p.runId);
    const { row } = await deps.documents.upsertWithin(tx, p.companyId,
      { ownerKind: "work_product", ownerId: locked.id, key: WORK_PRODUCT_DELIVERABLE_KEY, title: input.title?.trim() || locked.title, body, summary: input.note.trim() },
      { kind: "agent", id: p.agentId, runId: p.runId },
      { taskId: p.taskId, baseRevisionId: input.baseRevisionId, directionAccounts: input.directionAccounts, sourceTrust: stamp ?? undefined, ...(file && artifact ? { mediaArtifactId: artifact.id } : {}), sameFile: input.sameFile });
    if (artifact && !file) await tx.insert(artifacts).values({ ...artifact, kind: "document", documentId: row.id });
    const receipt = { documentId: row.id, revisionId: row.currentRevisionId!, agentId: p.agentId, operationId: input.operationId, fingerprint, artifactId };
    await tx.insert(documentWriteOperations).values(receipt);
    if (correction && !input.reviewedAssignment) {
      await tx.update(workProducts).set({ approvedRevisionId: receipt.revisionId, updatedAt: new Date() })
        .where(eq(workProducts.id, locked.id));
    }
    if (!currentRevisionId && locked.externalRef?.startsWith("inbox-result:") && locked.createdByTaskId === p.taskId) {
      await deps.workProducts.finishInboxResultWithin(tx, locked, {kind:"agent", id:p.agentId, runId:p.runId});
    }
    await notifyOrganization(tx, { source: "revision", companyId: p.companyId, id: receipt.revisionId });
    return receipt;
  }

  /** Inside a delivery stage hand_over transfers an immutable copy. Earlier handovers supply material for review. */
  async function handOverSelected(p: BoundAgent, input: HandOverInput, taskId: string | null, workProductId: string) {
    const product = await findWorkProduct(db, p.companyId, workProductId);
    if (!product) throw new NotFoundError("Work product not found");
    const type = await findDeliverableType(db, p.companyId, product.typeId);
    const graph = type?.isDeliverable && await graphOf(db, type);
    const stage = graph && graph.stages.find(stage => stage.id === product.stageId);
    if (!graph || !stage || !isTerminal(graph, stage)) return null;
    await assertMay(p, product, "hands over the selected delivery revision");
    let checksum: string | null = null;
    if (input.path) {
      const file = resolveHandoverPath({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId: p.taskId, path: input.path });
      if (!file) throw new ValidationError("Choose a file in this run's workspace.");
      const bytes = await readHandoverBytes(deps.config.instanceDir, p, file);
      if (!bytes) throw new NotFoundError("There is no file at that path");
      checksum = createHash("sha256").update(bytes).digest("hex");
    }
    const id = await db.transaction(async tx => {
      const work = await findWorkProduct(tx, p.companyId, workProductId, { lock: true });
      if (!work || work.stageId !== product.stageId || work.stopReason) throw new ConflictError("The delivery stage changed.");
      const task = taskId ? await findTask(tx, p.companyId, taskId) : null;
      const recovery = await unverifiedLegacyHandoff(tx, work);
      if ((!work.sentOutAt || recovery) && task?.workProductId === work.id && deps.holds) {
        const held = await deps.holds.guardTaskWithin(tx, p.companyId, task, { kind: "agent", id: p.agentId, runId: p.runId }, undefined, undefined, true);
        if (held) return held;
      }
      const selected = await deliveryAuthorization(tx, work);
      if (selected.scope && selected.scope.operation !== "manual_handoff") throw new ConflictError("Use the approved delivery operation for this destination.");
      if (!selected.revisionId || (work.sentOutAt && !recovery && selected.revisionId !== work.approvedRevisionId)) throw new ConflictError("Choose the authorized delivery revision.");
      const [source] = await tx.select({ revision: documentRevisions, artifact: artifacts, sha: assets.sha256 }).from(documentRevisions)
        .leftJoin(artifacts, eq(artifacts.id, documentRevisions.mediaArtifactId)).leftJoin(assets, eq(assets.id, artifacts.assetId))
        .where(eq(documentRevisions.id, selected.revisionId));
      if (!source || (checksum ? checksum !== source.sha || (input.text !== undefined && input.text !== source.revision.body)
        : source.artifact || (input.documentId ? input.documentId !== source.revision.documentId : input.body !== source.revision.body)))
        throw new ConflictError("Hand over the exact file or text of the authorized revision.", { revisionId: selected.revisionId });
      const [existing] = await tx.select({ id: artifacts.id }).from(artifacts).where(and(eq(artifacts.workProductId, work.id), eq(artifacts.deliveryRevisionId, selected.revisionId)));
      if (existing) return existing.id;
      if ((work.sentOutAt && !recovery) || work.closedAt) throw new ConflictError("This delivery is already closed.");
      const id = newId();
      await tx.insert(artifacts).values({ id, companyId: p.companyId, workProductId, deliveryRevisionId: selected.revisionId, taskId,
        title: input.title, producedByAgentId: p.agentId, producedByRunId: p.runId, kind: source.artifact?.kind ?? "text",
        assetId: source.artifact?.assetId ?? null, body: source.artifact ? null : source.revision.body });
      await tx.update(workProducts).set({ approvedRevisionId: selected.revisionId, deliveryAuthorization: selected,
        ...(recovery ? { sentOutAt: new Date() } : {}) }).where(eq(workProducts.id, work.id));
      if (recovery) {
        await pinCurrentEvidencePolicy(tx, p.companyId, { ...work, sentOutAt: null });
        await insertWorkProductActivity(tx, { companyId: p.companyId, workProductId, kind: "sent_out", taskId,
          toStageId: work.stageId, actor: { kind: "agent", id: p.agentId }, note: `Handed over revision ${source.revision.revisionNumber}.` });
      }
      return id;
    });
    if (typeof id !== "string") throw new ConflictError(id.refusal, id.preparation
      ? { code: "review_material_required", ...id.preparation } : { code: "held", requestId: id.requestId });
    return deps.artifacts.get(p.companyId, id);
  }

  /**
   * `hand_over` with `deliverable: true`: the one way a file becomes the file of the deliverable.
   *
   * The server stores the bytes and computes their hash itself. In one transaction it records the artifact, writes a
   * new version that names it, and sets the work product's `sha256` field to that hash. The text of the newest
   * version carries over unless the call gives new text. On 2026-11-22 a 10 s working clip, attached after the
   * final of Short 6, reached the person for approval (MYORGA-818).
   */
  async function handOverDeliverableFile(p: BoundAgent, input: HandOverInput, taskId: string | null, workProductId: string | null): Promise<Artifact> {
    if (!input.path || input.documentId !== undefined || input.body !== undefined) {
      throw new ValidationError("A hand-over with deliverable: true gives the file in path, and no documentId or body. Give new text for the version in text.", { fields: [{ path: "path", message: "required with deliverable: true" }] });
    }
    if (!workProductId) throw new ValidationError("Your task is not part of a work product. Name the work product with workProductId.", { fields: [{ path: "workProductId", message: "required with deliverable: true" }] });
    const workProduct = await findWorkProduct(db, p.companyId, workProductId);
    if (!workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId });
    await assertMay(p, workProduct, "hands over the file of its deliverable");
    const full = resolveHandoverPath({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId: p.taskId, path: input.path });
    if (!full) throw new ValidationError("A file you hand over must be in your own working directory or the organization's shared directory", { fields: [{ path: "path", message: "outside the directories this run may read" }] });
    const bytes = await readHandoverBytes(deps.config.instanceDir, p, full);
    if (!bytes) throw new NotFoundError("There is no file at that path", { path: input.path });
    const filename = basename(full);
    const extension = filename.includes(".") ? (filename.split(".").pop() ?? "").toLowerCase() : "";
    const contentType = CONTENT_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream";
    const kind = artifactKindFor(contentType);
    const type = await findDeliverableType(db, p.companyId, workProduct.typeId);
    const required = type?.deliverableMedia;
    if (required && required !== "file" && !contentType.startsWith(`${required}/`)) {
      throw new ValidationError(`This work product requires a ${required} file.`, { field: "path", contentType });
    }
    const staged = await deps.attachments.stageUpload(p.companyId, { filename, contentType, bytes, by: { kind: "agent", id: p.agentId }, as: "deliverable", deliverableTypeId: workProduct.typeId });
    try {
      const receipt = await db.transaction(tx => writeDeliverableWithin(tx, p, workProduct,
        { baseRevisionId: input.baseRevisionId, operationId: input.operationId, directionAccounts: input.directionAccounts, body: input.text, note: input.note?.trim() || `Handed over the file ${filename}` },
        { title: input.title, taskId, file: { path: input.path!, kind, sha256: staged.sha256, commit: staged.commit,
          namesHash: (type?.fields ?? []).some(field => field.name === "sha256") } }));
      return await deps.artifacts.get(p.companyId, receipt.artifactId!);
    } finally {
      await staged.discardUnused();
    }
  }

  /**
   * The trust rules of a document write by an agent: the boundary check, then the stamp of the new revision.
   *
   * The boundary is checked here, where the owner is known. A reviewed agent writes on a task inside its boundary or
   * on itself. A goal, the organization and another agent are places that the person never listed for it.
   */
  async function trustOfWrite(p: BoundAgent, ownerKind: DocumentOwnerKind, ownerId: string): Promise<Pick<DocumentWriteOptions, "sourceTrust">> {
    const ownsItself = ownerKind === "agent" && ownerId === p.agentId;
    if (!ownsItself) await deps.trust.assertInsideBoundary(p, ownerKind === "task" ? { taskId: ownerId } : {});
    const stamp = await deps.trust.sourceTrustFor(db, p.companyId, p.agentId, p.runId);
    return stamp ? { sourceTrust: stamp } : {};
  }

  async function copyResultFile(p: BoundAgent, assetId: string, filename: string | null, expectedHash?: string) {
    const dir = ensureAgentWorkDir({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId: p.taskId });
    const canonicalDir = join(await realpath(dirname(dir)), basename(dir));
    if ((await realpath(dir)) !== canonicalDir) throw new ForbiddenError("The task workspace must be a directory of its own.");
    const name = basename(filename ?? "file")
      .replace(/[^a-zA-Z0-9_.-]/g, "_")
      .slice(-160);
    const path = join(dir, `handoff-${randomUUID()}-${name}`);
    const output = await open(path, "wx", 0o600);
    try {
      const opened = process.platform === "linux" ? `/proc/self/fd/${output.fd}` : path;
      if ((await realpath(opened)) !== join(canonicalDir, basename(path)))
        throw new ForbiddenError("The copy must stay in the current task workspace.");
      const { stream } = await deps.attachments.openContent(assetId);
      const hash = createHash("sha256");
      async function* verifiedBytes() {
        for await (const bytes of Readable.fromWeb(stream as Parameters<typeof Readable.fromWeb>[0])) {
          hash.update(bytes);
          yield bytes;
        }
      }
      await output.writeFile(verifiedBytes());
      if (expectedHash && hash.digest("hex") !== expectedHash) throw new ConflictError("The saved file changed.");
    } catch (err) {
      await rm(path, { force: true });
      throw err;
    } finally {
      await output.close();
    }
    return { path };
  }

  async function assignmentDelivery(p: BoundAgent, input: DeliveryAction) {
    const taskId = p.taskId;
    if (!taskId || !(await assignmentPhase(db, p.companyId, taskId)))
      throw new ConflictError("This task does not use assignment delivery.");
    const original = await findTask(db, p.companyId, taskId);
    if (!original?.businessFunctionId || original.assigneeId !== p.agentId)
      throw new ForbiddenError("Only the assignment owner can deliver.");
    const functionId = original.businessFunctionId;
    const by = { kind: "agent" as const, id: p.agentId, runId: p.runId };
    const company = await findCompanyById(db, p.companyId);
    const prepare = async (path: string) => {
      const full = resolveHandoverPath({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId, path });
      if (!full) throw new ValidationError("Choose a file in this assignment's workspace.");
      const bytes = await readHandoverBytes(deps.config.instanceDir, p, full);
      if (!bytes) throw new NotFoundError("No file at that path");
      const filename = basename(full);
      const contentType = CONTENT_TYPE_BY_EXTENSION[filename.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
      const type = await assignmentType(db, p.companyId, functionId);
      if (type.deliverableMedia && type.deliverableMedia !== "file" && !contentType.startsWith(type.deliverableMedia + "/"))
        throw new ValidationError("Wrong file type for this assignment.");
      const staged = await deps.attachments.stageUpload(p.companyId, {
        filename,
        bytes,
        contentType,
        by,
        as: "deliverable",
        deliverableTypeId: type.id,
      });
      return { ...staged, path, kind: artifactKindFor(contentType), namesHash: type.fields.some((f) => f.name === "sha256") };
    };
    const file = input.action === "save_work_product" && input.path ? await prepare(input.path) : null;
    try {
      return await db.transaction(async (tx) => {
        await findFunctionForUpdate(tx, p.companyId, functionId, "no key update");
        const task = await lockTask(tx, p.companyId, taskId);
        if (
          !task ||
          task.assigneeKind !== "agent" ||
          task.assigneeId !== p.agentId ||
          task.businessFunctionId !== functionId ||
          task.status !== "in_progress"
        )
          throw new ConflictError("Only the active assignment owner can deliver.");
        await assertItsTeam(p, functionId, tx);
        const inventory = await deliveryInventory(tx, task);
        const previous = (await deliveryDocument<ReviewRecord>(tx, task, REVIEW))?.value;
        const persist = async (review: ReviewRecord) => {
          await deps.documents.upsertWithin(
            tx,
            p.companyId,
            {
              ownerKind: "task",
              ownerId: taskId,
              key: REVIEW,
              title: "Delivery review",
              body: JSON.stringify(review),
              summary: review.assessment ?? "Review requested",
            },
            by,
            { taskId, deliveryRecord: true },
          );
          return { generation: review.generation, status: review.status };
        };
        const wake = async (detail: string) => {
          const outcome = await deps.wakes.enqueue(tx, {
            companyId: p.companyId,
            agentId: p.agentId,
            taskId,
            reason: "scheduled",
            detail,
            forceFreshSession: true,
            requestedBy: by,
            payload: { note: "Inspect read_delivery before continuing." },
          });
          if (outcome.kind === "refused") throw new ConflictError("Could not start the next session: " + outcome.reason);
        };
        if (input.action === "read_delivery") {
          if (!input.key) {
            if (previous?.status === "reviewing" && previous.ownerRun !== p.runId && previous.reviewerRun !== p.runId && !inventory.items.some(item => !item.stopped))
              await persist({ ...previous, reviewerRun: p.runId, reads: {} });
            return { ...inventory, review: previous ?? null, priorFindings: await priorFindings(tx, p.companyId, functionId) };
          }
          const item = inventory.items.find((i) => i.key === input.key);
          const revision = item?.revisionId && (await findRevisionById(tx, p.companyId, item.revisionId));
          if (!item || !revision) throw new ConflictError("No saved item with that key.");
          const copy = item.file ? await copyResultFile(p, item.file.assetId, item.file.filename, item.file.sha256) : null;
          if (previous?.status === "reviewing" && previous.ownerRun !== p.runId) {
            const reads = previous.reviewerRun === p.runId ? previous.reads : {};
            await persist({ ...previous, reviewerRun: p.runId, reads: { ...reads, [item.key]: revision.id } });
          }
          return { ...item, body: revision.body, path: copy?.path ?? null };
        }
        if (input.action === "request_delivery_review") {
          const info = await inspectDelivery(tx, task, inventory);
          if (previous?.status === "reviewing" && previous.snapshot === info.snapshot)
            return { generation: previous.generation, status: previous.status };
          if (previous?.status === "unresolved" && previous.direction === info.direction)
            throw new ConflictError("Unresolved delivery. Record the gap and wait for guidance.");
          const generation = (previous?.generation ?? 0) + 1;
          const result = await persist({
            ...info,
            status: "reviewing",
            generation,
            ownerRun: p.runId,
            corrections: previous?.direction === info.direction ? previous.corrections : 0,
            reads: {},
          });
          await wake("delivery-review:" + taskId + ":" + generation);
          return result;
        }
        if (input.action === "record_delivery_review") {
          if (!previous || previous.ownerRun === p.runId || previous.status !== "reviewing")
            throw new ConflictError("A fresh review session is required.");
          const direction = await directionHash(tx, task);
          if (previous.direction !== direction) throw new ConflictError("User direction changed. Reread and request a fresh review.");
          if (input.decision === "changes") {
            const corrections = previous.corrections + 1;
            const result = await persist({
              ...previous,
              reviewerRun: p.runId,
              assessment: input.assessment,
              status: corrections > 1 ? "unresolved" : "changes",
              corrections,
            });
            if (corrections === 1) await wake("delivery-correction:" + taskId + ":" + previous.generation);
            return result;
          }
          const info = await inspectDelivery(tx, task, inventory);
          const required = input.requirements;
          if (!required?.length || required.includes("team") !== !!inventory.spec?.agentIds?.length ||
              required.includes("routine") !== !!inventory.spec?.routineIds?.length ||
              required.includes("outputs") !== !!info.inventory.length)
            throw new ConflictError("Compare the original request with the results, actual team and active routines. Request changes for any unmet requirement.");
          if (previous.reviewerRun !== p.runId || info.inventory.some((i) => previous.reads[i.key] !== i.revisionId))
            throw new ConflictError("Read each current result using read_delivery with its key before accepting.");
          return persist({ ...previous, ...info, status: "accepted", assessment: input.assessment });
        }
        if (previous?.status === "reviewing" && previous.ownerRun === p.runId)
          throw new ConflictError("The reviewer owns this delivery now.");

        const setSpec = async (record: SpecRecord) => {
          const prior = await deliveryDocument<SpecRecord>(tx, task, SPEC);
          if (prior?.value.operationId === record.operationId) {
            if (digest(prior.value) !== digest(record)) throw new ConflictError("Operation ID reused.");
            return { revisionId: prior.revisionId };
          }
          if ((prior?.revisionId ?? null) !== record.baseRevisionId) throw new ConflictError("Reread the current delivery specification.");
          if (previous?.status === "reviewing" && prior &&
              (digest(prior.value.spec.agentIds ?? []) !== digest(record.spec.agentIds ?? []) ||
               digest(prior.value.spec.routineIds ?? []) !== digest(record.spec.routineIds ?? [])))
            throw new ConflictError("Request changes from the owner to revise staffing or scheduled responsibilities.");
          for (const output of record.spec.outputs)
            for (const id of output.sourceRevisionIds) {
              const [source] = await tx
                .select({ id: documents.id })
                .from(documents)
                .innerJoin(documentRevisions, eq(documents.id, documentRevisions.documentId))
                .where(
                  and(
                    eq(documentRevisions.id, id),
                    eq(documents.currentRevisionId, id),
                    eq(documents.companyId, p.companyId),
                    eq(documents.ownerKind, "task"),
                    eq(documents.ownerId, taskId),
                    ne(documents.key, REVIEW),
                    ne(documents.key, SPEC),
                  ),
                );
              if (!source) throw new ConflictError("Use a source revision from this task.");
            }
          const { row } = await deps.documents.upsertWithin(
            tx,
            p.companyId,
            {
              ownerKind: "task",
              ownerId: taskId,
              key: SPEC,
              title: "Delivery specification",
              body: JSON.stringify(record),
              summary: record.reason,
            },
            by,
            { taskId, deliveryRecord: true },
          );
          return { revisionId: row.currentRevisionId };
        };
        if (input.action === "set_delivery_spec") {
          const { action, ...record } = input;
          return setSpec(record);
        }
        const type = await assignmentType(tx, p.companyId, functionId);
        if (!file && type.deliverableMedia) {
          const media = type.deliverableMedia;
          throw new ValidationError("This assignment requires " + (media === "file" ? "a file" : (media === "video" ? "a " : "an ") + media + " file") + ". Save it using path.");
        }
        const spec = inventory.spec ?? input.initialSpec;
        const expected = spec?.outputs.find((o) => o.key === input.key);
        if (!expected || input.title !== expected.title)
          throw new ConflictError("Declare the output key and title in set_delivery_spec first.");
        if (!inventory.spec && input.initialSpec)
          await setSpec({ spec: input.initialSpec, baseRevisionId: null, operationId: input.operationId, reason: "Initial delivery" });
        const ref = PREFIX + input.key;
        const [prior] = await tx
          .select()
          .from(workProducts)
          .where(and(eq(workProducts.companyId, p.companyId), eq(workProducts.createdByTaskId, taskId), eq(workProducts.externalRef, ref)));
        if (prior && (prior.stopReason || prior.finalPolicyId || (prior.closedAt && prior.title !== input.title)))
          throw new ConflictError("This work product is no longer editable here.");
        const target =
          prior ??
          (
            await deps.workProducts.createWithin(tx, {
              companyId: p.companyId,
              functionId,
              typeId: type.id,
              title: input.title,
              source: "agent",
              by,
              createdByTaskId: taskId,
              externalRef: ref,
              sharedAssignment: true,
              task: null,
              scheduled: null,
            })
          ).workProduct;
        if (target.finalPolicyId) throw new ConflictError("Use the configured review workflow.");
        const receipt = await writeDeliverableWithin(
          tx,
          p,
          target,
          { ...input, body: input.body ?? input.description, reviewedAssignment: true },
          file ? { file, title: input.title, taskId } : undefined,
        );
        if (prior && prior.title !== input.title)
          await tx
            .update(workProducts)
            .set({ title: input.title })
            .where(and(eq(workProducts.companyId, p.companyId), eq(workProducts.id, target.id)));
        return {
          key: input.key,
          workProductId: target.id,
          revisionId: receipt.revisionId,
          status: "in_progress",
          url: "/c/" + company!.slug + "/work/" + target.id,
        };
      });
    } finally {
      await file?.discardUnused();
    }
  }

  return {
    assignmentDelivery,
    async me(p: AgentPrincipal): Promise<AgentMe> {
      const agent = await findAgent(db, p.companyId, p.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: p.agentId });
      return { id: agent.id, companyId: agent.companyId, slug: agent.slug, name: agent.name, title: agent.title, charter: agent.charter, status: agent.status, runId: p.runId, taskId: p.taskId, claims: p.claims };
    },
    /**
     * The inbox: assigned, status in (todo, in_progress), newest first; `blocked` has no status here,
     * the reason carries it. Plus what is in review by somebody who reports to this agent, because reading that
     * is its work: a reviewer that cannot see its own queue wakes, finds an empty inbox and ends the run.
     */
    async inbox(p: AgentPrincipal): Promise<AgentInbox> {
      const rows = await listAssignedTasksForAgent(db, p.companyId, p.agentId, ["in_progress", "todo"]);
      const items: AgentInbox["items"] = [];
      for (const row of rows) {
        const [openChildren, blockers, checkout] = await Promise.all([countOpenChildren(db, p.companyId, row.id), listOpenBlockersForTask(db, p.companyId, row.id), findCheckout(db, row.id)]);
        const task = toTaskSummary(row);
        items.push({
          task,
          blockedReason: task.blockedReason,
          checkedOutByMe: checkout?.agentId === p.agentId,
          openChildren,
          openBlockers: blockers.map((b) => b.identifier),
        });
      }
      return { items };
    },

    /**
     * Checkout as one transaction: the caller must be bound to a running
     * run (401 otherwise), the task must be open, and the task_checkouts primary key is
     * the lock — a second agent's insert conflicts and is answered 409 with who holds it. Checkout assigns the task to
     * the agent and moves it to in_progress; an agent checking itself out inside its own run wakes nobody.
     */
    async checkout(p: AgentPrincipal, taskId: string): Promise<TaskCheckout> {
      if (!p.runId) throw new UnauthorizedError("Checkout needs the run id header (x-flywheel-run-id)");
      const runId = p.runId;
      return db.transaction(async (tx) => {
        const task = await lockTask(tx, p.companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        assertCapacityWaitEnded(task);
        if (task.status === "done" || task.status === "cancelled") throw new ConflictError(`Task is ${task.status}`, { status: task.status });
        if (task.status === "scheduled") throw new ConflictError(STARTS_AT_ITS_TIME, { status: task.status, taskId });
        // Part E: a task written for the next stage starts when the work product enters that stage.
        const waits = await waitsForStageRefusal(tx, task);
        if (waits) throw new ConflictError(waits, { code: "waits_for_stage", taskId });
        const blockers = await listOpenBlockersForTask(tx, p.companyId, taskId);
        if (blockers.length > 0) throw new ConflictError("Task has unresolved blockers", { unresolvedBlockers: blockers.map((b) => b.identifier) });
        const existing = await lockCheckout(tx, taskId);
        if (existing && existing.agentId !== p.agentId) {
          if (!(await isStaleCheckout(tx, existing))) throw new ConflictError("Task is checked out by another agent", { checkedOutBy: existing.agentId, runId: existing.runId });
          await deleteCheckout(tx, taskId);
        }
        if (existing && existing.agentId === p.agentId) return toTaskCheckout(existing.runId === runId ? existing : ((await updateCheckoutRun(tx, taskId, runId)) ?? existing));
        const row = await tryInsertCheckout(tx, { taskId, companyId: p.companyId, agentId: p.agentId, runId, forced: false });
        if (!row) throw new ConflictError("Task is checked out by another agent", { taskId });
        const actor = { kind: "agent" as const, id: p.agentId };
        await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "checked_out", data: { runId } });
        const before = toActor(task.assigneeKind, task.assigneeId);
        const changes: TaskChanges = {};
        if (!before || before.kind !== "agent" || before.id !== p.agentId) {
          changes.assigneeKind = "agent";
          changes.assigneeId = p.agentId;
          await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "assigned", data: { before, after: actor, runId } });
        }
        if (task.status !== "in_progress") {
          changes.status = "in_progress";
          await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "status_changed", data: { before: task.status, after: "in_progress", runId } });
        }
        if (Object.keys(changes).length > 0) await updateTask(tx, p.companyId, taskId, changes);
        return toTaskCheckout(row);
      });
    },

    /** Release: assignee-only, in_progress → todo, assignee cleared unless terminal. */
    async release(p: AgentPrincipal, taskId: string): Promise<Task> {
      return db.transaction(async (tx) => {
        const task = await lockTask(tx, p.companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        assertCapacityWaitEnded(task);
        const checkout = await lockCheckout(tx, taskId);
        if (checkout && checkout.agentId !== p.agentId) throw new ConflictError("Only the assignee can release the task", { checkedOutBy: checkout.agentId });
        if (task.assigneeKind === "agent" && task.assigneeId !== p.agentId) throw new ConflictError("Only the assignee can release the task", { assignee: task.assigneeId });
        if (task.assigneeKind === "user") throw new ConflictError("The task is assigned to a person; only the boss can reassign it", { assignee: task.assigneeId });
        await deleteCheckout(tx, taskId);
        const terminal = task.status === "done" || task.status === "cancelled";
        const changes: TaskChanges = {};
        if (task.status === "in_progress") changes.status = "todo"; // `blocked` stays blocked: the dependency, not the checkout, holds it
        if (!terminal) {
          changes.assigneeKind = null;
          changes.assigneeId = null;
        }
        const updated = Object.keys(changes).length > 0 ? (await updateTask(tx, p.companyId, taskId, changes))! : task;
        await insertActivity(tx, { id: newId(), companyId: p.companyId, taskId, actorKind: "agent", actorId: p.agentId, kind: "released", data: { runId: p.runId, previousStatus: task.status } });
        return toTask(updated);
      });
    },

    /** Operator only: clears the lock without ownership checks; optionally the assignee too. */
    /** `actor` is null when the supervisor releases a stranded task (Task 9); the activity row's actor columns are nullable, as the blocker service's own rows already are. */
    async forceRelease(companyId: string, taskId: string, actor: Actor | null, clearAssignee: boolean): Promise<Task> {
      const { task, cancelRunId } = await db.transaction(async (tx) => {
        const task = await lockTask(tx, companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        if (!actor && isAgentCapacityWait(task)) return { task: toTask(task), cancelRunId: null };
        const previous = await deleteCheckout(tx, taskId);
        let cancelRunId: string | null = null;
        if (previous?.runId) {
          const run = await findRunById(tx, previous.runId);
          if (run && (run.status === "queued" || run.status === "running")) cancelRunId = run.id;
        }
        if (clearAssignee && isAgentCapacityWait(task)) await deps.blockers.clear(tx, { companyId, taskId, resolvedBy: "operator" });
        const updated = clearAssignee && task.assigneeKind ? (await updateTask(tx, companyId, taskId, { assigneeKind: null, assigneeId: null }))! : task;
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor?.kind ?? null, actorId: actor?.id ?? null, kind: "released", data: { forced: true, previousRunId: previous?.runId ?? null, clearAssignee } });
        if (task.blockedReasonCode === "task_locked" || task.blockedReasonCode === "stranded") await deps.blockers.clear(tx, { companyId, taskId, resolvedBy: "operator" });
        return { task: toTask(updated), cancelRunId };
      });
      // After the commit: the cancel writes its own run row and event, and must never run inside the release's transaction.
      if (cancelRunId) await deps.runs.requestCancel(companyId, cancelRunId, "Task force-released by the boss");
      return task;
    },

    /**
     * Queued comments. `claude -p` and `codex exec` cannot take steering during a live session, so here:
     * no active run → post as a plain comment (delivered now); active run + steer → queued, delivered in the next run's
     * prompt; active run + interrupt → queued, the run is cancelled, and the successor run carries the queue.
     */
    async queueComment(companyId: string, taskId: string, actor: Actor, input: QueuedCommentCreate): Promise<QueuedComment> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const active = await findRunningRunForTask(db, companyId, taskId);
      if (!active) {
        const comment = await deps.tasks.addComment(companyId, taskId, { body: input.body }, actor);
        return { id: comment.id, taskId, author: comment.author, body: comment.body, mode: input.mode, position: 0, status: "delivered", deliveredRunId: null, createdAt: comment.createdAt };
      }
      const row = await db.transaction(async (tx) => {
        const inserted = await insertQueuedComment(tx, { id: newId(), companyId, taskId, authorKind: actor.kind, authorId: actor.id, body: input.body, mode: input.mode, position: await nextPosition(tx, taskId) });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor.kind, actorId: actor.id, kind: "comment_queued", data: { queuedCommentId: inserted.id, mode: input.mode, runId: active.id } });
        return inserted;
      });
      if (input.mode === "interrupt") {
        await deps.runs.requestCancel(companyId, active.id, "Interrupted to deliver a queued comment");
        await deps.wakes.enqueue(null, { companyId, agentId: active.agentId, taskId, reason: "commented", detail: `interrupt:${row.id}`, requestedBy: actor, payload: { queuedCommentIds: [row.id], interrupt: true } });
      }
      return toQueuedComment(row);
    },
    async listQueued(companyId: string, taskId: string) {
      return { items: (await listQueuedForTask(db, companyId, taskId, ["queued", "delivered"])).map(toQueuedComment) };
    },
    async reorderQueued(companyId: string, taskId: string, orderedIds: string[]): Promise<void> {
      const queued = await listQueuedForTask(db, companyId, taskId);
      const known = new Set(queued.map((q) => q.id));
      if (orderedIds.length !== known.size || !orderedIds.every((id) => known.has(id))) throw new ValidationError("Request validation failed", { fields: [{ path: "orderedIds", message: "Must list every queued comment exactly once" }] });
      await setPositions(db, companyId, orderedIds);
    },
    async discardQueued(companyId: string, id: string): Promise<void> {
      if (!(await discardQueued(db, companyId, id))) throw new NotFoundError("Queued comment not found or already delivered", { id });
    },

    // ---- The action routes the MCP tools call (Task 12). Every write carries the run id, so the executor counts it as an effect. ----

    /**
     * Whether a create adds a step to a work product of the agent's team, for the agent itself or a teammate. The
     * work product names the work, so the agent hands out no work of its own choice, and the route asks no claim.
     */
    async stepOfItsTeam(p: AgentPrincipal, workProductId: string, assigneeAgentId: string | undefined): Promise<boolean> {
      const workProduct = await findWorkProduct(db, p.companyId, workProductId);
      if (!workProduct || !(await functionsOfItsTeam(db, p.companyId, p.agentId)).includes(workProduct.businessFunctionId)) return false;
      if (!assigneeAgentId || assigneeAgentId === p.agentId) return true;
      const [me, assignee] = await Promise.all([findAgent(db, p.companyId, p.agentId), findAgent(db, p.companyId, assigneeAgentId)]);
      return Boolean(me?.teamId && assignee?.teamId === me.teamId);
    },

    async createTask(p: BoundAgent, input: CreateTaskInput): Promise<Task> {
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const parentTaskId = await parentOfNewTask(p, input);
      const moves = await movesOf(p, input, parentTaskId);
      const assigneeAgentId = input.assigneeAgentId;
      if (input.stageKey !== undefined) {
        const { workProductId, stageKey } = input;
        if (!workProductId) throw new ValidationError("Give workProductId with stageKey.", { field: "workProductId" });
        /*
         * Part E: the task of the next stage, written by the agent that finishes this stage. It waits in backlog with no
         * wake. The check and the insert share one transaction, and `nextStageFor` locks the work product in it.
         * The stage's skill goes onto the task when the work product enters the stage.
         */
        return db.transaction(async (tx) => {
          const next = await nextStageFor(tx, p.companyId, workProductId, stageKey);
          return deps.tasks.createWithin(
            tx,
            p.companyId,
            {
              title: input.title,
              description: input.description,
              status: "backlog",
              priority: input.priority,
              assignee: { kind: "agent", id: assigneeAgentId ?? next.ownerAgentId },
              parentTaskId: null,
              dueDate: null,
              businessFunctionId: next.workProduct.businessFunctionId,
              documentIds: input.documentIds,
              ...(input.delegateResearch && { delegateResearch: true }),
              ...(input.requiredSource && { requiredSource: input.requiredSource }),
            },
            actor,
            { workProduct: { id: next.workProduct.id, stageId: next.stage.id }, silentAssign: true, waitsForStage: true, blockedByTaskIds: input.blockedByTaskIds, ...(moves ? { movesMeasureId: moves.measureId } : {}) },
          );
        });
      }
      return deps.tasks.create(p.companyId, {
        title: input.title,
        description: input.description,
        status: "todo",
        priority: input.priority,
        assignee: assigneeAgentId ? { kind: "agent", id: assigneeAgentId } : null,
        parentTaskId,
        dueDate: null,
        businessFunctionId: input.businessFunctionId ?? moves?.businessFunctionId ?? null,
        workProductId: input.workProductId ?? null,
        documentIds: input.documentIds,
        ...(input.delegateResearch && { delegateResearch: true }),
        ...(input.requiredSource && { requiredSource: input.requiredSource }),
      }, actor, { blockedByTaskIds: input.blockedByTaskIds, ...(moves && { movesMeasureId: moves.measureId }) });
    },
    /**
     * The company hands something over: this is the only way an artifact is born from an agent.
     *
     * Every document an agent wrote used to register itself, so one company's gallery held 93 rows, every one a
     * working note like "Upload size caps on the three free preflight services", and the single thing it had
     * actually produced, a 31 MB printable guide, was not in it at all. An agent had no route to hand over a
     * file. Declaring is now the whole of it.
     *
     * A `path` is read off disk, so `resolveHandoverPath` is the boundary: the run's own directory and the
     * company's shared one, and nothing else.
     */
    async handOver(p: BoundAgent, input: HandOverInput): Promise<Artifact> {
      const named = [input.path, input.documentId, input.body].filter((v) => v !== undefined && v !== "");
      if (named.length !== 1) throw new ValidationError("Hand over exactly one of a file path, a document, or a piece of text", { fields: [{ path: "path", message: "exactly one of path, documentId or body" }] });
      if (input.deliverable && !input.path) throw new ValidationError("A deliverable file handover requires a path.", { field: "path" });
      if (p.taskId && await assignmentPhase(db,p.companyId,p.taskId))
        throw new ConflictError("Use save_work_product for results or upsert_document for supporting material.");
      const linkedTask = input.taskId ?? p.taskId ?? null;
      if (linkedTask) await deps.trust.assertInsideBoundary(p, { taskId: linkedTask });
      const linkedWork = input.workProductId ?? (linkedTask && (await findTask(db, p.companyId, linkedTask))?.workProductId);
      if (linkedWork && input.baseRevisionId === undefined && !input.operationId) {
        const handed = await handOverSelected(p, input, linkedTask, linkedWork);
        if (handed) return handed;
      }
      if (input.deliverable === true) {
        const taskId = input.taskId ?? p.taskId ?? null;
        if (taskId) await deps.trust.assertInsideBoundary(p, { taskId });
        const workProductId = input.workProductId ?? (taskId ? ((await findTask(db, p.companyId, taskId))?.workProductId ?? null) : null);
        return handOverDeliverableFile(p, input, taskId, workProductId);
      }
      const taskId = input.taskId ?? p.taskId ?? null;
      if (taskId) await deps.trust.assertInsideBoundary(p, { taskId });
      const by = { runId: p.runId, agentId: p.agentId };
      // Spec 2026-11-03, rule 9: what is handed over hangs on the work product of the task, when the agent names none.
      if (input.workProductId && !(await findWorkProduct(db, p.companyId, input.workProductId))) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId: input.workProductId });
      const workProductId = input.workProductId ?? (taskId ? ((await findTask(db, p.companyId, taskId))?.workProductId ?? null) : null);

      /*
       * Spec 2026-11-03: a handed-over text is a version of the work product's deliverable. The text goes into the
       * deliverable document as a new revision, and the artifact points at that document. An agent that may not change
       * the work product hands over as before. A file stays a file: it has no text to write.
       */
      const text = input.body !== undefined && input.body !== "" ? input.body : input.documentId !== undefined && input.documentId !== "" ? (await deps.documents.get(p.companyId, input.documentId)).currentRevision.body : null;
      const workProduct = workProductId && text !== null ? await findWorkProduct(db, p.companyId, workProductId) : null;
      if (workProduct && text !== null && (input.operationId || input.baseRevisionId !== undefined || (await mayChange(p, workProduct)).allowed)) {
        const receipt = await db.transaction(tx => writeDeliverableWithin(tx, p, workProduct,
          { title: input.title, body: text, note: `Handed over: ${input.title}`, directionAccounts: input.directionAccounts, baseRevisionId: input.baseRevisionId, operationId: input.operationId },
          { title: input.title, taskId, documentId: input.documentId }));
        return deps.artifacts.get(p.companyId, receipt.artifactId!);
      }
      if (input.documentId !== undefined && input.documentId !== "") {
        return deps.artifacts.create(p.companyId, { kind: "document", title: input.title, assetId: null, documentId: input.documentId, body: null, taskId, workProductId }, by);
      }
      if (input.body !== undefined && input.body !== "") {
        return deps.artifacts.create(p.companyId, { kind: "text", title: input.title, assetId: null, documentId: null, body: input.body, taskId, workProductId }, by);
      }

      const full = resolveHandoverPath({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId: p.taskId, path: input.path ?? "" });
      // Its own words, never a server path: the agent learns the rule and not the filesystem.
      if (!full) throw new ValidationError("A file you hand over must be in your own working directory or the organization's shared directory", { fields: [{ path: "path", message: "outside the directories this run may read" }] });
      const bytes = await readHandoverBytes(deps.config.instanceDir, p, full);
      if (!bytes) throw new NotFoundError("There is no file at that path", { path: input.path ?? "" });
      const filename = basename(full);
      const extension = filename.includes(".") ? (filename.split(".").pop() ?? "").toLowerCase() : "";
      const contentType = CONTENT_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream";
      const asset = await deps.attachments.upload(p.companyId, { filename, contentType, bytes, by: { kind: "agent", id: p.agentId }, as: "deliverable" });
      return deps.artifacts.create(p.companyId, { kind: artifactKindFor(contentType), title: input.title, assetId: asset.id, documentId: null, body: null, taskId, workProductId }, by);
    },

    /**
     * A file from the run's directories, on a task, where a person can open it.
     *
     * On 2026-11-19 the Producer asked the person to listen to `am_michael.wav` in `_shared/machine-check/`. That is
     * a directory on the server, and no screen reaches it. The file now goes on the task, under the comment that
     * says what to do with it, and the task page plays it.
     */
    async attachFile(p: BoundAgent, taskId: string, input: { path: string; comment?: string | undefined }): Promise<TaskAttachment> {
      await deps.trust.assertInsideBoundary(p, { taskId });
      const full = resolveHandoverPath({ instanceDir: deps.config.instanceDir, companyId: p.companyId, taskId: p.taskId, path: input.path });
      if (!full) throw new ValidationError("A file you attach must be in your own working directory or the organization's shared directory", { fields: [{ path: "path", message: "outside the directories this run may read" }] });
      const filename = basename(full);
      const extension = filename.includes(".") ? (filename.split(".").pop() ?? "").toLowerCase() : "";
      const contentType = CONTENT_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream";
      const as = contentType === "image/svg+xml" ? "attachment" : "deliverable";
      const bytes = await readHandoverBytes(deps.config.instanceDir, p, full, { maxBytes: as === "attachment" ? MAX_ASSET_BYTES : MAX_DELIVERABLE_BYTES });
      if (!bytes) throw new NotFoundError("There is no file at that path", { path: input.path });
      const asset = await deps.attachments.upload(p.companyId, { filename, contentType, bytes, by: { kind: "agent", id: p.agentId }, as });
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const said = input.comment?.trim() ? await deps.tasks.addComment(p.companyId, taskId, { body: input.comment.trim() }, actor) : null;
      const attached = await deps.attachments.attach(p.companyId, taskId, asset.id, said?.id ?? null);
      /*
       * A video or a picture on a task of a work product is a version of what the work product makes. On 2026-11-21 the
       * Editor attached drafts 4 to 8 of Short 4 to its build task, and the review page played draft 3, the last file
       * handed over (MYORGA-658). The file also hangs on the work product, where a person finds it. It stays a working
       * file: only a hand-over with deliverable: true makes a file the deliverable's file (MYORGA-818).
       */
      const kind = artifactKindFor(asset.contentType);
      const workProductId = kind === "file" ? null : ((await findTask(db, p.companyId, taskId))?.workProductId ?? null);
      if (workProductId) await deps.artifacts.create(p.companyId, { kind, title: filename, assetId: asset.id, documentId: null, body: null, taskId, workProductId }, { runId: p.runId, agentId: p.agentId });
      return attached;
    },

    async readTaskFile(p: BoundAgent, sourceId: string, attachmentId?: string) {
      if (!p.taskId) throw new ForbiddenError("Read task files from a run on a task.");
      await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
      await deps.trust.assertInsideBoundary(p, { taskId: sourceId });
      const current = await findTask(db, p.companyId, p.taskId);
      const source = sourceId === p.taskId ? current : await findTask(db, p.companyId, sourceId);
      if (!source || !current) throw new NotFoundError("Task not found");
      const related = source.id === current.id || current.parentTaskId === source.id || source.parentTaskId === current.id ||
        (current.workProductId !== null && source.workProductId === current.workProductId);
      if (!related) {
        const edges = await listRelationsForTask(db, p.companyId, current.id);
        if (!edges.some(edge => edge.kind === "blocks" && edge.taskId === source.id && edge.relatedTaskId === current.id))
          throw new ForbiddenError("Choose a file attached to this task, its parent or child, its prerequisite, or a task of its work product.");
      }
      if (!attachmentId && current.id !== source.id) {
        await restoreFailedTaskFiles(db, deps.attachments, { companyId: p.companyId, readerId: p.agentId, sourceId, targetId: current.id, instanceDir: deps.config.instanceDir });
      }
      const items = await deps.attachments.listAttachments(p.companyId, source.id);
      if (!attachmentId) return { items };
      const attachment = items.find(item => item.id === attachmentId);
      if (!attachment) throw new NotFoundError("File not attached to that task");
      return copyResultFile(p, attachment.asset.id, attachment.asset.filename);
    },

    /**
     * Spec 2026-11-03, rule 8: an agent creates a work product of a type of its team. It starts in the type's first
     * stage, and the owner of that stage gets the task that the agent wrote. `created_by_task_id` names the task the run works.
     *
     * The stage names the owner, so the agent hands out no work of its own choice, and the route asks no claim.
     */
    async createWorkProduct(p: BoundAgent, input: CreateWorkProductInput): Promise<{ workProduct: WorkProductDetail; reused: boolean }> {
      if (p.taskId && await assignmentPhase(db,p.companyId,p.taskId))
        throw new ConflictError("Use save_work_product on this assignment.");
      const type = await typeOfNewWorkProduct(p, input);
      await assertItsTeam(p, type.businessFunctionId);
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const outcome = await db.transaction(async (tx) => {
        // Recovery takes the function before the task. The same order also serializes identity lookups.
        await findFunctionForUpdate(tx, p.companyId, type.businessFunctionId, "no key update");
        const task = p.taskId ? await lockTask(tx, p.companyId, p.taskId) : null;
        const commitmentApprovalId = await approvalForCreate(tx, p, type.businessFunctionId, input.commitmentApprovalId);
        if (isAgentCapacityWait(task) && commitmentApprovalId !== task?.blockedReasonParams?.commitmentApprovalId) assertCapacityWaitEnded(task);
        if (commitmentApprovalId) {
          const [commission] = await tx.select({ id: workProducts.id, typeId: workProducts.typeId, taskId: workProducts.createdByTaskId })
            .from(workProductCommissions).innerJoin(workProducts, eq(workProducts.id, workProductCommissions.workProductId))
            .where(and(eq(workProductCommissions.companyId, p.companyId), eq(workProductCommissions.approvalId, commitmentApprovalId)));
          if (commission) {
            if (commission.taskId !== p.taskId || commission.typeId !== type.id) throw new ConflictError("The commissioning approval already belongs to another work product.");
            return { id: commission.id, reused: true };
          }
        }
        const open = await deps.workProducts.openWithIdentity(tx, p.companyId, type, input.fields);
        if (open) return { id: open, reused: true };
        assertCapacityWaitEnded(task);
        try {
          const inbox = !input.task && type.completedBy === "internal_assignment" && task?.conversationAgentId === p.agentId && !task.workProductId;
          const created = await deps.workProducts.createWithin(tx, {
            ...(inbox && { sharedAssignment: true, externalRef: "inbox-result:" + newId() }),
            companyId: p.companyId, functionId: type.businessFunctionId, typeId: type.id, title: input.title, fields: input.fields, source: "agent", by: actor, createdByTaskId: p.taskId, commitmentApprovalId, task: input.task ?? null, scheduled: null });
          return { id: created.workProduct.id, reused: false };
        } catch (error) {
          if (!(error instanceof WorkProductCapacityError)) throw error;
          if (!task || task.assigneeKind !== "agent" || task.assigneeId !== p.agentId || (task.status !== "todo" && task.status !== "in_progress")) throw error;
          if (task.blockedReasonCode || task.workProductId || task.waitsForStage) throw error;
          const scope = await scopeOfCall(tx, p.companyId, { agentId: p.agentId, taskId: task.id });
          if (!scope.functionIds.includes(type.businessFunctionId)) throw error;
          if (await findOpenBlocker(tx, p.companyId, task.id) || await taskHasOtherWorkHold(tx, p.companyId, task.id)) throw error;
          await deps.blockers.block(tx, {
            companyId: p.companyId, taskId: task.id, runId: p.runId, cause: "wip_cap",
            params: { waiting: error.waiting, cap: error.cap, capacityFunctionId: type.businessFunctionId, ...(commitmentApprovalId && { commitmentApprovalId }) },
          });
          return { refusal: new ConflictError(`${error.message} ${retryCapacityWait}`, error.details) };
        }
      });
      if (outcome.refusal) throw outcome.refusal;
      return { workProduct: await deps.workProducts.get(p.companyId, outcome.id), reused: outcome.reused };
    },

    /** Rule 5: a move to a later stage needs a transition, and a move to an earlier stage is a send-back with its note. */
    async moveWorkProduct(p: BoundAgent, id: string, input: { stageId?: string | undefined; stageKey?: string | undefined; note?: string | undefined; task?: WrittenStageTask | undefined }): Promise<WorkProductDetail & { attachedToTask?: AttachedCount }> {
      const workProduct = await findWorkProduct(db, p.companyId, id);
      if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: id });
      await assertItsTeam(p, workProduct.businessFunctionId);
      if (workProduct.externalRef?.startsWith(PREFIX)) throw new ConflictError("Complete the reviewed assignment to deliver this result.");
      await assertMayMove(p, workProduct);
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const taskId = p.taskId;
      const { moved, failed } = await db.transaction(async (tx) => {
        const outcome = await deps.moves.moveWithin(tx, { companyId: p.companyId, workProductId: id, ...(input.stageId ? { toStageId: input.stageId } : {}), ...(input.stageKey ? { toStageKey: input.stageKey } : {}), by: actor, note: input.note ?? null, taskId, task: input.task ?? null });
        // Plan Part F: a move forward of a version that failed a check in a send-back waits for a new version.
        if (!outcome.sentBack) await assertFixWritten(tx, p.companyId, id);
        if (!outcome.sentBack || !taskId) return { moved: outcome, failed: [] };
        // Plan Part F, Task F1: a reviewer's send-back needs an answer for each check. A throw here undoes the move.
        const task = await findTask(tx, p.companyId, taskId);
        const failed = task ? await assertSendBackAnswered(tx, p.companyId, task, actor, input.note ?? null) : [];
        await writeCheckFailedHits(tx, p.companyId, workProduct.businessFunctionId, failed);
        return { moved: outcome, failed };
      });
      if (moved.held) throw new ConflictError(moved.held.refusal, { ...(moved.held.preparation ? { code: "review_material_required", ...moved.held.preparation } : { code: "held", requestId: moved.held.requestId }), ruleId: moved.held.ruleId, workProductId: id });
      if (failed.length > 0) deps.reviews?.afterFailures(p.companyId, failed.map((answer) => answer.ruleKey));
      const detail = await deps.workProducts.get(p.companyId, id);
      return moved.openedTask ? { ...detail, attachedToTask: await attachedCountOf(db, p.companyId, moved.openedTask.id) } : detail;
    },

    /**
     * `stop_work_product`: the work product closes before its last stage, with the reason. Only the owner of its stage
     * and the team lead stop it. An agent with a task in the stage sends it back or asks one of them.
     */
    async stopWorkProduct(p: BoundAgent, id: string, input: { reason: string }): Promise<WorkProductDetail> {
      const workProduct = await findWorkProduct(db, p.companyId, id);
      if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: id });
      await assertItsTeam(p, workProduct.businessFunctionId);
      const type = await findDeliverableType(db, p.companyId, workProduct.typeId);
      const stage = (type?.pipelineId ? await stagesOfType(db, type.pipelineId) : []).find((candidate) => candidate.id === workProduct.stageId);
      const lead = await leadOfFunction(db, p.companyId, workProduct.businessFunctionId);
      if (lead !== p.agentId && stage?.ownerAgentId !== p.agentId) {
        const owner = stage?.ownerAgentId ? ((await findAgent(db, p.companyId, stage.ownerAgentId))?.name ?? "its owner") : null;
        throw new ForbiddenError(owner && stage ? `${stage.name} belongs to ${owner}. Only ${owner} or the team lead stops this work product.` : "Only the team lead stops this work product.", { code: "forbidden", workProductId: id });
      }
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const { closedTaskIds } = await db.transaction((tx) => deps.moves.stopWithin(tx, { companyId: p.companyId, workProductId: id, reason: input.reason, by: actor, taskId: p.taskId }));
      await deps.moves.afterStop(p.companyId, closedTaskIds, actor);
      return deps.workProducts.get(p.companyId, id);
    },

    /** The work products of the agent's team, or of one function of it. */
    async listWorkProducts(p: AgentPrincipal, input: ListWorkProductsInput): Promise<WorkProductList> {
      const mine = await functionsOfItsTeam(db, p.companyId, p.agentId);
      if (input.functionId && !mine.includes(input.functionId)) throw new ForbiddenError("That business function belongs to another team.", { code: "forbidden", functionId: input.functionId });
      const typeId = input.typeKey && !input.typeId ? (await typeOfNewWorkProduct(p, { functionId: input.functionId, typeKey: input.typeKey })).id : input.typeId;
      const functionIds = input.functionId ? [input.functionId] : mine;
      const lists = await Promise.all(functionIds.map((functionId) => deps.workProducts.list(p.companyId, { functionId, ...(typeId ? { typeId } : {}), ...(input.open !== undefined ? { open: input.open } : {}), limit: input.limit })));
      const items = lists.flatMap((list) => list.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { items: items.slice(0, input.limit) };
    },

    async getWorkProduct(p: AgentPrincipal, id: string): Promise<WorkProductDetail> {
      return deps.workProducts.get(p.companyId, id);
    },

    /**
     * A new title or new field values. The values merge over the values the work product holds, so an agent sends
     * only what it changes. The identity value names the work product, so it does not change.
     */
    async updateWorkProduct(p: BoundAgent, id: string, input: { title?: string | undefined; fields?: Record<string, unknown> | undefined; expectedVersion?: number | undefined }): Promise<WorkProductDetail> {
      const workProduct = await findWorkProduct(db, p.companyId, id);
      if (!workProduct) throw new NotFoundError("Work product not found", { workProductId: id });
      await assertItsTeam(p, workProduct.businessFunctionId);
      if (workProduct.sentOutAt || workProduct.closedAt) throw new ConflictError("That work product is finished. Its fields do not change.", { workProductId: id });
      let fields: Record<string, unknown> | undefined;
      if (input.fields) {
        const type = await findDeliverableType(db, p.companyId, workProduct.typeId);
        const identity = type ? await identityFieldOf(db, p.companyId, type) : undefined;
        if (identity && identity in input.fields && input.fields[identity] !== workProduct.fields[identity]) throw new ValidationError("The identity field of a work product does not change.", { field: `fields.${identity}` });
        // The server computes the hash of the deliverable's file from its bytes (MYORGA-818).
        if ("sha256" in input.fields && input.fields.sha256 !== workProduct.fields.sha256) throw new ValidationError("The server sets sha256 from the file you hand over with hand_over and deliverable: true. Do not set it.", { field: "fields.sha256" });
        fields = input.fields;
      }
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      return deps.workProducts.patch(p.companyId, id, { ...(input.title !== undefined ? { title: input.title } : {}), ...(fields ? { fields } : {}), ...(input.expectedVersion ? {expectedVersion:input.expectedVersion} : {}) }, actor);
    },

    /** `read_deliverable`: the work product's deliverable document and its versions, newest first. */
    async readDeliverable(p: AgentPrincipal, input: { workProductId?: string | undefined; revision?: number | undefined }): Promise<DeliverableRead> {
      const workProduct = await workProductOfCall(p, input.workProductId);
      return deliverableOf(p, workProduct, input.revision);
    },

    /**
     * `write_deliverable`: the stage's result, as a new revision of the work product's deliverable. The lead, the
     * stage owner and an agent with an open task of the work product write it. The note says what changed.
     */
    async writeDeliverable(p: BoundAgent, input: WriteDeliverableInput): Promise<DeliverableRead> {
      if (p.taskId && await assignmentPhase(db,p.companyId,p.taskId))
        throw new ConflictError("Use save_work_product on this assignment.");
      const explicit = input.additionalResult ? null : await workProductOfCall(p, input.workProductId);
      const { receipt, target } = await db.transaction(async tx => {
        let target = explicit;
        if (!target) {
          if (!p.taskId || input.workProductId || input.baseRevisionId !== null || !input.title?.trim() || !input.operationId)
            throw new ValidationError("Create an additional result with a title, a new operationId, null baseRevisionId and no workProductId.");
          const task = await lockTask(tx, p.companyId, p.taskId);
          if (!task) throw new NotFoundError("Task not found");
          const inbox = !task.workProductId && task.conversationAgentId === p.agentId;
          const primary = task.workProductId && await findWorkProduct(tx, p.companyId, task.workProductId, { lock: true });
          const producer = !task.workProductId && !task.conversationAgentId && task.businessFunctionId;
          if (!inbox && (task.assigneeKind !== "agent" || task.assigneeId !== p.agentId ||
              task.status !== "in_progress" || (!producer && (!primary || primary.closedAt || primary.sentOutAt ||
                primary.stopReason || primary.finalPolicyId || task.workProductStageId !== primary.stageId))))
            throw new ConflictError("Only the active assignment owner can add a result.");
          const basis = producer ? await assignmentType(tx, p.companyId, producer) :
            primary ? { businessFunctionId: primary.businessFunctionId, id: primary.typeId } : await typeOfNewWorkProduct(p, {}, true);
          await assertItsTeam(p, basis.businessFunctionId, tx);
          const ref = (producer ? PREFIX : inbox ? "inbox-result:" : "assignment-result:") + input.operationId;
          const [existing] = await tx.select().from(workProducts).where(and(eq(workProducts.companyId, p.companyId),
            eq(workProducts.createdByTaskId, task.id), eq(workProducts.externalRef, ref)));
          target = existing ?? (await deps.workProducts.createWithin(tx, {
            companyId: p.companyId, functionId: basis.businessFunctionId, typeId: basis.id,
            title: input.title, source: "agent", by: { kind: "agent", id: p.agentId, runId: p.runId },
            createdByTaskId: task.id, externalRef: ref, task: null, scheduled: null, sharedAssignment: true,
          })).workProduct;
        }
        return { receipt: await writeDeliverableWithin(tx, p, target, input), target };
      });
      const version = await findRevisionById(db, p.companyId, receipt.revisionId);
      if (!version) throw new NotFoundError("Written revision not found");
      return deliverableOf(p, target, version.revisionNumber);
    },

    async upsertDocument(p: BoundAgent, input: UpsertDocumentInput, write: Pick<DocumentWriteOptions, "reason"> = {}): Promise<DocumentDetail> {
      if (input.ownerKind === "work_product") throw new ValidationError(DELIVERABLE_HAS_ITS_OWN_TOOLS, { fields: [{ path: "ownerKind", message: "use write_deliverable" }] });
      if (isCharter(input)) throw new ValidationError(CHARTER_HAS_ITS_OWN_TOOL, { fields: [{ path: "key", message: "use change_charter" }] });
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const ownerId = input.ownerId ?? (input.ownerKind === "task" ? p.taskId : input.ownerKind === "agent" ? p.agentId : input.ownerKind === "company" ? p.companyId : null);
      if (!ownerId) throw new ValidationError("Request validation failed", { fields: [{ path: "ownerId", message: `ownerId is required for a ${input.ownerKind} document${input.ownerKind === "task" ? " when the run has no task" : ""}` }] });
      const options: DocumentWriteOptions = { ...(await trustOfWrite(p, input.ownerKind, ownerId)), ...(write.reason ? { reason: write.reason } : {}) };
      const existing = (await deps.documents.list(p.companyId, input.ownerKind, ownerId)).find((d) => d.key === input.key);
      if (existing) {
        // Legacy callers still compare against the version seen by this request.
        const baseRevisionId = input.baseRevisionId === undefined ? existing.currentRevisionId : input.baseRevisionId;
        if (!baseRevisionId) throw new ConflictError("This document already exists. Read it before replacing it.");
        return deps.documents.revise(p.companyId, existing.id, {
          body: input.body, baseRevisionId, ...(input.summary ? { summary: input.summary } : {}),
        }, actor, options);
      }
      if (input.baseRevisionId) throw new ConflictError("The document no longer exists. Read its owner again.");
      return deps.documents.create(p.companyId, { ownerKind: input.ownerKind, ownerId, key: input.key, title: input.title, body: input.body, ...(input.summary ? { summary: input.summary } : {}) }, actor, options);
    },

    /**
     * `edit_document`: 1 change of 1 part of a document, as a new revision with its note. The boundary and the stamp
     * are those of `upsertDocument`. The plan has `write_plan`, and a deliverable has `write_deliverable`.
     *
     * A whole write replaces a hidden text. This write keeps the text that it does not replace. So an agent that may
     * not read the body may not change 1 part of it: the stamp of an agent under review would then show the text to
     * that agent, and the count of a find would show which words the text holds.
     */
    async editDocument(p: BoundAgent, id: string, change: DocumentChange, note: string): Promise<DocumentEdited> {
      const doc = await deps.documents.get(p.companyId, id);
      if (doc.ownerKind === "work_product") throw new ValidationError(DELIVERABLE_HAS_ITS_OWN_TOOLS, { fields: [{ path: "documentId", message: "use write_deliverable" }] });
      if (isPlan(doc)) throw new ValidationError(PLAN_HAS_ITS_OWN_TOOL, { fields: [{ path: "documentId", message: "use write_plan" }] });
      if (isCharter(doc)) throw new ValidationError(CHARTER_HAS_ITS_OWN_TOOL, { fields: [{ path: "documentId", message: "use change_charter" }] });
      const options = await trustOfWrite(p, doc.ownerKind, doc.ownerId);
      if (deps.trust.hiddenFromAgent(doc.sourceTrust, p.agentId)) throw new ForbiddenError(HIDDEN_TEXT_IS_NOT_CHANGED_IN_PART, { code: "forbidden" });
      const { key, title, currentRevision } = await deps.documents.edit(p.companyId, id, change, note, { kind: "agent", id: p.agentId, runId: p.runId }, options);
      return { id, key, title, revisionNumber: currentRevision.revisionNumber, chars: currentRevision.body.length, changedOn: currentRevision.createdAt.slice(0, 10), note };
    },

    /**
     * `change_charter`: a new revision of a charter, with the reason.
     *
     * With no `agentId` the charter is the one of the agent of the run. The lead of a team may give the id of an agent
     * on that team. The lead of a function may give the id of an agent that works for that function. A change is new
     * text for 1 place, text that goes under the charter, or a whole new charter.
     */
    async changeCharter(p: BoundAgent, agentId: string | undefined, change: DocumentChange | { body: string }, reason: string): Promise<DocumentEdited> {
      const ownerId = agentId ?? p.agentId;
      if (ownerId !== p.agentId) {
        const owner = await findAgent(db, p.companyId, ownerId);
        if (!owner) throw new NotFoundError("Agent not found", { companyId: p.companyId, agentId: ownerId });
        const leadsItsTeam = owner.teamId !== null && (await teamsLedBy(db, p.companyId, p.agentId)).includes(owner.teamId);
        const leads = leadsItsTeam || (await Promise.all((await functionsOfItsTeam(db, p.companyId, ownerId)).map((id) => leadOfFunction(db, p.companyId, id)))).includes(p.agentId);
        if (!leads) throw new ForbiddenError(CHARTER_NOT_YOURS, { code: "forbidden" });
      }
      const doc = await ensureCharter(db, p.companyId, ownerId);
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const options = await trustOfWrite(p, "agent", ownerId);
      // A change of 1 part keeps the text around it. An agent that may not read the charter may not change 1 part of it.
      if (!("body" in change) && deps.trust.hiddenFromAgent(doc.sourceTrust, p.agentId)) throw new ForbiddenError(HIDDEN_TEXT_IS_NOT_CHANGED_IN_PART, { code: "forbidden" });
      const { key, title, currentRevision } =
        "body" in change ? await deps.documents.revise(p.companyId, doc.id, { body: change.body, summary: reason }, actor, options) : await deps.documents.edit(p.companyId, doc.id, change, reason, actor, options);
      return { id: doc.id, key, title, revisionNumber: currentRevision.revisionNumber, chars: currentRevision.body.length, changedOn: currentRevision.createdAt.slice(0, 10), note: reason };
    },
    async requestTaskChanges(p: BoundAgent, reviewId: string, authorId: string, instructions: string): Promise<Task> {
      const { task, failedRuleKeys } = await retryOnLockConflict(() => db.transaction(async tx => {
        if (await deps.trust.sourceTrustFor(tx, p.companyId, p.agentId, p.runId)) {
          throw new ForbiddenError("This agent needs the boss to publish its comments and cannot deliver revision instructions directly.");
        }
        return deps.tasks.requestChangesWithin(tx, p.companyId, reviewId, authorId, instructions, { kind: "agent", id: p.agentId, runId: p.runId });
      }, { isolationLevel: "serializable" }));
      if (failedRuleKeys.length) deps.reviews?.afterFailures(p.companyId, failedRuleKeys);
      return task;
    },
    /**
     * Task 3.15: the work is ready for a person.
     *
     * The task moves to in review, the summary is a comment, and a pending `approve` request asks the person to
     * review it. Their yes marks the task done. A change asked wakes the agent with the note. A second request
     * after a change puts the same request in front of the person again.
     */
    async requestReview(p: BoundAgent, taskId: string, summary: string, draft?: RequestMessageDraft, scope?: ReviewScope): Promise<Task & { requestThreadId?: string; requestAttemptId?: string; receiptId?: string; disposition?: "already_closed" }> {
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      /*
       * Run six: the stale card sweep ran on day one with no card, and asked the person to review an empty report.
       * A routine's run that filed no work has nothing for the person to decide. It closes on its own. Work is a child
       * task or a work product the run created.
       */
      const sourceId = taskId;
      if (scope && !draft) throw new ValidationError("Include the inbox draft for this scoped review.");
      if (scope?.kind === "product_checkpoint" && draft?.revisionId) {
        const accepted = await acceptedCheckpoint(db, p.companyId, p.agentId, sourceId, scope, draft.revisionId, draft.threadId);
        if (accepted) return { ...await deps.tasks.getPlain(p.companyId, sourceId), ...accepted, disposition: "already_closed" };
      }
      const bound = scope ? await resolveReviewScope(db, p.companyId, p.agentId, sourceId, scope) : null;
      const verifyScope = async (tx: Executor, expectedEffect?: "complete_task" | "send_out") => {
        if (!scope || !bound) return;
        const live = await resolveReviewScope(tx, p.companyId, p.agentId, sourceId, scope);
        if (live.kind === "task_artifact" && bound.kind === "task_artifact" && live.document?.revisionId !== bound.document?.revisionId) throw new ConflictError("The artifact changed. Read its current revision and request review again.");
        if (live.kind === "product_checkpoint" && expectedEffect) {
          const held = await findOpenApproveForTaskEffect(tx, p.companyId, "send_out", live.task.id);
          const prior = draft?.threadId ? await reviewForThread(tx, p.companyId, draft.threadId) : null;
          const kind = prior?.taskId === live.task.id ? prior.effectKind : held || await wouldSendOut(tx, live.task) ? "send_out" : "complete_task";
          if (kind !== expectedEffect) throw new ConflictError("The checkpoint changed. Read the current product stage before requesting review.");
        }
        if (live.task.id !== bound.task.id || live.task.assigneeId !== bound.task.assigneeId) throw new ConflictError("The stage assignment changed. Read the current checkpoint and retry.");
      };
      if (bound?.kind === "task_artifact" && draft) {
        const artifact = bound.artifact;
        const title = clip(`Accept ${artifact.title}`, LABEL_200);
        if (bound.document && draft.revisionId !== bound.document.revisionId) throw new ConflictError("Supply the current artifact document revision in draft.revisionId.");
        const snapshot = bound.document ?? (artifact.body ? { title: artifact.title, body: artifact.body } : null);
        const request = await deps.requests.requestFromAgent(p.companyId, p.agentId, sourceId, p.runId, {
          title, detail: summary, decisionKey: `asset-${bound.document?.revisionId ?? artifact.id}`, reviewScope: scope, ...(bound.document ? { artifactRevisionId: bound.document.revisionId } : {}), initiatingTaskId: sourceId,
          subject: { kind: "task_action", action: title, taskIdentifier: bound.task.identifier, taskTitle: bound.task.title, taskId: sourceId },
          attachments: [{ artifactId: artifact.id, caption: artifact.title.slice(0, 200) }],
        }, { draft: { ...draft, ...(snapshot ? { document: { title: snapshot.title, body: snapshot.body } } : {}) }, validateScope: verifyScope });
        await mergeMarks(db, p.runId, { reviewRequested: true });
        return { ...await deps.tasks.getPlain(p.companyId, sourceId), ...(request.requestThreadId ? { requestThreadId: request.requestThreadId } : {}) };
      }
      taskId = bound?.task.id ?? sourceId;
      const owner = bound?.task.assigneeId ?? p.agentId;
      const asked = bound?.task ?? await findTask(db, p.companyId, taskId);
      if (!asked) throw new NotFoundError("Task not found");
      const held = draft ? await findOpenApproveForTaskEffect(db, p.companyId, "send_out", taskId) : null;
      const ruleId = held?.payload.ruleId;
      const priorReview = draft?.threadId ? await reviewForThread(db, p.companyId, draft.threadId) : null;
      const effectKind = priorReview?.taskId === taskId ? priorReview.effectKind
        : draft && (held || await wouldSendOut(db, asked)) ? "send_out" : "complete_task";
      const heldEffect = held?.payload.effect as RequestEffect | undefined;
      const effect = effectKind === "send_out" && heldEffect?.kind === "send_out" ? heldEffect : { kind: effectKind, taskId };
      const approval = { title: clip(`Review ${asked.title}`, LABEL_200), detail: summary, effect, ...(scope ? { reviewScope: scope, initiatingTaskId: sourceId, initiatingAgentId: p.agentId } : {}),
        ...(typeof ruleId === "string" ? { ruleId } : {}) };

      const command = { kind: "review" as const, summary, ...(scope ? { scope, sourceId } : {}) };
      const prior = draft && !scope ? await db.transaction((tx) => priorAuthoredRequest(tx, { companyId: p.companyId, agentId: p.agentId, taskId }, draft, "interaction", command)) : null;
      if (prior) return { ...await deps.tasks.getPlain(p.companyId, taskId), requestThreadId: prior.threadId };
      const filedWork = async (id: string) =>
        (await listChildren(db, p.companyId, id)).length > 0 ||
        (await db.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, p.companyId), eq(workProducts.createdByTaskId, id))).limit(1)).length > 0;
      if (asked?.routineRunId && !asked.workProductId && !(await filedWork(asked.id))) {
        throw new ConflictError("This task is a routine's run, and it filed no work. Nothing waits on the boss. Say what you checked in a comment, then mark the task done with update_task.", { code: "nothing_to_review", taskId });
      }
      // Before the comment and the move to in review: the newest video must be the file the work names (MYORGA-801).
      await assertVersionMediaWithin(db, p.companyId, taskId);
      // After the person asked for a change, the request needs a new file, or a version that says sameFile (MYORGA-801).
      await assertChangedFile(db, p.companyId, taskId);
      // The yes of the person moves the work on. The task of the next stage comes before the request.
      const noNext = asked ? await nextTaskRefusal(db, asked) : null;
      if (noNext) throw new ConflictError(noNext.sentence, { code: "next_task_not_written", taskId, workProductId: noNext.workProductId, stageKey: noNext.stageKey, stageName: noNext.stageName });
      // Part 3: the yes of a review marks the task done. A step whose checkpoint is owed asks for the checkpoint instead.
      const owed = asked ? await checkpointOwedWithin(db, p.companyId, asked) : null;
      if (owed) throw new ConflictError(checkpointBeforeReview(owed.key, owed.shows), { code: "checkpoint_unanswered", taskId, checkpoint: owed.key });
      // The person approved this task while this run was going. The run did not see it, and asks for the same yes.
      const run = await findRunById(db, p.runId);
      const approvedAt = asked?.status === "done" ? await lastReviewAcceptedAt(db, p.companyId, taskId) : null;
      const runStart = run?.startedAt ?? run?.createdAt;
      if (approvedAt && runStart && approvedAt.getTime() >= runStart.getTime()) {
        throw new ConflictError(`The boss approved this task at ${approvedAt.toISOString().slice(11, 16)} UTC, after your run started, and it is done. Do not ask again. If something changed after the approval, say what in a comment on the task.`, { code: "approved_during_run", taskId });
      }
      if (!scope && !(draft?.threadId && priorReview?.taskId === taskId)) {
        await requireIndependentReviewTask(db, p.companyId, asked);
      }
      const review = { status: "in_review" as const };
      const requested = await deps.requests.requestFromAgent(p.companyId, owner, taskId, p.runId, approval, {
        draft, command, validateScope: tx => verifyScope(tx, effectKind),
        after: async (tx, made) => {
          if (made.status !== "pending") return;
          await deps.tasks.patch(p.companyId, taskId, review, actor, { reviewRequest: true, transaction: tx });
          await deps.tasks.addCommentInTx(tx, p.companyId, taskId, { body: summary }, actor, { silent: true });
          if (draft && asked?.conversationAgentId === p.agentId && taskId === p.taskId && runStart) {
            // The task lock from addCommentInTx serializes this delivery with a private reply.
            // Claim only a turn this run could have seen. Ambiguous turns still need addressed replies.
            const reply = alias(taskComments, "reply");
            const questions = await tx.select({ id: taskComments.id }).from(taskComments)
              .where(and(eq(taskComments.taskId, taskId), eq(taskComments.mailKind, "question"), lte(taskComments.createdAt, runStart),
                notExists(tx.select({ id: reply.id }).from(reply).where(and(eq(reply.replyTo, taskComments.id),
                  eq(reply.mailKind, "final"), sql`coalesce(${reply.sourceTrust}->>'state','') <> 'quarantined'`))))).limit(2).for("update");
            if (questions.length === 1) await tx.update(taskComments).set({ mailKind: "reviewed_question" })
              .where(eq(taskComments.id, questions[0]!.id));
          }
        },
      });
      await mergeMarks(db, p.runId, { reviewRequested: true });
      const result = await deps.tasks.getPlain(p.companyId, taskId);
      return requested.requestThreadId ? { ...result, requestThreadId: requested.requestThreadId } : result;
    },
    /**
     * block_task: status blocked, the reason as a comment, the checkout released.
     *
     * An agent that names the tasks it is waiting for is waiting on the organization, not on a person, so the stall
     * is a `dependency` and the runtime clears it when the last blocker closes.
     *
     * Task 3.15: an agent that says it needs the person (`needsPerson`) asks them. The reason becomes a pending
     * request to answer, with one free-text question, and the task waits on the person. Any other block keeps the
     * `agent_blocked` sentence on the task. It does not reach Waiting on you.
     *
     * A task that an open request or approval already holds keeps that sentence. It names the request and clears
     * when the person answers. The agent's own words would hide it, and nothing would clear them.
     */
    async blockTask(p: BoundAgent, taskId: string, reason: string, blockedByTaskIds: string[], needsPerson = false, draft?: RequestMessageDraft): Promise<Task> {
      assertCapacityWaitEnded(await findTask(db, p.companyId, taskId));
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      const agent = await findAgent(db, p.companyId, p.agentId);
      const detail = reason.trim().replace(/[.!?]+$/, "");
      const who = agent?.name ?? "The agent";
      if (blockedByTaskIds.length) {
        const waiting = await retryOnLockConflict(() => db.transaction(async tx => {
          const current = await lockTask(tx, p.companyId, taskId);
          if (!current) throw new NotFoundError("Task not found", { taskId });
          if (current.status === "done" || current.status === "cancelled") throw new ConflictError("This task has closed.", { code: "task_closed", taskId });
          await deps.tasks.changeDependenciesWithin(tx, p.companyId, taskId, blockedByTaskIds, actor, "add");
          // A concurrent completion must either see the committed edge and release this wait,
          // or finish first so this call observes the terminal prerequisite.
          const prerequisites = await tx.select({ id: tasks.id, identifier: tasks.identifier, status: tasks.status }).from(tasks)
            .where(and(eq(tasks.companyId, p.companyId), inArray(tasks.id, blockedByTaskIds))).orderBy(asc(tasks.id)).for("update");
          const cancelled = prerequisites.filter(prerequisite => prerequisite.status === "cancelled");
          if (cancelled.length) throw new ConflictError("A prerequisite was cancelled. Check its replacement before continuing.", { code: "dependency_cancelled", prerequisites: cancelled });
          const open = await listOpenBlockersForTask(tx, p.companyId, taskId);
          if (!open.length) {
            if (needsPerson) return false;
            throw new ConflictError("The prerequisites are already complete. Continue the task.", { code: "dependencies_satisfied", taskId });
          }
          await deps.tasks.blockStatus(tx, p.companyId, taskId, actor);
          await deleteCheckout(tx, taskId);
          if (!await findPendingForTask(tx, p.companyId, taskId)) {
            await deps.blockers.block(tx, { companyId: p.companyId, taskId, cause: "dependency", params: { agent: who, blocker: open.map(b => b.identifier).join(", ") }, runId: p.runId });
          }
          await mergeMarks(tx, p.runId, { blocked: true });
          return true;
        }, { isolationLevel: "serializable" }));
        if (waiting) {
          await deps.tasks.addComment(p.companyId, taskId, { body: `Blocked: ${reason.trim()}` }, actor, { silent: true });
          return deps.tasks.getPlain(p.companyId, taskId);
        }
      }
      if (!needsPerson) await deps.tasks.assertExternalWait(db, p.companyId, taskId, reason);
      const said = await deps.tasks.addComment(p.companyId, taskId, { body: `Blocked: ${reason.trim()}` }, actor, { silent: true });
      const run = await findRunById(db, p.runId);
      const shellStop = run?.harness === "codex_local" && run.taskId === taskId && !run.marks.runtimeFault?.fix &&
        (run.marks.runtimeFault?.kind === "shell_start" || detail.toLowerCase().includes(CODEX_UID_MAP_ERROR));
      const asks = needsPerson && !shellStop;
      // One open request at a time on a task. An agent that blocks twice for the person asks once. The read counts only
      // requests that hold the task, so a question that does not stop the task does not count.
      const typedAccess = asks && await findAgentAccessRequestForTask(db, p.companyId, taskId, p.agentId);
      if (asks && !typedAccess && !(await findPendingForTask(db, p.companyId, taskId))) {
        try {
          await deps.requests.ask(p.companyId, p.agentId, taskId, p.runId, {
            kind: "questions",
            title: draft?.subject ?? clip(detail || "The agent needs you", LABEL_200),
            // `fromBlock`: a later question of this agent on this task replaces this one.
            payload: { questions: [{ id: "answer", prompt: draft?.subject ?? clip(reason.trim(), 4000), selectionMode: "single", required: true, allowOther: true, options: [] }], fromBlock: true },
          }, draft ? { draft } : {});
        } catch (error) {
          if (!(error instanceof ConflictError) || error.details?.code !== "typed_access_pending") throw error;
        }
      }
      const heldByRequest = (await findPendingForTask(db, p.companyId, taskId)) !== null;
      /*
       * Walk of 2026-11-03: a Reviewer blocked a draft and asked the Editor in a comment, and nothing woke the Editor.
       * A block that waits on no task and no person is for the team to clear, so the function's lead wakes on the task.
       * A lead that blocks its own work wakes nobody: the job pages the lead about it after 30 minutes.
       */
      const blocked = await findTask(db, p.companyId, taskId);
      const leadId = !shellStop && !asks && blocked?.businessFunctionId ? await leadOfFunction(db, p.companyId, blocked.businessFunctionId) : null;
      const lead = leadId && leadId !== p.agentId ? await findAgent(db, p.companyId, leadId) : null;
      await db.transaction(async (tx) => {
        assertCapacityWaitEnded(await lockTask(tx, p.companyId, taskId));
        await deps.tasks.blockStatus(tx, p.companyId, taskId, actor);
        await deleteCheckout(tx, taskId);
        const stall = shellStop ? ({ cause: "shell_unavailable", params: { agent: who, detail } } as const)
          : ({ cause: "agent_blocked", params: { agent: who, detail, ...(lead ? { lead: lead.name } : {}) } } as const);
        if (!heldByRequest) await deps.blockers.block(tx, { companyId: p.companyId, taskId, ...stall, runId: p.runId });
        /*
         * The lead gets a lead page about this task. On 2026-11-19 the wake was `mentioned`, and the wake queue drops
         * every mention. Three blocks for the Producer on MYORGA-393, 416 and 417 woke nobody.
         */
        if (lead && blocked?.businessFunctionId) {
          const stalls = [{ taskIdentifier: blocked.identifier, cause: "agent_blocked", agent: who, detail }];
          await deps.wakes.enqueue(tx, { companyId: p.companyId, agentId: lead.id, taskId: null, reason: "supervision", detail: `blocked:${said.id}`, requestedBy: actor, payload: { stalls, agents: [] } });
        }
      });
      await mergeMarks(db, p.runId, { blocked: true });
      return deps.tasks.getPlain(p.companyId, taskId);
    },
    async setDependencies(p: BoundAgent, taskId: string, blockedByTaskIds: string[]): Promise<TaskDetail> {
      assertCapacityWaitEnded(await findTask(db, p.companyId, taskId));
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      await deps.tasks.changeDependencies(p.companyId, taskId, blockedByTaskIds, actor, "replace");
      return deps.tasks.get(p.companyId, taskId);
    },
    async scheduleWake(p: BoundAgent, taskId: string, delaySec: number, note: string | null, waitForTaskIds?: string[]): Promise<WakeupResult> {
      const mentioned = note ? await referencedOpenTasks(db, p.companyId, taskId, note) : [];
      const targets = [...new Set([...(waitForTaskIds ?? []), ...mentioned.map(target => target.id)])];
      for (const target of targets) await deps.trust.assertInsideBoundary(p, { taskId: target });
      const outcome = await retryOnLockConflict(() => db.transaction(async tx => {
        const task = await lockTask(tx, p.companyId, taskId);
        if (!task) throw new NotFoundError("Task not found", { taskId });
        assertCapacityWaitEnded(task);
        for (const target of targets) {
          if (!await findTask(tx, p.companyId, target)) throw new NotFoundError("Prerequisite task not found", { taskId: target });
          await deps.tasks.assertNoDependencyCycle(tx, p.companyId, target, taskId);
        }
        return deps.wakes.enqueue(tx, { companyId: p.companyId, agentId: p.agentId, taskId, reason: "scheduled", detail: p.runId, requestedBy: { kind: "agent", id: p.agentId }, payload: { note, waitForTaskIds: targets }, notBefore: new Date(Date.now() + delaySec * 1000) });
      }, { isolationLevel: "serializable" }));
      // The wake is keyed on its minute: asking again for the same minute is answered, not swallowed (the MCP tool shows the body to the model).
      if (outcome.kind === "duplicate") throw new ConflictError("A wake for this task at that time is already scheduled", { code: "duplicate", taskId });
      await mergeMarks(db, p.runId, { wakeScheduled: true });
      if (outcome.kind === "refused") return { wake: outcome.wake, run: null, refused: outcome.reason };
      if (outcome.kind === "enqueued" || outcome.kind === "deferred") return { wake: outcome.wake, run: null, refused: null };
      if (outcome.kind === "coalesced") return { wake: outcome.into, run: null, refused: null };
      return { wake: null, run: null, refused: null };
    },
    /** reassign_task: not the bound task, not done/cancelled/in_review; in_progress goes back to todo; the reason is a comment; the new assignee wakes. */
    async reassign(p: BoundAgent, taskId: string, assigneeAgentId: string, reason: string): Promise<Task> {
      if (taskId === p.taskId) throw new ConflictError("Delegate the task you are running on with create_task instead of reassigning it", { code: "reassignment_current_task" });
      const task = await findTask(db, p.companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (task.status === "done" || task.status === "cancelled" || task.status === "in_review") throw new ConflictError(`A ${task.status} task cannot be reassigned`, { code: "reassignment_state_denied", status: task.status });
      const actor: RequestActor = { kind: "agent", id: p.agentId, runId: p.runId };
      await deps.tasks.addComment(p.companyId, taskId, { body: `Handing this to another agent: ${reason.trim()}` }, actor, { silent: true });
      return deps.tasks.patch(p.companyId, taskId, { assignee: { kind: "agent", id: assigneeAgentId }, ...(task.status === "in_progress" ? { status: "todo" as const } : {}) }, actor);
    },
    /**
     * The executor calls this when it builds a prompt: queued comments become real comments by their author, then the
     * prompt shows them. Each comment keeps the time the person sent it, so the page shows it above the run it
     * started (2026-11-21, MYORGA-650).
     */
    async deliverQueued(tx: Executor, companyId: string, taskId: string, runId: string): Promise<TaskComment[]> {
      const queued = await queuedForDelivery(tx, companyId, taskId, runId);
      const delivered: TaskComment[] = [];
      for (const q of queued) {
        delivered.push(await deps.tasks.addCommentInTx(tx, companyId, taskId, { body: q.body }, toActor(q.authorKind, q.authorId) ?? { kind: "user", id: q.authorId! }, { silent: true, at: q.createdAt, queuedCommentId: q.id }));
      }
      await markDelivered(tx, queued.map((q) => q.id), runId);
      return delivered;
    },
  };
}
export type AgentApiService = ReturnType<typeof createAgentApiService>;
