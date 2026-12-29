import { teamStep } from "../auth/run-authority";
import { DeliveryAction, DelegationTransfer, ResultAudience, TaskReturnMode } from "@hindsightai/shared";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { RequiredResearchSource, ReviewScope, RequestMessageDraft, AgentInbox, AgentMe, Artifact, AttachedCount, AttachedDocumentIds, DOCUMENT_MAX_CHARS, DocumentDetail, DocumentEdited, DocumentKey, DocumentOwnerKind, Id, PLAN_DOCUMENT, Slug, Task, TaskAttachment, TaskAttachmentList, TaskCheckout, TaskDetail, TaskPriority, TaskWritten, WakeupResult, AgentDeliverableRead, DeliverableWritePreconditions, WorkProductDetail, WorkProductList } from "@hindsightai/shared";
import type { Database } from "@hindsightai/db";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError, ValidationError } from "../errors";
import { deliverableTypesOfTeam } from "../repos/function-of-task";
import { functionOfPipeline, ONLY_THE_LEAD_WRITES_THE_PLAN, type PlanService } from "../services/plans";
import type { AgentApiService } from "../services/agent-api";
import { attachedCountOf } from "../services/attached-documents";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (self)"];

const meRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me",
  tags,
  summary: "The calling agent: identity, charter, the run it is bound to, and its claims",
  responses: { 200: { description: "Me", content: { "application/json": { schema: AgentMe } } }, 401: errorResponse("No or invalid agent key") },
});

const inboxRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/inbox",
  tags,
  summary: "The agent's assigned todo and in-progress tasks with open subtasks, blockers, and the reason each is not moving",
  responses: { 200: { description: "Inbox", content: { "application/json": { schema: AgentInbox } } }, 401: errorResponse("No or invalid agent key") },
});

/** Part 9 pass test, M2: the types of the functions the agent's team owns, so the agent never has to guess a type's ID. create_work_product takes one. */
const TeamDeliverableTypeList = z
  .object({
    items: z.array(
      z.object({
        id: Id,
        key: z.string(),
        label: z.string(),
        businessFunctionId: Id,
        functionName: z.string(),
        sendsOut: z.boolean(),
        completedBy: z.string().nullable(),
        fields: z.array(z.object({ name: z.string(), required: z.boolean() })),
      }),
    ),
  })
  .meta({ id: "TeamDeliverableTypeList" });

const deliverableTypesRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/deliverable-types",
  tags,
  summary: "The deliverable types of the functions the agent's team owns, with their IDs",
  responses: { 200: { description: "Types", content: { "application/json": { schema: TeamDeliverableTypeList } } }, 401: errorResponse("No or invalid agent key") },
});

const checkoutRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/checkout",
  tags,
  summary: "Check a task out inside the calling run: it becomes the agent's and moves to in progress",
  request: { params: IdParam },
  responses: { 200: { description: "Checked out", content: { "application/json": { schema: TaskCheckout } } }, 401: errorResponse("No agent key or no run id"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Task not found"), 409: errorResponse("Checked out by another agent, closed, or blocked") },
});
const releaseRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/release",
  tags,
  summary: "Give a task back: in-progress returns to todo and the assignee is cleared unless the task is finished",
  request: { params: IdParam },
  responses: { 200: { description: "Released", content: { "application/json": { schema: Task } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Task not found"), 409: errorResponse("Not the assignee") },
});

// ---- The action routes the MCP tools call (Task 12): an agent key, a bound running run, and the tool's claim. ----

/** Codex sends null for an optional field it does not set. On these fields null means "not set". */
const unset = <T extends z.ZodType>(schema: T) => schema.nullish().transform((value) => value ?? undefined);
/** The same, for a field with a default: null takes the default. */
const unsetOr = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => schema.nullish().transform((value): z.output<T> => value ?? fallback);

const CreateTaskBody = z.object({
  delegateResearch: unset(z.boolean()),
  requiredSource: unset(RequiredResearchSource),
  title: z.string().trim().min(1).max(200),
  description: unsetOr(z.string().max(50000), ""),
  assigneeAgentId: unset(Id),
  parentTaskId: Id.nullable().optional(),
  resultAudience: unset(ResultAudience),
  returnMode: unset(TaskReturnMode),
  independenceReason: unset(z.string().trim().min(1).max(2000)),
  priority: unsetOr(TaskPriority, 0),
  blockedByTaskIds: unsetOr(z.array(Id).max(200), []),
  businessFunctionId: unset(Id),
  /** Spec 2026-11-03: the work product this task is one step of. */
  workProductId: unset(Id),
  /** Part 4: the key of the measure this work moves. A root task nobody asked for needs one. */
  moves: unset(Slug),
  /** Part E: with workProductId, the key of the next stage. The new task is the task of that stage, and it waits. */
  stageKey: unset(z.string().trim().min(1).max(120)),
  /** The documents that the prompt of the new task marks in its list of documents. */
  documentIds: unsetOr(AttachedDocumentIds, []),
  /** Gone with spec 2026-11-03. Each is read only to refuse it with the tool that replaced it. */
  deliverableTypeId: unset(Id),
  forStage: unset(z.string().max(64)),
});
const StageOfWorkProduct = { stageId: unset(Id), stageKey: unset(z.string().trim().min(1).max(120)) };
/** The title and the description of the task of a stage, as the agent that creates or moves the work product writes it. */
const StageTaskText = z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(20000) });
/** The same, with the documents that the mover attaches to the task. */
const MovedStageTask = StageTaskText.extend({ documentIds: unsetOr(AttachedDocumentIds, []) });
const CreateWorkProductBody = z.object({
  commitmentApprovalId: unset(Id),
  functionId: unset(Id),
  typeId: unset(Id),
  typeKey: unset(z.string().trim().min(1).max(64)),
  title: z.string().trim().min(1).max(200),
  fields: unsetOr(z.record(z.string(), z.unknown()), {}),
  task: unset(StageTaskText),
});
const MoveWorkProductBody = z
  .object({ ...StageOfWorkProduct, note: unset(z.string().trim().max(5000)), task: unset(MovedStageTask) })
  .refine((move) => (move.stageId === undefined) !== (move.stageKey === undefined), { message: "Send one of stageId and stageKey" });
const StopWorkProductBody = z.object({ reason: z.string().trim().min(1).max(5000) });
const UpdateWorkProductBody = z
  .object({ expectedVersion:unset(z.number().int().positive()), title: unset(z.string().trim().min(1).max(200)), fields: unset(z.record(z.string(), z.unknown())) })
  .refine((patch) => patch.title !== undefined || patch.fields !== undefined, { message: "Send a title or fields" });
const QueryFlag = z.enum(["true", "false"]).transform((value) => value === "true");
const ListWorkProductsQuery = z.object({ functionId: Id.optional(), typeId: Id.optional(), typeKey: z.string().trim().min(1).max(64).optional(), open: QueryFlag.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });
const UpsertDocumentBody = z.object({ baseRevisionId: Id.nullable().optional(), ownerKind: DocumentOwnerKind.default("task"), ownerId: Id.optional(), key: DocumentKey, title: z.string().trim().min(1).max(200), body: z.string().max(500000), summary: z.string().trim().max(500).optional() });
/** Exactly one of path, documentId or body, which is the rule the artifacts table already enforces. */
/** `deliverable`: the file at `path` is the file of the deliverable. `text` and `note` describe the new version. */
const HandOverBody = DeliverableWritePreconditions.extend({ title: z.string().trim().min(1).max(200), path: z.string().trim().min(1).max(1024).optional(), documentId: Id.optional(), body: z.string().max(50000).optional(), taskId: Id.optional(), workProductId: Id.optional(), deliverable: z.boolean().optional(), text: z.string().max(500000).optional(), note: z.string().trim().max(500).optional() });
const ReviewBody = z.object({ scope: ReviewScope.optional(), summary: z.string().trim().min(1).max(20000), draft: RequestMessageDraft.optional() });
const ReviewResult = Task.extend({ requestThreadId: Id.optional(), requestAttemptId: Id.optional(), receiptId: Id.optional(), disposition: z.enum(["continue", "internal_review", "already_pending", "already_closed"]).optional() });
/** `needsPerson`: only the person can unblock it. The reason becomes a request to answer in Waiting on you. */
const BlockBody = z.object({ draft: RequestMessageDraft.optional(), reason: z.string().trim().min(1).max(2000), blockedByTaskIds: z.array(Id).max(200).default([]), needsPerson: z.boolean().default(false) });
const DependenciesBody = z.object({ blockedByTaskIds: z.array(Id).max(200) });
const ScheduleWakeBody = z.object({ waitForTaskIds: z.array(Id).max(200).optional(), delaySec: z.number().int().min(1).max(7 * 24 * 3600), note: z.string().max(500).nullable().default(null) });
const ReassignBody = z.object({ assigneeAgentId: Id, reason: z.string().trim().min(1).max(20000) });

const createTaskRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks", tags, summary: "Delegate: create a task (a subtask of the bound task by default) and wake its assignee", request: { body: { required: true, content: { "application/json": { schema: CreateTaskBody } } } }, responses: { 201: { description: "Created", content: { "application/json": { schema: TaskWritten } } }, 400: errorResponse("Validation failed, a deliverable type or a stage, or a root task that names no number it moves"), 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Assignee, parent, function or work product not found"), 422: errorResponse("A document that the task cannot take as attached") } });
const wpTags = ["Agent (work products)"];
const workProductJson = { "application/json": { schema: WorkProductDetail } };
const createWorkProductRoute = createRoute({ method: "post", path: "/api/v1/agents/me/work-products", tags: wpTags, summary: "create_work_product: a work product of a type of the agent's team. It starts in the type's first stage, and the owner of that stage gets the given task", request: { body: { required: true, content: { "application/json": { schema: CreateWorkProductBody } } } }, responses: { 200: { description: "An open work product has this identity, or the approval already commissioned this work product", content: workProductJson }, 201: { description: "Created", content: workProductJson }, 400: errorResponse("A field the type does not declare, or no type named"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The function belongs to another team"), 404: errorResponse("Type not found"), 409: errorResponse("The function has reached its work product cap") } });
const moveWorkProductRoute = createRoute({ method: "post", path: "/api/v1/agents/me/work-products/{id}/move", tags: wpTags, summary: "move_work_product: a later stage needs a transition. An earlier stage is a send-back, and the note says why", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: MoveWorkProductBody } } } }, responses: { 200: { description: "Moved. `attachedToTask` is the count of the attached documents of the task that the move opened", content: { "application/json": { schema: WorkProductDetail.extend({ attachedToTask: AttachedCount.optional() }) } } }, 400: errorResponse("No transition to that stage"), 401: errorResponse("No agent key or no run"), 403: errorResponse("Not the stage owner, the lead, or an agent with an open task of it"), 404: errorResponse("Work product or stage not found"), 409: errorResponse("The work product is out, or already in that stage"), 422: errorResponse("A reviewer sends it back while a check of the boss's rules has no answer, or with no failed check and no note") } });
const stopWorkProductRoute = createRoute({ method: "post", path: "/api/v1/agents/me/work-products/{id}/stop", tags: wpTags, summary: "stop_work_product: the work product closes before its last stage. Its open tasks are cancelled, and the reason stays in its history", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: StopWorkProductBody } } } }, responses: { 200: { description: "Stopped", content: workProductJson }, 400: errorResponse("No reason"), 401: errorResponse("No agent key or no run"), 403: errorResponse("Not the stage owner or the lead"), 404: errorResponse("Work product not found"), 409: errorResponse("The work product is finished") } });
const listWorkProductsRoute = createRoute({ method: "get", path: "/api/v1/agents/me/work-products", tags: wpTags, summary: "list_work_products: the work products of the agent's team, newest first", request: { query: ListWorkProductsQuery }, responses: { 200: { description: "Work products", content: { "application/json": { schema: WorkProductList } } }, 401: errorResponse("No agent key"), 403: errorResponse("The function belongs to another team") } });
const getWorkProductRoute = createRoute({ method: "get", path: "/api/v1/agents/me/work-products/{id}", tags: wpTags, summary: "get_work_product: one work product with its stages and their owners, its tasks, what happened, its artifacts and its facts", request: { params: IdParam }, responses: { 200: { description: "Work product", content: workProductJson }, 401: errorResponse("No agent key"), 404: errorResponse("Work product not found") } });
const updateWorkProductRoute = createRoute({ method: "patch", path: "/api/v1/agents/me/work-products/{id}", tags: wpTags, summary: "update_work_product: a new title, or field values that merge over the ones it holds", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: UpdateWorkProductBody } } } }, responses: { 200: { description: "Work product", content: workProductJson }, 400: errorResponse("A field the type does not declare, or a new identity value"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The function belongs to another team"), 404: errorResponse("Work product not found"), 409: errorResponse("The work product is out") } });
const ReadDeliverableQuery = z.object({ workProductId: Id.optional(), revision: z.coerce.number().int().min(1).optional() });
/** `sameFile`: the version changes the text only and keeps the file on purpose, such as after a person's change of words. */
const WriteDeliverableBody = DeliverableWritePreconditions.extend({ additionalResult: z.boolean().optional(), workProductId: unset(Id), title: unset(z.string().trim().min(1).max(200)), body: z.string().max(500000), note: z.string().trim().min(1).max(500), sameFile: z.boolean().optional() });
const deliverableJson = { "application/json": { schema: AgentDeliverableRead } };
const readDeliverableRoute = createRoute({ method: "get", path: "/api/v1/agents/me/deliverable", tags: wpTags, summary: "read_deliverable: the work product's own document and its versions, newest first. Omitted workProductId: the work product of the run's task", request: { query: ReadDeliverableQuery }, responses: { 200: { description: "The deliverable, null until the first write", content: deliverableJson }, 400: errorResponse("The task has no work product and none was named"), 401: errorResponse("No agent key"), 404: errorResponse("Work product or revision not found") } });
const writeDeliverableRoute = createRoute({ method: "put", path: "/api/v1/agents/me/deliverable", tags: wpTags, summary: "write_deliverable: a new version of the work product's own document, with a note of what changed", request: { body: { required: true, content: { "application/json": { schema: WriteDeliverableBody } } } }, responses: { 200: { description: "The written revision, including on replay", content: deliverableJson }, 409: errorResponse("Base revision changed or operation ID reused"), 428: errorResponse("Read the body and provide its revision and a write operation ID"), 400: errorResponse("No note, or the task has no work product and none was named"), 401: errorResponse("No agent key or no run"), 403: errorResponse("Not the stage owner, the lead, or an agent with an open task of it"), 404: errorResponse("Work product not found") } });
const upsertDocumentRoute = createRoute({ method: "post", path: "/api/v1/agents/me/documents", tags, summary: "Create or revise a document by owner and key", request: { body: { required: true, content: { "application/json": { schema: UpsertDocumentBody } } } }, responses: { 200: { description: "Current revision", content: { "application/json": { schema: DocumentDetail } } }, 400: errorResponse("A change of the plan with no reason, a plan too long, or a charter"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The owner is outside the agent's boundary, or the plan and not its lead"), 404: errorResponse("Owner not found") } });
/** `replace.find` must match exactly 1 place of the current body. `append` goes under the body. A call gives exactly 1 of them. */
const EditDocumentBody = z.object({
  note: z.string().trim().min(1).max(500),
  replace: unset(z.object({ find: z.string().min(1).max(DOCUMENT_MAX_CHARS), with: z.string().max(DOCUMENT_MAX_CHARS) })),
  append: unset(z.string().min(1).max(DOCUMENT_MAX_CHARS)),
});
const editDocumentRoute = createRoute({ method: "post", path: "/api/v1/agents/me/documents/{id}/edit", tags, summary: "edit_document: change 1 part of a document, as a new revision with its note", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: EditDocumentBody } } } }, responses: { 200: { description: "The new revision, with no body", content: { "application/json": { schema: DocumentEdited } } }, 400: errorResponse("Not exactly 1 of replace and append, a find that does not match exactly 1 place, the plan, a charter, a deliverable, or a body over its limit"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The owner is outside the agent's boundary, or a body that the agent may not read"), 404: errorResponse("Document not found") } });
/** A call gives exactly 1 of `replace`, `append` and `body`. `body` is the whole new charter. With no `agentId`, the charter is the caller's. */
const ChangeCharterBody = z.object({
  baseRevisionId: Id.nullable().optional(),
  agentId: unset(Id),
  reason: z.string().trim().min(1).max(500),
  replace: unset(z.object({ find: z.string().min(1).max(DOCUMENT_MAX_CHARS), with: z.string().max(DOCUMENT_MAX_CHARS) })),
  append: unset(z.string().min(1).max(DOCUMENT_MAX_CHARS)),
  body: unset(z.string().min(1).max(DOCUMENT_MAX_CHARS)),
});
const changeCharterRoute = createRoute({ method: "post", path: "/api/v1/agents/me/charter", tags, summary: "change_charter: an agent changes its own charter, or the lead of a team or of a function changes the charter of an agent that works for it, as a new revision with the reason", request: { body: { required: true, content: { "application/json": { schema: ChangeCharterBody } } } }, responses: { 200: { description: "The new revision, with no body", content: { "application/json": { schema: DocumentEdited } } }, 400: errorResponse("No reason, not exactly 1 of replace, append and body, a find that does not match exactly 1 place, or a charter over its limit"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The charter of an agent that the caller does not lead, or a charter that the caller may not read"), 404: errorResponse("Agent not found") } });
const AttachFileBody = z.object({ path: z.string().trim().min(1).max(1024), comment: z.string().max(50000).optional() });
const readTaskFileRoute = createRoute({
  method: "post", path: "/api/v1/agents/me/tasks/{id}/read-file", tags, summary: "List handoff attachments or copy one to the current task workspace",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: z.object({ attachmentId: Id.nullish() }) } } } },
  responses: { 200: { description: "Attachments or the local copy", content: { "application/json": { schema: z.union([TaskAttachmentList, z.object({ path: z.string() })]) } } },
    401: errorResponse("No agent key or no run"), 403: errorResponse("Outside the task handoff"), 404: errorResponse("Task or attachment missing") },
});

const attachFileRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks/{id}/attachments", tags, summary: "Put a file from this run's directories on a task, under an optional comment, where the boss can open it", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: AttachFileBody } } } }, responses: { 201: { description: "Attached", content: { "application/json": { schema: TaskAttachment } } }, 400: errorResponse("A path outside this run's directories, or a file type that is not allowed"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The task is outside the agent's boundary"), 404: errorResponse("No file at that path") } });
const handOverRoute = createRoute({ method: "post", path: "/api/v1/agents/me/artifacts", tags, summary: "Hand over something the organization made: a file from this run's directories, a document, or a piece of text", request: { body: { required: true, content: { "application/json": { schema: HandOverBody } } } }, responses: { 409: errorResponse("The revision or delivery authorization changed"), 428: errorResponse("A canonical write requires a base revision and operation ID"), 201: { description: "In the gallery", content: { "application/json": { schema: Artifact } } }, 400: errorResponse("Not exactly one source, or a path outside this run's directories"), 401: errorResponse("No agent key or no run"), 403: errorResponse("The task is outside the agent's boundary"), 404: errorResponse("No file at that path, or the document was not found") } });
const requestChangesRoute = createRoute({
  method: "post", path: "/api/v1/agents/me/tasks/{id}/request-changes", tags,
  summary: "Return a blocked author task for revision and keep the current review open",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: z.object({ authorTaskId: Id, instructions: z.string().trim().min(1).max(5000) }) } } } },
  responses: { 200: { description: "The author's task", content: { "application/json": { schema: Task } } }, 401: errorResponse("No agent key or run"), 403: errorResponse("Outside the assigned review or task boundary"), 404: errorResponse("Task not found"), 409: errorResponse("Closed task or missing dependency"), 422: errorResponse("Outstanding review checks") },
});
const requestReviewRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks/{id}/request-review", tags, summary: "Resolve the review obligation for this task or checkpoint", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ReviewBody } } } }, responses: { 200: { description: "Decision receipt or instructions to continue", content: { "application/json": { schema: ReviewResult } } }, 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Not found") } });
const blockRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks/{id}/block", tags, summary: "The agent cannot continue: one sentence why; the task becomes blocked and shows it", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: BlockBody } } } }, responses: { 200: { description: "Blocked", content: { "application/json": { schema: Task } } }, 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Not found"), 409: errorResponse("The task waits for work product capacity") } });
const dependenciesRoute = createRoute({ method: "put", path: "/api/v1/agents/me/tasks/{id}/dependencies", tags, summary: "Replace the tasks that must finish before this one", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: DependenciesBody } } } }, responses: { 200: { description: "Task with relations", content: { "application/json": { schema: TaskDetail } } }, 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Not found"), 409: errorResponse("The task waits for work product capacity") } });
const scheduleWakeRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks/{id}/schedule-wake", tags, summary: "Come back to this task after a delay", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ScheduleWakeBody } } } }, responses: { 202: { description: "Scheduled", content: { "application/json": { schema: WakeupResult } } }, 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Not found"), 409: errorResponse("The task waits for work product capacity") } });
const transferDelegationRoute = createRoute({
  method: "post", path: "/api/v1/agents/me/tasks/{id}/transfer-delegation", tags,
  summary: "Move every outstanding return of the running task to its successor",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: DelegationTransfer } } } },
  responses: {
    200: { description: "Transferred", content: { "application/json": { schema: z.object({ childTaskIds: z.array(Id) }) } } },
    401: errorResponse("No agent key or no run"), 403: errorResponse("Not the authorized coordinator"),
    404: errorResponse("Task not found"), 409: errorResponse("Stale or invalid transfer"),
  },
});
const reassignRoute = createRoute({ method: "post", path: "/api/v1/agents/me/tasks/{id}/reassign", tags, summary: "Hand a task to another agent with a reason; the new assignee is woken", request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ReassignBody } } } }, responses: { 200: { description: "Reassigned", content: { "application/json": { schema: Task } } }, 401: errorResponse("No agent key or no run"), 403: errorResponse("Missing claim, or the task is outside the agent's boundary"), 404: errorResponse("Task or agent not found"), 409: errorResponse("The bound task, a finished task, or a task in review") } });

