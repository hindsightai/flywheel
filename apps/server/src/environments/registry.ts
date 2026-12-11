import { PACKAGE_TARGET_FIELDS } from "@hindsight-os/shared";
import type { SandboxProviderDeclaration, SandboxProviderKey } from "@hindsight-os/shared";
import type { SandboxProviderModule } from "./contract";
import { createFakeProviderModule } from "./providers/fake";
import { createKubernetesProvider } from "./providers/kubernetes";
import { createModalProvider } from "./providers/modal";

/**
 * Static, like `createAdapterRegistry`, down to the injection seam: `fake` lets the caller hand in **its own**
 * fake module, which is the only way a test can assert on what the provider was asked to do. The adapter registry
 * has had exactly this since P2 (`RegistryOptions.fake?: AdapterModule`), and without it `ctx.fakeProvider.acquired`
 * / `.released` / `.destroyed` / `.resumed` / `.failAcquire` / `.probeOk` / `.capabilities` are a handle on an
 * object the server never sees. P4b appends to `modules`.
 */
export interface ProviderRegistryOptions {
  includeFake: boolean;
  /** The test harness passes its own instance so a suite can steer it, exactly as it does for the fake harness. */
  fake?: SandboxProviderModule | undefined;
}

/** Declared here, not assumed: without it `get: (key) =>` is TS7006. */
export interface ProviderRegistry {
  get(key: SandboxProviderKey): SandboxProviderModule | null;
  list(): SandboxProviderModule[];
  declarations(): SandboxProviderDeclaration[];
}

/** What a provider tells the operator's page about itself. Everything else on the module is behaviour. */
function toDeclaration(module: SandboxProviderModule): SandboxProviderDeclaration {
  return {
    key: module.key,
    displayName: module.displayName,
    description: module.description,
    capabilities: { ...module.capabilities },
    configFields: [...module.configFields, ...PACKAGE_TARGET_FIELDS].map((field) => ({ ...field })),
  };
}

export function createProviderRegistry(options: ProviderRegistryOptions): ProviderRegistry {
  // One line per provider, which is what makes `providers.test.ts` contribute its block per registered provider
  // rather than per task, and what makes P4b's six a file and a line each.
  const modules: SandboxProviderModule[] = [];
  if (options.includeFake) modules.push(options.fake ?? createFakeProviderModule());
  modules.push(createKubernetesProvider());
  modules.push(createModalProvider());
  return {
    get: (key) => modules.find((m) => m.key === key) ?? null,
    list: () => [...modules],
    declarations: () => modules.map(toDeclaration),
  };
}
