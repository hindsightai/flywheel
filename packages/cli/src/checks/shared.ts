import type { DetectedHarnessKind } from "@hindsight-os/shared";
import type { CheckState } from "./types";

/**
 * The one command that starts this instance: the service manager's when a service is installed (starting it by hand
 * would leave two supervisors fighting over the same ports), otherwise the foreground one.
 */
export async function startCommand(state: CheckState): Promise<string> {
  const service = await state.service();
  return service?.installed ? "Run `hindsight-os service start`" : "Run `hindsight-os start`";
}

/** A database URL with no password in it, short enough for one line. */
export function describeDatabase(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  } catch {
    return "the database it names";
  }
}

/** How each coding agent an agent can be run on is signed in, in its own words. */
export const SIGN_IN: Partial<Record<DetectedHarnessKind, string>> = {
  claude_local: "Run `claude auth login`",
  codex_local: "Run `codex login`",
};
