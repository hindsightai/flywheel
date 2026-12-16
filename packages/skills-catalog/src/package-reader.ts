import { createHash } from "node:crypto";
import { type ReadStream, createReadStream, closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { PackageComponent, PackageDefinition, PackageLibraryManifest, PackageLock, PackageManifest, PackageResourcePath, type LockedVariant, type PackageRelease } from "@hindsightai/shared";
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

const packageDirectories = new WeakMap<PackageRelease, string>();

type Resources = Pick<PackageRelease, "skills" | "documents" | "digest">;
type Resolver = (identity: string) => Resources | undefined;
type Bundle = { resources: Resources; release?: PackageRelease };

function manifestFile(root: string) {
  const team = lstatSync(join(root, "catalog-entry.yaml"), { throwIfNoEntry: false });
  const library = lstatSync(join(root, "catalog-library.yaml"), { throwIfNoEntry: false });
  if (Boolean(team) === Boolean(library)) throw new Error("Expected one catalog-entry.yaml or catalog-library.yaml in " + root);
  return team ? "catalog-entry.yaml" : "catalog-library.yaml";
}

function readBundle(directory: string, hostApiVersion: number, resolve: Resolver): Bundle {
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
  const file = manifestFile(root);
  const team = file === "catalog-entry.yaml" ? PackageManifest.parse(yaml(file)) : undefined;
  const manifest = team ?? PackageLibraryManifest.parse(yaml(file));
  const host = manifest.hostApi;
  if (host && (hostApiVersion < host.min || (host.max !== undefined && hostApiVersion > host.max))) throw new Error("Unsupported host API version");
  const identity = manifest.id + "@" + manifest.version;
  function shared(reference: { source: string; releaseDigest: string }, kind: "skills" | "documents", key: string) {
    const [owner, resource] = reference.source.split("#");
    if (!owner || resource !== kind + "/" + key) throw new Error("Resource name differs from " + key);
    const origin = resolve(owner);
    if (!origin) throw new Error("Unknown package release " + owner);
    if (origin.digest !== reference.releaseDigest) throw new Error(`Shared resource release digest differs for ${owner}: expected ${reference.releaseDigest}, found ${origin.digest}`);
    if (!Object.hasOwn(origin[kind], key)) throw new Error("Missing shared resource " + reference.source);
    return origin;
  }
  const documents: Resources["documents"] = Object.fromEntries(Object.entries(manifest.documents).map(([id, ref]) =>
    [id, typeof ref === "string" ? { sourceId: identity + "#documents/" + id, body: read(ref) } : shared(ref, "documents", id).documents[id]!]));
  function walk(dir: string, ancestors: Set<string>): string[] {
    const resolved = locate(dir);
    if (ancestors.has(resolved)) throw new Error("Symlink cycle in " + dir);
    const parents = new Set([...ancestors, resolved]);
    return readdirSync(resolved).sort().flatMap(entry => {
      const child = dir + "/" + entry;
      return statSync(locate(child)).isDirectory() ? walk(child, parents) : [child];
    });
  }
  const skills: Resources["skills"] = Object.fromEntries(Object.entries(manifest.skills).map(([slug, dir]) => {
    if (typeof dir !== "string") return [slug, shared(dir, "skills", slug).skills[slug]!];
    const files = walk(dir, new Set()).map(path => ({ path: path.slice(dir.length + 1), body: read(path) }));
    const index = files.findIndex(file => file.path === "SKILL.md");
    if (index < 0) throw new Error("Missing SKILL.md in " + dir);
    files.unshift(files.splice(index, 1)[0]!);
    if (parseSkillMarkdown(files[0]!.body).frontmatter.name !== slug) throw new Error("Skill source name differs from " + slug);
    return [slug, { slug, sourceId: identity + "#skills/" + slug, files }];
  }));
  const digestOfFiles = () => createHash("sha256").update(JSON.stringify([...hashes.keys()].sort().map(path => [path, hashes.get(path)]))).digest("hex");
  if (!team) return { resources: { skills, documents, digest: digestOfFiles() } };
  const definition = PackageDefinition.parse(yaml(team.definition));
  const components = Object.fromEntries(Object.entries(team.components).map(([id, ref]) => [id, PackageComponent.parse(yaml(ref.file))]));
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
  const resources = { skills, documents, digest: digestOfFiles() };
  const release = { manifest: team, definition, components, lock, ...resources };
  packageDirectories.set(release, root);
  return { resources, release };
}

export function readPackageSync(directory: string, hostApiVersion = 1): PackageRelease {
  const { release } = readBundle(directory, hostApiVersion, id => shippedIndex(hostApiVersion).resources.get(id));
  if (!release) throw new Error("Expected a team package in " + directory);
  return release;
}

export async function readPackage(root: string, hostApiVersion = 1): Promise<PackageRelease> {
  return readPackageSync(root, hostApiVersion);
}

/** Discover releases by manifest identity. Directory names never select behavior. */
function indexBundles(directory: string, hostApiVersion: number) {
  const root = realpathSync(directory);
  const releases = new Map<string, PackageRelease>();
  function directories(dir: string) {
    return readdirSync(dir).sort().map(name => contained(root, join(dir, name))).filter(path => statSync(path).isDirectory());
  }
  const paths = new Map<string, string[]>();
  for (const publisher of directories(root)) {
    for (const entry of directories(publisher)) {
      const file = manifestFile(entry);
      const metadata = parse(readFileSync(contained(entry, join(entry, file)), "utf8"), { maxAliasCount: 0 });
      const { id, version } = (file === "catalog-entry.yaml" ? PackageManifest : PackageLibraryManifest).parse(metadata);
      const identity = id + "@" + version;
      paths.set(identity, [...(paths.get(identity) ?? []), entry]);
    }
  }
  const resources = new Map<string, Resources>();
  const active = new Set<string>();
  function resolve(id: string): Resources | undefined {
    if (resources.has(id)) return resources.get(id);
    const roots = paths.get(id);
    if (!roots) return undefined;
    if (active.has(id)) throw new Error("Package resource dependency cycle through " + id);
    active.add(id);
    let bundle: Bundle | undefined;
    for (const entry of roots) {
      const candidate = readBundle(entry, hostApiVersion, resolve);
      if (bundle && bundle.resources.digest !== candidate.resources.digest) throw new Error("Conflicting bytes for " + id);
      bundle = candidate;
    }
    active.delete(id);
    if (!bundle) return undefined;
    resources.set(id, bundle.resources);
    if (bundle.release) releases.set(id, bundle.release);
    return bundle.resources;
  }
  for (const id of paths.keys()) resolve(id);
  return { releases, resources, paths };
}

export function indexPackageRoots(directory: string, hostApiVersion = 1) {
  return indexBundles(directory, hostApiVersion).releases;
}

const here = dirname(fileURLToPath(import.meta.url));
const shipped = new Map<number, ReturnType<typeof indexBundles>>();
function shippedIndex(api: number) {
  let index = shipped.get(api);
  if (!index) {
    index = indexBundles(existsSync(join(here, "entries")) ? join(here, "entries") : join(here, "../entries"), api);
    shipped.set(api, index);
  }
  return index;
}
export function shippedPackageReleases(): ReadonlyMap<string, PackageRelease> { return shippedIndex(1).releases; }
export function shippedPackageResources(identity: string) { return shippedIndex(1).resources.get(identity); }

/** Open only a file named by the requested immutable release lock. Callers verify streamed bytes before publication. */
export function openShippedArtifact(identity: string, releaseDigest: string, file: string): ReadStream {
  const index = shippedIndex(1);
  const release = index.releases.get(identity);
  if (!release || release.digest !== releaseDigest) throw new Error("Unknown package release digest");
  return openPackageArtifact(release, file);
}

/** Only the reader can associate a release with a local directory. The association never enters its serialized metadata. */
export function openPackageArtifact(release: PackageRelease, file: string): ReadStream {
  const root = packageDirectories.get(release);
  if (!root) return openShippedArtifact(release.manifest.id + "@" + release.manifest.version, release.digest, file);
  if (!Object.values(release.lock.artifacts).some(artifact => artifact.variants.some(v => v.file === file)))
    throw new Error("File is absent from package lock: " + file);
  return createReadStream(contained(root, join(root, PackageResourcePath.parse(file))), { highWaterMark: 256 * 1024 });
}
