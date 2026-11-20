-- Why a work product was stopped before its last stage. Null for one that was not stopped.
ALTER TABLE "hindsight_os"."work_products" ADD COLUMN "stop_reason" text;
