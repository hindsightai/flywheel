import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Database } from "@hindsight-os/db";
import { toolConnections as toolConnectionsTable } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import { SYSTEM_ACTOR, TaskCreate, TaskListQuery, type Actor, type AgentHarness } from "@hindsight-os/shared";
import type postgres from "postgres";
import { EXAMPLE_PLUGINS } from "@hindsight-os/plugin-examples";
import { createPluginService, type PluginService } from "./plugins/service";
import { pluginUiRoutes } from "./plugins/ui";
import { pluginRoutes } from "./routes/plugins";
import { portabilityRoutes } from "./routes/portability";
import { browserRoutes } from "./routes/browsers";
import { supervisionRoutes } from "./routes/supervision";
import { createSupervisionService } from "./services/supervision";
import { createBrowserService, type BrowserServiceDeps } from "./services/browsers";
import { createLocalBrowserHost, type LocalBrowserHost } from "./services/browser-local";
import { createLocalChromiumLauncher, createRelayLauncher, type RelayFetch } from "./services/browser-launcher";
import { connectCdp } from "./services/cdp";
import { createChromiumLauncher, findChromium } from "./services/chromium";
import type { ToolConnectionRow } from "./repos/tool-connections";
import { createPortabilityService } from "./services/portability";
import { createConnectorDirectService } from "./services/connector-direct";
import { createPublicMcpExtras, type PublicMcpExtrasDeps } from "./services/public-mcp-extras";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { auth as mcpAuth } from "@modelcontextprotocol/sdk/client/auth.js";
import { createAdapterRegistry, type AdapterRegistry } from "./adapters/registry";
import { createProviderRegistry, type ProviderRegistry } from "./environments/registry";
import { accessGate } from "./auth/access-gate";
import { agentSurfaceGuard } from "./auth/agent-surface";
import { taskIdentifierResolver } from "./auth/task-identifiers";
import { agentActionAuditor } from "./auth/agent-audit";
import { companyCapabilityGuard, registeredCompanyRoutes } from "./auth/capabilities";
import { companyGuard, createActorResolver, createPrincipalResolver } from "./auth/current-actor";
import { localOperator, type CurrentUserResolver } from "./auth/current-user";
import type { SlotProvides, Slots } from "@hindsight-os/shared";
import { createOrganizationBanks } from "./slots/banks";
import { defaultSlots } from "./slots/defaults";
import type { Config } from "./config";
import { createSecretBox, loadInstanceKey } from "./crypto/secret-box";
import type { AppEnv } from "./env";
import { ConflictError, errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { defaultConnector, type McpConnector } from "./mcp/client";
import { stubConnector } from "./mcp/stub-connector";
import { setCompanyPauseReason } from "./repos/companies";
import { setProjectPauseReason } from "./repos/projects";
import { accessRequestRoutes } from "./routes/access-requests";
import { createBrowserLive } from "./routes/browser-live";
import { activityRoutes } from "./routes/activity";
import { agentGovernanceRoutes } from "./routes/agent-governance";
import { agentMeRoutes } from "./routes/agent-me";
import { agentProjectRoutes } from "./routes/agent-projects";
import { agentRoutes } from "./routes/agents";
import { agentToolRoutes } from "./routes/agent-tools";
import { budgetRoutes } from "./routes/budgets";
import { businessFunctionRoutes } from "./routes/business-functions";
import { recordsOfFunction } from "./services/function-records";
import { planRoutes } from "./routes/plans";
import { improvementRoutes } from "./routes/improvements";
import { pullRequestRoutes } from "./routes/pull-requests";
import { heldActRoutes } from "./routes/held-acts";
import { repositoryRoutes } from "./routes/repositories";
import { companyRoutes } from "./routes/companies";
import { costRoutes } from "./routes/costs";
import { documentRoutes } from "./routes/documents";
import { environmentRoutes } from "./routes/environments";
import { factRoutes } from "./routes/facts";
import { learnedRoutes } from "./routes/learned";
import { lookbackRoutes } from "./routes/lookbacks";
import { agentSkillRoutes } from "./routes/agent-skills";
import { agentRecallRoutes } from "./routes/agent-recall";
import { agentReviewRoutes } from "./routes/agent-reviews";
import { agentMemoryRoutes } from "./routes/agent-memory";
import { experimentRoutes } from "./routes/experiments";
import { outcomeRoutes } from "./routes/outcome";
import { kpiRoutes } from "./routes/kpis";
import { harnessRoutes } from "./routes/harnesses";
import { healthRoutes, type HealthDeps } from "./routes/health";
import { listOpenRuntimeFaults } from "./repos/runs";
import { failsTheRun } from "./runtime/runtime-faults";
import { setupPageRoutes } from "./routes/setup-page";
import { inboxRoutes } from "./routes/inbox";
import { interactionRoutes } from "./routes/interactions";
import { artifactRoutes } from "./routes/artifacts";
import { conversationRoutes } from "./routes/conversations";
import { annotationRoutes } from "./routes/annotations";
import { pipelineRoutes } from "./routes/pipelines";
import { waitingRoutes } from "./routes/waiting";
import { routineRoutes } from "./routes/routines";
import { skillRoutes } from "./routes/skills";
import { solutionRoutes } from "./routes/solutions";
import { statusCardRoutes } from "./routes/status-cards";
import { ruleRoutes } from "./routes/rules";
import { lessonRoutes } from "./routes/lessons";
import { memoryAuditRoutes } from "./routes/memory-audit";
import { teamInstructionRoutes } from "./routes/team-instructions";
import { attachmentRoutes } from "./routes/attachments";
import { attentionRoutes } from "./routes/attention";
import { searchRoutes } from "./routes/search";
import { instanceRoutes } from "./routes/instance";
import { meRoutes } from "./routes/me";
import { overviewRoutes } from "./routes/overview";
import { projectRoutes } from "./routes/projects";
import { teamRoutes } from "./routes/teams";
import { runRoutes } from "./routes/runs";
import { organizationEventRoutes } from "./routes/organization-events";
import { createOrganizationEventService } from "./services/organization-events";
import { secretProposalRoutes } from "./routes/secret-proposals";
import { aggregatorRoutes } from "./routes/aggregators";
import { chatChannelRoutes, chatUnknownProviderRoute } from "./routes/chat-channels";
import { chatEmailRoutes } from "./routes/chat-email";
import { connectorRoutes } from "./routes/connectors";
import { connectorWaysRoutes } from "./routes/connector-ways";
import { connectionReachRoutes } from "./routes/connection-reach";
import { secretRoutes } from "./routes/secrets";
import { supervisorRoutes } from "./routes/supervisor";
import { taskRoutes } from "./routes/tasks";
import { workProductRoutes } from "./routes/work-products";
import { toolApplicationRoutes } from "./routes/tool-applications";
import { toolActionRequestRoutes } from "./routes/tool-action-requests";
import { toolAuditRoutes } from "./routes/tool-audit";
import { toolGatewayRoutes } from "./routes/tool-gateways";
import { mcpGatewayRoutes } from "./routes/mcp-gateway";
import { publicMcpConnectionRoutes, publicMcpRoutes } from "./routes/public-mcp";
import { toolRuntimeRoutes } from "./routes/tool-runtime";
import { toolConnectionRoutes } from "./routes/tool-connections";
import { toolPolicyRoutes } from "./routes/tool-policies";
import { toolPermissionRoutes } from "./routes/tool-permissions";
import { toolProfileRoutes } from "./routes/tool-profiles";
import { trustRoutes } from "./routes/trust";
import { createRuntime } from "./runtime";
import { RunEventBus } from "./runtime/event-bus";
import { createRunService } from "./runtime/runs";
import { createActivityService } from "./services/activity";
import { createAgentApiService } from "./services/agent-api";
import { createAttachmentService } from "./services/attachments";
import { createArtifactService } from "./services/artifacts";
import { createConversationService } from "./services/conversations";
import { createAnnotationService } from "./services/annotations";
import { createFireLimiter } from "./services/fire-limit";
import { createBusinessFunctionService } from "./services/business-functions";
import { createTeamService } from "./services/company-teams";
import { createPipelineService } from "./services/pipelines";
import { createWaitingService } from "./services/waiting";
import { createSolutionService, type CatalogRoleSeam, type SolutionService } from "./services/solutions";
import { createFactService } from "./services/facts";
import { createExperimentService } from "./services/experiments";
import { createTeamTestService } from "./services/team-tests";
import { createDecisionService } from "./services/decisions";
import { createProgressService } from "./services/progress";
import { createKpiService } from "./services/kpis";
import { createHireHolds, createRuleHoldService } from "./services/rule-holds";
import { createRuleService, type PersonRuleHooks } from "./services/rules";
import { createPersonRules, type NoteSeam } from "./services/person-rules";
import { createDecideService } from "./services/decide";
import { createHarnessDecider, instanceHarness } from "./services/decide-harness";
import { loadHarnessSecrets } from "./runtime/executor";
import { createLessonService } from "./services/lessons";
import { createTeamInstructionService } from "./services/team-instructions";
import { createLibraryService, type LibraryDeps } from "./services/library";
import { createAgentMemoryService } from "./services/agent-memory";
import { createFeedbackRouter } from "./services/feedback-router";
import { createSkillLoop, type LessonInputSeam } from "./services/skill-loop";
import { createMemoryAudit } from "./services/memory-audit";
import { createTagLog, TAG_LOG_FLUSH_MS, withTagLog } from "./services/memory-tag-log";
import { createReflectionService, type ReflectionSeam } from "./services/trace-summary";
import { createReplayNotes } from "./services/replay-notes";
import { createReviewService } from "./services/reviews";
import { createRuleSweep } from "./services/rule-sweep";
import { createHoldNow, type HeldCallCheck } from "./services/rule-release";
import { createApprovalEffects, type RequestEffectsSeam } from "./services/approval-effects";
import { createKeptRoutines, keptRoutineOf, type KeptRoutineHook } from "./services/kept-routines";
import { createRoutineService, type RoutineService } from "./services/routines";
import { createGitRunner, createSkillGit, type SkillGit } from "./services/skill-git";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createSkillService } from "./services/skills";
import { createStatusCardService } from "./services/status-cards";
import { createAuditService } from "./services/audit";
import { createAttentionService } from "./services/attention";
import { createInstanceService } from "./services/instance";
import { createAgentKeyService } from "./services/agent-keys";
import { createAgentService, type HireHoldSeam } from "./services/agents";
import { createBlockerService } from "./services/blockers";
import { createChatChannelsService } from "./services/chat-channels";
import { createSlackClient, type SlackClient } from "./services/slack";
import { createAgentMailClient, type AgentMailClient } from "./services/agentmail";
import { createChatEmailService } from "./services/chat-email";
import { createDiscordClient, type DiscordClient } from "./services/discord";
import { createTelegramClient, type TelegramClient } from "./services/telegram";
import { createTeamsClient, type TeamsClient, type TeamsKeyStore } from "./services/teams";
import { createGithubClient, type GithubClient } from "./services/github";
import { createBudgetService } from "./services/budgets";
import { createCompanyService } from "./services/companies";
import { createCostService } from "./services/costs";
import { createGovernanceBlockers } from "./services/governance-blockers";
import { createClaudeLoginService, spawnSetupTokenPty, type PtyChild } from "./services/claude-login";
import { createDocumentService } from "./services/documents";
import { createSearchService } from "./services/search";
import { createEnvironmentService } from "./services/environments";
import { createAccessRequestService } from "./services/access-requests";
import { createHarnessService, realHarnessProbeDeps, type HarnessProbeDeps } from "./services/harnesses";
import { createInboxService } from "./services/inbox";
import { createInteractionService, type HeldCallSeam, type SetupAnswerSeam } from "./services/interactions";
import { createPlanService } from "./services/plans";
import { createHeldActService } from "./services/held-acts";
import { createTeamPageService } from "./services/team-pages";
import { createScheduleService } from "./services/schedule";
import { createOutcomeLoop, PLAN_ROUTINE_KEY, reasonWords, type PlanHook } from "./services/outcome-loop";
import { createNorthStarService } from "./services/north-stars";
import { createHypothesisService } from "./services/hypotheses";
import { createGoalService } from "./services/goals";
import { createSetupService } from "./services/setup";
import { createMemoryService } from "./services/memory";
import { createFunctionRemovalService } from "./services/function-removal";
import { createOverviewService } from "./services/overview";
import { createProjectService } from "./services/projects";
import { createCredentialSignal } from "./services/credential-signal";
import { createSecretProposalService } from "./services/secret-proposals";
import { createAggregatorsService } from "./services/aggregators";
import { createConnectorConnectService } from "./services/connector-connect";
import { createConnectorAppsService } from "./services/connector-apps";
import { createConnectorsService } from "./services/connectors";
import { createWaysToConnectService } from "./services/ways-to-connect";
import { createConnectTasksService } from "./services/connect-tasks";
import { createImprovementService } from "./services/improvements";
import { createCodeDeliveryService } from "./services/code-delivery";
import { createPullRequestService, type PullRequestService } from "./services/pull-requests";
import { createConnectionReachService } from "./services/connection-reach";
import { createPendingConnectsService } from "./services/pending-connects";
import { createSecretsService } from "./services/secrets";
import { createSupervisorService } from "./services/supervisor";
import { createTaskService, type ChannelPublishSeam, type TaskHoldSeam, type TaskService, type TaskSetupSeam, type TaskWorkProductSeam } from "./services/tasks";
import { createWorkProductService } from "./services/work-products";
import { createToolConnectionsService } from "./services/tool-connections";
import { createToolCatalogStart } from "./services/tool-catalog-start";
import { createToolActionRequestService } from "./services/tool-action-requests";
import { createToolGatewaysService } from "./services/tool-gateways";
import { createPublicMcpService } from "./services/public-mcp";
import { createToolInvocationsService, type ToolApprovalSeam } from "./services/tool-invocations";
import { createToolPoliciesService } from "./services/tool-policies";
import { clearPermission, createToolPermissionService, setPermission } from "./services/tool-permissions";
import { createToolRuntimeService, type SlotCaller } from "./services/tool-runtime";
import { createPublishFileGuard } from "./services/publish-file";
import { createToolProfilesService } from "./services/tool-profiles";
import { createTrustService } from "./services/trust";
import { createWakeService } from "./services/wakes";

