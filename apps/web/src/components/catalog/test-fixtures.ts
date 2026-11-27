import { PACING_DEFAULTS, type BusinessFunction, type Solution, type SolutionSummary } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import type { MockRoute } from "@test/mock-fetch";

/**
 * Two solutions, written here rather than read from the catalog.
 *
 * The screen must work for any number of entries, so no test names a real key or counts the real catalog.
 * Another agent is writing twelve more solutions, and a fixture that read the live catalog would break on
 * each one.
 */

const at = "2026-10-28T09:00:00.000Z";

export const teamId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac01";
export const functionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac02";

export const summary = (overrides: Partial<SolutionSummary> = {}): SolutionSummary => ({
  key: "publish-a-daily-video",
  name: "Publish a daily video",
  oneLine: "Makes a short video every day and reports how it did.",
  category: "marketing",
  behavesLike: "artifact",
  roleCount: 3,
  routineCount: 1,
  measures: ["Video views", "Engaged views"],
  tools: ["youtube"],
  ...overrides,
});

/** A solution that produces something a person reviews. */
export const videoSolution = (overrides: Partial<Solution> = {}): Solution =>
  ({
    key: "publish-a-daily-video",
    identity: { name: "Publish a daily video", functionName: "Daily video", oneLine: "Makes a short video every day and reports how it did.", forWho: "A company with a channel", category: "marketing", icon: "", variables: [] },
    tracks: { key: "short-video", label: "Short video", fields: [], completedBy: "publish", deliverableMedia: null, maxBytes: null, filedBy: null, needsDocument: null, resultAfterHours: null },
    produces: [{ key: "short-video", label: "Short video", fields: [], completedBy: "publish", deliverableMedia: null, maxBytes: null, filedBy: null, needsDocument: null, resultAfterHours: null }],
    behavesLike: "artifact",
    tests: false,
    steps: [
      { key: "script", name: "Script", description: "", ownerRole: "producer", next: ["build"], skill: null },
      { key: "build", name: "Build", description: "", ownerRole: "editor", next: [], skill: null },
    ],
    promises: { kind: "clock_slot", times: ["08:00", "18:00"], timezone: null, count: null, periodMinutes: null, withinMinutes: null, wipCap: 4 },
    reports: [
      { name: "Video views", does: "", source: "browser", from: "the studio", origin: "https://example.test/studio", readAt: "07:00", unit: "count", better: "higher" },
      { name: "Engaged views", does: "", source: "count", from: "video rows", origin: null, readAt: null, unit: "count", better: "higher" },
    ],
    rules: [{ text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" }],
    roles: [
      { key: "producer", name: "Producer", title: "Producer", role: "pm", count: 1, models: ["opus"], effort: "high", lead: true, canHire: false, job: "Owns the channel.", charter: "Own it.", toolsDenied: [] },
      { key: "editor", name: "Editor", title: "Editor", role: "general", count: 2, models: ["opus", "sonnet"], effort: "medium", lead: false, canHire: false, job: "Builds the video.", charter: "Build it.", toolsDenied: [] },
    ],
    skills: [{ slug: "writing-a-hook", roles: ["producer"] }],
    routines: [],
    documents: [],
    mission: "# Mission",
    memory: null,
    pacing: null,
    strategies: [],
    outputs: [],
    firstOutputWithin: "",
    deliveries: [],
    goals: [
      { key: "grow", label: "Grow the channel", detail: "More views each day.", northStar: { statement: "The channel gets more views each day.", measureKey: "video-views", doneValue: 1000 }, shows: [], omits: ["what-you-sell"], defaults: {} },
      { key: "sell", label: "Sell what I make", detail: "Videos that point to the offer.", northStar: { statement: "Viewers go on to the offer.", measureKey: "engaged-views", doneValue: null }, shows: ["what-you-sell"], omits: [], defaults: { "which-format": "long" } },
    ],
    northStar: {
      measures: [
        { key: "video-views", definition: "Each view." },
        { key: "engaged-views", definition: "Each view that lasts." },
      ],
    },
    startingWork: {
      asks: [
        { key: "what-it-is-about", title: "What is the channel about?", detail: "", field: { kind: "text" }, required: false, default: "The Researcher picks the subject.", leadDecides: true },
        { key: "which-format", title: "Shorts or long form?", detail: "", field: { kind: "choice", options: [{ key: "short", label: "Shorts" }, { key: "long", label: "Long form" }] }, required: false, default: "short", leadDecides: false },
        { key: "what-you-sell", title: "What do you sell?", detail: "", field: { kind: "text" }, required: false, default: "The lead finds the offer.", leadDecides: true },
      ],
      jobs: [{ key: "verify-the-phone", title: "Verify the phone number of the channel", detail: "", instruction: "Verify it.", confirmLabel: "I verified it", blocks: true }],
      // A slot is a capability with candidate tools. The person picks one on the connect task.
      connections: [
        { key: "airtable", label: "Airtable", level: "required", unlocks: "The plan.", fallback: "", purpose: "Hold the plan.", needs: null, kind: "docs-and-wiki", suggested: null },
        { key: "video-builder", label: "A video build tool", level: "recommended", unlocks: "The video.", fallback: "The team renders nothing.", purpose: "Render the video.", needs: null, kind: "video-hosting", suggested: null },
      ],
      begins: [{ key: "read-the-channel", title: "Read the channel", ownerRole: "producer", instruction: "Read it.", afterSetup: false }],
    },
    ...overrides,
  });

/** A solution that produces nothing: no gallery, and nobody reviews its output. */
export const invoiceSolution = (overrides: Partial<Solution> = {}): Solution =>
  ({
    ...videoSolution(),
    key: "collect-the-money",
    identity: { name: "Collect the money", functionName: "Collections", oneLine: "Chases every closed deal until the money arrives.", forWho: "A company paid late", category: "finance", icon: "", variables: [] },
    tracks: { key: "deal", label: "Deal", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, filedBy: null, needsDocument: null, resultAfterHours: null },
    produces: [],
    behavesLike: "case",
    promises: { kind: "response_window", times: [], timezone: null, count: null, periodMinutes: null, withinMinutes: 2880, wipCap: null },
    reports: [{ name: "Days from close to cash", does: "", source: "count", from: "deal rows", origin: null, readAt: null, unit: "count", better: "higher" }],
    deliveries: [],
    startingWork: { jobs: [], asks: [], connections: [{ key: "bank", label: "Your bank", level: "required", unlocks: "The payment date.", fallback: "", purpose: "Confirm the money arrived.", needs: null, kind: "bank", suggested: null }], begins: [] },
    ...overrides,
  });

export const invoiceSummary = (): SolutionSummary =>
  summary({ key: "collect-the-money", name: "Collect the money", oneLine: "Chases every closed deal until the money arrives.", category: "finance", behavesLike: "case", roleCount: 2, measures: ["Days from close to cash"] });

export const runningFunction = (overrides: Partial<BusinessFunction> = {}): BusinessFunction =>
  ({
    id: functionId,
    companyId: ids.company,
    teamId,
    name: "Example channel",
    slug: "example-channel",
    solutionKey: "publish-a-daily-video",
    status: "running",
    pipelineId: null,
    traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true, manyInstances: false, waitsOutside: false, hasWindow: false, hasArms: false },
    deliverableTypes: [],
    commitment: null,
    standingTaskId: null,
    leadAgentId: null,
    milestones: [],
    pacing: { ...PACING_DEFAULTS },
    resultReaderAgentId: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  }) as BusinessFunction;

/** The catalogue entry behind one slot. Only 44 of the 1,622 entries carry a method, so most slots find none. */
export const connectorPage = (items: unknown[]) => ({ items, total: items.length, nextCursor: null, sourceCounts: {}, categoryCounts: {} });

export const connectorEntry = (identity: string, methods: { key: string; label: string }[]) => ({
  identity,
  slug: identity,
  name: identity,
  description: "",
  categories: [],
  sources: ["builtin"],
  toolkits: {},
  branding: { logo: null, darkLogo: null, remoteLogo: null, treatment: "none" },
  methods: methods.map((method) => ({ ...method, auth: "oauth", transport: "mcp_http", riskTier: "S3", serverUrl: "https://example.test/mcp", fields: [] })),
  docsUrl: null,
  featured: false,
  connected: false,
});

/** The tools of one kind, as the server answers: Google Analytics through Composio, not held, then Plausible Analytics. */
export const kindTools = (kind = "web-analytics") => ({
  kind,
  label: "Web analytics",
  tools: [
    { identity: "googleanalytics", name: "Google Analytics", logo: null, connected: false, ways: [{ kind: "aggregator", provider: "composio", held: false }] },
    { identity: "plausibleanalytics", name: "Plausible Analytics", logo: null, connected: false, ways: [{ kind: "browser", signInUrl: "https://plausible.io/login" }] },
  ],
});

/**
 * Every route the catalog screens read.
 *
 * The connector search answers per name, so a slot whose provider the catalogue does not hold gets an empty
 * page and the screen states nothing about it.
 */
/**
 * What the machine detects. The discovery screen reads it to say what the team will run on.
 *
 * `ready` and `adapter` are what make a harness choosable: one that is missing or signed out would hire a team
 * that cannot work.
 */
export const detectedHarness = (over: Record<string, unknown> = {}) => ({
  kind: "claude_local",
  label: "Claude Code",
  binary: "claude",
  status: "ready",
  path: "/usr/local/bin/claude",
  version: "2.1.269",
  account: "claude.ai",
  detail: null,
  detailCode: null,
  adapter: true,
  install: null,
  apiKeyEnv: "ANTHROPIC_API_KEY",
  models: [{ id: "opus", detail: "" }, { id: "sonnet", detail: "" }, { id: "haiku", detail: "" }],
  defaultModel: "opus",
  fields: [],
  ...over,
});

export function catalogRoutes(options: { summaries?: SolutionSummary[]; solutions?: Solution[]; functions?: BusinessFunction[]; teams?: unknown[]; connectors?: Record<string, unknown[]>; harnesses?: unknown[]; recommended?: string | null; kindTools?: Record<string, unknown> } = {}): MockRoute[] {
  const summaries = options.summaries ?? [summary(), invoiceSummary()];
  const solutions = options.solutions ?? [videoSolution(), invoiceSolution()];
  const connectors = options.connectors ?? {};
  return [
    { path: api("/solutions"), body: { items: summaries } },
    { path: api("/setup-prompt"), body: { setupUrl: "http://localhost:4800/setup.md" } },
    ...solutions.map((entry) => ({ path: api(`/solutions/${entry.key}`), body: entry })),
    // The catalog is a page of its own and resolves the organization itself, so the list is part of its fixture.
    { path: api("/companies"), body: { items: [company()] } },
    { path: api(`/companies/${ids.company}/business-functions`), body: { items: options.functions ?? [] } },
    { path: api(`/companies/${ids.company}/teams`), body: { items: options.teams ?? [] } },
    { path: new RegExp("/instance/harnesses"), body: { items: options.harnesses ?? [detectedHarness()], recommended: options.recommended === undefined ? "claude_local" : options.recommended } },
    // The tools of a kind. Google Analytics through Composio, which the organization does not hold, and Plausible.
    {
      path: new RegExp(`/companies/${ids.company}/connector-kinds/[^/]+/tools`),
      body: (_body: unknown, url: string) => {
        const kind = /connector-kinds\/([^/]+)\/tools/.exec(url)?.[1] ?? "web-analytics";
        return options.kindTools?.[kind] ?? kindTools(kind);
      },
    },
    {
      path: new RegExp(`/companies/${ids.company}/connectors\\?q=`),
      body: (_body: unknown, url: string) => {
        const q = new URL(url, "https://example.test").searchParams.get("q") ?? "";
        return connectorPage(connectors[q] ?? []);
      },
    },
  ];
}
