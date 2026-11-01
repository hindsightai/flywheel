import { and, desc, eq, sql } from "drizzle-orm";
import { agentTaskSessions, runs, type Executor } from "@hindsight-os/db";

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

/**
 * Run six, fault 5: the hash of the charter a session last received. Each run records the hash of the system prompt
 * it was built with, and a run that resumed sent it again when it changed. Null when no run of the session says.
 */
export async function lastSystemPromptHashOf(db: Executor, agentId: string, sessionId: string): Promise<string | null> {
  const [row] = await db
    .select({ hash: sql<string | null>`${runs.result}->>'systemPromptHash'` })
    .from(runs)
    .where(and(eq(runs.agentId, agentId), eq(runs.sessionId, sessionId), sql`${runs.result} ? 'systemPromptHash'`))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  return row?.hash ?? null;
}
