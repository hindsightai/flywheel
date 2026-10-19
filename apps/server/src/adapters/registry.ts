import type { AdapterModule } from "./contract";
import { createFakeAdapter } from "./fake";

export interface AdapterRegistry {
  get(kind: string): AdapterModule | null;
  list(): AdapterModule[];
}

export interface RegistryOptions {
  includeFake: boolean;
  /** The harness passes its own instance so tests can steer it. */
  fake?: AdapterModule;
  /** HOS_FAKE_ADAPTER=1: the fake is the recommendation, so a flow with no CLI setup (Playwright) never picks claude_local. */
  preferFake?: boolean;
  /** false in tests: no PATH probe, no hello probe, every CLI reports `missing`. */
  detect?: boolean;
}

/** Task 6 ships the fake alone so a claimed wake has something to run; Task 8 adds process, http, claude_local, codex_local, and detection. */
export function createAdapterRegistry(options: RegistryOptions): AdapterRegistry {
  const modules: AdapterModule[] = options.includeFake ? [options.fake ?? createFakeAdapter()] : [];
  return { get: (kind) => modules.find((m) => m.kind === kind) ?? null, list: () => [...modules] };
}
