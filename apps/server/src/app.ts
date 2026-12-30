import { settleAssignedAccessRead, type AssignedRead } from "./services/settle-assigned-access-read";
import type { ResearchPermissions } from "./services/task-research-source";
import { customMcpRoutes } from "./routes/custom-mcp";
import { createCustomMcpService } from "./services/custom-mcp";
import type { MetricSourceFor } from "./services/catalog-source-reader";
import { resumeWorkCapacityWaiters } from "./services/work-capacity";
import { similarWorkRoutes } from "./routes/agent-similar-work";
import { createWorkProductMemorySearch } from "./services/work-product-memory-search";
import { createWorkProductMemoryDelivery } from "./services/work-product-memory-delivery";
import { createWorkMemorySettings } from "./services/work-memory-settings";
import { feedbackDecisionRoutes } from "./routes/agent-feedback-decisions";
import { createFeedbackDecisionStore } from "./services/feedback-decisions";
import { createFeedbackDelivery } from "./services/feedback-decision-delivery";
import { createLookbackReports } from "./services/lookback-reports";
import { reconcileAccessRequestsOnBoot } from "./services/access-request-reconciliation";
import { dispatchPendingLookbacks } from "./services/work-product-lookbacks";
import { readLookbackSource } from "./services/lookback-source";
import { agentLookbackRoutes } from "./routes/agent-lookbacks";
import { createRequestThreadService } from "./services/request-threads";
import { createRequestThreadReads, findRequestThreadBySource } from "./repos/request-threads";
import {privateMailGuard} from "./auth/private-mail";
import { createRequestThreadReconciler } from "./services/reconcile-request-threads";
import { createMailboxConversations, createMailboxCounts, createMailboxService } from "./services/mailbox";
import { mailHistory } from "./services/mail-history";
import { createMailFeedback } from "./services/mail-feedback";
import { createMailThreads } from "./services/mail-threads";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Database, Executor } from "@hindsightai/db";
import { toolConnections as toolConnectionsTable } from "@hindsightai/db";
import type { HindsightBanks } from "@hindsightai/hindsight-client";
import { hasDiscoveredModels, harnessesForAssignment, TaskCreate, TaskListQuery, type AgentHarness } from "@hindsightai/shared";
import type postgres from "postgres";
import { EXAMPLE_PLUGINS } from "@hindsightai/plugin-examples";
import { createPluginService, type PluginService } from "./plugins/service";
import { pluginUiRoutes } from "./plugins/ui";
import { pluginRoutes } from "./routes/plugins";
import { portabilityRoutes } from "./routes/portability";
import { browserRoutes } from "./routes/browsers";
import { learningsRoutes } from "./routes/learnings";
import { createLearningsService } from "./services/learnings";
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
import { accessGate, crossSiteWriteGuard } from "./auth/access-gate";
import { agentSurfaceGuard } from "./auth/agent-surface";
import { taskIdentifierResolver } from "./auth/task-identifiers";
import { agentActionAuditor } from "./auth/agent-audit";
import { companyCapabilityGuard, registeredCompanyRoutes } from "./auth/capabilities";
import { companyGuard, createActorResolver, createPrincipalResolver } from "./auth/current-actor";
import { localOperator, type CurrentUserResolver } from "./auth/current-user";
import type { SlotProvides, Slots } from "@hindsightai/shared";
import { createOrganizationBanks } from "./slots/banks";
import { defaultSlots } from "./slots/defaults";
import type { Config } from "./config";
import { createSecretBox, loadInstanceKey } from "./crypto/secret-box";
import type { AppEnv } from "./env";
import { ConflictError, errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { defaultConnector, type McpConnector } from "./mcp/client";
import { stubConnector } from "./mcp/stub-connector";
import { listCompanies, setCompanyPauseReason } from "./repos/companies";
import { accessRequestRoutes } from "./routes/access-requests";
import { createBrowserLive } from "./routes/browser-live";
import { activityRoutes } from "./routes/activity";
import { agentGovernanceRoutes } from "./routes/agent-governance";
import { agentMeRoutes } from "./routes/agent-me";
import { agentRoutes } from "./routes/agents";
import { agentToolRoutes } from "./routes/agent-tools";
import { budgetRoutes } from "./routes/budgets";
import { businessFunctionRoutes } from "./routes/business-functions";
import { planRoutes } from "./routes/plans";
import { improvementRoutes } from "./routes/improvements";
import { heldActRoutes } from "./routes/held-acts";
import { companyRoutes } from "./routes/companies";
import { costRoutes } from "./routes/costs";
import { documentRoutes } from "./routes/documents";
import { environmentRoutes } from "./routes/environments";
import { factRoutes } from "./routes/facts";
import { agentSkillRoutes } from "./routes/agent-skills";
import { agentTeamSetupRoutes } from "./routes/agent-team-setup";
import { dashboardLayoutRoutes } from "./routes/dashboard-layout";
import { agentWorkDefinitionRoutes } from "./routes/agent-work-definitions";
import { createDocumentReviewHandoff } from "./services/document-review-handoff";
import { agentReviewRoutes } from "./routes/agent-reviews";
import { taskSkillRoutes } from "./routes/task-skill";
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
import { setupChangeRoutes } from "./routes/setup-changes";
import { teamChangeRoutes } from "./routes/team-changes";
import { attachmentRoutes } from "./routes/attachments";
import { attentionRoutes } from "./routes/attention";
import { searchRoutes } from "./routes/search";
import { instanceRoutes } from "./routes/instance";
import { meRoutes } from "./routes/me";
import { overviewRoutes } from "./routes/overview";
import { retryTeamPlanLimit } from "./services/retry-team-plan-limit";
import { teamRoutes, type TeamRouteDeps } from "./routes/teams";
import { runRoutes } from "./routes/runs";
import { organizationEventRoutes } from "./routes/organization-events";
import { createOrganizationEventService } from "./services/organization-events";
import { secretProposalRoutes } from "./routes/secret-proposals";
import { aggregatorRoutes } from "./routes/aggregators";
import { slackInboxPreferenceRoutes } from "./routes/slack-inbox-preferences";
import { createSlackInboxWorker } from "./services/slack-inbox-worker";
import { chatChannelRoutes, chatUnknownProviderRoute } from "./routes/chat-channels";
import { chatEmailRoutes } from "./routes/chat-email";
import { connectorRoutes } from "./routes/connectors";
import { connectorWaysRoutes } from "./routes/connector-ways";
import { createAgentToolInspection } from "./services/agent-tool-inspection";
import { connectionReachRoutes } from "./routes/connection-reach";
import { secretRoutes } from "./routes/secrets";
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
import { createTeamBanks } from "./services/team-banks";
import { createTeamTestService } from "./services/team-tests";
import { createDecisionService } from "./services/decisions";
import { createProgressService } from "./services/progress";
import { createKpiService } from "./services/kpis";
import { createHireHolds, createRuleHoldService } from "./services/rule-holds";
import { createRuleService } from "./services/rules";
import { createPersonNotes } from "./services/person-notes";
import { createTeamSetupService } from "./services/team-setup";
import { createDecideService } from "./services/decide";
import { createHarnessDecider, instanceHarness } from "./services/decide-harness";
import { loadHarnessSecrets } from "./runtime/executor";
import { createSetupChangeService } from "./services/setup-changes";
import { createTeamChangeService } from "./services/team-changes";
import { createTaskSkillService } from "./services/task-skill";
import { createFeedbackRouter, type NoteRouter } from "./services/feedback-router";
import { createReviewService } from "./services/reviews";
import { createHoldNow, type HeldCallCheck } from "./services/rule-release";
import { createApprovalEffects, type RequestEffectsSeam } from "./services/approval-effects";
import { createKeptRoutines, keptRoutineOf, PLAN_ROUTINE_KEY, type KeptRoutineHook } from "./services/kept-routines";
import { createRoutineService, type RoutineService } from "./services/routines";
import { createGitRunner, createSkillGit, type SkillGit } from "./services/skill-git";
import { allSolutionSkills, shippedSkills, type CatalogSkill } from "@hindsightai/skills-catalog";
import { createSkillService, type SkillService } from "./services/skills";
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
import { createBudgetService } from "./services/budgets";
import { createCompanyService } from "./services/companies";
import { createCostService } from "./services/costs";
import { createGovernanceBlockers } from "./services/governance-blockers";
import { createClaudeLoginService, spawnSetupTokenPty, type PtyChild } from "./services/claude-login";
import { createDocumentService } from "./services/documents";
import { createSearchService } from "./services/search";
import { createEnvironmentService } from "./services/environments";
import { createAccessRequestService } from "./services/access-requests";
import { createHarnessDiscovery } from "./services/harness-discovery";
import { createHarnessService, realHarnessProbeDeps, type HarnessProbeDeps } from "./services/harnesses";
import { createInboxService } from "./services/inbox";
import { createAnswerRecorder } from "./services/answers-document";
import { createInteractionService, type HeldCallSeam, type SetupAnswerSeam } from "./services/interactions";
import { createPlanService } from "./services/plans";
import { createHeldActService } from "./services/held-acts";
import { createScheduleService } from "./services/schedule";
import { createOutcomeLoop, reasonWords, type PlanHook } from "./services/outcome-loop";
import { createNorthStarService } from "./services/north-stars";
import { createHypothesisService } from "./services/hypotheses";
import { createGoalService } from "./services/goals";
import { createSetupService } from "./services/setup";
import { createGettingStartedService, stepDoneRefusalWithin, type GettingStartedService } from "./services/getting-started";
import { createFunctionRemovalService } from "./services/function-removal";
import { createOverviewService } from "./services/overview";
import { createCredentialSignal } from "./services/credential-signal";
import { createSecretProposalService } from "./services/secret-proposals";
import { createAggregatorsService } from "./services/aggregators";
import { createConnectorConnectService } from "./services/connector-connect";
import { createConnectorAppsService } from "./services/connector-apps";
import { createConnectorsService } from "./services/connectors";
import { createWaysToConnectService } from "./services/ways-to-connect";
import { createConnectTasksService } from "./services/connect-tasks";
import { createImprovementService } from "./services/improvements";
import { createConnectionReachService } from "./services/connection-reach";
import { createPendingConnectsService } from "./services/pending-connects";
import { createSecretsService } from "./services/secrets";
import { findAgent } from "./repos/agents";
import { hasOpenTaskWithBlocker } from "./repos/tasks";
import { probeCodexShellHealth } from "./adapters/codex-local/shell-health";
import { agentWorkDir } from "./runtime/workdir";
import { createSupervisorService } from "./services/supervisor";
import { createTaskService, type ChannelPublishSeam, type TaskHoldSeam, type TaskService, type TaskSetupSeam, type TaskStageMoveSeam } from "./services/tasks";
import { createStageMoves } from "./services/stage-moves";
import { createWorkProductService } from "./services/work-products";
import { createToolConnectionsService } from "./services/tool-connections";
import { createToolCatalogStart } from "./services/tool-catalog-start";
import { createToolActionRequestService } from "./services/tool-action-requests";
import { createToolGatewaysService } from "./services/tool-gateways";
import { createPublicMcpService } from "./services/public-mcp";
import { createToolInvocationsService, type ToolApprovalSeam } from "./services/tool-invocations";
import { createToolPoliciesService } from "./services/tool-policies";
import { clearPermission, createToolPermissionService, setPermission } from "./services/tool-permissions";
import { createWebToolService } from "./services/web-tools";
import { createToolRuntimeService, type SlotCaller } from "./services/tool-runtime";
import { createPublishFileGuard } from "./services/publish-file";
import { createToolProfilesService } from "./services/tool-profiles";
import { createTrustService } from "./services/trust";
import { createWakeService } from "./services/wakes";

export interface RuntimeOptions {
  /** Test override for wake and finalizer kicks. True enables kicks immediately, false leaves scheduling manual. Production enables kicks at runtime.start(). */
  autoKick?: boolean | undefined;
  /** The harness a hire gets when the request names none; defaults to the registry's recommendation (`process` when no CLI is detected). The test harness pins the fake. */
  defaultHarness?: (() => AgentHarness | Promise<AgentHarness>) | undefined;
  /** The scheduler's claim lock_timeout; the admission_lock test shortens it from the 2 s default. */
  claimLockTimeoutMs?: number | undefined;
}

export type AppDeps = HealthDeps & {
  metricSourceFor?: MetricSourceFor | undefined;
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
  runtime?: RuntimeOptions | undefined;
};

/** Every service and resolver the routes are built over, so the test harness can drive them without a request. */
export function createServices({ config, deps }: { config: Config; deps: AppDeps }) {
  // One resolver for the operator and for agents: a bearer key makes the caller an agent, bound to a run when the header names one.
  const principal = createPrincipalResolver(deps.db, deps.currentUser, (config.processRole ?? "all") !== "all");
  const slots = deps.slots ?? defaultSlots({ hindsightUrl: config.hindsightUrl, hindsightApiKey: config.hindsightApiKey, operator: localOperator(deps.db) });
  const provides: SlotProvides = deps.provides ?? { signIn: false, organizationSwitch: false, members: false, billing: false };
  // Task 7.1: every bank id and every Hindsight client for an organization comes from the MEMORY slot through this.
  const banks = createOrganizationBanks({ memory: slots.MEMORY, client: deps.hindsight, url: config.hindsightUrl, apiKey: config.hindsightApiKey, fake: config.hindsightMode === "fake" });
  const currentActor = createActorResolver(principal);
  /** The shipped skills. A test passes its own. Each reader of the built-in set gets this 1 function. */
  const skillCatalog = deps.skillCatalog ?? shippedSkills;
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
    dataDir: config.instanceDir ?? join(tmpdir(), "flywheel"),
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
  const browserLocal = deps.browserLocal === undefined ? selfHostedBrowserHost(config, deps.log, config.instanceDir ?? join(tmpdir(), "flywheel")) : deps.browserLocal;
  // Where work runs. Built before the company service, which creates every company's `Local` row inside the
  // create transaction: no field to fill, no name to invent, and no behaviour change for a company that never
  // opens the page.
  const environments = createEnvironmentService({ db: deps.db, log: deps.log, registry, providers, secrets, localBrowserLauncher: browserLocal?.launcher ?? null });
  // The skills service is built below. A new organization gets its built-in skills through this reference.
  const skillsRef: { current: SkillService | null } = { current: null };
  const companies = createCompanyService({
    db: deps.db,
    skills: { writeBuiltInWithin: (tx, companyId) => skillsRef.current!.writeBuiltInWithin(tx, companyId) },
    banks,
    tenancy: slots.TENANCY,
    log: deps.log,
    environments,
    budgets: { createWithin: (tx, companyId, input) => budgets.createWithin(tx, companyId, input) },
  });
  const harnesses = createHarnessService({ registry, probes: deps.harnessProbes ?? realHarnessProbeDeps() });
  const discovery = createHarnessDiscovery({ db: deps.db, registry, config, harnesses, secrets,
    warn: () => deps.log.warn("Harness discovery could not refresh its observations") });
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
  const distributed = (config.processRole ?? "all") !== "all";
  const bus = new RunEventBus(distributed ? { db: deps.db, sql: deps.sql, log: deps.log } : undefined);
  const runs = createRunService({ db: deps.db, log: deps.log, bus, logMaxBytes: config.runLogMaxBytes, wakes });
  // The live events of each organization: Postgres tells this process of each committed change, and every open page hears of it.
  const organizationEvents = createOrganizationEventService({ db: deps.db, sql: deps.sql, log: deps.log });
  if (!distributed || config.processRole === "api") void organizationEvents.start();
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
  // Task 3.16: a hire waits only when a rule holds it. The rules and the request store are built below.
  const hireHoldsRef: { current: HireHoldSeam | null } = { current: null };
  // Part 9, Task 9.4: a hire by role key reads the catalog entry. The solution service is built below.
  const catalogRolesRef: { current: CatalogRoleSeam | null } = { current: null };
  // The bank of each team. A new function and the boot resync write through it.
  const teamBanks = createTeamBanks({ db: deps.db, banks, log: deps.log });
  const agents = createAgentService({
    readHarnessKey: (companyId, key) => secrets.readValue(companyId, key),
    db: deps.db,
    log: deps.log,
    keys,
    blockers,
    wakes,
    runs,
    registry,
    defaultHarness: deps.runtime?.defaultHarness ?? (async () => ({ kind: await registry.defaultKind(), config: {} })),
    hireHolds: hireHoldsRef,
    catalogRoles: catalogRolesRef,
  });
  // One place decides which governance cause a task shows, so requests and budgets never fight over the task's
  // single open blocker; each service registers its provider when it is built.
  const governance = createGovernanceBlockers({ blockers });
  const tasksRef: { current: Pick<TaskService, "createWithin"> | null } = { current: null };
  // The rule hold service is built after the tasks, so the seam holds nothing until it is filled in below.
  const holdsRef: TaskHoldSeam = { guardTaskWithin: async () => null };
  // The setup service is built after the tasks. Until then a cancelled task starts no function.
  const taskSetupRef: TaskSetupSeam = { startFunctionIfNothingOwed: async () => false };
  // The stage moves need the task create path, so they are built after the tasks and fill this seam in.
  const stageMovesRef: TaskStageMoveSeam = { applyOutcomeWithin: notBuiltYet, afterTaskDoneWithin: notBuiltYet, sendBackWithin: notBuiltYet, askForNextTaskOfTaskWithin: notBuiltYet };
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
  // Each place where the person writes a note hands it to the router. The router is built later, so the seam is filled in late.
  const noteRouterRef: NoteRouter = { route: async () => {} };
  const researchPermissions: { current?: ResearchPermissions } = {};
  const tasks = createTaskService({ issueResponsibilities: config.outcomeIssuance !== false, openDeliveryFile:async id=>(await attachments.openContent(id)).stream, researchPermissions, db: deps.db, log: deps.log, tenancy: slots.TENANCY, blockers, governance, wakes, channels: channelsRef, holds: holdsRef, setup: taskSetupRef, moves: stageMovesRef, plan, notes: noteRouterRef });
  // The decisions of a function, each with the move of the north star's measure after it.
  const decisions = createDecisionService({ db: deps.db });
  // Spec §5: the decisions. They read their thresholds once, here. Below a threshold, the caller asks the person.
  // Without the decision model, the harness of the instance decides (the owner's decision of 2026-11-23).
  const decide = createDecideService({
    db: deps.db,
    log: deps.log,
    config,
    harness: createHarnessDecider({ log: deps.log, harness: instanceHarness(registry), env: (companyId) => loadHarnessSecrets(secrets, companyId) }),
  });
  // Plan Part F: a review answers each check of the person's rules.
  const reviews = createReviewService({ db: deps.db, log: deps.log, tasks, skillCatalog });
  // An agent sets the skill of its task.
  const outcomeLoop = createOutcomeLoop({ db: deps.db, log: deps.log, tasks });
  // Work products carry the stage. A given stage task goes through the task create path.
  // Part 3: the getting-started steps are built further down. A pilot that goes out ends its step through this.
  const gettingStartedRef: { current: GettingStartedService | null } = { current: null };
  const stageMoves = createStageMoves({ log: deps.log, holds: holdsRef, tasks, wakes, runs, gettingStarted: gettingStartedRef });
  const documents = createDocumentService({ db: deps.db, log: deps.log, banks });
  const workProducts = createWorkProductService({ db: deps.db, log: deps.log, moves: stageMoves, tasks, documents, tenancy: slots.TENANCY, webUrl: config.webUrl });
  Object.assign(stageMovesRef, { applyOutcomeWithin: stageMoves.applyOutcomeWithin, afterTaskDoneWithin: stageMoves.afterTaskDoneWithin, sendBackWithin: stageMoves.sendBackWithin, askForNextTaskOfTaskWithin: stageMoves.askForNextTaskOfTaskWithin });
  tasksRef.current = tasks;
  /**
   * Recurring work, and the clock or the webhook that starts it.
   *
   * Built on the task service's own transactional create, so a task a routine materialised is
   * indistinguishable from one anybody asked for by hand — same thread, same requests, same audit trail.
   */
  const routines = createRoutineService({ db: deps.db, log: deps.log, tasks, publicBaseUrl: config.publicUrl });
  routinesRef.current = routines;
  // One question or confirmation at a time on a task, with its answer carried back to the agent that asked.
  // The setup service is built after the documents. Until then the seam is empty, and answers start nothing.
  const setupSeam: SetupAnswerSeam = { lockDeclineWithin: async () => null, answeredWithin: async () => undefined };
  // Task 3.14: a decision on an `approve` request runs its act through services built further down.
  const requestEffectsRef: RequestEffectsSeam = { settleRequestWithin: notBuiltYet };
  // Task 3.16: a held tool call is decided by the tool layer, which is built further down.
  const heldCallsRef: HeldCallSeam = { decide: notBuiltYet };
  const lookbackReports = createLookbackReports({ db: deps.db, documents, teamBanks, tasks });
  // Every answer of the boss goes into "What the boss told the team": a setup answer, a connection, and the answer to a question of an agent.
  const recordAnswerWithin = createAnswerRecorder({ log: deps.log, documents });
  const interactions = createInteractionService({ db: deps.db, log: deps.log, plan, wakes, tasks, governance, setup: setupSeam, effects: requestEffectsRef, toolCalls: heldCallsRef, notes: noteRouterRef, recordAnswerWithin });
  // Part 3: the requests an install makes of the person, and the start of a function when the last is answered.
  // Part 3: the getting-started steps of a function. A step's task that closes moves its step through the task seam.
  const gettingStarted = createGettingStartedService({ log: deps.log, tasks, wakes });
  gettingStartedRef.current = gettingStarted;
  const setup = createSetupService({ log: deps.log, tasks, recordAnswerWithin, interactions, gettingStarted });
  setupSeam.lockDeclineWithin = setup.lockDeclineWithin;
  setupSeam.answeredWithin = setup.answeredWithin;
  taskSetupRef.startFunctionIfNothingOwed = setup.startFunctionIfNothingOwed;
  taskSetupRef.stepTaskClosedWithin = gettingStarted.stepTaskClosedWithin;
  taskSetupRef.stepDoneRefusalWithin = stepDoneRefusalWithin;
  const budgets = createBudgetService({
    db: deps.db,
    log: deps.log,
    costs,
    agents,
    runs,
    governance,
    setCompanyPause: async (companyId, reason) => void (await setCompanyPauseReason(deps.db, companyId, reason)),
  });
  // Budgets answer last, after the requests, so the recompute's oldest-cause order is the only thing
  // that decides which sentence a task shows.
  governance.register((tx, companyId, taskId) => budgets.provider(tx, companyId, taskId));
  // Both depend on nothing but the database and the configured directory, and the agent API needs them to take
  // a handover, so they are built here rather than further down.
  const attachments = createAttachmentService({ db: deps.db, log: deps.log, sharedAssetDir: config.sharedAssetDir, dataDir: config.instanceDir ?? join(tmpdir(), "flywheel") });
  const artifacts = createArtifactService({ db: deps.db });
  const agentApi = createAgentApiService({ holds: holdsRef, db: deps.db, log: deps.log, tasks, runs, wakes, blockers, documents, trust, attachments, artifacts, config, requests: interactions, workProducts, moves: stageMoves, reviews });
  // The connector seam is chosen exactly once, here: everything downstream takes whatever this hands it. The
  // stub is the Playwright flow's, and `config.stubMcp` is only ever true when FLYWHEEL_STUB_MCP=1 says so.
  const connector = deps.mcp ?? (config.stubMcp ? stubConnector : defaultConnector);
  // Built before the connections service, which opens every local session through it: a connection whose
  // transport is `local_stdio` is a child process, pooled per connection, and the credentials it needs reach it
  // on its environment and never on its command line.
  const toolRuntime = createToolRuntimeService({ db: deps.db, log: deps.log, connector, secrets, trust, requestScoped: Boolean(distributed) });
  /**
   * P6b W13: the plugin host is built after the tool layer (its sessions ride the same policy) but the tool
   * layer needs a way to open a plugin session, so the reference is bound late. Nothing calls it before both exist.
   */
  const pluginRef: { current: PluginService | null } = { current: null };
  const pluginSessions = { open: (companyId: string, pluginKey: string, caller: SlotCaller) => {
    if (!pluginRef.current) throw new ConflictError("This instance has no plugin host", { pluginKey });
    return pluginRef.current.openSession(companyId, pluginKey, caller);
  } };
  const toolConnectionsOAuth: { current: ((row: { id: string; companyId: string; authKind: string; config: Record<string, unknown> }) => OAuthClientProvider | null) | null } = { current: null };
  /**
   * Browsers: the hosted-browser provider's connection is answered by this server's own seven tools, through the
   * same policy as every other connection's. Built here, before the tool layer, because the tool layer routes to it.
   */
  const browsers = createBrowserService({ db: deps.db, distributed, ticketKey: instanceKey, log: deps.log, costs, secrets, request: deps.browserRequest ?? ((url, init) => fetch(url, { method: init.method, headers: init.headers, signal: init.signal, ...(init.body === undefined ? {} : { body: init.body }) })), cdp: deps.browserCdp, local: browserLocal ?? undefined, environments, tasks, relayToken: config.browserRelayToken, relayFetch: deps.browserRelayFetch, publicUrl: config.publicUrl, wakes, publishFile: createPublishFileGuard({ db: deps.db, attachments, instanceDir: config.instanceDir }) });
  // The delete of a business function and of a team: stop the work, then delete the rows. A team loses its bank too.
  const functionRemoval = createFunctionRemovalService({ db: deps.db, log: deps.log, banks, agents, runs, tasks, browsers });
  const browserSessions = { matches: (row: ToolConnectionRow) => browsers.isBrowserConnection(row), open: (row: ToolConnectionRow, credentials: Record<string, string>, caller: SlotCaller) => browsers.openSession(row, credentials, caller), stopAllFor: (companyId: string, connectionId: string) => browsers.stopAllFor(companyId, connectionId) };
  const toolConnectionsWithin = (db: Executor) => createToolConnectionsService({ db, log: deps.log, secrets, trust, connector, runtime: toolRuntime, pluginSessions, browserSessions, oauthProvider: (row) => toolConnectionsOAuth.current?.(row) ?? null });
  const toolConnections = toolConnectionsWithin(deps.db);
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
  const connectTasks = createConnectTasksService({ db: deps.db, waysToConnect, setup, recordAnswerWithin, connectorApps, connectorConnect, accessRequests: connectTaskAccessRef });
  // What a set of agents may use, said once. Reads the catalog through the connections service, so "which tools
  // exist" has one answer and the profile layer never asks a connector anything.
  const toolProfiles = createToolProfilesService({ db: deps.db, log: deps.log, toolConnections, trust });
  /** P5b close: the services that publish an endpoint of their own, connected directly by the method their definition declares. */
  const customMcp = createCustomMcpService({ db: deps.db, box: instanceKey ? createSecretBox(instanceKey) : null, publicUrl: config.publicUrl, connector, secrets, profiles: toolProfiles, connections: toolConnections, oauthAuth: deps.oauthAuth });
  const connectorDirect = createConnectorDirectService({ db: deps.db, log: deps.log, toolConnections, toolConnectionsWithin, secrets, toolProfiles, publicUrl: config.publicUrl, authFn: deps.oauthAuth });
  toolConnectionsOAuth.current = (row) => row.config.customMcp === true ? customMcp.oauthProviderFor(row) : connectorDirect.oauthProviderFor(row);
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
  const accessConnectorRef: Pick<ReturnType<typeof createAccessRequestService>, "beginConnector" | "checkConnectorAction" | "checkConnector"> = {
    beginConnector: notBuiltYet, checkConnectorAction: notBuiltYet, checkConnector: notBuiltYet,
  };
  const pendingConnects = createPendingConnectsService({ db: deps.db, log: deps.log, connectorConnect, connectTasks, accessRequests: accessConnectorRef });
  // A channel is a tool connection with a purpose, so it is built here with the aggregators for the same reason:
  // the bot token is bound to that connection, and binding needs the tool layer. The seam above is closed straight
  // after, which is what makes an agent's comment come out in Slack.
  const channels = createChatChannelsService({
    db: deps.db,
    log: deps.log,
    secrets: { put: secrets.put, readValue: secrets.readValue, bind: secrets.bind, bindings: secrets.bindings },
    toolConnections,
    tasks,
    notes: noteRouterRef,
    inbox: {
      tenancy: slots.TENANCY,
      replyToRequestWithin: (...args) => requestThreadMutations.replyToRequestWithin(...args),
      replyToMailWithin: (...args) => mail.replyWithin(...args),
    },
    inboxPublicUrl: config.webUrl,
    slack: deps.slack ?? createSlackClient(),
    discord: deps.discord ?? createDiscordClient(),
    telegram: deps.telegram ?? createTelegramClient(),
    teams: deps.teams ?? createTeamsClient(),
    ...(deps.teamsKeys ? { teamsKeys: deps.teamsKeys } : {}),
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
    notes: noteRouterRef,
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
  const settleAssignedRead = (read: AssignedRead): Promise<void> => settleAssignedAccessRead(deps.db, read, accessRequests.verify);
  const toolInvocations = createToolInvocationsService({ applyOutcome: stageMoves.applyOutcomeWithin, settleAssignedRead, tasks, holds: holdsRef, db: deps.db, log: deps.log, toolPolicies, toolConnections, toolProfiles, secrets, approvals: toolApprovalRef });
  researchPermissions.current = toolInvocations;
  // A call the rulebook will not make on its own: it stops, the operator reads the call itself, and approving it
  // runs exactly what they read — verified by a signature over the arguments, which is why the request seals them.
  // Built here, between the invocation path and the inbox, because it needs the first and is read by the second.
  // A rule change reads each request the rule held again, and approves what nothing holds now. The tool layer reads a
  // held call again, and it is built below.
  const heldCallsCheckRef: { current: HeldCallCheck | null } = { current: null };
  const rules = createRuleService({ db: deps.db, log: deps.log, requests: interactions, holdNow: { current: createHoldNow({ heldCalls: heldCallsCheckRef }) }, tasks });
  const personNotes = createPersonNotes({ db: deps.db });
  const similarWork = createWorkProductMemorySearch(deps.db, teamBanks);
  const workMemoryDelivery = createWorkProductMemoryDelivery(deps.db, teamBanks, deps.log);
  const workMemorySettings = createWorkMemorySettings(deps.db, similarWork, teamBanks);
  const feedbackDecisions = { ...createFeedbackDecisionStore(deps.db, personNotes, teamBanks), ...createFeedbackDelivery(deps.db, personNotes, teamBanks, deps.log) };
  const setupChanges = createSetupChangeService({ db: deps.db, notes: personNotes });
  const teamChanges = createTeamChangeService({ db: deps.db, notes: personNotes });
  // D1 sorts each note of the person. The note stays on its task, or the team lead gets a task.
  const feedbackRouter = createFeedbackRouter({ db: deps.db, log: deps.log, decide, notes: personNotes, tasks });
  noteRouterRef.route = (source) => feedbackRouter.route(source);
  noteRouterRef.holdFixWithin = (tx, source, fixTaskId) => feedbackRouter.holdFixWithin(tx, source, fixTaskId);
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
  const pipelines = createPipelineService({ db: deps.db, skillCatalog });
  // An agent reads how its team works. The team lead changes a stage through the checks of the person's change, and reads the notes of the person.
  const teamSetup = createTeamSetupService({ db: deps.db, log: deps.log, pipelines, notes: personNotes });
  const accessRequests = createAccessRequestService({ db: deps.db, teamBanks, trust, secrets, toolInvocations, governance, tasks, connectorDirect, connectorConnect, browsers, setup, waysToConnect, wakes });
  accessConnectorRef.beginConnector = accessRequests.beginConnector;
  accessConnectorRef.checkConnectorAction = accessRequests.checkConnectorAction;
  accessConnectorRef.checkConnector = accessRequests.checkConnector;
  connectTaskAccessRef.raiseWithin = accessRequests.raiseWithin;
  // Part 1: ways to do better, and the lead's suggest_connection.
  const improvements = createImprovementService({ db: deps.db, log: deps.log, tasks, interactions, accessRequests, waysToConnect });
  // Built after budgets, trust, and the two kinds of ask: the decisions list reads all of them, and the overview's awaiting figure reads it.
  const inbox = createInboxService({ db: deps.db, budgets, trust, secretProposals, accessRequests });
  // Built on the inbox rather than beside it: every badge and every attention row is a reading of the same
  // answer, and a second query would let the sidebar's count disagree with the page under it.
  const waiting = createWaitingService({ db: deps.db });
  const legacyMailbox = createMailboxService(deps.db, inbox, waiting, browsers);
  const mail = createMailThreads(deps.db, tasks, wakes, runs, feedbackRouter);
  const requestThreadReads = createRequestThreadReads(deps.db);
  const requestThreadMutations = createRequestThreadService(deps.db, wakes, interactions, feedbackRouter, accessRequests.reuseVerifiedAccessWithin, teamBanks);
  const reconcileRequests = createRequestThreadReconciler({ db: deps.db, mailbox: legacyMailbox, interactions, wakes, log: deps.log });
  const mailbox = createMailboxCounts(deps.db, legacyMailbox, requestThreadReads);
  const slackInboxWorker = createSlackInboxWorker({
    db: deps.db, publicUrl: config.webUrl, channels, tenancy: slots.TENANCY, log: deps.log,
    reconcile: (actor, since) => reconcileRequests.reconcile(actor, 40, since),
  });
  const mailboxConversations = createMailboxConversations(mail, requestThreadReads, reconcileRequests.reconcile);
  const attention = createAttentionService({ db: deps.db, inbox, browsers,mailbox });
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
  const companyTeams = createTeamService({ db: deps.db, log: deps.log, banks, keptRoutines: keptRoutinesRef, gettingStarted });
  const businessFunctions = createBusinessFunctionService({ db: deps.db, log: deps.log, tasks, rules, pipelines, setup, gettingStarted, teamBanks, keptRoutines: keptRoutinesRef });
  /** Task 3.15: Waiting on you reads the pending requests and the proposed rules. */

  /**
   * P3: the numbers. `facts` holds the measures and their readings; `kpis` reads them over a window. Picking a
   * solution writes both, so they are built before the solution service that writes through them.
   */
  // P3.3: a fact says `browser` only when a live browser of that agent is on the page the measure names. The
  // browser service is the only thing that can read a page's origin, so `facts` takes it.
  const facts = createFactService({ db: deps.db, log: deps.log, browsers, connectTasks, metricSourceFor: deps.metricSourceFor });
  const kpis = createKpiService({ db: deps.db, log: deps.log });
  /** Task 4.4: the function's numbers per day and the changes made to the team, on one timeline. */
  const progress = createProgressService({ db: deps.db });
  /** Part F: the tests a team runs. The medians come from the progress service. */
  const experiments = createExperimentService({ db: deps.db, log: deps.log, progress, tasks });
  const teamTests = createTeamTestService({ db: deps.db, log: deps.log, tasks });
  /** Rules: one sentence from the person that every agent obeys. Picking a solution writes them. */
  /** The hold a rule puts on a deliverable task. A held act waits on an `approve` request that carries it. */
  const ruleHolds = createRuleHoldService({ db: deps.db, log: deps.log, requests: interactions, heldCalls: rules });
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
  const skillGit = deps.skillGit ?? createSkillGit({ git: createGitRunner(), rootDir: join(config.instanceDir ?? join(tmpdir(), "flywheel"), "skill-sources") });
  const skillsService = createSkillService({
    tenancy: slots.TENANCY,
    db: deps.db,
    log: deps.log,
    git: skillGit,
    secrets,
    tasks: { cancelWithin: tasks.cancelWithin, doneWithin: tasks.doneWithin, createWithin: tasks.createWithin, remove: (companyId, taskId, actor) => tasks.remove(companyId, taskId, actor) },
    requests: interactions,
    catalog: skillCatalog,
    solutionCatalog: deps.skillSolutionCatalog ?? allSolutionSkills,
  });
  skillsRef.current = skillsService;
  const taskSkill = createTaskSkillService({ db: deps.db, log: deps.log, skillCatalog, skills: skillsService });
  // Part C5: the acts a lead asks for. Each waits for a person while a rule of its act holds it.
  // Part C5b: the solution service is built below, so a creation reads it through this reference.
  const heldSolutionsRef: { current: SolutionService | null } = { current: null };
  const heldActs = createHeldActService({ db: deps.db, log: deps.log, plan, tasks, workProducts, moves: stageMoves, requests: interactions, agents, teams: companyTeams, businessFunctions, rules, teamBanks, solutions: heldSolutionsRef, gettingStarted });
  const northStars = createNorthStarService({ db: deps.db, log: deps.log, gettingStarted });
  const hypothesesService = createHypothesisService({ db: deps.db, log: deps.log });
  const goalsService = createGoalService({ db: deps.db });
  const schedule = createScheduleService({ db: deps.db, log: deps.log, tasks, blockers });
  const approvalEffects = createApprovalEffects({ log: deps.log, moves: stageMoves, tasks, agents, plans, skills: skillsService, heldActs, wakes, gettingStarted });
  requestEffectsRef.settleRequestWithin = approvalEffects.settleRequestWithin;
  requestEffectsRef.prepareBeforeDecision = approvalEffects.prepareBeforeDecision;
  const keptRoutines = createKeptRoutines({ db: deps.db, log: deps.log, routines, skills: skillsService });
  Object.assign(keptRoutinesRef, { ensureKeptRoutinesWithin: keptRoutines.ensureKeptRoutinesWithin, syncKeptRoutinesWithin: keptRoutines.syncKeptRoutinesWithin, teamChangedWithin: keptRoutines.teamChangedWithin, leadsOfTeamWithin: keptRoutines.leadsOfTeamWithin, syncTeamWithin: keptRoutines.syncTeamWithin });
  /**
   * P2: picking a solution. Built on the eight services it writes through, because the whole pick is one
   * transaction. A pick that stops halfway leaves a team with four of its six agents.
   */
  const solutions = createSolutionService({
    singleOwner: config.singleOwner ?? true,
    db: deps.db,
    log: deps.log,
    teams: companyTeams,
    businessFunctions,
    pipelines,
    gettingStarted,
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
    harnessModels: async (kind, companyId, agentId) => {
      if (companyId && registry.get(kind)?.discoverModels) {
        const { items } = await discovery.list({ companyId, agentId });
        const choice = harnessesForAssignment(items).find(item => item.kind === kind && item.status !== "missing");
        return { ids: choice?.models.map(model => model.id) ?? [], discovered: hasDiscoveredModels(choice), defaultModel: choice ? choice.defaultModel : registry.get(kind)?.defaultModel ?? null };
      }
      const adapter = registry.get(kind);
      if (!adapter?.listModels) return { ids: [], defaultModel: adapter?.defaultModel ?? null };
      const models = await adapter.listModels({}).catch(() => []);
      // The same default the registry reports to the setup screen.
      return { ids: models.map((m) => m.id), defaultModel: adapter.defaultModel ?? models[0]?.id ?? null };
    },
    banks,
    keptRoutines,
  });
  catalogRolesRef.current = solutions.roleHires;
  heldSolutionsRef.current = solutions;
  /**
   * Plugins: a product inside the product, kept at arm's length. Without the raw client there is no host and
   * the install route answers 409; the harness passes its own.
   */
  const pluginsService = createPluginService({
    executionDisabled: (config.processRole ?? "all") !== "all",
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
  const portability = createPortabilityService({ db: deps.db, log: deps.log, registry, companies, agents, skills: skillsService, tasks, routines, pipelines, documents, attachments, secrets: { keys: (companyId) => secrets.keys(companyId), bindings: (companyId) => secrets.bindings(companyId) } });
  const overview = createOverviewService({ db: deps.db, runs, waiting });
  const activity = createActivityService({ db: deps.db, costs });
  const runtime = createRuntime({ db: deps.db, log: deps.log, config, registry, services: { attachments, blockers, governance, wakes, keys, agents, tasks, agentApi, secrets, trust, budgets, costs, environments, skills: skillsService, connections: connectionReach, interactions }, bus, runs, autoKick: deps.runtime?.autoKick, claimLockTimeoutMs: deps.runtime?.claimLockTimeoutMs, instanceDraining: async () => (await instance.drain()).draining, usage: slots.USAGE });
  kicker.kick = runtime.kick;
  runtime.registerPhase("request-thread-reconciliation", { everyMs: 60_000, run: async () => {
    if ((await instance.drain()).draining) return;
    const user = await localOperator(deps.db)();
    const organizations = (await listCompanies(deps.db)).map(({ id, slug, hindsightBankId }) => ({ id, slug, hindsightBankId }));
    for (const org of await slots.TENANCY.organizations(user, organizations)) {
      const role = await slots.TENANCY.role(user, org);
      if (role) await reconcileRequests.reconcile({ companyId: org.id, userId: user.id, role });
    }
  } });
  // An answer whose wake was refused is delivered again every minute, at most five times.
  runtime.registerPhase("private-inbox-delivery", { everyMs: 60_000, run: (now) => mail.recoverReplies(now) });
  runtime.registerPhase("slack-inbox-delivery", { everyMs: 10_000, run: async () => {
    if (!(await instance.drain()).draining) slackInboxWorker.startDelivery();
  } });
  runtime.registerPhase("blocked-access-verification", { everyMs: 300_000,
    run: () => reconcileAccessRequestsOnBoot(deps.db, requestThreadMutations.reconcileAccessRequests, true).then(() => undefined) });
  runtime.registerPhase("request-thread-delivery", { everyMs: 60_000, run: (now) => requestThreadMutations.retryDeliveries(now) });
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
  const learnings = createLearningsService({ db: deps.db });
  // Built after the runtime, because the job needs the recovery pass, the executor's map of live runs and the run service.
  const supervisor = createSupervisorService({
    ...(!distributed || config.processRole === "worker" ? {
      async codexShellHealthy(companyId: string, agentId: string, taskId: string) {
        const agent = await findAgent(deps.db, companyId, agentId);
        if (agent?.harness?.kind !== "codex_local") return false;
        const environment = await environments.resolveEnvironment(companyId, agentId);
        if (environment.driver !== "local") return false;
        return probeCodexShellHealth(agent.harness.config, agentWorkDir({ instanceDir: config.instanceDir, companyId, taskId }));
      },
    } : {}),
    holds: holdsRef, db: deps.db, log: deps.log, blockers, tasks, stageMoves, runs, recovery: runtime.recovery, executor: runtime.executor, agentApi, wakes });
  runtime.attachSupervisor(supervisor);
  runtime.registerPhase("lookback-dispatch", { everyMs: 30_000, run: () => dispatchPendingLookbacks(deps.db, tasks, skillsService).then(() => undefined) });
  runtime.registerPhase("work-product-memory", { everyMs: 30_000, run: async now => workMemoryDelivery.startDelivery(now) });
  runtime.registerPhase("feedback-decision-retention", { everyMs: 30_000, run: async now => feedbackDecisions.startDelivery(now) });
  runtime.registerPhase("supervisor", { everyMs: 60_000, run: (now) => supervisor.sweep(now).then(() => undefined) });
  // Part F: a running test whose review day has come gets one task for the lead. Once an hour is enough for a day.
  runtime.registerPhase("experiments", { everyMs: 3_600_000, run: (now) => experiments.openDueReviews(now).then(() => teamTests.openDueReviews(now)).then(() => undefined) });
  // PRD 4.6 and 5.3: the daily check of each function. Once an hour is enough. Each function claims its own day.
  runtime.registerPhase("outcome-daily", { everyMs: 3_600_000, run: (now) => outcomeLoop.daily(now).then(() => undefined) });
  // The strategy review of each running function opens when its time passed. The time is a part of a week, so the check runs each hour.
  runtime.registerPhase("strategy-reviews", { everyMs: 3_600_000, run: (now) => outcomeLoop.reviewStrategies(now).then(() => undefined) });
  // A rule with `publishAfterHours` sends out a deliverable nobody answered in time. Once a minute, with the other deadlines.
  runtime.registerPhase("rule-send-out-overdue", { everyMs: 60_000, run: (now) => ruleHolds.sendOutOverdue(now).then(() => undefined) });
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
  runtime.registerPhase("work-capacity", { everyMs: 30_000, run: () => resumeWorkCapacityWaiters(deps.db, wakes) });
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
  if ((config.processRole ?? "all") === "all") runtime.registerPhase("plugin-jobs", {
    everyMs: 30_000,
    run: async (now) => {
      await pluginsService.sweep(now);
      await pluginsService.pruneLogs();
    },
  });
  const retryPlanLimit: TeamRouteDeps["retryPlanLimit"] = async (companyId, teamId, actor) => {
    await retryTeamPlanLimit(deps.db, wakes, companyId, teamId, actor);
    kicker.kick();
  };
  return { slackInboxWorker, retryPlanLimit, similarWork, workMemoryDelivery, workMemorySettings, feedbackDecisions, lookbackReports, slots, provides, principal, currentActor, instance, mailbox, mail, requestThreadReads, requestThreadMutations, mailboxConversations, attention, attachments, audit, artifacts, conversations, statusCards, routines, keptRoutines, routineFireLimit, annotations, pipelines, teamSetup, setup, waiting, teams: companyTeams, businessFunctions, functionRemoval, progress, decisions, reviews, experiments, teamTests, northStars, hypotheses: hypothesesService, goals: goalsService, schedule, outcomeLoop, facts, kpis, rules, personNotes, decide, feedbackRouter, setupChanges, teamChanges, taskSkill, ruleHolds, plans, solutions, skills: skillsService, plugins: pluginsService, portability, customMcp, connectorDirect, publicMcpExtras, browsers, learnings, companies, keys, blockers, trust, governance, interactions, bus, organizationEvents, runs, costs, budgets, wakes, agents, agentApi, tasks, workProducts, stageMoves, documents, environments, inbox, overview, activity, teamBanks, registry, secrets, secretProposals, accessRequests, aggregators, channels, emailChannels, connectors, waysToConnect, connectionReach, connectTasks, improvements, heldActs, pendingConnects, connectorConnect, connectorApps, toolConnections, toolProfiles, toolPolicies, toolPermissions, toolPermissionSettings, toolInvocations, toolActionRequests, toolCatalogStart, toolGateways, publicMcp, toolRuntime, harnesses, discovery, claudeLogin, supervisor, runtime };
}
export type Services = ReturnType<typeof createServices>;

/**
 * Where this instance's own browsers run: through the relay at FLYWHEEL_BROWSER_RELAY_URL when one is configured (D1:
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
  if ((config.processRole ?? "all") !== "all") {
    log.info("Distributed browser sessions require FLYWHEEL_BROWSER_RELAY_URL or a remote browser environment");
    return createLocalBrowserHost({ log, connect: connectCdp });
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
  const { slots, provides, principal, currentActor, instance, mailbox, mail, requestThreadReads, requestThreadMutations, mailboxConversations, attention, attachments, audit, artifacts, conversations, statusCards, routines, routineFireLimit, annotations, pipelines, waiting, teams, businessFunctions, functionRemoval, progress, decisions, experiments, teamTests, northStars, hypotheses, goals, outcomeLoop, facts, kpis, rules, ruleHolds, plans, solutions, skills: skillsService, plugins: pluginsService, portability, customMcp, connectorDirect, publicMcpExtras, browsers, learnings, companies, keys, trust, interactions, bus, organizationEvents, runs, costs, budgets, agents, agentApi, tasks, workProducts, documents, environments, inbox, overview, activity, secrets, secretProposals, accessRequests, aggregators, channels, emailChannels, connectors, waysToConnect, connectionReach, connectTasks, improvements, heldActs, pendingConnects, connectorConnect, connectorApps, toolConnections, toolProfiles, toolPolicies, toolPermissionSettings, toolInvocations, toolActionRequests, toolGateways, publicMcp, toolRuntime, claudeLogin, runtime } = services;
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
  app.use("*", crossSiteWriteGuard());
  // Only a page of the same origin may frame a page of this server, so a page on another site cannot trick a person
  // into a click here. A response that sets its own policy, such as a plugin's page, keeps it.
  app.use("*", async (c, next) => {
    await next();
    if (c.res.headers.has("content-security-policy")) return;
    c.res.headers.set("content-security-policy", "frame-ancestors 'self'");
    c.res.headers.set("x-frame-options", "SAMEORIGIN");
  });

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
  app.use("/api/v1/companies/:companyId/*",privateMailGuard(deps.db,currentActor));

  app.route("/", healthRoutes(config, { ...deps, runtimeProblem: async (companyId) => {
    if (await hasOpenTaskWithBlocker(deps.db, companyId, "shell_unavailable")) return "shell_unavailable";
    return (await listOpenRuntimeFaults(deps.db, { companyId })).some((open) => failsTheRun(open.fault) && !open.fault.fix) ? "cannot_save_files" : null;
  } }));
  app.route("/", setupPageRoutes(config));
  app.route("/", instanceRoutes({ db: deps.db, instance, principal, provides, version: config.version, log: deps.log }));
  app.route("/", meRoutes({ db: deps.db, principal, tenancy: slots.TENANCY }));
  app.route("/", harnessRoutes({ discovery: services.discovery, claudeLogin, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", companyRoutes({ companies, principal }));
  app.route("/", agentRoutes({ agents, keys, runs, currentActor, principal }));
  app.route("/", agentMeRoutes({ principal, agentApi, trust, plans, db: deps.db }));
  app.route("/", learningsRoutes({ learnings }));
  app.route("/", agentGovernanceRoutes({ db: deps.db, principal, interactions, agents, trust, secretProposals, secrets }));
  app.route("/", interactionRoutes({ interactions, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", trustRoutes({ trust, principal, currentActor }));
  app.route("/", teamRoutes({ teams, functionRemoval, currentActor, retryPlanLimit: services.retryPlanLimit }));
  app.route("/", businessFunctionRoutes({ capabilities: { db: deps.db, principal, tenancy: slots.TENANCY }, businessFunctions, progress, decisions, functionRemoval, currentActor, principal }));
  app.route("/", factRoutes({ facts, currentActor, principal }));
  app.route("/", dashboardLayoutRoutes(deps.db, principal));
  app.route("/", agentWorkDefinitionRoutes({ db: deps.db, principal, tasks, trust, workProducts }));
  app.route("/", similarWorkRoutes(deps.db, principal, trust, services.documents, services.similarWork, services.workMemorySettings, slots.TENANCY, workProducts));
  app.route("/", feedbackDecisionRoutes(principal, trust, services.feedbackDecisions));
  app.route("/", agentLookbackRoutes({ principal, trust, lookbacks: services.lookbackReports, readSource: (p, ref) => readLookbackSource(deps.db, p, ref) }));
  app.route("/", agentReviewRoutes({ principal, trust, reviews: services.reviews, handoff: createDocumentReviewHandoff(deps.db, annotations) }));
  app.route("/", taskSkillRoutes({ principal, trust, taskSkill: services.taskSkill }));
  app.route("/", agentSkillRoutes({ skills: skillsService, principal }));
  app.route("/", agentTeamSetupRoutes({ teamSetup: services.teamSetup, principal }));
  app.route("/", planRoutes({ plans, principal, trust }));
  app.route("/", improvementRoutes({ improvements, principal, trust }));
  app.route("/", heldActRoutes({ heldActs, principal, trust }));
  app.route("/", experimentRoutes({ experiments, principal }));
  app.route("/", outcomeRoutes({ northStars, hypotheses, goals, heldActs, outcomeLoop, teamTests, principal }));
  app.route("/", kpiRoutes({ kpis, facts, currentActor, principal }));
  app.route("/", ruleRoutes({ rules, ruleHolds, principal, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", solutionRoutes({ solutions, companies, currentActor, capabilities:{db:deps.db,principal,tenancy:slots.TENANCY} }));
  app.route("/", taskRoutes({ tasks, currentActor, principal, agentApi, runs, bus, trust, db: deps.db }));
  app.route("/", runRoutes({ runs, bus, watchdog: runtime.watchdog, currentActor }));
  app.route("/", organizationEventRoutes({ bus: organizationEvents.bus, principal, db: deps.db, companies }));
  app.route("/", documentRoutes({ documents, currentActor, principal, trust }));
  app.route("/", searchRoutes({ search: createSearchService({ db: deps.db }) }));
  app.route("/", environmentRoutes({ environments }));
  app.route("/", inboxRoutes({ inbox, mailbox, conversations: mailboxConversations,capabilities:{db:deps.db,principal,tenancy:slots.TENANCY}, attention, history:(id,userId,role)=>mailHistory(deps.db,id,userId,role), principal }));
  app.route("/", attentionRoutes({ attention, principal,capabilities:{db:deps.db,principal,tenancy:slots.TENANCY} }));
  app.route("/", attachmentRoutes({ attachments, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", artifactRoutes({ artifacts, currentActor }));
  app.route("/", conversationRoutes({
    conversations, mail, mailboxConversations, attachments, requests: requestThreadReads, requestMutations: requestThreadMutations,
    feedback: createMailFeedback(deps.db, tasks), principal, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY },
  }));
  app.route("/", statusCardRoutes({ statusCards, currentActor }));
  app.route("/", routineRoutes({ routines, currentActor, fireLimit: routineFireLimit }));
  app.route("/", annotationRoutes({ annotations, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", pipelineRoutes({ pipelines, currentActor, principal }));
  app.route("/", workProductRoutes({ workProducts, currentActor, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY } }));
  app.route("/", waitingRoutes({ waiting, principal }));
  app.route("/", skillRoutes({ skills: skillsService, currentActor, principal }));
  app.route("/", setupChangeRoutes({ setupChanges: services.setupChanges }));
  app.route("/", teamChangeRoutes({ teamChanges: services.teamChanges }));
  app.route("/", pluginRoutes({ db: deps.db, plugins: pluginsService, principal }));
  app.route("/", portabilityRoutes({ portability, principal }));
  app.route("/", pluginUiRoutes({ uiDirFor: (pluginKey) => pluginsService.uiDirFor(pluginKey) }));
  app.route("/", overviewRoutes({ overview, principal }));
  app.route("/", activityRoutes({ activity, audit, principal }));
  app.route("/", costRoutes({ costs, currentActor }));
  app.route("/", budgetRoutes({ budgets }));
  app.route("/", secretRoutes({ secrets, currentActor }));
  app.route("/", aggregatorRoutes({ aggregators, connectorDirect, pendingConnects, webUrl: config.webUrl }));
  app.route("/", browserRoutes({ browsers, companies, capabilities: { db: deps.db, principal, tenancy: slots.TENANCY }, connectorDirect, principal, accessRequests, interactions, currentActor }));
  app.route("/", slackInboxPreferenceRoutes({ db: deps.db, channels, currentActor }));
  app.route("/", chatChannelRoutes({ channels, currentActor }));
  app.route("/", chatEmailRoutes({ email: emailChannels }));
  // Last, and the comment on `chatUnknownProviderRoute` says why: every provider's door names itself in its own
  // path pattern so none can shadow another, and this catches what none of them claimed.
  app.route("/", chatUnknownProviderRoute());
  app.route("/", customMcpRoutes(customMcp, { db: deps.db, principal, tenancy: slots.TENANCY }, async (companyId, userId, binding, connectionId, tx, researchQuestion) => {
    if (!await accessRequests.noteCustomConnection(companyId, userId, binding, connectionId, tx)) return false;
    if (researchQuestion) {
      const thread = await findRequestThreadBySource(tx, companyId, { kind: "access_request", id: binding.requestId });
      if (!thread?.teamId || !thread.ownerAgentId) throw new ConflictError("Assign the access request to a team agent before starting research.");
      const assignee = { kind: "agent" as const, id: thread.ownerAgentId };
      await trust.assertCanAssign(tx, companyId, assignee);
      await tasks.createWithin(tx, companyId, TaskCreate.parse({ title: researchQuestion.slice(0, 200), description: researchQuestion,
        assignee, teamId: thread.teamId, requiredSource: { requestId: binding.requestId, question: researchQuestion } }),
        { kind: "user", id: userId }, { silentAssign: true, fromPerson: true });
    }
    return true;
  }));
  app.route("/", connectorRoutes({ capabilities: { db: deps.db, principal, tenancy: slots.TENANCY }, connectors, connectorConnect, accessRequests, connectorDirect, connectorApps, connectTasks, currentUser: deps.currentUser }));
  app.route("/", connectorWaysRoutes({ waysToConnect, connectTasks, pendingConnects, currentUser: deps.currentUser }));
  app.route("/", connectionReachRoutes({ connectionReach, inspect: createAgentToolInspection({ db: deps.db, connectionReach, toolInvocations, toolPermissions: toolPermissionSettings }) }));
  app.route("/", secretProposalRoutes({ secretProposals, currentActor }));
  // P10b Task 9: the account ask — the agent's door and the operator's answer, beside the credential's.
  app.route("/", accessRequestRoutes({ principal, currentActor, trust, accessRequests }));
  app.route("/", toolApplicationRoutes({ toolConnections }));
  app.route("/", toolConnectionRoutes({ toolConnections, currentActor }));
  app.route("/", toolProfileRoutes({ toolProfiles }));
  app.route("/", toolPolicyRoutes({ toolPolicies, currentActor }));
  app.route("/", toolPermissionRoutes({ db: deps.db, toolPermissions: toolPermissionSettings, webTools: createWebToolService({ db: deps.db, log: deps.log }), principal }));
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
    info: { title: "Flywheel API", version: "0.0.0" },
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
