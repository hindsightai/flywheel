import type { AgentHarness } from "../api/agents";
import type { WebToolAccess } from "./web-tools";

/**
 * What an agent can actually do, in words, rather than a harness name everyone has to decode.
 *
 * The harness was on every agent and said `claude_local` or `codex_local`. Neither says that one of them has no
 * shell at all. On a live company the Chief gave a download-and-checksum task to an agent on Claude, which can
 * read the web and call its tools and nothing else. The agent spent a run finding out, then stopped: "The runner
 * refuses curl, python3, node, shasum, and openssl". Two companies hit the same wall the same way. Claude has a
 * shell only when `codeAccess` is on.
 */
export interface AgentAbilities {
  /** Can run a command: download a file, hash it, build something, check what it built. */
  runsCommands: boolean;
  /** Can search the web and open a page. */
  readsWeb: boolean;
  /**
   * Can reach a host from the shell: download a file, then hash what it downloaded.
   *
   * Separate from `readsWeb`, because the two are not the same thing and the gap is what stopped two companies.
   * An agent could read a page, name the file it needed, and have no way to fetch it; another had a shell that
   * could hash a file it had no way to obtain.
   */
  fetchesFiles: boolean;
}

/** The harnesses that may take `codeAccess`. A kind joins this list when its adapter passes the coding contract. */
export const CODING_HARNESS_KINDS = ["claude_local"] as const;

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

/**
 * Read from the harness the agent is on and from the setting of the web tools for its team. It is never stored, so
 * it cannot drift from what the run gets.
 *
 * An agent with no harness has none of these: nothing can run for it at all.
 */
export function agentAbilities(harness: AgentHarness | null, web: WebToolAccess): AgentAbilities {
  if (!harness) return { runsCommands: false, readsWeb: false, fetchesFiles: false };
  const config = asRecord(harness.config);
  if (harness.kind === "claude_local") {
    // The run is given `mcp__hindsight_os` and each web tool that is Allow for the agent's team. With `codeAccess`
    // on, it also gets `Bash` and the file tools, so it has a shell and can fetch a file. Without it there is no
    // Bash in that list, so there is no shell, whatever the permission mode says.
    const readsWeb = web.web_search || web.web_fetch;
    if (config.codeAccess === true) return { runsCommands: true, readsWeb, fetchesFiles: true };
    // `WebFetch` reads a page into the model; it does not put a file on disk for a checksum or a build.
    return { runsCommands: false, readsWeb, fetchesFiles: false };
  }
  if (harness.kind === "codex_local") {
    // `read-only` is the one sandbox that cannot write or run; the default is `workspace-write`.
    const sandbox = typeof config.sandbox === "string" ? config.sandbox : "workspace-write";
    const bypassed = config.bypassApprovalsAndSandbox === true;
    // `buildCodexArgs` turns the network on inside `workspace-write` unless the person set `networkAccess: false`.
    // A missing key counts as networked. `danger-full-access` and a bypassed sandbox always have the network.
    const networked = bypassed || sandbox === "danger-full-access" || (sandbox === "workspace-write" && config.networkAccess !== false);
    return { runsCommands: bypassed || sandbox !== "read-only", readsWeb: true, fetchesFiles: networked && (bypassed || sandbox !== "read-only") };
  }
  // An HTTP agent or a harness this build does not know: say nothing rather than promise something.
  return { runsCommands: false, readsWeb: false, fetchesFiles: false };
}

/** One short sentence for a prompt or a page: what this agent can do. */
export function describeAbilities(abilities: AgentAbilities): string {
  const can = [abilities.runsCommands ? "run commands" : null, abilities.readsWeb ? "read the web" : null, abilities.fetchesFiles ? "download files" : null].filter(Boolean);
  if (can.length === 0) return "Cannot run commands and cannot read the web.";
  const cannot = [abilities.runsCommands ? null : "run commands: no shell", abilities.fetchesFiles ? null : "download a file"].filter(Boolean);
  return `Can ${can.join(", ")}.${cannot.length ? ` Cannot ${cannot.join(" or ")}.` : ""}`;
}
