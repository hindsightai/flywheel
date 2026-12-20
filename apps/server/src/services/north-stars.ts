import { and, asc, eq } from "drizzle-orm";
import { newId, northStarMeasures, northStars, type Database, type Executor } from "@hindsightai/db";
import { pacingOf, type Actor, type NorthStar, type NorthStarRead, type NorthStarSet, type NorthStarValues } from "@hindsightai/shared";
import { retryOnLockConflict } from "../db/errors";
import { findOpenApproveForEffect } from "../repos/interactions";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate, type BusinessFunctionRow, type FunctionLock } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { measuresByKeys } from "../repos/facts";
import { metricSeries, shiftDay } from "./metric-series";
import { dayIn } from "./business-functions";
import { comparableLegacyUnits, isSettled, namedMetric, measureValues, seriesOf, valueOn } from "./measure-value";
import { requireOnTeam } from "./team-lead";
import type { GettingStartedService } from "./getting-started";

/**
 * The north star of a function (PRD 4.1). A function has at most one active north star. A change ends it and writes a
 * new one. It has a line, a fuller text and 1 to 5 measures in order. The triggers and the daily rows read
 * the first measure, which the row keeps as `measureKey`.
 */

/** A north star row with its measures in order. */
export type NorthStarRow = typeof northStars.$inferSelect & { measureKeys: string[] };
/** The fields of a north star that a person or an agent sets. */
export type NorthStarFields = Pick<NorthStarSet, "statement" | "body" | "measureKeys">;

const DAY_MS = 86_400_000;
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const notDeclared = (measureKey: string) => `The function does not declare the measure ${measureKey}. Declare it first with declare_measure, or give a measure the function has.`;

