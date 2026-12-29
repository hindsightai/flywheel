import { authorizeMutation } from "../auth/run-authority";
import { settleAgentReviewHandoff } from "../services/settle-agent-review-handoff";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { accessRequests, requestThreadAttempts, requestThreadMessages, requestThreads, toolActionRequests, toolInvocations, type Database, type Executor } from "@hindsightai/db";
import {
  AgentHireByAgent,
  AgentRequestMessage,
  RequestThreadFollowUp,
  AgentHireRequested,
  AgentSecretList,
  ApproveRequestCreate,
  CompanySecretProposal,
  CompanySecretProposalCreate,
  CompanySecretProposalList,
  InteractionAsk,
  NoDecisionRequest,
  TaskInteraction,
  requestOfAsk,
} from "@hindsightai/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { checkpointRefusalWithin, recordCheckpointWithin } from "../services/getting-started";
import { findRunById } from "../repos/runs";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import type { InteractionService, RequestHooks } from "../services/interactions";
import type { SecretProposalService } from "../services/secret-proposals";
import type { SecretsService } from "../services/secrets";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { authorPendingNotice, priorAuthoredRequest, publishAuthoredRequest } from "../services/request-thread-authorship";
import { errorResponse } from "./responses";

const tags = ["Agent (governance)"];

/**
 * Part 3: a checkpoint ask is checked, written and recorded on one transaction. The check refuses an ask that is not
 * the lead's, on the open task of that step.
 */
function checkpointHooks(companyId: string, agentId: string, taskId: string, key: string | undefined): RequestHooks {
  if (!key) return {};
  return {
    checkpoint: key,
    before: (tx) => refuseCheckpoint(tx, companyId, agentId, taskId, key),
    after: (tx, made) => recordCheckpointWithin(tx, companyId, taskId, key, made.id),
  };
}

async function refuseCheckpoint(db: Executor, companyId: string, agentId: string, taskId: string, key: string): Promise<void> {
  const refusal = await checkpointRefusalWithin(db, companyId, agentId, taskId, key);
  if (!refusal) return;
  if (refusal.forbidden) throw new ForbiddenError(refusal.message, { code: "checkpoint_not_the_lead", checkpoint: key });
  throw new ValidationError(refusal.message, { code: "checkpoint_refused", checkpoint: key, fields: [{ path: "checkpoint", message: refusal.message }] });
}

const askRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals",
  tags,
  summary: "Resolve an approval request or return the next step for internal work",
  request: { body: { required: true, content: { "application/json": { schema: ApproveRequestCreate } } } },
  responses: {
    200: { description: "No human request", content: { "application/json": { schema: NoDecisionRequest } } },
    201: { description: "Requested", content: { "application/json": { schema: TaskInteraction } } },
    400: errorResponse("No task to put the request on"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Task not found"),
  },
});

const followUpRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/request-threads/{id}/messages",
  tags,
  summary: "Reply in a request conversation you own",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: RequestThreadFollowUp } } } },
  responses: { 201: { description: "Sent", content: { "application/json": { schema: AgentRequestMessage } } }, 404: errorResponse("Conversation not found") },
});

const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/hires",
  tags,
  summary: "Hire an agent for a role. It starts at once unless a rule holds hires, and no key is returned",
  request: { body: { required: true, content: { "application/json": { schema: AgentHireByAgent } } } },
  responses: {
    201: { description: "Requested", content: { "application/json": { schema: AgentHireRequested } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Task not found"),
  },
});

const askQuestionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/interactions",
  tags,
  summary: "Ask the boss a question, a confirmation, a set of verdicts, or to accept suggested tasks; the task shows that it is waiting, except for a question that does not stop it",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: InteractionAsk } } } },
  responses: {
    201: { description: "Asked", content: { "application/json": { schema: TaskInteraction } } },
    400: errorResponse("A checkpoint for a step that is not open, or on another task"),
    401: errorResponse("No agent key"),
    403: errorResponse("A checkpoint from an agent that is not the lead"),
    404: errorResponse("Task not found"),
    409: errorResponse("The run has a runtime fault, or a held call already asks the boss"),
  },
});

/** Part E, Task E3: the answer to a run that asks the person about a fault in its own runtime. */
export const RUNTIME_FAULT_QUESTION = "The server records this runtime fault and retries the run. Do not ask the boss about it. Stop this run.";
/** Part E, Task E5: the answer to a run that asks the person about a browser fault the server handles. */
export const BROWSER_FAULT_QUESTION = "The server handles this browser fault. Do not ask the boss about a browser profile, a lock, a session or the browser limit. Call browser_start again later, or carry on with other work.";
/** Part E: the answer to a run that asks the person about a call that already waits on its own card. */
export const HELD_CALL_QUESTION = "This call already waits for the boss on its own card. Do not ask about it again. Stop this run.";

/** The kinds of card that ask the person something. Suggested tasks and verdicts on items are about the work. */
const ASKING_KINDS: ReadonlySet<string> = new Set(["questions", "confirmation", "checkbox_confirmation"]);

const withdrawRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/interactions/{id}/withdraw",
  tags,
  summary: "Withdraw your request and explain why in its inbox conversation",
  request: { params: IdParam, body: { required: false, content: { "application/json": {
    schema: z.object({ message: z.string().trim().min(1).max(4000).optional() }),
  } } } },
  responses: {
    200: { description: "Withdrawn", content: { "application/json": { schema: TaskInteraction } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Not the agent that asked"),
    404: errorResponse("Not found"),
    409: errorResponse("Already answered"),
  },
});

const raiseProposalRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/secret-proposals",
  tags,
  summary: "Ask the boss for a credential you need, or for permission to use one the organization already has",
  request: { body: { required: true, content: { "application/json": { schema: CompanySecretProposalCreate } } } },
  responses: {
    201: { description: "Asked", content: { "application/json": { schema: CompanySecretProposal } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("No such key, connection or task"),
    409: errorResponse("The organization already has that key, or you have already asked for it"),
  },
});

const myProposalsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/secret-proposals",
  tags,
  summary: "The credentials you have asked for and where each stands",
  responses: { 200: { description: "Proposals", content: { "application/json": { schema: CompanySecretProposalList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

/** The one place `secrets:metadata:read` is used. There is no sibling that returns a value, and never will be. */
const mySecretsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/secrets",
  tags,
  summary: "Which credentials the organization holds and what each is for — never a value",
  responses: { 200: { description: "Keys and guidance", content: { "application/json": { schema: AgentSecretList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

export interface AgentGovernanceRouteDeps {
  /** Part E, Task E3: the run's recorded fault and the task's held calls are read here. Absent in older tests. */
  db?: Database;
  principal: PrincipalResolver;
  interactions: InteractionService;
  agents: AgentService;
  trust: TrustService;
  secretProposals: SecretProposalService;
  secrets: Pick<SecretsService, "detail">;
}

/**
 * Part E, Task E3: a card asks only about the person's own work. The check reads what the server recorded, and never
 * the words of the question. A run with a runtime fault is refused, because the server handles that fault. A task
 * whose held tool call waits on the person is refused too, because the held card already asks it.
 */
async function refuseSystemQuestion(db: Database, companyId: string, agentId: string, runId: string | null, taskId: string): Promise<void> {
  const run = runId ? await findRunById(db, runId) : null;
  const fault = run && run.companyId === companyId ? run.marks.runtimeFault : undefined;
  if (fault) throw new ConflictError(fault.kind === "browser_profile_locked" || fault.kind === "browser_limit" ? BROWSER_FAULT_QUESTION : RUNTIME_FAULT_QUESTION, { code: "runtime_fault", runId });
  // Only a held call of this agent on this task. Another agent's call, or this agent's call on another task, is no reason.
  const [held] = await db
    .select({ id: toolActionRequests.id })
    .from(toolActionRequests)
    .innerJoin(toolInvocations, eq(toolInvocations.id, toolActionRequests.invocationId))
    .where(and(eq(toolActionRequests.companyId, companyId), eq(toolActionRequests.taskId, taskId), eq(toolInvocations.agentId, agentId), eq(toolActionRequests.status, "pending"), gt(toolActionRequests.expiresAt, new Date())))
    .limit(1);
  if (held) throw new ConflictError(HELD_CALL_QUESTION, { code: "held_call_pending", toolActionRequestId: held.id });
}

/** The governance door: an agent key, no run. A run is bound only when the header happens to be there. */
export function agentGovernanceRoutes(deps: AgentGovernanceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(followUpRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    if (!deps.db) throw new NotFoundError("Conversation not found");
    const draft = { ...c.req.valid("json"), threadId: c.req.valid("param").id };
    const [target] = await deps.db.select({ taskId: requestThreads.sourceTaskId }).from(requestThreads).where(and(
      eq(requestThreads.companyId, p.companyId), eq(requestThreads.id, draft.threadId), eq(requestThreads.ownerAgentId, p.agentId),
    ));
    if (!target) throw new NotFoundError("Conversation not found");
    if (target.taskId) await deps.trust.assertInsideBoundary(p, { taskId: target.taskId });
    const author = { companyId: p.companyId, agentId: p.agentId, taskId: target.taskId };
    if (draft.disposition || draft.replacementThreadId) return c.json(await settleAgentReviewHandoff(deps.db, author, draft), 201);
    if (draft.beginRework) return c.json(await deps.interactions.startFeedbackRework(author, draft), 201);
    const result = await deps.db.transaction(async (tx) => {
      await authorizeMutation(tx, p, { companyId: p.companyId, taskIds: [target.taskId], standing: true });
      if (draft.authorAttemptId) return authorPendingNotice(tx, author, draft, draft.threadId, draft.authorAttemptId);
      const prior = await priorAuthoredRequest(tx, author, draft, null);
      if (prior) return prior;
      // A verifier can answer the owner's last message once. Further verification updates
      // go through the source transition, which records the result and resumes the work.
      const [turn] = await tx.select({ kind: requestThreadAttempts.sourceKind, decidedAt: accessRequests.decidedAt }).from(requestThreadAttempts)
        .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
        .leftJoin(accessRequests, and(eq(accessRequests.companyId, p.companyId), eq(requestThreadAttempts.sourceKind, "access_request"),
          sql`${accessRequests.id}::text = ${requestThreadAttempts.sourceId}`))
        .where(eq(requestThreadAttempts.threadId, draft.threadId)).orderBy(desc(requestThreadMessages.sequence)).limit(1);
      if (turn?.kind === "access_request") {
        const [latest] = await tx.select({ sender: requestThreadMessages.sender, at: requestThreadMessages.createdAt }).from(requestThreadMessages)
          .where(and(eq(requestThreadMessages.threadId, draft.threadId), sql`${requestThreadMessages.sender}->>'kind' in ('agent','user')`))
          .orderBy(desc(requestThreadMessages.sequence)).limit(1);
        if (latest?.sender.kind !== "user" || (turn.decidedAt && latest.at <= turn.decidedAt))
          throw new ConflictError("The access conversation already has a response. Record the access check through verify_access.");
      }
      return publishAuthoredRequest(tx, author, draft);
    });
    return c.json({ threadId: result.threadId, messageId: result.messageId }, 201);
  });
  app.openapi(askRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    const body = c.req.valid("json");
    /*
     * Task 3.15: every request has a task. It goes on the first task named, or on the run's task. A request with
     * neither has nowhere to wait, so it is refused with the fix.
     */
    const taskId = body.taskIds[0] ?? p.taskId ?? null;
    if (!taskId) throw new ValidationError("Name the task this approval is for in taskIds, or ask from a run on a task.", { fields: [{ path: "taskIds", message: "Name the task this approval is for" }] });
    await deps.trust.assertInsideBoundary(p, { taskId });
    const request = await deps.interactions.requestFromAgent(
      p.companyId,
      p.agentId,
      taskId,
      p.runId,
      {
        title: body.title,
        ...(body.decisionScope && { decisionScope: body.decisionScope }),
        ...(body.amendment && { amendment: body.amendment }),
        ...(body.independentPurpose ? { independentPurpose: body.independentPurpose } : {}),
        ...(body.decisionKey ? { decisionKey: body.decisionKey } : {}),
        ...(body.rationale ? { detail: body.rationale } : {}),
        ...(body.subject.kind !== "unrenderable" ? { subject: body.subject } : {}),
        ...(body.attachments.length > 0 ? { attachments: body.attachments } : {}),
      },
      { ...checkpointHooks(p.companyId, p.agentId, taskId, body.checkpoint), draft: body.draft, replacesAttemptId: body.replacesAttemptId },
    );
    return "id" in request ? c.json(request, 201) : c.json(request, 200);
  });
  // Asking needs no claim. It is always on.
  app.openapi(askQuestionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const taskId = c.req.valid("param").id;
    await deps.trust.assertInsideBoundary(p, { taskId });
    const body = c.req.valid("json");
    if (deps.db && ASKING_KINDS.has(body.kind)) await refuseSystemQuestion(deps.db, p.companyId, p.agentId, p.runId, taskId);
    const checkpoint = body.kind === "questions" ? body.payload.checkpoint : undefined;
    if (!checkpoint) return c.json(await deps.interactions.ask(p.companyId, p.agentId, taskId, p.runId, requestOfAsk(body), body.draft ? { draft: body.draft } : undefined), 201);
    // Part 3: a checkpoint is what the step waits for, so the task always waits on the boss's answer.
    const asked = await deps.interactions.ask(p.companyId, p.agentId, taskId, p.runId, requestOfAsk({ ...body, payload: { ...body.payload, stopsTheTask: true } } as typeof body), { ...checkpointHooks(p.companyId, p.agentId, taskId, checkpoint), draft: body.draft });
    return c.json(asked, 201);
  });
  app.openapi(withdrawRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.interactions.withdraw(p.companyId, c.req.valid("param").id, p.agentId, c.req.valid("json")?.message), 200);
  });
  app.openapi(raiseProposalRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.secretProposals.raise(p, c.req.valid("json")), 201);
  });
  app.openapi(myProposalsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    return c.json({ items: await deps.secretProposals.mine(p.companyId, p.agentId) }, 200);
  });
  app.openapi(mySecretsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["secrets:metadata:read"]);
    // Key, name and what it is for. The fingerprint, the version and the rotation date stay on the operator's page:
    // an agent decides nothing from them, and `AgentSecret` has no field one could be put in.
    const items = (await deps.secrets.detail(p.companyId)).map((secret) => ({ key: secret.key, name: secret.name, usageGuidance: secret.description }));
    return c.json({ items }, 200);
  });
  app.openapi(hireRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["delegation:agents:create"]);
    return c.json(await deps.agents.hireByAgent(p.companyId, { kind: "agent", id: p.agentId, runId: p.runId }, c.req.valid("json")), 201);
  });
  return app;
}
