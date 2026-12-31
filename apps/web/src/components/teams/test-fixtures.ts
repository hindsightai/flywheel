import { PACING_DEFAULTS, type Agent, type Artifact, type BusinessFunction, type BusinessFunctionPlan, type DashboardLayout, type FunctionDashboardLifecycle, type CommitmentSlotDay, type CommitmentSlotView, type DeliverableType, type Improvement, type KindTools, type Kpi, type KpiReading, type Measure, type Pipeline, type Routine, type RoutineRun, type Rule, type SetupChange, type Solution, type Task, type TaskInteraction, type Team, type TraitName, type WaitingGroup, type WaitingQuestion, type WorkProductDetail, type WorkProductListItem } from "@hindsightai/shared";
import { agent, api, ids, interaction, task } from "@test/fixtures";
import type { MockRoute } from "@test/mock-fetch";
import { pipeline, pipelineId } from "@/components/pipelines/test-fixtures";

export const teamIds = {
  video: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f01",
  marketing: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02",
};

export const functionIds = {
  shorts: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f11",
  sre: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f12",
  invoices: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f13",
};

export const typeIds = {
  shortVideo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f21",
  factSheet: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f22",
  invoice: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f23",
};

export const measureIds = {
  views: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa1",
  watched: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa2",
  engaged: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa3",
};

export const kpiIds = {
  views: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fb1",
  watched: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fb2",
  engaged: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fb3",
};

export const deliverableTaskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f31";
export const approvalId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41";
export const assetId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f51";
export const outputTaskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61";

const at = "2026-10-28T09:00:00.000Z";

