import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { agentSkills, libraryDocuments, lessonInputs, newId, skills, tasks, teams, toolInvocations, toolLessons, type Database, type Executor } from "@hindsight-os/db";
import type { LibraryKind } from "@hindsight-os/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { bySlugFor, readableBy, skillTeamOfAgent, skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { skillOfTask, skillOfTaskColumn, teamOfTaskRow } from "../repos/function-of-task";
import { findTask, type TaskRow } from "../repos/tasks";
import type { BoundAgent } from "./agent-api";
import type { DecideService } from "./decide";
import { lessonInputTags } from "./lesson-tags";
import type { LessonTarget } from "./lessons";
import type { LibraryService } from "./library";
import type { MemoryService } from "./memory";
import type { LessonInputSeam } from "./skill-loop";

/**
 * Plan Task F1: three tools of the agent. `use_skill` names the skill of a task. `record_reflection` records the items
 * of a reflection task (spec §6.3). `search_library` reads the organization's library (spec §8.4,
 * plan Part W1), all teams or the teams it names.
 */

/** Spec §6.3: a reflection writes at most three items. */
export const REFLECTION_ITEMS_MAX = 3;
/** The most documents one `search_library` call gives. */
export const SEARCH_LIBRARY_MAX = 10;
export const SEARCH_LIBRARY_DEFAULT = 5;
/** The longest text of one document that `search_library` gives. A longer text is cut and says so. */
export const LIBRARY_TEXT_MAX = 4_000;

/** One item of a reflection: a tool lesson, or an input for the skill. */
export type ReflectionItem = { tool: string; mistake: string; fix: string } | { text: string };

export const D4_TOOL_INSTRUCTIONS =
  "The state gives the lessons in use for one tool, and one new lesson for that tool. Choose the lesson in use that the new lesson says again, in the same or in other words. Choose none when the new lesson says a thing that no lesson in use says.";

export interface AgentMemoryDeps {
  db: Database;
  log: Logger;
  decide: Pick<DecideService, "decide" | "canDecide">;
  library: Pick<LibraryService, "search">;
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
  memory?: Pick<MemoryService, "retainTaskEvent"> | undefined;
  lessonInputs?: LessonInputSeam | undefined;
}

const CLOSED = new Set(["done", "cancelled"]);
const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Two lessons with the same words, apart from case and spaces, say the same thing. */
const sameWords = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

