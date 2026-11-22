-- 0098 wrote a "*" Allow row on a Composio connection for each old allow rule that named the connection and no tool.
-- On a Composio connection, "*" covers each slug that an execute call runs. A slug that does not delete, spend or
-- publish is Allow by default already. So the row only let the delete, spend and publish slugs run with no request.
--
-- The old rules did not mean that. On the live organization, two such rules allowed only code runs, and each one
-- named a condition, such as "the code never deletes a file, a branch or a repository". A permission row cannot hold
-- a condition.
--
-- This file deletes each "*" Allow row that 0098 wrote on a Composio connection. Each slug then keeps its default: a
-- delete, a spend or a publish asks first, and each other slug runs. A row that a person set stays.
DELETE FROM "hindsight_os"."tool_permissions" tp
USING "hindsight_os"."tool_connections" c, "hindsight_os"."tool_applications" a
WHERE c."id" = tp."connection_id"
  AND a."id" = c."application_id"
  AND a."key" = 'composio'
  AND tp."tool_name" = '*'
  AND tp."permission" = 'allow'
  AND tp."set_by_kind" = 'migration';
