import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { assets, documentRevisions, documents, libraryDocuments, newId, skillFiles, skills, taskAttachments, tasks, teams, type Executor, type LibraryKind } from "@hindsight-os/db";
import { parseSkillMarkdown } from "@hindsight-os/skills-catalog";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { skillOfTask, teamOfTaskRow } from "../repos/function-of-task";
import { libraryMayCopy } from "./trust";

/**
 * Spec §3.1 and plan Task E1: the library. Until Hindsight knowledge banks ship, HOS keeps each research and
 * look-back report in its own database and searches it with Postgres full-text search.
 *
 * Plan Part W1, the person's answer of 2026-11-23: the organization has one library. Each document keeps the team
 * that wrote it in `team_id`, its team tag. A search reads the documents of the whole organization. A search that
 * names teams reads the documents of those teams only.
 */
export interface LibraryDeps {
  db: Executor;
  log?: Logger;
  /** Reads the bytes of an attached file. `app.ts` fills it in after the attachment service is built. */
  files?: { current: { content(assetId: string): Promise<{ bytes: Buffer }> } | null };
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
  /** The team tag of the document: the team that wrote it. */
  teamId: string;
  teamSlug: string;
  teamName: string;
  taskId: string | null;
  workProductId: string | null;
  createdAt: string;
}

export interface LibrarySearchOptions {
  /** One word of the query is enough. Without it, every word must match. */
  anyWords?: boolean;
  /** Only the documents of these teams. Without it, the documents of the whole organization. An empty list finds nothing. */
  teamIds?: readonly string[];
}

