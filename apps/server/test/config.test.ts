import { loadConfig, ConfigError } from "../src/config";

const valid = {
  FLYWHEEL_DATABASE_URL: "postgresql://flywheel:flywheel@localhost:5440/flywheel",
  FLYWHEEL_HINDSIGHT_URL: "http://localhost:8888",
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig(valid);
    expect(c.serverPort).toBe(4800);
    expect(c.singleOwner).toBe(true);
    expect(c.assignmentDelivery).toBe(true);
    expect(c.assignmentHandoff).toBe(false);
    expect(c.hindsightUrl).toBe("http://localhost:8888");
    expect(c.hindsightApiKey).toBeUndefined();
  });

  it("keeps the single-owner and reviewed delivery rollback switches independent", () => {
    expect(loadConfig({ ...valid, FLYWHEEL_SINGLE_OWNER: "0" }).singleOwner).toBe(false);
    expect(loadConfig({ ...valid, FLYWHEEL_ASSIGNMENT_DELIVERY: "0" })).toMatchObject({
      singleOwner: true, assignmentDelivery: false,
    });
  });

  it("reads the version from FLYWHEEL_VERSION, and names it development when FLYWHEEL_VERSION is unset or empty", () => {
    expect(loadConfig({ ...valid, FLYWHEEL_VERSION: "0.2.0-next.1" }).version).toBe("0.2.0-next.1");
    expect(loadConfig(valid).version).toBe("development");
    expect(loadConfig({ ...valid, FLYWHEEL_VERSION: "" }).version).toBe("development");
  });

  it("reads where the CLI keeps the release check and the notes of the running package", () => {
    const c = loadConfig({ ...valid, FLYWHEEL_RELEASE_FILE: "/i/release.json", FLYWHEEL_RELEASE_NOTES_FILE: "/lib/0.3.0/package.json" });
    expect(c.releaseFile).toBe("/i/release.json");
    expect(c.releaseNotesFile).toBe("/lib/0.3.0/package.json");
    expect(loadConfig(valid).releaseFile).toBeUndefined();
  });

  it("parses overrides", () => {
    const c = loadConfig({ ...valid, FLYWHEEL_SERVER_PORT: "5000", FLYWHEEL_HINDSIGHT_API_KEY: "k" });
    expect(c.serverPort).toBe(5000);
    expect(c.hindsightApiKey).toBe("k");
  });

  it("throws a readable error listing every problem", () => {
    expect(() => loadConfig({ FLYWHEEL_SERVER_PORT: "abc" })).toThrow(ConfigError);
    try {
      loadConfig({ FLYWHEEL_SERVER_PORT: "abc" });
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("FLYWHEEL_DATABASE_URL");
      expect(msg).toContain("FLYWHEEL_SERVER_PORT");
    }
  });

  it("gives agents the public address unless FLYWHEEL_AGENT_API_URL names another", () => {
    expect(loadConfig({ ...valid, FLYWHEEL_PUBLIC_URL: "https://flywheel.example/" }).agentApiUrl).toBe("https://flywheel.example");
    expect(loadConfig({ ...valid, FLYWHEEL_PUBLIC_URL: "https://flywheel.example", FLYWHEEL_AGENT_API_URL: "http://127.0.0.1:4800/" }).agentApiUrl).toBe("http://127.0.0.1:4800");
  });

  it("points at the web app on FLYWHEEL_WEB_PORT, or on 3200, unless FLYWHEEL_WEB_URL names it", () => {
    expect(loadConfig(valid).webUrl).toBe("http://localhost:3200");
    expect(loadConfig({ ...valid, FLYWHEEL_WEB_PORT: "3300" }).webUrl).toBe("http://localhost:3300");
    expect(loadConfig({ ...valid, FLYWHEEL_WEB_PORT: "3300", FLYWHEEL_WEB_URL: "https://flywheel.example/" }).webUrl).toBe("https://flywheel.example");
    expect(() => loadConfig({ ...valid, FLYWHEEL_WEB_URL: "not a url" })).toThrow(/FLYWHEEL_WEB_URL/);
  });

  it("treats empty-string values as unset", () => {
    const c = loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_API_KEY: "", FLYWHEEL_SERVER_PORT: "" });
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.serverPort).toBe(4800);
  });

  it("starts the local Chromium without its sandbox only when FLYWHEEL_CHROMIUM_NO_SANDBOX is 1", () => {
    expect(loadConfig(valid).chromiumNoSandbox).toBe(false);
    expect(loadConfig({ ...valid, FLYWHEEL_CHROMIUM_NO_SANDBOX: "0" }).chromiumNoSandbox).toBe(false);
    expect(loadConfig({ ...valid, FLYWHEEL_CHROMIUM_NO_SANDBOX: "1" }).chromiumNoSandbox).toBe(true);
    expect(() => loadConfig({ ...valid, FLYWHEEL_CHROMIUM_NO_SANDBOX: "yes" })).toThrow(/FLYWHEEL_CHROMIUM_NO_SANDBOX/);
  });

  it("carries the instance directory and the secrets key the CLI's supervisor passes in", () => {
    expect(loadConfig(valid).instanceDir).toBeUndefined();
    expect(loadConfig(valid).secretsKeyFile).toBeUndefined();
    expect(loadConfig(valid).secretsKey).toBeUndefined();
    const c = loadConfig({
      ...valid,
      FLYWHEEL_INSTANCE_DIR: "/Users/x/.flywheel/default",
      FLYWHEEL_SECRETS_KEY_FILE: "/Users/x/.flywheel/default/secrets.key",
      FLYWHEEL_SECRETS_KEY: "a".repeat(64),
    });
    expect(c.instanceDir).toBe("/Users/x/.flywheel/default");
    expect(c.secretsKeyFile).toBe("/Users/x/.flywheel/default/secrets.key");
    expect(c.secretsKey).toBe("a".repeat(64));
    expect(() => loadConfig({ ...valid, FLYWHEEL_SECRETS_KEY: "nothex" })).toThrow(/FLYWHEEL_SECRETS_KEY/);
  });

  it("defaults FLYWHEEL_HINDSIGHT_MODE to real and accepts fake", () => {
    expect(loadConfig(valid).hindsightMode).toBe("real");
    expect(loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_MODE: "fake" }).hindsightMode).toBe("fake");
    expect(() => loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_MODE: "auto" })).toThrow(/FLYWHEEL_HINDSIGHT_MODE/);
  });

  it("points the decision model at the hosted URL, and its mode follows FLYWHEEL_HINDSIGHT_MODE", () => {
    const c = loadConfig(valid);
    expect(c.decideUrl).toBe("https://inference.hindsight.vectorize.io");
    expect(c.decideApiKey).toBeUndefined();
    expect(c.decideMode).toBe("real");
    expect(c.decideThresholdsFile).toBeUndefined();
    expect(loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_MODE: "fake" }).decideMode).toBe("fake");
    expect(loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_MODE: "fake", FLYWHEEL_DECIDE_MODE: "real" }).decideMode).toBe("real");
    expect(loadConfig({ ...valid, FLYWHEEL_DECIDE_URL: "http://127.0.0.1:9000/" }).decideUrl).toBe("http://127.0.0.1:9000");
  });

  it("gives the hosted decision model the Hindsight Cloud key, and no other model or Hindsight gets it", () => {
    const cloud = { ...valid, FLYWHEEL_HINDSIGHT_URL: "https://api.hindsight.vectorize.io", FLYWHEEL_HINDSIGHT_API_KEY: "cloud-key" };
    expect(loadConfig(cloud).decideApiKey).toBe("cloud-key");
    expect(loadConfig({ ...cloud, FLYWHEEL_DECIDE_API_KEY: "decide-key" }).decideApiKey).toBe("decide-key");
    expect(loadConfig({ ...cloud, FLYWHEEL_DECIDE_URL: "http://127.0.0.1:9000" }).decideApiKey).toBeUndefined();
    expect(loadConfig({ ...valid, FLYWHEEL_HINDSIGHT_URL: "http://localhost:8888", FLYWHEEL_HINDSIGHT_API_KEY: "own-key" }).decideApiKey).toBeUndefined();
  });

  it("listens on loopback unless the operator asks for another address", () => {
    expect(loadConfig(valid).serverHost).toBe("127.0.0.1");
    expect(loadConfig({ ...valid, FLYWHEEL_SERVER_HOST: "" }).serverHost).toBe("127.0.0.1");
    expect(loadConfig({ ...valid, FLYWHEEL_SERVER_HOST: "0.0.0.0" }).serverHost).toBe("0.0.0.0");
  });

  it("refuses a browser relay without its token, because the relay would refuse every request", () => {
    expect(() => loadConfig({ ...valid, FLYWHEEL_BROWSER_RELAY_URL: "http://browser.internal:9222/" })).toThrow(/FLYWHEEL_BROWSER_RELAY_TOKEN/);
    const c = loadConfig({ ...valid, FLYWHEEL_BROWSER_RELAY_URL: "http://browser.internal:9222/", FLYWHEEL_BROWSER_RELAY_TOKEN: "t" });
    expect(c.browserRelayUrl).toBe("http://browser.internal:9222");
    expect(c.browserRelayToken).toBe("t");
  });
});
