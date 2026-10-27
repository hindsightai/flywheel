CREATE TYPE "hindsight_os"."orientation_shape" AS ENUM('initiative', 'project');--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "shape" "hindsight_os"."orientation_shape";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "shape_because" text;