export interface RuntimeOptions {
  /** Whether an enqueued wake and a finished run kick the scheduler at once (the product). The manual test harness passes false, so nothing ticks unless a suite calls tick(). Defaults to true. */
  autoKick?: boolean | undefined;
  /** The harness a hire gets when the request names none; defaults to the registry's recommendation (`process` when no CLI is detected). The test harness pins the fake. */
  defaultHarness?: (() => AgentHarness | Promise<AgentHarness>) | undefined;
  /** The scheduler's claim lock_timeout; the admission_lock test shortens it from the 2 s default. */
  claimLockTimeoutMs?: number | undefined;
}

export type AppDeps = HealthDeps & {
  log: Logger;
  db: Database;
  /** The client for the configured Hindsight server and key. The MEMORY slot decides which organizations use it. */
  hindsight: HindsightBanks;
  /** From the IDENTITY slot (`identityResolver`). */
  currentUser: CurrentUserResolver;
  /** Task 7.1: the five slots as `loadSlots` loaded them. Absent, every slot is its open-source default. */
  slots?: Slots | undefined;
  /** What the slots give the web, for `GET /api/v1/instance`. Absent, nothing. */
  provides?: SlotProvides | undefined;
  /** Built once by index.ts (the harness builds its own with the steerable fake); defaults to a registry with the fake outside production. */
  registry?: AdapterRegistry | undefined;
  /** Same shape, same reason, for sandbox providers: a test hands in its own fake so it can assert what the provider was asked to do. */
  providers?: ProviderRegistry | undefined;
  /** P6b W13: the raw postgres.js client, for plugin schemas — the ORM has no business knowing those tables. */
  sql: postgres.Sql;
  /** And what `install` with `example` offers; defaults to the two shipped examples. */
  pluginExamples?: (() => readonly { key: string; displayName: string; description: string; path: string }[]) | undefined;
  /** P5b close: the SDK's `auth()` for direct OAuth sign-ins; a test hands in one that never dials out. */
  oauthAuth?: typeof mcpAuth | undefined;
  /** P5b close: how a subscription delivery leaves; a test is the other end. */
  publicMcpFetch?: PublicMcpExtrasDeps["fetch"];
  /** Browsers: how requests reach Browser Use Cloud; a suite is the provider. Defaults to `fetch`. */
  browserRequest?: BrowserServiceDeps["request"] | undefined;
  browserCdp?: BrowserServiceDeps["cdp"];
  /** Browsers part 2: the Chromium host; a suite hands in one over a fake launcher. Omitted: found on this machine, or absent. */
  browserLocal?: LocalBrowserHost | null | undefined;
  /** P4b D4: how a replica reaches a relay it did not start a browser through; a suite records the calls. Defaults to `fetch`. */
  browserRelayFetch?: RelayFetch | undefined;
  /** Part E, Task E5: how long an agent's start at the browser limit waits for a browser to close. Defaults to a minute. */
  browserLimitWaitMs?: number | undefined;
  /** P6b W12: how skill sources reach git. A test hands in a fake so no clone ever leaves the process. */
  skillGit?: SkillGit | undefined;
  /** And what the shipped catalog holds, so a test can ship two skills and prove an update is seen. */
  skillCatalog?: (() => CatalogSkill[]) | undefined;
  /** The skills every solution ships, for a test that changes one. */
  skillSolutionCatalog?: (() => CatalogSkill[]) | undefined;
  /** How the machine is probed for coding agents with no adapter; defaults to the real probes (PATH, the CLIs, their credential files). */
  harnessProbes?: HarnessProbeDeps | undefined;
  /** How `claude setup-token` gets a terminal; the test harness hands over a fake so no CLI is ever spawned. */
  spawnPty?: (() => PtyChild) | undefined;
  /** How an MCP session is opened; defaults to the real client. The test harness hands over an in-process fake, so no child is ever spawned and no socket opened. */
  mcp?: McpConnector | undefined;
  /** Same seam for Slack: a test answers for a workspace, so no install ever leaves this process. */
  slack?: SlackClient | undefined;
  /** And one for each of the other channels, for the same reason: a test is the workspace, and nothing dials out. */
  agentmail?: AgentMailClient | undefined;
  discord?: DiscordClient | undefined;
  telegram?: TelegramClient | undefined;
  teams?: TeamsClient | undefined;
  /**
   * Microsoft's published signing keys. A seam of its own rather than part of the Teams client, because inbound
   * verification does not go through the client at all: a test hands over a key store holding a keypair it owns,
   * signs its own tokens with it, and the production verification code runs unchanged against them.
   */
  teamsKeys?: TeamsKeyStore | undefined;
  github?: GithubClient | undefined;
  /** The address the server pushes to. A test names a local path. */
  repositoryUrl?: ((repository: { owner: string; name: string }) => string) | undefined;
  runtime?: RuntimeOptions | undefined;
};

