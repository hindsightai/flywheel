import { and, eq } from "drizzle-orm";
import { newId, northStars, type Database, type Executor } from "@hindsight-os/db";
import { pacingOf, type NorthStar, type NorthStarRead, type NorthStarSet, type NorthStarValues } from "@hindsight-os/shared";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow, type FunctionLock } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { measuresByKeys } from "../repos/facts";
import { dayIn } from "./business-functions";
import { isSettled, measureValues, seriesOf, valueOn } from "./measure-value";
import type { MemoryService } from "./memory";
import { requireOnTeam } from "./team-lead";

/** The north star of a function (PRD 4.1). A function has at most one active north star. A change ends it and writes a new one. */

type NorthStarRow = typeof northStars.$inferSelect;
/** The fields of a north star that a person or an agent sets. */
export type NorthStarFields = Pick<NorthStarSet, "statement" | "measureKey" | "doneValue">;

const DAY_MS = 86_400_000;
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const NOT_DECLARED = "The function does not declare this measure. Declare it first, or give a measure the function has.";

export function toNorthStar(row: NorthStarRow): NorthStar {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    statement: row.statement,
    measureKey: row.measureKey,
    doneValue: row.doneValue,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function activeNorthStarOf(db: Executor, companyId: string, businessFunctionId: string): Promise<NorthStarRow | null> {
  const [row] = await db
    .select()
    .from(northStars)
    .where(and(eq(northStars.companyId, companyId), eq(northStars.businessFunctionId, businessFunctionId), eq(northStars.status, "active")))
    .limit(1);
  return row ?? null;
}

/** A 400 that names the field when the function does not declare the measure. */
export async function requireDeclaredMeasure(db: Executor, companyId: string, businessFunctionId: string, measureKey: string): Promise<void> {
  const [measure] = await measuresByKeys(db, businessFunctionId, [measureKey]);
  if (!measure || measure.companyId !== companyId) throw new ValidationError(NOT_DECLARED, { field: "measureKey", measureKey });
}

/** True when the active north star has these fields already. */
export const sameNorthStar = (row: NorthStarRow | null, fields: NorthStarFields): boolean =>
  !!row && row.statement === fields.statement.trim() && row.measureKey === fields.measureKey && row.doneValue === (fields.doneValue ?? null);

/**
 * The write of a north star, for the person, for an agent with no rule that holds it, and for the yes to a held change.
 * It locks the function row, so two writes run one after the other. It ends the active north star and writes the new
 * one. Fields equal to the active north star change nothing. Null when the function no longer exists. The setup answer
 * path passes `no key update` as the lock.
 */
export async function setNorthStarWithin(tx: Executor, companyId: string, businessFunctionId: string, fields: NorthStarFields, lock: FunctionLock = "update"): Promise<NorthStar | null> {
  const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId, lock);
  if (!fn) return null;
  await requireDeclaredMeasure(tx, companyId, fn.id, fields.measureKey);
  const active = await activeNorthStarOf(tx, companyId, fn.id);
  if (active && sameNorthStar(active, fields)) return toNorthStar(active);
  const now = new Date();
  if (active) await tx.update(northStars).set({ status: "ended", updatedAt: now }).where(eq(northStars.id, active.id));
  const [row] = await tx
    .insert(northStars)
    .values({ id: newId(), companyId, businessFunctionId: fn.id, statement: fields.statement.trim(), measureKey: fields.measureKey, doneValue: fields.doneValue ?? null, status: "active", createdAt: now, updatedAt: now })
    .returning();
  return toNorthStar(row!);
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The values of a north star from the series of its measure over `trendDays`. `trend` is the slope from the first to
 * the last point, per day. `projectedDoneOn` is today plus the days `current` needs to reach `doneValue` at `trend`.
 * It is null when the trend does not move toward the done value.
 */
export function northStarValuesOf(series: ReadonlyArray<{ day: string; value: number }>, current: number | null, doneValue: number | null, today: string): NorthStarValues {
  const first = series[0];
  const last = series[series.length - 1];
  const span = first && last ? daysBetween(first.day, last.day) : 0;
  const trend = first && last && span > 0 ? (last.value - first.value) / span : null;
  let projectedDoneOn: string | null = null;
  if (doneValue !== null && current !== null) {
    const gap = doneValue - current;
    if (gap === 0) projectedDoneOn = today;
    // Past the done value and moving away, the gap and the trend have opposite signs. No day is projected then.
    else if (trend !== null && trend !== 0 && Math.sign(gap) === Math.sign(trend)) projectedDoneOn = addDays(today, Math.ceil(gap / trend));
  }
  return { day: today, current, trend, projectedDoneOn };
}

/** The values of one north star at `now`, from settled readings over the function's `trendDays` (PRD 4.1). */
export async function northStarValuesWithin(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id" | "pacing">, northStar: Pick<NorthStar, "measureKey" | "doneValue">, now: Date): Promise<NorthStarValues> {
  const { trendDays } = pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing);
  const loaded = await measureValues(db, companyId, fn.id, northStar.measureKey);
  if (!loaded) return northStarValuesOf([], null, northStar.doneValue, dayIn("UTC", now));
  const series = seriesOf(loaded.readings, loaded.combine, new Date(now.getTime() - trendDays * DAY_MS), now, now, loaded.timezone);
  const current = valueOn(loaded.readings, loaded.combine, now, (reading, settleDays) => isSettled(reading, settleDays, now));
  return northStarValuesOf(series, current, northStar.doneValue, dayIn(loaded.timezone, now));
}

