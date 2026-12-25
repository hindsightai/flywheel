import { bindSources, sourceIds } from "../repos/task-results";
import { authorizeMutation, mutationTransaction } from "../auth/run-authority";
import { isDeepStrictEqual } from "node:util";
import { productBaselines } from "../repos/owner-decision-baselines";
import { assertProtectedSelection } from "./owner-review-view";
import { and, desc, eq } from "drizzle-orm";
import { documentReviewSubmissions, newId, pipelines, routines, workProducts, type Database, type Executor } from "@hindsightai/db";
import {
  ANSWERS_DOCUMENT,
  CHARTER_MAX_CHARS,
  DOCUMENT_MAX_CHARS,
  PLAN_DOCUMENT,
  WORK_PRODUCT_DELIVERABLE_KEY,
  PLAN_MAX_CHARS,
  Slug,
  slugify,
  type DirectionAccount,
  type Document,
  type DocumentCreate,
  type DocumentDetail,
  type DocumentListItem,
  type DocumentOwnerKind,
  type DocumentPatch,
  type DocumentRevise,
  type DocumentRevision,
  type DocumentRevisionList,
  type SourceTrust,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { hiddenFromAgent } from "./trust";
import { ConflictError, DomainError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/documents";

import { findTask } from "../repos/tasks";
import { CHARTER_TOO_LONG, isCharter, keepCharterInStep } from "./charter";
import { oneSentence } from "../runtime/prompt/safe-text";
import type { OrganizationBanks } from "../slots/banks";
import type { ReasonColumns } from "./reason-links";
import { createTeamBanks } from "./team-banks";

export interface DocumentServiceDeps {
  db: Database;
  log: Logger;
  /** A plan revision gives the bank of each team of the plan its new purpose. */
  banks: OrganizationBanks;
}

/** Part 9: true for a business function's plan. */
export const isPlan = (doc: { ownerKind: DocumentOwnerKind; key: string }): boolean => doc.ownerKind === "pipeline" && doc.key === PLAN_DOCUMENT.key;

/** The 400 a plan over the limit gets. */
export const PLAN_OVER_LIMIT = "The plan is too long. Keep it under 20,000 characters.";

/**
 * Every prompt shows the charter and the plan, so each one has a limit. A longer text is refused.
 *
 * The document's own limit is 500,000 characters, and the column and the prompt keep only 20,000.
 */
export function assertWithinLimit(doc: CappedDocument, body: string, cap: { actor: RequestActor; before: number } | null = null): void {
  if (isCharter(doc) && body.length > CHARTER_MAX_CHARS) throw new ValidationError(CHARTER_TOO_LONG, { fields: [{ path: "body", message: `at most ${CHARTER_MAX_CHARS} characters` }] });
  if (isPlan(doc) && body.length > PLAN_MAX_CHARS) throw new ValidationError(PLAN_OVER_LIMIT, { fields: [{ path: "body", message: `at most ${PLAN_MAX_CHARS} characters` }] });
  // The cap holds agents only: a person may write past it. A document already over its cap may still get shorter.
  // A create gives no `cap`: the install and an import set the cap, and only a later write that adds to the body is refused.
  if (cap && cap.actor.kind === "agent" && doc.maxChars != null && body.length > doc.maxChars && body.length > cap.before) {
    throw new ValidationError(overCap(doc.maxChars, doc.purpose ?? null), { fields: [{ path: "body", message: `at most ${doc.maxChars} characters` }], maxChars: doc.maxChars, chars: body.length });
  }
}

/** A document, with the cap and the purpose its entry gave it. */
type CappedDocument = { ownerKind: DocumentOwnerKind; key: string; maxChars?: number | null; purpose?: string | null };

/** What a write past the cap of a document is told. */
export function overCap(maxChars: number, purpose: string | null): string {
  const forWhat = purpose ? ` It is for: ${oneSentence(purpose)}` : "";
  return `This document holds at most ${maxChars.toLocaleString("en-US")} characters.${forWhat} Put how a stage is done in the skill of that stage.`;
}

/** 1 change of 1 part of a body: new text for the 1 place that `find` matches, or text that goes under the body. */
export type DocumentChange = { replace: { find: string; with: string } } | { append: string };

/** The body with the text under it, after 1 empty line. */
const appended = (body: string, text: string): string => (body.trim() ? `${body.replace(/\s+$/, "")}\n\n${text}` : text);

/**
 * The body after the change. `find` must match exactly 1 place, and the refusal gives the count of the places.
 * A body longer than a document may be is refused.
 */
function changedBody(body: string, change: DocumentChange): string {
  const parts = "append" in change ? null : body.split(change.replace.find);
  if (parts && parts.length !== 2) throw new ValidationError(`The text of find matches ${parts.length - 1} places in the document. It must match exactly 1 place.`, { field: "replace.find", matches: parts.length - 1 });
  const after = "append" in change ? appended(body, change.append) : parts!.join(change.replace.with);
  if (after.length > DOCUMENT_MAX_CHARS) throw new ValidationError("The document is too long after this change. Keep it under 500,000 characters.", { fields: [{ path: "body", message: `at most ${DOCUMENT_MAX_CHARS} characters` }] });
  return after;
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
async function validateOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<void> {
  if (!(await ownerExists(db, companyId, ownerKind, ownerId))) {
    throw new NotFoundError("Document owner not found in this organization", { field: "ownerId", ownerKind, ownerId });
  }
}

/** The quarantine stamp a reviewed agent's write carries; the route (or the agent API) computes it from the principal. */
function guardRecord(owner:string,key:string|null|undefined,allowed=false) {
  if(!allowed && owner==="task" && (key==="assignment-delivery-v1" || key==="assignment-review-v1"))
    throw new ConflictError("Use assignment delivery tools to change this record.");
}
export interface DocumentWriteOptions {
  requireBase?: boolean;
  deliveryRecord?:boolean;
  directionAccounts?: DirectionAccount[] | undefined;
  baseRevisionId?: string | null | undefined;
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
  sourceRevisionIds?: string[] | undefined;
  /** What belongs in the document. Only a create keeps it: an entry's install and an import give it. */
  purpose?: string | null | undefined;
  /** The most characters its body may hold. Only a create keeps it. */
  maxChars?: number | null | undefined;
}

/** What `upsertWithin` did: the document as it is now, and whether it wrote a revision. */
export interface DocumentUpsertOutcome {
  row: repo.DocumentRow;
  revised: boolean;
}

/** Caller holds the canonical product lock. A null base can only create the first revision. */
export async function assertDeliverableBase(tx: Executor, currentRevisionId: string | null, baseRevisionId: string | null | undefined) {
  if (baseRevisionId === undefined)
    throw new DomainError("validation_failed", 428, "Read the current deliverable, then send its revision ID as baseRevisionId.", { currentRevisionId });
  if (currentRevisionId === baseRevisionId) return;
  const [submission] = currentRevisionId ? await tx.select({ id: documentReviewSubmissions.id }).from(documentReviewSubmissions)
    .where(eq(documentReviewSubmissions.reviewerRevisionId, currentRevisionId)).orderBy(desc(documentReviewSubmissions.createdAt)).limit(1) : [];
  throw new ConflictError("The deliverable changed. Reread the current revision and apply your edits to its body.", {
    currentRevisionId, reviewSubmissionId: submission?.id ?? null,
  });
}

export function createDocumentService(deps: DocumentServiceDeps) {
  const { db, log } = deps;

  const teamBanks = createTeamBanks({ db, banks: deps.banks, log });

  /** After the commit of a plan revision: the bank of each team of the plan takes the new purpose. It does not wait. */
  function syncPurpose(doc: repo.DocumentRow): void {
    if (isPlan(doc)) void teamBanks.syncMissionOfPlan(doc.companyId, doc.ownerId);
  }

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function lockForWrite(tx: Executor, companyId: string, actor: RequestActor, owner: { ownerKind: string; ownerId: string }) {
    await authorizeMutation(tx, actor, { companyId, lockCompany: true,
      productIds: owner.ownerKind === "work_product" ? [owner.ownerId] : [],
      documentTaskId: owner.ownerKind === "task" ? owner.ownerId : undefined });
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
    guardRecord(input.ownerKind,key,options.deliveryRecord);
    assertWithinLimit({ ownerKind: input.ownerKind, key }, input.body);
    await lockForWrite(tx, companyId, actor, input);
    await validateOwner(tx, companyId, input.ownerKind, input.ownerId);
    const id = newId();
    try {
      await repo.insertDocument(tx, { id, companyId, ownerKind: input.ownerKind, ownerId: input.ownerId, key, title: input.title, purpose: options.purpose ?? null, maxChars: options.maxChars ?? null, ...(options.sourceTrust ? { sourceTrust: options.sourceTrust } : {}) });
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
      ...(options.directionAccounts && { directionAccounts: options.directionAccounts }),
      ...(options.reason ?? {}),
      ...(options.mediaArtifactId !== undefined ? { mediaArtifactId: options.mediaArtifactId } : {}),
      ...(options.sameFile ? { sameFile: true } : {}),
    });
    if (options.sourceRevisionIds && options.taskId)
      await bindSources(tx, companyId, options.taskId, revision.id, options.sourceRevisionIds);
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
    guardRecord(input.ownerKind,input.key,options.deliveryRecord);
    const canonical = input.ownerKind === "work_product" && input.key === WORK_PRODUCT_DELIVERABLE_KEY;
    await lockForWrite(tx, companyId, actor, input);
    const found = await repo.findDocumentByOwnerKey(tx, companyId, input.ownerKind, input.ownerId, input.key);
    const baselines = canonical && actor.kind === "agent" ? await productBaselines(tx, companyId, input.ownerId, "enforce") : [];
    assertProtectedSelection(baselines, { body: input.body });
    if (canonical) await assertDeliverableBase(tx, found?.currentRevisionId ?? null, options.baseRevisionId);
    if (options.requireBase) {
      const currentRevisionId = found?.currentRevisionId ?? null;
      if (options.baseRevisionId === undefined)
        throw new DomainError("validation_failed", 428, "Send baseRevisionId from the last read, or null for creation.", { currentRevisionId });
      if (options.baseRevisionId !== currentRevisionId)
        throw new ConflictError("The document changed. Read its current revision before replacing it.", { currentRevisionId });
    }
    if (!found) return { row: await createWithin(tx, companyId, input, actor, options), revised: true };
    const doc = await repo.lockDocument(tx, companyId, found.id);
    if (!doc) throw new Error("document vanished under its own lock");
    const current = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
    if (baselines.some(item => item.material?.kind === "asset")) {
      const mediaArtifactId = options.mediaArtifactId ?? current?.mediaArtifactId ?? null;
      assertProtectedSelection(baselines, { mediaArtifactId });
      if (mediaArtifactId && (options.mediaArtifactId || current?.body !== input.body || options.sameFile)) options = { ...options, mediaArtifactId };
    }
    assertWithinLimit(doc, input.body, { actor, before: current?.body.length ?? 0 });
    const newAccount = options.directionAccounts?.length && !isDeepStrictEqual(options.directionAccounts, current?.directionAccounts);
    const sourcesChanged = current && options.sourceRevisionIds &&
      !isDeepStrictEqual(options.sourceRevisionIds, await sourceIds(tx, companyId, current.id));
    if (current && current.body === input.body && options.mediaArtifactId === undefined && !options.sameFile && !newAccount && !sourcesChanged)
      return { row: doc, revised: false };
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
      ...(options.directionAccounts && { directionAccounts: options.directionAccounts }),
      ...(options.reason ?? {}),
      ...(options.mediaArtifactId !== undefined ? { mediaArtifactId: options.mediaArtifactId } : {}),
      ...(options.sameFile ? { sameFile: true } : {}),
    });
    if (options.sourceTrust) await repo.setDocumentSourceTrust(tx, companyId, doc.id, options.sourceTrust);
    if (options.sourceRevisionIds && options.taskId)
      await bindSources(tx, companyId, options.taskId, revision.id, options.sourceRevisionIds);
    const after = await repo.setCurrentRevision(tx, doc.id, revision.id);
    if (!after) throw new Error("document vanished under its own lock");
    return { row: after, revised: true };
  }

  /**
   * A new revision numbered under `FOR UPDATE` on the document row. `next` is the new body, or a function that builds
   * it from the current body under that lock.
   */
  async function reviseWithin(tx: Executor, companyId: string, id: string, next: string | ((current: string) => string), summary: string | undefined, actor: RequestActor, options: DocumentWriteOptions): Promise<repo.DocumentRow> {
    await lockForWrite(tx, companyId, actor, await load(tx, companyId, id));
    const doc = await repo.lockDocument(tx, companyId, id);
    if (!doc) throw new NotFoundError("Document not found", { companyId, documentId: id });
    guardRecord(doc.ownerKind,doc.key);
    if (actor.kind === "agent" && typeof next !== "string" && hiddenFromAgent(doc.sourceTrust, actor.id))
      throw new ForbiddenError("This document is hidden from you until the boss publishes it. You cannot change 1 part of a text that you cannot read.", { code: "forbidden" });
    if (doc.ownerKind === "work_product" && doc.key === WORK_PRODUCT_DELIVERABLE_KEY) await assertDeliverableBase(tx, doc.currentRevisionId, options.baseRevisionId);
    else if (options.baseRevisionId !== undefined && options.baseRevisionId !== doc.currentRevisionId) {
      throw new ConflictError("The document changed. Read the new revision before replacing it.", { currentRevisionId: doc.currentRevisionId });
    }
    const prior = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
    const before = prior?.body ?? "";
    const body = typeof next === "string" ? next : next(before);
    const baselines = actor.kind === "agent" && doc.ownerKind === "work_product" && doc.key === WORK_PRODUCT_DELIVERABLE_KEY
      ? await productBaselines(tx, companyId, doc.ownerId, "enforce") : [];
    const mediaArtifactId = baselines.some(item => item.material?.kind === "asset") ? prior?.mediaArtifactId ?? null : null;
    assertProtectedSelection(baselines, { body, mediaArtifactId });
    assertWithinLimit(doc, body, { actor, before: before.length });
    const revisionNumber = (await repo.maxRevisionNumber(tx, doc.id)) + 1;
    const revision = await repo.insertRevision(tx, {
      id: newId(),
      companyId,
      documentId: doc.id,
      revisionNumber,
      body,
      mediaArtifactId,
      authorKind: actor.kind,
      authorId: actor.id,
      summary: summary ?? null,
      runId: actor.runId ?? null,
      taskId: options.taskId ?? null,
      ...(options.directionAccounts && { directionAccounts: options.directionAccounts }),
      ...(options.reason ?? {}),
    });
    // New words from a reviewed agent need their own decision, so a fresh stamp replaces any earlier one.
    if (options.sourceTrust) await repo.setDocumentSourceTrust(tx, companyId, doc.id, options.sourceTrust);
    const current = await repo.setCurrentRevision(tx, doc.id, revision.id);
    if (!current) throw new Error("document vanished under its own lock");
    await keepCharterInStep(tx, current, body);
    return current;
  }

  async function reviseWith(companyId: string, id: string, next: string | ((current: string) => string), summary: string | undefined, actor: RequestActor, options: DocumentWriteOptions): Promise<DocumentDetail> {
    const row = await mutationTransaction(db, tx => reviseWithin(tx, companyId, id, next, summary, actor, options));
    syncPurpose(row);
    return detail(db, row);
  }

  return {
    createWithin,
    upsertWithin,
    async changeWithin(tx: Executor, companyId: string, id: string, change: DocumentChange | { body: string },
      summary: string, actor: RequestActor, options: DocumentWriteOptions) {
      const row = await reviseWithin(tx, companyId, id, "body" in change ? change.body : current => changedBody(current, change),
        summary, actor, options);
      return detail(tx, row);
    },
    async replace(companyId: string, input: DocumentCreate & { key: string }, actor: RequestActor, options: DocumentWriteOptions) {
      const { row } = await mutationTransaction(db, tx => upsertWithin(tx, companyId, input, actor, { ...options, requireBase: true }));
      syncPurpose(row);
      return detail(db, row);
    },

    /** Each document of the owner with the size, the day and the note of its current revision. It reads no body. */
    async list(companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<DocumentListItem[]> {
      await requireCompany(companyId);
      await validateOwner(db, companyId, ownerKind, ownerId);
      return (await repo.listDocumentLinesByOwner(db, companyId, ownerKind, ownerId))
        .filter(d => ownerKind !== "task" || (d.key !== "assignment-delivery-v1" && d.key !== "assignment-review-v1"))
        .map(repo.toDocumentListItem);
    },

    /** Spec §5: the document, revision 1, and the current pointer in one transaction. */
    async create(companyId: string, input: DocumentCreate, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentDetail> {
      await requireCompany(companyId);
      const row = await mutationTransaction(db, async (tx) => {
        const created = await createWithin(tx, companyId, input, actor, options);
        await keepCharterInStep(tx, created, input.body);
        return created;
      });
      // The lead's first write of a plan creates the document, so the bank takes its purpose here too.
      syncPurpose(row);
      return detail(db, row);
    },

    async get(companyId: string, id: string): Promise<DocumentDetail> {
      await requireCompany(companyId);
      return detail(db, await load(db, companyId, id));
    },

    /** `PUT`: a new revision numbered under `FOR UPDATE` on the document row; nothing is edited in place (spec §5). */
    revise(companyId: string, id: string, input: DocumentRevise, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentDetail> {
      return reviseWith(companyId, id, input.body, input.summary, actor, { ...options, baseRevisionId: input.baseRevisionId });
    },

    /**
     * 1 change of 1 part of the body, as a new revision. The new body is built from the current body under the lock
     * of the document row. So a change that another writer makes at the same time is not lost.
     */
    edit(companyId: string, id: string, change: DocumentChange, summary: string, actor: RequestActor, options: DocumentWriteOptions = {}): Promise<DocumentDetail> {
      return reviseWith(companyId, id, (current) => changedBody(current, change), summary, actor, options);
    },

    /**
     * Put an earlier body back. The restore is a new revision, so the history keeps every step.
     *
     * The person restores; an agent changes the text with `upsert_document` and a reason.
     */
    async restore(companyId: string, id: string, revisionNumber: number, actor: RequestActor, baseRevisionId?: string): Promise<DocumentDetail> {
      const row = await mutationTransaction(db, async (tx) => {
          await lockForWrite(tx, companyId, actor, await load(tx, companyId, id));
        const doc = await repo.lockDocument(tx, companyId, id);
        if (!doc) throw new NotFoundError("Document not found", { companyId, documentId: id });
        if (doc.ownerKind === "work_product" && doc.key === WORK_PRODUCT_DELIVERABLE_KEY) await assertDeliverableBase(tx, doc.currentRevisionId, baseRevisionId);
        guardRecord(doc.ownerKind,doc.key);
        const old = await repo.findRevisionByNumber(tx, companyId, doc.id, revisionNumber);
        if (!old) throw new NotFoundError(`Revision ${revisionNumber} does not exist.`, { companyId, documentId: id, revisionNumber });
        if (old.id === doc.currentRevisionId) {
          throw new ValidationError(`Revision ${revisionNumber} is the current text. Pick an earlier revision.`, { field: "n", revisionNumber });
        }
        const now = doc.currentRevisionId ? await repo.findRevisionById(tx, companyId, doc.currentRevisionId) : null;
        if (actor.kind === "agent" && doc.ownerKind === "work_product" && doc.key === WORK_PRODUCT_DELIVERABLE_KEY) {
          assertProtectedSelection(await productBaselines(tx, companyId, doc.ownerId, "enforce"), { body: old.body, mediaArtifactId: old.mediaArtifactId });
        }
        assertWithinLimit(doc, old.body, { actor, before: now?.body.length ?? 0 });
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
        await keepCharterInStep(tx, current, old.body);
        return current;
      });
      log.info("document revision restored", { companyId, documentId: id, revisionNumber });
      syncPurpose(row);
      return detail(db, row);
    },

    /**
     * Add text under the current body, as one revision, on the caller's transaction.
     *
     * The person's answer to a setup task lands here, in the same transaction that closes the task. So a closed
     * task whose answer never reached the team cannot exist. The company row is locked before the task row, the
     * same order `revise` keeps.
     *
     * It stays uncapped on purpose: the boss's answers land here, and an answer of the boss is never refused for its size.
     */
    async appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> {
      const owner = await load(tx, companyId, id);
      // Only the server's answer recorder uses this append path. A verified
      // standing reading may settle setup, never replace or edit a document.
      if (owner.ownerKind === "pipeline" && owner.key === ANSWERS_DOCUMENT.key)
        await authorizeMutation(tx, actor, { companyId, lockCompany: true, standing: true });
      else await lockForWrite(tx, companyId, actor, owner);
      const row = await repo.lockDocument(tx, companyId, id);
      if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
      const current = row.currentRevisionId ? await repo.findRevisionById(tx, companyId, row.currentRevisionId) : null;
      const body = appended(current?.body ?? "", text);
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
      await keepCharterInStep(tx, after, body);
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
      const deleted = await mutationTransaction(db, async tx => {
        const doc=await repo.lockDocument(tx,companyId,id);
        if(doc) guardRecord(doc.ownerKind,doc.key);
        return repo.deleteDocument(tx, companyId, id);
      });
      if (!deleted) throw new NotFoundError("Document not found", { companyId, documentId: id });
      log.info("document deleted", { companyId, documentId: id });
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
