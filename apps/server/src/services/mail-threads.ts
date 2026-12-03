import { mailRecipient } from "../repos/mail-recipient";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { inboxSubjects, businessFunctions, agents, tasks, taskComments, teams, taskReadStates, type Database, type Executor } from "@hindsight-os/db";
import type { MailThread, MailCompose, MailReply } from "@hindsight-os/shared";
import type { z } from "zod";
import type { TaskService } from "./tasks";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { listCommentsForTask, toTaskComment } from "../repos/task-comments";

export function createMailThreads(db: Database, service: TaskService) {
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
  async function deliver(tx: Executor, companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>) {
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
    return service.addCommentInTx(tx, companyId, id, { body: input.body }, { kind: "user", id: userId }, { deliveryId: input.deliveryKey });
  }
  return {
    async list(companyId: string, userId: string): Promise<MailThread[]> {
      const last = db
        .select({ body: taskComments.body, at: taskComments.createdAt, author: taskComments.authorKind })
        .from(taskComments)
        .where(and(eq(taskComments.taskId, tasks.id), sql`coalesce(${taskComments.sourceTrust}->>'state','') <> 'quarantined'`))
        .orderBy(desc(taskComments.createdAt), desc(taskComments.id))
        .limit(1)
        .as("last_message");
      const rows = await db
        .select({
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
        .innerJoinLateral(last, sql`true`)
        .leftJoin(taskReadStates, and(eq(taskReadStates.taskId, tasks.id), eq(taskReadStates.userId, userId)))
        .where(owned(companyId, userId))
        .orderBy(desc(last.at));
      return rows.map(({ at, author, read, ...row }) => ({
        ...row,
        preview: row.preview.slice(0, 180),
        updatedAt: at.toISOString(),
        unread: author !== "user" && (!read || read < at),
      }));
    },
    async messages(companyId: string, userId: string, id: string) {
      await find(db, companyId, userId, id);
      return (await listCommentsForTask(db, companyId, id)).filter((row) => row.sourceTrust?.state !== "quarantined").map(toTaskComment);
    },
    async reply(companyId: string, userId: string, id: string, input: z.infer<typeof MailReply>) {
      return db.transaction(async (tx) => {
        await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(owned(companyId, userId), eq(tasks.id, id)))
          .for("update");
        const thread = await find(tx, companyId, userId, id);
        const [agent] = await tx.select().from(agents).where(eq(agents.id, thread.conversationAgentId!));
        if (!agent || agent.status === "retired") throw new ConflictError("The recipient is unavailable");
        return deliver(tx, companyId, userId, id, input);
      });
    },
    async compose(companyId: string, userId: string, input: z.infer<typeof MailCompose>) {
      return db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Organization not found");
        const [origin] = await tx
          .select({ id: inboxSubjects.taskId })
          .from(inboxSubjects)
          .where(and(eq(inboxSubjects.companyId, companyId), eq(inboxSubjects.userId, userId), eq(inboxSubjects.origin, input.deliveryKey)));
        const prior = origin ? await find(tx, companyId, userId, origin.id) : null;
        if (prior && (prior.title !== input.subject || prior.conversationAgentId !== input.agentId))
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
              description: "",
              status: "in_review",
              priority: 0,
              assignee: { kind: "agent", id: agent.id },
              projectId: null,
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
        await deliver(tx, companyId, userId, task.id, input);
        return { id: task.id };
      });
    },
  };
}
