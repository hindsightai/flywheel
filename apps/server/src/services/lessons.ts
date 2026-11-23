import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { agents, lessonChecks, lessonInputs, lessonSets, lessons, newId, runs, skills, taskComments, tasks, users, workProducts, type Database, type Executor } from "@hindsight-os/db";
import type { Lesson, LessonAuthority, LessonBoard, LessonSource, LessonSourceLink, LessonVersion, LessonVersionPreview, LessonWork } from "@hindsight-os/shared";
import { ownLessonsFit } from "../runtime/memory-sections";
import { ownLessonsOf } from "./run-reads";
import { LESSON_AUTHORITY_ORDER } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";

/**
 * Spec §3 and plan Task B1: the lessons of a skill or of an agent, with their versions and their sources.
 *
 * Each change makes a new lesson set. A set is `proposed`, `active`, `inactive` or `reverted`. One set of a target is
 * active at a time. The lessons of a set never change. An edit or a removal by a person writes a new active set.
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

/** A person's change is stored as `person:<user id>`, so the version names the person. */
const PERSON_REASON = /^person:([0-9a-f-]{36})(?::revert:(\d+))?$/;
/** A revert by the skill loop, with no person: `revert:<n>`. */
const LOOP_REVERT = /^revert:(\d+)$/;
export const personReason = (userId: string) => `person:${userId}`;
/** A revert is a new version that copies version `n`. With a person, the reason names the person. */
export const revertReason = (versionNumber: number, userId: string | null) => (userId ? `person:${userId}:revert:${versionNumber}` : `revert:${versionNumber}`);
/** The version a revert copied, from the reason of the new version. Null for a set that is no revert. */
const revertedToOf = (reason: string | null) => {
  const n = PERSON_REASON.exec(reason ?? "")?.[2] ?? LOOP_REVERT.exec(reason ?? "")?.[1];
  return n ? Number(n) : null;
};

/** Plan Task G3: the most work products, and the most review checks, that the work of one lesson lists. */
export const WORK_LIST_LIMIT = 20;

/** Plan Task B2: the lessons of one skill in the prompt cost at most this many tokens. The rest are left out. */
export const LESSON_TOKEN_BUDGET = 500;
/** A token is about four characters of English. The prompt has no tokenizer, so the budget uses this estimate. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/**
 * One lesson as one line of the prompt. The text is data. It must not open a block, so it cannot end the skill it
 * belongs to: a run of three backticks or tildes is escaped, and so is a heading or a quote mark at the start.
 */