export const team = (overrides: Partial<Team> = {}): Team => ({
  id: teamIds.video,
  companyId: ids.company,
  name: "Video Production",
  slug: "video-production",
  previousSlugs: [],
  slugSetByHand: false,
  leadAgentId: null,
  leadAgentName: null,
  agentIds: [ids.cmo],
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

export const deliverableType = (overrides: Partial<DeliverableType> = {}): DeliverableType => ({
  id: typeIds.shortVideo,
  businessFunctionId: functionIds.shorts,
  key: "short-video",
  label: "Short video",
  fields: [],
  completedBy: "publish",
  deliverableMedia: null,
  maxBytes: null,
 
  isDeliverable: true,
  pipelineId: null,
  resultAfterHours: null,
  createdAt: at,
  ...overrides,
});

/** A type the function tracks but never sends out. Tasks of this type are work products. */
export const workProductType = (): DeliverableType => deliverableType({ id: typeIds.factSheet, key: "fact-sheet", label: "Fact sheet", completedBy: null, isDeliverable: false, deliverableMedia: null });

export const businessFunction = (overrides: Partial<BusinessFunction> = {}): BusinessFunction => ({
  id: functionIds.shorts,
  companyId: ids.company,
  teamId: teamIds.video,
  name: "Example channel",
  slug: "example-channel",
  solutionKey: "run-a-youtube-channel",
  status: "running",
  pipelineId: null,
  traits: { reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false },
  deliverableTypes: [deliverableType(), workProductType()],
  commitment: {
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71",
    businessFunctionId: functionIds.shorts,
    kind: "clock_slot",
    times: ["08:00", "18:00"],
    timezone: "America/Chicago",
    count: null,
    periodMinutes: null,
    withinMinutes: null,
    wipCap: 8,
    createdAt: at,
    updatedAt: at,
  },
  standingTaskId: null,
  leadAgentId: null,
  milestones: [],
  gettingStarted: [],
  pacing: { ...PACING_DEFAULTS },
  resultReaderAgentId: null,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

/** One clock slot that passed. Skipped at 08:00 Chicago on 28 October 2026 unless a test says otherwise. */
export const commitmentSlot = (overrides: Partial<CommitmentSlotView> = {}): CommitmentSlotView => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91",
  businessFunctionId: functionIds.shorts,
  slotAt: "2026-10-28T13:00:00.000Z",
  status: "skipped",
  taskId: null,
  taskTitle: null,
  reason: "Nothing approved",
  createdAt: at,
  ...overrides,
});

/** One day of slots as the server answers it. Empty, with no record, unless a test fills it. */
export const commitmentSlotDay = (overrides: Partial<CommitmentSlotDay> = {}): CommitmentSlotDay => ({
  day: "2026-10-28",
  timezone: "America/Chicago",
  slots: [],
  since: null,
  totals: { skipped: 0, filled: 0 },
  ...overrides,
});

/** The same function with its stages drawn. The Task Board reads the pipeline, so a function without one has no board. */
export const stagedFunction = (overrides: Partial<BusinessFunction> = {}): BusinessFunction => businessFunction({ pipelineId, ...overrides });

export const routineIds = {
  dailyStart: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc1",
  studioReading: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc2",
};

export const routine = (overrides: Partial<Routine> = {}): Routine => ({
  id: routineIds.dailyStart,
  documentIds: [],
  name: "Daily start",
  description: "The Producer plans the day.",
  instructions: "Plan the day.",
  taskTitle: "Plan {date}",
  agentId: ids.cmo,
  agentName: "Producer",
  businessFunctionId: functionIds.shorts,
  priority: 0,
  enabled: true,
  skipWhenOpen: true,
  onOverlap: "skip",
  onMissed: "skip",
  skipWhenQuiet: false,
  keptKey: null,
  skills: [],
  triggers: [],
  lastRun: null,
  nextDueAt: null,
  late: false,
  lateSince: null,
  revisionCount: 1,
  createdBy: null,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

export const routineRun = (overrides: Partial<RoutineRun> = {}): RoutineRun => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd1",
  routineId: routineIds.dailyStart,
  routineName: "Daily start",
  triggerId: null,
  trigger: "schedule",
  outcome: "materialised",
  taskId: null,
  taskIdentifier: null,
  taskStatus: null,
  summary: null,
  detail: "Started one video.",
  startedBy: null,
  createdAt: at,
  ...overrides,
});

/** A function that produces nothing. Zero is a real answer: it is judged by its numbers alone. */
export const sreFunction = (): BusinessFunction =>
  businessFunction({ id: functionIds.sre, name: "Keep the site up", slug: "keep-the-site-up", deliverableTypes: [], commitment: null });

/**
 * The same function, with one trait answered the other way.
 *
 * A test flips one answer and holds the rest of the function equal, which proves the screen reads that
 * trait and nothing else about the function.
 */
export const withTrait = (fn: BusinessFunction, trait: TraitName, yes: boolean): BusinessFunction => ({ ...fn, traits: { ...fn.traits, [trait]: yes } });

/** A type a function tracks and never sends out: one invoice is chased until it is paid, and nobody looks at it. */
export const invoiceType = (): DeliverableType =>
  deliverableType({ id: typeIds.invoice, businessFunctionId: functionIds.invoices, key: "invoice", label: "Invoice", completedBy: null, isDeliverable: false, deliverableMedia: null });

/** A function with the four case answers: hundreds of alike tasks, each waiting on somebody outside, and nothing reviewed. */
export const caseFunction = (overrides: Partial<BusinessFunction> = {}): BusinessFunction =>
  businessFunction({
    id: functionIds.invoices,
    name: "Collect what we are owed",
    slug: "collect-what-we-are-owed",
    solutionKey: "order-to-cash",
    traits: { reviewableOutput: false, owedToAPerson: true, hasStages: true, waitsOutside: true, hasWindow: false, hasArms: false, manyInstances: true },
    deliverableTypes: [invoiceType()],
    commitment: null,
    ...overrides,
  });

/** A task of a function: no agent, no due date, no priority, made by the person. Open in `todo` unless a test says otherwise. */
export const workTask = (overrides: Partial<Task> = {}): Task =>
  task({ priority: 0, assignee: null, dueDate: null, description: "", createdAt: at, updatedAt: at, ...overrides });

/**
 * One invoice, which the customer's accounts payable team has held since 20 October 2026.
 *
 * The party and the date are the task's own two fields, and it carries no blocker. A customer holding an
 * invoice is not written down as something we did.
 */
export const invoice = (overrides: Partial<Task> = {}): Task =>
  workTask({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f35",
    identifier: "CASH-114",
    title: "Invoice 2041 to Trellis Foods",
    businessFunctionId: functionIds.invoices,
    waitingOn: "Trellis Foods accounts payable",
    waitingSince: "2026-10-20T09:00:00.000Z",
    ...overrides,
  });

/** The Ford video: a deliverable task that is done, so it went out. Its video names this task. */
export const deliverable = (overrides: Partial<Task> = {}): Task =>
  workTask({
    id: deliverableTaskId,
    identifier: "MEDA-387",
    title: "Ford's $5 day came with home inspectors",
    businessFunctionId: functionIds.shorts,
    status: "done",
    completedAt: at,
    ...overrides,
  });

export const workProduct = (overrides: Partial<Task> = {}): Task =>
  workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f32", identifier: "MEDA-388", title: "Fact sheet for the Ford video", businessFunctionId: functionIds.shorts, ...overrides });

/** The `approve` request a rule opened to hold the Ford video before it goes out. Still pending. */
export const sendOutRequest = (overrides: Partial<TaskInteraction> = {}): TaskInteraction =>
  interaction({
    id: approvalId,
    taskId: deliverableTaskId,
    kind: "approve",
    title: "Send out the Ford video",
    payload: { title: "Send out the Ford video", effect: { kind: "send_out", taskId: deliverableTaskId } },
    requestedByAgentId: ids.cmo,
    ...overrides,
  });

export const waitingGroup = (overrides: Partial<WaitingGroup> = {}): WaitingGroup => ({
  businessFunctionId: functionIds.shorts,
  businessFunctionName: "Example channel",
  businessFunctionSlug: "example-channel",
  businessFunctionStatus: "running",
  teamId: teamIds.video,
  questions: [waitingQuestion({ id: approvalId, kind: "approve", title: "Send out the Ford video", taskId: deliverableTaskId, taskIdentifier: "MEDA-387", taskTitle: "Ford's $5 day came with home inspectors" })],
  rules: [],
  signIns: [],
  ...overrides,
});

/** A question on a task, as the queue answers it. */
export const waitingQuestion = (overrides: Partial<WaitingQuestion> = {}): WaitingQuestion => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b71",
  kind: "questions",
  // The verb follows the kind unless a test names it.
  verb: overrides.kind === "approve" ? "approve" : "answer",
  readFirst: false,
  reads: null,
  documentId: null,
  title: "Which pages name the price?",
  held: null,
  taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b61",
  taskIdentifier: "ACME-21",
  taskTitle: "Read the pages",
  businessFunctionId: functionIds.shorts,
  agentId: ids.cmo,
  agentName: "Producer",
  since: at,
  ageSeconds: 0,
  ...overrides,
});

