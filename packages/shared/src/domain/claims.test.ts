import { CLAIMS, effectiveClaims, PRESET_CLAIMS } from "./claims";

describe("claims", () => {
  it("names every claim of the inventory namespace exactly once", () => {
    expect([...CLAIMS].sort()).toEqual(
      [
        "api:call", "api:discover", "cases:read", "cases:write", "company:admin",
        "delegation:agents:create", "delegation:tasks:assign", "delegation:tasks:create", "dependencies:write",
        "discovery:agents:read", "discovery:goals:read", "discovery:projects:read", "discovery:tasks:read",
        "governance:approvals:comment", "governance:approvals:decide", "governance:approvals:read", "governance:approvals:request",
        "portability:export", "routines:read", "routines:write", "secrets:metadata:read", "secrets:values:read",
        "workspace:control", "workspace:read",
      ].sort(),
    );
  });

  it("gives standard agents discovery, delegation, dependencies, approval request/read/comment, and workspace read; never decide", () => {
    expect(PRESET_CLAIMS.standard).toContain("delegation:agents:create");
    expect(PRESET_CLAIMS.standard).not.toContain("governance:approvals:decide");
    expect(PRESET_CLAIMS.low_trust_review).toEqual([]);
  });

  it("adds extras and removes revocations, ignoring unknown strings", () => {
    const claims = effectiveClaims({ preset: "low_trust_review", extraClaims: ["discovery:tasks:read", "nope"], revokedClaims: [] });
    expect(claims).toEqual(["discovery:tasks:read"]);
    const standard = effectiveClaims({ preset: "standard", extraClaims: [], revokedClaims: ["delegation:agents:create"] });
    expect(standard).not.toContain("delegation:agents:create");
    expect(standard).toContain("delegation:tasks:create");
  });
});
