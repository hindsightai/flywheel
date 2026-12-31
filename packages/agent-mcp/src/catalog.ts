import { deliveryInputs, DelegationTransfer, ResultAudience, TaskReturnMode } from "@hindsightai/shared";
import { documentParts, partsHelp, snapshotBody } from "./document-parts";
import { RequiredResearchSource, DirectionAccounts, OwnerDecisionScope, OwnerAmendment, AccessNeed, NewAccessRequestTarget, AccessCheckReport, ReplaceDashboardLayout, ReviewOffer, StageReview, ChangeWorkDefinition, ConfigureEvidence, OwnerPublication, ProductionPublication, RecordWorkEvidence } from "@hindsightai/shared";
import { AssignmentResponse, PrivateReply, ConnectorMetricSource, MetricSourceDeclaration, FactDimensions, MeasureMeaning, MetricCalculation, MetricTimezone, ObservationFields, ResultCheckReport, FindSimilarWorkInput, SubmitWorkMemory, FeedbackCitationQuery, RecordFeedbackDecision, CompleteLookbackInput, TerminalWorkAccount, LookbackSourceRef, LookbackFinding, ReflectOnLookbacksInput, RequestThreadFollowUp, ReviewScope, RequestMessageDraft, FeedbackContext,ACT_KINDS, AGENT_ROLES, ASK_AT_MOST_TWO, ASK_PROMPT_MAX, ASK_SHORT_PROMPT, ASK_WITH_OPTIONS, CLAIMS, ClockTime, COMMITMENT_KINDS, CONNECTOR_KIND_KEYS, EVIDENCE_KINDS, FIELD_KINDS, GOAL_SHAPES, GOAL_STATUSES, HYPOTHESIS_SCOPES, HYPOTHESIS_STATUSES, MeasureBetter, MEASURE_UNITS, NORTH_STAR_BODY_MAX, NORTH_STAR_MEASURES_MAX, PacingChange, REQUEST_ATTACHMENTS_MAX, RULE_EFFECTS, RuleTool, DAYS_MAX, Days, RESULT_AFTER_HOURS_MAX, SCHEDULE_ITEMS_MAX, Slug, type Claim } from "@hindsightai/shared";
import { z } from "zod";
import { ApiCallError, type ApiCall } from "./client";
import type { AgentMcpEnv } from "./env";

export { CLAIMS, type Claim };

export interface ToolDescriptor<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: Shape;
  claims: readonly Claim[];
  sideEffect: "read" | "write";
  terminal?: boolean;
  /** Present on tools that only answer not_available_yet until the named sub-project. */
  stub?: "P3";
  call(args: z.infer<z.ZodObject<Shape>>, api: ApiCall, env: AgentMcpEnv): Promise<unknown>;
}

const Id = z.string().min(1);
const REQUEST_DELIVERY = " Give a new UUID as draft.deliveryKey. Format the body as Markdown. On retry reuse the same key. When returning a decision after owner feedback, include draft.threadId, draft.expectedAttemptId and draft.expectedOwnerMessageId from the latest handoff. The answer or change summary goes in draft.body, and draft.revisionId identifies the current review material. For an independent ask, omit threadId. To share reading material, give draft.document with its title and full Markdown body.";

const DECISION_OUTCOME = " A continue result means keep working. An internal_review result uses the assignment reviewer through request_delivery_review. Neither creates an inbox request, completes a task or grants permission. An already_pending result identifies the existing thread. An already_closed result refers to the prior answer. If the boss asks for a change, you are woken with the note.";
const REQUEST_MESSAGE = " Give draft.subject as the action or decision and draft.body as a personal message explaining the goal, why the boss’s help matters, and what to do next, in everyday words that stand on their own." + REQUEST_DELIVERY;
const QUESTION_MESSAGE = " Give draft.subject as the decision. Inbox shows the prompts and options directly below draft.body. The body gives only the brief context needed to choose. Each prompt asks the question once. A multi-select allows every combination, including the first and last choices together." + REQUEST_DELIVERY;

/** A calendar day, as the progress route takes it. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** PRD 4.11: the hypothesis, goal or test a change names as its reason. "Decisions from results" lists the change. */
const ReasonLinkInput = { hypothesisId: Id.optional(), goalId: Id.optional(), experimentId: Id.optional() };
const LINK_WORDS = " When a hypothesis, a goal or a test is the reason, give its id as hypothesisId, goalId or experimentId. The boss then sees the change under Decisions from results, with the north star before and after it.";

/** Task 2.1: the files a request shows the boss. Each one is handed over first, so the server knows it. */
const Attachments = z.array(z.object({ artifactId: Id, caption: z.string().max(200).default("") })).max(REQUEST_ATTACHMENTS_MAX);
/** Part 3: the key of the getting-started step whose checkpoint a request is. */
const Checkpoint = z.string().min(1).max(64).optional();
const SHOW_FILES = `Give attachments: the files that the boss sees with the request, at most ${REQUEST_ATTACHMENTS_MAX}. A file goes in attachments after hand_over: give the id that hand_over returned as artifactId, and caption: 1 line on the file. The boss hears a sound, sees a picture or a video, and opens a document on the request.`;

/** The sentence of a tool whose text the person reads. The skill holds the rules, so the tool gives only its slug. */
const personReads = (what: string) => ` The boss reads ${what}. The section "Text that the boss reads" of the skill writing-for-a-reader applies to that text.`;

/** The roles the product knows; a role is the only thing the model has to decide, exactly as for a hire made by hand. */
const AgentRole = z.enum(AGENT_ROLES);
const taskId = (env: AgentMcpEnv, given?: string) => {
  const id = given ?? env.taskId;
  if (!id) throw new Error("No task in this run; pass taskId");
  return id;
};
const company = (env: AgentMcpEnv, path: string) => `/api/v1/companies/${env.companyId}${path}`;

/**
 * Codex sends null for each optional field it does not set. In run five it sent null for a stage it did not
 * name, and the tool refused the call. So the task tools take null on each optional field, and null means "not set". A field
 * where null has its own meaning, such as `parentTaskId`, is named in `keep`.
 */
function setOnly<T extends Record<string, unknown>>(args: T, keep: readonly string[] = []): { [K in keyof T]: Exclude<T[K], null> } {
  return Object.fromEntries(Object.entries(args).filter(([key, value]) => value !== null || keep.includes(key))) as { [K in keyof T]: Exclude<T[K], null> };
}
const define = <Shape extends z.ZodRawShape>(d: ToolDescriptor<Shape>) => Object.freeze(d) as ToolDescriptor<z.ZodRawShape>;

/**
 * The sentence a refusal carries, when the server wrote one.
 *
 * `services/work-products.ts` refuses an undrawn move with "Draft cannot go straight to Published", which names
 * the two stages. `move_work_product` hands that sentence to the model. The envelope around it says `validation_failed`,
 * which tells the model nothing about which move would have been allowed.
 */
