import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { assets, type packageRunRevisions, taskAttachments, tasks, workProducts, type Executor } from "@hindsight-os/db";
import type { packageOperation } from "./package-run";

type Job = NonNullable<Awaited<ReturnType<typeof packageOperation>>["job"]>;
export type PackageInput = NonNullable<typeof packageRunRevisions.$inferSelect.input>;

/** Only named work-product fields and named standalone attachments on this task go to its job provider. */
export async function capturePackageInputs(db: Executor, job: Job, taskId: string): Promise<PackageInput> {
  const declared = job.release.components[job.componentId]!.jobInputs;
  const input: PackageInput = { fields: {}, attachments: [] };
  if (!declared) return input;
  const companyId = job.installation.companyId;
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)));
  if (!task || task.businessFunctionId !== job.installation.businessFunctionId) return input;
  if (task.workProductId && declared.fields.length) {
    const [product] = await db
      .select({ fields: workProducts.fields })
      .from(workProducts)
      .where(
        and(
          eq(workProducts.companyId, companyId),
          eq(workProducts.businessFunctionId, job.installation.businessFunctionId),
          eq(workProducts.id, task.workProductId),
        ),
      );
    if (product)
      input.fields = Object.fromEntries(
        declared.fields.filter((key) => Object.hasOwn(product.fields, key)).map((key) => [key, product.fields[key]]),
      );
  }
  if (declared.attachments.length) {
    const rows = await db
      .select({
        id: assets.id,
        name: assets.originalFilename,
        sha256: assets.sha256,
        bytes: assets.byteSize,
        contentType: assets.contentType,
      })
      .from(taskAttachments)
      .innerJoin(assets, eq(assets.id, taskAttachments.assetId))
      .where(
        and(
          eq(taskAttachments.companyId, companyId),
          eq(taskAttachments.taskId, taskId),
          isNull(taskAttachments.commentId),
          eq(assets.companyId, companyId),
          eq(assets.requestThreadOnly, false),
          inArray(assets.originalFilename, declared.attachments),
        ),
      )
      .orderBy(asc(assets.originalFilename), asc(assets.id));
    input.attachments = rows.map((row) => ({ ...row, name: row.name! }));
  }
  return input;
}
