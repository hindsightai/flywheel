import { mediaPaths } from "../runtime/media-env";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, readFile, readdir, stat, lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { basename, dirname, delimiter, join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  packageInstallations,
  packageInstallationRevisions as revisions,
  packageProvisioningIntents as intents,
  packageReleases,
  packageTargetArtifacts as cache,
  type Database,
} from "@hindsightai/db";
import { openArchivedArtifact } from "./package-vendored-artifacts";
import type { LockedVariant, PackageRelease } from "@hindsightai/shared";
import { collectLocalPackageArtifacts } from "./package-artifact-retention";
import { provisionIntent, provisionLockedFile, type ProvisionTarget } from "./package-provisioning";

const run = promisify(execFile);
const hosts = new Set([
  "huggingface.co",
  "cas-bridge.xethub.hf.co",
  "us.aws.cdn.hf.co",
  "github.com",
  "raw.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);
async function fetchSource(source: string): Promise<Readable> {
  const approvedOrigins = new Set(
    (process.env.FLYWHEEL_PACKAGE_DOWNLOAD_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  let url = new URL(source);
  for (let hop = 0; hop < 8; hop++) {
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (!approvedOrigins.has(url.origin) && (url.port || !hosts.has(url.hostname)))
    )
      throw new Error("Download origin requires instance approval: " + url.origin);
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15 * 60_000) });
    if (response.status >= 300 && response.status < 400 && response.headers.has("location")) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location")!, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Artifact download returned " + response.status);
    }
    return Readable.fromWeb(response.body as WebReadableStream);
  }
  throw new Error("Too many artifact redirects");
}

export const environmentDirectory = (instance: string, digest: string) => join(instance, "packages", "environments", digest);

/** The CLI's supported native environment. Other publishers can declare precisely the same immutable locks. */
const knownPython = "5ea0e726ff9e1b9c8563a6cb658eef4d218a2f5884bfca882ebb770b1be9c0b0";
const knownToolkit = "f243dda1c29f5c5b6423465e1421d3ba91a09da45308c145c52257785ed18c4c";
const knownNode = "dea700030802d8f0ee07d1b77a8b43e5ac20c1e71574d38ab3967f141deb5e6a";
export function localTarget(instance: string, release: PackageRelease, db: Database): ProvisionTarget {
  const directory = join(instance, "packages", "cache");
  async function existingFile(v: LockedVariant) {
    const paths = mediaPaths(instance);
    // Existing installations have no package ledger. Verify candidate bytes before reusing them.
    for (const dir of [paths.asrModel, dirname(paths.voiceModel), dirname(paths.soundFont)]) {
      for (const name of await readdir(dir).catch(() => [])) {
        const file = join(dir, name);
        const info = await lstat(file);
        if (!info.isFile() || info.size !== v.bytes) continue;
        const hash = createHash("sha256");
        for await (const part of createReadStream(file)) hash.update(part);
        if (hash.digest("hex") === v.sha256) return createReadStream(file);
      }
    }
    return null;
  }
  function download(v: LockedVariant) {
    return provisionLockedFile(directory, v, async () =>
      v.file ? openArchivedArtifact(db, release, v.file) : ((await existingFile(v)) ?? fetchSource(v.url!)),
    );
  }
  async function cli(args: string[]) {
    const home = dirname(instance);
    await run(join(home, "bin", "flywheel"), ["--instance", basename(instance), "media", ...args], {
      env: { ...process.env, FLYWHEEL_HOME: home },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30 * 60_000,
    });
  }
  function imageReference(v: LockedVariant) {
    if (!v.url || !/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(v.url) || !v.url.endsWith("@sha256:" + v.sha256))
      throw new Error("Image reference must contain its locked digest");
    return v.url;
  }
  return {
    id: "local",
    async probe(operation, variant) {
      try {
        if (operation === "prerequisite") {
          const check = JSON.parse(await readFile(await download(variant), "utf8"));
          if (
            check.probe !== "executable" ||
            typeof check.program !== "string" ||
            !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(check.program)
          )
            return { ok: false, detail: "Unsupported prerequisite probe" };
          for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
            try {
              await access(join(dir, check.program), constants.X_OK);
              if ((await stat(join(dir, check.program))).isFile())
                return { ok: true, detail: "Available executable " + check.program };
            } catch {
              /* Try the next PATH directory. */
            }
          }
          return { ok: false, detail: "Missing executable " + check.program };
        }
        if (operation === "image") {
          const ref = imageReference(variant);
          const info = await run("docker", ["image", "inspect", "--format", "{{json .RepoDigests}}", ref], { timeout: 30_000 });
          const observed: string[] = JSON.parse(info.stdout);
          return { ok: observed.some((d) => d.endsWith("@sha256:" + variant.sha256)), detail: "Checked local image digest" };
        }
        if (operation === "download") {
          const file = join(directory, variant.sha256);
          if ((await stat(file)).size !== variant.bytes) return { ok: false, detail: "Artifact size changed" };
          const hash = createHash("sha256");
          for await (const part of createReadStream(file)) hash.update(part);
          return { ok: hash.digest("hex") === variant.sha256, detail: "Checked target file digest" };
        }
        if (operation === "environment") {
          const root = environmentDirectory(instance, variant.sha256);
          const recipe = JSON.parse(await readFile(await download(variant), "utf8"));
          if (
            recipe.toolkitLock !== knownToolkit ||
            (await readFile(join(root, "media", "tools", "COMMIT"), "utf8")).trim() !== recipe.toolkitRevision
          )
            return { ok: false, detail: "Toolkit revision differs" };
          await cli(["check", "--root", root, "--toolkit", join(root, "media", "tools")]);
          return { ok: true, detail: "Instance environment passed its tool probes" };
        }
      } catch {
        /* The target requires provisioning. */
      }
      return { ok: false, detail: "Target prerequisite is unavailable" };
    },
    async download(variant) {
      await download(variant);
    },
    async installIsolated(variant) {
      const recipe = JSON.parse(await readFile(await download(variant), "utf8"));
      if (
        recipe.recipe !== "instance-media-v1" ||
        recipe.pythonLock !== knownPython ||
        recipe.nodeLock !== knownNode ||
        recipe.toolkitLock !== knownToolkit
      )
        throw new Error("Unregistered environment recipe or native lock");
      const locked = Object.values(release.lock.artifacts).flatMap((a) => a.variants);
      for (const digest of [knownPython, knownNode, knownToolkit, ...recipe.assetDigests]) {
        const dep = locked.find((v) => v.sha256 === digest);
        if (!dep) throw new Error("Environment dependency is absent from release lock");
        await download(dep);
      }
      const root = environmentDirectory(instance, variant.sha256);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const toolkit = await mkdtemp(join(root, ".toolkit-"));
      try {
        await run("tar", ["-xzf", join(directory, knownToolkit), "-C", toolkit]);
        await cli([
          "provision-locked",
          directory,
          join(directory, knownPython),
          join(directory, knownNode),
          "--root",
          root,
          "--toolkit",
          toolkit,
        ]);
      } finally {
        await rm(toolkit, { recursive: true, force: true });
      }
    },
    async pullImage(variant) {
      if (process.env.FLYWHEEL_PACKAGE_ALLOW_IMAGE_PULL !== "1")
        throw new Error("Local image pulls require instance administration approval");
      await run("docker", ["pull", imageReference(variant)], { timeout: 15 * 60_000, maxBuffer: 1024 * 1024 });
    },
  };
}