/**
 * One of each thing that can sit in front of a person, and what each screen must count: 2.
 *
 * A deliverable a rule holds is in review, and the queue holds its approval. A question an agent asked on a
 * second task is in the queue. A deliverable the person sent back waits on its agent, so the server leaves it
 * out of the queue, and it is open on the board with no ask.
 */
export function oneOfEach(): { tasks: Task[]; groups: WaitingGroup[] } {
  const held = deliverable({ status: "in_review", completedAt: null, title: "Mem0 battlecard", assignee: { kind: "agent", id: ids.cmo } });
  const asked = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b61", identifier: "ACME-21", title: "Read the Zep pages", status: "in_progress", assignee: { kind: "agent", id: ids.cmo } });
  const sentBack = deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b31", identifier: "MEDA-390", title: "Letta battlecard", status: "in_progress", completedAt: null, assignee: { kind: "agent", id: ids.cmo } });
  const approval = waitingQuestion({ id: approvalId, kind: "approve", title: "Send out the battlecard", taskId: held.id, taskIdentifier: held.identifier, taskTitle: held.title });
  const question = waitingQuestion({ taskId: asked.id, taskIdentifier: asked.identifier, taskTitle: asked.title });
  return { tasks: [held, asked, sentBack], groups: [waitingGroup({ questions: [approval, question] })] };
}

export const videoArtifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f81",
  kind: "video",
  title: "Ford's $5 day",
  asset: { id: assetId, filename: "ford.mp4", contentType: "video/mp4", byteSize: 15_100_000, createdBy: null, createdAt: at, url: `/api/v1/assets/${assetId}/content` },
  documentId: null,
  body: null,
  preview: null,
  taskId: deliverableTaskId,
  taskIdentifier: "MEDA-387",
  taskTitle: "Ford's $5 day came with home inspectors",
  workProductId: null,
  producedByRunId: null,
  producedByAgentId: null,
  producedByAgentName: null,
  createdAt: at,
  ...overrides,
});

