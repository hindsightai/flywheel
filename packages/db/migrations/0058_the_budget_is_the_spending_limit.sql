-- The company budget is the spending limit. A hire carries no daily cost cap of its own.
--
-- Every hire was given 500 cents a day and the Chief 700. The Boss then set his company budget to $2,500 and
-- watched the work stop anyway: "NORTHW-2 is stopped by the daily cost cap of the Safety Researcher". He had set
-- no such limit, no page showed it, and no page could raise it. Five dollars of someone else's number held a
-- company with thousands to spend.
--
-- The run cap stays. It counts runs, not money, and it bounds a loop.
UPDATE "hindsight_os"."agents" SET "heartbeat" = "heartbeat" || '{"maxDailyCostCents":null}'::jsonb WHERE "heartbeat" ->> 'maxDailyCostCents' IS NOT NULL;