export function lessonLine(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const fenced = one.replace(/`{3,}|~{3,}/g, (run) => run.replace(/./g, (ch) => `\\${ch}`));
  return /^[#>]/.test(fenced) ? `\\${fenced}` : fenced;
}

/**
 * The `#### Lessons` section under a skill's body. The prompt heads each skill `### Skill: <slug>`, so the lessons
 * sit one level below it. One bullet per lesson, in order, until the budget is spent. A lesson that does not fit is
 * left out, and so is every lesson after it, so the order of the set holds.
 */
export function lessonsSection(texts: readonly string[], budget = LESSON_TOKEN_BUDGET): string {
  const { lines } = lessonsFit(texts, budget);
  return lines.length === 0 ? "" : ["#### Lessons", "", ...lines].join("\n");
}

/** The lines of `lessonsSection`, and how many of the given lessons fit. The board marks the same lessons as read. */
export function lessonsFit(texts: readonly string[], budget = LESSON_TOKEN_BUDGET): { lines: string[]; shown: number } {
  let spent = estimateTokens("#### Lessons");
  const lines: string[] = [];
  for (const text of texts) {
    const line = `- ${lessonLine(text)}`;
    const cost = estimateTokens(line) + 1;
    if (spent + cost > budget) break;
    spent += cost;
    lines.push(line);
  }
  return { lines, shown: lines.length };
}

const targetColumns = (target: LessonTarget) => ("skillId" in target ? { skillId: target.skillId, agentId: null } : { skillId: null, agentId: target.agentId });
const setsOf = (companyId: string, target: LessonTarget) =>
  and(eq(lessonSets.companyId, companyId), "skillId" in target ? eq(lessonSets.skillId, target.skillId) : eq(lessonSets.agentId, target.agentId));

/** The highest authority of a list. A lesson with no sources keeps the authority it was given. */
export function highestAuthority(list: readonly LessonAuthority[]): LessonAuthority | null {
  for (const authority of LESSON_AUTHORITY_ORDER) if (list.includes(authority)) return authority;
  return null;
}

/** The active lessons of many skills, in order, by skill id. `forAgent` reads it for each skill it renders. */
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

  /** A key and every key it replaced, through each merge before it. */
  async function keysWithin(exec: Executor, companyId: string, key: string): Promise<string[]> {
    const seen = new Set<string>();
    let next = [key];
    while (next.length > 0) {
      for (const k of next) seen.add(k);
      const rows = await exec.select({ replaced: lessons.replacedKeys }).from(lessons).where(and(eq(lessons.companyId, companyId), inArray(keyColumn, next)));
      next = [...new Set(rows.flatMap((row) => row.replaced ?? []))].filter((k) => !seen.has(k));
    }
    return [...seen];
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

  /** The lesson, and the target it belongs to. A lesson of another target or organization is not found. */
  async function lessonOf(exec: Executor, companyId: string, target: LessonTarget, lessonId: string) {
    const [row] = await exec.select().from(lessons).where(and(eq(lessons.companyId, companyId), eq(lessons.id, lessonId))).limit(1);
    const owns = row && ("skillId" in target ? row.skillId === target.skillId : row.agentId === target.agentId);
    if (!row || !owns) throw new NotFoundError("Lesson not found", { lessonId });
    return row;
  }

  /** A person's edit or removal: a new active set from the active one, with the one lesson changed or gone. */
  async function changeOne(companyId: string, target: LessonTarget, lessonId: string, userId: string, change: { text: string } | null) {
    await requireTarget(db, companyId, target);
    await db.transaction(async (tx) => {
      await lockTarget(tx, companyId, target);
      const lesson = await lessonOf(tx, companyId, target, lessonId);
      const active = await activeSet(tx, companyId, target);
      if (!active || active.id !== lesson.setId) throw new ConflictError("A later version replaced this lesson. Open the lessons again.", { lessonId });
      const current = await lessonsOfSet(tx, active.id);
      const next: NewLesson[] = [];
      for (const row of current) {
        // A copy and an edit keep the key, the counts, the sources and the keys a merge replaced.
        const copy: NewLesson = {
          text: row.text,
          authority: row.authority,
          sourceInputIds: row.sourceInputIds,
          timesRepeated: row.timesRepeated,
          timesMissed: row.timesMissed,
          missedInARow: row.missedInARow,
          key: keyOf(row),
          ...(row.replacedKeys ? { replacesKeys: row.replacedKeys } : {}),
        };
        if (row.id !== lessonId) next.push(copy);
        // The person's words are the lesson now, so its authority is the person's. Its sources stay.
        else if (change) next.push({ ...copy, text: change.text, authority: "person" });
      }
      await writeSet(tx, companyId, target, next, personReason(userId), "active");
    });
  }

  /** Where a source came from, from its `source_ref`: `comment:<id>`, `task:<id>`, `verdict:<task id>:...`, `brief:<task id>` or `run:<id>`. */
  async function linksOf(companyId: string, refs: readonly string[]): Promise<Map<string, LessonSourceLink>> {
    const out = new Map<string, LessonSourceLink>();
    const parsed = refs.map((ref) => ({ ref, kind: ref.split(":")[0] ?? "", id: ref.split(":")[1] ?? "" })).filter((entry) => /^[0-9a-f-]{36}$/.test(entry.id));
    const commentIds = parsed.filter((entry) => entry.kind === "comment").map((entry) => entry.id);
    const taskIds = parsed.filter((entry) => ["task", "verdict", "brief"].includes(entry.kind)).map((entry) => entry.id);
    const runIds = parsed.filter((entry) => entry.kind === "run").map((entry) => entry.id);
    const comments = commentIds.length
      ? await db.select({ id: taskComments.id, identifier: tasks.identifier }).from(taskComments).innerJoin(tasks, eq(tasks.id, taskComments.taskId)).where(and(eq(taskComments.companyId, companyId), inArray(taskComments.id, commentIds)))
      : [];
    const taskRows = taskIds.length ? await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds))) : [];
    const runRows = runIds.length ? await db.select({ id: runs.id, agentId: runs.agentId }).from(runs).where(and(eq(runs.companyId, companyId), inArray(runs.id, runIds))) : [];
    const byComment = new Map(comments.map((row) => [row.id, row.identifier]));
    const byTask = new Map(taskRows.map((row) => [row.id, row.identifier]));
    const byRun = new Map(runRows.map((row) => [row.id, row.agentId]));
    for (const entry of parsed) {
      const identifier = entry.kind === "comment" ? byComment.get(entry.id) : byTask.get(entry.id);
      if (entry.kind === "run") {
        const agentId = byRun.get(entry.id);
        if (agentId) out.set(entry.ref, { kind: "run", agentId, runId: entry.id });
      } else if (identifier) out.set(entry.ref, { kind: "task", identifier });
    }
    return out;
  }

  const service = {
    /** The lessons of the active set, in order. Empty when no set is active. */
    async activeFor(companyId: string, target: LessonTarget) {
      const active = await activeSet(db, companyId, target);
      return active ? lessonsOfSet(db, active.id) : [];
    },

    /** The review checks of a lesson, read by its key: the checks of every row of the lesson, and of the lessons it replaced. */
    async checksOf(companyId: string, lessonId: string) {
      const [row] = await db.select().from(lessons).where(and(eq(lessons.companyId, companyId), eq(lessons.id, lessonId))).limit(1);
      if (!row) throw new NotFoundError("Lesson not found", { lessonId });
      const keys = await keysWithin(db, companyId, keyOf(row));
      const ids = (await db.select({ id: lessons.id }).from(lessons).where(and(eq(lessons.companyId, companyId), inArray(keyColumn, keys)))).map((r) => r.id);
      return db.select().from(lessonChecks).where(and(eq(lessonChecks.companyId, companyId), inArray(lessonChecks.lessonId, ids))).orderBy(asc(lessonChecks.createdAt), asc(lessonChecks.id));
    },

    /**
     * Plan Task G3 and spec §10, the demo: what one lesson changed. The work products whose work started while a
     * version with the lesson was in use, and each review answer to the lesson. For a skill, the work is a run of a
     * task that uses the skill. For an agent, it is a run of the agent. A version is in use from its `activatedAt` to
     * the `activatedAt` of the next version that came into use. A version from before 0107 has no `activatedAt`, so
     * its work is not listed.
     */
    async work(companyId: string, target: LessonTarget, lessonId: string): Promise<LessonWork> {
      await requireTarget(db, companyId, target);
      const lesson = await lessonOf(db, companyId, target, lessonId);
      const key = keyOf(lesson);
      const [first] = await db.select({ at: lessons.createdAt }).from(lessons).where(and(eq(lessons.companyId, companyId), eq(keyColumn, key))).orderBy(asc(lessons.createdAt)).limit(1);
      const withKey = new Set((await db.select({ setId: lessons.setId }).from(lessons).where(and(eq(lessons.companyId, companyId), eq(keyColumn, key)))).map((row) => row.setId));
      const used = (await db.select({ id: lessonSets.id, status: lessonSets.status, activatedAt: lessonSets.activatedAt }).from(lessonSets).where(and(setsOf(companyId, target), isNotNull(lessonSets.activatedAt))).orderBy(asc(lessonSets.activatedAt), asc(lessonSets.versionNumber)))
        .map((set) => ({ ...set, activatedAt: set.activatedAt! }));
      const spans: { from: Date; to: Date | null }[] = [];
      for (const [i, set] of used.entries()) {
        if (!withKey.has(set.id)) continue;
        const next = used.slice(i + 1).find((later) => later.activatedAt > set.activatedAt);
        if (next) spans.push({ from: set.activatedAt, to: next.activatedAt });
        else if (set.status === "active") spans.push({ from: set.activatedAt, to: null });
      }
      const ofTarget = "skillId" in target ? sql`t.skill_id = ${target.skillId}` : sql`r.agent_id = ${target.agentId}`;
      const inSpan = spans.map((span) =>
        span.to ? sql`(r.started_at >= ${span.from.toISOString()}::timestamptz and r.started_at < ${span.to.toISOString()}::timestamptz)` : sql`r.started_at >= ${span.from.toISOString()}::timestamptz`,
      );
      const made = inSpan.length
        ? await db.execute<{ id: string; title: string; started_at: string; total: number }>(
            sql`select wp.id, wp.title, max(r.started_at) as started_at, (count(*) over ())::int as total
                from hindsight_os.runs r
                join hindsight_os.tasks t on t.id = r.task_id
                join hindsight_os.work_products wp on wp.id = t.work_product_id
                where r.company_id = ${companyId} and r.started_at is not null and ${ofTarget} and (${sql.join(inSpan, sql` or `)})
                group by wp.id, wp.title
                order by max(r.started_at) desc, wp.id
                limit ${WORK_LIST_LIMIT}`,
          )
        : [];
      const keys = await keysWithin(db, companyId, key);
      const ids = (await db.select({ id: lessons.id }).from(lessons).where(and(eq(lessons.companyId, companyId), inArray(keyColumn, keys)))).map((row) => row.id);
      const checkWhere = and(eq(lessonChecks.companyId, companyId), inArray(lessonChecks.lessonId, ids));
      const checks = await db
        .select({ id: lessonChecks.id, passed: lessonChecks.passed, note: lessonChecks.note, createdAt: lessonChecks.createdAt, wpId: workProducts.id, wpTitle: workProducts.title, agentId: agents.id, agentName: agents.name })
        .from(lessonChecks)
        .innerJoin(workProducts, eq(workProducts.id, lessonChecks.workProductId))
        .leftJoin(agents, eq(agents.id, lessonChecks.agentId))
        .where(checkWhere)
        .orderBy(desc(lessonChecks.createdAt), desc(lessonChecks.id))
        .limit(WORK_LIST_LIMIT);
      const [checkCount] = await db.select({ n: sql<number>`count(*)::int` }).from(lessonChecks).where(checkWhere);
      return {
        since: (first?.at ?? lesson.createdAt).toISOString(),
        workProducts: made.map((row) => ({ id: row.id, title: row.title, startedAt: new Date(row.started_at).toISOString() })),
        moreWorkProducts: Math.max(0, (made[0]?.total ?? 0) - made.length),
        checks: checks.map((row) => ({
          id: row.id,
          passed: row.passed,
          note: row.note,
          createdAt: row.createdAt.toISOString(),
          workProduct: { id: row.wpId, title: row.wpTitle },
          reviewer: row.agentId ? { id: row.agentId, name: row.agentName ?? "" } : null,
        })),
        moreChecks: Math.max(0, (checkCount?.n ?? 0) - checks.length),
      };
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
     * Makes an earlier set active again, and the current one `reverted`. With no version, the earlier set is the
     * newest set before the active one that was active once: `inactive` or `reverted`, not `proposed`.
     */
    async revert(companyId: string, target: LessonTarget, versionNumber?: number, userId: string | null = null): Promise<void> {
      await requireTarget(db, companyId, target);
      await db.transaction(async (tx) => {
        await lockTarget(tx, companyId, target);
        const active = await activeSet(tx, companyId, target);
        let earlier;
        if (versionNumber !== undefined) {
          [earlier] = await tx.select().from(lessonSets).where(and(setsOf(companyId, target), eq(lessonSets.versionNumber, versionNumber))).limit(1);
          if (!earlier) throw new NotFoundError(`There is no version ${versionNumber}`, { versionNumber });
          if (earlier.id === active?.id) throw new ConflictError(`Version ${versionNumber} is the active version`, { versionNumber });
          // A proposed set was never active. Its checks decide whether it becomes active, so a revert cannot skip them.
          if (earlier.status === "proposed") throw new ConflictError(`Version ${versionNumber} is a proposal. It was never in use.`, { versionNumber });
        } else {
          if (!active) throw new ConflictError("No version is active, so there is no version before it", {});
          [earlier] = await tx
            .select()
            .from(lessonSets)
            .where(and(setsOf(companyId, target), lt(lessonSets.versionNumber, active.versionNumber), inArray(lessonSets.status, ["inactive", "reverted"])))
            .orderBy(desc(lessonSets.versionNumber))
            .limit(1);
          if (!earlier) throw new ConflictError("There is no version before the active one", {});
        }
        await writeSet(tx, companyId, target, await copiesOf(tx, companyId, earlier.id), revertReason(earlier.versionNumber, userId), "active", "reverted");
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
        await writeSet(tx, companyId, target, await copiesOf(tx, companyId, earlier.id), revertReason(earlier.versionNumber, null), "active", "reverted");
        return "earlier";
      });
    },

    /**
     * What a revert to version `n` brings back: its lessons, and for each one the person who removed it since, if a
     * person did. The page shows this before the person confirms.
     */
    async preview(companyId: string, target: LessonTarget, versionNumber: number): Promise<LessonVersionPreview> {
      await requireTarget(db, companyId, target);
      const sets = await db.select().from(lessonSets).where(setsOf(companyId, target)).orderBy(asc(lessonSets.versionNumber));
      const chosen = sets.find((set) => set.versionNumber === versionNumber);
      if (!chosen) throw new NotFoundError(`There is no version ${versionNumber}`, { versionNumber });
      const rows = sets.length ? await db.select().from(lessons).where(inArray(lessons.setId, sets.map((set) => set.id))).orderBy(asc(lessons.position), asc(lessons.createdAt)) : [];
      const keysOf = new Map<string, Set<string>>();
      for (const row of rows) keysOf.set(row.setId, (keysOf.get(row.setId) ?? new Set()).add(keyOf(row)));
      // A key that a person's edit or removal left out of the version after it was removed by that person.
      const removedBy = new Map<string, string>();
      for (const [i, set] of sets.entries()) {
        const personId = PERSON_REASON.exec(set.reason ?? "")?.[1];
        if (i === 0 || set.versionNumber <= versionNumber || !personId || revertedToOf(set.reason) !== null) continue;
        const before = keysOf.get(sets[i - 1]!.id) ?? new Set();
        const after = keysOf.get(set.id) ?? new Set();
        for (const key of before) if (!after.has(key)) removedBy.set(key, personId);
      }
      const personIds = [...new Set(removedBy.values())];
      const people = personIds.length ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, personIds)) : [];
      const nameOf = new Map(people.map((row) => [row.id, row.name]));
      const items = rows
        .filter((row) => row.setId === chosen.id)
        .map((row) => {
          const personId = removedBy.get(keyOf(row));
          return { key: keyOf(row), text: row.text, removedBy: personId ? { id: personId, name: nameOf.get(personId) ?? "" } : null };
        });
      return { versionNumber, items };
    },

    /** A person changes the text of one lesson of the active set. */
    async edit(companyId: string, target: LessonTarget, lessonId: string, text: string, userId: string): Promise<void> {
      await changeOne(companyId, target, lessonId, userId, { text });
    },

    /** A person removes one lesson of the active set. */
    async remove(companyId: string, target: LessonTarget, lessonId: string, userId: string): Promise<void> {
      await changeOne(companyId, target, lessonId, userId, null);
    },

    /** The page's read: the active set with each lesson's sources, and every version, newest first. */
    async board(companyId: string, target: LessonTarget): Promise<LessonBoard> {
      await requireTarget(db, companyId, target);
      const sets = await db.select().from(lessonSets).where(setsOf(companyId, target)).orderBy(desc(lessonSets.versionNumber));
      const counts = sets.length
        ? await db
            .select({ setId: lessons.setId, n: sql<number>`count(*)::int` })
            .from(lessons)
            .where(inArray(lessons.setId, sets.map((set) => set.id)))
            .groupBy(lessons.setId)
        : [];
      const countOf = new Map(counts.map((row) => [row.setId, row.n]));
      const personIds = [...new Set(sets.map((set) => PERSON_REASON.exec(set.reason ?? "")?.[1]).filter((id): id is string => id !== undefined))];
      const people = personIds.length ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, personIds)) : [];
      const nameOf = new Map(people.map((row) => [row.id, row.name]));
      const versions: LessonVersion[] = sets.map((set) => {
        const personId = PERSON_REASON.exec(set.reason ?? "")?.[1];
        return {
          setId: set.id,
          versionNumber: set.versionNumber,
          status: set.status,
          reason: personId || revertedToOf(set.reason) !== null ? null : set.reason,
          byPerson: personId ? { id: personId, name: nameOf.get(personId) ?? "" } : null,
          lessonCount: countOf.get(set.id) ?? 0,
          revertedTo: revertedToOf(set.reason),
          // A revert replaces the version it goes back from with a new version: the first revert after it.
          replacedBy: set.status === "reverted" ? (sets.filter((later) => later.versionNumber > set.versionNumber && revertedToOf(later.reason) !== null).map((later) => later.versionNumber).sort((a, b) => a - b)[0] ?? null) : null,
          createdAt: set.createdAt.toISOString(),
        };
      });
      const active = sets.find((set) => set.status === "active");
      if (!active) return { active: null, versions };
      const rows = await lessonsOfSet(db, active.id);
      const inputIds = [...new Set(rows.flatMap((row) => row.sourceInputIds))];
      const inputs = inputIds.length ? await db.select().from(lessonInputs).where(and(eq(lessonInputs.companyId, companyId), inArray(lessonInputs.id, inputIds))) : [];
      const links = await linksOf(companyId, inputs.map((input) => input.sourceRef));
      const sourceOf = new Map<string, LessonSource>(
        inputs.map((input) => [input.id, { id: input.id, kind: input.kind, authority: input.authority, text: input.text, createdAt: input.createdAt.toISOString(), link: links.get(input.sourceRef) ?? null }]),
      );
      // Review of Part F: each lesson says if a run reads it. The prompt reads the lessons in its own order, until its
      // cap is full. A skill keeps the order of the set. An agent's own lessons put the most repeated first.
      const read = new Set<string>();
      if ("skillId" in target) {
        for (const row of rows.slice(0, lessonsFit(rows.map((one) => one.text)).shown)) read.add(row.id);
      } else {
        const ordered = await ownLessonsOf(db, companyId, target.agentId, { withIds: true });
        for (const row of ordered.slice(0, ownLessonsFit(ordered.map((one) => one.text)).shown)) read.add(row.id);
      }
      const items: Lesson[] = rows.map((row) => ({
        id: row.id,
        key: keyOf(row),
        text: row.text,
        authority: row.authority,
        position: row.position,
        timesRepeated: row.timesRepeated,
        timesMissed: row.timesMissed,
        sources: row.sourceInputIds.map((id) => sourceOf.get(id)).filter((source): source is LessonSource => source !== undefined),
        read: read.has(row.id),
      }));
      return { active: { setId: active.id, versionNumber: active.versionNumber, items }, versions };
    },
  };
  return service;
}

export type LessonService = ReturnType<typeof createLessonService>;