/** Enough of the catalog entry for a screen: the numbers it reports, and the account it publishes through. */
export const solution = (overrides: Partial<Solution> = {}): Solution =>
  ({
    key: "run-a-youtube-channel",
    identity: { name: "Run a YouTube channel", functionName: "YouTube channel", oneLine: "Publish a short video every day.", forWho: "A company with a channel", category: "marketing", icon: "", variables: [] },
    tracks: { key: "short-video", label: "Short video", fields: [], completedBy: "publish", deliverableMedia: null, maxBytes: null, resultAfterHours: null },
    produces: [],
    behavesLike: "artifact",
    steps: [{ key: "build", name: "Build", description: "", ownerRole: "editor", next: [], skill: null }],
    promises: null,
    reports: [
      { name: "Video views", does: "", source: "connector", from: "YouTube Studio", origin: null, readAt: "07:00", unit: "count", better: "higher" },
      { name: "Average percent watched", does: "", source: "connector", from: "YouTube Studio", origin: null, readAt: "07:00", unit: "percent", better: "higher" },
      { name: "Engaged views", does: "", source: "count", from: "video rows", origin: null, readAt: null, unit: "count", better: "higher" },
    ],
    rules: [{ text: "Hold every short video for my approval before it goes out.", act: "send_out_deliverable" }],
    roles: [{ key: "editor", name: "Editor", title: "Editor", role: "general", count: 1, models: ["opus"], effort: "medium", lead: true, canHire: false, job: "Build the video", why: "", charter: "Build it.", toolsDenied: [] }],
    skills: [],
    routines: [],
    suggestedRoutines: [],
    knowledge: null,
    documents: [{ key: "channel-recipe", title: "The channel recipe", writtenByRoles: ["editor"], writtenByTeamLead: false, writtenByThePerson: true, template: "" }],
    northStar: null,
    pacing: null,
    gettingStarted: [],
    outputs: [],
    firstOutputWithin: "",
    deliveries: [],
    startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [{ key: "youtube", label: "YouTube", level: "required", unlocks: "The uploads.", fallback: "", purpose: "Upload, schedule, comments", kind: "video-hosting", suggested: "youtube" }] },
    ...overrides,
    /*
     * No cast here, on purpose.
     *
     * A cast hid every missing field. Add one to `Solution` and `tsc` stayed quiet here, while `Solution.parse`
     * refused this object at run time and every screen that reads a solution failed at once. P6 added
     * `identity.category` that way, and later work added four more fields the same way: typecheck
     * passed, six web suites went red. Without the cast `tsc` names the missing field.
     */
  });

/** A catalog entry with nothing in it but its key: what a screen reads for a function from another solution. */
export const otherSolution = (key: string): Solution =>
  solution({ key, identity: { name: key, functionName: key, oneLine: "", forWho: "", category: "marketing", icon: "", variables: [] }, reports: [], rules: [], documents: [], startingWork: { asksWhatToDo: false, jobs: [], asks: [], connections: [] } });

