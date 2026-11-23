import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { lessonSets, lessons, teamInstructions, toolInvocations, toolLessons, type Executor } from "@hindsight-os/db";
import type { ReachedConnection } from "@hindsight-os/shared";
import type { LibraryListItem, ToolLessonsOfTool } from "../runtime/memory-sections";
import { LIBRARY_LIST_SIZE, TOOL_LESSONS_PER_TOOL } from "../runtime/memory-sections";
import type { LibraryService } from "./library";

/**
 * Plan Task F3: what a run reads from memory with no recall. Each read is one or two queries, and each caps its rows,
 * so a large organization does not slow the start of a run.
 */

/** The most rows one read takes. The prompt caps each section in characters too. */
const OWN_LESSONS_ROWS = 50;
const TEAM_INSTRUCTIONS_ROWS = 100;
const TOOL_LESSON_ROWS = 300;
/** Spec §8.3: the common error of a tool counts the calls of the last 30 days. */
export const TOOL_ERROR_DAYS = 30;

/** The agent's own active lessons. The most repeated first, then the order of the set. The board reads the ids too. */
export async function ownLessonsOf(exec: Executor, companyId: string, agentId: string): Promise<string[]>;
export async function ownLessonsOf(exec: Executor, companyId: string, agentId: string, opts: { withIds: true }): Promise<Array<{ id: string; text: string }>>;
export async function ownLessonsOf(exec: Executor, companyId: string, agentId: string, opts?: { withIds: true }): Promise<string[] | Array<{ id: string; text: string }>> {
  const rows = await exec
    .select({ id: lessons.id, text: lessons.text })
    .from(lessons)
    .innerJoin(lessonSets, eq(lessonSets.id, lessons.setId))
    .where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.agentId, agentId), eq(lessonSets.status, "active")))
    .orderBy(desc(lessons.timesRepeated), asc(lessons.position), asc(lessons.createdAt))
    .limit(OWN_LESSONS_ROWS);
  return opts?.withIds ? rows : rows.map((row) => row.text);
}

/** The active lines of a team's instructions, newest first. The settings read the ids too, to mark each line a run reads. */
export async function teamInstructionsOf(exec: Executor, companyId: string, teamId: string): Promise<string[]>;
export async function teamInstructionsOf(exec: Executor, companyId: string, teamId: string, opts: { withIds: true }): Promise<Array<{ id: string; text: string }>>;
export async function teamInstructionsOf(exec: Executor, companyId: string, teamId: string, opts?: { withIds: true }): Promise<string[] | Array<{ id: string; text: string }>> {
  const rows = await exec
    .select({ id: teamInstructions.id, text: teamInstructions.text })
    .from(teamInstructions)
    .where(and(eq(teamInstructions.companyId, companyId), eq(teamInstructions.teamId, teamId), eq(teamInstructions.status, "active")))
    .orderBy(desc(teamInstructions.createdAt), desc(teamInstructions.id))
    .limit(TEAM_INSTRUCTIONS_ROWS);
  return opts?.withIds ? rows : rows.map((row) => row.text);
}

/**
 * Spec §8.3: the tool lessons and the most common error code of each tool on the connections the agent reaches. A
 * lesson with no connection counts when its tool name is a tool the agent reaches. Each tool keeps its three most
 * written lessons. The tools with the most written lessons and the most errors come first.
 */
export async function toolLessonsFor(exec: Executor, companyId: string, connections: readonly ReachedConnection[], now: Date = new Date()): Promise<ToolLessonsOfTool[]> {
  const ids = [...new Set(connections.map((c) => c.connectionId))];
  if (ids.length === 0) return [];
  const names = [...new Set(connections.flatMap((c) => c.tools.flatMap((tool) => [tool.identity, tool.name])))];
  const lessonRows = await exec
    .select({ tool: toolLessons.toolName, mistake: toolLessons.mistake, fix: toolLessons.fix, timesWritten: toolLessons.timesWritten })
    .from(toolLessons)
    .where(and(eq(toolLessons.companyId, companyId), or(inArray(toolLessons.connectionId, ids), names.length > 0 ? and(isNull(toolLessons.connectionId), inArray(toolLessons.toolName, names)) : sql`false`)))
    .orderBy(desc(toolLessons.timesWritten), desc(toolLessons.updatedAt), asc(toolLessons.id))
    .limit(TOOL_LESSON_ROWS);
  const since = new Date(now.getTime() - TOOL_ERROR_DAYS * 24 * 60 * 60 * 1000);
  const times = sql<number>`count(*)::int`;
  const errorRows = await exec
    .select({ tool: toolInvocations.toolName, code: toolInvocations.errorCode, times })
    .from(toolInvocations)
    .where(and(eq(toolInvocations.companyId, companyId), inArray(toolInvocations.connectionId, ids), isNotNull(toolInvocations.errorCode), gte(toolInvocations.createdAt, since)))
    .groupBy(toolInvocations.toolName, toolInvocations.errorCode)
    .orderBy(desc(times), asc(toolInvocations.toolName), asc(toolInvocations.errorCode));
  const byTool = new Map<string, { tool: string; lessons: Array<{ mistake: string; fix: string; timesWritten: number }>; commonError: { code: string; times: number } | null }>();
  const of = (tool: string) => {
    let entry = byTool.get(tool);
    if (!entry) byTool.set(tool, (entry = { tool, lessons: [], commonError: null }));
    return entry;
  };
  for (const row of lessonRows) {
    const entry = of(row.tool);
    if (entry.lessons.length < TOOL_LESSONS_PER_TOOL) entry.lessons.push({ mistake: row.mistake, fix: row.fix, timesWritten: row.timesWritten });
  }
  for (const row of errorRows) {
    const entry = of(row.tool);
    if (!entry.commonError && row.code) entry.commonError = { code: row.code, times: row.times };
  }
  const weight = (entry: ToolLessonsOfTool) => entry.lessons.reduce((sum, lesson) => sum + lesson.timesWritten, 0) + (entry.commonError?.times ?? 0);
  return [...byTool.values()].sort((a, b) => weight(b) - weight(a) || a.tool.localeCompare(b.tool));
}

/**
 * Spec §8.4: a task on a skill with `reads: library` lists five related documents, from one search by its title.
 * Plan Part W1: the search reads the library of the whole organization, and each item names the team of its document.
 */
export async function libraryListFor(library: Pick<LibraryService, "search" | "readsLibrary">, companyId: string, task: { title: string; skillId: string | null }): Promise<LibraryListItem[]> {
  if (!task.skillId || !(await library.readsLibrary(companyId, task.skillId))) return [];
  const found = await library.search(companyId, task.title, LIBRARY_LIST_SIZE, { anyWords: true });
  return found.map((row) => ({ title: row.title, kind: row.kind, createdAt: row.createdAt, team: row.teamSlug }));
}
