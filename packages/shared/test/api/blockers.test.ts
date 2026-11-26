import { BLOCKED_KINDS, BLOCKED_REASON_CODES, NEEDS_YOU_CODES, blockedKind, stoppedFor } from "../../src/api/blockers";

describe("what kind of stop this is", () => {
  /**
   * Every code gets a kind, which is what lets a list be scanned instead of read. The assertion is total rather
   * than spot-checked because the failure mode is silent: a code with no kind would simply render as whatever
   * the default is, and `waiting` is exactly the kind an operator is meant to ignore.
   */
  it("gives every code a kind", () => {
    for (const code of BLOCKED_REASON_CODES) expect(BLOCKED_KINDS).toContain(blockedKind(code));
  });

  /**
   * A code the operator owns must never read as `waiting`, which is the kind that means "leave it alone".
   *
   * Two exceptions, and both are deliberate. `retry_exhausted`, `restart_stopped`, `run_incomplete`, `stranded`,
   * `awaiting_reply`, `task_locked` and `admission_lock` are the operator's but have no category of their own —
   * they are neither a decision, nor a stopped agent, nor a budget, nor a setup — so they fall to `waiting` and
   * keep their sentence. Naming a sixth kind for "something else is wrong" would tell an operator nothing.
   */
  it("never files a decision, a stopped agent, a budget or a setup as something to leave alone", () => {
    const leaveAlone = NEEDS_YOU_CODES.filter((code) => blockedKind(code) === "waiting").sort();
    expect(leaveAlone).toEqual(["admission_lock", "awaiting_reply", "run_incomplete", "restart_stopped", "retry_exhausted", "stranded", "supervisor_retried_failed", "task_locked"].sort());
  });

  it("files the codes an operator acts on under the act", () => {
    expect(blockedKind("question_pending")).toBe("needs_decision");
    expect(blockedKind("agent_paused")).toBe("agent_stopped");
    expect(blockedKind("daily_cost_cap")).toBe("budget");
    expect(blockedKind("no_harness")).toBe("setup");
  });

  /** A stall the runtime is handling by itself is the operator's cue to do nothing. */
  it("leaves the runtime's own waits as waiting", () => {
    for (const code of ["coalesced", "deferred", "throttled", "waiting_on_children", "slot_full"] as const) expect(blockedKind(code)).toBe("waiting");
  });
});

describe("how long it has been stopped", () => {
  const since = (ms: number) => new Date(Date.UTC(2026, 9, 21, 12, 0, 0) - ms).toISOString();
  const now = new Date(Date.UTC(2026, 9, 21, 12, 0, 0));

  it("reads in the coarsest unit that is still true", () => {
    expect(stoppedFor(since(9 * 60_000), now)).toEqual({ unit: "m", value: 9 });
    expect(stoppedFor(since(9 * 3_600_000), now)).toEqual({ unit: "h", value: 9 });
    expect(stoppedFor(since(3 * 86_400_000), now)).toEqual({ unit: "d", value: 3 });
  });

  /** The boundaries, because an off-by-one here reads as "59m" for an hour or "24h" for a day. */
  it("turns over at the hour and at the day", () => {
    expect(stoppedFor(since(59 * 60_000), now)).toEqual({ unit: "m", value: 59 });
    expect(stoppedFor(since(60 * 60_000), now)).toEqual({ unit: "h", value: 1 });
    expect(stoppedFor(since(23 * 3_600_000), now)).toEqual({ unit: "h", value: 23 });
    expect(stoppedFor(since(24 * 3_600_000), now)).toEqual({ unit: "d", value: 1 });
  });

  /** A clock that disagrees with the server's is the ordinary case, not an error; it must not read as negative. */
  it("never reads as a negative age when the clocks disagree", () => {
    expect(stoppedFor(since(-5 * 60_000), now)).toEqual({ unit: "m", value: 0 });
  });
});
