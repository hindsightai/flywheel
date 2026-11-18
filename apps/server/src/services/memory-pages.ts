import { and, eq, notInArray } from "drizzle-orm";
import { tasks, type Database } from "@hindsight-os/db";
import { HindsightError, type PageTrigger } from "@hindsight-os/hindsight-client";
import { pacingOf } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findFunction, type BusinessFunctionRow } from "../repos/business-functions";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import { ConflictError } from "../errors";
import { findMemoryPage, insertMemoryPage, refreshingMemoryPages, updateMemoryPage, type MemoryPageKind, type MemoryPageRow } from "../repos/memory-pages";
import type { OrganizationBank } from "../slots/banks";
import { findGoal } from "./goals";
import { findHypothesis } from "./hypotheses";
import { activeNorthStarOf } from "./north-stars";
import { fnTag, hypothesisTag, measureTag } from "./outcome-tags";
import type { TeamBanks } from "./team-banks";

/**
 * PRD 4.15.3: the knowledge pages that Hindsight writes from the facts of a team bank. Each page reads the facts that
 * carry all its tags. The server keeps the recipe of each page in `memory_pages`, and Hindsight keeps the body.
 *
 * Each call here runs after the commit of its trigger. A Hindsight failure is logged and leaves no row, so the next
 * trigger tries again. No call throws.
 */

/** The evidence rule of the fixed models (team pages PRD 3.1). Each source query ends with it. */
export const PAGE_EVIDENCE_SUFFIX = "For each point, give the number of events that show it and the date of the last one. Do not guess. Leave out a point that no event shows.";

/** The subfolders of the folder of a function, PRD 4.15.3. */
export const PAGE_FOLDERS = { hypotheses: "Hypotheses", goals: "Goals", team: "Team pages", retired: "Retired" } as const;

/**
 * A page reads raw facts only. Hindsight writes an observation with the tags of its scope alone, so an observation
 * never carries `hypothesis:`, `goal:` or `kind:`.
 */
const FACT_TYPES: NonNullable<PageTrigger["factTypes"]> = ["world", "experience"];
const refreshing: PageTrigger = { refreshAfterConsolidation: true, mode: "delta", factTypes: FACT_TYPES };
const frozen: PageTrigger = { refreshAfterConsolidation: false, mode: "delta", factTypes: FACT_TYPES };

const query = (...sentences: string[]) => [...sentences, PAGE_EVIDENCE_SUFFIX].join(" ");

const northStarQuery = (measureKey: string) =>
  query(
    `What moved ${measureKey} up or down?`,
    `List the work, the changes and the events that the facts tie to a change of ${measureKey}.`,
    `For each one, say if it moved ${measureKey} toward the north star, away from it, or not at all.`,
  );
const TRIED_QUERY = query("What did the team try?", "List each hypothesis, the work that tested it, and its result: held, failed, dropped or still open.", "Give the numbers that decided each result.");
const EFFECTS_QUERY = query("Which decisions of the team moved the north star?", "List each kind of decision and its effect: helped, hurt or no change.", "Give the change in the measure for each decision.");
const hypothesisQuery = (title: string) =>
  query(`What do the facts show about the hypothesis "${title}"?`, "List the evidence for it and the evidence against it.", "Give the results and the comments that speak to it.");
const goalQuery = (goal: string) => query(`How is the goal ${goal} going?`, "List the work done for it, the results of that work, and what changed its pace.", "Give the readings with their dates.");

interface PageSpec {
  kind: MemoryPageKind;
  slug: string;
  ownerId: string | null;
  name: string;
  sourceQuery: string;
  tags: string[];
  folder: "function" | "hypotheses" | "goals";
}

export interface MemoryPagesDeps {
  db: Database;
  log: Logger;
  teamBanks: Pick<TeamBanks, "ofTeamId">;
}

