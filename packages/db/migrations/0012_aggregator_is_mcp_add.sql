-- An aggregator is an MCP server, not a REST API (2/2: the MCP columns arrive).
-- `url` is the endpoint checked against -- Composio's fixed address, or the operator's own Arcade gateway.
-- `tool_count` is what the handshake listed, the same number a tool catalogue would store.
ALTER TABLE "hindsight_os"."aggregator_accounts" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "hindsight_os"."aggregator_accounts" ADD COLUMN "tool_count" integer;