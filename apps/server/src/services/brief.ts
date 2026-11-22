import type { Database } from "@hindsight-os/db";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import type { CompanyRow } from "../repos/companies";
import type { OrganizationBanks } from "../slots/banks";
import { fnTag } from "./outcome-tags";
import { createTeamBanks } from "./team-banks";

/**
 * Plan Part E, Task E2: a reflect brief before work on a deliverable.
 *
 * Only a task on a work product gets a brief. Reflect reads the function's memories and lists what the work must do
 * and must avoid. The run prompt quotes the answer as data under "## Before you start". The brief never blocks a run:
 * on a timeout or an error the section is absent and the run goes on.
 */

/** A cached answer lives for one hour. */
export const BRIEF_TTL_MS = 60 * 60 * 1000;
/** A failed brief, a timeout or an error, is kept this long, so a slow Hindsight does not hold every run. */
export const BRIEF_FAILURE_TTL_MS = 5 * 60 * 1000;
/** The cache holds at most this many answers. A new answer past the bound drops the oldest one. */
export const BRIEF_CACHE_MAX = 500;
export const BRIEF_MAX_TOKENS = 1200;

/** What the brief is about. */
export interface BriefInput {
  company: CompanyRow;
  functionId: string;
  task: { title: string };
  workProduct: { id: string; title: string; typeLabel: string };
  /** The stage the task serves. Null when the work product has no stage. */
  stage: string | null;
  /** `briefTimeoutMs` of the function's pacing. */
  timeoutMs: number;
}

/**
 * The answers, by work product id and stage, in the server process. A Map keeps insertion order, so the first key is
 * the oldest. An answer that is read again keeps its place, because its age counts from when reflect wrote it.
 */
const entries = new Map<string, { text: string | null; at: number; ttl: number }>();
export const briefCache = {
  /** The answer, null for a failure that is still kept, or undefined when the cache has nothing for the key. */
  get(key: string, now: number): string | null | undefined {
    const hit = entries.get(key);
    if (!hit) return undefined;
    if (now - hit.at >= hit.ttl) {
      entries.delete(key);
      return undefined;
    }
    return hit.text;
  },
  /** A null text records a failure. It lives `BRIEF_FAILURE_TTL_MS`. An answer lives `BRIEF_TTL_MS`. */
  set(key: string, text: string | null, now: number): void {
    entries.delete(key);
    entries.set(key, { text, at: now, ttl: text === null ? BRIEF_FAILURE_TTL_MS : BRIEF_TTL_MS });
    while (entries.size > BRIEF_CACHE_MAX) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  },
  size: () => entries.size,
};

/** Empties the cache. A test calls it between cases. */
export function clearBriefs(): void {
  entries.clear();
}

export const briefKey = (workProductId: string, stage: string | null): string => `${workProductId}\u0000${stage ?? ""}`;

/** The question to reflect. It names no domain: the type label and the titles come from the organization's own rows. */
export function briefQuery(taskTitle: string, stage: string | null, typeLabel: string, workProductTitle: string): string {
  const at = stage === null ? "" : `, stage "${stage}"`;
  return `A worker is about to do "${taskTitle}"${at}, of the ${typeLabel} "${workProductTitle}". From what the person said, the reviews that failed, the results of earlier ${typeLabel}s and the examples the person wrote, list what this work must do and must avoid. Name the evidence for each item. Use under 250 words.`;
}

export interface BriefDeps {
  db: Database;
  banks: OrganizationBanks;
  log: Logger;
  now?: () => number;
}

/** Rejects after `ms`. The caller clears the timer, so a fast answer leaves no timer behind. */
function deadline(ms: number): { promise: Promise<never>; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the brief took more than ${ms} ms`)), ms);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

export function createBriefs(deps: BriefDeps) {
  const { db, log } = deps;
  const now = deps.now ?? Date.now;
  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  return {
    /**
     * The brief text, or null when there is none. This never throws.
     *
     * Two limits hold the run to `timeoutMs`. The client gets `timeoutMs`, so the real client aborts its request with
     * an abort signal. A race with a timer of the same length covers a client that does not stop.
     */
    async forRun(input: BriefInput): Promise<string | null> {
      const key = briefKey(input.workProduct.id, input.stage);
      const cached = briefCache.get(key, now());
      if (cached === null) return null;
      if (cached !== undefined) return cached.trim() ? cached : null;
      const at = { companyId: input.company.id, functionId: input.functionId, workProductId: input.workProduct.id };
      const limit = deadline(input.timeoutMs);
      try {
        const ask = async (): Promise<string | null> => {
          const fn = await findFunction(db, input.company.id, input.functionId);
          if (!fn) return null;
          const target = await teamBanks.existing(input.company, fn.teamId);
          if (!target) return null;
          const query = briefQuery(input.task.title, input.stage, input.workProduct.typeLabel, input.workProduct.title);
          const result = await target.hindsight.reflect(target.bankId, { query, tagGroups: [{ tags: [fnTag(fn.slug)], match: "any_strict" }], budget: "low", maxTokens: BRIEF_MAX_TOKENS, timeoutMs: input.timeoutMs });
          return result.text;
        };
        const text = await Promise.race([ask(), limit.promise]);
        if (text === null) return null;
        briefCache.set(key, text, now());
        return text.trim() ? text : null;
      } catch (err) {
        log.warn("the brief was not written; the run goes on without it", { ...at, error: errorOf(err) });
        briefCache.set(key, null, now());
        return null;
      } finally {
        limit.clear();
      }
    },
  };
}

export type BriefService = ReturnType<typeof createBriefs>;