export function createMemoryPages(deps: MemoryPagesDeps) {
  const { db, log, teamBanks } = deps;
  const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

  /** The folder of the function and its subfolders. Each call reads the tree first and makes only what is missing. */
  async function foldersOf(target: OrganizationBank, fn: BusinessFunctionRow): Promise<Record<PageSpec["folder"] | "team" | "retired", string>> {
    const top = await target.hindsight.ensureFolder(target.bankId, { name: `${fn.name} (${fn.slug})`, parentId: null });
    const ids: Record<string, string> = {};
    for (const [key, name] of Object.entries(PAGE_FOLDERS)) ids[key] = await target.hindsight.ensureFolder(target.bankId, { name, parentId: top });
    return { function: top, hypotheses: ids.hypotheses!, goals: ids.goals!, team: ids.team!, retired: ids.retired! };
  }

  /** The bank of the function's team. A team page needs one, so this throws when there is none. */
  async function bankOf(company: CompanyRow, fn: BusinessFunctionRow): Promise<OrganizationBank> {
    const target = await teamBanks.ofTeamId(company, fn.teamId);
    if (!target) throw new ConflictError("The function's team has no memory bank.", { businessFunctionId: fn.id });
    return target;
  }

  /**
   * A team page with a tag other than `fn:` reads raw facts only (Decision 9). A page of `fn:` tags alone reads the
   * observations too.
   */
  const teamTrigger = (tags: readonly string[], refresh: boolean): PageTrigger => {
    const raw = tags.some((tag) => !tag.startsWith("fn:"));
    return { refreshAfterConsolidation: refresh, mode: "delta", ...(raw ? { factTypes: FACT_TYPES } : {}) };
  };

  /**
   * Makes the page when the function has no row of its slug. A row whose name, query or tags differ gets the change
   * with `updatePage`. A frozen page is left as it is. A page that Hindsight already holds by that name in the folder
   * gets the recipe and a row.
   */
  async function ensurePage(company: CompanyRow, fn: BusinessFunctionRow, spec: PageSpec): Promise<void> {
    try {
      const target = await teamBanks.ofTeamId(company, fn.teamId);
      if (!target) return;
      const row = await findMemoryPage(db, fn.id, spec.slug);
      if (row) {
        if (row.frozenAt || !row.pageId) return;
        const same = row.name === spec.name && row.sourceQuery === spec.sourceQuery && row.tags.length === spec.tags.length && row.tags.every((tag, i) => tag === spec.tags[i]);
        if (same) return;
        await target.hindsight.updatePage(target.bankId, row.pageId, { name: spec.name, sourceQuery: spec.sourceQuery, tags: spec.tags });
        await updateMemoryPage(db, row.id, { name: spec.name, sourceQuery: spec.sourceQuery, tags: spec.tags });
        log.info("memory page changed", { companyId: company.id, businessFunctionId: fn.id, slug: spec.slug });
        return;
      }
      const folders = await foldersOf(target, fn);
      const { pageMaxTokens } = pacingOf(fn.pacing, company.pacing);
      const parentId = folders[spec.folder];
      let made: { pageId: string; modelId: string };
      try {
        made = await target.hindsight.createPage(target.bankId, { name: spec.name, sourceQuery: spec.sourceQuery, parentId, tags: spec.tags, maxTokens: pageMaxTokens, trigger: refreshing });
      } catch (err) {
        // Hindsight holds a page of this name in the folder: an earlier make whose row write failed. Adopt it.
        const held = err instanceof HindsightError && err.status === 409 ? await target.hindsight.findPage(target.bankId, { name: spec.name, parentId }) : null;
        if (!held) throw err;
        await target.hindsight.updatePage(target.bankId, held.pageId, { sourceQuery: spec.sourceQuery, tags: spec.tags });
        made = held;
        log.info("memory page adopted", { companyId: company.id, businessFunctionId: fn.id, slug: spec.slug, pageId: held.pageId });
      }
      await insertMemoryPage(db, { companyId: company.id, teamId: fn.teamId, businessFunctionId: fn.id, kind: spec.kind, ownerId: spec.ownerId, slug: spec.slug, pageId: made.pageId, modelId: made.modelId, name: spec.name, sourceQuery: spec.sourceQuery, tags: spec.tags });
      log.info("memory page made", { companyId: company.id, businessFunctionId: fn.id, slug: spec.slug, pageId: made.pageId });
    } catch (err) {
      const status = err instanceof HindsightError ? err.status : undefined;
      log.warn("the memory page was not made", { companyId: company.id, businessFunctionId: fn.id, slug: spec.slug, status, error: errorOf(err) });
    }
  }

  async function load(companyId: string, businessFunctionId: string) {
    const [company, fn] = await Promise.all([findCompanyById(db, companyId), findFunction(db, companyId, businessFunctionId)]);
    return company && fn ? { company, fn } : null;
  }

  async function guarded(what: string, ids: Record<string, string>, act: () => Promise<void>): Promise<void> {
    try {
      await act();
    } catch (err) {
      log.warn(`the ${what} page was not made`, { ...ids, error: errorOf(err) });
    }
  }

  return {
    /**
     * PRD 4.15.4: Hindsight's part of a team page. Each call throws on a Hindsight failure, so the caller can refuse
     * the act and keep no row. The source query gets the evidence suffix.
     */
    teamPage: {
      async create(company: CompanyRow, fn: BusinessFunctionRow, input: { name: string; sourceQuery: string; tags: readonly string[] }): Promise<{ pageId: string; modelId: string }> {
        const target = await bankOf(company, fn);
        const folders = await foldersOf(target, fn);
        const { pageMaxTokens } = pacingOf(fn.pacing, company.pacing);
        const page = { name: input.name, sourceQuery: query(input.sourceQuery), parentId: folders.team, tags: [...input.tags], maxTokens: pageMaxTokens, trigger: teamTrigger(input.tags, true) };
        try {
          return await target.hindsight.createPage(target.bankId, page);
        } catch (err) {
          // Hindsight holds a page of this name in "Team pages": an earlier make whose commit failed. Adopt it.
          const held = err instanceof HindsightError && err.status === 409 ? await target.hindsight.findPage(target.bankId, { name: page.name, parentId: page.parentId }) : null;
          if (!held) throw err;
          await target.hindsight.updatePage(target.bankId, held.pageId, { sourceQuery: page.sourceQuery, tags: page.tags, trigger: page.trigger });
          log.info("team page adopted", { companyId: company.id, businessFunctionId: fn.id, pageId: held.pageId });
          return held;
        }
      },
      /** A change of the name, the query or the tags. A change of the query or the tags refreshes the page now. */
      async change(company: CompanyRow, fn: BusinessFunctionRow, row: Pick<MemoryPageRow, "pageId" | "modelId">, change: { name?: string | undefined; sourceQuery?: string | undefined; tags?: readonly string[] | undefined }): Promise<void> {
        if (!row.pageId) return;
        const target = await bankOf(company, fn);
        await target.hindsight.updatePage(target.bankId, row.pageId, {
          ...(change.name !== undefined ? { name: change.name } : {}),
          ...(change.sourceQuery !== undefined ? { sourceQuery: query(change.sourceQuery) } : {}),
          ...(change.tags !== undefined ? { tags: [...change.tags], trigger: teamTrigger(change.tags, true) } : {}),
        });
        if ((change.sourceQuery !== undefined || change.tags !== undefined) && row.modelId) await target.hindsight.refreshMentalModel(target.bankId, row.modelId);
      },
      /** Retire: the page moves to "Retired" and stops its refresh. It stays readable. */
      async retire(company: CompanyRow, fn: BusinessFunctionRow, row: Pick<MemoryPageRow, "pageId" | "tags">): Promise<void> {
        if (!row.pageId) return;
        const target = await bankOf(company, fn);
        const folders = await foldersOf(target, fn);
        await target.hindsight.updatePage(target.bankId, row.pageId, { parentId: folders.retired, trigger: teamTrigger(row.tags, false) });
      },
      /** Hindsight's page search in the function's bank. */
      async search(company: CompanyRow, fn: BusinessFunctionRow, q: string, limit: number) {
        const target = await bankOf(company, fn);
        return target.hindsight.searchPages(target.bankId, q, limit);
      },
    },

    /** "What moves <measure>", tags `fn:<slug>` and `measure:<key>`. A change of the measure changes the page. */
    async northStarPage(companyId: string, businessFunctionId: string): Promise<void> {
      await guarded("north star", { companyId, businessFunctionId }, async () => {
        const loaded = await load(companyId, businessFunctionId);
        const northStar = loaded ? await activeNorthStarOf(db, companyId, businessFunctionId) : null;
        if (!loaded || !northStar) return;
        const key = northStar.measureKey.toLowerCase();
        await ensurePage(loaded.company, loaded.fn, { kind: "north-star", slug: "north-star", ownerId: null, name: `What moves ${key}`, sourceQuery: northStarQuery(key), tags: [fnTag(loaded.fn.slug), measureTag(key)], folder: "function" });
      });
    },

    /** "What we tried", made with the first hypothesis, and "Evidence on: <title> (<slug>)" in "Hypotheses". */
    async hypothesisPages(companyId: string, hypothesisId: string): Promise<void> {
      await guarded("hypothesis", { companyId, hypothesisId }, async () => {
        const hypothesis = await findHypothesis(db, companyId, hypothesisId);
        const loaded = hypothesis ? await load(companyId, hypothesis.businessFunctionId) : null;
        if (!hypothesis || !loaded) return;
        await ensurePage(loaded.company, loaded.fn, { kind: "tried", slug: "tried", ownerId: null, name: "What we tried", sourceQuery: TRIED_QUERY, tags: [fnTag(loaded.fn.slug), "kind:hypothesis"], folder: "function" });
        await ensurePage(loaded.company, loaded.fn, {
          kind: "hypothesis",
          slug: `hypothesis-${hypothesis.slug}`,
          ownerId: hypothesis.id,
          name: `Evidence on: ${hypothesis.title} (${hypothesis.slug})`,
          sourceQuery: hypothesisQuery(hypothesis.title),
          tags: [hypothesisTag(hypothesis.slug)],
          folder: "hypotheses",
        });
      });
    },

    /** "How <goal> is going (<goal id>)" in "Goals", with the one tag `goal:<goal id>`. Only an active goal gets it. */
    async goalPage(companyId: string, goalId: string): Promise<void> {
      await guarded("goal", { companyId, goalId }, async () => {
        const goal = await findGoal(db, companyId, goalId);
        const loaded = goal && goal.status === "active" ? await load(companyId, goal.businessFunctionId) : null;
        if (!goal || !loaded) return;
        const words = `${goal.measureKey} to ${goal.target} by ${goal.endOn}`;
        await ensurePage(loaded.company, loaded.fn, { kind: "goal", slug: `goal-${goal.id}`, ownerId: goal.id, name: `How ${words} is going (${goal.id})`, sourceQuery: goalQuery(words), tags: [`goal:${goal.id}`], folder: "goals" });
      });
    },

    /** "Decisions and their effects", tags `fn:<slug>` and `kind:effect`. The first settled decision makes it. */
    async effectsPage(companyId: string, businessFunctionId: string): Promise<void> {
      await guarded("effects", { companyId, businessFunctionId }, async () => {
        const loaded = await load(companyId, businessFunctionId);
        if (!loaded) return;
        await ensurePage(loaded.company, loaded.fn, { kind: "effects", slug: "effects", ownerId: null, name: "Decisions and their effects", sourceQuery: EFFECTS_QUERY, tags: [fnTag(loaded.fn.slug), "kind:effect"], folder: "function" });
      });
    },

    /**
     * The daily job: a page whose hypothesis is decided, or whose goal ended with no open review, gets one last refresh and then
     * no refresh. The page stays readable. The delay of one daily run lets Hindsight store the decision fact first.
     * Answers how many pages stopped.
     */
    async freezeDue(companyId: string, businessFunctionId: string, now: Date): Promise<number> {
      let stopped = 0;
      try {
        const loaded = await load(companyId, businessFunctionId);
        if (!loaded) return 0;
        for (const row of await refreshingMemoryPages(db, businessFunctionId, ["hypothesis", "goal"])) {
          if (!row.ownerId || !row.pageId || !row.modelId) continue;
          let done = false;
          if (row.kind === "hypothesis") {
            const hypothesis = await findHypothesis(db, companyId, row.ownerId);
            done = hypothesis !== null && (hypothesis.status === "held" || hypothesis.status === "failed" || hypothesis.status === "dropped");
          } else {
            // The goal ended (met, missed, dropped or declined), and no review of it is open.
            const goal = await findGoal(db, companyId, row.ownerId);
            if (goal !== null && goal.status !== "active" && goal.status !== "proposed") {
              const [openReview] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, row.ownerId), eq(tasks.openedWith, "goal_ended"), notInArray(tasks.status, ["done", "cancelled"]))).limit(1);
              done = openReview === undefined;
            }
          }
          if (!done) continue;
          try {
            const target = await teamBanks.ofTeamId(loaded.company, row.teamId);
            if (!target) continue;
            await target.hindsight.refreshMentalModel(target.bankId, row.modelId);
            await target.hindsight.updatePage(target.bankId, row.pageId, { trigger: frozen });
            await updateMemoryPage(db, row.id, { frozenAt: now });
            stopped += 1;
            log.info("memory page stopped its refresh", { companyId, businessFunctionId, slug: row.slug });
          } catch (err) {
            log.warn("the memory page did not stop its refresh", { companyId, businessFunctionId, slug: row.slug, error: errorOf(err) });
          }
        }
      } catch (err) {
        log.warn("the memory pages were not checked", { companyId, businessFunctionId, error: errorOf(err) });
      }
      return stopped;
    },
  };
}

export type MemoryPages = ReturnType<typeof createMemoryPages>;
