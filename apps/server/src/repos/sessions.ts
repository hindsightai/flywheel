import { and, eq, sql } from "drizzle-orm";
import { agentTaskSessions, type Executor } from "@hindsight-os/db";

export type SessionRow = typeof agentTaskSessions.$inferSelect;

/** The harness session kept per (agent, task), so the next run on the task can resume the conversation (Paperclip sessionParams). */
export async function findSession(db: Executor, agentId: string, taskId: string): Promise<SessionRow | null> {
  const [row] = await db.select().from(agentTaskSessions).where(and(eq(agentTaskSessions.agentId, agentId), eq(agentTaskSessions.taskId, taskId))).limit(1);
  return row ?? null;
}

export async function upsertSession(db: Executor, input: { agentId: string; taskId: string; companyId: string; harness: string; sessionId: string; cwd: string | null }): Promise<void> {
  await db
    .insert(agentTaskSessions)
    .values({ ...input, updatedAt: sql`now()` })
    .onConflictDoUpdate({ target: [agentTaskSessions.agentId, agentTaskSessions.taskId], set: { harness: input.harness, sessionId: input.sessionId, cwd: input.cwd, updatedAt: sql`now()` } });
}

export async function deleteSession(db: Executor, agentId: string, taskId: string): Promise<void> {
  await db.delete(agentTaskSessions).where(and(eq(agentTaskSessions.agentId, agentId), eq(agentTaskSessions.taskId, taskId)));
}