export function refusalSentence(err: unknown): string | null {
  if (!(err instanceof ApiCallError)) return null;
  const message = (err.body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message.trim().length > 0 ? message.trim() : null;
}

export const CATALOG: readonly ToolDescriptor[] = Object.freeze([
  define({ name: "me", title: "Who am I", description: "Who you are: your name, charter, the run and task you are bound to.", input: {}, claims: ["discovery:agents:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me") }),
  define({ name: "inbox", title: "My inbox", description: "Your assigned todo and in-progress tasks with what blocks each.", input: {}, claims: ["discovery:tasks:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me/inbox") }),
  define({ name: "list_agents", title: "List agents", description: "Everyone in the organization.", input: {}, claims: ["discovery:agents:read"], sideEffect: "read", call: (_a, api, env) => api("GET", company(env, "/agents")) }),
  define({ name: "get_agent", title: "Get agent", description: "One agent by id.", input: { agentId: Id }, claims: ["discovery:agents:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/agents/${a.agentId}`)) }),
  define({ name: "list_tasks", title: "List tasks", description: "Tasks with optional status, assignee (agent:<id> or user:<id>), parent, and text filters.", input: { status: z.array(z.string()).optional(), assignee: z.string().optional(), parentTaskId: z.string().optional(), q: z.string().optional(), blocked: z.boolean().optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => {
    const p = new URLSearchParams();
    for (const s of a.status ?? []) p.append("status", s);
    for (const [k, v] of Object.entries(a)) if (k !== "status" && v !== undefined) p.set(k, String(v));
    return api("GET", company(env, `/tasks${p.size ? `?${p}` : ""}`));
  } }),
  define({ name: "get_task", title: "Get task", description: "A task with its parent, subtasks, relations, and checkout.", input: { taskId: Id }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/tasks/${a.taskId}`)) }),
  /**
   * Spec 2026-11-03: a task is one step of its work product. The context gives the work product, its stage now, its
   * stages with their owners, and the stage of the task. The stage of the task has the 5 facts that the prompt shows
   * under "Your stage": key, name, owner, description and skill.
   */
  define({ name: "get_task_context", title: "Task context", description: "The bound task in one read: its status and resolution, its thread and documents, and its work product. The work product part names its type, its fields, its stage now, its stages with their owners, and the stage of this task: its key, name, owner, description and skill.", input: { taskId: Id.optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: async (a, api, env) => {
    const id = taskId(env, a.taskId);
    const [task, thread, documents] = await Promise.all([api("GET", company(env, `/tasks/${id}`)), api("GET", company(env, `/tasks/${id}/thread`)), api("GET", company(env, `/documents?ownerKind=task&ownerId=${id}`))]);
    const linked = (task as { workProductId?: string | null; workProductStageId?: string | null } | null) ?? {};
    if (!linked.workProductId) return { task, workProduct: null, thread, documents };
    const detail = (await api("GET", `/api/v1/agents/me/work-products/${linked.workProductId}`)) as { id: string; title: string; type: unknown; fields: unknown; stage: unknown; stages: Array<{ id: string; key: string; name: string; ownerAgentId: string | null; ownerAgentName: string | null; description: string; skillSlug: string | null }>; tasks: { done: number; total: number; open: number } };
    const ofTask = detail.stages.find((stage) => stage.id === linked.workProductStageId);
    return {
      task,
      workProduct: {
        id: detail.id,
        title: detail.title,
        type: detail.type,
        fields: detail.fields,
        stage: detail.stage,
        stages: detail.stages.map((stage) => ({ key: stage.key, name: stage.name, owner: stage.ownerAgentId ? { id: stage.ownerAgentId, name: stage.ownerAgentName } : null })),
        taskStage: ofTask ? { key: ofTask.key, name: ofTask.name, owner: ofTask.ownerAgentName, description: ofTask.description, skill: ofTask.skillSlug } : null,
        tasks: { done: detail.tasks.done, total: detail.tasks.total, open: detail.tasks.open },
      },
      thread,
      documents,
    };
  } }),
  define({ name: "list_comments", title: "List comments", description: "The task's thread: comments and activity, oldest first.", input: { taskId: Id.optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/tasks/${taskId(env, a.taskId)}/thread`)) }),
  define({ name: "list_documents", title: "List documents", description: "Documents on a task, agent, the organization, or a business function's pipeline. The task holds assignment evidence. The pipeline holds references used across assignments. For ownerKind pipeline, use the pipelineId from your prompt as ownerId, never the businessFunctionId. The answer has no body. Each document has chars, the characters of its current version. It has changedOn, the day of its last change, and note, the note of that change.", input: { ownerKind: z.enum(["task", "agent", "company", "pipeline"]).default("task"), ownerId: Id.optional() }, claims: [], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/documents?ownerKind=${a.ownerKind}&ownerId=${a.ownerKind === "task" ? taskId(env, a.ownerId) : a.ownerKind === "company" ? env.companyId : a.ownerKind === "agent" ? (a.ownerId ?? env.agentId) : a.ownerId}`)) }),
  define({ name: "get_document", title: "Get document", description: "A document with its current body. Give outline true for the headings and no body: each heading has its level and chars, the characters of its section. Give section, the text of 1 heading, for the text from that heading to the next heading of the same or a higher level. The answer has each section whose heading has that text. A call takes outline or section. A heading that the document does not have is refused, and the refusal lists the headings.", input: { documentId: Id, outline: z.boolean().nullish(), section: z.string().min(1).max(500).nullish() }, claims: [], sideEffect: "read", call: (a, api, env) => {
    const path = company(env, `/documents/${a.documentId}`);
    if (a.outline && a.section) throw new Error("A call takes outline or section. Give 1 of them.");
    if (a.outline) return api("GET", `${path}/outline`);
    return api("GET", a.section ? `${path}/sections?heading=${encodeURIComponent(a.section)}` : path);
  } }),
  define({ name: "list_document_revisions", title: "Document revisions", description: "Revision history of a document.", input: { documentId: Id }, claims: [], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/documents/${a.documentId}/revisions`)) }),
  define({ name: "read_document_review", title: "Read document review", description: "Read the exact reviewer version and submitted passage comments for the change request assigned to this task.", input: { interactionId: Id }, claims: [], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/document-reviews/${a.interactionId}`) }),
  define({ name: "respond_to_review_comment", title: "Respond to a review comment", description: "Explain the change you made for one passage and link its revision, or explain the ambiguity that still needs a decision. The reviewer can accept or carry the comment forward.", input: { interactionId: Id, annotationId: Id, responseKind: z.enum(["addressed", "needs_decision"]), responseRevisionId: Id.optional(), body: z.string().trim().min(1).max(10000) }, claims: [], sideEffect: "write", call: ({ interactionId, ...reply }, api) => api("POST", `/api/v1/agents/me/document-reviews/${interactionId}/responses`, reply) }),
  define({ name: "create_task", title: "Create task", description: "Create a task. By default it is a subtask of your task. Set returnMode to parent for work whose answer the coordinating task needs before it can finish. Ordinary subtasks default to parent. During a commissioned assignment, return evidence to the lead by omitting parentTaskId. For concurrent background work that cannot change the first decision, omit the parent and give returnMode record and independenceReason explaining why. Otherwise use a routine or wait until after the decision. Top-level tasks and work product steps default to record. Give assigneeAgentId to assign it, and the server wakes that agent. Give blockedByTaskIds when this work needs another task finished first. Give workProductId when the task is one more step of a work product. The work product waits for this task before moving on. For a correction to a result with producerTaskId, comment on and reopen that task instead. A new task cannot edit it. Give workProductId and stageKey for the task of the next stage. That task waits until the work product reaches that stage, and its owner is woken then. To create a new deliverable, use create_work_product. Give moves when you start top-level work nobody asked for. The value of moves is the key of the number that the work moves. Send parentTaskId null for it. When your team has a north star, such a task without moves is refused, and the refusal gives the keys. Before the team has a north star, leave moves out. The plan task is never the parent of work that gives no parent. Give documentIds for the documents that the task needs, at most 20. The prompt of the task marks each one in its list of documents. For a child handling its parent’s research, set delegateResearch true to inherit the required source and exact question. When the owner requires research from a particular source, give requiredSource with its access request ID and the research question to run on that source.", input: { delegateResearch: z.boolean().nullish(), requiredSource: RequiredResearchSource.nullish(), title: z.string().min(1).max(200), description: z.string().max(50000).nullish().default(""), assigneeAgentId: Id.nullish(), resultAudience: ResultAudience.nullish().describe("recipient promises a finished result for the parent assignment’s review and Inbox. team keeps supporting work internal. This is independent of returnMode."), returnMode: TaskReturnMode.nullish(), independenceReason: z.string().trim().min(1).max(2000).nullish(), parentTaskId: z.uuid().nullish().describe("A task UUID chooses the parent. The default is the current task. JSON null requests a top-level task and cannot by itself detach commissioned work."), priority: z.number().int().min(0).max(4).nullish().default(0), blockedByTaskIds: z.array(Id).max(200).nullish().default([]), businessFunctionId: Id.nullish(), workProductId: Id.nullish(), stageKey: z.string().min(1).max(120).nullish(), moves: z.string().min(1).max(64).nullish(), documentIds: z.array(Id).max(20).nullish() }, claims: [], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/tasks", setOnly(a, ["parentTaskId"])) }),
  // Done on the last task before a work product's last stage sends it out, and a rule may hold that. The 409 says the act waits for a person.
  define({ name: "update_task", title: "Update task", description: "Change a task's title, description, status (todo, in_progress, done), or priority. The server refuses in_review from an agent. To ask the boss for a review, use request_review. Give resolution with done. The server takes cancelled only on a task that you created. Give resolution with cancelled: why the task is not needed. A connect task's card closes with it. To cancel a task that another agent or the boss created, use cancel_task. Done on the last open task of a work product's stage moves the work product to its next stage. The server refuses that done while the next stage has an owner and no task. First use create_task with workProductId and stageKey for that owner if the task is missing. When that next stage is the last one, the work product goes out. A rule may hold that done for the boss first. Then the refusal says so. The task then waits in review and shows the boss the approval. You are woken when the boss approves. To change a work product's fields, use update_work_product. Give documentIds to replace the documents that the prompt of the task marks in its list of documents, and an empty list attaches none. The requiredSource field binds the task to an access request and the question the owner needs answered.", input: { requiredSource: RequiredResearchSource.nullish(), taskId: Id.nullish(), title: z.string().nullish(), description: z.string().nullish(), status: z.enum(["todo", "in_progress", "in_review", "done", "cancelled"]).nullish(), priority: z.number().int().min(0).max(4).nullish(), reviewOffer: ReviewOffer.nullish().describe("When completion needs approval, supply the revision you checked and a brief reason to review it. Flywheel states what approval authorizes and who delivers it. The message contains only material changes or unresolved risks. Include previewUrl for a rendered preview. To renew after a reply include its threadId and expectedAttemptId."), resolution: z.string().min(1).max(5000).nullish(), documentIds: z.array(Id).max(20).nullish() }, claims: [], sideEffect: "write", call: async (a, api, env) => {
    const { taskId: given, ...patch } = setOnly(a);
    try {
      return await api("PATCH", company(env, `/tasks/${taskId(env, given)}`), patch);
    } catch (err) {
      // Only the hold is shaped. Every other failure keeps the envelope it arrived with.
      const sentence = err instanceof ApiCallError && err.status === 409 ? refusalSentence(err) : null;
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  // Part C5: the lead cancels a task of its function. The rules decide whether a person approves first.
  define({
    name: "cancel_task",
    title: "Cancel a task",
    description:
      "Cancel an open task that is no longer needed, such as a duplicate or work the plan dropped. You cancel a task you created. As the lead of a function, you cancel any open task of that function. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides. Give the reason in 3 sentences at most." + personReads("the reason"),
    input: { taskId: Id, reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", `/api/v1/agents/me/tasks/${a.taskId}/cancel`, { reason: a.reason }),
  }),
  /**
   * Spec 2026-11-03: the work product carries the stage, and a task is one step of it. Done on the last open task
   * moves it, so these tools create it, send it back, let a stage owner choose, and read it.
   */
  define({ name: "create_work_product", title: "Create a work product", description: "Create a work product: 1 new piece of what your team makes or tracks. Give typeId, or typeKey with businessFunctionId. The section Your business function of your prompt gives each type. For a concept the boss already approved, commitmentApprovalId is the approval interaction ID. Give title: the subject of the work product. Give fields: the required fields of the type, and the other values that you have. The work product starts in the first stage of its type. In an inbox conversation for an internal assignment, omit task to save finished work yourself. The returned workProductId works with write_deliverable or hand_over (path and deliverable: true). The first revision completes it. For new production work, follow the normal process. Give task: the title and the description of the task of the first stage. The owner of that stage gets that task. An open work product of the type can have the same identity value. The answer is then that work product, and no new one is made. When the function reaches its cap, the assigned commissioning task waits for capacity. The server wakes its assignee on the same task with the original approval.", input: { businessFunctionId: Id.nullish(), typeId: Id.nullish(), commitmentApprovalId: Id.nullish(), typeKey: z.string().min(1).max(64).nullish(), title: z.string().min(1).max(200), fields: z.record(z.string(), z.unknown()).nullish(), task: z.object({ title: z.string().min(1).max(200), description: z.string().min(1).max(20000) }).nullish() }, claims: [], sideEffect: "write", call: (a, api) => {
    const { businessFunctionId, ...rest } = setOnly(a);
    return api("POST", "/api/v1/agents/me/work-products", { ...rest, ...(businessFunctionId ? { functionId: businessFunctionId } : {}) });
  } }),
  define({ name: "move_work_product", title: "Move a work product", description: "Move a work product to another stage. Give stageKey (the key or the name of the stage) or stageId. A move to an earlier stage sends the work back. The owner of that stage gets a new task. A move to the stage it is in sends the work back inside that stage, in the same way. Give note with a send-back. The note stays in the history of the work product. A move forward needs a transition between the 2 stages. Give task with each move: the title and the description of the task of that stage. The owner of that stage gets that task. When a stage has 1 next stage, done on its last open task moves the work product. When a stage has 2 or more next stages, its owner moves it to 1 of them. Only the owner of its stage, the team lead or an agent with an open task of it moves it. The server refuses any other forward move, and the refusal gives both stages. Give documentIds in task for the documents that the task needs, at most 20. The prompt of that task marks each one in its list of documents.", input: { workProductId: Id, stageKey: z.string().min(1).max(120).nullish(), stageId: Id.nullish(), note: z.string().max(5000).nullish(), task: z.object({ title: z.string().min(1).max(200), description: z.string().min(1).max(20000), documentIds: z.array(Id).max(20).nullish() }).nullish() }, claims: [], sideEffect: "write", call: async (a, api) => {
    const { workProductId, ...move } = setOnly(a);
    try {
      return await api("POST", `/api/v1/agents/me/work-products/${workProductId}/move`, move);
    } catch (err) {
      const sentence = refusalSentence(err);
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  /**
   * Plan Part F, Task F1: the Rules section of the run shows a check for some rules of the person. A review answers
   * each check of its stage for the current version. A done and a send-back of a review need the answers.
   */
  define({ name: "record_review", title: "Record a review", description: "Record your answers to the checks of the boss's rules, for the current version of a work product. The call needs your own open task of that work product. Give checks: for each check its ruleKey, passed as true or false, and a note. The Rules section of your prompt gives each check and its rule key. A new answer to a check replaces your old answer. A done or a send-back of your review needs an answer to each check of your stage.", input: { workProductId: Id, checks: z.array(z.object({ ruleKey: Id, passed: z.boolean(), note: z.string().max(2000).nullish() })).min(1).max(50) }, claims: [], sideEffect: "write", call: async (a, api) => {
    const { workProductId, checks } = setOnly(a);
    try {
      return await api("POST", `/api/v1/agents/me/work-products/${workProductId}/review`, { checks });
    } catch (err) {
      const sentence = refusalSentence(err);
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  define({ name: "stop_work_product", title: "Stop a work product", description: "Stop a work product before its last stage. Give reason: the boss reads it, and it stays in the history of the work product. The server cancels its open tasks. A stopped work product does not go out. Only the owner of its stage or the team lead stops it. To send it back, use move_work_product.", input: { workProductId: Id, reason: z.string().min(1).max(5000) }, claims: [], sideEffect: "write", call: async (a, api) => {
    const { workProductId, reason } = setOnly(a);
    return api("POST", `/api/v1/agents/me/work-products/${workProductId}/stop`, { reason });
  } }),
  define({ name: "list_work_products", title: "List work products", description: "The work products of your team, newest first. Each one names its type, its stage, its task counts, who works on it now and its newest readings. A reading with early true is an early reading, as get_work_product gives it. Give businessFunctionId, typeId or typeKey to narrow the list. Give open true for only the work products that are not out yet.", input: { businessFunctionId: Id.nullish(), typeId: Id.nullish(), typeKey: z.string().min(1).max(64).nullish(), open: z.boolean().nullish(), limit: z.number().int().min(1).max(200).nullish() }, claims: [], sideEffect: "read", call: (a, api) => {
    const { businessFunctionId, ...rest } = setOnly(a);
    const p = new URLSearchParams();
    if (businessFunctionId) p.set("functionId", businessFunctionId);
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) p.set(k, String(v));
    return api("GET", `/api/v1/agents/me/work-products${p.size ? `?${p}` : ""}`);
  } }),
  define({
    name: "find_similar_work", title: "Find similar work",
    description: "Describe the problem, audience, promise or symptom in your own words. Returns up to five earlier work products from your assigned business function and their sources. Omit outcomes to include both commissioned and finished work. Each match includes its source.",
    input: FindSimilarWorkInput.shape, claims: [], sideEffect: "read", call: (a,api)=>api("POST","/api/v1/agents/me/similar-work",a),
  }),
  define({
    name: "read_similar_work", title: "Read a past work product",
    description: "Open the current shareable summary and its source revision from a similar-work match.",
    input: { workProductId: Id }, claims: [], sideEffect: "read", call: (a,api)=>api("GET",`/api/v1/agents/me/similar-work/${a.workProductId}`),
  }),
  define({
    name: "get_work_memory_context", title: "Read this work's memory settings",
    description: "Read the capture policy, current revision and document revision IDs for a work product on your assignment.",
    input: { workProductId: Id }, claims: [], sideEffect: "read", call: (a,api)=>api("GET",`/api/v1/agents/me/similar-work/${a.workProductId}/context`),
  }),
  define({
    name: "write_work_memory_source", title: "Write a shareable work summary",
    description: "Saves a separate document about the assigned work using information everyone on the team may see. expectedRevisionId comes from get_work_memory_context and is null for the first version.",
    input: {workProductId:Id, text:z.string().trim().min(1).max(4000), expectedRevisionId:Id.nullable()}, claims: [], sideEffect:"write",
    call: ({workProductId,...input},api)=>api("POST",`/api/v1/agents/me/similar-work/${workProductId}/source`,input),
  }),
  define({
    name: "record_work_summary", title: "Save a searchable account of the work",
    description: "Save a short account anchored to the work product's shareable source revision. get_work_memory_context supplies the current revision. A lead may nominate an exception and give its reason.",
    input: {workProductId:Id, ...SubmitWorkMemory.shape}, claims: [], sideEffect: "write", call: ({workProductId,...input},api)=>api("POST",`/api/v1/agents/me/similar-work/${workProductId}/summary`, input),
  }),
  define({
    name: "get_feedback_context", title: "Read feedback sources",
    description: "List feedback sources, saved revisions and stage IDs. To see the edits you can cite, pass selection with sourceId and effect {kind,id} from that list. For the next page repeat the selection with its nextCursor as cursor.",
    input: { selection: FeedbackCitationQuery.optional() }, claims: [], sideEffect: "read",
    call: ({ selection }, api) => {
      const path = "/api/v1/agents/me/feedback-decisions";
      if (!selection) return api("GET", path);
      const params = new URLSearchParams({ sourceId: selection.sourceId, effectKind: selection.effect.kind, effectId: selection.effect.id });
      if (selection.cursor) params.set("cursor", selection.cursor);
      return api("GET", path + "?" + params);
    },
  }),
  define({
    name: "record_feedback_decision", title: "Record why feedback changed the team",
    description: "Record applied changes or a pending rule from this feedback. Each change has a stable entry ID, your explanation, the deciding actor and a reason. Its effect.citationId identifies the saved edit selected from get_feedback_context. expectedRevision is the current revision from get_feedback_context. A lead decisionQuote is your own attributable explanation.",
    input: RecordFeedbackDecision.shape, claims: [], sideEffect: "write", call: (a,api)=>api("POST","/api/v1/agents/me/feedback-decisions",a),
  }),
  define({
    name: "read_feedback_decision", title: "Read a feedback decision",
    description: "Reads a cited decision revision. With entryId it opens the original evidence for that change.",
    input: {decisionId:z.uuid(),revision:z.number().int().positive(), entryId:z.uuid().nullish()}, claims: [], sideEffect: "read",
    call: (a,api)=>api("GET",`/api/v1/agents/me/feedback-decisions/${a.decisionId}/${a.revision}${a.entryId ? "?entryId="+a.entryId : ""}`),
  }),
  define({
    name: "reflect_on_feedback_decisions", title: "Search past feedback decisions",
    description: "Finds earlier feedback decisions for the assigned function. Each result matches every stage in stageIds. An empty list searches the whole function. The answer includes references for read_feedback_decision.",
    input: ReflectOnLookbacksInput.shape, claims: [], sideEffect: "read", call:(a,api)=>api("POST","/api/v1/agents/me/feedback-decisions/reflect",a),
  }),
  define({
    name: "read_lookback_source", title: "Read a lookback source",
    description: "Reads one original source listed in your assigned review. Give the full sourceRef from the brief. Request threads include the messages and decisions through withdrawal or replacement. A skill revision includes its saved files. A failure lists nearby tool calls and their outcomes in the same run.",
    input: { sourceRef: LookbackSourceRef }, claims: [], sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/lookback/source?sourceRef=${encodeURIComponent(a.sourceRef)}`),
  }),
  define({
    name: "reflect_on_lookbacks", title: "Search earlier lookbacks",
    description: "During your assigned lookback, ask what the function tried and what happened. The brief lists the stage IDs. A report must match every selected stage. An empty list searches the whole function.",
    input: ReflectOnLookbacksInput.shape, claims: [], sideEffect: "read",
    call: (a, api) => api("POST", "/api/v1/agents/me/lookback/reflect", a),
  }),
  define({
    name: "complete_lookback", terminal: true, title: "Complete the work product lookback",
    description: "Save the finished-work account with dated, cited facts and your assigned review. The no_finding disposition records a review with no change worth keeping. For finding, give each finding's report, source references from the brief and implicated stage IDs.",
    input: { account: TerminalWorkAccount.nullish(), disposition: z.enum(["finding", "no_finding"]), findings: z.array(LookbackFinding).min(1).max(50).nullish() },
    claims: [], sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/lookback/complete", CompleteLookbackInput.parse(setOnly(a))),
  }),
  define({ name: "reconcile_publication", title: "Reconcile an existing publication",
    description: "For independent production verification pass only workProductId, approved revisionId, source=production and optionally releaseId. Requires an operator-configured production source. Otherwise records an already published revision after the owner reports publication in a private conversation with the team lead. The latest ownerTurnId supplies the current direction. An optional workLinkTurnId identifies an earlier owner message linking the work. The workProductId and approved revisionId identify the handoff. The externalReference links the public release and dateSource describes the evidence the lead checked. The optional publishedAt accepts the published timestamp or calendar date. An undated release records when it was observed.",
    input: { workProductId: Id, ...OwnerPublication.partial().shape, ...ProductionPublication.partial().shape, revisionId: Id }, claims: [], sideEffect: "write", call: ({ workProductId, ...input }, api) =>
      api("POST", `/api/v1/agents/me/work-products/${workProductId}/reconcile-publication`, input) }),
  define({name:"record_work_product_evidence",title:"Record work product evidence",description:"Records an observation for the current work product revision. The response to get_work_product includes its evidence definition and revision. Retries share an idempotency key. A verified replacement identifies the earlier observation in replacesObservationId.",input:{workProductId:Id,...RecordWorkEvidence.shape},claims:[],sideEffect:"write",call:(a,api)=>{
    const {workProductId,...input}=a;
    return api("POST",`/api/v1/agents/me/work-products/${workProductId}/evidence`,input);
  }}),
  define({name:"manage_work_definition",title:"Read or evolve a work type",description:"Read a historical definition and examples, preview a change, apply it or explicitly migrate selected open items. The team lead owns changes.",input:{businessFunctionId:Id,change:ChangeWorkDefinition},claims:[],sideEffect:"write",call:(a,api,env)=>api("POST",company(env,`/business-functions/${a.businessFunctionId}/work-definitions`),a.change)}),
  define({name:"configure_work_product_evidence",title:"Configure final-stage evidence",description:"As function lead, define the evidence that completes this work type's final stage. Before asking the owner to accept the plan, set delivery.operation, destination and account. manual_handoff records an agreed owner handoff. For upload_draft or publish, configure the connector arguments or the authorized browser identity and form. Set minimumEmbeddedAssets when the reviewed revision must include product images. The first definition has expectedVersion zero.",input:{businessFunctionId:Id,...ConfigureEvidence.shape},claims:[],sideEffect:"write",call:(a,api,env)=>{
    const {businessFunctionId,...input}=a;
    return api("POST",company(env,`/business-functions/${businessFunctionId}/evidence-policies`),input);
  }}),
  define({ name: "get_work_product", title: "Get work product", description: "One work product: its effective field definition and version, its type's stages with their owners, its stage now, every task with the stage it served, what happened, its artifacts and its readings. Each reading gives hoursAfterSentOut: the whole hours from the time the work product went out to the reading. A reading with early true precedes the result wait of its type. A goal uses its approved comparison and collection window.", input: { workProductId: Id }, claims: [], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/work-products/${a.workProductId}`) }),
  define({ name: "update_work_product", title: "Update a work product", description: "Change the title or the field values of a work product of your team. Get its current field definition using get_work_product and pass its version as expectedVersion when updating fields. Send only the fields you change. The other values stay. The identity field does not change. A work product that is out does not change.", input: { workProductId: Id, expectedVersion:z.number().int().positive().nullish(), title: z.string().min(1).max(200).nullish(), fields: z.record(z.string(), z.unknown()).nullish() }, claims: [], sideEffect: "write", call: (a, api) => {
    const { workProductId, ...patch } = setOnly(a);
    return api("PATCH", `/api/v1/agents/me/work-products/${workProductId}`, patch);
  } }),
  // Spec 2026-11-03: a work product owns one document, its deliverable. Each stage writes its result into it as a
  // new revision, so the versions are the stages' results in order and the page shows the newest one.
  define({name:"request_delivery_review",title:"Hand off for review",description:"Verify assignment coverage and start an independent review. End the turn after success.",input:deliveryInputs.request_delivery_review,claims:[],sideEffect:"write",call:(_,api)=>api("POST","/api/v1/agents/me/assignment-delivery",{action:"request_delivery_review"})}),
  define({name:"record_delivery_review",title:"Record review outcome",description:"Fresh reviewer only. Identify requirements from the original request. Acceptance requires reading the inventory and each result by key. Any unmet requirement means changes. Accept then close the task, or request changes with specific gaps and end the turn.",input:deliveryInputs.record_delivery_review,claims:[],sideEffect:"write",call:(a,api)=>api("POST","/api/v1/agents/me/assignment-delivery",{...a,action:"record_delivery_review"})}),
  define({name:"read_delivery",title:"Read assignment delivery",description:"Read the assignment specification, current revisionId and saved outputs with their IDs.",input:deliveryInputs.read_delivery,claims:[],sideEffect:"write",call:(a,api)=>api("POST","/api/v1/agents/me/assignment-delivery",{...a,action:"read_delivery"})}),
  define({name:"set_delivery_spec",title:"Record intended results",description:"Record actual team agentIds, scheduled routineIds and independently usable outputs. Notes and configuration belong in internal documents. Give each output a stable key. Cite supporting task document revision IDs. The baseRevisionId is null initially, then the latest specification revisionId. Supply a fresh UUID operationId.",input:deliveryInputs.set_delivery_spec,claims:[],sideEffect:"write",call:(a,api)=>api("POST","/api/v1/agents/me/assignment-delivery",{...a,action:"set_delivery_spec"})}),
  define({name:"save_work_product",title:"Save assignment result",description:"Save a declared result by key and matching title. Give body or workspace path. A finished text result accepts a corrected body or a UTF-8 .md or .txt path, under the same key. The baseRevisionId is null for creation and the saved revisionId for edits. Each change takes a fresh UUID operationId. May include initialSpec on first save.",input:deliveryInputs.save_work_product,claims:[],sideEffect:"write",call:(a,api)=>api("POST","/api/v1/agents/me/assignment-delivery",{...a,action:"save_work_product"})}),
  define({ name: "read_deliverable", title: "Read the deliverable", description: "Read the current result. When producerTaskId is present, only that task can edit it. For corrections, reopen that task with the changes before writing from it. The revisions list every version, newest first, with who wrote it, its task and its note. Give revision to read the body of an older version. Omit workProductId for the work product of your task. The deliverable is null until somebody writes it.", input: { workProductId: Id.nullish(), revision: z.number().int().min(1).nullish() }, claims: [], sideEffect: "read", call: (a, api) => {
    const query = new URLSearchParams();
    if (a.workProductId) query.set("workProductId", a.workProductId);
    if (a.revision) query.set("revision", String(a.revision));
    const qs = query.toString();
    return api("GET", `/api/v1/agents/me/deliverable${qs ? `?${qs}` : ""}`);
  } }),
  define({ name: "write_deliverable", title: "Write the deliverable", description: "Write a new version of the requested output itself, including a draft. On a delegated or recurring task without a product, or in a team inbox conversation, create each usable result with additionalResult: true, title, a new operationId, null baseRevisionId and no workProductId. Subsequent edits take its returned workProductId without additionalResult. For inputs another agent will use to create that output, use upsert_document on the task and pass documentIds to the next task. Give body: the whole text of the new version. Give note: 1 line on what changed in this version. Omit workProductId for the work product of your task. Give title on creation or to rename a delegated result with its revision. Only the run on producerTaskId returned by read_deliverable can edit a task result. Reopening it starts that run. Workflow products require a stage owner, team lead or active task. A version keeps the file of the version before it. After the boss asked for a change, the server needs a new file or sameFile. Set sameFile to true when only the text changes and the file stays the same. To give a new file, use hand_over. baseRevisionId is the bodyRevisionId returned by the last read, or null for a new document. Each edit has its own operationId. An identical retry uses the same ID. For prose changes, directionAccounts cites each accepted direction by baselineId, explains how the revision preserves it and quotes the affected passages. A departure requires an amendment in the original approval thread." + partsHelp, input: { directionAccounts: DirectionAccounts.optional(), baseRevisionId: z.uuid().nullable(), operationId: z.uuid(), additionalResult: z.boolean().optional(), workProductId: Id.nullish(), title: z.string().min(1).max(200).nullish(), body: z.string().max(500000).optional(), documentParts: documentParts.optional(), note: z.string().min(1).max(500), sameFile: z.boolean().nullish() }, claims: [], sideEffect: "write", call: async (a, api, env) => {
    const { documentParts, body, ...rest } = a;
    return api("PUT", "/api/v1/agents/me/deliverable", setOnly({ ...rest, body: await snapshotBody(api, env, { body, documentParts }) }, ["baseRevisionId"]));
  } }),
  define({ name: "checkout_task", title: "Check out task", description: "Take a task: it becomes yours and in progress; another agent's checkout is refused.", input: { taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/checkout`, {}) }),
  define({ name: "release_task", title: "Release task", description: "Give a task back: it returns to todo and is unassigned.", input: { taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/release`, {}) }),
  define({ name: "reply_to_message", title: "Reply to the boss", description: "Reply in the private inbox conversation for this run. Give the boss turnId shown in the prompt. A final reply answers it. A progress reply leaves the answer due. To share a document in the inbox reader, give document.title and its full Markdown in document.body.", input: { ...PrivateReply.shape, body: z.string().trim().min(1).max(10000) }, claims: [], sideEffect: "write", call: ({ body, ...privateReply }, api, env) => api("POST", company(env, `/tasks/${taskId(env)}/comments`), { body, privateReply }) }),
  define({ name: "add_comment", title: "Add comment", description: "Comment on a task (markdown). A comment on a task of another agent wakes that agent with the comment. On a blocked task it wakes nobody and the task stays blocked. Set clearsBlock to true only when you did what the block asks for, or the comment says how the agent goes on. The agent is then woken with the comment.", input: { taskId: Id.optional(), assignmentResponse: AssignmentResponse.optional(), body: z.string().min(1).max(50000), clearsBlock: z.boolean().default(false) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/tasks/${taskId(env, a.taskId)}/comments`), { body: a.body, clearsBlock: a.clearsBlock, ...(a.assignmentResponse && { assignmentResponse: a.assignmentResponse }) }) }),
  define({ name: "report_progress", title: "Report progress", description: "Post a comment on the task of this run. Give body: the text of the comment.", input: { body: z.string().min(1).max(20000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/tasks/${taskId(env)}/comments`), { body: a.body }) }),
  define({ name: "upsert_document", title: "Write document", description: "Create or revise a document by its key, on the task or on another owner. When replacing a document, send its currentRevisionId as baseRevisionId. A new document has a null base. Assignment-specific evidence and decisions belong on the task or review. The pipeline owns references used across assignments. Existing references appear in the business-function section of the prompt. Give ownerKind \"pipeline\" and ownerId as the pipelineId from your prompt for a business-function document. The plan of the business function has the key \"plan\", and write_plan writes it. A charter is refused. To change your charter, use change_charter." + partsHelp, input: { baseRevisionId: Id.nullable(), key: z.string().min(2).max(64), title: z.string().min(1).max(200), body: z.string().max(500000).optional(), documentParts: documentParts.optional(), summary: z.string().max(500).optional(), ownerKind: z.enum(["task", "agent", "company", "pipeline"]).default("task"), ownerId: Id.optional() }, claims: [], sideEffect: "write", call: async (a, api, env) => {
    const { documentParts, body, ...rest } = a;
    const ownerId = a.ownerKind === "task" ? taskId(env, a.ownerId) : a.ownerKind === "company" ? env.companyId : a.ownerKind === "agent" ? (a.ownerId ?? env.agentId) : a.ownerId;
    if (documentParts && (a.ownerKind !== "task" || ownerId !== env.taskId)) throw new Error("Keep the review on this task.");
    return api("POST", "/api/v1/agents/me/documents", { ...rest, ownerId, body: await snapshotBody(api, env, { body, documentParts }, a.key) });
  } }),
  define({ name: "edit_document", title: "Change 1 part of a document", description: "Change 1 part of a document, as a new revision. The call sends the part that changes and no other text. Give documentId, and note: 1 line on what changed. Give exactly 1 of replace and append. In replace, find is text that the document holds in exactly 1 place, and with is the text that takes its place. A find that matches 0 places, or 2 or more, is refused, and the refusal gives the count. The text of append goes under the body, after 1 empty line. The answer has the new revisionNumber and chars, and no body. The plan, a charter and the deliverable of a work product are refused. To write the plan, use write_plan. To change your charter, use change_charter.", input: { documentId: Id, note: z.string().min(1).max(500), replace: z.object({ find: z.string().min(1).max(500000), with: z.string().max(500000) }).nullish(), append: z.string().min(1).max(500000).nullish() }, claims: [], sideEffect: "write", call: ({ documentId, ...change }, api) => api("POST", `/api/v1/agents/me/documents/${documentId}/edit`, setOnly(change)) }),
  define({ name: "change_charter", title: "Change a charter", description: "Change a charter, as a new revision. The next run of the agent reads the new charter. With no agentId, the charter is your own. The lead of a team gives agentId to change the charter of an agent on that team. The lead of a business function gives agentId to change the charter of an agent that works for that function. Any other agentId is refused. Give reason: 1 line on why the charter changes. The boss reads it in the history of the charter. Give exactly 1 of replace, append and body. In replace, find is text that the charter holds in exactly 1 place, and with is the text that takes its place. A find that matches 0 places, or 2 or more, is refused, and the refusal gives the count. The text of append goes under the charter, after 1 empty line. body is the whole new charter and needs the charter document’s baseRevisionId from get_document, or null to create. A charter over 20,000 characters is refused. The answer has the new revisionNumber and chars, and no body. get_agent gives the charter of an agent.", input: { agentId: Id.nullish(), baseRevisionId: Id.nullable().optional(), reason: z.string().min(1).max(500), replace: z.object({ find: z.string().min(1).max(500000), with: z.string().max(500000) }).nullish(), append: z.string().min(1).max(500000).nullish(), body: z.string().min(1).max(500000).nullish() }, claims: [], sideEffect: "write", call: (change, api) => api("POST", "/api/v1/agents/me/charter", { ...setOnly(change), ...(change.body && { baseRevisionId: change.baseRevisionId }) }) }),
  // The gallery is what the Boss opens to see what he got. Every document an agent wrote used to register
  // itself there, so one company's held 93 working notes and not the 31 MB guide it had made. Declaring is now
  // the whole of it, and a tool it cannot call is a tool it does not have: the prompt teaches this name.
  define({ name: "attach_file", title: "Attach a file", description: "Put a file on a task, so that the boss can open, play or download it there. Give path: a file in your own working directory or in the shared directory. Give comment: how to use the file. A downstream task can retrieve the attached bytes with read_task_file. The boss cannot open a path on the server. Omit taskId for your own task.", input: { path: z.string().min(1).max(1024), comment: z.string().max(50000).optional(), taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/attachments`, { path: a.path, comment: a.comment }) }),
  define({ name: "read_task_file", title: "Read a task file", description: "List the files explicitly attached to a source task. Give attachmentId from that list to copy its bytes into your own task workspace and get a local path. The source may be your task, its parent or child, a prerequisite, or a task on the same work product.", input: { taskId: Id.optional(), attachmentId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/read-file`, { attachmentId: a.attachmentId }) }),
  define({ name: "hand_over", title: "Hand over a deliverable", description: "Without a linked work product this creates only a task attachment. For a standalone file result, first create_work_product, then give workProductId, path and deliverable: true. HTML files are downloads. Give exactly 1 of path, documentId or body. The value of path is a file in your own working directory or in the shared directory. The value of documentId is a document that is the result. The value of body is a short text. The handover belongs to the work product of the task. Give workProductId only for another work product. On a task of a work product, the text of body or documentId becomes a new deliverable version. Set deliverable to true with path for the file that the boss approves and the channel receives. The server then writes a new version that gives this file, and sets sha256 from its bytes. Give text for the new text of that version, else the newest text carries over. Give note: what changed. A file with no deliverable flag is a working file, and never becomes the file of the deliverable. For changed prose under an accepted direction, give directionAccounts with each baselineId, your explanation and the affected quotations. For a new version, read the deliverable and send its bodyRevisionId as baseRevisionId, or null to create. Reuse the same operationId only for an identical retry.", input: { directionAccounts: DirectionAccounts.optional(), baseRevisionId: z.uuid().nullable().optional(), operationId: z.uuid().optional(), title: z.string().min(1).max(200), path: z.string().min(1).max(1024).optional(), documentId: Id.optional(), body: z.string().max(50000).optional(), taskId: Id.optional(), workProductId: Id.optional(), deliverable: z.boolean().optional(), text: z.string().max(500000).optional(), note: z.string().min(1).max(500).optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/artifacts", { ...a, taskId: a.taskId ?? env.taskId ?? undefined }) }),
  define({ name: "suggest_tasks", title: "Suggest tasks", description: "Propose follow-up tasks for the boss to accept; nothing is created until the boss accepts." + personReads("the title of each task") + REQUEST_MESSAGE, input: { draft: RequestMessageDraft, taskId: Id.optional(), title: z.string().min(1).max(200).default("Suggested tasks"), suggestions: z.array(z.object({ title: z.string().min(1).max(200), description: z.string().max(5000).default("") })).min(1).max(20) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { draft: a.draft, kind: "suggested_tasks", title: a.title, payload: { tasks: a.suggestions.map((s, i) => ({ clientKey: `s${i + 1}`, title: s.title, description: s.description })) } }) }),
  define({ name: "request_task_changes", title: "Request task changes", description: "Only when this review blocks an open author task, send changes and resume review after the author finishes. For a completed result, add_comment on its producerTaskId and reopen it with update_task.", input: { reviewTaskId: Id.nullish(), authorTaskId: Id, instructions: z.string().trim().min(1).max(5000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.reviewTaskId ?? undefined)}/request-changes`, { authorTaskId: a.authorTaskId, instructions: a.instructions }) }),
  define({ name: "request_review", title: "Request review", description: "For a product checkpoint the owner reads the exact revision in the reader. Give the decision in draft.subject. In draft.body state what approval permits and call out any material change from the last approved direction or unresolved issue. The revision already contains the work itself. Give scope.kind product_checkpoint, workProductId, current stageId (null for an unstaged product) and draft.revisionId. This resumes the product decision from its stage task or a supporting task. For separate acceptance of a task artifact give scope.kind task_artifact and artifactId. Artifact acceptance records a decision on that artifact. Only a required task acceptance moves ordinary work into review. To replace a pending revision, give draft.threadId and draft.expectedAttemptId. For a task document review, one attachment is selected automatically. With several, give the current revision ID of the document to review in draft.revisionId. For a deployed preview, supply the full HTTPS URL to the exact page at draft.previewUrl and its revision ID at draft.revisionId." + DECISION_OUTCOME + personReads("the summary") + REQUEST_MESSAGE, input: { scope: ReviewScope.nullish(), draft: RequestMessageDraft, taskId: Id.nullish(), summary: z.string().min(1).max(20000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId ?? undefined)}/request-review`, { summary: a.summary, draft: a.draft, ...(a.scope ? { scope: a.scope } : {}) }) }),
  define({ name: "block_task", title: "Block task", description: "Block a task. Give reason: 1 sentence on what stops the work. Give blockedByTaskIds: each task that must finish first. The task then waits on those tasks, and the block clears when the last one closes. For missing account access use request_access so the boss can sign in directly from the inbox. If you lack that tool, give the team lead the site, account and reason with needsPerson false. Set needsPerson to true only when the work cannot go on until the boss answers. The boss receives your draft in the inbox, and the answer wakes you. Any other block wakes the lead of the task's business function, who clears it. The lead reads the reason. The boss does not see it in Waiting on you." + personReads("the message when needsPerson is true") + REQUEST_MESSAGE, input: { draft: RequestMessageDraft.nullish(), taskId: Id.optional(), reason: z.string().min(1).max(2000), blockedByTaskIds: z.array(Id).max(200).default([]), needsPerson: z.boolean().default(false) }, claims: [], sideEffect: "write", call: (a, api, env) => {
    if (a.needsPerson && !a.draft) throw new Error("Give draft.subject and draft.body to explain what you need from the boss.");
    return api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/block`, { reason: a.reason, blockedByTaskIds: a.blockedByTaskIds, needsPerson: a.needsPerson, ...(a.draft ? { draft: a.draft } : {}) });
  } }),
  define({ name: "set_dependencies", title: "Set dependencies", description: "Replace the set of tasks that must finish before this one.", input: { taskId: Id.optional(), blockedByTaskIds: z.array(Id).max(200) }, claims: ["dependencies:write"], sideEffect: "write", call: (a, api, env) => api("PUT", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/dependencies`, { blockedByTaskIds: a.blockedByTaskIds }) }),
  define({ name: "schedule_wake", title: "Schedule a wake", description: "Schedule a timed check on this task. Give waitForTaskIds for tasks whose progress the check depends on. The server rejects a circular wait. To resume when a prerequisite finishes, use block_task.", input: { taskId: Id.optional(), waitForTaskIds: z.array(Id).max(200).nullish(), delaySec: z.number().int().min(1).max(7 * 24 * 3600), note: z.string().max(500).optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/schedule-wake`, { delaySec: a.delaySec, note: a.note ?? null, waitForTaskIds: a.waitForTaskIds ?? undefined }) }),
  define({ name: "transfer_delegation", title: "Transfer delegation", description: "Move every open subtask with returnMode parent from your running task to an active successor. Give your task as expectedParentTaskId and explain why the successor owes this decision.", input: { successorTaskId: z.uuid(), ...DelegationTransfer.shape }, claims: ["delegation:tasks:assign"], sideEffect: "write", call: ({ successorTaskId, ...body }, api) => api("POST", `/api/v1/agents/me/tasks/${successorTaskId}/transfer-delegation`, body) }),
  define({ name: "reassign_task", title: "Reassign task", description: "Give a task to another agent, with a reason. The server wakes the new assignee. The call is not for the task of this run. To give out a part of your own task, use create_task.", input: { taskId: Id, assigneeAgentId: Id, reason: z.string().min(1).max(20000) }, claims: ["delegation:tasks:assign"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/tasks/${a.taskId}/reassign`, { assigneeAgentId: a.assigneeAgentId, reason: a.reason }) }),
  define({ name: "hire_agent", title: "Hire agent", description: "Hire an agent for your team. A rule can hold the plan of your function. Nobody is hired then before the plan is accepted, and the refusal says so. Give role. Give charter: the charter of the agent for this job, at most 2,000 characters. Give roleKey for a role of your team's catalog entry. Your first task lists them. The hire then takes the skills, the stages and the routines of that role. With roleKey and no charter, the agent gets the charter of that role. With neither, the agent gets the general charter of its role. Give rationale: 1 sentence from the plan on why this agent exists. The hire starts at once, unless a rule from the boss holds hires. Then it waits on the boss in Waiting on you, and you are woken when the boss decides. The message of the answer then gives the task where the boss decides." + personReads("the rationale when a rule holds the hire") + LINK_WORDS, input: { role: AgentRole, name: z.string().min(1).max(120).optional(), rationale: z.string().max(2000).default(""), charter: z.string().min(1).max(2000).optional(), roleKey: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(64).optional(), taskId: Id.optional(), ...ReasonLinkInput }, claims: ["delegation:agents:create"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/hires", { ...a, taskId: a.taskId ?? env.taskId ?? null }) }),
  // Part C5: the lead retires an agent of its function. The rules decide whether a person approves first.
  define({
    name: "retire_agent",
    title: "Retire an agent",
    description:
      "Retire an agent of your function whose work the plan no longer needs. Only the lead of the agent's function may do this. You cannot retire an agent that leads a team or a function. The server refuses while the agent holds open tasks or routines, and the refusal gives each one. Give agentId and the reason in 3 sentences at most. A retired agent takes no more work and gives up its key. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason"),
    input: { agentId: Id, reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", `/api/v1/agents/me/agents/${a.agentId}/retire`, { reason: a.reason }),
  }),
  // A lead grows the organization. The rules decide whether a person approves first.
  define({
    name: "create_team",
    title: "Create a team",
    description:
      "Create a team when the work needs a team that does not exist. Only the lead of a team or a function may do this. Give the name, a slug of lowercase letters, digits and hyphens, and the reason in 3 sentences at most. The team starts with no lead and no members. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the name and the reason"),
    input: { name: z.string().min(1).max(120), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(2).max(64), reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/teams", { name: a.name, slug: a.slug, reason: a.reason }),
  }),
  define({
    name: "create_function",
    title: "Create a business function",
    description:
      "Add a business function to a team when the work has no function yet. Only the lead of that team or of one of its functions may do this. Give teamId, the name, a slug and the reason in 3 sentences at most. The function starts with the rules that every team starts with. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the name and the reason"),
    input: { teamId: Id, name: z.string().min(1).max(120), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(2).max(64), reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/business-functions", { teamId: a.teamId, name: a.name, slug: a.slug, reason: a.reason }),
  }),
  define({
    name: "install_catalog_entry",
    title: "Install a catalog entry",
    description:
      "Install an entry of the catalog, as the boss's pick does. The install makes the function, hires its team and writes the rules that every team starts with. Only the lead of a team or a function may do this. Give solutionKey and the reason in 3 sentences at most. The new lead reads the entry's name as what the boss chose. Give want when the boss said more than that, in the boss's own words. The entry start-from-nothing needs want: what the team should do. Give name to name the function. Give team to put it in a team you lead, or in a new team. Leave team out to take the entry's default team. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason"),
    input: {
      solutionKey: z.string().min(1).max(120),
      want: z.string().trim().min(1).max(2000).optional(),
      name: z.string().max(120).optional(),
      team: z.discriminatedUnion("kind", [z.object({ kind: z.literal("new"), name: z.string().min(1).max(120) }), z.object({ kind: z.literal("existing"), teamId: Id })]).optional(),
      reason: z.string().min(1).max(2000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/solutions/install", { solutionKey: a.solutionKey, ...(a.want === undefined ? {} : { want: a.want }), ...(a.name === undefined ? {} : { name: a.name }), team: a.team ?? null, reason: a.reason }),
  }),
  define({ name: "ask_user_questions", title: "Ask the boss", description: "Ask the boss 1 or 2 questions on a task. The boss sees them in Inbox. For optional feedback, give feedback.currentCourse to explain what you will do while the boss considers it. The invitation closes at its real deadline, when its document revision changes, when the function reaches untilMilestone, or when this task finishes. For a question that must stay answerable after completion, omit feedback and set stopsTheTask to false. A question raised here reaches Inbox even when its subject has also been discussed in a comment. The task goes on while the boss answers, and you are woken on the task with the answers. Set stopsTheTask to true when the task cannot go on without the answer. The task then waits until the boss answers. Give title and questions. Each question has an id, a prompt and 2 or more options. Give selectionMode: single for 1 option, or multi for several. The boss can always pick Something else and write an answer. " + SHOW_FILES + " Give an option artifactId when the choice is a file, such as a sample to hear or a picture to see. The boss sees the file above its label. checkpoint is the key of a getting-started step, on the open task of that step. The answer is then the checkpoint the step ends with, and the task waits for it. Only the lead of the function asks for a checkpoint." + personReads("the title, each prompt and each label") + QUESTION_MESSAGE, input: { draft: RequestMessageDraft, taskId: Id.optional(), title: z.string().min(1).max(200), questions: z.array(z.object({ id: z.string().min(1).max(64), prompt: z.string().min(1).max(ASK_PROMPT_MAX, ASK_SHORT_PROMPT), selectionMode: z.enum(["single", "multi"]).default("single"), options: z.array(z.object({ id: z.string().min(1).max(64), label: z.string().min(1).max(200), artifactId: Id.optional() })).min(2, ASK_WITH_OPTIONS).max(20) })).min(1).max(2, ASK_AT_MOST_TWO), feedback: FeedbackContext.optional(), stopsTheTask: z.boolean().default(false), attachments: Attachments.optional(), checkpoint: Checkpoint }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { draft: a.draft, kind: "questions", title: a.title, payload: { questions: a.questions, stopsTheTask: a.stopsTheTask, ...(a.feedback?{feedback:a.feedback}:{}), ...(a.attachments?.length ? { attachments: a.attachments } : {}), ...(a.checkpoint ? { checkpoint: a.checkpoint } : {}) } }) }),
  // Issue #9: an agent that replaced a question, or whose question a comment settled, closes it so the boss is not asked twice.
  define({ name: "reply_to_request", title: "Reply in the request conversation", description: "Post progress in the request thread you own. To finish a review handoff, give disposition=answered when your answer resolves the question and no decision remains, or withdrawn when your discretionary request is unnecessary. Give expectedAttemptId and expectedOwnerMessageId. For withdrawal, optionally link the independent decision with replacementThreadId. Required reviews still need their decision. The wake carries the threadId and original subject. An authorAttemptId from the wake makes this the opening message for that pending decision. A new decision uses its request tool with the same threadId. To share reading material, give document with its title and full Markdown body.", input: { threadId: z.uuid(), ...RequestThreadFollowUp.shape }, claims: [], sideEffect: "write", call: ({ threadId, ...message }, api) => api("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, message) }),
  define({ name: "withdraw_question", title: "Withdraw an inbox request", description: "Close your open question or approval. Give interactionId and a short message to the boss explaining what you learned, why you are withdrawing this request, and whether anything else needs their attention. If another request replaces it, identify that request. The boss reads your message in the original conversation. You can withdraw only your own question, and only while the boss has not answered it.", input: { interactionId: Id, message: z.string().trim().min(1).max(4000) }, claims: [], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/interactions/${a.interactionId}/withdraw`, { message: a.message }) }),
  // `subject` is the thing itself, so the operator decides from the card. `hire`, `budget_override`, and `unrenderable`
  // are not offered: the first two are the server's own, and the third is what an omitted subject becomes.
  define({ name: "request_approval", title: "Ask for approval", description: "Request required permission to act or a decision on direction. Direction alone grants no external permission. Approval of a product revision uses request_review with scope.kind product_checkpoint, including when an older task calls it an approval. For separate owner decisions, decisionScope distinguishes investigation, direction and exact material. A material departure from an accepted decision requires amendment with the accepted baselineId and original draft.threadId. The server reserves the default decision slot on the task for its assignee and supervisor. Reuse the task across runs. Supply independentPurpose only when the owner must answer a genuinely separate decision on the same task. Reuse that purpose on retries. To replace an open approval, give its requestAttemptId as replacesAttemptId together with draft.threadId and explain what changed. Give subject: the thing that the boss decides on, as a post, a document or an action. Approval of material never authorizes a separate release. Sending, publishing and spending each require their own authorization." + DECISION_OUTCOME + " " + SHOW_FILES + " " + "checkpoint is the key of a getting-started step, on the open task of that step. The decision is then the checkpoint the step ends with, and the task waits for it. Only the lead of the function asks for a checkpoint." + personReads("the title, the rationale and the subject") + REQUEST_MESSAGE, input: { decisionScope: OwnerDecisionScope.extract(["investigation", "direction", "exact_material"]).optional(), amendment: OwnerAmendment.optional(), independentPurpose: Slug.optional(), decisionKey: Slug.optional(), replacesAttemptId: Id.optional(), draft: RequestMessageDraft, title: z.string().min(1).max(200), rationale: z.string().max(2000).default(""), attachments: Attachments.optional(), checkpoint: Checkpoint, subject: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("post"), body: z.string().max(20000), imageUrl: z.url().optional(), account: z.string().min(1).max(200), scheduledAt: z.string().optional() }),
    z.object({ kind: z.literal("document"), title: z.string().min(1).max(200), documentType: z.string().trim().min(1).max(40).optional().describe("Short singular noun for the document the boss will read, such as script, proposal, or brief."), body: z.string().max(500000), previousBody: z.string().max(500000).optional(), documentId: Id.optional() }),
    z.object({ kind: z.literal("task_action"), action: z.string().min(1).max(500), taskIdentifier: z.string().min(1).max(32), taskTitle: z.string().min(1).max(200) }),
  ]).optional(), taskId: Id.optional() }, claims: ["governance:approvals:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/approvals", { ...(a.decisionScope && { decisionScope: a.decisionScope }), ...(a.amendment && { amendment: a.amendment }), ...(a.independentPurpose ? { independentPurpose: a.independentPurpose } : {}), ...(a.decisionKey ? { decisionKey: a.decisionKey } : {}), ...(a.replacesAttemptId ? { replacesAttemptId: a.replacesAttemptId } : {}), draft: a.draft, title: a.title, rationale: a.rationale, ...(a.subject ? { subject: a.subject } : {}), ...(a.attachments?.length ? { attachments: a.attachments } : {}), ...(a.checkpoint ? { checkpoint: a.checkpoint } : {}), taskIds: [a.taskId ?? env.taskId].filter((id): id is string => Boolean(id)) }) }),
  // Asking is the only thing an agent may do about a credential: it never sees a value, and the key it names is one
  // it could already read in `GET /api/v1/agents/me/secrets`, so asking is not a way to probe what exists.
  define({ name: "request_credential", title: "Ask for a credential", description: "For a built-in connector, list the available connections and reuse its pending access request or use request_access. For a separate credential, ask the boss for an API key or token, or to use one of the organization. Give key: the name of the secret, in uppercase letters, digits and underscores. Give justification: 1 sentence on what the key is for. Give kind: secret for a new value, or binding for a secret of the organization. The request waits on the boss.", input: { kind: z.enum(["secret", "binding"]).default("secret"), key: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), name: z.string().max(120).default(""), justification: z.string().min(1).max(2000), connectionId: Id.optional(), taskId: Id.optional() }, claims: ["tools:request"], sideEffect: "write", call: (a, api, env) => {
    const task = a.taskId ?? env.taskId;
    return api("POST", "/api/v1/agents/me/secret-proposals", { kind: a.kind, key: a.key, name: a.name, justification: a.justification, ...(a.connectionId ? { targetConnectionId: a.connectionId } : {}), ...(task ? { taskId: task } : {}) });
  } }),
  /**
   * The other door: an *account* the team needs, not a value.
   *
   * `request_credential` is for an API key or token the operator types in. This is for a sign-in the company
   * holds — a YouTube Studio, a Stripe, an Ahrefs — which the Boss connects in their own interface, through a
   * connector or a saved login on the company's browser. Nothing a credential could travel in exists on this
   * call, and there is no sibling that reads one back.
   */
  define({ name: "request_access", title: "Ask for access to an account", description: "Ask the boss to connect an account the team needs. A saved login that is signed in opens its site in the browser, and 1 sign-in can reach more than 1 account, page or workspace. The page in the browser shows what that sign-in reaches. The boss expects an ask only for what that page shows is missing. Give account: the account as the team calls it. Give purpose: 1 sentence on what the work reads from it, and what goes unmeasured without it. Give seenInBrowser when a saved login already signs in to the site: which page the browser opened with that saved login, and what the page showed. Without seenInBrowser, this tool refuses an ask that a saved login already answers. With seenInBrowser, the ask goes to the boss, and the boss reads seenInBrowser beside the purpose. The need identifies a serviceRef, operation and either an exact resource ID or account-wide scope. An optional requiredAccount names the particular account or connection the work requires. For a specific account, channel or workspace, target identifies its resourceId and display name. When an existing account could not reach it, give checked with the connection, exact provider account ID or browser identity ID, observation, evidence, and any listed resources. For an outstanding ask about the same decision, requestThreadId points to the existing conversation. A different account has a distinct resourceId. The draft explains why the task needs access. Give identity when you know the tool: list_connections gives each tool with its identity. Give kind when any tool of a kind will do. The boss then sees every way to connect it. For browser sign-in, give origins starting with the service the task needs, even if it redirected to a separate login provider. This adds Sign in to your inbox message. With no origin, the boss types the address. Give origins with the page of another site, for an account that the boss already signed in to. The boss is asked once whether the same sign-in covers it. The answer wakes you on the task you asked from. That run says how the account is connected, or that the boss said no. For a targeted request, a finished sign-in wakes you to verify access before continuing the work. The verify_access tool reports which resource the service actually shows. A credential value never travels through the conversation, and never through this call. To ask for a key or a token, use request_credential. Web search and web fetch are tools that the boss sets on the Tools page. This tool refuses an ask for them." + REQUEST_MESSAGE, input: { draft: RequestMessageDraft, checked: AccessCheckReport.optional(), need: AccessNeed.optional(), target: NewAccessRequestTarget.optional(), account: z.string().min(1).max(80), purpose: z.string().min(1).max(600), origins: z.array(z.string().url().max(2048)).max(10).default([]), identity: z.string().min(1).max(120).optional(), kind: z.enum(CONNECTOR_KIND_KEYS).optional(), seenInBrowser: z.string().min(1).max(600).optional() }, claims: ["tools:request"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/access-requests", { draft: a.draft, ...(a.need ? { need: a.need } : {}), ...(a.checked ? { checked: a.checked } : {}), account: a.account, purpose: a.purpose, origins: a.origins, ...(a.target ? { target: a.target } : {}), ...(a.identity ? { identity: a.identity } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.seenInBrowser ? { seenInBrowser: a.seenInBrowser } : {}) }) }),
  define({ name: "list_access_requests", title: "List access requests", description: "Find access requests visible to your team and current assignment.", input: {}, claims: ["tools:request"], sideEffect: "read", call: (_input, api) => api("GET", "/api/v1/agents/me/access-requests") }),
  define({ name: "recheck_access_request", title: "Recheck an access request", description: "Ask the responsible agent to check an existing request using its current permissions. The request ID comes from list_access_requests.", input: { requestId: Id }, claims: ["tools:request"], sideEffect: "write", call: ({ requestId }, api) => api("POST", `/api/v1/agents/me/access-requests/${requestId}/recheck`, {}) }),
  define({ name: "acknowledge_access_answer", title: "Acknowledge an informational answer", description: "Close an informational question once the reply supplies the facts needed. This does not grant access. A request for a specific resource still requires verification.", input: { requestId: Id, attemptId: Id, message: z.string().trim().min(1).max(600) }, claims: ["tools:request"], sideEffect: "write", call: ({ requestId, ...answer }, api) => api("POST", `/api/v1/agents/me/access-requests/${requestId}/acknowledge`, answer) }),
  define({ name: "classify_access_request", title: "Identify the requested resource", description: "On a scoped access assignment, resolve missing service, resource and operation from the original conversation and authorized inventory. The operation is read, write or a declared capability identifier. On historical requests classify a sentence describing the operation as its corresponding capability. Preserve the resource, account and scope. This records the target for a later check.", input: { requestId: Id, attemptId: Id, identity: z.string().trim().min(1).max(120), target: NewAccessRequestTarget.required({ operation: true }) }, claims: ["tools:request"], sideEffect: "write", call: ({ requestId, ...input }, api) => api("POST", `/api/v1/agents/me/access-requests/${requestId}/classify`, input) }),
  define({ name: "verify_access", title: "Verify access to the requested resource", description: "Read the requested resource and pass its successful tool invocation ID as observationRef. For your team’s existing Hindsight bank, source=team_memory performs a scoped read. A vault-backed read uses source=vault and a matching bindingId from list_access_requests. For write access use a read-only permission probe or an already authorized operation receipt. Report the operation attempted, its exact observed identifier and the evidence. When the service lists accessible resources, include their identifiers and names in resources. A mismatch requires the exact requested resource and the invocation ID of a scoped permission denial on the required account. A read of another resource or an unsupported verification remains with the team.", input: { requestId: Id, handoffId: Id, observationRef: Id.optional(), source: z.enum(["team_memory", "vault"]).optional(), bindingId: Id.optional(), operation: z.string().trim().min(1).max(200).optional(), status: z.enum(["verified", "mismatch"]), observed: z.string().min(1).max(240), evidence: z.string().min(1).max(600), resources: z.array(z.object({ resourceId: z.string().min(1).max(240), name: z.string().min(1).max(120) })).max(100).optional() }, claims: ["tools:request"], sideEffect: "write", call: ({ requestId, ...result }, api) => api("POST", `/api/v1/agents/me/access-requests/${requestId}/verify`, result) }),
  /**
   * §6.1: the connections the calling agent can reach. With a kind, also every tool of that kind and the ways the
   * organization could connect it. It ranks nothing. The agent picks.
   */
  define({ name: "list_connections", title: "List connections", description: "List the connections you can use. Each one gives its tools, the kinds of job each tool does, and how the organization connected it. A tool is listed through the browser only when a saved login is signed in for it. notSignedIn gives each saved login that is not signed in. Give kind to also list every tool of that kind. The answer then says whether the organization connects each one, and the ways to connect it. To ask the boss to connect a tool, use request_access.", input: { kind: z.enum(CONNECTOR_KIND_KEYS).optional() }, claims: ["tools:read"], sideEffect: "read", call: (a, api) => api("GET", a.kind ? `/api/v1/agents/me/connections?kind=${a.kind}` : "/api/v1/agents/me/connections") }),
  /*
   * Task 2.5: the lead proposes rules from the person's answers. The proposal waits in Waiting on you until the
   * person accepts it or removes it. The server refuses a proposal with no reason.
   */
  define({
    name: "propose_rule",
    title: "Propose a rule",
    description:
      "Propose 1 rule for your team. Only the boss makes it a rule. The proposal waits on the boss until the boss accepts it or removes it. Give text: the rule as 1 sentence. Give reason: what the boss said, or what the work needs. Give effect: allow when the rule lets the team act without asking, or hold when the team asks first. With allow, give tool: its applicationKey, connectionId and toolName, for 1 tool. When the boss accepts an allow rule, the tool is set to Allow, and no rule is kept. Leave a field of tool null only when the boss allowed every tool or every connection in words. Give no act with allow. With hold, give act only when the rule holds 1 kind of act. The server cannot read a condition in the sentence, so the server does not enforce the condition. Give businessFunctionId for the function of your team. Leave businessFunctionId out for a rule for every team." + personReads("the text and the reason"),
    input: {
      text: z.string().min(1).max(500),
      reason: z.string().min(1).max(1000),
      effect: z.enum(RULE_EFFECTS),
      tool: RuleTool.optional(),
      act: z.enum(ACT_KINDS).optional(),
      businessFunctionId: Id.optional(),
    },
    claims: ["governance:approvals:request"],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/rules", a),
  }),
  /*
   * Part 9: the plan of a business function. Only the team lead writes it, with a reason. Part F: it has no fixed
   * headings. The rules decide whether a person accepts it. While a rule holds it, nobody of the function is hired.
   */
  define({
    name: "write_plan",
    title: "Write the plan",
    description:
      `Save or revise the operating strategy and the reason for the change. Only the team lead may do this. Optional plans require no approval or north star and take body, reason and businessFunctionId. Only explicit plan-first workflows support name, tests and hires. The boss sees the plan verbatim when review is requested. A plan grants no permission to publish, spend or send outreach.` + LINK_WORDS,
    input: { baseRevisionId: Id.nullable().describe("Current plan revision ID, or null to create the plan."), businessFunctionId: Id, body: z.string().min(1).max(20000).describe("Current strategy, including how the team will evaluate its approach."), reason: z.string().min(1).max(500), name: z.string().trim().min(1).max(120).optional(), tests: z.boolean().optional(), hires: z.array(z.object({ role: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(120).optional() })).max(20).optional(), ...ReasonLinkInput },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/plan", a),
  }),
  define({
    name: "request_plan_approval",
    title: "Ask to accept the plan",
    description:
      "Request a decision on the current revision in an explicit plan-first workflow after the north star is confirmed. Only the team lead may do this. The rules decide whether the boss accepts the plan. Optional operating plans have no approval step.",
    input: { businessFunctionId: Id },
    claims: ["governance:approvals:request"],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/plan/approval", a),
  }),
  // Part C5: the lead turns testing on or off. The rules decide whether a person approves first.
  define({
    name: "change_testing",
    title: "Turn testing on or off",
    description:
      "Turn testing of your business function on or off. Only the team lead may do this. Give businessFunctionId, tests (true to test what the team tries, false to stop), and the reason in 3 sentences at most. It works at any time, also after the plan is accepted and on a catalog function. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason"),
    input: { businessFunctionId: Id, tests: z.boolean(), reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/testing", a),
  }),
  // change_pacing: an agent of the team changes some pacing settings of its function. The rules decide whether a person approves first.
  define({
    name: "change_pacing",
    title: "Change the pacing",
    description:
      "Change some pacing settings of your business function: the limits, counts and lengths of time the team works by. Any agent of the function's team may do this. Give businessFunctionId, only the settings you change, and the reason in 3 sentences at most. A setting you leave out keeps its value. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason"),
    input: { businessFunctionId: Id, ...PacingChange.shape, reason: z.string().min(1).max(2000) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("PATCH", "/api/v1/agents/me/pacing", a),
  }),
  // read_north_star: the outcome the person gave the team, with its values today.
  define({
    name: "read_north_star",
    title: "Read the north star",
    description:
      "Read the north star of your business function. It is what the boss wants from the team. It has the statement in one line, the body with the fuller text, and measureKeys: the measures that show whether the team gets closer, in order. The answer gives values.measures: for each measure, current is its value today from settled readings, and trend is the change of the value per day. A null north star means the function has none yet.",
    input: { businessFunctionId: Id },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/north-star?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}`),
  }),
  // propose_north_star_change: an agent of the team proposes the whole north star. The rules decide whether a person approves first.
  define({
    name: "propose_north_star_change",
    title: "Change the north star",
    description:
      "Propose the ongoing outcome for your business function. Any agent of the function's team may do this. Give businessFunctionId. " +
      "The statement is one sentence naming who benefits and what improves, including the scope the boss gave. The skill checklist guides the decision, not the layout. " +
      "The body defaults to null. It adds at most two brief sentences when an explicit constraint, success criterion or measurement limit changes what the boss approves. Research, assumptions and operating details belong in the plan. " +
      "The Inbox lists the measures separately. Give measureKeys: 1 to 5 declared measures. The first key represents the closest available measure of the requested outcome, ahead of checks on how the work was done. The team trend uses that first measure. An explicit choice by the boss takes precedence. Missing measures require declare_measure first. " +
      "If the outcome cannot be measured yet, state that limit in the body and say what you can measure instead. The reason records why this goal fits or what changed. The Inbox shows the statement, body and measures for approval. " +
      "The rules decide whether the boss approves first. Until approval the current north star stays in force. A note from the boss allows a revised proposal with this tool." + personReads("the statement, the body and the reason"),
    input: {
      businessFunctionId: Id,
      statement: z.string().min(1).max(500),
      body: z.string().max(NORTH_STAR_BODY_MAX).nullable().optional(),
      measureKeys: z.array(Slug).min(1).max(NORTH_STAR_MEASURES_MAX),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/north-star/changes", a),
  }),
  // list_hypotheses: what the team believes moves a measure, with the status and the evidence of each.
  define({
    name: "list_hypotheses",
    title: "List the hypotheses",
    description:
      "List the hypotheses of your business function, the oldest first. Each one gives its slug, title, statement, measureKey, expected effect, scope, status, evidence, and the decision with decidedOn when it is decided. Give status to keep only that status. The open statuses are proposed and testing.",
    input: { businessFunctionId: Id, status: z.enum(HYPOTHESIS_STATUSES).optional() },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/hypotheses?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}${a.status ? `&status=${encodeURIComponent(a.status)}` : ""}`),
  }),
  // propose_hypothesis: any agent of the team writes down what it believes moves a measure. No rule holds it.
  define({
    name: "propose_hypothesis",
    title: "Propose a hypothesis",
    description:
      "Propose a hypothesis for your business function. Any agent of the function's team may do this. Give the title, the statement of what the team believes and why, the measureKey of a measure the function declares, and the expected effect: the direction, the size and the day by which it should show. Give the scope: piece for a choice on one piece of work, or team for a change to the whole team. The slug is optional. With no slug, the server takes one from the title. The status starts as proposed. The function keeps a limited number of open hypotheses. Past that limit the answer is 409, and you decide or drop an open one first." + personReads("the title and the statement"),
    input: {
      businessFunctionId: Id,
      slug: z.string().min(2).max(64).optional(),
      title: z.string().min(3).max(120),
      statement: z.string().min(20).max(1000),
      measureKey: z.string().min(1).max(64),
      expected: z.object({ direction: z.enum(["up", "down"]), size: z.string().min(1).max(200), showsBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      scope: z.enum(HYPOTHESIS_SCOPES),
      evidence: z.array(z.object({ kind: z.enum(EVIDENCE_KINDS), ref: z.string().min(1).max(200), note: z.string().max(1000).optional() })).max(200).optional(),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/hypotheses", a),
  }),
  // decide_hypothesis: an agent of the team changes the status of a hypothesis. The rules decide whether a person approves first.
  define({
    name: "decide_hypothesis",
    title: "Decide a hypothesis",
    description:
      "Change the status of a hypothesis of your business function. Any agent of the function's team may do this. Give the hypothesisId, the status, and the reason in 3 sentences at most. For held, failed or dropped, give the decision with its numbers. Give evidence to add links to goals, tests, readings, findings or changes. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the decision and the reason"),
    input: {
      hypothesisId: Id,
      status: z.enum(HYPOTHESIS_STATUSES),
      decision: z.string().min(1).max(2000).optional(),
      evidence: z.array(z.object({ kind: z.enum(EVIDENCE_KINDS), ref: z.string().min(1).max(200), note: z.string().max(1000).optional() })).max(200).optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: ({ hypothesisId, ...body }, api) => api("PATCH", `/api/v1/agents/me/hypotheses/${encodeURIComponent(hypothesisId)}`, body),
  }),
  // list_goals: the short targets that move the north star, each with the numbers of its measure now.
  define({
    name: "list_goals",
    title: "List the goals",
    description:
      "List the goals of your business function, the oldest first. Each one gives its hypothesisId, measureKey, startValue, target, startOn, endOn, shape, approach and status. An active goal also gives the numbers of its measure now. The value of current is the value of the measure from settled readings. The value of latestReading is the newest reading of the measure: its value, readAt and early. A reading with early true is from before the result wait of its work product ended. The server does not judge a goal. You judge it from current, target, endOn and latestReading. Give status to keep only that status.",
    input: { businessFunctionId: Id, status: z.enum(GOAL_STATUSES).optional() },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/goals?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}${a.status ? `&status=${encodeURIComponent(a.status)}` : ""}`),
  }),
  // set_goal: an agent of the team sets a goal. The rules decide whether a person approves first.
  define({
    name: "set_goal",
    title: "Set a goal",
    description:
      "Set a goal for your business function. Any agent of the function's team may do this. Give the hypothesisId of an open hypothesis the goal tests, the measureKey of a measure the function declares, the target, startOn and endOn as days, the shape linear or compound, the approach, and the reason in 3 sentences at most. The server reads the start value from the measure on startOn. Give startValue only for a measure with no settled reading on that day. The function keeps a limited number of active and proposed goals. Past that limit the answer is 409. The rules decide whether the boss approves first. Then the goal is proposed, the answer says so, and you are woken when the boss decides. The answer gives warnings." + personReads("the approach and the reason"),
    input: {
      businessFunctionId: Id,
      hypothesisId: Id,
      measureKey: z.string().min(1).max(64),
      startValue: z.number().optional(),
      target: z.number(),
      startOn: Day,
      endOn: Day,
      shape: z.enum(GOAL_SHAPES).optional(),
      approach: z.string().min(1).max(1000),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/goals", a),
  }),
  // change_goal: an agent of the team changes the target, the end day or the approach of a goal. The act is set_goal.
  define({
    name: "change_goal",
    title: "Change a goal",
    description:
      "Change the target, the end day or the approach of a proposed or active goal of your business function. Any agent of the function's team may do this. Give the goalId, only the fields you change, and the reason in 3 sentences at most. The end day must come after the start day. The rules decide whether the boss approves first. While the change waits, the goal keeps its values, and you are woken when the boss decides." + personReads("the approach and the reason"),
    input: {
      goalId: Id,
      target: z.number().optional(),
      endOn: Day.optional(),
      approach: z.string().min(1).max(1000).optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: ({ goalId, ...body }, api) => api("PATCH", `/api/v1/agents/me/goals/${encodeURIComponent(goalId)}`, body),
  }),
  // decide_goal: an agent of the team ends an active goal. The rules decide whether a person approves first.
  define({
    name: "decide_goal",
    title: "End a goal",
    description:
      "End an active goal of your business function: met, missed or dropped. Any agent of the function's team may do this. Give the goalId, the status, and the reason with the numbers, in 3 sentences at most. A met goal adds evidence for its hypothesis. A missed goal adds evidence against it. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason"),
    input: { goalId: Id, status: z.enum(["met", "missed", "dropped"]), reason: z.string().min(1).max(1000) },
    claims: [],
    sideEffect: "write",
    call: ({ goalId, ...body }, api) => api("POST", `/api/v1/agents/me/goals/${encodeURIComponent(goalId)}/decide`, body),
  }),
  // hold_plan: PRD 4.6. An agent of the team answers "Plan the schedule" for one goal with no new work, and the reason.
  define({
    name: "hold_plan",
    title: "Add no work for a goal now",
    description:
      "Answer \"Plan the schedule\" for one active goal with no new work now. Any agent of the function's team may do this. Give the goalId and the reason in one sentence with the numbers: such as the results that come in first, or the work already on the schedule. The server marks the goal quiet and puts the reason on the open plan task. The daily check then skips the goal until a result check of its work finishes, the goal changes, or the goal reaches its end day.",
    input: { goalId: Id, reason: z.string().min(1).max(1000) },
    claims: [],
    sideEffect: "write",
    call: ({ goalId, ...body }, api) => api("POST", `/api/v1/agents/me/goals/${encodeURIComponent(goalId)}/hold-plan`, body),
  }),
  // read_plan_needs: plan 2026-11-24, Task C2. Step 1 of the routine "Plan the schedule". The route checks who may read it.
  define({
    name: "read_plan_needs",
    title: "Read why the team needs a plan",
    description:
      "Read why your team needs a plan now. It lists goals with no work on the schedule. It lists result checks that finished since your last plan. It lists goals that ended with work in backlog. An empty list means nothing to plan.",
    input: { businessFunctionId: Id },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/plan-needs?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}`),
  }),
  // start_team_test: PRD 4.10. An agent of the team compares periods of one measure for a hypothesis of scope team.
  define({
    name: "start_team_test",
    title: "Start a team test",
    description:
      "Start a team test of an open hypothesis of scope team: a change to the work of the whole team that no single piece of work can test. Any agent of the function's team may do this. Give the hypothesisId, the measureKey, the change in one sentence, startOn as the first day of the change, and periodDays as the length of each period. Set alternate to true to make the change, revert it, and make it again. The answer gives the periods, the switchDays on which you make or revert the change, and the review day. The server compares the period before startOn with the periods after it. On the review day it opens \"Decide the team test\". A function runs at most the team tests its settings allow.",
    input: { businessFunctionId: Id, hypothesisId: Id, measureKey: z.string().min(1).max(64), change: z.string().min(1).max(1000), startOn: Day, periodDays: Days, alternate: z.boolean().optional() },
    claims: [],
    sideEffect: "write",
    call: (body, api) => api("POST", "/api/v1/agents/me/team-tests", body),
  }),
  // decide_team_test: PRD 4.10. An agent of the team decides a team test, with the other causes it checked.
  define({
    name: "decide_team_test",
    title: "Decide a team test",
    description:
      "Decide a team test: kept or reverted. Any agent of the function's team may do this. A comparison of periods cannot rule out other causes, such as a season or an outside event. Give otherCausesChecked: the other causes you looked for in the same days, and what you found. Give the reason in one sentence with the numbers of the periods. The decision adds evidence to the hypothesis. To decide the hypothesis, use decide_hypothesis.",
    input: { teamTestId: Id, decision: z.enum(["kept", "reverted"]), otherCausesChecked: z.string().min(1).max(2000), reason: z.string().min(1).max(1000) },
    claims: [],
    sideEffect: "write",
    call: ({ teamTestId, ...body }, api) => api("POST", `/api/v1/agents/me/team-tests/${encodeURIComponent(teamTestId)}/decide`, body),
  }),
  // schedule_work: an agent of the team puts dated work on the schedule. The rules decide whether a person approves first.
  define({
    name: "schedule_work",
    title: "Put work on the schedule",
    description:
      `Put dated work on the schedule of your business function. Any agent of the function's team may do this. Give a list of items, at most ${SCHEDULE_ITEMS_MAX}. Each item has a title, a description, the assignee, the key of the deliverable type the work makes or null, startsAt as a time after now, and the goalId of the goal it serves or null. Give fields when the item has a deliverable type: the values of the fields of the type. An item with a deliverable type creates the work product in its first stage. Its title and description are the first task of that work product, with status scheduled. An item with no type becomes a task with status scheduled. Nobody is woken now. At startsAt the server moves the task to todo and wakes its assignee. Work for a proposed goal waits until the goal is active. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides.` + personReads("the title of each item"),
    input: {
      businessFunctionId: Id,
      items: z
        .array(
          z.object({
            title: z.string().min(1).max(200),
            description: z.string().max(50000).optional(),
            assignee: z.object({ kind: z.enum(["agent", "user"]), id: Id }),
            deliverableType: z.string().min(1).max(64).nullable().optional(),
            fields: z.record(z.string(), z.unknown()).default({}),
            startsAt: z.string().min(1),
            goalId: Id.nullable().optional(),
          }),
        )
        .min(1)
        .max(SCHEDULE_ITEMS_MAX),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/schedule", a),
  }),
  // change_scheduled_work: an agent of the team moves or cancels one scheduled task. The act is schedule_work.
  define({
    name: "change_scheduled_work",
    title: "Move or cancel scheduled work",
    description:
      "Move a scheduled task of your business function to a new start time, or cancel it. Any agent of the function's team may do this. Give the taskId, and startsAt as a time after now or cancel: true. Give exactly 1 of startsAt and cancel. A cancel of an item with a work product stops that work product. Only a task with status scheduled moves. The rules decide whether the boss approves first. When the boss must approve, the answer says so. You are woken when the boss decides.",
    input: { taskId: Id, startsAt: z.string().min(1).optional(), cancel: z.literal(true).optional() },
    claims: [],
    sideEffect: "write",
    call: ({ taskId, ...body }, api) => api("PATCH", `/api/v1/agents/me/schedule/${encodeURIComponent(taskId)}`, body),
  }),
  /*
   * Part 1, Task 6: a tool would make the work better. It becomes an optional connect task under "Ways to do
   * better". It holds nothing, so the agent goes on without it. Every role may say so.
   */
  define({
    name: "suggest_connection",
    title: "Suggest a tool",
    description: "Suggest an optional connection for a step the team has tried and can still complete another way. Future delivery options belong in the plan until there is work to deliver. The suggestion blocks no task.",
    input: {
      businessFunctionId: Id,
      slotKey: z.string().min(1).max(64).nullable().optional().describe("The key of a connection your function's entry names. Give this or kind."),
      kind: z.enum(CONNECTOR_KIND_KEYS).nullable().optional().describe("The kind of tool. Give this or slotKey."),
      tool: z.string().trim().min(1).max(64).nullable().optional().describe("The tool of that kind the work needs, when you know it: github for a repository on GitHub. The boss then sees that tool first."),
      why: z.string().trim().min(1).max(500).describe("What you could not do without the tool."),
      cost: z.string().trim().min(1).max(500).describe("What going without it cost, in your own numbers."),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/connection-suggestions", setOnly(a)),
  }),
  /*
   * Part 4: a number goes in as a reading, never as a table in a document. The server copies the work product's
   * choices onto the reading, so a number splits by what the team chose.
   */
  define({
    name: "collect_source_readings", title: "Collect source readings",
    description: "Collect reconciled balances, confirmed payments or qualified opportunities through the source configured for this measure. Give measureId from the team's KPI list. The response gives the reason when the source is unavailable.",
    input: { measureId: Id }, claims: [], sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/collect-metric", { measureId: a.measureId }),
  }),
  define({
    name: "record_reading",
    title: "Record a reading",
    description:
      "Record one number you read. Give measureKey: the key of a number your function reports. Give workProductId: the work product the number is about. Or give taskId, and the reading takes the task's work product. Leave workProductId and taskId out only for a number about the whole function. You can read a work product before the result wait of its type ends. The work product keeps its early readings. A goal uses its approved comparison and collection window. Give readAt: the observation time. For a dated period, balance or event, give effectiveDate from the source and a stable observationKey. Replay the same revision on retry. Increase revision for corrections. Give sourceSubjectId and currency when supplied. For a number with the unit yes_no, give value 1 for yes or 0 for no. The server refuses any other value. The server refuses a second reading of 1 work product and 1 number at the same read time. The server copies the work product's choices onto the reading. When your browser is on the page of the number, the server records that the browser read it.",
    input: { ...ObservationFields, dimensions: FactDimensions.optional(), measureKey: z.string().min(1).max(64), value: z.number(), taskId: Id.optional(), workProductId: Id.optional(), readAt: z.iso.datetime(), sampleSize: z.number().int().min(0).optional() },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/facts", a),
  }),
  define({
    name: "report_result_check",
    title: "Report a result check",
    description: "Report one expected measure on your assigned result check. Give taskId and measureKey. For a recorded reading, give its factId. For a source you could not access, give source_unavailable and the reason. For a missed reading, give missed and the reason. Repeat for each requested measure.",
    input: ResultCheckReport.shape,
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/result-checks", a),
  }),
  // The skill of a task.
  define({
    name: "use_skill",
    title: "Set the skill of a task",
    description:
      "Set the skill of a task. Give skill: the slug of 1 of your skills. A task keeps the skill that it has. A task on a stage with a skill has that skill already.",
    input: { taskId: Id.optional(), skill: z.string().min(1).max(100) },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/skill`, { skill: a.skill }),
  }),
  define({
    name: "read_dashboard_layout", title: "Read the function dashboard",
    description: "Read the saved dashboard, its revision, and the available metric IDs, work types and fields for your function.",
    input: { businessFunctionId: Id }, claims: [], sideEffect: "read",
    call: (a,api,env) => api("GET",company(env,`/business-functions/${a.businessFunctionId}/dashboard-layout`)),
  }),
  define({
    name: "update_dashboard_layout", title: "Update the function dashboard",
    description: "As the function lead, replace the dashboard definition returned by read_dashboard_layout. Bind widgets to available references, order their IDs in sections, and give the expected revision and reason. This changes only the dashboard, never the Completed work library or the work detail page. previewOnly limits the card list and hides pagination. showPreview controls inline previews. Neither changes what opens on click. Edits to other screens are outside this tool’s scope. Inventory widgets support view=cards and cardLink=published_work to open the recorded publication URL when available.",
    input: { businessFunctionId: Id, ...ReplaceDashboardLayout.shape }, claims: [], sideEffect: "write",
    call: ({businessFunctionId,...body},api,env) => api("PUT",company(env,`/business-functions/${businessFunctionId}/dashboard-layout`),body),
  }),
  define({
    name: "read_progress",
    title: "Read progress",
    description:
      "Read your function's numbers per day and the changes made to the team, with their reasons. Give businessFunctionId. Give from and to as days, such as 2026-10-01, or leave them out for the last 30 days. Give choice: the name of a choice field of your deliverable type. Then each number also gives the median per value of that choice and its sample size. The sample size counts the newest reading of each deliverable. Give metricKey and workProductId to see one work product’s observations, including early readings. A checkpoint KPI reports eligible samples and coverage. Give campaign or currency to scope attributed amounts.",
    input: { businessFunctionId: Id, metricKey: z.string().optional(), workProductId: Id.optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), campaign: z.string().min(1).max(240).optional(), choice: z.string().min(1).max(60).optional(), from: Day.optional(), to: Day.optional() },
    claims: [],
    sideEffect: "read",
    call: (a, api, env) => {
      const query = new URLSearchParams({ ...(a.from ? { from: a.from } : {}), ...(a.to ? { to: a.to } : {}), ...(a.choice ? { choice: a.choice } : {}), ...(a.metricKey ? { metricKey: a.metricKey } : {}), ...(a.workProductId ? { workProductId: a.workProductId } : {}), ...(a.currency ? { currency: a.currency } : {}), ...(a.campaign ? { campaign: a.campaign } : {}) }).toString();
      return api("GET", company(env, `/business-functions/${a.businessFunctionId}/progress${query ? `?${query}` : ""}`));
    },
  }),
  // Part 9 pass test, M2: the lead could not find a type's ID, and the operator's routes refused the read.
  define({
    name: "list_deliverable_types",
    title: "List deliverable types",
    description:
      "The deliverable types of your team's functions: each type's id, key, label and fields, with its businessFunctionId. The tool create_work_product takes typeId, or typeKey with businessFunctionId.",
    input: {},
    claims: [],
    sideEffect: "read",
    call: (_a, api) => api("GET", "/api/v1/agents/me/deliverable-types"),
  }),
  /*
   * Part 6, Task 6.2: the lead of a team shapes its work. Each call names the team's function and gives a reason.
   * The server refuses an agent that is not the lead of that function's team, and the progress route lists the
   * change with its reason.
   */
  define({
    name: "declare_deliverable_type",
    title: "Declare a deliverable type",
    description:
      "Declare a kind of work your team makes. Only the team lead may do this. Give businessFunctionId for your team's function. Give key and label. Set isDeliverable to false for work the team tracks internally. Give fields: each field that the work needs. Set identity on the field that says which thing a work product is about. Set choice on a field when the team compares its values. Give completedBy when an act finishes one. Give resultAfterHours: the hours after one goes out before its result can be read. The server then puts a result check on the schedule each time one goes out. Give resultReadsAtHours to read the result at earlier points too: the hours after one goes out of each read, with resultAfterHours as the last. The server then puts one result check on the schedule for each. A reading from before resultAfterHours is an early reading. Give the reason: what the boss asked or what the work needs. Your prompt then names the type, its id and its fields.",
    input: {
      businessFunctionId: Id,
      key: z.string().min(1).max(64),
      label: z.string().min(1).max(120),
      fields: z.array(z.object({ name: z.string().min(1).max(64), kind: z.enum(FIELD_KINDS).default("text"), required: z.boolean().default(false), identity: z.boolean().optional(), choice: z.boolean().optional() })).max(60).default([]),
      isDeliverable: z.boolean().optional(),
      completedBy: z.string().min(1).max(60).optional(),
      resultAfterHours: z.number().int().min(0).max(RESULT_AFTER_HOURS_MAX).optional(),
      resultReadsAtHours: z.array(z.number().int().positive().max(RESULT_AFTER_HOURS_MAX)).min(1).max(6).optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) =>
      api("POST", company(env, `/business-functions/${a.businessFunctionId}/deliverable-types`), {
        key: a.key,
        label: a.label,
        fields: a.fields.map((field) => ({ name: field.name, kind: field.kind, required: field.required, identity: field.identity ?? false, choice: field.choice ?? false })),
        ...(a.isDeliverable !== undefined ? { isDeliverable: a.isDeliverable } : {}),
        completedBy: a.completedBy ?? null,
        ...(a.resultAfterHours !== undefined ? { resultAfterHours: a.resultAfterHours } : {}),
        ...(a.resultReadsAtHours !== undefined ? { resultReadsAtHours: a.resultReadsAtHours } : {}),
        reason: a.reason,
      }),
  }),
  define({
    name: "create_routine",
    title: "Create a routine",
    description:
      "Create work that repeats on a schedule. Only the team lead may do this. Give businessFunctionId for your team's function. Give name and instructions: what one run does. Give schedule: five cron fields and a timezone. Give assignTo: the id of the agent of your team that does the work. Give skills: the slugs of the skills the routine's task uses. Give documentIds: the ids of the documents that each task of the routine needs. The server attaches them to each task, and the prompt of the task marks each one in its list of documents. Give the reason: what the boss asked or what the work needs. Each run makes one task for that agent.",
    input: {
      businessFunctionId: Id,
      name: z.string().min(1).max(120),
      instructions: z.string().min(1).max(50000),
      schedule: z.object({ cron: z.string().min(1).max(100), timezone: z.string().min(1).max(64).default("UTC") }),
      assignTo: Id,
      skills: z.array(z.string()).max(20).optional(),
      documentIds: z.array(Id).max(20).optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) =>
      api("POST", company(env, "/routines"), {
        name: a.name,
        instructions: a.instructions,
        taskTitle: `${a.name}: {date}`,
        agentId: a.assignTo,
        businessFunctionId: a.businessFunctionId,
        trigger: { kind: "schedule", schedule: { kind: "cron", expression: a.schedule.cron, timeZone: a.schedule.timezone }, enabled: true },
        ...(a.skills !== undefined ? { skills: a.skills } : {}),
        ...(a.documentIds !== undefined ? { documentIds: a.documentIds } : {}),
        reason: a.reason,
      }),
  }),
  define({
    name: "list_routines",
    title: "List routines",
    description:
      "Every routine in the organization: its id, name, instructions, the agent it is for, its business function, its schedule, and when it last and next runs.",
    input: {},
    claims: [],
    sideEffect: "read",
    call: (_a, api, env) => api("GET", company(env, "/routines")),
  }),
  define({
    name: "update_routine",
    title: "Change a routine",
    description:
      "Change a routine of your team's function. Only the team lead may do this. Give routineId. Give only what changes: name, instructions, schedule (five cron fields and a timezone), assignTo (an agent of your team), skills, documentIds, or enabled. Give skills: the slugs of the skills the routine's task uses. The list replaces the routine's skills. Give documentIds: the ids of the documents that each task of the routine needs. The list replaces the routine's documents. The enabled flag controls the routine. Editing the clock leaves the trigger state unchanged. For a single schedule, scheduleEnabled turns recurrence on or off independently. Recurrence needs authorization from the boss. Give the reason: what the numbers or the boss showed. Every change is kept, so the boss can put back the version before it." + LINK_WORDS,
    input: {
      routineId: Id,
      name: z.string().min(1).max(120).optional(),
      instructions: z.string().min(1).max(50000).optional(),
      schedule: z.object({ cron: z.string().min(1).max(100), timezone: z.string().min(1).max(64).default("UTC") }).optional(),
      assignTo: Id.optional(),
      skills: z.array(z.string()).max(20).optional(),
      documentIds: z.array(Id).max(20).optional(),
      enabled: z.boolean().optional(),
      scheduleEnabled: z.boolean().optional(),
      reason: z.string().min(1).max(500),
      ...ReasonLinkInput,
    },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) =>
      api("PATCH", company(env, `/routines/${a.routineId}`), {
        ...(a.name !== undefined ? { name: a.name, taskTitle: `${a.name}: {date}` } : {}),
        ...(a.instructions !== undefined ? { instructions: a.instructions } : {}),
        ...(a.schedule ? { schedule: { kind: "cron", expression: a.schedule.cron, timeZone: a.schedule.timezone } } : {}),
        ...(a.assignTo !== undefined ? { agentId: a.assignTo } : {}),
        ...(a.skills !== undefined ? { skills: a.skills } : {}),
        ...(a.documentIds !== undefined ? { documentIds: a.documentIds } : {}),
        ...(a.enabled !== undefined ? { enabled: a.enabled } : {}),
        ...(a.scheduleEnabled !== undefined ? { scheduleEnabled: a.scheduleEnabled } : {}),
        ...(a.hypothesisId ? { hypothesisId: a.hypothesisId } : {}),
        ...(a.goalId ? { goalId: a.goalId } : {}),
        ...(a.experimentId ? { experimentId: a.experimentId } : {}),
        summary: a.reason,
      }),
  }),
  define({
    name: "delete_routine",
    title: "Delete a routine",
    description:
      "Delete a routine of your team's function. Only the team lead may do this. To stop a routine and keep it, use update_routine. Give routineId and the reason.",
    input: { routineId: Id, reason: z.string().min(1).max(1000) },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) => api("DELETE", company(env, `/routines/${a.routineId}?reason=${encodeURIComponent(a.reason)}`)),
  }),
  define({
    name: "declare_measure",
    title: "Declare a number",
    description:
      "Declare a number your team reports from now on. Only the team lead may do this. Give businessFunctionId for your team's function. The key contains lowercase words separated by hyphens. The name is the readable label. Give meaning for the question, subject and kind of reading. Give calculation for the aggregation, reporting timezone and unit, and windowDays for the comparison period. Give the unit yes_no for a fact that is true or not. For count and connector sources, sourceBinding identifies the operation, permitted account and field mapping. Supply predecessorMeasureId and a new key when changing the definition of an existing series. Give source: agent for a number an agent reads, or browser for a number read on one page in the browser. Give origin, the page's address, for browser. Give settleDays when a reading on no work product changes for some days after it is read: the days before it is final. Give the reason: what the boss asked or what the work needs. The tool record_reading takes the key as measureKey, and create_task takes it as moves.",
    input: {
      businessFunctionId: Id,
      meaning: MeasureMeaning.optional(),
      calculation: MetricCalculation.optional(),
      timezone: MetricTimezone.optional(),
      windowDays: z.number().int().min(1).max(3650).optional(),
      key: Slug,
      name: z.string().min(1).max(120),
      better: MeasureBetter.optional().describe("The direction of improvement. Lower means a decrease is better. New series default to higher."),
      unit: z.enum(MEASURE_UNITS).default("count"),
      source: z.enum(["agent", "browser", "connector", "count"]),
      sourceBinding: MetricSourceDeclaration.optional(),
      predecessorMeasureId: Id.optional(),
      origin: z.string().url().max(2048).optional(),
      from: z.string().min(1).max(120).optional(),
      settleDays: z.number().int().min(0).max(DAYS_MAX).optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api, env) =>
      api("POST", company(env, `/business-functions/${a.businessFunctionId}/measures`), {
        ...(a.better && { better: a.better }),
        ...(a.meaning && { meaning: a.meaning }),
        ...(a.calculation && { calculation: a.calculation }),
        ...(a.timezone && { timezone: a.timezone }),
        ...(a.windowDays && { windowDays: a.windowDays }),
        ...(a.sourceBinding && { sourceBinding: a.sourceBinding }),
        ...(a.predecessorMeasureId && { predecessorMeasureId: a.predecessorMeasureId }),
        key: a.key,
        name: a.name,
        unit: a.unit,
        source: a.source,
        from: a.from ?? (a.source === "browser" && a.origin ? new URL(a.origin).host : "An agent of the team"),
        origin: a.source === "browser" ? (a.origin ?? null) : null,
        ...(a.settleDays !== undefined ? { settleDays: a.settleDays } : {}),
        reason: a.reason,
      }),
  }),
  define({
    name: "inspect_measures",
    title: "Inspect measurement sources",
    description: "See the team's measure IDs, current source settings and previous series before changing how a number is measured.",
    input: { businessFunctionId: Id }, claims: [], sideEffect: "read",
    call: (a, api, env) => api("GET", company(env, `/business-functions/${a.businessFunctionId}/measures`)),
  }),
  define({
    name: "configure_metric_source",
    title: "Configure measurement source",
    description: "Set the account and field mapping before readings start. Collection can use only the account the team is authorized to read. For a series with readings, declare a successor with predecessorMeasureId.",
    input: { businessFunctionId: Id, measureId: Id, sourceBinding: ConnectorMetricSource, reason: z.string().trim().min(1).max(1000) },
    claims: [], sideEffect: "write",
    call: (a, api, env) => api("PATCH", company(env, `/business-functions/${a.businessFunctionId}/measures`), { measureId: a.measureId, sourceBinding: a.sourceBinding, reason: a.reason }),
  }),
  define({
    name: "rename_measure",
    title: "Rename a measure",
    description: "Change the display label of an existing series; all readings, goals and checks retain their identity.",
    input: { businessFunctionId: Id, measureId: Id, name: z.string().trim().min(1).max(120), reason: z.string().trim().min(1).max(1000) },
    claims: [], sideEffect: "write",
    call: (a, api, env) => api("PATCH", company(env, `/business-functions/${a.businessFunctionId}/measures`), { measureId: a.measureId, name: a.name, reason: a.reason }),
  }),
  define({
    name: "set_target",
    title: "Set a target",
    description:
      "Set the target of 1 number that your function reports, and the day to reach it. Only the team lead may do this. Give measureKey, target, and targetBy as a day. The newest reading of the number is the start value. The server refuses a number that has no reading. Give reason: the reason that the plan gives.",
    input: { businessFunctionId: Id, measureKey: z.string().min(1).max(80), target: z.number(), targetBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().min(1).max(600) },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/kpi-targets", a),
  }),
  define({
    name: "set_cadence",
    title: "Set the cadence",
    description:
      "Set how often your function delivers its work, from the boss's answer. Only the team lead may do this. Give businessFunctionId for your team's function. Give kind: clock_slot for work that goes out at set times of day, rate for a count of pieces in a period, or response_window for an answer within a time. For clock_slot, give times as HH:MM and the timezone. Give timezone: the timezone that the boss gave, else the timezone of the routines of your function. For rate, give count and periodMinutes. For response_window, give withinMinutes. Give wipCap: how many finished pieces may wait before the team stops starting new ones. Give the reason: what the boss said, or the line of the plan. A new call replaces the cadence.",
    input: {
      businessFunctionId: Id,
      kind: z.enum(COMMITMENT_KINDS),
      times: z.array(ClockTime).max(48).optional(),
      timezone: z.string().min(1).max(60).optional(),
      count: z.number().int().positive().optional(),
      periodMinutes: z.number().int().positive().optional(),
      withinMinutes: z.number().int().positive().optional(),
      wipCap: z.number().int().positive().optional(),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) =>
      api("PUT", "/api/v1/agents/me/commitment", {
        businessFunctionId: a.businessFunctionId,
        commitment: { kind: a.kind, times: a.times ?? [], timezone: a.timezone ?? null, count: a.count ?? null, periodMinutes: a.periodMinutes ?? null, withinMinutes: a.withinMinutes ?? null, wipCap: a.wipCap ?? null },
        reason: a.reason,
      }),
  }),
  define({
    name: "start_experiment",
    title: "Start a test",
    description:
      "Start a test of 1 choice. Give question: the question from the plan. Give choiceField and values: the choice field and its 2 values. Give measureKey: the number that decides. Give expected: what you expect. Give reviewOn: the day you read the result. Give hypothesisId when the test tests a hypothesis of the function. The decision of the test then adds a link to its evidence. The server refuses a test for a function with testing off.",
    input: {
      businessFunctionId: Id,
      question: z.string().min(1).max(600),
      choiceField: z.string().min(1).max(80),
      values: z.tuple([z.string().min(1).max(120), z.string().min(1).max(120)]),
      measureKey: z.string().min(1).max(80),
      expected: z.string().min(1).max(600),
      reviewOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      hypothesisId: Id.optional(),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/experiments", a),
  }),
  define({
    name: "list_experiments",
    title: "List tests",
    description: "The tests of your function, running and decided. Each one gives the median and the sample size of its two values from the day it started.",
    input: { businessFunctionId: Id },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/experiments?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}`),
  }),
  define({
    name: "decide_experiment",
    title: "Decide a test",
    description:
      "Decide a test on its review day. Give the medians and the sample sizes in the result. Give kept when one value won, dropped when neither won, and extended with a new review day when a side has too few pieces. Give value with kept: the value that won, one of the test's two values.",
    input: {
      experimentId: Id,
      decision: z.enum(["kept", "dropped", "extended"]),
      result: z.string().min(1).max(1200),
      value: z.string().min(1).optional(),
      reviewOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => {
      const { experimentId, ...body } = a;
      return api("POST", `/api/v1/agents/me/experiments/${experimentId}/decide`, body);
    },
  }),
  /*
   * Part C: the team owns its skills, and its agents change them. write_skill writes only into the agent's team. With
   * no rule the version is written at once. A rule with the act change_skill holds the write for the person.
   */
  define({
    name: "list_skills",
    title: "List the team's skills",
    description:
      "The skills of your team: each skill's slug, its description, its current version, the reason for its last change, and the agents that have it.",
    input: {},
    claims: [],
    sideEffect: "read",
    call: (_a, api) => api("GET", "/api/v1/agents/me/skills"),
  }),
  define({
    name: "get_skill",
    title: "Read a skill",
    description:
      "Read 1 skill of your team, 1 file for each call. Give slug. With no path, the answer gives the text of SKILL.md, and the path and the size in characters of each other file. Give path to read 1 of those files, when your work needs it. Give version to read an earlier version. Leave version out to read the current version. On a catalog review assigned to you, give catalogReview (base or incoming) to inspect that file set.",
    input: { slug: z.string().min(1).max(100), catalogReview: z.enum(["base", "incoming"]).optional(), path: z.string().min(1).max(200).optional(), version: z.number().int().positive().optional() },
    claims: [],
    sideEffect: "read",
    call: (a, api) => {
      const query = new URLSearchParams();
      if (a.catalogReview !== undefined) query.set("catalogReview", a.catalogReview);
      if (a.path !== undefined) query.set("path", a.path);
      if (a.version !== undefined) query.set("version", String(a.version));
      return api("GET", `/api/v1/agents/me/skills/${encodeURIComponent(a.slug)}${query.size > 0 ? `?${query}` : ""}`);
    },
  }),
  define({
    name: "write_skill",
    title: "Write a skill",
    description:
      "Write a new skill of your team, or a new version of one. Give slug: the name in the frontmatter of SKILL.md. Give files: every file of the skill. A version replaces all the files. get_skill with a path gives the text of each file that stays as it is. The answer gives the size of each file and no text. SKILL.md starts with frontmatter that gives name and description. Each path is relative to the skill. Give agentIds: the agents of your team that get the skill. Leave agentIds out to keep the agents that have it. A new skill with no agentIds goes to you. Give reason: the findings behind the change, with the pieces of work and the figures that show them. Each agent that has the skill reads the new version in its next run. A rule can hold the change for the boss. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason when a rule holds the change") + LINK_WORDS,
    input: {
      slug: z.string().min(1).max(100),
      files: z.array(z.object({ path: z.string().min(1).max(200), body: z.string().max(200_000) })).min(1).max(100),
      agentIds: z.array(Id).max(500).optional(),
      reason: z.string().min(1).max(500),
      reviewVersion: z.number().int().positive().optional().describe("On a catalog review task, give the active versionNumber you read."),
      ...ReasonLinkInput,
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/skills", a),
  }),
  define({
    name: "edit_skill",
    title: "Change 1 part of a skill",
    description:
      "Change 1 part of 1 file of a skill of your team, as a new version. The call sends the part that changes and no other text. Give slug, and file: the path of the file in the skill, such as SKILL.md. Give mode replace or append. In replace, find is text that the file holds in exactly 1 place, and text takes its place. A replace with no find replaces the whole file. A find that matches 0 places, or 2 or more, is refused, and the refusal gives the count. In append, text goes under the file, after 1 empty line. Give reason: what the change is and why, with the note of the boss or the findings behind it. The other files of the skill stay as they are. The first change of a built-in skill makes the copy of your team. A skill of another team is refused. Each agent that has the skill reads the new version in its next run. A rule can hold the change for the boss. When the boss must approve, the answer says so. You are woken when the boss decides." + personReads("the reason when a rule holds the change") + LINK_WORDS,
    input: {
      slug: z.string().min(1).max(100),
      file: z.string().min(1).max(200),
      mode: z.enum(["replace", "append"]),
      find: z.string().min(1).max(200_000).optional(),
      text: z.string().max(200_000),
      reason: z.string().min(1).max(500),
      reviewVersion: z.number().int().positive().optional().describe("On a catalog review task, give the active versionNumber you read."),
      ...ReasonLinkInput,
    },
    claims: [],
    sideEffect: "write",
    call: ({ slug, ...change }, api) => api("POST", `/api/v1/agents/me/skills/${encodeURIComponent(slug)}/edit`, change),
  }),
  /*
   * The setup of a team: its stages, its rules and the notes of the person. The lead reads all of it before it changes
   * how the team works.
   */
  define({
    name: "list_stages",
    title: "List the stages",
    description:
      "Each stage of your function in full: its owner, description, skill, next stages and rules. For the types in ownerHandoffFor, the stage owner prepares the handoff and the boss delivers the approved work. It gives what the task of a send-back or of another stage needs. It shows the lead where a change to the work of the team belongs. Give businessFunctionId when you work for more than 1 function.",
    input: { businessFunctionId: Id.nullish() },
    claims: [],
    sideEffect: "read",
    call: (a, api) => api("GET", `/api/v1/agents/me/stages${a.businessFunctionId ? `?businessFunctionId=${encodeURIComponent(a.businessFunctionId)}` : ""}`),
  }),
  define({
    name: "update_stage",
    title: "Change a stage",
    description:
      "Change the description, the owner or the skill of 1 stage of your function. Only the team lead may do this. Give stageKey, and each part that changes: description, ownerAgentId or skillSlug.",
    input: {
      businessFunctionId: Id.nullish(),
      stageKey: z.string().min(1).max(120),
      typeKey: z.string().min(1).max(64).nullish().describe("The work product type of the stage. Give typeKey when 2 types have a stage with this key."),
      description: z.string().max(2000).nullish(),
      review: StageReview.optional().describe("Review material and the action an approval authorizes at this stage."),
      expectedDescription: z.string().max(2000).nullish().describe("The current overview you read. A change since that read stops the update."),
      ownerAgentId: Id.nullish(),
      skillSlug: z.string().min(1).max(100).nullish().describe("The slug of a skill of your team or of the organization. The server refuses a built-in skill."),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("PATCH", "/api/v1/agents/me/stages", setOnly(a)),
  }),
  define({
    name: "add_stage",
    title: "Add a stage",
    description:
      "Put a new stage into the flow that a piece of your team's work goes through. Only the team lead may do this. Give key and name. Give beforeStageKey: the stage that the new stage comes before. Work that went to that stage goes to the new stage first, and then on. Give description: what the stage adds to the work. Give ownerAgentId: the agent that does the stage. Give skillSlug when a skill says how. Give the reason: what the plan or the numbers call for. The last stage is where the work finishes, so no stage comes after it. Work that is already past the place of the new stage stays where it is.",
    input: {
      businessFunctionId: Id.nullish(),
      typeKey: z.string().min(1).max(64).nullish().describe("The work product type of the flow. Give typeKey when 2 types have a stage with the key in beforeStageKey."),
      key: z.string().min(1).max(64).describe("Lower-case words joined by dashes."),
      name: z.string().min(1).max(120),
      description: z.string().max(2000).optional(),
      ownerAgentId: Id.nullish(),
      skillSlug: z.string().min(1).max(100).nullish().describe("The slug of a skill of your team or of the organization."),
      beforeStageKey: z.string().min(1).max(120),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/stages", setOnly(a)),
  }),
  define({
    name: "remove_stage",
    title: "Remove a stage",
    description:
      "Take a stage out of the flow that a piece of your team's work goes through. Only the team lead may do this. Give stageKey and the reason. Work then goes from the stage before it to the stage after it. The server refuses while open work is in the stage or an open task was written for it, and the refusal says what to do first. The server refuses the last stage, because the work finishes there.",
    input: {
      businessFunctionId: Id.nullish(),
      typeKey: z.string().min(1).max(64).nullish().describe("The work product type of the stage. Give typeKey when 2 types have a stage with this key."),
      stageKey: z.string().min(1).max(120),
      reason: z.string().min(1).max(1000),
    },
    claims: [],
    sideEffect: "write",
    call: (a, api) => api("DELETE", `/api/v1/agents/me/stages?${new URLSearchParams(Object.entries(setOnly(a)).map(([key, value]) => [key, String(value)])).toString()}`),
  }),
  define({
    name: "list_rules",
    title: "List the rules",
    description:
      "Each active rule of your team: the rules of the organization and of each function of the team. Each rule gives its text, function, stage, role, check question, source and date. The list shows which rules a change to the work of the team must fit.",
    input: {},
    claims: [],
    sideEffect: "read",
    call: (_a, api) => api("GET", "/api/v1/agents/me/rules"),
  }),
  define({
    name: "list_notes_of_the_person",
    title: "List the notes of the boss",
    description:
      "The notes that the boss wrote for your function, newest first, at most 50. Only the team lead may read them, to see what the boss said before. Give before: the nextBefore of the last answer, for the earlier notes.",
    input: { businessFunctionId: Id.nullish(), before: Id.nullish() },
    claims: [],
    sideEffect: "read",
    call: (a, api) => {
      const query = new URLSearchParams();
      if (a.businessFunctionId) query.set("businessFunctionId", a.businessFunctionId);
      if (a.before) query.set("before", a.before);
      return api("GET", `/api/v1/agents/me/notes${query.size ? `?${query}` : ""}`);
    },
  }),
  define({ name: "api_request", title: "API request", description: "A Flywheel API call under /api/v1 with your key. Your key reaches the routes these tools use; the boss's own routes answer operator_only.", input: { method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), path: z.string().min(1), body: z.record(z.string(), z.unknown()).optional() }, claims: ["api:call"], sideEffect: "write", call: (a, api) => api(a.method, a.path, a.body) }),
]);

export const liveTools = () => CATALOG.filter((t) => !t.stub);
