CREATE TYPE "hindsight_os"."rule_effect" AS ENUM('hold', 'allow');--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "effect" "hindsight_os"."rule_effect" DEFAULT 'hold' NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."rules" ADD COLUMN "tool" jsonb;