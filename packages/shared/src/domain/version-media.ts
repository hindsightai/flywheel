/**
 * Which picture or video belongs to which version of a work product's deliverable.
 *
 * An agent uploads the file, then records the version that names it. So a file belongs to the first version recorded
 * at or after its upload. A file uploaded after the newest version belongs to the newest version: no later version
 * exists yet. On 2026-11-22 the Editor recorded version 10 of Short 6 and uploaded no video for it (MYORGA-801). The
 * review page played the video of an older version under the text of version 10. The server and the page use this
 * rule, so a version shows only its own file.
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
 * The file of one version: the newest file of the work product's kind uploaded after the version before it, and at
 * or before this version. The newest version also takes a file uploaded after it. Null when the version has none.
 */
export function mediaOfVersion<T extends { kind: string; createdAt: At }>(revisions: ReadonlyArray<{ number: number; createdAt: At }>, artifacts: readonly T[], number: number): T | null {
  const kind = mediaKindOf(artifacts);
  if (!kind) return null;
  const ordered = [...revisions].sort((a, b) => a.number - b.number);
  const index = ordered.findIndex((revision) => revision.number === number);
  if (index < 0) return null;
  const after = index > 0 ? time(ordered[index - 1]!.createdAt) : Number.NEGATIVE_INFINITY;
  const until = index === ordered.length - 1 ? Number.POSITIVE_INFINITY : time(ordered[index]!.createdAt);
  const own = artifacts.filter((artifact) => artifact.kind === kind && time(artifact.createdAt) > after && time(artifact.createdAt) <= until);
  return own.sort((a, b) => time(b.createdAt) - time(a.createdAt))[0] ?? null;
}
