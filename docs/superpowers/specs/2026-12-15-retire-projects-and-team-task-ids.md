# Retire projects and give teams recognizable task IDs

**Status** — Proposed for review.

A task created for the Video Team should be recognizable in an inbox message as `VIDEO-1`. A custom purchasing team could use `BUY-1`. Each team gets its own sequence. Organization-wide work continues to use the organization's existing key and counter. Every identifier already issued, including a project-prefixed identifier, continues to open the same task.

## Why change the model

On vm2, the organization checked had 1,163 tasks and zero projects. The current allocator selects the project counter when a project is supplied and the organization counter otherwise. As a result, tasks from different teams all get the same prefix. Meanwhile a person can still open the Projects page or select a project under More when creating a task. Agents can still call `create_project`, and external clients can list projects through MCP. Hiding a navigation link has left several working ways to create a concept the product no longer needs.

Teams own functions. A work product tracks what a team delivers, and tasks track the steps. Retiring projects should simplify that model. Automatically converting projects into teams would assign ownership and potentially grant access without evidence that either was intended.

## Task identifiers

**Choose the key once.** Give every catalog and custom team a task key within its organization. Suggest one from its name at creation, show a preview such as `VIDEO-1`, and allow an override before saving. Keep the existing two-to-six uppercase ASCII letter format so links, agent tools and parsers keep working. For the suggestion, normalize the name, discard a trailing word “Team” when another word remains, and take up to six letters. Use a neutral base such as `TM` if fewer than two letters remain. Reuse the existing deterministic letter-suffix collision strategy, trimming the base to stay within six letters. Show the actual suggestion and reject an explicitly chosen key that is taken. Team renames preserve the key.

**Reserve the namespace.** Keep a small shared registry of reserved keys per organization with a database uniqueness constraint on organization and key. Reserve the organization key, all legacy project keys and every distinct prefix on stored tasks before assigning keys to existing teams in stable creation order. Keep reservations when teams are deleted. Store the team counter with its reservation, initially 1. Preserve the existing organization counter and check it against its issued high-water mark. Reserve keys on every team and organization creation path, including imports. Under the organization lock, reserve a key or allocate the next number and insert the task in one transaction. Retain the existing unique constraint on organization and task identifier.

**Choose the owner at creation.** Use the same server-side resolution for manual tasks, agents, routines, setup and background jobs. The resolved business function or linked work product identifies its team. A routine's function or parent task can supply the owning team when the child has no independent scope. A team-scoped creation screen supplies an explicit team ID, validated against the organization, caller permissions and any declared work scope. With no such scope, a task explicitly assigned to a team agent can use that agent's team even if the team owns several functions. Reject contradictory explicit ownership and work scope. Assignment to a collaborator on another team does not override the team's ownership. Use the organization key when no team owns the task. Opening an organization-wide or private conversation while a team happens to be selected must not attribute its tasks to that team.

Persist the issuing namespace on new tasks so a child can inherit the team even if the parent lacks a function. For older parents, resolve ownership from existing work relationships where possible. Keep the task UUID and stored identifier immutable after creation, including on reassignment or team deletion. A prefix records where a task originated. Permissions, notifications and current ownership must continue to use their own records.

## Remove projects across the product

| Area | Change |
| --- | --- |
| Web | Remove project pages, task and routine pickers, filters, grouping, search entries, settings and import/export checkboxes. A bookmarked project URL should explain the retirement and link to the organization's tasks. Existing task URLs continue to resolve directly. |
| Agents and integrations | Remove project creation and listing tools, prompt instructions, HTTP routes and project fields from current write schemas, generated clients and OpenAPI. Explicitly reject stale writes carrying a project ID. Silently dropping it could create unscoped work. |
| Work execution | Carry tasks, parent links, routines, deliverables and dependencies forward. Remove project propagation from scheduling and new runs. Stop hiring agents for a project's lifetime. Removing a project record must never trigger the old close-project hook that retires agents and reassigns work. |
| Access and spending | Inventory project-scoped trust boundaries, tool bindings, budgets, pauses and temporary hires before cutover. Remove obsolete grants without making previously denied tools available through fallback. Preserve independent restrictions. If equivalent scope cannot be represented, keep affected work paused or denied until an operator chooses its disposition. Do not automatically convert a project budget to a team or organization budget. |
| Reporting and history | Remove project dimensions from new cost events, summaries and saved views. Retain historical amounts, receipts, task references and prior project labels in read-only history where needed. Flag saved project filters as retired instead of silently showing all tasks. |

## Existing installations and organization bundles

Ship a read-only preflight that reports counts and specific blockers per organization. Zero-project installations should migrate unattended. For installations with project data, preserve existing task identifiers, history and relationships, and record an explicit disposition for live restrictions and project-bound agents before removing their backing rows. Keep a restorable backup before destructive schema changes. If an installation cannot migrate safely, report the affected records and leave its old data intact.

Version the portable format independently of the app release. New exports omit projects and carry stable source-team references and suggested task keys for team-owned tasks. Keep the older bundle reader. Its preview should show how many project groupings will be retired, which tasks and routines survive, and any unresolved restrictions. A source project alone supplies no team mapping. Use a verified destination team mapping where available and show organization-scoped imports explicitly otherwise. Preserve the paused-import option. Detect an unsupported restriction before writing anything.

An in-place upgrade preserves every existing ID. Import into another organization follows the existing destination allocation model. Show source and destination identifiers in the preview and use the source-to-destination map to reconnect parents and other structured references. Reserve destination keys again inside the import transaction so concurrent imports cannot issue the same key or number.

## Delivery and acceptance

1. Add the namespace registry, seed reservations, and enable team-aware allocation through the shared task creation path. Run the migration twice on a populated copy. Verify task counts and historical identifier lookups are unchanged. During the transition, keep any reseeded legacy project allocator isolated from team keys until its producers are removed.
2. Remove project entry points and producers together. Introduce the legacy bundle adapter and migration preflight. Exercise one empty installation, one with historical projects, and one with live project restrictions. Verify that retiring a restrictive project binding cannot broaden access or bypass a spending hold.
3. Once supported installations pass preflight, migrate remaining history and remove operational project tables, columns and unused schemas. Retain compatibility only at the old bundle and historical-read boundaries. Audit current UI, API, tools, prompts, fixtures and docs for reachable project behavior.
4. Verify a catalog team and a from-scratch team in the same organization, plus an organization-wide task. Exercise concurrent creates, key collisions, team rename and deletion, cross-team assignment, routine-created tasks, child tasks, import retries and independent organizations using the same key. Open old and new task links from the inbox, board, search and agent API. Verify scope enforcement from actual permissions for both old and new identifiers.

## Implementation references

[Task allocation](../../../apps/server/src/services/tasks.ts) · [Task identifier grammar](../../../packages/shared/src/api/tasks.ts) · [Function and assignee resolution](../../../apps/server/src/repos/function-of-task.ts) · [Project keys and temporary hires](../../../apps/server/src/services/projects.ts) · [Project trust boundaries](../../../apps/server/src/services/trust.ts) · [Budgets](../../../apps/server/src/services/budgets.ts) · [Bundle import and export](../../../apps/server/src/services/portability.ts)
