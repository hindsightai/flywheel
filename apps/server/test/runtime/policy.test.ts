import { DEFAULT_HEARTBEAT_POLICY } from "@hindsight-os/shared";
import { nextCheckIn, parseHeartbeatPolicy, utcDayWindow } from "../../src/runtime/policy";

describe("heartbeat policy", () => {
  it("parses stored json leniently and fills defaults", () => {
    expect(parseHeartbeatPolicy(null)).toEqual(DEFAULT_HEARTBEAT_POLICY);
    expect(parseHeartbeatPolicy({ intervalSec: 900, maxDailyRuns: 20 })).toMatchObject({ intervalSec: 900, maxDailyRuns: 20, enabled: true });
    expect(parseHeartbeatPolicy({ intervalSec: -5 })).toEqual(DEFAULT_HEARTBEAT_POLICY);
  });
  it("derives the next check-in from the last one, or from createdAt for a never-checked agent", () => {
    const policy = { ...DEFAULT_HEARTBEAT_POLICY, intervalSec: 600 };
    expect(nextCheckIn(policy, new Date("2026-10-19T10:00:00Z"), new Date("2026-10-19T09:00:00Z"))).toBe("2026-10-19T10:10:00.000Z");
    expect(nextCheckIn(policy, null, new Date("2026-10-19T09:00:00Z"))).toBe("2026-10-19T09:10:00.000Z");
    expect(nextCheckIn({ ...policy, intervalSec: 0 }, null, new Date())).toBeNull();
    expect(nextCheckIn({ ...policy, enabled: false }, null, new Date())).toBeNull();
  });
  it("uses the UTC day for caps", () => {
    expect(utcDayWindow(new Date("2026-10-19T23:30:00Z"))).toEqual({ start: new Date("2026-10-19T00:00:00Z"), end: new Date("2026-10-20T00:00:00Z") });
  });
});
