import { accessRequestDependents, accessRequests, tasks, toolCallEvents, toolCatalogEntries, toolInvocations, type Executor } from "@hindsight-os/db";
import type { RequiredResearchSource } from "@hindsight-os/shared";
import { and, eq, gt, inArray, or, sql } from "drizzle-orm";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, ValidationError } from "../errors";
import type { ToolInvocationsService } from "./tool-invocations";

export type ResearchPermissions = Pick<ToolInvocationsService, "canUseObservation">;

export async function subscribeResearchTask(db: Executor, companyId: string, teamId: string | null, taskId: string, source: RequiredResearchSource) {
  const [request] = await db.select({ teamId: accessRequests.teamId }).from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, source.requestId)));
  if (!teamId || !request || request.teamId !== teamId) throw new ValidationError("Choose an access request belonging to the task's team.");
  await db.insert(accessRequestDependents).values({ requestId: source.requestId, taskId }).onConflictDoNothing();
}

/** Include the callable name in the task itself, including for a new assignee who never saw the setup conversation. */
export async function researchSourceInstructions(db: Executor, companyId: string, teamId: string | null, source: RequiredResearchSource) {
  const [row] = await db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, source.requestId)));
  if (!teamId || !row || row.teamId !== teamId) return "This task's required research source needs a grant for this team.";
  const check = row.lastCheck;
  const [entry] = row.status === "connected" && check?.observationRef && check.connectionId ? await db
    .select({ name: toolCatalogEntries.name }).from(toolInvocations).innerJoin(toolCatalogEntries,
      and(eq(toolCatalogEntries.id, toolInvocations.catalogEntryId), eq(toolCatalogEntries.companyId, companyId),
        eq(toolCatalogEntries.connectionId, check.connectionId), eq(toolCatalogEntries.status, "active")))
    .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.id, check.observationRef))) : [];
  const path = entry ? `Call ${entry.name} with query` : "Consult the verified connection for this request with query";
  return `Required research source ${source.requestId} (resource ${row.target?.resourceId ?? row.account}). ${path}: ${JSON.stringify(source.question)}. Record the findings in the task. If you delegate this research, give the research subtask the same requiredSource.`;
}

export async function requireResearchRead(db: Executor, task: typeof tasks.$inferSelect, permissions?: ResearchPermissions) {
  const source = task.requiredSource;
  if (!source) return;
  const [request] = await db.select().from(accessRequests).where(and(eq(accessRequests.id, source.requestId),
    eq(accessRequests.companyId, task.companyId)));
  const check = request?.lastCheck;
  if (request?.status !== "connected" || check?.status !== "verified" || !check.connectionId || !check.observationRef)
    throw new ConflictError("The required research source is awaiting verified access.", { code: "required_source_pending", requestId: source.requestId });
  // A delegated research task explicitly carries the same question. Other children's reads cannot finish this task.
  const childIds = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, task.companyId),
    eq(tasks.parentTaskId, task.id), eq(tasks.requiredSource, source)));
  const calls = await db.select({ invocation: toolInvocations }).from(toolInvocations).innerJoin(toolCallEvents,
    and(eq(toolCallEvents.invocationId, toolInvocations.id), eq(toolCallEvents.kind, "upstream_finished")))
    .where(and(eq(toolInvocations.companyId, task.companyId), eq(toolInvocations.connectionId, check.connectionId),
      eq(toolInvocations.status, "succeeded"), gt(toolInvocations.startedAt, new Date(check.checkedAt)),
      or(eq(toolInvocations.taskId, task.id), inArray(toolInvocations.taskId, childIds)),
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
