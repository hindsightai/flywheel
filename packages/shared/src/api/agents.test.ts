import { AgentHire, AgentMemory, AgentPatch, OrgChart } from "./agents";

describe("AgentHire", () => {
  it("defaults the role to general and the status to active, and leaves name, title, charter, and manager for the server to fill from the role", () => {
    expect(AgentHire.parse({})).toEqual({ role: "general", status: "active" });
    expect(AgentHire.parse({ role: "cto", name: "Ada", title: "Head of Engineering", charter: "# Ada", reportsToAgentId: null })).toEqual({
      role: "cto",
      name: "Ada",
      title: "Head of Engineering",
      charter: "# Ada",
      status: "active",
      reportsToAgentId: null,
    });
  });

  it("rejects an unknown role, a blank name, and the statuses retired and draft", () => {
    expect(AgentHire.safeParse({ role: "intern" }).success).toBe(false);
    expect(AgentHire.safeParse({ name: "   " }).success).toBe(false);
    expect(AgentHire.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentHire.safeParse({ status: "draft" }).success).toBe(false);
  });
});

describe("AgentPatch", () => {
  it("requires at least one field, forbids slug and role, and forbids the statuses retired and draft", () => {
    expect(AgentPatch.safeParse({}).success).toBe(false);
    expect(AgentPatch.safeParse({ slug: "x" }).success).toBe(false);
    expect(AgentPatch.safeParse({ role: "cto" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "draft" }).success).toBe(false);
    expect(AgentPatch.parse({ reportsToAgentId: null })).toEqual({ reportsToAgentId: null });
  });
});

describe("AgentPatch.heartbeat", () => {
  it("carries only the fields the patch names, with no defaults filled in (the server merges it over the stored policy)", () => {
    expect(AgentPatch.parse({ heartbeat: { intervalSec: 5 } }).heartbeat).toEqual({ intervalSec: 5 });
    expect(AgentPatch.parse({ heartbeat: { maxDailyRuns: null } }).heartbeat).toEqual({ maxDailyRuns: null });
    expect(AgentPatch.safeParse({ heartbeat: { maxConcurrentRuns: 0 } }).success).toBe(false);
  });
});

describe("OrgChart", () => {
  it("parses nested nodes", () => {
    const node = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", slug: "cmo", name: "CMO", title: "CMO", status: "active" };
    const tree = OrgChart.parse({ roots: [{ ...node, reports: [{ ...node, slug: "lead", reports: [] }] }] });
    expect(tree.roots[0]?.reports[0]?.slug).toBe("lead");
  });
});

describe("AgentMemory", () => {
  it("round-trips the §7 shape", () => {
    const m = AgentMemory.parse({
      bankId: "hos-acme",
      scope: { readTags: ["agent:w", "company"], writeTargets: ["agent:w", "company"], defaultWriteTag: "agent:w" },
      documents: 0,
    });
    expect(m.scope.defaultWriteTag).toBe("agent:w");
  });
});
