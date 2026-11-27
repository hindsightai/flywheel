import { and, asc, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { actSamples, pipelineStages, rules, tasks, type Executor } from "@hindsight-os/db";
import type { Rule } from "@hindsight-os/shared";

export type RuleRow = typeof rules.$inferSelect;
export type NewRuleRow = typeof rules.$inferInsert;

/** The row as the API shape, without the offers. The offers are worked out from the count, and `services/rule-holds.ts` holds them. */
export type RuleRecord = Omit<Rule, "offers" | "offer">;

export function toRule(row: RuleRow): RuleRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    text: row.text,
    reason: row.reason,
    act: row.act,
    setting: row.setting,
    effect: row.effect,
    tool: row.tool ?? null,
    source: row.source,
    status: row.status,
    cleanInARow: row.cleanInARow,
    changesAsked: row.changesAsked,
    lastOfferedAt: row.lastOfferedAt?.toISOString() ?? null,
    stageKey: row.stageKey,
    roleKey: row.roleKey,
    checkQuestion: row.checkQuestion,
    timesSaid: row.timesSaid,
    quotes: row.quotes,
    supersedesRuleKey: row.supersedesRuleKey,
    replacesRuleId: row.replacesRuleId,
    retiredAt: row.retiredAt?.toISOString() ?? null,
    createdBy: { kind: row.createdByKind, id: row.createdById },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertRule(db: Executor, row: NewRuleRow): Promise<RuleRow> {
  const [inserted] = await db.insert(rules).values(row).returning();
  if (!inserted) throw new Error("insert into rules returned no row");
  return inserted;
}

/** One row, by its id. Always scoped by organization: another organization's rule is not found. */
export async function findRule(db: Executor, companyId: string, id: string): Promise<RuleRow | null> {
  const [row] = await db
    .select()
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id)))
    .limit(1);
  return row ?? null;
}

/** The row that replaces this row, or null when this row is the current one. */
export async function findReplacement(db: Executor, companyId: string, id: string): Promise<RuleRow | null> {
  const [row] = await db
    .select()
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.replacesRuleId, id)))
    .limit(1);
  return row ?? null;
}

/** The current row of the chain whose key is `key`, and how many rows the chain has. Null when no rule has this key. */
export async function findCurrentOfKey(db: Executor, companyId: string, key: string): Promise<{ row: RuleRow; version: number } | null> {
  let row = await findRule(db, companyId, key);
  if (!row) return null;
  let version = 1;
  for (let next = await findReplacement(db, companyId, row.id); next; next = await findReplacement(db, companyId, next.id)) {
    row = next;
    version += 1;
  }
  return { row, version };
}

/** The key of the chain that a row belongs to: the id of the first row of the chain. */
export async function keyOfRule(db: Executor, companyId: string, row: RuleRow): Promise<string> {
  let first = row;
  while (first.replacesRuleId) {
    const earlier = await findRule(db, companyId, first.replacesRuleId);
    if (!earlier) break;
    first = earlier;
  }
  return first.id;
}

/**
 * Plan Part F, Task F2: when the rule last changed. A row that keeps the text, the check, the stage and the role of
 * the row before it does not change the rule. A repeat of the person writes such a row, and so does a restore.
 */
export async function lastChangeOf(db: Executor, companyId: string, row: RuleRow): Promise<Date> {
  let start = row;
  while (start.replacesRuleId) {
    const earlier = await findRule(db, companyId, start.replacesRuleId);
    if (!earlier || earlier.text !== start.text || earlier.checkQuestion !== start.checkQuestion || earlier.stageKey !== start.stageKey || earlier.roleKey !== start.roleKey) break;
    start = earlier;
  }
  return start.createdAt;
}

/**
 * The current rows that are active or proposed.
 *
 * With a function, the list holds that function's rules and the rules for every team. Without one, it holds all.
 */
export async function listCurrentRules(db: Executor, companyId: string, businessFunctionId?: string): Promise<RuleRow[]> {
  const where: SQL[] = [eq(rules.companyId, companyId), isNull(rules.retiredAt), inArray(rules.status, ["active", "proposed"])];
  if (businessFunctionId) where.push(or(isNull(rules.businessFunctionId), eq(rules.businessFunctionId, businessFunctionId))!);
  return db
    .select()
    .from(rules)
    .where(and(...where))
    .orderBy(asc(rules.createdAt), asc(rules.id));
}

/** Set `retiredAt` on the current row. Null when a later row already replaced it. */
export async function retireRule(db: Executor, companyId: string, id: string, at: Date): Promise<RuleRow | null> {
  const [row] = await db
    .update(rules)
    .set({ retiredAt: at, updatedAt: at })
    .where(and(eq(rules.companyId, companyId), eq(rules.id, id), isNull(rules.retiredAt)))
    .returning();
  return row ?? null;
}

