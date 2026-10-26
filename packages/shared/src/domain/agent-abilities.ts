import type { AgentHarness } from "../api/agents";

/**
 * What an agent can actually do, in words, rather than a harness name everyone has to decode.
 *
 * The harness was on every agent and said `claude_local` or `codex_local`. Neither says that one of them has no
 * shell at all. On a live company the Chief gave a download-and-checksum task to an agent on Claude, which can
 * read the web and call its tools and nothing else. The agent spent a run finding out, then stopped: "The runner
 * refuses curl, python3, node, shasum, and openssl". Two companies hit the same wall the same way.
 */
export interface AgentAbilities {
  /** Can run a command: download a file, hash it, build something, check what it built. */
  runsCommands: boolean;
  /** Can search the web and open a page. */
  readsWeb: boolean;
}

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

/**
 * Read from the harness the agent is on, never stored, so it cannot drift from what the run actually gets.
 *
 * An agent with no harness has none of these: nothing can run for it at all.
 */
export function agentAbilities(harness: AgentHarness | null): AgentAbilities {
  if (!harness) return { runsCommands: false, readsWeb: false };
  const config = asRecord(harness.config);
  if (harness.kind === "claude_local") {
    // The run is given `mcp__hindsight_os` and, when the switch is on, `WebSearch` and `WebFetch`. There is no
    // Bash in that list, so there is no shell, whatever the permission mode says.
    return { runsCommands: false, readsWeb: config.webAccess === true };
  }
  if (harness.kind === "codex_local") {
    // `read-only` is the one sandbox that cannot write or run; the default is `workspace-write`.
    const sandbox = typeof config.sandbox === "string" ? config.sandbox : "workspace-write";
    return { runsCommands: config.bypassApprovalsAndSandbox === true || sandbox !== "read-only", readsWeb: true };
  }
  // An HTTP agent or a harness this build does not know: say nothing rather than promise something.
  return { runsCommands: false, readsWeb: false };
}

/** One short sentence for a prompt or a page: what this agent can do. */
export function describeAbilities(abilities: AgentAbilities): string {
  const can = [abilities.runsCommands ? "run commands" : null, abilities.readsWeb ? "read the web" : null].filter(Boolean);
  if (can.length === 0) return "Cannot run commands and cannot read the web.";
  return `Can ${can.join(" and ")}.${abilities.runsCommands ? "" : " Cannot run commands: no shell, so no downloads, checksums or builds."}`;
}