export const measure = (overrides: Partial<Measure> = {}): Measure => ({
  better: "higher",
  id: measureIds.views,
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  key: "video-views",
  name: "Video views",
  unit: "count",
  source: "browser",
  from: "YouTube Studio",
  // A number read in the browser names the page it is read on. The other three sources have no page.
  origin: "https://studio.youtube.com",
  readAtClock: "07:00",
  timezone: "America/Chicago",
  settleDays: 0,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

export const kpi = (overrides: Partial<Kpi> = {}): Kpi => ({
  id: kpiIds.views,
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  key: "video-views",
  name: "Video views",
  measureId: measureIds.views,
  windowDays: 7,
  combine: "latest",
  ratioDenominatorMeasureId: null,
  dependsOn: [],
  target: null,
  baseline: null,
  baselineAt: null,
  targetBy: null,
  position: 0,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

/**
 * One tile's worth of server answer: the KPI, the measure behind it, and what it reads.
 *
 * The reading defaults to the state every tile is in before a fact is written: a null value, no time, and
 * unverified. A test that wants a number passes its own reading.
 */
export const kpiReading = (overrides: Partial<KpiReading> = {}): KpiReading => ({
  kpi: kpi(),
  measureKey: "video-views",
  measureName: "Video views",
  unit: "count",
  from: "YouTube Studio",
  reading: { value: null, readAt: null, source: null, verified: false, factCount: 0 },
  ...overrides,
});

/** The three numbers the YouTube solution declares: two read from a page, one counted from our own rows. */
export const youtubeMeasures = (): Measure[] => [
  measure(),
  measure({ id: measureIds.watched, key: "average-percent-watched", name: "Average percent watched", unit: "percent" }),
  measure({ id: measureIds.engaged, key: "engaged-views", name: "Engaged views", source: "count", from: "video rows", origin: null, readAtClock: null }),
];

export const youtubeReadings = (): KpiReading[] => [
  kpiReading(),
  kpiReading({ kpi: kpi({ id: kpiIds.watched, key: "average-percent-watched", name: "Average percent watched", measureId: measureIds.watched, position: 1 }), measureKey: "average-percent-watched", measureName: "Average percent watched", unit: "percent" }),
  kpiReading({ kpi: kpi({ id: kpiIds.engaged, key: "engaged-views", name: "Engaged views", measureId: measureIds.engaged, position: 2 }), measureKey: "engaged-views", measureName: "Engaged views", from: "video rows" }),
];

/**
 * Every route the team screens read, with one team, one function, one published deliverable and one ask.
 *
 * The screens share four queries, so one route table answers the rail, the dashboard, the queue and the
 * gallery. A test that wants a different shape passes its own rows over the top.
 */
/** Task 9.5: the plan of a function whose lead has not written it yet. */
export const noPlan = (businessFunctionId: string = functionIds.shorts): BusinessFunctionPlan => ({
  businessFunctionId,
  document: null,
  acceptedAt: null,
  acceptedRevisionNumber: null,
  request: null,
});

export const lifecycleFixture = (id = functionIds.shorts): FunctionDashboardLifecycle => ({
  businessFunctionId: id,
  phase: "ongoing",
  lead: null,
  steps: [],
  currentTask: null,
  firstDelivery: null,
  requests: [],
  findings: [],
  plan: { documentId: null, taskIdentifier: null, status: "accepted", acceptedAt: "2026-11-01T00:00:00Z" },
  startedWork: { kind: "task", id, at: "2026-11-01T01:00:00Z" },
});

export const layoutFixture = (rich = false): DashboardLayout => ({
  revision: 1,
  issues: [],
  available: {
    metrics: [
      {
        ref: { kind: "kpi", id: kpiIds.views },
        key: "video-views",
        name: "Video views",
        primary: false,
        unit: "count",
        currency: null,
        periodDays: 1,
        timezone: "UTC",
        subject: "work_product",
        typeKey: "short-video",
        calculation: "latest",
      },
    ],
    types: [],
  },
  definition: rich
    ? {
        width: "wide",
        sections: [
          {
            id: "results",
            kind: "tabs",
            title: "Channel performance",
            defaultTab: "overview",
            tabs: [
              {
                id: "overview",
                label: "Channel overview",
                layout: "primary-aside",
                widgetIds: ["views", "subscribers"],
                asideTitle: "Latest readings",
              },
              { id: "published", label: "Published videos", layout: "stack", widgetIds: ["inventory"] },
            ],
          },
          { id: "gallery-section", kind: "widgets", widgetIds: ["gallery"] },
        ],
        widgets: [
          {
            id: "views",
            kind: "trend",
            title: "Daily views",
            series: [{ kind: "measure", id: measureIds.views }],
            chart: "bar",
            periodDays: 30,
            periodOptions: [7, 30],
          },
          { id: "subscribers", kind: "latest", title: "Subscribers", series: { kind: "measure", id: measureIds.watched } },
          {
            id: "inventory",
            kind: "inventory",
            title: "Published videos",
            typeId: typeIds.shortVideo,
            filter: "published",
            view: "table",
            pageSize: 10,
            itemLabel: "Video",
            emptyText: "No published videos yet.",
            description: "Latest available readings per video. A dash means no reading has been recorded.",
            columns: [{ kind: "metric", series: { kind: "kpi", id: kpiIds.views } }],
          },
          {
            id: "gallery",
            kind: "inventory",
            title: "What the team made",
            typeId: typeIds.shortVideo,
            filter: "all",
            view: "cards",
            previewOnly: true,
            pageSize: 12,
            columns: [],
          },
        ],
      }
    : { width: "reading", showStrategy: true, widgets: [], sections: [{ id: "results", title: "Team outcome", kind: "widgets", widgetIds: [] }] },
});

export function teamRoutes(
  options: {
    richLayout?: boolean;
    teams?: Team[];
    functions?: BusinessFunction[];
    /** Every task under a function. The board, the gallery and setup read these. */
    tasks?: Task[];
    groups?: WaitingGroup[];
    artifacts?: Artifact[];
    /** The KPI readings of each function, by function id. A function left out answers no readings. */
    readings?: Record<string, KpiReading[]>;
    /** The measures of each function, by function id. */
    measures?: Record<string, Measure[]>;
    /** Today's slots of each function, by function id. A function left out answers an empty day. */
    slots?: Record<string, CommitmentSlotDay>;
    /** The company's pipelines. The Task Board draws one column per stage of the chosen function's pipeline. */
    pipelines?: Pipeline[];
    routines?: Routine[];
    runs?: RoutineRun[];
    /** The organization's agents. The team's own are the ones whose ids its `agentIds` names. */
    agents?: Agent[];
    /** Fields to change on the video solution the functions read. */
    solution?: Partial<Solution>;
    /** The tasks whose `approve` request the person sent back for a change. */
    changing?: string[];
    /** The organization's current rules. A list for a function answers that function's rules and the rules for every team. */
    rules?: Rule[];
    /** The setup changes of each team, by team id. A team left out has none. */
    setupChanges?: Record<string, SetupChange[]>;
    /** Task 9.5: the plan of each function, by function id. A function left out answers a plan the lead has not written. */
    plans?: Record<string, BusinessFunctionPlan>;
    /** Part 1: the ways to do better of the organization. Each function's list is its own share of them. */
    improvements?: Improvement[];
    /** Spec 2026-11-03: the organization's work products. The list route filters them as the server does. */
    workProducts?: WorkProductListItem[];
    /** The work products a page opens one at a time. */
    workProductDetails?: WorkProductDetail[];
    /** The tools of each connector kind, by kind key. A kind left out answers no tools, so nothing is connected. */
    kindTools?: Record<string, KindTools>;
  } = {},
): MockRoute[] {
  const items = options.tasks ?? [deliverable(), workProduct()];
  const artifacts = options.artifacts ?? [videoArtifact()];
  const functions = options.functions ?? [businessFunction()];
  const readings = options.readings ?? { [functionIds.shorts]: youtubeReadings() };
  const measures = options.measures ?? { [functionIds.shorts]: youtubeMeasures() };
  const slots = options.slots ?? {};
  const improvements = options.improvements ?? [];
  const workProducts = options.workProducts ?? [];
  // The list filters of `GET /work-products`, read from the query as the server reads them.
  const listed = (url: string): WorkProductListItem[] => {
    const query = new URL(url, "http://localhost").searchParams;
    const teamOf = (item: WorkProductListItem) => functions.find((fn) => fn.id === item.function.id)?.teamId ?? null;
    const matching = workProducts.filter((item) => {
      if (query.get("order") === "dashboard" && item.stopReason !== null) return false;
      const out = item.sentOutAt !== null || item.closedAt !== null;
      if (query.get("open") === "true" && out) return false;
      if (query.get("open") === "false" && !out) return false;
      if (query.get("published") === "true" && item.outcome?.status !== "published") return false;
      if (query.get("sentOut") === "true" && item.sentOutAt === null) return false;
      if (query.has("teamId") && teamOf(item) !== query.get("teamId")) return false;
      if (query.has("functionId") && item.function.id !== query.get("functionId")) return false;
      if (query.has("typeId") && item.type.id !== query.get("typeId")) return false;
      return true;
    });
    if (query.get("order") === "dashboard") {
      const rank = (item: WorkProductListItem) => item.flags.waitingOnYou ? 0 : item.preview?.mediaArtifactId ? 1 : 2;
      matching.sort((a,b) => rank(a)-rank(b) || b.updatedAt.localeCompare(a.updatedAt));
    }
    const offset = Number(query.get("offset") ?? 0);
    return matching.slice(offset, offset + Number(query.get("limit") ?? workProducts.length));
  };
  return [
    { path: api(`/companies/${ids.company}/teams/work-counts`), body: { items: (options.teams ?? [team()]).map(team => {
      const own = workProducts.filter(item => functions.find(fn => fn.id === item.function.id)?.teamId === team.id);
      return { teamId: team.id, boardCount: 0, workCount: own.filter(item => (item.outcome?.open ?? (!item.closedAt && !item.sentOutAt))).length, publishedCount: own.filter(item => item.outcome?.status === "published").length };
    }) } },
    ...(options.workProductDetails ?? []).map((detail) => ({ path: api(`/companies/${ids.company}/work-products/${detail.id}`), body: detail })),
    { path: new RegExp(`^${api(`/companies/${ids.company}/work-products`)}(\\?|$)`), body: (_: unknown, url: string) => ({ items: listed(url) }) },
    { path: api(`/companies/${ids.company}/improvements`), body: { items: improvements } },
    {
      path: new RegExp(`^${api(`/companies/${ids.company}/connector-kinds/`)}[^/]+/tools`),
      body: (_: unknown, url: string) => {
        const kind = decodeURIComponent(new URL(url, "http://localhost").pathname.split("/connector-kinds/")[1]!.split("/")[0]!);
        return options.kindTools?.[kind] ?? { kind, label: kind, tools: [] };
      },
    },
    { path: api(`/companies/${ids.company}/teams`), body: { items: options.teams ?? [team()] } },
    { path: api(`/companies/${ids.company}/business-functions`), body: { items: functions } },
    { path: new RegExp(`^${api(`/companies/${ids.company}/tasks/board`)}`), body: { items, nextCursor: null } },
    { path: functionTasksPath, body: { items, nextCursor: null } },
    ...(options.teams ?? [team()]).map((row) => ({ path: `${functionTasksPath}&teamId=${row.id}`, body: { items, nextCursor: null } })),
    { path: api(`/companies/${ids.company}/mailbox/conversations`), body: { items: [{
      id: ids.task1, kind: "private", introductionFor: null, subject: "Your update", preview: "", role: "Editor",
      agentId: ids.writer, team: "Video Production", teamSlug: "video-production", updatedAt: "2026-12-03T12:00:00Z", unread: true,
    }, {
      id: ids.writer, kind: "request", subject: "Review the draft", preview: "", ownerAgentId: ids.writer,
      sender: { kind: "agent", id: ids.writer, role: "Editor", team: "Video Production" }, sourceTaskId: null,
      teamSlug: "video-production", updatedAt: "2026-12-02T12:00:00Z", unread: false, needsAction: true,
    }] } },
    {path:api(`/companies/${ids.company}/mailbox`),body:{rows:[],needsActionCount:(options.groups??[waitingGroup()]).reduce((n,g)=>n+g.questions.length+g.rules.length+g.signIns.length,0)}},
    { path: api(`/companies/${ids.company}/waiting`), body: { groups: options.groups ?? [waitingGroup()], changeRequestedTaskIds: options.changing ?? [] } },
    { path: api(`/companies/${ids.company}/artifacts`), body: { items: artifacts, groups: [], total: artifacts.length } },
    { path: api(`/companies/${ids.company}/pipelines`), body: { items: options.pipelines ?? [pipeline()] } },
    { path: api(`/companies/${ids.company}/routines`), body: { items: options.routines ?? [routine()] } },
    { path: api(`/companies/${ids.company}/routine-runs`), body: { items: options.runs ?? [routineRun()] } },
    { path: api(`/companies/${ids.company}/agents`), body: { items: options.agents ?? [agent()] } },
    { path: rulesPath, body: (_: unknown, url: string) => ({ items: rulesOf(options.rules ?? [], url) }) },
    {
      path: new RegExp(`^${api(`/companies/${ids.company}/teams`)}/[0-9a-f-]+/setup-changes$`),
      body: (_: unknown, url: string) => ({ items: options.setupChanges?.[url.split("/").at(-2) ?? ""] ?? [] }),
    },
    // A function with a pipeline reads its documents. A test that needs one puts its own route first.
    { path: new RegExp(`^${api(`/companies/${ids.company}/documents`)}\\?ownerKind=pipeline&`), body: { items: [] } },
    // One route per solution the functions came from, so a second function reads its own entry rather than the video one.
    ...[...new Set(["run-a-youtube-channel", ...functions.map((fn) => fn.solutionKey)])].map((key) => ({ path: api(`/solutions/${key}`), body: key === "run-a-youtube-channel" ? solution(options.solution) : otherSolution(key) })),
    // The routes of each function: its numbers, its measures, its slots today, its progress, its decisions, its plan and its ways to do better.
    // One function never reads another function's numbers or slots.
    ...functions.flatMap((fn) => [
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-lifecycle`), body: lifecycleFixture(fn.id) },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/dashboard-layout`), body: layoutFixture(options.richLayout) },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/kpis`), body: { items: readings[fn.id] ?? [] } },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/measures`), body: { items: measures[fn.id] ?? [] } },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/slots`), body: slots[fn.id] ?? commitmentSlotDay() },
      // Task 4.4: no measures and no changes. `team-progress.test.tsx` draws the chart.
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/progress`), body: { businessFunctionId: fn.id, from: "2026-10-03", to: "2026-11-01", choice: null, measures: [], changes: [], northStar: null, goals: [], hypotheses: [], nextStartsAt: null } },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/decisions`), body: { items: [], decisions: 0, gains: 0, windowDays: 28 } },
      // Task 9.5: no plan yet. `plan.test.tsx` draws the plan.
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/plan`), body: options.plans?.[fn.id] ?? noPlan(fn.id) },
      { path: api(`/companies/${ids.company}/business-functions/${fn.id}/improvements`), body: { items: improvements.filter((item) => item.businessFunctionId === fn.id) } },
    ]),
  ];
}

