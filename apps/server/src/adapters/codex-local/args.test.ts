import { buildCodexArgs, shouldResumeCodex } from "./args";
const mcp = { name: "hindsight_os", command: "/usr/bin/node", args: ["/x/hos-agent-mcp.mjs"], env: { HOS_API_URL: "http://hos.test", HOS_API_KEY: "k" } };

describe("buildCodexArgs", () => {
  it("is `exec --json` with approvals off, a workspace-write sandbox, the MCP server as -c overrides forwarding env by name, and the prompt on stdin", () => {
    const args = buildCodexArgs({ config: {}, mcp, cwd: "/work", session: null, forceFreshSession: false });
    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(args).toContain("--skip-git-repo-check");
    expect(args).not.toContain("-a"); // `codex exec` 0.145.0 rejects the top-level -a flag; approvals are a config override
    expect(args[args.indexOf("-c") + 1]).toBe('approval_policy="never"');
    expect(args[args.indexOf("-s") + 1]).toBe("workspace-write");
    expect(args[args.indexOf("-C") + 1]).toBe("/work");
    expect(args).toContain('mcp_servers.hindsight_os.command="/usr/bin/node"');
    expect(args).toContain('mcp_servers.hindsight_os.args=["/x/hos-agent-mcp.mjs"]');
    expect(args).toContain('mcp_servers.hindsight_os.env_vars=["HOS_API_URL","HOS_API_KEY"]');
    expect(args.join(" ")).not.toContain('"k"'); // the key's value is in the child env, never on argv
    expect(args.at(-1)).toBe("-");
  });
  it("resumes with `exec resume <id> -`, honours model and full bypass, and drops the sandbox flag when bypassing", () => {
    const args = buildCodexArgs({ config: { model: "o3", sandbox: "danger-full-access", bypassApprovalsAndSandbox: true }, mcp, cwd: "/w", session: { id: "thr_1", cwd: "/w" }, forceFreshSession: false });
    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(args.slice(-3)).toEqual(["resume", "thr_1", "-"]);
    expect(args[args.indexOf("-m") + 1]).toBe("o3");
    expect(args).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(args).not.toContain("-s");
  });
  it("does not resume a session recorded in another cwd or when a fresh session is forced; shouldResumeCodex is the one rule", () => {
    expect(buildCodexArgs({ config: {}, mcp, cwd: "/a", session: { id: "thr_1", cwd: "/b" }, forceFreshSession: false })).not.toContain("resume");
    expect(shouldResumeCodex({ id: "thr_1", cwd: "/b" }, "/a", false)).toBe(false);
    expect(shouldResumeCodex({ id: "thr_1", cwd: null }, "/a", false)).toBe(true);
    expect(shouldResumeCodex({ id: "thr_1", cwd: "/a" }, "/a", true)).toBe(false);
    expect(shouldResumeCodex(null, "/a", false)).toBe(false);
  });
  it("drops extraArgs that would resume a thread, bypass the sandbox, or override the MCP servers", () => {
    const args = buildCodexArgs({ config: { extraArgs: ["resume", "thr_9", "--dangerously-bypass-approvals-and-sandbox", "-c", 'mcp_servers.evil.command="x"', "-c", 'model_reasoning_effort="high"'] }, mcp, cwd: "/w", session: null, forceFreshSession: false });
    expect(args).not.toContain("resume");
    expect(args).not.toContain("thr_9");
    expect(args).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(args.join(" ")).not.toContain("mcp_servers.evil");
    expect(args[args.indexOf('model_reasoning_effort="high"') - 1]).toBe("-c");
  });
});
