import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCodexArgs, shouldResumeCodex } from "../../../src/adapters/codex-local/args";
import { createCodexLocalAdapter } from "../../../src/adapters/codex-local/index";
import { CODEX_DEFAULT_MODEL, CODEX_MODELS } from "../../../src/adapters/codex-local/models";
const mcp = { name: "flywheel", command: "/usr/bin/node", args: ["/x/flywheel-agent-mcp.mjs"], env: { FLYWHEEL_API_URL: "http://flywheel.test", FLYWHEEL_API_KEY: "k" } };

describe("buildCodexArgs", () => {
  it("is `exec --json` with approvals off, a workspace-write sandbox, the MCP server as -c overrides forwarding env by name, and the prompt on stdin", () => {
    const args = buildCodexArgs({ config: {}, mcp, cwd: "/work", session: null, forceFreshSession: false });
    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(args).toContain("--skip-git-repo-check");
    expect(args).not.toContain("-a"); // `codex exec` 0.145.0 rejects the top-level -a flag; approvals are a config override
    expect(args[args.indexOf("-c") + 1]).toBe('approval_policy="never"');
    expect(args[args.indexOf("-s") + 1]).toBe("workspace-write");
    expect(args[args.indexOf("-C") + 1]).toBe("/work");
    expect(args).toContain('mcp_servers.flywheel.command="/usr/bin/node"');
    expect(args).toContain('mcp_servers.flywheel.args=["/x/flywheel-agent-mcp.mjs"]');
    expect(args).toContain('mcp_servers.flywheel.env_vars=["FLYWHEEL_API_URL","FLYWHEEL_API_KEY"]');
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

  /**
   * The operator's `$CODEX_HOME/config.toml` is theirs. An agent hired here inherits none of it, so a model, an MCP
   * server or a hook trusted for their own work cannot decide what this run does. A real machine proved the cost of
   * not doing this: the first run of a new company died on a model nothing in Flywheel had chosen.
   */
  it("ignores the operator's own codex config on every run, whatever else the agent is configured with", () => {
    for (const config of [{}, { model: "o3", reasoningEffort: "high" as const }, { bypassApprovalsAndSandbox: true }, { extraArgs: ["-c", 'model_reasoning_effort="low"'] }]) {
      const args = buildCodexArgs({ config, mcp, cwd: "/w", session: null, forceFreshSession: false });
      expect(args).toContain("--ignore-user-config");
    }
  });

  it("still carries everything the run needs as argv, because argv survives --ignore-user-config and the file does not", () => {
    const args = buildCodexArgs({ config: { model: "o3", reasoningEffort: "high" }, mcp, cwd: "/w", session: null, forceFreshSession: false });
    // Each of these would otherwise have come from the file the flag just stopped loading.
    expect(args[args.indexOf("-m") + 1]).toBe("o3");
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain('mcp_servers.flywheel.command="/usr/bin/node"');
  });

  it("will not let the isolation be typed away, and keeps hook trust out of the operator's reach", () => {
    const args = buildCodexArgs({ config: { extraArgs: ["--ignore-user-config", "--dangerously-bypass-hook-trust"] }, mcp, cwd: "/w", session: null, forceFreshSession: false });
    // Exactly once: the adapter's, not the operator's. A second copy would read as though it were optional.
    expect(args.filter((a) => a === "--ignore-user-config")).toHaveLength(1);
    // Without persisted hook trust a hook does not run, and this is the one flag that would override that.
    expect(args).not.toContain("--dangerously-bypass-hook-trust");
  });
});

/**
 * A shell that cannot reach a host.
 *
 * `workspace-write` gives a shell with no outbound DNS, so every download dies on "Could not resolve host".
 * Two companies stopped on it: one agent had web tools and no shell, the next had a shell and no network.
 * Verified against codex-cli 0.145.0: plain `workspace-write` answers "Could not resolve host" for
 * `curl https://example.com`, and the same run with this override answers 200.
 */
describe("network access", () => {
  const hasNetwork = (config: Record<string, unknown>) => buildCodexArgs({ config, mcp, cwd: "/w", session: null, forceFreshSession: true }).includes("sandbox_workspace_write.network_access=true");

  /**
   * On 2026-11-21 every shell command of a Codex run failed on the VM: "bwrap: loopback: Failed RTM_NEWADDR:
   * Operation not permitted". With the network off, Codex starts each command in a new network namespace and
   * brings up its loopback. The VM sets `kernel.apparmor_restrict_unprivileged_userns = 1`, which forbids that step.
   * The person decided on 2026-11-21 that the network is on by default.
   */
  it("is on when the config does not name it", () => {
    expect(hasNetwork({})).toBe(true);
    expect(hasNetwork({ networkAccess: true })).toBe(true);
  });

  it("is off when the person turns it off", () => {
    expect(hasNetwork({ networkAccess: false })).toBe(false);
  });

  it("is not written for a sandbox the key does not govern", () => {
    // The key names workspace_write. On the other two it would say nothing, so it is left off rather than
    // suggesting the sandbox was changed.
    expect(hasNetwork({ networkAccess: true, sandbox: "read-only" })).toBe(false);
    expect(hasNetwork({ networkAccess: true, sandbox: "danger-full-access" })).toBe(false);
    expect(hasNetwork({ networkAccess: true, bypassApprovalsAndSandbox: true })).toBe(false);
  });
});

/**
 * The company's shared directory, writable beside the task's own.
 *
 * `workspace-write` roots writes at the cwd, which is this task's directory, so an agent that built a file on
 * one task could not write or read it on the next. Checked against codex-cli 0.145.0 with a real run outside
 * /tmp, which is writable anyway and made the first check meaningless: without the override the write is
 * refused and no file appears; with it the file is written and read back.
 */
describe("the shared directory", () => {
  const rootsIn = (config: Record<string, unknown>, sharedDir: string | null) =>
    buildCodexArgs({ config, mcp, cwd: "/w", sharedDir, session: null, forceFreshSession: true }).find((a) => a.startsWith("sandbox_workspace_write.writable_roots=")) ?? null;

  it("is handed to the sandbox when there is one", () => {
    expect(rootsIn({}, "/w/_shared")).toBe('sandbox_workspace_write.writable_roots=["/w/_shared"]');
    expect(rootsIn({}, null)).toBeNull();
  });

  it("is not written for a sandbox the key does not govern", () => {
    expect(rootsIn({ sandbox: "read-only" }, "/w/_shared")).toBeNull();
    expect(rootsIn({ bypassApprovalsAndSandbox: true }, "/w/_shared")).toBeNull();
  });
});

/** Task 8.1: a hire on gpt-6-astra runs at medium unless its config says otherwise. */
describe("the reasoning effort", () => {
  const effortOf = (config: Parameters<typeof buildCodexArgs>[0]["config"]) => buildCodexArgs({ config, mcp, cwd: "/w", session: null, forceFreshSession: false }).find((a) => a.startsWith("model_reasoning_effort="));
  it("is medium on gpt-6-astra when the config names none", () => {
    expect(effortOf({ model: "gpt-6-astra" })).toBe('model_reasoning_effort="medium"');
  });
  it("is the config's own when it names one", () => {
    expect(effortOf({ model: "gpt-6-astra", reasoningEffort: "high" })).toBe('model_reasoning_effort="high"');
  });
  /** Task 8.3: a catalog install writes the role's effort as `effort`, the key the Claude adapter reads. */
  it("takes the role's effort that a catalog install wrote, when the config names no reasoningEffort", () => {
    expect(effortOf({ model: "gpt-6-astra", effort: "low" })).toBe('model_reasoning_effort="low"');
    expect(effortOf({ model: "gpt-6.1-sol", effort: "high" })).toBe('model_reasoning_effort="high"');
    expect(effortOf({ model: "gpt-6-astra", effort: "low", reasoningEffort: "high" })).toBe('model_reasoning_effort="high"');
    // Codex has no level above high.
    expect(effortOf({ model: "gpt-6.1-sol", effort: "max" })).toBe('model_reasoning_effort="high"');
  });
  it("is left to the CLI on another model or no model", () => {
    expect(effortOf({ model: "gpt-6.1-sol" })).toBeUndefined();
    expect(effortOf({})).toBeUndefined();
  });
});

describe("the model list", () => {
  it("lists the Codex 0.166.0 models in the CLI's order, and defaults to gpt-6-astra", () => {
    expect(CODEX_MODELS.map((m) => m.id)).toEqual(["gpt-6.1-sol", "gpt-6-astra", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]);
    expect(CODEX_DEFAULT_MODEL).toBe("gpt-6-astra");
    expect(CODEX_MODELS.every((m) => m.detail.length > 0)).toBe(true);
  });
  it("reaches the adapter's listModels and defaultModel", async () => {
    const adapter = createCodexLocalAdapter();
    expect(adapter.defaultModel).toBe("gpt-6-astra");
    const home = await mkdtemp(join(tmpdir(), "flywheel-model-picker-"));
    vi.stubEnv("CODEX_HOME", home);
    try {
      expect(await adapter.listModels!({})).toEqual(CODEX_MODELS);
      await writeFile(join(home, "models_cache.json"), JSON.stringify({ models: [
        { slug: "new-model", visibility: "list", description: "From the installed CLI" },
        { slug: "hidden-model", visibility: "hide" },
      ] }));
      const models = await adapter.listModels!({});
      expect(models).toEqual(CODEX_MODELS); // This legacy API has no account scope.
      expect(adapter.getConfigSchema(models).find(f => f.key === "model")).toMatchObject({
        type: "select", options: CODEX_MODELS.map(m => ({ label: m.id, value: m.id })),
      });
    } finally {
      vi.unstubAllEnvs();
      await rm(home, { recursive: true, force: true });
    }
  });
});

