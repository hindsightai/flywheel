import type { Executor } from "@hindsight-os/db";
import { ConflictError } from "../errors";
import { findTask } from "../repos/tasks";
import { versionMediaRefusal } from "../repos/work-product-reads";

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
