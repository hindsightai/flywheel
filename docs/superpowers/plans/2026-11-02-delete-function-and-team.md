# Delete a business function, and delete a team

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A person can delete one business function from a team, and can delete a whole team. Nothing of the
deleted work keeps running, and the person sees what goes before they confirm.

**Architecture:** One server service, `function-removal.ts`, owns the order of the delete. A team delete calls it
once per function, then removes the team. Each delete has a preview route (a dry run that counts what goes) and a
delete route. The web adds a "Delete" section to the function page and to the team settings page. The person types
the name to confirm.

**Tech stack:** Drizzle and Postgres migrations (`packages/db`), Hono and Vitest (`apps/server`), Next.js, Jest
and next-intl (`apps/web`), Zod schemas (`packages/shared`).

---

## 1. What a delete touches today

Read from the foreign keys in the dev database on 2026-11-02:

| Row that points at the function or team | On delete today | What the plan does |
| --- | --- | --- |
| `business_functions.team_id` → teams | CASCADE | Each function is deleted by the service first, then the team. |
| `measures`, `kpis`, `rules`, `facts`, `deliverable_types`, `commitments`, `commitment_slots` → function | CASCADE | Go with the function. The preview counts them. |
| `routines.business_function_id` → function | SET NULL | **Bug if left:** an orphan routine keeps firing. The service deletes them first. |
| `pipelines.business_function_id` → function | SET NULL | The service deletes the pipeline and its documents (the plan, the answers). |
| `tasks.business_function_id` → function | SET NULL | Open tasks are cancelled. Closed tasks stay as history, with no function. |
| `agents.business_function_id` → function, `agents.team_id` → team | SET NULL | The agents are paused (this cancels their runs), then retired. History stays. |
| `connector_scope_teams.team_id` → team | CASCADE | **Bug if left:** a tool scoped only to this team reaches no agent. The service sets it back to the whole organization. |

Not held by a foreign key:

- Documents with `owner_kind = 'pipeline'` or `'agent'`. The pipeline documents go with the pipeline. The documents of
  the retired agents stay.
- Memory in the bank. Each document the function retained carries the tag `fn:<slug>`. Hindsight lists documents
  by tag (`listDocuments` with `tags` and `tags_match: "all_strict"`, paged with `limit` and `offset`). It deletes
  one document by id (`deleteDocument`), with every memory unit taken from it and their links. See decision 3.
- Mental models tagged `fn:<slug>`. `deleteMentalModel` exists, so they go.
- Pending setup requests and sign-in requests on the cancelled tasks. They close with the task.
- Pending connects and access requests for the function's tasks. They close with the task.

## 2. Decisions

1. **The delete is a real delete of the function and team rows.** Nothing else in the product archives a row, and
   an archive state would add a filter to every query. History lives on in closed tasks, retired agents and runs.
2. **Agents are retired, not deleted.** Runs, costs and comments name them. The retire path exists
   (`agents.retireWithin`) and moves reports to the manager.
3. **The person chooses whether the function's memory goes.** The dialog has a checkbox, "Also delete what this
   function learned", off by default. This follows the organization delete, where the bank goes only on an explicit
   yes (`deleteBank=true`).
   - **On:** after the commit, the server lists every document tagged `fn:<slug>` and deletes each one by id.
   - **Off:** the documents stay. A new function with the same slug would read them through `fn:<slug>`. So a
     deleted slug is kept in a new table, `retired_function_slugs`. `functionSlugsTaken` in `solutions.ts` reads
     it, so `freeSlug` skips it as it skips a taken slug.
   - **Not checked yet:** whether Hindsight also drops the observations it consolidated from the deleted memory
     units. Task 3b checks it against a real bank before the dialog promises it.
   - **Open question for the Boss:** should a person be able to say "start the new function from the old one's
     lessons"? This plan does not build it.
4. **The person confirms by typing the name.** The dialog shows the preview counts first.
5. **Only a person can delete.** An agent key gets 403. No agent tool is added.
6. **A team delete is all or nothing.** One transaction for the rows. Hindsight calls (mental models and, when
   chosen, documents) run after the commit. A failure there is logged, the preview of a second delete names the
   documents left, and it does not undo the delete.

## 3. File map

