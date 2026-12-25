# Rehearsing migration 0231

Use an isolated restore with outbound work disabled. Complete the delegation checks in migration 0230. Keep admissions stopped while validating the final copy and applying the migration. Save PostgreSQL warnings alongside the migration log. The migration report contains identifiers, never source text.

The migration stops on open agent results whose workflow, ownership, key, type, write operations, pinned revisions or media cannot be verified. It also stops on an open task with a current accepted, reviewing or unreadable legacy review. Resolve those task IDs under the existing reader, finish or revoke affected runs, and repeat the rehearsal. An external identifier is not an authorization to write. Do not relabel a product or manufacture a receipt to force it through the migration.

Review warnings for quarantined products, unreadable reviews, incomplete inventory claims and competing source lists. Their original documents, external identifiers and receipts remain in place. A product that cannot be verified receives no producer binding. A child appears on the recipient only when a matching delivery receipt on that assignment's conversation proves the released revision and media. Independent work or a parent link alone proves no receipt.

Each accepted inventory is paired with its exact spec revision and an ordered list of source revisions on the producer task. If accepted inventories disagree about the same output, the current accepted review can supersede the earlier one only for the exact approved revision. Otherwise the entire disputed source list stays unbound. No individual ordinals are combined across reviews. Resolve remaining warnings from original evidence before treating those historical records as complete.

Run these checks after applying the migration on the restore.

```sql
SELECT binding_kind, count(*) FROM flywheel.task_results GROUP BY binding_kind;
SELECT count(*) AS source_edges, count(DISTINCT output_revision_id) AS outputs
FROM flywheel.work_product_revision_sources;
SELECT b.company_id, b.task_id, b.work_product_id
FROM flywheel.task_results b
JOIN flywheel.tasks t ON t.id=b.task_id
JOIN flywheel.work_products w ON w.id=b.work_product_id
WHERE t.company_id<>b.company_id OR w.company_id<>b.company_id
   OR (b.binding_kind='producer' AND w.created_by_task_id IS DISTINCT FROM b.task_id);
```

The December 25 rehearsal produced 24 producers, 11 references and 18 sources on 18 revisions. Three output revisions appeared in two accepted reviews with different evidence versions. Each of those outputs was the approved pin of the current accepted review. The migration reported the conflicting review IDs and retained that review's complete source list. These counts describe this backup only.

Reapplying the migration through the journal performs no writes. On a scratch restore only, the backfill beginning at the Result backfill comment can also run again in a new transaction. Exact matches insert no rows. A conflicting identity aborts the transaction. Do not run both schedulers or downgrade a writer after new bindings have been recorded.
