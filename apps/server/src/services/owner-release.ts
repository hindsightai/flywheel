import type { Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { assertNoPendingAmendment, productBaselines } from "../repos/owner-decision-baselines";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { assertProtectedSelection } from "./owner-review-view";

export async function assertOwnerRelease(db: Executor, work: { id: string; companyId: string; fields: Record<string, unknown> }) {
  await assertNoPendingAmendment(db, work.companyId, work.id);
  const baselines = await productBaselines(db, work.companyId, work.id);
  const document = baselines.some(item => item.sections.length) &&
    await findDocumentByOwnerKey(db, work.companyId, "work_product", work.id, WORK_PRODUCT_DELIVERABLE_KEY);
  const revision = document && document.currentRevisionId && await findRevisionById(db, work.companyId, document.currentRevisionId);
  assertProtectedSelection(baselines, { fields: work.fields, body: revision ? revision.body : "" });
}
