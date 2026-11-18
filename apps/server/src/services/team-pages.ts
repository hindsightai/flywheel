import { and, asc, count, eq, isNull } from "drizzle-orm";
import { memoryPages, newId, type Database, type Executor } from "@hindsight-os/db";
import { pacingOf, type TeamPage, type TeamPageAsked, type TeamPageReadBy } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, type BusinessFunctionRow } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import type { MemoryPageRow } from "../repos/memory-pages";
import { readByOf, type MemoryService, type StoredReadBy } from "./memory";
import { fnTag } from "./outcome-tags";
import { requireOnTeam } from "./team-lead";

/**
 * PRD 4.15.4: the pages of a function as agents read them, and the team pages the team keeps.
 *
 * Any agent on the team reads, searches, makes, changes and retires a team page. A make, a change and a retire are
 * the act `keep_page`, which `held-acts.ts` runs through the rules. This file checks the input and does the act.
 * Hindsight writes the body of each page from the facts. No agent and no person writes it.
 */

const NOT_YOUR_TEAM = "This function is not the work of your team.";
export const SERVER_KEEPS_PAGE = "The server keeps this page.";
const RETIRED = "This page is retired. Make a new page with another slug.";

/** The slug of the row of a team page. The prefix keeps it apart from the slugs of the server's pages. */
export const teamRowSlug = (slug: string) => `team-${slug}`;
const storedReadBy = (readBy: TeamPageReadBy): StoredReadBy => (readBy === "all" ? { all: true } : { routines: [...new Set(readBy)] });

export type TeamPageMemory = Pick<MemoryService, "teamPageHindsight" | "readPagesForRun" | "readableTagsFor" | "retainPageChange">;

export interface TeamPageServiceDeps {
  db: Database;
  log: Logger;
  memory: TeamPageMemory;
}

/** What a done act hands back: the page row after the act, and the retain that runs after the commit. */
export interface KeptPage {
  row: MemoryPageRow;
  after: () => Promise<void>;
}

export function toTeamPage(row: MemoryPageRow, body: { content: string; lastRefreshedAt: string | null } | undefined): TeamPage {
  return {
    id: row.id,
    businessFunctionId: row.businessFunctionId,
    kind: row.kind,
    name: row.name,
    tags: [...row.tags],
    readBy: readByOf(row.readBy),
    body: body?.content ?? null,
    lastRefreshedAt: body?.lastRefreshedAt ?? null,
    frozen: row.frozenAt !== null || row.retiredAt !== null,
    retiredAt: row.retiredAt?.toISOString() ?? null,
    reason: row.reason,
  };
}

export async function findPageRow(db: Executor, companyId: string, id: string, lock = false): Promise<MemoryPageRow | null> {
  const query = db.select().from(memoryPages).where(and(eq(memoryPages.companyId, companyId), eq(memoryPages.id, id))).limit(1);
  const [row] = lock ? await query.for("update") : await query;
  return row ?? null;
}

