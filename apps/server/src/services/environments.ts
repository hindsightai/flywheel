import { newId, type Database, type Executor } from "@hindsight-os/db";
import {
  getEnvironmentCapabilities,
  type Environment,
  type EnvironmentCapabilities,
  type EnvironmentConfig,
  type EnvironmentConfigField,
  type EnvironmentCreate,
  type EnvironmentDeleteImpact,
  type EnvironmentDriver,
  type EnvironmentPatch,
  type EnvironmentProbeConfig,
  type EnvironmentProbeResult,
  type SandboxProviderKey,
} from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import type { ExecRequest, ExecutionBackend } from "../environments/backend";
import type { ProviderContext, ProviderLease, SandboxProviderModule } from "../environments/contract";
import { createLocalBackend } from "../environments/local";
import type { ProviderRegistry } from "../environments/registry";
import { createSandboxBackend } from "../environments/sandbox";
import { createSshBackend, SSH_CONFIG_FIELDS } from "../environments/ssh";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, DomainError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, listCompanyIds } from "../repos/companies";
import * as repo from "../repos/environments";
import { sentences } from "./sentences";

/**
 * The name of every company's own machine. Fixed, not configurable, and not a field on any form: a company that
 * never opens this page still has somewhere for its agents to run, and that somewhere is the behaviour that
 * shipped in P2.
 */
export const LOCAL_ENVIRONMENT_NAME = "Local";

/**
 * The three codes a probe can answer with, and the whole of what the server composes about one. Each is a key in
 * `en.json`; the operator's sentence is rendered there from `{code, params}` and the provider's own words go to
 * `providerMessage`, verbatim, under the "What the provider said" disclosure.
 */
export const PROBE_CODES = { ok: "environments.probe.ok", failed: "environments.probe.failed", invalidConfig: "environments.probe.invalidConfig" } as const;

/** What a probe runs, everywhere it runs anything. No output is required of it: the exit status is the answer. */
const PROBE_COMMAND = { command: "printf", args: ["hos-probe"] };

/** A probe is a question, not a job. A place that cannot answer in this long has answered. */
const PROBE_TIMEOUT_MS = 60_000;

export interface EnvironmentServiceDeps {
  db: Database;
  log: Logger;
  /** What each harness can run under, which is half of the capability answer. The other half is the providers. */
  registry: AdapterRegistry;
  /** Which sandbox providers answer to a key on this server. A key with no module is an unconfigured provider. */
  providers: ProviderRegistry;
  /**
   * Which keys the company's vault holds, and — at the one moment a place is about to run something — what is
   * behind one. A config stores keys; `resolveCredentials` turns them into values in memory, for the life of a
   * single call, and nothing in between ever holds one.
   */
  secrets: {
    keys(companyId: string): Promise<string[]>;
    readValue(companyId: string, key: string): Promise<string | null>;
  };
}

/** What a driver or a provider calls itself while refusing a configuration, and the fields it accepts. */
interface ConfigShape {
  label: string;
  fields: EnvironmentConfigField[];
}

/**
 * An `ExecutionBackend` and the teardown for whatever making it created. `local` and `ssh` create nothing, so
 * their `release` is a no-op and a caller may always call it; a sandbox's destroys the provider lease. One
 * shape, so the executor has one `finally` and not a branch on the driver.
 */
export interface EnvironmentBackend extends ExecutionBackend {
  release(): Promise<void>;
}

/**
 * The capability answer as it goes over the wire. `EnvironmentCapabilities.drivers` is the `as const` tuple the
 * domain module owns, which is `readonly` and therefore not what a JSON response body's type is; the one copy
 * happens here rather than in the route.
 */
export type EnvironmentCapabilitiesResponse = Omit<EnvironmentCapabilities, "drivers"> & { drivers: EnvironmentDriver[] };

/** Whatever a thrown thing had to say, without ever stringifying an object into `[object Object]`. */
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : typeof err === "string" ? err : "The provider failed without saying why.");

/**
 * A provider that created something and then threw puts the id it did get on the error. That id is the only
 * reference anything will ever have to the thing it made, so it is read structurally rather than by class: a
 * provider is free to throw its own error type as long as it carries the id.
 */
const partialLeaseIdOf = (err: unknown): string | null =>
  typeof err === "object" && err !== null && typeof (err as { providerLeaseId?: unknown }).providerLeaseId === "string" ? (err as { providerLeaseId: string }).providerLeaseId : null;

