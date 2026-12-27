import { and, desc, eq, isNotNull } from "drizzle-orm";
import { agents, tasks, type Database, type Executor } from "@hindsightai/db";
import type { Task, User } from "@hindsightai/shared";
import { ConflictError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { authorizeMutation } from "../auth/run-authority";
import { retryOnLockConflict } from "../db/errors";
import { toTask } from "../repos/tasks";
import type { InstanceService } from "./instance";
import type { TaskService } from "./tasks";

export interface ConversationServiceDeps {
  db: Database;
  tasks: Pick<TaskService, "createConversationWithin">;
  instance: Pick<InstanceService, "settings">;
}

/**
 * A direct conversation with one agent, which is a task that happens to be a conversation.
 *
 * This and the board-room chat use the same model. The reason is the thread: a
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

  async function existing(tx: Executor, companyId: string, agentId: string, userId: string) {
    const [row] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.conversationAgentId, agentId), eq(tasks.conversationUserId, userId)))
      .limit(1);
    return row ? toTask(row) : null;
  }

  return {
    /** Every conversation this person has, newest first. Theirs only: a chat is not a company document. */
    async list(companyId: string, user: Pick<User, "id">): Promise<Task[]> {
      await requireEnabled();
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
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
      return existing(db, companyId, agent.id, user.id);
    },

    async open(companyId: string, agentRef: string, user: Pick<User, "id">): Promise<Task> {
      await requireEnabled();
      const agent = await findAgentByRef(companyId, agentRef);
      return retryOnLockConflict(() => db.transaction(async tx => {
        await authorizeMutation(tx, { kind: "user", id: user.id }, { companyId, lockCompany: true });
        return await existing(tx, companyId, agent.id, user.id) ??
          deps.tasks.createConversationWithin(tx, companyId, user.id, agent.id, `Chat with ${agent.name}`, { kind: "chat" });
      }));
    },

    /**
     * The board-room conversation: the same thing, with whoever runs the company.
     *
     * No code of its own, which is the point. The oldest active CEO, so the answer is stable.
     */
    async board(companyId: string, user: Pick<User, "id">): Promise<Task> {
      await requireEnabled();
      const candidates = await db
        .select()
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.role, "ceo"), eq(agents.status, "active")))
        .orderBy(agents.id);
      const head = candidates[0];
      if (!head) throw new NotFoundError("This organization has no CEO to talk to");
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
