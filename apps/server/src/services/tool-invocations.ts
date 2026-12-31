import type { StageMoves } from "./stage-moves";
import type { AssignedRead } from "./settle-assigned-access-read";
import type { TaskService, TaskHoldSeam } from "./tasks";
import { claimDeliveryCall, recordDeliveryBlocker, resolveDeliveryExecutionTask, verifyDeliveryResult } from "./delivery-calls";
import { and, eq } from "drizzle-orm";
import { agents, toolActionRequests, toolInvocations, toolConnections, namespacedId, newId, type Database, type Executor } from "@hindsightai/db";
import type { AgentTool, PermissionSource, AgentToolResult, ToolAuditEvent, ToolInvocationDetail, ToolInvocationSummary, ToolEffect, ToolPermission, ToolPolicyDecision, ToolDecisionReason, ToolRiskLevel } from "@hindsightai/shared";
import { explainHoldInstruction, toolEffect } from "@hindsightai/shared";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { authorizeMutation } from "../auth/run-authority";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { ResourceAccessDenied } from "../mcp/resource-access-denied";
import type { McpSession } from "../mcp/client";
import { insertActivity } from "../repos/task-activity";
import { insertAuditEvent, listAuditEvents, type NewToolAuditEventRow, type ToolAuditEventRow } from "../repos/tool-audit-events";
import { insertCallEvent, listCallEvents, type ToolCallEventKind } from "../repos/tool-call-events";
import { scopeOfCall, type CallScope } from "../repos/function-of-task";
import { type ToolCatalogEntryWithApplication, findEntryByNameWithApplication, findEntryWithApplication } from "../repos/tool-catalog-entries";
import { findInvocation, insertInvocation, listInvocations, updateInvocation, type InvocationFilter, type NewToolInvocationRow, type ToolInvocationView } from "../repos/tool-invocations";
import { applicationKeyOf, composioCallRisk, composioCallUnreadable, isComposioExecute, refusalOfCall, toolCallLabel, toolNamesAnAllowMustMatch } from "./connection-reach";
import { ElevenLabsError, ElevenLabsTake, matchesElevenLabs } from "./elevenlabs";
import type { AttachmentService } from "./attachments";
import { grantedClaims } from "./trust";
import { BrowserCapacityWait } from "./browser-capacity";
import { providerOfConnection } from "./browsers";
import { isDeepStrictEqual } from "node:util";
import { accessObservation } from "./access-observations";
import { evidenceOf } from "./reading-evidence";
import { type SamplePlace, giveBackPlace, holdsToolCall, NEW_ACT, type ToolCallHold } from "./rule-holds";
import { sanitizeFailure, type ToolConnectionsService } from "./tool-connections";
import { offTools, permissionOfCall, permissionPolicies } from "./tool-permissions";
import type { ToolPoliciesService } from "./tool-policies";
import type { ToolProfilesService } from "./tool-profiles";
import type { SecretsService } from "./secrets";
import { sentences } from "./sentences";

/**
 * What `open` is told when a decision comes back `require_approval`: everything the operator's card has to name and
 * the arguments it has to be able to show, sealed and then replayed verbatim. Declared here rather than in the
 * action-request service because the invocation path is the only caller and this is the shape it already holds.
 */
export interface OpenApprovalInput {
  runId?: string | null;
  companyId: string;
  invocationId: string;
  agentId: string;
  taskId: string | null;
  /** The harness-facing name (`notion__create_page`), which is what the operator reads. */
  name: string;
  connectionId: string;
  connectionName: string;
  /** The application of the tool, such as `composio`. An allow rule names it. */
  applicationKey: string;
  catalogEntryId: string;
  /** What a remembered permission would pin, so the rule stops applying when the tool changes shape. */
  versionHash: string;
  upstreamToolName: string;
  riskLevel: ToolRiskLevel;
  /** What the call does in a person's words, such as "Google Search Console: list sites". Null when unknown. */
  label: string | null;
  arguments: Record<string, unknown>;
  /**
   * The rule that holds the call, when a rule holds it. The approval names it. A rule reads a call only when its
   * permission is Allow, so `changedDecision` is true: only the rule asks. `personAllowed` is false, because a
   * person's Allow row passes the rule. Old payloads can hold other values.
   */
  rule?: (ToolCallHold & { changedDecision: boolean; personAllowed: boolean }) | undefined;
  /** The tool's permission, when the permission held the call. The card names it, and a yes can set it to Allow. */
  permission?: { permission: ToolPermission; source: PermissionSource; effect?: ToolEffect | undefined } | undefined;
  /** The scope of the call. A yes that allows the tool writes a row for each function of it. */
  scope?: CallScope | undefined;
}

/**
 * The approval seam, late-bound in `app.ts` for the same reason the hire approval is: the action-request service
 * executes an approved call through `executeApproved` below, and this path opens a request through it. One of the
 * two references has to be filled in after both exist, and this is the smaller one.
 */
export interface ToolApprovalSeam {
  open(input: OpenApprovalInput): Promise<{ ok: true; task: { id: string; identifier: string } | null } | { ok: false; message: string }>;
}

export interface ToolInvocationsDeps {
  attachments: Pick<AttachmentService, "saveNarrationTake" | "readNarrationTake" | "hasNarrationTake">;
  applyOutcome: StageMoves["applyOutcomeWithin"];
  tasks?: Pick<TaskService, "createWithin">;
  holds?: TaskHoldSeam;
  db: Database;
  log: Logger;
  /** The one decision, called with the counters this path read. There is no second rulebook reader. */
  toolPolicies: Pick<ToolPoliciesService, "decide" | "consume" | "counters">;
  /** The catalog, the credential check, and the session. The connector seam is chosen once, in `app.ts`. */
  toolConnections: Pick<ToolConnectionsService, "callableCatalog" | "missingCredentials" | "openCallSession">;
  /** What this agent may call, computed from the same decision the call is decided by. */
  toolProfiles: Pick<ToolProfilesService, "effectiveTools">;
  secrets: Pick<SecretsService, "resolveForTool">;
  /** Where a `require_approval` decision goes. Filled in by `app.ts` once both services exist. */
  approvals: ToolApprovalSeam;
  settleAssignedRead?: (read: AssignedRead) => Promise<void>;
}

