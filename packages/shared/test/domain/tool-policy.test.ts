import { classifyRisk, decideToolAccess, stableStringify, toolClassOf, type ToolAccessSnapshot } from "../../src/domain/tool-policy";

const entry = (over: Partial<ToolAccessSnapshot["entry"]> = {}): ToolAccessSnapshot["entry"] => ({
  id: "e1", connectionId: "c1", applicationKey: "notion", toolName: "search_pages", riskLevel: "read", versionHash: "v1", status: "active", ...over,
});

const snapshot = (over: Partial<ToolAccessSnapshot> = {}): ToolAccessSnapshot => ({
  entry: entry(),
  agent: { id: "a1", preset: "standard", boundary: null },
  policies: [],
  profiles: [],
  counters: {},
  now: new Date("2026-10-20T12:00:00.000Z"),
  ...over,
});

describe("decideToolAccess", () => {
  it("denies by default: no policy, no profile, nothing permits the call", () => {
    expect(decideToolAccess(snapshot())).toEqual({ decision: "deny", reason: "no_profile", policyIds: [], profileIds: [] });
  });

  it("allows what an effective profile includes, and an exclude always beats an include", () => {
    const included = { id: "p1", defaultAction: "deny" as const, entries: [{ effect: "include" as const, selector: { toolName: "search_pages" } }] };
    expect(decideToolAccess(snapshot({ profiles: [included] }))).toMatchObject({ decision: "allow", reason: "profile" });
    const alsoExcluded = { ...included, entries: [...included.entries, { effect: "exclude" as const, selector: { riskLevel: "read" as const } }] };
    expect(decideToolAccess(snapshot({ profiles: [alsoExcluded] }))).toMatchObject({ decision: "deny", reason: "no_profile" });
  });

  it("a profile whose default is allow permits what it does not exclude", () => {
    const open = { id: "p1", defaultAction: "allow" as const, entries: [] };
    expect(decideToolAccess(snapshot({ profiles: [open] }))).toMatchObject({ decision: "allow", reason: "profile", profileIds: ["p1"] });
  });

  it("walks policies in priority order and a block wins over a later allow", () => {
    const policies = [
      { id: "allow1", type: "allow" as const, priority: 200, enabled: true, selector: { connectionId: "c1" }, config: {} },
      { id: "block1", type: "block" as const, priority: 100, enabled: true, selector: { toolName: "search_pages" }, config: {} },
    ];
    expect(decideToolAccess(snapshot({ policies }))).toEqual({ decision: "deny", reason: "policy_block", policyIds: ["block1"], profileIds: [] });
  });

  it("a disabled policy and a policy whose selector misses are both skipped", () => {
    const policies = [
      { id: "off", type: "block" as const, priority: 1, enabled: false, selector: { toolName: "search_pages" }, config: {} },
      { id: "elsewhere", type: "block" as const, priority: 2, enabled: true, selector: { toolName: "create_page" }, config: {} },
      { id: "yes", type: "allow" as const, priority: 3, enabled: true, selector: { applicationKey: "notion" }, config: {} },
    ];
    expect(decideToolAccess(snapshot({ policies }))).toMatchObject({ decision: "allow", reason: "policy_allow", policyIds: ["yes"] });
  });

  it("require_approval answers before a later allow, and a spent rate limit answers before both", () => {
    const ask = { id: "ask", type: "require_approval" as const, priority: 50, enabled: true, selector: { connectionId: "c1" }, config: {} };
    const allow = { id: "allow", type: "allow" as const, priority: 60, enabled: true, selector: { connectionId: "c1" }, config: {} };
    expect(decideToolAccess(snapshot({ policies: [ask, allow] }))).toMatchObject({ decision: "require_approval", reason: "policy_approval", policyIds: ["ask"] });
    const limit = { id: "limit", type: "rate_limit" as const, priority: 10, enabled: true, selector: { connectionId: "c1" }, config: { limit: 5, windowKind: "hour" as const, scope: "agent" as const } };
    expect(decideToolAccess(snapshot({ policies: [limit, ask, allow], counters: { "limit:agent:a1": 5 } }))).toMatchObject({ decision: "rate_limited", reason: "rate_limited", policyIds: ["limit"] });
    // Room left in the window: the rate-limit policy continues to the next one instead of deciding.
    expect(decideToolAccess(snapshot({ policies: [limit, ask, allow], counters: { "limit:agent:a1": 4 } }))).toMatchObject({ decision: "require_approval" });
  });

  it("a trust rule allows, unless the tool changed since the rule was made or an explicit block also matched", () => {
    const rule = { id: "r1", type: "trust_rule" as const, priority: 20, enabled: true, selector: { toolName: "search_pages", agentId: "a1" }, config: { versionHash: "v1" } };
    expect(decideToolAccess(snapshot({ policies: [rule] }))).toMatchObject({ decision: "allow", reason: "trust_rule", policyIds: ["r1"] });
    expect(decideToolAccess(snapshot({ policies: [rule], entry: entry({ versionHash: "v2" }) }))).toMatchObject({ decision: "require_approval", reason: "tool_changed" });
    const block = { id: "b1", type: "block" as const, priority: 90, enabled: true, selector: { connectionId: "c1" }, config: {} };
    expect(decideToolAccess(snapshot({ policies: [rule, block] }))).toMatchObject({ decision: "deny", reason: "policy_block", policyIds: ["b1"] });
  });

  it("a quarantined or removed catalog entry is denied before any policy is read", () => {
    expect(decideToolAccess(snapshot({ entry: entry({ status: "quarantined" }) }))).toEqual({ decision: "deny", reason: "tool_quarantined", policyIds: [], profileIds: [] });
    expect(decideToolAccess(snapshot({ entry: entry({ status: "removed" }) }))).toMatchObject({ decision: "deny", reason: "tool_quarantined" });
  });

  it("a reviewed agent is fenced by allowedToolClasses before anything else can allow it", () => {
    const open = { id: "p1", defaultAction: "allow" as const, entries: [] };
    const reviewed = { id: "a1", preset: "low_trust_review" as const, boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } };
    expect(decideToolAccess(snapshot({ profiles: [open], agent: reviewed }))).toEqual({ decision: "deny", reason: "tool_class_not_allowed", policyIds: [], profileIds: [] });
    // Even a class it is allowed is only reachable when the entry maps to that class.
    const allowsGit = { ...reviewed, boundary: { ...reviewed.boundary, allowedToolClasses: ["git.read" as const] } };
    expect(decideToolAccess(snapshot({ profiles: [open], agent: allowsGit }))).toMatchObject({ decision: "deny", reason: "tool_class_not_allowed" });
    const gitEntry = entry({ applicationKey: "git", toolName: "git_log", riskLevel: "read" });
    expect(decideToolAccess(snapshot({ profiles: [open], agent: allowsGit, entry: gitEntry }))).toMatchObject({ decision: "allow" });
  });
});

