import { createHarnessAccess } from "../services/harness-access";
import type { ConnectionReachService } from "../services/connection-reach";
import type { InteractionService } from "../services/interactions";
import type { PromptSkill } from "../services/skills";
import type { Database } from "@hindsightai/db";
import type { UsageSlot } from "@hindsightai/shared";
import type { AdapterRegistry } from "../adapters/registry";
import type { Config } from "../config";
import type { Logger } from "../log";
import type { AgentApiService } from "../services/agent-api";
import type { AgentKeyService } from "../services/agent-keys";
import type { AgentService } from "../services/agents";
import type { BlockerService } from "../services/blockers";
import type { BudgetService } from "../services/budgets";
import type { CostService } from "../services/costs";
import type { EnvironmentService } from "../services/environments";
import type { GovernanceBlockers } from "../services/governance-blockers";
import type { SecretsService } from "../services/secrets";
import type { SupervisorService } from "../services/supervisor";
import type { TaskService } from "../services/tasks";
import type { TrustService } from "../services/trust";
import type { WakeService } from "../services/wakes";
import type { RunEventBus } from "./event-bus";
import { createRoleConnections } from "./role-harness";
import { createExecutor } from "./executor";
import { createRecovery } from "./recovery";
import type { createRunService } from "./runs";
import type { AttachmentService } from "../services/attachments";
import { remotePackageWorker } from "../services/package-jobs";
import { localPackageWorker } from "../services/package-local-target";
import { createScheduler } from "./scheduler";
import { createWatchdog } from "./watchdog";

export interface RuntimeDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "processRole" | "runtime" | "runtimeTickMs" | "webUrl" | "publicUrl" | "agentApiUrl" | "agentMcpBin" | "instanceDir">;
  registry: AdapterRegistry;
  services: { attachments?: AttachmentService; blockers: BlockerService; governance: Pick<GovernanceBlockers, "release">; wakes: WakeService; keys: AgentKeyService; agents: AgentService; tasks: TaskService; agentApi: AgentApiService; secrets: SecretsService; trust: TrustService; budgets: BudgetService; costs: CostService; environments: Pick<EnvironmentService, "resolveEnvironment" | "acquireForRun" | "releaseForRun">; connections?: Pick<ConnectionReachService, "listForAgent"> | undefined; skills?: { forAgent(companyId: string, agentId: string, run?: { routineId?: string | null; stageSkillId?: string | null }): Promise<PromptSkill[]> } | undefined; interactions?: Pick<InteractionService, "governWithin"> | undefined };
  /** The bus and run service are created by the app before the services that need them; the runtime adopts them. */
  bus: RunEventBus;
  runs: ReturnType<typeof createRunService>;
  /** Test override. Production opens admission only when startup has finished orphan recovery. */
  autoKick?: boolean | undefined;
  /** The claim transaction's lock_timeout (scheduler); the admission_lock test shortens it. */
  claimLockTimeoutMs?: number | undefined;
  /** P6b W2: whether the instance is draining. A function, because it changes while this is running. */
  instanceDraining?: (() => Promise<boolean>) | undefined;
  /** Task 7.1: the USAGE slot. It answers before a run starts, and hears the cost when the run ends. Absent, every run may start. */
  usage?: UsageSlot | undefined;
}

