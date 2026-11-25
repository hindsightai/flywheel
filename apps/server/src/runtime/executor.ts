import { createHash } from "node:crypto";
import type { Database } from "@hindsight-os/db";
import { agentAbilities, ORGANIZATION_MISSION_DOCUMENT, pacingOf, PLAN_DOCUMENT, type AgentHarness, type BlockedReasonCode, type Claim, type FailureCode, type FunctionRecords, type RunEffects, type RunOutcome, type TaskComment, type WakeReason } from "@hindsight-os/shared";
import type { AdapterExecutionResult } from "../adapters/contract";
import { failed } from "../adapters/contract";
import { agentMcpSpec } from "../adapters/mcp-config";
import type { AdapterRegistry } from "../adapters/registry";
import type { Config } from "../config";
import { ConflictError } from "../errors";
import type { Logger } from "../log";
import { findAgent, listAgents, type AgentRow } from "../repos/agents";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import { findRevisionById, listDocumentsByOwner } from "../repos/documents";
import { functionOfTask, leadOfFunction, leadOfPipeline, leadsATeam, pipelineOfFunction, scopeOfCall, stagesOfPipeline, teamOfAgentRow, teamOfTaskRow, teamOpenWork, teamsLedBy, workProductOfTask } from "../repos/function-of-task";
import { recordsOfFunction } from "../services/function-records";
import { createLibraryService } from "../services/library";
import { lessonsForReviewer } from "../services/reviews";
import { libraryListFor, ownLessonsOf, teamInstructionsOf, toolLessonsFor } from "../services/run-reads";
import { findOpenApproveForEffect, listInteractionsForTask, toTaskInteraction } from "../repos/interactions";
import { keyOfRule, listActiveRules, stageKeyOf } from "../repos/rules";
import { findRunById, listOpenRuntimeFaults, listPastDeadline, listRecentRunsForTask, recordRuntimeFault, updateRun, type RunRow } from "../repos/runs";
import { deleteSession, findSession, lastSessionRecordOf, upsertSession } from "../repos/sessions";
import { listCommentsForTask } from "../repos/task-comments";
import { listDoneBlockersForTask } from "../repos/task-relations";
import { findRoutineOfRun, findTask, listChildren, listTasksBlockedByCodes, type TaskRow } from "../repos/tasks";
import { findUserById } from "../repos/users";
import { findPendingWakeForTask, findWake, listDeferredForTask } from "../repos/wakes";
import { mediaEnv } from "./media-env";
import { readsSkillFiles, removeSkillFiles, writeSkillFiles } from "./skill-files";
import { ensureAgentWorkDir, ensureCompanySharedDir, runSkillsDir } from "./workdir";
import { redactSecrets, redactValue, resolveRoleHarness, type RoleConnections } from "./role-harness";
import type { AgentApiService } from "../services/agent-api";
import type { AgentKeyService } from "../services/agent-keys";
import type { AgentService } from "../services/agents";
import type { BlockerService } from "../services/blockers";
import type { EnvironmentService, Placement } from "../services/environments";
import { CloneOfOtherRepository, prepareClone } from "../services/code-workspaces";
import { RUN_RESOLVED_CODES, type GovernanceBlockers } from "../services/governance-blockers";
import type { BriefInput } from "../services/brief";
import { outcomeOfRun } from "../services/outcome-of-run";
import { isPlanTask } from "../services/setup";
import type { PromptSkill } from "../services/skills";
import { prepareFailure, type PullRequestService } from "../services/pull-requests";
import type { SecretsService } from "../services/secrets";
import type { InteractionService } from "../services/interactions";
import type { TaskService } from "../services/tasks";
import { grantedClaims, type TrustService } from "../services/trust";
import type { WakeService } from "../services/wakes";
import { detailParam, operatorDetail } from "./detail";
import type { ConnectionReachService } from "../services/connection-reach";
import { buildRunPrompt, RESULTS_MAX_TASKS, type AnsweredInteraction, type PlanOfRun, type PromptInput, type TaskResults, type TeamRuntimeFault } from "./prompt";
import { findFunction } from "../repos/business-functions";
import type { MemoryPageRow } from "../repos/memory-pages";
import { MAX_ATTEMPTS, planRetry } from "./retries";
import type { RunService } from "./runs";
import { failsTheRun, fixOf, runtimeFaultOf } from "./runtime-faults";
import type { Watchdog } from "./watchdog";

/** Task 11's memory service as the executor sees it; without one the prompt is built without the memory section. */
export interface RunMemory {
  recallForRun(input: { company: CompanyRow; agent: AgentRow; task: TaskRow | null }): Promise<string[]>;
  /** Plan Task F3: a run on a task recalls by its goal only. A task with no goal recalls nothing. */
  recallForGoal?(input: { company: CompanyRow; agent: AgentRow; task: TaskRow }): Promise<string[]>;
  /** P7: a supervision run recalls what the supervisor found before, by an explicit query, since it has no task to build one from. */
  recallForSupervision?(input: { company: CompanyRow; supervisor: AgentRow; stalls: Array<{ taskIdentifier: string; cause: string }> }): Promise<string[]>;
  /** Part 5, Task 5.5: the mental models a run of the function reads. A missing model is left out. */
  learnedForRun?(input: { company: CompanyRow; functionId: string; task: TaskRow | null }): Promise<Array<{ name: string; content: string; lastRefreshedAt: string | null }>>;
  /** Plan Part E, Task E2: the brief before work on a deliverable, or null. It never throws and never waits past `timeoutMs`. */
  briefForRun?(input: BriefInput): Promise<string | null>;
  /** PRD 4.15.5: the bodies of the pages a run reads, by row id. A page that fails to load is left out. */
  readPagesForRun?(company: CompanyRow, rows: readonly MemoryPageRow[]): Promise<Map<string, { content: string; lastRefreshedAt: string | null }>>;
}

