import type { DocumentOwnerKind } from "@hindsight-os/shared";

/**
 * Company-scoped data lives under ["company", id, ...] so one invalidation of ["company", id]
 * refreshes agents, org chart, memory, tasks, projects, documents, the inbox, and the
 * overview together. The switcher and the slug resolver live under ["companies", ...].
 */
export const queryKeys = {
  health: ["health"] as const,
  runtimeHealth: (companyId: string) => ["company", companyId, "runtime-health"] as const,
  setupPrompt: ["setup-prompt"] as const,
  me: ["me"] as const,
  /** Prefix of every companies query (list and by-slug); invalidated when a company is deleted. */
  companiesRoot: ["companies"] as const,
  companies: ["companies", "list"] as const,
  companyBySlug: (slug: string) => ["companies", "by-slug", slug] as const,
  company: (companyId: string) => ["company", companyId] as const,
  companyMemory: (companyId: string) => ["company", companyId, "memory"] as const,
  agents: (companyId: string) => ["company", companyId, "agents"] as const,
  agent: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId] as const,
  agentMemory: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "memory"] as const,
  orgChart: (companyId: string) => ["company", companyId, "org-chart"] as const,
  // Phase 5
  tasks: (companyId: string, filters: unknown) => ["company", companyId, "tasks", "list", filters] as const,
  search: (companyId: string, q: string) => ["company", companyId, "search", q] as const,
  task: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId] as const,
  taskByIdentifier: (companyId: string, identifier: string) => ["company", companyId, "tasks", "by-identifier", identifier] as const,
  /** Every task under a business function. The team screens read the board, the gallery and setup from it. */
  functionTasks: (companyId: string) => ["company", companyId, "tasks", "of-functions"] as const,
  thread: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "thread"] as const,
  projects: (companyId: string) => ["company", companyId, "projects"] as const,
  project: (companyId: string, projectId: string) => ["company", companyId, "projects", projectId] as const,
  documents: (companyId: string, ownerKind: DocumentOwnerKind, ownerId: string) => ["company", companyId, "documents", ownerKind, ownerId] as const,
  document: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId] as const,
  revisions: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId, "revisions"] as const,
  revision: (companyId: string, documentId: string, n: number) => ["company", companyId, "documents", "detail", documentId, "revisions", n] as const,
  /** The prefix of every inbox view, so one invalidation refreshes all five and the archived list. */
  inbox: (companyId: string) => ["company", companyId, "inbox"] as const,
  /** The requests on one task. They hang off the task, so a task refresh refreshes them too. */
  interactions: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "interactions"] as const,
  answerOutcome: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "answer-outcome"] as const,
  /** The overview is per scope: the agent's Budget tab and the company's settings card are different questions. */
  budgets: (companyId: string, scope?: { scopeKind: string; scopeId: string } | undefined) => ["company", companyId, "budgets", scope ? `${scope.scopeKind}:${scope.scopeId}` : "all"] as const,
  costSummary: (companyId: string, range: unknown) => ["company", companyId, "costs", "summary", range] as const,
  costBreakdown: (companyId: string, by: string, range: unknown) => ["company", companyId, "costs", "breakdown", by, range] as const,
  taskCost: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "cost"] as const,
  agentTrust: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "trust"] as const,
  promotions: (companyId: string) => ["company", companyId, "promotions"] as const,
  overview: (companyId: string) => ["company", companyId, "overview"] as const,
  // P5a: the vault and the tool-access model. All company-scoped, so one invalidation of ["company", id] refreshes them with the rest.
  toolConnections: (companyId: string) => ["company", companyId, "tool-connections"] as const,
  toolConnection: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId] as const,
  toolCatalog: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "catalog"] as const,
  composioToolkits: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "composio-toolkits"] as const,
  toolGrants: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "grants"] as const,
  toolApplications: (companyId: string) => ["company", companyId, "tool-applications"] as const,
  toolProfiles: (companyId: string) => ["company", companyId, "tool-profiles"] as const,
  toolPolicies: (companyId: string) => ["company", companyId, "tool-policies"] as const,
  /** Task C1: the permission of each tool, for one team, or for every team with a null function. */
  toolPermissions: (companyId: string, businessFunctionId: string | null) => ["company", companyId, "tool-permissions", businessFunctionId ?? "every-team"] as const,
  toolAudit: (companyId: string, filters: unknown) => ["company", companyId, "tool-audit", filters] as const,
  toolInvocations: (companyId: string, filters: unknown) => ["company", companyId, "tool-invocations", filters] as const,
  toolsForAgent: (companyId: string, agentId: string) => ["company", companyId, "tool-profiles", "effective", agentId] as const,
  secretsVault: (companyId: string) => ["company", companyId, "secrets"] as const,
  secretProviders: (companyId: string) => ["company", companyId, "secrets", "providers"] as const,
  aggregators: (companyId: string) => ["company", companyId, "aggregators"] as const,
  chatEndpoints: (companyId: string) => ["company", companyId, "chat-endpoints"] as const,
  chatPrincipals: (companyId: string, endpointId: string) => ["company", companyId, "chat-endpoints", endpointId, "principals"] as const,
  connectors: (companyId: string, q: string, source: string | null, category: string | null) => ["company", companyId, "connectors", q, source, category] as const,
  /** Deliberately not under `connectors`, which the catalogue invalidates wholesale while a sweep is running. */
  connectorAppSync: (companyId: string, provider: string | null) => ["company", companyId, "connector-app-sync", provider] as const,
  secretVersions: (companyId: string, key: string) => ["company", companyId, "secrets", key, "versions"] as const,
  secretBindings: (companyId: string, key: string) => ["company", companyId, "secrets", key, "bindings"] as const,
  // P4a: the places work runs. Company-scoped like the rest, so one invalidation of ["company", id] refreshes
  // them with the agents that point at them.
  environments: (companyId: string) => ["company", companyId, "environments"] as const,
  environmentCapabilities: (companyId: string) => ["company", companyId, "environments", "capabilities"] as const,
  environmentLeases: (companyId: string, environmentId: string) => ["company", companyId, "environments", environmentId, "leases"] as const,
  environmentDeleteImpact: (companyId: string, environmentId: string) => ["company", companyId, "environments", environmentId, "delete-impact"] as const,
  // P2: runs and the runtime
  runs: (companyId: string, filters: unknown) => ["company", companyId, "runs", "list", filters] as const,
  liveRuns: (companyId: string) => ["company", companyId, "runs", "live"] as const,
  run: (companyId: string, runId: string) => ["company", companyId, "runs", "detail", runId] as const,
  runTasks: (companyId: string, runId: string) => ["company", companyId, "runs", "tasks", runId] as const,
  runEvents: (companyId: string, runId: string) => ["company", companyId, "runs", "detail", runId, "events"] as const,
  runLog: (companyId: string, runId: string, offset: number) => ["company", companyId, "runs", "detail", runId, "log", offset] as const,
  taskRuns: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "runs"] as const,
  taskRunsElsewhere: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "runs", "elsewhere"] as const,
  taskBlockers: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "blockers"] as const,
  queuedComments: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "queued-comments"] as const,
  agentRuns: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "runs"] as const,
  agentKeys: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "api-keys"] as const,
  activity: (companyId: string) => ["company", companyId, "activity"] as const,
  /** Instance-wide, not company-scoped: which coding tools this machine has. Keyed by company because the company's stored keys count as a sign-in. */
  harnesses: (companyId: string | null) => ["instance", "harnesses", companyId ?? "none"] as const,
  claudeLogin: (id: string) => ["instance", "claude-login", id] as const,
  // The one person. The profile row is under ["me"], so a rename refreshes it with /me.
  profile: ["me", "profile"] as const,
  userDirectory: (companyId: string) => ["company", companyId, "user-directory"] as const,
  // P6b W2: the instance itself. Not under ["company", …] — these outlive every company on the box.
  instanceGeneral: ["instance", "settings", "general"] as const,
  instanceInfo: ["instance", "info"] as const,
  instanceExperimental: ["instance", "settings", "experimental"] as const,
  instanceLifecycle: ["instance", "lifecycle"] as const,
  instanceBackups: ["instance", "backups"] as const,
  instanceStacks: ["instance", "stacks"] as const,
  // P6b W3. The view is in the key so switching tabs is a different query, not a refetch of the same one.
  inboxView: (companyId: string, view: string) => ["company", companyId, "inbox", view] as const,
  inboxArchived: (companyId: string) => ["company", companyId, "inbox", "archived"] as const,
  sidebarBadges: (companyId: string) => ["company", companyId, "sidebar-badges"] as const,
  attention: (companyId: string) => ["company", companyId, "attention"] as const,
  inboxAgentPolicy: (companyId: string) => ["company", companyId, "inbox-agent-policy"] as const,
  announcements: ["announcements"] as const,
  // P6b W4: labels, attachments and folders.
  labels: (companyId: string) => ["company", companyId, "labels"] as const,
  taskLabels: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "labels"] as const,
  taskAttachments: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "attachments"] as const,
  /** The prefix of every folder kind, so one invalidation refreshes all three. */
  foldersRoot: (companyId: string) => ["company", companyId, "folders"] as const,
  folders: (companyId: string, kind: string) => ["company", companyId, "folders", kind] as const,
  // P6b W5: the audit hub.
  agentActions: (companyId: string, filters: object) => ["company", companyId, "agent-actions", filters] as const,
  timeline: (companyId: string) => ["company", companyId, "timeline"] as const,
  // P6b W6: the gallery. The filters are in the key, so a filter change is a different query.
  artifactsRoot: (companyId: string) => ["company", companyId, "artifacts"] as const,
  artifacts: (companyId: string, query: string) => ["company", companyId, "artifacts", query] as const,
  /** One deliverable by id. Under `artifactsRoot`, so removing one already invalidates this. */
  artifact: (companyId: string, artifactId: string) => ["company", companyId, "artifacts", "one", artifactId] as const,
  // P6b W7: conversations, which are tasks that happen to be conversations.
  chats: (companyId: string) => ["company", companyId, "chats"] as const,
  // P6b W8: status cards.
  statusCards: (companyId: string) => ["company", companyId, "status-cards"] as const,
  /**
   * P6b W10: routines. One prefix, because a firing changes the routine's last run, the runs list and the
   * next due time at once, and a call site that named one of those would leave the others stale.
   */
  routinesRoot: (companyId: string) => ["company", companyId, "routines"] as const,
  routines: (companyId: string) => ["company", companyId, "routines", "list"] as const,
  routine: (companyId: string, routineId: string) => ["company", companyId, "routines", "one", routineId] as const,
  routineRuns: (companyId: string, scope: string) => ["company", companyId, "routines", "runs", scope] as const,
  routineRevisions: (companyId: string, routineId: string) => ["company", companyId, "routines", "revisions", routineId] as const,
  routineNextFires: (companyId: string, routineId: string) => ["company", companyId, "routines", "next-fires", routineId] as const,
  documentAnnotations: (companyId: string, documentId: string) => ["company", companyId, "documents", documentId, "annotations"] as const,
  /** A function's stages and the moves between them. */
  pipelines: (companyId: string) => ["company", companyId, "pipelines", "list"] as const,
  pipeline: (companyId: string, pipelineId: string) => ["company", companyId, "pipelines", "one", pipelineId] as const,
  pipelineHealth: (companyId: string, pipelineId: string) => ["company", companyId, "pipelines", "health", pipelineId] as const,
  /** P6b W12: skills, under one prefix — installing one changes the list, the catalog and an agent's set at once. */
  skillsRoot: (companyId: string) => ["company", companyId, "skills"] as const,
  skills: (companyId: string) => ["company", companyId, "skills", "list"] as const,
  skill: (companyId: string, skillId: string) => ["company", companyId, "skills", "one", skillId] as const,
  agentSkills: (companyId: string, agentId: string) => ["company", companyId, "skills", "agent", agentId] as const,
  skillCatalog: (companyId: string) => ["company", companyId, "skills", "catalog"] as const,
  skillSources: (companyId: string) => ["company", companyId, "skills", "sources"] as const,
  skillPolicy: (companyId: string) => ["company", companyId, "skills", "policy"] as const,
  skillTestInputs: (companyId: string, skillId: string) => ["company", companyId, "skills", "test-inputs", skillId] as const,
  skillTestRuns: (companyId: string, skillId: string) => ["company", companyId, "skills", "test-runs", skillId] as const,
  skillComments: (companyId: string, skillId: string) => ["company", companyId, "skills", "comments", skillId] as const,
  /** Plan Task B3: the lessons of one skill or one agent. */
  lessons: (companyId: string, owner: "skills" | "agents", id: string) => ["company", companyId, "lessons", owner, id] as const,
  /** Plan Task G1: the weekly count of the memory writes that nothing reads. */
  memoryAudit: (companyId: string) => ["company", companyId, "memory-audit"] as const,
  /** Plan Task B4: the lines that say how one team works. */
  teamInstructions: (companyId: string, teamId: string) => ["company", companyId, "team-instructions", teamId] as const,
  /** Plan Task C5: the setup changes the lead made after a note of the person. */
  setupChanges: (companyId: string, teamId: string) => ["company", companyId, "setup-changes", teamId] as const,
  /** P6b W13: plugins, instance and company views under one prefix — enabling one changes the manager and the company's navigation at once. */
  pluginsRoot: () => ["plugins"] as const,
  instancePlugins: (companyId: string | null) => ["plugins", "instance", companyId] as const,
  pluginExamples: () => ["plugins", "examples"] as const,
  pluginHealth: (pluginId: string) => ["plugins", "health", pluginId] as const,
  pluginConfig: (plugin: string, companyId: string | null) => ["plugins", "config", plugin, companyId] as const,
  pluginLogs: (pluginId: string, companyId: string | null) => ["plugins", "logs", pluginId, companyId] as const,
  pluginAcks: (pluginId: string) => ["plugins", "acks", pluginId] as const,
  pluginDeliveries: (pluginId: string, companyId: string | null) => ["plugins", "deliveries", pluginId, companyId] as const,
  pluginJobRuns: (pluginId: string, jobKey: string, companyId: string | null) => ["plugins", "job-runs", pluginId, jobKey, companyId] as const,
  companyPlugins: (companyId: string) => ["plugins", "company", companyId, "list"] as const,
  companyPlugin: (companyId: string, pluginKey: string) => ["plugins", "company", companyId, "one", pluginKey] as const,
  pluginDashboard: (companyId: string, pluginKey: string) => ["plugins", "company", companyId, "dashboard", pluginKey] as const,
  pluginManaged: (companyId: string, pluginKey: string) => ["plugins", "company", companyId, "managed", pluginKey] as const,
  /** P10b: the accounts an agent is waiting on. Under the company, so connecting an account refreshes it. */
  accessRequests: (companyId: string) => ["company", companyId, "access-requests"] as const,
  /** The ways to connect one tool, and the tools of one kind. Under `connectors`, so a connect refreshes them. */
  toolWays: (companyId: string, identity: string) => ["company", companyId, "connectors", "ways", identity] as const,
  kindTools: (companyId: string, kind: string, suggested: string | null) => ["company", companyId, "connectors", "kind", kind, suggested] as const,
  /** A connect task's slot and pick. Under the task, so a task refresh refreshes it. */
  connectTask: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "connect"] as const,
  pendingConnect: (companyId: string, id: string) => ["company", companyId, "pending-connects", id] as const,
  toolScopes: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "scopes"] as const,
  agentToolSwitches: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "tool-switches"] as const,
  /** P6b W14: a company's exports and import jobs. */
  fidelity: (companyId: string) => ["company", companyId, "portability", "fidelity"] as const,
  exports: (companyId: string) => ["company", companyId, "portability", "exports"] as const,
  importJobs: (companyId: string) => ["company", companyId, "portability", "import-jobs"] as const,
  importJob: (companyId: string, jobId: string) => ["company", companyId, "portability", "import-jobs", jobId] as const,
  /**
   * P2.6: the teams, the functions under them, and the queue a person owes.
   *
   * Every write that answers a request invalidates the whole organization, so the queue needs no prefix of its own.
   */
  teams: (companyId: string) => ["company", companyId, "teams"] as const,
  businessFunctions: (companyId: string) => ["company", companyId, "business-functions"] as const,
  businessFunction: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId] as const,
  waiting: (companyId: string) => ["company", companyId, "waiting"] as const,
  /** What a delete of one function or one team removes. The dialog reads it each time it opens. */
  functionRemoval: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "removal"] as const,
  teamRemoval: (companyId: string, teamId: string) => ["company", companyId, "teams", "removal", teamId] as const,
  /** The catalog does not belong to a company: a solution is the same for everybody who reads it. */
  solutions: () => ["solutions"] as const,
  solution: (key: string) => ["solutions", "one", key] as const,
  /**
   * P3.4: the numbers one function reports, and what each one reads.
   *
   * Both sit under the function, so writing a fact invalidates the tiles of that function and of no other.
   */
  kpis: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "kpis"] as const,
  measures: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "measures"] as const,
  /** The tests one function runs. Under the function, as the tiles are. */
  experiments: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "experiments"] as const,
  /**
   * Task 1.7: the rules. One prefix, because a change retires a row in every list that shows it, and in its history.
   * A list without a function reads every rule of the organization.
   */
  rulesRoot: (companyId: string) => ["company", companyId, "rules"] as const,
  rules: (companyId: string, functionId: string | null) => ["company", companyId, "rules", "list", functionId ?? "all"] as const,
  /** Plan Part C, Task C4: what one team learned from the person. */
  learnedRules: (companyId: string, teamId: string) => ["company", companyId, "rules", "learned", teamId] as const,
  repeatRate: (companyId: string, teamId: string, days: number) => ["company", companyId, "rules", "repeat-rate", teamId, days] as const,
  ruleHistory: (companyId: string, ruleId: string) => ["company", companyId, "rules", "history", ruleId] as const,
  ruleHolding: (companyId: string, ruleId: string, requestId: string | null) => ["company", companyId, "rules", "holding", ruleId, requestId ?? "none"] as const,
  /** P7.3: today's clock slots of one function. Under the function. */
  slots: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "slots"] as const,
  /** Task 4.4: one function's numbers per day and the changes made to the team. */
  progress: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "progress"] as const,
  decisions: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "decisions"] as const,
  /** Task 9.5: the plan of one function. Under the function, so an answer to its request refreshes it. */
  plan: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "plan"] as const,
  records: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "records"] as const,
  /** Task 5.6: what one function's team learned, the mental models Hindsight writes. */
  learned: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "learned"] as const,
  /**
   * Part 1: ways to do better. The open setup tasks that hold nothing. Under the organization, so an answer to a
   * request, which invalidates the whole organization, refreshes both lists.
   */
  improvements: (companyId: string) => ["company", companyId, "improvements"] as const,
  functionImprovements: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "improvements"] as const,
  /**
   * Spec 2026-11-03: work products. One prefix, because a move changes the board, the page and the rail count at once.
   * The filters are in the key, so a filter change is a different query.
   */
  workProductsRoot: (companyId: string) => ["company", companyId, "work-products"] as const,
  workProducts: (companyId: string, filters: unknown) => ["company", companyId, "work-products", "list", filters] as const,
  workProduct: (companyId: string, workProductId: string) => ["company", companyId, "work-products", "one", workProductId] as const,
  pullRequest: (companyId: string, workProductId: string) => ["company", companyId, "work-products", "one", workProductId, "pull-request"] as const,
  functionDeliveries: (companyId: string, functionId: string) => ["company", companyId, "function-deliveries", functionId] as const,
  githubRepositories: (companyId: string, endpointId: string) => ["company", companyId, "chat-endpoints", endpointId, "repositories"] as const,
};
