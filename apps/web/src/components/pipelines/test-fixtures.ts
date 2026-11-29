import type { ChangeReason, Pipeline, PipelineStage, PipelineTransition, StageDefinition, StageHistory, StageHistoryItem } from "@hindsight-os/shared";

/** A function's stages: Triage, Working and Done, with an edge from each to the next. */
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
  isTerminal: key === "done",
  slaMinutes: null,
  skillId: null,
  openCount: 0,
  ...overrides,
});

const inOrder: PipelineTransition[] = [
  { fromStageId: stageIds.triage, toStageId: stageIds.working },
  { fromStageId: stageIds.working, toStageId: stageIds.done },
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
  openTaskCount: 1,
  createdBy: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

type SkillVersionItem = Extract<StageHistoryItem, { kind: "skill_version" }>;
type StageChangeItem = Extract<StageHistoryItem, { kind: "stage_change" }>;
type RuleItem = Extract<StageHistoryItem, { kind: "rule" }>;

export const stageSkillId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f31";
const editorId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f41";

/** The note of a person that opened a task for the team lead. */
export const noteReason = (overrides: Partial<ChangeReason> = {}): ChangeReason => ({
  taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f51",
  identifier: "ACME-7",
  kind: "note",
  text: "Put the full link to the preview at the top.",
  personName: null,
  at: "2026-11-23T09:00:00.000Z",
  noteSourceId: "comment:1",
  writtenOn: { identifier: "ACME-3", title: "LongMemEval explained" },
  rule: null,
  ...overrides,
});

/** Version 2 of the skill of the stage, written by the agent Editor. */
export const skillVersionItem = (overrides: Partial<SkillVersionItem> = {}): SkillVersionItem => ({
  kind: "skill_version",
  at: "2026-11-23T10:00:00.000Z",
  skill: { id: stageSkillId, slug: "sorting-a-request", name: "sorting-a-request" },
  versionNumber: 2,
  versionBefore: 1,
  writer: { kind: "agent", id: editorId, name: "Editor" },
  reasonText: null,
  parts: { added: 0, changed: 2, removed: 0, partsBefore: 6 },
  reason: null,
  ...overrides,
});

/** A change of the description of the stage, made by the agent Editor. */
export const stageChangeItem = (overrides: Partial<StageChangeItem> = {}): StageChangeItem => ({
  kind: "stage_change",
  at: "2026-11-20T10:00:00.000Z",
  field: "description",
  earlier: "A sorted request.",
  now: "A sorted request with its priority.",
  writer: { kind: "agent", id: editorId, name: "Editor" },
  reason: null,
  ...overrides,
});

/** A rule of the stage that a person made. */
export const ruleItem = (overrides: Partial<RuleItem> = {}): RuleItem => ({
  kind: "rule",
  at: "2026-11-21T10:00:00.000Z",
  event: "made",
  ruleId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f61",
  text: "Put the full link to the preview at the top.",
  writer: { kind: "person", id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f62", name: "Dana" },
  reason: null,
  ...overrides,
});

/** The stage Triage in full, with the skill `sorting-a-request` at version 2. */
export const stageInFull = (overrides: Partial<StageDefinition> = {}): StageDefinition => ({
  key: "triage",
  name: "Triage",
  position: 0,
  isLast: false,
  typeKeys: [],
  owner: null,
  description: "",
  skill: { slug: "sorting-a-request", name: "sorting-a-request", description: "Open this when your task is the Triage stage.", version: 2 },
  nextStageKeys: ["working"],
  goesBackTo: null,
  rules: [],
  ...overrides,
});

export const stageHistory = (overrides: Partial<StageHistory> = {}): StageHistory => ({
  businessFunctionId: null,
  stage: stageInFull(),
  skillText: "---\nname: sorting-a-request\ndescription: Open this when your task is the Triage stage.\n---\n\n# Sort the request\n\nRead the request first.\n",
  items: [skillVersionItem(), skillVersionItem({ at: "2026-11-11T10:00:00.000Z", versionNumber: 1, versionBefore: null, writer: { kind: "product", id: null, name: null }, parts: { added: 0, changed: 0, removed: 0, partsBefore: 0 } })],
  nextBefore: null,
  ...overrides,
});
