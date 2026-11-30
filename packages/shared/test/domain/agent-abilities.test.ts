import { agentAbilities, CODING_HARNESS_KINDS, describeAbilities } from "../../src/domain/agent-abilities";

const ON = { web_search: true, web_fetch: true };
const OFF = { web_search: false, web_fetch: false };

/**
 * What an agent can do, in words.
 *
 * The harness said `claude_local` or `codex_local` and neither says that one of them has no shell. On a live
 * company the Chief gave a download-and-checksum task to an agent on Claude. It spent a run finding out, then
 * stopped: "The runner refuses curl, python3, node, shasum, and openssl". Two companies hit it the same way.
 */
describe("agentAbilities", () => {
  it("gives a Claude agent no shell and no way to fetch a file, whatever else it is configured with", () => {
    expect(agentAbilities({ kind: "claude_local", config: {} }, OFF)).toEqual({ runsCommands: false, readsWeb: false, fetchesFiles: false });
    // Reading a page into the model is not putting a file on disk to hash or build.
    expect(agentAbilities({ kind: "claude_local", config: {} }, ON)).toEqual({ runsCommands: false, readsWeb: true, fetchesFiles: false });
    // The run is handed mcp__hindsight_os and the two web tools. Bash is in no branch of that list.
    expect(agentAbilities({ kind: "claude_local", config: { permissionMode: "bypassPermissions" } }, ON).runsCommands).toBe(false);
  });

  it("gives a Codex agent a shell unless its sandbox is read-only", () => {
    expect(agentAbilities({ kind: "codex_local", config: {} }, ON).runsCommands).toBe(true);
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "read-only" } }, ON).runsCommands).toBe(false);
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "danger-full-access" } }, ON).runsCommands).toBe(true);
    // Bypassing the sandbox is a shell however the sandbox reads.
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "read-only", bypassApprovalsAndSandbox: true } }, ON).runsCommands).toBe(true);
  });

  /** Checked against codex-cli 0.145.0: `curl https://example.com` answers "Could not resolve host" under a plain `workspace-write`, and 200 once the switch is on. */
  it("gives a Codex agent a way to fetch a file unless the person turns the network off", () => {
    // A config with no `networkAccess` key runs with the network on, as `buildCodexArgs` does.
    expect(agentAbilities({ kind: "codex_local", config: {} }, ON).fetchesFiles).toBe(true);
    expect(agentAbilities({ kind: "codex_local", config: { networkAccess: true } }, ON).fetchesFiles).toBe(true);
    expect(agentAbilities({ kind: "codex_local", config: { networkAccess: false } }, ON).fetchesFiles).toBe(false);
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "danger-full-access" } }, ON).fetchesFiles).toBe(true);
    expect(agentAbilities({ kind: "codex_local", config: { bypassApprovalsAndSandbox: true } }, ON).fetchesFiles).toBe(true);
    // A read-only sandbox has no shell to fetch with, so the switch alone changes nothing.
    expect(agentAbilities({ kind: "codex_local", config: { sandbox: "read-only", networkAccess: true } }, ON).fetchesFiles).toBe(false);
  });

  it("reads the web on Claude from the setting of the web tools, and ignores a stored webAccess key", () => {
    expect(agentAbilities({ kind: "claude_local", config: { webAccess: false } }, ON).readsWeb).toBe(true);
    expect(agentAbilities({ kind: "claude_local", config: { webAccess: true } }, OFF).readsWeb).toBe(false);
    expect(agentAbilities({ kind: "claude_local", config: {} }, { web_search: false, web_fetch: true }).readsWeb).toBe(true);
  });

  it("promises nothing for an agent with no harness, or one this build does not know", () => {
    expect(agentAbilities(null, ON)).toEqual({ runsCommands: false, readsWeb: false, fetchesFiles: false });
    expect(agentAbilities({ kind: "http", config: { url: "https://example.test" } }, ON)).toEqual({ runsCommands: false, readsWeb: false, fetchesFiles: false });
  });

  it("says what it can do in one sentence, and says what it cannot out loud", () => {
    expect(describeAbilities({ runsCommands: true, readsWeb: true, fetchesFiles: true })).toBe("Can run commands, read the web, download files.");
    expect(describeAbilities({ runsCommands: true, readsWeb: true, fetchesFiles: false })).toBe("Can run commands, read the web. Cannot download a file.");
    expect(describeAbilities({ runsCommands: false, readsWeb: true, fetchesFiles: false })).toBe("Can read the web. Cannot run commands: no shell or download a file.");
    expect(describeAbilities({ runsCommands: false, readsWeb: false, fetchesFiles: false })).toBe("Cannot run commands and cannot read the web.");
  });
});

describe("codeAccess", () => {
  it("gives a Claude agent a shell and files when codeAccess is on", () => {
    expect(agentAbilities({ kind: "claude_local", config: { codeAccess: true } }, ON)).toEqual({ runsCommands: true, readsWeb: true, fetchesFiles: true });
  });

  it("keeps a Claude agent with no shell when codeAccess is off", () => {
    expect(agentAbilities({ kind: "claude_local", config: {} }, ON).runsCommands).toBe(false);
  });

  it("names the kinds that may claim coding", () => {
    expect(CODING_HARNESS_KINDS).toEqual(["claude_local"]);
  });
});
