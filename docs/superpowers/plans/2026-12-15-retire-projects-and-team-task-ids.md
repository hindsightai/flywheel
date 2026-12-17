# Retire projects and introduce team task IDs — implementation plan

> For implementation, use superpowers:executing-plans or superpowers:subagent-driven-development. Check off each step after verification.

**Goal** — New team tasks get recognizable IDs such as `VIDEO-1`. Remove projects from current product capabilities while preserving historical links, work and restrictions.

**Architecture** — Ship additive namespace storage and allocation first. Retire project producers only after old bundles can be read and installations with live project restrictions can be identified. Remove operational storage last.

**Tech stack** — TypeScript, PostgreSQL, Drizzle, Zod, Hono, React, Vitest and Playwright.

**Spec** — [Retire projects and give teams recognizable task IDs](../specs/2026-12-15-retire-projects-and-team-task-ids.md).

## Implementation progress

- The additive migration reserves existing prefixes and assigns keys to existing teams. The PostgreSQL migration test checks stored identifiers and the organization counter across the upgrade.
- Catalog, custom and imported team creation use the shared reservation path. Concurrent creation, a conflicting explicit key and a rename have regression coverage.
- Team-scoped work uses the owning team’s abbreviation. The team board filters by ownership before pagination. Organization-level work keeps the organization namespace. Existing task IDs remain immutable.
- Projects have been removed from HTTP and agent tools, UI creation and filtering, scheduling, governance and cost attribution. Old project page URLs explain the retirement and link to tasks.
- The version 2 organization export carries team references and suggested abbreviations. The version 1 reader accepts project-free bundles and rejects populated project references before import.
- The owner confirmed the pre-launch installation has no project records. This supersedes the project conversion, preflight CLI and staged migration steps in the original rollout below. Migration 0224 locks the table, checks it is empty and removes the schema. Migration 0225 adds nullable task team ownership. The upgrade test verifies existing task IDs and audit rows survive.

## Global constraints

Keep UUIDs and all issued task identifiers immutable. Maintain the existing `^[A-Z]{2,6}-[1-9][0-9]*$` grammar. Use shared organization and team models for catalog and custom teams alike. Prefixes convey issuance history only; never use one to authorize a read or infer current ownership. Use a disposable database for migration tests.

## Review focus

- A typed team key can collide with a deleted team's key or a historical project prefix.
- Two creators can see the same suggested key or the same next number.
- A task can belong to a different team from its assignee, or be private while a team is selected in the browser.
- An old bundle can contain a parent reference, a paused routine and project-scoped work without an authoritative team mapping.
- Removing a restrictive scope can accidentally activate an agent, release a spending hold or expose all tasks through a saved filter.

## 1. Establish the namespace and migration baseline

**Files** — `packages/db/src/schema.ts`, a new numbered migration under `packages/db/migrations/`, `apps/server/src/repos/companies.ts`, `apps/server/src/services/projects.ts`, and a new `apps/server/src/repos/task-namespaces.ts`. Add migration and concurrency coverage under `packages/db/test/` and `apps/server/test/repos/`.

- [ ] Build a pre-upgrade fixture with organization `MYORGA`, used and unused project keys, an orphan historical prefix, two similarly named teams, and existing task URLs. Snapshot task UUID/identifier pairs and organization counter.
- [x] Add an organization-scoped reservation keyed by `(company_id, key)`, with issuer kind, nullable team reference and team counter. Enforce one active reservation per team. Deletion detaches the team but retains its key. Add a nullable issuing-namespace reference on tasks. Leave previously issued identifiers untouched.
- [ ] Reserve company keys, project keys and distinct stored task prefixes first. Raise the company counter to at least its existing value and one above its largest issued suffix. Seed teams in stable creation order with ID as a tie-breaker. Re-running the seed must preserve all bindings and counters.
- [ ] Route company creation and still-supported project key allocation through the same reservation and company lock during the transition. Document the lock order as company, namespace, then dependent records. Verify identical keys in separate organizations are allowed.
- [ ] Run `pnpm --filter @hindsightai/db test` and the new repository suite against PostgreSQL. Require identical before/after task lookup results and a clean second seed. Commit only additive schema, allocator primitives and tests.

