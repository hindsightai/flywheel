import EmbeddedPostgres from "embedded-postgres";
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { arch, platform } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const require = createRequire(import.meta.url);

/** The same platform table embedded-postgres/dist/binary.js uses to pick its binary package. */
function platformPackage(): string | null {
  const key = `${platform()}-${arch()}`;
  const names: Record<string, string> = {
    "darwin-arm64": "@embedded-postgres/darwin-arm64",
    "darwin-x64": "@embedded-postgres/darwin-x64",
    "linux-arm": "@embedded-postgres/linux-arm",
    "linux-arm64": "@embedded-postgres/linux-arm64",
    "linux-ia32": "@embedded-postgres/linux-ia32",
    "linux-ppc64": "@embedded-postgres/linux-ppc64",
    "linux-x64": "@embedded-postgres/linux-x64",
    "win32-x64": "@embedded-postgres/windows-x64",
  };
  return names[key] ?? null;
}

export interface HydrationResult {
  /** False when the platform package could not be located at all (nothing to repair, and start() will say so). */
  hydrated: boolean;
  /** Symlinks this call created. */
  created: number;
  /** Symlinks still missing afterwards; 0 on a healthy install. */
  missing: number;
}

/**
 * The platform package ships PostgreSQL's shared libraries under versioned names only
 * (`libzstd.1.5.7.dylib`) plus a `native/pg-symlinks.json` manifest, and its `postinstall`
 * recreates the unversioned names (`libzstd.1.dylib`) that `initdb` and `postgres` load through
 * `@loader_path/../lib`. npm runs that script, so `npx @vectorize-io/hindsight-os` is fine; pnpm and installers
 * that skip lifecycle scripts leave the binaries unable to start with a bare dyld error. Doing the
 * same work here, idempotently, keeps the install one command whatever the package manager does.
 */
export function hydratePostgresBinaries(): HydrationResult {
  const name = platformPackage();
  if (!name) return { hydrated: false, created: 0, missing: 0 };
  let packageRoot: string;
  try {
    // The platform package is an optional dependency of embedded-postgres, so it resolves from
    // there rather than from this package.
    const entry = createRequire(require.resolve("embedded-postgres")).resolve(name);
    packageRoot = resolve(dirname(entry), "..");
  } catch {
    return { hydrated: false, created: 0, missing: 0 };
  }
  const manifest = join(packageRoot, "native", "pg-symlinks.json");
  if (!existsSync(manifest)) return { hydrated: false, created: 0, missing: 0 };
  let entries: { source: string; target: string }[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    entries = Array.isArray(parsed) ? (parsed as { source: string; target: string }[]) : [];
  } catch {
    return { hydrated: false, created: 0, missing: 0 };
  }
  let created = 0;
  let missing = 0;
  for (const entry of entries) {
    if (typeof entry?.source !== "string" || typeof entry?.target !== "string") continue;
    const target = join(packageRoot, entry.target);
    const source = join(packageRoot, entry.source);
    if (exists(target)) continue;
    try {
      symlinkSync(relative(dirname(target), source), target);
      created += 1;
    } catch {
      if (!exists(target)) missing += 1;
    }
  }
  return { hydrated: true, created, missing };
}

/** `existsSync` follows symlinks, which reports a dangling link as absent; here the link itself counts. */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export interface ClusterOptions {
  dataDir: string;
  port: number;
  log: (line: string) => void;
}

/**
 * The control plane's own Postgres: embedded-postgres (zonky binaries) at `~/.hindsight-os/<instance>/postgres`.
 * No pgvector here on purpose: Hindsight keeps its own pg0 store (see the plan's Decisions).
 */
export class EmbeddedCluster {
  private readonly pg: EmbeddedPostgres;
  private running = false;

  constructor(private readonly options: ClusterOptions) {
    this.pg = new EmbeddedPostgres({
      databaseDir: options.dataDir,
      port: options.port,
      user: "hos",
      password: "hos",
      authMethod: "password",
      persistent: true,
      // A fixed encoding and locale make the cluster portable between machines and identical to docker/compose.yaml.
      initdbFlags: ["--encoding=UTF8", "--locale=C", "--lc-messages=C"],
      onLog: (message: unknown) => options.log(`[postgres] ${String(message).trimEnd()}`),
      onError: (message: unknown) => options.log(`[postgres] ${message instanceof Error ? message.message : String(message).trimEnd()}`),
    });
  }

  url(database: string): string {
    return `postgresql://hos:hos@127.0.0.1:${this.options.port}/${database}`;
  }

  /** initdb when the directory has no cluster yet, then start, then make sure hindsight_os exists. */
  async start(): Promise<{ initialised: boolean }> {
    const hydration = hydratePostgresBinaries();
    if (hydration.created > 0) this.options.log(`[postgres] restored ${hydration.created} library symlinks the installer skipped`);
    const initialised = !existsSync(join(this.options.dataDir, "PG_VERSION"));
    if (initialised) {
      mkdirSync(this.options.dataDir, { recursive: true, mode: 0o700 });
      await this.pg.initialise();
    }
    await this.pg.start();
    this.running = true;
    const client = this.pg.getPgClient();
    await client.connect();
    try {
      const { rows } = await client.query("select 1 from pg_database where datname = 'hindsight_os'");
      if (rows.length === 0) await this.pg.createDatabase("hindsight_os");
    } finally {
      await client.end();
    }
    return { initialised };
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    await this.pg.stop();
  }
}

/**
 * Makes `onSignal` the only handler of SIGINT, SIGTERM and SIGHUP in this process.
 *
 * Loading embedded-postgres adds the exit hook of `async-exit-hook`. On SIGINT or SIGTERM that hook stops every
 * cluster and then calls `process.exit`. It does not wait for other handlers. So `start` lost the race: the process
 * exited while the supervisor still stopped its children, and the server child kept its port. Release CI saw the
 * next start fail with EADDRINUSE on 127.0.0.1:4890. The caller stops the cluster itself, after the children.
 *
 * SIGHUP arrives when the terminal of `start` closes, for example when an SSH session drops. The hook stopped
 * Postgres on it, and the web app kept running with no server behind it. Every API call then failed with 502.
 */
export function takeShutdownSignals(onSignal: (signal: NodeJS.Signals) => void): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.removeAllListeners(signal);
    process.on(signal, () => onSignal(signal));
  }
}