/** Every service and resolver the routes are built over, so the test harness can drive them without a request. */
export function createServices({ config, deps }: { config: Config; deps: AppDeps }) {
  // One resolver for the operator and for agents: a bearer key makes the caller an agent, bound to a run when the header names one.
  const principal = createPrincipalResolver(deps.db, deps.currentUser);
  const slots = deps.slots ?? defaultSlots({ hindsightUrl: config.hindsightUrl, hindsightApiKey: config.hindsightApiKey, operator: localOperator(deps.db) });
  const provides: SlotProvides = deps.provides ?? { signIn: false, organizationSwitch: false, members: false, billing: false };
  // Task 7.1: every bank id and every Hindsight client for an organization comes from the MEMORY slot through this.
  // Plan Task G1: the memory service logs each tag set it reads and writes, so the weekly audit finds a write that nothing reads.
  const tagLog = createTagLog({ db: deps.db, log: deps.log });
  const banks = withTagLog(createOrganizationBanks({ memory: slots.MEMORY, client: deps.hindsight, url: config.hindsightUrl, apiKey: config.hindsightApiKey, fake: config.hindsightMode === "fake" }), tagLog);
  const currentActor = createActorResolver(principal);
  const keys = createAgentKeyService({ db: deps.db });
  /**
   * The instance itself: settings, the drain, backups. Backups land under the instance directory the CLI
   * created, and under the OS temp directory when there is none — never inside the repository, which is
   * where a `./backups` default would put them on a development machine.
   */
  const instance = createInstanceService({
    db: deps.db,
    log: deps.log,
    databaseUrl: config.databaseUrl,
    dataDir: config.instanceDir ?? join(tmpdir(), "hindsight-os"),
    version: config.version,
    releaseFile: config.releaseFile,
    releaseNotesFile: config.releaseNotesFile,
  });
  const blockers = createBlockerService({ db: deps.db });
  // Trust is built early: it is the one place a claim, a boundary, an assignment rule, or a quarantine stamp is decided.
  const trust = createTrustService({ db: deps.db, log: deps.log });
  const registry = deps.registry ?? createAdapterRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production" });
  const providers = deps.providers ?? createProviderRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production" });
  // Company secrets at rest: the instance key the CLI generated, or none at all, in which case a write answers 503
  // instead of storing a value in the clear.
  const instanceKey = loadInstanceKey(config);
  const secrets = createSecretsService({
    db: deps.db,
    log: deps.log,
    // Both gates on a reviewed agent's keys read the boundary through this one method: `bind` before a binding
    // exists, `resolveForTool` every time one is used.
    trust,
    box: instanceKey ? createSecretBox(instanceKey) : null,
    // A sign-in stored now is one the memory service started without; the supervisor is told so it can pick it up.
    onChanged: createCredentialSignal(config.instanceDir, (message) => deps.log.warn("could not signal the supervisor about a changed sign-in", { message })),
  });
  // Browsers part 2: the host that drives a self-hosted browser, and this machine's own launcher for it. Built
  // before the environment service because the `Local` environment answers with that launcher (D2).
  const browserLocal = deps.browserLocal === undefined ? selfHostedBrowserHost(config, deps.log, config.instanceDir ?? join(tmpdir(), "hindsight-os")) : deps.browserLocal;
  // Where work runs. Built before the company service, which creates every company's `Local` row inside the
  // create transaction: no field to fill, no name to invent, and no behaviour change for a company that never
  // opens the page.
  const environments = createEnvironmentService({ db: deps.db, log: deps.log, registry, providers, secrets, localBrowserLauncher: browserLocal?.launcher ?? null });
  const companies = createCompanyService({
    db: deps.db,
    banks,
    tenancy: slots.TENANCY,
    log: deps.log,
    hindsightUiUrl: config.hindsightUiUrl,
    environments,
    budgets: { createWithin: (tx, companyId, input) => budgets.createWithin(tx, companyId, input) },
    // Late binding: the document service is built below.
    documents: {
      createWithin: (tx, companyId, input, actor) => documents.createWithin(tx, companyId, input, actor),
      reviseOrganizationMissionWithin: (tx, companyId, body, summary, actor) => documents.reviseOrganizationMissionWithin(tx, companyId, body, summary, actor),
      rememberOrganizationMissionChange: (companyId) => documents.rememberOrganizationMissionChange(companyId),
    },
  });
  const harnesses = createHarnessService({ registry, probes: deps.harnessProbes ?? realHarnessProbeDeps() });
  // The captured token is a secret from the moment it exists: it goes straight into the company's secrets and is never
  // part of the session the UI polls.
  const claudeLogin = createClaudeLoginService({ spawnPty: deps.spawnPty ?? spawnSetupTokenPty, storeToken: (companyId, token) => secrets.put(companyId, "CLAUDE_CODE_OAUTH_TOKEN", token) });
  // Late binding: the wake service is built before the scheduler it kicks.
  const kicker = { kick: () => {} };
  const wakes = createWakeService({
    db: deps.db,
    log: deps.log,
    blockers,
    onEnqueued: () => kicker.kick(),
    harnessConfigured: (harness) => harness !== null && (registry.get(harness.kind)?.isConfigured(harness.config) ?? false),
  });
  // Run rows, events, and logs; the bus fans every event out to SSE subscribers in this process.
  const bus = new RunEventBus();
  const runs = createRunService({ db: deps.db, log: deps.log, bus, logMaxBytes: config.runLogMaxBytes, wakes });
  // The live events of each organization: Postgres tells this process of each committed change, and every open page hears of it.
  const organizationEvents = createOrganizationEventService({ db: deps.db, sql: deps.sql, log: deps.log });
  void organizationEvents.start();
  // Built right after the run service, so its finish and usage listeners are attached before any run can finish: the
  // ledger books a run's cost on the finish's own transaction and can never drift from the runs it bills.
  const costs = createCostService({ db: deps.db, log: deps.log, runs });
  // Late binding: a throwing default rather than null, so each dep is a function type and needs no guard.
  // `createServices` fills each one below, before any route can be mounted.
  const notBuiltYet = (): never => {
    throw new Error("a late-bound service is not built yet");
  };
  // The invocation path opens a held call's request through the action-request service, which executes an
  // approved call back through the invocation path. One of the two references has to be filled in after both exist.
  const toolApprovalRef: ToolApprovalSeam = { open: notBuiltYet };
  // And the fifth (P5b): a comment on a task reaches the Slack thread it belongs to, and the channel service that
  // puts it there needs the task service to turn an arriving message into a task. One of the two is filled in late.
  // A no-op rather than a thrower: a comment on a task that is not a conversation is the ordinary case.
  const channelsRef: ChannelPublishSeam = { publishComment: async () => undefined };
  const afterHireRef: { current: ((companyId: string, agent: { id: string; role: string }, actor: Actor) => Promise<void>) | null } = { current: null };
  // Task 3.16: a hire waits only when a rule holds it. The rules and the request store are built below.
  const hireHoldsRef: { current: HireHoldSeam | null } = { current: null };
  // Part 9, Task 9.4: a hire by role key reads the catalog entry. The solution service is built below.
  const catalogRolesRef: { current: CatalogRoleSeam | null } = { current: null };
  // Memory underneath (spec §7a): recall at run start, and each event retained once. Nothing of it is on screen.
  // Built before the agents, so a person's charter edit goes to memory too.
  // Plan Part D: each writer of a lesson input calls this seam. The skill loop is built later and fills it.
  const lessonInputsRef: LessonInputSeam = { added: () => {} };
  // Plan Part E: the library of the organization. A look-back and a research task write to it, and a goal review reads it.
  const libraryFilesRef: NonNullable<LibraryDeps["files"]> = { current: null };
  const library = createLibraryService({ db: deps.db, log: deps.log, files: libraryFilesRef });
  const memory = createMemoryService({ db: deps.db, banks, log: deps.log, lessonInputs: lessonInputsRef, library });
  const agents = createAgentService({
    db: deps.db,
    banks,
    log: deps.log,
    hindsightUiUrl: config.hindsightUiUrl,
    keys,
    blockers,
    wakes,
    runs,
    registry,
    defaultHarness: deps.runtime?.defaultHarness ?? (async () => ({ kind: await registry.defaultKind(), config: {} })),
    afterHire: afterHireRef,
    hireHolds: hireHoldsRef,
    catalogRoles: catalogRolesRef,
    memory,
  });
  // One place decides which governance cause a task shows, so requests and budgets never fight over the task's
  // single open blocker; each service registers its provider when it is built.
  const governance = createGovernanceBlockers({ blockers });
  const tasksRef: { current: Pick<TaskService, "createWithin"> | null } = { current: null };
  // The rule hold service is built after the tasks, so the seam holds nothing until it is filled in below.
  const holdsRef: TaskHoldSeam = { guardTaskWithin: async () => null };
  // The setup service is built after the tasks. Until then a cancelled task starts no function.
  const taskSetupRef: TaskSetupSeam = { startFunctionIfNothingOwed: async () => false };
  // The work product service needs the task create path, so it is built after the tasks and fills this seam in.
  const workProductsRef: TaskWorkProductSeam = { afterTaskDoneWithin: notBuiltYet, choiceAfterDoneWithin: notBuiltYet, wouldSendOut: notBuiltYet, sendBackWithin: notBuiltYet, serverMovesOut: notBuiltYet, previewRefusal: notBuiltYet, fileRefusal: notBuiltYet, approvalRefusal: notBuiltYet, leadsToServerStage: notBuiltYet, recordApprovalWithin: notBuiltYet };
  // PRD 4.6 and plan 2026-11-24, Task C4: a goal with scheduled work that ends runs the function's routine "Plan the
  // schedule" soon. The routine service needs the task service, so it is built after the tasks. The hook waits for it.
  const routinesRef: { current: Pick<RoutineService, "runSoonWithin"> | null } = { current: null };
  const plan: PlanHook = async (tx, companyId, businessFunctionId, reasons) => {
    if (reasons.length === 0 || !routinesRef.current) return;
    const routine = await keptRoutineOf(tx, companyId, businessFunctionId, PLAN_ROUTINE_KEY);
    if (!routine) {
      deps.log.warn("no plan run: the function has no Plan the schedule routine", { companyId, businessFunctionId });
      return;
    }
    await routinesRef.current.runSoonWithin(tx, companyId, routine.id, reasons.map(reasonWords));
  };
  // Task C2: the person's notes become rules. The rule service is built later, so the seam is filled in late.
  const personRulesRef: NoteSeam = { fromNote: async () => {} };
  // Plan Task C3: the reflections need the task create path, so the seam is filled in after the tasks.
  const reflectionsRef: ReflectionSeam = { open: async () => 0, afterFailedReview: async () => 0 };
  const tasks = createTaskService({ db: deps.db, log: deps.log, tenancy: slots.TENANCY, blockers, governance, wakes, memory, channels: channelsRef, holds: holdsRef, setup: taskSetupRef, workProducts: workProductsRef, plan, personRules: personRulesRef, reflections: reflectionsRef, lessonInputs: lessonInputsRef, library });
  const reflections = createReflectionService({ db: deps.db, log: deps.log, tasks, wakes });
  Object.assign(reflectionsRef, { open: reflections.open, afterFailedReview: reflections.afterFailedReview });
  // PRD AC 28: the daily job retains the measured effect of each settled decision.
  const decisions = createDecisionService({ db: deps.db, memory });
  // Spec §5: the decisions. They read their thresholds once, here. Below a threshold, the caller asks the person.
  // Without the decision model, the harness of the instance decides (the owner's decision of 2026-11-23).
  // Built before the reviews, because a review runs D5 on a lesson that the reviewer left with no answer.
  const decide = createDecideService({
    db: deps.db,
    log: deps.log,
    config,
    harness: createHarnessDecider({ log: deps.log, harness: instanceHarness(registry), env: (companyId) => loadHarnessSecrets(secrets, companyId) }),
  });
  // Plan Part F: a review answers each check of the person's rules, and each lesson of the skill that made the work.
  const reviews = createReviewService({ db: deps.db, log: deps.log, tasks, decide, lessonInputs: lessonInputsRef });
  // Plan Task F1: an agent names the skill of its task, records its reflection and searches the library.
  const agentMemory = createAgentMemoryService({ db: deps.db, log: deps.log, decide, library, memory, lessonInputs: lessonInputsRef });
  const outcomeLoop = createOutcomeLoop({ db: deps.db, log: deps.log, tasks, wakes, memory, decisions, library });
  // Work products carry the stage. Entering a stage opens a task through the task create path.
  const workProducts = createWorkProductService({ db: deps.db, log: deps.log, tasks, memory, instanceDir: config.instanceDir });
  Object.assign(workProductsRef, { afterTaskDoneWithin: workProducts.afterTaskDoneWithin, choiceAfterDoneWithin: workProducts.choiceAfterDoneWithin, wouldSendOut: workProducts.wouldSendOut, sendBackWithin: workProducts.sendBackWithin, serverMovesOut: workProducts.serverMovesOut, previewRefusal: workProducts.previewRefusal, fileRefusal: workProducts.fileRefusal, approvalRefusal: workProducts.approvalRefusal, leadsToServerStage: workProducts.leadsToServerStage, recordApprovalWithin: workProducts.recordApprovalWithin });
  tasksRef.current = tasks;
  /**
   * Recurring work, and the clock or the webhook that starts it.
   *
   * Built on the task service's own transactional create, so a task a routine materialised is
   * indistinguishable from one anybody asked for by hand — same thread, same requests, same audit trail.
   */
  const routines = createRoutineService({ db: deps.db, log: deps.log, tasks, publicBaseUrl: config.publicUrl, memory });
  routinesRef.current = routines;
  // P10c R21, R22: closing a project hands its temps' open work to somebody who stays and then retires them, so the
  // project service is built after the agents and the tasks rather than before them. Neither depends on it.
  const projects = createProjectService({ db: deps.db, log: deps.log, tenancy: slots.TENANCY, agents, tasks });
  // The delete of a business function and of a team: stop the work, delete the memory, then delete the rows.
  // The pull request service is built after this one. A delete before then finds nothing to close.
  const pullRequestsRef = { closeForFunctions: async (_companyId: string, _functionIds: string[]): Promise<void> => {} };
  const functionRemoval = createFunctionRemovalService({ db: deps.db, log: deps.log, banks, agents, runs, tasks, pullRequests: pullRequestsRef });
  // One question or confirmation at a time on a task, with its answer carried back to the agent that asked.
  // The setup service is built after the documents. Until then the seam is empty, and answers start nothing.
  const setupSeam: SetupAnswerSeam = { lockDeclineWithin: async () => null, answeredWithin: async () => undefined };
  // Task 3.14: a decision on an `approve` request runs its act through services built further down.
  const requestEffectsRef: RequestEffectsSeam = { settleRequestWithin: notBuiltYet };
  // Task 3.16: a held tool call is decided by the tool layer, which is built further down.
  const heldCallsRef: HeldCallSeam = { decide: notBuiltYet };
  // The pull request service is built after this one. An approval on a preview reads GitHub through it.
  const previewHeadRef = { liveHeadOf: notBuiltYet as PullRequestService["liveHeadOf"] };
  const pullActsRef = { actHeld: notBuiltYet as PullRequestService["actHeld"] };
  const interactions = createInteractionService({ db: deps.db, log: deps.log, plan, wakes, tasks, governance, setup: setupSeam, effects: requestEffectsRef, toolCalls: heldCallsRef, memory, previewHead: previewHeadRef, pullActs: pullActsRef, personRules: personRulesRef, reflections: reflectionsRef });
  // The bank's reflect mission follows the organization's mission document.
  const documents = createDocumentService({ db: deps.db, log: deps.log, memory });
  // Part 3: the requests an install makes of the person, and the start of a function when the last is answered.
  const setup = createSetupService({ log: deps.log, tasks, documents, interactions, memory });
  setupSeam.lockDeclineWithin = setup.lockDeclineWithin;
  setupSeam.answeredWithin = setup.answeredWithin;
  taskSetupRef.startFunctionIfNothingOwed = setup.startFunctionIfNothingOwed;
  // A budget is the only thing that pauses a project or a company, so those two writes live here rather than in the
  // project and company services, where an operator patch could reach them.
  const budgets = createBudgetService({
    db: deps.db,
    log: deps.log,
    costs,
    agents,
    runs,
    governance,
    setProjectPause: async (companyId, projectId, reason) => void (await setProjectPauseReason(deps.db, companyId, projectId, reason)),
    setCompanyPause: async (companyId, reason) => void (await setCompanyPauseReason(deps.db, companyId, reason)),
  });
  // Budgets answer last, after the requests, so the recompute's oldest-cause order is the only thing
  // that decides which sentence a task shows.
  governance.register((tx, companyId, taskId) => budgets.provider(tx, companyId, taskId));
  // Both depend on nothing but the database and the configured directory, and the agent API needs them to take
  // a handover, so they are built here rather than further down.
  const attachments = createAttachmentService({ db: deps.db, dataDir: config.instanceDir ?? join(tmpdir(), "hindsight-os") });
  libraryFilesRef.current = attachments;
  const artifacts = createArtifactService({ db: deps.db });
  const agentApi = createAgentApiService({ db: deps.db, log: deps.log, tasks, runs, wakes, blockers, documents, trust, attachments, artifacts, config, requests: interactions, workProducts, reviews });
  // The connector seam is chosen exactly once, here: everything downstream takes whatever this hands it. The
  // stub is the Playwright flow's, and `config.stubMcp` is only ever true when HOS_STUB_MCP=1 says so.
  const connector = deps.mcp ?? (config.stubMcp ? stubConnector : defaultConnector);
  // Built before the connections service, which opens every local session through it: a connection whose
  // transport is `local_stdio` is a child process, pooled per connection, and the credentials it needs reach it
  // on its environment and never on its command line.
  const toolRuntime = createToolRuntimeService({ db: deps.db, log: deps.log, connector, secrets, trust });
  /**
   * P6b W13: the plugin host is built after the tool layer (its sessions ride the same policy) but the tool
   * layer needs a way to open a plugin session, so the reference is bound late. Nothing calls it before both exist.
   */
  const pluginRef: { current: PluginService | null } = { current: null };
  const pluginSessions = { open: (companyId: string, pluginKey: string, caller: SlotCaller) => {
    if (!pluginRef.current) throw new ConflictError("This instance has no plugin host", { pluginKey });
    return pluginRef.current.openSession(companyId, pluginKey, caller);
  } };
  const toolConnectionsOAuth: { current: ((row: { id: string; companyId: string; authKind: string }) => OAuthClientProvider | null) | null } = { current: null };
  /**
   * Browsers: the hosted-browser provider's connection is answered by this server's own seven tools, through the
   * same policy as every other connection's. Built here, before the tool layer, because the tool layer routes to it.
   */
  // A check that finds a saved login signed in answers the asks for its sites. The access requests come later.
  const browserSignedIn: NonNullable<Parameters<typeof createBrowserService>[0]["signedIn"]> = {};
  const browsers = createBrowserService({ db: deps.db, log: deps.log, costs, secrets, request: deps.browserRequest ?? ((url, init) => fetch(url, { method: init.method, headers: init.headers, signal: init.signal, ...(init.body === undefined ? {} : { body: init.body }) })), cdp: deps.browserCdp, local: browserLocal ?? undefined, environments, tasks, relayToken: config.browserRelayToken, relayFetch: deps.browserRelayFetch, publicUrl: config.publicUrl, signedIn: browserSignedIn, limitWaitMs: deps.browserLimitWaitMs, publishFile: createPublishFileGuard({ db: deps.db, attachments, instanceDir: config.instanceDir }) });
  const browserSessions = { matches: (row: ToolConnectionRow) => browsers.isBrowserConnection(row), open: (row: ToolConnectionRow, credentials: Record<string, string>, caller: SlotCaller) => browsers.openSession(row, credentials, caller), stopAllFor: (companyId: string, connectionId: string) => browsers.stopAllFor(companyId, connectionId) };
  const toolConnections = createToolConnectionsService({ db: deps.db, log: deps.log, secrets, trust, connector, runtime: toolRuntime, pluginSessions, browserSessions, oauthProvider: (row) => toolConnectionsOAuth.current?.(row) ?? null });
  // The company's own Composio and Arcade logins. Built here, after the tool layer, because connecting one *is*
  // making a tool connection — an account nobody can call is not an account. It is given a handful of vault
  // methods rather than the vault, because storing one well-known key per provider and naming it on the
  // connection it opens is the whole of what it may do with secrets.
  // Connecting one catalogue entry, which for most of the catalogue means authorizing a toolkit *inside* an
  // aggregator rather than making a connection of its own. Built after the tool layer because the aggregator's
  // account is a tool connection, and that connection is the session this goes through.
  // Which services each aggregator account has already authorized, swept in the background and read by the
  // browse page. Built before both of its readers, because the catalogue cannot say "Connected" without it and
  // the connect dialog is what keeps it current between sweeps.
  const connectorApps = createConnectorAppsService({ db: deps.db, log: deps.log, toolConnections, secrets });
  // The catalogue is a file, not this company's data: one service for every company, read once.
  const connectors = createConnectorsService({ db: deps.db, apps: connectorApps });
  // Every way to connect one tool, best first, and the tools of one kind.
  const waysToConnect = createWaysToConnectService({ db: deps.db });
  const connectionReach = createConnectionReachService({ db: deps.db, waysToConnect });
  // The connect task: its slot, the tool the person picked, and the close when that tool connects.
  const connectorConnect = createConnectorConnectService({ db: deps.db, log: deps.log, toolConnections, secrets, apps: connectorApps });
  // The access requests are built later. A connect task raises a sign-in only after the server is up.
  const connectTaskAccessRef: Pick<ReturnType<typeof createAccessRequestService>, "raiseWithin"> = { raiseWithin: notBuiltYet };
  const connectTasks = createConnectTasksService({ db: deps.db, waysToConnect, setup, connectorApps, connectorConnect, accessRequests: connectTaskAccessRef });
  // What a set of agents may use, said once. Reads the catalog through the connections service, so "which tools
  // exist" has one answer and the profile layer never asks a connector anything.
  const toolProfiles = createToolProfilesService({ db: deps.db, log: deps.log, toolConnections, trust });
  /** P5b close: the services that publish an endpoint of their own, connected directly by the method their definition declares. */
  const connectorDirect = createConnectorDirectService({ db: deps.db, log: deps.log, toolConnections, secrets, toolProfiles, publicUrl: config.publicUrl, authFn: deps.oauthAuth });
  toolConnectionsOAuth.current = (row) => connectorDirect.oauthProviderFor(row);
  const aggregators = createAggregatorsService({
    db: deps.db,
    log: deps.log,
    secrets: { put: secrets.put, readValue: secrets.readValue, remove: secrets.remove, bind: secrets.bind, bindings: secrets.bindings },
    toolConnections,
    toolProfiles,
    mcp: deps.mcp ?? defaultConnector,
    publicUrl: config.publicUrl,
    authFn: deps.oauthAuth,
    // Late-bound: the pending service is built below, after the connect service it needs.
    pendingConnects: { attachState: (companyId, id, state) => pendingConnects.attachState(companyId, id, state) },
  });
  // A connect through an aggregator, saved while the organization sets the aggregator up.
  const pendingConnects = createPendingConnectsService({ db: deps.db, log: deps.log, connectorConnect, connectTasks });
  // A channel is a tool connection with a purpose, so it is built here with the aggregators for the same reason:
  // the bot token is bound to that connection, and binding needs the tool layer. The seam above is closed straight
  // after, which is what makes an agent's comment come out in Slack.
  const github = deps.github ?? createGithubClient();
  const channels = createChatChannelsService({
    db: deps.db,
    log: deps.log,
    secrets: { put: secrets.put, readValue: secrets.readValue, bind: secrets.bind, bindings: secrets.bindings },
    toolConnections,
    tasks,
    personRules: personRulesRef,
    slack: deps.slack ?? createSlackClient(),
    discord: deps.discord ?? createDiscordClient(),
    telegram: deps.telegram ?? createTelegramClient(),
    teams: deps.teams ?? createTeamsClient(),
    ...(deps.teamsKeys ? { teamsKeys: deps.teamsKeys } : {}),
    github,
    publicUrl: config.publicUrl,
  });
  /**
   * The same model with a mailbox behind it. Built beside the Slack half rather than inside it because the two
   * share the tables, the identity rules and the inbound helpers, and nothing else: a webhook signature, an
   * install and a send are each entirely a provider's own business.
   */
  const emailChannels = createChatEmailService({
    db: deps.db,
    log: deps.log,
    secrets: { put: secrets.put, readValue: secrets.readValue, bind: secrets.bind, bindings: secrets.bindings },
    toolConnections,
    tasks,
    personRules: personRulesRef,
    channels,
    agentmail: deps.agentmail ?? createAgentMailClient(),
    publicUrl: config.publicUrl,
  });
  /**
   * One comment, offered to every channel the task is on. Each publisher looks for a conversation of its own
   * provider and returns without doing anything when there is none, so a task that is a Slack thread is answered
   * in Slack, a task that is a mail thread is answered by mail, and a task that is neither costs two queries.
   */
  channelsRef.publishComment = async (companyId, taskId, comment) => {
    await channels.publishComment(companyId, taskId, comment);
    await emailChannels.publishComment(companyId, taskId, comment);
  };
  // The ordered rulebook, and the one place a tool decision is made. Built after the profiles because a decision
  // reads them; the profiles read the policies back through `repos/tool-policies.ts`, so there is one reader of the
  // enabled rules and no cycle between the two services.
  const toolPolicies = createToolPoliciesService({ db: deps.db, log: deps.log, toolProfiles, trust });
  // The point of the whole phase: the one place a tool call happens. It decides through `toolPolicies.decide` —
  // the same function the operator's "what would happen" page calls — resolves the credential server-side, calls
  // upstream, redacts, records, and answers. Nothing about a credential reaches an agent's process.
  const toolInvocations = createToolInvocationsService({ db: deps.db, log: deps.log, toolPolicies, toolConnections, toolProfiles, secrets, approvals: toolApprovalRef });
  // A call the rulebook will not make on its own: it stops, the operator reads the call itself, and approving it
  // runs exactly what they read — verified by a signature over the arguments, which is why the request seals them.
  // Built here, between the invocation path and the inbox, because it needs the first and is read by the second.
  // A rule change reads each request the rule held again, and approves what nothing holds now. The tool layer reads a
  // held call again, and it is built below.
  const heldCallsCheckRef: { current: HeldCallCheck | null } = { current: null };
  // Plan Part C, Task C4: an edit, a remove and a restore of a person rule reach Hindsight through the person rules, built below.
  const personRuleHooksRef: { current: PersonRuleHooks | null } = { current: null };
  const rules = createRuleService({ db: deps.db, log: deps.log, requests: interactions, holdNow: { current: createHoldNow({ heldCalls: heldCallsCheckRef }) }, personRules: personRuleHooksRef });
  // Plan Part D, Task D2: a new rule amends the skill lines that conflict with it, and asks the lead to change the plan.
  const ruleSweep = createRuleSweep({ db: deps.db, log: deps.log, banks, tasks, memory });
  const personRules = createPersonRules({ db: deps.db, log: deps.log, banks, rules, memory, sweep: ruleSweep, reviews });
  const lessons = createLessonService({ db: deps.db });
  const teamInstructions = createTeamInstructionService({ db: deps.db, notes: personRules });
  personRuleHooksRef.current = personRules;
  // Plan Part L, Task L4: a person replays the notes of an existing team into rules.
  const replayNotes = createReplayNotes({ db: deps.db, log: deps.log, banks, personRules });
  // Plan Part C, Task C3: a new team bank gets the directives. The caller does not wait, and an error is only logged.
  banks.bankCreated = (companyId, teamId) => {
    void personRules.syncTeamBank(companyId, teamId).catch((err: unknown) => deps.log.warn("the directives of a new team bank did not reach Hindsight", { companyId, teamId, error: err instanceof Error ? err.message : String(err) }));
  };
  // Plan Task C1: every place where the person writes a note calls this seam. The router sends the note to a rule, a
  // setup change, a lesson or the task. Until D1 has a threshold from calibration, every note goes to `fromNote`.
  const feedbackRouter = createFeedbackRouter({ db: deps.db, log: deps.log, decide, personRules, interactions, tasks, wakes, memory, lessonInputs: lessonInputsRef });
  // Plan Part D: the skill loop. New inputs refresh the lessons of a skill, when the organization turns it on.
  const skillLoop = createSkillLoop({ db: deps.db, log: deps.log, banks, decide, lessons, interactions, tasks });
  lessonInputsRef.added = (companyId, target) => void skillLoop.inputAdded(companyId, target);
  // Plan Task G1: the weekly count of the memory writes that nothing reads. It only counts and shows.
  const memoryAudit = createMemoryAudit({ db: deps.db, log: deps.log, banks, tagLog });
  // The person's answer on a card about new lessons goes to the loop. Every other note goes to the router.
  personRulesRef.fromNote = async (source) => {
    if (await skillLoop.settleAnswer(source)) return;
    await feedbackRouter.route(source);
  };
  // The person's tool settings. One object, so the writers share it and a test can watch the writes.
  const toolPermissions = { setPermission, clearPermission };
  // Task A8: the Tools page lists, sets and clears the settings. An Allow reads each waiting call again through the rules.
  const toolPermissionSettings = createToolPermissionService({ db: deps.db, log: deps.log, heldCalls: rules });
  const toolActionRequests = createToolActionRequestService({
    db: deps.db,
    log: deps.log,
    instanceKey,
    wakes,
    governance,
    requests: interactions,
    toolPolicies,
    toolInvocations,
    permissions: toolPermissions,
  });
  heldCallsRef.decide = toolActionRequests.decide;
  heldCallsCheckRef.current = toolActionRequests;
  // Task A7: once per process, the boot reads again each catalog an old version stored and each waiting tool call.
  const toolCatalogStart = createToolCatalogStart({ db: deps.db, log: deps.log, toolConnections, heldCalls: rules, isBrowserConnection: (row) => browsers.isBrowserConnection(row) });
  // P5b: the outbound door. It owns a token, a session and a refusal, and not one access rule — every call it
  // makes goes through `toolInvocations`, as the agent the gateway speaks as. See the comment at the top of
  // `services/tool-gateways.ts` for why that mapping is the only one that does not fork the rulebook.
  const toolGateways = createToolGatewaysService({ db: deps.db, log: deps.log, publicUrl: config.publicUrl, toolInvocations });
  // P5b: the inbound door, and the mirror image of the one above. It is given no service at all — only the
  // instance's public URL, and a way to ask who is at the browser. The surface it dispatches a tool call into is
  // attached in `createApp`, because the surface *is* the app. See the long comment at the top of
  // `services/public-mcp.ts` for why an inbound caller acts as the person who consented and nothing else.
  /** P5b close: the device grant, receipts, subscriptions and file tickets the door was missing. */
  const publicMcpExtras = createPublicMcpExtras({ db: deps.db, log: deps.log, publicUrl: config.publicUrl, tenancy: slots.TENANCY, secrets, attachments, fetch: deps.publicMcpFetch });
  const publicMcp = createPublicMcpService({ db: deps.db, log: deps.log, publicUrl: config.publicUrl, tenancy: slots.TENANCY, extras: publicMcpExtras });
  toolApprovalRef.open = toolActionRequests.open;
  // An agent asking for a credential it has not got. Its provider registers last, which is cosmetic: `recompute`
  // sorts every provider's answer by age, so the oldest cause still wins whatever the order here.
  const secretProposals = createSecretProposalService({ db: deps.db, log: deps.log, wakes, governance, secrets, trust });
  // A function's stages and the moves between them. A task holds its stage.
  const pipelines = createPipelineService({ db: deps.db });
  const accessRequests = createAccessRequestService({ db: deps.db, tasks, connectorDirect, browsers, registry, setup, waysToConnect });
  connectTaskAccessRef.raiseWithin = accessRequests.raiseWithin;
  browserSignedIn.note = (companyId, connectionId, origins) => accessRequests.noteSignedIn(companyId, connectionId, origins, SYSTEM_ACTOR);
  // An agent's pushes and pull requests. Only the server holds a token.
  // The skill service is built later. A person's pick calls this only after the server is up.
  const engineerSkillRef: Parameters<typeof createCodeDeliveryService>[0]["skills"] = { installForAgentsWithin: notBuiltYet };
  const pullRequests = createPullRequestService({ db: deps.db, log: deps.log, github, secrets, environments, wakes, comments: tasks, workProducts, requests: interactions, instanceDir: config.instanceDir, ...(deps.repositoryUrl ? { repositoryUrl: deps.repositoryUrl } : {}) });
  pullRequestsRef.closeForFunctions = pullRequests.closeForFunctions;
  previewHeadRef.liveHeadOf = pullRequests.liveHeadOf;
  pullActsRef.actHeld = (companyId, act, by) => pullRequests.actHeld(companyId, act, by);
  // A person picks a repository for a delivery. The server hires the engineer and adds the stages.
  const codeDelivery = createCodeDeliveryService({ db: deps.db, log: deps.log, github, secrets, agents, pipelines, skills: engineerSkillRef });
  // Part 1: ways to do better, and the lead's suggest_connection.
  const improvements = createImprovementService({ db: deps.db, log: deps.log, tasks, interactions, accessRequests, waysToConnect });
  // Built after budgets, trust, and the two kinds of ask: the decisions list reads all of them, and the overview's awaiting figure reads it.
  const inbox = createInboxService({ db: deps.db, budgets, trust, secretProposals, accessRequests });
  // Built on the inbox rather than beside it: every badge and every attention row is a reading of the same
  // answer, and a second query would let the sidebar's count disagree with the page under it.
  const attention = createAttentionService({ db: deps.db, inbox, browsers });
  // Labels, uploads, attachments and folders. The bytes land beside the backups, under the instance
  // directory the CLI made — never inside the repository, which is where a relative default would put them.
  // What agents did, the cross-entity timeline, and the operator's own notes.
  const audit = createAuditService({ db: deps.db });
  // A conversation is a task that happens to be one, so this is built on the task service rather than beside it.
  const conversations = createConversationService({ db: deps.db, tasks, instance });
  const statusCards = createStatusCardService({ db: deps.db });
  /** 60 fires a minute per public address, in this process. The door is unauthenticated; see `routines.ts`. */
  const routineFireLimit = createFireLimiter({ limit: 60, windowMs: 60_000 });
  /** Comment threads on passages of a document — a property of documents, which routines are the first owner to need. */
  const annotations = createAnnotationService({ db: deps.db });
  // P2: the team an agent works in, and the business functions that team owns. The work is tasks, so these
  // sit beside the pipeline service and own no table of work.
  // Part C: the routines the server keeps for each lead. They need the skill service, which is built below.
  const keptRoutinesRef: KeptRoutineHook = { ensureKeptRoutinesWithin: notBuiltYet, syncKeptRoutinesWithin: notBuiltYet, teamChangedWithin: notBuiltYet, leadsOfTeamWithin: notBuiltYet, syncTeamWithin: notBuiltYet };
  const companyTeams = createTeamService({ db: deps.db, log: deps.log, banks, keptRoutines: keptRoutinesRef });
  const businessFunctions = createBusinessFunctionService({ db: deps.db, log: deps.log, rules, memory, keptRoutines: keptRoutinesRef });
  /** Task 3.15: Waiting on you reads the pending requests and the proposed rules. */
  const waiting = createWaitingService({ db: deps.db });
  /**
   * P3: the numbers. `facts` holds the measures and their readings; `kpis` reads them over a window. Picking a
   * solution writes both, so they are built before the solution service that writes through them.
   */
  // P3.3: a fact says `browser` only when a live browser of that agent is on the page the measure names. The
  // browser service is the only thing that can read a page's origin, so `facts` takes it.
  const facts = createFactService({ db: deps.db, log: deps.log, browsers, memory, connectTasks });
  const kpis = createKpiService({ db: deps.db, log: deps.log });
  /** Task 4.4: the function's numbers per day and the changes made to the team, on one timeline. */
  const progress = createProgressService({ db: deps.db });
  /** Part F: the tests a team runs. The medians come from the progress service. */
  const experiments = createExperimentService({ db: deps.db, log: deps.log, progress, tasks, memory });
  const teamTests = createTeamTestService({ db: deps.db, log: deps.log, tasks, memory });
  /** Rules: one sentence from the person that every agent obeys. Picking a solution writes them. */
  /** The hold a rule puts on a deliverable task. A held act waits on an `approve` request that carries it. */
  const ruleHolds = createRuleHoldService({ db: deps.db, log: deps.log, requests: interactions, workProducts, heldCalls: rules });
  holdsRef.guardTaskWithin = ruleHolds.guardTaskWithin;
  hireHoldsRef.current = createHireHolds({ requests: interactions });
  /**
   * P5.2: saying yes does the act, and the decision counts on the rule. The interaction service holds the
   * reference this fills in, because the decision and the act are one transaction.
   */
  // Part 9: the plan of each business function. A yes on a plan request accepts it, through the effects.
  const plans = createPlanService({ db: deps.db, log: deps.log, documents, agentApi, interactions });
  /**
   * Skills: the company's doctrine, as files an agent reads in its prompt. The git layer clones into the
   * instance directory and hands a source's credential to git through an askpass helper, never an argument.
   *
   * Built before the solution service, which installs the skills a solution's SKILLS lines declare. Part C: built
   * before the effects too, because a yes to a held skill change writes it.
   */
  const skillGit = deps.skillGit ?? createSkillGit({ git: createGitRunner(), rootDir: join(config.instanceDir ?? join(tmpdir(), "hindsight-os"), "skill-sources") });
  const skillsService = createSkillService({
    db: deps.db,
    log: deps.log,
    git: skillGit,
    secrets,
    tasks: { createWithin: tasks.createWithin, remove: (companyId, taskId, actor) => tasks.remove(companyId, taskId, actor) },
    requests: interactions,
    memory,
    ...(deps.skillCatalog ? { catalog: deps.skillCatalog } : {}),
    ...(deps.skillSolutionCatalog ? { solutionCatalog: deps.skillSolutionCatalog } : {}),
  });
  // Part C5: the acts a lead asks for. Each waits for a person while a rule of its act holds it.
  // Part C5b: the solution service is built below, so a creation reads it through this reference.
  const heldSolutionsRef: { current: SolutionService | null } = { current: null };
  // PRD 4.15.4: the pages of a function, and the team pages the team keeps with keep_page.
  const teamPages = createTeamPageService({ db: deps.db, log: deps.log, memory });
  const heldActs = createHeldActService({ db: deps.db, log: deps.log, plan, tasks, requests: interactions, codeDelivery, agents, teams: companyTeams, businessFunctions, rules, memory, teamPages, solutions: heldSolutionsRef });
  const northStars = createNorthStarService({ db: deps.db, log: deps.log, memory });
  const hypothesesService = createHypothesisService({ db: deps.db, log: deps.log, memory });
  const goalsService = createGoalService({ db: deps.db });
  const schedule = createScheduleService({ db: deps.db, log: deps.log, tasks });
  const approvalEffects = createApprovalEffects({ log: deps.log, tasks, agents, plans, skills: skillsService, heldActs, wakes });
  requestEffectsRef.settleRequestWithin = approvalEffects.settleRequestWithin;
  requestEffectsRef.prepareBeforeDecision = approvalEffects.prepareBeforeDecision;
  engineerSkillRef.installForAgentsWithin = skillsService.installForAgentsWithin;
  const keptRoutines = createKeptRoutines({ db: deps.db, log: deps.log, routines, skills: skillsService });
  Object.assign(keptRoutinesRef, { ensureKeptRoutinesWithin: keptRoutines.ensureKeptRoutinesWithin, syncKeptRoutinesWithin: keptRoutines.syncKeptRoutinesWithin, teamChangedWithin: keptRoutines.teamChangedWithin, leadsOfTeamWithin: keptRoutines.leadsOfTeamWithin, syncTeamWithin: keptRoutines.syncTeamWithin });
  /**
   * P2: picking a solution. Built on the eight services it writes through, because the whole pick is one
   * transaction. A pick that stops halfway leaves a team with four of its six agents.
   */
  const solutions = createSolutionService({
    db: deps.db,
    log: deps.log,
    teams: companyTeams,
    businessFunctions,
    pipelines,
    setup,
    interactions,
    agents,
    tasks,
    routines,
    documents,
    accessRequests,
    facts,
    kpis,
    skills: skillsService,
    rules,
    defaultHarness: deps.runtime?.defaultHarness ?? (async () => ({ kind: await registry.defaultKind(), config: {} })),
    harnessModels: async (kind) => {
      const adapter = registry.get(kind);
      if (!adapter?.listModels) return { ids: [], defaultModel: adapter?.defaultModel ?? null };
      const models = await adapter.listModels({}).catch(() => []);
      // The same default the registry reports to the setup screen.
      return { ids: models.map((m) => m.id), defaultModel: adapter.defaultModel ?? models[0]?.id ?? null };
    },
    banks,
    memory,
    keptRoutines,
  });
  catalogRolesRef.current = solutions.roleHires;
  heldSolutionsRef.current = solutions;
  /**
   * P7: a supervisor hire is given the supervising skill. `install` both installs the catalogue entry (idempotent)
   * and sets its agents; `putAgents` would drop every other holder, so the current holders ride along.
   */
  afterHireRef.current = async (companyId, agent, actor) => {
    if (agent.role !== "supervisor") return;
    const by = actor.kind === "user" ? { kind: "user" as const, id: actor.id } : null;
    const slugs = ["supervising-the-organization"];
    for (const slug of slugs) {
      const have = (await skillsService.list(companyId, null)).find((skill) => skill.slug === slug);
      const current = have ? (await skillsService.get(companyId, have.id, null)).agentIds : [];
      await skillsService.install(companyId, slug, null, [...new Set([...current, agent.id])], by);
    }
  };
  /**
   * Plugins: a product inside the product, kept at arm's length. Without the raw client there is no host and
   * the install route answers 409; the harness passes its own.
   */
  const pluginsService = createPluginService({
    db: deps.db,
    sql: deps.sql,
    log: deps.log,
    secrets: { put: (companyId, key, value) => secrets.put(companyId, key, value), readValue: (companyId, key) => secrets.readValue(companyId, key), remove: (companyId, key) => secrets.remove(companyId, key) },
    examples: deps.pluginExamples ?? (() => EXAMPLE_PLUGINS),
    hostVersion: "0.0.0",
    hostApi: {
      tasksList: (companyId, filter) => tasks.list(companyId, TaskListQuery.parse(filter)),
      // A task a plugin creates is created by the person who installed the plugin: a plugin is not an actor.
      tasksCreate: async (companyId, input, pluginKey, installedByUserId) => {
        if (!installedByUserId) throw new ConflictError("The plugin's installer is gone; nobody to create the task as", { pluginKey });
        const task = await tasks.create(companyId, TaskCreate.parse(input), { kind: "user", id: installedByUserId });
        await pluginsService.recordManagedResource(pluginKey, companyId, "task", task.id, task.id);
        return task;
      },
      agentsList: (companyId) => agents.list(companyId),
    },
  });
  pluginRef.current = pluginsService;
  /** P6b W14: a company as a bundle. Reads through the services that own each entity, so it carries exactly what they say. */
  const portability = createPortabilityService({ db: deps.db, log: deps.log, registry, companies, agents, skills: skillsService, projects, tasks, routines, pipelines, documents, attachments, secrets: { keys: (companyId) => secrets.keys(companyId), bindings: (companyId) => secrets.bindings(companyId) } });
  const overview = createOverviewService({ db: deps.db, runs, waiting });
  const activity = createActivityService({ db: deps.db, costs });
  const autoKick = deps.runtime?.autoKick ?? true;
  const runtime = createRuntime({ db: deps.db, log: deps.log, config, registry, services: { blockers, governance, wakes, keys, agents, tasks, agentApi, secrets, memory, trust, budgets, costs, environments, pullRequests, skills: skillsService, connections: connectionReach, interactions }, bus, runs, autoKick, claimLockTimeoutMs: deps.runtime?.claimLockTimeoutMs, instanceDraining: async () => (await instance.drain()).draining, usage: slots.USAGE });
  if (autoKick) kicker.kick = runtime.kick;
  // An answer whose wake was refused (the agent was paused, say) is delivered again every minute, at most five times.
  runtime.registerPhase("interaction-delivery", { everyMs: 60_000, run: (now) => interactions.retryDeliveries(now).then(() => undefined) });
  // A credential question nobody answered in seven days is not a question any more. Task 10 adds the action-request
  // sweep to this same phase, because both are the same kind of deadline.
  runtime.registerPhase("tool-request-expiry", {
    everyMs: 60_000,
    run: async (now) => {
      await secretProposals.expireDue(now);
      await toolActionRequests.expireDue(now);
    },
  });
  // A local tool server nobody has used for ten minutes is not one anybody needs: stop it, and let the next call
  // start a fresh one. Nothing this product spawns is allowed to be a resident.
  runtime.registerPhase("tool-slot-reaper", { everyMs: 60_000, run: (now) => toolRuntime.reapIdle(now).then(() => undefined) });
  // A lease is the record of a sandbox somebody is paying for, so the one sweep that cannot be skipped: it tears
  // down holds past their expiry, holds whose run ended without releasing them, and every `pending_cleanup` row
  // left by a provider that threw after creating something — including rows whose environment has been deleted,
  // which is the only reason those rows are kept.
  runtime.registerPhase("environment-lease-reaper", { everyMs: 60_000, run: (now) => environments.reapLeases(now).then(() => undefined) });
  // Warm browsers (D5): every sandbox environment that asked for a pool is topped up, so a browser start on it
  // is a claim rather than a schedule-and-pull. Once a minute, because a claimed pod is never returned and the
  // gap a start leaves is filled by the next sweep rather than by the start itself.
  runtime.registerPhase("browser-pools", { everyMs: 60_000, run: (now) => environments.ensureBrowserPools(now).then(() => undefined) });
  // P7 slice two: built after the runtime, because it needs the recovery pass, the executor's in-flight map, and the
  // run service all at once; attached back onto the runtime handle so a sweep can be driven without a request.
  const supervision = createSupervisionService({ db: deps.db, log: deps.log, agents, runs, agentApi, budgets, wakes, blockers, memory });
  const supervisor = createSupervisorService({ db: deps.db, log: deps.log, blockers, runs, recovery: runtime.recovery, executor: runtime.executor, agentApi, wakes, supervision });
  runtime.attachSupervisor(supervisor);
  runtime.registerPhase("supervisor", { everyMs: 60_000, run: (now) => supervisor.sweep(now).then(() => undefined) });
  // Task C2: a restart can lose the distillation after the commit. Every 5 minutes the sweep distils what it missed.
  runtime.registerPhase("person-rules", { everyMs: 300_000, run: (now) => personRules.sweep(now).then(() => undefined) });
  // Plan Part D: the weekly refresh of the lessons with unused inputs, and the revert of a set that made reviews fail more.
  runtime.registerPhase("skill-loop", { everyMs: 3_600_000, run: (now) => skillLoop.weekly(now).then(() => skillLoop.checkReverts(now)).then(() => undefined) });
  // Plan Task G1: the tag log reaches the database once a minute. Once an hour, the audit runs for each organization whose week is over.
  runtime.registerPhase("memory-tag-log", { everyMs: TAG_LOG_FLUSH_MS, run: () => tagLog.flush() });
  runtime.registerPhase("memory-audit", { everyMs: 3_600_000, run: (now) => memoryAudit.weekly(now).then(() => undefined) });
  // Part F: a running test whose review day has come gets one task for the lead. Once an hour is enough for a day.
  runtime.registerPhase("experiments", { everyMs: 3_600_000, run: (now) => experiments.openDueReviews(now).then(() => teamTests.openDueReviews(now)).then(() => undefined) });
  // PRD 4.6 and 5.3: the daily check of each function. Once an hour is enough. Each function claims its own day.
  runtime.registerPhase("outcome-daily", { everyMs: 3_600_000, run: (now) => outcomeLoop.daily(now).then(() => undefined) });
  // A rule with `publishAfterHours` sends out a deliverable nobody answered in time. Once a minute, with the other deadlines.
  runtime.registerPhase("rule-send-out-overdue", { everyMs: 60_000, run: (now) => ruleHolds.sendOutOverdue(now).then(() => undefined) });
  // GitHub cannot reach every server, so the server reads each open pull request. The service decides which are due.
  runtime.registerPhase("pull-request-poll", { everyMs: 60_000, run: (now) => pullRequests.poll(now).then(() => undefined) });
  // An authorization nobody finished is swept on the same minute as the other deadlines in this product.
  runtime.registerPhase("public-mcp-request-expiry", { everyMs: 60_000, run: (now) => publicMcp.expireRequests(now).then(() => undefined) });
  /**
   * The routine clock.
   *
   * Every 30 seconds, which is the resolution a minute-granular schedule needs: a sweep every minute would
   * put a run up to a minute late half the time, and "09:00" that means 09:00:59 is a schedule people stop
   * trusting. It rides the existing tick rather than keeping a timer of its own, so there is one clock in
   * this process and the drain stops it along with everything else.
   */
  runtime.registerPhase("routine-schedules", {
    everyMs: 30_000,
    run: async (now) => {
      routineFireLimit.prune();
      await routines.sweep(now);
    },
  });
  /** PRD 4.4 and 5.3: planned work starts at its time. Every 30 seconds, as the routine clock above (decision 8 of the plan). */
  runtime.registerPhase("scheduled-starts", { everyMs: 30_000, run: (now) => schedule.startDue(now).then(() => undefined) });
  /** Subscription deliveries: new activity becomes deliveries and due deliveries go out, every 15 s. */
  runtime.registerPhase("public-mcp-deliveries", { everyMs: 15_000, run: (now) => publicMcpExtras.sweep(now).then(() => undefined) });
  /** Browsers: the run's progress and cost, the browsers the provider opened, the idle clock, and the self-hosted meter (D7). */
  runtime.registerPhase("browser-sessions", { everyMs: 10_000, run: (now) => browsers.sweep(now).then(() => undefined) });
  // Saved logins (D7): each one an agent may open is checked once a day, a few per company per hour, so a login
  // that lapsed is in the attention feed before a task fails on it. Hourly, because the check opens a browser.
  // A release can add a browser tool. The catalog is read only when a connection is made or refreshed, so each
  // browser connection is refreshed once after the server starts. On 2026-11-19 the Publisher had no browser_upload
  // after next.48 shipped it, because the catalog was from 18 November.
  const browserCatalogsRefreshed = new Set<string>();
  runtime.registerPhase("browser-catalogs", {
    everyMs: 60_000,
    run: async () => {
      const rows = await deps.db.select({ id: toolConnectionsTable.id, companyId: toolConnectionsTable.companyId, config: toolConnectionsTable.config }).from(toolConnectionsTable);
      for (const row of rows) {
        if (browserCatalogsRefreshed.has(row.id) || !browsers.isBrowserConnection(row)) continue;
        browserCatalogsRefreshed.add(row.id);
        await toolConnections.refreshCatalog(row.companyId, row.id).catch((error: unknown) => deps.log.warn("browser catalog refresh failed", { connectionId: row.id, message: error instanceof Error ? error.message : String(error) }));
      }
    },
  });
  runtime.registerPhase("browser-identity-checks", { everyMs: 3_600_000, run: (now) => browsers.checkDueIdentities(now).then(() => undefined) });
  /** The plugin job clock, on the same tick for the same reason; the log cap rides along. */
  runtime.registerPhase("plugin-jobs", {
    everyMs: 30_000,
    run: async (now) => {
      await pluginsService.sweep(now);
      await pluginsService.pruneLogs();
    },
  });
  return { slots, provides, principal, currentActor, instance, attention, attachments, audit, artifacts, conversations, statusCards, routines, keptRoutines, routineFireLimit, annotations, pipelines, setup, waiting, teams: companyTeams, businessFunctions, functionRemoval, progress, decisions, reviews, experiments, teamTests, northStars, hypotheses: hypothesesService, goals: goalsService, schedule, outcomeLoop, teamPages, facts, kpis, rules, personRules, decide, feedbackRouter, lessons, teamInstructions, library, agentMemory, skillLoop, memoryAudit, tagLog, replayNotes, ruleHolds, plans, solutions, skills: skillsService, plugins: pluginsService, portability, connectorDirect, publicMcpExtras, browsers, supervision, companies, keys, blockers, trust, governance, interactions, bus, organizationEvents, runs, costs, budgets, wakes, agents, agentApi, projects, tasks, workProducts, documents, environments, inbox, overview, activity, memory, registry, secrets, secretProposals, accessRequests, aggregators, channels, emailChannels, connectors, waysToConnect, connectionReach, connectTasks, improvements, pullRequests, heldActs, codeDelivery, pendingConnects, connectorConnect, connectorApps, toolConnections, toolProfiles, toolPolicies, toolPermissions, toolPermissionSettings, toolInvocations, toolActionRequests, toolCatalogStart, toolGateways, publicMcp, toolRuntime, harnesses, claudeLogin, supervisor, runtime };
}
export type Services = ReturnType<typeof createServices>;

