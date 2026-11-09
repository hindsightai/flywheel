import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { InstanceConfig } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";

/**
 * Backups that `update` takes before it changes a version, and that `rollback` restores. Each one holds the control
 * plane's data directory, the memory service's data, and `config.json`. The databases must be stopped: the copy is of
 * the files, and a running Postgres changes them during the copy.
 *
 * They go in `<instance>/upgrade-backups/`. The server's own `pg_dump` backups use `<instance>/backups/`, and the two
 * never mix.
 */

export interface BackupDeps {
  /** The home that holds `~/.pg0`. */
  userHome?: string | undefined;
  exec?: Exec | undefined;
  /** Free bytes on the disk that holds `dir`. */
  freeBytes?: ((dir: string) => number) | undefined;
  copy?: ((from: string, to: string) => void) | undefined;
  now?: (() => Date) | undefined;
  /** Hears the backup's directory before the copy starts. */
  announce?: ((dir: string) => void) | undefined;
}

export interface UpgradeBackup {
  dir: string;
  /** The version that ran when the backup was taken. */
  version: string;
  takenAt: string;
}

const BACKUPS = "upgrade-backups";
const PARTIAL = ".partial";
/** The image that copies a Docker volume. It is small and has `cp -a`, `du` and `find`. */
const COPY_IMAGE = "busybox";

/**
 * Where pg0 keeps an instance: `~/.pg0/instances/<name>`, with the Postgres data in `data/` below it. The pg0 binary
 * in `pg0-embedded` 0.15.2 says so in its help for `--data-dir`. `hindsight-api` passes no `--data-dir`.
 */
export function memoryDataDir(config: InstanceConfig, userHome: string = homedir()): string {
  return join(userHome, ".pg0", "instances", config.hindsight.pg0Instance);
}

/** The Docker volume that holds the memory service's data when it runs in a container (`hindsight.ts`). */
export function memoryVolume(config: InstanceConfig): string {
  return `${config.hindsight.pg0Instance}-memory`;
}

type MemoryStore = { kind: "directory"; dir: string } | { kind: "volume"; volume: string } | null;

/** Where the memory service's data is. Null when this instance does not run the memory service itself. */
export function memoryStore(config: InstanceConfig, userHome: string = homedir()): MemoryStore {
  if (config.hindsight.mode !== "managed") return null;
  if (config.hindsight.runner === "docker") return { kind: "volume", volume: memoryVolume(config) };
  return { kind: "directory", dir: memoryDataDir(config, userHome) };
}

/** The control plane's data directory. Null when the database is external, which this backup cannot copy. */
function controlDir(paths: InstancePaths, config: InstanceConfig): string | null {
  return config.database.mode === "embedded" ? paths.postgres : null;
}

function directorySize(dir: string): number {
  if (!existsSync(dir)) return 0;
  const info = lstatSync(dir);
  if (!info.isDirectory()) return info.size;
  return readdirSync(dir).reduce((sum, name) => sum + directorySize(join(dir, name)), 0);
}

function realFreeBytes(dir: string): number {
  const fs = statfsSync(dir);
  return fs.bavail * fs.bsize;
}

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** Runs one command in a throwaway container. Throws with the last line it printed on a non-zero exit. */
async function inContainer(exec: Exec, mounts: readonly string[], command: readonly string[]): Promise<string> {
  const r = await exec("docker", ["run", "--rm", ...mounts.flatMap((m) => ["-v", m]), COPY_IMAGE, ...command], { timeoutMs: 30 * 60_000 });
  if (r.code !== 0) throw new Error(`Docker could not copy the memory service's data: ${(r.stderr.trim() || r.stdout.trim()).split("\n").pop() ?? "unknown error"}`);
  return r.stdout;
}

async function memoryBytes(store: MemoryStore, exec: Exec): Promise<number> {
  if (!store) return 0;
  if (store.kind === "directory") return directorySize(store.dir);
  const out = await inContainer(exec, [`${store.volume}:/from`], ["du", "-sk", "/from"]);
  return Number.parseInt(out, 10) * 1024 || 0;
}

