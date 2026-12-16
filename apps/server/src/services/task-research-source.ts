import { accessRequests, runs, tasks, taskNamespaces, agents, toolApplications, toolConnections, toolCallEvents, toolCatalogEntries, toolInvocations, type Executor } from "@hindsight-os/db";
import type { RequiredResearchSource } from "@hindsight-os/shared";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { mailRecipient } from "../repos/mail-recipient";
import { findRequestThreadBySource } from "../repos/request-threads";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, ValidationError } from "../errors";
import type { ToolInvocationsService } from "./tool-invocations";

export type ResearchPermissions = Pick<ToolInvocationsService, "canUseObservation" | "listForAgent">;

async function scopedRequest(db: Executor, companyId: string, teamId: string | null, taskId: string, requestId: string, assignee?: string | null) {
  const [request] = await db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, requestId)));
  if (!teamId || request?.teamId !== teamId) throw new ValidationError("Choose a source available to this task's team.");
  const thread = await findRequestThreadBySource(db, companyId, { kind: "access_request", id: requestId });
  const [origin] = request.sourceRunId ? await db.select({ id: runs.taskId }).from(runs)
    .where(and(eq(runs.companyId, companyId), eq(runs.id, request.sourceRunId))) : [];
  const origins = [thread?.sourceTaskId, origin?.id, request.taskId].filter((id): id is string => !!id);
  const audience = await db.select({ recipient: mailRecipient, agent: tasks.conversationAgentId }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, origins)));
  const [target] = await db.select({ recipient: mailRecipient, agent: tasks.conversationAgentId, assignee: tasks.assigneeId, kind: tasks.assigneeKind })
    .from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  const agentId = assignee === undefined ? target?.kind === "agent" ? target.assignee : null : assignee;
  const [agent] = agentId ? await db.select({ teamId: agents.teamId }).from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))) : [];
  if (!target || (agentId && agent?.teamId !== teamId) || (thread?.recipientUserId && (target.recipient !== thread.recipientUserId || target.agent !== agentId || target.agent !== thread.ownerAgentId)) ||
    audience.some(row => (row.recipient && row.recipient !== target.recipient) || (row.agent && (row.agent !== target.agent || row.agent !== agentId))))
    throw new ValidationError("Choose a source shared with this task's audience and assignee.");
  return { request, agentId };
}

async function queryTool(db: Executor, request: typeof accessRequests.$inferSelect) {
  const check = request.lastCheck;
  if (!check?.connectionId || !check.observationRef || check.status !== "verified") return;
  const [entry] = await db.select({ name: toolCatalogEntries.name, id: toolCatalogEntries.id, schema: toolCatalogEntries.inputSchema, provider: toolApplications.key })
    .from(toolInvocations).innerJoin(toolCatalogEntries, and(eq(toolCatalogEntries.id, toolInvocations.catalogEntryId),
      eq(toolCatalogEntries.versionHash, toolInvocations.catalogVersionHash), eq(toolCatalogEntries.connectionId, check.connectionId), eq(toolCatalogEntries.status, "active"), eq(toolCatalogEntries.riskLevel, "read")))
    .innerJoin(toolConnections, and(eq(toolConnections.id, check.connectionId), eq(toolConnections.enabled, true)))
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolInvocations.companyId, request.companyId), eq(toolInvocations.id, check.observationRef), eq(toolInvocations.status, "succeeded")));
  if (entry && entry.provider !== "composio" && acceptsResearchQuestion(entry.schema)) return entry;
}

export function acceptsResearchQuestion(schema: Record<string, unknown>) {
  const properties = schema.properties as Record<string, { type?: string } | null> | undefined;
  return properties?.query?.type === "string" && (!Array.isArray(schema.required) || schema.required.every(key => key === "query"));
}

const queryToolNeeded = "Choose an enabled read tool that accepts a query, verify access with that tool, then attach its access request to this task.";
export async function validateResearchSource(db: Executor, companyId: string, teamId: string | null, taskId: string, source: RequiredResearchSource, permissions?: ResearchPermissions, assignee?: string | null) {
  const { request, agentId } = await scopedRequest(db, companyId, teamId, taskId, source.requestId, assignee);
  if (request.status !== "pending") {
    const tool = request.status === "connected" && await queryTool(db, request);
    if (!tool) throw new ValidationError(queryToolNeeded);
    if (agentId && !(await permissions?.listForAgent(companyId, agentId))?.some(item => item.name === tool.name))
      throw new ValidationError("Grant this assignee the source’s read tool or assign the research to an agent with access.");
  }
}