/** Assembles the runtime; the one place the scheduler ↔ executor cycle is tied (the executor's finalizer kicks the scheduler; the scheduler launches through the executor). */
export function createRuntime(deps: RuntimeDeps) {
  const { db, log, config, registry, services, bus, runs } = deps;
  const harnessConfigured = (harness: { kind: string; config: Record<string, unknown> } | null) => harness !== null && (registry.get(harness.kind)?.isConfigured(harness.config) ?? false);
  const distributed = (config.processRole ?? "all") !== "all";
  let kicksEnabled = !distributed && deps.autoKick === true;
  function kick() {
    if (kicksEnabled) scheduler.kick();
  }
  const watchdog = createWatchdog({ db, log, runs, blockers: services.blockers });
  const executor = createExecutor({ packageJobs: services.attachments ? { secrets: services.secrets, attachments: services.attachments } : undefined, db, log, config, registry, watchdog, runs, wakes: services.wakes, blockers: services.blockers, governance: services.governance, keys: services.keys, agents: services.agents, agentApi: services.agentApi, tasks: services.tasks, secrets: services.secrets, trust: services.trust, environments: services.environments, skills: services.skills, connections: services.connections, interactions: services.interactions, roleConnections: createRoleConnections({ db, secrets: services.secrets }), kick });
  const provisionLocal = config.instanceDir ? localPackageWorker(db, config.instanceDir, error => log.warn("Package worker could not reconcile target", { error: String(error) })) : undefined;
  const provisionRemote = remotePackageWorker(db, services.secrets, error => log.warn("Package worker could not reconcile remote target", { error: String(error) }));
  const scheduler = createScheduler({ ...(!distributed && { harnessAccess: createHarnessAccess(db, registry, services.secrets) }), reconcilePackages: () => { if (!distributed) provisionLocal?.(); provisionRemote(); }, db, log, runs, wakes: services.wakes, blockers: services.blockers, governance: services.governance, budgets: services.budgets, costs: services.costs, tasks: services.tasks, executor: distributed ? { launch: async () => {}, drain: async () => {}, sweep: async (now) => { await watchdog.evaluate(now); } } : executor, harnessConfigured, tickMs: config.runtimeTickMs, claimLockTimeoutMs: deps.claimLockTimeoutMs, instanceDraining: deps.instanceDraining, usage: deps.usage });
  // Task 7.1: the end of each run goes to the USAGE slot, with what the ledger booked. After the commit, so the
  // ledger row exists. A throw is logged by the run service and does not change the run.
  const usage = deps.usage;
  if (usage) {
    runs.afterFinished(async (run) => {
      const billed = (await services.costs.billedFor([run.id])).get(run.id) ?? null;
      await usage.afterRun({
        runId: run.id,
        organizationId: run.companyId,
        agentId: run.agentId,
        taskId: run.taskId,
        status: run.status,
        billedCents: billed,
        inputTokens: run.usage?.inputTokens ?? 0,
        outputTokens: run.usage?.outputTokens ?? 0,
        model: run.usage?.model ?? run.model ?? null,
      });
    });
  }
  const recovery = distributed ? { reconcileOrphans: async () => ({ orphaned: 0, retried: 0, runKeysRevoked: 0 }) } : createRecovery({ db, log, finalizeOrphan: executor.finalizeOrphan });
  // Late binding, the second kind (Task 9): the supervisor needs recovery, the executor, runs, and agentApi, so `app.ts`
  // builds it after this function returns and attaches it here. A getter that throws rather than an optional field, so
  // the type stays `SupervisorService` for every caller and a premature read fails where the mistake is.
  let supervisor: SupervisorService | null = null;
  return {
    bus,
    runs,
    wakes: services.wakes,
    blockers: services.blockers,
    agents: services.agents,
    budgets: services.budgets,
    costs: services.costs,
    scheduler,
    executor,
    watchdog,
    recovery,
    harnessConfigured,
    tick: scheduler.tick,
    /** `lastAt: 0` means every registered phase runs on the first tick, which is what both callers want. */
    registerPhase: scheduler.registerPhase,
    kick,
    drain: scheduler.drain,
    start() {
      if (distributed || config.runtime === "off") return;
      kicksEnabled = deps.autoKick !== false;
      scheduler.start();
    },
    stop() {
      kicksEnabled = false;
      scheduler.stop();
    },
    /** Called exactly once, by `app.ts`, immediately after `createSupervisorService`. */
    attachSupervisor(service: SupervisorService): void {
      supervisor = service;
    },
    get supervisor(): SupervisorService {
      if (!supervisor) throw new Error("the supervisor is not attached yet");
      return supervisor;
    },
  };
}
export type Runtime = ReturnType<typeof createRuntime>;
