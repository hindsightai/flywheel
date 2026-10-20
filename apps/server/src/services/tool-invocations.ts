import { newId, type Database } from "@hindsight-os/db";
import type { AgentTool, AgentToolResult, ToolAuditEvent, ToolInvocationDetail, ToolInvocationSummary, ToolPolicyDecision, ToolRiskLevel } from "@hindsight-os/shared";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { NotFoundError } from "../errors";
import type { Logger } from "../log";
import type { McpSession } from "../mcp/client";
import { insertActivity } from "../repos/task-activity";
import { insertAuditEvent, listAuditEvents, type NewToolAuditEventRow, type ToolAuditEventRow } from "../repos/tool-audit-events";
import { insertCallEvent, listCallEvents, type ToolCallEventKind } from "../repos/tool-call-events";
import { findEntryByNameWithApplication } from "../repos/tool-catalog-entries";
import { findInvocation, insertInvocation, listInvocations, updateInvocation, type InvocationFilter, type NewToolInvocationRow, type ToolInvocationView } from "../repos/tool-invocations";
import { sanitizeFailure, type ToolConnectionsService } from "./tool-connections";
import type { ToolPoliciesService } from "./tool-policies";
import type { ToolProfilesService } from "./tool-profiles";
import type { SecretsService } from "./secrets";
import { sentences } from "./sentences";

export interface ToolInvocationsDeps {
  db: Database;
  log: Logger;
  /** The one decision, called with the counters this path read. There is no second rulebook reader. */
  toolPolicies: Pick<ToolPoliciesService, "decide" | "consume" | "counters">;
  /** The catalog, the credential check, and the session. The connector seam is chosen once, in `app.ts`. */
  toolConnections: Pick<ToolConnectionsService, "callableCatalog" | "missingCredentials" | "openCallSession">;
  /** What this agent may call, computed from the same decision the call is decided by. */
  toolProfiles: Pick<ToolProfilesService, "effectiveTools">;
  secrets: Pick<SecretsService, "resolveForTool">;
}

export interface InvokeInput {
  companyId: string;
  agentId: string;
  runId: string;
  taskId: string | null;
  /** The harness-facing name: `<applicationKey>__<toolName>`. */
  name: string;
  arguments: Record<string, unknown>;
}

/** Long enough for a slow upstream, short enough that a hung connection does not hold a request open forever. */
const CALL_TIMEOUT_MS = 30_000;

/** What an argument object looked like, without being it. The arguments themselves are never stored. */
function summarize(value: Record<string, unknown>): { keys: string[]; bytes: number } {
  return { keys: Object.keys(value).slice(0, 50), bytes: Buffer.byteLength(JSON.stringify(value) ?? "null") };
}

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "null");

