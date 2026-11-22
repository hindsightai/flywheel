import { and, eq } from "drizzle-orm";
import { newId, pipelines, routines, workProducts, type Database, type Executor } from "@hindsight-os/db";
import {
  CHARTER_MAX_CHARS,
  MISSION_MAX_CHARS,
  ORGANIZATION_MISSION_DOCUMENT,
  PLAN_DOCUMENT,
  PLAN_MAX_CHARS,
  Slug,
  slugify,
  type Document,
  type DocumentCreate,
  type DocumentDetail,
  type DocumentOwnerKind,
  type DocumentPatch,
  type DocumentRevise,
  type DocumentRevision,
  type DocumentRevisionList,
  type SourceTrust,
} from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findCompanyById, lockCompany, updateCompany } from "../repos/companies";
import * as repo from "../repos/documents";
import { deleteLinks } from "../repos/hindsight-links";
import { findTask } from "../repos/tasks";
import { CHARTER_TOO_LONG, isCharter, keepCharterInStep } from "./charter";
import type { MemoryService } from "./memory";
import type { ReasonColumns } from "./reason-links";

export interface DocumentServiceDeps {
  db: Database;
  log: Logger;
  /**
   * Part 5: a mission, plan or charter revision goes to memory after the commit, with its reason. Part A: a plan
   * revision also gives the team bank its new purpose.
   */
  memory?: Pick<MemoryService, "retainChange" | "retainExemplar"> | undefined;
}

/** True for the organization's own mission document. */
const isOrganizationMission = (doc: { ownerKind: DocumentOwnerKind; key: string }): boolean => doc.ownerKind === "company" && doc.key === ORGANIZATION_MISSION_DOCUMENT.key;

/** The 400 a mission over the limit gets. */
export const MISSION_TOO_LONG = "The mission is too long. Keep it under 20,000 characters.";

/** Part 9: true for a business function's plan. */
export const isPlan = (doc: { ownerKind: DocumentOwnerKind; key: string }): boolean => doc.ownerKind === "pipeline" && doc.key === PLAN_DOCUMENT.key;

/** The 400 a plan over the limit gets. */
export const PLAN_OVER_LIMIT = "The plan is too long. Keep it under 20,000 characters.";

/** True for the organization's mission or a function's plan: every prompt carries each, and memory keeps each change. */
const isMission = (doc: { ownerKind: DocumentOwnerKind; key: string }): boolean => isOrganizationMission(doc) || isPlan(doc);

/**
 * Every prompt shows the charter, the organization's mission and the plan, so each one has a limit. A longer text is refused.
 *
 * The document's own limit is 500,000 characters, and the column and the prompt keep only 20,000.
 */
function assertWithinLimit(doc: { ownerKind: DocumentOwnerKind; key: string }, body: string): void {
  if (isCharter(doc) && body.length > CHARTER_MAX_CHARS) throw new ValidationError(CHARTER_TOO_LONG, { fields: [{ path: "body", message: `at most ${CHARTER_MAX_CHARS} characters` }] });
  if (isPlan(doc) && body.length > PLAN_MAX_CHARS) throw new ValidationError(PLAN_OVER_LIMIT, { fields: [{ path: "body", message: `at most ${PLAN_MAX_CHARS} characters` }] });
  if (isOrganizationMission(doc) && body.length > MISSION_MAX_CHARS) throw new ValidationError(MISSION_TOO_LONG, { fields: [{ path: "body", message: `at most ${MISSION_MAX_CHARS} characters` }] });
}

async function ownerExists(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<boolean> {
  switch (ownerKind) {
    case "company":
      return ownerId === companyId;
    case "agent":
      return (await findAgent(db, companyId, ownerId)) !== null;
    case "task":
      return (await findTask(db, companyId, ownerId)) !== null;
    // P6b W10 and W11: a routine and a pipeline each own documents like anything else, so neither needs a
    // document table of its own.
    case "routine": {
      const [row] = await db.select({ id: routines.id }).from(routines).where(and(eq(routines.companyId, companyId), eq(routines.id, ownerId))).limit(1);
      return row !== undefined;
    }
    case "pipeline": {
      const [row] = await db.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, ownerId))).limit(1);
      return row !== undefined;
    }
    // Spec 2026-11-03: a work product owns one document, its deliverable.
    case "work_product": {
      const [row] = await db.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, ownerId))).limit(1);
      return row !== undefined;
    }
    default: {
      const unreachable: never = ownerKind;
      throw new Error(`Unknown document owner kind ${String(unreachable)}`);
    }
  }
}

