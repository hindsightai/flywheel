import { credentialFor, holdFailedRun, type CredentialHold } from "../services/harness-access";
import { methodChanges } from "../services/feedback-decisions";
import { join } from "node:path";
import { asCurrentOwner, bindRunCredential, launchAsCurrentOwner } from "./run-leases";
import { createHash } from "node:crypto";
import { toolDefinitionChars } from "@hindsightai/agent-mcp";
import type { Database } from "@hindsightai/db";
import { agentAbilities, ANSWERS_DOCUMENT, interactionHoldsTask, PLAN_DOCUMENT, type AgentHarness, type BlockedReasonCode, type FailureCode, type RunEffects, type RunOutcome, type SourceTrust, type TaskComment, type WakeReason } from "@hindsightai/shared";
import type { AdapterExecutionResult } from "../adapters/contract";
import { failed } from "../adapters/contract";
import { probeCodexShellHealth } from "../adapters/codex-local/shell-health";
import { agentMcpSpec } from "../adapters/mcp-config";
import { signalProcessGroup } from "../adapters/spawn";
import type { AdapterRegistry } from "../adapters/registry";
import type { Config } from "../config";
import { ConflictError } from "../errors";
import type { Logger } from "../log";
import { agentForRun, findAgent, listAgents, type AgentRow } from "../repos/agents";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import { findRevisionById, listDocumentLinesByOwner, listDocumentsByOwner } from "../repos/documents";
import { findWorkProduct } from "../repos/work-products";
import { hasOwnerHandoff } from "../services/delivery-scope";
import { functionOfTask, leadOfPipeline, pipelineOfFunction, scopeOfCall, stagesOfPipeline, teamOpenWork, teamsLedBy, skillOfTask, workProductOfTask } from "../repos/function-of-task";
import { accountAnswersOfTask } from "../services/access-requests";
import { slotOfTask } from "../services/connect-tasks";
import { webToolAccessOfAgent } from "../services/web-tools";
import { agentWaitsOnPerson, listInteractionsForTask, listRequestsAskedFromTask, toTaskInteraction } from "../repos/interactions";
import { keyOfRule, listActiveRules, stageKeyOf } from "../repos/rules";
import { deferForConversation, executionForTask, assignmentTurns } from "../services/assignment-delivery";
import { compatibleExecution, executionRecord, STANDARD_RUN, type RunPolicy } from "./execution-policy";
import { findRunById, listOpenRuntimeFaults, listPastDeadline, listRecentRunsForTask, recordRuntimeFault, updateRun, type RunRow } from "../repos/runs";
import { deleteSession, findSession, lastSessionRecordOf, upsertSession } from "../repos/sessions";
import { assignmentReplies, assignmentForThread, requiresAddressedReply } from "../repos/assignment-replies";
import { acceptanceTurn } from "../repos/request-reviews";
import { listCommentsForTask } from "../repos/task-comments";
import { listDoneBlockersForTask, reviewsAwaitingRevision } from "../repos/task-relations";
import { findRoutineOfRun, findTask, lockTask, isAgentCapacityWait, listChildren, listTasksBlockedByCodes, openConnectTasksOf, type TaskRow } from "../repos/tasks";
import { findUserById } from "../repos/users";
import { findPendingWakeForTask, findWake, listDeferredForTask } from "../repos/wakes";
import { provisionIntent } from "../services/package-provisioning";
import { functionDefinition } from "../repos/function-definition";
import { environmentDirectory, localTarget } from "../services/package-local-target";
import { runPackageJob } from "../services/package-jobs";
import type { AttachmentService } from "../services/attachments";
import { packageOperation, packageRunDefinition, pinnedPackageRun } from "../services/package-run";
import { findEnvironment, findLocalEnvironment } from "../repos/environments";
import { managedNarrationNotice, mediaEnv } from "./media-env";
import { readsSkillFiles, removeSkillFiles, writeSkillFiles } from "./skill-files";
import { ensureAgentWorkDir, ensureCompanySharedDir, ensureFunctionDir, ensureHarnessHome, functionDir, runSkillsDir } from "./workdir";
import { redactSecrets, redactValue, resolveRoleHarness, type RoleConnections } from "./role-harness";
import type { AgentApiService } from "../services/agent-api";
import type { AgentKeyService } from "../services/agent-keys";
import type { AgentService } from "../services/agents";
import type { BlockerService } from "../services/blockers";
import type { EnvironmentService, Placement } from "../services/environments";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "../services/governance-blockers";
import { outcomeOfRun } from "../services/outcome-of-run";
import type { PromptSkill } from "../services/skills";
import type { SecretsService } from "../services/secrets";
import type { InteractionService } from "../services/interactions";
import type { TaskService } from "../services/tasks";
import { listAttachedDocuments } from "../services/attached-documents";
import { grantedClaims, type TrustService } from "../services/trust";
import type { WakeService } from "../services/wakes";
import { detailParam, operatorDetail } from "./detail";
import type { ConnectionReachService } from "../services/connection-reach";
import { buildRunPrompt, RESULTS_MAX_TASKS, type AnsweredAccount, type AnsweredInteraction, type FunctionDocumentLine, type OpenQuestion, type PlanOfRun, type PromptInput, type TaskResults, type TeamRuntimeFault } from "./prompt";
import { findFunction } from "../repos/business-functions";
import { MAX_ATTEMPTS, planRetry } from "./retries";
import type { RunService } from "./runs";
import { failsTheRun, fixOf, runtimeFaultOf } from "./runtime-faults";
import type { Watchdog } from "./watchdog";

export interface ExecutorDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "processRole" | "webUrl" | "publicUrl" | "agentApiUrl" | "agentMcpBin" | "instanceDir">;
  registry: AdapterRegistry;
  /** The watchdog's scan, run by `sweep` after the deadline pass. */
  watchdog: Pick<Watchdog, "evaluate">;
  /** scheduler.kick, late-bound by runtime/index.ts: a finished run frees a slot or promotes deferred wakes, so the next claim should not wait a whole tick. */
  kick: () => void;
  runs: RunService;
  wakes: WakeService;
  blockers: BlockerService;
  /** A run's own clears go through here: it clears what the run resolved and restates whatever the operator still owes. */
  governance: Pick<GovernanceBlockers, "release">;
  keys: AgentKeyService;
  agents: Pick<AgentService, "recordError">;
  agentApi: Pick<AgentApiService, "deliverQueued">;
  /** The company's own provider credentials, decrypted for the child that needs them (never logged, never in a run's record). */
  secrets: Pick<SecretsService, "readValue">;
  packageJobs?: { secrets: Pick<SecretsService, "resolveForTool">; attachments: Pick<AttachmentService, "upload" | "openContent"> } | undefined;
  /**
   * Where a run runs. `resolveEnvironment` is read **before** the acquire so the stall sentence can name the place
   * even when the acquire is what failed; `releaseForRun` is called in the same `finally` as the key revoke and
   * never throws, so a teardown that fails cannot turn a completed run into a failed one.
   */
  environments: Pick<EnvironmentService, "resolveEnvironment" | "acquireForRun" | "releaseForRun">;
  tasks: Pick<TaskService, "activityForRun" | "documentRevisionsForRun" | "countTasksCreatedByRun" | "countContinuationRunsForTask" | "addComment" | "researchInstructions">;
  /** The prompt is the agent's largest read, so another reviewed agent's unpublished words are replaced here too. */
  trust: Pick<TrustService, "bodyForAgent" | "noteForAgent" | "hiddenFromAgent">;
  /** P6b W12: the skills an agent has been given, rendered into its prompt. Absent in a few older tests. */
  skills?: { forAgent(companyId: string, agentId: string, run?: { functionId?: string | null; skillMode?: RunPolicy["skillMode"]; routineId?: string | null; stageSkillId?: string | null; nextStageSkillIds?: readonly string[] }): Promise<PromptSkill[]> } | undefined;
  /** The connections an agent can reach, listed in its prompt. Absent in a few older tests. */
  connections?: Pick<ConnectionReachService, "listForAgent"> | undefined;
  /** Part E, Task E3b: a runtime fault with a known fix reaches the person as one card. Absent in older tests. */
  interactions?: Pick<InteractionService, "governWithin"> | undefined;
  /** Media parity, Task B3: where a catalog role's env values and MCP servers come from. Absent: a role that names one fails its run. */
  roleConnections?: RoleConnections | undefined;
}

/** What the finalizer settles: an adapter's result, or one the runtime wrote itself (`deadline`, `orphaned`, `watchdog_killed`). */
type FinalizeResult = Omit<AdapterExecutionResult, "failureCode"> & { failureCode: FailureCode | null; credential?: CredentialHold | null };

/**
 * The credentials a harness may be run with. Whatever the company stored under one of these keys is decrypted into the
 * run's environment; anything else it stored is its own business and never leaves the server.
 */
export const HARNESS_SECRET_KEYS = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "CURSOR_API_KEY"] as const;

export async function loadHarnessSecrets(secrets: Pick<SecretsService, "readValue">, companyId: string): Promise<Record<string, string>> {
  const found = await Promise.all(HARNESS_SECRET_KEYS.map(async (key): Promise<[string, string | null]> => [key, await secrets.readValue(companyId, key)]));
  const env: Record<string, string> = {};
  for (const [key, value] of found) if (value !== null) env[key] = value;
  return env;
}

/** The label of the Codex setting the fix of a `bwrap: loopback` fault names, as the agent page shows it. */
const NETWORK_ACCESS_LABEL = "Let this agent's shell reach the network";

