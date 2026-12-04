-- Reserve this unpublished migration's journal position for source checkouts that already applied it.
-- Authored approvals use the existing task_interactions_idempotency_unique index.
SELECT 1;
