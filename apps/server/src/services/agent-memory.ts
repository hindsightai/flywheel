import { and, eq, inArray } from "drizzle-orm";
import { agentSkills, libraryDocuments, skills, tasks, teams, type Database } from "@hindsight-os/db";
import type { LibraryKind } from "@hindsight-os/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { bySlugFor, readableBy, skillTeamOfAgent, skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { skillOfTask } from "../repos/function-of-task";
import { findTask, type TaskRow } from "../repos/tasks";
import type { BoundAgent } from "./agent-api";
import type { LibraryService } from "./library";

/**
 * Two tools of the agent. `use_skill` sets the skill of a task. `search_library` reads the organization's library,
 * all teams or the teams it gives.
 */

/** The most documents one `search_library` call gives. */
export const SEARCH_LIBRARY_MAX = 10;
export const SEARCH_LIBRARY_DEFAULT = 5;
/** The longest text of one document that `search_library` gives. A longer text is cut and says so. */
export const LIBRARY_TEXT_MAX = 4_000;

export interface AgentMemoryDeps {
  db: Database;
  log: Logger;
  library: Pick<LibraryService, "search">;
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
}

const CLOSED = new Set(["done", "cancelled"]);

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

  return { useSkill, searchLibrary };
}

export type AgentMemoryService = ReturnType<typeof createAgentMemoryService>;
