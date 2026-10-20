import { newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Environment,
  EnvironmentConfig,
  EnvironmentConfigField,
  EnvironmentCreate,
  EnvironmentDeleteImpact,
  EnvironmentDriver,
  EnvironmentPatch,
  SandboxProviderKey,
} from "@hindsight-os/shared";
import type { ExecutionBackend } from "../environments/backend";
import { createLocalBackend } from "../environments/local";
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

export interface EnvironmentServiceDeps {
  db: Database;
  log: Logger;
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
   * them; a `sandbox`'s come from the provider registry, which Task 6 builds — until then every sandbox key is
   * unregistered and a create naming one is `422 environment_invalid_config`, the same refusal a provider the
   * operator has not installed would get.
   */
  function fieldsFor(driver: EnvironmentDriver, provider: SandboxProviderKey | null): ConfigShape {
    if (driver === "local") return { label: "Local", fields: [] };
    if (driver === "ssh") return { label: "SSH", fields: SSH_CONFIG_FIELDS };
    const key = provider ?? "sandbox";
    throw invalid(key, [`No sandbox provider named ${key} is registered on this server.`]);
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
  async function resolveCredentials(environment: repo.EnvironmentRow): Promise<Record<string, string>> {
    const credentials: Record<string, string> = {};
    for (const value of Object.values(environment.config)) {
      if (!isSecretRef(value)) continue;
      const secret = await deps.secrets.readValue(environment.companyId, value.secretKey);
      if (secret === null) throw invalid(environment.name, [`${value.secretKey} is no longer in this company's vault.`]);
      credentials[value.secretKey] = secret;
    }
    return credentials;
  }

  /**
   * The one place a stored environment becomes something that can run a command. Everything above it deals in
   * rows; everything below it deals in processes. Task 6 adds the third arm, which needs a lease from a provider
   * and is therefore the only one that cannot be built from the row alone.
   */
  async function backendFor(environment: repo.EnvironmentRow): Promise<ExecutionBackend> {
    if (environment.driver === "local") return createLocalBackend();
    const credentials = await resolveCredentials(environment);
    if (environment.driver === "ssh") return createSshBackend({ config: environment.config, credentials, envVars: environment.envVars });
    throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name));
  }

  return {
    ensureLocal,
    backendFor,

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
          changes.config = await normalizeConfig(companyId, fieldsFor(current.driver as EnvironmentDriver, current.provider as SandboxProviderKey | null), patch.config);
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
