import { assignmentTurns } from "./assignment-delivery";
import { originSql, deliveryCandidate, isDelivery } from "../repos/assignment-origin";
import { listOpenBlockersForTask } from "../repos/task-relations";
import { discussionActions } from "./assignment-lifecycle";
import { acceptanceTurn, userRequiresAcceptance } from "../repos/request-reviews";
import type { NoteRouter } from "./feedback-router";
import { alias } from "drizzle-orm/pg-core";
import type { RunService } from "../runtime/runs";
import { listActiveForTask } from "../repos/runs";
import type { WakeService } from "./wakes";
import { mailRecipient } from "../repos/mail-recipient";
import { and, asc, desc, eq, inArray, isNotNull, lt, notExists, sql } from "drizzle-orm";
import { taskActivity, taskRelations, newId, agentWakeupRequests, runs, inboxSubjects, businessFunctions, agents, tasks, taskComments, teams, taskReadStates, type Database, type Executor, type Tx } from "@hindsightai/db";
import { SYSTEM_ACTOR, type MailThread, type MailCompose, type MailReply } from "@hindsightai/shared";
import type { z } from "zod";
import type { TaskService } from "./tasks";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { listCommentsForTask, toTaskComment } from "../repos/task-comments";

export function createMailThreads(db: Database, service: TaskService, wakes?: Pick<WakeService, "enqueue" | "refusalFor">, runner?: Pick<RunService, "requestCancel">, notes?: NoteRouter) {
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
  async function deliver(tx: Executor, companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>, afterCommit: Array<() => void>, assignmentId?: string | null) {
    const [prior] = await tx.select().from(taskComments).where(eq(taskComments.id, input.deliveryKey));
    if (prior) {
      if (
        prior.taskId !== id ||
        prior.companyId !== companyId ||
        prior.authorKind !== "user" ||
        prior.authorId !== userId ||
        prior.body !== input.body || prior.assignmentAction !== (input.assignmentAction ?? null)
      )
        throw new ConflictError("Message delivery key already used");
      return toTaskComment(prior);
    }
    if (notes && !input.assignmentAction) {
      afterCommit.push(() => { void notes.route({ companyId, sourceId: "comment:" + input.deliveryKey }); });
    }
    if (input.assignmentAction) {
      if (!assignmentId) throw new ConflictError("This conversation has no active assignment.");
      const applied = await service.discussAssignment(tx, companyId, assignmentId, id, { kind: "user", id: userId }, input.assignmentAction);
      if (applied && input.assignmentAction==="pause" && runner) {
        const active = await listActiveForTask(tx,companyId,assignmentId);
        afterCommit.push(async()=>{
          for (const run of active) {
            try { await runner.requestCancel(companyId,run.id,"Paused for discussion"); }
            catch(error) { if (!(error instanceof ConflictError)) throw error; }
          }
        });
      }
    }
    const [owner] = await tx.select({ harness: agents.harness }).from(tasks)
      .innerJoin(agents, eq(agents.id, tasks.conversationAgentId)).where(and(owned(companyId, userId), eq(tasks.id, id)));
    const explicit = !!wakes && (owner?.harness?.kind === "claude_local" || owner?.harness?.kind === "codex_local" ||
      input.deliveryKey === await acceptanceTurn(tx, companyId, id));
    return service.addCommentInTx(tx, companyId, id, { body: input.body }, { kind: "user", id: userId }, { deliveryId: input.deliveryKey, assignmentAction: input.assignmentAction, ...(explicit ? { mailKind: "question" as const } : {}) });
  }
  async function replyWithin(tx: Tx, companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>, afterCommit: Array<() => void>) {
    const [subject] = await tx.select().from(inboxSubjects)
      .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.userId, userId), eq(inboxSubjects.taskId, id)));
    await tx.select({id:tasks.id}).from(tasks).where(and(eq(tasks.companyId,companyId),
      inArray(tasks.id,subject?.assignmentId?[subject.assignmentId,id]:[id]))).orderBy(tasks.id).for("update");
    const thread = await find(tx, companyId, userId, id);
    const [agent] = await tx.select().from(agents).where(eq(agents.id, thread.conversationAgentId!));
    if (!subject?.assignmentId && (!agent || agent.status === "retired")) throw new ConflictError("The recipient is unavailable");
    return deliver(tx, companyId, userId, id, input, afterCommit,subject?.assignmentId);
  }
  return {
    async recoverReplies(now: Date) {
      if (!wakes) return;
      const cutoff = new Date(now.getTime() - 5 * 60_000);
      const assignment = alias(tasks,"linked_work");
      const active = and(sql`${assignment.status} not in ('done','cancelled')`,deliveryCandidate);
      const missing = sql`not exists (select 1 from ${taskComments} r where r.reply_to=${taskComments.id}
        and r.task_id=${taskComments.taskId} and r.company_id=${taskComments.companyId} and r.mail_kind='final' and coalesce(r.source_trust->>'state','') <> 'quarantined')`;
      const idle = (id: string | typeof tasks.id) => and(
        notExists(db.select({id:runs.id}).from(runs).where(and(eq(runs.taskId,id),inArray(runs.status,["running","queued","scheduled_retry"])))),
        sql`not exists(select 1 from ${agentWakeupRequests} w where w.task_id=${id} and w.status in ('pending','deferred'))`);
      // Page by the full Postgres timestamp. An ineligible old head must
      // neither consume the attempt budget nor hide other conversations.
      let cursor: {at:string;turn:string} | undefined;
      let remaining = 50;
      const seen = new Set<string>();
      while (remaining) {
        const page = await db.select({turn:taskComments.id,at:sql<string>`${taskComments.createdAt}::text`,
          channel:tasks.id, companyId:tasks.companyId, id:assignment.id, origin:originSql, status:assignment.status})
          .from(taskComments).innerJoin(tasks,eq(tasks.id,taskComments.taskId))
          .leftJoin(inboxSubjects,eq(inboxSubjects.taskId,tasks.id))
          .innerJoin(assignment,and(eq(assignment.companyId,tasks.companyId),
            eq(assignment.id,sql`coalesce(${inboxSubjects.assignmentId},${tasks.id})`)))
          .leftJoin(taskActivity,and(eq(taskActivity.companyId,tasks.companyId),eq(taskActivity.taskId,assignment.id),eq(taskActivity.kind,"created")))
          .where(and(eq(taskComments.authorKind,"user"),lt(taskComments.createdAt,cutoff),idle(tasks.id),sql`(${active} or ${missing})`,
            cursor ? sql`(${taskComments.createdAt},${taskComments.id}) > (${cursor.at}::timestamptz,${cursor.turn}::uuid)` : undefined,
            sql`(${taskComments.mailKind}='question' or (${active} and ${taskComments.sourceTrust} is null))`,
            sql`not exists(select 1 from ${taskActivity} d where d.task_id=${assignment.id} and d.kind='assignment_direction'
              and d.data ? 'assignmentEffect' and d.data->>'turnId'=${taskComments.id}::text)`))
          .orderBy(asc(taskComments.createdAt),asc(taskComments.id)).limit(50);
        if (!page.length) break;
        for (const entry of page) {
          cursor = entry;
          if (entry.origin==="invalid") continue;
          const linked = isDelivery(entry.origin) && entry.status!=="done" && entry.status!=="cancelled";
          const group = entry.id + "/" + entry.channel;
          if (linked && seen.has(group)) continue;
          if (linked) seen.add(group);
          await db.transaction(async tx=>{
            const locked = await tx.select().from(tasks).where(and(eq(tasks.companyId,entry.companyId),
              inArray(tasks.id,[entry.id,entry.channel]))).orderBy(tasks.id).for("update",{skipLocked:true});
            const work = locked.find(t=>t.id===entry.id), channel = locked.find(t=>t.id===entry.channel);
            if (!work || !channel || work.status!==entry.status) return;
            let turn = entry.turn;
            if (linked) {
              const { recovery } = await assignmentTurns(tx, work);
              if (!recovery || recovery.thread !== channel.id || recovery.at >= cutoff.getTime()) return;
              if (work.id === channel.id && (await listOpenBlockersForTask(tx,work.companyId,work.id)).length) return;
              turn = recovery.id;
            }
            const [source] = await tx.select({id:taskComments.id}).from(taskComments).where(and(
              eq(taskComments.id,turn),eq(taskComments.taskId,channel.id),idle(channel.id),
              linked ? undefined : and(missing,eq(taskComments.mailKind,"question")))).for("update",{skipLocked:true});
            if (!source) return;
            const agentId = channel.conversationAgentId ?? (linked ? work.assigneeId : null);
            const attempts = await tx.select({at:agentWakeupRequests.createdAt,run:agentWakeupRequests.runId}).from(agentWakeupRequests)
              .where(and(eq(agentWakeupRequests.companyId,entry.companyId),eq(agentWakeupRequests.taskId,entry.channel),
                sql`${agentWakeupRequests.payload}->>'privateReplyRecovery' = ${turn}`)).orderBy(desc(agentWakeupRequests.createdAt));
            if (attempts[0] && attempts[0].at > cutoff) return;
            const [owner] = agentId ? await tx.select().from(agents)
              .where(and(eq(agents.companyId,entry.companyId),eq(agents.id,agentId))) : [];
            if (linked && owner && owner.status !== "retired" && wakes.refusalFor(owner, "commented")) return;
            remaining--;
            if (owner?.status==="active" && attempts.filter(a=>!linked || a.run).length<3) {
              const [original] = await tx.select({ summary: runs.summary }).from(runs)
                .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
                .where(and(eq(runs.taskId, entry.channel), eq(runs.agentId, owner.id), eq(runs.companyId, entry.companyId),
                  sql`(${agentWakeupRequests.payload}->'commentIds') ? ${turn} and not (${agentWakeupRequests.payload} ? 'privateReplyRecovery')`,
                  isNotNull(runs.finishedAt), isNotNull(runs.summary))).orderBy(desc(runs.finishedAt)).limit(1);
              await wakes.enqueue(tx, { companyId: entry.companyId, agentId: owner.id, taskId: entry.channel,
                reason: "commented", detail: `mail-answer:${turn}:${attempts.length + 1}`, requestedBy: null,
                payload: { privateReplyRecovery: turn, savedReplyResult: original?.summary?.slice(0, 8000) ?? null, commentIds: [turn] } });
            } else {
              await tx.insert(taskComments).values({ companyId: entry.companyId, taskId: entry.channel, id: newId(),
                authorKind: SYSTEM_ACTOR.kind, authorId: SYSTEM_ACTOR.id, mailKind: "final", replyTo: turn, body: "The team hasn’t delivered an answer to this message. You can follow up here." });
            }
          });
          if (!remaining) break;
        }
        if (page.length<50) break;
      }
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
        discussionAction: discussionActions({status:assignmentStatus, blockedReasonCode:assignmentBlocker, held:!!holdId}).discussionAction,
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
      const afterCommit: Array<() => void> = [];
      const reply = await db.transaction(tx=>replyWithin(tx,companyId,userId,id,input,afterCommit));
      for (const finish of afterCommit) await finish();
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
