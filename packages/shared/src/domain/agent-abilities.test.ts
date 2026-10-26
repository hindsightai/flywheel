import { agentAbilities, describeAbilities } from "./agent-abilities";

/**
 * What an agent can do, in words.
 *
 * The harness said `claude_local` or `codex_local` and neither says that one of them has no shell. On a live
 * company the Chief gave a download-and-checksum task to an agent on Claude. It spent a run finding out, then
 * stopped: "The runner refuses curl, python3, node, shasum, and openssl". Two companies hit it the same way.
 */
describe("agentAbilities", () => {
  it("gives a Claude agent no shell, whatever else it is configured with", () => {
    expect(agentAbilities({ kind: "claude_local", config: {} })).toEqual({ runsCommands: false, readsWeb: false });
    expect(agentAbilities({ kind: "claude_local", config: { webAccess: true } })).toEqual({ runsCommands: false, readsWeb: true });
    // The run is handed mcp__hindsight_os and the two web tools. Bash is in no branch of that list.
    expect(agentAbilities({ kind: "claude_local", config: { permissionMode: "bypassPermissions" } }).runsCommands).toBe(false);
  });

  it("gives a Codex agent a shell unless its sandbox is read-only", () => {
    expect(agentAbilities({ kind: "codex_local", config: {} })).toEqual({ runsCommands: true, readsWeb: true });
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "read-only" } }).runsCommands).toBe(false);
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "danger-full-access" } }).runsCommands).toBe(true);
    // Bypassing the sandbox is a shell however the sandbox reads.
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "read-only", bypassApprovalsAndSandbox: true } }).runsCommands).toBe(true);
  });

  it("promises nothing for an agent with no harness, or one this build does not know", () => {
    expect(agentAbilities(null)).toEqual({ runsCommands: false, readsWeb: false });
    expect(agentAbilities({ kind: "http", config: { url: "https://example.test" } })).toEqual({ runsCommands: false, readsWeb: false });
  });

  it("says what it can do in one sentence, and says the missing shell out loud", () => {
    expect(describeAbilities({ runsCommands: true, readsWeb: true })).toBe("Can run commands and read the web.");
    expect(describeAbilities({ runsCommands: false, readsWeb: true })).toBe("Can read the web. Cannot run commands: no shell, so no downloads, checksums or builds.");
    expect(describeAbilities({ runsCommands: false, readsWeb: false })).toBe("Cannot run commands and cannot read the web.");
  });
});
