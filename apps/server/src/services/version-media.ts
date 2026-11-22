import type { Executor } from "@hindsight-os/db";
import { ConflictError } from "../errors";
import { findTask } from "../repos/tasks";
import { versionMediaRefusal } from "../repos/work-product-reads";

/**
 * Refuse a request to the person on a task of a work product whose newest version has no video or picture of its
 * own. The person approves what the review page shows, and the page shows only the file of the version on screen.
 * On 2026-11-22 the Editor asked the person to approve version 10 of Short 6, and the page played an older video
 * (MYORGA-801). A task outside a work product, and a work product with no file, pass.
 */
export async function assertVersionMediaWithin(db: Executor, companyId: string, taskId: string): Promise<void> {
  const workProductId = (await findTask(db, companyId, taskId))?.workProductId ?? null;
  if (!workProductId) return;
  const refusal = await versionMediaRefusal(db, companyId, workProductId);
  if (refusal) throw new ConflictError(refusal, { code: "no_media_for_version", taskId, workProductId });
}
