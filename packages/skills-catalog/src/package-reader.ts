import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { PackageComponent, PackageDefinition, PackageLock, PackageManifest, PackageResourcePath, type LockedVariant, type PackageRelease } from "@hindsight-os/shared";
import { parseSkillMarkdown } from "./frontmatter";

function contained(root: string, path: string) {
  const actual = realpathSync(path);
  const rel = relative(root, actual);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error("Path escapes package: " + path);
  return actual;
}

export function verifyArtifactBytes(bytes: Uint8Array, variant: LockedVariant) {
  if (bytes.byteLength !== variant.bytes || createHash("sha256").update(bytes).digest("hex") !== variant.sha256)
    throw new Error("Artifact bytes differ from lock");
}

function verifyFile(path: string, variant: LockedVariant) {
  if (!statSync(path).isFile() || statSync(path).size !== variant.bytes) throw new Error("Artifact size differs from lock: " + path);
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(256 * 1024);
    const hash = createHash("sha256");
    let count: number;
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
    if (hash.digest("hex") !== variant.sha256) throw new Error("Artifact digest differs from lock: " + path);
  } finally { closeSync(fd); }
}

export function readPackageSync(directory: string, hostApiVersion = 1): PackageRelease {
  const root = realpathSync(directory);
  const hashes = new Map<string, string>();
  const locate = (file: string) => contained(root, join(root, PackageResourcePath.parse(file)));
  function read(file: string) {
    const path = locate(file);
    if (!statSync(path).isFile()) throw new Error("Expected a package file: " + file);
    const bytes = readFileSync(path);
    hashes.set(file, createHash("sha256").update(bytes).digest("hex"));
    return bytes.toString("utf8");
  }
  const yaml = (file: string) => parse(read(file), { maxAliasCount: 0 });
  const manifest = PackageManifest.parse(yaml("catalog-entry.yaml"));
  const host = manifest.hostApi;
  if (host && (hostApiVersion < host.min || (host.max !== undefined && hostApiVersion > host.max))) throw new Error("Unsupported host API version");
  const identity = manifest.id + "@" + manifest.version;
  const definition = PackageDefinition.parse(yaml(manifest.definition));
  const components = Object.fromEntries(Object.entries(manifest.components).map(([id, ref]) => [id, PackageComponent.parse(yaml(ref.file))]));
  const documents = Object.fromEntries(Object.entries(manifest.documents).map(([id, path]) =>
    [id, { sourceId: identity + "#documents/" + id, body: read(path) }]));
  function walk(dir: string, ancestors: Set<string>): string[] {
    const resolved = locate(dir);
    if (ancestors.has(resolved)) throw new Error("Symlink cycle in " + dir);
    const parents = new Set([...ancestors, resolved]);
    return readdirSync(resolved).sort().flatMap(entry => {
      const child = dir + "/" + entry;
      return statSync(locate(child)).isDirectory() ? walk(child, parents) : [child];
    });
  }
  const skills = Object.fromEntries(Object.entries(manifest.skills).map(([slug, dir]) => {
    const files = walk(dir, new Set()).map(path => ({ path: path.slice(dir.length + 1), body: read(path) }));
    const index = files.findIndex(file => file.path === "SKILL.md");
    if (index < 0) throw new Error("Missing SKILL.md in " + dir);
    files.unshift(files.splice(index, 1)[0]!);
    if (parseSkillMarkdown(files[0]!.body).frontmatter.name !== slug) throw new Error("Skill source name differs from " + slug);
    return [slug, { slug, sourceId: identity + "#skills/" + slug, files }];
  }));
  const lock = PackageLock.parse(lstatSync(join(root, "package.lock"), { throwIfNoEntry: false }) ? yaml("package.lock") : {});
  for (const [id, artifact] of Object.entries(lock.artifacts)) {
    for (const variant of artifact.variants) {
      if (!variant.file) continue;
      verifyFile(locate(variant.file), variant);
      hashes.set(variant.file, variant.sha256);
    }
    if (artifact.operation === "image" && artifact.variants.some(v => !v.url?.endsWith("@sha256:" + v.sha256))) throw new Error("Image must be pinned by digest: " + id);
  }
  for (const component of Object.values(components)) {
    for (const id of component.artifacts) if (!Object.hasOwn(lock.artifacts, id)) throw new Error("Missing locked artifact " + id);
    for (const id of component.dependsOn) if (!Object.hasOwn(components, id)) throw new Error("Missing component " + id);
  }
  const digest = createHash("sha256").update(JSON.stringify([...hashes.keys()].sort().map(path => [path, hashes.get(path)]))).digest("hex");
  return { manifest, definition, components, documents, skills, lock, digest };
}

export async function readPackage(root: string, hostApiVersion = 1): Promise<PackageRelease> {
  return readPackageSync(root, hostApiVersion);
}

/** Discover releases by manifest identity. Directory names never select behavior. */
export function indexPackageRoots(directory: string, hostApiVersion = 1) {
  const root = realpathSync(directory);
  const releases = new Map<string, PackageRelease>();
  function directories(dir: string) {
    return readdirSync(dir).sort().map(name => contained(root, join(dir, name))).filter(path => statSync(path).isDirectory());
  }
  for (const publisher of directories(root)) {
    for (const entry of directories(publisher)) {
      const release = readPackageSync(entry, hostApiVersion);
      const identity = release.manifest.id + "@" + release.manifest.version;
      const existing = releases.get(identity);
      if (existing && existing.digest !== release.digest) throw new Error("Conflicting bytes for " + identity);
      releases.set(identity, release);
    }
  }
  return releases;
}

const here = dirname(fileURLToPath(import.meta.url));
let shipped: Map<string, PackageRelease> | undefined;
export function shippedPackageReleases(): ReadonlyMap<string, PackageRelease> {
  return shipped ??= indexPackageRoots(existsSync(join(here, "entries")) ? join(here, "entries") : join(here, "../entries"));
}
