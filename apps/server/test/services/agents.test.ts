import { DEFAULT_AGENT_PERMISSIONS, DEFAULT_HEARTBEAT_POLICY } from "@hindsight-os/shared";
import { buildOrgChart, uniqueAgentName } from "../../src/services/agents";
import type { AgentRow } from "../../src/repos/agents";

function row(id: string, reportsToAgentId: string | null): AgentRow {
  const now = new Date();
  return {
    id,
    companyId: "c",
    slug: id,
    name: id,
    role: "general" as const,
    title: "T",
    charter: "",
    status: "active",
    reportsToAgentId,
    hiredByAgentId: null,
    harness: null,
    environmentId: null,
    permissions: { ...DEFAULT_AGENT_PERMISSIONS },
    heartbeat: { ...DEFAULT_HEARTBEAT_POLICY },
    pausedAt: null,
    pauseReason: null,
    lastError: null,
    blockedReasonCode: null,
    blockedReasonParams: null,
    blockedSince: null,
    lastRunAt: null,
    lastCheckInAt: null,
    hiredForProjectId: null,
    teamId: null,
    businessFunctionId: null,
    solutionRoleKey: null,
    reasonHypothesisId: null,
    reasonGoalId: null,
    reasonExperimentId: null,
    avatarSeed: id,
    lessonsTriedAt: null,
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

describe("uniqueAgentName", () => {
  it("keeps a free name, numbers a taken one from 2, skips numbers that are taken too, and leaves an unslugifiable name for the caller to reject", () => {
    expect(uniqueAgentName("CEO", new Set(), new Set())).toEqual({ name: "CEO", slug: "ceo" });
    expect(uniqueAgentName("CEO", new Set(["ceo"]), new Set(["ceo"]))).toEqual({ name: "CEO 2", slug: "ceo-2" });
    expect(uniqueAgentName(" Wren Ito ", new Set(["wren-ito", "wren-ito-2"]), new Set(["wren-ito", "wren-ito-2"]))).toEqual({ name: "Wren Ito 3", slug: "wren-ito-3" });
    expect(uniqueAgentName("!!!", new Set(), new Set())).toEqual({ name: "!!!", slug: "" });
  });

  it("gives a name back when only retired agents held it, and numbers the slug past theirs", () => {
    const retired = new Set(["editor", "editor-2", "editor-3", "editor-4", "editor-5"]);
    expect(uniqueAgentName("Editor", new Set(), retired)).toEqual({ name: "Editor", slug: "editor-6" });
    expect(uniqueAgentName("Editor", new Set(["editor"]), new Set(["editor", "editor-2"]))).toEqual({ name: "Editor 2", slug: "editor-3" });
  });
});
