-- 0098 wrote an Ask me first row for each tool that its catalog entry labels destructive, for each team with an old
-- delete_outside rule. It also wrote Ask me first rows from old policies. Each such row has set_by_kind 'migration'.
--
-- The catalog label was too wide. Composio labels its code tools destructive, such as COMPOSIO_REMOTE_BASH_TOOL and
-- COMPOSIO_REMOTE_WORKBENCH. Their default is Allow. On the live organization, the rows held 9 calls of the Writer
-- and the Editor. Each held card said "You set this", but the person never set it.
--
-- A person who connects a tool wants it to run. Each tool has a default: a tool that deletes, spends or publishes
-- asks first, and each other tool runs. That default is enough.
--
-- This file deletes each Ask me first row that a migration wrote. Each such tool then takes its default. A row that a
-- person set stays. An Allow row stays. An Off row stays: it came from a block policy, so a person turned the tool
-- off. On start, the server releases each held call that the settings now allow.
DELETE FROM "hindsight_os"."tool_permissions"
WHERE "set_by_kind" = 'migration'
  AND "permission" = 'ask';
