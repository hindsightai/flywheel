import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { companies, lessonInputs, lessonSets, memoryAudits, memoryTagLog, newId, skills, taskInteractions, tasks, teams, type Database } from "@hindsight-os/db";
import type { TagGroup } from "@hindsight-os/hindsight-client";
import type { MemoryAudit, MemoryAuditResult, UnusedInputsFault } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findCompanyById, settingsOf } from "../repos/companies";
import type { OrganizationBanks } from "../slots/banks";
import { parseReadSignature, READ_WINDOW_DAYS, readCovers, type TagLog } from "./memory-tag-log";
import { createTeamBanks } from "./team-banks";

/**
 * Spec §9.1 and plan Task G1: every write has a reader. Once a week this job counts, for each organization, the
 * lesson inputs of a skill that no lesson used for more than 30 days while the lesson updates were on. The system
 * page shows each one as a fault.
 *
 * The same job checks the memory writes of the last 30 days that no read of the last 30 days could return. The owner
 * can do nothing about those, so the check writes a server log warning and the page does not show it.
 *
 * The job only counts, shows and logs. It opens no card, starts no run, wakes no agent and changes no lesson. The
 * first count of an organization runs a week after the job first sees it, so nothing counts at the update.
 *
 * A fault says who can act. New lessons that wait for the person's answer are the person's to act on. Every other
 * fault is the server's: the person can do nothing about it, and the page says the server tracks it.
 *
 * While the lesson updates are off, an input waits by design, so it is no fault. The hourly job records when it first
 * sees them on, and an input counts only 30 days after that. The inputs of an agent's own lessons never count: no
 * update makes those lessons yet.
 */

export const UNUSED_AFTER_DAYS = 30;
export { READ_WINDOW_DAYS };
export const AUDIT_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** The job runs this often. It runs a count due within the next run, so a count never runs after its day. */
export const AUDIT_TICK_MS = 60 * 60 * 1000;

/** Memories of one kind that a team saved in the last 30 days, and that no read in those 30 days could return. */
export interface UnreadMemory {
  team: { id: string; name: string };
  memoryKind: string;
  writes: number;
}

/** The check of saved memories. `ran` is false while the log holds less than 30 days. */
export interface ReadCheck {
  ran: boolean;
  faults: UnreadMemory[];
  unreachableTeams: { id: string; name: string }[];
}
const DAY_MS = 86_400_000;