/** Everything steps 4–6 need, whether they run now or after the operator says yes. */
interface ExecutionTarget {
  approvedNarration?: boolean;
  companyId: string;
  agentId: string | null;
  runId: string | null;
  taskId: string | null;
  /** The harness-facing name, for every sentence and every audit row. */
  name: string;
  invocationId: string;
  connectionId: string;
  /** The name the connector is actually called with. */
  applicationKey: string;
  upstreamToolName: string;
  connectionName: string | null;
  riskLevel: ToolRiskLevel;
}

export interface InvokeInput {
  expectedConnectionId?: string | undefined;
  clientRequestId?: string | undefined;
  deliveryWorkProductId?: string | undefined;
  companyId: string;
  agentId: string;
  /**
   * Null when the caller is not inside a run. An agent's own call always has one — `requireRun` sees to that, and
   * an invocation with nothing to audit it against is not an invocation. P5b's outbound MCP gateway is the case
   * where there genuinely is no run: an outside assistant holding a gateway token speaks *as* this agent but is
   * not one of its heartbeats, and `tool_invocations.run_id` has always been nullable for exactly that.
   */
  runId: string | null;
  taskId: string | null;
  /** The harness-facing name: `<applicationKey>__<toolName>`. */
  name: string;
  arguments: Record<string, unknown>;
}

/** Long enough for a slow upstream, short enough that a hung connection does not hold a request open forever. */
const CALL_TIMEOUT_MS = 30_000;
const UNKNOWN_TAKE = "ElevenLabs may have charged for this request. Check the account before requesting another take.";
const NARRATE = "elevenlabs__narrate";
const takeReceipt = (id: string, connectionId: string) => ({ connectionId, downloadPath: `/api/v1/agents/me/tools/takes/${id}` });

