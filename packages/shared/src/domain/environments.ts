/**
 * The environment model's vocabulary, shared by the server's registry and the operator's page. No node builtin is
 * imported here and none may be: this module is re-exported from the barrel, which 110 files under apps/web import.
 *
 * This module owns the *type* names (`EnvironmentDriver`, `SandboxProviderKey`, `SandboxProviderDeclaration`,
 * `EnvironmentCapabilities`); `api/environments.ts` owns the Zod schemas of the same shapes and suffixes the four
 * that would otherwise collide with `Schema`. Both modules are star-exported from the barrel, and two star exports
 * of one name are TS2308 even when one is a type and the other a value — the same reason `ToolRiskLevelSchema`
 * sits beside `ToolRiskLevel` (see the comment in `api/tool-access.ts`).
 */
export const ENVIRONMENT_DRIVERS = ["local", "ssh", "sandbox"] as const;
export type EnvironmentDriver = (typeof ENVIRONMENT_DRIVERS)[number];

/**
 * Every provider key the system can name. P4b appends; nothing here is ordinal.
 *
 * `fake` is in the list for the same reason `"fake"` is in `DetectedHarnessKind`: the key is a type that the create
 * schema, the `environments_provider_known` check constraint, `SandboxProviderModule.key`, the capabilities
 * response and the lease response all narrow to, and the fake provider appears in all five under
 * `FLYWHEEL_FAKE_ADAPTER=1`. Being in this list is not being registered: `createProviderRegistry` adds the fake module
 * only when asked, and a create naming a key with no registered module is `422 environment_invalid_config`.
 */
export const SANDBOX_PROVIDER_KEYS = ["kubernetes", "modal", "fake"] as const;
export type SandboxProviderKey = (typeof SANDBOX_PROVIDER_KEYS)[number];

/**
 * What a provider says it can do. Four of these are false for both P4a providers and exist so the operator's page
 * hides a surface rather than offering a button that 404s:
 *  - interactiveSetup / templateCapture / templateDelete: custom images and setup sessions (P4b)
 *  - loginTerminal: signing a CLI in inside a sandbox (P4b, with the agent-runtime images)
 *  - browser: the provider can run a browser pod for a session; see P4b
 * `reusableLeases` is the one that changes behaviour today: false means a lease is torn down at the end of every
 * run and `resume` is never called. `browser` is the second: true means an agent in a sandbox environment on
 * this provider gets its browser there rather than on the control plane.
 */
export interface SandboxProviderCapabilities {
  savedProbe: boolean;
  unsavedProbe: boolean;
  runExecution: boolean;
  reusableLeases: boolean;
  interactiveSetup: boolean;
  templateCapture: boolean;
  templateDelete: boolean;
  loginTerminal: boolean;
  /** The provider can run a browser pod for a session; see P4b. */
  browser: boolean;
}

export type EnvironmentSupport = "supported" | "unsupported";

export interface HarnessDriverSupport {
  kind: string;
  drivers: Record<EnvironmentDriver, EnvironmentSupport>;
}

/** One field of a provider's configuration form. `kind: "secret"` stores a vault key and never a value. */
export interface EnvironmentConfigField {
  key: string;
  label: string;
  kind: "text" | "number" | "boolean" | "stringList" | "secret";
  required: boolean;
  hint?: string | undefined;
  placeholder?: string | undefined;
  /** For `kind: "secret"`: the vault key a pasted value is stored under. Derived, never typed by the operator. */
  derivedSecretKey?: string | undefined;
  default?: string | number | boolean | undefined;
}

export interface SandboxProviderDeclaration {
  key: SandboxProviderKey;
  displayName: string;
  description: string;
  capabilities: SandboxProviderCapabilities;
  configFields: EnvironmentConfigField[];
}

export interface EnvironmentCapabilities {
  drivers: readonly EnvironmentDriver[];
  harnesses: HarnessDriverSupport[];
  providers: SandboxProviderDeclaration[];
}

export function isDriverSupportedForHarness(drivers: readonly string[], driver: string): boolean {
  return drivers.includes(driver);
}

/** An inherited placement may use Local when the harness cannot run on the default driver. */
export function needsLocalEnvironment(defaultDriver: EnvironmentDriver, supports: (driver: EnvironmentDriver) => boolean): boolean {
  return !supports(defaultDriver) && supports("local");
}

/**
 * The whole capability answer, composed from what the adapter registry and the provider registry declare. Pure:
 * the server passes in what it has, the web renders what comes back, and the same function is testable with neither.
 */
export function getEnvironmentCapabilities(input: {
  harnesses: readonly { kind: string; drivers: readonly string[] }[];
  providers: readonly SandboxProviderDeclaration[];
}): EnvironmentCapabilities {
  return {
    drivers: ENVIRONMENT_DRIVERS,
    harnesses: input.harnesses.map((h) => ({
      kind: h.kind,
      drivers: {
        local: isDriverSupportedForHarness(h.drivers, "local") ? "supported" : "unsupported",
        ssh: isDriverSupportedForHarness(h.drivers, "ssh") ? "supported" : "unsupported",
        sandbox: isDriverSupportedForHarness(h.drivers, "sandbox") ? "supported" : "unsupported",
      },
    })),
    providers: [...input.providers],
  };
}

/** ssh's own default, declared once: the field below shows it to the operator and the backend applies it. */
export const SSH_DEFAULT_PORT = 22;

/**
 * What an `ssh` environment is configured with. It lives here rather than beside the backend because the
 * operator's create form is **generated** from a field list exactly as a sandbox provider's form is, and the only
 * field list a browser can reach is one in the shared package: `GET …/environments/capabilities` carries each
 * *provider's* declaration, and a driver is not a provider. A second copy in `apps/web` would be the drift this
 * declaration exists to prevent, so there is one array and `apps/server/src/environments/ssh.ts` re-exports it.
 *
 * These labels and hints are a driver's own field vocabulary, which is the one declared exemption from "every
 * operator-facing sentence lives in en.json": they are about the configuration, never about the operator's
 * situation, and they name no run, task, agent, company or time.
 */
export const PACKAGE_TARGET_FIELDS: EnvironmentConfigField[] = [
  { key: "platform", label: "Operating system", kind: "text", required: false, placeholder: "linux" },
  { key: "arch", label: "CPU architecture", kind: "text", required: false, placeholder: "x64" },
  { key: "gpu", label: "GPU available for package jobs", kind: "boolean", required: false },
  { key: "kind", label: "Package execution mode", kind: "text", required: false, placeholder: "remote or hosted" },
];

export const SSH_CONFIG_FIELDS: EnvironmentConfigField[] = [
  ...PACKAGE_TARGET_FIELDS,
  { key: "host", label: "Host", kind: "text", required: true, placeholder: "build.internal" },
  { key: "user", label: "User", kind: "text", required: true },
  { key: "port", label: "Port", kind: "number", required: false, default: SSH_DEFAULT_PORT },
  {
    key: "privateKey",
    label: "Private key",
    kind: "secret",
    required: false,
    derivedSecretKey: "SSH_PRIVATE_KEY",
    hint: "Leave empty to use the agent forwarding or key the server already has.",
  },
  { key: "remoteCwd", label: "Working directory", kind: "text", required: false, hint: "Where commands run. Defaults to the login directory." },
];
