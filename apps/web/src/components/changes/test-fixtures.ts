import type { ReasonChanges, TeamChange } from "@hindsight-os/shared";
import { noteReason, pipelineId, stageIds, stageSkillId } from "@/components/pipelines/test-fixtures";
import { functionIds } from "@/components/teams/test-fixtures";

type Change<K extends TeamChange["kind"]> = Extract<TeamChange, { kind: K }>;

export const leadTaskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f51";
const editorId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f41";

/** The lead's task of a reason, done, with the closing words of the agent Editor. */
export const leadTask = (overrides: Partial<NonNullable<ReasonChanges["leadTask"]>> = {}): NonNullable<ReasonChanges["leadTask"]> => ({
  id: leadTaskId,
  identifier: "ACME-7",
  title: "Decide what this note changes",
  status: "done",
  resolution: "The skill of the stage Triage says it now.",
  businessFunctionId: functionIds.shorts,
  assignee: { id: editorId, name: "Editor" },
  ...overrides,
});

/** What the team did for a note of the reader that went to the lead. The lead closed the task and changed nothing. */
export const reasonChanges = (overrides: Partial<ReasonChanges> = {}): ReasonChanges => ({
  reason: noteReason(),
  sorting: { answer: "general", confidence: 0.93 },
  stayedOnItsTask: false,
  leadTask: leadTask(),
  changes: [],
  ...overrides,
});

/** Version 2 of the skill of the stage Triage. */
export const skillVersionChange = (overrides: Partial<Change<"skill_version">> = {}): Change<"skill_version"> => ({
  kind: "skill_version",
  at: "2026-11-23T10:00:00.000Z",
  skill: { id: stageSkillId, slug: "sorting-a-request", name: "sorting-a-request" },
  versionNumber: 2,
  versionBefore: 1,
  writer: { kind: "agent", id: editorId, name: "Editor" },
  reasonText: null,
  parts: { added: 0, changed: 2, removed: 0, partsBefore: 6 },
  stages: [{ id: stageIds.triage, pipelineId, key: "triage", name: "Triage", businessFunction: { id: functionIds.shorts, name: "Support" } }],
  ...overrides,
});

export const stageChange = (overrides: Partial<Change<"stage_change">> = {}): Change<"stage_change"> => ({
  kind: "stage_change",
  at: "2026-11-23T10:01:00.000Z",
  stage: { id: stageIds.working, pipelineId, key: "working", name: "Working" },
  field: "description",
  earlier: "A sorted request.",
  now: "A sorted request with its priority.",
  writer: { kind: "agent", id: editorId, name: "Editor" },
  ...overrides,
});

/** Revision 20 of the plan of the function of the lead's task. */
export const planRevision = (overrides: Partial<Change<"document_revision">> = {}): Change<"document_revision"> => ({
  kind: "document_revision",
  at: "2026-11-23T10:02:00.000Z",
  document: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f71", title: "Plan", key: "plan", ownerKind: "pipeline", ownerId: pipelineId },
  revisionNumber: 20,
  note: "The stage Triage says it now, so the plan does not repeat it.",
  ...overrides,
});

export const proposedRule = (overrides: Partial<Change<"proposed_rule">> = {}): Change<"proposed_rule"> => ({
  kind: "proposed_rule",
  at: "2026-11-23T10:03:00.000Z",
  ruleId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f72",
  text: "Each request has a priority.",
  status: "proposed",
  ...overrides,
});

export const subtask = (overrides: Partial<Change<"subtask">> = {}): Change<"subtask"> => ({
  kind: "subtask",
  at: "2026-11-23T10:04:00.000Z",
  task: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f73", identifier: "ACME-9", title: "Sort the open requests again", status: "in_progress" },
  assignee: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f74", name: "Writer" },
  ...overrides,
});
