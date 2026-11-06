import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { InstancePaths } from "./home";

export interface InstallManifest {
  version: string;
  installedAt: string;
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
  const result = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock"], { cwd: dir, encoding: "utf8", timeout: 600_000 });
  if (result.status !== 0) throw new Error(`Could not install the dependencies of hindsight-os: ${result.error?.message ?? result.stderr.trim().split("\n").pop() ?? "unknown error"}`);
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
 * <home>/bin/hindsight-os, a shim that execs node on that copy. The service unit runs the shim; `update` swaps the
 * target atomically, so the running service always points at a directory that is complete.
 */
export function installManagedCli(paths: InstancePaths, o: { version: string; packageRoot: string; installDependencies?: ((dir: string) => void) | undefined }): InstallManifest {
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
  mkdirSync(paths.bin, { recursive: true, mode: 0o755 });
  const shim = `#!/bin/sh\nexec "${process.execPath}" "${join(target, "dist", "index.js")}" "$@"\n`;
  writeFileSync(`${paths.managedCli}.tmp`, shim, { mode: 0o755 });
  renameSync(`${paths.managedCli}.tmp`, paths.managedCli);
  chmodSync(paths.managedCli, 0o755);
  const manifest: InstallManifest = { version: o.version, installedAt: new Date().toISOString() };
  writeFileSync(join(paths.home, "lib", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