export const MAX_CONTINUATIONS = 2;
/**
 * How many runs in a row an agent is woken to carry on after it moved the work and stopped with nothing next.
 *
 * On 2026-11-19 the Publisher read 28 days of views, wrote "I read them next", and stopped at 141k tokens. Nothing
 * woke it, and the task told the person the Publisher was waiting on them. It was waiting on nobody. Now the agent
 * is woken to carry on, three times in a row at most, and after that the person is told it stopped.
 */
export const MAX_CARRY_ONS = 3;
const FINALIZE_DEADLINE_MS = 60_000;
const CANCEL_POLL_MS = 200;
/**
 * A resume past this size starts a new session. One task resumed a session four times in one evening, and its last
 * run read 640,000 cached tokens on each of 13 turns: 8.3 million tokens for one run.
 */
export const SESSION_MAX_CONTEXT_TOKENS = 150_000;
const PATCH_KINDS = new Set(["status_changed", "assigned", "priority_changed", "parent_changed"]);

/** Effects an agent produced through the API during the run, read back from the rows that carry its run id. */
async function countEffects(deps: ExecutorDeps, runId: string, taskId: string | null, companyId: string): Promise<RunEffects> {
  const activity = taskId ? await deps.tasks.activityForRun(companyId, taskId, runId) : [];
  const comments = activity.filter((a) => a.kind === "commented").length;
  // The run service's own todo → in_progress move at start carries the run id too (data.auto); it is the runtime's doing, not the agent's.
  const taskPatches = activity.filter((a) => PATCH_KINDS.has(a.kind) && a.data.auto !== true).length;
  const documents = taskId ? await deps.tasks.documentRevisionsForRun(companyId, taskId, runId) : 0;
  const childTasks = await deps.tasks.countTasksCreatedByRun(companyId, runId);
  const marks = (await findRunById(deps.db, runId))?.marks ?? {}; // block_task / request_review / schedule_wake flags, written to runs.marks by the agent action routes (Task 12)
  return { comments, taskPatches, documents, childTasks, blocked: marks.blocked === true, reviewRequested: marks.reviewRequested === true, wakeScheduled: marks.wakeScheduled === true };
}

export function decideOutcome(effects: RunEffects, taskStatus: string | null, failed: boolean): RunOutcome {
  if (failed) return "failed";
  if (taskStatus === "done") return "completed";
  if (effects.blocked || taskStatus === "blocked") return "blocked";
  if (effects.reviewRequested || taskStatus === "in_review") return "needs_followup";
  if (effects.comments + effects.taskPatches + effects.documents + effects.childTasks > 0 || effects.wakeScheduled) return "advanced";
  return "no_progress";
}

/** The sentence each retryable failure gets while it waits for its retry. */
const RETRY_CAUSE: Partial<Record<string, BlockedReasonCode>> = { orphaned: "orphaned", provider_quota: "provider_quota", deadline: "deadline", transient_upstream: "upstream_error", watchdog_killed: "stopped_inactive", adapter_failed: "adapter_failed", environment_unavailable: "environment_unavailable", runtime_fault: "runtime_fault" };

const terminal = (code: "configuration", message: string) => ({ status: "failed" as const, exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: "failed" as const, effects: null, failureCode: code, failureMessage: message, result: {} });

