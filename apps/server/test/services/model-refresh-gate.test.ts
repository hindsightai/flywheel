import { createRefreshGate } from "../../src/services/model-refresh-gate";

/** Memory that learns, Task L3: a burst of comments makes at most one refresh now and one at the end of the gap. */
describe("the model refresh gate", () => {
  function aGate() {
    let clock = 0;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const runs: string[] = [];
    const gate = createRefreshGate<string>({
      gapMs: 600_000,
      now: () => clock,
      schedule: (fn, ms) => timers.push({ at: clock + ms, fn }),
      run: async (args) => {
        runs.push(args);
      },
    });
    const advance = (ms: number) => {
      clock += ms;
      for (const timer of timers.splice(0).filter((t) => t.at <= clock)) timer.fn();
    };
    return { gate, runs, timers, advance };
  }

  it("runs the first request at once, and one more at the end of the gap with the newest arguments", async () => {
    const { gate, runs, timers, advance } = aGate();
    await gate.request("team-a", "first");
    for (const comment of ["second", "third", "fourth"]) await gate.request("team-a", comment);
    expect(runs).toEqual(["first"]);
    expect(timers).toHaveLength(1);
    advance(600_000);
    expect(runs).toEqual(["first", "fourth"]);
  });

  it("gates each key apart", async () => {
    const { gate, runs } = aGate();
    await gate.request("team-a", "a");
    await gate.request("team-b", "b");
    expect(runs).toEqual(["a", "b"]);
  });

  it("runs at once again after a quiet gap", async () => {
    const { gate, runs, timers, advance } = aGate();
    await gate.request("team-a", "first");
    advance(600_000);
    await gate.request("team-a", "later");
    expect(runs).toEqual(["first", "later"]);
    expect(timers).toHaveLength(0);
  });
});
