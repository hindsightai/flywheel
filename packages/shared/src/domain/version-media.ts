/**
 * Which picture or video a version of a work product's deliverable shows, and which file the work product names.
 *
 * A version shows the newest file uploaded before the next version was recorded. A version that changes only the
 * text keeps the file of the version before it. The newest version shows the newest file. A work product names its
 * file by the hash in its `sha256` field, and the server and the page compare that hash with the file's own hash.
 * On 2026-11-22 the Editor recorded version 10 of Short 6 with the hash of a new file and uploaded no file. The
 * review page played the older video under version 10 and said nothing (MYORGA-801).
 */

/** The kinds of file that a version shows in a player. */
export type VersionMediaKind = "video" | "image";

type At = string | Date;
const time = (at: At): number => (at instanceof Date ? at.getTime() : new Date(at).getTime());

/**
 * The kind of file the work product delivers. A work product with a video delivers a video: its pictures are contact
 * sheets and thumbnails. A work product with pictures and no video delivers a picture. Null for neither.
 */
export function mediaKindOf(artifacts: ReadonlyArray<{ kind: string }>): VersionMediaKind | null {
  if (artifacts.some((artifact) => artifact.kind === "video")) return "video";
  if (artifacts.some((artifact) => artifact.kind === "image")) return "image";
  return null;
}

/**
 * The file of one version: the newest file of the work product's kind uploaded before the next version was
 * recorded. The newest version takes the newest file. Null when no such file was uploaded yet.
 */
export function mediaOfVersion<T extends { kind: string; createdAt: At }>(revisions: ReadonlyArray<{ number: number; createdAt: At }>, artifacts: readonly T[], number: number): T | null {
  const kind = mediaKindOf(artifacts);
  if (!kind) return null;
  const ordered = [...revisions].sort((a, b) => a.number - b.number);
  const index = ordered.findIndex((revision) => revision.number === number);
  if (index < 0) return null;
  const next = ordered[index + 1];
  const before = next ? time(next.createdAt) : Number.POSITIVE_INFINITY;
  const shown = artifacts.filter((artifact) => artifact.kind === kind && time(artifact.createdAt) < before);
  return shown.sort((a, b) => time(b.createdAt) - time(a.createdAt))[0] ?? null;
}

/** The hash a work product names in its `sha256` field: the first word, in lower case. Null when the field is empty. */
export function claimedHash(fields: Readonly<Record<string, unknown>>): string | null {
  const value = fields.sha256;
  if (typeof value !== "string") return null;
  const first = value.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return first === "" ? null : first;
}

/** The first 8 characters of a hash: enough for a person to tell two files apart. */
export const shortHash = (hash: string): string => hash.slice(0, 8);
