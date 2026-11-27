import { and, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { agentSkills, agents, businessFunctions, newId, pipelineStages, pipelines, ruleTasks, skillAmendments, skillFiles, skills, tasks, type Database, type Executor } from "@hindsight-os/db";
import { PLAN_DOCUMENT, SYSTEM_ACTOR, type Actor, type Task, type TaskCreateArgs } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany, type CompanyRow } from "../repos/companies";
import * as documentRepo from "../repos/documents";
import { leadOfFunction } from "../repos/function-of-task";
import { findCurrentOfKey, type RuleRow } from "../repos/rules";
import { skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { updateTask } from "../repos/tasks";
import type { OrganizationBank, OrganizationBanks } from "../slots/banks";
import type { MemoryService } from "./memory";
import { createAmendmentWithin, functionsOfAgents, markWithin, occurrences, scopesOverlap } from "./skill-amendments";
import { REFLECT_MAX_TOKENS } from "./distill";
import { createTeamBanks } from "./team-banks";

/**
 * Plan Part D, Task D2: a new rule amends the skill lines that conflict with it.
 *
 * The sweep runs after the rule commits, never inside the rule's transaction, because each reflect can take seconds.
 * A failed reflect is logged and left. The rule still stands, its directive tells every agent to follow it, and the
 * next edit of the rule sweeps again. After an edit, the old amendments of a skill stay live until the new reflect on
 * that skill answers. Then one transaction marks them `stale` and makes the new ones.
 */

/** The title of the task that asks the lead to change the plan. */
export const CHANGE_THE_PLAN = "Change the plan: it conflicts with the person's rule";

export const SWEEP_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["conflicts"],
  properties: {
    conflicts: {
      type: "array",
      items: { type: "object", required: ["quote", "replacement"], properties: { quote: { type: "string" }, replacement: { type: "string" } } },
    },
  },
};

/** One line that conflicts with the rule, and the line that follows the rule. */
export interface Conflict {
  quote: string;
  replacement: string;
}

/** All the context goes in the query, because Hindsight deprecated the `context` field. */
export function sweepQuery(ruleText: string, kind: "skill" | "plan", body: string): string {
  return [
    `The person's rule: "${ruleText}".`,
    `Find each line in the ${kind} below that tells a worker to do the opposite, or sets a limit the rule forbids. Quote the line exactly.`,
    "Write a replacement line that follows the rule and keeps the rest of the line's meaning.",
    "When no line conflicts with the rule, give an empty list.",
    `The ${kind}:`,
    body,
  ].join("\n");
}

/** Reads the structured answer. Throws when it has no list of conflicts. An item with no text is left out. */
export function readConflicts(structured: unknown): Conflict[] {
  const list = structured && typeof structured === "object" ? (structured as { conflicts?: unknown }).conflicts : undefined;
  if (!Array.isArray(list)) throw new Error("The sweep gave no list of conflicts.");
  return list.flatMap((item) => {
    const { quote, replacement } = (item ?? {}) as { quote?: unknown; replacement?: unknown };
    return typeof quote === "string" && typeof replacement === "string" && quote.length > 0 ? [{ quote, replacement }] : [];
  });
}

/** The conflicts whose quote occurs exactly once in the body, each quote once. */
export function keepOnce(body: string, list: readonly Conflict[]): Conflict[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    if (seen.has(item.quote) || occurrences(body, item.quote) !== 1) return false;
    seen.add(item.quote);
    return true;
  });
}

/** The span of a part that occurs exactly once in the body. Null when it occurs zero times or more than once. */
function spanOf(body: string, part: string): { start: number; end: number } | null {
  if (occurrences(body, part) !== 1) return null;
  const start = body.indexOf(part);
  return { start, end: start + part.length };
}
const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

/** The resolution of a plan task that an edit of the rule closes, because no line of the plan conflicts now. */
export const PLAN_FITS_NOW = "The person changed the rule. No line of the plan conflicts with it now.";

/** A plan task is not started while it is in the backlog or to do. Only then may an edit change it or cancel it. */
const NOT_STARTED = ["backlog", "todo"];

