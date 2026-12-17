/**
 * The kind of picture or video a work product's deliverable shows.
 *
 * A version of the deliverable names its one file in `mediaArtifactId`. Only the server sets it, from a hand-over
 * with `deliverable: true`, and a later version copies it. Nothing picks a file by time or by a hash an agent typed.
 * On 2026-11-22 the review page of Short 6 played the newest video, a 10 s working clip, for approval (MYORGA-818).
 */

/** The kinds of file that a version shows in a player. */
export type VersionMediaKind = "video" | "image";

/**
 * The kind of file the work product delivers. A work product with a video delivers a video: its pictures are contact
 * sheets and thumbnails. A work product with pictures and no video delivers a picture. Null for neither. The page
 * uses it only to say which kind of file a version does not have yet.
 */
export function mediaKindOf(artifacts: ReadonlyArray<{ kind: string }>): VersionMediaKind | null {
  if (artifacts.some((artifact) => artifact.kind === "video")) return "video";
  if (artifacts.some((artifact) => artifact.kind === "image")) return "image";
  return null;
}
