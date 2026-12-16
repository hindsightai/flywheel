-- A run no longer asks Hindsight for a brief, so no code reads the setting "briefTimeoutMs". A function or an
-- organization that stored a value for it loses the key. Each other setting stays as it is.
UPDATE "flywheel"."business_functions" SET "pacing" = "pacing" - 'briefTimeoutMs' WHERE "pacing" ? 'briefTimeoutMs';
--> statement-breakpoint
UPDATE "flywheel"."companies" SET "pacing" = "pacing" - 'briefTimeoutMs' WHERE "pacing" ? 'briefTimeoutMs';
