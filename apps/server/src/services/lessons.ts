import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { agents, lessonSets, lessons, newId, skills, type Database, type Executor } from "@hindsight-os/db";
import type { LessonAuthority } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";

/**
 * Spec §3: the lessons of a skill or of an agent, with their versions.
 *
 * Each change makes a new lesson set. A set is `proposed`, `active`, `inactive` or `reverted`. One set of a target is
 * active at a time. The lessons of a set never change.
 */

/** A lesson belongs to one skill or to one agent. */
export type LessonTarget = { skillId: string } | { agentId: string };

/** A lesson as the skill loop writes it. The service gives it its position. */
export interface NewLesson {
  text: string;
  authority: LessonAuthority;
  sourceInputIds?: string[];
  timesRepeated?: number;
  timesMissed?: number;
  missedInARow?: number;
  /** The key of the lesson this row continues: a copy into a new version, or an edit. With no key, the row starts a new lesson. */
  key?: string;
  /**
   * A merge: the keys of the lessons this one replaces. The merge gets a new key. With no counts given, it carries
   * the sums of the replaced lessons' counts, and the union of their sources.
   */
  replacesKeys?: string[];
}

/** Plan Task D2: the review failures of the skill's last work products before a set. The revert of Task D3 reads them. */
export interface SetBaseline {
  baselineFailures?: number;
  baselineCount?: number;
}

/** A lesson's key. A row written before keys has none, and its own id is its key. */
export const keyOf = (row: { id: string; lessonKey: string | null }) => row.lessonKey ?? row.id;
/** The SQL of a row's key, for a read by key. */
const keyColumn = sql<string>`coalesce(${lessons.lessonKey}, ${lessons.id})`;

/** A revert is a new version that copies version `n`. */
const revertReason = (versionNumber: number) => `revert:${versionNumber}`;

const targetColumns = (target: LessonTarget) => ("skillId" in target ? { skillId: target.skillId, agentId: null } : { skillId: null, agentId: target.agentId });
const setsOf = (companyId: string, target: LessonTarget) =>
  and(eq(lessonSets.companyId, companyId), "skillId" in target ? eq(lessonSets.skillId, target.skillId) : eq(lessonSets.agentId, target.agentId));

/** The active lessons of many skills, in order, by skill id. */
export async function activeLessonsOfSkills(exec: Executor, companyId: string, skillIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (skillIds.length === 0) return out;
  const rows = await exec
    .select({ skillId: lessonSets.skillId, text: lessons.text })
    .from(lessons)
    .innerJoin(lessonSets, eq(lessonSets.id, lessons.setId))
    .where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.status, "active"), inArray(lessonSets.skillId, [...skillIds])))
    .orderBy(asc(lessons.position), asc(lessons.createdAt));
  for (const row of rows) {
    if (!row.skillId) continue;
    out.set(row.skillId, [...(out.get(row.skillId) ?? []), row.text]);
  }
  return out;
}

export interface LessonServiceDeps {
  db: Database;
}