describe("toolClassOf", () => {
  it("derives the three known classes from the application and the effect, and nothing else", () => {
    expect(toolClassOf({ applicationKey: "git", riskLevel: "read" })).toBe("git.read");
    expect(toolClassOf({ applicationKey: "git", riskLevel: "write" })).toBeNull();
    expect(toolClassOf({ applicationKey: "github", riskLevel: "read" })).toBe("github.pr.read");
    expect(toolClassOf({ applicationKey: "tests", riskLevel: "write" })).toBe("tests.local");
    expect(toolClassOf({ applicationKey: "notion", riskLevel: "read" })).toBeNull();
  });
});

describe("stableStringify", () => {
  it("is the one canonicalisation: key order at every depth does not change it, a changed value does", () => {
    expect(stableStringify({ b: 2, a: [1, { y: 1, x: 2 }] })).toBe(stableStringify({ a: [1, { x: 2, y: 1 }], b: 2 }));
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: 2 }));
    expect(stableStringify({})).toBe("{}");
    expect(stableStringify(null)).toBe("null");
  });
});

describe("classifyRisk", () => {
  it("takes the server's own annotation over the verb in the name, in both directions", () => {
    expect(classifyRisk({ name: "delete_page", annotations: { readOnlyHint: true } })).toBe("read");
    expect(classifyRisk({ name: "search_pages", annotations: { destructiveHint: true } })).toBe("destructive");
    // `readOnlyHint: false` claims nothing about the effect, so the name still decides.
    expect(classifyRisk({ name: "create_page", annotations: { readOnlyHint: false } })).toBe("write");
  });

  it("falls back to the verb, and an unknown verb is a read", () => {
    expect(classifyRisk({ name: "purge_everything" })).toBe("destructive");
    expect(classifyRisk({ name: "update_page" })).toBe("write");
    expect(classifyRisk({ name: "send-email" })).toBe("write");
    expect(classifyRisk({ name: "notion_search" })).toBe("read");
    expect(classifyRisk({ name: "deletion_policy" })).toBe("read");
  });
});