/** Spec §5: documents have no foreign key to their owner, so the owner is resolved here and must belong to the company. */
export async function validateOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<void> {
  if (!(await ownerExists(db, companyId, ownerKind, ownerId))) {
    throw new NotFoundError("Document owner not found in this company", { field: "ownerId", ownerKind, ownerId });
  }
}

/** The quarantine stamp a reviewed agent's write carries; the route (or the agent API) computes it from the principal. */
export interface DocumentWriteOptions {
  sourceTrust?: SourceTrust | undefined;
  /** The task the revision is written for. A work product's deliverable names it on each version. */
  taskId?: string | null | undefined;
  /** PRD 4.11: the hypothesis, goal or test the revision names as its reason. It is written with the revision. */
  reason?: ReasonColumns | undefined;
  /**
   * The file of the new revision. Only a hand-over with `deliverable: true` gives one. A revision without it copies the
   * file of the revision before it. A write with a file is a new revision even when the text does not change.
   */
  mediaArtifactId?: string | undefined;
  /** True: the writer says this version changes the text only and keeps the file on purpose. */
  sameFile?: boolean | undefined;
}

/** What `upsertWithin` did: the document as it is now, and whether it wrote a revision. */
export interface DocumentUpsertOutcome {
  row: repo.DocumentRow;
  revised: boolean;
}

