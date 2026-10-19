import { probeTimedOut } from "./contract";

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
