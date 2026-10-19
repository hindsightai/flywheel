import type { InstanceConfig } from "./config";
import type { InstancePaths } from "./home";
import type { ChildSpec } from "./supervisor";

export interface EnsureHindsightInput {
  paths: InstancePaths;
  config: InstanceConfig;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  say: (line: string) => void;
}

export interface EnsureHindsightResult {
  url: string;
  /** Present when the CLI starts Hindsight itself; the supervisor owns it. */
  child: ChildSpec | null;
  source: "external" | "fake" | "uvx" | "docker" | "source";
}

export async function healthy(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    return (await fetch(new URL("/health", url), { signal: AbortSignal.timeout(timeoutMs) })).ok;
  } catch {
    return false;
  }
}

/** Task 3 replaces this with the managed path; until then an external or fake memory service is the only option. */
export async function ensureHindsight(input: EnsureHindsightInput): Promise<EnsureHindsightResult> {
  const url = input.env.HOS_HINDSIGHT_URL ?? `http://127.0.0.1:${input.config.hindsight.port}`;
  if (input.config.hindsight.mode === "fake") return { url, child: null, source: "fake" };
  if (await healthy(url)) {
    input.say(`memory service reachable at ${url}`);
    return { url, child: null, source: "external" };
  }
  input.say(`memory service not reachable at ${url}; the app runs with memory features unavailable until it is`);
  return { url, child: null, source: "external" };
}
