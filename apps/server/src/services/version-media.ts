import type { Executor } from "@hindsight-os/db";
import { ConflictError } from "../errors";
import { findTask } from "../repos/tasks";
import { sameFileRefusal, signOffRefusal, versionMediaRefusal } from "../repos/work-product-reads";

/**
 * Refuse to put a work product in front of a person when the newest version of its deliverable names no file. The
 * person approves what the review page plays, and the page plays only the file the version names. On 2026-11-22
 * the page of Short 6 played a 10 s working clip for approval (MYORGA-818). A type with no `sha256` field passes.
 */
export async function assertWorkProductMedia(db: Executor, companyId: string, workProductId: string, taskId?: string): Promise<void> {
  const refusal = await versionMediaRefusal(db, companyId, workProductId);
  if (refusal) throw new ConflictError(refusal, { code: "no_media_for_version", workProductId, ...(taskId ? { taskId } : {}) });
}

/** The same check for a task. A task outside a work product passes. */
export async function assertVersionMediaWithin(db: Executor, companyId: string, taskId: string): Promise<void> {
  const workProductId = (await findTask(db, companyId, taskId))?.workProductId ?? null;
  if (workProductId) await assertWorkProductMedia(db, companyId, workProductId, taskId);
}

/**
 * The check before a work product is signed off, sent out or moved into its last stage. For a type with a file field,
 * For a type that declares its media, the newest version must name its file, whatever else is attached (MYORGA-818).
 */
export async function assertSignOffMedia(db: Executor, companyId: string, workProductId: string, taskId?: string): Promise<void> {
  const refusal = await signOffRefusal(db, companyId, workProductId);
  if (refusal) throw new ConflictError(refusal, { code: "no_media_for_version", workProductId, ...(taskId ? { taskId } : {}) });
}

/** The same sign-off check for a task. A task outside a work product passes. */
export async function assertSignOffMediaWithin(db: Executor, companyId: string, taskId: string): Promise<void> {
  const workProductId = (await findTask(db, companyId, taskId))?.workProductId ?? null;
  if (workProductId) await assertSignOffMedia(db, companyId, workProductId, taskId);
}

/** After the person asked for a change, a new request needs a new file, or a version that says `sameFile: true` (MYORGA-801). */
export async function assertChangedFile(db: Executor, companyId: string, taskId: string): Promise<void> {
  const workProductId = (await findTask(db, companyId, taskId))?.workProductId ?? null;
  if (!workProductId) return;
  // Keyed by the work product: a change on a send-out cancels its task, and a new task asks next.
  const refusal = await sameFileRefusal(db, companyId, workProductId);
  if (refusal) throw new ConflictError(refusal, { code: "same_file_after_change", taskId });
}
