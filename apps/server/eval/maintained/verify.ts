import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type { Tx } from "@hindsightai/db";
import { workOutcomeSql } from "../../src/repos/work-outcomes";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

// Recheck the two-task experiment without depending on the domain, titles or item count.
export async function verify(tx: Tx, first: string, update: string) {
  const rows = await tx.execute<{
    company: string;
    fn: string;
    id: string;
    original: string;
    current: string;
    producer: string;
    versions: number;
    outcome: string;
    identical: boolean;
    staged: boolean;
  }>(sql`
    select w.company_id company,w.business_function_id fn,w.id,original.revision_id original,
      w.approved_revision_id as current, dr.task_id producer, dr.revision_number versions,
      ${workOutcomeSql(sql`product.id`)}->>'status' outcome, dr.body=source.body identical,
      (w.stage_id is not null or dt.pipeline_id is not null) staged
    from flywheel.work_products w
    cross join lateral (select w.id) product
    join flywheel.deliverable_types dt on dt.id=w.type_id
    join flywheel.work_product_internal_releases original on original.work_product_id=w.id
    join flywheel.document_revisions initial on initial.id=original.revision_id
    join flywheel.work_product_internal_releases latest on latest.revision_id=w.approved_revision_id
    join flywheel.document_revisions dr on dr.id=latest.revision_id
    join flywheel.document_revisions source on source.id=latest.source_revision_id
    where initial.task_id=${first}
  `);
  assert(rows.length > 1);
  assert.equal(rows.filter((r) => r.producer === update).length, 1);
  const { company, fn } = rows[0]!;
  const [total] = await tx.execute<{ n: number }>(
    sql`select count(*)::int n from flywheel.work_products where business_function_id=${fn}`,
  );
  assert.equal(total?.n, rows.length);
  for (const r of rows) {
    assert.equal(r.fn, fn);
    assert.equal(r.staged, false);
    assert.equal(r.identical, true);
    assert.equal(r.outcome, "published");
    assert.equal(r.versions, r.producer === update ? 2 : 1);
    assert.equal(r.original === r.current, r.producer === first);
  }
  assert.equal((await readDashboardLifecycle(tx, company, fn)).phase, "ongoing");
  return { products: rows.length, revised: 1, unchanged: rows.length - 1 };
}
