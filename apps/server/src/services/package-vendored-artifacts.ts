import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { packageVendoredChunks as chunks, type Executor } from "@hindsight-os/db";
import { openPackageArtifact } from "@hindsight-os/skills-catalog";
import type { LockedVariant, PackageRelease } from "@hindsight-os/shared";

function vendored(release: PackageRelease) {
  return Object.values(release.lock.artifacts).flatMap(artifact => artifact.variants).filter(v => v.file !== undefined);
}

async function hasArchive(db: Executor, digest: string) {
  const [first] = await db.select({ ordinal: chunks.ordinal }).from(chunks).where(and(eq(chunks.digest, digest), eq(chunks.ordinal, 0)));
  return Boolean(first);
}

/** Part of the installation transaction. Preserve the source for every local variant even on an unselected
 * component: the installed release can later be attached to a different target after its directory has gone. */
export async function archiveVendoredArtifacts(tx: Executor, release: PackageRelease) {
  const variants = new Map(vendored(release).map(v => [v.sha256, v]));
  for (const digest of [...variants.keys()].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"vendored:" + digest}, 0))`);
    if (await hasArchive(tx, digest)) continue;
    const variant = variants.get(digest)!;
    const hash = createHash("sha256");
    let length = 0, ordinal = 0;
    for await (const part of openPackageArtifact(release, variant.file!)) {
      const bytes = Buffer.from(part);
      length += bytes.length;
      if (length > variant.bytes) throw new Error("Vendored file exceeds locked size");
      hash.update(bytes);
      await tx.insert(chunks).values({ digest, ordinal: ordinal++, bytes });
    }
    if (length !== variant.bytes || hash.digest("hex") !== digest) throw new Error("Vendored file differs from release digest: " + variant.file);
    if (!ordinal) await tx.insert(chunks).values({ digest, ordinal: 0, bytes: Buffer.alloc(0) });
  }
}

async function* readChunks(db: Executor, variant: LockedVariant) {
  let ordinal = -1, length = 0;
  const hash = createHash("sha256");
  while (true) {
    const rows = await db.select({ ordinal: chunks.ordinal, bytes: chunks.bytes }).from(chunks)
      .where(and(eq(chunks.digest, variant.sha256), gt(chunks.ordinal, ordinal))).orderBy(asc(chunks.ordinal)).limit(4);
    if (!rows.length) break;
    for (const row of rows) {
      if (row.ordinal !== ++ordinal) throw new Error("Missing vendored file chunk");
      hash.update(row.bytes);
      length += row.bytes.length;
      yield row.bytes;
    }
  }
  if (length !== variant.bytes || hash.digest("hex") !== variant.sha256) throw new Error("Archived file differs from release digest");
}

export async function openArchivedArtifact(db: Executor, release: PackageRelease, file: string): Promise<Readable> {
  const variant = vendored(release).find(item => item.file === file);
  if (!variant) throw new Error("File is absent from package lock: " + file);
  if (await hasArchive(db, variant.sha256)) return Readable.from(readChunks(db, variant));
  // Releases installed before archival can still obtain their file from the running distribution.
  return openPackageArtifact(release, file);
}