/** Start at most one background operation per process. The database lease arbitrates across processes. */
export function localPackageWorker(db: Database, instance: string, report: (error: unknown) => void) {
  let running: Promise<void> | null = null;
  let nextCollection = 0;
  async function next() {
    const [row] = await db
      .select({ intentId: intents.id, release: packageReleases.release })
      .from(intents)
      .innerJoin(revisions, eq(revisions.id, intents.revisionId))
      .innerJoin(packageInstallations, eq(packageInstallations.id, revisions.installationId))
      .innerJoin(packageReleases, eq(packageReleases.id, revisions.releaseId))
      .leftJoin(cache, and(eq(cache.targetId, intents.targetId), eq(cache.lockDigest, intents.lockDigest)))
      .where(
        and(
          eq(intents.targetId, "local"),
          inArray(intents.state, ["pending", "failed"]),
          or(
            eq(revisions.id, packageInstallations.activeRevisionId),
            eq(revisions.baseRevisionId, packageInstallations.activeRevisionId),
            and(isNull(packageInstallations.activeRevisionId), isNull(revisions.baseRevisionId)),
          ),
          or(isNull(cache.leaseUntil), lte(cache.leaseUntil, new Date())),
        ),
      )
      .orderBy(sql`case when ${intents.state} = 'pending' then 0 else 1 end`, asc(intents.createdAt), asc(intents.id))
      .limit(1);
    if (row) await provisionIntent(db, row.intentId, localTarget(instance, row.release, db));
    else if (Date.now() >= nextCollection) {
      nextCollection = Date.now() + 60 * 60_000;
      await collectLocalPackageArtifacts(db, instance);
    }
  }
  return () => {
    running ??= next()
      .catch(report)
      .finally(() => {
        running = null;
      });
  };
}
