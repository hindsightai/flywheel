-- A run no longer asks Hindsight for a brief, so no code reads the setting "briefTimeoutMs". A function or an
-- organization that stored a value for it loses the key. Each other setting stays as it is.
UPDATE "hindsight_os"."business_functions" SET "pacing" = "pacing" - 'briefTimeoutMs' WHERE "pacing" ? 'briefTimeoutMs';
--> statement-breakpoint
UPDATE "hindsight_os"."companies" SET "pacing" = "pacing" - 'briefTimeoutMs' WHERE "pacing" ? 'briefTimeoutMs';