/**
 * Where this instance's own browsers run: through the relay at HOS_BROWSER_RELAY_URL when one is configured (D1:
 * the control plane then needs no Chromium), else the Chromium found on this machine, else nowhere for the
 * `Local` environment — and the connection says so. The host itself always exists, because a browser in an ssh
 * or sandbox environment is driven from here whatever this machine has (D2). The relay's token reaches the
 * launcher and nothing else.
 */
function selfHostedBrowserHost(config: Config, log: Logger, dataDir: string): LocalBrowserHost {
  if (config.browserRelayUrl) {
    log.info("self-hosted browser available", { relay: config.browserRelayUrl });
    return createLocalBrowserHost({ log, launcher: createRelayLauncher({ url: config.browserRelayUrl, token: config.browserRelayToken ?? "" }), connect: connectCdp });
  }
  const chromium = findChromium(process.env, dataDir);
  if (!chromium) {
    log.info("no Chromium found; the self-hosted browser connection will say so for the Local environment");
    return createLocalBrowserHost({ log, connect: connectCdp });
  }
  log.info("self-hosted browser available", { chromium, sandbox: !config.chromiumNoSandbox });
  return createLocalBrowserHost({ log, launcher: createLocalChromiumLauncher({ chromium: createChromiumLauncher(chromium, { noSandbox: config.chromiumNoSandbox }), dataDir }), connect: connectCdp });
}