export interface ExecutorDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "webUrl" | "publicUrl" | "agentApiUrl" | "agentMcpBin" | "instanceDir">;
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
  /**
   * Where a run runs. `resolveEnvironment` is read **before** the acquire so the stall sentence can name the place
   * even when the acquire is what failed; `releaseForRun` is called in the same `finally` as the key revoke and
   * never throws, so a teardown that fails cannot turn a completed run into a failed one.
   */
  environments: Pick<EnvironmentService, "resolveEnvironment" | "acquireForRun" | "releaseForRun">;
  /** The repository of a task and a token for it. Only this service reads the App's key. */
  pullRequests: Pick<PullRequestService, "repositoryForRun" | "approvalOwed">;
  tasks: Pick<TaskService, "activityForRun" | "documentRevisionsForRun" | "countTasksCreatedByRun" | "countContinuationRunsForTask" | "addComment" | "retainOperatorFeedback">;
  /** The prompt is the agent's largest read, so another reviewed agent's unpublished words are replaced here too. */
  trust: Pick<TrustService, "bodyForAgent">;
  memory?: RunMemory | undefined;
  /** P6b W12: the skills an agent has been given, rendered into its prompt. Absent in a few older tests. */
  skills?: { forAgent(companyId: string, agentId: string, run?: { stageKey: string | null; routineId?: string | null }): Promise<PromptSkill[]> } | undefined;
  /** The connections an agent can reach, listed in its prompt. Absent in a few older tests. */
  connections?: Pick<ConnectionReachService, "listForAgent"> | undefined;
  /** Part E, Task E3b: a runtime fault with a known fix reaches the person as one card. Absent in older tests. */
  interactions?: Pick<InteractionService, "requestApprovalWithin"> | undefined;
  /** Media parity, Task B3: where a catalog role's env values and MCP servers come from. Absent: a role that names one fails its run. */
  roleConnections?: RoleConnections | undefined;
}

/** What the finalizer settles: an adapter's result, or one the runtime wrote itself (`deadline`, `orphaned`, `watchdog_killed`). */
type FinalizeResult = Omit<AdapterExecutionResult, "failureCode"> & { failureCode: FailureCode | null };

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
const PREPARE_BEAT_MS = 60_000;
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
  const marks = (await findRunById(deps.db, runId))?.marks ?? {}; // block_task / request_review / schedule_wake / open_pull_request flags, written to runs.marks by the agent action routes (Task 12)
  return { comments, taskPatches, documents, childTasks, blocked: marks.blocked === true, reviewRequested: marks.reviewRequested === true, wakeScheduled: marks.wakeScheduled === true, pullRequestOpened: marks.pullRequestOpened === true };
}

/** `waitsOnPullRequest`: the next event on this task comes from GitHub, so a run that only read it left nothing undone. */
export function decideOutcome(effects: RunEffects, taskStatus: string | null, failed: boolean, waitsOnPullRequest = false): RunOutcome {
  if (failed) return "failed";
  if (taskStatus === "done") return "completed";
  if (effects.blocked || taskStatus === "blocked") return "blocked";
  if (effects.reviewRequested || taskStatus === "in_review") return "needs_followup";
  if (effects.comments + effects.taskPatches + effects.documents + effects.childTasks > 0 || effects.wakeScheduled || effects.pullRequestOpened === true || waitsOnPullRequest) return "advanced";
  return "no_progress";
}

/** The sentence each retryable failure gets while it waits for its retry. */
const RETRY_CAUSE: Partial<Record<string, BlockedReasonCode>> = { orphaned: "orphaned", provider_quota: "provider_quota", deadline: "deadline", transient_upstream: "upstream_error", watchdog_killed: "stopped_inactive", adapter_failed: "adapter_failed", environment_unavailable: "environment_unavailable", runtime_fault: "runtime_fault" };

const terminal = (code: "configuration", message: string) => ({ status: "failed" as const, exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: "failed" as const, effects: null, failureCode: code, failureMessage: message, result: {} });

