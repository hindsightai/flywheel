import { and, eq, gte, lte, sql } from "drizzle-orm";
import { companies, memoryAudits, memoryTagLog, newId, teams, type Database } from "@hindsight-os/db";
import type { TagGroup } from "@hindsight-os/hindsight-client";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import type { OrganizationBanks } from "../slots/banks";
import { parseReadSignature, READ_WINDOW_DAYS, readCovers, type TagLog } from "./memory-tag-log";
import { createTeamBanks } from "./team-banks";

/**
 * Every write to memory has a reader. Once a week this job checks, for each organization, the memory writes of the
 * last 30 days that no read of the last 30 days could return. The owner can do nothing about those, so the check
 * writes a server log warning.
 *
 * The job only counts and logs. It opens no card, starts no run and wakes no agent. The first check of an
 * organization runs a week after the job first sees it.
 */

export const AUDIT_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** The job runs this often. It runs a check due within the next run, so a check never runs after its day. */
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

  /**
   * The weekly job. An organization it has not seen gets its first check planned a week ahead. An organization whose
   * check is due gets one, and the next one a week later. It returns how many checks ran. It never throws.
   */
  async function weekly(now: Date): Promise<number> {
    let ran = 0;
    try {
      await deps.tagLog?.flush();
      const all = await db.select({ id: companies.id }).from(companies);
      const planned = new Map((await db.select().from(memoryAudits)).map((row) => [row.companyId, row]));
      const next = new Date(now.getTime() + AUDIT_EVERY_MS);
      for (const { id: companyId } of all) {
        const row = planned.get(companyId);
        if (!row) {
          await db.insert(memoryAudits).values({ id: newId(), companyId, nextAt: next }).onConflictDoNothing();
          continue;
        }
        // A check due before the next run of the job runs now, so it never runs after its day.
        const dueBy = new Date(now.getTime() + AUDIT_TICK_MS);
        if (row.nextAt > dueBy) continue;
        await db.update(memoryAudits).set({ ranAt: now, nextAt: next }).where(and(eq(memoryAudits.id, row.id), lte(memoryAudits.nextAt, dueBy)));
        ran += 1;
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

  return { readCheck, weekly };
}
