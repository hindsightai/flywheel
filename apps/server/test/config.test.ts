import { loadConfig, ConfigError } from "../src/config";

const valid = {
  HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os",
  HOS_HINDSIGHT_URL: "http://localhost:8888",
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig(valid);
    expect(c.serverPort).toBe(4800);
    expect(c.hindsightUrl).toBe("http://localhost:8888");
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.hindsightUiUrl).toBeUndefined();
  });

  it("reads the version from HOS_VERSION, and names it development when HOS_VERSION is unset or empty", () => {
    expect(loadConfig({ ...valid, HOS_VERSION: "0.2.0-next.1" }).version).toBe("0.2.0-next.1");
    expect(loadConfig(valid).version).toBe("development");
    expect(loadConfig({ ...valid, HOS_VERSION: "" }).version).toBe("development");
  });

  it("reads where the CLI keeps the release check and the notes of the running package", () => {
    const c = loadConfig({ ...valid, HOS_RELEASE_FILE: "/i/release.json", HOS_RELEASE_NOTES_FILE: "/lib/0.3.0/package.json" });
    expect(c.releaseFile).toBe("/i/release.json");
    expect(c.releaseNotesFile).toBe("/lib/0.3.0/package.json");
    expect(loadConfig(valid).releaseFile).toBeUndefined();
  });

  it("parses overrides", () => {
    const c = loadConfig({ ...valid, HOS_SERVER_PORT: "5000", HOS_HINDSIGHT_API_KEY: "k", HOS_HINDSIGHT_UI_URL: "http://localhost:3001" });
    expect(c.serverPort).toBe(5000);
    expect(c.hindsightApiKey).toBe("k");
    expect(c.hindsightUiUrl).toBe("http://localhost:3001");
  });

  it("throws a readable error listing every problem", () => {
    expect(() => loadConfig({ HOS_SERVER_PORT: "abc" })).toThrow(ConfigError);
    try {
      loadConfig({ HOS_SERVER_PORT: "abc" });
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("HOS_DATABASE_URL");
      expect(msg).toContain("HOS_SERVER_PORT");
    }
  });

  it("gives agents the public address unless HOS_AGENT_API_URL names another", () => {
    expect(loadConfig({ ...valid, HOS_PUBLIC_URL: "https://hos.example/" }).agentApiUrl).toBe("https://hos.example");
    expect(loadConfig({ ...valid, HOS_PUBLIC_URL: "https://hos.example", HOS_AGENT_API_URL: "http://127.0.0.1:4800/" }).agentApiUrl).toBe("http://127.0.0.1:4800");
  });

  it("points at the web app on HOS_WEB_PORT, or on 3200, unless HOS_WEB_URL names it", () => {
    expect(loadConfig(valid).webUrl).toBe("http://localhost:3200");
    expect(loadConfig({ ...valid, HOS_WEB_PORT: "3300" }).webUrl).toBe("http://localhost:3300");
    expect(loadConfig({ ...valid, HOS_WEB_PORT: "3300", HOS_WEB_URL: "https://hos.example/" }).webUrl).toBe("https://hos.example");
    expect(() => loadConfig({ ...valid, HOS_WEB_URL: "not a url" })).toThrow(/HOS_WEB_URL/);
  });

  it("treats empty-string values as unset", () => {
    const c = loadConfig({ ...valid, HOS_HINDSIGHT_API_KEY: "", HOS_HINDSIGHT_UI_URL: "", HOS_SERVER_PORT: "" });
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.hindsightUiUrl).toBeUndefined();
    expect(c.serverPort).toBe(4800);
  });

  it("starts the local Chromium without its sandbox only when HOS_CHROMIUM_NO_SANDBOX is 1", () => {
    expect(loadConfig(valid).chromiumNoSandbox).toBe(false);
    expect(loadConfig({ ...valid, HOS_CHROMIUM_NO_SANDBOX: "0" }).chromiumNoSandbox).toBe(false);
    expect(loadConfig({ ...valid, HOS_CHROMIUM_NO_SANDBOX: "1" }).chromiumNoSandbox).toBe(true);
    expect(() => loadConfig({ ...valid, HOS_CHROMIUM_NO_SANDBOX: "yes" })).toThrow(/HOS_CHROMIUM_NO_SANDBOX/);
  });

  it("carries the instance directory and the secrets key the CLI's supervisor passes in", () => {
    expect(loadConfig(valid).instanceDir).toBeUndefined();
    expect(loadConfig(valid).secretsKeyFile).toBeUndefined();
    expect(loadConfig(valid).secretsKey).toBeUndefined();
    const c = loadConfig({
      ...valid,
      HOS_INSTANCE_DIR: "/Users/x/.hindsight-os/default",
      HOS_SECRETS_KEY_FILE: "/Users/x/.hindsight-os/default/secrets.key",
      HOS_SECRETS_KEY: "a".repeat(64),
    });
    expect(c.instanceDir).toBe("/Users/x/.hindsight-os/default");
    expect(c.secretsKeyFile).toBe("/Users/x/.hindsight-os/default/secrets.key");
    expect(c.secretsKey).toBe("a".repeat(64));
    expect(() => loadConfig({ ...valid, HOS_SECRETS_KEY: "nothex" })).toThrow(/HOS_SECRETS_KEY/);
  });

  it("defaults HOS_HINDSIGHT_MODE to real and accepts fake", () => {
    expect(loadConfig(valid).hindsightMode).toBe("real");
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "fake" }).hindsightMode).toBe("fake");
    expect(() => loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "auto" })).toThrow(/HOS_HINDSIGHT_MODE/);
  });

  it("points the decision model at the hosted URL, and its mode follows HOS_HINDSIGHT_MODE", () => {
    const c = loadConfig(valid);
    expect(c.decideUrl).toBe("https://inference.hindsight.vectorize.io");
    expect(c.decideApiKey).toBeUndefined();
    expect(c.decideMode).toBe("real");
    expect(c.decideThresholdsFile).toBeUndefined();
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "fake" }).decideMode).toBe("fake");
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "fake", HOS_DECIDE_MODE: "real" }).decideMode).toBe("real");
    expect(loadConfig({ ...valid, HOS_DECIDE_URL: "http://127.0.0.1:9000/" }).decideUrl).toBe("http://127.0.0.1:9000");
  });

  it("gives the hosted decision model the Hindsight Cloud key, and no other model or Hindsight gets it", () => {
    const cloud = { ...valid, HOS_HINDSIGHT_URL: "https://api.hindsight.vectorize.io", HOS_HINDSIGHT_API_KEY: "cloud-key" };
    expect(loadConfig(cloud).decideApiKey).toBe("cloud-key");
    expect(loadConfig({ ...cloud, HOS_DECIDE_API_KEY: "decide-key" }).decideApiKey).toBe("decide-key");
    expect(loadConfig({ ...cloud, HOS_DECIDE_URL: "http://127.0.0.1:9000" }).decideApiKey).toBeUndefined();
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_URL: "http://localhost:8888", HOS_HINDSIGHT_API_KEY: "own-key" }).decideApiKey).toBeUndefined();
  });

  it("listens on loopback unless the operator asks for another address", () => {
    expect(loadConfig(valid).serverHost).toBe("127.0.0.1");
    expect(loadConfig({ ...valid, HOS_SERVER_HOST: "" }).serverHost).toBe("127.0.0.1");
    expect(loadConfig({ ...valid, HOS_SERVER_HOST: "0.0.0.0" }).serverHost).toBe("0.0.0.0");
  });

  it("refuses a browser relay without its token, because the relay would refuse every request", () => {
    expect(() => loadConfig({ ...valid, HOS_BROWSER_RELAY_URL: "http://browser.internal:9222/" })).toThrow(/HOS_BROWSER_RELAY_TOKEN/);
    const c = loadConfig({ ...valid, HOS_BROWSER_RELAY_URL: "http://browser.internal:9222/", HOS_BROWSER_RELAY_TOKEN: "t" });
    expect(c.browserRelayUrl).toBe("http://browser.internal:9222");
    expect(c.browserRelayToken).toBe("t");
  });
});