export function createExecutor(deps: ExecutorDeps) {
  const { db, log } = deps;
  // Plan Task F3: a task on a skill that reads the library lists related documents. The search needs only the database.
  const library = createLibraryService({ db, log });
  const inflight = new Map<string, Promise<void>>();

  async function execute(runId: string, started: () => void): Promise<void> {
    const run = await findRunById(db, runId);
    if (!run || run.status !== "queued") return;
    const agent = await findAgent(db, run.companyId, run.agentId);
    const company = await findCompanyById(db, run.companyId);
    const adapter = agent?.harness ? deps.registry.get(agent.harness.kind) : null;
    if (!agent || !company || !agent.harness || !adapter) {
      await deps.runs.finish(runId, terminal("configuration", agent?.harness ? `Unknown harness ${agent.harness.kind}` : "Agent has no harness"));
      return;
    }
    const harness = agent.harness;
    await deps.runs.start(runId);
    started();

    // Everything after start() runs under one try: whatever throws, the run is finalized (never left `running`), the cancel
    // poll is cleared, and the per-run key is revoked.
    const controller = new AbortController();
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
      // One short-lived key per run, revoked at the end: the child never holds a standing credential.
      key = await deps.keys.issueForAgent(run.companyId, agent.id, `run ${runId}`, "run");
      // The prompt and the tool server read the same claims.
      const claims = await grantedClaims(db, run.companyId, agent);
      const built = await buildContext(run, agent, company, claims);
      await deps.runs.appendEvent(runId, "system", { message: "prompt built", ...built.metrics });
      const env: Record<string, string> = {
        // The company's provider credentials first, so nothing can shadow the run's own identity below.
        ...(await loadHarnessSecrets(deps.secrets, run.companyId)),
        HOS_API_URL: deps.config.agentApiUrl,
        HOS_API_KEY: key.token,
        HOS_COMPANY_ID: run.companyId,
        HOS_AGENT_ID: agent.id,
        // The tool server offers only the tools these claims allow, so an agent is never handed a tool it is refused.
        HOS_AGENT_CLAIMS: claims.join(","),
        // The tool server offers the pull request tools only to an agent that can change code.
        ...(agent.harness?.config.codeAccess === true ? { HOS_AGENT_CODE_ACCESS: "1" } : {}),
        HOS_RUN_ID: runId,
        ...(run.taskId ? { HOS_TASK_ID: run.taskId } : {}),
        HOS_WAKE_REASON: run.invocationSource,
        ...(built.wakeCommentId ? { HOS_WAKE_COMMENT_ID: built.wakeCommentId } : {}),
      };
      // Media parity, Task B3: the catalog role's env and MCP servers, from the organization's connections.
      const role = await resolveRoleHarness(harness.config, run.companyId, { agentId: agent.id, runId, taskId: run.taskId }, deps.roleConnections);
      if (!role.ok) {
        await finalize(runId, failed("configuration", role.message), producedOutput, false);
        return;
      }
      // The run's own identity stays: a role value never replaces an HOS_ variable.
      for (const [name, value] of Object.entries(role.env)) if (!name.startsWith("HOS_")) env[name] = value;
      // Resolved immediately before the acquire, and separately from it: `resolveEnvironment` is one read that
      // cannot refuse for a provider reason, so the sentence can name the place even when the acquire is what
      // failed — and on that one path the placement is null by construction. It is read here rather than at the
      // top of the run because `buildContext` delivers queued comments, and nothing may move relative to that.
      const environment = await deps.environments.resolveEnvironment(run.companyId, agent.id);
      environmentName = environment.name;
      // Another machine cannot use this host's own address for the API.
      if (environment.driver !== "local") env.HOS_API_URL = deps.config.publicUrl;
      // The media tools are installed on this machine only: `hindsight-os media install`.
      else Object.assign(env, mediaEnv(deps.config.instanceDir, process.env.PATH));
      // A task with a repository runs in a clone, when its agent can change code. A refusal comes before the acquire, so it costs no lease.
      const repositoryId = harness.config.codeAccess === true ? (built.task?.repositoryId ?? null) : null;
      if (repositoryId && !built.task?.workProductId) {
        await finalize(runId, failed("coding_needs_work_product", "This task names a repository and has no work product."), producedOutput, false, environmentName);
        return;
      }
      if (repositoryId && environment.driver !== "local") {
        await finalize(runId, failed("coding_needs_local", "Coding work runs on the local environment for now."), producedOutput, false, environmentName);
        return;
      }
      try {
        placement = await deps.environments.acquireForRun({ companyId: run.companyId, agentId: agent.id, taskId: run.taskId, runId, environment });
      } catch (err) {
        // The adapter is never reached: a place that will not answer is not a run that half happened.
        await finalize(runId, failed("environment_unavailable", err instanceof Error ? err.message : String(err)), producedOutput, false, environmentName);
        return;
      }
      let cloneCwd: string | null = null;
      if (repositoryId && built.task?.workProductId) {
        // A prepare prints nothing, and a first fetch can take many minutes. The watchdog must not read that as silence.
        const stillPreparing = () => void updateRun(db, runId, { lastOutputAt: new Date() }).catch(() => undefined);
        stillPreparing();
        const beat = setInterval(stillPreparing, PREPARE_BEAT_MS);
        beat.unref();
        try {
          const { repository, token } = await deps.pullRequests.repositoryForRun(run.companyId, repositoryId);
          cloneCwd = (await prepareClone({ instanceDir: deps.config.instanceDir, companyId: run.companyId, workProductId: built.task.workProductId, agentName: agent.name, repository, token, signal: controller.signal })).cwd;
        } catch (err) {
          // Only the class is logged. The text of a git error can hold a URL. The adapter is never reached.
          log.warn("a clone could not be prepared", { runId, kind: err instanceof Error ? err.constructor.name : "unknown" });
          const code = err instanceof CloneOfOtherRepository ? "coding_other_repository" : "environment_unavailable";
          await finalize(runId, failed(code, prepareFailure(err)), producedOutput, controller.signal.aborted, environmentName);
          return;
        } finally {
          clearInterval(beat);
          stillPreparing();
        }
        // A cancel can land after the last git command. The adapter is never reached.
        if (controller.signal.aborted) {
          await finalize(runId, failed("environment_unavailable", "A person cancelled the run during its prepare."), producedOutput, true, environmentName);
          return;
        }
      }
      const defaultCwd = cloneCwd ?? ensureAgentWorkDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId, taskId: run.taskId });
      const session = run.forceFreshSession || !run.taskId ? null : await findSession(db, agent.id, run.taskId);
      // Run six: a harness takes the charter only at a session's start. A resume carries it again when it changed.
      const systemPromptHash = createHash("sha256").update(built.systemPrompt).digest("hex");
      // A session with no stored directory ran somewhere else, so it does not resume in a clone. Off a clone it still resumes.
      const resumable = session && session.harness === harness.kind && !(cloneCwd && session.cwd === null) ? session : null;
      const record = resumable ? await lastSessionRecordOf(db, agent.id, resumable.sessionId) : null;
      // A big session costs its whole size again on every turn. Past the limit the run starts a new session, and the
      // full prompt carries the task's thread, documents and results into it. A session whose last run recorded
      // neither its size nor what it holds is from before this rule, so it starts again too, once.
      const tooBig = record?.contextTokens != null && record.contextTokens > SESSION_MAX_CONTEXT_TOKENS;
      const unmeasured = record !== null && record.held === null;
      if (resumable && (tooBig || unmeasured)) await deps.runs.appendEvent(runId, "system", { message: "session not resumed", sessionId: resumable.sessionId, reason: tooBig ? "too_big" : "unmeasured", contextTokens: record!.contextTokens, limit: SESSION_MAX_CONTEXT_TOKENS });
      const offered = tooBig || unmeasured ? null : resumable;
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
      const executed = await adapter.execute({
        runId,
        companyId: run.companyId,
        agent: { id: agent.id, slug: agent.slug, name: agent.name, harness: harness.kind },
        task: built.task ? { id: built.task.id, identifier: built.task.identifier, title: built.task.title } : null,
        prompt: built.prompt,
        ...(resumeBuilt ? { resumePrompt: resumeBuilt.prompt } : {}),
        systemPrompt: built.systemPrompt,
        config: harness.config,
        env,
        mcp: agentMcpSpec(env, deps.config.agentMcpBin),
        ...(Object.keys(role.mcp).length > 0 ? { roleMcp: role.mcp } : {}),
        session: offered ? { id: offered.sessionId, cwd: offered.cwd, systemPromptChanged } : null,
        defaultCwd,
        skillsDir: built.skillsDir,
        // Where work product crosses from one task to the next; a task's own directory is scratch.
        sharedDir: ensureCompanySharedDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId }),
        forceFreshSession: run.forceFreshSession,
        exec: placement.backend,
        signal: controller.signal,
        // A value from a connection never reaches the run's record, even when the agent prints it.
        onLog: async (stream, chunk) => {
          producedOutput = true;
          await deps.runs.appendLog(runId, stream, redactSecrets(chunk, role.secrets));
        },
        /*
         * The adapters call this without waiting, so a throw here would reach no catch and stop the whole server. On
         * 2026-11-21 one tool result with a NUL byte did that. A write that fails costs one event, and the run goes on.
         */
        onEvent: async (kind, data) => {
          producedOutput = true;
          try {
            // Part E, Task E2: the first runtime fault is recorded at once, so a question the agent asks next is refused.
            const found = runtimeFaultOf(kind, data);
            // Part E, Task E3b: a fault with a known fix carries the fix, so the person gets it on one card.
            const fix = found ? fixOf(found, { id: agent.id, name: agent.name, harness }) : null;
            const fault = found && fix ? { ...found, fix } : found;
            if (fault && (await recordRuntimeFault(db, runId, fault))) log.warn("a run hit a runtime fault", { runId, kind: fault.kind, path: fault.path, fix: Boolean(fix) });
            await deps.runs.appendEvent(runId, kind, redactValue(data, role.secrets));
          } catch (err) {
            log.error("a run event was not recorded", { runId, kind, error: err instanceof Error ? err.message : String(err) });
          }
        },
        onProcessStarted: (pid) => deps.runs.markProcessStarted(runId, pid),
        onSession: (sessionId, model) => deps.runs.setSession(runId, sessionId, model),
      });
      // The session holds this charter after the run: a new session got it first, and a resume got it when it changed.
      // `finalize` has no `defaultCwd`, so the directory the run used goes with the result.
      if (limitTimer) clearTimeout(limitTimer);
      // What the session holds now: a resume adds to what it held, and a fresh session holds the full prompt. After a
      // compaction the CLI's summary replaced the messages, so the session holds nothing for certain.
      const resumedIt = executed.result.resumeAttempted === true && executed.result.resumeFallback !== true;
      const promptHeld = executed.result.compacted === true ? [] : resumedIt && resumeBuilt ? resumeBuilt.held : built.held;
      const finished = { ...executed, result: { ...executed.result, systemPromptHash, promptHeld, ...(cloneCwd ? { cwd: cloneCwd } : {}) } };
      // A run the limit ended is no cancel. It fails with `deadline`, and `limitHit` tells the retry rule to stop.
      const result: FinalizeResult = limitHit ? { ...finished, failureCode: "deadline", failureMessage: `The run passed the limit of its role: ${role.timeoutSec} seconds.`, retryNotBefore: null, result: { ...finished.result, limitHit: true } } : finished;
      // The deadline is now + 60 s once the provider has settled; finalize must commit before it.
      await deps.runs.setDeadline(runId, new Date(Date.now() + FINALIZE_DEADLINE_MS));
      await finalize(runId, result, producedOutput, limitHit ? false : controller.signal.aborted, environmentName);
    } catch (err) {
      log.error("run execution threw", { runId, error: err instanceof Error ? err.message : String(err) });
      await finalize(runId, failed("adapter_failed", err instanceof Error ? err.message : String(err)), producedOutput, controller.signal.aborted, environmentName).catch((inner) =>
        log.error("run finalization failed", { runId, error: inner instanceof Error ? inner.message : String(inner) }),
      );
    } finally {
      clearInterval(cancelPoll);
      if (limitTimer) clearTimeout(limitTimer);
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

  /** Part 9: the function's plan, read from its pipeline. Null when the function has no pipeline or no plan. */
  async function planOfFunction(functionId: string, agentId: string, companyId: string, onPlanTask: boolean): Promise<PlanOfRun | null> {
    const pipelineId = await pipelineOfFunction(db, companyId, functionId);
    if (!pipelineId) return null;
    const d = (await listDocumentsByOwner(db, companyId, "pipeline", pipelineId)).find((row) => row.key === PLAN_DOCUMENT.key);
    const rev = d?.currentRevisionId ? await findRevisionById(db, companyId, d.currentRevisionId) : null;
    if (!d || !rev) return null;
    const fn = await findFunction(db, companyId, functionId);
    if (!fn) return null;
    return { body: deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, agentId), pipelineId, businessFunctionId: functionId, functionName: fn.name, byLead: (await leadOfPipeline(db, companyId, pipelineId)) === agentId, accepted: Boolean(fn.planAcceptedAt), onPlanTask };
  }

  /** The organization's mission. Null for an organization made before the mission was a document. */
  async function missionOfOrganization(companyId: string, agentId: string): Promise<{ body: string; byLead: boolean } | null> {
    const d = (await listDocumentsByOwner(db, companyId, "company", companyId)).find((row) => row.key === ORGANIZATION_MISSION_DOCUMENT.key);
    const rev = d?.currentRevisionId ? await findRevisionById(db, companyId, d.currentRevisionId) : null;
    if (!d || !rev) return null;
    return { body: deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, agentId), byLead: await leadsATeam(db, companyId, agentId) };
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

  async function buildContext(run: RunRow, agent: AgentRow, company: CompanyRow, claims: readonly Claim[]) {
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
    let delivered: TaskComment[] = [];
    if (task) {
      // Queued comments become real comments by their author before the prompt is built (Task 7).
      delivered = await db.transaction((tx) => deps.agentApi.deliverQueued(tx, run.companyId, task.id, run.id));
      // An operator's queued comment is feedback like one posted directly (spec §7a): retained after the commit, never failing the run.
      for (const c of delivered) {
        if (c.author?.kind === "user") void deps.tasks.retainOperatorFeedback(run.companyId, task.id, c.author, c.body, (identifier) => `operator comment on ${identifier}`, `comment:${c.id}`);
      }
    }
    const comments = task ? await listCommentsForTask(db, run.companyId, task.id) : [];
    const wakeIds = new Set([...(payload.commentIds ?? []), ...delivered.map((c) => c.id)]);
    const wakeComments = [];
    const thread = [];
    for (const c of comments) {
      const entry = { author: await label(c.authorKind, c.authorId), body: deps.trust.bodyForAgent(c.body, c.sourceTrust ?? null, run.agentId), createdAt: c.createdAt.toISOString() };
      if (wakeIds.has(c.id)) wakeComments.push(entry);
      else thread.push(entry);
    }
    const documents = [];
    let plan: PlanOfRun | null = null;
    const fn = task ? await functionOfTask(db, run.companyId, task.id) : null;
    if (task) {
      // The task's own documents, then the function's. The function's answers document is the one that
      // carries what the person said, and it was never read before this.
      const owners: Array<["task" | "pipeline", string]> = [["task", task.id]];
      if (fn?.pipelineId) owners.push(["pipeline", fn.pipelineId]);
      for (const [kind, id] of owners) {
        for (const d of await listDocumentsByOwner(db, run.companyId, kind, id)) {
          const rev = d.currentRevisionId ? await findRevisionById(db, run.companyId, d.currentRevisionId) : null;
          if (!rev) continue;
          const body = deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, run.agentId);
          // The function's plan has its own section, right after the rules. Documents does not repeat it.
          if (kind === "pipeline" && d.key === PLAN_DOCUMENT.key) continue;
          documents.push({ key: d.key, title: d.title, body });
        }
      }
      if (fn?.pipelineId) plan = await planOfFunction(fn.functionId, run.agentId, run.companyId, task ? isPlanTask(task) : false);
    }
    const answers: AnsweredInteraction[] = [];
    if (task) {
      // Every interaction a person has resolved on this task, oldest first. A `pending` row holds the task blocked
      // (there is nothing to read yet) and a `withdrawn` one is the agent's own retraction, so neither is rendered.
      // A `change_requested` request reaches the agent through the sent-back section of its wake, so it is not rendered here.
      for (const row of await listInteractionsForTask(db, run.companyId, task.id)) {
        const i = toTaskInteraction(row);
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
          return { identifier: t.identifier, title: t.title, summary, documents: docs.map((d) => ({ id: d.id, key: d.key, title: d.title })) };
        }),
      ),
    });
    const childResults = await resultsOf(children.filter((c) => c.status === "done"));
    const inputResults = task ? await resultsOf(await listDoneBlockersForTask(db, run.companyId, task.id)) : null;
    const stalls = Array.isArray((payload as Record<string, unknown>).stalls) ? ((payload as Record<string, unknown>).stalls as Array<{ taskIdentifier: string; cause: string }>) : [];
    // Plan Task F3 (spec §8.5): a run on a task no longer recalls by its title. It recalls by its goal, when it has one.
    const recall = async (): Promise<string[]> => {
      if (run.invocationSource === "supervision" && deps.memory?.recallForSupervision) return deps.memory.recallForSupervision({ company, supervisor: agent, stalls });
      if (task) return deps.memory?.recallForGoal ? deps.memory.recallForGoal({ company, agent, task }) : [];
      return deps.memory!.recallForRun({ company, agent, task: null });
    };
    const memory = deps.memory
      ? await recall().catch((err) => {
          log.warn("recall failed; prompt built without memory", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
          return [] as string[];
        })
      : [];
    const kind = agent.harness?.kind ?? "process";
    // Plan Part E, Task E1: a person rule can bind one stage and one role. The run has the stage of its task's work
    // product and the role of its agent. A check-in has no stage. The rules and the skill notes that name a rule use it.
    const runScope = { stageKey: task?.workProductStageId ? await stageKeyOf(db, run.companyId, task.workProductStageId) : null, roleKey: agent.solutionRoleKey ?? null };
    // Plan 2026-11-24, Part B: the run of a task that a routine made reads the routine's skills with the agent's own.
    const routineOfTask = task?.routineRunId ? await findRoutineOfRun(db, run.companyId, task.routineRunId) : null;
    const routineId = routineOfTask?.id ?? null;
    // The skills this agent has been given: the company's doctrine, read before the task. A failure to read
    // them is logged and the run goes on without — a run with no doctrine beats a run that never starts.
    // The tools this agent can reach load beside them. A failure is logged and the prompt has no tools section.
    const [givenSkills, connections] = await Promise.all([
      deps.skills
        ? deps.skills.forAgent(run.companyId, agent.id, { stageKey: runScope.stageKey, routineId }).catch((err) => {
            log.warn("skills unavailable; prompt built without them", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
            return [];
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
    // Plan Part A, Task A4: a harness that reads files gets each skill as a file of this run. The `finally` of
    // `execute` deletes the directory. A write that fails is logged, and the prompt carries the bodies instead.
    let skills: (PromptSkill & { path?: string })[] = givenSkills;
    let skillsDir: string | null = null;
    if (givenSkills.length > 0 && agent.harness && readsSkillFiles(deps.registry.get(agent.harness.kind), agent.harness.config)) {
      try {
        const dir = runSkillsDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId, runId: run.id });
        const written = new Map(writeSkillFiles(dir, givenSkills).map((file) => [file.slug, file.path]));
        skills = givenSkills.map((skill) => ({ ...skill, path: written.get(skill.slug)! }));
        skillsDir = dir;
      } catch (err) {
        log.warn("skill files unavailable", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    // Plan Task F3: what the run reads from memory with no recall. Each read that fails is logged, and the run starts.
    const quietly = <T>(what: string, fallback: T, read: () => Promise<T>): Promise<T> =>
      read().catch((err: unknown) => {
        log.warn(`${what} were not read; prompt built without them`, { runId: run.id, error: err instanceof Error ? err.message : String(err) });
        return fallback;
      });
    const runTeamId = await quietly("the team of the run", null as string | null, () => (task ? teamOfTaskRow(db, run.companyId, task, agent) : teamOfAgentRow(db, run.companyId, agent)));
    const [ownLessons, teamLines, toolLessons, libraryList, lessonsToCheck] = await Promise.all([
      quietly("the agent's lessons", [] as string[], () => ownLessonsOf(db, run.companyId, agent.id)),
      quietly("the team's instructions", [] as string[], () => (runTeamId ? teamInstructionsOf(db, run.companyId, runTeamId) : Promise.resolve([]))),
      quietly("the tool lessons", [] as Awaited<ReturnType<typeof toolLessonsFor>>, () => toolLessonsFor(db, run.companyId, connections ?? [])),
      quietly("the library documents", [] as Awaited<ReturnType<typeof libraryListFor>>, () => (task ? libraryListFor(library, run.companyId, task) : Promise.resolve([]))),
      quietly("the lessons to check", [] as Awaited<ReturnType<typeof lessonsForReviewer>>, () => (task ? lessonsForReviewer(db, run.companyId, task, agent.id) : Promise.resolve([]))),
    ]);
    // The same scope the server holds this agent's acts by, so the prompt shows every rule that can hold one.
    // A check-in has no task, so its scope comes from the agent's own function, else from the agent's team.
    const scope = await scopeOfCall(db, run.companyId, { agentId: agent.id, taskId: task?.id ?? null });
    // Plan Part F, Task F1: a person rule with a check shows its key, so a review names the check in record_review.
    const rules = await Promise.all(
      (await listActiveRules(db, run.companyId, scope.functionIds, runScope)).map(async (rule) => ({
        text: rule.text,
        effect: rule.effect,
        tool: rule.tool,
        source: rule.source,
        timesSaid: rule.timesSaid,
        checkQuestion: rule.checkQuestion,
        ruleKey: rule.source === "person" && rule.checkQuestion ? await keyOfRule(db, run.companyId, rule) : null,
      })),
    );
    // A check-in has no task. When the scope is one function, the run still reads that function's plan.
    // An agent with no function, on a team that runs two or more functions, gets no plan on a check-in,
    // because the server cannot choose one.
    if (!task && scope.businessFunctionId) plan = await planOfFunction(scope.businessFunctionId, run.agentId, run.companyId, false);
    // Part 5, Task 5.5: what the team learned, for the task's function or, on a check-in, the team's one function.
    const learnedFunctionId = fn?.functionId ?? (!task ? scope.businessFunctionId : null) ?? null;
    const learned =
      deps.memory?.learnedForRun && learnedFunctionId
        ? await deps.memory.learnedForRun({ company, functionId: learnedFunctionId, task }).catch((err) => {
            log.warn("the team's models were not read; prompt built without them", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
            return [];
          })
        : [];
    // PRD 4.7: the north star and the goals of the same function the run reads its models for.
    const memoryDeps = deps.memory;
    const readPages = memoryDeps?.readPagesForRun ? (rows: readonly MemoryPageRow[]) => memoryDeps.readPagesForRun!(company, rows) : undefined;
    // Task C4: a task of the kept routine "Plan the schedule" reads the pages as a plan_ahead task does.
    const outcomeTask = task ? { id: task.id, openedWith: task.openedWith ?? null, goalId: task.goalId ?? null, description: task.description, keptKey: routineOfTask?.keptKey ?? null } : null;
    const outcome = learnedFunctionId
      ? await outcomeOfRun(db, run.companyId, learnedFunctionId, agent.id, task?.goalId ?? null, new Date(), { task: outcomeTask, ...(readPages ? { readPages } : {}) }).catch((err) => {
          log.warn("the north star was not read; prompt built without it", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
          return null;
        })
      : null;
    // Plan 2026-11-24, Task G2: the lead of the run's function reads its team's records. Another agent reads none.
    const records = learnedFunctionId && (await leadOfFunction(db, run.companyId, learnedFunctionId)) === agent.id ? await quietly("the team's records", null as FunctionRecords | null, () => recordsOfFunction(db, run.companyId, learnedFunctionId)) : null;
    // The settings of the run's function. A run with no function uses the organization's settings.
    const pacingFunction = learnedFunctionId ? await findFunction(db, run.companyId, learnedFunctionId) : null;
    const pacing = pacingOf(pacingFunction?.pacing, company.pacing);
    const workProduct = task ? await workProductOfTask(db, run.companyId, task.id) : null;
    // Plan Part E, Task E2: only a task on a work product gets a brief. It waits at most `briefTimeoutMs`.
    const brief =
      task && workProduct && learnedFunctionId && deps.memory?.briefForRun
        ? await deps.memory.briefForRun({ company, functionId: learnedFunctionId, task: { title: task.title }, workProduct: { id: workProduct.id, title: workProduct.title, typeLabel: workProduct.label }, stage: workProduct.servedStage ?? workProduct.stage, timeoutMs: pacing.briefTimeoutMs })
        : null;
    const input: PromptInput = {
      agent: { id: agent.id, name: agent.name, slug: agent.slug, title: agent.title, charter: agent.charter, solutionRoleKey: agent.solutionRoleKey },
      company: { name: company.name },
      task: task
        ? {
            identifier: task.identifier,
            title: task.title,
            description: task.description,
            status: task.status,
            priority: task.priority,
            parent: parent ? { identifier: parent.identifier, title: parent.title } : null,
            children: children.map((c) => ({ identifier: c.identifier, title: c.title, status: c.status })),
            workProduct,
            childResults,
            inputResults,
          }
        : null,
      wakeReason: run.invocationSource as WakeReason,
      wakeComments,
      thread: thread.slice(-30),
      // The last ten, like the thread's last thirty: an answer stays in the prompt after the run that was woken for
      // it, so an interrupted agent still reads what the operator said, and a long history cannot crowd out the task.
      answers: answers.slice(-10),
      documents,
      businessFunction: fn ? { name: fn.functionName, functionId: fn.functionId, pipelineId: fn.pipelineId, deliverables: fn.deliverables, counts: fn.counts, stages: fn.pipelineId ? await stagesOfPipeline(db, run.companyId, fn.pipelineId) : [], byLead: fn.pipelineId ? (await leadOfPipeline(db, run.companyId, fn.pipelineId)) === agent.id : false } : null,
      skills,
      connections,
      toolLessons,
      ownLessons,
      teamInstructions: teamLines,
      library: libraryList,
      lessonsToCheck: lessonsToCheck.map((lesson) => ({ id: lesson.id, text: lesson.text })),
      rules,
      plan,
      outcome,
      records,
      organizationMission: await missionOfOrganization(run.companyId, run.agentId),
      learned,
      brief,
      pacing,
      memory,
      publicUrl: task ? `${deps.config.webUrl}/c/${company.slug}/tasks/${task.identifier}` : null,
      tools: kind === "process" || kind === "http" ? "http" : "mcp",
      // Part E: an agent that sees create_task writes the task of the next stage.
      canCreateTasks: claims.includes("delegation:tasks:create"),
      // Read from the harness, so the run is told what it can do instead of spending itself finding out.
      abilities: agentAbilities(agent.harness as AgentHarness | null),
      sharedDir: ensureCompanySharedDir({ instanceDir: deps.config.instanceDir, companyId: run.companyId }),
      wakePayload: payload as Record<string, unknown>,
      teamWork: task ? null : await teamOpenWork(db, run.companyId, agent.id),
      teamRuntimeFaults: await teamRuntimeFaultsFor(run.companyId, agent.id),
    };
    // `skillsDir` is the directory of this run's skill files, or null when the prompt carries the bodies.
    return { ...buildRunPrompt(input), input, task, wakeCommentId: payload.commentIds?.at(-1) ?? null, skillsDir };
  }

  async function finalize(runId: string, result: FinalizeResult, producedOutput: boolean, aborted: boolean, environmentName: string | null = null): Promise<void> {
    const run = await findRunById(db, runId);
    if (!run || run.status !== "running") return;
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
    // The server woke the agent to ask the person. A run that ends with no ask left the task with nobody to move it.
    const approvalOwed = task?.repositoryId ? await deps.pullRequests.approvalOwed(run.companyId, task) : false;
    const outcome = decideOutcome(effects, task?.status ?? null, failureCode !== null, Boolean(task?.waitingOn && task.repositoryId) && !approvalOwed);
    if (result.sessionId && run.taskId && harness) {
      // The directory the run used. The sweep and the orphan path do not know it, so they keep the stored one.
      const cwd = typeof harness.config.cwd === "string" ? harness.config.cwd : typeof result.result.cwd === "string" ? result.result.cwd : ((await findSession(db, agent.id, run.taskId))?.cwd ?? null);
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
      if (task && task.blockedReasonCode === "inactivity") await deps.blockers.clear(null, { companyId: run.companyId, taskId: task.id, resolvedBy: "operator", runId });
    } else if (failureCode === "auth_required") {
      await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
      // `lastError` is read back into the `agent_error` sentence, so only a readable line may be kept.
      await deps.agents.recordError(run.companyId, agent.id, operatorDetail(result.failureMessage) ?? "Sign-in required", "auth_required");
    } else if (failureCode === "runtime_fault" && run.marks.runtimeFault?.fix) {
      // Part E, Task E3b: a retry with the same setting fails the same way. The person gets the fix on one card.
      await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
      if (task) {
        await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "runtime_fault", params: { agent: agent.name, ...detailParam(result.failureMessage) }, runId });
        await offerRuntimeFix(run, task, run.marks.runtimeFault, agent.harness?.kind ?? null);
      }
    } else {
      const plan = planRetry({ failureCode, attempt: run.attempt, retryNotBefore: result.retryNotBefore, finishedAt: new Date(), producedOutput, limitHit: result.result.limitHit === true });
      if (plan.retry) {
        await deps.runs.finish(runId, { ...base, status: "scheduled_retry", outcome: "failed", failureCode, retryAt: plan.at });
        if (task) await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: RETRY_CAUSE[failureCode] ?? "adapter_failed", params: { agent: agent.name, ...(environmentName ? { environment: environmentName } : {}), ...detailParam(result.failureMessage), retryAt: plan.at.toISOString(), attempt: run.attempt, max: MAX_ATTEMPTS }, runId });
      } else {
        await deps.runs.finish(runId, { ...base, status: "failed", outcome: "failed", failureCode });
        // No retry was scheduled, so no sentence here may promise one. `setup_invalid` keeps its own through an exhausted chain
        // too (no number of retries will fix the setup); everything else that stops once — a crash after the run had begun
        // working, a run out of turns — lands on `run_incomplete`, which says the work stopped and what the operator can do.
        // Which of the two setup sentences is honest here. An agent with no harness settings of its own did not
        // choose the value its coding tool just refused, so "change its setup on the agent page" would send the
        // operator to a page with nothing on it to change; that case says where the value came from instead.
        const setupCause: BlockedReasonCode = Object.keys(agent.harness?.config ?? {}).length > 0 ? "setup_invalid" : "setup_invalid_default";
        // A restart that stopped the run twice says so in its own words. `retry_exhausted` reads "{agent} failed N
        // times in a row… change its setup", and neither clause is true of a restart: the agent did not fail and
        // its setup is not the reason. The operator sent to the agent page finds nothing there to change.
        const cause: BlockedReasonCode =
          failureCode === "coding_needs_local" || failureCode === "coding_needs_work_product" || failureCode === "coding_other_repository" ? failureCode : failureCode === "runtime_fault" ? "runtime_fault" : failureCode === "setup_invalid" ? setupCause : plan.reason === "orphan_once" ? "restart_stopped" : plan.reason === "exhausted" ? "retry_exhausted" : failureCode === "configuration" ? "no_harness" : "run_incomplete";
        if (task) await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause, params: { agent: agent.name, ...detailParam(result.failureMessage), attempts: run.attempt }, runId });
        // A harness that cannot start is a setup problem, not an agent error: the agent card says "Choose how it runs" and no error has to be cleared.
        if (failureCode === "configuration") await deps.blockers.blockAgent(null, { companyId: run.companyId, agentId: agent.id, cause: "no_harness", params: { agent: agent.name, ...detailParam(result.failureMessage) }, mirrorToTasks: true });
        // A setup the coding tool refuses applies to every task this agent holds, so the agent card says it too.
        if (failureCode === "setup_invalid") await deps.blockers.blockAgent(null, { companyId: run.companyId, agentId: agent.id, cause: setupCause, params: { agent: agent.name, ...detailParam(result.failureMessage) }, mirrorToTasks: true });
      }
    }
  }

  /**
   * A run that moved the work and then stopped is the one outcome that used to say nothing at all, and "nothing at
   * all" is indistinguishable from "still working" to the person looking at it. A real first company proved it: the
   * CEO introduced itself, asked the operator what the company was for — in a comment, not through the question tool
   * — and the task sat "In progress" with no sentence, no pending question and no wake. Nothing was wrong by any
   * measure the runtime had, so nothing was said, and the operator could not tell whether it was their move.
   *
   * It is their move, and that is provable rather than guessed: the task is still open, still assigned to the agent
   * that just ran, carries no sentence of its own, and has no wake queued. Nothing in the system will touch it again
   * until somebody does something. Any one of those being false means someone or something else is next, so nothing
   * is said — a handoff to another agent, a task put in review, an approval the recompute just restated, a wake the
   * agent scheduled for itself.
   *
   * Deliberately says only what is true. It does not claim to know what the agent wanted, because the agent did not
   * say in any way the system can read; the thread is right there and says it in the agent's own words.
   */
  async function sayIfNothingIsNext(run: RunRow, agent: AgentRow, task: TaskRow): Promise<void> {
    const fresh = await findTask(db, run.companyId, task.id);
    if (!fresh || fresh.status === "done" || fresh.status === "cancelled") return;
    if (fresh.assigneeKind !== "agent" || fresh.assigneeId !== agent.id) return;
    if (fresh.blockedReasonCode) return;
    // A task with a repository names who holds the work: its pull request on GitHub. The person owes nothing here.
    if (fresh.waitingOn && fresh.repositoryId && !(await deps.pullRequests.approvalOwed(run.companyId, fresh))) return;
    if (await findPendingWakeForTask(db, run.companyId, agent.id, task.id)) return;
    // Wakes that arrived during the run come back as the next run once it ends: that run is what is next.
    if ((await listDeferredForTask(db, run.companyId, task.id)).length > 0) return;
    // A question or an approval it asked for has its own sentence above, so the agent asked the person nothing. It carries on.
    const recent = await listRecentRunsForTask(db, task.id, MAX_CARRY_ONS);
    const streak = recent.findIndex((r) => r.invocationSource !== "continuation");
    if ((streak === -1 ? recent.length : streak) < MAX_CARRY_ONS) {
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: agent.id, taskId: task.id, reason: "continuation", detail: run.id, requestedBy: null, payload: { carryOn: true } });
      return;
    }
    await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "awaiting_reply", params: { agent: agent.name }, runId: run.id });
  }

  async function afterSuccess(run: RunRow, agent: AgentRow, task: TaskRow, outcome: RunOutcome): Promise<void> {
    if (outcome === "advanced" || outcome === "completed" || outcome === "needs_followup") {
      // The run resolved what the runtime had left on the task, never a sentence the operator still owes an answer to:
      // an open approval or question outlives the run that happened to move the work along. One transaction, so the task
      // never shows a moment with nothing on it.
      await db.transaction((tx) => deps.governance.release(tx, { companyId: run.companyId, taskId: task.id, codes: RUN_RESOLVED_CODES, resolvedBy: "run_advanced", runId: run.id }));
      if (outcome === "advanced") await sayIfNothingIsNext(run, agent, task);
      return;
    }
    if (outcome === "blocked") return; // block_task already wrote `agent_blocked` (Task 12)
    // no_progress: a continuation run, at most MAX_CONTINUATIONS, then a one-shot comment and `stranded`.
    const continuations = await deps.tasks.countContinuationRunsForTask(run.companyId, task.id);
    if (continuations < MAX_CONTINUATIONS) {
      await deps.blockers.block(null, { companyId: run.companyId, taskId: task.id, cause: "completed_without_progress", params: { agent: agent.name }, runId: run.id });
      await deps.wakes.enqueue(null, { companyId: run.companyId, agentId: agent.id, taskId: task.id, reason: "continuation", detail: run.id, requestedBy: null, payload: { continuation: continuations + 1 } });
      return;
    }
    await deps.tasks.addComment(run.companyId, task.id, { body: `I could not make progress on this task after ${continuations + 1} tries. Please add guidance in a comment, reassign it, or close it.` }, { kind: "agent", id: agent.id }, { silent: true });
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
        if (await findOpenApproveForEffect(tx, run.companyId, "turn_on_shell_network", "agentId", fix.agentId)) return;
        await interactions.requestApprovalWithin(tx, run.companyId, task.id, { title: `${fix.agentName} cannot run commands on this server. Turn on network access for its shell?`, effect: { kind: "turn_on_shell_network", agentId: fix.agentId, agentName: fix.agentName, taskId: task.id, error: fault.error, ...(harnessKind ? { harnessKind } : {}) } }, null, run.id);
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
    const deferred = await listDeferredForTask(db, companyId, taskId);
    if (deferred.length === 0) return;
    await db.transaction(async (tx) => {
      await deps.wakes.promoteDeferred(tx, deferred);
      // The `deferred` sentence is the runtime's own; a governance cause on the same task is not resolved by a promotion.
      await deps.governance.release(tx, { companyId, taskId, codes: RUN_RESOLVED_CODES, resolvedBy: "wake_admitted" });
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
    isInflight(runId: string): boolean {
      return inflight.has(runId);
    },
    async drain(): Promise<void> {
      while (inflight.size > 0) await Promise.allSettled([...inflight.values()]);
    },
    decideOutcome,
  };
}

export type Executor = ReturnType<typeof createExecutor>;