## 2. Assign stable keys on every team creation path

**Files** — `packages/shared/src/domain/slug.ts`, `packages/shared/src/api/teams.ts`, `apps/server/src/repos/teams.ts`, `apps/server/src/services/teams.ts`, `apps/server/src/services/held-acts.ts` and `apps/server/src/services/portable-work-definitions.ts`. Follow callers of the team-create API into the catalog and custom team creation forms.

- [ ] Add a pure suggestion function and reuse the deterministic project letter-suffix algorithm before retiring that service. Test Video Team → VIDEO, a name with no usable letters → TM, long names, collisions and a six-letter base requiring truncation for the suffix.
- [x] Accept optional `taskKey` at creation and return the assigned key on team reads. Reserve suggested keys transactionally, retrying collisions under lock. An explicitly taken key returns a field conflict; it must never silently select another key. Rename operations cannot mutate the existing key.
- [ ] Centralize reservation and team insert so catalog, scratch, agent-requested and import paths all participate. In particular, replace the direct team insert in `portable-work-definitions.ts`. Show the suggested first ID and allow an override before the creation form submits. If a race changes a suggestion, show the actual assigned key on success.
- [ ] Run shared key tests, server `test/routes/teams.test.ts` and creation-form tests. Race two team creations and verify two distinct keys. Create a team, rename it, delete it and recreate the name; verify the old key stays reserved. Commit the team creation contract and UI.

## 3. Allocate new task IDs by owning team

**Files** — `apps/server/src/services/tasks.ts`, `apps/server/src/repos/function-of-task.ts`, `packages/shared/src/api/tasks.ts`, task/routine producers and `apps/web/src/components/tasks/new-task-dialog.tsx`. Test in `apps/server/test/services/tasks.test.ts`, `test/routes/tasks.test.ts` and `test/routes/agent-tasks.test.ts` under the server package.

- [ ] Test the full creation matrix before replacing the allocator: catalog function, custom function, linked work product, scheduled routine, parent task, explicit team, team agent with multiple functions, cross-team collaborator, private message and unscoped task. Assert the exact prefix and that the task is visible only to its intended audience.
- [ ] Resolve the authoritative work or function first, inherit routine or parent ownership where appropriate, then use validated explicit team context or the assignee's team as specified in the design. Keep an explicit organization-wide or private action independent of the UI's selected team. Reject a conflicting explicit team before reserving a number.
- [ ] Have the allocator return both identifier and issuing namespace. Lock and increment the counter in the same transaction as task insertion. Record the namespace even when no function can be selected. Honor the existing project path only during the compatibility window. Preserve the identifier on every patch.
- [ ] Test simultaneous creates, a failed insert followed by a retry, a team rename, reassignment and a child of a legacy parent. Follow old and new identifiers through the by-identifier endpoint and task links. Run the three server suites and commit.

## 4. Build a read-only retirement preflight

**Files** — `packages/db/src/schema.ts`, a shared preflight reader under `packages/db/src/`, and the upgrade tooling under `packages/cli/src/`. Use `apps/server/src/services/trust.ts`, `budgets.ts`, `tool-profiles.ts` and `projects.ts` as the behavioral references.

- [ ] Inventory relational, JSON and polymorphic project references. Classify memberships and historical labels separately from live trust boundaries, profile bindings, budgets, pauses, temporary hires, scheduled work and saved filters. Include organization, entity ID, reason and required disposition in the report.
- [ ] Test a zero-project installation, a historical-only installation and one containing each live restriction. Compare effective permissions and spending holds before and after the proposed disposition. A restriction without a proven equivalent blocks destructive migration. Never clear a scope and let it fall back to an organization grant.
- [ ] Expose the report through the CLI before the upgrade enters its destructive phase. Provide the precise affected records and a supported operator resolution (e.g. pause the affected work and explicitly re-scope it). Repeat the checks under the migration lock to catch changes since the report. Clean installations require no operator intervention.
- [ ] Run CLI upgrade tests and server trust, budget and tool-profile suites. Verify preflight makes zero writes and a blocked upgrade leaves the previous version usable. Commit the report and upgrade guard.

