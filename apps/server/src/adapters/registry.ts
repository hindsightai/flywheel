import type { DetectedHarness, DetectedHarnessKind, DetectedHarnessList } from "@hindsightai/shared";
import { createClaudeLocalAdapter } from "./claude-local";
import { createCodexLocalAdapter } from "./codex-local";
import type { AdapterModule } from "./contract";
import { createFakeAdapter } from "./fake";
import { createHttpAdapter } from "./http";
import { createProcessAdapter, resolveOnPath } from "./process";

export interface AdapterRegistry {
  get(kind: string): AdapterModule | null;
  list(): AdapterModule[];
  /** Detected harnesses for the UI and P1's onboarding, with detection cached for 60 s. */
  describe(force?: boolean): Promise<DetectedHarnessList>;
  /** The recommended kind, else `process`. */
  defaultKind(): Promise<DetectedHarnessKind>;
  /** A configured command may resolve through PATH to another installed copy of the registered CLI. */
  pathInstallation?(standard: DetectedHarness): Promise<DetectedHarness | undefined>;
}

export interface RegistryOptions {
  includeFake: boolean;
  /** The harness passes its own instance so tests can steer it. */
  fake?: AdapterModule;
  /** FLYWHEEL_FAKE_ADAPTER=1: the fake is the recommendation, so a flow with no CLI setup (Playwright) never picks claude_local. */
  preferFake?: boolean;
  /** false in tests: no PATH probe, no hello probe, every CLI reports `missing`. */
  detect?: boolean;
}

/** Static for P2; P4 adds install and reload. Order is the preference order for the recommendation. */
export function createAdapterRegistry(options: RegistryOptions): AdapterRegistry {
  const modules: AdapterModule[] = [createClaudeLocalAdapter(), createCodexLocalAdapter(), createProcessAdapter(), createHttpAdapter()];
  if (options.includeFake) modules.push(options.fake ?? createFakeAdapter());
  const detect = options.detect ?? true;
  let cache: { at: number; items: DetectedHarness[] } | null = null;
  async function describeAll(force = false): Promise<DetectedHarness[]> {
    if (!force && cache && Date.now() - cache.at < 60_000) return cache.items;
    const items = await Promise.all(
      modules.map(async (m): Promise<DetectedHarness> => {
        const d = detect || m.binary === null ? await m.detect() : { status: "missing" as const, path: null, version: null, account: null, detail: null };
        const models = m.listModels && d.status !== "missing" ? await m.listModels({}).catch(() => []) : [];
        return { kind: m.kind, label: m.label, binary: m.binary, status: d.status, path: d.path, version: d.version, account: d.account, detail: d.detail ?? null, detailCode: d.detailCode ?? null, adapter: true, install: m.install, apiKeyEnv: m.apiKeyEnv, models, defaultModel: m.defaultModel ?? models[0]?.id ?? null, fields: m.getConfigSchema(models.length ? models : undefined) };
      }),
    );
    cache = { at: Date.now(), items };
    return items;
  }
  /** Settled without any detection, so a hire in the Playwright flow or on CI never spawns a CLI (the hello probe waits up to 15 s). */
  const fakePreferred = () => options.preferFake === true && modules.some((m) => m.kind === "fake");
  async function recommended(items: DetectedHarness[]): Promise<DetectedHarnessKind | null> {
    if (fakePreferred()) return "fake";
    const cli = items.find((h) => (h.kind === "claude_local" || h.kind === "codex_local") && h.status === "ready");
    return cli?.kind ?? null;
  }
  return {
    get: (kind) => modules.find((m) => m.kind === kind) ?? null,
    list: () => [...modules],
    async pathInstallation(item) {
      const module = modules.find(m => m.kind === item.kind);
      if (!detect || !item.binary || !module || !(module.discoverModels || module.releasePackage)) return;
      const path = resolveOnPath(item.binary);
      if (path === item.path) return;
      const found = path ? await module.detect({ command: item.binary }) :
        { path: null, status: "missing" as const, version: null, account: null, detail: null };
      return { ...item, ...found };
    },
    async describe(force = false) {
      const items = await describeAll(force);
      return { items, recommended: await recommended(items) };
    },
    async defaultKind() {
      // The fake answers before describeAll(): a hire must not wait on (or spawn) the operator's coding agent.
      if (fakePreferred()) return "fake";
      return (await recommended(await describeAll())) ?? "process";
    },
  };
}
