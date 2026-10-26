-- A key result can require an exact number, not only a floor or a ceiling.
--
-- The Boss told the Chief to drop one of three jurisdictions. She lowered the target from 3 to 2 and left the
-- third panel standing, so the board read "3 of 2" with a full bar and counted it among the numbers at target.
-- `at_least` is satisfied by an overshoot, and a count of things that must exist is usually not.
ALTER TYPE "hindsight_os"."key_result_direction" ADD VALUE IF NOT EXISTS 'exactly';
