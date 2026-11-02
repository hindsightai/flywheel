import type { SolutionConnection } from "../api/solutions";

/**
 * Task 6.4: the work item one connection slot files, and how a screen finds it again.
 *
 * Picking a solution files one work item per connection slot. The work item stores no slot key, so the
 * title is what ties the two. The server writes the title from this, and a screen reads it with the same
 * function. One tool with a page reads "Connect Slack". A job with no product named reads "Pick where your
 * leads live".
 */
export function connectionWorkTitle(connection: SolutionConnection): string {
  const options = connection.options ?? [];
  const tool = options.length === 1 ? options[0] : undefined;
  return tool?.signInUrl ? `Connect ${tool.label}` : `Pick ${connection.label.replace(/^(A|An|The|Your|Where) /, (m) => m.toLowerCase())}`;
}

/** The first word of the resolution a declined connection gets, on either path that declines one. */
export const SKIPPED = "Skipped.";

/** The resolution of a work item the person declined. The detail says what the team goes on without. */
export const skippedResolution = (detail: string): string => (detail === "" ? SKIPPED : `${SKIPPED} ${detail}`);

/** True for a work item the person declined. */
export const isSkippedResolution = (resolution: string | null): boolean => resolution !== null && resolution.startsWith(SKIPPED);
