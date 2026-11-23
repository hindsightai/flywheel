import { lt, sql } from "drizzle-orm";
import { memoryTagLog, newId, type Database } from "@hindsight-os/db";
import type { HindsightBanks, TagGroup } from "@hindsight-os/hindsight-client";
import type { Logger } from "../log";
import type { OrganizationBanks } from "../slots/banks";

/**
 * Spec §9.1 and plan Task G1: the memory service logs each tag set it reads and each tag set it writes. The weekly
 * memory audit counts, from this log, the writes that no read could return.
 *
 * The log stays small:
 * - A tag that names one record, such as `skill:<id>`, keeps only its family, `skill:*`. Only `kind:` and
 *   `authority:` keep their values, because each has a few fixed values.
 * - The calls of one tag set, team, direction and day add up into one row.
 * - Between two writes to the database, the log keeps at most `TAG_LOG_BUFFER_MAX` entries and drops the rest.
 * - The cleanup deletes the rows older than `TAG_LOG_KEEP_DAYS`. Past `TAG_LOG_MAX_ROWS` of one organization, it
 *   deletes the oldest rows, but never a read of the last `READ_WINDOW_DAYS`: the audit needs each of those.
 *
 * A read of the family `skill:*` stands for a read of every skill. So the audit can miss a write that nothing reads.
 * It never reports a write that a read could return.
 */

export const TAG_LOG_KEEP_DAYS = 45;
/** The audit compares the reads and the writes of this many days. */
export const READ_WINDOW_DAYS = 30;
export const TAG_LOG_MAX_ROWS = 5000;
export const TAG_LOG_BUFFER_MAX = 1000;
/** A longer signature is not logged. No tag set of the server comes near it. */
export const TAG_LOG_SIGNATURE_MAX = 2000;
/** The log writes to the database at most this often, after a call. The weekly job writes it too. */
export const TAG_LOG_FLUSH_MS = 60_000;

const KEPT_VALUES = new Set(["kind", "authority"]);
const DAY_MS = 86_400_000;

/** `skill:<id>` is `skill:*`. `kind:<value>` and `authority:<value>` stay as they are. A tag with no colon stays. */
export function normalTag(tag: string): string {
  const colon = tag.indexOf(":");
  if (colon < 0) return tag;
  const family = tag.slice(0, colon);
  return KEPT_VALUES.has(family) ? tag : `${family}:*`;
}

const normalSet = (tags: readonly string[]) => [...new Set(tags.map(normalTag))].sort();

/** The signature of a write: its tags, kept as above, sorted and joined with commas. */
export function writeSignature(tags: readonly string[]): string {
  return normalSet(tags).join(",");
}