export function createExecutor(deps: ExecutorDeps) {
  const { db, log } = deps;
  const inflight = new Map<string, Promise<void>>();
  // What the shutdown of the server needs of each run in flight: the controller that ends its adapter, and the
  // process that the adapter started on this machine.
  const controllers = new Map<string, AbortController>();
  const processes = new Map<string, number>();
  const lostClaims = new Set<string>();
  let stopping = false;

  async function drain(): Promise<void> {
    while (inflight.size > 0) await Promise.allSettled([...inflight.values()]);
  }

  async function execute(runId: string, started: () => void): Promise<void> {
    // A run that the shutdown finds queued stays queued. The next start retries it with the runs it finds running.
    if (stopping) return;
    const run = await findRunById(db, runId);
    if (!run || run.status !== "queued") return;
    const snapshot = await agentForRun(db, run.companyId, run.agentId);
    const agent = snapshot?.agent;
    const company = await findCompanyById(db, run.companyId);
    const adapter = agent?.harness ? deps.registry.get(agent.harness.kind) : null;
    if (!agent || !company || !agent.harness || !adapter) {
      await asCurrentOwner(db, runId, () => deps.runs.finish(runId, terminal("configuration", agent?.harness ? `Unknown harness ${agent.harness.kind}` : "Agent has no harness")));
      return;
    }
    const harness = agent.harness;
    await asCurrentOwner(db, runId, () => deps.runs.start(runId));
    started();

    // Everything after start() runs under one try: whatever throws, the run is finalized (never left `running`), the cancel
    // poll is cleared, and the per-run key is revoked.
    const controller = new AbortController();
    controllers.set(runId, controller);
    if (stopping || lostClaims.has(runId)) controller.abort();
    let producedOutput = false;
    let key: { id: string; token: string } | null = null;
    // The lease on the place this run works in, released in the `finally` beside the key revoke. One shape for
    // all three drivers, so there is no branch on the driver here.
    let placement: Placement | null = null;
    // Set by the resolve below and held out here so the `catch` can name the place too. The sentence
    // `environment_unavailable` renders is `"{environment} did not start for {agent}"`; where the name is not
    // known yet, the key is left out and `blockedFallback` owns the words, which is better than an empty slot.
    let environmentName: string | null = null;
    let limitTimer: NodeJS.Timeout | null = null;
    const cancelPoll = setInterval(() => {
      void findRunById(db, runId)
        .then((current) => {
          if (current?.cancelRequestedAt && !controller.signal.aborted) controller.abort();
        })
        .catch(() => {});
    }, CANCEL_POLL_MS);
    cancelPoll.unref();
    try {
      const built = await asCurrentOwner(db, runId, () => buildContext(run, agent, company));
      // One short-lived key per run, revoked at the end: the child never holds a standing credential.
      key = await deps.keys.issueForAgent(run.companyId, agent.id, `run ${runId}`, "run");
      await bindRunCredential(db, key.id);
      // The tool server reads these claims.
      const learning = built.policy.kind === "lookback";
      const claims = learning ? [] : await grantedClaims(db, run.companyId, agent);
      const deliveryMode = built.policy.kind === "delivery";
      const execution = executionRecord(built.policy, snapshot.revision);
      // The harness sends the definitions of the tools with each prompt. The event holds their size beside the size of the prompt.
      await deps.runs.appendEvent(runId, "system", { message: "prompt built", execution, ...built.metrics, toolDefinitionChars: toolDefinitionChars(claims,deliveryMode,learning) });
      const env: Record<string, string> = {
        // The company's provider credentials first, so nothing can shadow the run's own identity below.
        ...(await loadHarnessSecrets(deps.secrets, run.companyId)),
        FLYWHEEL_API_URL: deps.config.agentApiUrl,
        FLYWHEEL_API_KEY: key.token,
        FLYWHEEL_COMPANY_ID: run.companyId,
        FLYWHEEL_AGENT_ID: agent.id,
        ...(learning && { FLYWHEEL_LOOKBACK_RUN: "1" }),
        ...(deliveryMode ? {FLYWHEEL_DELIVERY_RUN:"1"} : {}),
        // The tool server offers only the tools these claims allow, so an agent is never handed a tool it is refused.
        FLYWHEEL_AGENT_CLAIMS: claims.join(","),
        FLYWHEEL_RUN_ID: runId,
        ...(run.taskId ? { FLYWHEEL_TASK_ID: run.taskId } : {}),
        FLYWHEEL_WAKE_REASON: run.invocationSource,
        ...(built.wakeCommentId ? { FLYWHEEL_WAKE_COMMENT_ID: built.wakeCommentId } : {}),
      };
      // Media parity, Task B3: the catalog role's env and MCP servers, from the organization's connections.
      const role = await resolveRoleHarness(learning ? {} : harness.config, run.companyId, { agentId: agent.id, runId, taskId: run.taskId }, deps.roleConnections);
      if (!role.ok) {
        await finalize(runId, failed("configuration", role.message), producedOutput, false);
        return;
      }
      // The run's own identity stays: a role value never replaces an FLYWHEEL_ variable.
      for (const [name, value] of Object.entries(role.env)) if (!name.startsWith("FLYWHEEL_")) env[name] = value;
      // Resolved immediately before the acquire, and separately from it: `resolveEnvironment` is one read that
      // cannot refuse for a provider reason, so the sentence can name the place even when the acquire is what
      // failed — and on that one path the placement is null by construction. It is read here rather than at the
      // top of the run because `buildContext` delivers queued comments, and nothing may move relative to that.
      const pin = await pinnedPackageRun(db, runId);
      const operation = pin ? await packageOperation(db, pin, agent.id) : null;
      if (operation?.localIntents.length) {
        const target = deps.config.instanceDir ? localTarget(deps.config.instanceDir, operation.release, db) : null;
        for (const intent of operation.localIntents) {
          if (!target || await provisionIntent(db, intent.id, target) !== "ready") {
            await finalize(runId, failed("environment_unavailable", "Local worker lacks verified " + intent.artifactId), producedOutput, false);
            return;
          }
        }
      }
      let providerArtifact: string | null = null;
      if (operation?.job && !operation.gap) {
        if (!deps.packageJobs || !run.taskId) throw new Error("No scoped job dispatcher for this operation");
        try {
          providerArtifact = await launchAsCurrentOwner(db, runId, () => runPackageJob(db, operation.job!, {
            companyId: run.companyId, agentId: agent.id, runId, taskId: run.taskId!,
          }, deps.packageJobs!, controller.signal));
        } catch (error) {
          await finalize(runId, failed("environment_unavailable", error instanceof Error ? error.message : "Worker unavailable"), producedOutput, false);
          return;
        }
      }
      // The provider ran this job already. The local agent consumes its retrievable output.
      const chosen = providerArtifact ? "local" : operation?.targetId;
      const environment = chosen
        ? chosen === "local" ? await findLocalEnvironment(db, run.companyId) : await findEnvironment(db, run.companyId, chosen)
        : await deps.environments.resolveEnvironment(run.companyId, agent.id);
      if (operation?.gap || !environment) {
        await finalize(runId, failed("environment_unavailable", operation?.gap ?? "Selected package target is unavailable"), producedOutput, false);
        return;
      }
      environmentName = environment.name;
      // Another machine cannot use this host's own address for the API.
      if (environment.driver !== "local") env.FLYWHEEL_API_URL = deps.config.publicUrl;
      // The media tools are installed on this machine only: `flywheel media install`.
      else if (!pin || operation?.localMedia) Object.assign(env, mediaEnv(operation?.localMedia && deps.config.instanceDir ? environmentDirectory(deps.config.instanceDir, operation.localMedia) : deps.config.instanceDir, process.env.PATH));
      if (operation && environment.driver === "local" && deps.config.instanceDir) {
        env.FLYWHEEL_PACKAGE_ARTIFACTS = JSON.stringify(Object.fromEntries(operation.localIntents
          .filter(intent => operation.release.lock.artifacts[intent.artifactId]?.operation === "download")
          .map(intent => [intent.artifactId, join(deps.config.instanceDir!, "packages", "cache", intent.lockDigest)])));
      }
      if (deps.config.processRole === "worker" && environment.driver === "local" && (harness.kind === "codex_local" || harness.kind === "claude_local")) {
        const home = ensureHarnessHome({ instanceDir: deps.config.instanceDir, companyId: run.companyId, agentId: agent.id, taskId: run.taskId });
        env[harness.kind === "codex_local" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = home;
      }
      try {
        placement = await deps.environments.acquireForRun({ companyId: run.companyId, agentId: agent.id, taskId: run.taskId, runId, environment });
      } catch (err) {
        // The adapter is never reached: a place that will not answer is not a run that half happened.
        await finalize(runId, failed("environment_unavailable", err instanceof Error ? err.message : String(err)), producedOutput, false, environmentName);
        return;
      }
      const defaultCwd = ensureAgentWorkDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId, taskId: run.taskId });
      if (deps.config.processRole === "worker" && built.shellRecovery && harness.kind === "codex_local" &&
          !(await probeCodexShellHealth(harness.config, defaultCwd))) {
        const error = "The worker could not start the task’s sandbox during its recovery check.";
        await asCurrentOwner(db, runId, () => recordRuntimeFault(db, runId, { kind: "shell_start", error, path: null, at: new Date().toISOString() }));
        await finalize(runId, { ...failed("environment_unavailable", error), failureCode: "runtime_fault" }, false, false, environmentName);
        return;
      }
      const session = learning || (built.policy.kind === "delivery" && built.policy.phase === "deliveryReview") || run.forceFreshSession || !run.taskId ? null : await findSession(db, agent.id, run.taskId);
      // Run six: a harness takes the charter only at a session's start. A resume carries it again when it changed.
      const systemPromptHash = createHash("sha256").update(built.systemPrompt).digest("hex");
      const resumable = session && session.harness === harness.kind ? session : null;
      const record = resumable ? await lastSessionRecordOf(db, resumable) : null;
      // A big session costs its whole size again on every turn. Past the limit the run starts a new session, and the
      // full prompt carries the task's thread, documents and results into it. A session whose last run recorded
      // neither its size nor what it holds is from before this rule, so it starts again too, once.
      const tooBig = record?.contextTokens != null && record.contextTokens > SESSION_MAX_CONTEXT_TOKENS;
      const unmeasured = record !== null && record.held === null;
      if (resumable && (tooBig || unmeasured)) await deps.runs.appendEvent(runId, "system", { message: "session not resumed", sessionId: resumable.sessionId, reason: tooBig ? "too_big" : "unmeasured", contextTokens: record!.contextTokens, limit: SESSION_MAX_CONTEXT_TOKENS });
      const incompatible = !!resumable && !compatibleExecution(record?.execution, built.policy);
      if (incompatible && !tooBig && !unmeasured)
        await deps.runs.appendEvent(runId, "system", { message: "session not resumed", sessionId: resumable.sessionId, reason: "execution_policy" });
      const changedSkills = record?.skillDigest ? record.skillDigest !== built.skillDigest : built.hasVariant;
      if (resumable && changedSkills) await deps.runs.appendEvent(runId, "system", { message: "session not resumed", sessionId: resumable.sessionId, reason: "skill_instructions" });
      const offered = tooBig || unmeasured || incompatible || changedSkills ? null : resumable;
      const systemPromptChanged = offered ? record?.systemPromptHash !== systemPromptHash : false;
      // A resume sends only what the session does not hold. A session with no record of what it holds gets everything.
      const resumeBuilt = offered && record?.held ? buildRunPrompt({ ...built.input, held: record.held }) : null;
      if (resumeBuilt) await deps.runs.appendEvent(runId, "system", { message: "resume prompt built", chars: resumeBuilt.prompt.length, leftOut: resumeBuilt.metrics.leftOut });
      // The role's wall-clock limit. A run past it ends, records `deadline`, and does not retry.
      let limitHit = false;
      limitTimer = role.timeoutSec
        ? setTimeout(() => {
            limitHit = true;
            controller.abort();
          }, role.timeoutSec * 1000)
        : null;
      limitTimer?.unref();
      const backend = placement.backend;
      // A distributed worker has a private harness home. The scheduler host cannot attest its login.
      const credential = (deps.config.processRole ?? "all") === "all" ? credentialFor(harness, env) : null;
      const narrationNotice = environment.driver === "local" ? managedNarrationNotice(env.VIDEO_ENGINE) : "";
      const executed = await launchAsCurrentOwner(db, runId, () => adapter.execute({
        runId,
        companyId: run.companyId,
        agent: { id: agent.id, slug: agent.slug, name: agent.name, harness: harness.kind },
        task: built.task ? { id: built.task.id, identifier: built.task.identifier, title: built.task.title } : null,
        prompt: (providerArtifact ? built.prompt + "\nProvider output artifact: " + providerArtifact : built.prompt) + narrationNotice,
        ...(resumeBuilt && !providerArtifact ? { resumePrompt: resumeBuilt.prompt + narrationNotice } : {}),
        systemPrompt: built.systemPrompt,
        config: learning ? { ...harness.config, codeAccess: false, subAgents: undefined, extraArgs: [],
          permissionMode: "dontAsk", sandbox: "read-only", networkAccess: false, bypassApprovalsAndSandbox: false } : harness.config,
        env,
        mcp: agentMcpSpec(env, deps.config.agentMcpBin),
        ...(Object.keys(role.mcp).length > 0 ? { roleMcp: role.mcp } : {}),
        session: offered ? { id: offered.sessionId, cwd: offered.cwd, systemPromptChanged } : null,
        defaultCwd,
        skillsDir: built.skillsDir,
        webTools: built.webTools,
        // Where work product crosses from one task to the next; a task's own directory is scratch.
        sharedDir: ensureCompanySharedDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId }),
        forceFreshSession: run.forceFreshSession,
        exec: backend,
        signal: controller.signal,
        // A value from a connection never reaches the run's record, even when the agent prints it.
        onLog: async (stream, chunk) => {
          producedOutput = true;
          await asCurrentOwner(db, runId, () => deps.runs.appendLog(runId, stream, redactSecrets(chunk, role.secrets)));
        },
        /*
         * The adapters call this without waiting, so a throw here would reach no catch and stop the whole server. On
         * 2026-11-21 one tool result with a NUL byte did that. A write that fails costs one event, and the run goes on.
         */
        onEvent: async (kind, data) => {
          producedOutput = true;
          try {
            await asCurrentOwner(db, runId, async () => {
              // Part E, Task E2: the first runtime fault is recorded at once, so a question the agent asks next is refused.
              const found = runtimeFaultOf(kind, data);
              // Part E, Task E3b: a fault with a known fix carries the fix, so the person gets it on one card.
              const fix = found ? fixOf(found, { id: agent.id, name: agent.name, harness }) : null;
              const fault = found && fix ? { ...found, fix } : found;
              if (fault && (await recordRuntimeFault(db, runId, fault))) log.warn("a run hit a runtime fault", { runId, kind: fault.kind, path: fault.path, fix: Boolean(fix) });
              await deps.runs.appendEvent(runId, kind, redactValue(data, role.secrets));
            });
          } catch (err) {
            log.error("a run event was not recorded", { runId, kind, error: err instanceof Error ? err.message : String(err) });
          }
        },
        onProcessStarted: (pid) => {
          if (pid !== null && pid > 0) processes.set(runId, pid);
          return asCurrentOwner(db, runId, () => deps.runs.markProcessStarted(runId, pid));
        },
        onSession: (sessionId, model) => asCurrentOwner(db, runId, () => deps.runs.setSession(runId, sessionId, model)),
      }));
      // The session holds this charter after the run: a new session got it first, and a resume got it when it changed.
      // `finalize` has no `defaultCwd`, so the directory the run used goes with the result.
      if (limitTimer) clearTimeout(limitTimer);
      // The shutdown of the server ended this run. Its row stays `running`, and the next start fails it as
      // `orphaned` and retries it once. A run that the shutdown ended is no cancel by the person.
      if (stopping || lostClaims.has(runId)) return;
      // What the session holds now: a resume adds to what it held, and a fresh session holds the full prompt. After a
      // compaction the CLI's summary replaced the messages, so the session holds nothing for certain.
      const resumedIt = executed.result.resumeAttempted === true && executed.result.resumeFallback !== true;
      const promptHeld = executed.result.compacted === true ? [] : resumedIt && resumeBuilt ? resumeBuilt.held : built.held;
      const finished = { ...executed, result: { ...executed.result, execution, systemPromptHash, skillDigest: built.skillDigest, promptHeld } };
      // A run the limit ended is no cancel. It fails with `deadline`, and `limitHit` tells the retry rule to stop.
      const result: FinalizeResult = limitHit ? { ...finished, failureCode: "deadline", failureMessage: `The run passed the limit of its role: ${role.timeoutSec} seconds.`, retryNotBefore: null, result: { ...finished.result, limitHit: true } } : finished;
      // The deadline is now + 60 s once the provider has settled; finalize must commit before it.
      await asCurrentOwner(db, runId, () => deps.runs.setDeadline(runId, new Date(Date.now() + FINALIZE_DEADLINE_MS)));
      if (result.failureCode === "auth_required") result.credential = credential;
      await finalize(runId, result, producedOutput, limitHit ? false : controller.signal.aborted, environmentName, built.policy);
    } catch (err) {
      log.error("run execution threw", { runId, error: err instanceof Error ? err.message : String(err) });
      if (stopping || lostClaims.has(runId)) return;
      await finalize(runId, failed("adapter_failed", err instanceof Error ? err.message : String(err)), producedOutput, controller.signal.aborted, environmentName).catch((inner) =>
        log.error("run finalization failed", { runId, error: inner instanceof Error ? inner.message : String(inner) }),
      );
    } finally {
      clearInterval(cancelPoll);
      if (limitTimer) clearTimeout(limitTimer);
      controllers.delete(runId);
      processes.delete(runId);
      // Before the key, because a lease is the thing somebody is paying for. `releaseForRun` never throws; the
      // `catch` is the belt beside the braces, and a release that still fails leaves a row the reaper picks up.
      if (placement) await deps.environments.releaseForRun(placement.lease).catch(() => undefined);
      if (key) await deps.keys.revoke(run.companyId, agent.id, key.id).catch(() => undefined);
      // Plan Part A, Task A4: the skill files of the run. Nothing happens when the run wrote none.
      try {
        removeSkillFiles(runSkillsDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId, runId }));
      } catch (err) {
        log.warn("skill files were not deleted", { runId, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /**
   * Part 9: the function's plan, read from its pipeline. Null when the function has no pipeline. An install writes no
   * plan, so the body is empty until the lead writes one. The lead still reads the section, with the function's id.
   */
  async function planOfFunction(functionId: string, agentId: string, companyId: string): Promise<PlanOfRun | null> {
    const pipelineId = await pipelineOfFunction(db, companyId, functionId);
    if (!pipelineId) return null;
    const d = (await listDocumentsByOwner(db, companyId, "pipeline", pipelineId)).find((row) => row.key === PLAN_DOCUMENT.key);
    const rev = d?.currentRevisionId ? await findRevisionById(db, companyId, d.currentRevisionId) : null;
    const fn = await findFunction(db, companyId, functionId);
    if (!fn) return null;
    return { optionalPlanning: fn.optionalPlanning, body: d && rev ? deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, agentId) : "", businessFunctionId: functionId, functionName: fn.name, byLead: (await leadOfPipeline(db, companyId, pipelineId)) === agentId, acceptedAt: fn.planAcceptedAt ? fn.planAcceptedAt.toISOString().slice(0, 10) : null };
  }

  /**
   * Part E, Task E3b: the open runtime faults of the teams this agent leads, with the fix of each. A fault of the
   * lead itself is left out: the lead's own run is the one that failed. A read that fails gives none.
   */
  async function teamRuntimeFaultsFor(companyId: string, agentId: string): Promise<TeamRuntimeFault[]> {
    try {
      const faults: TeamRuntimeFault[] = [];
      for (const teamId of await teamsLedBy(db, companyId, agentId)) {
        for (const open of await listOpenRuntimeFaults(db, { companyId, teamId })) {
          // A browser fault is the browser service's to clear while the run goes on, so the lead reads only the others.
          if (open.agentId === agentId || !failsTheRun(open.fault)) continue;
          const teammate = await findAgent(db, companyId, open.agentId);
          const onTask = open.taskId ? await findTask(db, companyId, open.taskId) : null;
          const fix = open.fault.fix ? { setting: NETWORK_ACCESS_LABEL, value: "on" } : null;
          faults.push({ agent: teammate?.name ?? "A teammate", task: onTask?.identifier ?? null, error: open.fault.error, fix });
        }
      }
      return faults;
    } catch (err) {
      log.warn("the team's runtime faults were not read; prompt built without them", { agentId, error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  }

  async function buildContext(run: RunRow, agent: AgentRow, company: CompanyRow) {
    const task = run.taskId ? await findTask(db, run.companyId, run.taskId) : null;
    const wake = run.wakeId ? await findWake(db, run.wakeId) : null;
    const payload = (wake?.payload ?? {}) as { commentIds?: string[]; queuedCommentIds?: string[] };
    const names = new Map<string, string>();
    for (const a of await listAgents(db, run.companyId)) names.set(`agent:${a.id}`, a.name);
    const label = async (kind: string | null, id: string | null) => {
      if (!kind || !id) return "Someone";
      if (kind === "agent") return names.get(`agent:${id}`) ?? "Agent";
      return (await findUserById(db, id))?.displayName ?? "Operator";
    };
    // The kind `system` is the server. `label` gives "Operator" for it, so the server is decided here.
    const wakeBy = wake?.requestedByKind && wake.requestedById && wake.requestedByKind !== "system" ? await label(wake.requestedByKind, wake.requestedById) : null;
    let delivered: TaskComment[] = [];
    if (task) {
      // Queued comments become real comments by their author before the prompt is built (Task 7).
      delivered = await db.transaction((tx) => deps.agentApi.deliverQueued(tx, run.companyId, task.id, run.id));
    }
    const policy = task && !task.workProductId && !task.conversationAgentId && !task.routineRunId
      ? await executionForTask(db, run.companyId, task.id, task, run.id) : STANDARD_RUN;
    const comments = task ? await listCommentsForTask(db, run.companyId, task.id) : [];
    const wakeIds = new Set([...(payload.commentIds ?? []), ...delivered.map((c) => c.id)]);
    const wakeComments = [];
    const thread = [];
    for (const c of comments) {
      // Review independently against the human brief. An agent handoff is
      // supporting evidence, available via task history, never user direction.
      if (policy.kind === "delivery" && policy.phase === "deliveryReview" && c.authorKind === "agent") continue;
      const results = c.deliveredWork?.map(work => ({ title: work.title, workProductId: work.workProductId, revisionId: work.revisionId }));
      const body = deps.trust.bodyForAgent(c.body, c.sourceTrust ?? null, run.agentId);
      const entry = { author: await label(c.authorKind, c.authorId), body: results ? body + "\n" + JSON.stringify(results) : body, createdAt: c.createdAt.toISOString() };
      if (wakeIds.has(c.id)) wakeComments.push(entry);
      else thread.push(entry);
    }
    const documents: PromptInput["documents"] = [];
    const functionDocuments: FunctionDocumentLine[] = [];
    const attachedDocuments: FunctionDocumentLine[] = [];
    let plan: PlanOfRun | null = null;
    const fn = task ? await functionOfTask(db, run.companyId, task.id) : null;
    if (task) {
      // Each document of the function is 1 line. Only the person's answers print in full. One function had 21
      // documents of 321,251 characters, and each prompt of its agents held all of them.
      const ofFunction = (fn?.pipelineId ? await listDocumentLinesByOwner(db, run.companyId, "pipeline", fn.pipelineId) : []).filter((d) => d.key !== PLAN_DOCUMENT.key);
      const lineOf = (d: { id: string; key: string; title: string; purpose: string | null; chars: number; changedAt: Date; note: string | null; sourceTrust: SourceTrust | null }): FunctionDocumentLine => ({ id: d.id, key: d.key, title: d.title, purpose: d.purpose, chars: d.chars, changedOn: d.changedAt.toISOString().slice(0, 10), note: deps.trust.noteForAgent(d.note, d.sourceTrust ?? null, run.agentId) });
      const answersDocument = ofFunction.find((d) => d.key === ANSWERS_DOCUMENT.key);
      const answersRevision = answersDocument ? await findRevisionById(db, run.companyId, answersDocument.revisionId) : null;
      if (answersDocument && answersRevision) documents.push({ key: answersDocument.key, title: answersDocument.title, body: deps.trust.bodyForAgent(answersRevision.body, answersDocument.sourceTrust ?? null, run.agentId), source: "answers" });
      const own = await listDocumentsByOwner(db, run.companyId, "task", task.id);
      /*
       * Each document that the maker of the task attached is 1 line that says who attached it. No attached document prints.
       * The person's answers, the plan and the task's own documents print in their own place, so they are no attached document.
       */
      const elsewhere = new Set([...own.map((d) => d.id), ...(answersDocument ? [answersDocument.id] : [])]);
      const attachedInFunction = new Map<string, FunctionDocumentLine>();
      for (const d of await listAttachedDocuments(db, run.companyId, task.id)) {
        const inFunction = d.ownerKind === "pipeline" && d.ownerId === fn?.pipelineId;
        if (elsewhere.has(d.id) || (inFunction && d.key === PLAN_DOCUMENT.key)) continue;
        const by = d.addedByKind && d.addedById ? await label(d.addedByKind, d.addedById) : null;
        const line: FunctionDocumentLine = { ...lineOf(d), attached: { by, hidden: deps.trust.hiddenFromAgent(d.sourceTrust ?? null, run.agentId) } };
        if (inFunction) attachedInFunction.set(d.id, line);
        else attachedDocuments.push(line);
      }
      for (const d of ofFunction) functionDocuments.push(attachedInFunction.get(d.id) ?? lineOf(d));
      // The task's own documents print in full.
      for (const d of own) {
        const rev = d.currentRevisionId ? await findRevisionById(db, run.companyId, d.currentRevisionId) : null;
        if (rev) documents.push({ key: d.key, title: d.title, body: deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, run.agentId), source: "task" });
      }
      if (fn?.pipelineId) plan = await planOfFunction(fn.functionId, run.agentId, run.companyId);
    }
    const answers: AnsweredInteraction[] = [];
    const openQuestions: OpenQuestion[] = [];
    if (task) {
      // Every interaction a person has resolved on this task, oldest first. A `pending` row has no answer to read yet,
      // and a `withdrawn` one is the agent's own retraction, so neither is rendered as an answer.
      // A `change_requested` request reaches the agent through the sent-back section of its wake, so it is not rendered here.
      // A request that a run of this task made on a task of its own is read here too: this task waits for it.
      const asked = [...(await listInteractionsForTask(db, run.companyId, task.id)), ...(await listRequestsAskedFromTask(db, run.companyId, task.id))].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      for (const row of asked) {
        const i = toTaskInteraction(row);
        // A question of an agent that still waits is a fact of the run, so the agent does not ask it again.
        if (i.status === "pending" && i.kind === "questions" && row.requestedByAgentId) {
          const asked = Array.isArray(i.payload.questions) ? (i.payload.questions as Array<{ prompt?: unknown; options?: unknown }>) : [];
          openQuestions.push({
            id: i.id,
            title: i.title,
            askedBy: row.requestedByAgentId === run.agentId ? null : await label("agent", row.requestedByAgentId),
            askedAt: i.createdAt,
            stopsTheTask: interactionHoldsTask(i.payload),
            questions: asked.map((question) => ({
              prompt: String(question.prompt ?? ""),
              options: Array.isArray(question.options) ? (question.options as Array<{ label?: unknown }>).map((option) => String(option.label ?? "")) : [],
            })),
          });
        }
        if (i.status === "pending" || i.status === "withdrawn" || i.status === "change_requested") continue;
        answers.push({
          kind: i.kind,
          status: i.status,
          title: i.title,
          payload: i.payload,
          result: i.result ?? {},
          answeredBy: await label(i.resolvedBy?.kind ?? null, i.resolvedBy?.id ?? null),
          answeredAt: i.resolvedAt ?? i.updatedAt,
        });
      }
    }
    // The answer to each request for an account that a run of this task made. The kind `system` is the server.
    const accountAnswers: AnsweredAccount[] = [];
    for (const answer of task ? await accountAnswersOfTask(db, run.companyId, task.id) : []) {
      const { answeredBy, ...rest } = answer;
      accountAnswers.push({ ...rest, answeredBy: answeredBy && answeredBy.kind !== "system" ? await label(answeredBy.kind, answeredBy.id) : null });
    }
    const parent = task?.parentTaskId ? await findTask(db, run.companyId, task.parentTaskId) : null;
    const children = task ? await listChildren(db, run.companyId, task.id) : [];
    /*
     * UX fixes, Task 10: what each finished child and each finished input produced. The summary is the task's
     * resolution, else its latest comment. The agent reads
     * the document keys here, so it does not fetch the other task to learn them.
     */
    const resultsOf = async (finished: TaskRow[]): Promise<TaskResults> => ({
      total: finished.length,
      shown: await Promise.all(
        finished.slice(0, RESULTS_MAX_TASKS).map(async (t) => {
          const latest = t.resolution ? null : (await listCommentsForTask(db, run.companyId, t.id)).at(-1);
          const summary = t.resolution ?? (latest ? deps.trust.bodyForAgent(latest.body, latest.sourceTrust ?? null, run.agentId) : null);
          const docs = await listDocumentsByOwner(db, run.companyId, "task", t.id);
          return { id: t.id, identifier: t.identifier, title: t.title, summary, documents: docs.map((d) => ({ id: d.id, key: d.key, title: d.title })) };
        }),
      ),
    });
    const childResults = await resultsOf(children.filter((c) => c.status === "done"));
    const inputResults = task ? await resultsOf(await listDoneBlockersForTask(db, run.companyId, task.id)) : null;
    const kind = agent.harness?.kind ?? "process";
    // Plan Part E, Task E1: a person rule can bind one stage and one role. The run has the stage of its task's work
    // product and the role of its agent. A check-in has no stage. The rules of the run use it.
    const runScope = { stageKey: task?.workProductStageId ? await stageKeyOf(db, run.companyId, task.workProductStageId) : null, roleKey: agent.solutionRoleKey ?? null };
    // The skill of the task. The run loads it as the stage's skill only when the stage gives it.
    const skillOfRun = task ? await skillOfTask(db, run.companyId, task.id) : null;
    const stageSkillId = skillOfRun?.ofStage ? skillOfRun.id : null;
    // Plan 2026-12-01, task 1.5: a run that writes the task of a next stage gets the skill of that stage, so it reads
    // the method that the agent of that stage follows. They are the next stages that the prompt gives in full.
    const workProduct = task ? await workProductOfTask(db, run.companyId, task.id) : null;
    const deliverable = workProduct?.sendsOut ? await findWorkProduct(db, run.companyId, workProduct.id) : null;
    const ownerHandoff = deliverable ? await hasOwnerHandoff(db, deliverable) : false;
    const nextStageSkillIds = (workProduct?.nextStageSkills ?? []).map((one) => one.skillId);
    // Plan 2026-11-24, Part B: the run of a task that a routine made reads the routine's skills with the agent's own.
    const routineOfTask = task?.routineRunId ? await findRoutineOfRun(db, run.companyId, task.routineRunId) : null;
    const routineId = routineOfTask?.id ?? null;
    // The skills of the run: the methods of the agent, read before the task. A run with no skill has no method, so
    // a failure to read them fails the run before the harness starts. `execute` records the sentence and plans the
    // retry, as for each fault before the harness.
    // The tools this agent can reach load beside them. A failure is logged and the prompt has no tools section.
    // The same scope the server holds this agent's acts by, so the prompt shows every rule that can hold one.
    // A check-in has no task, so its scope comes from the agent's own function, else from the agent's team.
    const scope = await scopeOfCall(db, run.companyId, { agentId: agent.id, taskId: task?.id ?? null });
    const [givenSkills, connections] = await Promise.all([
      deps.skills
        ? deps.skills.forAgent(run.companyId, agent.id, { functionId: fn?.functionId ?? (!task ? scope.businessFunctionId : null), skillMode: policy.skillMode, routineId, stageSkillId, nextStageSkillIds }).catch((err) => {
            throw new Error(`The skills of ${agent.name} could not be read, so the run did not start: ${err instanceof Error ? err.message : String(err)}`);
          })
        : [],
      deps.connections
        ? deps.connections
            .listForAgent(run.companyId, agent.id, null)
            .then((r) => r.connections)
            .catch((err) => {
              log.warn("connections unavailable; prompt built without them", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
              return undefined;
            })
        : undefined,
    ]);
    // Each connection slot of the function that no reached tool fills. A function has the slots of its entry, and
    // the slot of each open connect task that its lead raised with suggest_connection.
    const reachedKinds = new Set((connections ?? []).flatMap((connection) => connection.tools.flatMap((tool) => tool.kinds)));
    const pinned = await packageRunDefinition(db, run.id);
    const definition = pinned ?? (fn ? await functionDefinition(db, fn.functionId, fn.solutionKey) : null);
    const slots = new Map((definition?.startingWork.connections ?? []).map(slot => [slot.key, slot]));
    for (const row of fn ? await openConnectTasksOf(db, run.companyId, fn.functionId) : []) {
      const slot = await slotOfTask(db, row);
      if (slot && !slots.has(slot.key)) slots.set(slot.key, slot);
    }
    const emptySlots = [...slots.values()].filter((slot) => !reachedKinds.has(slot.kind)).map((slot) => ({ label: slot.label, kind: slot.kind, fallback: slot.fallback }));
    // Plan Part A, Task A4: a harness that reads files gets each skill as a file of this run. The `finally` of
    // `execute` deletes the directory. A write that fails is logged, and the prompt carries the bodies instead.
    // A stage has a skill, and this run does not hold it: the skill is off. The stage section of the prompt says so too.
    if (stageSkillId && !givenSkills.some((skill) => skill.ofStage)) log.warn("the run of a stage task did not get the skill of its stage", { runId: run.id, taskId: task?.id, stageKey: runScope.stageKey, skillId: stageSkillId });
    // Session instruction identity excludes temporary mount paths, and includes auxiliary files.
    const skillDigest = createHash("sha256").update(JSON.stringify(givenSkills)).digest("hex");
    let skills: (PromptSkill & { path?: string })[] = givenSkills;
    let skillsDir: string | null = null;
    if (policy.kind !== "lookback" && givenSkills.length > 0 && agent.harness && readsSkillFiles(deps.registry.get(agent.harness.kind), agent.harness.config)) {
      try {
        const dir = runSkillsDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId, runId: run.id });
        const written = new Map(writeSkillFiles(dir, givenSkills).map((file) => [file.slug, file.path]));
        skills = givenSkills.map((skill) => ({ ...skill, path: written.get(skill.slug)! }));
        skillsDir = dir;
      } catch (err) {
        log.warn("skill files unavailable", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    // Plan Part F, Task F1: a person rule with a check shows its key, so a review names the check in record_review.
    const rules = await Promise.all(
      (await listActiveRules(db, run.companyId, scope.functionIds, runScope)).map(async (rule) => ({
        text: rule.text,
        effect: rule.effect,
        tool: rule.tool,
        act: rule.act,
        source: rule.source,
        checkQuestion: rule.checkQuestion,
        ruleKey: rule.source === "person" && rule.checkQuestion ? await keyOfRule(db, run.companyId, rule) : null,
      })),
    );
    // A check-in has no task. When the scope is one function, the run still reads that function's plan.
    // An agent with no function, on a team that runs two or more functions, gets no plan on a check-in,
    // because the server cannot choose one.
    if (!task && scope.businessFunctionId) plan = await planOfFunction(scope.businessFunctionId, run.agentId, run.companyId);
    // PRD 4.7: the north star and the goals of the task's function or, on a check-in, of the team's one function.
    const runFunctionId = fn?.functionId ?? (!task ? scope.businessFunctionId : null) ?? null;
    const outcome = runFunctionId
      ? await outcomeOfRun(db, run.companyId, runFunctionId, agent.id, task?.goalId ?? null, new Date()).catch((err) => {
          log.warn("the north star was not read; prompt built without it", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
          return null;
        })
      : null;
    // The web tools of this run: the setting of the agent's team on the Tools page, read when the run starts.
    const webTools = await webToolAccessOfAgent(db, run.companyId, agent);
    const sharedDir = ensureCompanySharedDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId });
    if (task && policy.kind === "delivery") {
      for (const reply of await assignmentReplies(db, run.companyId, task.id, agent.id)) {
        thread.push({ author: await label("user", reply.userId), body: reply.body, createdAt: reply.createdAt.toISOString() });
      }
    }
    const linked = task?.conversationAgentId === agent.id && await assignmentForThread(db,run.companyId,task.id);
    const assignment = linked && await findTask(db,run.companyId,linked);
    const activeAssignment = assignment && assignment.status !== "done" && assignment.status !== "cancelled";
    const pending = activeAssignment && task ? new Set((await assignmentTurns(db,assignment)).actionable(task.id)) : null;
    const approvalTurn = task?.conversationAgentId === agent.id ? await acceptanceTurn(db, run.companyId, task.id) : null;
    const input: PromptInput = {
      ...(activeAssignment && { assignmentConversation: true }),
      ...(task && policy.kind === "delivery" && { assignmentComments: (await assignmentTurns(db,task)).actionable(task.id) }),
      ...(task?.conversationAgentId === agent.id && (pending?.size || comments.some(c => c.mailKind === "question" || c.mailKind === "reviewed_question")) ? {
        privateTurns: comments.filter(c => pending ? pending.has(c.id) : c.mailKind === "question" && !comments.some(reply => reply.replyTo === c.id && reply.mailKind === "final" && reply.sourceTrust?.state !== "quarantined"))
          .map(c => ({ id: c.id, ...(c.id === approvalTurn && { requireAcceptance: true }), body: deps.trust.bodyForAgent(c.body, c.sourceTrust ?? null, agent.id) })),
      } : {}),
      agent: { name: agent.name, slug: agent.slug, title: agent.title, charter: agent.charter },
      execution: policy,
      company: { name: company.name },
      task: task
        ? {
            identifier: task.identifier,
            title: task.title,
            description: task.requiredSource
              ? task.description + "\n" + await deps.tasks.researchInstructions(run.companyId, agent.id, task.id, task.requiredSource)
              : task.description,
            status: task.status,
            priority: task.priority,
            writtenBy: { by: task.createdByKind && task.createdById && task.createdByKind !== "system" ? await label(task.createdByKind, task.createdById) : null, at: task.createdAt.toISOString() },
            parent: parent ? { identifier: parent.identifier, title: parent.title } : null,
            children: children.map((c) => ({ identifier: c.identifier, title: c.title, status: c.status, returnMode: c.returnMode })),
            workProduct: workProduct && ownerHandoff ? { ...workProduct, ownerHandoff } : workProduct,
            childResults,
            inputResults,
            revisionReviews: (await reviewsAwaitingRevision(db, run.companyId, task.id)).map(review => review.identifier),
          }
        : null,
      wakeReason: run.invocationSource as WakeReason,
      wake: wake ? { at: wake.createdAt.toISOString(), by: wakeBy } : undefined,
      wakeComments,
      thread: thread.slice(-30),
      // The last ten, like the thread's last thirty: an answer stays in the prompt after the run that was woken for
      // it, so an interrupted agent still reads what the operator said, and a long history cannot crowd out the task.
      answers: answers.slice(-10),
      accountAnswers: accountAnswers.slice(-10),
      openQuestions,
      documents,
      functionDocuments,
      methodChanges: task && fn ? await methodChanges(db, task, agent.id, fn.functionId) : [],
      attachedDocuments,
      businessFunction: fn ? { name: fn.functionName, functionId: fn.functionId, pipelineId: fn.pipelineId, deliverables: fn.deliverables, counts: fn.counts, wipCap: fn.wipCap, waitingToGoOut: fn.waitingToGoOut, measures: fn.measures, stages: fn.pipelineId ? await stagesOfPipeline(db, run.companyId, fn.pipelineId) : [], folder: ensureFunctionDir(sharedDir, fn), sameEntry: fn.sameEntry.map((other) => ({ name: other.name, functionId: other.functionId, folder: functionDir(sharedDir, other) })) } : null,
      skills,
      connections,
      emptySlots,
      rules,
      plan,
      outcome,
      publicUrl: task ? `${deps.config.webUrl}/c/${company.slug}/tasks/${task.identifier}` : null,
      tools: kind === "process" || kind === "http" ? "http" : "mcp",
      // Read from the harness and the web tool setting, so the run is told what it can do instead of spending itself finding out.
      abilities: agentAbilities(agent.harness as AgentHarness | null, webTools),
      sharedDir,
      wakePayload: payload as Record<string, unknown>,
      teamWork: task ? null : await teamOpenWork(db, run.companyId, agent.id),
      teamRuntimeFaults: await teamRuntimeFaultsFor(run.companyId, agent.id),
    };
    // `skillsDir` is the directory of this run's skill files, or null when the prompt carries the bodies.
    // Keep the task description paired with its actual author, including on resume.
    // A direct brief is also copied into the function's answers when installed.
    // Reference only an identical final section. Keep edited answers and extra context intact.
    if (policy.kind === "delivery" && input.task?.description.trim()) {
      const duplicate = "\n\n## What the boss wants\n" + input.task.description;
      input.documents = input.documents.map(doc =>
        doc.source === "answers" && doc.body.trimEnd().endsWith(duplicate)
          ? { ...doc, body: doc.body.trimEnd().slice(0, -duplicate.length) +
              "\n\n## What the boss wants\nSame as the task description above." }
          : doc);
    }
    const rendered = buildRunPrompt(input);
    return { ...rendered, policy, input, skillDigest, hasVariant: givenSkills.some(skill => skill.variant), task, shellRecovery: wake?.payload.shellRecovery === true, wakeCommentId: payload.commentIds?.at(-1) ?? null, skillsDir, webTools };
  }

  async function finalize(runId: string, result: FinalizeResult, producedOutput: boolean, aborted: boolean, environmentName: string | null = null, execution?: RunPolicy): Promise<void> {
    await asCurrentOwner(db, runId, () => finalizeOwned(runId, result, producedOutput, aborted, environmentName, execution), true);
  }

  async function finalizeOwned(runId: string, result: FinalizeResult, producedOutput: boolean, aborted: boolean, environmentName: string | null = null, execution?: RunPolicy): Promise<void> {
    const run = await findRunById(db, runId);
    if (!run || run.status !== "running") return;
    aborted ||= run.cancelRequestedAt !== null;
    const agent = await findAgent(db, run.companyId, run.agentId);
    if (!agent) return;
    const harness = agent.harness;
    const task = run.taskId ? await findTask(db, run.companyId, run.taskId) : null;
    // A watchdog kill is an abort too, but it is retryable (Decisions) and gets its own sentence.
    // Part E, Task E2: a run whose own runtime failed under it fails with `runtime_fault`, whatever the adapter said.
    // The agent may have ended its turn cleanly after the failure, but its work could not be saved. A task it closed stays closed.
    const fault = run.marks.runtimeFault && failsTheRun(run.marks.runtimeFault) && task?.status !== "done" ? run.marks.runtimeFault : null;
    const failureCode = aborted ? (run.marks.watchdogKill ? "watchdog_killed" : "cancelled") : fault ? "runtime_fault" : result.failureCode;
    if (fault && !aborted) result = { ...result, failureMessage: fault.path ? `${fault.error} (${fault.path})` : fault.error };
    if (task && failureCode === null) await landConversationReply(run, agent, task, result.summary);
    // After the fallback above, so a reply it landed counts as this run's comment and the outcome reads `advanced`.
    const effects = await countEffects(deps, runId, run.taskId, run.companyId);
    // A person asking for a change clears the wait, so a run that ignores that request still gets a continuation.
    const decided = decideOutcome(effects, task?.status ?? null, failureCode !== null);
    const outcome = (run.marks.browserCapacityWaitId || isAgentCapacityWait(task)) && failureCode === null && task?.status !== "done" && task?.status !== "cancelled" ? "blocked" : decided;
    if (run.taskId && (execution?.kind === "lookback" || (execution?.kind === "delivery" && execution.phase === "deliveryReview"))) {
      // A review is auditable on its run, but neither it nor the pre-review owner is resumable.
      await deleteSession(db, agent.id, run.taskId);
    } else if (result.sessionId && run.taskId && harness) {
      // The directory the run used. The sweep and the orphan path do not know it, so they keep the stored one.
      const cwd = typeof harness.config.cwd === "string" ? harness.config.cwd : ((await findSession(db, agent.id, run.taskId))?.cwd ?? null);
      await upsertSession(db, { agentId: agent.id, taskId: run.taskId, companyId: run.companyId, harness: harness.kind, sessionId: result.sessionId, cwd });
    }
    // The stored session goes when a fresh run was asked for and produced none, and when a failed run tried to resume one and
    // got nothing back (a session the CLI no longer has; the adapter already retried fresh once and still has no id to keep).
    const resumeAttempted = result.result.resumeAttempted === true;
    if (run.taskId && !result.sessionId && (run.forceFreshSession || (failureCode !== null && resumeAttempted))) await deleteSession(db, agent.id, run.taskId);

    const base = { exitCode: result.exitCode, signal: result.signal, usage: result.usage, costCents: result.costCents, summary: result.summary, effects, failureMessage: result.failureMessage, result: result.result, sessionId: result.sessionId };

    try {
      await settle(run, agent, task, failureCode, outcome, base, producedOutput, result, environmentName);
    } catch (err) {
      // The deadline sweep (or a cancel) finalized the row between the status check above and finish(): its outcome stands.
      if (err instanceof ConflictError) {
        log.warn("run already finalized; keeping the earlier outcome", { runId, failureCode, detail: err.message });
        return;
      }
      throw err;
    }
    await deps.runs.setDeadline(runId, null);
    await releaseDeferred(run.companyId, run.taskId);
    deps.kick();
  }

  /**
   * D9, the second belt: on a conversation task, the agent's words always land as a comment. The charter tells the
   * Chief to post with `add_comment` (the first belt); when a run ends without having posted, its summary, which is
   * the harness's final assistant text, is posted for it, so the Boss never watches a reply get typed and then vanish.
   *
   * The guard, all four parts of it: the run did not fail (a failure's summary is not a reply, and the task gets its
   * own sentence from `settle`); the summary is non-empty; this run posted no comment of its own (a second copy of
   * what the agent already said would read as a stutter); and the task is this agent's conversation
   * (`conversationAgentId === agent.id`), so an ordinary task never grows a comment the agent did not write, and a
   * scripted or fake run on one never lands "Done." as a line of dialogue.
   */
  async function landConversationReply(run: RunRow, agent: AgentRow, task: TaskRow, summary: string | null): Promise<void> {
    const body = summary?.trim() ?? "";
    if (!body || task.conversationAgentId !== agent.id) return;
    if (await requiresAddressedReply(db, task, run.createdAt)) return;
    if (run.invocationSource === "scheduled" || run.invocationSource === "timer") return;
    const activity = await deps.tasks.activityForRun(run.companyId, task.id, run.id);
    if (activity.some((a) => a.kind === "commented")) return;
    try {
      // Bound to the run so the `commented` activity carries its id and `countEffects` sees it.
      await deps.tasks.addComment(run.companyId, task.id, { body }, { kind: "agent", id: agent.id, runId: run.id });
    } catch (err) {
      log.warn("could not land the run's reply as a comment", { runId: run.id, taskId: task.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The status-specific writes of finalize; finish() is first in every branch, so a lost race writes nothing else. */
  async function settle(run: RunRow, agent: AgentRow, task: TaskRow | null, failureCode: FailureCode | null, outcome: RunOutcome, base: Omit<Parameters<RunService["finish"]>[1], "status" | "outcome" | "failureCode" | "retryAt">, producedOutput: boolean, result: FinalizeResult, environmentName: string | null): Promise<void> {
    const runId = run.id;
    if (failureCode === null) {
      await deps.runs.finish(runId, { ...base, status: "completed", outcome, failureCode: null });
      if (task) await afterSuccess(run, agent, task, outcome);
      await restartAfterRuntimeFault(run, agent);
    } else if (failureCode === "cancelled") {
      await deps.runs.finish(runId, { ...base, status: "cancelled", outcome: null, failureCode: "cancelled" });
      // A cancelled run leaves no stale watchdog sentence behind.
      if (task && task.blockedReasonCode === "inactivity") await deps.blockers.clear(null, { companyId: run.companyId, taskId: task.id, resolvedBy: "operator", runId, expectedCause: "inactivity" });
    } else if (failureCode === "auth_required" && result.credential) {
      const credential = result.credential;
      await db.transaction(async tx => {
        await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode }, tx);
        // Preserve durable progress and independent decisions even if the final provider turn failed.
        if (task?.status !== "cancelled" && base.effects && decideOutcome(base.effects, task?.status ?? null, false) === "no_progress") {
          await holdFailedRun(tx, deps.wakes, run, credential);
        }
      });
      await deps.runs.afterCommittedFinish(runId);
    } else if (failureCode === "auth_required") {
      await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
      // `lastError` is read back into the `agent_error` sentence, so only a readable line may be kept.
      await deps.agents.recordError(run.companyId, agent.id, operatorDetail(result.failureMessage) ?? "Sign-in required", "auth_required");
    } else if (task && failureCode === "runtime_fault" && run.harness === "codex_local" && run.marks.runtimeFault?.kind === "shell_start" && !run.marks.runtimeFault.fix) {
      const detail = run.marks.runtimeFault.error;
      await db.transaction(async tx => {
        const current = await lockTask(tx, run.companyId, task.id);
        await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode }, tx);
        if (current?.assigneeId === agent.id && (!current.blockedReasonCode ||
          ["runtime_fault", "agent_blocked", "shell_unavailable", "deferred", "coalesced"].includes(current.blockedReasonCode))) {
          await deps.blockers.block(tx, { companyId: run.companyId, taskId: task.id, cause: "shell_unavailable", params: { agent: agent.name, detail }, runId });
        }
      });
      await deps.runs.afterCommittedFinish(runId);
    } else if (failureCode === "runtime_fault" && run.marks.runtimeFault?.fix) {
      // Part E, Task E3b: a retry with the same setting fails the same way. The person gets the fix on one card.
      await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
      if (task) {
        await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "runtime_fault", params: { agent: agent.name, ...detailParam(result.failureMessage) }, runId });
        await offerRuntimeFix(run, task, run.marks.runtimeFault, agent.harness?.kind ?? null);
      }
    } else {
      const plan = planRetry({ failureCode, attempt: run.attempt, retryNotBefore: result.retryNotBefore, finishedAt: new Date(), producedOutput, limitHit: result.result.limitHit === true });
      const quotaParams: Record<string, string> = {};
      if (failureCode === "provider_quota" && run.harness === "claude_local" && result.usage?.billing === "subscription") {
        quotaParams.providerPlan = "claude";
        if (typeof result.result.providerResetAt === "string") quotaParams.resetAt = result.result.providerResetAt;
      }
      if (plan.retry) {
        await deps.runs.finish(runId, { ...base, status: "scheduled_retry", outcome: "failed", failureCode, retryAt: plan.at });
        if (task) await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: RETRY_CAUSE[failureCode] ?? "adapter_failed", params: { agent: agent.name, ...(environmentName ? { environment: environmentName } : {}), ...detailParam(result.failureMessage), ...quotaParams, retryAt: plan.at.toISOString(), attempt: run.attempt, max: MAX_ATTEMPTS }, runId });
      } else {
        await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
        // No retry was scheduled, so no sentence here may promise one. `setup_invalid` keeps its own through an exhausted chain
        // too (no number of retries will fix the setup); everything else that stops once — a crash after the run had begun
        // working, a run out of turns — lands on `run_incomplete`, which says the work stopped and what the operator can do.
        // Which of the two setup sentences is honest here. An agent with no harness settings of its own did not
        // choose the value its coding tool just refused, so "change its setup on the agent page" would send the
        // operator to a page with nothing on it to change; that case says where the value came from instead.
        const setupRejected = failureCode === "setup_invalid" || failureCode === "model_access";
        const setupCause: BlockedReasonCode = Object.keys(agent.harness?.config ?? {}).length > 0 ? "setup_invalid" : "setup_invalid_default";
        // A restart that stopped the run twice says so in its own words. `retry_exhausted` reads "{agent} failed N
        // times in a row… change its setup", and neither clause is true of a restart: the agent did not fail and
        // its setup is not the reason. The operator sent to the agent page finds nothing there to change.
        const cause: BlockedReasonCode =
          failureCode === "runtime_fault" ? "runtime_fault" : setupRejected ? setupCause : plan.reason === "orphan_once" ? "restart_stopped" : plan.reason === "exhausted" ? "retry_exhausted" : failureCode === "configuration" ? "no_harness" : "run_incomplete";
        if (task) await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause, params: { agent: agent.name, ...detailParam(result.failureMessage), ...quotaParams, attempts: run.attempt }, runId });
        // A harness that cannot start is a setup problem, not an agent error: the agent card says "Choose how it runs" and no error has to be cleared.
        if (failureCode === "configuration") await deps.blockers.blockAgent(null, { companyId: run.companyId, agentId: agent.id, cause: "no_harness", params: { agent: agent.name, ...detailParam(result.failureMessage) }, mirrorToTasks: true });
        // A setup the coding tool refuses applies to every task this agent holds, so the agent card says it too.
        if (setupRejected) await deps.blockers.blockAgent(null, { companyId: run.companyId, agentId: agent.id, cause: setupCause, params: { agent: agent.name, ...detailParam(result.failureMessage) }, mirrorToTasks: true });
      }
    }
  }

  /**
   * Continue an open agent task when neither a wake nor a request explains what happens next.
   * Once the continuation limit is reached, record the stall for the supervisor. The marker
   * alone contains no question for the boss and must not create an inbox request.
   */
  async function sayIfNothingIsNext(run: RunRow, agent: AgentRow, task: TaskRow): Promise<void> {
    const fresh = await findTask(db, run.companyId, task.id);
    if (!fresh || fresh.status === "done" || fresh.status === "cancelled") return;
    if (fresh.assigneeKind !== "agent" || fresh.assigneeId !== agent.id) return;
    if (fresh.blockedReasonCode) return;
    if (await findPendingWakeForTask(db, run.companyId, agent.id, task.id)) return;
    // Wakes that arrived during the run come back as the next run once it ends: that run is what is next.
    if ((await listDeferredForTask(db, run.companyId, task.id)).length > 0) return;
    // A request that holds the task has its own sentence above. A question that does not stop the task, and a request
    // on a task of its own, put no sentence here. The agent asked and stopped, so it waits, and the answer wakes it.
    if (await agentWaitsOnPerson(db, run.companyId, task.id)) return;
    // The agent asked the person nothing. It carries on.
    const recent = await listRecentRunsForTask(db, task.id, MAX_CARRY_ONS);
    const streak = recent.findIndex((r) => r.invocationSource !== "continuation");
    if ((streak === -1 ? recent.length : streak) < MAX_CARRY_ONS) {
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: agent.id, taskId: task.id, reason: "continuation", detail: run.id, requestedBy: null, payload: { carryOn: true } });
      return;
    }
    await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "awaiting_reply", params: { agent: agent.name }, runId: run.id });
  }

  async function afterSuccess(run: RunRow, agent: AgentRow, task: TaskRow, outcome: RunOutcome): Promise<void> {
    if (run.marks.deliveryHandedOff) return;
    if (run.marks.assignment && await db.transaction(tx => deferForConversation(tx,run.companyId,task.id,run.id))) return;
    if (outcome === "advanced" || outcome === "completed" || outcome === "needs_followup") {
      // The run resolved what the runtime had left on the task, never a sentence the operator still owes an answer to:
      // an open approval or question outlives the run that happened to move the work along. One transaction, so the task
      // never shows a moment with nothing on it.
      await db.transaction((tx) => deps.governance.release(tx, { companyId: run.companyId, taskId: task.id, codes: RUN_RESOLVED_CODES, resolvedBy: "run_advanced", runId: run.id }));
      if (outcome === "advanced") await sayIfNothingIsNext(run, agent, task);
      return;
    }
    if (outcome === "blocked") return; // block_task already wrote `agent_blocked` (Task 12)
    // A run that asked the person and did nothing else waits for the answer. The answer wakes the agent.
    if (await agentWaitsOnPerson(db, run.companyId, task.id)) return;
    // no_progress: a continuation run, at most MAX_CONTINUATIONS, then a one-shot comment and `stranded`.
    const continuations = await deps.tasks.countContinuationRunsForTask(run.companyId, task.id);
    if (continuations < MAX_CONTINUATIONS) {
      await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "completed_without_progress", params: { agent: agent.name }, runId: run.id });
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: agent.id, taskId: task.id, reason: "continuation", detail: run.id, requestedBy: null, payload: { continuation: continuations + 1 } });
      return;
    }
    await deps.tasks.addComment(run.companyId, task.id, { body: `I could not make progress on this task after ${continuations + 1} tries. Please add guidance in a comment or close the task.` }, { kind: "agent", id: agent.id }, { silent: true });
    await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "stranded", params: { agent: agent.name }, runId: run.id });
  }

  /**
   * Part E, Task E3b: one card for the person, with the fix on it. One card for each agent, however many of its tasks
   * the fault stopped. The card shows no raw error. The error stays in its Details. A card that cannot be made is
   * logged, and the task keeps the runtime sentence.
   */
  async function offerRuntimeFix(run: RunRow, task: TaskRow, fault: NonNullable<RunRow["marks"]["runtimeFault"]>, harnessKind: string | null): Promise<void> {
    const fix = fault.fix;
    const interactions = deps.interactions;
    if (!fix || !interactions) return;
    try {
      await db.transaction(async (tx) => {
        await interactions.governWithin(tx, run.companyId, { kind: "runtime", taskId: task.id,
          actor: null, runId: run.id, open: null, payload: { title: `${fix.agentName} cannot run commands on this server. Turn on network access for its shell?`, effect: { kind: "turn_on_shell_network", agentId: fix.agentId, agentName: fix.agentName, taskId: task.id, error: fault.error, ...(harnessKind ? { harnessKind } : {}) } }
        });
      });
    } catch (err) {
      log.warn("the card for a runtime fix was not made", { runId: run.id, taskId: task.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Part E, Task E2: a run of this agent ended with no runtime fault, so its runtime works again. Each other task the
   * fault stopped starts again in a fresh run, once for each fault in total. The wake's key names the task's fault and
   * not the run that worked, so a later run that works queues nothing new. A wake that cannot be queued is logged, and
   * the task keeps its sentence.
   */
  async function restartAfterRuntimeFault(run: RunRow, agent: AgentRow): Promise<void> {
    for (const stopped of await listTasksBlockedByCodes(db, run.companyId, ["runtime_fault"])) {
      if (stopped.id === run.taskId || stopped.assigneeKind !== "agent" || stopped.assigneeId !== agent.id) continue;
      const fault = (await listRecentRunsForTask(db, stopped.id, 1))[0]?.marks.runtimeFault;
      const key = createHash("sha256").update(`${fault?.kind ?? "unknown"}\n${fault?.error ?? ""}`).digest("hex").slice(0, 16);
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: agent.id, taskId: stopped.id, reason: "retry", detail: `runtime:${key}`, requestedBy: null, payload: { forceFreshSession: true } }).catch((err: unknown) => log.warn("a task stopped by a runtime fault was not started again", { runId: run.id, taskId: stopped.id, error: err instanceof Error ? err.message : String(err) }));
    }
  }

  /** Deferred → pending once the run that held them ends. */
  async function releaseDeferred(companyId: string, taskId: string | null): Promise<void> {
    if (!taskId) return;
    await db.transaction(async (tx) => {
      if (!await deps.wakes.promoteDeferred(tx, companyId, taskId)) return;
      // Promotion ends the deferred wait. The scheduler clears retry blockers when it admits a run.
      await deps.governance.release(tx, { companyId, taskId, codes: ["deferred"], resolvedBy: "wake_admitted" });
    });
  }

  return {
    /** Resolves once the run is `running` (or could not start); the adapter keeps going in the background until `drain()`. */
    launch(runId: string): Promise<void> {
      return new Promise<void>((started) => {
        const p = execute(runId, started)
          .catch((err) => log.error("launch failed", { runId, error: err instanceof Error ? err.message : String(err) }))
          .finally(() => {
            inflight.delete(runId);
            lostClaims.delete(runId);
            started();
          });
        inflight.set(runId, p);
      });
    },
    /** Deadline sweep, then the watchdog scan (Task 10). */
    async sweep(now: Date): Promise<void> {
      for (const run of await listPastDeadline(db, now)) {
        await updateRun(db, run.id, { executionControlDeadlineAt: null });
        await finalize(run.id, { exitCode: run.exitCode, signal: run.signal, usage: run.usage, costCents: run.costCents, summary: run.summary, sessionId: run.sessionId, failureCode: "deadline", failureMessage: "Finalization exceeded its 60 s deadline", retryNotBefore: null, result: run.result ?? {} }, true, false);
      }
      await deps.watchdog.evaluate(now);
    },
    /** Boot recovery: a run left queued or running by a dead process. Returns whether a retry was scheduled. */
    async finalizeOrphan(runId: string): Promise<boolean> {
      const run = await findRunById(db, runId);
      if (!run) return false;
      if (run.status === "queued") await deps.runs.start(runId);
      await finalize(runId, { exitCode: null, signal: null, usage: run.usage, costCents: run.costCents, summary: run.summary, sessionId: run.sessionId, failureCode: "orphaned", failureMessage: "Interrupted by a server restart", retryNotBefore: null, result: { ...(run.result ?? {}), orphaned: true } }, false, false);
      return (await findRunById(db, runId))?.status === "scheduled_retry";
    },
    /** Whether this process is actually running the run. A `running` row with no entry here is an orphan (the supervisor's test). */
    abortForLeaseLoss(runId: string) {
      // A worker losing its lease is an uncertain outcome. Only the recovery transaction
      // can settle it, even if the harness promptly reports a successful abort.
      if (!inflight.has(runId)) return;
      lostClaims.add(runId);
      controllers.get(runId)?.abort();
    },
    isInflight(runId: string): boolean {
      return inflight.has(runId);
    },
    drain,
    /**
     * The shutdown of the server. Each agent runs in its own process group, so it lives on after the server unless
     * the server ends it. This ends every run in flight and starts no run after it. Each adapter gets the abort and
     * ends its process group. A group that still runs after `termMs` is killed, and `killMs` is the wait for the
     * runs to release what they hold. The row of each run stays `running`, which is what `reconcileOrphans` reads
     * at the next start. The answer is the number of runs that the shutdown ended.
     */
    async stopForShutdown(wait: { termMs: number; killMs: number }): Promise<number> {
      stopping = true;
      const stopped = inflight.size;
      for (const controller of controllers.values()) controller.abort();
      const drained = drain();
      const within = (ms: number) =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), ms);
          void drained.then(() => {
            clearTimeout(timer);
            resolve(true);
          });
        });
      if (await within(wait.termMs)) return stopped;
      for (const pid of processes.values()) signalProcessGroup(pid, "SIGKILL");
      if (!(await within(wait.killMs))) log.warn("runs were still in flight when the wait of the shutdown ended", { runs: [...inflight.keys()] });
      return stopped;
    },
    decideOutcome,
  };
}

export type Executor = ReturnType<typeof createExecutor>;
