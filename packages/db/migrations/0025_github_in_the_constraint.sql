-- GitHub's 0018 set these two constraints to ('slack','github') from a base that knew neither email nor the
-- three chat providers, and 0024 then stated the union of the five it did know about. Same shape as the defect
-- 0024 exists for, one branch later: a `CHECK … IN (…)` rewritten wholesale by branches that never touched the
-- same line of SQL.
--
-- `migrate.test.ts` now asserts the live constraint against the list `schema.ts` declares, so this is the last
-- time it can be found by a 500 rather than by a test.
ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email', 'github'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" DROP CONSTRAINT "chat_external_principals_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email', 'github'));
