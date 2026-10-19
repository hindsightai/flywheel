import { loadConfig, ConfigError } from "./config";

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

  it("treats empty-string values as unset", () => {
    const c = loadConfig({ ...valid, HOS_HINDSIGHT_API_KEY: "", HOS_HINDSIGHT_UI_URL: "", HOS_SERVER_PORT: "" });
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.hindsightUiUrl).toBeUndefined();
    expect(c.serverPort).toBe(4800);
  });

  it("defaults HOS_HINDSIGHT_MODE to real and accepts fake", () => {
    expect(loadConfig(valid).hindsightMode).toBe("real");
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "fake" }).hindsightMode).toBe("fake");
    expect(() => loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "auto" })).toThrow(/HOS_HINDSIGHT_MODE/);
  });
});
