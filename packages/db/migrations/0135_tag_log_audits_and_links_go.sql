-- contract: 0.1.2
-- The server sends no event to Hindsight. The log of the tags of each event and the weekly audit of that log go. The
-- table hindsight_links never had a writer. It goes with its two enums.
DROP TABLE "hindsight_os"."hindsight_links" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."memory_audits" CASCADE;--> statement-breakpoint
DROP TABLE "hindsight_os"."memory_tag_log" CASCADE;--> statement-breakpoint
DROP TYPE "hindsight_os"."hindsight_entity_kind";--> statement-breakpoint
DROP TYPE "hindsight_os"."hindsight_kind";