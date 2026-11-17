import { SERVER_HELD_ACTS } from "@hindsight-os/shared";
import { ACTS_HOLD_NOW_READS } from "./rule-release";

/** Part C5b: the screens say which acts the server holds. That list must be the acts `createHoldNow` reads again. */
describe("the acts the server holds", () => {
  it("names every act that createHoldNow reads, and no other", () => {
    const read = new Set(Object.values(ACTS_HOLD_NOW_READS).flat());
    expect([...read].sort()).toEqual([...SERVER_HELD_ACTS].sort());
  });
});
