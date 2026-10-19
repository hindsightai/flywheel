import { AgentHire, AgentMemory, AgentPatch, OrgChart } from "./agents";

describe("AgentHire", () => {
  it("defaults charter, status, and manager", () => {
    expect(AgentHire.parse({ name: "Writer", title: "Staff writer" })).toEqual({
      name: "Writer",
      title: "Staff writer",
      charter: "",
      status: "active",
      reportsToAgentId: null,
    });
  });

  it("cannot hire straight into retired", () => {
    expect(AgentHire.safeParse({ name: "W", title: "T", status: "retired" }).success).toBe(false);
  });
});

describe("AgentPatch", () => {
  it("requires at least one field, forbids slug, and forbids status retired", () => {
    expect(AgentPatch.safeParse({}).success).toBe(false);
    expect(AgentPatch.safeParse({ slug: "x" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentPatch.parse({ reportsToAgentId: null })).toEqual({ reportsToAgentId: null });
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