export interface AgentMeRouteDeps {
  principal: PrincipalResolver;
  agentApi: AgentApiService;
  /** The single enforcement point: every claim, every boundary, and every assignment rule is decided here. */
  trust: TrustService;
  plans: Pick<PlanService, "write">;
  db: Database;
}

export function agentMeRoutes(deps: AgentMeRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(meRoute, async (c) => c.json(await deps.agentApi.me(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(inboxRoute, async (c) => c.json(await deps.agentApi.inbox(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(deliverableTypesRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json({ items: await deliverableTypesOfTeam(deps.db, p.companyId, p.agentId) }, 200);
  });
  app.openapi(checkoutRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.agentApi.checkout(p, c.req.valid("param").id), 200);
  });
  app.openapi(releaseRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.agentApi.release(p, c.req.valid("param").id), 200);
  });

  app.openapi(createTaskRoute, async (c) => {
    if ("projectId" in await c.req.json()) throw new ValidationError("Task creation no longer accepts projectId.", { field: "projectId" });
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { deliverableTypeId, forStage, ...body } = c.req.valid("json");
    // Spec 2026-11-03: a task has no type. The work product carries it. Part E: a task names its stage only with stageKey.
    if (deliverableTypeId) throw new ValidationError("A task has no deliverable type. Create the deliverable with create_work_product.", { field: "deliverableTypeId" });
    if (forStage) throw new ValidationError("create_task has no forStage. To write the task of the next stage, give workProductId and stageKey. To send a work product back to a stage, use move_work_product.", { field: "forStage" });
    if (body.stageKey !== undefined && body.workProductId === undefined) throw new ValidationError("Give workProductId with stageKey.", { field: "workProductId" });
    // A step of a work product of its own team is no delegation: the work product names the work.
    const step = body.workProductId !== undefined && (await teamStep(deps.db, p.companyId, p.agentId, body.workProductId, body.assigneeAgentId));
    if (!step || body.returnMode === "parent" || body.delegateResearch) await deps.trust.requireClaims(p, ["delegation:tasks:create"]);
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    // Check every task named by the delegation against the boundary.
    if (body.parentTaskId) await deps.trust.assertInsideBoundary(p, { taskId: body.parentTaskId });
    for (const blockerId of body.blockedByTaskIds) await deps.trust.assertInsideBoundary(p, { taskId: blockerId });
    const task = await deps.agentApi.createTask(p, body);
    return c.json({ ...task, attached: await attachedCountOf(deps.db, p.companyId, task.id) }, 201);
  });
  app.openapi(createWorkProductRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    const { workProduct, reused } = await deps.agentApi.createWorkProduct(p, c.req.valid("json"));
    return reused ? c.json(workProduct, 200) : c.json(workProduct, 201);
  });
  app.openapi(moveWorkProductRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.agentApi.moveWorkProduct(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(stopWorkProductRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.agentApi.stopWorkProduct(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(listWorkProductsRoute, async (c) => c.json(await deps.agentApi.listWorkProducts(await requireAgentPrincipal(deps.principal, c), c.req.valid("query")), 200));
  app.openapi(readDeliverableRoute, async (c) => c.json(await deps.agentApi.readDeliverable(await requireAgentPrincipal(deps.principal, c), c.req.valid("query")), 200));
  app.openapi(createRoute({method:"post",path:"/api/v1/agents/me/assignment-delivery",tags:wpTags,
    summary:"Manage the results of an internal assignment",request:{body:{required:true,content:{"application/json":{schema:DeliveryAction}}}},
    responses:{200:{description:"Delivery receipt",content:{"application/json":{schema:z.record(z.string(),z.unknown())}}}}}),async c=>{
    const p=requireRun(await requireAgentPrincipal(deps.principal,c));
    await deps.trust.assertInsideBoundary(p,{taskId:p.taskId});
    return c.json(await deps.agentApi.assignmentDelivery(p,c.req.valid("json"), c.req.raw.signal),200);
  });
  app.openapi(writeDeliverableRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.agentApi.writeDeliverable(p, c.req.valid("json")), 200);
  });
  app.openapi(getWorkProductRoute, async (c) => c.json(await deps.agentApi.getWorkProduct(await requireAgentPrincipal(deps.principal, c), c.req.valid("param").id), 200));
  app.openapi(updateWorkProductRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.agentApi.updateWorkProduct(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(upsertDocumentRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { summary, ...body } = c.req.valid("json");
    const reason = summary && summary.length > 0 ? summary : undefined;
    // Part 9, Task 9.1: the plan is the lead's, with a reason. `write_plan` checks the same.
    if (body.ownerKind === "pipeline" && body.key === PLAN_DOCUMENT.key) {
      if (!body.ownerId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
      // The plan has one door in the service, so a write from here also moves the waiting plan card. It checks the lead, the reason, the text and the length.
      const businessFunctionId = await functionOfPipeline(deps.db, p.companyId, body.ownerId);
      if (!businessFunctionId) throw new ForbiddenError(ONLY_THE_LEAD_WRITES_THE_PLAN, { code: "forbidden" });
      return c.json(await deps.plans.write(p, { businessFunctionId, baseRevisionId: body.baseRevisionId, body: body.body, reason: reason ?? "" }), 200);
    }
    return c.json(await deps.agentApi.upsertDocument(p, { ...body, ...(reason ? { summary: reason } : {}) }), 200);
  });
  app.openapi(editDocumentRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { note, replace, append } = c.req.valid("json");
    if ((replace === undefined) === (append === undefined)) throw new ValidationError("Give exactly 1 of replace and append.", { fields: [{ path: "replace", message: "exactly 1 of replace and append" }] });
    return c.json(await deps.agentApi.editDocument(p, c.req.valid("param").id, replace ? { replace } : { append: append! }, note), 200);
  });
  app.openapi(changeCharterRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { agentId, reason, replace, append, body, baseRevisionId } = c.req.valid("json");
    if ([replace, append, body].filter((part) => part !== undefined).length !== 1) throw new ValidationError("Give exactly 1 of replace, append and body.", { fields: [{ path: "replace", message: "exactly 1 of replace, append and body" }] });
    return c.json(await deps.agentApi.changeCharter(p, agentId, replace ? { replace } : append !== undefined ? { append } : { body: body!, baseRevisionId }, reason), 200);
  });
  app.openapi(readTaskFileRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    return c.json(await deps.agentApi.readTaskFile(p, c.req.valid("param").id, c.req.valid("json").attachmentId ?? undefined), 200);
  });
  app.openapi(attachFileRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    return c.json(await deps.agentApi.attachFile(p, c.req.valid("param").id, c.req.valid("json")), 201);
  });
  app.openapi(handOverRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    return c.json(await deps.agentApi.handOver(p, c.req.valid("json"), c.req.raw.signal), 201);
  });
  app.openapi(requestChangesRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const { id } = c.req.valid("param");
    const { authorTaskId, instructions } = c.req.valid("json");
    await deps.trust.assertInsideBoundary(p, { taskId: id });
    await deps.trust.assertInsideBoundary(p, { taskId: authorTaskId });
    return c.json(await deps.agentApi.requestTaskChanges(p, id, authorTaskId, instructions), 200);
  });
  app.openapi(requestReviewRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    const { summary, draft, scope } = c.req.valid("json");
    return c.json(await deps.agentApi.requestReview(p, c.req.valid("param").id, summary, draft, scope), 200);
  });
  app.openapi(blockRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    const body = c.req.valid("json");
    return c.json(await deps.agentApi.blockTask(p, c.req.valid("param").id, body.reason, body.blockedByTaskIds, body.needsPerson, body.draft), 200);
  });
  app.openapi(dependenciesRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["dependencies:write"]);
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.agentApi.setDependencies(p, c.req.valid("param").id, c.req.valid("json").blockedByTaskIds), 200);
  });
  app.openapi(scheduleWakeRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    const body = c.req.valid("json");
    return c.json(await deps.agentApi.scheduleWake(p, c.req.valid("param").id, body.delaySec, body.note, body.waitForTaskIds), 202);
  });
  app.openapi(transferDelegationRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["delegation:tasks:assign"]);
    return c.json(await deps.agentApi.transferDelegation(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(reassignRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["delegation:tasks:assign"]);
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    const body = c.req.valid("json");
    await deps.trust.assertCanAssign(deps.db, p.companyId, { kind: "agent", id: body.assigneeAgentId });
    return c.json(await deps.agentApi.reassign(p, c.req.valid("param").id, body.assigneeAgentId, body.reason), 200);
  });
  return app;
}