export function toNorthStar(row: NorthStarRow): NorthStar {
  return {
    id: row.id,
    companyId: row.companyId,
    businessFunctionId: row.businessFunctionId,
    statement: row.statement,
    body: row.body,
    measureKeys: row.measureKeys,
    status: row.status,
    confirmedByUserId: row.confirmedByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A proposer should not open parallel optional decisions during initial goal review.
 * Blocking requests, explicit discovery checkpoints and changes to a running team are independent. */
export async function checkOptionalAsk(db: Executor, companyId: string, functionId: string, agentId: string): Promise<void> {
  const open = await findOpenApproveForEffect(db, companyId, "change_north_star", "businessFunctionId", functionId);
  if (open?.status !== "pending" || open.requestedByAgentId !== agentId) return;
  const { subject } = open.payload as { subject?: { kind: string; current?: unknown } };
  if (subject?.kind === "north_star" && subject.current === null) {
    throw new ConflictError("The initial goal is awaiting review. Continue independent work. Revisit optional requests when needed after the decision.", { code: "initial_goal_pending" });
  }
}

export async function activeNorthStarOf(db: Executor, companyId: string, businessFunctionId: string): Promise<NorthStarRow | null> {
  const [row] = await db
    .select()
    .from(northStars)
    .where(and(eq(northStars.companyId, companyId), eq(northStars.businessFunctionId, businessFunctionId), eq(northStars.status, "active")))
    .limit(1);
  if (!row) return null;
  const measures = await db.select({ measureKey: northStarMeasures.measureKey }).from(northStarMeasures).where(eq(northStarMeasures.northStarId, row.id)).orderBy(asc(northStarMeasures.position));
  // The version before this one writes a north star with no measure rows. Such a row has the one measure it names.
  return { ...row, measureKeys: measures.length > 0 ? measures.map((measure) => measure.measureKey) : [row.measureKey] };
}

/** A 400 that names the field when the function does not declare the measure. */
export async function requireDeclaredMeasure(db: Executor, companyId: string, businessFunctionId: string, measureKey: string): Promise<void> {
  const [measure] = await measuresByKeys(db, businessFunctionId, [measureKey]);
  if ((!measure || measure.companyId !== companyId) && !await namedMetric(db, companyId, businessFunctionId, measureKey)) throw new ValidationError(notDeclared(measureKey), { field: "measureKey", measureKey });
}

/** Each measure of a north star is one the function declares. */
export async function requireDeclaredMeasures(db: Executor, companyId: string, businessFunctionId: string, measureKeys: readonly string[]): Promise<void> {
  for (const measureKey of measureKeys) await requireDeclaredMeasure(db, companyId, businessFunctionId, measureKey);
}

/** The body as the row keeps it: trimmed, and null when it has no text. */
const bodyOf = (body: string | null): string | null => body?.trim() || null;

/** True when the active north star has these fields already. */
/** A north star as the card shows it, with the name of each measure. A measure the function no longer declares shows its key. */
export async function northStarShown(tx: Executor, businessFunctionId: string, star: Pick<NorthStarFields, "statement" | "body" | "measureKeys">) {
  const declared = await measuresByKeys(tx, businessFunctionId, [...star.measureKeys]);
  return { statement: star.statement, body: star.body?.trim() || null, measures: star.measureKeys.map((key) => ({ key, name: declared.find((measure) => measure.key === key)?.name ?? key })) };
}

export const sameNorthStar = (row: NorthStarRow | null, fields: NorthStarFields): boolean =>
  !!row &&
  row.statement === fields.statement.trim() &&
  row.body === bodyOf(fields.body) &&
  row.measureKeys.length === fields.measureKeys.length &&
  row.measureKeys.every((key, index) => key === fields.measureKeys[index]);

/**
 * The write of a north star, for the person, for an agent with no rule that holds it, and for the yes to a held change.
 * It locks the function row, so two writes run one after the other. It ends the active north star and writes the new
 * one. Fields equal to the active north star change nothing. Null when the function no longer exists. The setup answer
 * path passes `no key update` as the lock.
 *
 * A north star is written only once it is confirmed, so a function with an active north star has a confirmed one.
 * `by` is who made the write happen. The row keeps a person: the boss who set it, approved it or picked its goal on
 * the Start form. It keeps nobody when no rule asked the boss, which is an agent's own change or a request that a
 * dropped rule let go. A change the boss has not answered stays in its request.
 */
export async function setNorthStarWithin(tx: Executor, companyId: string, businessFunctionId: string, fields: NorthStarFields, by: Actor, lock: FunctionLock = "update"): Promise<NorthStar | null> {
  const fn = await findFunctionForUpdate(tx, companyId, businessFunctionId, lock);
  if (!fn) return null;
  await requireDeclaredMeasures(tx, companyId, fn.id, fields.measureKeys);
  const active = await activeNorthStarOf(tx, companyId, fn.id);
  if (active && sameNorthStar(active, fields)) return toNorthStar(active);
  const now = new Date();
  if (active) await tx.update(northStars).set({ status: "ended", updatedAt: now }).where(eq(northStars.id, active.id));
  const [row] = await tx
    .insert(northStars)
    .values({ id: newId(), companyId, businessFunctionId: fn.id, statement: fields.statement.trim(), body: bodyOf(fields.body), measureKey: fields.measureKeys[0]!, status: "active", confirmedByUserId: by.kind === "user" ? by.id : null, createdAt: now, updatedAt: now })
    .returning();
  await tx.insert(northStarMeasures).values(fields.measureKeys.map((measureKey, position) => ({ northStarId: row!.id, position, measureKey })));
  return toNorthStar({ ...row!, measureKeys: [...fields.measureKeys] });
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The trend of a measure from its series over `trendDays`: the slope from the first to the last point, per day. Null with fewer than 2 days. */
export function trendOf(series: ReadonlyArray<{ day: string; value: number }>): number | null {
  const first = series[0];
  const last = series[series.length - 1];
  const span = first && last ? daysBetween(first.day, last.day) : 0;
  return first && last && span > 0 ? (last.value - first.value) / span : null;
}

/**
 * The values of one north star at `now`, from settled readings (PRD 4.1). One entry for each measure, in order. The
 * day comes from the first measure. The trend covers the last `days`, else the function's `trendDays`.
 */
export async function northStarValuesWithin(db: Executor, companyId: string, fn: Pick<BusinessFunctionRow, "id" | "pacing">, northStar: Pick<NorthStar, "measureKeys">, now: Date, days?: number): Promise<NorthStarValues> {
  const trendDays = days ?? pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing).trendDays;
  let day = dayIn("UTC", now);
  const measures: NorthStarValues["measures"] = [];
  for (const [index, measureKey] of northStar.measureKeys.entries()) {
    const def = await namedMetric(db, companyId, fn.id, measureKey);
    if (def) {
      const to = dayIn(def.kpi.calculation!.timezone, now);
      const result = await metricSeries(db, def.measure, def.kpi, { companyId, functionId: fn.id, asOf: now, from: shiftDay(to, 1 - trendDays), to });
      if (index === 0) day = to;
      measures.push({ measureKey, current: result.metric.headline?.value ?? null, trend: trendOf(result.points.flatMap(p => p.value === null ? [] : [{ day: p.day, value: p.value }])) });
      continue;
    }
    const loaded = await measureValues(db, companyId, fn.id, measureKey);
    if (!loaded) {
      measures.push({ measureKey, current: null, trend: null });
      continue;
    }
    if (index === 0) day = dayIn(loaded.timezone, now);
    const from = new Date(now.getTime() - trendDays * DAY_MS);
    const series = seriesOf(loaded.readings, loaded.combine, from, now, now, loaded.timezone);
    measures.push({ measureKey, current: valueOn(loaded.readings, loaded.combine, now, (reading, settleDays) => isSettled(reading, settleDays, now)), trend: comparableLegacyUnits(loaded, from, now) ? trendOf(series) : null });
  }
  return { day, measures };
}

export interface NorthStarServiceDeps {
  db: Database;
  log: Logger;
  /** Part 3: a confirmed north star ends the function's discovery step. */
  gettingStarted?: Pick<GettingStartedService, "northStarConfirmedWithin"> | undefined;
  now?: () => Date;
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
  async function valuesOf(companyId: string, businessFunctionId: string, northStar: Pick<NorthStar, "measureKeys">, now: Date = clock()): Promise<NorthStarValues> {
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

    /** The person sets the north star. It takes effect at once, and the person is who confirmed it. */
    async set(companyId: string, businessFunctionId: string, input: NorthStarSet, by: Actor): Promise<NorthStar> {
      await requireFunction(companyId, businessFunctionId);
      const set = await retryOnLockConflict(() => db.transaction(async (tx) => {
        const written = await setNorthStarWithin(tx, companyId, businessFunctionId, input, by);
        if (written) await deps.gettingStarted?.northStarConfirmedWithin(tx, companyId, businessFunctionId, by);
        return written;
      }));
      if (!set) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
      log.info("the person set the north star", { companyId, businessFunctionId, northStarId: set.id, measureKeys: set.measureKeys });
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