const isSecretRef = (value: unknown): value is { secretKey: string } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as { secretKey?: unknown }).secretKey === "string";

export function createEnvironmentService(deps: EnvironmentServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const invalid = (label: string, problems: string[]): DomainError =>
    new DomainError("environment_invalid_config", 422, sentences.environmentConfigInvalid(label, problems.join(" ")), { problems });

  /**
   * The field list a config is checked against. `local` takes none; `ssh`'s live beside the backend that reads
   * them; a `sandbox`'s come from the provider registry. A key no module answers to is an unconfigured provider
   * and a create naming one is `422 environment_invalid_config` — the same refusal a provider the operator has
   * not installed would get, which is why the fake is a key in the list and a module only when asked for.
   */
  function fieldsFor(driver: EnvironmentDriver, provider: SandboxProviderKey | null): ConfigShape {
    if (driver === "local") return { label: "Local", fields: [] };
    if (driver === "ssh") return { label: "SSH", fields: SSH_CONFIG_FIELDS };
    const module = requireProvider(provider);
    return { label: module.displayName, fields: module.configFields };
  }

  /** The module behind a key, or the 422 an operator gets for a provider this server does not have. */
  function requireProvider(provider: SandboxProviderKey | null): SandboxProviderModule {
    const key = provider ?? "sandbox";
    const module = provider === null ? null : deps.providers.get(provider);
    if (!module) throw invalid(key, [`No sandbox provider named ${key} is registered on this server.`]);
    return module;
  }

  /**
   * The provider's own look at a config the field list already accepted. Called on create and on patch as well as
   * before every probe, because a field list can only say a value is a number and a provider knows whether it is
   * a number it can use. Pure, synchronous and offline by contract.
   */
  function assertProviderAccepts(driver: EnvironmentDriver, provider: SandboxProviderKey | null, config: Record<string, unknown>): void {
    if (driver !== "sandbox") return;
    const module = requireProvider(provider);
    const verdict = module.validateConfig(config);
    if (!verdict.ok) throw invalid(module.displayName, verdict.errors);
  }

  /**
   * Validate a config against the field list for its driver or provider, and prove every secret reference names a
   * key the vault actually has. Returns the normalized config to store — which, for a `secret` field, is always
   * `{ secretKey }` and never a value. A string where a secret field belongs is `environment_invalid_config`: it is
   * almost certainly a pasted token, and storing it would put a credential in a row that a listing endpoint returns.
   */
  async function normalizeConfig(companyId: string, shape: ConfigShape, config: EnvironmentConfig): Promise<Record<string, unknown>> {
    const problems: string[] = [];
    const normalized: Record<string, unknown> = {};
    // Read once, and only when a secret field was actually sent: the common config has none.
    let vaultKeys: string[] | null = null;
    const vaultHas = async (key: string): Promise<boolean> => {
      vaultKeys ??= await deps.secrets.keys(companyId);
      return vaultKeys.includes(key);
    };
    for (const field of shape.fields) {
      // An unknown key is dropped rather than refused: a provider that removed a field must not make an
      // environment configured before the removal unloadable.
      const value = config[field.key];
      if (value === undefined || value === "") {
        if (field.required) problems.push(`${field.label} is required.`);
        continue;
      }
      switch (field.kind) {
        case "secret": {
          if (!isSecretRef(value)) {
            problems.push(`${field.label} must be stored in the vault, not typed into the configuration.`);
            break;
          }
          if (!(await vaultHas(value.secretKey))) {
            problems.push(`${field.label} names ${value.secretKey}, which this company has no secret for.`);
            break;
          }
          normalized[field.key] = { secretKey: value.secretKey };
          break;
        }
        case "number": {
          if (typeof value !== "number" || !Number.isFinite(value)) problems.push(`${field.label} must be a number.`);
          else normalized[field.key] = value;
          break;
        }
        case "boolean": {
          if (typeof value !== "boolean") problems.push(`${field.label} must be yes or no.`);
          else normalized[field.key] = value;
          break;
        }
        case "stringList": {
          if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) problems.push(`${field.label} must be a list of words.`);
          else normalized[field.key] = [...value];
          break;
        }
        default: {
          if (typeof value !== "string") problems.push(`${field.label} must be text.`);
          else normalized[field.key] = value;
          break;
        }
      }
    }
    if (problems.length > 0) throw invalid(shape.label, problems);
    return normalized;
  }

  /**
   * Idempotent, and safe to call inside the company-create transaction. The partial unique index
   * `environments_company_local_uq` is the real guarantee; this is the path that never trips it.
   */
  async function ensureLocal(companyId: string, tx: Executor = db): Promise<repo.EnvironmentRow> {
    const existing = await repo.findLocalEnvironment(tx, companyId);
    if (existing) return existing;
    // Default unless the company already made something else its default, which only an operator who deliberately
    // moved it can have done. A new company has nothing, so `Local` is the default and nobody chose it.
    const isDefault = (await repo.findDefaultEnvironment(tx, companyId)) === null;
    return repo.insertEnvironment(tx, {
      id: newId(),
      companyId,
      name: LOCAL_ENVIRONMENT_NAME,
      driver: "local",
      provider: null,
      isDefault,
      config: {},
      envVars: {},
    });
  }

  async function present(companyId: string, row: repo.EnvironmentRow): Promise<Environment> {
    const [activeLeases, agentCount] = await Promise.all([repo.countOpenLeasesIn(db, companyId, row.id), repo.countAgentsIn(db, companyId, row.id)]);
    return repo.toEnvironment(row, { activeLeases, agentCount });
  }

  async function load(companyId: string, id: string): Promise<repo.EnvironmentRow> {
    const row = await repo.findEnvironment(db, companyId, id);
    if (!row) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
    return row;
  }

  const nameTaken = (name: string) => new ConflictError(`An environment called "${name}" already exists in this company`, { field: "name" });

  /**
   * Every `{ secretKey }` in a stored config, turned into a value. The map lives for the length of one call and
   * is handed to a backend or a provider in memory: nothing logs it, nothing stores it, and no endpoint returns
   * it. A key the vault no longer has is refused **by name** — the service does not have the value either, so
   * the refusal could not leak one if it tried.
   */
  async function resolveCredentials(companyId: string, name: string, config: Record<string, unknown>): Promise<Record<string, string>> {
    const credentials: Record<string, string> = {};
    for (const value of Object.values(config)) {
      if (!isSecretRef(value)) continue;
      const secret = await deps.secrets.readValue(companyId, value.secretKey);
      if (secret === null) throw invalid(name, [`${value.secretKey} is no longer in this company's vault.`]);
      credentials[value.secretKey] = secret;
    }
    return credentials;
  }

  /** Everything a provider is given for one call, and all of it available from a lease row alone. */
  const providerContext = (input: { companyId: string; environmentId: string | null; name: string; config: Record<string, unknown>; credentials: Record<string, string> }): ProviderContext => ({
    companyId: input.companyId,
    environmentId: input.environmentId,
    name: input.name,
    config: input.config,
    credentials: input.credentials,
    log,
  });

  /** Never throws: a teardown that fails is a line in the log and, for a run, a row the reaper comes back to. */
  async function destroyQuietly(module: SandboxProviderModule, ctx: ProviderContext, lease: { providerLeaseId: string; metadata: Record<string, unknown> }): Promise<void> {
    try {
      await module.destroy(ctx, lease);
    } catch (err) {
      log.warn("a sandbox lease could not be torn down", { provider: module.key, providerLeaseId: lease.providerLeaseId, message: messageOf(err) });
    }
  }

  /**
   * One provider lease, as a backend plus its teardown. A provider that created something and then threw puts the
   * id it did get on the error, which is the only reference anything will ever have to it — so the id is torn
   * down here rather than left for the reaper when the caller is a probe and there is no lease row yet.
   */
  async function openSandbox(module: SandboxProviderModule, ctx: ProviderContext, envVars: Record<string, string>, runId: string | null): Promise<{ backend: ExecutionBackend; release(): Promise<void> }> {
    let lease: ProviderLease;
    try {
      lease = await module.acquire(ctx, { runId, leasePolicy: "ephemeral" });
    } catch (err) {
      const partial = partialLeaseIdOf(err);
      if (partial !== null) await destroyQuietly(module, ctx, { providerLeaseId: partial, metadata: {} });
      throw err;
    }
    return {
      backend: createSandboxBackend({ provider: module, ctx, lease, envVars }),
      release: () => destroyQuietly(module, ctx, { providerLeaseId: lease.providerLeaseId, metadata: lease.metadata }),
    };
  }

  /**
   * The one place a stored environment becomes something that can run a command. Everything above it deals in
   * rows; everything below it deals in processes. The third arm is the only one that creates anything, which is
   * why what comes back carries its own `release`: `local` and `ssh` make nothing and theirs is a no-op.
   */
  async function backendFor(environment: repo.EnvironmentRow, input: { runId?: string | null } = {}): Promise<EnvironmentBackend> {
    const nothingToRelease = async (): Promise<void> => {};
    if (environment.driver === "local") return Object.assign(createLocalBackend(), { release: nothingToRelease });
    const credentials = await resolveCredentials(environment.companyId, environment.name, environment.config);
    if (environment.driver === "ssh") {
      return Object.assign(createSshBackend({ config: environment.config, credentials, envVars: environment.envVars }), { release: nothingToRelease });
    }
    const module = deps.providers.get(environment.provider as SandboxProviderKey);
    // A row whose provider this server has no module for cannot be made into a place, and saying so as a 502 is
    // the same answer a provider that refused a lease gives: the operator's run is not going to happen here.
    if (!module) throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name));
    const ctx = providerContext({ companyId: environment.companyId, environmentId: environment.id, name: environment.name, config: environment.config, credentials });
    const opened = await openSandbox(module, ctx, environment.envVars, input.runId ?? null);
    return Object.assign(opened.backend, { release: opened.release });
  }

  /** `printf hos-probe` through whatever backend this place is, with a ceiling of its own. */
  async function execProbe(backend: ExecutionBackend): Promise<{ ok: boolean; detail: string | null }> {
    const controller = new AbortController();
    const stderr: string[] = [];
    const request: ExecRequest = {
      command: PROBE_COMMAND.command,
      args: [...PROBE_COMMAND.args],
      stdin: null,
      cwd: backend.cwd ?? process.cwd(),
      env: {},
      signal: controller.signal,
      timeoutMs: PROBE_TIMEOUT_MS,
      onStdout: async () => {},
      onStderr: async (chunk) => {
        stderr.push(chunk);
      },
      onSpawn: async () => {},
    };
    const outcome = await backend.exec(request);
    if (outcome.spawnError !== null) return { ok: false, detail: outcome.spawnError };
    if (outcome.timedOut) return { ok: false, detail: `No answer within ${PROBE_TIMEOUT_MS / 1000}s.` };
    if (outcome.exitCode !== 0) return { ok: false, detail: stderr.join("").trim() || `Exit status ${outcome.exitCode ?? "unknown"}.` };
    return { ok: true, detail: stderr.join("").trim() || null };
  }

  /**
   * Saved or unsaved, the same function: a draft has no id and is never written, and everything else about the
   * question is identical. `params` carries only machine values — a provider's `displayName` — and never a
   * provider string, because a provider may own the words on its own form and may not have them spliced into a
   * sentence the product renders. What the provider actually said goes to `providerMessage`, verbatim.
   */
  async function runProbe(input: {
    companyId: string;
    environmentId: string | null;
    name: string;
    driver: EnvironmentDriver;
    provider: SandboxProviderKey | null;
    config: Record<string, unknown>;
    envVars: Record<string, string>;
  }): Promise<EnvironmentProbeResult> {
    const started = Date.now();
    const answer = (ok: boolean, code: string, label: string, providerMessage: string | null): EnvironmentProbeResult => ({
      ok,
      code,
      params: { provider: label },
      providerMessage,
      durationMs: Math.max(0, Date.now() - started),
      at: new Date().toISOString(),
    });

    if (input.driver === "local") return answer(true, PROBE_CODES.ok, LOCAL_ENVIRONMENT_NAME, null);

    if (input.driver === "ssh") {
      let credentials: Record<string, string>;
      try {
        credentials = await resolveCredentials(input.companyId, input.name, input.config);
      } catch (err) {
        return answer(false, PROBE_CODES.invalidConfig, "SSH", messageOf(err));
      }
      const backend = createSshBackend({ config: input.config, credentials, envVars: input.envVars });
      const ran = await execProbe(backend).catch((err: unknown) => ({ ok: false, detail: messageOf(err) }));
      return answer(ran.ok, ran.ok ? PROBE_CODES.ok : PROBE_CODES.failed, "SSH", ran.detail);
    }

    const key = input.provider ?? "sandbox";
    const module = input.provider === null ? null : deps.providers.get(input.provider);
    if (!module) return answer(false, PROBE_CODES.invalidConfig, key, `No sandbox provider named ${key} is registered on this server.`);

    const verdict = module.validateConfig(input.config);
    if (!verdict.ok) return answer(false, PROBE_CODES.invalidConfig, module.displayName, verdict.errors.join(" "));

    let credentials: Record<string, string>;
    try {
      credentials = await resolveCredentials(input.companyId, input.name, input.config);
    } catch (err) {
      return answer(false, PROBE_CODES.invalidConfig, module.displayName, messageOf(err));
    }

    const ctx = providerContext({ companyId: input.companyId, environmentId: input.environmentId, name: input.name, config: input.config, credentials });
    const said = await module.probe(ctx).catch((err: unknown) => ({ ok: false, message: messageOf(err) }));
    if (!said.ok) return answer(false, PROBE_CODES.failed, module.displayName, said.message);
    // Credentials that work prove nothing about whether work can run, so the probe actually runs something —
    // and takes the lease back down in a `finally`, because a probe that leaves a sandbox behind is a bill.
    if (!module.capabilities.runExecution) return answer(true, PROBE_CODES.ok, module.displayName, said.message);
    let opened: { backend: ExecutionBackend; release(): Promise<void> };
    try {
      opened = await openSandbox(module, ctx, input.envVars, null);
    } catch (err) {
      return answer(false, PROBE_CODES.failed, module.displayName, messageOf(err));
    }
    try {
      const ran = await execProbe(opened.backend).catch((err: unknown) => ({ ok: false, detail: messageOf(err) }));
      return answer(ran.ok, ran.ok ? PROBE_CODES.ok : PROBE_CODES.failed, module.displayName, ran.detail ?? said.message);
    } finally {
      await opened.release();
    }
  }

  return {
    ensureLocal,
    backendFor,

    /**
     * What this server can actually do, composed from what the adapter registry and the provider registry
     * declare and from nothing else. The operator's page hides a surface a provider does not claim rather than
     * offering a button that 404s.
     */
    async capabilities(companyId: string): Promise<EnvironmentCapabilitiesResponse> {
      await requireCompany(companyId);
      const harnesses = deps.registry.list().map((m) => ({ kind: m.kind, drivers: m.drivers }));
      const composed = getEnvironmentCapabilities({ harnesses, providers: deps.providers.declarations() });
      return { ...composed, drivers: [...composed.drivers] };
    },

    /** Ask a saved place whether it works, and remember the answer where the list can show it. */
    async probe(companyId: string, id: string): Promise<EnvironmentProbeResult> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      const result = await runProbe({
        companyId,
        environmentId: row.id,
        name: row.name,
        driver: row.driver as EnvironmentDriver,
        provider: row.provider as SandboxProviderKey | null,
        config: row.config,
        envVars: row.envVars,
      });
      await repo.updateEnvironment(db, companyId, id, { lastProbe: result, lastProbeOk: result.ok, lastProbeAt: new Date(result.at) });
      return result;
    },

    /**
     * The same question about a draft nothing has stored yet, so the create form can say yes before the operator
     * commits. The config goes through `normalizeConfig` first, which is what refuses a pasted value where a
     * vault key belongs — a draft probe is not a hole in that rule.
     */
    async probeConfig(companyId: string, draft: EnvironmentProbeConfig): Promise<EnvironmentProbeResult> {
      await requireCompany(companyId);
      const shape = fieldsFor(draft.driver, draft.provider);
      const config = await normalizeConfig(companyId, shape, draft.config);
      return runProbe({
        companyId,
        environmentId: null,
        name: draft.name ?? shape.label,
        driver: draft.driver,
        provider: draft.provider,
        config,
        envVars: {},
      });
    },

    /** The one-off for companies that predate P4a. Idempotent, so it costs one query per company and writes nothing twice. */
    async ensureLocalForAllCompanies(): Promise<number> {
      let made = 0;
      for (const companyId of await listCompanyIds(db)) {
        const before = await repo.findLocalEnvironment(db, companyId);
        if (before) continue;
        await ensureLocal(companyId);
        made += 1;
      }
      if (made > 0) log.info("local environments created for companies that predate P4a", { companies: made });
      return made;
    },

    /** Where an agent with no environment of its own runs. Null only for a company whose rows were deleted by hand. */
    async defaultFor(companyId: string): Promise<repo.EnvironmentRow | null> {
      return repo.findDefaultEnvironment(db, companyId);
    },

    async list(companyId: string): Promise<Environment[]> {
      await requireCompany(companyId);
      const [rows, leases, agents] = await Promise.all([
        repo.listEnvironments(db, companyId),
        repo.countOpenLeasesByEnvironment(db, companyId),
        repo.countAgentsByEnvironment(db, companyId),
      ]);
      return rows.map((row) => repo.toEnvironment(row, { activeLeases: leases.get(row.id) ?? 0, agentCount: agents.get(row.id) ?? 0 }));
    },

    async get(companyId: string, id: string): Promise<Environment> {
      await requireCompany(companyId);
      return present(companyId, await load(companyId, id));
    },

    async create(companyId: string, input: EnvironmentCreate): Promise<Environment> {
      await requireCompany(companyId);
      // Thrown before anything is written, so a refused configuration leaves no row and no half-made name.
      const config = await normalizeConfig(companyId, fieldsFor(input.driver, input.provider), input.config);
      assertProviderAccepts(input.driver, input.provider, config);
      if (input.driver === "local" && (await repo.findLocalEnvironment(db, companyId))) {
        throw new ConflictError("This company already has its own machine; there is nothing a second one would mean", { field: "driver" });
      }
      let row: repo.EnvironmentRow;
      try {
        row = await repo.insertEnvironment(db, {
          id: newId(),
          companyId,
          name: input.name,
          description: input.description,
          driver: input.driver,
          provider: input.provider,
          // Never on create: the first environment a company has is the `Local` row it was made with, and a new
          // one becoming the default is a separate, deliberate patch.
          isDefault: false,
          config,
          envVars: input.envVars,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw nameTaken(input.name);
        throw err;
      }
      log.info("environment created", { companyId, environmentId: row.id, driver: row.driver, provider: row.provider });
      return present(companyId, row);
    },

    async patch(companyId: string, id: string, patch: EnvironmentPatch): Promise<Environment> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findEnvironment(tx, companyId, id);
        if (!current) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
        const changes: repo.EnvironmentChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.description !== undefined) changes.description = patch.description;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.envVars !== undefined) changes.envVars = patch.envVars;
        if (patch.config !== undefined) {
          const driver = current.driver as EnvironmentDriver;
          const provider = current.provider as SandboxProviderKey | null;
          changes.config = await normalizeConfig(companyId, fieldsFor(driver, provider), patch.config);
          assertProviderAccepts(driver, provider, changes.config);
        }
        if (patch.isDefault !== undefined) {
          if (patch.isDefault) {
            // One transaction, because `environments_company_default_uq` would refuse the intermediate state.
            await repo.clearDefaultExcept(tx, companyId, id);
            changes.isDefault = true;
          } else if (current.isDefault) {
            throw new ConflictError("Make another environment the default instead; a company always has one", { field: "isDefault" });
          }
        }
        const updated = await repo.updateEnvironment(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
        return updated;
      });
      return present(companyId, row);
    },

    /** What deleting would take with it, so the confirm says a number rather than a warning. */
    async deleteImpact(companyId: string, id: string): Promise<EnvironmentDeleteImpact> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      const [agents, activeLeases] = await Promise.all([repo.listAgentsIn(db, companyId, row.id), repo.countOpenLeasesIn(db, companyId, row.id)]);
      return { agents, activeLeases, isDefault: row.isDefault };
    },

    /**
     * The default is refused; everything else goes, and `agents.environment_id`'s `on delete set null` leaves its
     * agents running in the company default rather than pointing at nothing. A lease row survives the delete on
     * purpose: it is the only durable reference the reaper has to a sandbox the operator is paying for.
     */
    async remove(companyId: string, id: string): Promise<void> {
      await requireCompany(companyId);
      const row = await load(companyId, id);
      if (row.isDefault) throw new ConflictError("This is where work runs when nobody chose; make another environment the default first", { field: "isDefault" });
      if (!(await repo.deleteEnvironment(db, companyId, id))) throw new NotFoundError("Environment not found", { companyId, environmentId: id });
      log.info("environment deleted", { companyId, environmentId: id, driver: row.driver });
    },
  };
}

export type EnvironmentService = ReturnType<typeof createEnvironmentService>;
