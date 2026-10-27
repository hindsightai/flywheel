import type {
  ActivityHub,
  Agent,
  AgentApiKey,
  AgentHired,
  AgentTrust,
  Approval,
  ApprovalSubject,
  Artifact,
  BlockedReason,
  BlockedReasonCode,
  BlockedReasonParams,
  BudgetIncident,
  BudgetOverview,
  BudgetPolicy,
  Company,
  CostBreakdown,
  CostBreakdownRow,
  CostSummary,
  DetectedHarness,
  DetectedHarnessList,
  DocumentDetail,
  DocumentRevision,
  DocumentRevisionSummary,
  Document as DocumentRow,
  Environment,
  EnvironmentCapabilities,
  EnvironmentDeleteImpact,
  EnvironmentLease,
  EnvironmentList,
  EnvironmentProbeResult,
  EnvironmentTest,
  Assumption,
  Finding,
  Goal,
  GoalDetail,
  GoalTree,
  GoalTreeNode,
  KeyResultSummary,
  HealthResponse,
  Inbox,
  InboxItem,
  LiveRun,
  MeResponse,
  ChiefOnboardingResult,
  ChiefState,
  KeyResult,
  OrgChart,
  Overview,
  OverviewSeries,
  Project,
  Run,
  RunEvent,
  Task,
  TaskActivity,
  TaskComment,
  TaskCost,
  TaskDetail,
  TaskInteraction,
  SessionResponse,
  TaskSummary,
  TaskThread,
  TasksByStatus,
  Workstream,
} from "@hindsight-os/shared";
import {
  AccessRequest,
  CompanySecretBinding,
  CompanySecretDetail,
  CompanySecretDetailList,
  CompanySecretProposal,
  CompanySecretVersion,
  ConnectionGrant,
  DEFAULT_HEARTBEAT_POLICY,
  InboxDecision,
  PRESET_CLAIMS,
  SecretProviderConfig,
  TaskStatus,
  ToolCatalogEntry,
  ToolConnection,
  ToolInvocationSummary,
  ToolPolicy,
} from "@hindsight-os/shared";
import type { ObjectiveStructure, StructureNode, StructureProject } from "@/lib/api/structure";
import type { MockRoute } from "./mock-fetch";

export const ids = {
  company: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  other: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
  cmo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f60",
  writer: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61",
  retired: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f62",
  ceo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f63",
  operator: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01",
  project: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f70",
  goal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f80",
  childGoal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f81",
  task1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f90",
  task2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f91",
  task3: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f92",
  relation: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa0",
  comment: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb0",
  activity: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1",
  activity2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb2",
  document: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fc0",
  document2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fc1",
  revision1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fd0",
  revision2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fd1",
  run1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe0",
  run2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe1",
  event1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff0",
  event2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff1",
  wake1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff8",
  key1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff9",
  key2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ffa",
  approval: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ffb",
  approval2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ffc",
  approval3: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ffd",
  interaction: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ffe",
  policy: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fff",
  incident: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f00",
  // P5a: the vault and the tool connections.
  provider: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f10",
  application: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f11",
  connection: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f12",
  catalogEntry: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f13",
  catalogEntry2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f14",
  grant: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f15",
  grant2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f16",
  binding: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f17",
  toolPolicy: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f18",
  toolPolicy2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f19",
  profile: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1a",
  invocation: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1b",
  invocation2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1c",
  proposal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1d",
  actionRequest: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1e",
  /** P10b D7: an agent's ask for an account the work needs. */
  accessRequest: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f1f",
  // P4a: the places work runs, and the leases taken on them. Every one of these is parsed by `z.uuid()` on the
  // way back in through `apiFetch`, so a readable-but-invalid id like `e1111111-…` is not an option.
  environment: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f20",
  environment2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f21",
  lease: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f22",
  lease2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f23",
  // P5b: the channels an outside person can reach an agent through.
  endpoint: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f30",
  /** An external person in a channel nobody here has linked yet. */
  principal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe1",
  // P10a: the Chief's two key results on the draft goal.
  keyResult1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f01",
  keyResult2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f02",
  // P10b: the board is a tree, so the draft has two sub-objectives and one of them goes a level deeper.
  keyResult3: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f03",
  subGoal2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f10",
  leafGoal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f11",
  /** The evidence her numbers rest on. */
  finding: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f20",
  finding2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f21",
  assumption: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f22",
  // P10c: the work the objective page draws — two more projects, and the temp hired for one of them.
  project2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f30",
  project3: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f31",
  temp: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f32",
  /** P11d: the thing a project hands over, and the document behind it. */
  artifact: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f40",
} as const;

const at = "2026-10-18T12:00:00.000Z";

/** `/api/v1` + path, which is what the browser-side client requests (apiOrigin() is "" under jsdom). */
export const api = (path: string) => `/api/v1${path}`;

export function company(overrides: Partial<Company> = {}): Company {
  return {
    id: ids.company,
    slug: "acme",
    name: "Acme Video",
    description: "Short videos for small businesses.",
    mission: "One great video a week.",
    settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "none" } } },
    taskKey: "ACME",
    nextTaskNumber: 1,
    pauseReason: null,
    hindsightBankId: "hos-acme",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const otherCompany = (): Company => company({ id: ids.other, slug: "northwind", name: "Northwind", taskKey: "NORTHW", hindsightBankId: "hos-northwind" });

export function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: ids.cmo,
    companyId: ids.company,
    slug: "cmo",
    name: "Casey Morgan",
    role: "cmo",
    title: "CMO",
    charter: "Own the channel strategy.",
    status: "active",
    pauseReason: null,
    reportsToAgentId: null,
    hiredByAgentId: null,
    /** P10c R20: null is permanent staff. A temp names the one project it was hired for. */
    hiredForProjectId: null,
    harness: null,
    abilities: { runsCommands: false, readsWeb: false, fetchesFiles: false },
    working: null,
    environmentId: null,
    heartbeat: { ...DEFAULT_HEARTBEAT_POLICY },
    runtime: { pausedAt: null, lastError: null, blockedReason: null, lastRunAt: null, nextCheckInAt: null, runningRuns: 0 },
    avatarSeed: ids.cmo,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const cmo = (): Agent => agent();
export const writer = (overrides: Partial<Agent> = {}): Agent => agent({ id: ids.writer, slug: "writer", role: "engineer", name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: ids.cmo, ...overrides });
export const retiredAgent = (): Agent => agent({ id: ids.retired, slug: "old-hand", role: "general", name: "Old Hand", title: "Editor", status: "retired" });

/**
 * The session as the app asks for it on every page load. Local mode by default — unclaimed, with the seeded
 * operator answering — because that is what every suite that does not care about auth is running against.
 */
export function session(overrides: Partial<SessionResponse> = {}): SessionResponse {
  return { user: me().user, claimed: false, localMode: true, ...overrides };
}

export function me(): MeResponse {
  return {
    user: {
      id: ids.operator,
      slug: "local-operator",
      displayName: "Local Operator",
      email: null,
      avatarSeed: ids.operator,
      title: "",
      bio: "",
      timezone: null,
      lastSeenAt: null,
      archivedAt: null,
      createdAt: at,
    },
    memberships: [{ companyId: ids.company, companySlug: "acme", companyName: "Acme Video", role: "owner" }],
  };
}

export function health(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: "ok",
    postgres: { ok: true, latencyMs: 2 },
    hindsight: { ok: true, latencyMs: 5, url: "http://localhost:8888" },
    ...overrides,
  };
}

export const hindsightDown = (): HealthResponse => ({
  status: "degraded",
  postgres: { ok: true, latencyMs: 2 },
  hindsight: { ok: false, latencyMs: 12, url: "http://localhost:8888", error: "connect ECONNREFUSED 127.0.0.1:8888" },
});

