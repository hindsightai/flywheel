import { EnvironmentConfigValue, EnvironmentCreate, EnvironmentLease, EnvironmentPatch, SecretRef } from "../../src/api/environments";

describe("EnvironmentCreate", () => {
  it("a local environment needs a name and nothing else", () => {
    expect(EnvironmentCreate.parse({ name: "Laptop", driver: "local" })).toEqual({
      name: "Laptop", driver: "local", description: "", provider: null, config: {}, envVars: {},
    });
  });

  it("a sandbox environment without a provider is refused", () => {
    expect(EnvironmentCreate.safeParse({ name: "Cloud", driver: "sandbox" }).success).toBe(false);
  });

  it("a non-sandbox environment carrying a provider is refused", () => {
    expect(EnvironmentCreate.safeParse({ name: "Box", driver: "ssh", provider: "modal" }).success).toBe(false);
  });

  it("a secret reference is a key and never a value", () => {
    expect(SecretRef.parse({ secretKey: "MODAL_TOKEN_ID" })).toEqual({ secretKey: "MODAL_TOKEN_ID" });
    expect(SecretRef.safeParse({ secretKey: "" }).success).toBe(false);
    expect(SecretRef.safeParse("ak-live-abcdef").success).toBe(false);
  });

  it("a config value is a scalar, a list of strings, or a secret reference — nothing else", () => {
    expect(EnvironmentConfigValue.safeParse("node:24").success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(3_600_000).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(true).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(["10.0.0.0/8"]).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse({ secretKey: "MODAL_TOKEN_ID" }).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse({ token: "ak-live-abcdef" }).success).toBe(false);
  });

  it("a patch carries only what was sent", () => {
    expect(EnvironmentPatch.parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
  });
});

describe("EnvironmentLease", () => {
  const lease = {
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f22",
    environmentId: null,
    environmentName: "Cloud",
    agentId: null,
    taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f90",
    runId: null,
    browserSessionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f91",
    status: "active",
    leasePolicy: "ephemeral",
    provider: "kubernetes",
    providerLeaseId: "flywheel-browser-abc",
    failureReason: null,
    acquiredAt: "2026-10-23T10:00:00.000Z",
    lastUsedAt: "2026-10-23T10:00:00.000Z",
    expiresAt: null,
    releasedAt: null,
  };

  it("a browser's lease names its session, and a run's names neither a session nor is it a browser", () => {
    expect(EnvironmentLease.parse(lease).browserSessionId).toBe(lease.browserSessionId);
    expect(EnvironmentLease.parse({ ...lease, browserSessionId: null, runId: lease.taskId }).browserSessionId).toBeNull();
  });

  it("the session is a column the server always answers, never an optional the web would have to guess at", () => {
    const { browserSessionId: _omitted, ...without } = lease;
    expect(EnvironmentLease.safeParse(without).success).toBe(false);
  });
});
