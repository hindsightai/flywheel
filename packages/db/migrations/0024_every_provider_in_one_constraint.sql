-- Two branches each rewrote these two constraints from its own base, so the one that merged second silently
-- narrowed the other's provider away: 0019 set them to ('slack','email') and 0020 to ('slack','discord',
-- 'telegram','teams'), which left an email install failing on a check constraint with every line of its code
-- correct. A `CHECK … IN (…)` rewritten wholesale is the shape that does this; nothing in the merge conflicts,
-- because the two branches never touched the same line of SQL.
--
-- This states the union once. `schema.ts` is the authority on the list, and `migrate.test.ts` asserts the live
-- constraint against it so a third branch cannot narrow it again without a test saying so.
ALTER TABLE "hindsight_os"."chat_endpoints" DROP CONSTRAINT "chat_endpoints_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_endpoints" ADD CONSTRAINT "chat_endpoints_provider" CHECK ("hindsight_os"."chat_endpoints"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email'));--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" DROP CONSTRAINT "chat_external_principals_provider";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chat_external_principals" ADD CONSTRAINT "chat_external_principals_provider" CHECK ("hindsight_os"."chat_external_principals"."provider" in ('slack', 'discord', 'telegram', 'teams', 'email'));
