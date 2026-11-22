import { agents, businessFunctions, deliverableTypes, newId, pipelineStages, ruleHits, rules, taskActivity, taskComments, taskInteractions, tasks, teams, type Database, type Executor } from "@hindsight-os/db";
import type { Directive } from "@hindsight-os/hindsight-client";
import type { Actor, LearnedRule, LearnedRuleList, RepeatRate, RuleQuote } from "@hindsight-os/shared";
import { alias, type PgColumn } from "drizzle-orm/pg-core";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notExists, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { NotFoundError } from "../errors";
import { findCompanyById, lockCompany, type CompanyRow } from "../repos/companies";
import { findInteraction } from "../repos/interactions";
import * as repo from "../repos/rules";
import { findTask } from "../repos/tasks";
import { findTeam } from "../repos/teams";
import type { OrganizationBank, OrganizationBanks } from "../slots/banks";
import { distill, type DistillAnswer, type DistillInput } from "./distill";
import { answerInWords } from "./interactions";
import type { MemoryService } from "./memory";
import { withOffers } from "./rule-holds";
import type { ReviewService } from "./reviews";
import { REPLACED_BY_NOTE, type RuleService } from "./rules";
import type { RuleSweep } from "./rule-sweep";
import { removeForRule, restoreForRule } from "./skill-amendments";
import { speakerOf } from "./speaker";
import { PERSON_OUTRANKS } from "./bank-template";
import { createTeamBanks } from "./team-banks";
import { verdictSubject } from "./verdict-subject";

/** Plan Part C, Task C2: one note of the person, named by its `sourceId`. */
export interface NoteSource {
  companyId: string;
  /** `comment:<id>`, `verdict:<task id>:r<n>`, `answer:<id>` or `brief:<task id>`. */
  sourceId: string;
}

/** The seam the four places where the person writes call after the commit. `app.ts` fills it in. */
export interface NoteSeam {
  fromNote(source: NoteSource): Promise<void>;
}

/** A note as the distiller reads it, with the stages, the roles and the rules the server sent. */
export interface ReadNote extends NoteSource {
  taskId: string;
  personId: string;
  businessFunctionId: string;
  teamId: string;
  at: Date;
  sent: DistillInput;
}

export interface PersonRuleDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  rules: Pick<RuleService, "createWithin" | "replaceWithin" | "dropWithin">;
  memory: Pick<MemoryService, "retainRule">;
  /** Plan Part D, Task D2: checks the skills and the plan against a new rule, after the commit. */
  sweep?: Pick<RuleSweep, "sweepRule"> | undefined;
  /** Plan Part F, Task F2: a repeat of a rule whose check a review passed counts as a failure of the check. */
  reviews?: Pick<ReviewService, "afterFailures"> | undefined;
}

/** A sweep reads a note only when it is this old. The call after the commit had its chance. */
export const NOTE_GRACE_MS = 10 * 60_000;
/** A sweep reads no note older than this. */
export const NOTE_WINDOW_MS = 24 * 60 * 60_000;
/** The most reflect errors one note gets. The third error writes a `failed` hit. */
export const MAX_TRIES = 3;
/**
 * How long the sweep waits after a failed try before the next try. Try 2 waits 1 hour after try 1, and try 3 waits
 * 6 hours after try 2. So a short outage of Hindsight does not use up the tries, and all 3 fit in the 24-hour window.
 */
export const RETRY_AFTER_MS = [60 * 60_000, 6 * 60 * 60_000] as const;
/** The hits that are no outcome of a note: a claim, and a reflect that failed. */
const NOT_OUTCOMES = ["claimed", "tried"];
/** The reason on a rule that a later note replaced. */
export { REPLACED_BY_NOTE } from "./rules";

/** Every team bank gets this untagged directive. Task I1 puts it in the bank template too. */
export { PERSON_OUTRANKS } from "./bank-template";

/** The Removed section lists a rule the person removed for this long. */
export const REMOVED_SHOWN_MS = 30 * 24 * 60 * 60_000;
/** Plan Part K, Task K1: the hits that make a note count in the repeat rate. A failed check is no note. */
const NOTE_OUTCOMES = ["new", "repeat", "replaces", "none"];

