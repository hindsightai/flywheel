# Work products and tasks: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Split the work product from the task, as the spec `docs/superpowers/specs/2026-11-03-work-products-and-tasks.md` says.

**Architecture:** A new `work_products` table carries the stage. Each deliverable type points at its own
pipeline. Tasks point at 0 or 1 work product and keep only their status. A new service
`apps/server/src/services/work-products.ts` owns creating, moving, sending back and sending out. The task
service calls it when a task is done.

**Tech stack:** Drizzle and Postgres (`packages/db`), Hono and Vitest (`apps/server`), Zod (`packages/shared`),
Next.js, React Query and Jest (`apps/web`), the agent tools (`packages/agent-mcp`), skills
(`packages/skills-catalog`).

**Rules for every task**
- Read `CLAUDE.md` at the repository root first. Write in its style: short sentences, no em dashes, no banned words.
- Run `pnpm typecheck` from the root and read the exit code. Never pipe it into `head`.
- Run the tests of every package you touched.
- Commit with `git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit`. Add no
  co-author trailer of any kind.
- The local database may be reset with `pnpm db:reset && pnpm db:migrate`. Do not restart the dev server.
- Code comments match the density and voice of the file around them.

---

### Task 1: Schema

**Files:** `packages/db/src/schema.ts`, `packages/db/src/tables.ts`, a new migration `packages/db/migrations/0043_work_products.sql` with its snapshot (use `pnpm db:generate`), `packages/db/src/ids.ts` if ids are typed there, the portability map test.

- [ ] `work_products`: id, company_id, business_function_id (cascade), type_id (deliverable_types, cascade),
  title, fields jsonb default `{}`, stage_id (pipeline_stages, set null), entered_stage_at, sent_out_at,
  closed_at, source text not null (`agent` | `person` | `routine` | `external`), external_ref, created_by_kind,
  created_by_id, created_by_task_id (tasks, set null), created_at, updated_at. Indexes: (company_id,
  business_function_id, stage_id), (company_id, type_id, sent_out_at desc).
- [ ] `work_product_activity`: id, company_id, work_product_id (cascade), kind text (`created`, `moved`,
  `sent_back`, `sent_out`, `closed`, `fields_changed`), from_stage_id, to_stage_id, actor_kind, actor_id,
  task_id (set null), note text, created_at. Index (work_product_id, created_at).
- [ ] `tasks.work_product_id` (set null), index (company_id, work_product_id).
- [ ] `deliverable_types.pipeline_id` (pipelines, set null).
- [ ] `artifacts.work_product_id` and `facts.work_product_id` (set null).
- [ ] Do not drop the old task columns yet. Task 9 drops them.
- [ ] Add both tables to `EXPECTED_TABLES` and classify them in the portability map (exported).
- [ ] Tests: `pnpm --filter @hindsight-os/db test`. Commit.

### Task 2: Install gives each type its stages

**Files:** `apps/server/src/services/solutions.ts`, its tests.

- [ ] The lifecycle type is `produces[0]` if present, else `tracks`. Install sets that type's `pipeline_id` to
  the pipeline it already builds from `steps`. `business_functions.pipeline_id` keeps pointing at the same
  pipeline.
- [ ] A type added later (`declare_deliverable_type`) has no pipeline. Leave that alone.
- [ ] Test: installing `automate-seo-strategy` gives the `article` type a pipeline with 5 stages, and installing
  `answer-support-tickets` gives the tracked type the pipeline. Commit.

### Task 3: The work products service

**Files:** create `apps/server/src/services/work-products.ts` and `apps/server/src/repos/work-products.ts`,
tests in `apps/server/src/services/work-products.test.ts` (follow the harness other service tests use).

- [ ] `createWithin(tx, {companyId, functionId, typeId, title, fields, source, externalRef, by, createdByTaskId})`:
  validates fields against the type (reuse the field check `workOf` uses in `services/tasks.ts`), puts the
  work product in the first stage, records `created`, and opens the first stage's task (rule 3).
- [ ] `moveWithin(tx, {workProductId, toStageId | toStageKey, by, note, taskId})`: forward needs an edge,
  backward does not (rule 5). Records `moved` or `sent_back`. Opens the new stage's task. On a terminal stage
  it sets `sent_out_at` or `closed_at` and records `sent_out` or `closed`, and reaches the `first_published`
  milestone for a PRODUCES type (see `services/milestones.ts`).
- [ ] `afterTaskDoneWithin(tx, task, by)`: rule 4.
- [ ] `wouldSendOut(tx, task)`: true when the task's done would move a PRODUCES work product into its terminal
  stage. Task 4 uses it for the hold.
- [ ] Opening a stage task uses the task service's create path so wakes, activity and identifiers work as for
  any task. Assign it to the stage owner. Skip it when an open task for that stage already exists.
- [ ] Tests for each rule in the spec, sections 2.3 to 2.7. Commit.

### Task 4: Tasks stop carrying the stage

**Files:** `apps/server/src/services/tasks.ts`, `services/rule-holds.ts`, `services/interactions.ts`,
`services/approval-effects.ts`, `repos/function-of-task.ts`, `packages/shared/src/api/tasks.ts`,
`routes/tasks.ts`, and their tests.

- [ ] A task can be created with `workProductId`. Validate company and function. A task created with
  `deliverableTypeId` is refused with a message that names `create_work_product`.
- [ ] Done on a task with a work product calls `afterTaskDoneWithin`.
- [ ] The `send_out_deliverable` hold uses `wouldSendOut`. The approval effect `send_out` marks the task done,
  which moves the work product. A change request calls `moveWithin` back to the stage of the reworker.