/** What an argument object looked like, without being it. The arguments themselves are never stored. */
/** The slugs that an invocation row keeps: upper case, as the call path reads them, and at most 100 characters. */
const STORED_SLUG = /^[A-Z0-9_]{1,100}$/;
/** The most slugs that one invocation row keeps. */
const MAX_STORED_SLUGS = 20;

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

  /**
   * Steps 4–6 of a call — resolve the credential, go upstream with a deadline, redact and record — in one function,
   * because they happen twice: once inline for a call the rulebook allowed, and once later for a call the operator
   * approved. A remembered permission would otherwise mean one of the two paths quietly doing something different
   * from the other, and the whole promise of an approval is that it runs the call the normal way.
   *
   * `startSeq` is where the call-event numbering resumes: an approved call already has a `decided` event.
   * The rate-limit window is spent by the caller (step 3) and never here: an approved call is not a second ask.
   */
  async function execute(t: ExecutionTarget, args: Record<string, unknown>, startSeq: number): Promise<AgentToolResult> {
    let seq = startSeq;
    const step = (kind: ToolCallEventKind, data?: Record<string, unknown>) => {
      seq += 1;
      return insertCallEvent(db, { companyId: t.companyId, invocationId: t.invocationId, seq, kind, ...(data ? { data } : {}) });
    };
    const finish = async (patch: Partial<NewToolInvocationRow>): Promise<void> => {
      await updateInvocation(db, t.companyId, t.invocationId, { ...patch, completedAt: new Date() });
    };
    const actor = { actorKind: "agent" as const, ...(t.agentId ? { actorId: t.agentId } : {}) };

    // 4. The credentials. A connection whose key the vault has nothing behind fails here, before anything is
    //    opened: "not configured" is an answer the operator can act on and the agent can stop retrying.
    const missing = await deps.toolConnections.missingCredentials(t.companyId, t.connectionId);
    if (missing.length > 0) {
      const message = `${t.name} is not configured yet: the boss has not stored ${missing.join(", ")}.`;
      await db.transaction(tx => recordDeliveryBlocker(tx, t, message));
      await finish({ status: "failed", errorCode: "missing_secret" });
      await step("failed", { errorCode: "missing_secret", keys: missing });
      await audit({ companyId: t.companyId, type: "call_failed", outcome: "failure", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, reasonCode: "missing_secret", details: { keys: missing } });
      return { status: "failed", message, result: null, invocationId: t.invocationId, retryAt: null };
    }
    const credentials = await deps.secrets.resolveForTool({ companyId: t.companyId, connectionId: t.connectionId, agentId: t.agentId, runId: t.runId, taskId: t.taskId });
    if (!credentials.ok) {
      const keys = [...credentials.missing, ...credentials.refused];
      const message = `${t.name} is not configured for you: ${keys.join(", ")} could not be used.`;
      const errorCode = credentials.refused.length > 0 ? "secret_not_bound" : "missing_secret";
      await db.transaction(tx => recordDeliveryBlocker(tx, t, message));
      await finish({ status: "failed", errorCode });
      await step("failed", { errorCode, keys });
      await audit({ companyId: t.companyId, type: "call_failed", outcome: "failure", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, reasonCode: "credential_unavailable", details: { keys } });
      return { status: "failed", message, result: null, invocationId: t.invocationId, retryAt: null };
    }
    // The keys and the versions, never a value and never a config path (a path can name a header an operator
    // would not want on a page). `versions` is a map of key → the version number actually used.
    await step("credential_resolved", { keys: Object.keys(credentials.versions), versions: credentials.versions });

    // 5. Upstream, with a deadline.
    const startedAt = new Date();
    await step("upstream_started", {});
    await audit({ companyId: t.companyId, type: "call_started", outcome: "pending", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, details: {} });
    let session: McpSession | null = null;
    let result: unknown;
    let narrationDispatched = false;
    let narrationObservation: ReturnType<typeof accessObservation> = null;
    let delivery = false;
    let claim: Awaited<ReturnType<typeof claimDeliveryCall>> = null;
    try {
      // The caller travels with the session because a local connection's session is a child process started
      // with credentials on its environment, and a reviewed agent's boundary has to be the fence there too.
      session = await withDeadline(
        deps.toolConnections.openCallSession(t.companyId, t.connectionId, credentials.values, { agentId: t.agentId, runId: t.runId, taskId: t.taskId }),
        CALL_TIMEOUT_MS,
      );
      try {
        // Session setup can wait on a connector. Re-evaluate the tool after that
        // wait, then claim this exact payload once. No lock crosses the call.
        const agentId = t.agentId;
        if (!agentId) throw new ForbiddenError("The calling agent is no longer available.");
        const entry = await findEntryByNameWithApplication(db, t.companyId, t.name);
        if (!entry?.connectionEnabled || entry.row.status !== "active" || entry.row.connectionId !== t.connectionId)
          throw new ForbiddenError("The connection or tool is no longer available.");
        const scope = await scopeOfCall(db, t.companyId, { agentId, taskId: t.taskId });
        const { verdict } = await assess({ companyId: t.companyId, agentId, arguments: args }, entry, scope, new Date(), { kind: "preview" });
        claim = await db.transaction(async tx => {
          // A person-approved invocation can outlive its run. Verify the stored approval and
          // use the agent's current standing authority for the original task at dispatch.
          if (t.approvedNarration) {
            const [approval] = await tx.select({ hash: toolActionRequests.canonicalArgumentsHash })
              .from(toolActionRequests).where(and(eq(toolActionRequests.companyId, t.companyId),
                eq(toolActionRequests.invocationId, t.invocationId), eq(toolActionRequests.status, "approved")));
            const [agent] = await tx.select().from(agents).where(and(eq(agents.companyId, t.companyId), eq(agents.id, agentId)));
            if (!approval || approval.hash !== canonicalArgumentsHash(args) || !agent ||
                !(await grantedClaims(tx, t.companyId, agent)).includes("tools:use")) {
              throw new ForbiddenError("Permission for the approved narration changed.");
            }
          }
          await authorizeMutation(tx, { kind: "agent", id: agentId, runId: t.approvedNarration ? undefined : t.runId ?? undefined },
            { companyId: t.companyId, taskIds: [t.taskId], standing: true });
          const [call] = await tx.select().from(toolInvocations).where(and(eq(toolInvocations.companyId, t.companyId),
            eq(toolInvocations.id, t.invocationId))).for("update");
          if (call && call.status !== "pending" && call.status !== "awaiting_approval")
            throw new ConflictError("This invocation was already dispatched.", { dispatched: true });
          if (!call || call.agentId !== agentId || call.runId !== t.runId || call.catalogEntryId !== entry.row.id ||
              call.catalogVersionHash !== entry.row.versionHash || call.argumentsHash !== canonicalArgumentsHash(args))
            throw new ConflictError("The call changed before dispatch.");
          if (verdict.decision === "deny" || (verdict.decision === "require_approval" &&
              (call.status !== "awaiting_approval" || call.reason !== verdict.reason || !isDeepStrictEqual(call.policyIds, verdict.policyIds))))
            throw new ForbiddenError("Permission for this tool call changed.");
          const names = toolNamesAnAllowMustMatch(t.applicationKey, t.upstreamToolName, args);
          const publishes = names.some(name => toolEffect({ name, composioSlug: t.applicationKey === "composio" }) === "publish");
          const deliveryClaim = t.riskLevel !== "read" || t.upstreamToolName === "browser_deliver_revision"
            ? await claimDeliveryCall(tx, t, args, deps.holds, publishes) : null;
          if (!deliveryClaim || deliveryClaim.dispatch)
            await updateInvocation(tx, t.companyId, t.invocationId, { status: "executing", startedAt });
          return deliveryClaim;
        });
      } catch (error) {
        if (!(error instanceof ConflictError || error instanceof ForbiddenError)) throw error;
        if (error.details?.dispatched)
          return { status: "waiting", message: error.message, result: null, invocationId: t.invocationId, retryAt: null };
        if (error.details?.deliveryAccess) await db.transaction(tx => recordDeliveryBlocker(tx, t, error.message));
        await finish({ status: "denied", errorCode: error.code });
        await step("denied", { reason: error.message });
        return { status: "denied", message: error.message, result: error.details ?? null, invocationId: t.invocationId, retryAt: null };
      }
      if (claim && !claim.dispatch) {
        if (claim.held) {
          await finish({ status: "denied", reason: "delivery_review" });
          return { status: claim.held.preparation ? "denied" : "awaiting_approval", message: claim.held.refusal, result: claim.held.preparation ?? { requestId: claim.held.requestId }, invocationId: t.invocationId, retryAt: null };
        }
        let reconciled = claim.reconciled;
        if (!reconciled && claim.proof) {
          let found: unknown;
          if (claim.browserDelivery && session.deliverRevision) found = await session.deliverRevision(claim.browserDelivery, true);
          else if (t.agentId && claim.lookup) {
            const lookup = await findEntryByNameWithApplication(db, t.companyId, claim.lookup.name);
            if (lookup?.row.riskLevel === "read" && lookup.row.connectionId === t.connectionId && lookup.row.status === "active") {
              const read = await service.invoke({ companyId: t.companyId, taskId: t.taskId, runId: t.runId, agentId: t.agentId,
                name: claim.lookup.name, arguments: claim.lookup.arguments });
              if (read.status === "ok") found = read.result;
            }
          }
          const proof = claim.proof;
          if (found) reconciled = await db.transaction(tx => verifyDeliveryResult(tx, deps.applyOutcome, proof, found, true));
        }
        const status = reconciled ? "ok" : "waiting";
        if (claim.invocationId !== t.invocationId) await finish({ status: reconciled ? "succeeded" : "failed", reason: "prior_delivery" });
        return { status, message: reconciled ? "This revision already reached the destination." : "Verify the previous delivery at the destination before retrying.",
          result: { revisionId: claim.revisionId, invocationId: claim.invocationId }, invocationId: claim.invocationId, retryAt: null };
      }
      delivery = claim?.dispatch === true;
      if (claim?.dispatch && claim.browserDelivery && !session.deliverRevision) throw new ConflictError("The configured browser delivery adapter is unavailable.");
      narrationDispatched = t.name === NARRATE;
      const call = claim?.dispatch && claim.browserDelivery ? session.deliverRevision!(claim.browserDelivery, false) :
        session.callTool(t.upstreamToolName, claim?.dispatch ? claim.outgoing : args);
      result = session.ownsDeadline?.(t.upstreamToolName) ? await call : await withDeadline(call, CALL_TIMEOUT_MS);
      if (result instanceof ElevenLabsTake) {
        await deps.attachments.saveNarrationTake(t.companyId, t.invocationId, result.data);
        narrationObservation = { service: "elevenlabs", resourceId: String(args.voiceId), operation: "narrate", kind: "operation" };
        result = takeReceipt(t.invocationId, t.connectionId);
      }
    } catch (error) {
      if (error instanceof BrowserCapacityWait) {
        const latencyMs = Date.now() - startedAt.getTime();
        const result = { reason: "browser_capacity", waitId: error.waitId };
        await finish({ status: "succeeded", latencyMs, resultBytes: bytesOf(result) });
        await step("upstream_finished", { ...result, latencyMs });
        await audit({ companyId: t.companyId, type: "call_completed", outcome: "success", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, details: result });
        return { status: "waiting", message: error.message, result, invocationId: t.invocationId, retryAt: null };
      }
      const timedOut = error instanceof DeadlineExceeded;
      const unknownTake = narrationDispatched && (result instanceof ElevenLabsTake || timedOut ||
        (error instanceof ElevenLabsError && error.kind === "unavailable"));
      const errorCode = unknownTake ? "narration_outcome_unknown" : error instanceof ElevenLabsError ? "elevenlabs_" + error.kind : timedOut ? "timeout" : "upstream_error";
      // Sanitized, not raw: an upstream message can carry a URL with a token in it, and this one is about to be
      // stored, shown on a page, and handed to a model.
      const reasonText = unknownTake ? UNKNOWN_TAKE : timedOut ? "The tool did not answer in time." : sanitizeFailure(error instanceof Error ? error.message : String(error));
      const latencyMs = Date.now() - startedAt.getTime();
      await finish({ status: "failed", errorCode, latencyMs });
      // Failed research calls remain failed. A scoped upstream denial can still explain a real owner action.
      if (error instanceof ResourceAccessDenied && t.riskLevel === "read") {
        await step("upstream_finished", { accessObservation: error.observation(), ...(session?.oauthGeneration && { oauthGeneration: session.oauthGeneration }) });
      }
      await step("failed", { errorCode, reason: reasonText, latencyMs });
      await audit({ companyId: t.companyId, type: "call_failed", outcome: "failure", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, reasonCode: errorCode, details: { reason: reasonText, latencyMs } });
      deps.log.warn("tool call failed", { companyId: t.companyId, invocationId: t.invocationId, toolName: t.name, errorCode });
      return { status: "failed", message: timedOut ? reasonText : `${t.name} did not answer successfully: ${reasonText}`, result: null, invocationId: t.invocationId, retryAt: null };
    } finally {
      if (session) await session.close().catch(() => undefined);
    }

    // 6. Redact, record, answer. The result goes back to the agent and is never stored. Its size is, and so are
    //    the numbers in it, which prove where a reading the agent records next came from.
    const latencyMs = Date.now() - startedAt.getTime();
    const resultBytes = bytesOf(result);
    if (delivery && result && typeof result === "object" && "isError" in result && result.isError === true) {
      await finish({ status: "failed", errorCode: "upstream_error", resultBytes, latencyMs });
      await step("failed", { errorCode: "upstream_error", latencyMs });
      return { status: "failed", message: "The destination returned an error.", result, invocationId: t.invocationId, retryAt: null };
    }
    if (claim?.dispatch && claim.proof) {
      const proof = claim.proof;
      const verified = await db.transaction(tx => verifyDeliveryResult(tx, deps.applyOutcome, proof, result));
      if (!verified) {
        await finish({ status: "failed", errorCode: "delivery_uncertain", resultBytes, latencyMs });
        await step("failed", { errorCode: "delivery_uncertain", latencyMs });
        return { status: "waiting", message: "The destination did not verify the delivery. Inspect the previous attempt before sending again.",
          result: { invocationId: t.invocationId }, invocationId: t.invocationId, retryAt: null };
      }
    }
    const readingEvidence = evidenceOf({ toolName: t.upstreamToolName, connectionName: t.connectionName, args, result });
    await finish({ status: "succeeded", resultBytes, latencyMs, readingEvidence });
    const observation = narrationObservation ?? accessObservation(result, t.riskLevel, t.applicationKey);
    await step("upstream_finished", { resultBytes, latencyMs, ...(observation && { accessObservation: observation }),
      ...(session?.oauthGeneration && { oauthGeneration: session.oauthGeneration }) });
    if (observation?.kind === "read" && t.agentId && t.runId && deps.settleAssignedRead) {
      await deps.settleAssignedRead({ companyId: t.companyId, agentId: t.agentId, runId: t.runId, invocationId: t.invocationId,
        resourceId: observation.resourceId }).catch(() => deps.log.error("Failed to settle assigned access read", { invocationId: t.invocationId }));
    }
    await audit({ companyId: t.companyId, type: "call_completed", outcome: "success", ...actor, connectionId: t.connectionId, toolName: t.name, invocationId: t.invocationId, details: { latencyMs, resultBytes } });
    // One thread entry per call that changed something outside this company, so a person reading the task can see
    // what the agent actually did. A read writes none: the thread is a record of work, not a log of queries.
    if (t.taskId && (t.riskLevel === "write" || t.riskLevel === "destructive")) {
      await insertActivity(db, {
        id: newId(),
        companyId: t.companyId,
        taskId: t.taskId,
        actorKind: "agent",
        actorId: t.agentId,
        kind: "tool_call",
        data: { toolName: t.name, riskLevel: t.riskLevel, connectionName: t.connectionName, invocationId: t.invocationId, ...(t.runId ? { runId: t.runId } : {}) },
      });
    }
    deps.log.info("tool call completed", { companyId: t.companyId, invocationId: t.invocationId, toolName: t.name, latencyMs });
    return { status: "ok", message: "", result: result ?? null, invocationId: t.invocationId, retryAt: null };
  }

  async function readPolicyContext(companyId: string, target: Parameters<ToolPoliciesService["counters"]>[1], now: Date) {
    const { counters, targets } = await deps.toolPolicies.counters(companyId, target, now);
    const context = await deps.toolPolicies.decide(companyId, { agentId: target.agent.id, catalogEntryId: target.entry.id, counters, now });
    return { targets, context };
  }

  async function assess(input: Pick<InvokeInput, "companyId" | "agentId" | "arguments">, found: ToolCatalogEntryWithApplication, scope: CallScope, now: Date, place: SamplePlace, policyCache?: Map<string, Awaited<ReturnType<typeof readPolicyContext>>>) {
    // A Composio execute meta-tool is stored at its worst risk. Its call is as risky as the tools it names, so a
    // read through it is not held as a delete.
    const riskLevel = found.applicationKey === "composio" ? composioCallRisk(found.row.toolName, input.arguments, found.row.riskLevel as ToolRiskLevel) : (found.row.riskLevel as ToolRiskLevel);
    const target = {
      entry: { id: found.row.id, connectionId: found.row.connectionId, applicationKey: found.applicationKey, toolName: found.row.toolName, riskLevel },
      agent: { id: input.agentId },
    };

    // 2. The decision. The counters are read here and spent in step 3, which is the whole reason a refusal costs
    //    the agent nothing: between the read and the spend there is a place to stop.
    const key = found.row.id + ":" + riskLevel;
    let policy = policyCache?.get(key);
    if (!policy) {
      policy = await readPolicyContext(input.companyId, target, now);
      policyCache?.set(key, policy);
    }
    const { targets, context } = policy;
    // §5.3: a Composio meta-tool serves every Composio tool, so its call is checked again by what its arguments
    // name. For an agent with a Composio tool out of reach, a call passes only when every toolkit it reaches is
    // shown to be in reach. A call that names no tool the server can read is refused for every agent: the agent
    // fixes its arguments, and the person is never asked about a call nobody can read.
    const refusal =
      context.decision.decision === "deny"
        ? context.decision.reason === "connection_out_of_scope"
          ? (context.refusal ?? "scope")
          : null
        : found.applicationKey === "composio"
          ? composioCallUnreadable(found.row.toolName, input.arguments)
            ? ("unknown" as const)
            : await refusalOfCall(db, input.companyId, input.agentId, { applicationKey: found.applicationKey, connectionId: found.row.connectionId, toolName: found.row.toolName, args: input.arguments })
          : null;
    const policyDecision = refusal ? { decision: "deny" as const, reason: "connection_out_of_scope" as const, policyIds: [], profileIds: [] } : context.decision;
    // 2b. The tool's permission and the team's rules. The order, first to last:
    //   1. The reach check above comes first. A call the agent cannot reach is refused before any permission is read.
    //   2. A policy that blocks or limits the call wins. A permission never opens a call a policy closed.
    //   3. The tool's permission for the call's team: the person's rows, else an allow policy that names the agent,
    //      else the default. A require_approval policy that matches the call makes an Allow into Ask me first.
    //      A tool allow rule, guardrail 3 and a trust policy no longer change the call.
    //   4. Off refuses the call. Ask me first holds it.
    //   5. Allow lets the rules that hold an act read the call. A person's `new_kind_of_act` rule can still hold it.
    const gate =
      policyDecision.decision === "allow" || policyDecision.decision === "require_approval"
        ? await permissionOfCall(db, {
            companyId: input.companyId,
            functionIds: scope.functionIds,
            tool: { connectionId: found.row.connectionId, applicationKey: found.applicationKey, toolName: found.row.toolName, storedRisk: found.row.riskLevel as ToolRiskLevel, annotations: found.row.annotations ?? null },
            args: input.arguments,
            policies: permissionPolicies(context.snapshot.policies, target),
            explain: place.kind === "preview",
          })
        : null;
    const rule =
      gate?.permission === "allow"
        ? await holdsToolCall(db, {
            companyId: input.companyId,
            scope,
            tool: { catalogEntryId: found.row.id, riskLevel },
            personAllowed: gate.effective.source !== "default",
            place,
          })
        : null;
    // The permission held the call, so the card names it. A call that a policy or a rule held does not carry it.
    const permissionHeld = gate?.permission === "ask" && gate.askedBy.length === 0 ? { permission: gate.effective.permission, source: gate.effective.source, ...(gate.effective.effect ? { effect: gate.effective.effect } : {}) } : null;
    // The policy ids stay on the record, so the audit shows what the permission or the rule held.
    const verdict =
      gate === null
        ? policyDecision
        : gate.unreadable
          ? { ...policyDecision, decision: "deny" as const, reason: "unreadable_call" as const }
        : gate.permission === "off"
          ? { ...policyDecision, decision: "deny" as const, reason: "permission_off" as const }
          : gate.permission === "ask"
            ? gate.askedBy.length > 0
              ? { ...policyDecision, decision: "require_approval" as const, reason: "policy_approval" as const, policyIds: gate.askedBy }
              : { ...policyDecision, decision: "require_approval" as const, reason: "permission_ask" as const }
            : rule
              ? { ...policyDecision, decision: "require_approval" as const, reason: "rule_hold" as const }
              : { ...policyDecision, decision: "allow" as const };
    return { riskLevel, targets, refusal, rule, permissionHeld, verdict, origin: gate?.effective.origin };
  }

  const service = {
    async canUseObservation(input: { companyId: string; agentId: string; taskId: string | null; runId: string | null; invocationId: string; unboundService: string | null; verifiedProviderAccount?: boolean }, tx: Executor = db) {
      const found = await findInvocation(tx, input.companyId, input.invocationId);
      const call = found?.row;
      if (!call?.catalogEntryId || !call.connectionId) return false;
      const entry = await findEntryWithApplication(tx, input.companyId, call.catalogEntryId);
      if (!entry?.connectionEnabled || entry.row.status !== "active" || entry.row.versionHash !== call.catalogVersionHash) return false;
      if (entry.applicationKey === "composio" && !input.verifiedProviderAccount) return false;
      const allowed = await deps.toolProfiles.effectiveTools(input.companyId, input.agentId);
      if (!allowed.some(tool => tool.id === entry.row.id)) return false;
      const scope = await scopeOfCall(tx, input.companyId, input);
      const args = call.argumentsSummary?.slugs ? { tools: call.argumentsSummary.slugs } : {};
      const { verdict } = await assess({ ...input, arguments: args }, entry, scope, new Date(), { kind: "preview" });
      if (verdict.decision !== "allow") return false;
      if ((await deps.toolConnections.missingCredentials(input.companyId, call.connectionId)).length) return false;
      const events = await listCallEvents(tx, input.companyId, call.id);
      const upstream = events.find(event => event.kind === "upstream_finished");
      const [currentAccount] = await tx.select({ config: toolConnections.config, authKind: toolConnections.authKind }).from(toolConnections)
        .where(and(eq(toolConnections.companyId, input.companyId), eq(toolConnections.id, call.connectionId), eq(toolConnections.enabled, true))).for("share");
      if (!currentAccount) return false;
      if (input.unboundService && input.unboundService !== entry.applicationKey && input.unboundService !== entry.row.connectionId) {
        const bank = currentAccount.config.bank;
        if (input.unboundService !== "hindsight" || !currentAccount.config.customMcp || !bank || typeof bank !== "object" ||
          !("id" in bank) || entry.row.toolName !== "recall" || bank.id !== (upstream?.data.accessObservation as { resourceId?: string } | undefined)?.resourceId) return false;
      }
      if (currentAccount.config.customMcp === true && currentAccount.authKind === "oauth" &&
        (typeof currentAccount.config.oauthGeneration !== "string" || currentAccount.config.oauthGeneration !== upstream?.data.oauthGeneration)) return false;
      const observed = upstream?.data.accessObservation as
        { kind?: string; permissionTool?: string; operation?: string } | undefined;
      if (observed?.kind === "permission" || (observed?.kind === "denied" && observed.operation !== "read")) {
        const action = observed.permissionTool && await findEntryByNameWithApplication(tx, input.companyId, observed.permissionTool);
        if (!action || action.row.connectionId !== call.connectionId || action.row.status !== "active" ||
          action.row.riskLevel === "read" || !allowed.some(tool => tool.id === action.row.id)) return false;
        const current = await assess({ ...input, arguments: {} }, action, scope, new Date(), { kind: "preview" });
        if (current.verdict.decision !== "allow") return false;
      }
      const credentials = await deps.secrets.resolveForTool({ ...input, connectionId: call.connectionId }, tx);
      const original = events.find(event => event.kind === "credential_resolved");
      return credentials.ok && !!original && isDeepStrictEqual(credentials.versions, original.data.versions);
    },

    /** Preview uses the same decision as invocation. Reading a sampled rule must never take a place in its counter. */
    inspector(companyId: string, agentId: string) {
      // Function permissions and dispatcher arguments are checked individually. The entry's policy
      // and rate-limit snapshot can be reused for this one agent during this one read.
      const policyCache = new Map<string, Awaited<ReturnType<typeof readPolicyContext>>>();
      const now = new Date();
      return (found: ToolCatalogEntryWithApplication, args: Record<string, unknown>, scope: CallScope) =>
        assess({ companyId, agentId, arguments: args }, found, scope, now, { kind: "preview" }, policyCache);
    },

    // ---- What the agent sees ----

    /**
     * The tools this agent may call right now. Built from `effectiveTools`, which filters the catalog through the
     * very decision a call is decided by, so the list and the call cannot disagree: a tool that would be refused is
     * not offered, and a tool that would ask for approval *is* — hiding that one would make the agent work around a
     * fence it cannot see. Nothing here carries a credential; a connection's name is the most it says about one.
     * A tool that the person set to Off for the agent's team is left out, because each call of it is refused.
     */
    async listForAgent(companyId: string, agentId: string): Promise<AgentTool[]> {
      // `effectiveTools` drops each tool out of the agent's scope, so this list drops them too.
      const [allowed, catalog, scope] = await Promise.all([deps.toolProfiles.effectiveTools(companyId, agentId), deps.toolConnections.callableCatalog(companyId), scopeOfCall(db, companyId, { agentId, taskId: null })]);
      const ids = new Set(allowed.map((entry) => entry.id));
      const reached = catalog.filter((item) => ids.has(item.entry.id));
      const off = await offTools(db, { companyId, functionIds: scope.functionIds, tools: reached.map((item) => item.entry) });
      return reached
        .filter((item) => !off.has(`${item.entry.connectionId}:${item.entry.toolName}`))
        .map((item) => ({
          name: item.entry.name,
          title: item.entry.title ?? item.entry.toolName,
          description: item.entry.description,
          inputSchema: item.entry.inputSchema,
          riskLevel: item.entry.riskLevel,
          connectionName: item.connectionName,
          connectionId: item.entry.connectionId,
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
      if (input.clientRequestId && (input.name !== NARRATE || input.deliveryWorkProductId)) {
        throw new ConflictError("A take request ID belongs to a narration call.");
      }
      if (input.deliveryWorkProductId) {
        const productId = input.deliveryWorkProductId;
        const taskId = await db.transaction(async tx => {
          await authorizeMutation(tx, { kind: "agent", id: input.agentId, runId: input.runId ?? undefined },
            { companyId: input.companyId, taskIds: [input.taskId], productIds: [productId], standing: true });
          return resolveDeliveryExecutionTask(tx, input.companyId, input.agentId, productId,
            deps.tasks ? { tasks: deps.tasks, name: input.name } : undefined);
        });
        input = { ...input, taskId };
      }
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

      if (input.expectedConnectionId && input.expectedConnectionId !== found.row.connectionId) {
        throw new ConflictError("The tool connection changed since discovery. Refresh the available tools.");
      }

      if (input.name === NARRATE && (input.clientRequestId || !input.runId)) {
        const [connection] = await db.select().from(toolConnections).where(and(
          eq(toolConnections.companyId, input.companyId), eq(toolConnections.id, found.row.connectionId)));
        const native = connection && matchesElevenLabs(found.applicationKey, connection);
        if (input.clientRequestId && !native) throw new ConflictError("A take request ID requires the built-in ElevenLabs connection.");
        if (native && !input.runId) throw new ForbiddenError("Narration requires an agent run.");
      }

      // A Composio execute call keeps the slugs it names, so the Tools page can list each slug that was called. The
      // agent writes the arguments, so only the first 20 slugs of letters, digits and underscores are kept.
      const slugs = found.applicationKey === "composio" && isComposioExecute(found.row.toolName)
        ? toolNamesAnAllowMustMatch(found.applicationKey, found.row.toolName, input.arguments).filter((slug) => STORED_SLUG.test(slug)).slice(0, MAX_STORED_SLUGS)
        : [];
      const requestId = input.clientRequestId && namespacedId(
        JSON.stringify([NARRATE, input.agentId, input.taskId ?? input.runId, input.clientRequestId]), input.companyId,
      );
      const pending: NewToolInvocationRow = {
        id: requestId ?? newId(),
        ...base,
        ...(slugs.length > 0 ? { argumentsSummary: { ...argumentsSummary, slugs } } : {}),
        connectionId: found.row.connectionId,
        catalogEntryId: found.row.id,
        catalogVersionHash: found.row.versionHash,
        status: "pending",
      };
      const [invocation] = await db.insert(toolInvocations).values(pending).onConflictDoNothing({ target: toolInvocations.id }).returning();
      if (!invocation) {
        const prior = requestId && (await findInvocation(db, input.companyId, requestId))?.row;
        if (!prior || prior.toolName !== NARRATE || prior.agentId !== input.agentId || prior.taskId !== input.taskId ||
            prior.connectionId !== found.row.connectionId || prior.argumentsHash !== argumentsHash)
          throw new ConflictError("The take request ID was already used for a different request.");
        if (prior.status === "executing" && await deps.attachments.hasNarrationTake(input.companyId, prior.id)) {
          await db.update(toolInvocations).set({ status: "succeeded", completedAt: now })
            .where(and(eq(toolInvocations.id, prior.id), eq(toolInvocations.status, "executing")));
          prior.status = "succeeded";
        }
        const status = prior.status === "succeeded" ? "ok" : prior.status === "pending" || prior.status === "executing" ? "waiting" : prior.status;
        const message = prior.status === "executing" ? "Narration was dispatched. Its outcome may still be unknown; do not generate a second take."
          : prior.errorCode === "narration_outcome_unknown" ? UNKNOWN_TAKE
          : status === "ok" ? "" : `Existing narration request: ${prior.errorCode ?? status}.`;
        return { status, message, result: status === "ok" ? takeReceipt(prior.id, found.row.connectionId) : null, invocationId: prior.id, retryAt: null };
      }
      const scope = await scopeOfCall(db, input.companyId, { agentId: input.agentId, taskId: input.taskId });
      const { riskLevel, targets, refusal, rule, permissionHeld, verdict } = await assess(input, found, scope, now, NEW_ACT);
      const { decision, reason, policyIds, profileIds } = verdict;
      await updateInvocation(db, input.companyId, invocation.id, { decision, reason, policyIds, profileIds });
      await step(invocation.id, "decided", { decision, reason, policyIds, profileIds, ...(rule ? { ruleId: rule.ruleId } : {}) });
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
        details: { decision, policyIds, profileIds, ...(rule ? { ruleId: rule.ruleId } : {}) },
      });

      const finish = async (patch: Partial<NewToolInvocationRow>): Promise<void> => {
        await updateInvocation(db, input.companyId, invocation.id, { ...patch, completedAt: new Date() });
      };

      if (decision === "deny") {
        // Two refusals, two sentences: the fence a reviewed agent is behind is not the same thing as a rule the
        // operator wrote, and an agent that cannot tell them apart cannot say anything useful about either.
        const message =
          reason === "tool_class_not_allowed"
            ? sentences.toolClassNotAllowed(input.name)
            : reason === "connection_out_of_scope"
              ? sentences.connectionOutOfScope(input.name, refusal ?? "scope")
              : reason === "unreadable_call"
                ? sentences.connectionOutOfScope(input.name, "unknown")
              : reason === "permission_off"
                ? sentences.toolTurnedOff(input.name)
                : sentences.toolDenied(input.name);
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
        // The call stops here and becomes one question in the operator's inbox. Nothing is sent, the arguments are
        // sealed so that what the operator read is what can later go out, and the task says so in one sentence.
        // Part E1: a call that takes a place in a sample and is never asked about gives its place back.
        const giveBack = () => (rule ? giveBackPlace(db, input.companyId, rule.ruleId, rule.samplePlace) : Promise.resolve());
        const opened = await deps.approvals.open({
          runId: input.runId,
          companyId: input.companyId,
          invocationId: invocation.id,
          agentId: input.agentId,
          taskId: input.taskId,
          name: input.name,
          connectionId: found.row.connectionId,
          connectionName: found.connectionName,
          applicationKey: found.applicationKey,
          catalogEntryId: found.row.id,
          versionHash: found.row.versionHash,
          upstreamToolName: found.row.toolName,
          riskLevel,
          // A built-in tool's label gives its phrase, so the title reads "wants to close a browser window".
          label: toolCallLabel(found.row.toolName, input.arguments, found.connectionName, (await providerOfConnection(db, input.companyId, found.row.connectionId)) !== null),
          arguments: input.arguments,
          rule: rule ? { ...rule, changedDecision: true, personAllowed: false } : undefined,
          permission: permissionHeld ?? undefined,
          scope,
        }).catch(async (err: unknown) => {
          await giveBack();
          throw err;
        });
        if (!opened.ok) {
          await giveBack();
          // An instance with no key cannot sign an approval, and an unsigned approval is not one: the honest
          // answer is that this call cannot be asked about here, not that it quietly went out.
          await finish({ status: "failed", errorCode: "approvals_unconfigured" });
          await step(invocation.id, "failed", { errorCode: "approvals_unconfigured" });
          await audit({ companyId: input.companyId, type: "call_failed", outcome: "failure", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: "approvals_unconfigured", details: {} });
          return { status: "failed", message: opened.message, result: null, invocationId: invocation.id, retryAt: null };
        }
        await audit({ companyId: input.companyId, type: "approval_requested", outcome: "pending", actorKind: "agent", actorId: input.agentId, connectionId: found.row.connectionId, toolName: input.name, invocationId: invocation.id, reasonCode: reason, details: { policyIds } });
        const waits = rule
          ? `${input.name} waits for the boss. The rule says: ${rule.text} The boss has the call now. You are woken when the boss decides.`
          : `${input.name} needs the boss's approval. The boss has the call now. You are woken when the boss decides.`;
        // The agent alone knows why it made the call. It explains on the request's task before the person decides.
        const message = opened.task ? `${waits} ${explainHoldInstruction(opened.task, "call")}` : waits;
        return { status: "awaiting_approval", message, result: null, invocationId: invocation.id, retryAt: null };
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

      // 4, 5, 6 — the same function an approved call runs through, so an approval cannot take a different path.
      return execute(
        {
          companyId: input.companyId,
          agentId: input.agentId,
          runId: input.runId,
          taskId: input.taskId,
          name: input.name,
          applicationKey: found.applicationKey,
          invocationId: invocation.id,
          connectionId: found.row.connectionId,
          upstreamToolName: found.row.toolName,
          connectionName: found.connectionName,
          riskLevel,
        },
        input.arguments,
        seq,
      );
    },

    /**
     * The other half of an approved call: the operator said yes, the signature over the arguments checked out, and
     * now steps 4–6 run exactly as they would have run inline. The arguments come from the caller — the action
     * request unsealed them — and the invocation row is the one that was opened when the call stopped, so there is
     * one record of the call and not two.
     */
    async executeApproved(companyId: string, invocationId: string, args: Record<string, unknown>): Promise<AgentToolResult> {
      const view = await findInvocation(db, companyId, invocationId);
      if (!view) throw new NotFoundError("No such invocation", { invocationId });
      if (!view.row.connectionId) throw new NotFoundError("The connection this call was for is gone", { invocationId });
      const entry = view.row.catalogEntryId ? await findEntryWithApplication(db, companyId, view.row.catalogEntryId) : null;
      // The catalog row carries the upstream name and the effect. If it has been removed since, fall back to the
      // harness-facing name minus its application prefix rather than refusing an approval the operator already gave.
      const upstreamToolName = entry?.row.toolName ?? view.row.toolName.split("__").slice(1).join("__");
      const steps = await listCallEvents(db, companyId, invocationId);
      // §5.3: the person can change who reaches a tool while the call waits. The call is checked again before it
      // runs, with the arguments that were approved.
      const applicationKey = entry?.applicationKey ?? (await applicationKeyOf(db, companyId, view.row.connectionId));
      const refusal =
        view.row.agentId && applicationKey
          ? await refusalOfCall(db, companyId, view.row.agentId, { applicationKey, connectionId: view.row.connectionId, toolName: upstreamToolName, args })
          : null;
      let denial: { reason: ToolDecisionReason; message: string } | null = refusal
        ? { reason: "connection_out_of_scope", message: sentences.connectionOutOfScope(view.row.toolName, refusal) } : null;
      if (!denial && view.row.toolName === NARRATE) {
        const { agentId, taskId } = view.row;
        if (view.row.status !== "awaiting_approval") {
          throw new ConflictError("This narration is no longer awaiting approval.");
        }
        if (!agentId || !entry?.connectionEnabled || entry.row.status !== "active" ||
            entry.row.versionHash !== view.row.catalogVersionHash || entry.row.connectionId !== view.row.connectionId) {
          denial = { reason: "tool_changed", message: "The approved narration tool is no longer available." };
        } else {
          const scope = await scopeOfCall(db, companyId, { agentId, taskId });
          const { verdict } = await assess({ companyId, agentId, arguments: args }, entry, scope, new Date(), { kind: "preview" });
          if (verdict.decision !== "allow" && !(verdict.decision === "require_approval" && verdict.reason === view.row.reason &&
              isDeepStrictEqual(verdict.policyIds, view.row.policyIds))) {
            denial = { reason: verdict.reason, message: "Permission for the approved narration changed." };
          } else {
            try {
              await db.transaction(async tx => {
                await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, taskIds: [taskId], standing: true });
                const [approval] = await tx.select({ hash: toolActionRequests.canonicalArgumentsHash }).from(toolActionRequests)
                  .where(and(eq(toolActionRequests.companyId, companyId), eq(toolActionRequests.invocationId, invocationId), eq(toolActionRequests.status, "approved")));
                const [agent] = await tx.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
                if (!approval || approval.hash !== view.row.argumentsHash || approval.hash !== canonicalArgumentsHash(args) ||
                    !agent || !(await grantedClaims(tx, companyId, agent)).includes("tools:use")) {
                  throw new ForbiddenError("Permission for the approved narration changed.");
                }
              });
            } catch (error) {
              if (!(error instanceof ForbiddenError)) throw error;
              denial = { reason: "connection_out_of_scope", message: error.message };
            }
          }
        }
      }
      if (denial) {
        const { reason, message } = denial;
        await updateInvocation(db, companyId, invocationId, { status: "denied", decision: "deny", reason, completedAt: new Date() });
        await insertCallEvent(db, { companyId, invocationId, seq: steps.length + 1, kind: "denied", data: { reason } });
        await audit({ companyId, type: "call_denied", outcome: "denied", actorKind: "agent", actorId: view.row.agentId, connectionId: view.row.connectionId, toolName: view.row.toolName, invocationId, reasonCode: reason, details: {} });
        return { status: "denied", message, result: null, invocationId, retryAt: null };
      }
      return execute(
        {
          companyId,
          agentId: view.row.agentId,
          runId: view.row.runId,
          taskId: view.row.taskId,
          name: view.row.toolName,
          approvedNarration: view.row.toolName === NARRATE,
          applicationKey: applicationKey ?? "",
          invocationId,
          connectionId: view.row.connectionId,
          upstreamToolName,
          connectionName: view.connectionName,
          riskLevel: (entry?.row.riskLevel as ToolRiskLevel | undefined) ?? "write",
        },
        args,
        steps.length,
      );
    },

    async downloadTake(caller: { companyId: string; agentId: string; taskId: string | null; runId: string }, id: string) {
      const call = (await findInvocation(db, caller.companyId, id))?.row;
      if (!call || call.toolName !== NARRATE || call.agentId !== caller.agentId || call.taskId !== caller.taskId ||
          (!call.taskId && call.runId !== caller.runId) || call.status !== "succeeded") {
        throw new NotFoundError("Narration take unavailable");
      }
      return deps.attachments.readNarrationTake(caller.companyId, id);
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