export function createLessonService(deps: LessonServiceDeps) {
  const { db } = deps;

  async function requireTarget(exec: Executor, companyId: string, target: LessonTarget): Promise<void> {
    const found =
      "skillId" in target
        ? await exec.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, target.skillId))).limit(1)
        : await exec.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, target.agentId))).limit(1);
    if (found.length === 0) throw new NotFoundError("skillId" in target ? "Skill not found" : "Agent not found", target);
  }

  /** Locks the target's row, so two changes of one target take their version numbers one after the other. */
  async function lockTarget(tx: Executor, companyId: string, target: LessonTarget): Promise<void> {
    if ("skillId" in target) await tx.execute(sql`select 1 from ${skills} where ${skills.companyId} = ${companyId} and ${skills.id} = ${target.skillId} for update`);
    else await tx.execute(sql`select 1 from ${agents} where ${agents.companyId} = ${companyId} and ${agents.id} = ${target.agentId} for update`);
  }

  async function activeSet(exec: Executor, companyId: string, target: LessonTarget) {
    const [row] = await exec.select().from(lessonSets).where(and(setsOf(companyId, target), eq(lessonSets.status, "active"))).limit(1);
    return row ?? null;
  }

  async function lessonsOfSet(exec: Executor, setId: string) {
    return exec.select().from(lessons).where(eq(lessons.setId, setId)).orderBy(asc(lessons.position), asc(lessons.createdAt));
  }

  /** The newest row of each key: what a merge carries from the lessons it replaces. */
  async function latestOf(exec: Executor, companyId: string, keys: readonly string[]) {
    const rows = await exec.select().from(lessons).where(and(eq(lessons.companyId, companyId), inArray(keyColumn, [...keys]))).orderBy(desc(lessons.createdAt), desc(lessons.id));
    const newest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!newest.has(keyOf(row))) newest.set(keyOf(row), row);
    return [...newest.values()];
  }

  /** Writes a set and its lessons, on the caller's transaction. The caller holds the lock of the target. */
  async function writeSet(
    tx: Executor,
    companyId: string,
    target: LessonTarget,
    list: readonly NewLesson[],
    reason: string | null,
    status: "proposed" | "active",
    previous: "inactive" | "reverted" = "inactive",
    baseline: SetBaseline = {},
  ) {
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${lessonSets.versionNumber}), 0)::int` }).from(lessonSets).where(setsOf(companyId, target));
    const versionNumber = (last?.n ?? 0) + 1;
    const setId = newId();
    if (status === "active") await tx.update(lessonSets).set({ status: previous }).where(and(setsOf(companyId, target), eq(lessonSets.status, "active")));
    await tx.insert(lessonSets).values({ id: setId, companyId, ...targetColumns(target), versionNumber, status, reason, ...(status === "active" ? { activatedAt: new Date() } : {}), ...baseline });
    if (list.length > 0) {
      const rows = [];
      for (const [position, lesson] of list.entries()) {
        const id = newId();
        const merged = lesson.replacesKeys?.length && lesson.key === undefined ? await latestOf(tx, companyId, lesson.replacesKeys) : [];
        const sum = (pick: (row: { timesRepeated: number; timesMissed: number; missedInARow: number }) => number) => merged.reduce((total, row) => total + pick(row), 0);
        rows.push({
          id,
          companyId,
          setId,
          ...targetColumns(target),
          text: lesson.text,
          authority: lesson.authority,
          sourceInputIds: [...new Set([...(lesson.sourceInputIds ?? []), ...merged.flatMap((row) => row.sourceInputIds)])],
          timesRepeated: lesson.timesRepeated ?? sum((row) => row.timesRepeated),
          timesMissed: lesson.timesMissed ?? sum((row) => row.timesMissed),
          missedInARow: lesson.missedInARow ?? sum((row) => row.missedInARow),
          position,
          lessonKey: lesson.key ?? id,
          replacedKeys: lesson.replacesKeys?.length ? lesson.replacesKeys : null,
        });
      }
      await tx.insert(lessons).values(rows);
    }
    return { setId, versionNumber };
  }

  /**
   * The lessons of a set as copies for a new version. The revert is a new version, so the history says who went back
   * and when. Each lesson keeps its key, and carries the newest counts of that key.
   */
  async function copiesOf(tx: Executor, companyId: string, setId: string): Promise<NewLesson[]> {
    const rows = await lessonsOfSet(tx, setId);
    const newest = new Map((await latestOf(tx, companyId, rows.map(keyOf))).map((row) => [keyOf(row), row]));
    return rows.map((row) => {
      const counts = newest.get(keyOf(row)) ?? row;
      return {
        text: row.text,
        authority: row.authority,
        sourceInputIds: row.sourceInputIds,
        timesRepeated: counts.timesRepeated,
        timesMissed: counts.timesMissed,
        missedInARow: counts.missedInARow,
        key: keyOf(row),
        ...(row.replacedKeys ? { replacesKeys: row.replacedKeys } : {}),
      };
    });
  }

  const service = {
    /** The lessons of the active set, in order. Empty when no set is active. */
    async activeFor(companyId: string, target: LessonTarget) {
      const active = await activeSet(db, companyId, target);
      return active ? lessonsOfSet(db, active.id) : [];
    },

    /** Writes a set with status `proposed`. `activate` makes it the active one. */
    async propose(companyId: string, target: LessonTarget, list: readonly NewLesson[], reason: string, baseline: SetBaseline = {}): Promise<{ setId: string; versionNumber: number }> {
      await requireTarget(db, companyId, target);
      return db.transaction(async (tx) => {
        await lockTarget(tx, companyId, target);
        return writeSet(tx, companyId, target, list, reason, "proposed", "inactive", baseline);
      });
    },

    /** Makes a proposed set active. The set that was active becomes `inactive`. */
    async activate(companyId: string, setId: string): Promise<void> {
      const [set] = await db.select().from(lessonSets).where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.id, setId))).limit(1);
      if (!set) throw new NotFoundError("Lesson set not found", { setId });
      const target: LessonTarget = set.skillId ? { skillId: set.skillId } : { agentId: set.agentId! };
      await db.transaction(async (tx) => {
        await lockTarget(tx, companyId, target);
        const [fresh] = await tx.select({ status: lessonSets.status }).from(lessonSets).where(eq(lessonSets.id, setId)).limit(1);
        if (fresh?.status !== "proposed") throw new ConflictError("Only a proposed set can become active", { setId, status: fresh?.status });
        await tx.update(lessonSets).set({ status: "inactive" }).where(and(setsOf(companyId, target), eq(lessonSets.status, "active")));
        await tx.update(lessonSets).set({ status: "active", activatedAt: new Date() }).where(eq(lessonSets.id, setId));
      });
    },

    /**
     * Plan Task D3: the skill loop takes back one set, and only that set. Under the target's lock, the set must still be
     * the active one. The newest earlier set that was in use comes back as a new version. With no such set, a new
     * version with no lessons replaces it. Answers `not_active` and changes nothing when another set is in use.
     */
    async revertSet(companyId: string, target: LessonTarget, setId: string): Promise<"earlier" | "none" | "not_active"> {
      await requireTarget(db, companyId, target);
      return db.transaction(async (tx) => {
        await lockTarget(tx, companyId, target);
        const active = await activeSet(tx, companyId, target);
        if (active?.id !== setId) return "not_active";
        const [earlier] = await tx
          .select()
          .from(lessonSets)
          .where(and(setsOf(companyId, target), lt(lessonSets.versionNumber, active.versionNumber), inArray(lessonSets.status, ["inactive", "reverted"])))
          .orderBy(desc(lessonSets.versionNumber))
          .limit(1);
        if (!earlier) {
          await writeSet(tx, companyId, target, [], "The lessons made more work fail review, so no lesson is in use.", "active", "reverted");
          return "none";
        }
        await writeSet(tx, companyId, target, await copiesOf(tx, companyId, earlier.id), revertReason(earlier.versionNumber), "active", "reverted");
        return "earlier";
      });
    },

  };
  return service;
}

export type LessonService = ReturnType<typeof createLessonService>;
