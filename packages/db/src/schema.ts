import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { AgentHarness, CompanySettings } from "@hindsight-os/shared";

export const hos = pgSchema("hindsight_os");

// Enums (one Postgres type each, inside the schema).
export const actorKind = hos.enum("actor_kind", ["agent", "user"]);
export const memberRole = hos.enum("member_role", ["owner", "admin", "member"]);
/** Kept in step with AGENT_ROLES in packages/shared/src/domain/roles.ts (the migrate test checks the enum against it). */
export const agentRole = hos.enum("agent_role", ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
// `draft` stays: dropping a Postgres enum value needs a type rebuild. Migration 0001 cleared the rows and nothing writes it.
export const agentStatus = hos.enum("agent_status", ["draft", "active", "paused", "retired"]);
export const goalStatus = hos.enum("goal_status", ["active", "achieved", "abandoned"]);
export const documentOwnerKind = hos.enum("document_owner_kind", ["company", "agent", "goal", "task"]);
export const documentFormat = hos.enum("document_format", ["markdown"]);
export const projectStatus = hos.enum("project_status", ["planned", "active", "completed", "cancelled"]);
export const taskStatus = hos.enum("task_status", ["triage", "backlog", "todo", "in_progress", "in_review", "done", "cancelled"]);
export const taskRelationKind = hos.enum("task_relation_kind", ["blocks", "relates_to", "duplicates"]);
export const taskActivityKind = hos.enum("task_activity_kind", [
  "created",
  "status_changed",
  "assigned",
  "priority_changed",
  "relation_added",
  "relation_removed",
  "parent_changed",
  "project_changed",
  "commented",
]);
export const hindsightEntityKind = hos.enum("hindsight_entity_kind", ["company", "agent", "task", "comment", "project", "goal", "document"]);
export const hindsightKind = hos.enum("hindsight_kind", ["document", "memory", "operation", "attachment", "mental_model", "directive", "knowledge_page"]);

// Builders are functions so every table gets its own instance.
const tz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tz("created_at").notNull().defaultNow();
const updatedAt = () => tz("updated_at").notNull().defaultNow();
const companyId = () =>
  uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });
/** Spec §5 actor pattern: `<name>_kind` and `<name>_id` are both set or both null; existence is validated by the service. */
const actorPair = (constraint: string, kind: AnyPgColumn, id: AnyPgColumn) => check(constraint, sql`(${kind} IS NULL) = (${id} IS NULL)`);

export const users = hos.table("users", {
  id: uuid("id").primaryKey(),
  displayName: text("display_name").notNull(),
  email: text("email"),
  avatarSeed: text("avatar_seed").notNull(),
  createdAt: createdAt(),
});

