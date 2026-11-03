# Delete a business function, and delete a team

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A person can delete one business function from a team, and can delete a whole team. Nothing of the
deleted work keeps running, and the person sees what goes before they confirm.

**Architecture:** One server service, `function-removal.ts`, owns the order of the delete: stop the work, delete
the function's memory in the bank, then delete the rows. A team delete does this for each function, then removes
the team. Each delete has a preview route (a dry run that counts what goes) and a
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
  one document by id (`deleteDocument`), with every memory unit taken from it and their links. All of them go. See
  decision 3.
- Mental models tagged `fn:<slug>`. `deleteMentalModel` exists, so they go.
- Pending setup requests and sign-in requests on the cancelled tasks. They close with the task.
- Pending connects and access requests for the function's tasks. They close with the task.

## 2. Decisions

1. **The delete is a real delete of the function and team rows.** Nothing else in the product archives a row, and
   an archive state would add a filter to every query. History lives on in closed tasks, retired agents and runs.
2. **Agents are retired, not deleted.** Runs, costs and comments name them. The retire path exists
   (`agents.retireWithin`) and moves reports to the manager.
3. **The function's memory always goes.** Nothing reads memory of a function that no longer exists, so nothing is
   kept. The server lists every document tagged `fn:<slug>` and deletes each one by id. It deletes the mental models
   tagged `fn:<slug>` too.
   - **Order:** stop the work first, then delete the memory, then the rows. This follows the organization delete,
     which deletes the bank before the row: a Hindsight failure leaves the function in place, stopped, and the
     person can delete again. A second delete finds only the documents left, so it is safe to repeat.
   - **Checked on 2026-11-02:** Hindsight drops the observations it consolidated from the deleted memory units.
     On the local Hindsight, a throwaway bank got two documents tagged `fn:test`. Retain made 4 world facts.
     Consolidation made 4 observations, tagged `fn:test`, with no document id. Two `deleteDocument` calls each
     deleted 2 memory units. After them, the bank held 0 memory units, 0 observations and 0 documents. It still
     held 0 after 20 more seconds. A third delete of the same id answered 404. The dialog can say "what it
     learned goes".
4. **The person confirms by typing the name.** The dialog shows the preview counts first.
5. **Only a person can delete.** An agent key gets 403. No agent tool is added.
6. **A team delete stops every function, deletes each function's memory, then deletes all rows in one
   transaction.** A Hindsight failure stops the delete before any row goes. The team stays, with its work stopped,
   and the person sees the error and can delete again.

## 3. File map

| File | Change |
| --- | --- |
| `packages/shared/src/api/removal.ts` (new), export from `index.ts` | `RemovalPreview` schema: counts of agents, open tasks, closed tasks, routines, measures, rules, documents, memory documents in the bank, and the tools whose scope falls back to the organization. |
| `packages/hindsight-client/src/banks.ts`, `real.ts`, `fake.ts` | `listDocumentIds(bankId, tags)`, paged to the end, and `deleteDocument(bankId, documentId)`. |
| `apps/server/src/services/function-removal.ts` (new) | `preview`, `stopFunction`, `forgetFunction`, `removeFunctionWithin`, `previewTeam`, `removeTeam`. |
| `apps/server/src/routes/business-functions.ts` | `GET .../business-functions/{id}/removal` and `DELETE .../business-functions/{id}`. |
| `apps/server/src/routes/teams.ts` | `GET .../teams/{id}/removal` and `DELETE .../teams/{id}`. |
| `apps/server/src/app.ts` | Wire the service. |
| `apps/web/src/lib/api/removal.ts` (new) | `useFunctionRemoval`, `useDeleteFunction`, `useTeamRemoval`, `useDeleteTeam`. |
| `apps/web/src/components/removal/delete-dialog.tsx` (new) | One dialog for both: the counts, the name field, the button. |
| `apps/web/src/components/business-functions/business-function-page.tsx` | A "Delete this function" section at the foot. |
| `apps/web/src/components/teams/team-settings.tsx` | A "Delete this team" section at the foot. |
| `apps/web/src/messages/en.json` | The copy. Check it with `pnpm lint:words`. |

## 4. Tasks

### Task 1: The preview schema

**Files:** `packages/shared/src/api/removal.ts`, `packages/shared/src/index.ts`.

- [ ] Write `RemovalPreview`: `{ name, agents: number, openTasks: number, closedTasks: number, routines: number,
  measures: number, rules: number, documents: number, memoryDocuments: number, toolsToOrganization: string[] }`.
- [ ] Add a parse test in `packages/shared/src/api/removal.test.ts`.
- [ ] Run `cd packages/shared && pnpm test`. Commit.

### Task 2: The bank calls, and the check against a real bank

**Files:** `packages/hindsight-client/src/banks.ts`, `real.ts`, `fake.ts`, their tests.

Task 3 calls these methods.

- [ ] Failing client tests: `listDocumentIds(bankId, ["fn:x"])` pages with `limit` and `offset` until a page is
  short, and returns every id. `deleteDocument(bankId, id)` calls the SDK's `deleteDocument`. A 404 on delete counts
  as done, so a second delete is safe. Give the fake the same behaviour.
