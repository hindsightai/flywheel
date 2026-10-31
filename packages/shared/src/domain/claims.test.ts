import { CLAIMS, effectiveClaims, PRESET_CLAIMS, withDelegation, canAssignTasks, DELEGATION_CLAIMS } from "./claims";

describe("claims", () => {
  it("names every claim of the inventory namespace exactly once", () => {
    expect([...CLAIMS].sort()).toEqual(
      [
        "api:call", "api:discover", "cases:read", "cases:write", "company:admin",
        "delegation:agents:create", "delegation:tasks:assign", "delegation:tasks:create", "dependencies:write",
        "discovery:agents:read", "discovery:projects:read", "discovery:tasks:read",
        "governance:approvals:comment", "governance:approvals:decide", "governance:approvals:read", "governance:approvals:request",
        "portability:export", "routines:read", "routines:write", "secrets:metadata:read", "secrets:values:read",
        "supervision:act", "supervision:read",
        "tools:read", "tools:request", "tools:use",
        "workspace:control", "workspace:read",
      ].sort(),
    );
  });

  it("gives standard agents discovery, delegation, dependencies, approval request/read/comment, and workspace read; never decide", () => {
    expect(PRESET_CLAIMS.standard).toContain("delegation:agents:create");
    expect(PRESET_CLAIMS.standard).not.toContain("governance:approvals:decide");
    expect(PRESET_CLAIMS.low_trust_review).toEqual([]);
    // P7: a supervisor is a standard agent that may also see the company and act on it.
    expect(PRESET_CLAIMS.supervisor).toEqual([...PRESET_CLAIMS.standard, "supervision:read", "supervision:act"]);
    expect(PRESET_CLAIMS.supervisor).not.toContain("governance:approvals:decide");
  });

  it("adds extras and removes revocations, ignoring unknown strings", () => {
    const claims = effectiveClaims({ preset: "low_trust_review", extraClaims: ["discovery:tasks:read", "nope"], revokedClaims: [] });
    expect(claims).toEqual(["discovery:tasks:read"]);
    const standard = effectiveClaims({ preset: "standard", extraClaims: [], revokedClaims: ["delegation:agents:create"] });
    expect(standard).not.toContain("delegation:agents:create");
    expect(standard).toContain("delegation:tasks:create");
  });
});

describe("the P5a claims", () => {
  it("adds the three tool claims and keeps the two secret claims granted to nobody", () => {
    expect(CLAIMS).toContain("tools:read");
    expect(CLAIMS).toContain("tools:use");
    expect(CLAIMS).toContain("tools:request");
    expect(PRESET_CLAIMS.standard).toEqual(expect.arrayContaining(["tools:read", "tools:use"]));
    expect(PRESET_CLAIMS.standard).not.toContain("tools:request");
    for (const preset of Object.values(PRESET_CLAIMS)) {
      expect(preset).not.toContain("secrets:values:read");
      expect(preset).not.toContain("secrets:metadata:read");
    }
    expect(PRESET_CLAIMS.low_trust_review).toEqual([]);
  });
});

describe("withDelegation", () => {
  it("turns the three delegation claims off and on for a standard agent", () => {
    const off = withDelegation({ preset: "standard", extraClaims: [], revokedClaims: ["tools:use"] }, false);
    expect(canAssignTasks(effectiveClaims({ preset: "standard", ...off }))).toBe(false);
    expect(off.revokedClaims).toEqual(["tools:use", ...DELEGATION_CLAIMS]);
    const on = withDelegation({ preset: "standard", ...off }, true);
    expect(on).toEqual({ extraClaims: [], revokedClaims: ["tools:use"] });
  });

  it("grants the claims as extras to a preset that has none", () => {
    const on = withDelegation({ preset: "low_trust_review", extraClaims: [], revokedClaims: [] }, true);
    expect(canAssignTasks(effectiveClaims({ preset: "low_trust_review", ...on }))).toBe(true);
  });
});
