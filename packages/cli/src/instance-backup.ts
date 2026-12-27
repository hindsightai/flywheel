import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { childEnv, isManaged, type InstanceConfig, type ManagedConfig } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";

/**
 * Backups that `update` takes before it changes a version, and that `rollback` restores. Each one holds the control
 * plane's data directory, the memory service's data, instance configuration, credentials, and local assets. The databases must be stopped: the copy is of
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
  /** Deletes a directory tree. */
  remove?: ((dir: string) => void) | undefined;
  /** Hears a problem that does not stop the work, such as a directory it could not delete. */
  warn?: ((line: string) => void) | undefined;
}

function removeTree(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Deletes a directory tree. A copy of a Docker volume can hold files that root owns, because `cp -a` runs as root in
 * the container. When this process cannot delete the tree, a container deletes it. When that fails too, the
 * person hears which directory is left. Returns true when the tree is gone.
 */
async function removeOrWarn(dir: string, deps: BackupDeps): Promise<boolean> {
  try {
    (deps.remove ?? removeTree)(dir);
    return true;
  } catch {
    const parent = dirname(dir);
    const r = await (deps.exec ?? realExec)("docker", ["run", "--rm", "-v", `${parent}:/parent`, COPY_IMAGE, "rm", "-rf", `/parent/${basename(dir)}`], { timeoutMs: 10 * 60_000 }).catch(() => ({ code: 1 }));
    if (r.code === 0) return true;
    (deps.warn ?? ((line: string) => console.warn(line)))(`Could not delete ${dir}. Delete it yourself to free the space.`);
    return false;
  }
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
export function memoryDataDir(config: ManagedConfig, userHome: string = homedir()): string {
  return join(userHome, ".pg0", "instances", config.hindsight.pg0Instance);
}

/** The Docker volume that holds the memory service's data when it runs in a container (`hindsight.ts`). */
export function memoryVolume(config: ManagedConfig): string {
  return `${config.hindsight.pg0Instance}-memory`;
}

type MemoryStore = { kind: "directory"; dir: string } | { kind: "volume"; volume: string } | null;

/** Where the memory service's data is. Null when this instance does not run the memory service itself. */
export function memoryStore(config: InstanceConfig, userHome: string = homedir()): MemoryStore {
  if (!isManaged(config)) return null;
  if (config.hindsight.runner === "docker") return { kind: "volume", volume: memoryVolume(config) };
  return { kind: "directory", dir: memoryDataDir(config, userHome) };
}

/** The control plane's data directory. Null when the database is external, which this backup cannot copy. */
function controlDir(paths: InstancePaths, config: InstanceConfig): string | null {
  return config.database.mode === "embedded" ? paths.postgres : null;
}

const instanceFiles = (paths: InstancePaths, sharedAssets: boolean) => ({
  "secrets.key": paths.secretsKey,
  ".env": paths.envFile,
  ...(sharedAssets ? {} : { assets: join(paths.root, "assets") }),
});

/** Shared storage can be mounted directly at the local provider path, or below it. */
function assetsOverlapSharedStore(paths: InstancePaths, env: NodeJS.ProcessEnv): boolean {
  if (!env.FLYWHEEL_SHARED_ASSET_DIR) return false;
  const canonical = (path: string) => existsSync(path) ? realpathSync(path) : resolve(path);
  const local = canonical(join(paths.root, "assets"));
  const shared = canonical(env.FLYWHEEL_SHARED_ASSET_DIR);
  return local === shared || local.startsWith(shared + sep) || shared.startsWith(local + sep);
}

// A credential can be a symlink to a key managed elsewhere. Save its bytes inside the backup.
function copyPrivateFile(from: string, to: string): void {
  writeFileSync(to, readFileSync(from), { mode: 0o600, flag: "wx" });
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
  const localBytes = [paths.config, ...Object.values(instanceFiles(paths, assetsOverlapSharedStore(paths, childEnv(paths, config))))].reduce((sum, path) => sum + directorySize(path), 0);
  const data = localBytes + (control ? directorySize(control) : 0) + (await memoryBytes(memoryStore(config, deps.userHome), exec));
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
  if (pids.length > 0) throw new Error(`A database still runs, so its files can change during the copy. Found ${pids.join(" and ")} (postmaster.pid). Stop Flywheel and try again.`);
}

function stamp(date: Date): string {
  return date.toISOString().slice(0, 19).replaceAll(":", "-");
}

/**
 * Copies the databases, configuration, credentials, and local attachment bytes into `<instance>/upgrade-backups/<version>-<time>/`. The copy goes to a
 * `.partial` name and moves with a rename at the end, so a crash leaves nothing that looks like a whole backup.
 */
export async function takeBackup(paths: InstancePaths, config: InstanceConfig, version: string, deps: BackupDeps = {}): Promise<UpgradeBackup> {
  const exec = deps.exec ?? realExec;
  const copy = deps.copy ?? copyDirectory;
  await assertStopped(paths, config, deps);
  await assertBackupSpace(paths, config, deps);
  const takenAt = (deps.now ?? (() => new Date()))();
  // A backup with the same name is never replaced. The second one in the same second gets a counter.
  const base = join(paths.root, BACKUPS, `${version}-${stamp(takenAt)}`);
  let dir = base;
  for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`;
  const partial = `${dir}${PARTIAL}`;
  deps.announce?.(dir);
  await removeOrWarn(partial, deps);
  mkdirSync(partial, { recursive: true, mode: 0o700 });
  const control = controlDir(paths, config);
  if (control && existsSync(control)) copy(control, join(partial, "control"));
  const store = memoryStore(config, deps.userHome);
  if (store?.kind === "directory" && existsSync(store.dir)) copy(store.dir, join(partial, "memory"));
  if (store?.kind === "volume") {
    mkdirSync(join(partial, "memory"), { mode: 0o700 });
    await inContainer(exec, [`${store.volume}:/from`, `${join(partial, "memory")}:/to`], ["cp", "-a", "/from/.", "/to/"]);
  }
  if (existsSync(paths.config)) copyPrivateFile(paths.config, join(partial, "config.json"));
  const env = childEnv(paths, config);
  const sharedAssets = assetsOverlapSharedStore(paths, env);
  const included: string[] = [];
  for (const [name, path] of Object.entries(instanceFiles(paths, sharedAssets))) {
    if (!existsSync(path)) continue;
    if (name === "assets") {
      if (!lstatSync(path).isDirectory()) throw new Error(`Local assets at ${path} must be a directory to back up their contents.`);
      copy(path, join(partial, name));
    } else {
      copyPrivateFile(path, join(partial, name));
    }
    included.push(name);
  }
  const warn = deps.warn ?? console.warn;
  if (env.FLYWHEEL_SHARED_ASSET_DIR) warn("Shared attachment storage requires a separate backup coordinated with its other users.");
  if (resolve(env.FLYWHEEL_INSTANCE_DIR!) !== resolve(paths.root)) warn("The server uses an overridden instance directory. Back up its assets separately.");
  if (resolve(env.FLYWHEEL_SECRETS_KEY_FILE!) !== resolve(paths.secretsKey)) warn("The server uses an overridden secrets key file. Back up that file separately.");
  const backup: UpgradeBackup = { dir, version, takenAt: takenAt.toISOString() };
  writeFileSync(join(partial, "manifest.json"), `${JSON.stringify({ version, takenAt: backup.takenAt, instanceFiles: included, sharedAssets }, null, 2)}\n`);
  renameSync(partial, dir);
  return backup;
}

/**
 * `cpSync` keeps the mode of each file, but gives each directory the default mode. Postgres refuses a data directory
 * that others can read, so each directory gets the mode of its source.
 */
export function copyDirectory(from: string, to: string): void {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  const keepModes = (src: string, dest: string) => {
    const info = lstatSync(src);
    if (!info.isDirectory()) return;
    chmodSync(dest, info.mode & 0o7777);
    for (const name of readdirSync(src)) keepModes(join(src, name), join(dest, name));
  };
  keepModes(from, to);
}

/**
 * One thing a restore puts back. `aside` keeps the current data, `revert` puts it back when a later part fails, and
 * `drop` deletes it after every part is back. `drop` never throws: a copy it cannot delete is a warning.
 */
interface RestorePart {
  /** The live data, for the person to read in an error. */
  where: string;
  /** Where `aside` keeps the live data. */
  kept: string;
  aside(): Promise<void>;
  put(): Promise<void>;
  revert(): Promise<void>;
  drop(): Promise<void>;
}

function directoryPart(current: string, saved: string | null, copy: (from: string, to: string) => void, deps: BackupDeps): RestorePart {
  const aside = `${current}.before-restore`;
  const remove = deps.remove ?? removeTree;
  let moved = false;
  return {
    where: current,
    kept: aside,
    aside: async () => {
      if (!existsSync(current)) {
        // A restore that stopped after its move can leave the live data only in the aside copy. That copy is never
        // deleted here.
        if (existsSync(aside)) throw new Error(`${current} is missing, and ${aside} holds the data that was there. Move ${aside} back to ${current}, then try again.`);
        return;
      }
      if (existsSync(aside)) remove(aside);
      renameSync(current, aside);
      moved = true;
    },
    put: async () => { if (saved !== null) copy(saved, current); },
    revert: async () => {
      remove(current);
      if (moved) renameSync(aside, current);
    },
    drop: async () => void (await removeOrWarn(aside, deps)),
  };
}

function volumePart(volume: string, saved: string, asideDir: string, exec: Exec, deps: BackupDeps): RestorePart {
  const fill = (from: string) => inContainer(exec, [`${volume}:/to`, `${from}:/from`], ["sh", "-c", "find /to -mindepth 1 -delete && cp -a /from/. /to/"]);
  return {
    where: `the volume ${volume}`,
    kept: asideDir,
    aside: async () => {
      await removeOrWarn(asideDir, deps);
      mkdirSync(asideDir, { recursive: true, mode: 0o700 });
      await inContainer(exec, [`${volume}:/from`, `${asideDir}:/to`], ["cp", "-a", "/from/.", "/to/"]);
    },
    put: async () => void (await fill(saved)),
    revert: async () => void (await fill(asideDir)),
    drop: async () => void (await removeOrWarn(asideDir, deps)),
  };
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Puts each part of the backup back. The current data moves aside first, and is deleted only after every part is
 * back. When a part fails, every part returns to the data that was there before, and the error is thrown. A revert
 * that fails does not stop the others, and the error names it.
 */
export async function restoreBackup(paths: InstancePaths, config: InstanceConfig, backup: UpgradeBackup, deps: BackupDeps = {}): Promise<void> {
  const exec = deps.exec ?? realExec;
  const copy = deps.copy ?? copyDirectory;
  await assertStopped(paths, config, deps);
  const parts: RestorePart[] = [];
  const control = controlDir(paths, config);
  if (control && existsSync(join(backup.dir, "control"))) parts.push(directoryPart(control, join(backup.dir, "control"), copy, deps));
  const store = memoryStore(config, deps.userHome);
  const savedMemory = join(backup.dir, "memory");
  if (store?.kind === "directory" && existsSync(savedMemory)) parts.push(directoryPart(store.dir, savedMemory, copy, deps));
  if (store?.kind === "volume" && existsSync(savedMemory)) parts.push(volumePart(store.volume, savedMemory, join(paths.root, BACKUPS, "memory.before-restore"), exec, deps));
  if (existsSync(join(backup.dir, "config.json"))) parts.push(directoryPart(paths.config, join(backup.dir, "config.json"), copyPrivateFile, deps));

  const manifest = JSON.parse(readFileSync(join(backup.dir, "manifest.json"), "utf8")) as { instanceFiles?: unknown; sharedAssets?: boolean };
  // Older manifests did not cover these paths. Leave the current files in place for those backups.
  if (manifest.instanceFiles !== undefined) {
    if (!Array.isArray(manifest.instanceFiles)) throw new Error("Invalid instance file list in the backup manifest.");
    if (!manifest.sharedAssets && assetsOverlapSharedStore(paths, childEnv(paths, config))) {
      throw new Error("The local assets directory now overlaps shared storage. Relocate the shared mount before restoring this local backup.");
    }
    for (const [name, path] of Object.entries(instanceFiles(paths, manifest.sharedAssets === true))) {
      const saved = join(backup.dir, name);
      const present = manifest.instanceFiles.includes(name);
      if (present !== existsSync(saved)) throw new Error(`Backup contents disagree with the manifest for ${name}.`);
      parts.push(directoryPart(path, present ? saved : null, name === "assets" ? copy : copyPrivateFile, deps));
    }
  }

  const done: RestorePart[] = [];
  try {
    for (const part of parts) {
      await part.aside();
      done.push(part);
    }
    for (const part of parts) await part.put();
  } catch (err) {
    const failed: string[] = [];
    for (const part of done.reverse()) {
      try {
        await part.revert();
      } catch (revertErr) {
        failed.push(`${part.where} could not go back (${message(revertErr)}). Its data is in ${part.kept}`);
      }
    }
    if (failed.length === 0) throw err;
    throw new Error(`The restore failed: ${message(err)}. ${failed.join(". ")}.`);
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

/**
 * Deletes every backup past the newest `keep`, and every `.partial` one. A directory it cannot delete is a warning.
 * Returns the directories it deleted.
 */
export async function pruneBackups(paths: InstancePaths, keep = 3, deps: BackupDeps = {}): Promise<string[]> {
  const root = join(paths.root, BACKUPS);
  if (!existsSync(root)) return [];
  const doomed = listBackups(paths)
    .slice(keep)
    .map((b) => b.dir);
  for (const name of readdirSync(root)) if (name.endsWith(PARTIAL)) doomed.push(join(root, name));
  const removed: string[] = [];
  for (const dir of doomed) if (await removeOrWarn(dir, deps)) removed.push(dir);
  return removed;
}