export interface MemoryAuditDeps {
  db: Database;
  log: Logger;
  banks: OrganizationBanks;
  tagLog?: Pick<TagLog, "flush" | "cleanup"> | undefined;
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** The value of the write's `kind:` tag, or `other`. */
const kindOfWrite = (tags: readonly string[]) => tags.find((tag) => tag.startsWith("kind:"))?.slice("kind:".length) ?? "other";

export function createMemoryAudit(deps: MemoryAuditDeps) {
  const { db, log } = deps;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });

  /** The task of the pending question about new lessons of a skill. Null when no such question waits. */
  async function waitingTask(companyId: string, skillId: string): Promise<{ identifier: string; title: string } | null> {
    const proposed = await db.select({ id: lessonSets.id }).from(lessonSets).where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.skillId, skillId), eq(lessonSets.status, "proposed")));
    if (proposed.length === 0) return null;
    const [row] = await db
      .select({ identifier: tasks.identifier, title: tasks.title })
      .from(taskInteractions)
      .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
      .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending"), inArray(sql<string>`${taskInteractions.payload}->>'lessonSetId'`, proposed.map((set) => set.id))))
      .orderBy(desc(taskInteractions.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** `refreshOnSince`: when the job first saw the lesson updates on. Null while they are off: then nothing counts. */
  async function unusedInputs(companyId: string, refreshOnSince: Date | null, now: Date): Promise<UnusedInputsFault[]> {
    const before = new Date(now.getTime() - UNUSED_AFTER_DAYS * DAY_MS);
    if (!refreshOnSince || refreshOnSince >= before) return [];
    const groups = await db
      .select({ skillId: lessonInputs.skillId, kind: lessonInputs.kind, n: sql<number>`count(*)::int`, oldest: sql<string>`min(${lessonInputs.createdAt})` })
      .from(lessonInputs)
      .where(and(eq(lessonInputs.companyId, companyId), isNotNull(lessonInputs.skillId), isNull(lessonInputs.usedInSetId), lt(lessonInputs.createdAt, before)))
      .groupBy(lessonInputs.skillId, lessonInputs.kind);
    const bySkill = new Map<string, { counts: UnusedInputsFault["counts"]; oldest: Date }>();
    for (const row of groups) {
      const entry = bySkill.get(row.skillId!) ?? { counts: { note: 0, finding: 0, reflection: 0, evidence: 0 }, oldest: new Date(row.oldest) };
      entry.counts[row.kind] += row.n;
      const oldest = new Date(row.oldest);
      if (oldest < entry.oldest) entry.oldest = oldest;
      bySkill.set(row.skillId!, entry);
    }
    const faults: UnusedInputsFault[] = [];
    for (const [skillId, entry] of bySkill) {
      const base = { kind: "unused_inputs" as const, counts: entry.counts, oldestAt: entry.oldest.toISOString() };
      const [skill] = await db.select({ name: skills.name, triedAt: skills.lessonsTriedAt }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.id, skillId))).limit(1);
      const target = { kind: "skill" as const, id: skillId, name: skill?.name ?? "" };
      const task = await waitingTask(companyId, skillId);
      if (task) faults.push({ ...base, owner: "person", target, cause: "waiting_for_answer", task, triedAt: null });
      else faults.push({ ...base, owner: "system", target, cause: "not_used", task: null, triedAt: skill?.triedAt?.toISOString() ?? null });
    }
    // The person's faults first, then the oldest inputs.
    return faults.sort((a, b) => (a.owner === b.owner ? a.oldestAt.localeCompare(b.oldestAt) : a.owner === "person" ? -1 : 1));
  }

  /** The check of saved memories that no read could return. It reads and returns. It writes nothing. */
  async function readCheck(companyId: string, now: Date = new Date()): Promise<ReadCheck> {
    await deps.tagLog?.flush();
    const [first] = await db.select({ day: sql<string | null>`min(${memoryTagLog.day})` }).from(memoryTagLog).where(eq(memoryTagLog.companyId, companyId));
    if (!first?.day) return { ran: false, faults: [], unreachableTeams: [] };
    const startsAt = new Date(Date.parse(`${first.day}T00:00:00.000Z`) + READ_WINDOW_DAYS * DAY_MS);
    if (startsAt > now) return { ran: false, faults: [], unreachableTeams: [] };
    const since = dayOf(new Date(now.getTime() - READ_WINDOW_DAYS * DAY_MS));
    const company = await findCompanyById(db, companyId);
    const teamRows = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.companyId, companyId)).orderBy(teams.name);
    const faults: UnreadMemory[] = [];
    const unreachableTeams: { id: string; name: string }[] = [];
    for (const team of teamRows) {
      const inWindow = and(eq(memoryTagLog.companyId, companyId), eq(memoryTagLog.teamId, team.id), gte(memoryTagLog.day, since));
      const writes = await db
        .select({ signature: memoryTagLog.signature, n: sql<number>`sum(${memoryTagLog.count})::int` })
        .from(memoryTagLog)
        .where(and(inWindow, eq(memoryTagLog.direction, "write")))
        .groupBy(memoryTagLog.signature);
      if (writes.length === 0) continue;
      const reads: TagGroup[][] = (await db.selectDistinct({ signature: memoryTagLog.signature }).from(memoryTagLog).where(and(inWindow, eq(memoryTagLog.direction, "read")))).map((row) => parseReadSignature(row.signature));
      // A mental model, and a page, reads the memories that carry all of its tags each time it refreshes.
      try {
        const bank = company ? await teamBanks.existing(company, team.id) : null;
        const models = bank ? await bank.hindsight.listMentalModels(bank.bankId) : [];
        for (const model of models) reads.push([{ tags: model.tags, match: "all_strict" }]);
      } catch (err) {
        log.warn("the memory audit could not read the models of a team's bank", { companyId, teamId: team.id, error: errorOf(err) });
        unreachableTeams.push(team);
        continue;
      }
      const byKind = new Map<string, number>();
      for (const write of writes) {
        const tags = write.signature.split(",").filter((tag) => tag !== "");
        const set = new Set(tags);
        if (reads.some((groups) => readCovers(groups, set))) continue;
        const kind = kindOfWrite(tags);
        byKind.set(kind, (byKind.get(kind) ?? 0) + write.n);
      }
      for (const [memoryKind, n] of [...byKind.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
        if (n > 0) faults.push({ team, memoryKind, writes: n });
      }
    }
    return { ran: true, faults, unreachableTeams };
  }

  /** One count for one organization. It reads and returns. It writes nothing. */
  async function run(companyId: string, now: Date = new Date()): Promise<MemoryAuditResult> {
    await deps.tagLog?.flush();
    const [company] = await db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId)).limit(1);
    const [planned] = await db.select({ since: memoryAudits.refreshOnSince }).from(memoryAudits).where(eq(memoryAudits.companyId, companyId)).limit(1);
    const refreshOn = company ? settingsOf(company).lessonRefresh === true : false;
    const faults = await unusedInputs(companyId, refreshOn ? (planned?.since ?? null) : null, now);
    return { ranAt: now.toISOString(), faults };
  }

  /**
   * The weekly job. An organization it has not seen gets its first count planned a week ahead. An organization whose
   * count is due gets one, and the next one a week later. It returns how many counts ran. It never throws.
   *
   * It runs every hour. Each time, it records when it first saw the lesson updates on, and clears that when they are off.
   */
  async function weekly(now: Date): Promise<number> {
    let ran = 0;
    try {
      await deps.tagLog?.flush();
      const all = await db.select({ id: companies.id, settings: companies.settings }).from(companies);
      const planned = new Map((await db.select().from(memoryAudits)).map((row) => [row.companyId, row]));
      const next = new Date(now.getTime() + AUDIT_EVERY_MS);
      for (const company of all) {
        const companyId = company.id;
        const refreshOn = settingsOf(company).lessonRefresh === true;
        const row = planned.get(companyId);
        if (!row) {
          await db.insert(memoryAudits).values({ id: newId(), companyId, nextAt: next, refreshOnSince: refreshOn ? now : null }).onConflictDoNothing();
          continue;
        }
        const since = refreshOn ? (row.refreshOnSince ?? now) : null;
        if (since?.getTime() !== row.refreshOnSince?.getTime()) await db.update(memoryAudits).set({ refreshOnSince: since }).where(eq(memoryAudits.id, row.id));
        // A count due before the next run of the job runs now, so it never runs after the day the page shows.
        const dueBy = new Date(now.getTime() + AUDIT_TICK_MS);
        if (row.nextAt > dueBy) continue;
        try {
          const result = await run(companyId, now);
          await db.update(memoryAudits).set({ ranAt: now, result, nextAt: next }).where(and(eq(memoryAudits.id, row.id), lte(memoryAudits.nextAt, dueBy)));
          ran += 1;
        } catch (err) {
          log.warn("the memory audit did not run for an organization", { companyId, error: errorOf(err) });
          continue;
        }
        try {
          const check = await readCheck(companyId, now);
          if (check.faults.length > 0 || check.unreachableTeams.length > 0) {
            log.warn("the memory audit found saved memories that no read could return", {
              companyId,
              unread: check.faults.map((fault) => ({ teamId: fault.team.id, memoryKind: fault.memoryKind, writes: fault.writes })),
              unreachableTeamIds: check.unreachableTeams.map((team) => team.id),
            });
          }
        } catch (err) {
          log.warn("the memory audit could not check the saved memories of an organization", { companyId, error: errorOf(err) });
        }
      }
      await deps.tagLog?.cleanup(now);
    } catch (err) {
      log.warn("the memory audit did not run", { error: errorOf(err) });
    }
    return ran;
  }

  /** What the system page reads. */
  async function read(companyId: string): Promise<MemoryAudit> {
    const [row] = await db.select().from(memoryAudits).where(eq(memoryAudits.companyId, companyId)).limit(1);
    return { latest: row?.result ?? null, nextAt: row ? row.nextAt.toISOString() : null };
  }

  return { run, readCheck, weekly, read };
}

export type MemoryAuditService = ReturnType<typeof createMemoryAudit>;
