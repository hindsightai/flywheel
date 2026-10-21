-- An aggregator is an MCP server, not a REST API (1/2: the REST columns go).
-- 0010 modelled a Composio account as a REST client: an account label and a toolkit count read from
-- backend.composio.dev. The key an operator actually holds is an MCP consumer key, which that backend does
-- not recognise at all, so neither column was ever going to be filled. Split in two because a drop and an
-- add in one diff is a rename question, and these are not renames.
ALTER TABLE "hindsight_os"."aggregator_accounts" DROP COLUMN "account_label";--> statement-breakpoint
ALTER TABLE "hindsight_os"."aggregator_accounts" DROP COLUMN "catalog_count";