import { and, eq, isNull, ne, notInArray, or } from "drizzle-orm";
import { agentSkills, agents, businessFunctions, skillAmendments, skillFiles, skills, tasks, type Database, type Executor } from "@hindsight-os/db";
import { PLAN_DOCUMENT, SYSTEM_ACTOR, type Actor, type Task, type TaskCreateArgs } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany, type CompanyRow } from "../repos/companies";
import * as documentRepo from "../repos/documents";
import { leadOfFunction } from "../repos/function-of-task";
import { findCurrentOfKey, type RuleRow } from "../repos/rules";
import type { OrganizationBank, OrganizationBanks } from "../slots/banks";
import type { MemoryService } from "./memory";
import { createAmendmentWithin, staleForRule } from "./skill-amendments";
import { createTeamBanks } from "./team-banks";

/**
 * Plan Part D, Task D2: a new rule amends the skill lines that conflict with it.
 *
 * The sweep runs after the rule commits, never inside the rule's transaction, because each reflect can take seconds.
 * A failed reflect is logged and left. The rule still stands, its directive tells every agent to follow it, and the
 * next edit of the rule sweeps again.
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

const occurrences = (text: string, part: string): number => (part.length === 0 ? 0 : text.split(part).length - 1);

/** The conflicts whose quote occurs exactly once in the body, each quote once. */
export function keepOnce(body: string, list: readonly Conflict[]): Conflict[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    if (seen.has(item.quote) || occurrences(body, item.quote) !== 1) return false;
    seen.add(item.quote);
    return true;
  });
}

/** What the task to change the plan says. */
export function planTaskDescription(functionName: string, ruleText: string, lines: readonly Conflict[]): string {
  return [
    `The person gave a rule. Some lines of the plan of ${functionName} conflict with it. Only you write the plan.`,
    `The rule: ${ruleText}`,
    "Change each line below with write_plan. Give the rule as the reason.",
    ...lines.map((line) => [`The line: ${line.quote}`, `A line that follows the rule: ${line.replacement}`].join("\n")),
  ].join("\n\n");
}

export interface RuleSweepDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  tasks: { createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { createdBy?: Actor }): Promise<Task> };
  memory: Pick<MemoryService, "refreshModelsOf">;
}

/** What one sweep did. `failed` counts the reflects that gave no answer. */
export interface SweepResult {
  amendments: number;
  planTasks: number;
  failed: number;
}

type FunctionRow = typeof businessFunctions.$inferSelect;

