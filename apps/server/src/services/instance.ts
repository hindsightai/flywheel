import { execFile } from "node:child_process";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq, inArray } from "drizzle-orm";
import { agents, agentWakeupRequests, companies, instanceDatabaseBackups, instanceSettings, newId, runs, type Database } from "@hindsightai/db";
import {
  isNewerVersion,
  normaliseExperimental,
  normaliseGeneral,
  type CloudStack,
  type DatabaseBackup,
  type InstanceInfo,
  type InstanceLifecycle,
  type InstanceSettings,
  type PatchInstanceSettings,
  type TaskDrain,
} from "@hindsightai/shared";
import { NotFoundError } from "../errors";
import type { Logger } from "../log";

const run = promisify(execFile);
const SINGLETON = "default";

export interface InstanceServiceDeps {
  db: Database;
  log: Logger;
  databaseUrl: string;
  /** Where backups are written. Under the instance's own data directory, never inside the repository. */
  dataDir: string;
  now?: () => Date;
  /** Injected so a test can assert what would be run without running pg_dump. */
  dump?: (args: { databaseUrl: string; outPath: string }) => Promise<void>;
  /** The version of the package that runs, or `development`. */
  version?: string;
  /** `<instance>/release.json`, which the CLI's daily check writes. */
  releaseFile?: string | undefined;
  /** The package.json of the running package, which holds its `releaseNotes`. */
  releaseNotesFile?: string | undefined;
}

type VersionState = Pick<InstanceInfo, "update" | "updated" | "releaseCheck">;

/** The reasons the CLI's daily check writes when it gave no version. */
const RELEASE_CHECK_PROBLEMS = ["no-access", "no-version", "failed"] as const;