/** The signature of a read: its tag groups as JSON, each group's tags kept as above and sorted, the groups sorted. */
export function readSignature(groups: readonly TagGroup[]): string {
  const normal = groups.map((group) => ({ match: group.match, tags: normalSet(group.tags) }));
  return JSON.stringify(normal.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

/** The tag groups of a read signature. */
export function parseReadSignature(signature: string): TagGroup[] {
  try {
    const parsed = JSON.parse(signature) as unknown;
    return Array.isArray(parsed) ? (parsed as TagGroup[]) : [];
  } catch {
    return [];
  }
}

/**
 * True when a read with these groups can return a write with these tags. Hindsight joins the groups with "and". A
 * group with `any` matches a write that has one of its tags. A group with `all` matches a write that has all of them.
 * A group that is not strict also matches a write with no tags. A read with no group reads every write.
 */
export function readCovers(groups: readonly TagGroup[], writeTags: ReadonlySet<string>): boolean {
  return groups.every((group) => {
    const tags = group.tags.map(normalTag);
    if (tags.length === 0) return true;
    if (writeTags.size === 0 && (group.match === "any" || group.match === "all")) return true;
    return group.match === "any" || group.match === "any_strict" ? tags.some((tag) => writeTags.has(tag)) : tags.every((tag) => writeTags.has(tag));
  });
}

export type TagDirection = "read" | "write";

export interface TagLogDeps {
  db: Database;
  log: Logger;
}

/** The part of the log that the memory service calls. It never throws, and it never waits. */
export interface TagRecorder {
  record(companyId: string, teamId: string, direction: TagDirection, signature: string, at?: Date): void;
}

export function createTagLog(deps: TagLogDeps) {
  const { db, log } = deps;
  const buffer = new Map<string, { companyId: string; teamId: string; direction: TagDirection; signature: string; day: string; count: number }>();
  let droppedCount = 0;
  let lastFlush = Date.now();
  let flushing: Promise<void> | null = null;

  async function flush(): Promise<void> {
    if (flushing) await flushing;
    if (buffer.size === 0) return;
    const entries = [...buffer.values()];
    buffer.clear();
    lastFlush = Date.now();
    flushing = (async () => {
      try {
        for (let i = 0; i < entries.length; i += 200) {
          const chunk = entries.slice(i, i + 200);
          await db
            .insert(memoryTagLog)
            .values(chunk.map((entry) => ({ id: newId(), ...entry })))
            .onConflictDoUpdate({
              target: [memoryTagLog.companyId, memoryTagLog.teamId, memoryTagLog.direction, memoryTagLog.signature, memoryTagLog.day],
              set: { count: sql`${memoryTagLog.count} + excluded.count` },
            });
        }
      } catch (err) {
        // A team deleted since the call has no row to point at. The log loses these counts, and the memory service goes on.
        log.warn("the memory tag log was not written", { entries: entries.length, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    try {
      await flushing;
    } finally {
      flushing = null;
    }
  }

  return {
    record(companyId: string, teamId: string, direction: TagDirection, signature: string, at: Date = new Date()): void {
      if (signature.length > TAG_LOG_SIGNATURE_MAX) return;
      const day = at.toISOString().slice(0, 10);
      const key = `${companyId}\n${teamId}\n${direction}\n${day}\n${signature}`;
      const entry = buffer.get(key);
      if (entry) entry.count += 1;
      else if (buffer.size >= TAG_LOG_BUFFER_MAX) droppedCount += 1;
      else buffer.set(key, { companyId, teamId, direction, signature, day, count: 1 });
      if (Date.now() - lastFlush >= TAG_LOG_FLUSH_MS && !flushing) void flush();
    },
    flush,
    /** How many entries the cap dropped since the start. */
    dropped: () => droppedCount,
    /**
     * Deletes the rows older than the days the log keeps. Past the cap of an organization, it deletes the oldest rows
     * first, the writes before the reads, and never a read of the last 30 days.
     */
    async cleanup(now: Date, options: { maxRows?: number } = {}): Promise<void> {
      const maxRows = options.maxRows ?? TAG_LOG_MAX_ROWS;
      const oldest = new Date(now.getTime() - TAG_LOG_KEEP_DAYS * DAY_MS).toISOString().slice(0, 10);
      const windowStart = new Date(now.getTime() - READ_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
      await db.delete(memoryTagLog).where(lt(memoryTagLog.day, oldest));
      const over = await db.execute<{ company_id: string }>(sql`select company_id from hindsight_os.memory_tag_log group by company_id having count(*) > ${maxRows}`);
      for (const { company_id: companyId } of over) {
        await db.execute(
          sql`delete from hindsight_os.memory_tag_log where id in (
                select id from hindsight_os.memory_tag_log where company_id = ${companyId}
                order by (direction = 'read' and day >= ${windowStart}) desc, day desc, count desc, id offset ${maxRows})
              and not (direction = 'read' and day >= ${windowStart})`,
        );
      }
    },
  };
}

export type TagLog = ReturnType<typeof createTagLog>;

/** The client of one team's bank, with each recall, reflect and retain logged. Every other call passes through. */
function loggedClient(client: HindsightBanks, companyId: string, teamId: string, tagLog: TagRecorder): HindsightBanks {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      const call = value as (...args: unknown[]) => unknown;
      if (prop === "recall" || prop === "reflect") {
        return (bankId: string, query: { tagGroups?: TagGroup[] | undefined }, ...rest: unknown[]) => {
          tagLog.record(companyId, teamId, "read", readSignature(query?.tagGroups ?? []));
          return call.call(target, bankId, query, ...rest);
        };
      }
      if (prop === "retain") {
        return (bankId: string, items: { tags: string[] }[], ...rest: unknown[]) => {
          for (const item of items ?? []) tagLog.record(companyId, teamId, "write", writeSignature(item.tags ?? []));
          return call.call(target, bankId, items, ...rest);
        };
      }
      return call.bind(target);
    },
  });
}

/** The MEMORY slot's banks, with each team's client logged. `bankCreated` stays on the banks it wraps. */
export function withTagLog(banks: OrganizationBanks, tagLog: TagRecorder): OrganizationBanks {
  return {
    async for(organization, team) {
      const target = await banks.for(organization, team);
      return { ...target, hindsight: loggedClient(target.hindsight, organization.id, team.id, tagLog) };
    },
    get bankCreated() {
      return banks.bankCreated;
    },
    set bankCreated(hook) {
      banks.bankCreated = hook;
    },
  };
}
