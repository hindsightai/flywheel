import { buildOrgChart } from "./agents";
import type { AgentRow } from "../repos/agents";

function row(id: string, reportsToAgentId: string | null): AgentRow {
  const now = new Date();
  return {
    id,
    companyId: "c",
    slug: id,
    name: id,
    title: "T",
    charter: "",
    status: "active",
    reportsToAgentId,
    harness: null,
    avatarSeed: id,
    createdAt: now,
    updatedAt: now,
  };
}

describe("buildOrgChart", () => {
  it("nests reports under managers and makes an agent with a missing manager a root", () => {
    const roots = buildOrgChart([row("a", null), row("b", "a"), row("c", "a"), row("d", "missing")]);
    expect(roots.map((r) => r.id)).toEqual(["a", "d"]);
    expect(roots[0]?.reports.map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("keeps members of a reporting loop in the chart instead of dropping them", () => {
    const roots = buildOrgChart([row("a", "b"), row("b", "a"), row("c", null), row("d", "a")]);
    expect(roots.map((r) => r.id)).toEqual(["c", "a"]);
    const a = roots[1];
    expect(a?.reports.map((r) => r.id)).toEqual(["b", "d"]);
    expect(a?.reports[0]?.reports).toEqual([]);
  });
});
