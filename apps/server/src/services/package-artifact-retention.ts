import { randomUUID } from "node:crypto";
import { realpath, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { packageProvisioningIntents as intents, packageTargetArtifacts as cache, type Database, type Executor } from "@hindsight-os/db";

import { pgErrorCode } from "../db/errors";

const digestName = /^[a-f0-9]{64}$/;
const retiredName = /^\.retired-[a-f0-9]{64}-[a-f0-9-]{36}$/;
const group = 64;
type Candidate = { directory: string; digest: string };

/** Never descend through a link to an adopted toolchain or an operator-managed directory. */
async function scan(instance: string, kind: "cache" | "environments") {
  const directory = join(instance, "packages", kind);
  const actual = await realpath(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!actual) return [];
  if (actual !== directory) throw new Error("Package cache path contains a link: " + directory);
  const files = await readdir(directory, { withFileTypes: true });
  const candidates: Candidate[] = [];
  for (const file of files) {
    if (kind === "cache" ? !file.isFile() : !file.isDirectory()) continue;
    if (retiredName.test(file.name)) {
      // Complete an unlink interrupted after the file was detached from its digest address.
      await rm(join(directory, file.name), { recursive: true, force: true });
    } else if (digestName.test(file.name)) candidates.push({ directory, digest: file.name });
  }
  return candidates;
}

/** Each selected variant in every retained revision has an intent, including ready variants.
 * Keeping them across switches protects shared installs, prepared and rollback revisions and pinned runs. */
async function retained(db: Executor) {
  const rows = await db.selectDistinct({ digest: intents.lockDigest }).from(intents).where(eq(intents.targetId, "local"));
  return new Set(rows.map(row => row.digest));
}

export async function collectLocalPackageArtifacts(db: Database, instanceDir: string) {
  const instance = await realpath(instanceDir);
  const candidates = (await Promise.all([scan(instance, "cache"), scan(instance, "environments")])).flat();
  if (!candidates.length) return;
  const protectedDigests = await retained(db);
  const orphans = candidates.filter(item => !protectedDigests.has(item.digest)).slice(0, group);
  if (!orphans.length) return;
  const retired: string[] = [];
  await db.transaction(async tx => {
    // An apply can register a new consumer after the scan. Hold both tables only while
    // rechecking and detaching a bounded batch. Large environments are removed after commit.
    await tx.execute(sql`lock table ${cache}, ${intents} in share row exclusive mode nowait`);
    const [worker] = await tx.select({ digest: cache.lockDigest }).from(cache)
      .where(and(eq(cache.targetId, "local"), eq(cache.state, "working"), gt(cache.leaseUntil, sql`now()`))).limit(1);
    if (worker) return;
    const keep = await retained(tx);
    const removed = new Set<string>();
    for (const { directory, digest } of orphans) {
      if (keep.has(digest)) continue;
      const detached = join(directory, ".retired-" + digest + "-" + randomUUID());
      try {
        await rename(join(directory, digest), detached);
        retired.push(detached);
        removed.add(digest);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (removed.size) await tx.delete(cache).where(and(eq(cache.targetId, "local"), inArray(cache.lockDigest, [...removed])));
  }).catch(error => {
    // The installer and target worker take priority. A later sweep retries on contention.
    if (pgErrorCode(error) !== "55P03") throw error;
  });
  for (const path of retired) await rm(path, { recursive: true, force: true });
}
