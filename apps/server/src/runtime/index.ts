import type { Database } from "@hindsight-os/db";
import type { AdapterRegistry } from "../adapters/registry";
import type { Config } from "../config";
import type { Logger } from "../log";
import type { AgentApiService } from "../services/agent-api";
import type { AgentKeyService } from "../services/agent-keys";
import type { AgentService } from "../services/agents";
import type { BlockerService } from "../services/blockers";
import type { TaskService } from "../services/tasks";
import type { WakeService } from "../services/wakes";
import type { RunEventBus } from "./event-bus";
import { createExecutor } from "./executor";
import type { createRunService } from "./runs";
import { createScheduler } from "./scheduler";

export interface RuntimeDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "runtimeTickMs" | "publicUrl" | "agentMcpBin">;
  registry: AdapterRegistry;
  services: { blockers: BlockerService; wakes: WakeService; keys: AgentKeyService; agents: AgentService; tasks: TaskService; agentApi: AgentApiService };
  /** The bus and run service are created by the app before the services that need them; the runtime adopts them. */
  bus: RunEventBus;
  runs: ReturnType<typeof createRunService>;
  /** false in the manual test harness: a finished run never kicks the scheduler, so nothing ticks unless the suite calls tick(). */
  autoKick: boolean;
}

/** Assembles the runtime; the one place the scheduler ↔ executor cycle is tied (the executor's finalizer kicks the scheduler; the scheduler launches through the executor). */
export function createRuntime(deps: RuntimeDeps) {
  const { db, log, config, registry, services, bus, runs } = deps;
  const harnessConfigured = (harness: { kind: string; config: Record<string, unknown> } | null) => harness !== null && (registry.get(harness.kind)?.isConfigured(harness.config) ?? false);
  // Late binding: the executor needs kick() before the scheduler exists.
  const kicker = { kick: () => {} };
  const executor = createExecutor({ db, log, config, registry, runs, wakes: services.wakes, blockers: services.blockers, keys: services.keys, agentApi: services.agentApi, kick: () => kicker.kick() });
  const scheduler = createScheduler({ db, log, runs, wakes: services.wakes, blockers: services.blockers, tasks: services.tasks, executor, harnessConfigured, tickMs: config.runtimeTickMs });
  if (deps.autoKick) kicker.kick = scheduler.kick;
  return {
    bus,
    runs,
    wakes: services.wakes,
    blockers: services.blockers,
    agents: services.agents,
    scheduler,
    executor,
    harnessConfigured,
    tick: scheduler.tick,
    kick: scheduler.kick,
    drain: scheduler.drain,
    start: scheduler.start,
    stop: scheduler.stop,
  };
}
export type Runtime = ReturnType<typeof createRuntime>;
