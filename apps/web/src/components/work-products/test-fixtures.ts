import type { WorkProductDetail, WorkProductListItem, WorkProductStage, WorkProductTask } from "@hindsight-os/shared";
import { pipeline, stageIds } from "@/components/pipelines/test-fixtures";
import { functionIds, typeIds } from "@/components/teams/test-fixtures";
import { ids } from "@test/fixtures";

/** Work products of the video function's short-video type. The type moves through Triage, Working and Done. */
export const workProductIds = {
  first: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01",
  second: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02",
  third: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03",
};

const at = "2026-10-28T09:00:00.000Z";

const stageRef = (key: "triage" | "working" | "done") => {
  const stage = pipeline().stages.find((candidate) => candidate.key === key)!;
  return { id: stage.id, key: stage.key, name: stage.name, position: stage.position, isTerminal: stage.isTerminal };
};

export const publishedOutcome = (date: string): NonNullable<WorkProductListItem["outcome"]> => ({
  status: "published", open: false, publicationExpected: true, revisionId: ids.task2, handedOverAt: date, scheduledFor: null, completedAt: date,
  confirmedAt: date, confirmedBy: null, externalReference: null, canConfirmPublication: false,
});

export const workProductItem = (overrides: Partial<WorkProductListItem> = {}): WorkProductListItem => ({
  id: workProductIds.first,
  companyId: ids.company,
  title: "Ford Model T in 60 seconds",
  fields: {},
  function: { id: functionIds.shorts, name: "Example channel", slug: "example-channel" },
  type: { id: typeIds.shortVideo, key: "short-video", label: "Short video", isDeliverable: true, deliverableMedia: null },
  stage: stageRef("working"),
  enteredStageAt: at,
  sentOutAt: null,
  closedAt: null,
  stopReason: null,
  source: "agent",
  createdAt: at,
  updatedAt: at,
  tasks: { done: 1, total: 2, open: 1 },
  workingNow: null,
  flags: { waitingOnYou: false, blocked: false, blockedReason: null },
  latestFacts: [],
  preview: null,
  ...overrides,
});

export const inStage = (key: "triage" | "working" | "done") => stageRef(key);

export const workStages = (): WorkProductStage[] =>
  pipeline().stages.map((stage) => ({ id: stage.id, key: stage.key, name: stage.name, position: stage.position, isTerminal: stage.isTerminal, ownerAgentId: stage.ownerAgentId, ownerAgentName: stage.ownerAgentName, description: stage.description, skillSlug: null }));

export const workTask = (overrides: Partial<WorkProductTask> = {}): WorkProductTask => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b01",
  identifier: "MEDA-401",
  title: "Pick the car",
  status: "done",
  assignee: { kind: "agent", id: ids.cmo, name: "Maya Chen" },
  stageId: stageIds.triage,
  createdAt: at,
  completedAt: at,
  waitsOnPerson: false,
  blockedReason: null,
  ...overrides,
});

export const workProductDetail = (overrides: Partial<WorkProductDetail> = {}): WorkProductDetail => {
  const { tasks: _counts, ...item } = workProductItem();
  return {
    ...item,
    stages: workStages(),
    stageVisits: [
      { stageId: stageIds.triage, stageName: "Triage", enteredAt: at },
      { stageId: stageIds.working, stageName: "Working", enteredAt: "2026-10-28T10:00:00.000Z" },
    ],
    transitions: pipeline().transitions.map((edge) => ({ fromStageId: edge.fromStageId, toStageId: edge.toStageId })),
    tasks: {
      done: 1,
      total: 2,
      open: 1,
      items: [workTask(), workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", identifier: "MEDA-402", title: "Write the script", status: "in_progress", stageId: stageIds.working, completedAt: null, createdAt: "2026-10-28T10:00:00.000Z" })],
    },
    activity: [
      { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c02", kind: "moved", fromStage: { id: stageIds.triage, name: "Triage" }, toStage: { id: stageIds.working, name: "Working" }, actor: { kind: "agent", id: ids.cmo, name: "Maya Chen" }, task: null, note: null, createdAt: "2026-10-28T10:00:00.000Z" },
      { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c01", kind: "created", fromStage: null, toStage: { id: stageIds.triage, name: "Triage" }, actor: { kind: "agent", id: ids.cmo, name: "Maya Chen" }, task: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b00", identifier: "MEDA-400" }, note: null, createdAt: at },
    ],
    artifacts: [],
    facts: [],
    deliverable: null,
    approved: null,
    ...overrides,
  };
};
