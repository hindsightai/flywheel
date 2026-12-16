import { ENVIRONMENT_DRIVERS, SANDBOX_PROVIDER_KEYS, getEnvironmentCapabilities, isDriverSupportedForHarness } from "../../src/domain/environments";

/** The declaration a provider makes; the server fills these in from its registry, the web reads them back. */
const kubernetes = {
  key: "kubernetes" as const,
  displayName: "Kubernetes",
  description: "Runs each command as a Job in a namespace you already have.",
  capabilities: {
    savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false,
    interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false, browser: true,
  },
  configFields: [],
};
const modal = {
  ...kubernetes,
  key: "modal" as const,
  displayName: "Modal",
  description: "Starts a Modal sandbox.",
  capabilities: { ...kubernetes.capabilities, reusableLeases: true, browser: false },
};

describe("environment drivers", () => {
  it("names exactly three drivers, in the order the picker shows them", () => {
    expect(ENVIRONMENT_DRIVERS).toEqual(["local", "ssh", "sandbox"]);
  });

  it("names the two providers P4a ships plus the fake, exactly as the harness kinds do", () => {
    // `fake` is a key like any other — the create schema, the check constraint, the capabilities response and the
    // lease response all narrow to this list, and the fake appears in every one of them under FLYWHEEL_FAKE_ADAPTER=1.
    // `DetectedHarnessKind` does the same for harnesses and `harnesses.test.ts:30` asserts it.
    expect(SANDBOX_PROVIDER_KEYS).toEqual(["kubernetes", "modal", "fake"]);
  });

  it("a harness supports a driver only when it says so", () => {
    expect(isDriverSupportedForHarness(["local", "ssh", "sandbox"], "sandbox")).toBe(true);
    expect(isDriverSupportedForHarness(["local"], "sandbox")).toBe(false);
    expect(isDriverSupportedForHarness(["local"], "local")).toBe(true);
  });
});

describe("getEnvironmentCapabilities", () => {
  const capabilities = getEnvironmentCapabilities({
    harnesses: [
      { kind: "process", drivers: ["local", "ssh", "sandbox"] },
      { kind: "claude_local", drivers: ["local"] },
      { kind: "http", drivers: ["local"] },
    ],
    providers: [kubernetes, modal],
  });

  it("reports every driver as available at the instance level", () => {
    expect(capabilities.drivers).toEqual(["local", "ssh", "sandbox"]);
  });

  it("reports per-harness driver support, so the agent page can filter", () => {
    expect(capabilities.harnesses).toEqual([
      { kind: "process", drivers: { local: "supported", ssh: "supported", sandbox: "supported" } },
      { kind: "claude_local", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
      { kind: "http", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
    ]);
  });

  it("carries each provider's own declaration rather than assuming providers are alike", () => {
    expect(capabilities.providers.map((p) => [p.key, p.capabilities.reusableLeases])).toEqual([
      ["kubernetes", false],
      ["modal", true],
    ]);
  });

  it("answers an empty provider list without inventing one", () => {
    expect(getEnvironmentCapabilities({ harnesses: [], providers: [] }).providers).toEqual([]);
  });
});
