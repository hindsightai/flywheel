import { classifySilence, SILENCE_CRITICAL_MS, SILENCE_SUSPICION_MS, silenceClock } from "../../src/runtime/watchdog";

const at = (s: string) => new Date(s);
describe("silence clock and levels", () => {
  it("prefers lastOutputAt, then processStartedAt, startedAt, createdAt", () => {
    expect(silenceClock({ lastOutputAt: at("2026-10-19T10:05:00Z"), processStartedAt: at("2026-10-19T10:01:00Z"), startedAt: at("2026-10-19T10:00:00Z"), createdAt: at("2026-10-19T09:59:00Z") })).toEqual(at("2026-10-19T10:05:00Z"));
    expect(silenceClock({ lastOutputAt: null, processStartedAt: null, startedAt: null, createdAt: at("2026-10-19T09:59:00Z") })).toEqual(at("2026-10-19T09:59:00Z"));
  });
  it("classifies silence at 5 and 15 minutes, with snooze and dismiss suppression", () => {
    expect(SILENCE_SUSPICION_MS).toBe(5 * 60_000);
    expect(SILENCE_CRITICAL_MS).toBe(15 * 60_000);
    const base = { status: "running" as const, harness: "fake", lastOutputAt: at("2026-10-19T10:00:00Z"), processStartedAt: null, startedAt: null, createdAt: at("2026-10-19T10:00:00Z"), watchdogSnoozedUntil: null, watchdogDismissed: false };
    expect(classifySilence(base, at("2026-10-19T10:04:59Z"))).toBe("ok");
    expect(classifySilence(base, at("2026-10-19T10:05:00Z"))).toBe("suspicious");
    expect(classifySilence(base, at("2026-10-19T10:15:00Z"))).toBe("critical");
    expect(classifySilence({ ...base, watchdogSnoozedUntil: at("2026-10-19T11:00:00Z") }, at("2026-10-19T10:30:00Z"))).toBe("snoozed");
    expect(classifySilence({ ...base, watchdogDismissed: true }, at("2026-10-19T10:30:00Z"))).toBe("not_applicable");
    expect(classifySilence({ ...base, harness: "http" }, at("2026-10-19T10:30:00Z"))).toBe("not_applicable");
    expect(classifySilence({ ...base, status: "completed" }, at("2026-10-19T10:30:00Z"))).toBe("not_applicable");
  });
});
