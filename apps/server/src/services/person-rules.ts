import { businessFunctions, ruleHits, rules, type Database } from "@hindsight-os/db";
import type { LearnedRuleList, RepeatRate } from "@hindsight-os/shared";
import { and, asc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import { findFunction } from "../repos/business-functions";
import { findTeam } from "../repos/teams";
import { withOffers } from "./rule-holds";
import { REPLACED_BY_NOTE } from "./rules";

/** The Removed section lists a rule the person removed for this long. */
export const REMOVED_SHOWN_MS = 30 * 24 * 60 * 60_000;
/** Plan Part K, Task K1: the hits that make a note count in the repeat rate. A failed check is no note. */
const NOTE_OUTCOMES = ["new", "repeat", "replaces", "none"];

/** What the rules page reads about the rules that came from notes of the person. */
export function createPersonRules(deps: { db: Database }) {
  const { db } = deps;

  /**
   * The person rules of the team that the person removed in the last 30 days. Each one quotes a note. A rule that a
   * later note replaced is left out. The rules of the team's functions and the organization rules count. The rule
   * whose chain started last comes first.
   */
  async function learned(companyId: string, teamId: string, now = new Date()): Promise<LearnedRuleList> {
    if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("This organization has no team with that id", { teamId });
    const fnIds = (await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)))).map((fn) => fn.id);
    const ofTeam = fnIds.length > 0 ? or(isNull(rules.businessFunctionId), inArray(rules.businessFunctionId, fnIds)) : isNull(rules.businessFunctionId);
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), eq(rules.source, "person"), isNull(rules.retiredAt), eq(rules.status, "dropped"), ofTeam))
      .orderBy(asc(rules.createdAt), asc(rules.id));
    const since = now.getTime() - REMOVED_SHOWN_MS;
    const shown = rows.filter((row) => row.quotes.length > 0 && row.createdAt.getTime() >= since && row.reason !== REPLACED_BY_NOTE);
    const apiRows = await withOffers(db, companyId, shown);
    // One read of the chains, so the list makes no query for each row.
    const links = await db.select({ id: rules.id, replacesRuleId: rules.replacesRuleId, createdAt: rules.createdAt }).from(rules).where(eq(rules.companyId, companyId));
    const linkOf = new Map(links.map((link) => [link.id, link]));
    const firstOf = (id: string) => {
      let first = linkOf.get(id)!;
      for (let earlier = first.replacesRuleId ? linkOf.get(first.replacesRuleId) : undefined; earlier; earlier = earlier.replacesRuleId ? linkOf.get(earlier.replacesRuleId) : undefined) first = earlier;
      return first;
    };
    const entries = shown.map((row, index) => ({ first: firstOf(row.id), rule: apiRows[index]! }));
    entries.sort((a, b) => b.first.createdAt.getTime() - a.first.createdAt.getTime());
    return { removed: entries.map((entry) => ({ key: entry.first.id, rule: entry.rule })) };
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

  return { learned, repeatRate };
}

export type PersonRules = ReturnType<typeof createPersonRules>;
