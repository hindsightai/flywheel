ALTER TABLE "hindsight_os"."work_product_evidence" ADD COLUMN "write_result" jsonb;
--> statement-breakpoint
CREATE FUNCTION hindsight_os.seal_observation_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.write_result IS NULL AND NEW.write_result IS NOT NULL AND (to_jsonb(NEW) - 'write_result') = (to_jsonb(OLD) - 'write_result') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Work evidence is immutable';
END; $$;
--> statement-breakpoint
DROP TRIGGER immutable_work_evidence ON hindsight_os.work_product_evidence;
--> statement-breakpoint
CREATE TRIGGER immutable_work_evidence BEFORE UPDATE ON hindsight_os.work_product_evidence
FOR EACH ROW EXECUTE FUNCTION hindsight_os.seal_observation_result();
