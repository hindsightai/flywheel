import { evaluate } from "./assignment-lifecycle";
import { acceptanceTurn, userRequiresAcceptance } from "../repos/request-reviews";
import type { NoteRouter } from "./feedback-router";
import { alias } from "drizzle-orm/pg-core";
import type { RunService } from "../runtime/runs";
import { listActiveForTask } from "../repos/runs";
import type { WakeService } from "./wakes";
import { mailRecipient } from "../repos/mail-recipient";
import { and, asc, desc, eq, inArray, isNotNull, lt, notExists, sql } from "drizzle-orm";
import { taskRelations, newId, agentWakeupRequests, runs, inboxSubjects, businessFunctions, agents, tasks, taskComments, teams, taskReadStates, type Database, type Executor, type Tx } from "@hindsightai/db";
import { SYSTEM_ACTOR, type MailThread, type MailCompose, type MailReply } from "@hindsightai/shared";
import type { z } from "zod";
import type { TaskService } from "./tasks";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { listCommentsForTask, toTaskComment } from "../repos/task-comments";

export function createMailThreads(db: Database, service: TaskService, wakes?: Pick<WakeService, "enqueue">, runner?: Pick<RunService, "requestCancel">, notes?: NoteRouter) {
  const owned = (companyId: string, userId: string) =>
    and(eq(tasks.companyId, companyId), sql`${mailRecipient}=${userId}`, isNotNull(tasks.conversationAgentId));
  async function find(tx: Executor, companyId: string, userId: string, id: string) {
    const [row] = await tx
      .select()
      .from(tasks)
      .where(and(owned(companyId, userId), eq(tasks.id, id)));
    if (!row) throw new NotFoundError("Conversation not found");
    return row;
  }
  async function deliver(tx: Executor, companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>, afterCommit: Array<() => void>) {
    const [prior] = await tx.select().from(taskComments).where(eq(taskComments.id, input.deliveryKey));
    if (prior) {
      if (
        prior.taskId !== id ||
        prior.companyId !== companyId ||
        prior.authorKind !== "user" ||
        prior.authorId !== userId ||
        prior.body !== input.body
      )
        throw new ConflictError("Message delivery key already used");
      return toTaskComment(prior);
    }
    if (notes && !input.assignmentAction) {
      afterCommit.push(() => { void notes.route({ companyId, sourceId: "comment:" + input.deliveryKey }); });
    }
    if (input.assignmentAction) {
      const [subject] = await tx.select().from(inboxSubjects).where(and(eq(inboxSubjects.companyId, companyId),
        eq(inboxSubjects.userId, userId), eq(inboxSubjects.taskId, id)));
      if (!subject?.assignmentId) throw new ConflictError("This conversation has no active assignment.");
      await service.discussAssignment(tx, companyId, subject.assignmentId, id, { kind: "user", id: userId }, input.assignmentAction);
    }
    const [owner] = await tx.select({ harness: agents.harness }).from(tasks)
      .innerJoin(agents, eq(agents.id, tasks.conversationAgentId)).where(and(owned(companyId, userId), eq(tasks.id, id)));
    const explicit = !!wakes && (owner?.harness?.kind === "claude_local" || owner?.harness?.kind === "codex_local" ||
      input.deliveryKey === await acceptanceTurn(tx, companyId, id));
    // A queued conversation will receive all outstanding turns. Do not enqueue it twice on resume.
    const [queued] = input.assignmentAction === "resume" ? await tx.select({id:agentWakeupRequests.id}).from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.companyId,companyId),eq(agentWakeupRequests.taskId,id),
        inArray(agentWakeupRequests.status,["pending","deferred"]))).limit(1) : [];
    return service.addCommentInTx(tx, companyId, id, { body: input.body }, { kind: "user", id: userId }, { deliveryId: input.deliveryKey, silent: !!queued, ...(explicit ? { mailKind: "question" as const } : {}) });
  }
  async function replyWithin(tx: Tx, companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>, afterCommit: Array<() => void>) {
    // Completion locks the assignment before its thread. Use the same order for a concurrent reply.
    const [subject] = await tx.select().from(inboxSubjects)
      .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.userId, userId), eq(inboxSubjects.taskId, id)));
    if (subject?.assignmentId)
      await tx.select({ id: tasks.id }).from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.id, subject.assignmentId))).for("update");
    await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(owned(companyId, userId), eq(tasks.id, id)))
      .for("update");
    const thread = await find(tx, companyId, userId, id);
    const [agent] = await tx.select().from(agents).where(eq(agents.id, thread.conversationAgentId!));
    if (!agent || agent.status === "retired") throw new ConflictError("The recipient is unavailable");
    return deliver(tx, companyId, userId, id, input, afterCommit);
  }
  return {
    async recoverReplies(now: Date) {
      if (!wakes) return;
      const cutoff = new Date(now.getTime() - 5 * 60_000);
      // Readiness is per boss turn. Acknowledging progress keeps that turn eligible.
      const missing = sql`not exists (select 1 from ${taskComments} reply where reply.reply_to = ${taskComments.id} and reply.mail_kind = 'final' and coalesce(reply.source_trust->>'state','') <> 'quarantined')`;
      const inactive = notExists(db.select({ id: runs.id }).from(runs).where(and(eq(runs.taskId, tasks.id), inArray(runs.status, ["running", "queued", "scheduled_retry"]))));
      const due = await db.select({ turn: taskComments.id, taskId: tasks.id, companyId: tasks.companyId, agentId: tasks.conversationAgentId })
        .from(taskComments).innerJoin(tasks, eq(tasks.id, taskComments.taskId))
        .where(and(eq(taskComments.mailKind, "question"), lt(taskComments.createdAt, cutoff), missing, inactive,
          sql`not exists (select 1 from ${agentWakeupRequests} wake where wake.task_id = ${tasks.id} and wake.status in ('pending','deferred'))`))
        .orderBy(asc(taskComments.createdAt)).limit(50);
      for (const entry of due) await db.transaction(async tx => {
        if (!entry.agentId) return;
        const [turn] = await tx.select().from(taskComments).where(and(eq(taskComments.id, entry.turn), eq(taskComments.mailKind, "question"), missing)).for("update", { skipLocked: true });
        if (!turn) return;
        // Locking the parent question also serializes a late final reply with the exhausted-retries receipt.
        const [answered] = await tx.select({ id: taskComments.id }).from(taskComments)
          .where(and(eq(taskComments.replyTo, entry.turn), eq(taskComments.mailKind, "final"), sql`coalesce(${taskComments.sourceTrust}->>'state','') <> 'quarantined'`));
        if (answered) return;
        const attempts = await tx.select({ at: agentWakeupRequests.createdAt }).from(agentWakeupRequests)
          .where(and(eq(agentWakeupRequests.companyId, entry.companyId), sql`${agentWakeupRequests.payload}->>'privateReplyRecovery' = ${entry.turn}`))
          .orderBy(desc(agentWakeupRequests.createdAt));
        if (attempts[0] && attempts[0].at > cutoff) return;
        const [owner] = await tx.select({ id: agents.id }).from(agents).innerJoin(tasks, eq(tasks.conversationAgentId, agents.id))
          .where(and(eq(tasks.companyId, entry.companyId), eq(tasks.id, entry.taskId), eq(agents.id, entry.agentId), eq(agents.status, "active")));
        if (owner && attempts.length < 3) {
          const [original] = await tx.select({ summary: runs.summary }).from(runs)
            .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
            .where(and(eq(runs.taskId, entry.taskId), eq(runs.agentId, owner.id), eq(runs.companyId, entry.companyId),
              sql`(${agentWakeupRequests.payload}->'commentIds') ? ${entry.turn} and not (${agentWakeupRequests.payload} ? 'privateReplyRecovery')`,
              isNotNull(runs.finishedAt), isNotNull(runs.summary))).orderBy(desc(runs.finishedAt)).limit(1);
          await wakes.enqueue(tx, { companyId: entry.companyId, agentId: owner.id, taskId: entry.taskId,
            reason: "commented", detail: `mail-answer:${entry.turn}:${attempts.length + 1}`, requestedBy: null,
            payload: { privateReplyRecovery: entry.turn, savedReplyResult: original?.summary?.slice(0, 8000) ?? null, commentIds: [entry.turn] } });
        } else {
          await tx.insert(taskComments).values({ companyId: entry.companyId, taskId: entry.taskId, id: newId(),
            authorKind: SYSTEM_ACTOR.kind, authorId: SYSTEM_ACTOR.id, mailKind: "final", replyTo: entry.turn, body: "The team hasn’t delivered an answer to this message. You can follow up here." });
        }
      });
    },
    async list(companyId: string, userId: string): Promise<MailThread[]> {
      const last = db
        .select({ body: taskComments.body, at: taskComments.createdAt, author: taskComments.authorKind })
        .from(taskComments)
        .where(and(eq(taskComments.taskId, tasks.id), sql`${taskComments.mailKind} is distinct from 'internal'`, sql`coalesce(${taskComments.sourceTrust}->>'state','') <> 'quarantined'`))
        .orderBy(desc(taskComments.createdAt), desc(taskComments.id))
        .limit(1)
        .as("last_message");
      const linkedTask = alias(tasks, "mail_assignment");
      const rows = await db
        .select({
          assignmentStatus: linkedTask.status, assignmentBlocker: linkedTask.blockedReasonCode,
          holdId: taskRelations.id,
          id: tasks.id,
          subject: sql<string>`case when ${inboxSubjects.origin} is null then 'Conversation with ' || ${agents.title} else ${tasks.title} end`,
          introductionFor: businessFunctions.id,
          agentId: agents.id,
          role: sql<string>`case when ${teams.leadAgentId}=${agents.id} then 'Team lead' else ${agents.title} end`,
          team: teams.name,
          teamSlug: teams.slug,
          at: last.at,
          preview: last.body,
          author: last.author,
          read: taskReadStates.lastReadAt,
        })
        .from(tasks)
        .innerJoin(agents, eq(agents.id, tasks.conversationAgentId))
        .leftJoin(teams, eq(teams.id, agents.teamId))
        .leftJoin(inboxSubjects, eq(inboxSubjects.taskId, tasks.id))
        .leftJoin(businessFunctions, eq(businessFunctions.id, inboxSubjects.origin))
        .leftJoin(linkedTask, and(eq(linkedTask.companyId, companyId), eq(linkedTask.id, inboxSubjects.assignmentId)))
        .leftJoin(taskRelations, and(eq(taskRelations.taskId, tasks.id), eq(taskRelations.relatedTaskId, linkedTask.id), eq(taskRelations.kind, "blocks")))
        .innerJoinLateral(last, sql`true`)
        .leftJoin(taskReadStates, and(eq(taskReadStates.taskId, tasks.id), eq(taskReadStates.userId, userId)))
        .where(owned(companyId, userId))
        .orderBy(desc(last.at));
      return rows.map(({ at, author, read, assignmentStatus, assignmentBlocker, holdId, ...row }) => ({
        discussionAction: evaluate({status:assignmentStatus, blockedReasonCode:assignmentBlocker, held:!!holdId}).discussionAction,
        ...row,
        preview: row.preview.slice(0, 180),
        updatedAt: at.toISOString(),
        unread: author !== "user" && (!read || read < at),
      }));
    },
    async messages(companyId: string, userId: string, id: string) {
      await find(db, companyId, userId, id);
      return (await listCommentsForTask(db, companyId, id)).filter((row) => row.sourceTrust?.state !== "quarantined" && row.mailKind !== "internal").map(toTaskComment);
    },
    replyWithin,
    async reply(companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>) {
      const stop: string[] = [];
      const afterCommit: Array<() => void> = [];
      const reply = await db.transaction(async tx => {
        const sent = await replyWithin(tx, companyId, userId, id, input, afterCommit);
        if (input.assignmentAction === "pause" && runner) {
          const [held] = await tx.select({ id: inboxSubjects.assignmentId }).from(inboxSubjects)
            .innerJoin(taskRelations, and(eq(taskRelations.taskId, inboxSubjects.taskId),
              eq(taskRelations.relatedTaskId, inboxSubjects.assignmentId), eq(taskRelations.kind, "blocks")))
            .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.taskId, id)));
          if (held?.id) stop.push(...(await listActiveForTask(tx, companyId, held.id)).map(run => run.id));
        }
        return sent;
      });
      for (const finish of afterCommit) finish();
      // Capture run IDs under the hold. A quick resume must never cancel the replacement run.
      for (const runId of stop) {
        try { await runner!.requestCancel(companyId, runId, "Paused for discussion"); }
        catch (error) { if (!(error instanceof ConflictError)) throw error; }
      }
      return reply;
    },
    async compose(companyId: string, userId: string, input: z.infer<typeof MailCompose>) {
      const afterCommit: Array<() => void> = [];
      const result = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Organization not found");
        const [origin] = await tx
          .select({ id: inboxSubjects.taskId })
          .from(inboxSubjects)
          .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.userId, userId), eq(inboxSubjects.origin, input.deliveryKey)));
        const prior = origin ? await find(tx, companyId, userId, origin.id) : null;
        if (prior && (prior.title !== input.subject || prior.conversationAgentId !== input.agentId ||
            await userRequiresAcceptance(tx, companyId, prior.id) !== !!input.requireAcceptance))
          throw new ConflictError("Message delivery key already used");
        const [agent] = await tx
          .select()
          .from(agents)
          .where(and(eq(agents.companyId, companyId), eq(agents.id, input.agentId)));
        if (!agent || agent.status === "retired") throw new ConflictError("The recipient is unavailable");
        const task =
          prior ??
          (await service.createWithin(
            tx,
            companyId,
            {
              title: input.subject,
              ...(input.requireAcceptance && { requireAcceptance: true }),
              description: "",
              status: "in_review",
              priority: 0,
              assignee: { kind: "agent", id: agent.id },
              parentTaskId: null,
              dueDate: null,
            },
            { kind: "user", id: userId },
            { mailSubject: true, silentAssign: true },
          ));
        if (!prior) {
          await tx.insert(inboxSubjects).values({ companyId, userId, taskId: task.id, origin: input.deliveryKey });
          await tx.update(tasks).set({ conversationAgentId: agent.id, conversationState: "waiting" }).where(eq(tasks.id, task.id));
        }
        await deliver(tx, companyId, userId, task.id, input, afterCommit);
        return { id: task.id };
      });
      for (const finish of afterCommit) finish();
      return result;
    },
  };
}
