import type { Executor } from "@hindsight-os/db";
import { ConflictError } from "../errors";
import { findTask } from "../repos/tasks";
import { versionMediaRefusal } from "../repos/work-product-reads";

/**
 * Refuse to put a work product in front of a person when the newest video is not the file the work product names.
 * The person approves what the review page plays. On 2026-11-22 the Editor asked the person to approve version 10
 * of Short 6, and the page played an older video (MYORGA-801). A work product whose type names no hash passes.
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
