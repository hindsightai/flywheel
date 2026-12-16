import { assertDirectionRelease } from "../repos/direction-accounts";
import { artifacts, type Executor } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { assertNoPendingAmendment, productBaselines } from "../repos/owner-decision-baselines";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { assertProtectedSelection } from "./owner-review-view";

export async function assertOwnerRelease(db: Executor, work: { id: string; companyId: string; fields: Record<string, unknown> }) {
  await assertNoPendingAmendment(db, work.companyId, work.id);
  const baselines = await productBaselines(db, work.companyId, work.id, "enforce");
  const document = baselines.some(item => item.sections.length || item.material || item.scope === "direction") &&
    await findDocumentByOwnerKey(db, work.companyId, "work_product", work.id, WORK_PRODUCT_DELIVERABLE_KEY);
  const revision = document && document.currentRevisionId && await findRevisionById(db, work.companyId, document.currentRevisionId);
  if (document) await assertDirectionRelease(db, work.companyId, document.id, baselines.filter(item => !item.private));
  const mediaArtifactId = revision ? revision.mediaArtifactId : null;
  const [asset] = mediaArtifactId && baselines.some(item => item.material?.kind === "asset")
    ? await db.select({ id: artifacts.assetId }).from(artifacts).where(and(eq(artifacts.id, mediaArtifactId), eq(artifacts.companyId, work.companyId))) : [];
  assertProtectedSelection(baselines, { fields: work.fields, body: revision ? revision.body : "", mediaArtifactId, assetId: asset?.id ?? null });
}
