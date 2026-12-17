import { mailVisibleTo } from "../repos/mail-recipient";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import {
  teams,
  businessFunctions,
  agents,
  documents,
  taskComments,
  budgetIncidents,
  companySecretProposals,
  accessRequests,
  runs,
  taskInteractions,
  tasks,
  rules,
  type Database,
} from "@hindsightai/db";
import { can, type MemberRole, type MailReceipt } from "@hindsightai/shared";

/** Read receipts from the decision itself, including decisions made outside Inbox. */
export async function mailHistory(db: Database, companyId: string, userId: string, role: MemberRole): Promise<MailReceipt[]> {
  const [sources, questions, logins, budgets, credentials, changes] = await Promise.all([
    db
      .select({ id: tasks.id, visible: mailVisibleTo(userId), slug: teams.slug })
      .from(tasks)
      .leftJoin(businessFunctions, eq(tasks.businessFunctionId, businessFunctions.id))
      .leftJoin(agents, eq(agents.id, tasks.conversationAgentId))
      .leftJoin(teams, sql`${teams.id}=coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`)
      .where(eq(tasks.companyId, companyId)),
    db
      .select({
        id: taskInteractions.id,
        actor: taskInteractions.resolvedByKind,
        title: taskInteractions.title,
        outcome: taskInteractions.status,
        at: taskInteractions.resolvedAt,
        taskId: taskInteractions.taskId,
      })
      .from(taskInteractions)
      .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
      .where(
        and(
          eq(taskInteractions.companyId, companyId),
          ne(taskInteractions.status, "pending"),
          isNotNull(taskInteractions.resolvedAt),
          sql`coalesce(${taskInteractions.payload}->>'blocksTask','true') <> 'false' and coalesce(${taskInteractions.payload}->>'optional','false') <> 'true'`,
          mailVisibleTo(userId),
        ),
      ),
    db
      .select({
        id: accessRequests.id,
        title: sql<string>`coalesce(${accessRequests.shownAs}, ${accessRequests.account})`,
        outcome: accessRequests.status,
        at: accessRequests.decidedAt,
        taskId: sql<string | null>`coalesce(${accessRequests.taskId}, ${runs.taskId})`,
      })
      .from(accessRequests)
      .leftJoin(runs, and(eq(runs.companyId, companyId), eq(runs.id, accessRequests.sourceRunId)))
      .where(and(eq(accessRequests.companyId, companyId), isNotNull(accessRequests.decidedAt))),
    db
      .select({ id: budgetIncidents.id, title: sql<string>`'Budget decision'`, outcome: budgetIncidents.resolution, at: budgetIncidents.resolvedAt })
      .from(budgetIncidents)
      .where(and(eq(budgetIncidents.companyId, companyId), isNotNull(budgetIncidents.resolvedAt))),
    db
      .select({
        id: companySecretProposals.id,
        actor: companySecretProposals.resolvedByKind,
        title: companySecretProposals.key,
        outcome: companySecretProposals.status,
        at: companySecretProposals.resolvedAt,
        taskId: companySecretProposals.taskId,
      })
      .from(companySecretProposals)
      .where(and(eq(companySecretProposals.companyId, companyId), isNotNull(companySecretProposals.resolvedAt))),
    db
      .select({
        id: rules.id,
        actor: rules.createdByKind,
        title: rules.text,
        outcome: rules.status,
        at: rules.createdAt,
        taskId: rules.proposedOnTaskId,
      })
      .from(rules)
      .where(and(eq(rules.companyId, companyId), isNotNull(rules.replacesRuleId), eq(rules.createdByKind, "user"))),
  ]);
  const decided = (trust: typeof taskComments.sourceTrust | typeof documents.sourceTrust) =>
    sql`(${trust}->>'state'='promoted' or ${trust}->>'keptHidden'='true')`;
  const [comments, docs] = can(role, "approvals:decide")
    ? await Promise.all([
        db
          .select({
            id: taskComments.id,
            taskId: taskComments.taskId,
            title: sql<string>`left(${taskComments.body},80)`,
            trust: taskComments.sourceTrust,
            createdAt: taskComments.createdAt,
          })
          .from(taskComments)
          .where(and(eq(taskComments.companyId, companyId), decided(taskComments.sourceTrust))),
        db
          .select({
            id: documents.id,
            taskId: sql<string | null>`case when ${documents.ownerKind}='task' then ${documents.ownerId} end`,
            title: documents.title,
            trust: documents.sourceTrust,
            createdAt: documents.createdAt,
          })
          .from(documents)
          .where(and(eq(documents.companyId, companyId), decided(documents.sourceTrust))),
      ])
    : [[], []];
  const held = [...comments, ...docs].map(({ id, taskId, title, trust, createdAt }) => ({
    id,
    taskId,
    title,
    actor: trust?.promotedBy?.kind,
    outcome: trust?.keptHidden ? "Kept hidden" : "Published",
    at: trust?.promotedAt ? new Date(trust.promotedAt) : trust?.hiddenAt ? new Date(trust.hiddenAt) : createdAt,
  }));
  const byTask = new Map(sources.map((t) => [t.id, t]));
  return [
    ...held,
    ...(can(role, "decisions:answer") ? questions : []),
    ...(can(role, "tools:configure") ? logins : []),
    ...(can(role, "secrets:write") ? credentials : []),
    ...(can(role, "budgets:configure") ? budgets : []).map((row) => ({ ...row, taskId: null })),
    ...(can(role, "approvals:decide") ? changes : []),
  ]
    .flatMap((r) =>
      r.outcome && r.at && byTask.get(r.taskId ?? "")?.visible !== false
        ? [
            {
              ...r,
              actor: "actor" in r ? (r.actor === "user" ? "The boss" : r.actor === "agent" ? "Team" : r.actor === "system" ? "System" : null) : null,
              teamSlug: byTask.get(r.taskId ?? "")?.slug ?? null,
              outcome: r.outcome,
              at: r.at.toISOString(),
            },
          ]
        : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}