/** A deadline the fake and the real connector both obey, because neither has to know about it. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new DeadlineExceeded()), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class DeadlineExceeded extends Error {
  constructor() {
    super("timeout");
    this.name = "DeadlineExceeded";
  }
}

export function createToolInvocationsService(deps: ToolInvocationsDeps) {
  const { db } = deps;

  const summaryView = (view: ToolInvocationView): ToolInvocationSummary => ({
    id: view.row.id,
    companyId: view.row.companyId,
    toolName: view.row.toolName,
    connectionId: view.row.connectionId,
    connectionName: view.connectionName,
    agentId: view.row.agentId,
    runId: view.row.runId,
    taskId: view.row.taskId,
    status: view.row.status,
    decision: (view.row.decision as ToolPolicyDecision | null) ?? null,
    reason: (view.row.reason as ToolInvocationSummary["reason"]) ?? null,
    policyIds: view.row.policyIds,
    argumentsSummary: view.row.argumentsSummary ?? null,
    resultBytes: view.row.resultBytes,
    errorCode: view.row.errorCode,
    latencyMs: view.row.latencyMs,
    startedAt: view.row.startedAt?.toISOString() ?? null,
    completedAt: view.row.completedAt?.toISOString() ?? null,
    createdAt: view.row.createdAt.toISOString(),
  });

  const auditView = (row: ToolAuditEventRow): ToolAuditEvent => ({
    id: row.id,
    companyId: row.companyId,
    type: row.type as ToolAuditEvent["type"],
    outcome: row.outcome as ToolAuditEvent["outcome"],
    actor: row.actorKind && row.actorId ? `${row.actorKind}:${row.actorId}` : null,
    connectionId: row.connectionId,
    toolName: row.toolName,
    invocationId: row.invocationId,
    reasonCode: row.reasonCode,
    details: row.details,
    createdAt: row.createdAt.toISOString(),
  });

  /** One audit row, with the agent as the actor on every one of them: a call always has a caller. */
  const audit = (input: Omit<NewToolAuditEventRow, "id">) => insertAuditEvent(db, { id: newId(), ...input });

  const service = {
    // ---- What the agent sees ----

    /**
     * The tools this agent may call right now. Built from `effectiveTools`, which filters the catalog through the
     * very decision a call is decided by, so the list and the call cannot disagree: a tool that would be refused is
     * not offered, and a tool that would ask for approval *is* — hiding that one would make the agent work around a
     * fence it cannot see. Nothing here carries a credential; a connection's name is the most it says about one.
     */
    async listForAgent(companyId: string, agentId: string): Promise<AgentTool[]> {
      const [allowed, catalog] = await Promise.all([deps.toolProfiles.effectiveTools(companyId, agentId), deps.toolConnections.callableCatalog(companyId)]);
      const ids = new Set(allowed.map((entry) => entry.id));
      return catalog
        .filter((item) => ids.has(item.entry.id))
        .map((item) => ({
          name: item.entry.name,
          title: item.entry.title ?? item.entry.toolName,
          description: item.entry.description,
          inputSchema: item.entry.inputSchema,
          riskLevel: item.entry.riskLevel,
          connectionName: item.connectionName,
        }));
    },

    /**
     * The one place a tool call happens. Six steps, each of them recorded, so a call that stopped half way reads
     * back as the story of where it stopped:
     *   1. find the catalog entry (unknown name → denied, recorded, no session)
     *   2. decide — `toolPolicies.decide`, the same function the operator's "what would happen" page calls, with
     *      the counters this path read a moment ago
     *   3. consume the rate limit *only* once the decision was allow: a denial must not spend the agent's window
     *   4. resolve the credentials (missing required key → failed, recorded, no session)
     *   5. call upstream with a deadline
     *   6. redact, record, answer
     * Nothing here returns a credential, writes one to a log, or puts one in an error message, and the arguments
     * and the result are stored as their shape and their size and never as themselves.
     */
    async invoke(input: InvokeInput): Promise<AgentToolResult> {
      const now = new Date();
      const argumentsHash = canonicalArgumentsHash(input.arguments);
      const argumentsSummary = summarize(input.arguments);
      const base = {
        companyId: input.companyId,
        toolName: input.name,
        agentId: input.agentId,
        runId: input.runId,
        taskId: input.taskId,
        argumentsHash,
        argumentsSummary,
      };
      let seq = 0;
      const step = (invocationId: string, kind: ToolCallEventKind, data?: Record<string, unknown>) => {
        seq += 1;
        return insertCallEvent(db, { companyId: input.companyId, invocationId, seq, kind, ...(data ? { data } : {}) });
      };

      // 1. The tool itself. An unknown name is a refusal like any other, recorded like any other: an agent that
      //    guessed at a name should be able to see that it did, and nothing upstream is touched.
      const found = await findEntryByNameWithApplication(db, input.companyId, input.name);
      if (!found) {
        const row = await insertInvocation(db, { id: newId(), ...base, status: "denied", decision: "deny", errorCode: "unknown_tool", completedAt: now });
        await step(row.id, "denied", { errorCode: "unknown_tool" });
        await audit({ companyId: input.companyId, type: "call_denied", outcome: "denied", actorKind: "agent", actorId: input.agentId, toolName: input.name, invocationId: row.id, reasonCode: "unknown_tool", details: {} });
        return { status: "denied", message: sentences.toolDenied(input.name), result: null, invocationId: row.id, retryAt: null };
      }

      const invocation = await insertInvocation(db, {
        id: newId(),
        ...base,
        connectionId: found.row.connectionId,
        catalogEntryId: found.row.id,
        catalogVersionHash: found.row.versionHash,
        status: "pending",
      });
      const riskLevel = found.row.riskLevel as ToolRiskLevel;
      const target = {
        entry: { id: found.row.id, connectionId: found.row.connectionId, applicationKey: found.applicationKey, toolName: found.row.toolName, riskLevel },
        agent: { id: input.agentId },
      };

      // 2. The decision. The counters are read here and spent in step 3, which is the whole reason a refusal costs
      //    the agent nothing: between the read and the spend there is a place to stop.
      const { counters, targets } = await deps.toolPolicies.counters(input.companyId, target, now);
      const context = await deps.toolPolicies.decide(input.companyId, { agentId: input.agentId, catalogEntryId: found.row.id, counters, now });
      const { decision, reason, policyIds, profileIds } = context.decision;
      await updateInvocation(db, input.companyId, invocation.id, { decision, reason, policyIds, profileIds });
      await step(invocation.id, "decided", { decision, reason, policyIds, profileIds });
      await audit({
        companyId: input.companyId,
        type: "policy_decision",
        outcome: decision === "allow" ? "success" : decision === "require_approval" ? "pending" : "denied",
        actorKind: "agent",
        actorId: input.agentId,
        connectionId: found.row.connectionId,
        toolName: input.name,
        invocationId: invocation.id,
        reasonCode: reason,
        details: { decision, policyIds, profileIds },
      });

      const finish = async (patch: Partial<NewToolInvocationRow>): Promise<void> => {
        await updateInvocation(db, input.companyId, invocation.id, { ...patch, completedAt: new Date() });
      };

      if (decision === "deny") {
        // Two refusals, two sentences: the fence a reviewed agent is behind is not the same thing as a rule the
        // operator wrote, and an agent that cannot tell them apart cannot say anything useful about either.
        const message = reason === "tool_class_not_allowed" ? sentences.toolClassNotAllowed(input.name) : sentences.toolDenied(input.name);
        await finish({ status: "denied" });
        await step(invocation.id, "denied", { reason });
        await audit({ companyId: input.companyId, type: "call_denied", outcome: "denied", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: reason, details: { policyIds } });
        // No blocker on the task, deliberately: the agent was told why, it can do something else, and nothing is
        // owed by the operator. A stall sentence is a promise, and there is nothing here to promise.
        return { status: "denied", message, result: null, invocationId: invocation.id, retryAt: null };
      }

      if (decision === "rate_limited") {
        const spent = targets.find((t) => policyIds.includes(t.policyId)) ?? targets[0];
        const retryAt = (spent?.resetAt ?? new Date(now.getTime() + 60_000)).toISOString();
        await finish({ status: "rate_limited", errorCode: "rate_limited" });
        await step(invocation.id, "denied", { reason, retryAt });
        await audit({ companyId: input.companyId, type: "rate_limited", outcome: "denied", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: "rate_limited", details: { policyIds, retryAt } });
        return { status: "rate_limited", message: `You have used up your allowance for ${input.name}. Try again after ${retryAt}.`, result: null, invocationId: invocation.id, retryAt };
      }

      if (decision === "require_approval") {
        // Task 10 turns this into an action request, an approval the operator reads, and a blocker on the task.
        // Until then the call stops here, which is the one thing that must be true either way: nothing is sent.
        await updateInvocation(db, input.companyId, invocation.id, { status: "awaiting_approval" });
        await audit({ companyId: input.companyId, type: "approval_requested", outcome: "pending", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: reason, details: { policyIds } });
        return { status: "awaiting_approval", message: `${input.name} needs the operator's approval. It is with them now; you will be woken when they decide.`, result: null, invocationId: invocation.id, retryAt: null };
      }

      // 3. Spend the window, now that the call is going to happen. One statement per counter (see `consumeCounter`),
      //    so two calls arriving together cannot both take the last slot.
      for (const limit of targets) {
        const verdict = await deps.toolPolicies.consume(input.companyId, limit.policyId, limit.counterKey, limit.windowKind, now);
        if (!verdict.limited) continue;
        const retryAt = verdict.resetAt.toISOString();
        await finish({ status: "rate_limited", decision: "rate_limited", reason: "rate_limited", errorCode: "rate_limited" });
        await step(invocation.id, "denied", { reason: "rate_limited", retryAt });
        await audit({ companyId: input.companyId, type: "rate_limited", outcome: "denied", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: "rate_limited", details: { policyId: limit.policyId, retryAt } });
        return { status: "rate_limited", message: `You have used up your allowance for ${input.name}. Try again after ${retryAt}.`, result: null, invocationId: invocation.id, retryAt };
      }

      // 4. The credentials. A connection whose key the vault has nothing behind fails here, before anything is
      //    opened: "not configured" is an answer the operator can act on and the agent can stop retrying.
      const missing = await deps.toolConnections.missingCredentials(input.companyId, found.row.connectionId);
      if (missing.length > 0) {
        const message = `${input.name} is not configured yet: the operator has not stored ${missing.join(", ")}.`;
        await finish({ status: "failed", errorCode: "missing_secret" });
        await step(invocation.id, "failed", { errorCode: "missing_secret", keys: missing });
        await audit({ companyId: input.companyId, type: "call_failed", outcome: "failure", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: "missing_secret", details: { keys: missing } });
        return { status: "failed", message, result: null, invocationId: invocation.id, retryAt: null };
      }
      const credentials = await deps.secrets.resolveForTool({ companyId: input.companyId, connectionId: found.row.connectionId, agentId: input.agentId, runId: input.runId, taskId: input.taskId });
      if (!credentials.ok) {
        const keys = [...credentials.missing, ...credentials.refused];
        const message = `${input.name} is not configured for you: ${keys.join(", ")} could not be used.`;
        await finish({ status: "failed", errorCode: credentials.refused.length > 0 ? "secret_not_bound" : "missing_secret" });
        await step(invocation.id, "failed", { errorCode: credentials.refused.length > 0 ? "secret_not_bound" : "missing_secret", keys });
        await audit({ companyId: input.companyId, type: "call_failed", outcome: "failure", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: "credential_unavailable", details: { keys } });
        return { status: "failed", message, result: null, invocationId: invocation.id, retryAt: null };
      }
      // The keys and the versions, never a value and never a config path (a path can name a header an operator
      // would not want on a page). `versions` is a map of key → the version number actually used.
      await step(invocation.id, "credential_resolved", { keys: Object.keys(credentials.versions), versions: credentials.versions });

      // 5. Upstream, with a deadline.
      const startedAt = new Date();
      await updateInvocation(db, input.companyId, invocation.id, { status: "executing", startedAt });
      await step(invocation.id, "upstream_started", {});
      await audit({ companyId: input.companyId, type: "call_started", outcome: "pending", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, details: {} });
      let session: McpSession | null = null;
      let result: unknown;
      try {
        session = await withDeadline(deps.toolConnections.openCallSession(input.companyId, found.row.connectionId, credentials.values), CALL_TIMEOUT_MS);
        result = await withDeadline(session.callTool(found.row.toolName, input.arguments), CALL_TIMEOUT_MS);
      } catch (error) {
        const timedOut = error instanceof DeadlineExceeded;
        const errorCode = timedOut ? "timeout" : "upstream_error";
        // Sanitized, not raw: an upstream message can carry a URL with a token in it, and this one is about to be
        // stored, shown on a page, and handed to a model.
        const reasonText = timedOut ? "The tool did not answer in time." : sanitizeFailure(error instanceof Error ? error.message : String(error));
        const latencyMs = Date.now() - startedAt.getTime();
        await finish({ status: "failed", errorCode, latencyMs });
        await step(invocation.id, "failed", { errorCode, reason: reasonText, latencyMs });
        await audit({ companyId: input.companyId, type: "call_failed", outcome: "failure", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: errorCode, details: { reason: reasonText, latencyMs } });
        deps.log.warn("tool call failed", { companyId: input.companyId, invocationId: invocation.id, toolName: input.name, errorCode });
        return { status: "failed", message: timedOut ? reasonText : `${input.name} did not answer successfully: ${reasonText}`, result: null, invocationId: invocation.id, retryAt: null };
      } finally {
        if (session) await session.close().catch(() => undefined);
      }

      // 6. Redact, record, answer. The result goes back to the agent and is never stored — only its size is.
      const latencyMs = Date.now() - startedAt.getTime();
      const resultBytes = bytesOf(result);
      await finish({ status: "succeeded", resultBytes, latencyMs });
      await step(invocation.id, "upstream_finished", { resultBytes, latencyMs });
      await audit({ companyId: input.companyId, type: "call_completed", outcome: "success", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, details: { latencyMs, resultBytes } });
      // One thread entry per call that changed something outside this company, so a person reading the task can see
      // what the agent actually did. A read writes none: the thread is a record of work, not a log of queries.
      if (input.taskId && (riskLevel === "write" || riskLevel === "destructive")) {
        await insertActivity(db, {
          id: newId(),
          companyId: input.companyId,
          taskId: input.taskId,
          actorKind: "agent",
          actorId: input.agentId,
          kind: "tool_call",
          data: { toolName: input.name, riskLevel, connectionName: found.connectionName, invocationId: invocation.id, runId: input.runId },
        });
      }
      deps.log.info("tool call completed", { companyId: input.companyId, invocationId: invocation.id, toolName: input.name, latencyMs });
      return { status: "ok", message: "", result: result ?? null, invocationId: invocation.id, retryAt: null };
    },

    // ---- What the operator reads back ----

    async list(companyId: string, filter: InvocationFilter = {}): Promise<ToolInvocationSummary[]> {
      return (await listInvocations(db, companyId, filter)).map(summaryView);
    },

    /** One call with its steps, which is the only way "where did it stop?" has an answer. */
    async get(companyId: string, id: string): Promise<ToolInvocationDetail> {
      const view = await findInvocation(db, companyId, id);
      if (!view) throw new NotFoundError("No such invocation", { invocationId: id });
      const events = await listCallEvents(db, companyId, id);
      return {
        ...summaryView(view),
        events: events.map((row) => ({ id: row.id, invocationId: row.invocationId, seq: row.seq, kind: row.kind, data: row.data, createdAt: row.createdAt.toISOString() })),
      };
    },

    async auditTrail(companyId: string, filter: { connectionId?: string | undefined; type?: string | undefined; limit?: number | undefined } = {}): Promise<ToolAuditEvent[]> {
      return (await listAuditEvents(db, companyId, filter)).map(auditView);
    },
  };

  return service;
}

export type ToolInvocationsService = ReturnType<typeof createToolInvocationsService>;
