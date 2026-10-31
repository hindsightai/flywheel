# Routines that run, and work you can trace: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every routine fires on its clock. A person can see, for any task, who asked for it, on whose authority, in what order, and what each run did. Paperclip already shows all of this.

**Architecture:** Nine parts.

- Part 1 fixes the routine clock. It is a defect: five schedules in "My organization" have not fired for 25 hours.
- Parts 2 to 7 surface data Hotsauce already stores: `tasks.createdByRunId`, `agent_action_audit.runId` and `taskId`, and the `set_dependencies` tool.
- Part 8 gives routines a delivery policy.
- Part 9 carries over the two open items of the archived plan, and runs both products again.

Each task names the recommendation it closes. The numbers refer to section 5 of the comparison.

**Tech Stack:** TypeScript. Hono and Drizzle on the server (`apps/server`). Next.js, next-intl and TanStack Query on the web (`apps/web`). Zod in `packages/shared`. Agent tools in `packages/agent-mcp`. Vitest on the server and packages, Jest on the web.

---

## Read before any task

- `docs/superpowers/specs/2026-10-31-delegation-audit-routines-hotsauce-vs-paperclip.md`: the comparison this plan acts on. Section 5 lists recommendations 1 to 9.
- `docs/superpowers/archive/plans/2026-10-31-the-team-publishes-and-the-screens-tell-the-truth.md`: the plan before this one. Its open items are Part 9 here.
- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md` section 6.

## Rules for every task

- Write the failing test first. Run it. Watch it fail. Then write the code.
- `pnpm typecheck` prints nothing on failure. Read the exit code. Never pipe it into `head`.
- Server tests share one test database. Never run two server Vitest processes at once. Never run two implementers at once: one agent's commit takes the other's staged files.
- Stage only your own files. No `Co-Authored-By` trailer.
- Every string a person reads lives in `apps/web/src/messages/en.json`. Run `pnpm lint:words` before every commit.
- Sentences under twenty words. No em dashes. No banned words.

## File map

| File | Responsibility |
| --- | --- |
| `apps/server/src/services/routines.ts`, `apps/server/src/plugins/service.ts` | The sweep's claim, for routines and for plugin jobs. A late trigger. A delivery policy. |
| `apps/server/src/services/routine-schedule.ts` | The next fires, for the preview. |
| `packages/db/migrations/00NN_*.sql` | Repair stuck triggers. Delivery policy columns. Task origin view, if needed. |
| `apps/server/src/services/tasks.ts`, `apps/server/src/repos/tasks.ts` | A task's origin and chain. |
| `packages/agent-mcp/src/catalog.ts` | `create_task` takes `blockedByTaskIds`. |
| `apps/web/src/components/tasks/*` | The origin line, the creating run, order, parent progress. |
| `apps/server/src/auth/agent-audit.ts` (writes), `apps/server/src/services/audit.ts` (reads, tested in `apps/server/src/routes/activity-audit.test.ts`), `apps/web/src/components/audit/*`, `apps/web/src/components/activity/*` | Audit rows as sentences. The timeline by agent. |
| `apps/web/src/components/agents/*` | "Can assign tasks". |
| `apps/web/src/components/runs/*` | Tasks touched, on behalf of. |
| `apps/web/src/components/routines/*`, `components/nav-items.ts` | Delivery policy, preview, rail entry, copy. |

---

# Part 1: The routine clock (recommendation 1)

## What is wrong

The "Daily start" routine in "My organization" has the schedule `15 8 * * *` in America/Chicago. On 2026-10-31 at 03:40 UTC:
- Its trigger's `next_due_at` was `2026-10-30 03:02:16.49373+00`, and `last_fired_at` was null.
- Four other triggers of that organization had the same value.
- The screen showed "Next run Oct 29, 2026, 9:02 PM, Scheduled", a time in the past.

The likely cause is in `sweep` (`apps/server/src/services/routines.ts:619-645`). Task 1.1 proves it with a test before the fix:
1. It selects the due triggers. Drizzle reads `next_due_at` into a JavaScript `Date`, which keeps milliseconds only: `.493`.
2. It claims a trigger with `where id = … and next_due_at = <that Date>`.
3. The stored value has microseconds, `.49373`, so the claim matches no row. The loop `continue`s.
4. It does the same on every tick. The trigger never fires and never moves.

Two more faults sit in the same loop:
- A trigger with a due time and no schedule (`if (!schedule) continue`) is never moved either. It holds one of the 200 slots for ever.
- `fire` can throw outside its try block: `loadRow` not found, the business-function select, and the `record` insert. The claim has already moved the trigger, and the throw stops the loop, so every trigger after it waits a tick.
- `catchUpRoutines` (`apps/server/src/services/pipelines.ts:562-580`) wrote a due time near 03:02 on 2026-10-30. Every writer in the code sends a millisecond `Date`, so nothing found yet explains the microseconds.
- `apps/server/src/plugins/service.ts:783` claims plugin job schedules with the same equality.

"Fired" in this part means a run with outcome `materialised`, not only `last_fired_at` set. A skipped run also sets `last_fired_at`.

### Task 1.1: A trigger due with sub-millisecond precision still fires

**Files:** `apps/server/src/services/routines.ts:619-645`, `apps/server/src/plugins/service.ts:783`, tests `apps/server/src/routes/routines.test.ts` and the plugin job test (find it with `grep -rln "pluginsService.sweep\|sweep(" apps/server/src | grep test`)

- [ ] **Step 1: Failing test.** Create a routine with a daily schedule. Set its trigger's due time with raw SQL to a value that has microseconds, five minutes in the past (`update … set next_due_at = now() - interval '5 minutes' + interval '0.000437 seconds'`). Call `sweep(now)`. Expect one run with outcome `materialised` and its task. Expect `next_due_at` to be the next 08:15 in Chicago after now.
- [ ] **Step 1b: Control test.** The same with a due time of millisecond precision. It must pass before the fix. If it fails too, the cause is not precision: stop and report.
- [ ] **Step 2: Run. Expected: the microsecond test FAILS (no run), the control PASSES.**
- [ ] **Step 3: Fix the claim.** Claim with `where id = $id and enabled and next_due_at <= $at`, and set `next_due_at = $next` with `$next > $at`. A second sweep that overlaps then sees a future due time and selects nothing. The claim no longer compares a time for equality.
- [ ] **Step 4: Second failing test.** A due trigger with a null schedule is moved off the due list: its `next_due_at` becomes null and it logs once. Then 200 such triggers no longer hold the window. Implement.
- [ ] **Step 4b: Third failing test.** Two due triggers. The first one's routine row is deleted after the select, so `fire` throws. The second still fires in the same sweep. Implement: catch and log per trigger.
- [ ] **Step 4c: The plugin job claim.** The same microsecond test against `plugins/service.ts:783`, and the same fix.
- [ ] **Step 5: Find the writer.** Read every write to `routineTriggers.nextDueAt` (`routines.ts:248,522,527,636`, `pipelines.ts:578`) and what the driver sends for a `Date`. Write the result in the commit message body: which code wrote `.49373`, or "not found; the claim no longer depends on it".
- [ ] **Step 6: Run the routine, plugin and pipeline tests, typecheck, commit** `fix(server): the routine and plugin clocks claim a due trigger without comparing times for equality`.

### Task 1.2: Repair the triggers that are stuck now

**Files:** a custom migration (`cd packages/db && npx drizzle-kit generate --custom --name repair_stuck_triggers`), test `packages/db` migrate test if it covers data

- [ ] **Step 1:** The migration moves every enabled schedule trigger with `next_due_at < now() - interval '1 hour'` and a null `last_fired_at` to `now()`, joined to `routines` so a routine with `enabled = false` is left alone. The next sweep fires it once and advances it.
- [ ] **Step 2:** Apply with `pnpm db:migrate`. Within one minute, check that the five My organization triggers have a future `next_due_at` and a `routine_runs` row with outcome `materialised` (or `skipped` with a reason you can read, for example a task still open). Query: `select r.name, t.next_due_at, t.last_fired_at from hindsight_os.routine_triggers t join hindsight_os.routines r on r.id = t.routine_id join hindsight_os.companies c on c.id = r.company_id where c.slug = 'my-organization'`.
- [ ] **Step 3: Commit** `fix(db): stuck routine triggers fire once and move on`.

### Task 1.3: A late routine says it is late

The screen showed a time in the past as "Scheduled". The list showed "Next · 1d" with no time of day.

**Files:** `apps/server/src/services/routines.ts:150-180` (the routine's `nextRunAt`), `apps/web/src/components/routines/*` (list row and overview), `en.json`, tests beside each

- [ ] **Step 1: Failing tests.**
  - A routine whose earliest trigger is due more than 5 minutes ago answers `late: true` with `lateSince`.
  - The overview shows "Late since {time}. The clock did not fire it." in the warning color, with "Run now".
  - The list row shows the next run as a day and a time in the routine's time zone ("Fri 08:15 CT"), or "Late".
- [ ] **Step 2–4: Implement, run, commit** `fix: a routine that missed its time says so, with the time in its own zone`.

### Task 1.4: A stuck clock is somebody's problem

**Files:** `apps/server/src/services/routines.ts` (sweep), the attention feed (`apps/server/src/services/attention.ts`), tests

- [ ] **Step 1: Failing test.** A trigger due more than 15 minutes that the sweep could not fire adds one attention item: "{routine} did not fire at {time}." It clears when the trigger fires, whatever the outcome.
- [ ] **Step 2–4: Implement, run, commit** `feat: a routine the clock could not fire reaches the person`.

---

# Part 2: Where a task came from (recommendation 2)

A task stores `createdByKind`, `createdById`, `createdByRunId` and `routineRunId` (`packages/db/src/schema.ts:500-531`). None of it reaches the task page except "Producer created this task" in the thread.

### Task 2.1: The task answers its origin and its chain

**Files:** `packages/shared/src/api/tasks.ts` (a `TaskOrigin` on the task detail), `apps/server/src/services/tasks.ts` (`getByIdentifier` and the detail builder), test `apps/server/src/routes/tasks.test.ts`

- [ ] **Step 1: Failing test.** A task the operator files answers `origin: { kind: "person", by: <user>, via: [] }`. A task the Producer creates while working on one the operator filed answers `{ kind: "person", by: <user>, via: [Producer], run: <run id> }`. A task a routine made answers `{ kind: "routine", routine: <id, name>, run: <routine run id> }`. A BEGINS task answers `{ kind: "entry", solution: <name> }`.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** Walk `createdByRunId` → the run's task → that task's origin. Stop after 5 steps and at a person, a routine or an entry.
- [ ] **Step 4: Run, typecheck, commit** `feat(server): a task answers who asked for it and through whom`.

### Task 2.2: The task page shows the origin, and the run that made the task

**Files:** `apps/web/src/components/tasks/task-rail.tsx` (an "Origin" row under About), `apps/web/src/components/tasks/task-conversation.tsx` (the created line opens the creating run), `en.json`, test `task-page.test.tsx`

- [ ] **Step 1: Failing tests.** The rail reads "You via Producer", or "Daily start routine", or "From the Watch competitors entry". The thread line "Producer created this task" has a fold "How" that loads the creating run's readable transcript.
- [ ] **Step 2–4: Implement, run, commit** `feat(web): a task shows who asked for it and the run that made it`.

---

# Part 3: Order between children (recommendation 3)

The data path exists: `create_task` takes `blockedByTaskIds` (`packages/agent-mcp/src/catalog.ts:68`). `apps/server/src/routes/agent-me.ts:55` and `apps/server/src/services/agent-api.ts:262` write it as a "blocks" relation. `set_dependencies` exists too (`catalog.ts:85`). The Producer's 67 children have no dependencies, because nothing tells an agent to use them.

### Task 3.1: An agent is told to set the order when it delegates

**Files:** the delegation skill (find it: `grep -rln "create_task" packages/skills-catalog/skills`), the `create_task` description in `catalog.ts:68`, tests `packages/skills-catalog` suite, `apps/server/src/services/agent-api.test.ts` (or the agent-me route test)

- [ ] **Step 1: Guard test.** A child created with `blockedByTaskIds: [A]` gets no wake until A is done, then gets one. It may pass at once: the path exists. Keep it as the guard.
- [ ] **Step 2: Failing test.** The skills suite asserts the delegation skill names `blockedByTaskIds`. Expected: FAIL.
- [ ] **Step 3: Write, in the skill's own voice and with no example: "When one piece needs another first, give blockedByTaskIds when you create it. The order then holds without you." Add one sentence to the `create_task` description: "Give blockedByTaskIds when this work needs another task finished first."**
- [ ] **Step 4: Run the agent-mcp, skills and server tests, commit** `feat: an agent is told to set the order when it delegates`.

### Task 3.2: The task page shows the order

**Files:** `apps/web/src/components/tasks/task-rail.tsx` (Relationships: "Waits for" and "Holds up", each a link with its status), test `task-page.test.tsx`

- [ ] **Step 1–4: Test, implement, commit** `feat(web): a task shows what it waits for and what it holds up`.

---

# Part 4: The parent's progress (recommendation 4)

### Task 4.1: The Subtasks tab shows progress, the next action and who holds each child

**Files:** the task rail's Subtasks tab (`apps/web/src/components/tasks/task-rail.tsx` or its sibling), `en.json`, test `task-page.test.tsx`

- [ ] **Step 1: Failing tests.**
  - With 29 children, 25 done: "25 of 29 done" and a bar.
  - "Next" names the first open child that waits for nothing, with its assignee.
  - Each row shows status, full title on hover, assignee label (`useAgentLabel`) and identifier. Done children fold under "Done (25)".
  - The banner reads "Waiting for 1 subtask" for one.
- [ ] **Step 2–4: Implement, run, commit** `feat(web): a parent shows its progress, its next step and who holds each child`.

---

# Part 5: Audit rows a person can read (recommendation 5)

`agent_action_audit` stores the agent, the action shape (`POST /agents/me/tasks/{id}/reassign`), the status, the result, the run and the task (`packages/db/src/schema.ts:3160-3181`). The screen shows the shape.

### Task 5.1: Each action reads as a sentence

**Files:** `packages/shared` (a map from action shape to a sentence key), `apps/web/src/components/audit/audit-hub.tsx` (the Agent actions tab), `en.json`, test `audit-hub.test.tsx`

- [ ] **Step 1: Failing tests.**
  - `POST /agents/me/tasks/{id}/reassign` with task MYORGA-79 reads "Producer reassigned MYORGA-79".
  - A refusal reads "Producer tried to block MYORGA-79. Refused: the request was not valid."
  - An unmapped shape falls back to the shape in small type.
  - Every write tool in `packages/agent-mcp/src/catalog.ts` whose call reaches an `/agents/me/…` or company route has a sentence for that route's shape. Assert over the catalog's write tools. The shapes are those `apps/server/src/auth/agent-audit.ts` records.
- [ ] **Step 2–4: Implement, run, commit** `feat(web): agent actions read as sentences`.

### Task 5.2: Each row links its run, says on whose behalf, and filters

**Files:** `apps/server/src/services/audit.ts` (the agent actions read) and its route, test `apps/server/src/routes/activity-audit.test.ts`, `audit-hub.tsx`, test `audit-hub.test.tsx`

- [ ] **Step 1: Failing tests.**
  - The route takes `agentId`, `taskId`, `result`, `from`, `to`.
  - Each row answers `onBehalfOf` from the run's task origin (Task 2.1).
  - The row shows "on behalf of You" and "View run", which opens the run.
  - The CSV carries the sentence, the run id and the on-behalf column.
  - The Refused filter stays.
- [ ] **Step 2–4: Implement, run, commit** `feat: agent actions filter by agent, task and date, and link the run`.

---

# Part 6: The timeline by agent (recommendation 6)

### Task 6.1: One row per agent, one mark per run

**Files:** `apps/web/src/components/audit/audit-hub.tsx` (Timeline tab) or a new `audit/work-timeline.tsx`, the runs list route (`GET /companies/:id/runs` with `from` and `to`), `en.json`, tests

- [ ] **Step 1: Failing tests.**
  - Given runs of 3 agents over 2 days, the timeline renders 3 rows and one mark per run.
  - A run started by a routine, a timer or a check-in is "Automatic". A run started by an assignment, a comment or a person is "Asked".
  - Totals show runs, agents, run time and tokens.
  - Hovering a mark shows the task, the time range, the result and what started it. Clicking it opens the run.
  - The note box and the "run completed" feed move to the Activity tab.
- [ ] **Step 2–4: Implement with plain SVG or divs; no new chart library. Run, commit** `feat(web): the timeline shows each agent's runs, asked against automatic`.

---

# Part 7: Who may delegate (recommendation 7)

### Task 7.1: The agent page shows and sets "Can assign tasks"

**Files:**
- `apps/web/src/components/agents/*` (a Permissions section on the agent page).
- The server's agent update route and the agent's denied tools (`toolsDenied`) or claims. Find how `Agent` and `create_task` are denied per role.
- `en.json`, tests.

- [ ] **Step 1: Failing tests.** A Writer from `watch-competitors` shows "Can assign tasks: Off" (its role denies delegation). Turning it on lets its next run call `create_task`. The change is written to the audit log as the person's.
- [ ] **Step 2–4: Implement, run, commit** `feat: a person sees and sets which agents may hand out work`.

---

# Part 8: Routines a person can trust (recommendation 8, and the run page, recommendation 9)

### Task 8.1: A delivery policy for overlap, missed windows and quiet days

Today a routine has one switch, `skipWhenOpen`.

**Files:**
- `packages/db/src/schema.ts` and a migration. Add `routines.on_overlap` with values `skip`, `queue_one` and `queue_all`; default `skip`, which matches today. Add `routines.on_missed` with values `skip` and `catch_up`. Add `routines.skip_when_quiet`, a boolean.
- `apps/server/src/services/routines.ts` (`fire` and `sweep`).
- `packages/shared` schemas, tests.

- [ ] **Step 1: Failing tests.**
  - `queue_one` keeps one follow-up queued while a run is open, and records the rest as skipped with the reason.
  - `catch_up`: when a routine is turned back on, the server counts the schedule's windows between the trigger's `last_fired_at` and now. It fires one run per missed window, capped at 3, then sets the next due time from now. Today `routines.ts:527` resets the due time from now and the sweep's comment says it never catches up; with `skip` that stays true.
  - `skip_when_quiet` skips when no task of the function changed since the last run, and records "Nothing changed since the last run."
- [ ] **Step 2–4: Implement, migrate, run, commit** `feat: a routine's policy for overlap, missed windows and quiet days`.

### Task 8.2: The routine page shows the next five fires and the policy's outcome

**Files:** `apps/server/src/services/routine-schedule.ts` (`nextFires(schedule, from, n)`), the routine route, `apps/web/src/components/routines/*` (Delivery tab), `en.json`, tests

- [ ] **Step 1: Failing tests.** For `15 8 * * *` Chicago, `nextFires` answers the next five 08:15s across a daylight-saving change. The Delivery tab lists them with "runs" or "would be skipped if the last one is still open".
- [ ] **Step 2–4: Implement, run, commit** `feat(web): a routine previews its next five fires`.

### Task 8.3: Routines in the rail, and words that say what they do

**Files:** `apps/web/src/components/nav-items.ts`, `apps/web/src/components/routines/*`, `en.json`, tests

- [ ] **Step 1–4: Test, implement, commit** `fix(web): routines are in the rail, and their page says what each control adds`.
  - Routines sits under the team in the rail, with a count of late ones.
  - "Add a clock" becomes "Add a time". "Add an address" becomes "Add a web address that starts it".
  - The "Every 24 hours" box shows only for an interval trigger.
  - The subtitle "From Run a YouTube channel. It runs for Run a YouTube channel." says it once: "Runs for Run a YouTube channel."

### Task 8.4: The run page lists the tasks it touched and on whose behalf it ran

The route `GET /companies/{companyId}/runs/{id}/tasks` exists (`apps/server/src/routes/activity.ts:63`).

**Files:** `apps/web/src/components/runs/run-page.tsx`, `en.json`, test `run-page.test.tsx`

- [ ] **Step 1–4: Test that the run page shows "Tasks touched" with each task's status, and "On behalf of You" from the run task's origin. Implement, commit** `feat(web): a run shows the tasks it touched and on whose behalf it ran`.

---

# Part 9: Carried over, and the walk again

### Task 9.1: Variables are filled (archived plan, Task 11.1)

**Closed by Part 2 of `2026-10-31-teams-that-learn.md`.**

Decision D1 is still open: fill `{{variables}}` at pick time, or read them at run time. **Stop if it is not decided.** Then do Task 11.1 of the archived plan as written.

### Task 9.2: The comparison runs, again

- [x] **Step 1:** With the person's yes, delete the Hotsauce organization `memory-battlecards` and archive Paperclip's `MEMA`.
- [x] **Step 2:** Run the battlecards job of `2026-10-30-memory-battlecards-run-three.md` side by side. The pass criteria are Part 12 of the archived plan.
- [x] **Step 3:** Walk delegation, audit and routines again in "My organization", against section 5 of the comparison. Pass when:
  - The "Daily start" routine fired at 08:15 Chicago.
  - A child task shows its origin, its order and its creating run.
  - An agent action reads as a sentence with "View run".
  - The timeline shows one row per agent.
- [x] **Step 4:** Write both results as new sections of the two specs. Commit `docs: run four, and delegation and routines walked again`.

---

## What this plan leaves out, on purpose

- **An org chart.** Paperclip's chart is unreadable at its default zoom. The agents list grouped by team (archived Task 3.2) answers who reports to whom.
- **Routine folders and secrets per routine.** No team here has more than seven routines.
- **Re-running a run with a provider trace.** No failure seen in a run needed it.
- **Agent configuration revisions.** Paperclip's page for them was empty for the agent I opened.
