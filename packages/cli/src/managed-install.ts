import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor } from "./exec";
import type { InstancePaths } from "./home";
import { compareVersions } from "./version";

export interface InstallManifest {
  version: string;
  installedAt: string;
  /** The version this one replaced. `rollback` goes back to it. */
  previous?: string | undefined;
}

/**
 * The package.json of a managed copy. npm refuses the `workspace:*` development dependencies of an unpublished
 * manifest even with `--omit=dev`, and a copy needs neither those nor the build scripts.
 */
export function managedManifest(source: string): string {
  const { devDependencies: _dev, scripts: _scripts, ...manifest } = JSON.parse(source) as Record<string, unknown>;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * Installs the copy's runtime dependencies in place with npm. Copying packages out of another install misses what they
 * depend on, and npm also runs the lifecycle script that the embedded Postgres binaries need.
 */
export function npmInstallIn(dir: string): void {
  const npm = commandFor("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock"]);
  const result = spawnSync(npm.file, npm.args, { cwd: dir, encoding: "utf8", timeout: 600_000, shell: npm.shell });
  if (result.status !== 0) throw new Error(`Could not install the dependencies of flywheel: ${result.error?.message ?? result.stderr.trim().split("\n").pop() ?? "unknown error"}`);
}

/** `npx` runs from a cache directory that is cleaned up; a service must never point at one. */
export function isEphemeralNpx(entry = process.argv[1] ?? ""): boolean {
  return /[\\/]_npx[\\/]/.test(entry);
}

/** The directory holding this package's package.json: one up from `dist/` when bundled, one up from `src/` under tsx. */
export function packageRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

export function readManifest(paths: InstancePaths): InstallManifest | null {
  try {
    return JSON.parse(readFileSync(join(paths.home, "lib", "manifest.json"), "utf8")) as InstallManifest;
  } catch {
    return null;
  }
}

/**
 * Copies dist/ into <home>/lib/<version>/, installs its runtime dependencies there, and writes
 * <home>/bin/flywheel, a shim that execs node on that copy. The service unit runs the shim. It is
 * `stageManagedCli` then `activateManagedCli`, so the running service always points at a directory that is complete.
 */
export function installManagedCli(paths: InstancePaths, o: { version: string; packageRoot: string; installDependencies?: ((dir: string) => void) | undefined }): InstallManifest {
  stageManagedCli(paths, o);
  return activateManagedCli(paths, o.version);
}

/**
 * Copies dist/ into <home>/lib/<version>/ and installs its runtime dependencies there. The shim and the manifest do
 * not change, so the running version keeps running. The copy goes to a staging name first and moves with a rename.
 */
export function stageManagedCli(paths: InstancePaths, o: { version: string; packageRoot: string; installDependencies?: ((dir: string) => void) | undefined }): void {
  // A workspace checkout has no dist/ until it is built, and the background service can only run a built copy.
  if (!existsSync(join(o.packageRoot, "dist"))) {
    throw new Error(`There is no built copy to install at ${join(o.packageRoot, "dist")}. Build it with \`pnpm build\`, or run onboard with --no-service to start it in this terminal instead.`);
  }
  const target = join(paths.home, "lib", o.version);
  const staging = `${target}.staging-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o755 });
  cpSync(join(o.packageRoot, "dist"), join(staging, "dist"), { recursive: true });
  writeFileSync(join(staging, "package.json"), managedManifest(readFileSync(join(o.packageRoot, "package.json"), "utf8")));
  try {
    (o.installDependencies ?? npmInstallIn)(staging);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
}

/**
 * Points the shim at <home>/lib/<version> and writes the manifest. The manifest records the version it replaced as
 * `previous`, which `rollback` goes back to. A rollback passes `previous: null`, so a second rollback does not go
 * forward again. A failed update passes the `previous` it found, so the manifest is as it was before the update.
 */
export function activateManagedCli(paths: InstancePaths, version: string, o: { previous?: string | null | undefined } = {}): InstallManifest {
  const target = join(paths.home, "lib", version);
  if (!existsSync(join(target, "dist"))) throw new Error(`flywheel ${version} is not installed in ${join(paths.home, "lib")}.`);
  const replaced = readManifest(paths)?.version;
  const previous = o.previous === undefined ? (replaced !== version ? replaced : readManifest(paths)?.previous) : o.previous;
  mkdirSync(paths.bin, { recursive: true, mode: 0o755 });
  const shim = `#!/bin/sh\nexec "${process.execPath}" "${join(target, "dist", "index.js")}" "$@"\n`;
  writeFileSync(`${paths.managedCli}.tmp`, shim, { mode: 0o755 });
  renameSync(`${paths.managedCli}.tmp`, paths.managedCli);
  chmodSync(paths.managedCli, 0o755);
  const manifest: InstallManifest = { version, installedAt: new Date().toISOString(), ...(previous ? { previous } : {}) };
  const file = join(paths.home, "lib", "manifest.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return manifest;
}

/**
 * Deletes the installed versions in <home>/lib past the newest `keep`. The current and the previous version stay
 * whatever their age. Returns the versions it deleted.
 */
export function pruneManagedCli(paths: InstancePaths, keep = 3): string[] {
  const lib = join(paths.home, "lib");
  if (!existsSync(lib)) return [];
  const manifest = readManifest(paths);
  const versions = readdirSync(lib)
    .filter((name) => VERSION_DIR.test(name))
    .sort((a, b) => compareVersions(b, a));
  const removed: string[] = [];
  for (const version of versions.slice(keep)) {
    if (version === manifest?.version || version === manifest?.previous) continue;
    rmSync(join(lib, version), { recursive: true, force: true });
    removed.push(version);
  }
  return removed;
}

const VERSION_DIR = /^\d+\.\d+\.\d+(-next\.\d+)?$/;
