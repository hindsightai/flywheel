import { createHash, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { hostname } from "node:os";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { agents, companies, companySecrets, harnessObservations as observations, harnessRuntimes as runtimes, type Database } from "@hindsightai/db";
import { HarnessModel, type DetectedHarness, type DetectedHarnessKind, type DetectedHarnessList } from "@hindsightai/shared";
import type { Config } from "../config";
import type { AdapterRegistry } from "../adapters/registry";
import { credentialScope, modelProbeEnv } from "./harness-discovery-context";
import { NotFoundError } from "../errors";
import { findAgent } from "../repos/agents";
import { credentialFor } from "./harness-access";
import { lookupHarnessRelease, releaseEnvironment } from "./harness-release";
import type { HarnessService } from "./harnesses";
import type { SecretsService } from "./secrets";

type Runtime = typeof runtimes.$inferSelect;
type Observation = typeof observations.$inferSelect;
type Request = { companyId?: string | undefined; runtimeId?: string | undefined; agentId?: string | undefined };
type Refresh = Request & { companyId: string; kind: DetectedHarnessKind };
const hash = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const day = 86_400_000;
const clock = () => new Date();

function observedInstallation(runtime: Runtime, observation: Observation) {
  return observation.installation === "path" ? runtime.pathInstallations[observation.kind] :
    runtime.inventory.items.find(item => item.kind === observation.kind);
}

function observationId(runtimeId: string, companyId: string | null, agentId: string | undefined,
  kind: DetectedHarnessKind, operation: Observation["operation"], installation: Observation["installation"] = "default") {
  return operation === "release" ? hash(runtimeId, kind, installation, operation)
    : hash(runtimeId, companyId, agentId, kind, installation, operation);
}

function secretKeys(item: DetectedHarness) {
  return [...(item.apiKeyEnv ? [item.apiKeyEnv] : []), ...(item.kind === "claude_local" ? ["CLAUDE_CODE_OAUTH_TOKEN"] : [])];
}

function binaryRevision(path: string | null | undefined) {
  if (!path) return null;
  try {
    const stat = statSync(path, { bigint: true });
    return [stat.ino, stat.ctimeNs, stat.size].join(":");
  } catch { return null; }
}

/** Built-in adapters bound their own child processes. Bound the worker lease for other adapter implementations too. */
async function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Discovery timed out")), 30_000).unref();
    })]);
  } finally { clearTimeout(timer); }
}