export interface NorthStarServiceDeps {
  db: Database;
  log: Logger;
  now?: () => Date;
  /** PRD 4.15.1: a new north star goes to the team's memory after the commit. */
  memory?: Pick<MemoryService, "retainNorthStar"> | undefined;
}

export function createNorthStarService(deps: NorthStarServiceDeps) {
  const { db, log } = deps;
  const clock = deps.now ?? (() => new Date());

  async function requireFunction(companyId: string, businessFunctionId: string) {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
    return fn;
  }

  /** The values of one north star today, from settled readings over the function's `trendDays`. */
  async function valuesOf(companyId: string, businessFunctionId: string, northStar: Pick<NorthStar, "measureKey" | "doneValue">, now: Date = clock()): Promise<NorthStarValues> {
    const fn = await requireFunction(companyId, businessFunctionId);
    return northStarValuesWithin(db, companyId, fn, northStar, now);
  }

  return {
    valuesOf,

    /** The active north star of a function, or null. */
    async get(companyId: string, businessFunctionId: string): Promise<NorthStar | null> {
      await requireFunction(companyId, businessFunctionId);
      const row = await activeNorthStarOf(db, companyId, businessFunctionId);
      return row ? toNorthStar(row) : null;
    },

    /** The person sets the north star. It takes effect at once. `personId` names the person in the memory. */
    async set(companyId: string, businessFunctionId: string, input: NorthStarSet, personId: string | null = null): Promise<NorthStar> {
      await requireFunction(companyId, businessFunctionId);
      const before = await activeNorthStarOf(db, companyId, businessFunctionId);
      const set = await db.transaction((tx) => setNorthStarWithin(tx, companyId, businessFunctionId, input));
      if (!set) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
      if (set.id !== before?.id) void deps.memory?.retainNorthStar({ companyId, agentId: null, personId, northStar: set, reason: null });
      log.info("the person set the north star", { companyId, businessFunctionId, northStarId: set.id, measureKey: set.measureKey });
      return set;
    },

    /** What an agent of the team reads. An agent of another team gets 403. */
    async readForAgent(companyId: string, agentId: string, businessFunctionId: string): Promise<NorthStarRead> {
      await requireFunction(companyId, businessFunctionId);
      await requireOnTeam(db, companyId, businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId, agentId }));
      const row = await activeNorthStarOf(db, companyId, businessFunctionId);
      if (!row) return { northStar: null, values: null };
      const northStar = toNorthStar(row);
      return { northStar, values: await valuesOf(companyId, businessFunctionId, northStar) };
    },
  };
}

export type NorthStarService = ReturnType<typeof createNorthStarService>;
