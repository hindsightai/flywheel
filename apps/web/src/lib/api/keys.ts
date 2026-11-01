import type { DocumentOwnerKind } from "@hindsight-os/shared";

/**
 * Company-scoped data lives under ["company", id, ...] so one invalidation of ["company", id]
 * refreshes agents, org chart, memory, tasks, projects, documents, the inbox, and the
 * overview together. The switcher and the slug resolver live under ["companies", ...].
 */
export const queryKeys = {
  health: ["health"] as const,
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
  // P3 governance: the approvals list is keyed by the status tab; an interaction list hangs off its task.
  approvals: (companyId: string, status: "pending" | "all") => ["company", companyId, "approvals", status] as const,
  approval: (companyId: string, approvalId: string) => ["company", companyId, "approvals", "detail", approvalId] as const,
  interactions: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "interactions"] as const,
  /** The overview is per scope: the agent's Budget tab and the company's settings card are different questions. */
  budgets: (companyId: string, scope?: { scopeKind: string; scopeId: string } | undefined) => ["company", companyId, "budgets", scope ? `${scope.scopeKind}:${scope.scopeId}` : "all"] as const,
  costSummary: (companyId: string, range: unknown) => ["company", companyId, "costs", "summary", range] as const,
  costBreakdown: (companyId: string, by: string, range: unknown) => ["company", companyId, "costs", "breakdown", by, range] as const,
  taskCost: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "cost"] as const,
  agentTrust: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "trust"] as const,
  promotions: (companyId: string) => ["company", companyId, "promotions"] as const,
  overview: (companyId: string) => ["company", companyId, "overview"] as const,
  overviewSeries: (companyId: string, days: number) => ["company", companyId, "overview", "series", days] as const,
  // P5a: the vault and the tool-access model. All company-scoped, so one invalidation of ["company", id] refreshes them with the rest.
  toolConnections: (companyId: string) => ["company", companyId, "tool-connections"] as const,
  toolConnection: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId] as const,
  toolCatalog: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "catalog"] as const,
  toolGrants: (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "grants"] as const,
  toolApplications: (companyId: string) => ["company", companyId, "tool-applications"] as const,
  toolProfiles: (companyId: string) => ["company", companyId, "tool-profiles"] as const,
  toolPolicies: (companyId: string) => ["company", companyId, "tool-policies"] as const,
  toolAudit: (companyId: string, filters: unknown) => ["company", companyId, "tool-audit", filters] as const,
  toolTrustRules: (companyId: string) => ["company", companyId, "tool-policies", "trust-rules"] as const,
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
  taskBlockers: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "blockers"] as const,
  queuedComments: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "queued-comments"] as const,
  agentRuns: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "runs"] as const,
  agentKeys: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "api-keys"] as const,
  activity: (companyId: string) => ["company", companyId, "activity"] as const,
  /** Instance-wide, not company-scoped: which coding tools this machine has. Keyed by company because the company's stored keys count as a sign-in. */
  harnesses: (companyId: string | null) => ["instance", "harnesses", companyId ?? "none"] as const,
  claudeLogin: (id: string) => ["instance", "claude-login", id] as const,
  // P6b W1: identity. `session` is not under ["me"] because it is asked before anybody is anybody, and a
  // sign-in clears the whole cache rather than invalidating keys one at a time.
  session: ["session"] as const,
  profile: ["me", "profile"] as const,
  boardApiKeys: ["me", "board-api-keys"] as const,
  members: (companyId: string) => ["company", companyId, "members"] as const,
  userDirectory: (companyId: string) => ["company", companyId, "user-directory"] as const,
  invites: (companyId: string) => ["company", companyId, "invites"] as const,
  joinRequests: (companyId: string) => ["company", companyId, "join-requests"] as const,
  inviteLanding: (token: string) => ["invite-landing", token] as const,
  // P6b W2: the instance itself. Not under ["company", …] — these outlive every company on the box.
  instanceGeneral: ["instance", "settings", "general"] as const,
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
   * P6b W9: decisions. The prefix is its own key, so answering one refreshes the list, the stats, the
   * queue counts and every queue's items together rather than leaving one of them stale.
   */
  decisionsRoot: (companyId: string) => ["company", companyId, "decisions"] as const,
  decisions: (companyId: string, view: string) => ["company", companyId, "decisions", "list", view] as const,
  decision: (companyId: string, decisionId: string) => ["company", companyId, "decisions", "one", decisionId] as const,
  decisionStats: (companyId: string) => ["company", companyId, "decisions", "stats"] as const,
  decisionQueues: (companyId: string) => ["company", companyId, "decisions", "queues"] as const,
  decisionQueueItems: (companyId: string, key: string) => ["company", companyId, "decisions", "queue-items", key] as const,
  decisionRetention: (companyId: string) => ["company", companyId, "decisions", "retention"] as const,
  decisionProposal: (companyId: string) => ["company", companyId, "decisions", "proposal"] as const,
  decisionModel: (companyId: string) => ["company", companyId, "decisions", "model"] as const,
  decisionModelAvailability: (companyId: string) => ["company", companyId, "decisions", "model-availability"] as const,
  decisionModelHistory: (companyId: string) => ["company", companyId, "decisions", "model-history"] as const,
  decisionExamples: (companyId: string) => ["company", companyId, "decisions", "examples"] as const,
  decisionPrior: (companyId: string, decisionId: string) => ["company", companyId, "decisions", "prior", decisionId] as const,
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
  /**
   * P6b W11: cases and pipelines, under one prefix.
   *
   * Moving a case changes the case, the pipeline's stage counts, the health page and the review queue at
   * once. A call site that invalidated one of those would leave the other three stale.
   */
  casesRoot: (companyId: string) => ["company", companyId, "cases"] as const,
  cases: (companyId: string, view: string) => ["company", companyId, "cases", "list", view] as const,
  case: (companyId: string, caseId: string) => ["company", companyId, "cases", "one", caseId] as const,
  caseEvents: (companyId: string, caseId: string) => ["company", companyId, "cases", "events", caseId] as const,
  caseAutomation: (companyId: string, caseId: string) => ["company", companyId, "cases", "automation", caseId] as const,
  caseTree: (companyId: string, caseId: string) => ["company", companyId, "cases", "tree", caseId] as const,
  caseRollup: (companyId: string, caseId: string) => ["company", companyId, "cases", "rollup", caseId] as const,
  reviewQueue: (companyId: string) => ["company", companyId, "cases", "review-queue"] as const,
  caseAttention: (companyId: string) => ["company", companyId, "cases", "attention"] as const,
  pipelines: (companyId: string) => ["company", companyId, "cases", "pipelines"] as const,
  pipeline: (companyId: string, pipelineId: string) => ["company", companyId, "cases", "pipeline", pipelineId] as const,
  pipelineHealth: (companyId: string, pipelineId: string) => ["company", companyId, "cases", "pipeline-health", pipelineId] as const,
  /** P6b W12: skills, under one prefix — installing one changes the list, the catalog and an agent's set at once. */
  skillsRoot: (companyId: string) => ["company", companyId, "skills"] as const,
  skills: (companyId: string) => ["company", companyId, "skills", "list"] as const,
  skill: (companyId: string, skillId: string) => ["company", companyId, "skills", "one", skillId] as const,
  skillCatalog: (companyId: string) => ["company", companyId, "skills", "catalog"] as const,
  skillSources: (companyId: string) => ["company", companyId, "skills", "sources"] as const,
  skillPolicy: (companyId: string) => ["company", companyId, "skills", "policy"] as const,
  skillTestInputs: (companyId: string, skillId: string) => ["company", companyId, "skills", "test-inputs", skillId] as const,
  skillTestRuns: (companyId: string, skillId: string) => ["company", companyId, "skills", "test-runs", skillId] as const,
  skillComments: (companyId: string, skillId: string) => ["company", companyId, "skills", "comments", skillId] as const,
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
  /** P6b W14: a company's exports and import jobs. */
  fidelity: (companyId: string) => ["company", companyId, "portability", "fidelity"] as const,
  exports: (companyId: string) => ["company", companyId, "portability", "exports"] as const,
  importJobs: (companyId: string) => ["company", companyId, "portability", "import-jobs"] as const,
  importJob: (companyId: string, jobId: string) => ["company", companyId, "portability", "import-jobs", jobId] as const,
  /**
   * P2.6: the teams, the functions under them, and the queue a person owes.
   *
   * The queue sits under the cases prefix, because answering a work item or approving a deliverable changes
   * the case and the queue together, and every case write already invalidates that prefix.
   */
  teams: (companyId: string) => ["company", companyId, "teams"] as const,
  businessFunctions: (companyId: string) => ["company", companyId, "business-functions"] as const,
  businessFunction: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId] as const,
  waiting: (companyId: string) => ["company", companyId, "cases", "waiting"] as const,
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
  /**
   * Task 1.7: the rules. One prefix, because a change retires a row in every list that shows it, and in its history.
   * A list without a function reads every rule of the organization.
   */
  rulesRoot: (companyId: string) => ["company", companyId, "rules"] as const,
  rules: (companyId: string, functionId: string | null) => ["company", companyId, "rules", "list", functionId ?? "all"] as const,
  ruleHistory: (companyId: string, ruleId: string) => ["company", companyId, "rules", "history", ruleId] as const,
  /** P7.3: today's clock slots of one function. Under the function. */
  slots: (companyId: string, functionId: string) => ["company", companyId, "business-functions", "one", functionId, "slots"] as const,
};