export function createDocumentService(deps: DocumentServiceDeps) {
  const { db, log } = deps;

  /**
   * The mission column follows the organization's mission document, in the same transaction.
   * Older readers read the column.
   */
  async function keepMissionInStep(tx: Executor, doc: repo.DocumentRow, body: string): Promise<void> {
    if (isOrganizationMission(doc)) await updateCompany(tx, doc.companyId, { mission: body.slice(0, MISSION_MAX_CHARS) });
    // Task 2.8: the charter column follows the agent's charter document the same way.
    await keepCharterInStep(tx, doc, body);
  }

  /** After the commit: the document's current revision goes to memory when it changes a mission or a charter. */
  async function rememberChange(doc: repo.DocumentRow): Promise<void> {
    if (!deps.memory || !doc.currentRevisionId) return;
    if (!isMission(doc) && !isCharter(doc)) return;
    try {
      const revision = await repo.findRevisionById(db, doc.companyId, doc.currentRevisionId);
      if (revision) void deps.memory.retainChange(doc, revision);
    } catch (err) {
      log.warn("a change did not go to memory", { companyId: doc.companyId, documentId: doc.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Task B4: after the commit, a deliverable revision that a person wrote goes to memory as an example. A restore is
   * not an example, because it puts back earlier words. `retainExemplar` checks the document and the author.
   */
  async function rememberExemplar(doc: repo.DocumentRow): Promise<void> {
    if (!deps.memory || !doc.currentRevisionId || doc.ownerKind !== "work_product") return;
    try {
      const revision = await repo.findRevisionById(db, doc.companyId, doc.currentRevisionId);
      if (revision) void deps.memory.retainExemplar(doc, revision);
    } catch (err) {
      log.warn("an exemplar did not go to memory", { companyId: doc.companyId, documentId: doc.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /**
   * Lock order is company → project → document everywhere on this branch (see the task service), so
   * a write that will hold the document row takes the company row first; otherwise the revision's
   * company_id FK would take KEY SHARE on the company row after the document lock, opposite to
   * every other per-company write.
   */
  /**
   * The lock order for a document of a work product: the work product row, then the company row, then the document
   * row. A version write by an agent and an approval of a version take the work product row first too.
   */
  async function lockOwningWorkProduct(tx: Executor, companyId: string, id: string): Promise<void> {
    const found = await repo.findDocument(tx, companyId, id);
    if (found?.ownerKind !== "work_product") return;
    await tx.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, found.ownerId))).for("update");
  }

  async function requireLockedCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function load(executor: Executor, companyId: string, id: string): Promise<repo.DocumentRow> {
    const row = await repo.findDocument(executor, companyId, id);
    if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
    return row;
  }

  async function detail(executor: Executor, doc: repo.DocumentRow): Promise<DocumentDetail> {
    // The pointer is set in the same transaction as revision 1, so a null here is a broken invariant (500), not a client error.
    if (!doc.currentRevisionId) throw new Error(`document ${doc.id} has no current revision`);
    const revision = await repo.findRevisionById(executor, doc.companyId, doc.currentRevisionId);
    if (!revision) throw new Error(`document ${doc.id} points at a missing revision`);
    return { ...repo.toDocument(doc), currentRevision: repo.toRevision(revision) };
  }


  const keyTaken = (key: string) => new ConflictError(`Document key "${key}" is already used by this owner`, { field: "key" });

  /** The key the document gets: the one the caller gave, or one derived from the title. Refused when neither works. */
  function keyFor(input: DocumentCreate): string {
    const key = input.key ?? slugify(input.title);
    const parsedKey = Slug.safeParse(key);
    if (parsedKey.success) return key;
    // Only a derived key can land here: an explicit one is validated by the request schema.
    const why = parsedKey.error.issues.map((issue) => issue.message).join("; ");
    throw new ValidationError("Request validation failed", {
      fields: [{ path: "key", message: `Provide a key; "${key}" derived from the title is not valid: ${why}` }],
    });
  }

  /**
   * The document, revision 1 and the current pointer, on the caller's transaction.
   *
   * P2: picking a solution makes the function's documents beside its agents and its tasks. The owner is a
   * row created a few lines earlier, so the owner check reads through the caller's transaction.
   */
  async function createWithin(tx: Executor, companyId: string, input: DocumentCreate, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<repo.DocumentRow> {
    const key = keyFor(input);
    assertWithinLimit({ ownerKind: input.ownerKind, key }, input.body);
    await requireLockedCompany(tx, companyId);
    await validateOwner(tx, companyId, input.ownerKind, input.ownerId);
    const id = newId();
    try {
      await repo.insertDocument(tx, { id, companyId, ownerKind: input.ownerKind, ownerId: input.ownerId, key, title: input.title, ...(options.sourceTrust ? { sourceTrust: options.sourceTrust } : {}) });
    } catch (err) {
      if (isUniqueViolation(err)) throw keyTaken(key);
      throw err;
    }
    const revision = await repo.insertRevision(tx, {
      id: newId(),
      companyId,
      documentId: id,
      revisionNumber: 1,
      body: input.body,
      authorKind: actor.kind,
      authorId: actor.id,
      summary: input.summary ?? null,
      runId: actor.runId ?? null,
      taskId: options.taskId ?? null,
      ...(options.reason ?? {}),
      ...(options.mediaArtifactId !== undefined ? { mediaArtifactId: options.mediaArtifactId } : {}),
      ...(options.sameFile ? { sameFile: true } : {}),
    });
    const current = await repo.setCurrentRevision(tx, id, revision.id);
    if (!current) throw new Error("document vanished inside its own transaction");
    log.info("document created", { companyId, documentId: id, ownerKind: current.ownerKind, ownerId: current.ownerId, key });
    return current;
  }

  /**
   * Write the owner's document with this key, on the caller's transaction. The first write creates it. A later write
   * is a new revision. A body equal to the current body writes nothing.
   *
   * The company row is locked first, then the document row, the same order `revise` keeps. Two first writes at once
   * meet on the owner-and-key unique index, and the second one gets a conflict.
   */
  async function upsertWithin(tx: Executor, companyId: string, input: DocumentCreate & { key: string }, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentUpsertOutcome> {
    await requireLockedCompany(tx, companyId);
    const found = await repo.findDocumentByOwnerKey(tx, companyId, input.ownerKind, input.ownerId, input.key);
    if (!found) return { row: await createWithin(tx, companyId, input, actor, options), revised: true };
    const doc = await repo.lockDocument(tx, companyId, found.id);
    if (!doc) throw new Error("document vanished under its own lock");
    assertWithinLimit(doc, input.body);
    const current = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
    if (current && current.body === input.body && options.mediaArtifactId === undefined && !options.sameFile) return { row: doc, revised: false };
    const revision = await repo.insertRevision(tx, {
      id: newId(),
      companyId,
      documentId: doc.id,
      revisionNumber: (await repo.maxRevisionNumber(tx, doc.id)) + 1,
      body: input.body,
      authorKind: actor.kind,
      authorId: actor.id,
      summary: input.summary ?? null,
      runId: actor.runId ?? null,
      taskId: options.taskId ?? null,
      ...(options.reason ?? {}),
      ...(options.mediaArtifactId !== undefined ? { mediaArtifactId: options.mediaArtifactId } : {}),
      ...(options.sameFile ? { sameFile: true } : {}),
    });
    if (options.sourceTrust) await repo.setDocumentSourceTrust(tx, companyId, doc.id, options.sourceTrust);
    const after = await repo.setCurrentRevision(tx, doc.id, revision.id);
    if (!after) throw new Error("document vanished under its own lock");
    return { row: after, revised: true };
  }

  return {
    createWithin,
    upsertWithin,

    async list(companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<Document[]> {
      await requireCompany(companyId);
      await validateOwner(db, companyId, ownerKind, ownerId);
      return (await repo.listDocumentsByOwner(db, companyId, ownerKind, ownerId)).map(repo.toDocument);
    },

    /** Spec §5: the document, revision 1, and the current pointer in one transaction. */
    async create(companyId: string, input: DocumentCreate, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentDetail> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const created = await createWithin(tx, companyId, input, actor, options);
        await keepMissionInStep(tx, created, input.body);
        return created;
      });
      await rememberExemplar(row);
      return detail(db, row);
    },

    async get(companyId: string, id: string): Promise<DocumentDetail> {
      await requireCompany(companyId);
      return detail(db, await load(db, companyId, id));
    },

    /** `PUT`: a new revision numbered under `FOR UPDATE` on the document row; nothing is edited in place (spec §5). */
    async revise(companyId: string, id: string, input: DocumentRevise, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentDetail> {
      const row = await db.transaction(async (tx) => {
        await lockOwningWorkProduct(tx, companyId, id);
        await requireLockedCompany(tx, companyId);
        const doc = await repo.lockDocument(tx, companyId, id);
        if (!doc) throw new NotFoundError("Document not found", { companyId, documentId: id });
        assertWithinLimit(doc, input.body);
        const revisionNumber = (await repo.maxRevisionNumber(tx, doc.id)) + 1;
        const revision = await repo.insertRevision(tx, {
          id: newId(),
          companyId,
          documentId: doc.id,
          revisionNumber,
          body: input.body,
          authorKind: actor.kind,
          authorId: actor.id,
          summary: input.summary ?? null,
          runId: actor.runId ?? null,
          taskId: options.taskId ?? null,
          ...(options.reason ?? {}),
        });
        // New words from a reviewed agent need their own decision, so a fresh stamp replaces any earlier one.
        if (options.sourceTrust) await repo.setDocumentSourceTrust(tx, companyId, doc.id, options.sourceTrust);
        const current = await repo.setCurrentRevision(tx, doc.id, revision.id);
        if (!current) throw new Error("document vanished under its own lock");
        await keepMissionInStep(tx, current, input.body);
        return current;
      });
      await rememberChange(row);
      await rememberExemplar(row);
      return detail(db, row);
    },

    /**
     * Put an earlier body back. The restore is a new revision, so the history keeps every step.
     *
     * The person restores; an agent changes the text with `upsert_document` and a reason.
     */
    async restore(companyId: string, id: string, revisionNumber: number, actor: RequestActor): Promise<DocumentDetail> {
      const row = await db.transaction(async (tx) => {
        await lockOwningWorkProduct(tx, companyId, id);
        await requireLockedCompany(tx, companyId);
        const doc = await repo.lockDocument(tx, companyId, id);
        if (!doc) throw new NotFoundError("Document not found", { companyId, documentId: id });
        const old = await repo.findRevisionByNumber(tx, companyId, doc.id, revisionNumber);
        if (!old) throw new NotFoundError(`Revision ${revisionNumber} does not exist.`, { companyId, documentId: id, revisionNumber });
        if (old.id === doc.currentRevisionId) {
          throw new ValidationError(`Revision ${revisionNumber} is the current text. Pick an earlier revision.`, { field: "n", revisionNumber });
        }
        assertWithinLimit(doc, old.body);
        const revision = await repo.insertRevision(tx, {
          id: newId(),
          companyId,
          documentId: doc.id,
          revisionNumber: (await repo.maxRevisionNumber(tx, doc.id)) + 1,
          body: old.body,
          authorKind: actor.kind,
          authorId: actor.id,
          summary: `Restored revision ${revisionNumber}.`,
          runId: actor.runId ?? null,
          // The restored version shows the file of the version it restores (MYORGA-818).
          mediaArtifactId: old.mediaArtifactId,
        });
        const current = await repo.setCurrentRevision(tx, doc.id, revision.id);
        if (!current) throw new Error("document vanished under its own lock");
        await keepMissionInStep(tx, current, old.body);
        return current;
      });
      log.info("document revision restored", { companyId, documentId: id, revisionNumber });
      await rememberChange(row);
      return detail(db, row);
    },

    /**
     * Add text under the current body, as one revision, on the caller's transaction.
     *
     * The person's answer to a setup task lands here, in the same transaction that closes the task. So a closed
     * task whose answer never reached the team cannot exist. The company row is locked before the task row, the
     * same order `revise` keeps.
     */
    async appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> {
      await requireLockedCompany(tx, companyId);
      const row = await repo.lockDocument(tx, companyId, id);
      if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
      const current = row.currentRevisionId ? await repo.findRevisionById(tx, companyId, row.currentRevisionId) : null;
      const body = current && current.body.trim() ? `${current.body.replace(/\s+$/, "")}\n\n${text}` : text;
      const revisionNumber = (await repo.maxRevisionNumber(tx, row.id)) + 1;
      const revision = await repo.insertRevision(tx, {
        id: newId(),
        companyId,
        documentId: row.id,
        revisionNumber,
        body,
        authorKind: actor.kind,
        authorId: actor.id,
        summary,
        runId: actor.runId ?? null,
      });
      const after = await repo.setCurrentRevision(tx, row.id, revision.id);
      if (!after) throw new Error("document vanished under its own lock");
      // The caller owns the transaction, so the bank does not follow here. The column does.
      await keepMissionInStep(tx, after, body);
    },

    /**
     * A new revision of the organization's mission, on the caller's transaction. The column follows.
     *
     * The organization's settings change the mission here, so every prompt reads the same text as the column.
     * The caller makes the bank follow after the commit. It returns false when the text is the current text.
     */
    async reviseOrganizationMissionWithin(tx: Executor, companyId: string, body: string, summary: string, actor: RequestActor): Promise<boolean> {
      await requireLockedCompany(tx, companyId);
      const found = (await repo.listDocumentsByOwner(tx, companyId, "company", companyId)).find(isOrganizationMission);
      if (!found) {
        const created = await createWithin(tx, companyId, { ownerKind: "company", ownerId: companyId, key: ORGANIZATION_MISSION_DOCUMENT.key, title: ORGANIZATION_MISSION_DOCUMENT.title, body, summary }, actor);
        await keepMissionInStep(tx, created, body);
        return true;
      }
      const doc = await repo.lockDocument(tx, companyId, found.id);
      if (!doc) throw new Error("mission document vanished under its own lock");
      assertWithinLimit(doc, body);
      const current = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
      if (current && current.body === body) return false;
      const revision = await repo.insertRevision(tx, {
        id: newId(),
        companyId,
        documentId: doc.id,
        revisionNumber: (await repo.maxRevisionNumber(tx, doc.id)) + 1,
        body,
        authorKind: actor.kind,
        authorId: actor.id,
        summary,
        runId: actor.runId ?? null,
      });
      const after = await repo.setCurrentRevision(tx, doc.id, revision.id);
      if (!after) throw new Error("mission document vanished under its own lock");
      await keepMissionInStep(tx, after, body);
      return true;
    },

    /** After the caller's commit: the organization's mission revision goes to memory, with its reason. */
    async rememberOrganizationMissionChange(companyId: string): Promise<void> {
      const found = (await repo.listDocumentsByOwner(db, companyId, "company", companyId)).find(isOrganizationMission);
      if (found) await rememberChange(found);
    },

    /** `PATCH`: title only, no revision (spec §5). */
    async patch(companyId: string, id: string, patch: DocumentPatch): Promise<Document> {
      await requireCompany(companyId);
      const row = await repo.updateDocumentTitle(db, companyId, id, patch.title);
      if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
      return repo.toDocument(row);
    },

    async revisions(companyId: string, id: string): Promise<DocumentRevisionList> {
      await requireCompany(companyId);
      await load(db, companyId, id);
      return { items: (await repo.listRevisions(db, companyId, id)).map(repo.toRevisionSummary) };
    },

    async revision(companyId: string, id: string, revisionNumber: number): Promise<DocumentRevision> {
      await requireCompany(companyId);
      await load(db, companyId, id);
      const row = await repo.findRevisionByNumber(db, companyId, id, revisionNumber);
      if (!row) throw new NotFoundError("Revision not found", { companyId, documentId: id, revisionNumber });
      return repo.toRevision(row);
    },

    async remove(companyId: string, id: string): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        await deleteLinks(tx, companyId, "document", [id]);
        if (!(await repo.deleteDocument(tx, companyId, id))) throw new NotFoundError("Document not found", { companyId, documentId: id });
      });
      log.info("document deleted", { companyId, documentId: id });
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
