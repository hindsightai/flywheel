CREATE TYPE "flywheel"."rule_effect" AS ENUM('hold', 'allow');--> statement-breakpoint
ALTER TABLE "flywheel"."rules" ADD COLUMN "effect" "flywheel"."rule_effect" DEFAULT 'hold' NOT NULL;--> statement-breakpoint
ALTER TABLE "flywheel"."rules" ADD COLUMN "tool" jsonb;