export function createApp({ config, deps, services = createServices({ config, deps }) }: { config: Config; deps: AppDeps; services?: Services }) {
  const { slots, provides, principal, currentActor, instance, attention, attachments, audit, artifacts, conversations, statusCards, routines, routineFireLimit, annotations, pipelines, waiting, teams, businessFunctions, functionRemoval, progress, decisions, experiments, teamTests, northStars, hypotheses, goals, outcomeLoop, teamPages, facts, memory, kpis, rules, ruleHolds, plans, solutions, skills: skillsService, plugins: pluginsService, portability, connectorDirect, publicMcpExtras, browsers, supervision, companies, keys, trust, interactions, bus, organizationEvents, runs, costs, budgets, agents, agentApi, projects, tasks, workProducts, documents, environments, inbox, overview, activity, secrets, secretProposals, accessRequests, aggregators, channels, emailChannels, connectors, waysToConnect, connectionReach, connectTasks, improvements, pullRequests, heldActs, codeDelivery, pendingConnects, connectorConnect, connectorApps, toolConnections, toolProfiles, toolPolicies, toolPermissionSettings, toolInvocations, toolActionRequests, toolGateways, publicMcp, toolRuntime, harnesses, claudeLogin, supervisor, runtime } = services;
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const fields = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
        return c.json(errorBody("validation_failed", "Request validation failed", c.get("requestId"), { fields }), 400);
      }
      return undefined;
    },
  });

  // Register before any route: every error body and response header carries the request id,
  // and handlers reach the logger through `c.get("log")`.
  app.use("*", async (c, next) => {
    c.set("requestId", c.req.header("x-request-id") ?? randomUUID());
    c.set("log", deps.log);
    await next();
    c.header("x-request-id", c.get("requestId"));
  });
  // Ahead of every route: with an access token, nothing below answers a browser that does not carry it.
  app.use("*", accessGate(config.accessToken));

  // Default deny for an agent key: everything under /api/v1 that the MCP catalog does not call is the operator's,
  // except a channel's inbound door, which is nobody's API and authenticates itself (`auth/agent-surface.ts`).
  // Mounted ahead of every route, so a route added later needs no guard of its own.
  /**
   * P6b W5: what every agent did, recorded once rather than at each of the thirty claim checks. Only writes are
   * recorded. A row per `GET /agents/me/tasks` would bury the actions. It is mounted ahead of the guard, so a
   * write the guard refuses is recorded too.
   */
  // Run six: an agent names a task by its identifier. The call is sent on with the task's id, ahead of the audit.
  app.use("/api/v1/*", taskIdentifierResolver(deps.db, principal, async (request) => app.fetch(request)));
  app.use("/api/v1/*", agentActionAuditor(deps.db, principal, deps.log));
  app.use("/api/v1/*", agentSurfaceGuard(principal));
  app.use("/api/v1/companies/:companyId/*", companyGuard(principal));
  /**
   * P6b W1: the person-side gate, in front of every company-scoped route rather than inside forty of them.
   * Reads need `company:read`; writes need what `capability-table.ts` declares; a write it does not declare is
   * refused. The role comes from the TENANCY slot. Agents pass through: `trust.requireClaims` checks their claims.
   */
  const registered: { is?: (method: string, path: string) => boolean } = {};
  app.use("/api/v1/companies/:companyId/*", companyCapabilityGuard({ db: deps.db, principal, tenancy: slots.TENANCY, isRegistered: (method, path) => registered.is?.(method, path) ?? false }));

  app.route("/", healthRoutes(config, { ...deps, runtimeProblem: async (companyId) => ((await listOpenRuntimeFaults(deps.db, { companyId })).some((open) => failsTheRun(open.fault) && !open.fault.fix) ? "cannot_save_files" : null) }));
  app.route("/", setupPageRoutes(config));
  app.route("/", instanceRoutes({ db: deps.db, instance, principal, provides, version: config.version, log: deps.log }));
  app.route("/", meRoutes({ db: deps.db, principal, tenancy: slots.TENANCY }));
  app.route("/", harnessRoutes({ harnesses, claudeLogin, secrets }));
  app.route("/", companyRoutes({ companies, principal }));
  app.route("/", agentRoutes({ agents, keys, runs, currentActor, principal }));
  app.route("/", agentMeRoutes({ principal, agentApi, trust, plans, db: deps.db }));
  app.route("/", supervisionRoutes({ supervision, trust, principal }));
  app.route("/", agentGovernanceRoutes({ db: deps.db, principal, interactions, agents, trust, secretProposals, secrets }));
  app.route("/", agentProjectRoutes({ principal, trust, projects }));
  app.route("/", interactionRoutes({ interactions, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", trustRoutes({ trust, principal, currentActor }));
  app.route("/", projectRoutes({ projects }));
  app.route("/", teamRoutes({ teams, functionRemoval, currentActor }));
  app.route("/", businessFunctionRoutes({ businessFunctions, progress, decisions, functionRemoval, records: (companyId, id) => recordsOfFunction(deps.db, companyId, id), currentActor, principal }));
  app.route("/", factRoutes({ facts, currentActor, principal }));
  app.route("/", lookbackRoutes({ memory, principal }));
  app.route("/", agentRecallRoutes({ memory, principal }));
  app.route("/", agentReviewRoutes({ principal, trust, reviews: services.reviews }));
  app.route("/", agentMemoryRoutes({ principal, trust, agentMemory: services.agentMemory }));
  app.route("/", agentSkillRoutes({ skills: skillsService, principal }));
  app.route("/", planRoutes({ plans, principal, trust }));
  app.route("/", improvementRoutes({ improvements, principal, trust }));
  app.route("/", pullRequestRoutes({ pullRequests, principal, trust }));
  app.route("/", heldActRoutes({ heldActs, principal, trust }));
  app.route("/", repositoryRoutes({ codeDelivery, currentActor }));
  app.route("/", learnedRoutes({ memory, teamPages, principal }));
  app.route("/", experimentRoutes({ experiments, principal }));
  app.route("/", outcomeRoutes({ northStars, hypotheses, goals, heldActs, outcomeLoop, teamTests, teamPages, principal, currentActor }));
  app.route("/", kpiRoutes({ kpis, facts, currentActor, principal }));
  app.route("/", ruleRoutes({ rules, ruleHolds, principal, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY }, personRules: services.personRules, replayNotes: services.replayNotes }));
  app.route("/", solutionRoutes({ solutions, companies, currentActor }));
  app.route("/", taskRoutes({ tasks, currentActor, principal, agentApi, runs, bus, trust, db: deps.db }));
  app.route("/", runRoutes({ runs, bus, watchdog: runtime.watchdog, currentActor }));
  app.route("/", organizationEventRoutes({ bus: organizationEvents.bus, principal, db: deps.db, companies }));
  app.route("/", documentRoutes({ documents, currentActor, principal, trust }));
  app.route("/", searchRoutes({ search: createSearchService({ db: deps.db }) }));
  app.route("/", environmentRoutes({ environments }));
  app.route("/", inboxRoutes({ inbox, attention, principal }));
  app.route("/", attentionRoutes({ attention, principal }));
  app.route("/", attachmentRoutes({ attachments, currentActor }));
  app.route("/", artifactRoutes({ artifacts, currentActor }));
  app.route("/", conversationRoutes({ conversations, principal }));
  app.route("/", statusCardRoutes({ statusCards, currentActor }));
  app.route("/", routineRoutes({ routines, currentActor, fireLimit: routineFireLimit }));
  app.route("/", annotationRoutes({ annotations, currentActor, principal }));
  app.route("/", pipelineRoutes({ pipelines, currentActor, principal }));
  app.route("/", workProductRoutes({ workProducts, currentActor }));
  app.route("/", waitingRoutes({ waiting, principal }));
  app.route("/", skillRoutes({ skills: skillsService, currentActor, principal }));
  app.route("/", lessonRoutes({ lessons: services.lessons, principal }));
  app.route("/", memoryAuditRoutes({ memoryAudit: services.memoryAudit }));
  app.route("/", teamInstructionRoutes({ instructions: services.teamInstructions, principal }));
  app.route("/", pluginRoutes({ db: deps.db, plugins: pluginsService, principal }));
  app.route("/", portabilityRoutes({ portability, principal }));
  app.route("/", pluginUiRoutes({ uiDirFor: (pluginKey) => pluginsService.uiDirFor(pluginKey) }));
  app.route("/", overviewRoutes({ overview, principal }));
  app.route("/", activityRoutes({ activity, audit, principal }));
  app.route("/", costRoutes({ costs, currentActor }));
  app.route("/", budgetRoutes({ budgets }));
  app.route("/", supervisorRoutes({ supervisor }));
  app.route("/", secretRoutes({ secrets, currentActor }));
  app.route("/", aggregatorRoutes({ aggregators, connectorDirect, pendingConnects, webUrl: config.webUrl }));
  app.route("/", browserRoutes({ browsers, companies, principal, accessRequests, interactions, currentActor }));
  app.route("/", chatChannelRoutes({ channels, currentActor }));
  app.route("/", chatEmailRoutes({ email: emailChannels }));
  // Last, and the comment on `chatUnknownProviderRoute` says why: every provider's door names itself in its own
  // path pattern so none can shadow another, and this catches what none of them claimed.
  app.route("/", chatUnknownProviderRoute());
  app.route("/", connectorRoutes({ db: deps.db, connectors, connectorConnect, connectorDirect, connectorApps, connectTasks, currentUser: deps.currentUser }));
  app.route("/", connectorWaysRoutes({ waysToConnect, connectTasks, pendingConnects, currentUser: deps.currentUser }));
  app.route("/", connectionReachRoutes({ connectionReach }));
  app.route("/", secretProposalRoutes({ secretProposals, currentActor }));
  // P10b Task 9: the account ask — the agent's door and the operator's answer, beside the credential's.
  app.route("/", accessRequestRoutes({ principal, currentActor, trust, accessRequests }));
  app.route("/", toolApplicationRoutes({ toolConnections }));
  app.route("/", toolConnectionRoutes({ toolConnections, currentActor }));
  app.route("/", toolProfileRoutes({ toolProfiles }));
  app.route("/", toolPolicyRoutes({ toolPolicies, currentActor }));
  app.route("/", toolPermissionRoutes({ db: deps.db, toolPermissions: toolPermissionSettings, principal }));
  app.route("/", toolAuditRoutes({ toolInvocations }));
  app.route("/", toolRuntimeRoutes({ toolRuntime }));
  app.route("/", toolActionRequestRoutes({ toolActionRequests, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", toolGatewayRoutes({ toolGateways }));
  app.route("/", publicMcpConnectionRoutes({ publicMcp, extras: publicMcpExtras }));
  app.route("/", agentToolRoutes({ principal, toolInvocations, connectionReach, trust }));
  // Outside /api/v1, and so outside the agent-surface guard: a gateway token is neither the operator nor an
  // agent key, and `mcp-gateway.ts` is the only place it is ever verified.
  app.route("/", mcpGatewayRoutes({ toolGateways }));
  // Outside /api/v1 for the same reason: an access token belonging to a grant is a third credential, verified
  // in `public-mcp.ts` and nowhere else. The metadata documents it publishes are at `/.well-known/*`, which has
  // to be the instance root because that is where an OAuth client looks.
  app.route("/", publicMcpRoutes({ publicMcp, extras: publicMcpExtras, currentUser: deps.currentUser }));
  /**
   * Task 7.1: the HTTP slot's routes. The slot gets the request with its full path, and does its own auth: a
   * webhook from the cloud carries no person. Null from the slot is 404, as for any path that is not a route.
   */
  app.all("/api/v1/ext/*", async (c) => {
    const answer = await slots.HTTP.handle(c.req.raw);
    if (answer === null) return c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`, c.get("requestId")), 404);
    if (!(answer instanceof Response)) throw new Error(`The HTTP slot answered ${c.req.method} ${c.req.path} with something that is not a Response`);
    return answer;
  });

  app.doc("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Hindsight-OS API", version: "0.0.0" },
  });

  /**
   * Now that every module is mounted, the capability guard can tell a route it has no rule for from a path
   * that is not a route at all. The first is this repository's mistake and is refused; the second is an
   * ordinary 404, and answering it with a 403 would both be wrong and tell a caller which paths exist.
   */
  registered.is = registeredCompanyRoutes(app.routes);

  app.notFound((c) => c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`, c.get("requestId")), 404));
  app.onError((err, c) => toErrorResponse(err, c));

  /**
   * The inbound MCP door's one and only way to do anything: a request on this app's own `/api/v1`, as the person
   * whose consent the caller is carrying.
   *
   * This is deliberately `app.request` and not a service call. A tool call from an outside assistant therefore
   * runs the whole chain — `agentSurfaceGuard`, `companyGuard`, the route's own validation, `requireUser`, the
   * service, the governance recompute, the activity row, `onError` — in exactly the order and with exactly the
   * code that runs when that person clicks the same thing in the web app. Not "the same rules" by inspection;
   * the same code, reached the same way. A second rulebook is not prevented by a convention here, it is
   * unreachable: `services/public-mcp.ts` holds no service and no `Database` write path, so this function is the
   * only verb it has.
   *
   * The principal travels in the third argument, which is Hono's `Bindings` — the object the server adapter
   * builds per request from the connection it accepted, never from the bytes a client sent. So an HTTP request
   * cannot carry one, and `createPrincipalResolver` reads it only when it is there (see `env.ts`).
   *
   * No `authorization` header is forwarded. The token the outside client presented was verified at the door and
   * is not a credential on this surface; sending it on would make the agent-key resolver try to parse it.
   */
  publicMcp.attachSurface(async (actingAs, request) => {
    const init: RequestInit = { method: request.method, headers: { accept: "application/json" } };
    if (request.body !== undefined) {
      init.headers = { ...(init.headers as Record<string, string>), "content-type": "application/json" };
      init.body = JSON.stringify(request.body);
    }
    const response = await app.request(request.path, init, { actingPrincipal: { kind: "user", user: actingAs } });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        // Our own surface always answers JSON, so this is a bug rather than a protocol variation. The status is
        // still the truth about what happened, and the assistant gets a sentence instead of a parse error.
        body = { error: { code: "bad_response", message: `${request.method} ${request.path} answered ${response.status} with a body that is not JSON` } };
      }
    }
    return { status: response.status, body };
  });

  // The runtime handle: index.ts starts and stops it; the test harness drives tick() without a request.
  // `toolRuntime` and `browsers` ride along for one reason: shutdown has to stop the children this process
  // started, and close the browsers it opened so their leases are released rather than reaped (D3).
  /**
   * The live browser socket is attached to the HTTP server, not mounted in the app: a WebSocket upgrade is not
   * a fetch, so `index.ts` hands it the raw request. See `routes/browser-live.ts` for why it is a socket.
   */
  const live = createBrowserLive({ browsers, log: deps.log });
  return Object.assign(app, { runtime, toolRuntime, browsers, live });
}

export type App = ReturnType<typeof createApp>;