- [ ] Add both methods to `HindsightBanks`, the real client and the fake.
- [ ] Against a real bank on a local organization: retain two documents with `fn:test`, let consolidation run, delete
  them, and read the observations. Write in the plan what you saw. If observations stay, say so in the dialog copy.
- [ ] Run the tests. Commit.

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
  - every bank document and mental model tagged `fn:<slug>` is gone, and a document tagged with another function
    stays;
  - when the bank fails, no row is deleted, the agents stay paused, the routines stay off, and a second delete
    finishes the job;
  - a delete of a function that is already gone answers 404.
- [ ] Write the delete in three steps:
  1. `stopFunction`, in one transaction: lock the company (`lockCompany`). Pause each agent of the function with
     `pauseWithin`. Turn off each routine of the function (`enabled = false`). After the commit, call
     `runs.cancelActiveForAgent` for each agent, as `agents.pause` does. Now no run can write new memory.
  2. `forgetFunction`: list the bank documents tagged `fn:<slug>` and delete each one by id. List the mental models
     tagged `fn:<slug>` and delete each one. A failure throws, and the delete stops here.
  3. `removeFunctionWithin(tx, …)`, in one transaction: retire each agent (`retireWithin`). Cancel each open task
     through the task service's status change, so requests and blockers close the usual way. Do not write task
     rows directly. Delete the routines. Delete the pipeline documents with
     `deleteDocumentsByOwner(tx, companyId, "pipeline", id)`, then the pipeline. Delete the function row. The
     cascades remove the rest.
- [ ] Write `preview(companyId, functionId)`: the same reads, no writes. `memoryDocuments` comes from
  `countDocuments(bankId, ["fn:<slug>"])`.
- [ ] Run `cd apps/server && pnpm test src/services/function-removal.test.ts`. Expect PASS. Commit.

### Task 4: Delete a team (server)

**Files:** `function-removal.ts`, `function-removal.test.ts`.

- [ ] Failing tests:
  - a team with two functions loses both, as Task 3 describes, and the team row goes;
  - the team lead and any agent with `team_id` of this team and no function are retired;
  - a tool scoped to this team only goes back to the organization scope, and the preview names it in
    `toolsToOrganization`;
  - a tool scoped to this team and another team keeps the other team;
  - one failing step in the transaction leaves every row in place (force a throw and check the counts);
  - a bank failure on the second function leaves every row of the team in place, with all its work stopped.
- [ ] Write `removeTeam(companyId, teamId, by)`: stop every function and the team agents, forget every function,
  then one transaction: each function through `removeFunctionWithin`, then the team agents, then the scopes, then
  the team row.
- [ ] Write `previewTeam`: the sum of the function previews, plus the team agents and the tools.
- [ ] Run the tests. Commit.

### Task 5: The routes

**Files:** `routes/business-functions.ts`, `routes/teams.ts`, their tests, `app.ts`.

- [ ] Failing route tests: each preview answers 200 with the counts, each delete answers 204, an agent key
  answers 403, and an unknown id answers 404.
- [ ] Add the four routes with `createRoute`, as the other routes in the same files do.
- [ ] Run both route test files. Commit.

### Task 6: The dialog (web)

**Files:** `lib/api/removal.ts`, `components/removal/delete-dialog.tsx`, its test, `en.json`.

- [ ] Failing tests: the dialog lists each non-zero count in a sentence; the button is off until the typed name
  matches; it calls DELETE once; on success it goes to the next page and refreshes the team and task lists; a
  failed DELETE shows the error and keeps the dialog open; the dialog says how many memory documents go.
- [ ] Build the dialog with `Dialog`, `DialogContent`, `DialogFooter` and `Input` from `@hindsight-os/ui`, as
  `direct-connect-dialog.tsx` does, in our colours. Name the button
  "Delete <name>". Say plainly what goes, including what the function learned, and what stays: closed tasks and run history.
- [ ] Run `cd apps/web && pnpm test src/components/removal`. Commit.

### Task 7: Put the dialog on the screens

**Files:** `business-function-page.tsx`, `team-settings.tsx`, their tests.

- [ ] Failing tests: each page has a "Delete" section at its foot that opens the dialog. After a function
  delete, the page goes to its team. After a team delete, the page goes to Home, and the sidebar no longer lists
  the team.
- [ ] Add the sections. Run the tests. Commit.

### Task 8: Check it end to end

- [ ] Run `pnpm typecheck` from the root and read the exit code. Run `pnpm lint:words`.
- [ ] Run the server and web suites in full.
- [ ] In Chrome, on a new local organization: pick two entries into one team, start them, then delete one
  function. Check the sidebar, the Waiting on you list and the routines page. Then delete the team. Check that
  no routine fires and no run starts for 5 minutes. Do not use an existing organization.

## 5. What this plan does not do

- No undo. A delete is final. The preview and the typed name are the guard.
- No delete of memory that an agent retained without the `fn:` tag. Only `fn:<slug>` documents go. Task 2 should
  list any such documents it finds on a real bank, so the gap is known.
- No delete of a single agent. The retire path already exists for that.
