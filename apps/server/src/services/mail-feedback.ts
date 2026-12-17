import { mailVisibleTo } from "../repos/mail-recipient";
import { and, desc, eq, or, sql } from "drizzle-orm";
import {
  agents,
  teams,
  businessFunctions,
  inboxFeedbackReceipts,
  tasks,
  documents,
  functionMilestones,
  taskActivity,
  taskInteractions,
  type Database,
  type Executor,
} from "@hindsightai/db";
import { FeedbackContext, type FeedbackItem } from "@hindsightai/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { TaskService } from "./tasks";

export function createMailFeedback(db: Database, service: TaskService) {
  function query(tx: Executor, companyId: string, userId: string, id?: string) {
    return tx
      .select({
        teamSlug: teams.slug,
        team: teams.name,
        role: agents.title,
        request: taskInteractions,
        setupSlot: tasks.setupSlotKey,
        taskStatus: tasks.status,
        identifier: tasks.identifier,
        milestoneAt: sql<
          string | null
        >`(select m.reached_at from ${functionMilestones} m where m.business_function_id=${tasks.businessFunctionId} and m.key=${taskInteractions.payload}->'feedback'->>'untilMilestone')`,
        superseded: sql<boolean>`(${taskInteractions.payload}->'feedback'->'revision') is not null and not exists (select 1 from ${documents} d where d.company_id=${tasks.companyId} and d.id::text=${taskInteractions.payload}->'feedback'->'revision'->>'documentId' and d.current_revision_id::text=${taskInteractions.payload}->'feedback'->'revision'->>'revisionId')`,
        completedAt: sql<
          string | null
        >`(select min(a.created_at) from ${taskActivity} a where a.task_id=${tasks.id} and a.kind='status_changed' and a.data->>'after' in ('done','cancelled') and a.created_at>=${taskInteractions.createdAt})`,
        receipt: inboxFeedbackReceipts,
      })
      .from(taskInteractions)
      .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
      .leftJoin(agents, eq(agents.id, taskInteractions.requestedByAgentId))
      .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
      .leftJoin(teams, sql`${teams.id} = coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`)
      .leftJoin(inboxFeedbackReceipts, and(eq(inboxFeedbackReceipts.requestId, taskInteractions.id), eq(inboxFeedbackReceipts.userId, userId)))
      .where(
        and(
          eq(taskInteractions.companyId, companyId),
          mailVisibleTo(userId),
          or(sql`${taskInteractions.payload}->>'blocksTask' = 'false'`, sql`${taskInteractions.payload}->>'optional' = 'true'`),
          id ? eq(taskInteractions.id, id) : undefined,
        ),
      )
      .orderBy(desc(taskInteractions.createdAt));
  }
  function item(row: Awaited<ReturnType<typeof query>>[number]): FeedbackItem {
    const { request, receipt, taskStatus } = row;
    const context = FeedbackContext.safeParse(request.payload.feedback).data;
    let closeReason: string | null = null;
    let closedAt: Date | null = null;
    if (row.completedAt || taskStatus === "done" || taskStatus === "cancelled") {
      closeReason = "Work finished";
      closedAt = row.completedAt ? new Date(row.completedAt) : null;
    } else if (row.superseded) closeReason = "Revision replaced";
    else if (row.milestoneAt) {
      closeReason = "Milestone reached";
      closedAt = new Date(row.milestoneAt);
    } else if (context?.closesAt && Date.parse(context.closesAt) <= Date.now()) {
      closeReason = "Feedback window closed";
      closedAt = new Date(context.closesAt);
    }
    const questions = request.payload.questions;
    const prompt = Array.isArray(questions) ? questions.map((q) => q.prompt).join("\n\n") : request.payload.prompt;
    return {
      connection: !!row.setupSlot,
      ...(closeReason && !receipt && request.status === "pending" ? { expiredFeedback: true } : {}),
      teamSlug: row.teamSlug,
      sender: [row.role, row.team].filter(Boolean).join(" · "),
      id: request.id,
      taskId: request.taskId,
      identifier: row.identifier,
      subject: request.title,
      course: context?.currentCourse ?? (typeof request.payload.details === "string" ? request.payload.details : ""),
      question: typeof prompt === "string" ? prompt : request.title,
      agentId: request.requestedByAgentId,
      ...(receipt ? { personalOutcome: receipt.outcome, answer: receipt.answer } : {}),
      outcome: receipt?.outcome ?? (request.status === "pending" ? closeReason : request.status),
      at: (receipt?.createdAt ?? request.resolvedAt ?? closedAt ?? request.createdAt).toISOString(),
    };
  }
  return {
    async list(companyId: string, userId: string) {
      return (await query(db, companyId, userId)).map(item);
    },
    async respond(companyId: string, userId: string, id: string, body: string | null) {
      return db.transaction(async (tx) => {
        await tx
          .select({ id: taskInteractions.id })
          .from(taskInteractions)
          .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id)))
          .for("update");
        const [row] = await query(tx, companyId, userId, id);
        if (!row) throw new NotFoundError("Feedback invitation not found");
        // A concurrent writer may have committed its receipt while this request waited for the lock.
        const [receipt] = await tx
          .select()
          .from(inboxFeedbackReceipts)
          .where(and(eq(inboxFeedbackReceipts.requestId, id), eq(inboxFeedbackReceipts.userId, userId)));
        if (receipt) return;
        await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, row.request.taskId)).for("update");
        const [current] = await query(tx, companyId, userId, id);
        if (!current || item(current).outcome) throw new ConflictError("This feedback window has closed");
        if (body)
          await service.addCommentInTx(
            tx,
            companyId,
            row.request.taskId,
            { body },
            { kind: "user", id: userId },
            { feedbackRecipient: row.request.requestedByAgentId },
          );
        await tx
          .insert(inboxFeedbackReceipts)
          .values({ requestId: id, userId, answer: body, outcome: body ? "answered" : "dismissed" })
          .onConflictDoNothing();
      });
    },
  };
}