export function createRuleSweep(deps: RuleSweepDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** The conflicts that reflect finds in one text. Null when the reflect fails or its answer cannot be read. */
  async function conflictsIn(target: OrganizationBank, rule: RuleRow, kind: "skill" | "plan", body: string, at: Record<string, unknown>): Promise<Conflict[] | null> {
    try {
      const result = await target.hindsight.reflect(target.bankId, { query: sweepQuery(rule.text, kind, body), responseSchema: SWEEP_SCHEMA });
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
   * The enabled skills given to an agent in the rule's scope: an agent of the function or of its team, in the rule's
   * role when the rule has one. A skill of another team is left out.
   */
  async function skillsInScope(companyId: string, fn: FunctionRow, roleKey: string | null): Promise<string[]> {
    const where = [eq(agents.companyId, companyId), ne(agents.status, "retired"), or(eq(agents.teamId, fn.teamId), eq(agents.businessFunctionId, fn.id))];
    if (roleKey) where.push(eq(agents.solutionRoleKey, roleKey));
    const rows = await db
      .selectDistinct({ id: skills.id })
      .from(agentSkills)
      .innerJoin(agents, eq(agents.id, agentSkills.agentId))
      .innerJoin(skills, eq(skills.id, agentSkills.skillId))
      .where(and(...where, eq(skills.companyId, companyId), eq(skills.enabled, true), or(eq(skills.teamId, fn.teamId), isNull(skills.teamId))));
    return rows.map((row) => row.id);
  }

  /**
   * One amendment for each conflict. It reads the saved body again under the company lock, so a quote must still occur
   * once. A quote that has an active amendment of the same rule is skipped, so a second sweep makes no second one. A
   * quote or a replacement that `createAmendmentWithin` refuses is skipped. Answers how many it made.
   */
  async function amendSkill(companyId: string, key: string, skillId: string, found: readonly Conflict[]): Promise<number> {
    return db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) return 0;
      const body = await savedBody(tx, skillId);
      if (body === null) return 0;
      const held = await tx
        .select({ quote: skillAmendments.quote })
        .from(skillAmendments)
        .where(and(eq(skillAmendments.companyId, companyId), eq(skillAmendments.skillId, skillId), eq(skillAmendments.ruleKey, key), eq(skillAmendments.status, "active")));
      const heldQuotes = new Set(held.map((row) => row.quote));
      let made = 0;
      for (const item of keepOnce(body, found)) {
        if (heldQuotes.has(item.quote)) continue;
        try {
          await createAmendmentWithin(tx, { companyId, skillId, ruleKey: key, quote: item.quote, replacement: item.replacement });
          made += 1;
        } catch (err) {
          if (!(err instanceof ValidationError)) throw err;
          log.info("a conflict of a skill was skipped", { companyId, ruleKey: key, skillId, reason: err.message });
        }
      }
      return made;
    });
  }

  /** The current body of the function's plan. Null when the function has no plan. */
  async function planBody(exec: Executor, companyId: string, fn: FunctionRow): Promise<string | null> {
    if (!fn.pipelineId) return null;
    const doc = (await documentRepo.listDocumentsByOwner(exec, companyId, "pipeline", fn.pipelineId)).find((row) => row.key === PLAN_DOCUMENT.key);
    const revision = doc?.currentRevisionId ? await documentRepo.findRevisionById(exec, companyId, doc.currentRevisionId) : null;
    return revision?.body ?? null;
  }

  /**
   * One task for the lead that lists the conflicts. An open task for the lead with the same title and description
   * means an earlier sweep opened it, and no second task is opened. Answers 1 when it opened a task.
   */
  async function askLead(companyId: string, fn: FunctionRow, rule: RuleRow, found: readonly Conflict[]): Promise<number> {
    return db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) return 0;
      const lead = await leadOfFunction(tx, companyId, fn.id);
      const body = await planBody(tx, companyId, fn);
      const lines = body === null ? [] : keepOnce(body, found);
      if (!lead || lines.length === 0) return 0;
      const description = planTaskDescription(fn.planName ?? fn.name, rule.text, lines);
      const open = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead), eq(tasks.businessFunctionId, fn.id), eq(tasks.title, CHANGE_THE_PLAN), eq(tasks.description, description), notInArray(tasks.status, ["done", "cancelled"])))
        .limit(1);
      if (open.length > 0) return 0;
      await deps.tasks.createWithin(
        tx,
        companyId,
        { title: CHANGE_THE_PLAN, description, status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: fn.id },
        null,
        { createdBy: SYSTEM_ACTOR },
      );
      return 1;
    });
  }

  /** The functions the rule applies to: its own, or every function for an organization rule. */
  async function functionsOf(companyId: string, rule: RuleRow): Promise<FunctionRow[]> {
    const where = [eq(businessFunctions.companyId, companyId)];
    if (rule.businessFunctionId) where.push(eq(businessFunctions.id, rule.businessFunctionId));
    return db.select().from(businessFunctions).where(and(...where));
  }

  /**
   * Checks each skill in the rule's scope and the plan of each of its functions against the rule. Then the team's
   * mental models are refreshed from the task named, or from the task of the rule's newest quote. Only an active person
   * rule that holds no act and names no tool is swept. This never throws.
   */
  async function sweepRule(companyId: string, key: string, taskId: string | null): Promise<SweepResult> {
    const result: SweepResult = { amendments: 0, planTasks: 0, failed: 0 };
    try {
      const company = await findCompanyById(db, companyId);
      const found = company ? await findCurrentOfKey(db, companyId, key) : null;
      if (!company || !found) return result;
      const rule = found.row;
      // A rule that holds an act or names a tool is a permission. It changes no line of a skill.
      if (rule.source !== "person" || rule.status !== "active" || rule.retiredAt !== null || rule.act !== null || rule.tool !== null) return result;
      const swept = new Set<string>();
      for (const fn of await functionsOf(companyId, rule)) await sweepFunction(company, key, rule, fn, swept, result);
      const fromTask = taskId ?? rule.quotes.at(-1)?.taskId ?? null;
      if (fromTask) await deps.memory.refreshModelsOf(companyId, fromTask);
      log.info("a person rule was checked against the skills and the plan", { companyId, ruleKey: key, ...result });
    } catch (err) {
      log.warn("a person rule was not checked against the skills and the plan", { companyId, ruleKey: key, error: errorOf(err) });
    }
    return result;
  }

  async function sweepFunction(company: CompanyRow, key: string, rule: RuleRow, fn: FunctionRow, swept: Set<string>, result: SweepResult): Promise<void> {
    const companyId = company.id;
    const target = await teamBanks.existing(company, fn.teamId);
    if (!target) return;
    for (const skillId of await skillsInScope(companyId, fn, rule.roleKey)) {
      if (swept.has(skillId)) continue;
      swept.add(skillId);
      const body = await savedBody(db, skillId);
      if (body === null) continue;
      const found = await conflictsIn(target, rule, "skill", body, { companyId, ruleKey: key, skillId });
      if (found === null) result.failed += 1;
      else if (found.length > 0) result.amendments += await amendSkill(companyId, key, skillId, found);
    }
    const plan = await planBody(db, companyId, fn);
    if (plan === null) return;
    const found = await conflictsIn(target, rule, "plan", plan, { companyId, ruleKey: key, businessFunctionId: fn.id });
    if (found === null) result.failed += 1;
    else if (found.length > 0) result.planTasks += await askLead(companyId, fn, rule, found);
  }

  /**
   * After a person edits the text or the role of a rule: each old amendment of the rule becomes `stale`, because it
   * followed the old text. The caller then sweeps the rule again. This never throws.
   */
  async function staleRule(companyId: string, key: string): Promise<void> {
    try {
      await staleForRule(db, companyId, key);
    } catch (err) {
      log.warn("the old amendments of an edited rule were not marked stale", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  return { sweepRule, staleRule };
}

export type RuleSweep = ReturnType<typeof createRuleSweep>;
