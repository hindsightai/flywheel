import type { DocumentOwnerKind } from "@hindsight-os/shared";

/**
 * Company-scoped data lives under ["company", id, ...] so one invalidation of ["company", id]
 * refreshes agents, org chart, memory, tasks, projects, goals, documents, the inbox, and the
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
  task: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId] as const,
  taskByIdentifier: (companyId: string, identifier: string) => ["company", companyId, "tasks", "by-identifier", identifier] as const,
  thread: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "thread"] as const,
  projects: (companyId: string) => ["company", companyId, "projects"] as const,
  project: (companyId: string, projectId: string) => ["company", companyId, "projects", projectId] as const,
  goals: (companyId: string) => ["company", companyId, "goals"] as const,
  goalTree: (companyId: string) => ["company", companyId, "goals", "tree"] as const,
  goal: (companyId: string, goalId: string) => ["company", companyId, "goals", "detail", goalId] as const,
  goalBySlug: (companyId: string, slug: string) => ["company", companyId, "goals", "by-slug", slug] as const,
  documents: (companyId: string, ownerKind: DocumentOwnerKind, ownerId: string) => ["company", companyId, "documents", ownerKind, ownerId] as const,
  document: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId] as const,
  revisions: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId, "revisions"] as const,
  revision: (companyId: string, documentId: string, n: number) => ["company", companyId, "documents", "detail", documentId, "revisions", n] as const,
  inbox: (companyId: string) => ["company", companyId, "inbox"] as const,
  overview: (companyId: string) => ["company", companyId, "overview"] as const,
};
