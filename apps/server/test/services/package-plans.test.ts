import { describe, expect, it } from "vitest";
import { resolveTarget } from "../../src/services/package-plans";

describe("target requirements", () => {
  const cpu = { id: "cpu", kind: "remote" as const, platform: "linux", arch: "x64", gpu: false };
  it("rejects a GPU component on a CPU target and accepts the same target for script work", () => {
    expect(() => resolveTarget("render", { gpu: true }, cpu)).toThrow(/gpu/i);
    expect(resolveTarget("script", {}, cpu)).toBe(cpu);
  });
});
