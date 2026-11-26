import { describe, expect, it } from "vitest";
import { compareVersions, isNewerVersion } from "../../src/domain/versions";

describe("compareVersions", () => {
  it("orders versions the way the CLI does", () => {
    expect(compareVersions("0.2.0-next.1", "0.2.0")).toBeLessThan(0);
    expect(compareVersions("0.2.0-next.9", "0.2.0-next.10")).toBeLessThan(0);
    expect(compareVersions("0.10.0", "0.9.1")).toBeGreaterThan(0);
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
  });

  it("throws on a string that is not a version", () => {
    expect(() => compareVersions("development", "0.2.0")).toThrow("Not a version: development");
  });
});

describe("isNewerVersion", () => {
  it("is true only when the first version is newer", () => {
    expect(isNewerVersion("0.3.0", "0.2.1")).toBe(true);
    expect(isNewerVersion("0.2.1", "0.3.0")).toBe(false);
    expect(isNewerVersion("0.3.0", "0.3.0")).toBe(false);
  });

  it("is false when either side is not a version, so development never shows an update", () => {
    expect(isNewerVersion("0.3.0", "development")).toBe(false);
    expect(isNewerVersion("development", "0.3.0")).toBe(false);
  });
});