/** Throws before anything stops when the disk cannot hold a backup of both databases twice over. */
export async function assertBackupSpace(paths: InstancePaths, config: InstanceConfig, deps: BackupDeps = {}): Promise<void> {
  const exec = deps.exec ?? realExec;
  const control = controlDir(paths, config);
  const data = (control ? directorySize(control) : 0) + (await memoryBytes(memoryStore(config, deps.userHome), exec));
  mkdirSync(paths.root, { recursive: true });
  const free = (deps.freeBytes ?? realFreeBytes)(paths.root);
  if (free < 2 * data) {
    throw new Error(`The backup of your data needs ${formatBytes(2 * data)} of free disk space, twice the ${formatBytes(data)} of data. The disk has ${formatBytes(free)} free. Free some space and try again.`);
  }
}

/** Throws when a database still runs. Postgres removes `postmaster.pid` when it stops. */
async function assertStopped(paths: InstancePaths, config: InstanceConfig, deps: BackupDeps): Promise<void> {
  const control = controlDir(paths, config);
  const store = memoryStore(config, deps.userHome);
  const pids = [control ? join(control, "postmaster.pid") : null, store?.kind === "directory" ? join(store.dir, "data", "postmaster.pid") : null].filter((f): f is string => f !== null && existsSync(f));
  if (store?.kind === "volume") {
    const found = (await inContainer(deps.exec ?? realExec, [`${store.volume}:/from`], ["find", "/from", "-name", "postmaster.pid"])).trim();
    if (found) pids.push(`${found.split("\n")[0]} in the volume ${store.volume}`);
  }
  if (pids.length > 0) throw new Error(`A database still runs, so its files can change during the copy. Found ${pids.join(" and ")} (postmaster.pid). Stop Hindsight OS and try again.`);
}

function stamp(date: Date): string {
  return date.toISOString().slice(0, 19).replaceAll(":", "-");
}

/**
 * Copies both databases and `config.json` into `<instance>/upgrade-backups/<version>-<time>/`. The copy goes to a
 * `.partial` name and moves with a rename at the end, so a crash leaves nothing that looks like a whole backup.
 */
export async function takeBackup(paths: InstancePaths, config: InstanceConfig, version: string, deps: BackupDeps = {}): Promise<UpgradeBackup> {
  const exec = deps.exec ?? realExec;
  const copy = deps.copy ?? copyDirectory;
  await assertStopped(paths, config, deps);
  await assertBackupSpace(paths, config, deps);
  const takenAt = (deps.now ?? (() => new Date()))();
  const dir = join(paths.root, BACKUPS, `${version}-${stamp(takenAt)}`);
  const partial = `${dir}${PARTIAL}`;
  deps.announce?.(dir);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true, mode: 0o700 });
  const control = controlDir(paths, config);
  if (control && existsSync(control)) copy(control, join(partial, "control"));
  const store = memoryStore(config, deps.userHome);
  if (store?.kind === "directory" && existsSync(store.dir)) copy(store.dir, join(partial, "memory"));
  if (store?.kind === "volume") {
    mkdirSync(join(partial, "memory"), { mode: 0o700 });
    await inContainer(exec, [`${store.volume}:/from`, `${join(partial, "memory")}:/to`], ["cp", "-a", "/from/.", "/to/"]);
  }
  if (existsSync(paths.config)) cpSync(paths.config, join(partial, "config.json"));
  const backup: UpgradeBackup = { dir, version, takenAt: takenAt.toISOString() };
  writeFileSync(join(partial, "manifest.json"), `${JSON.stringify({ version, takenAt: backup.takenAt }, null, 2)}\n`);
  rmSync(dir, { recursive: true, force: true });
  renameSync(partial, dir);
  return backup;
}

/**
 * `cpSync` keeps the mode of each file, but gives each directory the default mode. Postgres refuses a data directory
 * that others can read, so each directory gets the mode of its source.
 */
function copyDirectory(from: string, to: string): void {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  const keepModes = (src: string, dest: string) => {
    const info = lstatSync(src);
    if (!info.isDirectory()) return;
    chmodSync(dest, info.mode & 0o7777);
    for (const name of readdirSync(src)) keepModes(join(src, name), join(dest, name));
  };
  keepModes(from, to);
}

/** One thing a restore puts back. `aside` keeps the current data, and `revert` puts it back when a later part fails. */
interface RestorePart {
  aside(): Promise<void>;
  put(): Promise<void>;
  revert(): Promise<void>;
  drop(): Promise<void>;
}

