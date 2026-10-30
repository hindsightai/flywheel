# The team publishes, and the screens tell the truth: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A battlecards team takes the person from answers to published cards with no recovery actions. Every screen agrees on what the team did and what waits on the person.

**Architecture:** Twelve parts.

- Parts 1 and 2 fix the publish path, which run three found broken in four places.
- Parts 3 to 10 fix every bug and presentation finding in the UI walkthrough.
- Part 11 fixes the catalog data.
- Part 12 repeats the comparison against Paperclip.

Each task names the finding it closes, as R (run three, section 7), B, P or T (walkthrough) or C (catalog, run three section 5).

**Tech Stack:** TypeScript. Hono and Drizzle on the server (`apps/server`). Next.js, next-intl and TanStack Query on the web (`apps/web`). Zod schemas in `packages/shared`. Agent tools in `packages/agent-mcp`. Skills in `packages/skills-catalog`. Vitest on the server and packages, Jest and Testing Library on the web.

---

## Read before any task

- `docs/superpowers/specs/2026-10-30-memory-battlecards-run-three.md`: the comparison this plan acts on. Section 2 names the four publish faults. Section 5 lists the catalog faults. Section 7 lists the recommendations R1 to R6.
- `docs/superpowers/specs/2026-10-30-hotsauce-ui-walkthrough.md`: findings B1 to B19, P1 to P31, and T1 to T14 (section 3a).
- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md` section 3 (deliverable and work product) and section 6.
- `docs/superpowers/specs/mocks/steady-state.html`: the visual source of truth.

## Rules for every task

- Write the failing test first. Run it. Watch it fail. Then write the code.
- `pnpm typecheck` prints nothing on failure. Read the exit code. Never pipe it into `head`.
- Server tests share one test database. Never run two server Vitest processes at once.
- A change to a server file restarts the dev server and kills running agents. Do not edit server code during a live run.
- One commit per task unless the task says otherwise. No `Co-Authored-By` trailer.
- Every string a person reads lives in `apps/web/src/messages/en.json`. Run `pnpm lint:words` before every commit.
- Do not use the words company, objective, key result, assumption, workstream, Chief of Staff in new text.
- Sentences under twenty words. No em dashes.

## Decisions to take before the part that needs them

| # | Decision | Needed by | Default if nobody decides |
| --- | --- | --- | --- |
| D1 | Catalog spec section 9, question 1: fill `{{variables}}` at pick time, or read them at run time? | Task 11.1 | Do not start Task 11.1. Every other task is independent of it. |
| D2 | Short agent names: "Writer", or "Battlecards Writer" (a short team word plus the role)? | Task 3.1 | The role title alone, with the team shown once in the page header. |
| D3 | Does the Task Board show tasks, or only work items? | Task 4.1 | Work items only, with the blocked task shown on the card of the work it blocks. The board keeps its name. |

## File map

| File | Responsibility |
| --- | --- |
| `apps/server/src/services/pipelines.ts` | Case lookup by identifier. Case resolve when its work task closes. Identity check on file. |
| `apps/server/src/auth/agent-surface.ts`, `apps/server/src/services/sentences.ts` | The case slot takes an identifier. A bad slot gets a true sentence. |
| `packages/db/src/schema.ts`, `packages/db/migrations/0008_*.sql` | `agents.solution_role_key`. |
| `packages/shared/src/api/solutions.ts` | `SolutionType.filedBy`. `SolutionBegin` holds until setup. |
| `packages/shared/src/api/business-functions.ts` | `DeliverableField.identity`. |
| `apps/server/src/services/solutions.ts` | Writes the role key. Holds BEGINS tasks. Names agents by role. |
| `apps/server/src/repos/function-of-task.ts`, `apps/server/src/runtime/prompt.ts` | Filing lines for the role that files. |
| `apps/server/src/services/tasks.ts` | `onClosed` resolves the linked work item and wakes the filer. |
| `apps/server/src/services/waiting.ts`, `apps/web/src/lib/team-work.ts` | One count of what waits on the person. |
| `apps/server/src/repos/facts.ts`, `apps/server/src/services/facts.ts` | KPIs counted by deliverable type. |
| `apps/web/src/components/actor-chip.tsx` | One agent label helper. |
| `apps/web/src/components/teams/task-board-page.tsx`, `board-lanes.ts` | The board. |
| `apps/web/src/components/teams/*`, `business-functions/*`, `review/*` | Counts, chips, tiles, cards. |
| `apps/web/src/lib/linkify-identifiers.ts`, `app/[locale]/page.tsx`, `components/company-context.tsx`, `components/nav-items.ts`, `components/command-palette.tsx`, `components/runs/*` | Links and navigation. |
| `packages/shared/src/solutions/watch-competitors.ts`, `packages/skills-catalog/skills/battlecard-craft/SKILL.md` | The entry's data and the card's craft. |
| `scripts/lint-words.*` (whichever file `pnpm lint:words` runs) | Reads the catalog entries too. |

---

# Part 1: The team can publish (R1, R2, R3)

### Task 1.1: A work item is found by its identifier

Run three: the Writer called `resolve_case` with `caseId: "CASE-7"`. The agent surface takes only a UUID in a `:id` slot (`agent-surface.ts:98`). The server's case routes take only a UUID (`routes/params.ts:6`). Tasks already have `findTaskByIdentifier` (`repos/tasks.ts:96`). Copy it for cases.

**Files:**
- Modify: `apps/server/src/services/pipelines.ts` (`loadCaseRow`, add `findCaseByIdentifier` beside `allocateIdentifier` at :571)
- Modify: `apps/server/src/routes/params.ts` (a case id param that takes a UUID or an identifier)
- Modify: `apps/server/src/routes/pipelines.ts` (every `cases/{id}` route uses that param)
- Modify: `apps/server/src/auth/agent-surface.ts:90-100` (a slot named `:caseId` matches a UUID or `[A-Z]{2,6}-[1-9][0-9]*`)
- Tests: `apps/server/src/routes/pipelines.test.ts`, `apps/server/src/auth/agent-surface.test.ts`, `apps/server/src/routes/agent-mcp-live.test.ts`

- [ ] **Step 1: Write the failing tests**
  - `pipelines.test.ts`: file a case, then `GET /cases/CASE-1` and `POST /cases/CASE-1/resolve` as the operator. Expect 200 and the same id as `GET /cases/{uuid}`. A pipeline case answers by its pipeline identifier too (`SUP-1`).
  - `pipelines.test.ts`: `GET /cases/NOPE-9` answers 404, not 400.
  - `agent-surface.test.ts`: `POST /api/v1/companies/{c}/cases/CASE-7/resolve` is allowed for an agent. `POST .../cases/case-7/resolve` (lower case) is still refused.
  - `agent-mcp-live.test.ts`: in the test "an agent files a deliverable work item…", call `hos_resolve_case` with `caseId: item.identifier`. Expect the stop's sentence, not `operator_only`.
- [ ] **Step 2: Run them. Expected: FAIL (400, and `operator_only`).**
- [ ] **Step 3: Implement**
  - `findCaseByIdentifier(companyId, identifier, tx?)` selects by `(company_id, identifier)`.
  - `loadCaseRow` calls it when the id is not a UUID.
  - The route param schema is `z.union([Id, CaseIdentifier])`.
  - On the agent surface, rename the slot in the five case entries to `:caseId`, and give that slot the second pattern.
- [ ] **Step 4: Run the three test files, typecheck, commit**

```bash
cd apps/server && npx vitest run src/routes/pipelines.test.ts src/auth/agent-surface.test.ts src/routes/agent-mcp-live.test.ts && cd ../.. && pnpm typecheck; echo EXIT=$?
git commit -am "fix(server): a work item is found by its identifier, for a person and for an agent"
```

### Task 1.2: A refused slot says what was wrong

`sentences.ts:15` says "is the operator's: an agent key cannot call it" for every surface miss. The Writer passed that to the person as a permission fault. When the route exists on the allowlist but a slot does not match, the fault is the argument.

**Files:** `apps/server/src/auth/agent-surface.ts:140-155`, `apps/server/src/services/sentences.ts`, test `agent-surface.test.ts`

- [ ] **Step 1: Failing test.** `POST .../cases/not-an-id!/resolve` as an agent answers 400 `bad_argument` with "not-an-id! is not a work item id or identifier". `POST .../secrets` as an agent still answers 403 `operator_only`.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** Add `matchesShape(method, path)`: the same match with every slot treated as a wildcard. When it matches and `isAgentAllowed` does not, throw the 400.
- [ ] **Step 4: Run, typecheck, commit** `fix(server): a malformed id is a bad argument, not an operator-only route`.

### Task 1.3: Only the role that files a deliverable reads the filing lines (R2)

Run three: the Watcher read "This function sends out Battlecard. File one…" and filed its baseline as three Battlecards. No column records which solution role an agent was hired for (`schema.ts:341+`).

**Files:**
- Modify: `packages/db/src/schema.ts` (agents: `solutionRoleKey: text("solution_role_key")`), then `pnpm --filter @hindsight-os/db generate` for `0008_*.sql`
- Modify: `packages/shared/src/api/solutions.ts:98-108` (`SolutionType.filedBy: Slug.nullable().default(null)`, the role key that files it; superRefine: it names a role of the entry)
- Modify: `packages/shared/src/solutions/watch-competitors.ts:53` (`filedBy: "writer"`), and the five other entries that produce a type: `grow-organic-traffic`, `keep-documentation-up-to-date`, `run-a-youtube-channel`, `run-social-media`, `write-and-send-the-newsletter`. Read each charter to name the role
- Modify: `apps/server/src/services/solutions.ts:499-506` (write `solutionRoleKey: hire.role.key`)
- Modify: `apps/server/src/repos/function-of-task.ts` (`deliverables` carry `filedBy`)
- Modify: `apps/server/src/runtime/executor.ts:340` and `apps/server/src/runtime/prompt.ts:241-246` (print the lines only when `filedBy` is null or equals the agent's `solutionRoleKey`)
- Tests: `packages/shared/src/api/solutions.test.ts`, `apps/server/src/runtime/prompt.test.ts`, `apps/server/src/services/solutions.test.ts`

- [ ] **Step 1: Failing tests**
  - Shared: an entry whose type names `filedBy: "nobody"` fails to parse.
  - Prompt: with `deliverables[0].filedBy = "writer"`, a prompt for role `watcher` has no "file_case"; for role `writer` it has.
  - Solutions: after a pick of `watch-competitors`, the Writer's row has `solutionRoleKey = "writer"`.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement as listed.** An agent with a null key (hired by hand) reads every filing line, as today.
- [ ] **Step 4: Run shared, server prompt and solutions tests, typecheck, commit** `feat: only the role that files a deliverable is told to file it`.

### Task 1.4: Closing a task finishes its work item and wakes the filer (R3)

Run three: the Analyst approved the cards by marking the Writer's MEMORY-2 done. Nothing woke the Writer, so nobody resolved the cards. `onClosed` (`tasks.ts:188-219`) wakes only a parent and dependants. And CASE-6, the BEGINS work item, stayed open after its task was done.

**Files:** `apps/server/src/services/tasks.ts:188-219,474-556`, `apps/server/src/services/pipelines.ts` (expose `resolveCaseWithin` through a dep), test `apps/server/src/services/tasks.test.ts`

- [ ] **Step 1: Failing tests**
  - A BEGINS-linked task (link role `work`) set to `done` resolves its work item with the resolution "Finished on {task identifier}."
  - The Analyst sets the Writer's task to `done` while an open deliverable of the function is linked to that task, or was filed by the Writer while it ran that task (case event `created` by the Writer's agent id during a run bound to the task). Expect a wake for the Writer with reason `task_closed_by_other` and the task id.
  - The Analyst closes a Writer task with no such open deliverable. Expect no wake.
  - `prompt.test.ts`: a run with wake reason `task_closed_by_other` prints the wake words below.
  - The Writer closing its own task enqueues no such wake.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement**
  - In `onClosed`, read `case_task_links` for the task with role `work`. Resolve each open linked case that is not a deliverable. A deliverable is resolved only through its stop.
  - Wake only when all three hold: the actor is not the assignee, the assignee is an agent, and the condition in Step 1 finds at least one open deliverable. Enqueue a wake carrying the task.
  - Add to `WAKE_WORDS` in `apps/server/src/runtime/prompt.ts:202`: "Someone else closed this task. Your open deliverables from it are listed below. Send each one on with resolve_case. A person may have to approve first." List the open deliverables under it by identifier and title. Add `task_closed_by_other` to `WakeReason` in `packages/shared/src/api/runtime.ts:57` and to the `wake_reason` enum in `packages/db/src/schema.ts:88`. The enum change needs a migration (`pnpm --filter @hindsight-os/db generate`).
- [ ] **Step 4: Run, typecheck, commit** `fix(server): a closed task finishes its work item and wakes the agent that filed its cards`.

### Task 1.5: BEGINS work that reads the answers waits for them (R4, part of C7)

Run three: the Writer started at 22:22:55. The second answer arrived at 22:23:28. No card says where Hindsight loses. `solutions.ts:656-681` creates every BEGINS task `todo` and wakes it.

**Files:**
- Modify: `packages/shared/src/api/solutions.ts` (`SolutionBegin.afterSetup: z.boolean().default(false)`)
- Modify: `packages/shared/src/solutions/watch-competitors.ts:246-260` (both begins `afterSetup: true`)
- Modify: `apps/server/src/services/solutions.ts:656-681` (an `afterSetup` begin is created `backlog` with `silentAssign`)
- Modify: `apps/server/src/services/pipelines.ts:515-532` (`startFunctionIfNothingOwed` moves the function's `backlog` BEGINS tasks to `todo`, which wakes them)
- Tests: `apps/server/src/services/solutions.test.ts`, `apps/server/src/routes/case-work-items.test.ts`

- [ ] **Step 1: Failing tests.** After a pick of `watch-competitors`, both BEGINS tasks are `backlog` and no wake exists for them. After both answers and both skips, both are `todo` and each has one wake.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** Keep the SETUP_DONE comment for tasks that were already open. A task moved from backlog gets the status change only, not the comment as well.
- [ ] **Step 4: Run, typecheck, commit** `feat: first work that reads the answers waits for them`.

### Task 1.6: A deliverable has one open version per identity (R and C5)

Run three filed CASE-13 and CASE-14, a second Mem0 card and a second Zep card. `createCaseWithin` (`pipelines.ts:668-712`) has no duplicate check.

**Files:**
- Modify: `packages/shared/src/api/business-functions.ts:52-58` (`identity: z.boolean().default(false)`; at most one identity field per type)
- Modify: `packages/shared/src/solutions/watch-competitors.ts:43-50` (`competitor` is the identity field)
- Modify: `apps/server/src/services/pipelines.ts:683-686` (when the type has an identity field and an open case of the type has the same value, update that case's description and fields, add a note, and answer it with `200` and `reused: true`)
- Modify: `packages/agent-mcp/src/catalog.ts` `file_case` description ("Filing a card that is already open updates it.")
- Tests: `packages/shared/src/api/business-functions.test.ts`, `apps/server/src/routes/case-work-items.test.ts`

- [ ] **Step 1: Failing tests.** Two `POST /cases` for type battlecard, `competitor: "Mem0"`, give one case. The second answer carries `reused: true` and the new description. A different competitor makes a second case.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** Compare the identity value case-insensitively and trimmed.
- [ ] **Step 4: Run, typecheck, commit** `feat: a deliverable keeps one open version per identity`.

### Task 1.7: A sent-back deliverable no longer waits on the person (B7, B9)

`waiting.ts:85` and `stops.ts:302` count `revision_requested` as waiting on the person. The review page's `pendingStep` (`review-deliverable-page.tsx:30-32`) does too. After "Ask for a change" the item waits on the agent.

**Files:** `apps/server/src/services/waiting.ts:81-87`, `apps/web/src/components/review/review-deliverable-page.tsx:30-32,139-146`, `apps/web/src/messages/en.json`, tests `apps/server/src/routes/waiting.test.ts`, `apps/web/src/components/review/review-deliverable-page.test.tsx`

- [ ] **Step 1: Failing tests**
  - Waiting: after `request-revision` on the publish approval, the item is not in the queue.
  - Review page: with a chain step `revision_requested`, no "Approve and publish" button. A line "You asked for a change {time}. The team has it." is shown.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** Keep `stops.ts:302` as it is. A second resolve while a change is asked must still reuse that approval.
- [ ] **Step 4: Run, typecheck, lint words, commit** `fix: a deliverable sent back waits on the team, not on the person`.

---

# Part 2: One count of what waits on the person (B8, B9, T3, T4, section 1 item 2)

### Task 2.1: Every screen reads one waiting count

Four sources disagree:
- The rail sums `/waiting`.
- The dashboard tile sums `/waiting` per team.
- The board chip counts `item.asks` only (`board-lanes.ts:47`).
- The overview reads `pendingApprovals` from `services/overview.ts:68`.

**Files:**
- Modify: `apps/web/src/lib/team-work.ts` (export `waitingOnPerson(queue, scope)`; scope is the organization, a team or a function)
- Modify: `apps/web/src/components/teams/board-lanes.ts:47` (a card is "waiting" when it is in the queue's items)
- Modify: `apps/web/src/components/teams/task-board-page.tsx:143-149,231`
- Modify: `apps/server/src/services/overview.ts:68` (`pendingApprovals` counts the waiting queue, items plus questions), and its label in `en.json` ("Waiting on you")
- Tests: `apps/web/src/lib/team-work.test.ts`, `task-board-page.test.tsx`, `apps/server/src/services/overview.test.ts`

- [ ] **Step 1: Failing tests.** One fixture queue with 1 deliverable held at a stop, 1 question and 1 sent-back item. The rail, the tile, the board chip and the overview all show 2.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** On the board, a question with a task linked to a card marks that card waiting.
- [ ] **Step 4: Run web and server tests, typecheck, commit** `fix: every screen counts what waits on the person the same way`.

### Task 2.2: The old Inbox is not a second queue

`/inbox` still lists the same approvals under "Decisions", with an empty "Approvals" tab. `/approvals` redirects there (`approvals/page.tsx:8`).

**Files:** `app/[locale]/c/[slug]/inbox/page.tsx`, `app/[locale]/c/[slug]/approvals/page.tsx:8`, `components/nav-items.ts:141,148`, tests `components/inbox/inbox-page.test.tsx` (delete the page test if the page goes), a new redirect test.

- [ ] **Step 1: Failing test.** `/c/acme/inbox` and `/c/acme/approvals` redirect to `/c/acme/waiting`. The palette lists neither.
- [ ] **Step 2–4: Implement the redirects, remove the two `FOLDED_ITEMS` entries, run, commit** `fix(web): one queue: the inbox and approvals routes open Waiting on a person`.

### Task 2.3: Approved but not yet published is a state the person sees (R5)

Run three: the Analyst approved three cards at 22:34, and they stayed open. No screen said so. A card's work item page shows "Nothing follows this stage" and not the card.

**Files:**
- `apps/web/src/lib/team-work.ts` (a card is "approved, not published" when its type is a deliverable, it is open, and its linked work task is done)
- `apps/web/src/components/teams/team-dashboard.tsx` (a line under Waiting for you: "{n} cards approved by the team, not yet sent for your approval", linking the board lane)
- `apps/web/src/components/cases/case-page.tsx` (a deliverable's work item page renders its description through `Markdown` above the controls, as the review page does)
- `en.json`
- Tests: `team-dashboard.test.tsx`, `components/cases/case-page.test.tsx`

- [ ] **Step 1: Failing tests.** The dashboard with one open battlecard whose task is done shows the line with 1. The work item page of a battlecard shows its card text.
- [ ] **Step 2–4: Implement, run, commit** `feat(web): approved cards that nobody published are on the dashboard, and a card's page shows the card`.

Task 1.4 removes the cause. This task makes any recurrence visible.

---

# Part 3: Agents a person can tell apart (section 1 item 1, P23, T10)

### Task 3.1: A hired agent is named by its role

Every agent is "{function name} {role}", for example "Watch competitors and keep battlecards current Writer". Lists truncate all three to the same text.

**Files:**
- Modify: every `name: "{{function_name}} X"` in `packages/shared/src/solutions/*.ts` (14 entries) to `name: "X"` (D2 default)
- Modify: `apps/server/src/services/solutions.ts:499-506` (two teams with a Writer each get "Writer" and "Writer 2" through the existing `instanceName`; check uniqueness across the organization)
- Create: a custom migration with `cd packages/db && npx drizzle-kit generate --custom --name short_agent_names`, after Task 1.3's migration. The migrator runs only what `migrations/meta/_journal.json` lists, so never hand-write the file. In it: an agent whose name is `{its function's name} {its title}` becomes `{title}`, numbered on collision.
- Tests: `packages/shared/src/solutions/the-twelve.test.ts`, `apps/server/src/services/solutions.test.ts`

- [ ] **Step 1: Failing tests.** A pick of `watch-competitors` hires "Analyst", "Watcher", "Writer". A second pick in the same organization hires "Analyst 2"… The shared test asserts that no role name contains `{{function_name}}`.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement, including the migration. Run it on the dev database and list the renamed agents.**
- [ ] **Step 4: Run, typecheck, commit** `feat: an agent is named by its role`.

### Task 3.2: One agent label everywhere, with its team where it is not obvious

`useActorLabel` (`actor-chip.tsx:12-24`) returns the full name. Screens render `agent.name` directly in seven places:
- `agent-strip.tsx:24`
- `activity-hub.tsx:127`
- `task-board-page.tsx:155,355`
- `agent-rows.tsx:49-51,66`
- `waiting-question-card.tsx:29`
- `team-dashboard.tsx:249,268`
- `business-function-page.tsx:110`

**Files:** those, plus `apps/web/src/components/actor-chip.tsx`, tests beside each.

- [ ] **Step 1: Failing tests.** Overview strip, board group-by-agent headers and the agents list show "Analyst", "Watcher", "Writer". The agents list shows the team name once per group. It shows one role label, not "Product manager · Analyst".
- [ ] **Step 2–4: Route every site through `ActorChip`/`useActorLabel`. Remove the `role ·` prefix at `agent-rows.tsx:66`. Group the agents list by team. Run, commit** `fix(web): one agent label on every screen`.

---

# Part 4: The Task Board shows the work (T1 to T14)

Do Task 1.6 first: the board groups by the identity field.

### Task 4.1: Every work item sits in a column that means something (T1, T2, T6, T7, T12)

`board-lanes.ts:88-111` puts every stageless item in "no-stage". Line 197 drops resolved items, so PUBLISHED never fills.

**Files:** `apps/web/src/components/teams/board-lanes.ts`, `task-board-page.tsx`, `en.json`, tests `board-lanes.test.ts`, `task-board-page.test.tsx`

- [ ] **Step 1: Failing tests (`board-lanes.test.ts`)**
  - A stageless open deliverable with no approval is in "Being made".
  - With a pending approval it is in "Waiting on you".
  - With an approval at `revision_requested` it is in "Being changed".
  - Resolved in the last 7 days, it is in "Published", newest first.
  - A stageless work product is in "Being made" until resolved. It is not shown after.
  - Items of one type with the same identity value make one card, with "2 versions" on it.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** A pipeline function keeps its stage lanes. A function with no pipeline uses the four lanes above. The "Deliverables" chip counts deliverables only, by type, never baselines (Task 1.3 stops new ones).
- [ ] **Step 4: Run, commit** `feat(web): the board places every work item in a lane that means something`.

### Task 4.2: A card says who holds it and what blocks it (T4, T14, D3 default)

**Files:** `task-board-page.tsx:353-390`, `apps/web/src/lib/api/cases.ts` (cards already carry `tasks`), tests `task-board-page.test.tsx`

- [ ] **Step 1: Failing tests**
  - A card whose linked task is assigned to the Writer shows "Writer", not "Nobody has it".
  - A card whose linked task is blocked shows the blocker's first sentence and counts toward the "Blocked" chip.
  - A card with no task and no claim shows nothing in that slot.
- [ ] **Step 2–4: Implement, run, commit** `fix(web): a board card names who holds it and what blocks it`.

### Task 4.3: The board's frame (T8, T9, T10, T11, T13)

**Files:** `task-board-page.tsx:94,97-104,236-273,408-448`, `en.json`, tests `task-board-page.test.tsx`

- [ ] **Step 1: Failing tests**
  - The heading counts the chosen function's cards under the active chip ("2 wait on you").
  - The grouping control reads "By lane" or "By agent" with the current one pressed.
  - A routine summary renders through `Markdown`, clamped to 3 lines, with "Open" linking the run's task.
  - Every card links to one place: the review page for a deliverable, the work item page for anything else, and the subtitle says so.
- [ ] **Step 2: Run. Expected: FAIL.**
- [ ] **Step 3: Implement.** The scroll container gets `px-px` and a left fade like the right one at :272. Its scroll bar sits under the lane headers (`sticky top`).
- [ ] **Step 4: Run, commit** `fix(web): the board's heading, grouping, routines and scrolling`.

---

# Part 5: Links and navigation (B1 to B6, B18, B19)

### Task 5.1: The root opens an organization that exists (B1, B2)

**Files:** `app/[locale]/page.tsx:20-37`, `components/company-context.tsx:41-56`, `en.json:124-126`, tests `app/[locale]/page.test.tsx`, `components/company-context.test.tsx`

- [ ] **Step 1: Failing tests.** A cookie naming a deleted slug opens the first organization in `/companies`. The not-found page's button opens the create-organization modal. It does not link to `/auth`.
- [ ] **Step 2–4: Implement, run, commit** `fix(web): the root opens an organization that exists, and not-found offers a real way on`.

### Task 5.2: An identifier in text links to what it names (B3)

`linkify-identifiers.ts:46` sends every `XX-n` to `/tasks/`. Case identifiers are `CASE-n` or `<PIPELINE KEY>-n` (`pipelines.ts:571-582`).

**Files:** `apps/web/src/lib/linkify-identifiers.ts`, `app/[locale]/c/[slug]/cases/[id]/page.tsx`, test `lib/linkify-identifiers.test.ts`

- [ ] **Step 1: Failing tests.** `CASE-7` links to `/c/acme/cases/CASE-7`. `MEMORY-7` links to `/tasks/MEMORY-7`. A pipeline key passed in `caseKeys` links to `/cases/`.
- [ ] **Step 2–4: Implement.** The Markdown component passes the organization's pipeline keys. The case page accepts an identifier (server: Task 1.1). Run, commit `fix(web): work item identifiers link to the work item`.

### Task 5.3: A run row opens the run (B4)

**Files:** `apps/web/src/components/runs/run-list.tsx:36-40`, test `run-list.test.tsx`

- [ ] **Step 1–4: Test that clicking the row's started time opens `/agents/{id}/runs/{run}`. Make the row the link, with one link that covers the row. Commit** `fix(web): a run row opens the run`.

### Task 5.4: Agents is in the rail; the catalog marks what runs (B5, B6)

**Files:** `components/nav-items.ts:94-104,145`, `components/catalog/catalog-page.tsx`, `components/catalog/solution-card.tsx:71`, `en.json`, tests `shell/sidebar.test.tsx`, `catalog/catalog-page.test.tsx`

- [ ] **Step 1: Failing tests.** The rail lists "Agents" under the organization items. A catalog card whose key matches a function's `solutionKey` shows "Running here" and links to that team.
- [ ] **Step 2–4: Implement, run, commit** `fix(web): Agents in the rail, and the catalog marks the teams already running`.

### Task 5.5: Search finds work items and documents; the palette renders once (B18, B19)

`command-palette.tsx:110-111` keys nav items by `id`, and `settings` appears in two lists (`nav-items.ts:103,161`). Search calls `/tasks?q=` only.

**Files:** `components/command-palette.tsx`, `apps/server/src/routes/search.ts` (create; `GET /api/v1/companies/{companyId}/search?q=`), tests `command-palette.test.tsx`, a server route test

- [ ] **Step 1: Failing tests**
  - The palette renders with no duplicate-key error (spy on `console.error`).
  - "Mem0" finds the work item "Mem0 battlecard" and the document "Competitor baseline".
  - The server's `GET /search?q=` answers tasks, work items, documents and agents, each with a kind.
- [ ] **Step 2–4: Implement, run both suites, commit** `feat: search finds work items, documents and agents; the palette renders each item once`.

---

# Part 6: Numbers that agree (B10 to B14, B11, P16, C2, C3, C6)

### Task 6.1: KPIs count the declared deliverable type (B10, C2)

`facts.ts:132-158` counts every resolved case of the function, answered questions included.

**Files:** `apps/server/src/repos/facts.ts:132-188`, `apps/server/src/services/facts.ts:32-98`, test `services/facts.test.ts`

- [ ] **Step 1: Failing test.** A function with 2 resolved setup questions and 3 resolved battlecards reports "Battlecards published: 3".
- [ ] **Step 2–4: Filter on `deliverable_type_id in (the function's deliverable types)`. Run, commit** `fix(server): published counts deliverables only`.

### Task 6.2: "No human touch" becomes "approved with no change asked" (C3)

Eight entries put this KPI beside an `every_one` publish stop, where it is always 0%.

**Files:** `apps/server/src/services/facts.ts:47`, the eight entries (`book-qualified-meetings`, `run-social-media`, `write-and-send-the-newsletter`, `answer-support-tickets`, `process-vendor-invoices`, `order-to-cash`, `onboard-new-employees`, `watch-competitors`), test `facts.test.ts`

- [ ] **Step 1–4: The share counts approvals of the type decided `approved` with no `revision_requested` before. Rename the report in each entry ("… approved with no change"). Run, commit** `fix: the share a person approved with no change, in place of "no human touch"`.

### Task 6.3: The function card and page agree with Published work (B10, P7, P16, P13)

**Files:** `components/teams/kpi-tiles.tsx:117-120`, `components/teams/function-card.tsx:23`, `components/business-functions/business-function-page.tsx:92-96,137-146`, `en.json`, tests `kpi-tiles.test.tsx`, `business-function-page.test.tsx`

- [ ] **Step 1: Failing tests**
  - A count KPI with no reading but 3 published deliverables shows 3.
  - The stage strip's terminal stage shows the week's published count.
  - The strip has one column per stage and no filler.
  - `periodMinutes` 10080 reads "1 a week"; 1440 reads "1 a day".
  - The breadcrumb names the team, then the function, once.
- [ ] **Step 2–4: Implement, run, commit** `fix(web): the function card and page agree with Published work`.

### Task 6.4: A platform chip only for a connection that is real (B11, C6)

`platformOf` (`lib/team-work.ts:159-162`) falls back to `connections[0]`.

**Files:** `apps/web/src/lib/team-work.ts:159-162`, `business-function-page.tsx:244-266`, tests `published-work-page.test.tsx`, `business-function-page.test.tsx`

- [ ] **Step 1: Failing tests.** A function that skipped Slack shows no chip on its tiles. Its Connections list shows "Slack · Skipped on {date}".
- [ ] **Step 2–4: Drop the fallback. Read the connection work items' resolutions for the skipped state. Run, commit** `fix(web): no platform chip for a connection the person skipped`.

### Task 6.5: The agent page tells the truth (B12, B13)

**Files:**
- `components/agents/agent-overview.tsx:21-27,41,54,96-97,126-129`
- `components/agent-status-badge.tsx:7-14`
- `en.json`
- Test: `components/agents/agent-page.test.tsx`

- [ ] **Step 1: Failing tests**
  - `heartbeat.intervalSec: 300` shows "Every 5 minutes", not "Off".
  - An agent with `runtime.blockedReason` code `agent_blocked` shows "Stopped" with the sentence.
  - "Last run" and the latest run card show the same time.
- [ ] **Step 2–4: Add 5 to `CHECK_IN_MINUTES`. Round only to an exact option, and show the minutes otherwise. Pass `runtime` to the badge. Read one time source. Run, commit** `fix(web): the agent page shows its check-ins, its stop and one last-run time`.

### Task 6.6: An agent reads the function's counts from the server (B14, T13)

The Weekly review said "0 published cards" after 3 were published. The Analyst counted lines in its own "Card record" document. The server already holds the count (Task 6.1).

**Files:** `apps/server/src/repos/function-of-task.ts` (add `counts: { name, value }[]` from the function's count reports), `apps/server/src/runtime/prompt.ts` (under "## Your business function": "Counted by the server today: Battlecards published 3."), `packages/shared/src/solutions/watch-competitors.ts` (weekly review instruction: "Take the counts from your prompt. Do not count by hand."), tests `prompt.test.ts`, `function-of-task.test.ts`

- [ ] **Step 1: Failing tests.** The prompt for a function with 3 published battlecards contains "Battlecards published 3".
- [ ] **Step 2–4: Implement, run, commit** `feat: an agent reads the function's counts from the server`.

---

# Part 7: Who wrote what (B15, B16)

### Task 7.1: System text has a system author

**Files:**
- `apps/web/src/components/tasks/task-conversation.tsx:184,203,290`
- `apps/web/src/components/tasks/task-rail.tsx:60,162`
- `apps/server/src/services/solutions.ts:657,672-676`
- `en.json`
- Tests: `task-page.test.tsx`, `apps/server/src/services/solutions.test.ts`

- [ ] **Step 1: Failing tests**
  - A comment with a null author renders "Hotsauce", with the runtime mark, not "Someone".
  - A BEGINS task's opener reads "From the {solution name} entry", not the operator's name. Server side: the pick creates BEGINS tasks with `createdByKind: "system"`.
- [ ] **Step 2–4: Implement. Add `system` to the actor kinds if it is not there. Run, commit** `fix: text the product writes is signed by the product`.

---

# Part 8: Layout (P1 to P10)

### Task 8.1: Tiles and cards stay inside their box (P1, P3)

**Files:**
- `components/teams/deliverable-media.tsx:48-55,81`
- `deliverable-card.tsx:25`
- `waiting-card.tsx:59`
- `waiting-question-card.tsx:23`
- Tests: `published-work-page.test.tsx`, `waiting-page.test.tsx`

- [ ] **Step 1: Failing tests.** The tile's text wrapper has `min-w-0` and `break-words`. A question card's title is clamped to 3 lines and renders through `Markdown`.
- [ ] **Step 2–4: Implement. Check in the browser at 1440 and 1024 px. Commit** `fix(web): tiles and waiting cards keep their text inside`.

### Task 8.2: One grid for what waits; the task list columns (P2, P5; P4 and P6 are done in Tasks 4.3 and 4.1)

**Files:** `team-dashboard.tsx:143-175`, `components/tasks/*board*` (the task list's collapsed columns), tests `team-dashboard.test.tsx`, the task list test

- [ ] **Step 1–4: The dashboard puts questions and items in one grid, questions first. The task list collapses only empty columns. Commit** `fix(web): one grid for what waits, and only empty columns collapse`.

### Task 8.3: Settings and the run page (P8, P9, P10; P7 is done in Task 6.3)

**Files:**
- `components/settings/settings-layout.tsx:31-45`
- `components/settings/settings-page.tsx:21-29`
- `components/settings/browsers-section.tsx` (move to its own settings page)
- `components/runs/run-page.tsx:35-66`
- `components/runs/run-transcript.tsx:84-105`
- `en.json:607`
- Tests: `settings-layout.test.tsx`, `settings-page.test.tsx`, `run-page.test.tsx`, `run-transcript.test.tsx`

- [ ] **Step 1: Failing tests.**
  - The settings page hides the shell rail, and has no "Back to" link and no documents panel.
  - The browser section is at `/settings/browsers`.
  - The run page has a `PageHeader`.
  - The summary appears once.
  - Tokens read "41,274 in".
- [ ] **Step 2–4: Implement, run, commit** `fix(web): settings has one menu; the run page has a header and one summary`.

---

# Part 9: Words on the screen (P11 to P24, C8)

### Task 9.1: One name per thing

**Files:** `en.json` keys `nav.home` (:79), `overview.title` (:178), `nav.overview` (:34), every "case" string a person reads, the case page's "All cases" button, `en.json:1243` ("catalogue"), tests the snapshots or text assertions those keys feed

- [ ] **Step 1: Failing tests.** The overview page's header, tab title and rail item all read "Home". No string in `en.json` contains the word "case" or "cases" as a whole word, or "catalogue" (extend `scripts/check-words.mjs`, which `pnpm lint:words` runs, with word boundaries so "lowercase" passes).
- [ ] **Step 2–4: Rename. Keep `/cases/` in URLs. Run every web test, commit** `fix(web): one name for each page and for a work item`.

### Task 9.2: Copy that says what to do

Every string below lives in `en.json`. Rewrite each and update the test that asserts it:

| Finding | Key | New text |
| --- | --- | --- |
| P14 | `teams.countsNote` (~3340) | Delete. |
| P14 | `causeWaitingDetail` (~3383) | "The team waits for your answer before it publishes." |
| P15 | `waiting.oneApprover` (~3468) | Delete. |
| P17 | `stops-page.tsx:96` | Use `lowerWord`. Add "{person} approves" per function. |
| P17 | `word.everyOne` | "You approve each one" |
| P19 | `company-form.tsx:47-48` | Remove the Mission field. |
| P20 | `connectors-page.tsx:69-70` | The team's requested connections first, then aggregators. |
| P21 | Task 4.3 | (done there) |
| P22 | `en.json:206`, `:801`, `:808` | "{n} runs this week"; "asked for a follow-up"; drop "· included in your plan". |
| P24 | `en.json:845`, `:2442` | "Parent task, e.g. MEMORY-3"; "Add a label". Remove `uppercase` at `task-picker.tsx:54`. |
| P24 | `apps/server/src/services/solutions.ts:672` | BEGINS tasks get priority `none`, not `urgent`. The due date field shows "No date" until set. |
| P30 | `browsers-section.tsx` | The proxy placeholder reads "Not set" and the example moves to the help line. |
| B17 | none | No change. A wrong filing stops at Task 1.3. |

- [ ] **Step 1–4: One commit per row group (stops, settings, connectors, overview, task page). Run `pnpm lint:words` and the touched tests each time.**

### Task 9.3: The banned-word lint reads the catalog (C8)

**Files:** the script `pnpm lint:words` runs (find it in `package.json`), the six entries that use the word, test of the script if it has one

- [ ] **Step 1: Failing run.** Point the lint at `packages/shared/src/solutions/*.ts` string literals in `name`, `title`, `detail`, `instruction`, `act`, `purpose`, `oneLine`. Run it. Expected: it fails on `watch-competitors.ts:242-243` and five other entries.
- [ ] **Step 2–3: Fix each sentence ("what we never say").**
- [ ] **Step 4: Run the lint and the shared tests, commit** `fix: the word lint reads the catalog, and the catalog passes it`.

### Task 9.4: Agents never read "the Boss" (P18)

An agent wrote "The Boss writes that field." on a waiting card. The word reaches it from text it reads: `packages/shared/src/solutions/run-a-youtube-channel.ts`, `apps/server/src/runtime/prompt.ts`, `executor.ts`, `admission.ts`, `workdir.ts`.

**Files:** those five, and their tests (`prompt.test.ts`, `executor.test.ts`, `admission.test.ts`, `scheduler.test.ts`)

- [ ] **Step 1: Failing test.** `prompt.test.ts`: a built prompt contains no "Boss". Add a shared test that no entry string contains "Boss".
- [ ] **Step 2–4: Replace with "the person" in every string an agent reads. Leave code comments alone. Run, commit** `fix: agents read "the person", never "the Boss"`.

---

# Part 10: Noise (P25 to P31)

### Task 10.1: The overview draws only what has meaning (P25, P26)

**Files:** `components/overview/overview-charts.tsx:16-19,52-84`, `overview-page.tsx:126-138`, `components/activity-line.tsx:88-97`, test `overview-page.test.tsx`

- [ ] **Step 1–4: With fewer than 3 days of data, the charts collapse to one line of totals. A null success rate draws a gap. Recent activity groups consecutive rows by task ("Writer · 4 comments on MEMORY-9"). Commit** `fix(web): the overview shows totals for a young organization and groups activity`.

### Task 10.2: The thread folds runtime lines; the question form numbers its questions (P27, P29)

**Files:** `components/tasks/task-conversation.tsx:150`, `components/activity-line.tsx:44-45,81-86`, `components/tasks/interaction-card.tsx:51-125`, `en.json:1162`, tests `task-page.test.tsx`, `interaction-card.test.tsx`

- [ ] **Step 1–4**
  - Consecutive runtime lines fold into one ("3 runtime notes").
  - Questions are numbered.
  - "Something else" is a last radio option that reveals its box.
  - `packages/skills-catalog/skills/operating-principles/SKILL.md` adds: "Post one comment per step. Do not restate a comment you just posted." (P27)
  - The question text an agent writes is its own. The `ask_user_questions` tool description adds: "Ask in words the person uses. No status codes or tool names." (P29)

  Commit `fix(web): the thread folds runtime notes, and questions are numbered`.

### Task 10.3: Cost, settings clutter, header buttons (P28, P30, P31)

**Files:** the audit runs table and `components/runs/run-list.tsx` (cost column), `components/tasks/task-page.tsx:147-162`, tests beside each

- [ ] **Step 1–4**
  - A subscription harness hides the cost column. Today it shows "$0.00" on one page and "–" on another.
  - The browser limits, the price per browser minute and the egress proxy move from `components/settings/settings-page.tsx:21-29` to a new page `/settings/browsers` (`BrowsersSection`, with a menu entry in `components/settings/settings-layout.tsx`). Task 8.3's test covers that the main page no longer shows them.
  - The four task header buttons get labels at 1280 px and wider, and a tooltip below that.

  Commit `fix(web): no cost column on a subscription, and labelled task header buttons`.

---

# Part 11: The catalog entry and the card it makes (C1, C6, the entry's data, and the card quality gap)

### Task 11.1: Variables are filled (C1). It needs decision D1

`{{competitors}}` and `{{team_name}}` stay literal in every entry's charters.

- [ ] **Step 0: Stop if D1 is not decided.**
- [ ] **Step 1: Failing tests**
  - `packages/shared/src/api/solutions.test.ts`: an entry with a hole that no ask fills and no pick fills fails to parse.
  - `apps/server/src/services/solutions.test.ts`: after the competitors answer, the Analyst's charter reads the competitors. That is the pick-time-then-answer variant. Use the run-time variant if D1 says so.
- [ ] **Step 2–4: Implement per D1. `SolutionAsk.fills: SolutionVariable[]`. `team_name` is filled at pick time by the team name. Commit.**

### Task 11.2: `watch-competitors` data agrees with itself (run three section 5, the entry's data faults)

**Files:** `packages/shared/src/solutions/watch-competitors.ts`, test `the-twelve.test.ts`

- [ ] **Step 1: Failing tests**
  - The third KPI's `does` names the routine's days ("twice a week"), not "daily".
  - `what-changed` is not required.
  - `published-on` and `last-checked-on` are gone. The server knows both.
  - The stop `change-the-competitor-list` is removed. No code performs its act.
  - The Writer charter says "one card per competitor, kept current", matching `battlecard-craft`. It no longer says each version is a new work item.
  - The weekly review no longer asks for "questions sellers asked". Nothing reads where sellers talk.
  - Slack and Notion are optional. Slack's label is "Where sellers read".
- [ ] **Step 2–4: Edit the entry and run the shared suite. Commit** `fix: the battlecards entry's numbers, fields, stops and connections agree`.

### Task 11.3: A card says where we lose, and the Analyst checks it (the card quality gap)

Paperclip's cards opened with a decision line, compared the products in a table, and said where Hindsight loses. They also labelled inference and proposed a test. Hotsauce's cards were pricing-page summaries with no losses.

**Files:** `packages/skills-catalog/skills/battlecard-craft/SKILL.md`, `packages/shared/src/solutions/watch-competitors.ts` (Analyst charter), test `packages/skills-catalog` suite

- [ ] **Step 1: Write the method, not an example.** The skill must not contain a sample card (CLAUDE.md, "Prompts and skills"). It names the parts a card has, in order: the decision a buyer makes, where we win, where we lose, what a seller will hear and the answer, and what to test before you believe either side. It also says to label a judgment as a judgment.
- [ ] **Step 2: The Analyst charter adds: "Send back any card that does not say where we lose."**
- [ ] **Step 3: Run the skills and shared suites. Commit** `feat: a battlecard says where we lose, and the Analyst sends back one that does not`.

### Task 11.4: Connection slots name a real place (C6)

Ten entries have placeholder slots that render "Connect Your CRM" with no sign-in page: `book-qualified-meetings:231`, `grow-organic-traffic:256`, `keep-documentation-up-to-date:255`, `look-for-investment-opportunities:279`, `order-to-cash:242-245`, `process-vendor-invoices:250`, `run-social-media:259`, `screen-and-schedule-job-applicants:265`, `turn-visitors-into-customers:239`, `write-and-send-the-newsletter:232`.

- [ ] **Step 1: Failing test** in `the-twelve.test.ts`: every slot option has a `signInUrl` or the slot is optional with a job label ("Where your leads live").
- [ ] **Step 2–4: Give each slot one real default product and its sign-in page, or make it optional. Run the shared suite, commit** `fix: every connection slot names a place a person can sign in`.

---

# Part 12: The comparison, run four

### Task 12.1: Run it again against Paperclip

- [ ] **Step 1:** Delete the Hotsauce organization `memory-battlecards`. Archive Paperclip's `MEMA`. Do this after the person confirms.
- [ ] **Step 2:** Run the job from `2026-10-30-memory-battlecards-run-three.md` exactly, on Codex, in one browser, side by side. Make no code change during the run.
- [ ] **Step 3: Pass criteria for Hotsauce**

| Check | Pass |
| --- | --- |
| Recovery actions the product did not ask for | 0 |
| Cards in Published work | 3, each approved by the person on its review page |
| Duplicate or misfiled Battlecards | 0 |
| Every card says where Hindsight loses | yes |
| Rail, dashboard tile, board chip and overview count what waits on you | all equal, at every check |
| Every link in an agent comment opens what it names | yes |
| The board shows each card in the lane that matches its state | yes |

- [ ] **Step 4:** Write the result as section 9 of the run-three report, with times and both products' card counts. Commit `docs: memory battlecards, run four`.

---

## What this plan leaves out, on purpose

- **Model tiers per role (C4).** The harness default works under Codex today (Task 1.1 of the last plan). Tiers are a schema change across 14 entries for no failure seen in a run.
- **Ordering BEGINS by `after:` (the rest of C7).** Task 1.5 holds both BEGINS tasks until setup. The Writer still runs beside the Watcher, but it reads the answers. Order them only if run four shows the Writer racing the baseline.
- **A Task Board that lists tasks (D3).** Decided by D3. The default shows the blocked task on its card instead.
- **The dark theme of the mock.** A product decision, not a defect.
- **Screen widths below 1024 px.** The walkthrough did not test them.