/** The comment an edit writes on a plan task that the lead started. */
export function planTaskEditComment(ruleText: string, stillConflicts: boolean): string {
  return [`The person changed the rule. The rule now says: "${ruleText}"`, stillConflicts ? "The plan still conflicts with it." : "No line of the plan conflicts with it now."].join("\n\n");
}

/** What the task to change the plan says. */
export function planTaskDescription(ruleText: string, plans: ReadonlyArray<{ name: string; lines: readonly Conflict[] }>): string {
  return [
    `The person gave a rule. Some lines of the plan of ${plans.map((plan) => plan.name).join(" and of ")} conflict with it. Only you write the plan.`,
    `The rule: ${ruleText}`,
    "Change each line below with write_plan. Give the rule as the reason.",
    ...plans.flatMap((plan) => plan.lines.map((line) => [`The plan of ${plan.name}. The line: ${line.quote}`, `A line that follows the rule: ${line.replacement}`].join("\n"))),
  ].join("\n\n");
}

export interface RuleSweepDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  tasks: {
    createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { createdBy?: Actor }): Promise<Task>;
    cancelWithin(tx: Executor, companyId: string, taskId: string, by: Actor, resolution?: string | null): Promise<boolean>;
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: { body: string }, actor: RequestActor | null): Promise<unknown>;
  };
  memory: Pick<MemoryService, "refreshModelsOfFunction">;
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
}

/** What one sweep did. `failed` counts the reflects that gave no answer. */
export interface SweepResult {
  amendments: number;
  planTasks: number;
  failed: number;
}

type FunctionRow = typeof businessFunctions.$inferSelect;
type AmendmentRow = typeof skillAmendments.$inferSelect;

/** One sweep of one rule. An edit marks the rule's old amendments `stale` where the new reflect answers. */
interface Pass {
  company: CompanyRow;
  key: string;
  rule: RuleRow;
  edit: boolean;
  swept: Set<string>;
  changed: Set<string>;
  result: SweepResult;
}

