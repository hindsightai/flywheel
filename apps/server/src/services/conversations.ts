import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { agents, tasks, type Database, type Executor } from "@hindsight-os/db";
import type { Task, User } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { toTask } from "../repos/tasks";
import type { InstanceService } from "./instance";
import type { TaskService } from "./tasks";

export interface ConversationServiceDeps {
  db: Database;
  tasks: Pick<TaskService, "create">;
  instance: Pick<InstanceService, "settings">;
}

/**
 * What makes a task a conversation: the agent, the person, and whose move it is (`waiting` for the agent's). One
 * write, on the caller's executor, so `open` and P10a's onboarding (which opens the Chief's conversation inside its
 * own transaction) set the triple the same way. The unique index on the pair is what refuses a second conversation.
 */
export async function markConversation(executor: Executor, taskId: string, agentId: string, userId: string): Promise<void> {
  await executor.update(tasks).set({ conversationAgentId: agentId, conversationUserId: userId, conversationState: "waiting" }).where(eq(tasks.id, taskId));
}

/**
 * A direct conversation with one agent, which is a task that happens to be a conversation.
 *
 * Paperclip models both this and the board-room chat the same way, and the reason is the thread: a
 * conversation needs comments, read state, attachments, a run that answers and a sentence when nobody does.
 * A task already has all of that. A parallel message store would have to grow each of them and then keep
 * them in step with the task's versions of the same.
 *
 * Which is also why board chat has no code of its own: it is this, pointed at the company's CEO.
 */
export function createConversationService(deps: ConversationServiceDeps) {
  const { db } = deps;

  async function requireEnabled(): Promise<void> {
    const { experimental } = await deps.instance.settings();
    // 404 rather than 403: a surface that is turned off should not exist, not refuse.
    if (!experimental.enableAgentChat) throw new NotFoundError("Agent chat is not turned on for this instance");
  }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /**
   * An agent by slug or by id, because both appear in links people share.
   *
   * The id lookup is guarded by the shape: handing a uuid column the string `nobody` is a Postgres error and
   * therefore a 500 on a request whose only fault is naming an agent that does not exist. The same mistake
   * was in the company guard in W1 and is the same fix.
   */
  async function findAgentByRef(companyId: string, agentRef: string): Promise<typeof agents.$inferSelect> {
    const matches = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.slug, agentRef)));
    // A slug is unique per company, so more than one match means the data is wrong, not the request.
    if (matches.length > 1) throw new ConflictError("That agent reference is ambiguous", { agentRef });
    if (matches[0]) return matches[0];
    if (UUID.test(agentRef)) {
      const [byId] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentRef))).limit(1);
      if (byId) return byId;
    }
    throw new NotFoundError("Agent not found", { agentRef });
  }

  return {
    /** Every conversation this person has, newest first. Theirs only: a chat is not a company document. */
    async list(companyId: string, user: Pick<User, "id">): Promise<Task[]> {
      await requireEnabled();
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const rows = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), isNotNull(tasks.conversationAgentId), eq(tasks.conversationUserId, user.id)))
        .orderBy(desc(tasks.updatedAt));
      return rows.map(toTask);
    },

    /** The conversation with this agent, or null. A read never creates one. */
    async find(companyId: string, agentRef: string, user: Pick<User, "id">): Promise<Task | null> {
      await requireEnabled();
      const agent = await findAgentByRef(companyId, agentRef);
      const [row] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.conversationAgentId, agent.id), eq(tasks.conversationUserId, user.id)))
        .limit(1);
      return row ? toTask(row) : null;
    },

    /**
     * The conversation, opening it if there is not one yet.
     *
     * Idempotent by the unique index rather than by a check: two clicks arriving together would both pass a
     * read-then-create, and the person's history would be split across two threads with no way to tell which
     * is which. On a collision it reads the one that won.
     */
    async open(companyId: string, agentRef: string, user: Pick<User, "id">): Promise<Task> {
      const existing = await this.find(companyId, agentRef, user);
      if (existing) return existing;
      const agent = await findAgentByRef(companyId, agentRef);
      const created = await deps.tasks.create(
        companyId,
        {
          title: `Chat with ${agent.name}`,
          description: "",
          // `in_review` is the status Paperclip uses: the work is with a person, which is what a chat is.
          status: "in_review",
          priority: 0,
          assignee: { kind: "agent", id: agent.id },
          projectId: null,
          parentTaskId: null,
          goalId: null,
          dueDate: null,
        },
        { kind: "user", id: user.id },
      );
      try {
        await markConversation(db, created.id, agent.id, user.id);
      } catch {
        // Somebody else opened it between the read and this write. Theirs is the conversation; drop ours.
        await db.delete(tasks).where(eq(tasks.id, created.id));
        const theirs = await this.find(companyId, agentRef, user);
        if (!theirs) throw new ConflictError("That conversation could not be opened; try again");
        return theirs;
      }
      const reopened = await this.find(companyId, agentRef, user);
      if (!reopened) throw new Error("the conversation vanished after it was opened");
      return reopened;
    },

    /**
     * The board-room conversation: the same thing, with whoever runs the company.
     *
     * No code of its own, which is the point. A company that started with a Chief of Staff (P10a) talks to her; one
     * from before that talks to its CEO. The oldest active one of the preferred role, so the answer is stable.
     */
    async board(companyId: string, user: Pick<User, "id">): Promise<Task> {
      await requireEnabled();
      const candidates = await db
        .select()
        .from(agents)
        .where(and(eq(agents.companyId, companyId), inArray(agents.role, ["chief_of_staff", "ceo"]), eq(agents.status, "active")))
        .orderBy(agents.id);
      const head = candidates.find((agent) => agent.role === "chief_of_staff") ?? candidates.find((agent) => agent.role === "ceo");
      if (!head) throw new NotFoundError("This company has no Chief of Staff or CEO to talk to");
      return this.open(companyId, head.slug, user);
    },

    /** Whose move it is. Set to `answered` when the person writes, `waiting` when the agent does. */
    async setState(companyId: string, taskId: string, state: "waiting" | "answered"): Promise<void> {
      await db
        .update(tasks)
        .set({ conversationState: state })
        .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId), isNotNull(tasks.conversationAgentId)));
    },
  };
}

export type ConversationService = ReturnType<typeof createConversationService>;