/** The longest title and body the library keeps. A longer text is cut. */
const TITLE_MAX = 500;
const BODY_MAX = 200_000;
/** An attached file of this size or less, with a text type, gives its text. A larger file gives its name and type. */
const FILE_TEXT_MAX_BYTES = 1_000_000;
/** The most attached files of one task that the library keeps. The oldest are kept. */
export const FILES_MAX = 10;
/** How many times, and how far apart, a research write reads the task again while its close commits. */
const DONE_READS = 5;
const DONE_READ_GAP_MS = 200;
/** Postgres text cannot hold a NUL byte. runtime-faults.ts strips it the same way. */
const withoutNul = (text: string): string => text.replaceAll("\u0000", "");
const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isText = (contentType: string) => contentType.startsWith("text/") || ["application/json", "application/xml"].includes(contentType) || contentType.endsWith("+json") || contentType.endsWith("+xml");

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
      title: withoutNul(input.title).slice(0, TITLE_MAX),
      body: withoutNul(input.body).slice(0, BODY_MAX),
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
   * The documents of the organization that match `query`, the best first, then the newest. `teamIds` keeps the
   * documents of those teams only. `query` uses the syntax of `websearch_to_tsquery`: every word must match. With
   * `anyWords`, one word of the query is enough.
   */
  async function search(companyId: string, query: string, limit: number, options: LibrarySearchOptions = {}): Promise<LibraryMatch[]> {
    const text = options.anyWords ? anyWordsQuery(query) : query.trim();
    if (text === "" || limit <= 0 || options.teamIds?.length === 0) return [];
    const q = sql`websearch_to_tsquery('english'::regconfig, ${text})`;
    const rows = await db
      .select({
        id: libraryDocuments.id,
        kind: libraryDocuments.kind,
        title: libraryDocuments.title,
        teamId: libraryDocuments.teamId,
        teamSlug: teams.slug,
        teamName: teams.name,
        taskId: libraryDocuments.taskId,
        workProductId: libraryDocuments.workProductId,
        createdAt: libraryDocuments.createdAt,
      })
      .from(libraryDocuments)
      .innerJoin(teams, eq(teams.id, libraryDocuments.teamId))
      .where(and(eq(libraryDocuments.companyId, companyId), options.teamIds ? inArray(libraryDocuments.teamId, [...options.teamIds]) : undefined, sql`${libraryDocuments.search} @@ ${q}`))
      .orderBy(sql`ts_rank(${libraryDocuments.search}, ${q}) desc`, desc(libraryDocuments.createdAt))
      .limit(Math.min(limit, 50));
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  /** The frontmatter of the current version of a skill. Null for a skill with no SKILL.md, or one that does not parse. */
  async function frontmatterOf(companyId: string, skillId: string) {
    const [row] = await db
      .select({ body: skillFiles.body })
      .from(skills)
      .innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md")))
      .where(and(eq(skills.companyId, companyId), eq(skills.id, skillId)))
      .limit(1);
    if (!row) return null;
    try {
      return parseSkillMarkdown(row.body).frontmatter;
    } catch {
      return null;
    }
  }

  /** Spec §6.5: true when the current version of the skill declares `output: research`. A skill that does not parse does not. */
  const isResearchSkill = async (companyId: string, skillId: string): Promise<boolean> => (await frontmatterOf(companyId, skillId))?.output === "research";

  /** Spec §8.4: true when the current version of the skill declares `reads: library`. Plan Task F3 reads it. */
  const readsLibrary = async (companyId: string, skillId: string): Promise<boolean> => (await frontmatterOf(companyId, skillId))?.reads === "library";

  /** The text of an attached file, or its name and type when the file is not text or is too large to read. */
  async function textOfFile(file: { assetId: string; contentType: string; byteSize: number; filename: string }): Promise<string> {
    const named = `${file.filename} (${file.contentType}, ${file.byteSize} bytes).`;
    const reader = deps.files?.current;
    if (!reader || !isText(file.contentType) || file.byteSize > FILE_TEXT_MAX_BYTES) return named;
    try {
      return `${named}\n\n${(await reader.content(file.assetId)).bytes.toString("utf8")}`;
    } catch (err) {
      deps.log?.warn("the library keeps the name of a file it could not read", { assetId: file.assetId, error: errorOf(err) });
      return named;
    }
  }

  /** One row, on its own. A failed write is logged, and the other rows of the task are still written. */
  async function writeOne(input: LibraryWrite): Promise<boolean> {
    try {
      await write(input);
      return true;
    } catch (err) {
      deps.log?.warn("a research document did not reach the library", { companyId: input.companyId, sourceRef: input.sourceRef, error: errorOf(err) });
      return false;
    }
  }

  /**
   * The done task, read after its close commits. A close on a caller's transaction can commit a little later, so
   * this reads the task again a few times. Null when the task is not done by then, with a warning that names it.
   */
  async function doneTask(companyId: string, taskId: string) {
    for (let attempt = 0; attempt < DONE_READS; attempt += 1) {
      const [task] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
      if (!task) return null;
      if (task.status === "done") return task;
      await new Promise((resolve) => setTimeout(resolve, DONE_READ_GAP_MS));
    }
    deps.log?.warn("a research task was not done after the last read, so its documents stay out of the library", { companyId, taskId, reads: DONE_READS });
    return null;
  }

  /**
   * Spec §6.5 and plan Task E2: a done task on a skill with `output: research` adds its result document and its
   * attached files to the library, with the team of the task as their team tag. The agent does not decide whether to write. The result document is the
   * newest document of the task that every agent may read: `libraryMayCopy` keeps out a body that the prompt hides.
   * At most `FILES_MAX` files are kept. It runs after the close commits, outside its transaction, and it never
   * throws. Returns how many documents it wrote.
   */
  async function addResearchOf(companyId: string, taskId: string): Promise<number> {
    try {
      const task = await doneTask(companyId, taskId);
      const skill = task ? await skillOfTask(db, companyId, task.id) : null;
      if (!task || !skill || !(await isResearchSkill(companyId, skill.id))) return 0;
      const agent = task.assigneeKind === "agent" && task.assigneeId ? await findAgent(db, companyId, task.assigneeId) : null;
      const teamId = await teamOfTaskRow(db, companyId, task, agent);
      if (!teamId) {
        deps.log?.warn("a research task has no team, so its documents stay out of the library", { companyId, taskId });
        return 0;
      }
      const base = { companyId, teamId, taskId: task.id, workProductId: task.workProductId };
      const docs = await db
        .select({ id: documents.id, title: documents.title, body: documentRevisions.body, sourceTrust: documents.sourceTrust })
        .from(documents)
        .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "task"), eq(documents.ownerId, task.id)))
        .orderBy(desc(documentRevisions.createdAt), desc(documents.id));
      const result = docs.find((doc) => libraryMayCopy(doc.sourceTrust ?? null));
      let written = 0;
      if (result && (await writeOne({ ...base, kind: "research", title: result.title, body: result.body, sourceRef: `document:${result.id}` }))) written += 1;
      const files = await db
        .select({ assetId: assets.id, contentType: assets.contentType, byteSize: assets.byteSize, filename: assets.originalFilename })
        .from(taskAttachments)
        .innerJoin(assets, eq(assets.id, taskAttachments.assetId))
        .where(and(eq(taskAttachments.companyId, companyId), eq(taskAttachments.taskId, task.id)))
        .orderBy(asc(taskAttachments.createdAt), asc(taskAttachments.id))
        .limit(FILES_MAX);
      for (const file of files) {
        const filename = file.filename ?? `A file attached to ${task.identifier}`;
        if (await writeOne({ ...base, kind: "source", title: filename, body: await textOfFile({ ...file, filename }), sourceRef: `asset:${file.assetId}` })) written += 1;
      }
      return written;
    } catch (err) {
      deps.log?.warn("the documents of a research task did not reach the library", { companyId, taskId, error: errorOf(err) });
      return 0;
    }
  }

  return { write, search, addResearchOf, readsLibrary };
}

export type LibraryService = ReturnType<typeof createLibraryService>;
/** The seam the task service calls after a task closes. */
export type LibraryResearchSeam = Pick<LibraryService, "addResearchOf">;
