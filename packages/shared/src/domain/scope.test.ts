import { deriveAgentScope, type OrgAgentRef } from "./scope";

const a = (id: string, slug: string, reportsToAgentId: string | null, status: OrgAgentRef["status"] = "active"): OrgAgentRef => ({
  id,
  slug,
  reportsToAgentId,
  status,
});

// cmo ← content-lead ← writer-1, writer-2; solo reports to nobody and has no reports.
const org: OrgAgentRef[] = [
  a("cmo", "cmo", null),
  a("lead", "content-lead", "cmo"),
  a("w1", "writer-1", "lead"),
  a("w2", "writer-2", "lead"),
  a("solo", "solo", null),
];

describe("deriveAgentScope", () => {
  it("gives a leaf its own tag, one team tag per ancestor (nearest first), and company", () => {
    expect(deriveAgentScope("w1", org)).toEqual({
      readTags: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
      writeTargets: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
      defaultWriteTag: "agent:writer-1",
    });
  });

  it("adds team:<own-slug> only when the agent has direct reports", () => {
    expect(deriveAgentScope("lead", org).readTags).toEqual(["agent:content-lead", "team:content-lead", "team:cmo", "company"]);
    expect(deriveAgentScope("cmo", org).readTags).toEqual(["agent:cmo", "team:cmo", "company"]);
    expect(deriveAgentScope("solo", org).readTags).toEqual(["agent:solo", "company"]);
  });

  it("ignores retired reports when deciding whether the agent leads a team", () => {
    const withRetired = [...org, a("r", "retired-one", "solo", "retired")];
    expect(deriveAgentScope("solo", withRetired).readTags).toEqual(["agent:solo", "company"]);
  });

  it("stops on a cycle instead of looping", () => {
    const cyclic = [a("x", "x", "y"), a("y", "y", "x")];
    expect(deriveAgentScope("x", cyclic).readTags).toEqual(["agent:x", "team:x", "team:y", "company"]);
  });

  it("throws for an agent that is not in the chart", () => {
    expect(() => deriveAgentScope("nope", org)).toThrow(/not in the org chart/);
  });
});