export function createRuleSweep(deps: RuleSweepDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** The conflicts that reflect finds in one text. Null when the reflect fails or its answer cannot be read. */
  async function conflictsIn(target: OrganizationBank, rule: RuleRow, kind: "skill" | "plan", body: string, at: Record<string, unknown>): Promise<Conflict[] | null> {
    try {
      const result = await target.hindsight.reflect(target.bankId, { query: sweepQuery(rule.text, kind, body), responseSchema: SWEEP_SCHEMA, budget: "low", maxTokens: REFLECT_MAX_TOKENS });
      return keepOnce(body, readConflicts(result.structured));
    } catch (err) {
      log.warn(`the ${kind} was not checked against a person rule`, { ...at, error: errorOf(err) });
      return null;
    }
  }

  /** The saved SKILL.md of the skill's current version. Null when it has none. */
  async function savedBody(exec: Executor, skillId: string): Promise<string | null> {
    const [row] = await exec
      .select({ body: skillFiles.body })
      .from(skills)
      .innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md")))
      .where(eq(skills.id, skillId))
      .limit(1);
    return row?.body ?? null;
  }

  /**
   * The enabled skills that the work of the function reads, in the rule's role when the rule has one. An agent that
   * works for the function holds some. A stage of the function gives others to each run of its tasks, and no agent
   * holds those. Every agent reads the rest: the built-in skills and the organization skills that always print. The scope is the one an agent's read uses. A skill of another team is left out.
   */
  async function skillsInScope(companyId: string, fn: FunctionRow, roleKey: string | null): Promise<string[]> {
    const readable = and(eq(skills.companyId, companyId), eq(skills.enabled, true), or(eq(skills.teamId, fn.teamId), isNull(skills.teamId)));
    const where = [eq(agents.companyId, companyId), ne(agents.status, "retired")];
    if (roleKey) where.push(eq(agents.solutionRoleKey, roleKey));
    const candidates = await db.select({ id: agents.id }).from(agents).where(and(...where));
    const scopes = await functionsOfAgents(db, companyId, candidates.map((row) => row.id));
    const agentIds = candidates.map((row) => row.id).filter((id) => scopes.get(id)?.has(fn.id));
    const held = agentIds.length === 0 ? [] : await db.selectDistinct({ id: skills.id }).from(agentSkills).innerJoin(skills, eq(skills.id, agentSkills.skillId)).where(and(inArray(agentSkills.agentId, agentIds), readable));
    // A rule for a role reaches the stages that an agent of that role owns.
    const ofStages = await db
      .selectDistinct({ id: skills.id })
      .from(pipelineStages)
      .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
      .innerJoin(skills, eq(skills.id, pipelineStages.skillId))
      .where(and(eq(pipelineStages.companyId, companyId), or(eq(pipelines.businessFunctionId, fn.id), ...(fn.pipelineId ? [eq(pipelines.id, fn.pipelineId)] : [])), readable, ...(roleKey ? [inArray(pipelineStages.ownerAgentId, agentIds.length > 0 ? agentIds : [""])] : [])));
    // Each agent in the scope also reads the skills that every agent of the function's team reads.
    const every = agentIds.length === 0 ? [] : await skillsOfEveryAgent(db, companyId, fn.teamId, deps.skillCatalog, deps.log);
    return [...new Set([...held, ...ofStages, ...every].map((row) => row.id))];
  }

  /**
   * The new amendments of one skill, on one transaction under the company lock. It reads the saved body again, so a
   * quote must still occur once. It skips a quote that overlaps the quote of an active amendment of the skill from any
   * rule whose scope overlaps, or that overlaps an applied replacement of the same rule. It skips a quote or a
   * replacement that `createAmendmentWithin` refuses. On an edit, the rule's old active amendments of the skill become
   * `stale` in the same transaction. Answers how many it made and how many it marked stale.
   */
  async function amendSkill(pass: Pass, skillId: string, scope: string | null, found: readonly Conflict[]): Promise<{ made: number; staled: number }> {
    const { company, key, edit } = pass;
    const companyId = company.id;
    return db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) return { made: 0, staled: 0 };
      const body = await savedBody(tx, skillId);
      if (body === null) return { made: 0, staled: 0 };
      const rows: AmendmentRow[] = await tx.select().from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), inArray(skillAmendments.status, ["active", "applied"])));
      const old = edit ? rows.filter((row) => row.ruleKey === key && row.status === "active") : [];
      const taken = [
        ...rows.filter((row) => row.status === "active" && !old.includes(row) && scopesOverlap(row.businessFunctionId, scope)).map((row) => spanOf(body, row.quote)),
        ...rows.filter((row) => row.status === "applied" && row.ruleKey === key).map((row) => spanOf(body, row.replacement)),
      ].filter((span): span is { start: number; end: number } => span !== null);
      let made = 0;
      for (const item of keepOnce(body, found)) {
        const span = spanOf(body, item.quote)!;
        if (taken.some((other) => overlap(span, other))) continue;
        try {
          await createAmendmentWithin(tx, { companyId, skillId, ruleKey: key, businessFunctionId: scope, quote: item.quote, replacement: item.replacement });
          taken.push(span);
          made += 1;
        } catch (err) {
          if (!(err instanceof ValidationError)) throw err;
          log.info("a conflict of a skill was skipped", { companyId, ruleKey: key, skillId, reason: err.message });
        }
      }
      await markWithin(tx, old.map((row) => row.id), "stale");
      return { made, staled: old.length };
    });
  }

  /** The current body of the function's plan. Null when the function has no plan. */
  async function planBody(exec: Executor, companyId: string, fn: FunctionRow): Promise<string | null> {
    if (!fn.pipelineId) return null;
    const doc = (await documentRepo.listDocumentsByOwner(exec, companyId, "pipeline", fn.pipelineId)).find((row) => row.key === PLAN_DOCUMENT.key);
    const revision = doc?.currentRevisionId ? await documentRepo.findRevisionById(exec, companyId, doc.currentRevisionId) : null;
    return revision?.body ?? null;
  }

  /** The open task that asks the team's lead to change the plan for the rule. A `plan` row of `rule_tasks` names it. */
  async function openPlanTask(exec: Executor, companyId: string, key: string, teamId: string): Promise<{ id: string; description: string; status: string } | null> {
    const [open] = await exec
      .select({ id: tasks.id, description: tasks.description, status: tasks.status })
      .from(ruleTasks)
      .innerJoin(tasks, eq(tasks.id, ruleTasks.taskId))
      .where(and(eq(ruleTasks.companyId, companyId), eq(ruleTasks.ruleKey, key), eq(ruleTasks.teamId, teamId), eq(ruleTasks.kind, "plan"), notInArray(tasks.status, ["done", "cancelled"])))
      .limit(1);
    return open ?? null;
  }

  /**
   * The rule has one open task for the lead of each team, at most. With lines that conflict in the team's plans, an
   * open task that is not started gets the new description in place, and else a new task opens. With no line, an edit
   * cancels an open task that is not started. A started task keeps its status and its description, and an edit writes
   * one comment on it. Answers 1 when it opened or changed a task.
   */
  async function askLead(pass: Pass, teamId: string, found: ReadonlyArray<{ fn: FunctionRow; conflicts: readonly Conflict[] }>): Promise<number> {
    const { company, key, rule, edit } = pass;
    const companyId = company.id;
    return db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) return 0;
      const plans: { fn: FunctionRow; name: string; lines: Conflict[] }[] = [];
      for (const { fn, conflicts } of found) {
        const body = await planBody(tx, companyId, fn);
        const lines = body === null ? [] : keepOnce(body, conflicts);
        if (lines.length > 0) plans.push({ fn, name: fn.planName ?? fn.name, lines });
      }
      const open = await openPlanTask(tx, companyId, key, teamId);
      // The lead started the task, so its status and its description stay. An edit writes one comment on it.
      if (open && !NOT_STARTED.includes(open.status)) {
        if (edit) await deps.tasks.addCommentInTx(tx, companyId, open.id, { body: planTaskEditComment(rule.text, plans.length > 0) }, null);
        return 0;
      }
      if (plans.length === 0) {
        if (edit && open) await deps.tasks.cancelWithin(tx, companyId, open.id, SYSTEM_ACTOR, PLAN_FITS_NOW);
        return 0;
      }
      const description = planTaskDescription(rule.text, plans);
      if (open) {
        if (open.description === description) return 0;
        await updateTask(tx, companyId, open.id, { description });
        return 1;
      }
      const lead = await leadOfFunction(tx, companyId, plans[0]!.fn.id);
      if (!lead) return 0;
      const task = await deps.tasks.createWithin(
        tx,
        companyId,
        { title: CHANGE_THE_PLAN, description, status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: plans.length === 1 ? plans[0]!.fn.id : null },
        null,
        { createdBy: SYSTEM_ACTOR },
      );
      await tx
        .insert(ruleTasks)
        .values({ id: newId(), companyId, ruleKey: key, teamId, kind: "plan", taskId: task.id })
        .onConflictDoUpdate({ target: [ruleTasks.ruleKey, ruleTasks.teamId, ruleTasks.kind], set: { taskId: task.id } });
      return 1;
    });
  }

  /**
   * The plans of the team's functions in the rule's scope, each checked by reflect on the team's bank. When one reflect
   * fails, the team's task stays as it is.
   */
  async function sweepTeamPlans(pass: Pass, teamId: string, fns: readonly FunctionRow[]): Promise<void> {
    const { company, key, rule, result } = pass;
    const target = await teamBanks.existing(company, teamId);
    if (!target) return;
    const found: { fn: FunctionRow; conflicts: Conflict[] }[] = [];
    for (const fn of fns) {
      const plan = await planBody(db, company.id, fn);
      if (plan === null) continue;
      const conflicts = await conflictsIn(target, rule, "plan", plan, { companyId: company.id, ruleKey: key, businessFunctionId: fn.id });
      if (conflicts === null) {
        result.failed += 1;
        return;
      }
      found.push({ fn, conflicts });
    }
    const asked = await askLead(pass, teamId, found);
    result.planTasks += asked;
    if (asked > 0) for (const { fn, conflicts } of found) if (conflicts.length > 0) pass.changed.add(fn.id);
  }

  /** The functions the rule applies to: its own, or every function for an organization rule. */
  async function functionsOf(companyId: string, rule: RuleRow): Promise<FunctionRow[]> {
    const where = [eq(businessFunctions.companyId, companyId)];
    if (rule.businessFunctionId) where.push(eq(businessFunctions.id, rule.businessFunctionId));
    return db.select().from(businessFunctions).where(and(...where));
  }

  /** Each skill in the function's scope, checked by reflect on the bank of the function's team. */
  async function sweepFunction(pass: Pass, fn: FunctionRow): Promise<void> {
    const { company, key, rule, result } = pass;
    const companyId = company.id;
    const target = await teamBanks.existing(company, fn.teamId);
    if (!target) return;
    for (const skillId of await skillsInScope(companyId, fn, rule.roleKey)) {
      if (pass.swept.has(skillId)) continue;
      pass.swept.add(skillId);
      const body = await savedBody(db, skillId);
      if (body === null) continue;
      const found = await conflictsIn(target, rule, "skill", body, { companyId, ruleKey: key, skillId });
      if (found === null) {
        result.failed += 1;
        continue;
      }
      if (found.length === 0 && !pass.edit) continue;
      const { made, staled } = await amendSkill(pass, skillId, rule.businessFunctionId, found);
      result.amendments += made;
      if (made + staled > 0) pass.changed.add(fn.id);
    }
  }

  /** After an edit: an active amendment of the rule on a skill that is out of the rule's scope now becomes `stale`. */
  async function staleOutOfScope(pass: Pass): Promise<void> {
    const rows = await db.select({ id: skillAmendments.id, skillId: skillAmendments.skillId }).from(skillAmendments).where(and(eq(skillAmendments.companyId, pass.company.id), eq(skillAmendments.ruleKey, pass.key), eq(skillAmendments.status, "active")));
    const out = rows.filter((row) => !pass.swept.has(row.skillId)).map((row) => row.id);
    await markWithin(db, out, "stale");
  }

  /**
   * Checks each skill in the rule's scope, and the plans of each team in its scope, against the rule. With `edit`, the
   * rule's old amendments of a skill become `stale` when the new reflect on that skill answers, and an open plan task
   * gets the new lines. Then the models of each function the sweep changed are refreshed. Only an active person rule
   * that holds no act and names no tool is swept. This never throws.
   */
  async function sweepRule(companyId: string, key: string, options: { edit?: boolean } = {}): Promise<SweepResult> {
    const result: SweepResult = { amendments: 0, planTasks: 0, failed: 0 };
    try {
      const company = await findCompanyById(db, companyId);
      const found = company ? await findCurrentOfKey(db, companyId, key) : null;
      if (!company || !found) return result;
      const rule = found.row;
      // A rule that holds an act or names a tool is a permission. It changes no line of a skill.
      if (rule.source !== "person" || rule.status !== "active" || rule.retiredAt !== null || rule.act !== null || rule.tool !== null) return result;
      const pass: Pass = { company, key, rule, edit: options.edit === true, swept: new Set(), changed: new Set(), result };
      const fns = await functionsOf(companyId, rule);
      for (const fn of fns) await sweepFunction(pass, fn);
      // Each team has its own plans and its own lead. An organization rule covers every team.
      for (const teamId of new Set(fns.map((fn) => fn.teamId))) await sweepTeamPlans(pass, teamId, fns.filter((fn) => fn.teamId === teamId));
      if (pass.edit) await staleOutOfScope(pass);
      for (const functionId of pass.changed) await deps.memory.refreshModelsOfFunction(companyId, functionId);
      log.info("a person rule was checked against the skills and the plan", { companyId, ruleKey: key, ...result });
    } catch (err) {
      log.warn("a person rule was not checked against the skills and the plan", { companyId, ruleKey: key, error: errorOf(err) });
    }
    return result;
  }

  return { sweepRule };
}

export type RuleSweep = ReturnType<typeof createRuleSweep>;