function directoryPart(current: string, saved: string, copy: (from: string, to: string) => void): RestorePart {
  const aside = `${current}.before-restore`;
  let moved = false;
  return {
    aside: async () => {
      rmSync(aside, { recursive: true, force: true });
      if (existsSync(current)) {
        renameSync(current, aside);
        moved = true;
      }
    },
    put: async () => copy(saved, current),
    revert: async () => {
      rmSync(current, { recursive: true, force: true });
      if (moved) renameSync(aside, current);
    },
    drop: async () => rmSync(aside, { recursive: true, force: true }),
  };
}

function volumePart(volume: string, saved: string, asideDir: string, exec: Exec): RestorePart {
  const fill = (from: string) => inContainer(exec, [`${volume}:/to`, `${from}:/from`], ["sh", "-c", "find /to -mindepth 1 -delete && cp -a /from/. /to/"]);
  return {
    aside: async () => {
      rmSync(asideDir, { recursive: true, force: true });
      mkdirSync(asideDir, { recursive: true, mode: 0o700 });
      await inContainer(exec, [`${volume}:/from`, `${asideDir}:/to`], ["cp", "-a", "/from/.", "/to/"]);
    },
    put: async () => void (await fill(saved)),
    revert: async () => void (await fill(asideDir)),
    drop: async () => rmSync(asideDir, { recursive: true, force: true }),
  };
}

/**
 * Puts each part of the backup back. The current data moves aside first, and is deleted only after every part is
 * back. When a part fails, every part returns to the data that was there before, and the error is thrown.
 */
export async function restoreBackup(paths: InstancePaths, config: InstanceConfig, backup: UpgradeBackup, deps: BackupDeps = {}): Promise<void> {
  const exec = deps.exec ?? realExec;
  const copy = deps.copy ?? copyDirectory;
  await assertStopped(paths, config, deps);
  const parts: RestorePart[] = [];
  const control = controlDir(paths, config);
  if (control && existsSync(join(backup.dir, "control"))) parts.push(directoryPart(control, join(backup.dir, "control"), copy));
  const store = memoryStore(config, deps.userHome);
  const savedMemory = join(backup.dir, "memory");
  if (store?.kind === "directory" && existsSync(savedMemory)) parts.push(directoryPart(store.dir, savedMemory, copy));
  if (store?.kind === "volume" && existsSync(savedMemory)) parts.push(volumePart(store.volume, savedMemory, join(paths.root, BACKUPS, "memory.before-restore"), exec));
  if (existsSync(join(backup.dir, "config.json"))) parts.push(directoryPart(paths.config, join(backup.dir, "config.json"), (from, to) => cpSync(from, to)));

  const done: RestorePart[] = [];
  try {
    for (const part of parts) {
      await part.aside();
      done.push(part);
    }
    for (const part of parts) await part.put();
  } catch (err) {
    for (const part of done.reverse()) await part.revert();
    throw err;
  }
  for (const part of parts) await part.drop();
}

/** The whole backups of this instance, newest first. A `.partial` directory is not one. */
export function listBackups(paths: InstancePaths): UpgradeBackup[] {
  const root = join(paths.root, BACKUPS);
  if (!existsSync(root)) return [];
  const out: UpgradeBackup[] = [];
  for (const name of readdirSync(root)) {
    if (name.endsWith(PARTIAL)) continue;
    try {
      const manifest = JSON.parse(readFileSync(join(root, name, "manifest.json"), "utf8")) as { version?: unknown; takenAt?: unknown };
      if (typeof manifest.version === "string" && typeof manifest.takenAt === "string") out.push({ dir: join(root, name), version: manifest.version, takenAt: manifest.takenAt });
    } catch {
      /* not a backup */
    }
  }
  return out.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}

/** Deletes every backup past the newest `keep`, and every `.partial` one. Returns the directories it deleted. */
export function pruneBackups(paths: InstancePaths, keep = 3): string[] {
  const root = join(paths.root, BACKUPS);
  if (!existsSync(root)) return [];
  const removed = listBackups(paths)
    .slice(keep)
    .map((b) => b.dir);
  for (const name of readdirSync(root)) if (name.endsWith(PARTIAL)) removed.push(join(root, name));
  for (const dir of removed) rmSync(dir, { recursive: true, force: true });
  return removed;
}
