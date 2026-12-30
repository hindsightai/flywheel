import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { credentialScope, modelProbeEnv } from "../../src/services/harness-discovery-context";

const item = { kind: "codex_local" as const, apiKeyEnv: "OPENAI_API_KEY" };
const input = { item, companyId: "org", agentId: "agent", runtimeId: "local", settings: {} };
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "probe-context-")); vi.stubEnv("HOME", root); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

describe("execution context for metadata probes", () => {
  it("uses the role's literal key after company bindings, ignores an unrelated tool grant, and scopes account changes", async () => {
    const settings = { env: [{ name: "OPENAI_API_KEY", value: "role-account" }, { name: "TOOL_TOKEN", fromConnection: "renderer" }] };
    const env = await modelProbeEnv({ ...input, settings, bindings: { OPENAI_API_KEY: "org-account" } });
    expect(env.CODEX_API_KEY).toBe("role-account");
    const scope = credentialScope({ ...input, settings });
    expect(scope).toMatch(/^[0-9a-f]{64}$/);
    expect(credentialScope({ ...input, settings: {} })).not.toBe(scope);
  });
  it("observes a local login switch and company-specific worker login switches independently", async () => {
    const worker = { ...input, instanceDir: root, runtimeId: "worker-a" };
    const workerEnv = await modelProbeEnv({ ...worker, bindings: {} });
    const hostBefore = credentialScope(input);
    const workerBefore = credentialScope(worker);
    await writeFile(join(workerEnv.CODEX_HOME!, "auth.json"), "{}");
    expect(credentialScope(worker)).not.toBe(workerBefore);
    expect(credentialScope(input)).toBe(hostBefore);
    const workerAfter = credentialScope(worker);
    await mkdir(join(root, ".codex"));
    await writeFile(join(root, ".codex/auth.json"), "{}");
    expect(credentialScope(input)).not.toBe(hostBefore);
    expect(credentialScope(worker)).toBe(workerAfter);
    await writeFile(join(workerEnv.CODEX_HOME!, "new.json"), "{}");
    await rename(join(workerEnv.CODEX_HOME!, "new.json"), join(workerEnv.CODEX_HOME!, "auth.json"));
    expect(credentialScope(worker)).not.toBe(workerAfter);
  });
  it("observes a Keychain account switch while ignoring unrelated Claude activity", async () => {
    const ctx = { ...input, item: { kind: "claude_local" as const, apiKeyEnv: "ANTHROPIC_API_KEY" } };
    const file = join(root, ".claude.json");
    await writeFile(file, JSON.stringify({ oauthAccount: { accountUuid: "one", emailAddress: "one@example.org", organizationUuid: "org" } }));
    const initial = credentialScope(ctx);
    await writeFile(file, JSON.stringify({ oauthAccount: { accountUuid: "one", emailAddress: "one@example.org", organizationUuid: "org", profileFetchedAt: 99 }, latestRun: "new" }));
    expect(credentialScope(ctx)).toBe(initial);
    await writeFile(file, JSON.stringify({ oauthAccount: { accountUuid: "two", emailAddress: "two@example.org", organizationUuid: "org" } }));
    expect(credentialScope(ctx)).not.toBe(initial);
  });

  it("uses the executing worker's instance key and isolates its interactive login", async () => {
    vi.stubEnv("CODEX_API_KEY", "machine-key");
    const local = await modelProbeEnv({ ...input, bindings: {} });
    const worker = await modelProbeEnv({ ...input, instanceDir: root, runtimeId: "worker-a", bindings: {} });
    expect(local.CODEX_API_KEY).toBe("machine-key");
    expect(worker.CODEX_API_KEY).toBe("machine-key");
    expect(worker.CODEX_HOME).toBe(join(root, "harness-state/org/agent/_company"));
  });
  it("declines run-specific credentials and unsupported provider selection", async () => {
    const settings = { env: [{ name: "OPENAI_API_KEY", fromConnection: "provider" }] };
    await expect(modelProbeEnv({ ...input, settings, bindings: {} })).rejects.toThrow("run-scoped");
    for (const name of ["OPENAI_BASE_URL", "HTTPS_PROXY", "NODE_EXTRA_CA_CERTS", "CODEX_HOME"]) {
      const redirect = { env: [{ name, value: "operator-selected" }] };
      await expect(modelProbeEnv({ ...input, settings: redirect, bindings: { OPENAI_API_KEY: "company" } })).rejects.toThrow("runtime's own");
    }
    for (const extraArgs of [["-c", 'model_provider="other"'], ["--profile=custom"], ["-cmodel_providers.example.base_url=x"]]) {
      await expect(modelProbeEnv({ ...input, settings: { extraArgs }, bindings: {} })).rejects.toThrow("provider override");
    }
  });
});
