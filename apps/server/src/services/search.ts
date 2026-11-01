import { and, asc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { agents, documentRevisions, documents, tasks, type Database } from "@hindsight-os/db";
import type { SearchResult, SearchResults } from "@hindsight-os/shared";

export interface SearchServiceDeps {
  db: Database;
}

/** The most rows of one kind that one search answers. The palette shows a short list. */
const PER_KIND = 10;

/** A query under this length answers nothing. One letter matches almost every row. */
export const MIN_QUERY = 2;

/** Escapes LIKE metacharacters so a search for "50%" matches literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Search over the four things a person looks for by name: tasks, deliverables, documents and agents.
 *
 * A deliverable is a task with a deliverable type. Its result kind is `work_item`. Every other task is a task. Each kind
 * matches on its title or name, and on its identifier when it has one. A document also matches on its
 * key and its current body. A document carries its owner, because the page that shows a document is the page of
 * its owner.
 */
export function createSearchService(deps: SearchServiceDeps) {
  const { db } = deps;

  async function search(companyId: string, query: string): Promise<SearchResults> {
    const q = query.trim();
    if (q.length < MIN_QUERY) return { items: [] };
    const pattern = likePattern(q);

    const matches = or(ilike(tasks.title, pattern), ilike(tasks.identifier, pattern));
    const [taskRows, workRows, documentRows, agentRows] = await Promise.all([
      db
        .select({ id: tasks.id, title: tasks.title, identifier: tasks.identifier })
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), isNull(tasks.deliverableTypeId), matches))
        .orderBy(sql`${tasks.id} desc`)
        .limit(PER_KIND),
      db
        .select({ id: tasks.id, title: tasks.title, identifier: tasks.identifier })
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), isNotNull(tasks.deliverableTypeId), matches))
        .orderBy(sql`${tasks.id} desc`)
        .limit(PER_KIND),
      db
        .select({ id: documents.id, title: documents.title, key: documents.key, ownerKind: documents.ownerKind, ownerId: documents.ownerId })
        .from(documents)
        // The current revision only: an old body names things the document no longer says.
        .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(eq(documents.companyId, companyId), or(ilike(documents.title, pattern), ilike(documents.key, pattern), ilike(documentRevisions.body, pattern))))
        .orderBy(sql`${documents.id} desc`)
        .limit(PER_KIND),
      db
        .select({ id: agents.id, name: agents.name, title: agents.title })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), or(ilike(agents.name, pattern), ilike(agents.title, pattern))))
        .orderBy(asc(agents.name))
        .limit(PER_KIND),
    ]);

    const ownerIdentifiers = await documentOwnerIdentifiers(companyId, documentRows);

    const items: SearchResult[] = [
      ...workRows.map((row): SearchResult => ({ kind: "work_item", id: row.id, title: row.title, identifier: row.identifier, detail: null, owner: null })),
      ...documentRows.map(
        (row): SearchResult => ({
          kind: "document",
          id: row.id,
          title: row.title,
          identifier: null,
          detail: row.key,
          owner: { kind: row.ownerKind, id: row.ownerId, identifier: ownerIdentifiers.get(row.ownerId) ?? null },
        }),
      ),
      ...taskRows.map((row): SearchResult => ({ kind: "task", id: row.id, title: row.title, identifier: row.identifier, detail: null, owner: null })),
      ...agentRows.map((row): SearchResult => ({ kind: "agent", id: row.id, title: row.name, identifier: null, detail: row.title, owner: null })),
    ];
    return { items };
  }

  /** The identifier of each document owner that is a task. Other owners have none. */
  async function documentOwnerIdentifiers(companyId: string, rows: { ownerKind: string; ownerId: string }[]): Promise<Map<string, string>> {
    const taskIds = rows.filter((row) => row.ownerKind === "task").map((row) => row.ownerId);
    if (taskIds.length === 0) return new Map();
    const owners = await db.select({ id: tasks.id, identifier: tasks.identifier }).from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.id, taskIds)));
    return new Map(owners.map((row) => [row.id, row.identifier]));
  }

  return { search };
}

export type SearchService = ReturnType<typeof createSearchService>;
