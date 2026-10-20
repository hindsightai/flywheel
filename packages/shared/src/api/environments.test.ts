import { EnvironmentConfigValue, EnvironmentCreate, EnvironmentPatch, SecretRef } from "./environments";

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
