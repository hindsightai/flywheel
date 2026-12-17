import { CLAUDE_DENIED_ARGS, CODEX_DENIED_ARGS, CODEX_DENIED_CONFIG_KEYS, filterExtraArgs } from "../../src/adapters/extra-args";

describe("filterExtraArgs", () => {
  it("drops the denied flags with the value they carry, in either spelling, and keeps the rest in order", () => {
    expect(filterExtraArgs(["--verbose", "--bare", "--resume", "abc", "--mcp-config=/x.json", "--dangerously-skip-permissions", "--model", "opus"], CLAUDE_DENIED_ARGS)).toEqual(["--verbose", "--model", "opus"]);
    expect(filterExtraArgs(["--resume", "--model", "opus"], CLAUDE_DENIED_ARGS)).toEqual(["--model", "opus"]); // a flag followed by another flag carries no value
  });
  it("ignores non-string entries and a non-array", () => {
    expect(filterExtraArgs(["--x", 1, null], CLAUDE_DENIED_ARGS)).toEqual(["--x"]);
    expect(filterExtraArgs("--x", CLAUDE_DENIED_ARGS)).toEqual([]);
  });
  it("drops codex's resume, bypass flags, and `-c mcp_servers.*` overrides, keeping other -c overrides", () => {
    expect(filterExtraArgs(["resume", "thr_1", "-c", 'mcp_servers.evil.command="x"', "-c", 'model="o3"', "--dangerously-bypass-approvals-and-sandbox", "--full-auto"], CODEX_DENIED_ARGS, { configFlags: ["-c", "--config"], deniedConfigKeys: CODEX_DENIED_CONFIG_KEYS })).toEqual(["-c", 'model="o3"', "--full-auto"]);
  });
});