- [ ] Remove `POST /tasks/{id}/move`, `move`, `isStepChild`, `childEntersReview`, `childSentBack`,
  `assertChildDecision`, `assertFinishingStage`, `reopenToDraftingWithin`, `assertStageHolds` and the stage
  owner assignment on create. Keep `sendBackWithin` only if rule 5 reuses it.
- [ ] Delete or rewrite the tests of removed behavior. Rewrite them against work products where the behavior
  still exists. Commit.

### Task 5: Work product routes and API

**Files:** `packages/shared/src/api/work-products.ts` (new) and its export, `apps/server/src/routes/work-products.ts`
(new), registration in the app, `auth/capability-table.ts`, route tests.

- [ ] `GET /api/v1/companies/{id}/work-products?teamId&functionId&typeId&open&sentOut&limit`: each item has
  the work product, its type (key, label, isDeliverable), stage (id, key, name, position, isTerminal), task
  counts (done, total, open), the open task being worked now (agent, title, since), flags (waitingOnYou,
  blocked), and its newest facts.
- [ ] `GET .../work-products/{id}`: the item plus the type's stages, all tasks with status, assignee and the
  stage each served (the stage the work product was in when the task was created; store it as
  `work_product_activity` or derive from `created_at` against the activity), the activity, artifacts and facts.
- [ ] `POST .../work-products` (person), `PATCH .../work-products/{id}` (title, fields), `POST
  .../work-products/{id}/move` (person or agent through the agent API).
- [ ] Every task read (`GET /tasks`, `GET /tasks/{id}`) carries `workProduct: {id, title, typeLabel, stageName}`
  or null. Commit.

### Task 6: Agents use work products

**Files:** `apps/server/src/services/agent-api.ts`, `routes/agent-me.ts`, `runtime/prompt.ts`,
`packages/agent-mcp/src/catalog.ts`, skills in `packages/skills-catalog` (`working-a-deliverable`,
`delegation-and-handoffs`, `review-protocol`, `writing-a-plan`, the YouTube playbook), and the catalog entries'
charters or step descriptions that tell an agent to move a task.

- [ ] Tools: `create_work_product`, `move_work_product`, `list_work_products`, `get_work_product`. `create_task`
  takes `workProductId`. `get_task_context` returns the work product, its stage and the stage list.
  `hand_over` and `record_reading` take the work product from the task when the agent omits it.
- [ ] Remove `move_task` and the `deliverableTypeId` and `forStage` inputs.
- [ ] The prompt names the work product and its stage for a task that has one.
- [ ] Skills teach the method: a work product moves through its type's stages; a task is one step; a done task
  moves the work product when it was the last open one. No example output, no domain names (see `CLAUDE.md`).
  Bump each changed skill's version.
- [ ] Tests for the tools and the agent routes. Commit.

### Task 7: Facts, artifacts, Published, removal and export

**Files:** `repos/facts.ts`, `services/facts.ts`, `services/artifacts.ts`, `services/memory.ts`,
`services/progress.ts`, `services/search.ts`, `services/function-removal.ts`, `services/portability.ts`,
`services/supervision.ts`, `services/pipelines.ts` (counts per stage now count open work products), and tests.

- [ ] Counts that meant "done task of a PRODUCES type" now mean "work product with `sent_out_at`".
- [ ] `medianDaysToDone` is created to `sent_out_at`. `percentApprovedWithNoChange` counts sent-out work products
  with no `sent_back` activity.
- [ ] Artifacts and facts store `work_product_id`.
- [ ] Function removal deletes the function's work products. Export and import carry both new tables. Commit.

### Task 8: Web

**Files:** `apps/web/src/lib/api/work-products.ts` (new), `components/teams/work-board-page.tsx` (new),
`components/teams/task-board-page.tsx` and `board-lanes.ts`, `components/work-products/work-product-page.tsx`
(new) and its route `app/[locale]/c/[slug]/work/[id]/page.tsx`, `components/tasks/task-page.tsx` (Part of),
`components/teams/waiting-page.tsx`, `components/teams/team-dashboard.tsx`, `components/teams/published-work-page.tsx`,
`lib/team-work.ts`, `components/nav-items.ts`, `components/shell/team-rail.tsx`, `messages/en.json`, Jest tests.

- [ ] Build the screens in the spec, section 4, from the mock. Use the existing components and tokens.
- [ ] The Task Board lanes become six columns: To do, In progress, In review, Waiting on you, Blocked, Done
  today. "Waiting on you" is an `in_review` task with an open request to a person. "In review" is any other
  `in_review` task. Board, List and By agent views. Drag between columns sets the status. A drag into
  "Waiting on you" is not allowed; only a request puts a task there.
- [ ] Task 5's task reads carry `waitsOnPerson: boolean` so the web does not work it out.
- [ ] Run `pnpm lint:words`. Commit.

### Task 9: Drop the old columns

**Files:** schema, a migration `0044_tasks_lose_stage.sql`, every remaining reader.

- [ ] Drop `tasks.stage_id`, `tasks.entered_stage_at`, `tasks.deliverable_type_id` and their index.
- [ ] `pnpm typecheck` exits 0. All tests pass. Commit.

### Task 10: Walk it

- [ ] `pnpm db:reset && pnpm db:migrate`. Make a new organization in the browser. Install SEO content.
- [ ] Act as the person until nothing waits on the person. Check each screen against the mock. Fix what is
  wrong. Report what was not checked.
