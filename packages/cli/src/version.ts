import { createRequire } from "node:module";

// One level up from this file's directory is the package root in both layouts: `src/` in the workspace, and `dist/`
// once esbuild has collapsed every module into dist/index.js. Each command reads the version from here rather than
// counting directories of its own.
const require = createRequire(import.meta.url);
const manifest = require("../package.json") as { name: string; version: string; flywheel?: unknown; memoryDependencyPins: Record<string, string[]> };

// Only apply compatibility pins tested with the selected memory service.
export function memoryDependencyPins(packageSpec: string): string[] {
  return Object.hasOwn(manifest.memoryDependencyPins, packageSpec) ? manifest.memoryDependencyPins[packageSpec]! : [];
}

// Older packages predate the registry transfer and did not declare a browser repository.
export function browserRepositoryOf(packageJson: unknown): string {
  const repo = (packageJson as { flywheel?: { browserRepository?: string } } | null)?.flywheel?.browserRepository;
  return repo || "ghcr.io/vectorize-io/flywheel-browser";
}

export const BROWSER_REPOSITORY = browserRepositoryOf(manifest);
export const VERSION: string = manifest.version;

/** The path of this package's package.json. The server reads the release notes of the running version from it. */
export const PACKAGE_JSON_PATH: string = require.resolve("../package.json");

/** The name the registry knows the package by. Every `npm view` and `npm pack` call uses it. */
export const PACKAGE_NAME: string = manifest.name;

/** The memory service that a release runs: the PyPI package for `uvx`, and the image for `docker`. */
export interface MemoryRelease {
  memoryPackage: string;
  memoryImage: string;
}

/** The `flywheel` field of a package.json, or null when it is missing or not whole. */
export function memoryReleaseOf(packageJson: unknown): MemoryRelease | null {
  const field = (packageJson as { flywheel?: Partial<Record<keyof MemoryRelease, unknown>> } | null)?.flywheel;
  if (typeof field?.memoryPackage !== "string" || typeof field.memoryImage !== "string" || !field.memoryPackage || !field.memoryImage) return null;
  return { memoryPackage: field.memoryPackage, memoryImage: field.memoryImage };
}

const ownMemory = memoryReleaseOf(manifest);
if (!ownMemory) throw new Error("package.json has no flywheel.memoryPackage and flywheel.memoryImage");

/** The memory service of this release. `defaultConfig` writes it, and `update` moves it to the next release's. */
export const MEMORY: MemoryRelease = ownMemory;

/**
 * Negative when a is older than b. A pre-release (`-next.N`) is older than the same version without it. The release
 * script makes no other pre-release, so any other one throws.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    if (!/^\d+\.\d+\.\d+(-next\.\d+)?$/.test(v)) throw new Error(`Not a version: ${v}`);
    const [core, pre] = v.split("-", 2);
    const nums = core!.split(".").map(Number);
    const preNum = pre === undefined ? Number.POSITIVE_INFINITY : Number(pre.split(".").at(-1));
    return [...nums, preNum];
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}