export const companies = hos.table(
  "companies",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    mission: text("mission").notNull().default(""),
    settings: jsonb("settings").$type<CompanySettings>().notNull(),
    taskKey: text("task_key").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    hindsightBankId: text("hindsight_bank_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("companies_task_key_format", sql`${t.taskKey} ~ '^[A-Z]{2,6}$'`)],
);

export const companyMembers = hos.table(
  "company_members",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

export const agents = hos.table(
  "agents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    role: agentRole("role").notNull().default("general"),
    title: text("title").notNull(),
    charter: text("charter").notNull().default(""),
    status: agentStatus("status").notNull().default("active"),
    reportsToAgentId: uuid("reports_to_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    harness: jsonb("harness").$type<AgentHarness>(),
    avatarSeed: text("avatar_seed").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("agents_company_slug_unique").on(t.companyId, t.slug),
    index("agents_company_id_idx").on(t.companyId),
    index("agents_reports_to_idx").on(t.reportsToAgentId),
  ],
);

export const goals = hos.table(
  "goals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: goalStatus("status").notNull().default("active"),
    parentGoalId: uuid("parent_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    ownerKind: actorKind("owner_kind"),
    ownerId: uuid("owner_id"),
    targetDate: date("target_date"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("goals_company_slug_unique").on(t.companyId, t.slug),
    index("goals_company_id_idx").on(t.companyId),
    actorPair("goals_owner_pair", t.ownerKind, t.ownerId),
  ],
);

export const documents = hos.table(
  "documents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    ownerKind: documentOwnerKind("owner_kind").notNull(),
    ownerId: uuid("owner_id").notNull(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    format: documentFormat("format").notNull().default("markdown"),
    // Nullable: set in the same transaction that inserts revision 1 (spec §5).
    currentRevisionId: uuid("current_revision_id").references((): AnyPgColumn => documentRevisions.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("documents_owner_key_unique").on(t.ownerKind, t.ownerId, t.key),
    index("documents_company_owner_idx").on(t.companyId, t.ownerKind, t.ownerId),
  ],
);

export const documentRevisions = hos.table(
  "document_revisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    body: text("body").notNull(),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    summary: text("summary"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_revisions_document_number_unique").on(t.documentId, t.revisionNumber),
    check("document_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("document_revisions_author_pair", t.authorKind, t.authorId),
  ],
);

export const projects = hos.table(
  "projects",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull().default(""),
    status: projectStatus("status").notNull().default("planned"),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    leadKind: actorKind("lead_kind"),
    leadId: uuid("lead_id"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("projects_company_key_unique").on(t.companyId, t.key),
    index("projects_company_id_idx").on(t.companyId),
    check("projects_key_format", sql`${t.key} ~ '^[A-Z]{2,6}$'`),
    actorPair("projects_lead_pair", t.leadKind, t.leadId),
  ],
);

export const tasks = hos.table(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    identifier: text("identifier").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("todo"),
    priority: integer("priority").notNull().default(0),
    assigneeKind: actorKind("assignee_kind"),
    assigneeId: uuid("assignee_id"),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    completedAt: tz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tasks_company_identifier_unique").on(t.companyId, t.identifier),
    index("tasks_company_status_idx").on(t.companyId, t.status),
    index("tasks_company_project_idx").on(t.companyId, t.projectId),
    index("tasks_company_goal_idx").on(t.companyId, t.goalId),
    index("tasks_parent_idx").on(t.parentTaskId),
    check("tasks_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
    actorPair("tasks_assignee_pair", t.assigneeKind, t.assigneeId),
    actorPair("tasks_created_by_pair", t.createdByKind, t.createdById),
  ],
);

export const taskRelations = hos.table(
  "task_relations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    relatedTaskId: uuid("related_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: taskRelationKind("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("task_relations_unique").on(t.taskId, t.relatedTaskId, t.kind),
    check("task_relations_not_self", sql`${t.taskId} <> ${t.relatedTaskId}`),
    index("task_relations_related_idx").on(t.relatedTaskId),
  ],
);

export const taskComments = hos.table(
  "task_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: tz("edited_at"),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt), actorPair("task_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskActivity = hos.table(
  "task_activity",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    kind: taskActivityKind("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    index("task_activity_task_idx").on(t.taskId, t.createdAt),
    index("task_activity_company_recent_idx").on(t.companyId, t.createdAt),
    actorPair("task_activity_actor_pair", t.actorKind, t.actorId),
  ],
);

/** Roadmap P0 inbox read state: one row per user and task, written with now() when the task page opens. Unread = no row, or activity on the task after `last_read_at`. */
export const taskReadStates = hos.table(
  "task_read_states",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: tz("last_read_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_read_states_company_user_idx").on(t.companyId, t.userId)],
);

/** Roadmap P0 inbox dismissals: hides the task from the user's inbox until activity after `dismissed_at` brings it back. */
export const taskInboxDismissals = hos.table(
  "task_inbox_dismissals",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: tz("dismissed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_inbox_dismissals_company_user_idx").on(t.companyId, t.userId)],
);

export const hindsightLinks = hos.table(
  "hindsight_links",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    entityKind: hindsightEntityKind("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    bankId: text("bank_id").notNull(),
    hindsightKind: hindsightKind("hindsight_kind").notNull(),
    hindsightId: text("hindsight_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("hindsight_links_unique").on(t.entityKind, t.entityId, t.hindsightKind, t.hindsightId),
    index("hindsight_links_company_idx").on(t.companyId),
  ],
);