/**
 * The current, active rules that hold one act for one function: the function's own rules and the rules for every team.
 * Only rules with effect `hold` hold. An allow rule never holds, even when an old row names an act.
 * A list of functions gives the rules of each of them, so a caller can hold an act when any of them holds it.
 * With no function, only the rules for every team.
 */
/** No rule ignored. A read of what a stop lets go ahead ignores the rows of the rule it would stop. */
export const NO_RULES: ReadonlySet<string> = new Set();

/** Leaves out the rows a read ignores. */
const notIgnored = (ignore: ReadonlySet<string>): SQL | undefined => (ignore.size === 0 ? undefined : notInArray(rules.id, [...ignore]));

export async function listHoldingRules(db: Executor, companyId: string, businessFunctionIds: string | readonly string[] | null, act: NonNullable<RuleRow["act"]>, ignore: ReadonlySet<string> = NO_RULES): Promise<RuleRow[]> {
  const ids = businessFunctionIds === null ? [] : typeof businessFunctionIds === "string" ? [businessFunctionIds] : [...businessFunctionIds];
  return db
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.companyId, companyId),
        isNull(rules.retiredAt),
        eq(rules.status, "active"),
        eq(rules.effect, "hold"),
        eq(rules.act, act),
        ids.length === 0 ? isNull(rules.businessFunctionId) : or(isNull(rules.businessFunctionId), inArray(rules.businessFunctionId, ids)),
        notIgnored(ignore),
      ),
    )
    .orderBy(asc(rules.createdAt), asc(rules.id));
}

/**
 * The current, active allow rules that let this tool through: the rules of each function in the list and the rules for
 * every team. With an empty list, only the rules for every team. Oldest first.
 *
 * A rule matches when it names the application, and its connection and tool name are null or equal to the call's.
 * A Composio tool name matches in any case, because Composio slugs reach the server in more than one case.
 * With a null tool name, only a rule for every tool of the application or the connection matches.
 */
export async function listAllowingRules(
  db: Executor,
  companyId: string,
  businessFunctionIds: readonly string[],
  tool: { applicationKey: string; connectionId: string; toolName: string | null },
  ignore: ReadonlySet<string> = NO_RULES,
): Promise<RuleRow[]> {
  return db
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.companyId, companyId),
        isNull(rules.retiredAt),
        eq(rules.status, "active"),
        eq(rules.effect, "allow"),
        sql`${rules.tool}->>'applicationKey' = ${tool.applicationKey}`,
        sql`(${rules.tool}->>'connectionId' IS NULL OR ${rules.tool}->>'connectionId' = ${tool.connectionId})`,
        tool.toolName === null
          ? sql`${rules.tool}->>'toolName' IS NULL`
          : tool.applicationKey === "composio"
            ? sql`(${rules.tool}->>'toolName' IS NULL OR upper(${rules.tool}->>'toolName') = upper(${tool.toolName}))`
            : sql`(${rules.tool}->>'toolName' IS NULL OR ${rules.tool}->>'toolName' = ${tool.toolName})`,
        businessFunctionIds.length === 0 ? isNull(rules.businessFunctionId) : or(isNull(rules.businessFunctionId), inArray(rules.businessFunctionId, [...businessFunctionIds])),
        notIgnored(ignore),
      ),
    )
    .orderBy(asc(rules.createdAt), asc(rules.id));
}

/** One approval with no change asked. The count the offer rests on goes up by one. Null when a later row replaced it. */
export async function countOneClean(db: Executor, id: string, approvedTool?: RuleRow["lastApprovedTool"]): Promise<RuleRow | null> {
  const [row] = await db
    .update(rules)
    .set({ cleanInARow: sql`${rules.cleanInARow} + 1`, ...(approvedTool !== undefined ? { lastApprovedTool: approvedTool } : {}), updatedAt: new Date() })
    .where(and(eq(rules.id, id), isNull(rules.retiredAt)))
    .returning();
  return row ?? null;
}

/** One change asked, or one refusal. The count in a row goes back to zero. Null when a later row replaced it. */
export async function countOneChange(db: Executor, id: string): Promise<RuleRow | null> {
  const [row] = await db
    .update(rules)
    .set({ cleanInARow: 0, changesAsked: sql`${rules.changesAsked} + 1`, updatedAt: new Date() })
    .where(and(eq(rules.id, id), isNull(rules.retiredAt)))
    .returning();
  return row ?? null;
}

