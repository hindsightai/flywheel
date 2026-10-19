import type { AdapterDetection } from "../adapters/contract";
import { resolveOnPath } from "../adapters/process";

export interface CliProbe {
  /** Where the binary is, or null when it is not on PATH. Tests inject this so detection never depends on the machine. */
  resolve: (binary: string) => string | null;
}

export const pathProbe: CliProbe = { resolve: (binary) => resolveOnPath(binary) };

/**
 * The PATH probe behind `claude_local` and `codex_local`: on PATH → `ready` with the path, else `missing`. The version
 * read and the `needs_login` hello probe arrive with the CLI adapters (Tasks 13 and 14); the registry caches the answer for 60 s.
 */
export async function detectCli(binary: string, probe: CliProbe = pathProbe): Promise<AdapterDetection> {
  const path = probe.resolve(binary);
  return path ? { status: "ready", path, version: null, account: null } : { status: "missing", path: null, version: null, account: null };
}
