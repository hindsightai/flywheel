import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  agentWakeupRequests,
  tasks,
  packageInstallations,
  packageTargetArtifacts as cache,
  packageProvisioningIntents as intents,
  packageInstallationRevisions as revisions,
  packageReleases,
  packageSubmissions as submissions,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import type { LockedVariant, PackageLock } from "@hindsight-os/shared";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface FileLock {
  sha256: string;
  bytes: number;
}

const downloads = new Map<string, Promise<string>>();

/** Run on the selected target. The source is supplied by the trusted transport, never an author hook. */
export function provisionLockedFile(cache: string, lock: FileLock, open: () => Promise<Readable>): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(lock.sha256) || !Number.isSafeInteger(lock.bytes) || lock.bytes < 0) {
    throw new Error("Invalid package file lock");
  }
  const destination = join(resolve(cache), lock.sha256);
  const key = JSON.stringify([destination, lock.bytes]);
  const existing = downloads.get(key);
  if (existing) return existing;
  const work = installFile(cache, destination, lock, open).finally(() => downloads.delete(key));
  downloads.set(key, work);
  return work;
}

async function installFile(cache: string, destination: string, lock: FileLock, open: () => Promise<Readable>): Promise<string> {
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const stat = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (stat?.isFile() && stat.size === lock.bytes) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(destination)) hash.update(chunk);
    if (hash.digest("hex") === lock.sha256) return destination;
  }
  const staging = await mkdtemp(join(cache, ".incoming-"));
  try {
    const file = join(staging, "payload");
    let bytes = 0;
    const digest = createHash("sha256");
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > lock.bytes) return callback(new Error("Package artifact exceeded locked size"));
        digest.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(await open(), verify, createWriteStream(file, { flags: "wx", mode: 0o600 }));
    if (bytes !== lock.bytes || digest.digest("hex") !== lock.sha256)
      throw new Error("Package artifact failed digest or size verification");
    await rename(file, destination);
    return destination;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export interface ProvisionTarget {
  /** The identity belongs to the connected worker. Ignore intents addressed to a different target. */
  id: string;
  probe(operation: ArtifactOperation, variant: LockedVariant): Promise<{ ok: boolean; detail: string }>;
  download(variant: LockedVariant): Promise<void>;
  pullImage(variant: LockedVariant): Promise<void>;
  installIsolated(variant: LockedVariant): Promise<void>;
}

type ArtifactOperation = PackageLock["artifacts"][string]["operation"];

/** The worker supplies implementations under its management policy. Prerequisites are probe-only. */
export async function provisionIntent(
  db: Database,
  intentId: string,
  target: ProvisionTarget,
): Promise<"ready" | "busy" | "failed"> {
  const [row] = await db
    .select({ intent: intents, release: packageReleases.release })
    .from(intents)
    .innerJoin(revisions, eq(revisions.id, intents.revisionId))
    .innerJoin(packageReleases, eq(packageReleases.id, revisions.releaseId))
    .where(and(eq(intents.id, intentId), eq(intents.targetId, target.id)));
  if (!row) throw new Error("Provisioning intent does not belong to this target");
  const { intent, release } = row;
  const artifact = release.lock.artifacts[intent.artifactId];
  const variant = artifact?.variants.find((item) => item.sha256 === intent.lockDigest);
  if (!artifact || !variant) throw new Error("Provisioning intent is missing its immutable artifact");

  const leaseId = randomUUID();
  const cacheKey = and(eq(cache.targetId, target.id), eq(cache.lockDigest, variant.sha256));
  const claimed = await db
    .insert(cache)
    .values({
      targetId: target.id,
      lockDigest: variant.sha256,
      state: "working",
      attempts: 1,
      leaseId,
      leaseUntil: sql`now() + interval '10 minutes'`,
    })
    .onConflictDoUpdate({
      target: [cache.targetId, cache.lockDigest],
      set: {
        state: "working",
        attempts: sql`${cache.attempts} + 1`,
        leaseId,
        leaseUntil: sql`now() + interval '10 minutes'`,
        failure: null,
      },
      setWhere: sql`${cache.leaseUntil} is null or ${cache.leaseUntil} <= now()`,
    })
    .returning({ id: cache.leaseId });
  if (!claimed.length) return "busy";
  const renew = setInterval(() => {
    void db
      .update(cache)
      .set({ leaseUntil: sql`now() + interval '10 minutes'` })
      .where(and(cacheKey, eq(cache.leaseId, leaseId)))
      .catch(() => {});
  }, 60_000);
  renew.unref();
  let detail: string;
  let state: "ready" | "failed";
  try {
    let probe = await target.probe(artifact.operation, variant);
    if (!probe.ok && artifact.operation !== "prerequisite") {
      if (artifact.operation === "download") await target.download(variant);
      else if (artifact.operation === "image") await target.pullImage(variant);
      else await target.installIsolated(variant);
      probe = await target.probe(artifact.operation, variant);
    }
    detail = probe.detail;
    state = probe.ok ? "ready" : "failed";
  } catch (error) {
    detail = error instanceof Error ? error.message : "Provisioning operation failed";
    state = "failed";
  } finally {
    clearInterval(renew);
  }
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(cache)
      .set({
        state,
        probe: detail,
        failure: state === "failed" ? detail : null,
        leaseUntil: state === "failed" ? sql`now() + interval '1 minute'` : null,
        leaseId: null,
      })
      .where(and(cacheKey, eq(cache.leaseId, leaseId)))
      .returning({ state: cache.state });
    if (!updated.length) return "busy";
    const completed = await tx
      .update(intents)
      .set({ state })
      .where(and(eq(intents.id, intent.id), ne(intents.state, "retired")))
      .returning({ id: intents.id });
    if (completed.length && state === "ready" && intent.state !== "ready") {
      const [installation] = await tx
        .select({ functionId: packageInstallations.businessFunctionId })
        .from(revisions)
        .innerJoin(packageInstallations, eq(packageInstallations.id, revisions.installationId))
        .where(eq(revisions.id, intent.revisionId));
      if (installation) await wakePackageTasks(tx, installation.functionId);
    }
    return state;
  });
}