/** The JSON in a file, or null when the file is missing or is not JSON. */
async function readJson(path: string | undefined): Promise<Record<string, unknown> | null> {
  if (!path) return null;
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * pg_dump, with the connection string passed by environment rather than on the command line.
 *
 * `ps` is world-readable on every machine this runs on, so a `--dsn=postgres://user:password@…` argument is a
 * password disclosed to every local user for as long as the dump takes. `PGPASSWORD`-style environment passing
 * is the standard answer and `postgres` reads `$DATABASE_URL`-shaped input through `-d` only when told to, so
 * the URL goes in the environment and `-d` names the variable's value through the shell-free `execFile`.
 */
async function pgDump({ databaseUrl, outPath }: { databaseUrl: string; outPath: string }): Promise<void> {
  await run("pg_dump", ["--format=custom", "--no-owner", "--file", outPath, "--dbname", "$FLYWHEEL_DUMP_URL"], {
    env: { ...process.env, FLYWHEEL_DUMP_URL: databaseUrl, PGCONNECT_TIMEOUT: "10" },
    // pg_dump expands nothing: pass the URL through the documented variable instead.
    shell: false,
  }).catch(async (cause) => {
    // Fall back to the plain form for a pg_dump that will not read the variable, still never on the argv.
    await run("pg_dump", ["--format=custom", "--no-owner", "--file", outPath], {
      env: { ...process.env, PGDATABASE: databaseUrl, PGCONNECT_TIMEOUT: "10" },
      shell: false,
    }).catch(() => {
      throw cause;
    });
  });
}

export function createInstanceService(deps: InstanceServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());
  const dump = deps.dump ?? pgDump;
  const version = deps.version ?? "development";

  /** The one row, created on first read. Concurrent first reads race into the unique index and re-read. */
  async function row() {
    const [existing] = await db.select().from(instanceSettings).where(eq(instanceSettings.singletonKey, SINGLETON)).limit(1);
    if (existing) return existing;
    await db.insert(instanceSettings).values({ id: newId(), singletonKey: SINGLETON }).onConflictDoNothing();
    const [created] = await db.select().from(instanceSettings).where(eq(instanceSettings.singletonKey, SINGLETON)).limit(1);
    if (!created) throw new Error("instance settings could not be created");
    return created;
  }

  function shape(stored: { general: Record<string, unknown>; experimental: Record<string, unknown>; defaultEnvironmentId: string | null }): InstanceSettings {
    // Parsed rather than cast: every field has a `.catch`, so an unknown key is dropped and a missing one
    // takes its default. That is what lets a flag be removed from the product without migrating anybody.
    return {
      general: normaliseGeneral(stored.general),
      experimental: normaliseExperimental(stored.experimental),
      defaultEnvironmentId: stored.defaultEnvironmentId,
    };
  }

  return {
    async settings(): Promise<InstanceSettings> {
      return shape(await row());
    },

    /**
     * A patch merges into what is stored, field by field.
     *
     * The *stored* value is merged, not the normalised one, so a key this version does not know about
     * survives an unrelated edit. An operator on a newer build who turns one flag off must not silently
     * erase a flag an older build set.
     */
    async patch(input: PatchInstanceSettings): Promise<InstanceSettings> {
      const current = await row();
      const general = { ...current.general, ...(input.general ?? {}) };
      const experimental = { ...current.experimental, ...(input.experimental ?? {}) };
      const changes: Record<string, unknown> = { general, experimental, updatedAt: now() };
      if (input.defaultEnvironmentId !== undefined) changes.defaultEnvironmentId = input.defaultEnvironmentId;
      const [updated] = await db.update(instanceSettings).set(changes).where(eq(instanceSettings.id, current.id)).returning();
      if (!updated) throw new NotFoundError("Instance settings not found");
      return shape(updated);
    },

    /**
     * What the web app shows about versions. `update` comes from the CLI's daily check, and only names a version
     * newer than the one that runs: the file can be older than the last upgrade. `updated` names the running version
     * while it is newer than the one the person acknowledged.
     */
    async versionState(): Promise<VersionState> {
      const check = await readJson(deps.releaseFile);
      const latest = stringOrNull(check?.latest);
      const checkedAt = stringOrNull(check?.checkedAt);
      const update = latest && checkedAt && isNewerVersion(latest, version) ? { available: latest, notes: strings(check?.notes), checkedAt } : null;
      const problem = RELEASE_CHECK_PROBLEMS.find((known) => known === check?.checkProblem) ?? null;
      const releaseCheck = check ? { checkedAt, failedAt: stringOrNull(check.checkFailedAt), problem } : null;
      const { acknowledgedVersion } = await row();
      const updated =
        acknowledgedVersion && isNewerVersion(version, acknowledgedVersion) ? { version, notes: strings((await readJson(deps.releaseNotesFile))?.releaseNotes) } : null;
      return { update, updated, releaseCheck };
    },

    /** The person closed the news of this version. */
    async acknowledgeVersion(): Promise<void> {
      if (version === "development") return;
      const current = await row();
      await db.update(instanceSettings).set({ acknowledgedVersion: version, updatedAt: now() }).where(eq(instanceSettings.id, current.id));
    },

    /**
     * On boot, an empty acknowledged version becomes the running one, so a new install shows no news. An older
     * running version, after a rollback, also becomes the acknowledged one. A newer one stays news.
     */
    async recordVersionOnBoot(): Promise<void> {
      if (version === "development") return;
      const current = await row();
      const seen = current.acknowledgedVersion;
      // The same version, or an older one that an upgrade left: nothing to change. Anything else is replaced.
      if (seen !== null && (seen === version || isNewerVersion(version, seen))) return;
      await db.update(instanceSettings).set({ acknowledgedVersion: version, updatedAt: now() }).where(eq(instanceSettings.id, current.id));
      log.info("acknowledged version recorded", { version });
    },

    /** Read by the admission gate on every wake, so it is one indexed row and nothing is cached. */
    async drain(): Promise<TaskDrain> {
      const current = await row();
      const running = await db.select({ id: runs.id }).from(runs).where(inArray(runs.status, ["queued", "running"]));
      return {
        draining: current.drainingSince !== null,
        since: current.drainingSince?.toISOString() ?? null,
        reason: current.drainReason,
        inFlight: running.length,
      };
    },

    async startDrain(reason: string): Promise<TaskDrain> {
      const current = await row();
      // Starting a drain that is already running keeps the original instant: "since" is when it began.
      if (!current.drainingSince) await db.update(instanceSettings).set({ drainingSince: now(), drainReason: reason, updatedAt: now() }).where(eq(instanceSettings.id, current.id));
      log.info("instance drain started", { reason });
      return this.drain();
    },

    async stopDrain(): Promise<TaskDrain> {
      const current = await row();
      await db.update(instanceSettings).set({ drainingSince: null, drainReason: null, updatedAt: now() }).where(eq(instanceSettings.id, current.id));
      log.info("instance drain stopped", {});
      return this.drain();
    },

    async lifecycle(): Promise<InstanceLifecycle> {
      const drain = await this.drain();
      // The same rows as the drain's `inFlight`, split by status. A run in `scheduled_retry` is in neither.
      const inFlight = await db.select({ status: runs.status }).from(runs).where(inArray(runs.status, ["queued", "running"]));
      const running = inFlight.filter((run) => run.status === "running");
      const queuedRuns = inFlight.length - running.length;
      const queued = await db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(eq(agentWakeupRequests.status, "pending"));
      const allCompanies = await db.select({ id: companies.id }).from(companies);
      const active = await db.select({ id: agents.id }).from(agents).where(eq(agents.status, "active"));
      return {
        drain,
        runningRuns: running.length,
        queuedRuns,
        queuedWakes: queued.length,
        companies: allCompanies.length,
        activeAgents: active.length,
        // The only state in which a restart loses nothing, which is the question this endpoint exists to answer.
        quiet: running.length === 0 && queued.length === 0,
      };
    },

    async listBackups(): Promise<DatabaseBackup[]> {
      const rows = await db.select().from(instanceDatabaseBackups);
      return rows
        .map((backup) => ({
          id: backup.id,
          path: backup.path,
          sizeBytes: backup.sizeBytes,
          status: backup.status,
          errorCode: backup.errorCode,
          startedAt: backup.startedAt.toISOString(),
          finishedAt: backup.finishedAt?.toISOString() ?? null,
        }))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    /**
     * Takes a backup, and records that it tried.
     *
     * The row is written before the dump starts, so a dump that never finishes is visible as `running` rather
     * than as nothing at all. A failure records a code, never pg_dump's stderr: that text can carry a
     * connection string, and an operator-facing sentence comes from the message catalogue like every other.
     */
    async takeBackup(startedByUserId: string | null): Promise<DatabaseBackup> {
      const directory = join(deps.dataDir, "backups");
      await mkdir(directory, { recursive: true });
      const id = newId();
      const path = join(directory, `flywheel-${now().toISOString().replace(/[:.]/g, "-")}.dump`);
      await db.insert(instanceDatabaseBackups).values({ id, path, status: "running", startedByUserId });
      try {
        await dump({ databaseUrl: deps.databaseUrl, outPath: path });
        const size = await stat(path).then((info) => info.size).catch(() => null);
        await db.update(instanceDatabaseBackups).set({ status: "succeeded", sizeBytes: size, finishedAt: now() }).where(eq(instanceDatabaseBackups.id, id));
      } catch (cause) {
        log.warn("database backup failed", { backupId: id });
        await db.update(instanceDatabaseBackups).set({ status: "failed", errorCode: "dump_failed", finishedAt: now() }).where(eq(instanceDatabaseBackups.id, id));
        void cause;
      }
      await this.pruneBackups();
      const [written] = await db.select().from(instanceDatabaseBackups).where(eq(instanceDatabaseBackups.id, id)).limit(1);
      if (!written) throw new Error("the backup record vanished after insert");
      return {
        id: written.id,
        path: written.path,
        sizeBytes: written.sizeBytes,
        status: written.status,
        errorCode: written.errorCode,
        startedAt: written.startedAt.toISOString(),
        finishedAt: written.finishedAt?.toISOString() ?? null,
      };
    },

    /**
     * Forgets the records beyond the retention setting. It does not delete the files.
     *
     * Deliberately: a backup is the thing you reach for when something has gone very wrong, and a product
     * that deletes them on a schedule the operator half-remembers setting is a product that loses the one
     * copy they needed. The listing stops growing; the disk is theirs.
     */
    async pruneBackups(): Promise<number> {
      const { general } = await this.settings();
      if (general.backupRetention === 0) return 0;
      const all = await this.listBackups();
      const stale = all.slice(general.backupRetention).map((backup) => backup.id);
      if (stale.length === 0) return 0;
      await db.delete(instanceDatabaseBackups).where(and(inArray(instanceDatabaseBackups.id, stale)));
      return stale.length;
    },

    /**
     * Where this instance could be deployed. Empty on a local install, and honestly so.
     *
     * Nothing here provisions anything, and nothing reads a credential. It exists so the page has a shape and
     * reads "no managed deployments" rather than being absent and leaving the operator to wonder.
     */
    async stacks(): Promise<CloudStack[]> {
      return [];
    },
  };
}

export type InstanceService = ReturnType<typeof createInstanceService>;
