import { describe, expect, it } from "vitest";
import { CAPABILITIES, ROLE_CAPABILITIES, can, capabilitiesFor, isCapability } from "./capabilities";
import { MEMBER_ROLES } from "./roles";

describe("what a person may do", () => {
  /**
   * The whole table, written out, compared exactly.
   *
   * This test is long on purpose and is the point of the module. A role silently gaining a capability is the
   * failure this defends against, and nothing but exact equality catches it — a `toContain` assertion passes
   * happily while `viewer` acquires `secrets:write`.
   */
  it("grants each role exactly these capabilities and no others", () => {
    expect(ROLE_CAPABILITIES.viewer).toEqual(["company:read", "members:read"]);
    expect(ROLE_CAPABILITIES.member).toEqual([
      "company:read", "tasks:write", "cases:write", "skills:write", "projects:write", "goals:write", "members:read",
    ]);
    expect(ROLE_CAPABILITIES.operator).toEqual([
      "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
      "routines:run", "cases:write", "skills:write", "projects:write", "goals:write", "members:read", "company:pause",
    ]);
    expect(ROLE_CAPABILITIES.admin).toEqual([
      "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
      "routines:run", "cases:write", "skills:write", "company:configure", "projects:write", "goals:write",
      "agents:hire", "agents:configure", "agents:charter", "secrets:write", "tools:configure",
      "connections:configure", "budgets:configure", "policies:configure", "plugins:configure", "members:read",
      "members:invite", "members:manage", "grants:manage", "company:pause", "company:export", "company:import",
    ]);
    expect(ROLE_CAPABILITIES.owner).toEqual([...CAPABILITIES]);
  });

  it("covers every role, so a role added to the enum cannot be left with no entry", () => {
    expect(Object.keys(ROLE_CAPABILITIES).sort()).toEqual([...MEMBER_ROLES].sort());
  });

  /**
   * The sharpest scenario in who-may-do-what.md, scenario 4: "the agent-side fences are good and the
   * person-side gate in front of them does not exist. An attacker does not need to defeat the trust model;
   * they can edit it." These are that gate, named.
   */
  it("keeps the fences out of reach of everyone who is not an admin", () => {
    for (const capability of ["agents:configure", "agents:charter", "secrets:write", "tools:configure", "policies:configure", "budgets:configure", "connections:configure", "plugins:configure"] as const) {
      expect(can("viewer", capability), `viewer may ${capability}`).toBe(false);
      expect(can("member", capability), `member may ${capability}`).toBe(false);
      expect(can("operator", capability), `operator may ${capability}`).toBe(false);
      expect(can("admin", capability), `admin may not ${capability}`).toBe(true);
    }
  });

  it("lets an operator run the work without being able to change who may do what", () => {
    expect(can("operator", "decisions:answer")).toBe(true);
    expect(can("operator", "approvals:decide")).toBe(true);
    expect(can("operator", "runs:control")).toBe(true);
    expect(can("operator", "members:manage")).toBe(false);
    expect(can("operator", "grants:manage")).toBe(false);
  });

  it("lets a viewer change nothing, anywhere", () => {
    for (const capability of CAPABILITIES) {
      if (capability === "company:read" || capability === "members:read") continue;
      expect(can("viewer", capability), `viewer may ${capability}`).toBe(false);
    }
  });

  it("reserves destroying or giving away the company to the owner", () => {
    expect(can("owner", "company:delete")).toBe(true);
    expect(can("admin", "company:delete")).toBe(false);
  });

  it("adds a personal grant to a role, and only ever adds", () => {
    expect(can("member", "secrets:write")).toBe(false);
    expect(can("member", "secrets:write", ["secrets:write"])).toBe(true);
    // There is no deny: a grant naming something the role already has changes nothing, and nothing removes.
    expect(capabilitiesFor("viewer", ["company:read"])).toEqual(capabilitiesFor("viewer"));
  });

  /**
   * A capability dropped from the product in a later version leaves grant rows behind. Rejecting them would
   * make every request by a person holding one fail, which is an outage caused by a cleanup.
   */
  it("ignores a grant naming a capability that no longer exists", () => {
    expect(() => capabilitiesFor("member", ["capability:that:was:removed"])).not.toThrow();
    expect(capabilitiesFor("member", ["capability:that:was:removed"])).toEqual(capabilitiesFor("member"));
    expect(isCapability("capability:that:was:removed")).toBe(false);
  });

  it("is frozen, so nothing can widen a role at runtime", () => {
    expect(Object.isFrozen(ROLE_CAPABILITIES)).toBe(true);
    expect(Object.isFrozen(ROLE_CAPABILITIES.viewer)).toBe(true);
    expect(() => (ROLE_CAPABILITIES.viewer as string[]).push("secrets:write")).toThrow();
  });

  it("names no capability twice", () => {
    expect(new Set(CAPABILITIES).size).toBe(CAPABILITIES.length);
    for (const role of MEMBER_ROLES) expect(new Set(ROLE_CAPABILITIES[role]).size, role).toBe(ROLE_CAPABILITIES[role].length);
  });
});
