import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { InstancePaths } from "./home";

export interface InstallManifest {
  version: string;
  installedAt: string;
}

/** The directory of an installed package, resolved from `from` the way Node would: `<name>/package.json` first, else up from its main entry. */
function packageDir(from: string, name: string): string {
  const req = createRequire(from);
  try {
    return realpathSync(dirname(req.resolve(`${name}/package.json`)));
  } catch {
    // An `exports` map can hide package.json; walk up from the entry to the directory named after the package.
    let dir = dirname(realpathSync(req.resolve(name)));
    while (basename(dir) !== basename(name) && dirname(dir) !== dir) dir = dirname(dir);
    return dir;
  }
}

/**
 * The two packages the bundle leaves external and the managed copy must carry. npm (`npx`) hoists them NEXT to the
 * package (`<npx cache>/node_modules/embedded-postgres`, not `hindsight-os/node_modules/…`); pnpm symlinks them from
 * the store. Resolving from the package's own entry finds both layouts; the platform package is resolved from
 * embedded-postgres's real directory because pnpm keeps it beside that package in `.pnpm`, not under packages/cli.
 */
export function embeddedPostgresPackages(packageRoot: string): { name: string; dir: string }[] {
  const base = packageDir(pathToFileURL(join(packageRoot, "dist", "index.js")).href, "embedded-postgres");
  const platform = `@embedded-postgres/${process.platform}-${process.arch}`;
  return [
    { name: "embedded-postgres", dir: base },
    { name: platform, dir: packageDir(join(base, "package.json"), platform) },
  ];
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
 * Copies dist/ (and the platform's embedded-postgres packages) into <home>/lib/<version>/ and writes
 * <home>/bin/hindsight-os, a shim that execs node on that copy. The service unit runs the shim; `update` swaps the
 * target atomically, so the running service always points at a directory that is complete.
 */
export function installManagedCli(paths: InstancePaths, o: { version: string; packageRoot: string }): InstallManifest {
  // A workspace checkout has no dist/ until it is built, and the background service can only run a built copy.
  if (!existsSync(join(o.packageRoot, "dist"))) {
    throw new Error(`There is no built copy to install at ${join(o.packageRoot, "dist")}. Build it with \`pnpm build\`, or run onboard with --no-service to start it in this terminal instead.`);
  }
  const target = join(paths.home, "lib", o.version);
  const staging = `${target}.staging-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o755 });
  cpSync(join(o.packageRoot, "dist"), join(staging, "dist"), { recursive: true });
  cpSync(join(o.packageRoot, "package.json"), join(staging, "package.json"));
  for (const { name, dir } of embeddedPostgresPackages(o.packageRoot)) {
    cpSync(dir, join(staging, "node_modules", name), { recursive: true, dereference: true });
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
