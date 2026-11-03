import { findKind } from "../connectors/kinds";
import type { SolutionConnection } from "../api/solutions";

/**
 * The title of the connect task one slot files: "Connect web analytics".
 *
 * The title names the kind, so it stays right whichever tool of the kind the person connects. A screen finds the
 * task by its slot key (`tasks.setup_slot_key`), not by this title.
 */
export function connectionWorkTitle(connection: Pick<SolutionConnection, "kind">): string {
  return `Connect ${findKind(connection.kind)?.phrase ?? connection.kind}`;
}

/** The first word of the resolution a declined connection gets, on either path that declines one. */
export const SKIPPED = "Skipped.";

/** The resolution of a work item the person declined. The detail says what the team goes on without. */
export const skippedResolution = (detail: string): string => (detail === "" ? SKIPPED : `${SKIPPED} ${detail}`);

/** True for a work item the person declined. */
export const isSkippedResolution = (resolution: string | null): boolean => resolution !== null && resolution.startsWith(SKIPPED);
