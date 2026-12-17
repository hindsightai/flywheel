-- Why a work product was stopped before its last stage. Null for one that was not stopped.
ALTER TABLE "flywheel"."work_products" ADD COLUMN "stop_reason" text;
