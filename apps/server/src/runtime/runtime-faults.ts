import type { RuntimeFault, RuntimeFaultKind } from "@hindsight-os/shared";

/**
 * Part E, Task E2: a fault in the agent's own runtime, read from one event of the adapter.
 *
 * On 2026-11-21 every shell command of a Codex run failed with `bwrap: loopback: Failed RTM_NEWADDR`, and its file
 * writes failed with "Failed to write file <path>". The agent then asked the person to restore its workspace. The
 * person cannot do that. The server reads the fault here, so the run can fail with `runtime_fault` and retry.
 *
 * Only the harness's own events are read: a sandbox that could not start a command, a write the harness could not
 * make, an error item of the harness, and the harness's stderr. The parser of each adapter names the first two. The
 * content of a tool result is never read: a file or a page can hold any text. An assistant message that quotes an
 * error is the agent's words, and it is not a fault either.
 */
export const CODEX_UID_MAP_ERROR = "bwrap: setting up uid map: permission denied";

const PATTERNS: ReadonlyArray<{ kind: Extract<RuntimeFaultKind, "file_write" | "shell_start">; pattern: RegExp; path?: RegExp }> = [
  // The sandbox could not start the command at all, so no command of the run can work.
  { kind: "shell_start", pattern: /bwrap: [^\n]*(?:Operation not permitted|Permission denied|Failed RTM_NEWADDR|No permissions to create new namespace)/i },
  { kind: "shell_start", pattern: /sandbox(?:ing)? (?:could not|failed to) (?:start|initiali[sz]e)/i },
  { kind: "file_write", pattern: /Failed to write file \S+/i, path: /Failed to write file ([^\s:;,'"]+)/i },
];

/** The longest error a fault keeps. It is for the person's Details and for the lead, so one line is enough. */
const MAX_ERROR_CHARS = 500;

function textOf(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (depth > 4 || value === null || typeof value !== "object") return "";
  if (Array.isArray(value)) return value.map((item) => textOf(item, depth + 1)).join("\n");
  return Object.values(value as Record<string, unknown>)
    .map((item) => textOf(item, depth + 1))
    .join("\n");
}

/** The line of the text that holds the match, cut to a size a person can read. */
function lineOf(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? undefined : end).trim().slice(0, MAX_ERROR_CHARS);
}

/** Postgres refuses a NUL byte in text and in jsonb, so a fault keeps none. */
const withoutNul = (text: string): string => text.replaceAll("\u0000", "");

/** The `system` subtypes a parser gives to the harness's own faults. */
export const SANDBOX_FAILED = "sandbox_failed";
export const WRITE_FAILED = "write_failed";

/** The fault one adapter event shows, or null. `now` is the time the fault is recorded at. */
export function runtimeFaultOf(kind: string, data: Record<string, unknown>, now: Date = new Date()): RuntimeFault | null {
  const at = now.toISOString();
  if (kind === "system" && (data.subtype === SANDBOX_FAILED || data.subtype === WRITE_FAILED)) {
    const error = withoutNul(typeof data.message === "string" ? data.message : "").trim().slice(0, MAX_ERROR_CHARS);
    const path = typeof data.path === "string" ? withoutNul(data.path) : null;
    return data.subtype === SANDBOX_FAILED ? { kind: "shell_start", path: null, error, at } : { kind: "file_write", path, error, at };
  }
  // An error item of the harness, or its stderr. Never a tool result.
  const own = (kind === "system" && data.subtype === "item.error") || kind === "stderr";
  if (!own) return null;
  const text = withoutNul(textOf(kind === "system" ? data.message : data));
  if (!text) return null;
  for (const entry of PATTERNS) {
    const match = entry.pattern.exec(text);
    if (!match) continue;
    const path = entry.path ? (entry.path.exec(text)?.[1] ?? null) : null;
    return { kind: entry.kind, path, error: lineOf(text, match.index), at };
  }
  return null;
}

/** A fault that fails the run. The browser kinds are handled by the browser service while the run goes on. */
export const failsTheRun = (fault: Pick<RuntimeFault, "kind">): boolean => fault.kind === "file_write" || fault.kind === "shell_start";


/**
 * Part E, Task E3b: the setting that clears a known fault, or null.
 *
 * Codex starts each command of an agent with network access off in a new network namespace. A kernel that forbids
 * that step fails every command with the `bwrap: loopback` error. Network access on starts no namespace, so the shell
 * starts. Since Task E1 network access is on by default, so this fault comes only from a person's choice of off.
 */
export function fixOf(fault: Pick<RuntimeFault, "kind" | "error">, agent: { id: string; name: string; harness: { kind: string; config: Record<string, unknown> } | null }): RuntimeFault["fix"] | null {
  if (fault.kind !== "shell_start" || !/bwrap: loopback/i.test(fault.error)) return null;
  // Only Codex has the setting, so an agent whose config holds it set to off is a Codex agent. The kind is not read.
  if (agent.harness?.config.networkAccess !== false) return null;
  return { agentId: agent.id, agentName: agent.name, setting: "networkAccess", value: true };
}
