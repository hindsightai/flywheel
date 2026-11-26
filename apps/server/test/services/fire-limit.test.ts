import { describe, expect, it } from "vitest";
import { createFireLimiter } from "../../src/services/fire-limit";

describe("the public fire limit", () => {
  it("allows up to the limit in a window and refuses the rest", () => {
    const clock = 0;
    const limiter = createFireLimiter({ limit: 3, windowMs: 60_000, now: () => clock });
    expect([limiter.take("a"), limiter.take("a"), limiter.take("a")]).toEqual([true, true, true]);
    expect(limiter.take("a")).toBe(false);
  });

  it("counts each address separately", () => {
    const clock = 0;
    const limiter = createFireLimiter({ limit: 1, windowMs: 60_000, now: () => clock });
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("b")).toBe(true);
    expect(limiter.take("a")).toBe(false);
  });

  it("opens again when the window has passed", () => {
    let clock = 0;
    const limiter = createFireLimiter({ limit: 1, windowMs: 60_000, now: () => clock });
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    clock += 60_000;
    expect(limiter.take("a")).toBe(true);
  });

  /** A refused flood must not reset the window, or a caller over the limit holds it open for ever. */
  it("keeps counting while it refuses", () => {
    let clock = 0;
    const limiter = createFireLimiter({ limit: 1, windowMs: 60_000, now: () => clock });
    limiter.take("a");
    for (let i = 0; i < 10; i += 1) expect(limiter.take("a")).toBe(false);
    clock += 59_999;
    expect(limiter.take("a")).toBe(false);
    clock += 1;
    expect(limiter.take("a")).toBe(true);
  });

  it("forgets an address once its window is over, so the map cannot grow for ever", () => {
    let clock = 0;
    const limiter = createFireLimiter({ limit: 1, windowMs: 60_000, now: () => clock });
    limiter.take("a");
    clock += 60_000;
    limiter.prune();
    // Pruned, so this is a fresh window rather than a continuation of the old one.
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
  });
});
