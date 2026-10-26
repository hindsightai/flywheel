-- A key result says which way is good: reach the number, or stay under it.
--
-- Agents wrote caps as targets because a target was all the product offered. Fernwood's tree carried
-- "Maximum interior page count 0 -> 128", so the board said the book was 0% of the way to 128 pages and
-- would read done at the moment it hit its limit. Ridgeway carried "A5 booklet page ceiling 40 -> 40",
-- which the board called at target when it meant the booklet had run out of room.
--
-- Existing numbers keep the meaning they were written with: reach it.
CREATE TYPE "hindsight_os"."key_result_direction" AS ENUM('at_least', 'at_most');--> statement-breakpoint
ALTER TABLE "hindsight_os"."key_results" ADD COLUMN "direction" "hindsight_os"."key_result_direction" DEFAULT 'at_least' NOT NULL;
