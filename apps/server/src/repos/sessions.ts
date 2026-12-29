import { and, desc, eq, sql } from "drizzle-orm";
import { agentTaskSessions, runs, type Executor } from "@hindsightai/db";

export type SessionRow = typeof agentTaskSessions.$inferSelect;

/** The harness session kept per (agent, task), so the next run on the task can resume the conversation. */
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

/** What the last run of a session left in it. */
export interface SessionRecord {
  execution: unknown;
  skillDigest: string | null;
  /** The hash of the charter the session last received (run six, fault 5). */
  systemPromptHash: string | null;
  /** The fingerprints of the skills, documents and comments the session holds. Null when no run said. */
  held: string[] | null;
  /** The input tokens of the session's last API call. Null when the harness does not report it. */
  contextTokens: number | null;
}

/**
 * The record of the newest run of a session. Each run records the hash of the system prompt it was built with, what
 * its prompt left in the session, and the size of the session at its end. Null when no run of the session says.
 */
export async function lastSessionRecordOf(db: Executor, session: SessionRow): Promise<SessionRecord | null> {
  const [row] = await db
    .select({ result: runs.result })
    .from(runs)
    .where(and(eq(runs.agentId, session.agentId), eq(runs.taskId, session.taskId), eq(runs.sessionId, session.sessionId), sql`${runs.result} ? 'systemPromptHash'`))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  if (!row) return null;
  const result = (row.result ?? {}) as Record<string, unknown>;
  const held = Array.isArray(result.promptHeld) ? result.promptHeld.filter((id): id is string => typeof id === "string") : null;
  return {
    execution: result.execution,
    skillDigest: typeof result.skillDigest === "string" ? result.skillDigest : null,
    systemPromptHash: typeof result.systemPromptHash === "string" ? result.systemPromptHash : null,
    held,
    contextTokens: typeof result.contextTokens === "number" ? result.contextTokens : null,
  };
}