| File | Change |
| --- | --- |
| `packages/db/migrations/0041_retired_function_slugs.sql` (+ journal, snapshot, `schema.ts`, `tables.ts`) | New table `retired_function_slugs (company_id, slug, retired_at)`, primary key on both ids. |
| `packages/shared/src/api/removal.ts` (new), export from `index.ts` | `RemovalPreview` schema: counts of agents, open tasks, closed tasks, routines, measures, rules, documents, memory documents in the bank, and the tools whose scope falls back to the organization. `RemovalRequest`: `{ deleteMemory: boolean }`, default false. |
| `packages/hindsight-client/src/banks.ts`, `real.ts`, `fake.ts` | `listDocumentIds(bankId, tags)`, paged to the end, and `deleteDocument(bankId, documentId)`. |
| `apps/server/src/services/function-removal.ts` (new) | `preview(companyId, functionId)`, `removeFunctionWithin(tx, ...)`, `previewTeam`, `removeTeam`. |
| `apps/server/src/services/solutions.ts` | `functionSlugsTaken` adds the retired slugs. |
| `apps/server/src/routes/business-functions.ts` | `GET .../business-functions/{id}/removal` and `DELETE .../business-functions/{id}`. |
| `apps/server/src/routes/teams.ts` | `GET .../teams/{id}/removal` and `DELETE .../teams/{id}`. |
| `apps/server/src/app.ts` | Wire the service. |
| `apps/web/src/lib/api/removal.ts` (new) | `useFunctionRemoval`, `useDeleteFunction`, `useTeamRemoval`, `useDeleteTeam`. |
| `apps/web/src/components/removal/delete-dialog.tsx` (new) | One dialog for both: the counts, the name field, the button. |
| `apps/web/src/components/business-functions/business-function-page.tsx` | A "Delete this function" section at the foot. |
| `apps/web/src/components/teams/team-settings.tsx` | A "Delete this team" section at the foot. |
| `apps/web/src/messages/en.json` | The copy. Check it with `pnpm lint:words`. |

## 4. Tasks

### Task 1: The retired slug table

**Files:** the migration files in the file map, `packages/db/src/migrate.test.ts`.

- [ ] Write a failing test in `migrate.test.ts`: the table exists with the columns
  `company_id, retired_at, slug`, and a company delete removes its rows.
- [ ] Add the table to `schema.ts` with `companyId` → `companies.id` ON DELETE CASCADE. Add it to `tables.ts`.
- [ ] Generate the migration with `pnpm db:generate`. Read the SQL.
- [ ] Run `cd packages/db && pnpm test src/migrate.test.ts`. Expect PASS, including the no-drift test.
- [ ] Commit: `feat(db): a deleted function's slug is kept`.

### Task 2: The preview schema

**Files:** `packages/shared/src/api/removal.ts`, `packages/shared/src/index.ts`.

- [ ] Write `RemovalPreview`: `{ name, agents: number, openTasks: number, closedTasks: number, routines: number,
  measures: number, rules: number, documents: number, memoryDocuments: number, toolsToOrganization: string[] }`.
  Write `RemovalRequest`: `{ deleteMemory: boolean }`, default false.
- [ ] Add a parse test in `packages/shared/src/api/removal.test.ts`.
- [ ] Run `cd packages/shared && pnpm test`. Commit.

### Task 3: Delete one function (server)

**Files:** `function-removal.ts` and its test `function-removal.test.ts`.

Set up each test with `ctx.services.solutions.instantiate(companyId, "publish-long-form-content", …)`, as
`connect-tasks.test.ts` does. That gives a function with a lead, routines, a pipeline, measures, rules and open
setup tasks.

- [ ] Write failing tests, one per row of section 1:
  - the function row, its measures, rules, kpis, facts and deliverable types are gone;
  - its routines are gone, and the routine scheduler fires none of them after the delete;
  - its pipeline and the pipeline documents are gone;
  - its open tasks are `cancelled`, their pending requests are closed, and its closed tasks keep their rows with
    `business_function_id` null;
  - its agents are `retired`, and a run that was `running` is cancelled;
  - its slug is in `retired_function_slugs`;
  - a second delete answers 404.
- [ ] Write `removeFunctionWithin(tx, companyId, functionId, by)` in this order:
  1. Lock the company (`lockCompany`), as the agent service does.
  2. Pause each agent of the function with `pauseWithin`, then `retireWithin`. After the commit, call
     `runs.cancelActiveForAgent` for each one, as `agents.pause` does. A run cannot be cancelled inside the
     transaction.
  3. Cancel each open task through the task service's status change, so requests and blockers close the
     usual way. Do not write task rows directly.
  4. Delete the routines of the function.
  5. Delete the pipeline documents with `deleteDocumentsByOwner(tx, companyId, "pipeline", id)`, then the pipeline.
  6. Insert the slug into `retired_function_slugs`.
  7. Delete the function row. The cascades remove the rest.
- [ ] Write `preview(companyId, functionId)`: the same reads, no writes.
- [ ] After the commit, delete the mental models tagged `fn:<slug>` (`listMentalModels`, then
  `deleteMentalModel`). Log a failure. Do not throw.
- [ ] Run `cd apps/server && pnpm test src/services/function-removal.test.ts`. Expect PASS. Commit.

### Task 3b: Delete the function's memory documents

**Files:** `packages/hindsight-client/src/banks.ts`, `real.ts`, `fake.ts`, their tests, `function-removal.ts`,
`function-removal.test.ts`.