export function createHarnessDiscovery(deps: {
  db: Database; config: Pick<Config, "processRole" | "instanceDir" | "version">; registry: AdapterRegistry;
  harnesses: Pick<HarnessService, "list">; secrets: Pick<SecretsService, "readValue">;
  warn: () => void; release?: typeof lookupHarnessRelease;
}) {
  const { db, registry, config } = deps;
  const role = config.processRole ?? "all";
  const runtimeId = role === "all" ? "local" : hostname();
  let publishing: Promise<Runtime> | undefined;
  let processing: Promise<void> | undefined;
  let previous: Runtime | undefined;

  function publish(force = false): Promise<Runtime> {
    if (publishing) return publishing;
    publishing = (async () => {
      const inventory = await deps.harnesses.list({ force });
      const revisions = Object.fromEntries(inventory.items.map(item => [
        item.kind, hash(item.account, credentialFor({ kind: item.kind, config: {} }, {}),
          process.env.ANTHROPIC_BASE_URL, process.env.OPENAI_BASE_URL),
      ]));
      // An explicit "claude" uses PATH, while the default adapter may prefer a private installation.
      // Probe only the adapter's declared binary. Agent settings cannot introduce a new executable here.
      const pathInstallations: Record<string, DetectedHarness> = {};
      await Promise.all(inventory.items.map(async item => {
        const alternate = await registry.pathInstallation?.(item);
        if (alternate) pathInstallations[item.kind] = alternate;
      }));
      for (const item of inventory.items) {
        const pkg = registry.get(item.kind)?.releasePackage;
        if (pkg) revisions["release:" + item.kind] = hash(releaseEnvironment(pkg));
      }
      const stored = previous ?? (await db.select().from(runtimes).where(eq(runtimes.id, runtimeId)))[0];
      const installed = inventory.items.filter(item => item.path && item.version &&
        (registry.get(item.kind)?.discoverModels || registry.get(item.kind)?.releasePackage));
      const revision = hash(config.version, installed.map(item => [item.kind, item.path, item.version,
        pathInstallations[item.kind]?.path, pathInstallations[item.kind]?.version]));
      revisions.upgrade = stored?.revisions.upgrade ?? "";
      const values = { id: runtimeId, seenAt: clock(), inventory, revisions, pathInstallations };
      await db.insert(runtimes).values(values).onConflictDoUpdate({ target: runtimes.id, set: values });
      // Wake prior observations after an upgrade even when nobody has settings open.
      const changed = inventory.items.filter(item => previous && (
        previous.inventory.items.find(old => old.kind === item.kind)?.version !== item.version ||
        previous.pathInstallations[item.kind]?.version !== pathInstallations[item.kind]?.version ||
        previous.revisions["release:" + item.kind] !== revisions["release:" + item.kind] ||
        previous.revisions[item.kind] !== revisions[item.kind]));
      if (revisions.upgrade !== revision) {
        await queueInstalled(values);
        revisions.upgrade = revision;
        await db.update(runtimes).set({ revisions }).where(eq(runtimes.id, runtimeId));
      }
      previous = values;
      if (changed.length) await db.update(observations).set({ nextCheck: clock(), lease: null })
        .where(and(eq(observations.runtimeId, runtimeId), inArray(observations.kind, changed.map(item => item.kind))));
      return values;
    })().finally(() => { publishing = undefined; });
    return publishing;
  }

  async function active(input: Request): Promise<Runtime[]> {
    const live = gt(runtimes.seenAt, new Date(Date.now() - 120_000));
    if (role === "all") {
      if (input.runtimeId && input.runtimeId !== runtimeId) return [];
      // A server used without the background worker (including CLI checks) can discover on first access.
      if (!previous) return [await publish()];
    }
    const selected = input.runtimeId ?? (role === "all" ? runtimeId : undefined);
    const rows = await db.select().from(runtimes).where(and(selected ? eq(runtimes.id, selected) : undefined,
      selected && role !== "all" ? undefined : live)).orderBy(asc(runtimes.id));
    return !rows.length && role === "all" ? [await publish()] : rows;
  }

  async function context(companyId: string | null, agentId?: string) {
    if (!companyId) return null;
    const agent = agentId ? await findAgent(db, companyId, agentId) : null;
    if (agentId && !agent) throw new NotFoundError("Agent not found");
    const keys = await db.select({ id: companySecrets.id, key: companySecrets.key, version: companySecrets.latestVersion,
      updated: companySecrets.updatedAt }).from(companySecrets)
      .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.scope, "company"))).orderBy(asc(companySecrets.key));
    return { agent, keys, companyId };
  }

  function identity(runtime: Runtime, item: DetectedHarness, op: Observation["operation"], ctx: Awaited<ReturnType<typeof context>>) {
    const settings = ctx?.agent?.harness?.kind === item.kind ? ctx.agent.harness.config : {};
    if (op === "release") return { scope: hash(item.path, registry.get(item.kind)?.releasePackage, runtime.revisions["release:" + item.kind]), settings, keys: [] };
    if (!ctx) throw new Error("Model discovery requires a company");
    const keys = ctx.keys.filter(k => secretKeys(item).includes(k.key));
    const scope = hash(item.path, runtime.revisions[item.kind], credentialScope({ item, runtimeId: runtime.id, companyId: ctx.companyId,
        agentId: ctx.agent?.id, settings, instanceDir: config.instanceDir }), keys, settings);
    return { scope, settings, keys };
  }

  async function ensure(runtime: Runtime, companyId: string | null, agentId: string | undefined, item: DetectedHarness,
    operation: Observation["operation"], scope: string, force: boolean, installation: Observation["installation"] = "default") {
    const id = observationId(runtime.id, companyId, agentId, item.kind, operation, installation);
    const same = sql`${observations.scope} = ${scope} and ${observations.version} is not distinct from ${item.version}`;
    const [row] = await db.insert(observations).values({ id, runtimeId: runtime.id, installation,
      companyId: operation === "release" ? null : companyId, agentId: operation === "release" ? null : agentId, kind: item.kind,
      operation, scope, version: item.version }).onConflictDoUpdate({
      target: observations.id,
      set: { scope, version: item.version, nextCheck: clock(), lease: null,
        attemptedAt: sql`case when ${same} then ${observations.attemptedAt} end`,
        failed: sql`case when ${same} then ${observations.failed} else false end`,
        result: sql`case when ${observations.scope} = ${scope} then ${observations.result} end`,
        succeededAt: sql`case when ${observations.scope} = ${scope} then ${observations.succeededAt} end` },
      setWhere: sql`${observations.scope} <> ${scope} or ${observations.version} is distinct from ${item.version}
        or (${force} and ${observations.lease} is null and ${observations.nextCheck} > now()
            and ${observations.attemptedAt} is not null)`,
    }).returning();
    if (row) return row;
    const [existing] = await db.select().from(observations).where(eq(observations.id, id));
    return existing;
  }

  async function view(input: Request, forceKind?: DetectedHarnessKind, worker?: Runtime): Promise<DetectedHarnessList> {
    const workers = worker ? [worker] : await active(input);
    if (input.runtimeId && !workers.length) throw new NotFoundError("Runtime is offline or unavailable");
    const companyId = input.companyId ?? null;
    const ctx = companyId ? await context(companyId, input.agentId) : null;
    const modelOwner = companyId ? and(eq(observations.companyId, companyId),
      input.agentId ? eq(observations.agentId, input.agentId) : isNull(observations.agentId)) : undefined;
    const existing = workers.length ? await db.select().from(observations).where(and(
      inArray(observations.runtimeId, workers.map(w => w.id)), or(isNull(observations.companyId), modelOwner))) : [];
    const saved = new Map(existing.map(row => [row.id, row]));
    let capable = false;
    const lists = await Promise.all(workers.map(async runtime => Promise.all(runtime.inventory.items.map(async standard => {
      const configured = ctx?.agent?.harness?.kind === standard.kind ? ctx.agent.harness.config.command : undefined;
      const pathItem = runtime.pathInstallations[standard.kind];
      const installation = configured && pathItem && (configured === standard.binary || configured === pathItem.path) ? "path" : "default";
      const base = installation === "path" ? pathItem! : standard;
      const item = { ...base, runtimeId: runtime.id, runtimeLabel: runtime.id === "local" ? "Local" : runtime.id };
      const adapter = registry.get(item.kind);
      if (!ctx && adapter?.discoverModels && item.path) {
        item.modelCheck = { source: "builtin", checkedAt: null, succeededAt: null, checking: false };
      }
      const keys = ctx?.keys.filter(k => secretKeys(item).includes(k.key)) ?? [];
      if (keys.length && item.path) item.account = null;
      if (keys.length && (item.status === "needs_login" || item.status === "unknown")) item.status = "ready";
      if (!adapter) return item;
      const offline = Date.now() - runtime.seenAt.getTime() >= 120_000;
      if (offline && forceKind) throw new NotFoundError("Runtime is offline");
      if (offline) { item.status = "unknown"; item.detail = "Runtime is offline."; }
      if (configured && configured !== item.path && configured !== item.binary) {
        item.path = null;
        item.version = null;
        item.status = "unknown";
        item.detail = "The configured executable has no verified release or model information.";
        if (adapter.discoverModels) item.modelCheck = { source: "builtin", checkedAt: null, succeededAt: null, checking: false };
        return item;
      }
      if (worker && (!item.path || item.kind !== forceKind)) return item;
      if (!item.path && forceKind !== item.kind) return item;
      for (const op of ["models", "release"] as const) {
        if (!(op === "models" ? ctx && adapter.discoverModels : adapter.releasePackage)) continue;
        const { scope } = identity(runtime, item, op, ctx);
        const force = forceKind === item.kind;
        if (force) capable = true;
        const prior = saved.get(observationId(runtime.id, companyId, input.agentId, item.kind, op, installation));
        const row = prior?.scope === scope && prior.version === item.version && !force ? prior :
          offline ? undefined : await ensure(runtime, companyId, input.agentId, item, op, scope, force, installation);
        if (!row || row.scope !== scope) continue;
        const timing = { checkedAt: row.attemptedAt?.toISOString() ?? null, succeededAt: row.succeededAt?.toISOString() ?? null,
          checking: !offline && (!!row.lease || row.nextCheck <= clock()) };
        if (op === "models") {
          const prior = row.result?.modelCheck;
          item.modelCheck = { source: prior?.source === "cli" && (offline || row.failed || row.version !== row.result?.version) ? "cache" : prior?.source ?? "builtin", ...timing,
            ...(offline || row.failed ? { error: offline ? "Runtime is offline." : "Couldn’t refresh model choices." } : {}) };
          item.models = row.result?.models ?? base.models;
          if (prior && prior.source !== "builtin" && !item.models.some(model => model.id === item.defaultModel)) {
            item.defaultModel = null;
          }
          item.fields = item.fields.map(field => field.key === "model" && field.type === "select"
            ? { ...field, options: item.models.map(m => ({ label: m.id, value: m.id })) } : field);
        } else {
          const observed = row.result?.releaseCheck;
          const current = !offline && !row.failed && row.version === row.result?.version;
          item.releaseCheck = {
            source: observed?.source ?? "installer", state: "unknown",
            ...(current && observed), ...timing,
            ...(offline || row.failed ? { error: offline ? "Runtime is offline." : "Couldn’t check for updates." } : {}),
          };
        }
      }
      return item;
    }))));
    if (forceKind && !worker && !capable) throw new NotFoundError("This runtime has no installed harness with that check");
    const items = lists.flat();
    const recommended = workers.map(r => r.inventory.recommended).find(Boolean)
      ?? items.find(i => i.status === "ready" && registry.get(i.kind)?.discoverModels)?.kind ?? null;
    return { items, recommended };
  }

  async function queueInstalled(runtime: Runtime, only?: DetectedHarnessKind, authorizedCompanies?: string[]) {
    const installed = runtime.inventory.items.filter(item => item.path && item.version && (!only || item.kind === only));
    if (!installed.length) return;
    const orgs = authorizedCompanies ?? (await db.select({ id: companies.id }).from(companies)).map(row => row.id);
    const assignments = await db.select({ companyId: agents.companyId, agentId: agents.id,
      kind: sql<string>`${agents.harness}->>'kind'` }).from(agents)
      .where(inArray(sql`${agents.harness}->>'kind'`, installed.map(item => item.kind)));
    for (const item of installed) {
      const adapter = registry.get(item.kind);
      if (adapter?.releasePackage) await view({}, item.kind, runtime);
      if (!adapter?.discoverModels) continue;
      for (const companyId of orgs) await view({ companyId }, item.kind, runtime);
      for (const agent of assignments) {
        if (agent.kind === item.kind && orgs.includes(agent.companyId)) await view(agent, item.kind, runtime);
      }
    }
  }

  async function inspect(row: Observation, runtime: Runtime) {
    const base = observedInstallation(runtime, row);
    const adapter = registry.get(row.kind);
    if (!base || !adapter) throw new Error("Unavailable adapter");
    const ctx = await context(row.companyId, row.agentId ?? undefined);
    const { scope, settings, keys } = identity(runtime, base, row.operation, ctx);
    if (scope !== row.scope || base.version !== row.version) {
      await ensure(runtime, row.companyId, row.agentId ?? undefined, base, row.operation, scope, false, row.installation);
      return;
    }
    if (!base.path || !base.version) throw new Error("Missing binary");
    // A custom command cannot be executed by a background settings read on behalf of its author.
    if (settings.command && settings.command !== base.path && settings.command !== base.binary) throw new Error("Unverified command");
    if (row.operation === "release" && adapter.releasePackage) {
      const release = await (deps.release ?? lookupHarnessRelease)({ packageName: adapter.releasePackage, path: base.path, version: base.version, env: releaseEnvironment(adapter.releasePackage) });
      return { version: base.version, releaseCheck: { ...release, checkedAt: null, succeededAt: null, checking: false } };
    }
    if (!adapter.discoverModels || !row.companyId) throw new Error("Unsupported model discovery scope");
    const bindings: Record<string, string> = {};
    for (const key of keys) {
      const value = await deps.secrets.readValue(row.companyId, key.key, db, "inspect");
      if (value) bindings[key.key] = value;
    }
    const env = await modelProbeEnv({ item: base, runtimeId, companyId: row.companyId,
      agentId: row.agentId ?? undefined, instanceDir: config.instanceDir, settings, bindings });
    const result = await adapter.discoverModels({ path: base.path, env });
    const models = HarnessModel.array().max(1024).parse(result.models);
    return { version: base.version, models, modelCheck: { source: result.source, checkedAt: null,
      succeededAt: result.observedAt ?? null, checking: false } };
  }

  async function processOne(runtime: Runtime, row: Observation) {
    const binary = observedInstallation(runtime, row)?.path;
    const revision = binaryRevision(binary);
    const token = randomUUID();
    const matches = and(eq(observations.id, row.id), eq(observations.scope, row.scope));
    const [claimed] = await db.update(observations).set({ lease: token, attemptedAt: clock(),
      nextCheck: new Date(Date.now() + 120_000) }).where(and(matches, lte(observations.nextCheck, sql`clock_timestamp()`))).returning();
    if (!claimed) return;
    const owned = and(matches, eq(observations.lease, token));
    try {
      const result = await bounded(inspect(claimed, runtime));
      if (!result) return;
      const latest = await context(row.companyId, row.agentId ?? undefined);
      const current = binaryRevision(binary) !== revision ? await publish(true) :
        (await db.select().from(runtimes).where(eq(runtimes.id, runtimeId)))[0];
      const item = current && observedInstallation(current, row);
      if (!current || !item) throw new Error("Runtime unavailable");
      const { scope } = identity(current, item, row.operation, latest);
      if (scope !== claimed.scope || item.version !== claimed.version || binaryRevision(binary) !== revision) {
        await ensure(current, row.companyId, row.agentId ?? undefined, item, row.operation, scope, false, row.installation);
        // Replacing an executable can preserve both its path and reported version.
        await db.update(observations).set({ lease: null, nextCheck: clock() }).where(owned);
        return;
      }
      // Built-in suggestions are a fallback. Preserve a previously observed catalog for this account.
      if (result.modelCheck?.source === "builtin" && claimed.result?.modelCheck?.source === "cli") {
        await db.update(observations).set({ failed: true, lease: null, nextCheck: new Date(Date.now() + day) }).where(owned);
        return;
      }
      const succeeded = result.modelCheck?.source === "builtin" || result.releaseCheck?.state === "unknown" ? null
        : result.modelCheck?.succeededAt ? new Date(result.modelCheck.succeededAt) : clock();
      await db.update(observations).set({ result, succeededAt: succeeded, failed: false, lease: null,
        nextCheck: new Date(Date.now() + day * (0.95 + Math.random() * 0.1)) }).where(owned);
    } catch {
      await db.update(observations).set({ failed: true, lease: null, nextCheck: new Date(Date.now() + 60_000) }).where(owned);
    }
  }

  async function tick() {
    if (role !== "all" && role !== "worker") return;
    if (processing) return processing;
    processing = (async () => {
      let runtime = !previous || Date.now() - previous.seenAt.getTime() >= 30_000 ? await publish() :
        (await db.select().from(runtimes).where(eq(runtimes.id, runtimeId)))[0];
      if (!runtime) runtime = await publish();
      const due = await db.select().from(observations).where(and(eq(observations.runtimeId, runtimeId),
        lte(observations.nextCheck, sql`clock_timestamp()`))).orderBy(asc(observations.nextCheck)).limit(8);
      if (due.length) runtime = await publish(true);
      await Promise.all(due.map(row => processOne(runtime, row)));
    })().finally(() => { processing = undefined; });
    return processing;
  }

  return { list: view, tick, async refreshInstalled(companyIds: string[], kind?: DetectedHarnessKind) {
    const workers = role === "all" ? [await publish(true)] : await active({});
    for (const worker of workers) await queueInstalled(worker, kind, companyIds);
    if (role === "all") void tick().catch(deps.warn);
    return workers.length;
  }, async refresh(input: Refresh) {
    await view(input, input.kind);
    if (role === "all") void tick().catch(deps.warn);
  }, start() {
    const run = () => { void tick().catch(deps.warn); };
    run();
    const timer = setInterval(run, 2500).unref();
    return () => clearInterval(timer);
  } };
}
export type HarnessDiscovery = ReturnType<typeof createHarnessDiscovery>;