export async function researchSourceInstructions(db: Executor, companyId: string, teamId: string | null, agentId: string, taskId: string, source: RequiredResearchSource, permissions?: ResearchPermissions) {
  const { request } = await scopedRequest(db, companyId, teamId, taskId, source.requestId, agentId);
  if (request.status === "pending") return "Access to the required research source is pending verification.";
  const entry = await queryTool(db, request);
  if (entry && !(await permissions?.listForAgent(companyId, agentId))?.some(tool => tool.name === entry.name))
    return "Your current permissions do not include the required research tool. Ask for its read grant or reassign the task to an authorized agent.";
  return entry ? `Call ${entry.name} with query ${JSON.stringify(source.question)}. Record the findings in the task. If delegating this research, set delegateResearch on the child task.` : queryToolNeeded;
}

export async function requireResearchRead(db: Executor, task: typeof tasks.$inferSelect, permissions?: ResearchPermissions) {
  const source = task.requiredSource;
  if (!source) return;
  const [namespace] = task.issuingNamespaceId ? await db.select({ teamId: taskNamespaces.teamId }).from(taskNamespaces)
    .where(and(eq(taskNamespaces.companyId, task.companyId), eq(taskNamespaces.id, task.issuingNamespaceId))) : [];
  const { request } = await scopedRequest(db, task.companyId, namespace?.teamId ?? null, task.id, source.requestId);
  if (request.status === "pending") throw new ConflictError("The required research source is awaiting verified access.", { code: "required_source_pending", requestId: source.requestId });
  const entry = await queryTool(db, request);
  const check = request.lastCheck;
  if (!entry || request.status !== "connected" || !check?.connectionId || !check.observationRef) throw new ConflictError(queryToolNeeded, { code: "required_source_unavailable", requestId: source.requestId });
  // A delegated research task explicitly carries the same question. Other children's reads cannot finish this task.
  const childIds = sql`(with recursive delegated(id) as (
    select ${task.id}::uuid
    union select child.id from ${tasks} child join delegated parent on child.parent_task_id = parent.id
    where child.company_id = ${task.companyId} and child.required_source = ${JSON.stringify(source)}::jsonb
  ) select id from delegated)`;
  const calls = await db.select({ invocation: toolInvocations }).from(toolInvocations).innerJoin(toolCallEvents,
    and(eq(toolCallEvents.invocationId, toolInvocations.id), eq(toolCallEvents.kind, "upstream_finished")))
    .where(and(eq(toolInvocations.companyId, task.companyId), eq(toolInvocations.connectionId, check.connectionId),
      ne(toolInvocations.id, check.observationRef), eq(toolInvocations.catalogEntryId, entry.id), eq(toolInvocations.status, "succeeded"), gt(toolInvocations.startedAt, new Date(check.checkedAt)),
      inArray(toolInvocations.taskId, childIds),
      check.accountId ? sql`${toolCallEvents.data}->'accessObservation'->>'accountId' = ${check.accountId}` : undefined,
      check.identityId ? sql`${toolCallEvents.data}->'accessObservation'->>'identityId' = ${check.identityId}` : undefined,
      eq(toolInvocations.argumentsHash, canonicalArgumentsHash({ query: source.question })),
      sql`${toolCallEvents.data}->'accessObservation'->>'kind' = 'read'`,
      sql`${toolCallEvents.data}->'accessObservation'->>'resourceId' = ${check.observed}`,
      sql`${toolCallEvents.data}->'accessObservation'->>'service' = ${check.observedService ?? check.service ?? request.identity}`));
  for (const { invocation } of calls) {
    if (!invocation.agentId || !invocation.runId || !invocation.taskId) continue;
    if (await permissions?.canUseObservation({ companyId: task.companyId, agentId: invocation.agentId,
      taskId: invocation.taskId, runId: invocation.runId, invocationId: invocation.id, unboundService: null }, db)) return;
  }
  throw new ConflictError("Read the required source using the task's research question before completing this work.", {
    code: "required_source_unread", requestId: source.requestId, question: source.question,
  });
}
