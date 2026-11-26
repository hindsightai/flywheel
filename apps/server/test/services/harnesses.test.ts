import type { DetectedHarness, DetectedHarnessKind, DetectedHarnessList, DetectedHarnessStatus } from "@hindsight-os/shared";
import type { AdapterRegistry } from "../../src/adapters/registry";
import { createHarnessService, type HarnessProbeDeps } from "../../src/services/harnesses";

function probes(overrides: Partial<HarnessProbeDeps> = {}): HarnessProbeDeps {
  return {
    home: "/Users/t",
    which: async () => null,
    exec: async () => ({ code: 127, stdout: "", stderr: "" }),
    exists: () => false,
    readJson: () => null,
    ...overrides,
  };
}

/** A registry stub: only what the service reads, so a test can put a harness in any state the real registry can report. */
function registry(items: Partial<DetectedHarness>[], recommended: DetectedHarnessKind | null = null): AdapterRegistry {
  const full = items.map((item) => ({
    kind: "claude_local" as DetectedHarnessKind,
    label: "Claude Code",
    binary: "claude",
    status: "missing" as DetectedHarnessStatus,
    path: null,
    version: null,
    account: null,
    detail: null,
    adapter: true,
    install: null,
    apiKeyEnv: null,
    models: [],
    defaultModel: null,
    fields: [],
    ...item,
  }));
  return {
    get: () => null,
    list: () => [],
    describe: async (): Promise<DetectedHarnessList> => ({ items: full, recommended }),
    defaultKind: async () => "process",
  };
}

describe("harness detection", () => {
  it("reports the harnesses with no adapter after the registry's, all missing on an empty machine, with their install command", async () => {
    const list = await createHarnessService({ registry: registry([{ kind: "claude_local" }, { kind: "codex_local", label: "Codex", binary: "codex" }]), probes: probes() }).list();
    expect(list.items.map((h) => [h.kind, h.status, h.adapter])).toEqual([
      ["claude_local", "missing", true],
      ["codex_local", "missing", true],
      ["opencode_local", "missing", false],
      ["gemini_local", "missing", false],
      ["cursor", "missing", false],
    ]);
    expect(list.items.find((h) => h.kind === "opencode_local")?.install).toBe("npm install -g opencode-ai");
    expect(list.recommended).toBeNull();
  });

  it("detects opencode and gemini from their credential files and cursor from `cursor-agent status`", async () => {
    const list = await createHarnessService({
      registry: registry([]),
      probes: probes({
        which: async (bin) => (["opencode", "gemini", "cursor-agent"].includes(bin) ? `/bin/${bin}` : null),
        exec: async (file, args) => {
          if (args[0] === "--version") return { code: 0, stdout: `${file} 1.18.5\n`, stderr: "" };
          if (file === "cursor-agent") return { code: 0, stdout: "Logged in as x@y.z\n", stderr: "" };
          return { code: 1, stdout: "", stderr: "" };
        },
        exists: (p) => p.endsWith("/.local/share/opencode/auth.json"),
        readJson: (p) => (p.endsWith("/.local/share/opencode/auth.json") ? { anthropic: { type: "oauth" } } : null),
      }),
    }).list();
    expect(list.items.map((h) => [h.kind, h.status])).toEqual([
      ["opencode_local", "ready"],
      ["gemini_local", "needs_login"],
      ["cursor", "ready"],
    ]);
    expect(list.items.find((h) => h.kind === "opencode_local")).toMatchObject({ path: "/bin/opencode", version: "1.18.5" });
    expect(list.items.find((h) => h.kind === "cursor")?.account).toBe("x@y.z");
    // Nothing with an adapter is ready, so nothing is recommended: a tile the registry cannot run is never offered.
    expect(list.recommended).toBeNull();
  });

  it("treats a stored company secret as a sign-in for a harness that is installed but not signed in, and recommends it", async () => {
    const service = createHarnessService({ registry: registry([{ kind: "claude_local", status: "needs_login", path: "/bin/claude", version: "2.1.269", apiKeyEnv: "ANTHROPIC_API_KEY" }]), probes: probes() });
    expect((await service.list()).items[0]?.status).toBe("needs_login");
    const withToken = await service.list({ secrets: ["CLAUDE_CODE_OAUTH_TOKEN"] });
    expect(withToken.items[0]).toMatchObject({ kind: "claude_local", status: "ready" });
    expect(withToken.recommended).toBe("claude_local");
    expect((await service.list({ secrets: ["ANTHROPIC_API_KEY"] })).items[0]?.status).toBe("ready");
    expect((await service.list({ secrets: ["OPENAI_API_KEY"] })).items[0]?.status).toBe("needs_login");
  });

  it("an API key does not make a harness that is not installed usable", async () => {
    const list = await createHarnessService({ registry: registry([{ kind: "claude_local", status: "missing" }]), probes: probes() }).list({ secrets: ["ANTHROPIC_API_KEY", "CURSOR_API_KEY"] });
    expect(list.items.find((h) => h.kind === "claude_local")?.status).toBe("missing");
    expect(list.items.find((h) => h.kind === "cursor")?.status).toBe("missing");
    expect(list.recommended).toBeNull();
  });

  it("a stored key signs in a harness that has no adapter too", async () => {
    const service = createHarnessService({
      registry: registry([]),
      probes: probes({ which: async (bin) => (bin === "cursor-agent" ? "/bin/cursor-agent" : null), exec: async () => ({ code: 1, stdout: "", stderr: "" }) }),
    });
    expect((await service.list()).items.find((h) => h.kind === "cursor")?.status).toBe("needs_login");
    expect((await service.list({ secrets: ["CURSOR_API_KEY"] })).items.find((h) => h.kind === "cursor")?.status).toBe("ready");
  });

  it("keeps the registry's own recommendation", async () => {
    const list = await createHarnessService({ registry: registry([{ kind: "codex_local", status: "ready" }], "codex_local"), probes: probes() }).list();
    expect(list.recommended).toBe("codex_local");
  });
});
