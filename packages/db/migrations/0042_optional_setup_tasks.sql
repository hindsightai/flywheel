-- Part 1: a setup task that holds nothing says so, so a screen can leave it off the board.
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "setup_optional" boolean DEFAULT false NOT NULL;
