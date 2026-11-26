import { describe, expect, it } from "vitest";
import { CAPABILITIES, ROLE_CAPABILITIES, can, capabilitiesFor, isCapability } from "../../src/domain/capabilities";
import { MEMBER_ROLES } from "../../src/domain/roles";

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
      "company:read", "tasks:write", "skills:write", "projects:write", "members:read",
    ]);
    expect(ROLE_CAPABILITIES.operator).toEqual([
      "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
      "routines:run", "skills:write", "projects:write", "members:read", "company:pause",
    ]);
    expect(ROLE_CAPABILITIES.admin).toEqual([
      "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
      "routines:run", "skills:write", "company:configure", "projects:write",
      "agents:hire", "agents:configure", "agents:charter", "secrets:write", "tools:configure",
      "connections:configure", "budgets:configure", "policies:configure", "plugins:configure", "members:read",
      "company:pause", "company:export", "company:import",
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
    expect(can("operator", "agents:configure")).toBe(false);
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

  it("knows no capability by a name the list does not hold", () => {
    expect(isCapability("capability:that:was:removed")).toBe(false);
    expect(capabilitiesFor("member")).toEqual(new Set(ROLE_CAPABILITIES.member));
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