export function createAgentMemoryService(deps: AgentMemoryDeps) {
  const { db, log } = deps;

  /** The agent's own open task, or a refusal that says why not. */
  async function ownOpenTask(p: BoundAgent, taskId: string, what: string): Promise<TaskRow> {
    const task = await findTask(db, p.companyId, taskId);
    if (!task) throw new NotFoundError("Task not found", { taskId });
    if (task.assigneeKind !== "agent" || task.assigneeId !== p.agentId) throw new ForbiddenError(`${what} on your own task only.`, { code: "forbidden", taskId });
    if (CLOSED.has(task.status)) throw new ConflictError(`The task is ${task.status}.`, { taskId, status: task.status });
    return task;
  }

  /**
   * Spec §6.7: the agent names the skill it uses on a task. The skill must be one the agent has and reads: a skill of
   * its team or of the organization. On a slug, the team's skill wins, as in the prompt.
   */
  async function useSkill(p: BoundAgent, taskId: string, slug: string): Promise<{ taskId: string; skill: { id: string; slug: string } }> {
    const task = await ownOpenTask(p, taskId, "Name a skill");
    const teamId = await skillTeamOfAgent(db, p.companyId, p.agentId);
    const rows = await db
      .select({ id: skills.id, slug: skills.slug, teamId: skills.teamId })
      .from(agentSkills)
      .innerJoin(skills, eq(skills.id, agentSkills.skillId))
      .where(and(eq(agentSkills.agentId, p.agentId), eq(skills.companyId, p.companyId), eq(skills.enabled, true), readableBy(teamId)));
    // The skills that the agent holds, and the skills that every agent reads. On a slug, the team's skill wins.
    const every = await skillsOfEveryAgent(db, p.companyId, teamId, deps.skillCatalog, log);
    const held = [...bySlugFor([...rows, ...every]).values()].sort((a, b) => a.slug.localeCompare(b.slug));
    const found = held.find((row) => row.slug === slug.trim());
    const skill = found ? { id: found.id, slug: found.slug } : null;
    if (!skill) {
      const list = held.length === 0 ? "You have no skill." : `Your skills: ${held.map((row) => row.slug).join(", ")}.`;
      throw new ValidationError(`You do not have the skill ${slug}. ${list}`, { field: "skill" });
    }
    const has = await skillOfTask(db, p.companyId, task.id);
    if (has && has.id !== skill.id) {
      const [current] = await db.select({ slug: skills.slug }).from(skills).where(and(eq(skills.companyId, p.companyId), eq(skills.id, has.id))).limit(1);
      throw new ValidationError(`This task uses the skill ${current?.slug ?? "of its stage"}. A task keeps the skill it has.`, { field: "skill" });
    }
    if (!has) await db.update(tasks).set({ skillId: skill.id }).where(and(eq(tasks.companyId, p.companyId), eq(tasks.id, task.id)));
    return { taskId: task.id, skill };
  }

  /** The tasks of the agent on the work product a reflection looks back on. */
  async function tasksOnWork(companyId: string, workProductId: string, agentId: string) {
    return db
      .select({ id: tasks.id, skillId: skillOfTaskColumn })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId)))
      .orderBy(desc(tasks.createdAt), desc(tasks.id));
  }

  /** The connection of a tool: the agent's newest call of it on the work, else the organization's newest call of it. */
  async function connectionOf(companyId: string, agentId: string, taskIds: readonly string[], tool: string): Promise<string | null> {
    const newest = (exec: Executor, where: ReturnType<typeof and>) => exec.select({ connectionId: toolInvocations.connectionId }).from(toolInvocations).where(where).orderBy(desc(toolInvocations.createdAt)).limit(1);
    const own = taskIds.length === 0 ? [] : await newest(db, and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.agentId, agentId), eq(toolInvocations.toolName, tool), inArray(toolInvocations.taskId, [...taskIds])));
    if (own[0]) return own[0].connectionId;
    const any = await newest(db, and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.toolName, tool)));
    return any[0]?.connectionId ?? null;
  }

  /**
   * D4 for a tool lesson: the lesson in use that the new one says again, or null. The same words are a repeat with no
   * model. Else a backend chooses, when one can decide D4. An unsure or unreachable backend gives null.
   */
  async function restatedLesson(companyId: string, item: { tool: string; mistake: string; fix: string }, connectionId: string | null, subjectRef: string): Promise<string | null> {
    const inUse = await db
      .select({ id: toolLessons.id, mistake: toolLessons.mistake, fix: toolLessons.fix })
      .from(toolLessons)
      .where(and(eq(toolLessons.companyId, companyId), eq(toolLessons.toolName, item.tool), connectionId ? eq(toolLessons.connectionId, connectionId) : isNull(toolLessons.connectionId)))
      .orderBy(desc(toolLessons.timesWritten), desc(toolLessons.updatedAt));
    if (inUse.length === 0) return null;
    const same = inUse.find((row) => sameWords(row.mistake, item.mistake) && sameWords(row.fix, item.fix));
    if (same) return same.id;
    if (!deps.decide.canDecide("d4")) return null;
    const state = [`The tool: ${item.tool}`, "", "The lessons in use:", ...inUse.map((row) => `- ${row.id}: the mistake: ${row.mistake} The fix: ${row.fix}`), "", `The new lesson: the mistake: ${item.mistake} The fix: ${item.fix}`].join("\n");
    const result = await deps.decide.decide({ companyId, decision: "d4", state, instructions: D4_TOOL_INSTRUCTIONS, options: [...inUse.map((row) => row.id), "none"], subjectRef });
    return result.outcome === "decided" && result.answer && result.answer !== "none" ? result.answer : null;
  }

  /**
   * Spec §6.3: the agent records the items of its reflection, from the reflection task only. A tool lesson goes to
   * `tool_lessons`. A repeat of a lesson in use adds one to its count. A skill input goes to `lesson_inputs` with the
   * authority `self`, for the skill the agent used on the work, else for the agent. A task records its items once.
   */
  async function recordReflection(p: BoundAgent, taskId: string, items: readonly ReflectionItem[]) {
    const task = await findTask(db, p.companyId, taskId);
    if (!task) throw new NotFoundError("Task not found", { taskId });
    if (task.openedWith !== "reflection" || !task.reflectsOnWorkProductId) {
      throw new ForbiddenError("record_reflection records the items of a reflection task. This task is no reflection task.", { code: "forbidden", taskId });
    }
    await ownOpenTask(p, taskId, "Record a reflection");
    if (task.reflectionRecordedAt) throw new ConflictError("The items of this reflection are recorded. Close the task with update_task.", { taskId });
    if (items.length === 0 || items.length > REFLECTION_ITEMS_MAX) throw new ValidationError(`Give one to ${REFLECTION_ITEMS_MAX} items.`, { field: "items" });
    const workProductId = task.reflectsOnWorkProductId;
    const agent = await findAgent(db, p.companyId, p.agentId);
    const teamId = await teamOfTaskRow(db, p.companyId, task, agent);
    const onWork = await tasksOnWork(p.companyId, workProductId, p.agentId);
    const skillId = onWork.find((row) => row.skillId)?.skillId ?? null;
    const target: LessonTarget = skillId ? { skillId } : { agentId: p.agentId };
    const taskIds = onWork.map((row) => row.id);

    // The model call is made before the transaction, so no lock waits on it.
    const tools: Array<{ index: number; item: { tool: string; mistake: string; fix: string }; connectionId: string | null; restates: string | null }> = [];
    const texts: Array<{ index: number; text: string }> = [];
    for (const [index, item] of items.entries()) {
      if ("tool" in item) {
        const tool = { tool: item.tool.trim(), mistake: item.mistake.trim(), fix: item.fix.trim() };
        const connectionId = await connectionOf(p.companyId, p.agentId, taskIds, tool.tool);
        tools.push({ index, item: tool, connectionId, restates: await restatedLesson(p.companyId, tool, connectionId, `reflection:${task.id}:${index}`) });
      } else texts.push({ index, text: item.text.trim() });
    }
    if (texts.length > 0 && !teamId) throw new ConflictError("This task has no team, so a skill input has no team to go to. Record only tool lessons.", { taskId });

    const written = await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from ${tasks} where ${tasks.companyId} = ${p.companyId} and ${tasks.id} = ${task.id} for update`);
      const [again] = await tx.select({ at: tasks.reflectionRecordedAt }).from(tasks).where(eq(tasks.id, task.id)).limit(1);
      if (again?.at) throw new ConflictError("The items of this reflection are recorded. Close the task with update_task.", { taskId });
      const toolRows: Array<{ id: string; tool: string; timesWritten: number; restated: boolean }> = [];
      for (const { item, connectionId, restates } of tools) {
        if (restates) {
          const [row] = await tx
            .update(toolLessons)
            .set({ timesWritten: sql`${toolLessons.timesWritten} + 1`, updatedAt: new Date() })
            .where(and(eq(toolLessons.companyId, p.companyId), eq(toolLessons.id, restates)))
            .returning({ id: toolLessons.id, timesWritten: toolLessons.timesWritten });
          if (row) {
            toolRows.push({ id: row.id, tool: item.tool, timesWritten: row.timesWritten, restated: true });
            continue;
          }
        }
        const id = newId();
        await tx.insert(toolLessons).values({ id, companyId: p.companyId, toolName: item.tool, connectionId, mistake: item.mistake, fix: item.fix });
        toolRows.push({ id, tool: item.tool, timesWritten: 1, restated: false });
      }
      const inputRows: Array<{ id: string; documentId: string; text: string }> = [];
      for (const { index, text } of texts) {
        const id = newId();
        const documentId = `reflection:${task.id}:${index}`;
        await tx.insert(lessonInputs).values({ id, companyId: p.companyId, teamId: teamId!, skillId: skillId, agentId: skillId ? null : p.agentId, kind: "reflection", authority: "self", sourceRef: documentId, memoryDocumentId: documentId, text });
        inputRows.push({ id, documentId, text });
      }
      await tx.update(tasks).set({ reflectionRecordedAt: new Date() }).where(eq(tasks.id, task.id));
      return { toolRows, inputRows };
    });

    // After the commit: the skill loop counts the inputs, and the team's bank keeps them. A failure is logged.
    if (written.inputRows.length > 0) {
      deps.lessonInputs?.added(p.companyId, target);
      const memory = deps.memory;
      if (memory && teamId) {
        const tags = lessonInputTags({ teamId, targets: [target], authority: "self", workProductId });
        for (const row of written.inputRows) {
          void memory
            .retainTaskEvent({ companyId: p.companyId, taskId: task.id, agentId: p.agentId, documentId: row.documentId, kind: "reflection", content: row.text, context: `a reflection of ${agent?.name ?? "an agent"} on its own work`, speaker: { kind: "agent", name: agent?.name ?? "An agent" }, tags })
            .catch((err: unknown) => log.warn("a reflection was not retained", { companyId: p.companyId, taskId: task.id, error: errorOf(err) }));
        }
      }
    }
    return {
      taskId: task.id,
      toolLessons: written.toolRows,
      skillInputs: written.inputRows.map((row) => ({ id: row.id, skillId, agentId: skillId ? null : p.agentId })),
    };
  }

  /**
   * The ids of the teams with these slugs. A slug that no team of the organization has gives 400, and the error names
   * the slugs of the organization's teams.
   */
  async function teamIdsOf(companyId: string, slugs: readonly string[]): Promise<string[]> {
    const wanted = [...new Set(slugs)];
    const rows = await db.select({ id: teams.id, slug: teams.slug }).from(teams).where(and(eq(teams.companyId, companyId), inArray(teams.slug, wanted)));
    const unknown = wanted.filter((slug) => !rows.some((row) => row.slug === slug));
    if (unknown.length > 0) {
      const all = await db.select({ slug: teams.slug }).from(teams).where(eq(teams.companyId, companyId)).orderBy(teams.slug);
      throw new ValidationError(`The organization has no team ${unknown.join(", ")}. Its teams are: ${all.map((row) => row.slug).join(", ") || "none"}.`, { field: "teams" });
    }
    return rows.map((row) => row.id);
  }

  /**
   * Spec §8.4 and plan Part W1: `search_library`. The best matches of the organization's library, with their team and
   * their text, cut at `LIBRARY_TEXT_MAX`. `teams` names teams by slug and keeps the documents of those teams only.
   */
  async function searchLibrary(p: BoundAgent, query: string, limit = SEARCH_LIBRARY_DEFAULT, teamSlugs: readonly string[] = []) {
    const teamIds = teamSlugs.length > 0 ? await teamIdsOf(p.companyId, teamSlugs) : undefined;
    const matches = await deps.library.search(p.companyId, query, Math.min(Math.max(limit, 1), SEARCH_LIBRARY_MAX), { anyWords: true, ...(teamIds ? { teamIds } : {}) });
    const bodies = matches.length === 0 ? [] : await db.select({ id: libraryDocuments.id, body: libraryDocuments.body }).from(libraryDocuments).where(inArray(libraryDocuments.id, matches.map((row) => row.id)));
    const bodyOf = new Map(bodies.map((row) => [row.id, row.body]));
    return {
      items: matches.map((row) => {
        const body = bodyOf.get(row.id) ?? "";
        const cut = body.length > LIBRARY_TEXT_MAX;
        return { id: row.id, kind: row.kind as LibraryKind, title: row.title, team: { slug: row.teamSlug, name: row.teamName }, createdAt: row.createdAt, text: cut ? body.slice(0, LIBRARY_TEXT_MAX) : body, cut };
      }),
    };
  }

  return { useSkill, recordReflection, searchLibrary };
}

export type AgentMemoryService = ReturnType<typeof createAgentMemoryService>;