export interface PaidJobProvider {
  /** Resolves a lost response, including after the server restarts. */
  lookup(key: string): Promise<{ state: "accepted"; jobId: string } | { state: "absent" | "unknown" }>;
  idempotent: boolean;
  submit(key: string): Promise<string>;
}

/** scope identifies a logical operation across agent runs. Check the current account and spending policy on each call. */
export async function submitPaidOperation(
  db: Database,
  scope: {
    companyId: string;
    targetId: string;
    operationId: string;
    inputDigest: string;
  },
  authorize: () => Promise<void>,
  provider: PaidJobProvider,
): Promise<{ state: "accepted"; jobId: string } | { state: "uncertain" }> {
  await authorize();
  const [created] = await db
    .insert(submissions)
    .values({ ...scope, id: randomUUID(), state: "dispatching" })
    .onConflictDoNothing()
    .returning();
  const [saved] = created
    ? [created]
    : await db
        .select()
        .from(submissions)
        .where(
          and(
            eq(submissions.companyId, scope.companyId),
            eq(submissions.targetId, scope.targetId),
            eq(submissions.operationId, scope.operationId),
          ),
        );
  if (!saved || saved.inputDigest !== scope.inputDigest) throw new Error("Paid operation key reused with different input");
  if (saved.jobId) return { state: "accepted", jobId: saved.jobId };
  let jobId: string | null = null;
  try {
    if (created) jobId = await provider.submit(saved.id);
    else {
      const found = await provider.lookup(saved.id);
      if (found.state === "accepted") jobId = found.jobId;
      else if (found.state === "absent" && provider.idempotent) jobId = await provider.submit(saved.id);
    }
  } catch {
    // A timed-out dispatch can still have billed. Leave the durable key for reconciliation.
  }
  if (jobId) {
    await db.update(submissions).set({ state: "accepted", jobId }).where(eq(submissions.id, saved.id));
    return { state: "accepted", jobId };
  }
  await db
    .update(submissions)
    .set({ state: "uncertain" })
    .where(and(eq(submissions.id, saved.id), isNull(submissions.jobId)));
  return { state: "uncertain" };
}

/** A setup change moves the existing deferred wake forward. Its ordinary claim remains the one launch. */
async function wakePackageTasks(tx: Executor, functionId: string) {
  const ids = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.businessFunctionId, functionId));
  await tx
    .update(agentWakeupRequests)
    .set({ notBefore: null })
    .where(
      and(
        eq(agentWakeupRequests.status, "pending"),
        eq(agentWakeupRequests.refusedCode, "environment_unavailable"),
        inArray(agentWakeupRequests.taskId, ids),
      ),
    );
}

export async function retryPackageProvisioning(db: Database, companyId: string, functionId: string) {
  return db.transaction(async (tx) => {
    const [installation] = await tx
      .select()
      .from(packageInstallations)
      .where(and(eq(packageInstallations.companyId, companyId), eq(packageInstallations.businessFunctionId, functionId)));
    if (!installation) return { retried: 0 };
    const candidates = tx
      .select({ id: revisions.id })
      .from(revisions)
      .where(
        and(
          eq(revisions.installationId, installation.id),
          installation.activeRevisionId
            ? or(eq(revisions.id, installation.activeRevisionId), eq(revisions.baseRevisionId, installation.activeRevisionId))
            : isNull(revisions.baseRevisionId),
        ),
      );
    const failed = await tx
      .update(intents)
      .set({ state: "pending" })
      .where(and(eq(intents.state, "failed"), inArray(intents.revisionId, candidates)))
      .returning();
    for (const intent of failed)
      await tx
        .update(cache)
        .set({ leaseUntil: null })
        .where(and(eq(cache.targetId, intent.targetId), eq(cache.lockDigest, intent.lockDigest), eq(cache.state, "failed")));
    await wakePackageTasks(tx, functionId);
    return { retried: failed.length };
  });
}
