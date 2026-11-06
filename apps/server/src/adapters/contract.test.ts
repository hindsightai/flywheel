import { CODING_HARNESS_KINDS } from "@hindsight-os/shared";
import { probeTimedOut } from "./contract";
import { createAdapterRegistry } from "./registry";

describe("detection detail", () => {
  /**
   * Both local CLIs report a sign-in probe that ran out of time with this one helper, and both of their answers are
   * read in two places: the onboarding wizard, where there is no agent yet, and an agent's own page. So the sentence
   * carries only what detection knows, and `detailCode` is what lets each reader add the step that is true for it.
   */
  it("says what is unknown and points nowhere, leaving the next step to whoever reads it", () => {
    expect(probeTimedOut(15_000)).toEqual({ detail: "Installed, but the sign-in check did not answer within 15 s.", detailCode: "probe_timeout" });
    expect(probeTimedOut(15_000).detail).not.toMatch(/agent|page/i);
  });
});

describe("coding harnesses", () => {
  const modules = createAdapterRegistry({ includeFake: true, detect: false }).list();

  it("lists every real module that can code, and only those", () => {
    const coding = modules.filter((m) => m.coding && m.kind !== "fake").map((m) => m.kind);
    expect([...coding].sort()).toEqual([...CODING_HARNESS_KINDS].sort());
  });

  it("has a coding module for every kind in the list", () => {
    for (const kind of CODING_HARNESS_KINDS) expect(modules.find((m) => m.kind === kind)?.coding).toBe(true);
  });

  it("keeps the fake harness out of the list, because it is a test harness", () => {
    expect(CODING_HARNESS_KINDS).not.toContain("fake");
  });
});