## 5. Version import/export before withdrawing project support

**Files** — `packages/shared/src/api/portability.ts`, `apps/server/src/services/portability.ts`, `portability-map.ts`, `portable-work-definitions.ts`, the web import/export pages and `apps/server/test/routes/portability.test.ts`.

- [ ] Freeze representative `hindsight-company-bundle/1` fixtures. Introduce `hindsight-company-bundle/2` with stable source-team references and suggested keys, independent of the app version. Retain a version-dispatched reader for v1; the v2 writer omits projects. Update portability inventory and fidelity checks for the new reservation and task fields.
- [ ] Normalize source tasks, parents and routines before preview. Show retired grouping counts, missing team mappings, source IDs and proposed destination IDs. Never treat a project as proof of team membership. Preserve paused imports. Refuse unsupported live restrictions before creating any records.
- [ ] On apply, lock and revalidate destination reservations. If the confirmed preview's assignments have gone stale, return a refreshed preview before writing. Use the existing import operation's replay semantics and map source references to actual destination IDs inside the transaction. Inject a failure between parent and child; retry must yield one connected pair.
- [ ] Round-trip v2, import v1 into empty and occupied organizations, and import a selected subset without its team. Assert previews, historical source references, conflict behavior, pause state and absence of duplicated tasks after retry. Run server portability and web import/export tests. Commit the adapters and previews.

## 6. Retire exposed capabilities and operational consumers

**Files** — `apps/server/src/app.ts`, project and agent-project routes/services, `packages/agent-mcp/src/catalog.ts`, public MCP catalog, shared API schemas, task/routine forms, project pages, saved views and organization portability UI.

- [ ] Remove project create/list tools from discovery, agent prompts, generated OpenAPI and clients. Remove HTTP CRUD routes. At remaining write endpoints, reject a supplied non-null project selector explicitly before schema parsing can strip it. Cover nested payloads, routine writes and old agent clients.
- [ ] Remove project screens, navigation, pickers, grouping, search results and export controls. Leave a small retirement notice and organization tasks link on old project page URLs. Show a retired saved filter explicitly and require a new selection before displaying a broader result.
- [ ] Remove live project scheduling, assignment, hiring, summary and cost dimensions. Preserve tasks, dependencies, routines, historical costs and audit labels. Bypass the close-project side effects during retirement. Test that a former temporary hire is neither retired nor activated by the migration and that the owner can resolve any blocked live case.
- [ ] Run UI task and portability tests, tool discovery tests, API contract checks, authorization and spending tests. Inspect a catalog team and a custom team through normal UI and agent entry points. Commit removal of active project behavior.

## 7. Remove obsolete storage and rehearse release

- [ ] Add a separate forward migration after the compatibility release. Lock writes, rerun preflight, preserve necessary historical labels and references, then remove project FKs, obsolete fields, counters, polymorphic bindings and operational tables. Do not edit old migrations. Keep the compatibility parser and immutable task IDs.
- [ ] Rehearse backup, upgrade and restore on disposable copies of both a populated pre-change instance and a zero-project instance. Compare identifier/UUID pairs, parent links, routine pause states, historical cost totals and effective access. Verify the old binary against the restored pre-upgrade backup; do not point it at a contracted schema.
- [ ] Run `pnpm check` and `FLYWHEEL_HINDSIGHT_MODE=fake pnpm e2e` against a disposable database. Verify task links from board, inbox, search and agent API; exercise legacy bundle import and both team creation paths. Audit remaining project references, allowing only historical reads, old migrations, bundle adapters and retirement notices.
- [ ] Commit the contract migration and rehearsal evidence. Before deployment, require passing CI and release workflows on the exact candidate. After upgrade, verify health, historical links and a newly allocated team ID on a test organization. Keep the verified backup through rollout.

**Completion criterion** — A catalog team and a custom team can each issue their own first task, concurrent writes keep identifiers unique, an organization task still receives its old prefix, and an upgraded installation can open every old task. No current UI, agent tool or write endpoint can create a project. Legacy data cannot silently widen access or restart paused work.