/**
 * Part E1: one more act of this kind seen by the hold rules of one scope. Returns the new count, which is the place of
 * the act in the sample. `scope` is a function id, or `organization`.
 */
export async function countOneAct(db: Executor, companyId: string, act: NonNullable<RuleRow["act"]>, scope: string): Promise<number> {
  const [row] = await db
    .insert(actSamples)
    .values({ companyId, act, scope, seen: 1 })
    .onConflictDoUpdate({ target: [actSamples.companyId, actSamples.act, actSamples.scope], set: { seen: sql`${actSamples.seen} + 1`, updatedAt: new Date() } })
    .returning({ seen: actSamples.seen });
  if (!row) throw new Error("the count of acts returned no row");
  return row.seen;
}

/**
 * Part E1: an act that took a place did not happen, so its place goes back. Only the last place goes back: when a later
 * act took the next place, the count stays, and the sample skips one place.
 */
export async function giveBackOneAct(db: Executor, companyId: string, act: NonNullable<RuleRow["act"]>, scope: string, place: number): Promise<void> {
  await db
    .update(actSamples)
    .set({ seen: sql`${actSamples.seen} - 1`, updatedAt: new Date() })
    .where(and(eq(actSamples.companyId, companyId), eq(actSamples.act, act), eq(actSamples.scope, scope), eq(actSamples.seen, place)));
}

/** A person declined the offer. The product waits before it asks again. Null when a later row replaced it. */
export async function markOffered(db: Executor, id: string, at: Date): Promise<RuleRow | null> {
  const [row] = await db.update(rules).set({ lastOfferedAt: at, updatedAt: at }).where(and(eq(rules.id, id), isNull(rules.retiredAt))).returning();
  return row ?? null;
}

/** The stage of the task and the role of the agent that a run has. Null: the run has none. */
export interface RunScope {
  stageKey: string | null;
  roleKey: string | null;
}

/**
 * Plan Part E, Task E1: true when a rule binds a run of this stage and role. A rule with no stage binds every stage,
 * and a rule with no role binds every role. A rule with a stage binds no run without a stage, such as a check-in.
 */
export const bindsRun = (rule: { stageKey: string | null; roleKey: string | null }, scope: RunScope): boolean =>
  (rule.stageKey === null || rule.stageKey === scope.stageKey) && (rule.roleKey === null || rule.roleKey === scope.roleKey);

/** The key of a stage, by its id. Null when no stage has the id. */
export async function stageKeyOf(db: Executor, companyId: string, stageId: string): Promise<string | null> {
  return (await stageOfRun(db, companyId, stageId))?.key ?? null;
}

/** The key and the skill of a stage, as a run reads them. Null for no such stage. */
export async function stageOfRun(db: Executor, companyId: string, stageId: string): Promise<{ key: string; skillId: string | null } | null> {
  const [row] = await db.select({ key: pipelineStages.key, skillId: pipelineStages.skillId }).from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.id, stageId))).limit(1);
  return row ?? null;
}

/** The key of the stage of a task's work product. Null for a task with no stage, or no such task. */
export async function stageKeyOfTask(db: Executor, companyId: string, taskId: string): Promise<string | null> {
  const [row] = await db.select({ stageId: tasks.workProductStageId }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
  return row?.stageId ? stageKeyOf(db, companyId, row.stageId) : null;
}

/**
 * The current, active rules that bind an agent: the rules of each function in the list and the rules for every team.
 * With an empty list, only the rules for every team. The run prompt shows these. With `scope`, a rule with a stage or
 * a role is in the list only when `bindsRun` holds for it.
 */
export async function listActiveRules(db: Executor, companyId: string, businessFunctionIds: readonly string[], scope?: RunScope): Promise<RuleRow[]> {
  const ofScope = (column: typeof rules.stageKey | typeof rules.roleKey, key: string | null) => (key === null ? isNull(column) : or(isNull(column), eq(column, key)));
  return db
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.companyId, companyId),
        isNull(rules.retiredAt),
        eq(rules.status, "active"),
        businessFunctionIds.length === 0 ? isNull(rules.businessFunctionId) : or(isNull(rules.businessFunctionId), inArray(rules.businessFunctionId, [...businessFunctionIds])),
        ...(scope ? [ofScope(rules.stageKey, scope.stageKey), ofScope(rules.roleKey, scope.roleKey)] : []),
      ),
    )
    .orderBy(asc(rules.createdAt), asc(rules.id));
}

/** How many proposals of one agent wait for the person in this organization. */
export async function countOpenProposals(db: Executor, companyId: string, agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.status, "proposed"), isNull(rules.retiredAt), eq(rules.createdByKind, "agent"), eq(rules.createdById, agentId)));
  return row?.n ?? 0;
}