/** The name of the directive of the rule with this key. */
export const directiveName = (ruleKey: string) => `rule:${ruleKey}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The rule key in a directive name. Null for any other name, such as a `rule:` directive a person made by hand. */
export function ruleKeyOfName(name: string): string | null {
  if (!name.startsWith("rule:")) return null;
  const key = name.slice("rule:".length);
  return UUID.test(key) ? key.toLowerCase() : null;
}

/** How many times one sync writes a directive while the rule keeps changing. The next resync writes the rest. */
const MAX_DIRECTIVE_PASSES = 3;

/** True when two directives hold the same fields. The order of the tags does not count. */
export function sameDirective(a: Omit<Directive, "id">, b: Omit<Directive, "id">): boolean {
  const tags = (d: Omit<Directive, "id">) => [...d.tags].sort().join("\n");
  return a.name === b.name && a.content === b.content && a.priority === b.priority && a.isActive === b.isActive && tags(a) === tags(b);
}

/**
 * Plan Part C, Task C3: the directive of a person rule. The content is the text, then the check, then the stage.
 * Each repeat raises the priority by 1. A function rule has the tag of its function. An organization rule has no tag.
 */
export function directiveOf(ruleKey: string, row: Pick<repo.RuleRow, "text" | "checkQuestion" | "timesSaid">, stageName: string | null, fnSlug: string | null): Omit<Directive, "id"> {
  let content = row.text;
  if (row.checkQuestion) content += ` Check: ${row.checkQuestion}`;
  if (stageName) content += ` (Stage: ${stageName}.)`;
  return { name: directiveName(ruleKey), content, priority: 100 + row.timesSaid, isActive: true, tags: fnSlug ? [`fn:${fnSlug}`] : [] };
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** True when the person typed words in the answer: a note, a reason, an other text or the reason of a verdict. */
function answerHasWords(result: Record<string, unknown>): boolean {
  if (str(result.note).trim() || str(result.reason).trim()) return true;
  if (arr(result.answers).some((given) => str((given as { otherText?: unknown }).otherText).trim())) return true;
  return arr(result.verdicts).some((verdict) => str((verdict as { reason?: unknown }).reason).trim());
}

/**
 * The part of the answer that `apply` keeps. A key in `repeats` or `replaces` that the server did not send is
 * dropped. A key in both counts as a replace. A stage or a role that the server did not send is null. It reads and
 * writes nothing, so a dry run uses it too.
 */
export function planOf(sent: DistillInput, result: DistillAnswer): { replaces: string[]; repeats: string[]; stageKey: string | null; roleKey: string | null } {
  const sentKeys = new Set(sent.active.map((rule) => rule.key));
  const replaces = [...new Set(result.replaces.filter((key) => sentKeys.has(key)))];
  const repeats = [...new Set(result.repeats.filter((key) => sentKeys.has(key) && !replaces.includes(key)))];
  const stageKey = result.stage && sent.stages.some((stage) => stage.key === result.stage) ? result.stage : null;
  const roleKey = result.role && sent.roles.some((role) => role.key === result.role) ? result.role : null;
  return { replaces, repeats, stageKey, roleKey };
}

/**
 * Plan Part C, Task C2: a note of the person becomes a rule, and a repeat is counted.
 *
 * Each note gets one claim and one outcome. A claim is a `claimed` hit. The unique index on claims lets one
 * distillation run per note. Each outcome writes a hit: `new`, `repeat`, `replaces`, `none` or `failed`.
 * A reflect error writes a `tried` hit, which is no outcome.
 */
export function createPersonRules(deps: PersonRuleDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** The key of a rule: the id of the first row of its chain. */
  async function keyOf(executor: Executor, companyId: string, row: repo.RuleRow): Promise<string> {
    let first = row;
    while (first.replacesRuleId) {
      const earlier = await repo.findRule(executor, companyId, first.replacesRuleId);
      if (!earlier) break;
      first = earlier;
    }
    return first.id;
  }

  /** The current row of a chain, and how many rows the chain has. Null when no rule has this key. */
  async function currentOf(executor: Executor, companyId: string, key: string): Promise<{ row: repo.RuleRow; version: number } | null> {
    return repo.findCurrentOfKey(executor, companyId, key);
  }

  /** What the distiller reads besides the note: the stages, the roles and the active rules of the function. */
  async function contextOf(companyId: string, functionId: string, pipelineId: string | null, teamId: string) {
    const types = await db.select({ pipelineId: deliverableTypes.pipelineId }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId)));
    const pipelineIds = [...new Set([pipelineId, ...types.map((t) => t.pipelineId)].filter((id): id is string => id !== null))];
    const stageRows = pipelineIds.length === 0 ? [] : await db.select({ key: pipelineStages.key }).from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), inArray(pipelineStages.pipelineId, pipelineIds))).orderBy(asc(pipelineStages.position));
    // An agent that the team created itself has no role key. Its rules apply to every role.
    const roleRows = await db
      .select({ key: agents.solutionRoleKey })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), isNotNull(agents.solutionRoleKey), ne(agents.status, "retired"), or(eq(agents.teamId, teamId), eq(agents.businessFunctionId, functionId))));
    // A rule that holds an act or names a tool is a permission. A note does not repeat, change or drop it.
    const current = (await repo.listCurrentRules(db, companyId, functionId)).filter((row) => row.status === "active" && row.act === null && row.tool === null);
    const active = await Promise.all(current.map(async (row) => ({ key: await keyOf(db, companyId, row), text: row.text })));
    const unique = (keys: Array<string | null>) => [...new Set(keys.filter((key): key is string => !!key))].map((key) => ({ key }));
    return { stages: unique(stageRows.map((r) => r.key)), roles: unique(roleRows.map((r) => r.key)), active };
  }

  /**
   * The function of a note's task. A task with no function, such as a chat thread, takes the function of the agent
   * it is assigned to: the agent's own function, else the function the agent leads.
   */
  async function functionOf(companyId: string, task: { businessFunctionId: string | null; assigneeKind: string | null; assigneeId: string | null }) {
    if (task.businessFunctionId) return findFunction(db, companyId, task.businessFunctionId);
    if (task.assigneeKind !== "agent" || !task.assigneeId) return null;
    const agent = await findAgent(db, companyId, task.assigneeId);
    if (agent?.businessFunctionId) return findFunction(db, companyId, agent.businessFunctionId);
    const [led] = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.leadAgentId, task.assigneeId))).limit(1);
    return led ? findFunction(db, companyId, led.id) : null;
  }

  /** The note behind a source id, or null when it is no note of the person on a task of a function. */
  async function readNote(source: NoteSource): Promise<ReadNote | null> {
    const { companyId, sourceId } = source;
    const [prefix, id, round] = sourceId.split(":");
    if (!id) return null;
    let found: { taskId: string; personId: string; text: string; subject: (identifier: string, title: string) => string; excerpt: string | null; at: Date } | null = null;
    if (prefix === "comment") {
      const [row] = await db.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id))).limit(1);
      if (!row || row.authorKind !== "user" || !row.authorId || row.sourceTrust || !row.body.trim()) return null;
      found = { taskId: row.taskId, personId: row.authorId, text: row.body.trim(), subject: (identifier, title) => `the task ${identifier} (${title})`, excerpt: null, at: row.createdAt };
    } else if (prefix === "brief") {
      const task = await findTask(db, companyId, id);
      // Only a task the person wrote holds the person's words. A stage task or a suggested task holds server text.
      if (!task || !task.fromPerson || task.createdByKind !== "user" || !task.createdById) return null;
      const text = [task.title, task.description.trim()].filter(Boolean).join("\n\n");
      found = { taskId: task.id, personId: task.createdById, text, subject: (identifier) => `a new task, ${identifier}`, excerpt: null, at: task.createdAt };
    } else if (prefix === "answer") {
      const row = await findInteraction(db, companyId, id);
      if (!row || row.kind === "approve" || row.resolvedByKind !== "user" || !row.resolvedById || !row.resolvedAt || !answerHasWords(row.result ?? {})) return null;
      found = { taskId: row.taskId, personId: row.resolvedById, text: answerInWords(row, row.status, row.result ?? {}), subject: (identifier) => `the question "${row.title}" on ${identifier}`, excerpt: null, at: row.resolvedAt };
    } else if (prefix === "verdict" && round?.startsWith("r")) {
      // The round counts every decision on the task's approve requests, oldest first, as the verdict retain does.
      const n = Number(round.slice(1));
      const decisions = await db.select().from(taskActivity).where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, id), eq(taskActivity.kind, "approval_decided"))).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
      const decision = Number.isInteger(n) && n > 0 ? decisions[n - 1] : undefined;
      const note = str(decision?.data.note).trim();
      if (!decision || decision.actorKind !== "user" || !decision.actorId || !note) return null;
      const request = await findInteraction(db, companyId, str(decision.data.interactionId));
      const subject = request ? await verdictSubject(db, companyId, request, decision.actorId).catch(() => null) : null;
      const card = request?.title ?? "a request";
      found = { taskId: id, personId: decision.actorId, text: note, subject: () => (subject ? `${subject.workProductTitle}, version ${subject.revisionNumber}` : `the card "${card}"`), excerpt: subject?.excerpt ?? null, at: decision.createdAt };
    }
    if (!found) return null;
    const task = await findTask(db, companyId, found.taskId);
    const fn = task ? await functionOf(companyId, task) : null;
    if (!task || !fn) return null;
    const speaker = await speakerOf(db, companyId, { kind: "user", id: found.personId });
    const context = await contextOf(companyId, fn.id, fn.pipelineId, fn.teamId);
    return {
      companyId,
      sourceId,
      taskId: task.id,
      personId: found.personId,
      businessFunctionId: fn.id,
      teamId: fn.teamId,
      at: found.at,
      sent: { speaker: speaker.name, subject: found.subject(task.identifier, task.title), note: found.text, excerpt: found.excerpt, ...context },
    };
  }

  const hasOutcome = async (executor: Executor, companyId: string, sourceId: string): Promise<boolean> =>
    (await executor.select({ id: ruleHits.id }).from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId), notInArray(ruleHits.kind, NOT_OUTCOMES))).limit(1)).length > 0;

  const writeHit = (tx: Executor, note: ReadNote, kind: "new" | "repeat" | "replaces" | "none" | "tried" | "failed", ruleKey: string | null) =>
    tx.insert(ruleHits).values({ id: newId(), companyId: note.companyId, businessFunctionId: note.businessFunctionId, ruleKey, sourceId: note.sourceId, kind });

  /** The name of the stage with this key in the pipelines of the function, or of the organization. Null when none has it. */
  async function stageNameOf(executor: Executor, companyId: string, functionId: string | null, stageKey: string): Promise<string | null> {
    const where = [eq(pipelineStages.companyId, companyId), eq(pipelineStages.key, stageKey)];
    if (functionId) {
      const fn = await findFunction(executor, companyId, functionId);
      const types = await executor.select({ pipelineId: deliverableTypes.pipelineId }).from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId)));
      const pipelineIds = [...new Set([fn?.pipelineId ?? null, ...types.map((t) => t.pipelineId)].filter((id): id is string => id !== null))];
      if (pipelineIds.length > 0) where.push(inArray(pipelineStages.pipelineId, pipelineIds));
    }
    const [row] = await executor.select({ name: pipelineStages.name }).from(pipelineStages).where(and(...where)).orderBy(asc(pipelineStages.position)).limit(1);
    return row?.name ?? null;
  }

  /**
   * What one bank holds for the rule with this key. Null when the bank holds no directive for it: the chain is gone,
   * the rule is no person rule, it is no longer active, or its function belongs to another team.
   */
  async function wantedIn(executor: Executor, companyId: string, key: string, teamId: string): Promise<Omit<Directive, "id"> | null> {
    const found = await currentOf(executor, companyId, key);
    if (!found) return null;
    const { row } = found;
    if (row.source !== "person" || row.status !== "active" || row.retiredAt !== null) return null;
    const fn = row.businessFunctionId ? await findFunction(executor, companyId, row.businessFunctionId) : null;
    if (row.businessFunctionId && fn?.teamId !== teamId) return null;
    const stageName = row.stageKey ? ((await stageNameOf(executor, companyId, row.businessFunctionId, row.stageKey)) ?? row.stageKey) : null;
    return directiveOf(key, row, stageName, fn?.slug ?? null);
  }

  /** The bank holds `held` under one name. It keeps the first, deletes the others, and writes `wanted` only when it differs. Answers what the bank holds then. */
  async function put(target: OrganizationBank, wanted: Omit<Directive, "id"> | null, held: readonly Directive[]): Promise<Directive[]> {
    const [first, ...extra] = held;
    for (const d of extra) await target.hindsight.deleteDirective(target.bankId, d.id);
    if (!wanted) {
      if (first) await target.hindsight.deleteDirective(target.bankId, first.id);
      return [];
    }
    if (first && sameDirective(first, wanted)) return [first];
    return [await target.hindsight.writeDirective(target.bankId, wanted, first?.id ?? null)];
  }

  /**
   * Makes one bank hold the directive of one rule, or none. `held` is what the caller's one list of the bank found
   * under the rule's name.
   *
   * The sync holds no lock and no open transaction while it calls Hindsight. A Hindsight call can take 5 seconds, and
   * a held connection for each would empty the pool of 10 when Hindsight hangs. Instead, the sync reads the rule
   * again after its write. When the rule changed during the write, such as a retire or a repeat, it writes again.
   * So a sync that read the rule before a retire, and wrote after the retire's delete, deletes its own write.
   */
  async function syncKeyInBank(companyId: string, key: string, team: { id: string }, target: OrganizationBank, held: readonly Directive[]): Promise<void> {
    try {
      let wanted = await wantedIn(db, companyId, key, team.id);
      let holds = held;
      for (let pass = 0; pass < MAX_DIRECTIVE_PASSES; pass += 1) {
        holds = await put(target, wanted, holds);
        const now = await wantedIn(db, companyId, key, team.id);
        if (now === null ? wanted === null : wanted !== null && sameDirective(now, wanted)) return;
        wanted = now;
      }
      log.warn("the rule changed during each directive write, and the next resync writes it", { companyId, ruleKey: key, bankId: target.bankId });
    } catch (err) {
      log.warn("the directive of a person rule did not reach Hindsight", { companyId, ruleKey: key, bankId: target.bankId, error: errorOf(err) });
    }
  }

  /** The directives of one bank by name, from one list. */
  async function heldIn(target: OrganizationBank): Promise<Map<string, Directive[]>> {
    const byName = new Map<string, Directive[]>();
    for (const d of await target.hindsight.listDirectives(target.bankId)) byName.set(d.name, [...(byName.get(d.name) ?? []), d]);
    return byName;
  }

  /** The banks a rule's directive can be in: the bank of its function's team, or every team bank for an organization rule. */
  async function banksOf(company: CompanyRow, functionId: string | null): Promise<{ team: { id: string }; target: OrganizationBank }[]> {
    if (!functionId) return teamBanks.everyBank(company);
    const fn = await findFunction(db, company.id, functionId);
    const target = fn ? await teamBanks.existing(company, fn.teamId) : null;
    return fn && target ? [{ team: { id: fn.teamId }, target }] : [];
  }

  /**
   * Writes the directive of one person rule in each of its banks. An active rule upserts it. A rule that is no longer
   * active deletes it. A failed call is logged, and the next resync repairs it. This never throws.
   */
  async function syncDirective(companyId: string, key: string): Promise<void> {
    try {
      const company = await findCompanyById(db, companyId);
      const found = company ? await currentOf(db, companyId, key) : null;
      if (!company || !found || found.row.source !== "person") return;
      for (const { team, target } of await banksOf(company, found.row.businessFunctionId)) {
        try {
          await syncKeyInBank(companyId, key, team, target, (await heldIn(target)).get(directiveName(key)) ?? []);
        } catch (err) {
          log.warn("the directive of a person rule did not reach Hindsight", { companyId, ruleKey: key, bankId: target.bankId, error: errorOf(err) });
        }
      }
    } catch (err) {
      log.warn("the directive of a person rule did not reach Hindsight", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  /**
   * One team bank gets what it should hold: `person-outranks`, each active organization rule, and each active rule of
   * the team's functions. It lists the bank once, and writes a directive only when it differs from the listed one. It
   * deletes a `rule:` directive only when the bank holds it and no active rule belongs there, such as the rule of a
   * function that moved to another team. It never touches a `rule:` name with no rule key. This never throws.
   */
  async function syncBank(company: CompanyRow, team: { id: string }, target: OrganizationBank): Promise<void> {
    try {
      const held = await heldIn(target);
      await put(target, PERSON_OUTRANKS, held.get(PERSON_OUTRANKS.name) ?? []);
      // The key of a rule is the id of the first row of its chain.
      const firsts = await db.select({ id: rules.id }).from(rules).where(and(eq(rules.companyId, company.id), eq(rules.source, "person"), isNull(rules.replacesRuleId)));
      const keys = new Set(firsts.map((row) => row.id));
      // A held key with no rule row left, such as the rule of a deleted function, only deletes.
      for (const name of held.keys()) {
        const key = ruleKeyOfName(name);
        if (key) keys.add(key);
      }
      for (const key of keys) await syncKeyInBank(company.id, key, team, target, held.get(directiveName(key)) ?? []);
    } catch (err) {
      log.warn("the directives of a team bank did not reach Hindsight", { companyId: company.id, teamId: team.id, bankId: target.bankId, error: errorOf(err) });
    }
  }

  /** After a team gets its bank: the bank gets its directives. A team with no bank does nothing. This never throws. */
  async function syncTeamBank(companyId: string, teamId: string): Promise<void> {
    try {
      const company = await findCompanyById(db, companyId);
      const target = company ? await teamBanks.existing(company, teamId) : null;
      if (company && target) await syncBank(company, { id: teamId }, target);
    } catch (err) {
      log.warn("the directives of a team bank did not reach Hindsight", { companyId, teamId, error: errorOf(err) });
    }
  }

  /**
   * At boot: each team bank, one after the other, gets what `syncBank` writes. So a directive that a failed call or a
   * lost write left out comes back, and a stale one goes. Answers the number of banks it synced. This never throws.
   */
  async function syncAllDirectives(): Promise<number> {
    let synced = 0;
    try {
      const companyIds = [...new Set((await db.select({ companyId: teams.companyId }).from(teams).where(isNotNull(teams.hindsightBankId))).map((row) => row.companyId))];
      for (const companyId of companyIds) {
        const company = await findCompanyById(db, companyId);
        if (!company) continue;
        for (const { team, target } of await teamBanks.everyBank(company)) {
          await syncBank(company, team, target);
          synced += 1;
        }
      }
    } catch (err) {
      log.warn("the directives of the person rules did not reach Hindsight", { error: errorOf(err) });
    }
    return synced;
  }

  /** The key of the rule that this row belongs to: the id of the first row of its chain. Null when no rule has this id. */
  async function ruleKeyOf(companyId: string, ruleId: string): Promise<string | null> {
    const row = await repo.findRule(db, companyId, ruleId);
    return row ? keyOf(db, companyId, row) : null;
  }

  /** The current row of a person rule is retained as `rule:<key>:v<n>`, with the person as the speaker. This never throws. */
  async function retainCurrent(companyId: string, key: string, personId: string): Promise<void> {
    try {
      const found = await currentOf(db, companyId, key);
      if (!found || found.row.source !== "person") return;
      const { row, version } = found;
      await deps.memory.retainRule(companyId, { key, version, text: row.text, checkQuestion: row.checkQuestion, stageKey: row.stageKey, businessFunctionId: row.businessFunctionId, personId, status: row.status });
    } catch (err) {
      log.warn("a person rule was not retained", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  /**
   * The bank of the rule's team deletes each `rule:<key>:v<n>` document up to `droppedVersion`, the version of the
   * dropped row. It deletes each version by name, and each document the bank lists under the tag `rule:<key>`. A
   * rule that is active again, such as after a restore, keeps every document. This never throws.
   */
  async function forgetRule(companyId: string, key: string, droppedVersion: number): Promise<void> {
    try {
      const company = await findCompanyById(db, companyId);
      const found = company ? await currentOf(db, companyId, key) : null;
      if (!found || found.row.status === "active") return;
      const fn = found.row.businessFunctionId ? await findFunction(db, companyId, found.row.businessFunctionId) : null;
      const target = company && fn ? await teamBanks.existing(company, fn.teamId) : null;
      if (!target) return;
      const prefix = `rule:${key}:v`;
      const upTo = (id: string) => id.startsWith(prefix) && Number(id.slice(prefix.length)) <= droppedVersion;
      const listed = await target.hindsight.listDocumentIds(target.bankId, [`rule:${key}`]);
      const ids = new Set([...Array.from({ length: droppedVersion }, (_, n) => `${prefix}${n + 1}`), ...listed.filter(upTo)]);
      for (const id of ids) await target.hindsight.deleteDocument(target.bankId, id);
    } catch (err) {
      log.warn("the retained versions of a removed rule were not deleted", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  /** Plan Part D: a person removed the rule, so each active skill amendment of the rule becomes `removed`. This never throws. */
  async function removeSkillAmendments(companyId: string, key: string): Promise<void> {
    try {
      await removeForRule(db, companyId, key);
    } catch (err) {
      log.warn("the skill amendments of a removed rule were not marked removed", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  /**
   * Plan Part D: a person restored the rule. Each `removed` skill amendment of the rule becomes `active` again when its
   * quote is still in the skill's current SKILL.md. This never throws.
   */
  async function restoreSkillAmendments(companyId: string, key: string): Promise<void> {
    try {
      await restoreForRule(db, companyId, key);
    } catch (err) {
      log.warn("the skill amendments of a restored rule were not made active", { companyId, ruleKey: key, error: errorOf(err) });
    }
  }

  /**
   * What the team learned from the person: each active person rule that quotes a note, and each one the person
   * removed in the last 30 days. A rule that a later note replaced is not in Removed. The rules of the team's
   * functions and the organization rules count. Newest first.
   */
  async function learned(companyId: string, teamId: string, now = new Date()): Promise<LearnedRuleList> {
    if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("This organization has no team with that id", { teamId });
    const fns = await db.select({ id: businessFunctions.id, pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
    const fnIds = fns.map((fn) => fn.id);
    const ofTeam = fnIds.length > 0 ? or(isNull(rules.businessFunctionId), inArray(rules.businessFunctionId, fnIds)) : isNull(rules.businessFunctionId);
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), eq(rules.source, "person"), isNull(rules.retiredAt), inArray(rules.status, ["active", "dropped"]), ofTeam))
      .orderBy(asc(rules.createdAt), asc(rules.id));
    const since = now.getTime() - REMOVED_SHOWN_MS;
    const shown = rows.filter((row) => row.quotes.length > 0 && (row.status === "active" || (row.createdAt.getTime() >= since && row.reason !== REPLACED_BY_NOTE)));
    const apiRows = await withOffers(db, companyId, shown);
    // One read of the chains and one of the tasks, so the list makes no query for each row.
    const links = await db.select({ id: rules.id, replacesRuleId: rules.replacesRuleId, createdAt: rules.createdAt }).from(rules).where(eq(rules.companyId, companyId));
    const linkOf = new Map(links.map((link) => [link.id, link]));
    const firstOf = (id: string) => {
      let first = linkOf.get(id)!;
      for (let earlier = first.replacesRuleId ? linkOf.get(first.replacesRuleId) : undefined; earlier; earlier = earlier.replacesRuleId ? linkOf.get(earlier.replacesRuleId) : undefined) first = earlier;
      return first;
    };
    const taskIds = [...new Set(shown.flatMap((row) => (row.quotes.at(-1)?.taskId ? [row.quotes.at(-1)!.taskId!] : [])))];
    const identifiers = new Map(taskIds.length === 0 ? [] : (await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds)))).map((task) => [task.id, task.identifier]));
    const entries: LearnedRule[] = shown.map((row, index) => {
      const first = firstOf(row.id);
      const newest = row.quotes.at(-1)!;
      return { key: first.id, createdAt: first.createdAt.toISOString(), rule: apiRows[index]!, newestQuote: { quote: newest.quote, taskId: newest.taskId, taskIdentifier: (newest.taskId && identifiers.get(newest.taskId)) || null, at: newest.at } };
    });
    const newestFirst = (a: LearnedRule, b: LearnedRule) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
    // The stages and the roles an edit can choose, as the distiller reads them.
    const stages = new Map<string, string>();
    const roles = new Set<string>();
    for (const fn of fns) {
      const context = await contextOf(companyId, fn.id, fn.pipelineId, teamId);
      for (const stage of context.stages) if (!stages.has(stage.key)) stages.set(stage.key, (await stageNameOf(db, companyId, fn.id, stage.key)) ?? stage.key);
      for (const role of context.roles) roles.add(role.key);
    }
    return {
      items: entries.filter((entry) => entry.rule.status === "active").sort(newestFirst),
      removed: entries.filter((entry) => entry.rule.status === "dropped").sort(newestFirst),
      stages: [...stages].map(([key, name]) => ({ key, name })),
      roles: [...roles].map((key) => ({ key })),
    };
  }

  /**
   * Plan Part K, Task K1: how often the person repeated themself in the last `days` days, in one function or in each
   * function of one team. It counts notes by source. A note that repeats 2 rules counts once.
   */
  async function repeatRate(companyId: string, scope: { businessFunctionId: string } | { teamId: string }, days: number, now = new Date()): Promise<RepeatRate> {
    let fnIds: string[];
    if ("businessFunctionId" in scope) {
      if (!(await findFunction(db, companyId, scope.businessFunctionId))) throw new NotFoundError("This organization has no business function with that id", { businessFunctionId: scope.businessFunctionId });
      fnIds = [scope.businessFunctionId];
    } else {
      if (!(await findTeam(db, companyId, scope.teamId))) throw new NotFoundError("This organization has no team with that id", { teamId: scope.teamId });
      fnIds = (await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, scope.teamId)))).map((fn) => fn.id);
    }
    if (fnIds.length === 0) return { days, notes: 0, repeated: 0 };
    const since = new Date(now.getTime() - days * 86_400_000);
    const [row] = await db
      .select({
        notes: sql<number>`count(distinct ${ruleHits.sourceId})::int`,
        repeated: sql<number>`(count(distinct ${ruleHits.sourceId}) filter (where ${ruleHits.kind} = 'repeat'))::int`,
      })
      .from(ruleHits)
      .where(and(eq(ruleHits.companyId, companyId), inArray(ruleHits.businessFunctionId, fnIds), inArray(ruleHits.kind, NOTE_OUTCOMES), gte(ruleHits.createdAt, since)));
    return { days, notes: row?.notes ?? 0, repeated: row?.repeated ?? 0 };
  }

  /** After the commit: each changed rule is retained as `rule:<key>:v<n>`, and its directive is synced. */
  async function afterChange(note: ReadNote, keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      const found = await currentOf(db, note.companyId, key);
      if (!found) continue;
      const { row, version } = found;
      await deps.memory.retainRule(note.companyId, { key, version, text: row.text, checkQuestion: row.checkQuestion, stageKey: row.stageKey, businessFunctionId: row.businessFunctionId, personId: note.personId, status: row.status });
      await syncDirective(note.companyId, key);
    }
  }

  /**
   * Writes what the answer says, on one transaction, and the hits. Answers the keys of the rules it changed.
   *
   * It checks the answer first. A key in `repeats` or `replaces` that the server did not send is dropped. A stage or
   * a role that the server did not send is null. A rule that changed after the reflect is left out.
   */
  async function apply(note: ReadNote, result: DistillAnswer): Promise<string[]> {
    const { replaces, repeats, stageKey, roleKey } = planOf(note.sent, result);
    const actor: Actor = { kind: "user", id: note.personId };
    const quote: RuleQuote = { sourceId: note.sourceId, taskId: note.taskId, quote: note.sent.note, at: note.at.toISOString() };
    const none = { changed: [] as string[], made: null as string | null };
    const { changed, made } = await db.transaction(async (tx) => {
      // The company lock makes two notes at once change the rules one after the other.
      if (!(await lockCompany(tx, note.companyId))) return none;
      // A slow reflect can outlive its claim. Then another call can write the outcome first, and this call writes nothing.
      if (await hasOutcome(tx, note.companyId, note.sourceId)) return none;
      if (!result.isRule) {
        await writeHit(tx, note, "none", null);
        return none;
      }
      const keys: string[] = [];
      for (const key of repeats) {
        const found = await currentOf(tx, note.companyId, key);
        if (found?.row.status !== "active" || found.row.retiredAt) continue;
        await deps.rules.replaceWithin(tx, note.companyId, found.row.id, actor, (old) => ({ text: old.text, reason: old.reason, act: old.act, setting: old.setting, effect: old.effect, tool: old.tool, source: old.source, status: old.status, timesSaid: old.timesSaid + 1, quotes: [...old.quotes, quote] }));
        await writeHit(tx, note, "repeat", key);
        keys.push(key);
      }
      const dropped: string[] = [];
      for (const key of replaces) {
        const found = await currentOf(tx, note.companyId, key);
        if (found?.row.status !== "active" || found.row.retiredAt) continue;
        await deps.rules.dropWithin(tx, note.companyId, found.row.id, actor, REPLACED_BY_NOTE);
        dropped.push(key);
      }
      if (keys.length > 0 && dropped.length === 0) return { changed: keys, made: null };
      const made = await deps.rules.createWithin(
        tx,
        note.companyId,
        { businessFunctionId: note.businessFunctionId, text: result.rule, reason: null, act: null, setting: null, source: "person", status: "active", stageKey, roleKey, checkQuestion: result.check, quotes: [quote], supersedesRuleKey: dropped[0] ?? null },
        actor,
      );
      // One `replaces` hit names each old rule. The new chain names the first old rule.
      if (dropped.length === 0) await writeHit(tx, note, "new", made.id);
      for (const key of dropped) await writeHit(tx, note, "replaces", key);
      return { changed: [...keys, ...dropped, made.id], made: made.id };
    });
    log.info("a note of the person was distilled", { companyId: note.companyId, sourceId: note.sourceId, isRule: result.isRule, changed: changed.length });
    await afterChange(note, changed);
    const repeated = changed.filter((key) => repeats.includes(key));
    if (repeated.length > 0) deps.reviews?.afterFailures(note.companyId, repeated);
    // Plan Part D, Task D2: a new rule, or a rule that replaces one, is checked against the skills and the plan. A
    // repeat keeps the text, so it is not checked again. The sweep never throws.
    if (made) await deps.sweep?.sweepRule(note.companyId, made);
    return changed;
  }

  /**
   * A reflect error or an apply error keeps the claim, so the sweep tries the note again only when the claim is
   * stale and the wait in `RETRY_AFTER_MS` is over. Each error writes a `tried` hit. The third writes a `failed`
   * hit, which is an outcome, so the note is not tried again.
   */
  async function recordFailedTry(note: ReadNote): Promise<void> {
    await db.transaction(async (tx) => {
      await writeHit(tx, note, "tried", null);
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(ruleHits).where(and(eq(ruleHits.companyId, note.companyId), eq(ruleHits.sourceId, note.sourceId), eq(ruleHits.kind, "tried")));
      if ((row?.n ?? 0) >= MAX_TRIES) await writeHit(tx, note, "failed", null);
    });
  }

  /** True when the note has no failed try, or when the wait after its last failed try is over at `now`. */
  async function dueAt(source: NoteSource, now: Date): Promise<boolean> {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int`, lastMs: sql<number | null>`(extract(epoch from max(${ruleHits.createdAt})) * 1000)::float8` })
      .from(ruleHits)
      .where(and(eq(ruleHits.companyId, source.companyId), eq(ruleHits.sourceId, source.sourceId), eq(ruleHits.kind, "tried")));
    const tries = row?.n ?? 0;
    if (tries === 0 || row?.lastMs == null) return true;
    const wait = RETRY_AFTER_MS[Math.min(tries, RETRY_AFTER_MS.length) - 1]!;
    return now.getTime() >= Number(row.lastMs) + wait;
  }

  /**
   * Distils one note. A note with an outcome, or a note another call claimed, is left alone. A reflect error writes
   * no rule, and the sweep tries the note again later. Answers false when the source is no note of the person, and
   * true otherwise. This never throws.
   */
  async function fromNote(source: NoteSource): Promise<boolean> {
    try {
      const note = await readNote(source);
      if (!note) return false;
      if (await hasOutcome(db, note.companyId, note.sourceId)) return true;
      const claimed = await db
        .insert(ruleHits)
        .values({ id: newId(), companyId: note.companyId, businessFunctionId: note.businessFunctionId, ruleKey: null, sourceId: note.sourceId, kind: "claimed" })
        .onConflictDoNothing()
        .returning({ id: ruleHits.id });
      if (claimed.length === 0) return true;
      let answer: DistillAnswer;
      try {
        const company = await findCompanyById(db, note.companyId);
        const bank = company ? await teamBanks.ofTeamId(company, note.teamId) : null;
        if (!bank) throw new Error("The team of the note has no bank.");
        answer = await distill(bank.hindsight, bank.bankId, note.sent);
      } catch (err) {
        await recordFailedTry(note);
        log.warn("a note of the person was not distilled", { companyId: note.companyId, sourceId: note.sourceId, error: errorOf(err) });
        return true;
      }
      try {
        await apply(note, answer);
      } catch (err) {
        await recordFailedTry(note);
        log.warn("a note of the person did not become a rule", { companyId: note.companyId, sourceId: note.sourceId, error: errorOf(err) });
      }
      return true;
    } catch (err) {
      log.warn("a note of the person did not become a rule", { companyId: source.companyId, sourceId: source.sourceId, error: errorOf(err) });
      return true;
    }
  }

  /**
   * The notes of the person on the tasks that `tasksWhere` keeps: comments, briefs, answers and verdicts with a note.
   * `oldest` and `newest` bound the time the person wrote the note. An answer was written when the person resolved
   * it. Oldest first. A source here can still be no note, such as an answer with no words. `readNote` says that.
   */
  async function noteSources(filter: { companyId?: string; oldest?: Date; newest?: Date; tasksWhere: SQL | undefined }): Promise<Array<NoteSource & { at: Date }>> {
    const { oldest, newest, tasksWhere } = filter;
    const within = (column: PgColumn) => and(oldest ? gte(column, oldest) : undefined, newest ? lte(column, newest) : undefined);
    const ofCompany = (column: PgColumn) => (filter.companyId ? eq(column, filter.companyId) : undefined);
    const comments = await db
      .select({ companyId: taskComments.companyId, id: taskComments.id, at: taskComments.createdAt })
      .from(taskComments)
      .innerJoin(tasks, eq(tasks.id, taskComments.taskId))
      .where(and(ofCompany(taskComments.companyId), eq(taskComments.authorKind, "user"), isNull(taskComments.sourceTrust), within(taskComments.createdAt), tasksWhere));
    // Only a task the person wrote is a brief. A task the server writes for the person has `from_person` false.
    const briefs = await db
      .select({ companyId: tasks.companyId, id: tasks.id, at: tasks.createdAt })
      .from(tasks)
      .where(and(ofCompany(tasks.companyId), eq(tasks.fromPerson, true), eq(tasks.createdByKind, "user"), within(tasks.createdAt), tasksWhere));
    const answers = await db
      .select({ companyId: taskInteractions.companyId, id: taskInteractions.id, at: taskInteractions.resolvedAt })
      .from(taskInteractions)
      .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
      .where(and(ofCompany(taskInteractions.companyId), ne(taskInteractions.kind, "approve"), eq(taskInteractions.resolvedByKind, "user"), isNotNull(taskInteractions.resolvedAt), within(taskInteractions.resolvedAt), tasksWhere));
    const verdicts = await db
      .select({ companyId: taskActivity.companyId, id: taskActivity.id, taskId: taskActivity.taskId, at: taskActivity.createdAt })
      .from(taskActivity)
      .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
      .where(and(ofCompany(taskActivity.companyId), eq(taskActivity.kind, "approval_decided"), eq(taskActivity.actorKind, "user"), sql`coalesce(${taskActivity.data}->>'note', '') <> ''`, within(taskActivity.createdAt), tasksWhere));
    const sources: Array<NoteSource & { at: Date }> = [
      ...comments.map((row) => ({ companyId: row.companyId, sourceId: `comment:${row.id}`, at: row.at })),
      ...briefs.map((row) => ({ companyId: row.companyId, sourceId: `brief:${row.id}`, at: row.at })),
      ...answers.map((row) => ({ companyId: row.companyId, sourceId: `answer:${row.id}`, at: row.at! })),
    ];
    for (const verdict of verdicts) {
      const decisions = await db.select({ id: taskActivity.id }).from(taskActivity).where(and(eq(taskActivity.companyId, verdict.companyId), eq(taskActivity.taskId, verdict.taskId), eq(taskActivity.kind, "approval_decided"))).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
      sources.push({ companyId: verdict.companyId, sourceId: `verdict:${verdict.taskId}:r${decisions.findIndex((row) => row.id === verdict.id) + 1}`, at: verdict.at });
    }
    return sources.sort((a, b) => a.at.getTime() - b.at.getTime() || a.sourceId.localeCompare(b.sourceId));
  }

  /**
   * Plan Part L, Task L4: every note of the person on a task of one function, with no time window, oldest first. A
   * task with no function counts when an agent holds it. The caller reads each note to see its function.
   */
  async function notesOf(companyId: string, functionId: string): Promise<Array<NoteSource & { at: Date }>> {
    return noteSources({ companyId, tasksWhere: or(eq(tasks.businessFunctionId, functionId), and(isNull(tasks.businessFunctionId), eq(tasks.assigneeKind, "agent"))) });
  }

  /** True when the note has an outcome hit. A claim and a failed try are no outcome. */
  const hasOutcomeOf = (source: NoteSource): Promise<boolean> => hasOutcome(db, source.companyId, source.sourceId);

  /**
   * Every 5 minutes: a restart can lose the call after the commit. The sweep finds the notes of the person between
   * 10 minutes and 24 hours old with no outcome, and distils each one. A claim older than 10 minutes with no outcome
   * is stale. The sweep deletes it first.
   */
  async function sweep(now: Date): Promise<number> {
    const newest = new Date(now.getTime() - NOTE_GRACE_MS);
    const oldest = new Date(now.getTime() - NOTE_WINDOW_MS);
    const outcome = alias(ruleHits, "outcome");
    const outcomes = db.select({ one: sql`1` }).from(outcome).where(and(eq(outcome.companyId, ruleHits.companyId), eq(outcome.sourceId, ruleHits.sourceId), notInArray(outcome.kind, NOT_OUTCOMES)));
    await db.delete(ruleHits).where(and(eq(ruleHits.kind, "claimed"), lt(ruleHits.createdAt, newest), notExists(outcomes)));
    // A task with no function counts when an agent holds it. `readNote` then takes the agent's function.
    const ofFunction = or(isNotNull(tasks.businessFunctionId), eq(tasks.assigneeKind, "agent"));
    const sources = await noteSources({ oldest, newest, tasksWhere: ofFunction });
    let distilled = 0;
    for (const source of sources) {
      if (await hasOutcome(db, source.companyId, source.sourceId)) continue;
      if (!(await dueAt(source, now))) continue;
      if (await fromNote(source)) distilled += 1;
    }
    return distilled;
  }

  /**
   * Plan Part D, Task D2: after an edit of the text or the role, the sweep checks the rule again. The old amendments
   * stay live until the new reflect on their skill answers. The caller does not wait for the sweep, because its
   * reflects take seconds. This never throws.
   */
  async function resweepRule(companyId: string, key: string): Promise<void> {
    if (!deps.sweep) return;
    const running = deps.sweep.sweepRule(companyId, key, { edit: true });
    background.add(running);
    void running.finally(() => background.delete(running));
  }

  /** The sweeps that run in the background now. */
  const background = new Set<Promise<unknown>>();
  /** Waits for each sweep that runs in the background, so a test does not reset the tables under one. */
  async function idle(): Promise<void> {
    while (background.size > 0) await Promise.allSettled([...background]);
  }

  /** Plan Part D, Task D2: checks one rule against the skills and the plan. This never throws. */
  async function sweepRule(companyId: string, key: string, options: { edit?: boolean } = {}) {
    return deps.sweep ? deps.sweep.sweepRule(companyId, key, options) : { amendments: 0, planTasks: 0, failed: 0 };
  }

  return { fromNote, apply, readNote, notesOf, hasOutcomeOf, sweep, sweepRule, resweepRule, idle, syncDirective, syncTeamBank, syncAllDirectives, ruleKeyOf, retainCurrent, forgetRule, removeSkillAmendments, restoreSkillAmendments, learned, repeatRate };
}

export type PersonRules = ReturnType<typeof createPersonRules>;
