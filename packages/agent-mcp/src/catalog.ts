import { ACT_KINDS, AGENT_ROLES, CLAIMS, type Claim } from "@hindsight-os/shared";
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
  /** Present on tools that only answer not_available_yet until the named sub-project. */
  stub?: "P3";
  call(args: z.infer<z.ZodObject<Shape>>, api: ApiCall, env: AgentMcpEnv): Promise<unknown>;
}

const Id = z.string().min(1);

/** The roles the product knows; a role is the only thing the model has to decide, exactly as for a hire made by hand. */
const AgentRole = z.enum(AGENT_ROLES);
const taskId = (env: AgentMcpEnv, given?: string) => {
  const id = given ?? env.taskId;
  if (!id) throw new Error("No task in this run; pass taskId");
  return id;
};
const company = (env: AgentMcpEnv, path: string) => `/api/v1/companies/${env.companyId}${path}`;
const define = <Shape extends z.ZodRawShape>(d: ToolDescriptor<Shape>) => Object.freeze(d) as ToolDescriptor<z.ZodRawShape>;

/**
 * The sentence a refusal carries, when the server wrote one.
 *
 * `services/pipelines.ts` refuses an undrawn move with "Triage does not lead to Done", which names the two
 * stages. `move_case` hands that sentence to the model. The envelope around it says `validation_failed`,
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
  define({ name: "list_agents", title: "List agents", description: "Everyone in the company.", input: {}, claims: ["discovery:agents:read"], sideEffect: "read", call: (_a, api, env) => api("GET", company(env, "/agents")) }),
  define({ name: "get_agent", title: "Get agent", description: "One agent by id.", input: { agentId: Id }, claims: ["discovery:agents:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/agents/${a.agentId}`)) }),
  define({ name: "list_tasks", title: "List tasks", description: "Tasks with optional status, assignee (agent:<id> or user:<id>), project, parent, and text filters.", input: { status: z.array(z.string()).optional(), assignee: z.string().optional(), projectId: z.string().optional(), parentTaskId: z.string().optional(), q: z.string().optional(), blocked: z.boolean().optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => {
    const p = new URLSearchParams();
    for (const s of a.status ?? []) p.append("status", s);
    for (const [k, v] of Object.entries(a)) if (k !== "status" && v !== undefined) p.set(k, String(v));
    return api("GET", company(env, `/tasks${p.size ? `?${p}` : ""}`));
  } }),
  define({ name: "get_task", title: "Get task", description: "A task with its parent, subtasks, relations, and checkout.", input: { taskId: Id }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/tasks/${a.taskId}`)) }),
  define({ name: "get_task_context", title: "Task context", description: "The bound task with its thread and documents in one call.", input: { taskId: Id.optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: async (a, api, env) => {
    const id = taskId(env, a.taskId);
    const [task, thread, documents] = await Promise.all([api("GET", company(env, `/tasks/${id}`)), api("GET", company(env, `/tasks/${id}/thread`)), api("GET", company(env, `/documents?ownerKind=task&ownerId=${id}`))]);
    return { task, thread, documents };
  } }),
  define({ name: "list_comments", title: "List comments", description: "The task's thread: comments and activity, oldest first.", input: { taskId: Id.optional() }, claims: ["discovery:tasks:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/tasks/${taskId(env, a.taskId)}/thread`)) }),
  define({ name: "list_documents", title: "List documents", description: "Documents on a task, agent, the organization, or a business function's pipeline.", input: { ownerKind: z.enum(["task", "agent", "company", "pipeline"]).default("task"), ownerId: Id.optional() }, claims: [], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/documents?ownerKind=${a.ownerKind}&ownerId=${a.ownerKind === "task" ? taskId(env, a.ownerId) : a.ownerKind === "company" ? env.companyId : a.ownerKind === "agent" ? (a.ownerId ?? env.agentId) : a.ownerId}`)) }),
  define({ name: "get_document", title: "Get document", description: "A document with its current body.", input: { documentId: Id }, claims: [], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/documents/${a.documentId}`)) }),
  define({ name: "list_document_revisions", title: "Document revisions", description: "Revision history of a document.", input: { documentId: Id }, claims: [], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/documents/${a.documentId}/revisions`)) }),
  define({ name: "list_projects", title: "List projects", description: "The company's projects.", input: {}, claims: ["discovery:projects:read"], sideEffect: "read", call: (_a, api, env) => api("GET", company(env, "/projects")) }),
  define({ name: "get_project", title: "Get project", description: "One project.", input: { projectId: Id }, claims: ["discovery:projects:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/projects/${a.projectId}`)) }),
  define({ name: "create_task", title: "Create task", description: "Delegate: create a task (a subtask of yours by default) and optionally assign it to an agent; the assignee is woken. Give blockedByTaskIds when this work needs another task finished first. Give deliverableTypeId and fields when the task makes a deliverable: your prompt names each type, its id and its fields. Fill every required field. A deliverable with the same identity value already has a task. Then the answer is that task, and no new task is made.", input: { title: z.string().min(1).max(200), description: z.string().max(50000).default(""), assigneeAgentId: Id.optional(), parentTaskId: Id.optional().nullable(), priority: z.number().int().min(0).max(4).default(0), projectId: Id.optional(), blockedByTaskIds: z.array(Id).max(200).default([]), businessFunctionId: Id.optional(), deliverableTypeId: Id.optional(), fields: z.record(z.string(), z.unknown()).default({}) }, claims: ["delegation:tasks:create"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/tasks", { ...a, parentTaskId: a.parentTaskId === undefined ? env.taskId : a.parentTaskId }) }),
  // Done on a deliverable task sends it out, and a rule may hold that. The 409 says the act waits for a person.
  define({ name: "update_task", title: "Update task", description: "Change a task's title, description, status (todo, in_progress, in_review, done), or priority. Give resolution with done: one sentence that names what you did and what the reader now has. Marking a deliverable task done sends it out. When a person must approve that first, the refusal says so. The task then waits in review and shows the person the approval. You are woken when they approve. Do not block the task for it.", input: { taskId: Id.optional(), title: z.string().optional(), description: z.string().optional(), status: z.enum(["todo", "in_progress", "in_review", "done"]).optional(), priority: z.number().int().min(0).max(4).optional(), resolution: z.string().min(1).max(5000).optional() }, claims: [], sideEffect: "write", call: async (a, api, env) => {
    const { taskId: given, ...patch } = a;
    try {
      return await api("PATCH", company(env, `/tasks/${taskId(env, given)}`), patch);
    } catch (err) {
      // Only the hold is shaped. Every other failure keeps the envelope it arrived with.
      const sentence = err instanceof ApiCallError && err.status === 409 ? refusalSentence(err) : null;
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  /**
   * The move, and the one refusal this tool shapes.
   *
   * A task moves only along an edge somebody drew. The server refuses any other move with a sentence that names
   * both stages. The tool throws that sentence, so the model reads what was refused.
   */
  define({ name: "move_task", title: "Move a task", description: "Move a task to a stage of its business function. Name the stage by its key or its id. Give the note that says what the stage you leave finished. A task moves only along an edge somebody drew. Any other move is refused, and the refusal names both stages. The owner of the stage you move it to gets the task. Moving it to the last stage does not finish it: mark it done with update_task. Give waitingOn when the move hands the work to somebody outside this organization. Send waitingOn as null on the move that takes it back.", input: { taskId: Id.optional(), stageKey: z.string().min(1).max(64).optional(), stageId: Id.optional(), note: z.string().max(2000).default(""), waitingOn: z.string().max(200).optional().nullable() }, claims: [], sideEffect: "write", call: async (a, api, env) => {
    const { taskId: given, ...move } = a;
    try {
      return await api("POST", company(env, `/tasks/${taskId(env, given)}/move`), move);
    } catch (err) {
      const sentence = refusalSentence(err);
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  define({ name: "checkout_task", title: "Check out task", description: "Take a task: it becomes yours and in progress; another agent's checkout is refused.", input: { taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/checkout`, {}) }),
  define({ name: "release_task", title: "Release task", description: "Give a task back: it returns to todo and is unassigned.", input: { taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/release`, {}) }),
  define({ name: "add_comment", title: "Add comment", description: "Comment on a task (markdown).", input: { taskId: Id.optional(), body: z.string().min(1).max(50000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/tasks/${taskId(env, a.taskId)}/comments`), { body: a.body }) }),
  define({ name: "report_progress", title: "Report progress", description: "Post a short progress comment on the task you are working on. Do this as you go.", input: { body: z.string().min(1).max(20000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/tasks/${taskId(env)}/comments`), { body: a.body }) }),
  define({ name: "upsert_document", title: "Write document", description: "Create or revise a document on the task (or another owner) by key. Your team's own documents are owned by its pipeline: pass ownerKind \"pipeline\" and the pipelineId your prompt names. A change to the team's mission (key \"mission\") needs a summary that says why. Your own charter is ownerKind \"agent\", key \"charter\". A change to it needs a summary that says why.", input: { key: z.string().min(2).max(64), title: z.string().min(1).max(200), body: z.string().max(500000), summary: z.string().max(500).optional(), ownerKind: z.enum(["task", "agent", "company", "pipeline"]).default("task"), ownerId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/documents", { ...a, ownerId: a.ownerKind === "task" ? taskId(env, a.ownerId) : a.ownerKind === "company" ? env.companyId : a.ownerKind === "agent" ? (a.ownerId ?? env.agentId) : a.ownerId }) }),
  // The gallery is what the Boss opens to see what he got. Every document an agent wrote used to register
  // itself there, so one company's held 93 working notes and not the 31 MB guide it had made. Declaring is now
  // the whole of it, and a tool it cannot call is a tool it does not have: the prompt teaches this name.
  define({ name: "hand_over", title: "Hand over a deliverable", description: "Hand over something the company made, so it appears in the person's gallery: the guide, the report, the deck, the video. Give exactly one of path (a file you built, in your own working directory or the company's shared directory), documentId (a document that is the deliverable), or body (short text). Your working notes are not this: if nobody outside the company would open it, leave it as a document on the task.", input: { title: z.string().min(1).max(200), path: z.string().min(1).max(1024).optional(), documentId: Id.optional(), body: z.string().max(50000).optional(), taskId: Id.optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/artifacts", { ...a, taskId: a.taskId ?? env.taskId ?? undefined }) }),
  define({ name: "suggest_tasks", title: "Suggest tasks", description: "Propose follow-up tasks for the operator to accept; nothing is created until they do.", input: { taskId: Id.optional(), title: z.string().min(1).max(200).default("Suggested tasks"), suggestions: z.array(z.object({ title: z.string().min(1).max(200), description: z.string().max(5000).default("") })).min(1).max(20) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { kind: "suggested_tasks", title: a.title, payload: { tasks: a.suggestions.map((s, i) => ({ clientKey: `s${i + 1}`, title: s.title, description: s.description })) } }) }),
  define({ name: "request_review", title: "Request review", description: "The work is ready for a person: moves the task to in review with your summary.", input: { taskId: Id.optional(), summary: z.string().min(1).max(20000) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/request-review`, { summary: a.summary }) }),
  define({ name: "block_task", title: "Block task", description: "You cannot continue: say why in one sentence, and name every task that must finish first in blockedByTaskIds. Naming them is what tells the company this is waiting on work, not on a person: the task clears itself when the last one closes. A block with nothing named goes to the person as something only they can clear, so use that only when a person really must act. If you are waiting on a colleague's output, find their task and name it. The task shows your sentence.", input: { taskId: Id.optional(), reason: z.string().min(1).max(2000), blockedByTaskIds: z.array(Id).max(200).default([]) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/block`, { reason: a.reason, blockedByTaskIds: a.blockedByTaskIds }) }),
  define({ name: "set_dependencies", title: "Set dependencies", description: "Replace the set of tasks that must finish before this one.", input: { taskId: Id.optional(), blockedByTaskIds: z.array(Id).max(200) }, claims: ["dependencies:write"], sideEffect: "write", call: (a, api, env) => api("PUT", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/dependencies`, { blockedByTaskIds: a.blockedByTaskIds }) }),
  define({ name: "schedule_wake", title: "Schedule a wake", description: "Come back to this task after a delay (seconds) instead of now.", input: { taskId: Id.optional(), delaySec: z.number().int().min(1).max(7 * 24 * 3600), note: z.string().max(500).optional() }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/schedule-wake`, { delaySec: a.delaySec, note: a.note ?? null }) }),
  define({ name: "reassign_task", title: "Reassign task", description: "Hand a task to another agent with a reason; the new assignee is woken. Not for the task you are running on (delegate with create_task).", input: { taskId: Id, assigneeAgentId: Id, reason: z.string().min(1).max(20000) }, claims: ["delegation:tasks:assign"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/tasks/${a.taskId}/reassign`, { assigneeAgentId: a.assigneeAgentId, reason: a.reason }) }),
  define({ name: "hire_agent", title: "Hire agent", description: "Hire a teammate for a role. The hire waits for the operator's approval in their inbox; say so in your comment. The role fills in the name, title, and charter, so the role and a sentence about why are all that is needed. Give hiredForProjectId when the pair of hands is for one project only: that hire is a temp, and it is retired when the project is completed or cancelled, with its open tasks handed back to the project lead first.", input: { role: AgentRole, name: z.string().min(1).max(120).optional(), rationale: z.string().max(2000).default(""), taskId: Id.optional(), hiredForProjectId: Id.optional() }, claims: ["delegation:agents:create"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/hires", { ...a, taskId: a.taskId ?? env.taskId ?? null }) }),
  define({ name: "ask_user_questions", title: "Ask the operator", description: "Ask the operator up to ten multiple-choice questions and stop until they answer. Ask in words the person uses. No status codes or tool names.", input: { taskId: Id.optional(), title: z.string().min(1).max(200), questions: z.array(z.object({ id: z.string().min(1).max(64), prompt: z.string().min(1).max(4000), selectionMode: z.enum(["single", "multi"]).default("single"), allowOther: z.boolean().default(false), options: z.array(z.object({ id: z.string().min(1).max(64), label: z.string().min(1).max(200) })).max(20) })).min(1).max(10) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { kind: "questions", title: a.title, payload: { questions: a.questions } }) }),
  // `subject` is the thing itself, so the operator decides from the card. `hire`, `budget_override`, and `unrenderable`
  // are not offered: the first two are the server's own, and the third is what an omitted subject becomes.
  define({ name: "request_approval", title: "Ask for approval", description: "Ask the operator to approve something before you do it. Send the thing itself (the post, the document, the action) so they can decide from the card. Do not use it to send out a case. Resolve the case with resolve_case: when a person must approve that first, the server asks them, and their yes sends it out.", input: { title: z.string().min(1).max(200), rationale: z.string().max(2000).default(""), subject: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("post"), body: z.string().max(20000), imageUrl: z.url().optional(), account: z.string().min(1).max(200), scheduledAt: z.string().optional() }),
    z.object({ kind: z.literal("document"), title: z.string().min(1).max(200), body: z.string().max(500000), previousBody: z.string().max(500000).optional(), documentId: Id.optional() }),
    z.object({ kind: z.literal("task_action"), action: z.string().min(1).max(500), taskIdentifier: z.string().min(1).max(32), taskTitle: z.string().min(1).max(200) }),
  ]).optional(), taskId: Id.optional() }, claims: ["governance:approvals:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/approvals", { title: a.title, rationale: a.rationale, ...(a.subject ? { subject: a.subject } : {}), taskIds: [a.taskId ?? env.taskId].filter((id): id is string => Boolean(id)) }) }),
  /**
   * The choice an agent cannot make.
   *
   * Distinct from `request_approval`, which asks "may I do this thing I have already prepared?", and from
   * `ask_user_questions`, which stops the run until somebody answers. This writes the question down and leaves
   * it; the run can finish, and the answer is kept for the next time the same question comes round.
   *
   * Same claim as asking for an approval: "ask the operator to decide" and "ask the operator to approve" are
   * one permission, and splitting them would be a second switch on the trust page that nobody asked for.
   */
  define({ name: "raise_decision", title: "Raise a decision", description: "Write down a choice you cannot make yourself and leave it for a person. Phrase the title as the question and put the whole ask in the detail. Give the answers on offer where there are specific ones; leave them empty for a yes or no. This does not stop your run — finish what you can and say in your comment what is waiting.", input: { title: z.string().min(1).max(200), detail: z.string().max(5000).default(""), options: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(120) })).max(8).default([]), urgency: z.enum(["whenever", "soon", "now"]).default("soon"), taskId: Id.optional() }, claims: ["governance:approvals:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/decisions", { title: a.title, detail: a.detail, options: a.options, urgency: a.urgency, taskId: a.taskId ?? env.taskId ?? null }) }),
  define({ name: "get_decisions", title: "Decisions I raised", description: "The choices you raised and how each was answered, with the sentence the person left. Read it before raising the same question again.", input: {}, claims: ["governance:approvals:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me/decisions") }),
  define({ name: "get_approval_context", title: "Approval status", description: "The approvals you asked for and where each stands.", input: {}, claims: ["governance:approvals:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me/approvals") }),
  // Asking is the only thing an agent may do about a credential: it never sees a value, and the key it names is one
  // it could already read in `GET /api/v1/agents/me/secrets`, so asking is not a way to probe what exists.
  define({ name: "request_credential", title: "Ask for a credential", description: "Ask the operator for an API key or token you need, or for permission to use one the company already has. Say what it is for in one sentence. The operator answers in their inbox; say in your comment that you are waiting.", input: { kind: z.enum(["secret", "binding"]).default("secret"), key: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), name: z.string().max(120).default(""), justification: z.string().min(1).max(2000), connectionId: Id.optional(), taskId: Id.optional() }, claims: ["tools:request"], sideEffect: "write", call: (a, api, env) => {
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
  define({ name: "request_access", title: "Ask for access to an account", description: "Ask the person to connect an account the team needs, such as a YouTube Studio, a Stripe, or an ad account. Name the account as the team names it. Say in one sentence what the work reads from it, and what goes unmeasured without it. Always give the sign-in page in origins. The person then clicks once and a browser opens there. An ask with no origin makes the person type the address. The person signs in, or connects the account as a tool. You are told when it is done. A credential value never travels through the conversation, and never through this call. Use `request_credential` for a key or a token.", input: { account: z.string().min(1).max(80), purpose: z.string().min(1).max(600), origins: z.array(z.string().url().max(2048)).max(10).default([]) }, claims: ["tools:request"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/access-requests", { account: a.account, purpose: a.purpose, origins: a.origins }) }),
  // ---- P7: the supervisor's view of the company. Every call is refused without supervision:read; the routes are agent-facing. ----
  define({ name: "company_status", title: "Company status", description: "The whole company in one call: every agent's state and last outcome, every open task with its stall, how long it has been stopped, its last run and the tail of its thread, the live runs, and what the system already tried. Read this first when supervising; then task_history for the ones that look wrong.", input: {}, claims: ["supervision:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me/supervision/company") }),
  define({ name: "task_history", title: "Task history", description: "Everything that happened on one task, oldest first: the thread, its runs with their outcomes, its stalls, its wakes and refusals, its questions, and what the system did. Read it before judging a task.", input: { taskId: Id }, claims: ["supervision:read"], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/supervision/tasks/${a.taskId}/history`) }),
  define({ name: "run_transcript", title: "Run transcript", description: "A run as it happened: the assistant's words, its tool calls and results, and the last few kilobytes of raw output. Use it when a run's outcome looks wrong; the full log stays with the operator.", input: { runId: Id, from: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(500).optional() }, claims: ["supervision:read"], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/supervision/runs/${a.runId}/transcript?from=${a.from ?? 0}&limit=${a.limit ?? 500}`) }),
  define({ name: "plan_tree", title: "Plan tree", description: "Down from a task: what each part was asked, what it produced, who has it, and what stops it. Use it to see whether a plan still makes sense.", input: { taskId: Id }, claims: ["supervision:read"], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/supervision/plan?taskId=${a.taskId}`) }),
  define({ name: "supervisor_log", title: "Supervisor log", description: "What the system and the supervisor did, newest first: retries, releases, pages, findings.", input: { limit: z.number().int().min(1).max(200).optional() }, claims: ["supervision:read"], sideEffect: "read", call: (a, api) => api("GET", `/api/v1/agents/me/supervision/log?limit=${a.limit ?? 100}`) }),
  // ---- P7: what the supervisor may do. Each needs supervision:act, stays within the operator's limits, and never undoes the operator's own choice. ----
  define({ name: "wake_agent", title: "Wake an agent with instructions", description: "Wake an agent, on a task or in general, with instructions it reads at the top of its brief. Resume it or clear its error first if it is paused or in error; one such wake per agent and task per hour.", input: { agentId: Id, taskId: Id.optional(), instructions: z.string().min(1).max(4000) }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/supervision/wake", { agentId: a.agentId, ...(a.taskId ? { taskId: a.taskId } : {}), instructions: a.instructions }) }),
  define({ name: "pause_agent", title: "Pause an agent", description: "Pause an agent that is doing harm until a person looks. A pause the operator made is not yours to touch; this one is yours to lift.", input: { agentId: Id, reason: z.string().min(1).max(500) }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/agents/${a.agentId}/pause`, { reason: a.reason }) }),
  define({ name: "resume_agent", title: "Resume an agent", description: "Lift a pause you made. An agent the operator paused, or a budget stop, stays as it is.", input: { agentId: Id }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/agents/${a.agentId}/resume`, {}) }),
  define({ name: "clear_agent_error", title: "Clear an agent's error", description: "Clear the error that stops an agent from taking wakes, once its cause is gone.", input: { agentId: Id }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/agents/${a.agentId}/clear-error`, {}) }),
  define({ name: "cancel_run", title: "Cancel a run", description: "Cancel a run that is plainly dead or looping. Say why; the operator reads it.", input: { runId: Id, reason: z.string().min(1).max(500) }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/runs/${a.runId}/cancel`, { reason: a.reason }) }),
  define({ name: "retry_run", title: "Retry a run", description: "Retry a failed run once. A run the operator cancelled stays cancelled.", input: { runId: Id }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/runs/${a.runId}/retry`, {}) }),
  define({ name: "force_release", title: "Force-release a task", description: "Release a task an agent abandoned, so it can be picked up again.", input: { taskId: Id }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/tasks/${a.taskId}/force-release`, {}) }),
  define({ name: "raise_budget", title: "Raise a budget", description: "Raise the budget behind an open incident by a percent, within what the operator allowed, once per window. Say why in a finding.", input: { incidentId: Id, percent: z.number().int().min(1).max(50) }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/budget-incidents/${a.incidentId}/raise`, { percent: a.percent }) }),
  /*
   * The only way to lift an agent's budget was a percentage against an open incident, bounded by a supervisor
   * limit that defaults to zero and allowed once per window. So an agent-level budget that stopped the work could
   * be lifted by nobody but the Boss, however many thousands the company had left.
   */
  define({ name: "raise_agent_budget", title: "Raise an agent's budget", description: "Set what one agent may spend this window. The company budget is the bound: you may give an agent any limit the company still has room for, counting what every other agent is already allowed. Say why in `reason`. Use it when a teammate's own limit is what has stopped the work and the company has money left.", input: { agentId: Id, amountCents: z.number().int().min(0), reason: z.string().min(1).max(500) }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/supervision/agents/${a.agentId}/budget`, { amountCents: a.amountCents, reason: a.reason }) }),
  define({ name: "record_finding", title: "Record a finding", description: "One sentence about one thing, written for the operator: what is wrong (severity stuck or wrong) and, when you fixed it, what you did (resolution, and the action id that did it). A finding on a task becomes the task's sentence until a person or a fix clears it.", input: { taskId: Id.optional(), agentId: Id.optional(), summary: z.string().min(1).max(500), cause: z.string().optional(), severity: z.enum(["info", "stuck", "wrong"]).optional(), resolution: z.string().max(500).optional(), resolvedByActionId: Id.optional() }, claims: ["supervision:act"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/supervision/findings", a) }),
  // P10c R13: a project is bounded work, so the fields that bound it are required rather than suggested. The walk
  // on 2026-10-24 opened four projects through this tool, named after metrics, with no dates, and twenty-eight
  // tasks went into them in one evening.
  define({ name: "create_project", title: "Create project", description: "Open a project for a bounded piece of work: when it starts and when it ends. Give a target date only when something outside this company fixes the day; leave it out when nothing does. An invented date is a promise the board then reports as real. Where you give one, it must be on or after the start date. Give parentProjectId to put it under a larger project; that nesting is one level deep. The key that prefixes its task identifiers is derived from the name unless you choose one (two to six letters, never digits). You lead it unless you name another agent.", input: { name: z.string().min(1).max(120), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A calendar date, YYYY-MM-DD"), targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A calendar date, YYYY-MM-DD").optional(), key: z.string().regex(/^[A-Z]{2,6}$/, "Two to six uppercase letters, no digits").optional(), parentProjectId: Id.optional(), leadAgentId: Id.optional() }, claims: ["delegation:tasks:create"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/projects", a) }),
  /*
   * P4.1: the five verbs that work a case.
   *
   * Every one is a company case route, and every rule is in `services/pipelines.ts`: the claim is one
   * conditional update, the move checks the edge, the block writes a row, and the close writes the
   * resolution. Nothing here decides anything. A second copy of the edge check in this layer would be a
   * second opinion for the server to disagree with.
   *
   * The claims say what the tool does. No case route checks a claim today, so these are a declaration and
   * not a gate.
   */
  define({ name: "read_case_context", title: "Read a case", description: "Everything you need to work one case, in one read: the case, its pipeline and current stage, the stages it may move to, its timeline, its documents and its children. Read this before you claim it and before you move it. The stage ids this answers are the ones move_case takes.", input: { caseId: Id }, claims: ["cases:read"], sideEffect: "read", call: (a, api, env) => api("GET", company(env, `/cases/${a.caseId}/context-pack`)) }),
  define({ name: "claim_case", title: "Claim a case", description: "Take a case, so no second agent starts the same work. A case somebody else already holds is refused. Claim it before you do anything to it.", input: { caseId: Id }, claims: ["cases:write"], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/cases/${a.caseId}/claim`), { agentId: env.agentId }) }),
  /**
   * The move, and the one refusal this tool shapes.
   *
   * A case moves only along an edge somebody drew. The server refuses any other move with a sentence that
   * names both stages. The tool throws that sentence, so the model reads what was refused rather than a
   * code it has to guess at.
   */
  define({ name: "move_case", title: "Move a case", description: "Move a case to the next stage. Give the note that says what the stage you are leaving finished. A case moves only along an edge somebody drew: read_case_context lists the stages it may move to. Any other move is refused, and the refusal names both stages. Move it when the work of the current stage is done. Give waitingOn when the move hands the work to somebody outside this company, named the way you would say it to a person: the queue then shows who holds it and since when. Send waitingOn as null on the move that takes it back.", input: { caseId: Id, toStageId: Id, note: z.string().max(2000).default(""), waitingOn: z.string().max(200).optional().nullable() }, claims: ["cases:write"], sideEffect: "write", call: async (a, api, env) => {
    try {
      return await api("POST", company(env, `/cases/${a.caseId}/transition`), { toStageId: a.toStageId, note: a.note, ...(a.waitingOn === undefined ? {} : { waitingOn: a.waitingOn }) });
    } catch (err) {
      const sentence = refusalSentence(err);
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  define({ name: "block_case", title: "Block a case", description: "Say what is in the way, so the case stops in the open and everybody can see why. Give the cause in a few words and the detail in a sentence a person can act on. Say in the detail what would clear it.", input: { caseId: Id, cause: z.string().min(1).max(60), detail: z.string().max(2000).default("") }, claims: ["cases:write"], sideEffect: "write", call: (a, api, env) => api("POST", company(env, `/cases/${a.caseId}/blockers`), { cause: a.cause, detail: a.detail }) }),
  // `resolution` is required here and optional on the route. The tool is where the model is told to write the
  // sentence; the server still accepts a close that carries none, because a person closing one by hand may.
  // A deliverable's resolve is the act a rule holds. The 409 says the act waits for a person. The server links the
  // approval to the agent's task, so the model does not block the task itself and goes on with its other cases.
  define({ name: "resolve_case", title: "Resolve a case", description: "Finish a case with a sentence saying how it was finished. \"Done\" says nothing a reader can use. Name what you did and what the person asking for it now has. Resolving a deliverable sends it out. When a person must approve that first, the refusal says so. Your task then shows the approval to the person, and you are woken when they approve. Do not block your task for it. Go on with your other cases.", input: { caseId: Id, resolution: z.string().min(1).max(5000) }, claims: ["cases:write"], sideEffect: "write", call: async (a, api, env) => {
    try {
      return await api("POST", company(env, `/cases/${a.caseId}/resolve`), { resolution: a.resolution });
    } catch (err) {
      const sentence = refusalSentence(err);
      if (sentence) throw new Error(sentence);
      throw err;
    }
  } }),
  /*
   * Spec section 3: an agent writes the type it was told to write.
   *
   * A document is work product. Published work lists only work items of a type the solution declared, so the
   * agent that makes a deliverable files one. The run prompt names the function id and each type id.
   */
  define({ name: "file_case", title: "File a work item", description: "File one work item under your business function. Give deliverableTypeId when the work is something the function sends out: your prompt names each type, its id and its fields. Fill every required field. The description is the deliverable itself, in full, as the reader receives it. Never a note about the work. File one per finished piece, then resolve_case sends it out. Filing a card that is already open updates it. The answer then carries reused: true. A check that changed nothing files nothing.", input: { title: z.string().min(1).max(200), description: z.string().max(50_000).default(""), businessFunctionId: Id, deliverableTypeId: Id.optional(), fields: z.record(z.string(), z.unknown()).default({}) }, claims: ["cases:write"], sideEffect: "write", call: (a, api, env) => api("POST", company(env, "/cases"), a) }),
  /*
   * Task 2.5: the lead proposes rules from the person's answers. The proposal waits in Waiting on you until the
   * person accepts it or removes it. The server refuses a proposal with no reason.
   */
  define({
    name: "propose_rule",
    title: "Propose a rule",
    description:
      "Propose one rule for your team. Only the person makes it a rule. It waits on the person until they accept it or remove it. Propose only a limit the person stated in words, or a check the work needs that no rule or guardrail covers. Never restate a guardrail or a rule the team already has. Write the rule as one sentence. Give the reason: what the person said, or what the work needs. Give act only when the rule holds one kind of act. Give businessFunctionId for your team's function. Leave it out for a rule for every team.",
    input: { text: z.string().min(1).max(500), reason: z.string().min(1).max(1000), act: z.enum(ACT_KINDS).optional(), businessFunctionId: Id.optional() },
    claims: ["governance:approvals:request"],
    sideEffect: "write",
    call: (a, api) => api("POST", "/api/v1/agents/me/rules", a),
  }),
  define({ name: "api_request", title: "API request", description: "A Hindsight OS API call under /api/v1 with your key. Your key reaches the routes these tools use; the operator's own routes answer operator_only.", input: { method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), path: z.string().min(1), body: z.record(z.string(), z.unknown()).optional() }, claims: ["api:call"], sideEffect: "write", call: (a, api) => api(a.method, a.path, a.body) }),
]);

export const liveTools = () => CATALOG.filter((t) => !t.stub);