export function orgChart(): OrgChart {
  return {
    roots: [
      {
        id: ids.cmo,
        slug: "cmo",
        name: "Casey Morgan",
        title: "CMO",
        status: "active",
        reports: [{ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", status: "active", reports: [] }],
      },
    ],
  };
}

// ---- Phase 5: work model ----

export function task(overrides: Partial<Task> = {}): Task {
  return {
    id: ids.task1,
    companyId: ids.company,
    projectId: null,
    identifier: "ACME-1",
    title: "Write the script",
    description: "",
    status: "todo",
    priority: 2,
    assignee: { kind: "agent", id: ids.writer },
    parentTaskId: null,
    goalId: ids.goal,
    dueDate: "2026-11-01",
    createdBy: { kind: "user", id: ids.operator },
    completedAt: null,
    blockedReason: null,
    routineRunId: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const secondTask = (): Task => task({ id: ids.task2, identifier: "ACME-2", title: "Record voiceover", status: "in_review", priority: 1, createdAt: "2026-10-18T13:00:00.000Z" });
export const thirdTask = (): Task => task({ id: ids.task3, identifier: "OPS-1", title: "Book the studio", status: "done", priority: 0, assignee: null, projectId: ids.project, goalId: null, dueDate: null });

export function taskSummary(t: Task = task()): TaskSummary {
  return { id: t.id, identifier: t.identifier, title: t.title, status: t.status, priority: t.priority, assignee: t.assignee, blockedReason: t.blockedReason };
}

export function taskDetail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return { ...task(), parent: null, children: [], relations: [], blockingChain: [], checkout: null, ...overrides };
}

export function project(overrides: Partial<Project> = {}): Project {
  return {
    id: ids.project,
    companyId: ids.company,
    key: "OPS",
    name: "Operations",
    summary: "Studio, gear, and bookings.",
    status: "active",
    pauseReason: null,
    goalId: ids.goal,
    keyResultId: null,
    lead: { kind: "agent", id: ids.cmo },
    startDate: "2026-10-01",
    targetDate: null,
    scheduleKind: "asap",
    /** P10c R9–R12: a project that predates the phase has no parent, hands nothing over, and names no artifact. */
    parentProjectId: null,
    deliverable: "",
    deliverableArtifactId: null,
    nextTaskNumber: 2,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/**
 * One thing an agent produced. Text by default, because a text artifact is the only kind that carries its own
 * content and needs nothing else mocked.
 */
export function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: ids.artifact,
    kind: "text",
    title: "The summary",
    asset: null,
    documentId: null,
    body: "Revenue was up.",
    preview: null,
    taskId: ids.task1,
    taskIdentifier: "ACME-1",
    taskTitle: "Quarterly report",
    producedByRunId: ids.run1,
    producedByAgentId: ids.writer,
    producedByAgentName: "Wren Ito",
    createdAt: "2026-10-22T00:00:00.000Z",
    ...overrides,
  };
}

export function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: ids.goal,
    companyId: ids.company,
    slug: "video-1",
    title: "Launch video 1",
    description: "The first channel video, end to end.",
    status: "active",
    parentGoalId: null,
    owner: { kind: "agent", id: ids.cmo },
    targetDate: "2026-12-01",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function emptyTasksByStatus(): TasksByStatus {
  const out = {} as Record<TaskStatus, TaskSummary[]>;
  for (const status of ["triage", "backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"] as const) out[status] = [];
  return out;
}

export function goalDetail(overrides: Partial<GoalDetail> = {}): GoalDetail {
  const tasks = emptyTasksByStatus();
  tasks.todo = [taskSummary(task())];
  tasks.in_review = [taskSummary(secondTask())];
  return { ...goal(), tasks, keyResults: [], ...overrides };
}

export function goalTree(): GoalTree {
  return {
    roots: [
      {
        id: ids.goal,
        slug: "video-1",
        title: "Launch video 1",
        description: "",
        status: "active",
        targetDate: "2026-12-01",
        keyResults: [],
        children: [
          { id: ids.childGoal, slug: "script-approved", title: "Script approved", description: "", status: "achieved", targetDate: null, keyResults: [], children: [] },
        ],
      },
    ],
  };
}

export function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: ids.document,
    companyId: ids.company,
    ownerKind: "task",
    ownerId: ids.task1,
    key: "script",
    title: "Script",
    format: "markdown",
    currentRevisionId: ids.revision1,
    sourceTrust: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function revision(overrides: Partial<DocumentRevision> = {}): DocumentRevision {
  return {
    id: ids.revision1,
    companyId: ids.company,
    documentId: ids.document,
    revisionNumber: 1,
    body: "# Script\n\nHook first, then the offer.",
    author: { kind: "user", id: ids.operator },
    summary: null,
    createdAt: at,
    ...overrides,
  };
}

export function revisionSummary(overrides: Partial<DocumentRevisionSummary> = {}): DocumentRevisionSummary {
  return { id: ids.revision1, documentId: ids.document, revisionNumber: 1, author: { kind: "user", id: ids.operator }, summary: null, createdAt: at, ...overrides };
}

export function documentDetail(overrides: Partial<DocumentDetail> = {}): DocumentDetail {
  return { ...documentRow(), currentRevision: revision(), ...overrides };
}

export function comment(overrides: Partial<TaskComment> = {}): TaskComment {
  return {
    id: ids.comment,
    companyId: ids.company,
    taskId: ids.task1,
    author: { kind: "user", id: ids.operator },
    body: "Looks good, ship it.",
    sourceTrust: null,
    createdAt: "2026-10-18T11:00:00.000Z",
    updatedAt: "2026-10-18T11:00:00.000Z",
    editedAt: null,
    ...overrides,
  };
}

export function activity(overrides: Partial<TaskActivity> = {}): TaskActivity {
  return {
    id: ids.activity,
    companyId: ids.company,
    taskId: ids.task1,
    actor: { kind: "user", id: ids.operator },
    kind: "status_changed",
    data: { before: "triage", after: "todo" },
    createdAt: "2026-10-18T10:00:00.000Z",
    ...overrides,
  };
}

/** Ascending: a status change, then the operator's comment, then an assignment by the CMO. */
export function thread(): TaskThread {
  return {
    items: [
      { type: "activity", activity: activity() },
      { type: "comment", comment: comment() },
      { type: "activity", activity: activity({ id: ids.activity2, actor: { kind: "agent", id: ids.cmo }, kind: "assigned", data: { before: null, after: { kind: "agent", id: ids.writer } }, createdAt: "2026-10-18T12:00:00.000Z" }) },
    ],
  };
}

/** One inbox row. `stoppedBehind` and `waitingSince` default to the quiet case: nothing waits on it, nobody is late. */
export function inboxItem(overrides: Partial<InboxItem> & Pick<InboxItem, "task" | "reason">): InboxItem {
  return { unread: false, stoppedBehind: 0, waitingSince: null, ...overrides };
}

/** Review first (unread), then the operator's own task (read). */
export function inbox(overrides: Partial<Inbox> = {}): Inbox {
  return {
    items: [
      inboxItem({ task: secondTask(), reason: "awaiting_review", unread: true }),
      inboxItem({ task: task({ assignee: { kind: "user", id: ids.operator } }), reason: "assigned_to_you" }),
    ],
    unreadCount: 1,
    decisions: [],
    ...overrides,
  };
}

export function overview(overrides: Partial<Overview> = {}): Overview {
  return {
    agentsByStatus: { active: 2, paused: 0, retired: 1, pending_approval: 0 },
    tasksByStatus: { triage: 1, backlog: 0, todo: 2, in_progress: 1, in_review: 1, blocked: 0, done: 3, cancelled: 0 },
    awaitingYou: 4,
    recentActivity: [
      { activity: activity({ id: ids.activity2, kind: "commented", data: { commentId: ids.comment }, createdAt: "2026-10-18T12:30:00.000Z" }), task: taskSummary(task()) },
      { activity: activity(), task: taskSummary(task()) },
    ],
    running: 1,
    errored: 0,
    pendingApprovals: 1,
    spendMonthCents: 1234,
    unpricedRunsMonth: 0,
    includedRunsMonth: 0,
    budgetMonthCents: null,
    recentRuns: [liveRunItem(), { run: run(), agent: { id: ids.writer, name: "Wren Ito", slug: "writer" }, task: taskSummary(task({ status: "done" })) }],
    moreRuns: 7,
    ...overrides,
  };
}

/** Three days, the last one busy. */
export function overviewSeries(): OverviewSeries {
  const zero = { triage: 0, backlog: 0, todo: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0, cancelled: 0 };
  return {
    days: [
      { date: "2026-10-21", runs: { completed: 2, failed: 1, cancelled: 0 }, tasks: { ...zero, done: 1 }, successRate: 2 / 3 },
      { date: "2026-10-22", runs: { completed: 0, failed: 0, cancelled: 0 }, tasks: zero, successRate: null },
      { date: "2026-10-23", runs: { completed: 4, failed: 0, cancelled: 1 }, tasks: { ...zero, todo: 2, in_progress: 1 }, successRate: 1 },
    ],
  };
}

// ---- P2: runtime ----

export function blocked(code: BlockedReasonCode, params: BlockedReasonParams = {}): BlockedReason {
  return { code, params, since: "2026-10-19T10:00:00.000Z" };
}

/** A finished run by the writer on ACME-1: one comment, a cent booked to the ledger. Override `status` and the timestamps for the live states. */
export function run(overrides: Partial<Run> = {}): Run {
  return {
    id: ids.run1,
    companyId: ids.company,
    agentId: ids.writer,
    taskId: ids.task1,
    wakeId: ids.wake1,
    scope: "task",
    invocationSource: "assigned",
    status: "completed",
    harness: "fake",
    model: null,
    sessionId: null,
    attempt: 1,
    retryOfRunId: null,
    retryAt: null,
    startedAt: "2026-10-19T10:00:00.000Z",
    processStartedAt: "2026-10-19T10:00:00.000Z",
    lastOutputAt: "2026-10-19T10:00:20.000Z",
    finishedAt: "2026-10-19T10:00:20.000Z",
    executionControlDeadlineAt: null,
    exitCode: 0,
    signal: null,
    usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: null, provider: null },
    costCents: 1,
    billedCents: 1,
    outcome: "advanced",
    effects: { comments: 1, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: false },
    failureCode: null,
    failureMessage: null,
    summary: null,
    logBytes: 0,
    watchdog: "ok",
    marks: {},
    createdAt: "2026-10-19T10:00:00.000Z",
    updatedAt: "2026-10-19T10:00:20.000Z",
    ...overrides,
  };
}

/** A run that started a few seconds ago and is still going. */
export function liveRun(overrides: Partial<Run> = {}): Run {
  const startedAt = new Date(Date.now() - 42_000).toISOString();
  return run({ status: "running", startedAt, processStartedAt: startedAt, lastOutputAt: null, finishedAt: null, exitCode: null, usage: null, costCents: null, billedCents: null, outcome: null, effects: null, updatedAt: startedAt, ...overrides });
}

export function liveRunItem(overrides: Partial<LiveRun> = {}): LiveRun {
  return { run: liveRun(), agent: { id: ids.writer, name: "Wren Ito", slug: "writer" }, task: taskSummary(task({ status: "in_progress" })), ...overrides };
}

export function runEvent(overrides: Partial<RunEvent> = {}): RunEvent {
  return { id: ids.event1, runId: ids.run1, seq: 1, kind: "assistant", data: { text: "On it." }, createdAt: "2026-10-19T10:00:05.000Z", ...overrides };
}

export function agentKey(overrides: Partial<AgentApiKey> = {}): AgentApiKey {
  return { id: ids.key1, agentId: ids.writer, name: "default", purpose: "standing", keyPrefix: "hos_ak_wren", claims: [], createdAt: at, lastUsedAt: null, revokedAt: null, ...overrides };
}

/** The 201 of a hire: the agent plus its standing key, whose plaintext the web app discards. */
export function hired(agentRow: Agent = writer()): AgentHired {
  return { ...agentRow, apiKey: { ...agentKey({ agentId: agentRow.id }), token: "hos_ak_wren_1234567890abcdef" } };
}

export function detectedHarness(overrides: Partial<DetectedHarness> = {}): DetectedHarness {
  return {
    kind: "process",
    label: "Command",
    binary: null,
    status: "ready",
    path: null,
    version: null,
    account: null,
    adapter: true,
    install: null,
    apiKeyEnv: null,
    models: [],
    defaultModel: null,
    fields: [
      { key: "command", label: "Command", type: "text", required: true, hint: "A binary on PATH or an absolute path." },
      { key: "args", label: "Arguments", type: "text", hint: "Space-separated." },
      { key: "cwd", label: "Working directory", type: "text" },
      { key: "timeoutSec", label: "Time limit (seconds)", type: "number", default: 0, hint: "0 means no limit." },
    ],
    ...overrides,
  };
}

/** Claude Code, installed and signed in: what onboarding recommends on a machine that has it. */
export function harness(overrides: Partial<DetectedHarness> = {}): DetectedHarness {
  return detectedHarness({
    kind: "claude_local",
    label: "Claude Code",
    binary: "claude",
    status: "ready",
    path: "/usr/local/bin/claude",
    version: "2.1.269",
    account: "a@b.c \u00b7 max",
    install: "npm install -g @anthropic-ai/claude-code",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    models: ["sonnet", "opus"],
    defaultModel: "sonnet",
    fields: [{ key: "model", label: "Model", type: "select", options: [{ label: "Default", value: "" }, { label: "Opus", value: "opus" }] }, { key: "cwd", label: "Working directory", type: "text" }],
    ...overrides,
  });
}

/** Codex, installed but not signed in. */
export function codexHarness(overrides: Partial<DetectedHarness> = {}): DetectedHarness {
  return harness({
    kind: "codex_local",
    label: "Codex",
    binary: "codex",
    status: "needs_login",
    path: "/usr/local/bin/codex",
    version: "0.145.0",
    account: null,
    install: "npm install -g @openai/codex",
    apiKeyEnv: "OPENAI_API_KEY",
    models: [],
    defaultModel: null,
    fields: [],
    ...overrides,
  });
}

/** Claude Code detected and signed in, the plain command harness, and a coding agent that is installed but has no adapter. */
export function harnessList(items: DetectedHarness[] = [harness(), detectedHarness(), detectedHarness({ kind: "cursor", label: "Cursor", binary: "cursor-agent", status: "needs_login", path: "/bin/cursor-agent", adapter: false, fields: [] })], recommended: DetectedHarnessList["recommended"] = "claude_local"): DetectedHarnessList {
  return { items, recommended };
}

/** What Finish answers with (P10a): the Chief of Staff and the conversation she is waiting in. */
export function onboardingResult(overrides: Partial<ChiefOnboardingResult> = {}): ChiefOnboardingResult {
  return {
    changed: true,
    chief: agent({ id: ids.ceo, slug: "chief", name: "Chief", role: "chief_of_staff", title: "Chief of Staff", charter: "# Chief of Staff of Acme Video", reportsToAgentId: null }),
    conversationTaskId: ids.task1,
    ...overrides,
  };
}

/** One key result on the draft goal (P10a): a number and a date, which is what makes it saveable. */
export function keyResult(overrides: Partial<KeyResult> = {}): KeyResult {
  return {
    id: ids.keyResult1,
    goalId: ids.goal,
    position: 0,
    metric: "Returning viewers per video",
    unit: "count",
    current: 0,
    target: 500,
    dueDate: "2026-12-31",
    kind: "lagging",
    direction: "at_least",
    basis: { kind: "boss", id: null, note: "You said the regulars are what matter" },
    measurement: { kind: "boss", cadence: "weekly", connectionId: null },
    owner: null,
    unmeasured: false,
    stale: false,
    latestProgress: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** P10b: a fact the company has established, with where it was read and when. */
export function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: ids.finding,
    companyId: ids.company,
    statement: "The Partner Programme asks for 1,000 subscribers and 4,000 public watch hours in twelve months.",
    sourceUrl: "https://support.google.com/youtube/answer/72851",
    sourceDocumentId: null,
    appliesTo: "YouTube monetisation",
    retrievedAt: "2026-10-18T09:00:00.000Z",
    confidence: 5,
    establishedBy: { kind: "agent", id: ids.ceo },
    supersededById: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** P10b: something the company is acting on without knowing it, and the task that will find out. */
export function assumption(overrides: Partial<Assumption> = {}): Assumption {
  return {
    id: ids.assumption,
    companyId: ids.company,
    statement: "Retention above forty-five percent is achievable in backcountry skiing.",
    testTaskId: ids.task2,
    status: "open",
    resolvedByFindingId: null,
    raisedBy: { kind: "agent", id: ids.ceo },
    createdAt: at,
    resolvedAt: null,
    ...overrides,
  };
}

/** A key result as a tree node carries it: enough for a row, without the basis prose the goal page opens for. */
export function keyResultSummary(kr: KeyResult): KeyResultSummary {
  return { id: kr.id, metric: kr.metric, unit: kr.unit, kind: kr.kind, direction: kr.direction, current: kr.current, target: kr.target, dueDate: kr.dueDate, unmeasured: kr.unmeasured, stale: kr.stale, owner: kr.owner, lastMeasuredAt: kr.latestProgress?.at ?? null, previous: null };
}

/** The decision the Chief made about the Boss's words, as the root objective's description carries it. */
export const DRAFT_DECISION = "Decision: clarified\nYou said a channel runners come back to; I read that as subscribers who watch more than one video.";

/**
 * P10b: the numbers on the draft tree's leaves, keyed by the leaf they hang off — a gate resting on a fact, a
 * leading number resting on a guess, and one a level deeper that nobody is reading and whose fact has moved.
 */
export function draftTreeNumbers(): Record<string, KeyResult[]> {
  return {
    [ids.childGoal]: [
      keyResult({ goalId: ids.childGoal, kind: "gate", basis: { kind: "finding", id: ids.finding, note: "" } }),
      keyResult({ id: ids.keyResult2, goalId: ids.childGoal, position: 1, metric: "Average watch-through", unit: "%", target: 55, kind: "leading", basis: { kind: "assumption", id: ids.assumption, note: "" } }),
    ],
    [ids.leafGoal]: [
      keyResult({
        id: ids.keyResult3,
        goalId: ids.leafGoal,
        metric: "Videos published",
        unit: "/wk",
        target: 2,
        kind: "lagging",
        basis: { kind: "boss", id: null, note: "You said six hours a week" },
        measurement: { kind: "platform", cadence: "weekly", connectionId: null },
        unmeasured: true,
        stale: true,
      }),
    ],
  };
}

/** The draft board as a tree: the Boss's objective, the two sub-objectives that are the road to it, one a level deeper. */
export function draftTree(): GoalTree {
  const numbers = draftTreeNumbers();
  const node = (over: Partial<GoalTreeNode> & Pick<GoalTreeNode, "id" | "slug" | "title">): GoalTreeNode => ({ description: "", status: "draft", keyResults: [], children: [], targetDate: null, ...over });
  return {
    roots: [
      node({
        id: ids.goal,
        slug: "video-1",
        title: "Launch video 1",
        description: DRAFT_DECISION,
        children: [
          node({
            id: ids.childGoal,
            slug: "partner-programme",
            title: "Earn a place in the Partner Programme",
            description: "The channel cannot pay for itself until the platform lets it",
            keyResults: (numbers[ids.childGoal] ?? []).map(keyResultSummary),
          }),
          node({
            id: ids.subGoal2,
            slug: "publish-every-week",
            title: "Publish every week without fail",
            description: "A channel nobody can predict is a channel nobody comes back to",
            children: [
              node({
                id: ids.leafGoal,
                slug: "a-week-in-hand",
                title: "Keep a week of videos in hand",
                description: "Nothing slips when next week is already shot",
                keyResults: (numbers[ids.leafGoal] ?? []).map(keyResultSummary),
              }),
            ],
          }),
        ],
      }),
    ],
  };
}

/** The two reads the tree board makes: the tree, and each leaf's numbers in full. A leaf with none still answers. */
export function draftTreeRoutes(): MockRoute[] {
  return [
    { path: api(`/companies/${ids.company}/goals/tree`), body: draftTree() },
    ...Object.entries(draftTreeNumbers()).map(([goalId, items]) => ({ path: api(`/companies/${ids.company}/goals/${goalId}/key-results`), body: { items } })),
    { path: /\/goals\/[^/]+\/key-results$/, body: { items: [] } },
  ];
}

/** One piece of work on the plan, bounded, on the first number, led by the lead hire. */
export function planStream(overrides: Partial<Workstream> = {}): Workstream {
  return { name: "Move returning viewers", kind: "project", deliverable: "The week-one work that moves returning viewers", cadence: null, cadenceDescribes: null, movesKeyResultId: ids.keyResult1, ownerName: "Mara Quinn", byDate: null, testsAssumptionId: null, testsAssumption: null, ...overrides };
}

/** The Chief's team proposal as the approvals list carries it: kind `org_proposal`, subject `org_proposal`, four hires, one lead. */
export function orgProposalApproval(overrides: Partial<Approval> = {}): Approval {
  return approval({
    id: ids.approval2,
    kind: "org_proposal",
    title: "A team of 4 for the agreed objective",
    rationale: "The team to deliver the agreed objective",
    requestedBy: { kind: "agent", id: ids.ceo },
    subject: {
      kind: "org_proposal",
      objective: "Become the channel runners come back to",
      budgetCents: 50000,
      templateKey: "creator",
      hires: [
        { name: "Mara Quinn", title: "Head of Content", templateKey: "creator", roleKey: "head_of_content", lead: true, mission: "Owns the publishing calendar and the voice of every video.", ownsKeyResultId: ids.keyResult1 },
        { name: "Theo Park", title: "Editor", templateKey: "creator", roleKey: "editor", lead: false, mission: "Cuts every video and keeps the watch-through climbing.", ownsKeyResultId: ids.keyResult2 },
        { name: "Ines Rao", title: "Community Manager", templateKey: "creator", roleKey: "community", lead: false, mission: "Answers every comment and brings the regulars back.", ownsKeyResultId: null },
        { name: "Sam Okafor", title: "Growth Analyst", templateKey: "creator", roleKey: "growth", lead: false, mission: "Reads the numbers and says which videos to make next.", ownsKeyResultId: null },
      ],
      // Read off the agreed tree by the server, so the plan says what the board says.
      keyResults: [
        { id: ids.keyResult1, metric: "Returning viewers per video", current: 0, target: 400, unit: "count" as const, direction: "at_least" as const, dueDate: "2027-04-01" },
        { id: ids.keyResult2, metric: "Average watch-through", current: 0, target: 45, unit: "%" as const, direction: "at_least" as const, dueDate: "2027-04-01" },
      ],
      notDoing: ["No shorts. One long video a week beats five of anything."],
      // P11c D3: how we will deliver it. One bounded piece of work on the first number, and the weekly reading of it.
      workstreams: [planStream(), { ...planStream(), name: "Read returning viewers", kind: "routine", deliverable: "A weekly reading of returning viewers", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, cadenceDescribes: "Every Monday at 09:00" }],
    },
    ...overrides,
  });
}

/** The `org_proposal` subject of `orgProposalApproval`, so a test can rebuild it with one field changed. */
export function planSubject(): Extract<ApprovalSubject, { kind: "org_proposal" }> {
  return orgProposalApproval().subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
}

/**
 * P11b D2: the same approval for a tactical project. A project has no key results, so the plan says the one thing
 * it hands over instead.
 */
export function projectPlanApproval(overrides: Partial<Approval> = {}): Approval {
  return approval({
    id: ids.approval3,
    kind: "org_proposal",
    title: "A team of 2 for the competitor battlecards",
    rationale: "The team to deliver the battlecards",
    requestedBy: { kind: "agent", id: ids.ceo },
    subject: {
      kind: "org_proposal",
      objective: "Hand sales a battlecard for every named competitor",
      budgetCents: 20000,
      templateKey: null,
      shape: "project",
      deliverable: "A battlecard for each of the three named competitors",
      hires: [
        { name: "Dana Reyes", title: "Competitive Researcher", templateKey: null, roleKey: "researcher", lead: true, mission: "Reads every public page the three competitors publish.", ownsKeyResultId: null },
        { name: "Omar Said", title: "Sales Writer", templateKey: null, roleKey: "writer", lead: false, mission: "Turns the research into one card a seller can read in a minute.", ownsKeyResultId: null },
      ],
      keyResults: [],
      notDoing: ["No pricing teardown. Sales asked for positioning."],
    },
    ...overrides,
  });
}

/** The home page's one read (P10a): the Chief at the `okr` stage with a drafted board and no proposal yet. */
export function chiefState(overrides: Partial<ChiefState> = {}): ChiefState {
  return {
    chief: agent({ id: ids.ceo, slug: "chief", name: "Chief", role: "chief_of_staff", title: "Chief of Staff", charter: "# Chief of Staff of Acme Video", reportsToAgentId: null }),
    conversationTaskId: ids.task1,
    stage: "okr",
    // D1: the Chief picked the ongoing shape, and said why in one sentence.
    shape: "initiative",
    shapeBecause: "The Boss wants the channel to keep growing, so the work does not end.",
    draftGoal: goalDetail({ status: "draft", description: DRAFT_DECISION, keyResults: [keyResult(), keyResult({ id: ids.keyResult2, position: 1, metric: "Average watch-through", unit: "%", target: 55 })] }),
    proposal: null,
    liveRunId: null,
    objectiveProjectId: null,
    findings: [],
    assumptions: [],
    accessRequests: [],
    blocked: null,
    ...overrides,
  };
}

export function environmentTest(overrides: Partial<EnvironmentTest> = {}): EnvironmentTest {
  return {
    harness: "claude_local",
    status: "fail",
    checks: [
      { code: "binary", level: "info", message: "claude is installed at /usr/local/bin/claude." },
      { code: "login", level: "error", message: "claude is not signed in.", hint: "Run `claude login` in a terminal." },
    ],
    testedAt: "2026-10-19T10:00:00.000Z",
    ...overrides,
  };
}

/** Three runs today (one failed), 5¢ spent, and the overview's feed. */
export function activityHub(overrides: Partial<ActivityHub> = {}): ActivityHub {
  return {
    runs: [run({ id: ids.run2, status: "failed", failureCode: "provider_quota", outcome: "failed", effects: null, costCents: null, billedCents: null, createdAt: "2026-10-19T11:00:00.000Z" }), run()],
    today: { runs: 3, costCents: 5, failed: 1 },
    feed: overview().recentActivity,
    ...overrides,
  };
}

// ---- P3: governance ----

/**
 * One pending approval asked for by the CMO. `subject` defaults to `unrenderable` — the shape an approval whose
 * requester sent nothing renderable reads as — so a test that cares about a subject passes the one it is about.
 */
export function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: ids.approval,
    companyId: ids.company,
    kind: "generic",
    status: "pending",
    title: "Publish the launch post",
    rationale: "It is ready to go out.",
    payload: {},
    subject: { kind: "unrenderable" },
    requestedBy: { kind: "agent", id: ids.cmo },
    decisionNote: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** One pending yes-or-no the writer asked on ACME-1. Pass `kind` and `payload` together: the payload is read against the kind. */
export function interaction(overrides: Partial<TaskInteraction> = {}): TaskInteraction {
  return {
    id: ids.interaction,
    companyId: ids.company,
    taskId: ids.task1,
    kind: "confirmation",
    status: "pending",
    title: "Delete the old files?",
    payload: { prompt: "Delete the old files?", details: "", acceptLabel: "Delete them", rejectLabel: "Keep them", rejectRequiresReason: false },
    result: null,
    requestedByAgentId: ids.writer,
    sourceRunId: ids.run1,
    resolvedBy: null,
    resolvedAt: null,
    delivery: "not_applicable",
    deliveredAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** One month budget on the writer, a quarter of the way through it. Every computed field is present: the client validates the whole shape. */
export function budgetPolicy(overrides: Partial<BudgetPolicy> = {}): BudgetPolicy {
  return {
    id: ids.policy,
    companyId: ids.company,
    scopeKind: "agent",
    scopeId: ids.writer,
    scopeName: "Wren Ito",
    windowKind: "month",
    amountCents: 1000,
    reservationCents: 0,
    warnPercent: 80,
    hardStopEnabled: true,
    unpricedUsagePolicy: "block",
    isActive: true,
    observedCents: 250,
    heldCents: 0,
    unpricedEventCount: 0,
    windowStart: "2026-10-01T00:00:00.000Z",
    windowEnd: "2026-11-01T00:00:00.000Z",
    state: "ok",
    pausedForBudget: false,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** One open hard-stop incident with the amount the server proposes, so the operator confirms a number rather than inventing one. */
export function budgetIncident(overrides: Partial<BudgetIncident> = {}): BudgetIncident {
  return {
    id: ids.incident,
    companyId: ids.company,
    policyId: ids.policy,
    scopeKind: "agent",
    scopeId: ids.writer,
    scopeName: "Wren Ito",
    windowKind: "month",
    windowStart: "2026-10-01T00:00:00.000Z",
    windowEnd: "2026-11-01T00:00:00.000Z",
    thresholdKind: "hard",
    amountLimitCents: 1000,
    amountObservedCents: 1020,
    suggestedAmountCents: 1300,
    status: "open",
    resolution: null,
    resolvedAt: null,
    createdAt: at,
    ...overrides,
  };
}

export function budgetOverview(overrides: Partial<BudgetOverview> = {}): BudgetOverview {
  return { policies: [budgetPolicy()], incidents: [], pausedAgentCount: 0, pausedProjectCount: 0, ...overrides };
}

export function costSummary(overrides: Partial<CostSummary> = {}): CostSummary {
  return {
    from: "2026-10-01T00:00:00.000Z",
    to: "2026-10-18T12:00:00.000Z",
    costCents: 1000,
    eventCount: 7,
    estimatedEventCount: 7,
    unpricedEventCount: 0,
    includedEventCount: 0,
    inputTokens: 1200,
    cachedInputTokens: 300,
    cacheWriteTokens: 0,
    outputTokens: 500,
    runCount: 7,
    ...overrides,
  };
}

/** What one task and its subtasks cost. Every event here was priced, so a test asks for the other cases. */
export function taskCost(overrides: Partial<TaskCost> = {}): TaskCost {
  return { taskId: ids.task1, costCents: 1000, runCount: 2, inputTokens: 1200, outputTokens: 500, unpricedEventCount: 0, includedEventCount: 0, ...overrides };
}

export function costRow(overrides: Partial<CostBreakdownRow> = {}): CostBreakdownRow {
  return { key: ids.writer, label: "Wren Ito", costCents: 1000, eventCount: 7, unpricedEventCount: 0, includedEventCount: 0, inputTokens: 1200, cachedInputTokens: 300, outputTokens: 500, runCount: 7, ...overrides };
}

export function costBreakdown(overrides: Partial<CostBreakdown> = {}): CostBreakdown {
  return { by: "agent", from: "2026-10-01T00:00:00.000Z", to: "2026-10-18T12:00:00.000Z", rows: [costRow()], ...overrides };
}

/** A standard-preset agent: the boundary is null and the claims are the preset's, which is what the section renders as badges. */
export function agentTrust(overrides: Partial<AgentTrust> = {}): AgentTrust {
  return {
    agentId: ids.writer,
    preset: "standard",
    extraClaims: [],
    revokedClaims: [],
    boundary: null,
    assignment: { mode: "company_default", blockAssignment: false },
    effectiveClaims: [...PRESET_CLAIMS.standard],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// P5a: the vault and the tool connections.
//
// Each of these parses itself through its shared schema before it is returned. The web client validates every
// response it receives, so a fixture that is missing a required field would otherwise fail deep inside a
// component with "unexpected_response"; parsed here, it fails on the line that wrote it.
// ---------------------------------------------------------------------------

export function secretDetail(overrides: Partial<CompanySecretDetail> = {}): CompanySecretDetail {
  return CompanySecretDetail.parse({
    key: "NOTION_TOKEN",
    name: "Notion token",
    description: "",
    scope: "company",
    provider: "local_encrypted",
    latestVersion: 1,
    fingerprint: "1f3a9c02",
    lastRotatedAt: null,
    lastUsedAt: null,
    bindingCount: 0,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });
}

export function secretList(items: CompanySecretDetail[] = [secretDetail()]): CompanySecretDetailList {
  return CompanySecretDetailList.parse({ items });
}

export function secretVersion(overrides: Partial<CompanySecretVersion> = {}): CompanySecretVersion {
  return CompanySecretVersion.parse({ version: 1, status: "current", fingerprint: "1f3a9c02", createdAt: at, revokedAt: null, ...overrides });
}

export function providerConfig(overrides: Partial<SecretProviderConfig> = {}): SecretProviderConfig {
  return SecretProviderConfig.parse({
    id: ids.provider,
    companyId: ids.company,
    provider: "local_encrypted",
    displayName: "This instance",
    status: "ready",
    isDefault: true,
    health: "healthy",
    healthMessage: null,
    healthCheckedAt: at,
    ...overrides,
  });
}

export function toolConnection(overrides: Partial<ToolConnection> = {}): ToolConnection {
  return ToolConnection.parse({
    id: ids.connection,
    companyId: ids.company,
    applicationId: ids.application,
    applicationKey: "notion",
    name: "Notion (team)",
    description: "The team workspace.",
    transport: "mcp_http",
    authKind: "api_key",
    credentialPolicy: "shared",
    status: "active",
    enabled: true,
    config: { url: "https://mcp.notion.com" },
    credentialKeys: ["NOTION_TOKEN"],
    stdioTemplateKey: null,
    health: "healthy",
    healthMessage: null,
    healthCheckedAt: at,
    catalogRefreshedAt: at,
    toolCount: 12,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });
}

export function toolCatalogEntry(overrides: Partial<ToolCatalogEntry> = {}): ToolCatalogEntry {
  return ToolCatalogEntry.parse({
    id: ids.catalogEntry,
    companyId: ids.company,
    connectionId: ids.connection,
    name: "notion__search_pages",
    toolName: "search_pages",
    title: "Search pages",
    description: "Find pages in the workspace.",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    riskLevel: "read",
    status: "active",
    versionHash: "9f2c1b7e",
    firstSeenAt: at,
    lastSeenAt: at,
    reviewedAt: null,
    quarantineReason: null,
    ...overrides,
  });
}

export function secretBinding(overrides: Partial<CompanySecretBinding> = {}): CompanySecretBinding {
  return CompanySecretBinding.parse({
    id: ids.binding,
    companyId: ids.company,
    key: "NOTION_TOKEN",
    scope: "company",
    targetType: "tool_connection",
    targetId: ids.connection,
    configPath: "headers.Authorization",
    versionSelector: "latest",
    required: true,
    label: "Notion (team)",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });
}

export function connectionGrant(overrides: Partial<ConnectionGrant> = {}): ConnectionGrant {
  return ConnectionGrant.parse({ id: ids.grant, companyId: ids.company, connectionId: ids.connection, kind: "organization", agentId: null, status: "active", lastUsedAt: null, createdAt: at, ...overrides });
}

/**
 * The Secrets page's routes, with a store behind them, as a `MockRoute[]`. `mockFetch` takes an **array**, and a
 * route's `body` may be a function of the parsed request body and the request URL — which is how a PUT can change
 * what the next GET answers. The key is read off the URL, not the body: `CompanySecretPut` is `{ value }` and
 * nothing else, so a dialog that sent a key as well would be sending a field the API does not declare.
 * Returns the array; the caller passes it straight to `mockFetch`.
 */
export function statefulSecrets(initial: CompanySecretDetail[] = []): MockRoute[] {
  const store = [...initial];
  return [
    { path: api(`/companies/${ids.company}/secrets`), body: () => ({ items: store }) },
    { path: api(`/companies/${ids.company}/secret-providers`), body: { items: [providerConfig()] } },
    {
      method: "PUT",
      path: new RegExp(`/companies/${ids.company}/secrets/[A-Z0-9_]+$`),
      status: 204,
      body: (_requested: unknown, url: string) => {
        const key = decodeURIComponent(url.split("/").at(-1) ?? "");
        if (!store.some((s) => s.key === key)) store.push(secretDetail({ key, name: key, latestVersion: 1 }));
        return undefined;
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// P5a Task 14: the rulebook, the audit trail, and the two new inbox decisions.
// ---------------------------------------------------------------------------

/** One rule in the rulebook. `policyType` and `selector` are what the page turns into a sentence. */
export function toolPolicy(overrides: Partial<ToolPolicy> = {}): ToolPolicy {
  return ToolPolicy.parse({
    id: ids.toolPolicy,
    companyId: ids.company,
    name: "No deletes",
    description: "",
    policyType: "block",
    priority: 0,
    enabled: true,
    selector: { riskLevel: "destructive" },
    config: {},
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });
}

/** One call that was attempted. `argumentsSummary` is keys and bytes — never a value, in a fixture either. */
export function toolInvocation(overrides: Partial<ToolInvocationSummary> = {}): ToolInvocationSummary {
  return ToolInvocationSummary.parse({
    id: ids.invocation,
    companyId: ids.company,
    toolName: "notion__search_pages",
    connectionId: ids.connection,
    connectionName: "Notion (team)",
    agentId: ids.writer,
    runId: null,
    taskId: null,
    status: "succeeded",
    decision: "allow",
    reason: "profile",
    policyIds: [],
    argumentsSummary: { keys: ["q"], bytes: 18 },
    resultBytes: 420,
    errorCode: null,
    latencyMs: 142,
    startedAt: at,
    completedAt: at,
    createdAt: at,
    ...overrides,
  });
}

/** An agent asking for a credential the company does not have yet. */
export function secretProposal(overrides: Partial<CompanySecretProposal> = {}): CompanySecretProposal {
  return CompanySecretProposal.parse({
    id: ids.proposal,
    companyId: ids.company,
    kind: "secret",
    status: "pending",
    key: "FIGMA_TOKEN",
    name: "Figma token",
    description: "",
    justification: "The mockups live in Figma and I cannot open them.",
    targetConnectionId: null,
    targetConnectionName: null,
    proposedByAgentId: ids.writer,
    taskId: null,
    expiresAt: "2026-10-25T12:00:00.000Z",
    resolvedAt: null,
    createdAt: at,
    ...overrides,
  });
}

/** P10b D7: an agent asking the Boss to connect an account the work needs. Not a credential, and not a task. */
export function accessRequest(overrides: Partial<AccessRequest> = {}): AccessRequest {
  return AccessRequest.parse({
    id: ids.accessRequest,
    companyId: ids.company,
    account: "YouTube Studio",
    purpose: "The analyst reads watch hours from Studio; without it the gate is unmeasured.",
    origins: ["https://studio.youtube.com"],
    requestedBy: { kind: "agent", id: ids.writer },
    status: "pending",
    connectionId: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: at,
    ...overrides,
  });
}

/**
 * One inbox decision of any kind, parsed through the discriminated union so a row that is missing a member of its
 * own variant fails here rather than inside the component. `kind` picks the defaults; everything else is yours.
 */
export function inboxDecision(overrides: { kind: InboxDecision["kind"] } & Record<string, unknown>): InboxDecision {
  const shared = { params: {}, since: at, actions: [] };
  const perKind: Record<InboxDecision["kind"], Record<string, unknown>> = {
    approval: { sentence: "generic_approval", approval: approval(), tasks: [] },
    question: { sentence: "question", atChief: false },
    budget_incident: { sentence: "budget_incident" },
    promotion: { sentence: "promotion", task: null },
    tool_approval: { sentence: "tool_approval", approval: toolActionApproval(), tasks: [] },
    secret_proposal: { sentence: "secret_proposal", proposal: secretProposal() },
    access_request: { sentence: "access_request", request: accessRequest() },
  };
  return InboxDecision.parse({ ...shared, ...perKind[overrides.kind], ...overrides });
}

/** The approval a waiting tool call raises: kind `tool_action`, subject `tool_call`, and the request id in the payload. */
export function toolActionApproval(overrides: Partial<Approval> = {}): Approval {
  return approval({
    kind: "tool_action",
    title: "notion__create_page",
    rationale: "",
    payload: { toolActionRequestId: ids.actionRequest, invocationId: ids.invocation },
    subject: { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", riskLevel: "write", argumentsPreview: [{ key: "title", value: "Q4 plan" }] },
    ...overrides,
  });
}

/** The tool approval three tests below all want: the CTO asking to create a page on Notion. */
export const toolApprovalDecision = (): InboxDecision =>
  inboxDecision({ kind: "tool_approval", sentence: "tool_approval", params: { agent: "CTO", tool: "notion__create_page", connection: "Notion (team)" }, actions: ["approve", "decline"], approval: toolActionApproval(), tasks: [] });

// ---------------------------------------------------------------------------
// P4a Task 11: the places work runs, what a provider declares about itself, and the leases taken on them.
// ---------------------------------------------------------------------------

/** The `Local` row every company has and nobody made. Override `driver`/`provider` for the ones they did make. */
export const environment = (over: Partial<Environment> = {}): Environment => ({
  id: ids.environment,
  companyId: ids.company,
  name: "Local",
  description: "",
  driver: "local",
  provider: null,
  status: "active",
  isDefault: true,
  config: {},
  envVars: {},
  lastProbe: null,
  activeLeases: 0,
  agentCount: 0,
  createdAt: at,
  updatedAt: at,
  ...over,
});

export const environmentList = (items: Environment[] = [environment()]): EnvironmentList => ({ items });

/**
 * What `GET …/environments/capabilities` answers on a server with both P4a providers registered: the drivers, the
 * per-harness matrix, and each provider's **own** declaration — which is the only thing the create form is
 * generated from.
 *
 * `reusableLeases: false` and no `reuseLease` field: this mirrors what `createModalProvider()` actually declares
 * in P4a, and a fixture that declared more would make the page's tests pass for a page the server can never feed.
 */
export const environmentCapabilities = (): EnvironmentCapabilities => ({
  drivers: ["local", "ssh", "sandbox"],
  harnesses: [
    { kind: "process", drivers: { local: "supported", ssh: "supported", sandbox: "supported" } },
    { kind: "claude_local", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
  ],
  providers: [
    {
      key: "kubernetes",
      displayName: "Kubernetes",
      description: "Runs each command as a Job.",
      capabilities: { savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false, interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false, browser: true },
      configFields: [
        { key: "apiServerUrl", label: "API server", kind: "text", required: true },
        { key: "namespace", label: "Namespace", kind: "text", required: true },
        { key: "token", label: "Service account token", kind: "secret", required: true, derivedSecretKey: "K8S_API_TOKEN" },
        { key: "image", label: "Image", kind: "text", required: true, default: "node:24" },
      ],
    },
    {
      key: "modal",
      displayName: "Modal",
      description: "Starts a Modal sandbox.",
      capabilities: { savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false, interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false, browser: false },
      configFields: [
        { key: "appName", label: "App", kind: "text", required: true, default: "hindsight-os" },
        { key: "image", label: "Image", kind: "text", required: true, default: "node:24" },
        { key: "tokenId", label: "Token ID", kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_ID" },
        { key: "tokenSecret", label: "Token secret", kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_SECRET" },
      ],
    },
  ],
});

/** The `{code, params}` pair the server answers a probe with. The words are in `en.json`; this is the data. */
export const probeResult = (over: Partial<EnvironmentProbeResult> = {}): EnvironmentProbeResult => ({
  ok: true,
  code: "environments.probe.ok",
  params: { provider: "Modal" },
  providerMessage: null,
  durationMs: 1200,
  at,
  ...over,
});

/** One lease. A `failed` one carries the provider's last words and the id of whatever is still out there. */
export const environmentLease = (over: Partial<EnvironmentLease> = {}): EnvironmentLease => ({
  id: ids.lease,
  environmentId: ids.environment2,
  environmentName: "Cloud",
  agentId: null,
  taskId: null,
  runId: null,
  browserSessionId: null,
  status: "active",
  leasePolicy: "ephemeral",
  provider: "modal",
  providerLeaseId: "sb-1",
  failureReason: null,
  acquiredAt: at,
  lastUsedAt: at,
  expiresAt: null,
  releasedAt: null,
  ...over,
});

/** What deleting one would take with it, so the confirmation names agents instead of warning about them. */
export const environmentDeleteImpact = (over: Partial<EnvironmentDeleteImpact> = {}): EnvironmentDeleteImpact => ({
  agents: [],
  activeLeases: 0,
  isDefault: false,
  ...over,
});

/**
 * The Environments page's routes, with a store behind them, as a `MockRoute[]` — the same shape `statefulSecrets`
 * has and for the same reason: the list has to answer differently after the create dialog has closed.
 *
 * The vault is deliberately not here: a test that pastes a value composes `...statefulSecrets()` beside this, and
 * two helpers both answering `GET …/secrets` would make which one wins depend on argument order.
 */
export function statefulEnvironments(initial: Environment[] = [environment()]): MockRoute[] {
  const store = [...initial];
  const base = api(`/companies/${ids.company}/environments`);
  return [
    { path: base, body: () => ({ items: store }) },
    { path: `${base}/capabilities`, body: environmentCapabilities() },
    {
      method: "POST",
      path: base,
      status: 201,
      body: (requested: unknown) => {
        const input = (requested ?? {}) as Partial<Environment>;
        const made = environment({ ...input, id: ids.environment2, isDefault: false, lastProbe: null, activeLeases: 0, agentCount: 0 });
        store.push(made);
        return made;
      },
    },
    { path: new RegExp(`/companies/${ids.company}/environments/[^/]+/leases$`), body: { items: [] } },
  ];
}

// ------------------------------------------------------------------------------------------------------------
// P10c: the objective page's one read (spec §7.2). The shape is in `@/lib/api/structure` until it reaches shared
// with the endpoint; these fixtures are the Alpine Pass Media walk, trimmed to the cases the page has to get
// right — a number with a reading and one nobody has read, an unowned number, a temp on a project, a project
// pointed at nothing, and an item held with no agent holding it.
// ------------------------------------------------------------------------------------------------------------

export function emptyTaskCounts(): Record<TaskStatus, number> {
  const out = {} as Record<TaskStatus, number>;
  for (const status of TaskStatus.options) out[status] = 0;
  return out;
}

export function structureProject(overrides: Partial<StructureProject> = {}): StructureProject {
  return {
    ...project(),
    agents: [{ id: ids.cmo, name: "Casey Morgan", temporary: false }],
    tasksByStatus: emptyTaskCounts(),
    ...overrides,
  };
}

/** The gate the platform sets, read from Studio: a number that has an owner and a reading. */
export function measuredKeyResult(overrides: Partial<KeyResult> = {}): KeyResult {
  return keyResult({
    id: ids.keyResult1,
    goalId: ids.childGoal,
    metric: "Subscribers",
    kind: "gate",
    unit: "count",
    current: 120,
    target: 500,
    dueDate: "2027-04-30",
    basis: { kind: "finding", id: ids.finding, note: "YouTube's published fan-funding tier" },
    measurement: { kind: "platform", cadence: "weekly", connectionId: ids.connection },
    owner: { kind: "agent", id: ids.cmo },
    latestProgress: { value: 120, at, source: "platform" },
    ...overrides,
  });
}

/** The number nobody holds and nobody is reading, resting on a guess whose fact has since moved. */
export function unownedKeyResult(overrides: Partial<KeyResult> = {}): KeyResult {
  return keyResult({
    id: ids.keyResult2,
    goalId: ids.childGoal,
    position: 1,
    metric: "Average watch-through",
    kind: "leading",
    unit: "%",
    current: 0,
    target: 55,
    dueDate: "2027-04-30",
    basis: { kind: "assumption", id: ids.assumption, note: "Ten hours a week yields one finished video" },
    measurement: { kind: "platform", cadence: "weekly", connectionId: null },
    owner: null,
    unmeasured: true,
    stale: true,
    latestProgress: null,
    ...overrides,
  });
}

function structureNode(over: Partial<StructureNode> & { goal: StructureNode["goal"] }): StructureNode {
  return { keyResults: [], projects: [], ...over };
}

const treeNode = (over: Partial<GoalTreeNode> & Pick<GoalTreeNode, "id" | "slug" | "title">): GoalTreeNode => ({
  description: "",
  status: "active",
  targetDate: null,
  keyResults: [],
  children: [],
  ...over,
});

export function objectiveStructure(overrides: Partial<ObjectiveStructure> = {}): ObjectiveStructure {
  return {
    objective: goalDetail({ title: "Launch video 1", targetDate: "2026-12-01", description: DRAFT_DECISION }),
    decision: { decision: "clarified", note: "You said a channel runners come back to; I read that as subscribers who watch more than one video." },
    counts: {
      subObjectives: 2,
      keyResults: 3,
      keyResultsOnFindings: 1,
      projectsByStatus: { planned: 1, active: 1, completed: 1, cancelled: 0 },
      openWithBoss: 2,
    },
    nodes: [
      structureNode({
        goal: treeNode({
          id: ids.childGoal,
          slug: "partner-programme",
          title: "Earn a place in the Partner Programme",
          description: "The channel cannot pay for itself until the platform lets it",
          targetDate: "2027-04-30",
        }),
        keyResults: [measuredKeyResult(), unownedKeyResult()],
        projects: [
          structureProject({
            name: "Launch the channel",
            status: "active",
            goalId: ids.childGoal,
            keyResultId: ids.keyResult1,
            startDate: "2026-10-27",
            targetDate: "2026-11-12",
            deliverable: "A live channel and video one",
            tasksByStatus: { ...emptyTaskCounts(), done: 1, in_progress: 1, blocked: 2 },
          }),
        ],
      }),
      structureNode({
        goal: treeNode({ id: ids.leafGoal, slug: "a-week-in-hand", title: "Keep a week of videos in hand", description: "Nothing slips when next week is already shot" }),
        keyResults: [keyResult({ id: ids.keyResult3, goalId: ids.leafGoal, metric: "Videos published", unit: "/wk", target: 2, kind: "lagging", owner: null })],
        projects: [
          structureProject({
            id: ids.project2,
            key: "PITCH",
            name: "Pitch the ten brands",
            status: "planned",
            goalId: ids.leafGoal,
            keyResultId: null,
            startDate: null,
            targetDate: null,
            deliverable: "A media kit, ten named contacts and what each will pay",
            agents: [
              { id: ids.cmo, name: "Casey Morgan", temporary: false },
              { id: ids.temp, name: "Rafa Linde", temporary: true },
            ],
            tasksByStatus: { ...emptyTaskCounts(), todo: 3 },
          }),
        ],
      }),
    ],
    objectiveProjects: [
      structureProject({
        id: ids.project3,
        key: "MON",
        name: "What it takes to monetise this channel",
        status: "completed",
        goalId: null,
        keyResultId: null,
        startDate: "2026-10-24",
        targetDate: "2026-10-24",
        deliverable: "Nine facts with sources and five named guesses",
        tasksByStatus: { ...emptyTaskCounts(), done: 2 },
      }),
    ],
    openWithBoss: [
      { kind: "task", id: ids.task1, identifier: "ACME-3", title: "YouTube Studio access", agentName: "Casey Morgan", blockedCode: "question_pending", sinceDays: 3 },
      { kind: "project", id: ids.project2, identifier: "PITCH", title: "Your route inventory", agentName: null, blockedCode: null, sinceDays: 0 },
    ],
    inFlight: [
      { taskId: ids.task2, identifier: "ACME-2", title: "Lock the 20-video slate", agentName: "Casey Morgan", dueDate: "2026-10-30", blockedCode: null },
      { taskId: ids.task3, identifier: "OPS-1", title: "Size the search demand", agentName: "Rafa Linde", dueDate: null, blockedCode: null },
    ],
    ...overrides,
  };
}

/**
 * Everything the objective page asks for: the slug resolved to an id, the structure under that id, and the two
 * company reads an owner chip makes. `GET /goals/by-slug/{slug}` is how the route's slug becomes the id the
 * structure endpoint is addressed by.
 */
export function objectiveStructureRoutes(body: ObjectiveStructure = objectiveStructure()): MockRoute[] {
  return [
    { path: api(`/companies/${ids.company}/goals/by-slug/${body.objective.slug}`), body: body.objective },
    { path: api(`/companies/${ids.company}/goals/${body.objective.id}/structure`), body },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer()] } },
    { path: api("/me"), body: me() },
  ];
}
