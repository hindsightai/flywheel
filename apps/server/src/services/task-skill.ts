import { authorizeMutation } from "../auth/run-authority";
import { and, eq } from "drizzle-orm";
import { agentSkills, skills, tasks, type Database, type Executor } from "@hindsightai/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { bySlugFor, readableBy, skillTeamOfAgent, skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { skillOfTask } from "../repos/function-of-task";
import { findTask, type TaskRow } from "../repos/tasks";
import type { SkillService } from "./skills";
import type { BoundAgent } from "./agent-api";

/** The tool `use_skill`: an agent sets the skill of its own task. */
export interface TaskSkillDeps {
  db: Database;
  log: Logger;
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
  skills: Pick<SkillService, "eligibleIds">;
}

const CLOSED = new Set(["done", "cancelled"]);

export function createTaskSkillService(deps: TaskSkillDeps) {
  const { db, log } = deps;

  /** The agent's own open task, or a refusal that says why not. */
  async function ownOpenTask(p: BoundAgent, taskId: string, what: string, executor: Executor = db): Promise<TaskRow> {
    const task = await findTask(executor, p.companyId, taskId);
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
      .select({ skill: skills })
      .from(agentSkills)
      .innerJoin(skills, eq(skills.id, agentSkills.skillId))
      .where(and(eq(agentSkills.agentId, p.agentId), eq(skills.companyId, p.companyId), eq(skills.enabled, true), readableBy(teamId)));
    // The skills that the agent holds, and the skills that every agent reads. On a slug, the team's skill wins.
    const every = await skillsOfEveryAgent(db, p.companyId, teamId, deps.skillCatalog, log);
    const candidates = [...bySlugFor([...rows.map(row => row.skill), ...every]).values()];
    const eligible = await deps.skills.eligibleIds(p.companyId, teamId, taskId, candidates);
    const held = candidates.filter(row => eligible.has(row.id)).sort((a, b) => a.slug.localeCompare(b.slug));
    const found = held.find((row) => row.slug === slug.trim());
    const skill = found ? { id: found.id, slug: found.slug } : null;
    if (!skill) {
      const list = held.length === 0 ? "You have no skill." : `Your skills: ${held.map((row) => row.slug).join(", ")}.`;
      throw new ValidationError(`You do not have the skill ${slug}. ${list}`, { field: "skill" });
    }
    return db.transaction(async tx => {
      await authorizeMutation(tx, p, { companyId: p.companyId, taskIds: [taskId] });
      await ownOpenTask(p, taskId, "Name a skill", tx);
      const has = await skillOfTask(tx, p.companyId, task.id);
      if (has && has.id !== skill.id) {
        const [current] = await tx.select({ slug: skills.slug }).from(skills).where(and(eq(skills.companyId, p.companyId), eq(skills.id, has.id))).limit(1);
        throw new ValidationError(`This task uses the skill ${current?.slug ?? "of its stage"}. A task keeps the skill it has.`, { field: "skill" });
      }
      if (!has) await tx.update(tasks).set({ skillId: skill.id }).where(and(eq(tasks.companyId, p.companyId), eq(tasks.id, task.id)));
      return { taskId: task.id, skill };
    });
  }

  return { useSkill };
}

export type TaskSkillService = ReturnType<typeof createTaskSkillService>;