/**
 * Part 1: one way to do better. A recommended tool of the video function, on its own connect task.
 */
export const improvement = (overrides: Partial<Improvement> = {}): Improvement => ({
  kind: "connection",
  taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa1",
  identifier: "MEDA-410",
  businessFunctionId: functionIds.shorts,
  label: "Search Console",
  connectorKind: "search-performance",
  unlocks: "Real positions and clicks for each query.",
  fallback: "The team builds the baseline from web search.",
  why: null,
  cost: null,
  createdAt: "2026-10-30T09:00:00.000Z",
  ...overrides,
});

/** The one read of the tasks the team screens show: every task of a function, and the tasks with no function an agent of a team holds. */
export const functionTasksPath = api(`/companies/${ids.company}/tasks?teamWork=true&limit=200`);

export const ruleIds = {
  entry: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01",
  guardrail: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02",
  person: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03",
  proposal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04",
  earlier: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a05",
  accepted: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a06",
};

/** A current rule of the video function, from the person, held by the server. */
export const rule = (overrides: Partial<Rule> = {}): Rule => ({
  id: ruleIds.person,
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  text: "Hold every video for my approval before it goes out.",
  reason: null,
  act: "send_out_deliverable",
  setting: null,
  effect: "hold",
  tool: null,
  source: "person",
  status: "active",
  cleanInARow: 0,
  changesAsked: 0,
  lastOfferedAt: null,
  offers: [],
  offer: null,
  stageKey: null,
  roleKey: null,
  checkQuestion: null,
  replacesRuleId: null,
  retiredAt: null,
  createdBy: { kind: "user", id: ids.operator },
  createdAt: "2026-10-17T09:12:00.000Z",
  updatedAt: "2026-10-17T09:12:00.000Z",
  ...overrides,
});

/** The list route, with or without `?businessFunctionId=`. */
export const rulesPath = new RegExp(`^${api(`/companies/${ids.company}/rules`)}(\\?businessFunctionId=[0-9a-f-]+)?$`);

/** What the server answers a list: the function's rules and the rules for every team, or every rule with no function. */
export function rulesOf(rules: readonly Rule[], url: string): Rule[] {
  const functionId = new URL(url, "http://localhost").searchParams.get("businessFunctionId");
  return rules.filter((candidate) => functionId === null || candidate.businessFunctionId === null || candidate.businessFunctionId === functionId);
}