export function createTeamPageService(deps: TeamPageServiceDeps) {
  const { db, log, memory } = deps;

  async function companyOf(companyId: string) {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  async function functionOnTeam(companyId: string, agentId: string, businessFunctionId: string): Promise<BusinessFunctionRow> {
    const fn = await findFunction(db, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });
    await requireOnTeam(db, companyId, fn.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: fn.id, agentId }));
    return fn;
  }

  async function withBodies(companyId: string, rows: MemoryPageRow[]): Promise<TeamPage[]> {
    const bodies = await memory.readPagesForRun(await companyOf(companyId), rows);
    return rows.map((row) => toTeamPage(row, bodies.get(row.id)));
  }

  /** The team pages of the function that are not retired, oldest first. */
  const activeTeamRows = (tx: Executor, businessFunctionId: string) =>
    tx.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, businessFunctionId), eq(memoryPages.kind, "team"), isNull(memoryPages.retiredAt))).orderBy(asc(memoryPages.createdAt), asc(memoryPages.id));

  /** The tags of a team page: `fn:<slug>` first, then the tags the agent gave. */
  const tagsOf = (fn: BusinessFunctionRow, tags: readonly string[]) => [...new Set([fnTag(fn.slug), ...tags.map((tag) => tag.trim())])];

  /** A tag outside what the agent may recall gets 400. The yes of a person checks no tags: the ask checked them. */
  async function requireReadable(companyId: string, agentId: string | null, fn: BusinessFunctionRow, tags: readonly string[] | undefined): Promise<void> {
    if (!agentId || !tags) return;
    const allowed = await memory.readableTagsFor(companyId, agentId, fn.teamId);
    const refused = tags.find((tag) => !allowed.accepts(tag));
    if (refused) throw new ValidationError(`A page cannot read the tag ${refused}. ${allowed.sentence}`, { field: "tags", tag: refused });
  }

  /** The row of a change or a retire: a team page of this function that is not retired. */
  async function teamRowWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, pageId: string): Promise<MemoryPageRow> {
    const row = await findPageRow(tx, companyId, pageId, true);
    if (!row || row.businessFunctionId !== fn.id) throw new NotFoundError("Page not found", { pageId });
    if (row.kind !== "team") throw new ConflictError(SERVER_KEEPS_PAGE, { code: "server_page", pageId });
    if (row.retiredAt) throw new ConflictError(RETIRED, { code: "retired", pageId });
    return row;
  }

  const service = {
    /** The pages of the function that are not retired: the server's pages and the team pages, with their bodies. */
    async listForAgent(companyId: string, agentId: string, businessFunctionId: string): Promise<TeamPage[]> {
      const fn = await functionOnTeam(companyId, agentId, businessFunctionId);
      const rows = await db
        .select()
        .from(memoryPages)
        .where(and(eq(memoryPages.businessFunctionId, fn.id), isNull(memoryPages.retiredAt)))
        .orderBy(asc(memoryPages.createdAt), asc(memoryPages.id));
      return withBodies(companyId, rows);
    },

    /** One page with its body. Also a page that no longer refreshes, and a retired page. */
    async getForAgent(companyId: string, agentId: string, pageId: string): Promise<TeamPage> {
      const row = await findPageRow(db, companyId, pageId);
      if (!row) throw new NotFoundError("Page not found", { pageId });
      await functionOnTeam(companyId, agentId, row.businessFunctionId);
      return (await withBodies(companyId, [row]))[0]!;
    },

    /** Hindsight's page search, with only the hits whose page is a page of the function. */
    async searchForAgent(companyId: string, agentId: string, businessFunctionId: string, q: string) {
      const fn = await functionOnTeam(companyId, agentId, businessFunctionId);
      const rows = await db.select().from(memoryPages).where(eq(memoryPages.businessFunctionId, fn.id));
      if (rows.length === 0) return [];
      const byPage = new Map(rows.filter((row) => row.pageId).map((row) => [row.pageId!, row]));
      // The bank is the team's, so the search asks for as many hits as the team has pages. The pages of the other
      // functions of the team cannot use up the hits.
      const [teamPages] = await db.select({ n: count() }).from(memoryPages).where(eq(memoryPages.teamId, fn.teamId));
      const hits = await memory.teamPageHindsight.search(await companyOf(companyId), fn, q, Math.max(teamPages?.n ?? 0, rows.length));
      return hits.flatMap((hit) => {
        const row = byPage.get(hit.pageId);
        return row ? [{ id: row.id, name: row.name, snippet: hit.snippet, score: hit.score }] : [];
      });
    },

    /**
     * The checks of a `keep_page` act, on the act's transaction, under the function lock. A tag the agent may not
     * recall gets 400. A slug in use, a page of the server, a retired page, or a page past `maxTeamPages` gets 409.
     */
    async checkWithin(tx: Executor, companyId: string, agentId: string | null, fn: BusinessFunctionRow, change: TeamPageAsked): Promise<void> {
      if (change.op === "create") {
        await requireReadable(companyId, agentId, fn, change.tags);
        const [used] = await tx.select({ id: memoryPages.id }).from(memoryPages).where(and(eq(memoryPages.businessFunctionId, fn.id), eq(memoryPages.slug, teamRowSlug(change.slug)))).limit(1);
        if (used) throw new ConflictError(`The function has a page with the slug ${change.slug}, active or retired. Give another slug.`, { code: "slug_taken", slug: change.slug });
        const { maxTeamPages } = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
        const active = await activeTeamRows(tx, fn.id);
        if (active.length >= maxTeamPages) {
          throw new ConflictError(`The function has ${active.length} team pages, the most maxTeamPages allows. Retire one first. The pages: ${active.map((row) => `${JSON.stringify(row.name)} (${row.id})`).join(", ")}.`, { code: "too_many_pages", maxTeamPages });
        }
        return;
      }
      await teamRowWithin(tx, companyId, fn, change.pageId);
      if (change.op === "change") await requireReadable(companyId, agentId, fn, change.tags);
    },

    /**
     * Does a `keep_page` act on the caller's transaction. Hindsight's part runs first. A Hindsight failure throws, so
     * the transaction keeps no row. The record of the change goes to the team bank after the commit.
     */
    async applyWithin(tx: Executor, companyId: string, fn: BusinessFunctionRow, change: TeamPageAsked, actor: { kind: "agent" | "user"; id: string }, reason: string | null): Promise<KeptPage> {
      const company = await companyOf(companyId);
      const recipe = (row: MemoryPageRow) => ({ name: row.name, sourceQuery: row.sourceQuery, tags: [...row.tags], readBy: readByOf(row.readBy) });
      const record = (op: "create" | "change" | "retire", before: MemoryPageRow | null, after: MemoryPageRow | null) => () =>
        memory.retainPageChange({ companyId, businessFunctionId: fn.id, actor, op, reason, before: before ? recipe(before) : null, after: after ? recipe(after) : null });
      if (change.op === "create") {
        const tags = tagsOf(fn, change.tags);
        const name = `${change.name} (${change.slug})`;
        // This call to Hindsight runs inside the database transaction. When the commit fails after the call, Hindsight
        // keeps a page that has no row. The next create with the same slug gets 409 from Hindsight. Then the create
        // finds that page by its name and adopts it. The name holds the slug, so one slug gives one page.
        // A create with a different slug does not adopt the page. That page stays in Hindsight with no row.
        const made = await memory.teamPageHindsight.create(company, fn, { name, sourceQuery: change.sourceQuery, tags });
        const [row] = await tx
          .insert(memoryPages)
          .values({ id: newId(), companyId, teamId: fn.teamId, businessFunctionId: fn.id, kind: "team", ownerId: null, slug: teamRowSlug(change.slug), pageId: made.pageId, modelId: made.modelId, name, sourceQuery: change.sourceQuery, tags, readBy: storedReadBy(change.readBy), createdByKind: actor.kind, createdById: actor.id, reason })
          .returning();
        log.info("team page made", { companyId, businessFunctionId: fn.id, pageId: row!.id, actor: actor.kind });
        return { row: row!, after: record("create", null, row!) };
      }
      const before = await teamRowWithin(tx, companyId, fn, change.pageId);
      if (change.op === "retire") {
        await memory.teamPageHindsight.retire(company, fn, before);
        const [row] = await tx.update(memoryPages).set({ retiredAt: new Date(), updatedAt: new Date() }).where(eq(memoryPages.id, before.id)).returning();
        log.info("team page retired", { companyId, businessFunctionId: fn.id, pageId: before.id, actor: actor.kind });
        return { row: row!, after: record("retire", before, null) };
      }
      const slug = before.slug.slice("team-".length);
      const name = change.name !== undefined ? `${change.name} (${slug})` : undefined;
      const tags = change.tags !== undefined ? tagsOf(fn, change.tags) : undefined;
      await memory.teamPageHindsight.change(company, fn, before, { name, sourceQuery: change.sourceQuery, tags });
      const [row] = await tx
        .update(memoryPages)
        .set({
          ...(name !== undefined ? { name } : {}),
          ...(change.sourceQuery !== undefined ? { sourceQuery: change.sourceQuery } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(change.readBy !== undefined ? { readBy: storedReadBy(change.readBy) } : {}),
          updatedAt: new Date(),
        })
        .where(eq(memoryPages.id, before.id))
        .returning();
      log.info("team page changed", { companyId, businessFunctionId: fn.id, pageId: before.id, actor: actor.kind });
      return { row: row!, after: record("change", before, row!) };
    },

    /** The person retires a team page from the team page. No rule holds a person. */
    async retireByPerson(companyId: string, userId: string, pageId: string, reason: string | null): Promise<TeamPage> {
      const found = await findPageRow(db, companyId, pageId);
      if (!found) throw new NotFoundError("Page not found", { pageId });
      const fn = await findFunction(db, companyId, found.businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId: found.businessFunctionId });
      const kept = await db.transaction((tx) => service.applyWithin(tx, companyId, fn, { op: "retire", pageId }, { kind: "user", id: userId }, reason));
      void kept.after();
      return toTeamPage(kept.row, undefined);
    },
  };
  return service;
}

export type TeamPageService = ReturnType<typeof createTeamPageService>;