- [ ] Failing client tests: `listDocumentIds(bankId, ["fn:x"])` pages with `limit` and `offset` until a page is
  short, and returns every id. `deleteDocument(bankId, id)` calls the SDK's `deleteDocument`. A 404 on delete counts
  as done, so a second delete is safe. Give the fake the same behaviour.
- [ ] Add both methods to `HindsightBanks`, the real client and the fake.
- [ ] Failing service tests, on the fake: with `deleteMemory: true`, every document tagged `fn:<slug>` is gone and a
  document tagged with another function stays. With `deleteMemory: false`, all stay, and the slug is in
  `retired_function_slugs`. The preview's `memoryDocuments` is the count from `countDocuments`.
- [ ] Run the delete after the commit, with the mental models. Delete one document at a time, and log each failure
  by id.
- [ ] Against a real bank on a local organization: retain two documents with `fn:test`, let consolidation run, delete
  them, and read the observations. Write in the plan what you saw. If observations stay, say so in the dialog copy.
- [ ] Run the tests. Commit.

### Task 4: A new function does not take a deleted slug

**Files:** `apps/server/src/services/solutions.ts`, `solutions.test.ts`.

- [ ] Failing test: delete the function `publish-long-form-content`, pick the same entry again, and expect the
  new slug to be `publish-long-form-content-2`. Expect a memory read of the new function to carry the tag
  `fn:publish-long-form-content-2`.
- [ ] Make `functionSlugsTaken` add the rows of `retired_function_slugs` to the set it returns.
- [ ] Run the test. Commit.

### Task 5: Delete a team (server)

**Files:** `function-removal.ts`, `function-removal.test.ts`.

- [ ] Failing tests:
  - a team with two functions loses both, as Task 3 describes, and the team row goes;
  - the team lead and any agent with `team_id` of this team and no function are retired;
  - a tool scoped to this team only goes back to the organization scope, and the preview names it in
    `toolsToOrganization`;
  - a tool scoped to this team and another team keeps the other team;
  - one failing step leaves every row in place (force a throw in a step and check the counts).
- [ ] Write `removeTeam(companyId, teamId, by)` in one transaction: each function through
  `removeFunctionWithin`, then the agents, then the scopes, then the team row.
- [ ] Write `previewTeam`: the sum of the function previews, plus the team agents and the tools.
- [ ] Run the tests. Commit.

### Task 6: The routes

**Files:** `routes/business-functions.ts`, `routes/teams.ts`, their tests, `app.ts`.

- [ ] Failing route tests: each preview answers 200 with the counts, each delete answers 204, an agent key
  answers 403, and an unknown id answers 404.
- [ ] Add the four routes with `createRoute`, as the other routes in the same files do.
- [ ] Run both route test files. Commit.

### Task 7: The dialog (web)

**Files:** `lib/api/removal.ts`, `components/removal/delete-dialog.tsx`, its test, `en.json`.

- [ ] Failing tests: the dialog lists each non-zero count in a sentence; the button is off until the typed name
  matches; it calls DELETE once; on success it goes to the next page and refreshes the team and task lists; a
  failed DELETE shows the error and keeps the dialog open; "Also delete what this function learned" is off by
  default, shows the count of memory documents, and sends `deleteMemory: true` when ticked.
- [ ] Build the dialog with `Dialog`, `DialogContent`, `DialogFooter` and `Input` from `@hindsight-os/ui`, as
  `direct-connect-dialog.tsx` does, in our colours. Name the button
  "Delete <name>". Say plainly what stays: closed tasks, run history and what the team learned.
- [ ] Run `cd apps/web && pnpm test src/components/removal`. Commit.

### Task 8: Put the dialog on the screens

**Files:** `business-function-page.tsx`, `team-settings.tsx`, their tests.

- [ ] Failing tests: each page has a "Delete" section at its foot that opens the dialog. After a function
  delete, the page goes to its team. After a team delete, the page goes to Home, and the sidebar no longer lists
  the team.
- [ ] Add the sections. Run the tests. Commit.

### Task 9: Check it end to end

- [ ] Run `pnpm typecheck` from the root and read the exit code. Run `pnpm lint:words`.
- [ ] Run the server and web suites in full.
- [ ] In Chrome, on a new local organization: pick two entries into one team, start them, then delete one
  function. Check the sidebar, the Waiting on you list and the routines page. Then delete the team. Check that
  no routine fires and no run starts for 5 minutes. Do not use an existing organization.

## 5. What this plan does not do

- No undo. A delete is final. The preview and the typed name are the guard.
- No "start the new function from the old lessons". It is the open question in decision 3.
- No delete of memory that a retired agent retained without the `fn:` tag. Only `fn:<slug>` documents go.
- No delete of a single agent. The retire path already exists for that.
