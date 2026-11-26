import { ACT_KINDS, SERVER_HELD_ACTS } from "@hindsight-os/shared";
import { HOLD_NOW_CHECKS } from "../../src/services/rule-release";

/**
 * Part C5b: the screens say which acts the server holds. That list must be the acts the hold checks read. The checks
 * are typed over every kind of request effect, so a new kind of hold fails the build until it has a check and its acts.
 */
describe("the acts the server holds", () => {
  const read = new Set(Object.values(HOLD_NOW_CHECKS).flatMap((entry) => entry.acts));

  it("names every act that a hold check reads, and no other", () => {
    expect([...read].sort()).toEqual([...SERVER_HELD_ACTS].sort());
  });

  it("reads act kinds only", () => {
    for (const act of read) expect(ACT_KINDS).toContain(act);
  });
});
