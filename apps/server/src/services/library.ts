import { and, desc, eq, sql } from "drizzle-orm";
import { libraryDocuments, newId, type Executor, type LibraryKind } from "@hindsight-os/db";

/**
 * Spec §3.1 and plan Task E1: the team's library. Until Hindsight knowledge banks ship, HOS keeps each research and
 * look-back report in its own database and searches it with Postgres full-text search.
 *
 * A search reads the documents of one team only. Spec §12 question 1 decides whether it also reads the documents of
 * the organization. The person has not answered it (plan Part W1).
 */
export interface LibraryDeps {
  db: Executor;
}

export interface LibraryWrite {
  companyId: string;
  teamId: string;
  kind: LibraryKind;
  title: string;
  body: string;
  /** What the document came from, such as `task:<id>`. A second write from the same source replaces the first. */
  sourceRef: string;
  taskId?: string | null;
  workProductId?: string | null;
}

/** One match of a search: no body, so a caller lists titles and dates. */
export interface LibraryMatch {
  id: string;
  kind: LibraryKind;
  title: string;
  taskId: string | null;
  workProductId: string | null;
  createdAt: string;
}

/** The longest title and body the library keeps. A longer text is cut. */
const TITLE_MAX = 500;
const BODY_MAX = 200_000;

/**
 * The words of a text as one `websearch_to_tsquery` input that matches any of them. Each word is joined with `or`.
 * The characters that the search syntax reads, such as a quote or a leading minus, are dropped.
 */
export function anyWordsQuery(text: string): string {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((word) => word !== "or"))].slice(0, 40).join(" or ");
}

export function createLibraryService(deps: LibraryDeps) {
  const { db } = deps;

  /** Adds a document, or replaces the document that came from the same source. Returns its id. */
  async function write(input: LibraryWrite, tx: Executor = db): Promise<string> {
    const values = {
      title: input.title.slice(0, TITLE_MAX),
      body: input.body.slice(0, BODY_MAX),
      kind: input.kind,
      teamId: input.teamId,
      taskId: input.taskId ?? null,
      workProductId: input.workProductId ?? null,
    };
    const [row] = await tx
      .insert(libraryDocuments)
      .values({ id: newId(), companyId: input.companyId, sourceRef: input.sourceRef, ...values })
      .onConflictDoUpdate({ target: [libraryDocuments.companyId, libraryDocuments.sourceRef], set: values })
      .returning({ id: libraryDocuments.id });
    return row!.id;
  }

  /**
   * The team's documents that match `query`, the best first, then the newest. `query` uses the syntax of
   * `websearch_to_tsquery`: every word must match. With `anyWords`, one word of the query is enough.
   */
  async function search(companyId: string, teamId: string, query: string, limit: number, options: { anyWords?: boolean } = {}): Promise<LibraryMatch[]> {
    const text = options.anyWords ? anyWordsQuery(query) : query.trim();
    if (text === "" || limit <= 0) return [];
    const q = sql`websearch_to_tsquery('english'::regconfig, ${text})`;
    const rows = await db
      .select({ id: libraryDocuments.id, kind: libraryDocuments.kind, title: libraryDocuments.title, taskId: libraryDocuments.taskId, workProductId: libraryDocuments.workProductId, createdAt: libraryDocuments.createdAt })
      .from(libraryDocuments)
      .where(and(eq(libraryDocuments.companyId, companyId), eq(libraryDocuments.teamId, teamId), sql`${libraryDocuments.search} @@ ${q}`))
      .orderBy(sql`ts_rank(${libraryDocuments.search}, ${q}) desc`, desc(libraryDocuments.createdAt))
      .limit(Math.min(limit, 50));
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  return { write, search };
}

export type LibraryService = ReturnType<typeof createLibraryService>;
