import type { Case, Pipeline, PipelineStage, PipelineTransition } from "@hindsight-os/shared";
import { ids } from "@/test/fixtures";

export const caseId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f01";
export const stageIds = {
  triage: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f11",
  working: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f12",
  done: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f13",
};
export const pipelineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f21";

export const stage = (key: "triage" | "working" | "done", overrides: Partial<PipelineStage> = {}): PipelineStage => ({
  id: stageIds[key],
  key,
  name: key === "triage" ? "Triage" : key === "working" ? "Working" : "Done",
  description: "",
  position: key === "triage" ? 0 : key === "working" ? 1 : 2,
  ownerAgentId: null,
  ownerAgentName: null,
  automation: { kind: "none" },
  isTerminal: key === "done",
  slaMinutes: null,
  openCount: 0,
  ...overrides,
});

const inOrder: PipelineTransition[] = [
  { fromStageId: stageIds.triage, toStageId: stageIds.working, requiresApproval: false },
  { fromStageId: stageIds.working, toStageId: stageIds.done, requiresApproval: false },
];

export const pipeline = (overrides: Partial<Pipeline> = {}): Pipeline => ({
  id: pipelineId,
  key: "support",
  name: "Support",
  description: "",
  enabled: true,
  intakeForm: [],
  stages: [stage("triage"), stage("working"), stage("done")],
  transitions: inOrder,
  openCaseCount: 1,
  createdBy: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

export const caseRow = (overrides: Partial<Case> = {}): Case => ({
  id: caseId,
  identifier: "SUPPORT-1",
  title: "The printer is on fire",
  description: "It is quite on fire.",
  fields: {},
  status: "open",
  priority: 0,
  pipelineId,
  pipelineKey: "support",
  stageId: stageIds.triage,
  stageName: "Triage",
  claimedByAgentId: null,
  claimedByAgentName: null,
  claimedAt: null,
  parentCaseId: null,
  businessFunctionId: null,
  deliverableTypeId: null,
  asks: null,
  waitingOn: null,
  waitingSince: null,
  enteredStageAt: "2026-10-22T00:00:00.000Z",
  resolvedAt: null,
  resolution: null,
  labels: [],
  blockers: [],
  tasks: [],
  nextStages: [{ stageId: stageIds.working, stageName: "Working", requiresApproval: false }],
  childCount: 0,
  createdBy: { kind: "user", id: ids.operator },
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});
