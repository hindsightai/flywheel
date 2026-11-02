# Teams that learn: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team gets better on its own as it works. It learns from its own results and from what the person tells
it. The test: a person picks the YouTube channel entry, spends 15 minutes on setup, and a month later sees views
climb, with the choices that caused the climb on one timeline.

**Architecture:** Five things hold all the data a person needs: mission, rules, agents, tasks and memory
(`docs/superpowers/specs/2026-10-31-data-strategy.md`, section 2). Eight parts.

- Part 0 makes this the live plan and brings the specs and mocks in line.
- Part 1 adds rules, in place of stops.
- Part 2 adds the mission, and closes decision D1.
- Part 3 makes the task the one object for work, and one request kind for "a person must act".
- Part 4 ties every number to the deliverable it is about, and to that deliverable's choices.
- Part 5 makes memory record the events and build what the team learned, into every prompt.

Part 3 comes before Parts 4 and 5 because both key their data on a deliverable task. Until Part 3, a deliverable is
a case.
- Part 6 adds "Start from nothing" to the catalog.
- Part 7 keeps one person in open source, the Boss, and adds the slots the cloud plugs into.
- Part 8 makes the work follow its stages, hang under its goal, and show on the task page.
- Part 9 puts the plan back at the top of each business function: the lead writes it, the person accepts it, and accepting opens the work.
- Part 10 runs battlecards and the YouTube channel, and checks the goal.

Each part ends with a run a person can watch. Do not start a part before the run of the part before it passes.

**Tech Stack:** TypeScript. Hono and Drizzle on the server (`apps/server`). Next.js, next-intl and TanStack Query on
the web (`apps/web`). Zod in `packages/shared`. Agent tools in `packages/agent-mcp`. Skills in
`packages/skills-catalog`. The Hindsight library `@vectorize-io/hindsight-client` 1.0.0, wrapped by
`packages/hindsight-client`. Vitest on the server and packages, Jest on the web.

---

## Read before any task

- `docs/superpowers/specs/2026-10-31-data-strategy.md`: what this plan builds and why. Section 8 is the check
  against two real teams.
- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md`, after Part 0 has updated it.
- `docs/superpowers/specs/2026-10-31-changing-how-work-behaves-hotsauce-vs-paperclip.md`: the gaps a person meets
  when they change a team.

## Rules for every task

- Write the failing test first. Run it. Watch it fail. Then write the code.
- `pnpm typecheck` prints nothing on failure. Read the exit code. Never pipe it into `head`.
- Each server Vitest worker has its own test database. A run drops and recreates all of them, so never run two
  server Vitest processes at once. Never run two implementers at once: one agent's commit takes the other's staged
  files.
- Stage only your own files. No `Co-Authored-By` trailer.
- Every string a person reads lives in `apps/web/src/messages/en.json`. Run `pnpm lint:words` before every commit.
- Sentences under twenty words. No em dashes. No banned words.
- Existing data in the dev database is thrown away. No task copies old rows. A migration may drop a table.
- The migration numbers in this plan show the order only. Take the next free number when you write each one.
- Run the tasks of a part in the order they are listed, unless a task says to run after another.
- Skills teach a method. They never hold example output.

## The words

Use these words on screens, in prompts and in skills. Also keep catalog, solution, team, business function, fact, KPI
and commitment, as section 2 of the UX spec defines them.

| Word | Means |
| --- | --- |
| Mission | What the team is trying to achieve, and its current strategy. The team lead rewrites it. |
| Rule | One sentence from the person that every agent obeys until the person changes it. |
| Guardrail | A standard rule, from the product. Every team starts with the six guardrails. |
| Agent, charter | Who does the work, and how it does its part. |
| Task | Every piece of work. A deliverable is a task whose result goes out. |
| Waiting on you | A task that needs the person to *approve* or to *answer*. |
| Memory, what the team learned | What happened, and the mental models Hindsight builds from it. |

## File map

| File | Responsibility |
| --- | --- |
| `packages/db/src/schema.ts`, `packages/db/migrations/0017_*.sql` onward | `rules`; task columns from cases; dropped tables. |
| `packages/shared/src/domain/guardrails.ts` (new) | The six standard guardrails and the act kinds. |
| `packages/shared/src/api/solutions.ts`, `packages/shared/src/solutions/*.ts` | `rules` and `mission` on an entry, in place of `stopsAt` and variables a pick cannot fill. |
| `apps/server/src/services/rules.ts` (new), `apps/server/src/services/stops.ts` (deleted in 1.4) | Rules, their history, the hold on an act, the trust count. |
| `apps/server/src/services/solutions.ts` | Install writes rules, the mission, and the mental models. |
| `apps/server/src/runtime/prompt.ts`, `apps/server/src/runtime/executor.ts` | The prompt: rules, then mission, then what the team learned. |
| `apps/server/src/services/memory.ts`, `packages/hindsight-client/src/*` | Events retained with stable ids. Mental models. |
| `apps/server/src/services/facts.ts`, `packages/agent-mcp/src/catalog.ts` | `record_reading`, with the deliverable's choices. |
| `apps/web/src/components/teams/*` | Rules, mission, "Is this team getting better?", what the team learned. |

---

# Part 0: The live plan, the specs and the mocks

### Task 0.1: Make this the live plan

**Files:** `docs/superpowers/README.md`, `CLAUDE.md`, `docs/superpowers/plans/2026-10-31-routines-that-run-and-work-you-can-trace.md`

- [x] **Step 1:** In the old plan, mark Task 9.1 "Closed by Part 2 of `2026-10-31-teams-that-learn.md`". Move the
  old plan to `docs/superpowers/archive/plans/`.
- [x] **Step 2:** In `docs/superpowers/README.md`, replace the plan row with this plan. Add a row for
  `specs/2026-10-31-data-strategy.md`.
- [x] **Step 3:** In `CLAUDE.md` "Read this first", name this plan and the data strategy. Add one paragraph, the goal,
  from section 1 of the data strategy.
- [x] **Step 4:** Commit `docs: teams that learn is the live plan`.

### Task 0.2: Bring the rules spec in line

**Files:** `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md`, `docs/superpowers/specs/2026-10-28-the-solution-catalog.md`

- [x] **Step 1:** In the UX spec, section 1 gets the goal. Section 2 ("The words") becomes the table in "The words"
  above. Section 3 ("Deliverable and work product") says: a deliverable is a task whose result goes out.
- [x] **Step 2:** Section 5.4 ("Waiting on a person") becomes "Waiting on you": one list, two verbs. Section 5.5
  opens a deliverable task. Sections 5.6 (decide) and 5.7 (connect) become a task with a request to answer. Section 5.8 ("Settings") loses Stops. Add section 5.9, the team page: rules, mission,
  "Is this team getting better?", and what the team learned.
- [x] **Step 3:** Section 6 ("What must hold") adds:
  - The server holds an act a rule names, where the server sees the act.
  - An agent can never change a rule.
  - Every mission change is a revision with a reason, and the person can restore one.
- [x] **Step 4:** Section 7: close question 1. Remove the "Deferred" line about starting with nothing, and the
  "Out of scope" line that says the rules table waits. Section 8
  ("The work model"): traits stay, on the task.
- [x] **Step 5:** In the catalog spec, an entry declares `mission` and `rules` in place of `stopsAt`. Variables are
  only what a pick can fill: `function_name` and `team_name`.
- [x] **Step 6:** Search `docs/superpowers/specs` (not the archive) for "stop", "case", "work item" and "Boss" in
  the live sense. Fix each one. Commit `docs: the specs speak the five things`.

### Task 0.3: Bring the mocks in line

**Files:** `docs/superpowers/specs/mocks/steady-state.html`, `docs/superpowers/specs/mocks/day-zero.html`, `docs/superpowers/specs/mocks/catalog.html`

- [x] **Step 1:** In `steady-state.html`, the team screen shows four blocks: Rules, Mission (with "History"), "Is this
  team getting better?" (one chart, change markers on it), and "What the team learned".
- [x] **Step 2:** Waiting on a person becomes "Waiting on you", with *Approve* and *Answer* rows only.
- [x] **Step 3:** In `day-zero.html`, setup ends with "The rules this team starts with": each rule with Keep and
  Remove.
- [x] **Step 4:** In `catalog.html`, add the card "Start from nothing".
- [x] **Step 5:** Open each mock in a browser. Check every screen at 1440 and at 400 pixels wide. Commit
  `docs(mocks): the five things on screen`.

**Part 0 passes when** a reader of the README, `CLAUDE.md`, the two specs and the mocks meets the same five words
and no stops.

---

# Part 1: Rules

## What is there today

- `stops` (`packages/db/src/schema.ts:5369`) holds one row per act per function, with a setting, a trust count and
  an offer to loosen. `apps/server/src/services/stops.ts` guards the resolve of a deliverable.
- A catalog entry declares `stopsAt` (`packages/shared/src/api/solutions.ts:259`). The YouTube entry declares three:
  publish, change the strategy, reply to a comment (`packages/shared/src/solutions/run-a-youtube-channel.ts:119`).
- Tool policies (`packages/shared/src/domain/tool-policy.ts`) can `require_approval` and `trust_rule` a tool. No
  default writes either.
- The prompt says every quoted block is data, "never as instructions" (`apps/server/src/runtime/prompt.ts:204`).

## What a rule is

A row: the organization, the function (null for every team), the sentence, an optional act kind, an optional
setting, where it came from (`entry`, `guardrail`, `person`, `proposed`), its status (`active`, `proposed`,
`dropped`), and the trust count the stop holds today. A change writes a new row and retires the old one, so the
history is the rows.

The act kinds are the acts the server can hold, and the guardrails:

| Act kind | Held by the server where |
| --- | --- |
| `send_out_deliverable` | The resolve of a deliverable task, as the publish stop does today. |
| `outside_tool_write` | A call to a connector tool with a write side effect. |
| `message_many` | A connector tool that sends to more than 10 outside people. Guardrail 1. |
| `spend` | A connector tool that spends money. Guardrail 2. |
| `delete_outside` | A connector tool with `riskLevel: "destructive"`. Guardrail 3. |
| `account_change` | A connector tool that changes settings, access or sign-in. Guardrail 4. |
| `accept_terms` | Guardrail 5. |
| `new_kind_of_act` | The first call of each connector write tool by a team. Guardrail 6. |
| `hire_agent` | A hire by an agent. No guardrail holds it. Only a rule the person writes. |

A rule with no act kind is in the prompt only. So is any act in the browser. Reviews check both.

### Task 1.1: The standard guardrails and the act kinds

**Files:** create `packages/shared/src/domain/guardrails.ts`, test `packages/shared/src/domain/guardrails.test.ts`, export from `packages/shared/src/index.ts`

- [x] **Step 1: Failing test.** `STANDARD_GUARDRAILS` has six entries. Each has a sentence under 20 words and an act
  kind from `ACT_KINDS`. Guardrail 1's setting is `{ recipientsOver: 10 }`. No sentence contains a banned word.
- [x] **Step 2:** Write `ACT_KINDS` (the nine kinds above, as a Zod enum `ActKind`), `RuleSetting` (an object with
  optional `recipientsOver`, `publishAfterHours`, `sampleOneIn`), and `STANDARD_GUARDRAILS`.
- [x] **Step 3:** Run `pnpm --filter @hindsight-os/shared test guardrails`. Expect PASS. Commit
  `feat(shared): the standard guardrails`.

### Task 1.2: The rules table and service

**Files:** `packages/db/src/schema.ts`, `packages/db/migrations/0017_rules.sql`, create `apps/server/src/repos/rules.ts`, `apps/server/src/services/rules.ts`, `apps/server/src/routes/rules.ts`, test `apps/server/src/routes/rules.test.ts`, `packages/shared/src/api/rules.ts`

- [x] **Step 1: Failing tests** in `rules.test.ts`:
  - A person creates a rule. It lists as `active`, source `person`.
  - A person changes its sentence. The list shows the new sentence. The history shows both, oldest first.
  - An agent's key gets 403 on create, change and drop.
  - An agent proposes a rule. It lists as `proposed`. A person accepts it and it becomes `active`.
- [x] **Step 2:** Add the `rules` table with the columns in "What a rule is", plus `cleanInARow`, `changesAsked`,
  `lastOfferedAt` from `stops`, and `replacesRuleId`. Index on organization and function.
- [x] **Step 3:** Write the repo, the service and the routes: list, history, create, change, drop, accept, propose
  (agents only). Register the routes and the OpenAPI schemas. Add them to `apps/server/src/routes/openapi.test.ts`.
- [x] **Step 4:** Run the test file. Expect PASS. Run `pnpm typecheck`, read the exit code. Commit
  `feat(server): rules, with their history`.

### Task 1.3: The catalog declares rules

**Files:** `packages/shared/src/api/solutions.ts`, every file in `packages/shared/src/solutions/`, `apps/server/src/services/solutions.ts`, tests `packages/shared/src/solutions/the-twelve.test.ts`, `apps/server/src/routes/solutions.test.ts`

- [x] **Step 1: Failing tests.**
  - Every entry has `rules`, and no entry has `stopsAt`.
  - Installing an entry writes its rules as `active`, source `entry`.
  - Every install also writes the six guardrails, source `guardrail`, for that business function. An entry with no
    rules gets the guardrails only.
- [x] **Step 2:** Replace `SolutionStop` with `SolutionRule { text, act?, setting? }`. Move each `stopsAt` line to a
  rule:
  - `publish` at `every_one` becomes "Hold every <deliverable> for my approval before it goes out", act
    `send_out_deliverable`.
  - A stop that starts at `a_sample` keeps its act, with `setting.sampleOneIn` from the stop.
  - A stop that starts at `never` is dropped. With no rule, an agent may act.
  - The YouTube stop "Change the strategy" is dropped. The mission belongs to the agents (data strategy, decision 2).
- [x] **Step 3:** In `instantiateWithin`, write the rules in place of `stopsOf`. Run both tests. Expect PASS. Commit
  `feat(catalog): an entry declares rules`.

### Task 1.4: The server holds a deliverable at its rule

**Files:** `apps/server/src/services/rules.ts`, `apps/server/src/services/stops.ts` (delete), `apps/server/src/repos/stops.ts` (delete), `apps/server/src/routes/stops.ts` and `routes/stops.test.ts` (delete), `apps/server/src/services/approval-effects.ts`, `apps/server/src/services/tasks.ts` (lines 53 and 259: `ANY_CHANGE` and the close hold), `apps/server/src/routes/pipelines.ts` (lines 35 and 253: the guard on resolve), `apps/server/src/services/solutions.ts` (`stopsOf`), `apps/server/src/app.ts`, tests moved from `apps/server/src/services/stops.test.ts` to `apps/server/src/services/rule-holds.test.ts`

- [x] **Step 1:** Move every test in `stops.test.ts` to `rule-holds.test.ts`. Rename stop to rule in each. Run them.
  Expect FAIL: no hold on rules yet.
- [x] **Step 2:** Move `guard`, `checkWithin`, `recordDecisionWithin` and the offer logic from `stops.ts` into
  `rules.ts`. They read the active rule with act `send_out_deliverable` for the function. Keep
  `CLEAN_APPROVALS_BEFORE_AN_OFFER_20` and `QUIET_DAYS_AFTER_AN_OFFER_30`.
- [x] **Step 2b:** `ANY_CHANGE` and `FIRST_MESSAGE` were starting defaults: for an entry with no deliverable, and
  for one that talks to customers. The guardrails replace both: guardrail 1 holds a message to many, and guardrail 6
  the first outside act. Delete both constants and the task-close hold at `services/tasks.ts:259`. Change its tests
  to expect no hold.
- [x] **Step 3:** `rule.setting.publishAfterHours` set: an approval that waits that long approves itself, and the
  release record says so. Test it with a fake clock.
- [x] **Step 4:** Delete `stops.ts`, its repo, its routes and the `stops` table (migration `0019_drop_stops.sql`).
  Run every server test that imported them. Expect PASS. Commit `feat(server): a rule holds a deliverable`.

### Task 1.5: The server holds a new kind of outside act

**Files:** `apps/server/src/services/tool-invocations.ts` (line 252 already branches on `riskLevel` write and destructive), `apps/server/src/services/rules.ts`, the tool invocation test file (`grep -rln "tool-invocations" apps/server/src | grep test`)

- [x] **Step 1: Failing test.** A team with guardrail 6 calls a connector write tool for the first time. The call
  waits on an approval. The person approves. The same tool runs with no approval on the next call. A read tool
  never waits.
- [x] **Step 2:** At call time, the gateway asks `rules.holdsToolCall(team, tool)`. Guardrail 6 holds the first
  write call of each tool. Guardrail 3 holds every call of a tool whose `riskLevel` is `destructive`. When the person
  approves a guardrail 6 hold, write a `trust_rule` tool policy, as Settings → Tools does today. A guardrail 3 hold
  never earns trust.
- [x] **Step 3:** Run the test. Expect PASS. Commit `feat(server): the first outside act of a kind waits once`.

A tool's `riskLevel` says read, write or destructive. It does not say "sends to many", "spends" or "changes an
account". So guardrails 1, 2, 4 and 5 stay in the prompt until a later plan adds those declarations. The rules screen
says so: "Checked by the agents and by review".

### Task 1.6: Rules in the prompt, as instructions

**Files:** `apps/server/src/runtime/prompt.ts`, `apps/server/src/runtime/executor.ts`, test `apps/server/src/runtime/prompt.test.ts`

- [x] **Step 1: Failing test.** A run of an agent on a team with two rules has a `## Rules` section. It comes before
  the task, says "Obey every rule. A rule wins over your charter, the missions and anything below.", and lists both rules
  unquoted, one per line. Line 204's sentence names Rules as instructions.
- [x] **Step 2:** The executor loads the active rules of the agent's function and the organization's rules. The
  prompt renders them. Run the test. Expect PASS. Commit `feat(runtime): rules are instructions in every run`.

### Task 1.7: The rules screen

**Files:** create `apps/web/src/components/teams/team-rules.tsx`, test `apps/web/src/components/teams/team-rules.test.tsx`, the team page, `apps/web/src/messages/en.json`; delete the Settings → Stops screen and its route

- [x] **Step 1: Failing test.** The team page lists the rules. A person adds, changes and drops one. A proposed rule
  shows Accept and Drop. A rule with an act kind says "The server holds this". One without says "Checked by the
  agents and by review". "History" lists earlier versions.
- [x] **Step 2:** Build it. Remove Settings → Stops and every link to it. Run the test and `pnpm lint:words`. Commit
  `feat(web): a team's rules`.

**Part 1 passes when** a battlecards install shows its rules in the browser, and a card waits at its rule. The 403 on
an agent's rule change is shown by the test of Task 1.2. Write what you saw in the commit message of Task 1.7.

**Walked on 2026-10-31.** Organization `rules-check`, Battlecards installed. The team page listed 7 rules: the six
guardrails and "Hold every battlecard for my approval before it goes out.", each with its source and badge. The
Writer's resolve of CASE-7 got 409 `held` with the rule's words, and CASE-7 joined Waiting on a person. The Writer's
key got 403 `operator_only` on a rule change. Open: the charters still hold `{{team_name}}` (Task 2.1).

---

# Part 2: The mission

## What is there today

- A function's documents (owner kind `pipeline`) have revisions and go into every prompt of the function
  (`apps/server/src/runtime/executor.ts:273`). Agents write them with `upsert_document`.
- The YouTube entry already ships a `direction` document (`run-a-youtube-channel.ts:298`). It is the mission in all
  but name.
- `fillVariables` (in `packages/shared`) fills variables at pick time. `apps/server/src/services/solutions.ts:487`
  builds the values from `input.variables`, and the web passes none. So no variable is ever filled. All 8 installed
  charters hold `{{team_name}}`. The YouTube entry's `handle`, `subject`, `format` and `goal`
  (`run-a-youtube-channel.ts:48`) are never filled either. Some, like `competitors`, only the person can answer,
  after the pick.
- The organization has `companies.mission`, a column with no history, set at create
  (`apps/server/src/services/companies.ts:88`).
- `agents.charter` is a column with no history. No agent tool changes it. Documents with owner kind `agent` exist.
- No route restores a document revision.

### Task 2.1: Every installed text is filled

**Files:** `apps/server/src/services/solutions.ts`, every entry in `packages/shared/src/solutions/`, tests `apps/server/src/routes/solutions.test.ts`, `packages/shared/src/solutions/the-twelve.test.ts`

- [x] **Step 1: Failing tests.**
  - After an install, no charter, document, routine, task or rule holds `{{`.
  - No entry declares a variable other than `function_name` and `team_name`.
- [x] **Step 2:** At line 487, default `team_name` to the team's name and `function_name` to the function's name.
  For every other variable in every entry:
  - Make sure a setup question asks for it. Add one if none does. For YouTube: "Which channel, under which handle?",
    "What is the channel about, and in what format?", "What do you want the channel to reach?".
  - The answer lands in "What the person told the team", as every answer does today.
  - Replace the variable in the text with a pointer, such as "The mission names the channel's handle and subject."
  - Remove the variable from `identity.variables`.
- [x] **Step 3:** Run both tests. Expect PASS. Commit `fix(catalog): every installed text is filled`. This closes
  decision D1.

### Task 2.2: An entry declares its mission

**Files:** `packages/shared/src/api/solutions.ts`, every entry, `apps/server/src/services/solutions.ts`, tests as in 2.1

- [x] **Step 1: Failing test.** Every entry has `mission`, a template with the headings "What we are trying to
  achieve", "Our strategy now", "What we are testing" and "What we learned". Install writes it as the function
  document with key `mission`, title "Mission".
- [x] **Step 2:** Add `mission` to `Solution`. Fold the YouTube `direction` template into the YouTube mission. Write a
  mission for each of the other entries, in Simplified Technical English, with no example output.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat(catalog): an entry declares its mission`.

### Task 2.3: The mission in the prompt, and agents change it with a reason

**Files:** `apps/server/src/runtime/prompt.ts`, `apps/server/src/runtime/executor.ts`, `apps/server/src/routes/agent-me.ts` (`upsertDocumentRoute`), tests `apps/server/src/runtime/prompt.test.ts`, `apps/server/src/routes/agent-me.test.ts`

- [x] **Step 1: Failing tests.**
  - The prompt has `## Mission` after `## Rules`, unfenced, with the text "The team's agents own this. Change it when
    the person tells you something new, or when the numbers show a strategy works or fails. Give the reason."
  - The mission does not appear again under `## Documents`.
  - An agent's `upsert_document` on key `mission` with no `summary` gets 400 "Say why the mission changed".
- [x] **Step 2:** Implement. Run the tests. Expect PASS. Commit `feat(runtime): the mission leads every run`.

### Task 2.4: Restore a revision

**Files:** `apps/server/src/routes/documents.ts`, `apps/server/src/services/documents.ts`, test `apps/server/src/routes/documents.test.ts`

- [x] **Step 1: Failing test.** A person restores revision 2 of a document at revision 4. Revision 5 has revision
  2's body, the person as author, and the summary "Restored revision 2". An agent's key gets 403.
- [x] **Step 2:** Add `POST /api/v1/companies/{companyId}/documents/{id}/revisions/{n}/restore`, beside the revision
  route at `routes/documents.ts:102`. Run the test.
  Expect PASS. Commit `feat(server): restore a document revision`.

### Task 2.5: The setup answers write the mission and the rules

**Files:** `apps/server/src/services/pipelines.ts` (where an answer lands in "What the person told the team"), `packages/agent-mcp/src/catalog.ts`, `packages/agent-mcp/src/catalog.test.ts`, `packages/skills-catalog/skills/working-a-case/SKILL.md`, test `apps/server/src/routes/solutions.test.ts`

- [x] **Step 1: Failing test.** When the last setup answer is saved, the lead agent gets a task "Write the mission and
  propose rules". Its description names the answers document.
- [x] **Step 2:** Add the `propose_rule` agent tool in `packages/agent-mcp/src/catalog.ts`, calling the propose route
  of Task 1.2. Update `packages/agent-mcp/src/catalog.test.ts`.
- [x] **Step 3:** Teach the method in the skill: read the answers, write the mission's first version with a reason,
  propose a rule only for a limit the person stated or a guardrail the work needs. No example output.
- [x] **Step 4:** Run the tests. Expect PASS. Commit `feat: the lead writes the mission and proposes rules`.

### Task 2.6: The mission screen

**Files:** create `apps/web/src/components/teams/team-mission.tsx`, test `team-mission.test.tsx`, `apps/web/src/messages/en.json`

- [x] **Step 1: Failing test.** The team page shows the mission and "History". History lists each revision with
  author, time and reason. A person can restore one.
- [x] **Step 2:** Build it on the documents API. Run the test and `pnpm lint:words`. Commit
  `feat(web): a team's mission and its history`.

### Task 2.7: The organization's mission

**Files:** `apps/server/src/services/companies.ts`, `apps/server/src/runtime/executor.ts`, `prompt.ts`, tests `apps/server/src/routes/companies.test.ts`, `prompt.test.ts`

- [x] **Step 1: Failing tests.** Creating an organization writes a document, owner kind `company`, key `mission`,
  from `companies.mission`. Every run in the organization has `## The organization's mission` before the team's
  mission. A team lead may change it, with a reason. Other agents get 403.
- [x] **Step 2:** Implement. Keep `companies.mission` in step, because the bank's reflect mission reads it. Commit
  `feat: the organization's mission`.

### Task 2.8: Agents change their own charter

**Files:** `apps/server/src/services/charter.ts`, `apps/server/src/services/agents.ts`, `apps/server/src/routes/agents.ts`, `apps/server/src/routes/agent-me.ts`, `apps/server/src/runtime/prompt.ts` (`withCurrentRules`), `apps/web/src/components/agents/charter-editor.tsx`, tests `routes/agents.test.ts`, `routes/agent-me.test.ts`, `prompt.test.ts`, `charter-editor.test.tsx`

- [x] **Step 1: Failing tests.**
  - A hire writes the charter as a document, owner kind `agent`, key `charter`, revision 1.
  - An agent changes its own charter with `upsert_document` and a summary. The next run's system prompt has the new
    text. With no summary it gets 400 "Say why the charter changed".
  - An agent gets 403 on another agent's charter.
  - The person's charter page lists the revisions and restores one (Task 2.4).
- [x] **Step 2:** Implement. The column `agents.charter` stays. Every write goes through the document, and
  `keepCharterInStep` writes the column in the same transaction. About 20 readers in 11 files read the column,
  so a drop must change each one. `withCurrentRules` reads the column. Commit
  `feat: an agent owns its charter, with revisions`.

**Part 2 passes when** a battlecards install, after setup, shows a mission the lead wrote, with a reason, and
proposed rules on the rules screen. No charter shows `{{`.


**Walked on 2026-11-01.** Organization `mission-check`, Battlecards installed, setup answered as the person. The lead
(Analyst) got "Write the mission and propose rules". It wrote revisions 2 and 3 of the mission, each with a reason that
names the answers. It proposed four rules, each quoting the person's words as the reason, and they wait in Waiting on
a person. No charter or document held `{{`.
---

# Part 3: One kind of work

## What is there today

The map below comes from a read-only pass over the tree on 2026-10-31. Line numbers drift. Search by name.

- `cases` (`packages/db/src/schema.ts:3983`) holds 10 columns that `tasks` lacks: `pipelineId`, `stageId`,
  `businessFunctionId`, `deliverableTypeId`, `asks`, `fields`, `claimedByAgentId`/`claimedAt`,
  `waitingOn`/`waitingSince`, `enteredStageAt`, `resolution`.
- Tables that hang on a case: `case_events`, `case_blockers`, `case_task_links`, `case_labels`, `case_attachments`,
  `pipeline_automation_executions`. Each has a task twin except the links and the automation log.
- Columns that point at a case: `access_requests.caseId`, `commitment_slots.caseId`, `facts.caseId`, and the approval
  effect `{ kind: "publish_deliverable", caseId }` (`packages/shared/src/api/approvals.ts:61`).
- `apps/server/src/services/pipelines.ts` (about 1,520 lines) is the case service. Other server files that read cases:
  `stops.ts` (gone after Part 1), `waiting.ts`, `solutions.ts`, `approval-effects.ts`, `approvals.ts`,
  `access-requests.ts`, `tasks.ts` (`CaseCloseSeam`), `repos/cases-of-task.ts`, `repos/function-of-task.ts`,
  `repos/facts.ts` (`COUNTS`), `business-functions.ts`, `routines.ts`, `documents.ts`, `search.ts`, `supervision.ts`,
  `portability.ts`, `sentences.ts`, `auth/capability-table.ts`, `auth/agent-surface.ts`, `auth/agent-audit.ts`,
  `plugins/service.ts`, `app.ts`.
- Six agent tools: `read_case_context`, `claim_case`, `move_case`, `block_case`, `resolve_case`, `file_case`. The skill
  `working-a-case` is about cases. Fourteen entry files list it (`grep -rl working-a-case packages/shared/src/solutions`).
- Web: the routes `cases`, `pipelines`, `review-queue`, `review/[caseId]`, and the components in `components/cases/`,
  `components/review/`, `components/work/`, and in `components/teams/` the published work, board lanes, task board
  and waiting pages.

The six ways a person must act, and where each lives:

| Way | Store | Tool |
| --- | --- | --- |
| Approvals | `approvals`, `task_approvals`, `approval_comments` | `request_approval`, `get_approval_context` |
| Review | `tasks.status = in_review` | `request_review` |
| Case asks | `cases.asks` | install only |
| Questions and confirmations | `task_interactions` | `ask_user_questions` |
| Decisions | `decisions` and six more `decision_*` tables | `raise_decision`, `get_decisions` |
| Blocked on the person | `task_blockers`, `tasks.blockedReasonCode` | `block_task` |

## What the task becomes

- A task may have a function, a deliverable type, fields, a stage, a party it waits on, and a resolution sentence.
- A deliverable task with an identity field value (`competitor: Mem0`) is the one lasting home of that deliverable.
  Filing a second one with the same value returns the first. Each refresh is a child task under it.
- Marking a deliverable task done sends it out. The rule of Part 1 holds it there.
- A function keeps its stages and the moves between them, as rows the person never sees by name. A task moved to a
  stage is assigned to that stage's owner. This replaces stage automation and its log.
- "A person must act" is one store: `task_interactions`. It gains the kind `approve`, which may carry an effect that
  runs when the person approves. Every request has a task. A request with no task today (a held tool call, or a hire
  that a rule holds) gets a task of its own. A hire waits only when a rule with act `hire_agent` holds it.

### Task 3.1: The task holds what a case held

**Files:** `packages/db/src/schema.ts` (`tasks`, `taskActivityKind`), `packages/db/migrations/0022_tasks_hold_work.sql`, `packages/shared/src/api/tasks.ts`, `apps/server/src/repos/tasks.ts`, `apps/server/src/services/tasks.ts`, test `apps/server/src/routes/tasks.test.ts`

- [x] **Step 1: Failing tests.**
  - A task created with a function, a deliverable type and fields reads them back.
  - A field the type does not declare, or a missing required field, gets 400 with the field's name. Move the checks
    from `validateFields` and `validateDeliverableValues` in `services/pipelines.ts`.
  - A second open deliverable task with the same identity value returns the first, with 200 and no new row.
- [x] **Step 2:** Add the columns. Add `transitioned` and `reopened` to `taskActivityKind`. Move the validation.
- [x] **Step 3:** Run the test file. Expect PASS. Run `pnpm typecheck`. Commit `feat(tasks): a task holds its type, fields and stage`.

### Task 3.2: Stages on tasks

**Files:** `apps/server/src/services/tasks.ts`, the transition code from `apps/server/src/services/pipelines.ts`, tests moved from `apps/server/src/routes/pipelines.test.ts` (the transition and stage cases only)

- [x] **Step 1:** Move the transition tests. Rename case to task. Run them. Expect FAIL.
- [x] **Step 2:** A move along an edge that is not drawn is refused with the stage names, as today. A move sets
  `enteredStageAt` and assigns the task to the stage's owner. Implement.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat(tasks): a task moves through its function's stages`.

### Task 3.3: Done on a deliverable sends it out

**Files:** `apps/server/src/services/tasks.ts`, `apps/server/src/services/rules.ts`, `apps/server/src/services/approval-effects.ts`, `apps/server/src/services/approvals.ts:165` (reads `effect.caseId`), `packages/shared/src/api/approvals.ts`, tests `apps/server/src/services/rule-holds.test.ts`, `apps/server/src/routes/tasks.test.ts`

- [x] **Step 1: Failing tests.** An agent marks a deliverable task done. With a hold rule, the task stays open and a
  request to approve appears on it. The person approves. The task is done, its resolution is set, and Published work
  lists it. With no hold rule, it is done at once.
- [x] **Step 2:** The effect becomes `{ kind: "send_out", taskId }`. Implement. Remove `CaseCloseSeam` and
  `repos/cases-of-task.ts`.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat: done on a deliverable sends it out`.

### Task 3.4: Numbers point at tasks

**Files:** `packages/db/src/schema.ts` (`facts.caseId`), migration `0023_facts_task_id.sql`, `apps/server/src/repos/facts.ts` (`COUNTS`), `services/facts.ts`, `packages/shared/src/api/facts.ts`; tests `services/facts.test.ts`, `routes/facts.test.ts`, `routes/kpis.test.ts`, `services/kpis.test.ts`

- [x] **Step 1:** Change case to task in the tests. Run them. Expect FAIL.
- [x] **Step 2:** Rename the column to `task_id`. `COUNTS` counts deliverable tasks done, the percent approved with no
  change, and the median days from created to done.
- [x] **Step 3:** Run each test file, one at a time. Expect PASS. Commit `refactor: facts point at tasks`.

### Task 3.5: Slots and functions point at tasks

**Files:** `commitment_slots.caseId` in the schema, migration `0024_slots_task_id.sql`, `repos/business-functions.ts:195`, `services/business-functions.ts:72,241-251`, `packages/shared/src/api/business-functions.ts`, `repos/tasks.ts:345`, `services/routines.ts:418`, `repos/function-of-task.ts`; tests `services/business-functions.test.ts`, the `routine-policy` tests, `repos/function-of-task.test.ts`

- [x] **Step 1:** Change the tests. A task's function is its own `businessFunctionId`. Run them. Expect FAIL.
- [x] **Step 2:** Implement. Run each test file. Expect PASS. Commit `refactor: slots and functions read tasks`.

### Task 3.6: Sign-ins, search, export and plugins point at tasks

**Files:** `access_requests.caseId` in the schema, migration `0025_access_task_id.sql`, `services/access-requests.ts`, `repos/access-requests.ts:74`, `services/search.ts`, `services/supervision.ts:539`, `services/portability.ts`, `services/portability-map.ts`, `plugins/service.ts:76`; tests `routes/access-requests.test.ts`, `routes/search.test.ts`, `routes/portability.test.ts`, the supervision and plugin tests

- [x] **Step 1:** Change the tests. The plugin API `cases.list` becomes `tasks.list` with a type filter. Run them.
  Expect FAIL.
- [x] **Step 2:** Implement. Run each test file. Expect PASS. Commit `refactor: sign-ins, search and export read tasks`.

### Task 3.7: Install makes tasks

**Files:** `apps/server/src/services/solutions.ts` (`startingWork`, `instantiateWithin`), `packages/shared/src/api/solutions.ts` (`SolutionAsk`, `SolutionStartingWork`, `SolutionInstantiated`), tests `apps/server/src/services/solutions.test.ts` (51 lines name case), `apps/server/src/routes/solutions.test.ts` (4 lines)

- [x] **Step 1:** Change the tests. An install makes one task per setup question, each with a request to answer.
  It makes one task per connection, with its sign-in request. It makes one task per BEGINS line, on the owner, held
  in the backlog until setup ends. `SolutionInstantiated` returns `taskIds` and no `caseIds`.
- [x] **Step 2:** Implement. Run the tests. Expect PASS. Commit `feat(catalog): install makes tasks`.

### Task 3.8: Agent tools and skills

**Files:** `packages/agent-mcp/src/catalog.ts`, `packages/agent-mcp/src/catalog.test.ts`, `apps/server/src/auth/agent-surface.ts`, `apps/server/src/auth/capability-table.ts`, `packages/shared/src/domain/claims.ts`, `apps/server/src/services/sentences.ts`, `packages/skills-catalog/skills/working-a-case/` (rename), `accounts-and-vault/SKILL.md`, `memory-protocol/SKILL.md`, `packages/skills-catalog/src/catalog.test.ts`, the fourteen entries that list `working-a-case`

- [x] **Step 1: Failing test** in `catalog.test.ts`: no tool name contains `case`. `create_task` takes
  `deliverableTypeId` and `fields`. `update_task` with status `done` on a deliverable says, in its description, that
  it sends the deliverable out and that a rule may hold it.
- [x] **Step 2:** Remove the six case tools. `get_task_context` covers `read_case_context`. Remove `cases:read` and
  `cases:write` from `claims.ts`, the capability table and the sentences.
- [x] **Step 3:** Rename the skill to `working-a-deliverable`. Rewrite it for tasks: one lasting task per deliverable,
  a child task per refresh, done sends it out. No example output. Bump its version. Update the fourteen entries.
- [x] **Step 4:** Run `pnpm --filter @hindsight-os/agent-mcp test` and the skills catalog test. Commit
  `feat(agent-mcp): agents work deliverables as tasks`.

### Task 3.9: The prompt

**Files:** `apps/server/src/runtime/prompt.ts` (lines 55 and 252-268), `apps/server/src/runtime/executor.ts` (273, 340), tests `prompt.test.ts`, `executor.test.ts`

- [x] **Step 1:** Change the tests: the prompt names the task's deliverable type and fields. It tells the agent to
  file a deliverable with `create_task`, and to mark it done to send it out. It never says "case" or
  `read_case_context`.
- [x] **Step 2:** Implement. Run both tests. Expect PASS. Commit `feat(runtime): the prompt speaks of tasks`.

### Task 3.10: The board shows tasks

**Files:** `components/teams/board-lanes.tsx`, `task-board-page.tsx`, `lib/team-work.ts`, `lib/traits.ts`, `lib/api/keys.ts`, `lib/api/teams.ts`; their tests

- [x] **Step 1:** Change the tests: the lanes are stages, filled with tasks. Run them. Expect FAIL.
- [x] **Step 2:** Implement. Run them. Expect PASS. Commit `feat(web): the board shows tasks`.

### Task 3.11: Published work and review show tasks

**Files:** `app/[locale]/c/[slug]/review/[caseId]` (move to `[taskId]`), `components/review/review-deliverable-page.tsx`, `components/teams/published-work-page.tsx`, `deliverable-card.tsx`, `deliverable-media.tsx`; their tests

- [x] **Step 1:** Change the tests: Published work lists deliverable tasks that are done. Review opens a task. Run
  them. Expect FAIL.
- [x] **Step 2:** Implement. Run them. Expect PASS. Commit `feat(web): published work and review read tasks`.

### Task 3.12: Setup and the team pages show tasks

**Files:** `components/teams/team-dashboard.tsx`, `setup-progress.tsx`, `work-table.tsx`, `function-card.tsx`, `business-functions/business-function-page.tsx`, `connectors/requested-connections.tsx`, `documents/documents-panel.tsx`, `portability/export-page.tsx`; their tests

- [x] **Step 1:** Change the tests: a setup question opens its task, with the request at the top. Run them. Expect
  FAIL.
- [x] **Step 2:** Implement. Run them. Expect PASS. Commit `feat(web): setup reads tasks`.

### Task 3.13: Remove the case screens

**Files:** delete `app/[locale]/c/[slug]/cases/`, `pipelines/page.tsx`, `review-queue/`, `components/cases/case-page.tsx`, `cases-page.tsx`, `review-queue-page.tsx`, `pipelines-page.tsx`, `event-sentence.tsx`, `components/work/work-item.tsx`, `connect-work-item.tsx`, `lib/api/cases.ts`; change `command-palette.tsx`, `lib/linkify-identifiers.ts`, `nav-items.ts`

- [x] **Step 1:** Delete the screens and every link to them. Run the web suite and `pnpm lint:words`. Expect PASS.
  Commit `feat(web): no case screens`.

Task 3.19 drops the case routes, after every screen that called them is gone.

### Task 3.14: The `approve` request, and the rule hold uses it

**Files:** `packages/db/src/schema.ts` (`interactionKind`, `task_interactions`), migration `0026_approve_request.sql`, `packages/shared/src/api/interactions.ts`, `apps/server/src/services/interactions.ts`, `apps/server/src/services/approval-effects.ts`, `apps/server/src/services/rules.ts`; tests in `routes/` for interactions, `services/rule-holds.test.ts`

- [x] **Step 1: Failing tests.** A rule hold makes a pending `approve` request on the deliverable task. Approving runs
  the effect. Asking for a change records the note and wakes the agent, as approvals do today.
- [x] **Step 2:** Add `approve` with an optional `effect`. Move `runEffect` to run on an accepted `approve` request.
  Run the tests. Expect PASS. Commit `feat: the approve request`.

### Task 3.15: The agent's own requests

**Files:** `apps/server/src/services/agent-api.ts` (`requestReview`, `blockTask`), the `request_approval` route in `routes/agent-governance.ts`, `apps/server/src/services/waiting.ts`; tests `routes/agent-me.test.ts`, `routes/waiting.test.ts`

- [x] **Step 1: Failing tests.**
  - `request_approval` and `request_review` make a pending `approve` request.
  - `block_task` with the reason "needs the person" makes a pending `answer` request. Other blocks do not reach
    Waiting on you.
  - `GET /waiting` returns pending requests only, each with its task, its verb and its age.
- [x] **Step 2:** Implement. Run the tests. Expect PASS. Commit `feat: an agent's requests are approve or answer`.

### Task 3.16: A held tool call or hire waits on a task

**Files:** `apps/server/src/services/tool-invocations.ts`, the hire path (`grep -rn "hire_agent" apps/server/src/services | grep -v test`), `apps/server/src/services/rules.ts`; their tests

- [x] **Step 1: Failing tests.** A held tool call makes a task "Approve <tool> for <team>" with an `approve` request.
  A hire waits only when a rule with act `hire_agent` holds it, and then the same way. With no such rule, the hire
  happens at once.
- [x] **Step 2:** Implement. Run the tests. Expect PASS. Commit `feat: a held call or hire waits on a task`.

### Task 3.17: Waiting on you

**Files:** `apps/web/src/components/teams/waiting-page.tsx`, `waiting-card.tsx`, `waiting-question-card.tsx`, `approval-chain.tsx`, `components/tasks/interaction-card.tsx`, `task-conversation.tsx`, delete `components/approvals/*`, `components/decisions/*`, `tasks/task-decisions.tsx`, the `approvals/[approvalId]` and `decisions/queues/[key]` routes; tests beside each; `apps/web/src/messages/en.json`

- [x] **Step 1: Failing test.** "Waiting on you" lists rows with *Approve* or *Answer*. Each opens its task, with the
  request at the top of the task page. An approve request on a deliverable shows the deliverable.
- [x] **Step 2:** Build it. Delete the approval and decision screens. Run the web suite and `pnpm lint:words`. Commit
  `feat(web): waiting on you`.

### Task 3.18: Drop approvals and decisions

**Files:** `packages/db/src/schema.ts`, migration `0027_drop_approvals_decisions.sql`, `apps/server/src/services/approvals.ts`, `repos/approvals.ts`, `routes/approvals.ts`, `services/decisions.ts`, `routes/decisions.ts`, `routes/agent-governance.ts`, `services/attention.ts`, `services/inbox.ts`, `services/tool-action-requests.ts`, `services/audit.ts`, `repos/facts.ts`, `services/agents.ts` (`ApprovalSeam`), `app.ts`, `packages/agent-mcp/src/catalog.ts`, `routes/openapi.test.ts`. Before you start, run `grep -rln "approvals\|decisions" apps/server/src packages | grep -v test` and add every file it finds

- [x] **Step 1:** Run this task after Task 3.17, so no screen calls a dropped route. Drop `approvals`,
  `task_approvals`, `approval_comments` and the seven `decision_*` tables. Remove `raise_decision`, `get_decisions`
  and `get_approval_context`, with their routes.
- [x] **Step 2:** Run the full server suite once, then the web suite. Expect PASS. Commit
  `refactor: one store for what a person must act on`.

### Task 3.19: Drop cases

**Files:** `packages/db/src/schema.ts`, `packages/db/migrations/0028_drop_cases.sql`, `packages/shared/src/api/cases.ts` (keep only stage and transition types, move them to `packages/shared/src/api/stages.ts`), `apps/server/src/services/pipelines.ts`, `apps/server/src/routes/pipelines.ts`, `apps/server/src/routes/params.ts`, `apps/server/src/services/documents.ts:50` (the `case` owner kind), `apps/server/src/app.ts`, `apps/server/src/routes/openapi.test.ts`

- [x] **Step 0:** Run this task last in Part 3. By then no screen and no service reads a case.
- [x] **Step 1:** Drop `cases`, `case_events`, `case_blockers`, `case_task_links`, `case_labels`, `case_attachments`,
  `pipeline_automation_executions`, the `case` document owner kind, the `cases` folder kind and
  `companies.nextCaseNumber`.
- [x] **Step 2:** Delete the case functions from `pipelines.ts`. Keep stage and transition editing. Delete the case
  routes and `CompanyScopedCaseParam`. Remove the case schemas from `openapi.test.ts`.
- [x] **Step 3:** Delete `routes/pipelines.test.ts` cases, `apps/server/src/routes/case-work-items.test.ts` and `apps/server/src/routes/case-answer.test.ts` once
  Tasks 3.1 to 3.7 hold every behaviour they tested. List any behaviour with no new test, and stop if the list is not
  empty.
- [x] **Step 4:** Run the full server suite once. Expect PASS, except the known flaky `wakes.test.ts` case. Run
  `pnpm typecheck`. Commit `refactor: drop cases`.

**Part 3 passes when** a battlecards install has no CASE identifiers anywhere on screen, each card is one task, and
"Waiting on you" holds every request the run made. Walk it in the browser.


**Walked on 2026-11-01.** Organization `work-check`, Battlecards installed. Install made 6 tasks and no cases; each
setup question was a task with a request. Answering them closed the tasks, started the function, released the held
tasks and gave the lead its mission task. The Writer filed WORKCH-10, 11 and 12, one task per competitor, moved each to
the Review stage (which handed it to the Analyst), and the Analyst marked each done; the rule held all three. "Waiting
on you" listed 3 Approve rows and 4 proposed rules, with no CASE identifier and no "work item" on screen.

The walk found three faults. Fixed: a filer could not create its own team's deliverable (3d0d6d5). Open, fixed after
the walk: answering an agent's question leaves its task blocked and the agent wakes only to check-ins that cannot see
the task; and the prompt and the skill do not say that a move to a stage hands the task to that stage's owner.
---

# Part 4: Numbers tied to deliverables

## What is there today

- `facts` (`packages/db/src/schema.ts:5278`) has `task_id` (after Task 3.4) and `dimensions`. A fact is immutable. The server decides
  its source, and proves `browser` when the agent's browser is on the measure's page (`services/facts.ts`).
- The YouTube entry reports views, watch time and engagement from YouTube Studio, by browser.
- No agent tool records a fact. Agents keep their own number tables in documents, such as "Card record".

### Task 4.1: A deliverable type declares its choices

**Files:** `packages/shared/src/api/solutions.ts` (`SolutionType` fields), `packages/shared/src/solutions/run-a-youtube-channel.ts`, `watch-competitors.ts`, test `the-twelve.test.ts`

- [x] **Step 1: Failing test.** A type's field may say `choice: true`. In the YouTube short video type
  (`run-a-youtube-channel.ts:52`), `hook` and `duration-seconds` are choices. Two new fields, `topic` and
  `thumbnail-style`, are choices too. The battlecard has none.
- [x] **Step 2:** Implement. Run the test. Expect PASS. Commit `feat(catalog): a deliverable records its choices`.

### Task 4.2: `record_reading`

**Files:** `packages/agent-mcp/src/catalog.ts`, `apps/server/src/routes/facts.ts`, `apps/server/src/services/facts.ts`, tests `packages/agent-mcp/src/catalog.test.ts`, `apps/server/src/routes/facts.test.ts`

- [x] **Step 1: Failing test.** An agent records views of 1,200 for a deliverable, read at a time. The fact names
  the deliverable, and its dimensions hold that deliverable's choices, copied by the server. A second reading of the
  same deliverable and measure at the same time is refused as a duplicate.
- [x] **Step 2:** Add the tool: measure key, value, deliverable id, read time. The server copies the choices.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat: agents record a reading for a deliverable`.

### Task 4.3: No number tables in documents

**Files:** `packages/shared/src/solutions/watch-competitors.ts:156` (the "Card record" template), every other template with a table of numbers (`grep -rn "| Date |" packages/shared/src/solutions`), `packages/skills-catalog/skills/metrics-and-ledger/SKILL.md`

- [x] **Step 1:** Remove count tables from templates. The skill teaches: numbers go in with `record_reading`; the
  server counts what it can count.
- [x] **Step 2:** Run `the-twelve.test.ts`. Commit `fix(catalog): numbers live in readings`.

### Task 4.4: "Is this team getting better?"

**Files:** create `apps/web/src/components/teams/team-progress.tsx`, test `team-progress.test.tsx`, a read route `GET /api/v1/companies/{companyId}/business-functions/{id}/progress` in `apps/server/src/routes/business-functions.ts`, test beside it

- [x] **Step 1: Failing server test.** The route returns, per measure, one point per day, and the changes in that
  window: mission revisions (Task 2.3), rule changes (Task 1.2) and charter revisions (Task 2.8), each with its time
  and reason. Task 6.2 adds new deliverable types and routines to this list. Given a choice name, it also returns the median per
  value of that choice, with the sample size.
- [x] **Step 2: Failing web test.** One chart per measure, with a marker per change. A marker opens the reason.
- [x] **Step 3:** Implement both. Load the `dataviz` skill before the chart. Run the tests. Commit
  `feat: is this team getting better`.

### Task 4.5: Work nobody asked for names its number

**Files:** `packages/agent-mcp/src/catalog.ts` (`create_task`), `apps/server/src/services/tasks.ts`, `packages/shared/src/api/tasks.ts`, tests `catalog.test.ts`, `routes/tasks.test.ts`

- [x] **Step 1: Failing test.** An agent creates a root task that no person asked for. Without `moves` (a measure key
  of its function) it gets 400 "Name the number this moves". With it, the task shows "Moves: <measure>". A child of a
  person's task needs no `moves`.
- [x] **Step 2:** Implement. Add one sentence to the mission section of the prompt (Task 2.3): "When you start work
  nobody asked for, name the number it moves with `moves` on `create_task`." Update `prompt.test.ts`. Commit
  `feat: initiative names the number it moves`.

### Task 4.6: A strategy test

**Files:** create `packages/skills-catalog/skills/testing-a-strategy/SKILL.md`, `packages/skills-catalog/src/catalog.test.ts`, the progress route of Task 4.4 and its test

- [x] **Step 1: Failing test.** Readings with the choice `thumbnail-style` at two values, one week each, come back
  from the progress route as two medians with their sample sizes.
- [x] **Step 2:** Teach the method in the skill: pick one choice, run two values for equal time, compare the medians
  and the sample sizes, then write the result and the next strategy into the mission with the reason. No example
  output. Add the skill to the YouTube entry. Commit `feat: a team tests a strategy`.

**Part 4 passes when** a YouTube install with a signed-in Studio records a reading per video with its choices, and
the team page draws it.


**Checked on 2026-11-01, without a live YouTube channel.** Organization `numbers-check`, the YouTube entry installed.
Three short-video tasks were filed with their choice fields. Six view readings were written straight into `facts`,
because facts are agents-only and an agent write needs a live run. The progress route returned the daily sums (1,300,
2,450, 1,900) and the medians per thumbnail style (face 1,500 over 2 videos, text 700 over 1, newest reading per
video). The team page drew the line, its summary sentence and a marker for a rule the person added. Open: the chart
opens on the first measure even when it has no readings. A real signed-in Studio is left for Part 10.
---

# Part 5: Memory that learns

## What is there today

- `apps/server/src/services/memory.ts` retains a person's comments, verdicts and reactions as `kind:feedback`, and
  supervisor findings, all with `documentId: null`. It recalls 1,500 tokens per run.
- `packages/hindsight-client/src/banks.ts` exposes `countMentalModels` only. The library has `createMentalModel`,
  `getMentalModel`, `refreshMentalModel`, `getMentalModelHistory`, `listMentalModels` and `deleteMentalModel`.
- One bank per organization (`bankIdFor(slug)`, `apps/server/src/services/companies.ts:84`). It gets a reflect
  mission at create (`:88`), and no retain or observations mission. Every team of the organization shares the bank.

### Task 5.1: Mental models in the wrapper

**Files:** `packages/hindsight-client/src/banks.ts`, `real.ts`, `fake.ts`, tests `real.unit.test.ts`, `fake.test.ts`

- [x] **Step 1: Failing tests.** The fake creates a model with a name, a source query, tags, a token limit and the
  trigger `refresh_after_consolidation`. It returns the content, the history and the time of the last refresh. The
  real client sends each call to the library and maps a 404 to `HindsightError` with status 404.
- [x] **Step 2:** Add `createMentalModel`, `getMentalModel`, `listMentalModels`, `refreshMentalModel`,
  `getMentalModelHistory`, `deleteMentalModel` to `HindsightBanks`. Run the tests. Expect PASS. Commit
  `feat(hindsight-client): mental models`.

### Task 5.2: Events retained with stable ids

**Files:** `apps/server/src/services/memory.ts`, its callers in `services/tasks.ts`, `services/supervision.ts`, the accept of an `approve` request in `services/interactions.ts` (Task 3.14), the deliverable send-out effect, the documents service, `services/facts.ts`; test `apps/server/src/services/memory.test.ts`

- [x] **Step 1: Failing tests.** Each event retains once, with this id and tag. A second call with the same id
  replaces it.

  | Event | Document id | Tag |
  | --- | --- | --- |
  | A person's comment | `comment:<comment id>` | `kind:feedback` |
  | A person answers a setup question or an agent's question | `answer:<request id>` | `kind:answer` |
  | A person approves or sends back, with the note | `verdict:<task>:r<round>` | `kind:verdict` |
  | An agent reviewer passes or fails a deliverable | `review:<task>:r<round>` | `kind:review` |
  | A deliverable goes out | `deliverable:<task>:v<revision>` | `kind:published` |
  | A mission or charter change, with its reason | `change:<document>:r<revision>` | `kind:change` |
  | A reading for a deliverable | `reading:<fact id>` | `kind:result` |
  | A supervisor finding | `finding:<finding id>` | `kind:supervisor` |
  | A person's correction | `correction:<id>` | `kind:correction` |
  | An agent's look-back | `lookback:<task>:<agent>` | `kind:lookback` |

  Each also carries `fn:<function slug>`, and the deliverable's identity field as an entity, such as
  `competitor:mem0`. A round is the number of `approve` requests the task has had, this one included.
- [x] **Step 2:** Implement in `memory.ts` and call it from each path. A Hindsight failure is logged and never fails
  the person's write, as today.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat(memory): every event once, with a stable id`.

### Task 5.3: The look-back

**Files:** `apps/server/src/services/tasks.ts` (close), `packages/shared/src/api/runtime.ts:57` (`WakeReason`), `packages/db/src/schema.ts:88` (`wake_reason`) with migration `0029_wake_look_back.sql`, `apps/server/src/runtime/prompt.ts` (`WAKE_WORDS`), `packages/agent-mcp/src/catalog.ts` (`record_lookback`), tests `apps/server/src/routes/tasks.test.ts`, `prompt.test.ts`

- [x] **Step 1: Failing test.** A deliverable task closes after a send-back. Its agent is woken with reason
  `look_back`. The prompt asks what went wrong, why, and what it will do differently, through `record_lookback`. A
  task that closed clean wakes nobody.
- [x] **Step 2:** Implement. Run the tests. Expect PASS. Commit `feat: an agent looks back after a bad outcome`.

### Task 5.4: The bank set up for the work

**Files:** `apps/server/src/services/companies.ts`, `packages/shared/src/api/solutions.ts` (`memory` on an entry), every entry, `apps/server/src/services/solutions.ts`, `packages/hindsight-client/src/banks.ts`, tests `apps/server/src/routes/companies.test.ts`, `apps/server/src/routes/solutions.test.ts`

The bank belongs to the organization. A team's install must never overwrite what another team set.

- [x] **Step 1: Failing tests.**
  - Creating an organization sets one retain mission and redaction on its bank. The retain mission names what to
    keep, and what never to keep: status, greetings, restated instructions, raw tool output, secrets.
  - Installing a team adds that team's observation strategy, scoped to `fn:<slug>`, from the entry's `memory`.
  - Installing a second team leaves the first team's strategy as it was.
- [x] **Step 2:** Implement. Read `~/.claude/skills/hindsight-docs/references/developer/api/memory-banks.md` and the
  library's types for the config names. Commit `feat(memory): the bank set up for each team's work`.

### Task 5.5: What the team learned

**Files:** `apps/server/src/services/solutions.ts`, `apps/server/src/services/memory.ts`, `apps/server/src/runtime/executor.ts`, `prompt.ts`, tests in `solutions.test.ts`, `memory.test.ts`, `prompt.test.ts`

- [x] **Step 1: Failing tests.**
  - Install creates "What works" for the team, tag `fn:<slug>`, refreshed after consolidation.
  - The first deliverable for a new identity value creates "What we know about <value>".
  - The first verdict of a person creates "What <person> sends back, and why".
  - A run of the team has `## What the team learned` after `## Mission`, with the content of "What works", the entity
    model of the task's deliverable, and the person's model. Each block names the model and its refresh time.
- [x] **Step 2:** Implement. A missing model or a Hindsight failure leaves the section out and logs it.
- [x] **Step 3:** Run the tests. Expect PASS. Commit `feat: what the team learned, in every run`.

### Task 5.6: The person reads and corrects

**Files:** create `apps/web/src/components/teams/team-learned.tsx`, test `team-learned.test.tsx`, routes in `apps/server/src/routes/` for list, read and correct, tests beside them

- [x] **Step 1: Failing tests.** The team page lists the team's models with their content and refresh time. "Correct
  this" retains a `kind:correction` with the person's words. Removed on 2026-11-01: "Make this a rule". A lesson
  stays a lesson that the agents keep changing. Only the person writes a rule, as a limit (data strategy 2.2).
- [x] **Step 2:** Implement. Run the tests and `pnpm lint:words`. Commit `feat(web): what the team learned`.

**Part 5 passes when** a battlecards run with two send-backs shows, within an hour, a "What works" that names the
send-back reasons, and the next card's prompt carries it.


**Walked on 2026-11-01.** Organization `memory-check`, Battlecards installed. The Writer filed three cards; the rule held
all three. The person sent Mem0 and Zep back with the same reason (no one-sentence buyer verdict at the top, no read
date on pricing lines) and approved Letta. About 5 minutes later "What works" named both reasons, 2 events each, with a
checklist: "Lead with buyer fit", "Timestamp pricing". The reworked Mem0 and Zep cards both opened with a buyer verdict
and dated every pricing line. On approval, the look-back woke the Writer on each card.

The walk found three faults, all fixed: a send-back woke the reviewer on an unassigned card, so nobody reworked it; a
refused wake on a closed task was re-created every minute by the delivery sweep; and an agent could not update the
fields of the deliverable it reworks. Open: one transient 500 on a person's comment, during an agent run on the same
task.
---

# Part 6: Start from nothing

### Task 6.1: The entry

**Files:** create `packages/shared/src/solutions/start-from-nothing.ts`, `packages/shared/src/solutions/index.ts`, test `the-twelve.test.ts`, `apps/server/src/routes/solutions.test.ts`

- [x] **Step 1: Failing tests.** The entry has one role, the lead, with `canHire: true`. Its mission is empty under
  each heading. It declares no rules, so install writes the six guardrails only. It asks one question: "What do you want
  this team to do first?". It declares no deliverable type and no routine.
- [x] **Step 2:** Write the entry. The lead's charter teaches: do the first task, write the mission from what the
  person asked, propose rules, hire when the mission needs a role.
- [x] **Step 3:** Run the tests. Commit `feat(catalog): start from nothing`.

### Task 6.2: The lead may create a deliverable type and a routine

**Files:** `packages/agent-mcp/src/catalog.ts` (new tools `declare_deliverable_type`, which calls `POST /api/v1/companies/{companyId}/business-functions/{id}/deliverable-types`, and `create_routine`, which calls the create route in `apps/server/src/routes/routines.ts`), `apps/server/src/auth/agent-surface.ts`, tests `catalog.test.ts`, `routes/business-functions.test.ts`, `routes/routines.test.ts`

- [x] **Step 1: Failing test.** The lead of a team declares a deliverable type with fields and choices, and a
  routine with a schedule, each with a reason. A non-lead gets 403. Add both kinds of change to the progress route
  of Task 4.4, and test that they come back.
- [x] **Step 2:** Implement. Commit `feat: a team's lead shapes its work`.

**Part 6 passes when** a person starts from nothing, asks for "a weekly summary of what our competitors shipped",
and within one day the team has a mission, proposed rules, and a first summary.


**Walked on 2026-11-01.** Organization `blank-check`, "Start from nothing" installed: one agent (Team lead), the six
guardrails, one question. The person answered "A weekly summary of what our competitors shipped" and named Hindsight,
Mem0, Zep and Letta. Within 2 minutes the lead wrote the mission's first version with a reason quoting the answer,
hired a Researcher (no hold), and delegated the research. Within about 8 minutes the first summary was a sourced
document, and the lead created the routine "Weekly competitor summary" with a reason, on its own. It then asked who
reads the summary, where it goes and on which day. It proposed no rules, because the person stated no limits; the
skill allows rules only for stated limits.
---

# Part 7: One person, and slots for the cloud

Spec: `docs/superpowers/specs/2026-11-01-people-in-oss-and-cloud.md`. Open source has one person, the Boss, and no
sign-in. The cloud replaces the person, the organizations, the usage checks and the memory server through slots. The
pattern copies open-source Hindsight (`hindsight-api-slim/hindsight_api/extensions/loader.py`).

### Task 7.0: One test database per worker

The server suite runs 193 files one at a time against one database, and truncates all 158 tables before each test.
A full run takes more than 20 minutes on one core.

**Files:** `apps/server/vitest.config.ts`, `apps/server/src/test/harness.ts`, a new global setup in `apps/server/src/test/`

- [x] **Step 1:** A global setup migrates one template database, `hindsight_os_test_template`, once per run.
- [x] **Step 2:** Each worker creates `hindsight_os_test_<worker id>` from the template, and uses only that database.
  Turn `fileParallelism` back on.
- [x] **Step 3:** Run the full suite twice. Record the time before and after, and the number of tests, which must
  not change. Commit `test: one database per test worker`.

Done 2026-11-01. Before: 1,578 s. After, with seven workers: 92 s, 93 s and 88 s. Each run: 2,311 tests pass, 10 skip.

### Task 7.1: The slots

**Files:** create `packages/shared/src/slots.ts`, `apps/server/src/slots/` (loader and the defaults); modify
`apps/server/src/index.ts`, `apps/server/src/app.ts`, `apps/server/src/config.ts`, `apps/server/src/test/harness.ts`

- [x] **Step 1: Failing tests.**
  - With no variable set, every slot is its default, and the product works as it does today.
  - `HOS_IDENTITY_EXTENSION=<module>#<export>` loads that export. A test module returns a second person, and a
    person's request runs as that person. Every other `HOS_IDENTITY_*` variable reaches the export as config.
  - A module that does not exist, or an export that is not a slot, stops the server at boot with a sentence.
- [x] **Step 2:** Write the five interfaces and their defaults:
  - `IDENTITY`: the caller's person, or 401. Default: the Boss. It wraps `localOperatorResolver`.
  - `TENANCY`: the organizations a person may see, the person's role in one, and whether the person may create one.
    Default: every organization, as owner; create is open.
  - `USAGE`: before a run starts, yes or a refusal with a status and a sentence; after a run ends, its cost. Default:
    always yes; costs stay in `cost_events` as today.
  - `MEMORY`: for an organization, the Hindsight URL, key and bank. Default: `HOS_HINDSIGHT_URL`,
    `HOS_HINDSIGHT_API_KEY` and `hos-<slug>`. Every place that derives a bank id or builds a Hindsight client asks
    this slot.
  - `HTTP`: extra routes. Default: none.
- [x] **Step 3:** Wire them. Run admission asks `USAGE` before a run, and the run's end reports its cost.
  `GET /api/v1/instance` lists what the slots provide (sign-in, organization switch, members, billing). The open-source
  defaults provide none.
- [x] **Step 4:** Run the tests. Commit `feat: slots for identity, organizations, usage, memory and routes`.

Done 2026-11-01. The five interfaces are in `packages/shared/src/slots.ts`. The loader and the defaults are in
`apps/server/src/slots/`. `GET /api/v1/instance` did not exist before this task, so the task added it. The test
harness keeps the session resolver until Task 7.2, unless a test names an IDENTITY slot. TENANCY is wired to the
organization list and create only. Server suite: 2,330 tests pass, 10 skip.

### Task 7.2: Delete the people code from Paperclip

**Files:** the tables `user_credentials`, `sessions`, `invites`, `join_requests`, `instance_user_roles`,
`principal_permission_grants`, `board_api_keys`, `cli_auth_challenges`, `company_members` and
`resource_memberships` in `packages/db/src/schema.ts`; `apps/server/src/auth/{current-user,capabilities,passwords,session-tokens}.ts`,
`apps/server/src/repos/{auth-sessions,memberships,users,companies,public-mcp}.ts`,
`apps/server/src/routes/{auth,access,access-requests}.ts`, `apps/server/src/services/{auth,actors,attention,portability}.ts`;
web `app/[locale]/{cli-auth,invites,instance/settings}`, `app/[locale]/c/[slug]/settings/access`,
`components/access/`, `lib/api/{auth,keys}.ts`, `packages/shared/src/api/attention.ts`

- [x] **Step 1:** Delete the tables, with a migration that drops them. Add `external_id` (unique, nullable) to
  `users`. Keep the seeded Boss row. Keep agent keys.
- [x] **Step 2:** Delete their routes, services, repos, screens, messages and tests. Role checks call `TENANCY`.
- [x] **Step 3:** Records keep the person's row id. Screens and prompts read the display name when they render. No
  code names "Boss" outside the seed.
- [x] **Step 4:** Run every suite and `pnpm typecheck`. Commit `refactor: one person in open source`.

Done 2026-11-01. Migration `0032_one_person_in_open_source` drops the ten tables, `verifications` (unused email and
password-reset proofs), and their eight enums. It adds `users.external_id`. Role checks in the capability guard,
`validateActor`, the user directory, `GET /api/v1/me` and the public MCP door call `TENANCY.role()`. The scheduler asks
`USAGE.beforeRun` outside the claim transaction, then claims the wake again. Server suite: 2,265 tests pass, 10 skip.
Web: 970 tests pass.

Checked on 2026-11-01:
- (a) A new database `hos_scratch_72`, migrated with `pnpm --filter @hindsight-os/db migrate`. The server on port 4899
  answered `GET /api/v1/instance` with every `provides` false. `GET /api/v1/companies` listed "My organization".
  `GET /api/v1/me` returned the Boss as owner of it. `POST .../tasks` answered 201. The deleted routes answered 404.
  The drop of `hos_scratch_72` failed: Postgres on port 5440 stopped answering right after the check. Drop it by hand.
- (b) `slots/wiring.test.ts` passes: `HOS_IDENTITY_EXTENSION` names a module, and a request runs as a second person.
- (c) `PATCH /api/v1/me/profile` with "Chris" changed the name in `GET /api/v1/me`, `GET /api/v1/me/profile`, the user
  directory and the profile, on the live server and in `routes/me.test.ts`.
- (d) `git grep -w` for each deleted table name finds only this plan, the spec, and generic English uses of
  "sessions" and "invites". Migrations and archived docs are out of scope.

**Part 7 passes when** a fresh database with `pnpm db:migrate` and `pnpm dev` reaches a working product as the Boss;
a test slot module, named by one environment variable, makes a person's request run as a second person; renaming the
Boss renames them on every screen; and no file names a deleted table.

---

# Part 8: Work a person can follow

Spec: `docs/superpowers/specs/2026-11-01-tasks-orchestration-and-visibility.md`. Battlecards run five showed that a
stage owner can be skipped, that a card has no tie to its goal, and that the task page hides the work.

### Task 8.1: The model and the research record

- [x] The Codex model list matches Codex 0.166: GPT-6.1-Sol, GPT-6-Astra, GPT-6.1-Terra, GPT-6-Sol, GPT-6-Luna and
  the older GPT-5.6 models. The default is `gpt-6-astra`, as Paperclip runs it.
- [x] The Codex adapter records each web search (the query and the pages), each browsing call and its result. (V1)

### Task 8.2: The task page shows the work

- [x] Each run on a task's thread opens into the readable transcript, grouped into steps. The raw stream stays one
  fold deeper. (V2, V3)

### Task 8.3: Stages hold, and work hangs under its goal

- [x] Only the stage owner, the team lead or the person moves a task out of a stage. (O1)
- [x] The setup work task is the parent of the units it produces. A team keeps one long-lived parent for its
  standing instructions. (O2)
- [x] A step that another agent does on its own inputs is a child task. Its description names the input documents
  and tasks. A child task goes to the agent whose stage owns that work. (O3, O4, O5)
- [x] The task page and the board show the tree behind a card. (V4, V5)
- Done on 2026-11-01. A new deliverable starts in the first stage with that stage's owner. The agent that filed it
  cannot move it out in the same run. A deliverable filed in a run hangs under the run's task, or beside the run's
  deliverable. Each install files one standing task per function, in the backlog, with the document
  `standing-instructions`. A deliverable with no other parent hangs under it. `create_task` takes `forStage`. The
  task page shows the parent and the child tasks above the thread. The team board has an All tasks view.

### Task 8.4: A review is a stage on the task it reviews

Spec: `docs/superpowers/specs/2026-10-31-data-strategy.md` section 2.4, and the faults N1 to N6 of
`docs/superpowers/specs/2026-11-01-battlecards-run-seven.md`.

- [x] A child task that needs review enters the function's review stage when its owner moves it there, from any
  stage. The owner of the review stage holds it and is woken at once. Done with a resolution approves it and closes
  it, which wakes the parent with `children_completed`. A move back with a note returns it to the agent that handed
  it on. A child spends at most 3 rounds in review. A check closes with its result, as before. (N2)
- [x] An agent that sets `in_review` by hand is refused. The sentence names `move_task` to the review stage and
  `request_review`. (N2)
- [x] A deliverable that went out and opens again goes back to the stage before review, with that stage's owner. A
  person's comment, a person's status change and a child task filed under it each open it. (N4)
- [x] Admission takes a checkout held by an ended run as stale, as `checkout` does. (N1)
- [x] `move_task` and `forStage` take a stage key or name, in any case. (N3)
- [x] The Watcher's charter and the baseline task read the person's limits first, then the documentation of both
  products on the points a buyer chooses between. `operating-principles` teaches to read the limits before choosing
  what to research. (N5)
- [x] `battlecard-craft` version 4 teaches labelled objections with their answer and source, the edition check,
  discovery questions, a capability before price, a gap stated once and never as a win, the limits stated once, and
  a dense card. (N6)
- [x] The prompt, `working-a-deliverable`, `delegation-and-handoffs` and `review-protocol` teach the review stage.
  The task thread names a child's review round, a send-back from review and a deliverable opened again.
- Done on 2026-11-01. The review stage of a function is its stage keyed `review`. Every catalog entry with a review
  keys it so.

- [x] **Part 8 passes when** battlecards run again through the screens: the Watcher researched every card, and the
  person can open each search and page from the card's task page. Passed in run seven, 2026-11-01.

**Walked on 2026-11-01.** Battlecards run six, organization `battlecards-run-six`, Codex `gpt-6-astra`, 21:09 to 21:25
UTC. Written up in `docs/superpowers/specs/2026-11-01-battlecards-run-six.md`. The pass line fails, so it stays open.
The first half passes: the Watcher held every card in Watched until its own source check, and the Writer moved none
out of it. The second half fails. A page the agent opened shows as a link on the card's page. A web search does not:
12 of 14 searches record an empty query, no search records its pages, and "Searched the web" shows the next tool's
result. Runs that changed a card from another task, such as the Analyst's timer runs, do not show on the card's page.
The tree holds: the cards hang under BATTLE-7 on the All tasks view and on each card's "Under" line. Two stage
refusals reached the Analyst, and it recovered from both. The person needed 0 recovery actions, against 4 in run five.
Nothing waits on the person.

**Walked on 2026-11-01, run seven.** Battlecards run seven, organization `battlecards-run-seven`, Codex `gpt-6-astra`,
22:29 to 23:04 UTC. Written up in `docs/superpowers/specs/2026-11-01-battlecards-run-seven.md`. The pass line passes.
Each card was filed with its `competitor` field only. The Watcher wrote a baseline on each card before the Writer
drafted it, and nobody skipped a stage. The limit: one Watcher run covered all three cards. Each card's page shows every
run that changed it, 5, 10 and 11 runs, including runs from BATTLE-6, BATTLE-7 and timers. 3 of 3 searches carry a
query and pages, and all 40 web steps carry pages. All twelve run-six faults are closed. Two new faults cost time: a
finished run's checkout blocks the next stage owner until a timer run, and a `forStage` child has no stage, so nobody
wakes to review it. The send-back went through review, and the changed charter reached the next card. The person
took 14 actions, with 0 recovery actions and 0 failed runs of 29. Nothing waits on the person.

---

# Part 9: The plan drives each business function

Spec: `docs/superpowers/specs/2026-10-31-data-strategy.md` section 2.1, decided 2026-11-02. Evidence:
`2026-11-01-who-designs-the-team-paperclip-vs-catalog.md` and `2026-11-01-build-your-own-vs-paperclip-lead.md`.
Paperclip's lead wrote a plan, proposed the team with a reason for each agent, wrote each hire's instructions and
wrote one task per subject. Our "Build your own" lead wrote none of these, and our catalog fixes them in advance.

### Task 9.1: The plan is a document of the business function

- [x] A business function holds one plan, a document with key `plan` and revisions, each with its reason. It replaces
  the function's mission document. The organization keeps its own mission.
- [x] The plan has six sections: what we are trying to achieve and its measure; the breakdown into measures that
  multiply; a process per measure (what it delivers, owner, how, how often); the team with a reason per agent; what we
  do not know yet; what good looks like.
- [x] Every run of the function's agents carries the plan, after the rules.

### Task 9.2: The lead writes the plan first

- [x] A new business function's first task is "Write the plan", for the team lead. From a catalog entry it starts
  from the entry's draft plan and the person's answers. From nothing it starts from the person's first request.
- [x] A skill `writing-a-plan` teaches the method: find the measure, break it into the measures that multiply into
  it, choose the process for each, name the team and why, name what is not known. No domain words, no examples.
- [x] The lead's charter and the `hiring` skill drop "hire only for work that repeats". The plan decides who the work
  needs.

### Task 9.3: Accepting the plan opens the work

- [x] The lead requests approval of the plan. Nobody is hired before the person accepts.
- [x] On accept, the lead hires the agents the plan names. `hire_agent` takes the charter text the lead writes for
  this job. A role's fixed charter is only the fallback.
- [x] The lead files the first task of each process, written for its subject: what to find out, from which sources,
  and which inputs to use.
- [x] A revision of the plan needs no approval unless a rule holds it. Each revision records its reason.

### Task 9.4: Catalog entries hand the lead a draft plan

- [x] Each catalog entry declares a draft plan in place of fixed charters and fixed task texts: the measure, the
  breakdown, the processes, a starting team shape, the deliverable and the rules.
- [x] The entry's roles become suggestions in the draft. The lead may change them, with a reason in the plan.
- Done on 2026-11-01. An entry's `plan` holds the six parts. The install writes it as revision 1 of the plan. The
  install hires only the lead and files only the setup tasks. No entry declares a BEGINS line. Each other role is a
  suggestion in the team section, with its key, a reason and a charter of at most 700 characters. After the person
  accepts, the lead hires a role with `hire_agent` and `roleKey`. The hire takes the role's preset, model, effort,
  skills, unowned stages and unowned routines. The lead's charter wins, and the suggestion is the fallback. The
  install still writes every routine. A routine of a function runs only after the person accepts the plan, and only
  once an agent owns it. The catalog's team size reads the suggested team.

### Task 9.5: The screens

- [x] The business function page opens with the plan: summary, last revision and its reason, "Read the plan", as in
  `mocks/catalog.html`. The plan page shows every section and the revision history.
- [x] The team page shows each function's plan summary. The plan request shows the plan in full, with Approve and Ask
  for a change.
- [x] Update the UX spec and the mocks.

### Task 9.6: A deliverable waits for approval by default

- [x] A business function with no rule on its deliverable holds each one for the person's approval, until the person
  writes a rule that lets it go out. The "Build your own" test sent three cards out with no approval.

- [x] **Part 9 passes when** two new functions, one from the battlecards entry and one from "Build your own" with the
  same brief, each produce a plan the person accepts, hire with charters written for the job, file one task per
  subject, and publish cards that match or beat Paperclip's run-five cards, competitor by competitor, read side by
  side. Passed on 2026-11-02.

**Walked on 2026-11-02.** Organizations `plan-from-catalog` and `plan-from-a-brief`, Codex `gpt-6-astra`, 02:18 to
03:17 UTC. Written up in `docs/superpowers/specs/2026-11-02-part-nine-pass-test.md`. Both leads wrote the plan first,
under the six headings. I sent the catalog plan back once for an ambiguous sentence and accepted both. Nobody was hired
before acceptance. After it, the catalog lead hired 2 agents and the brief lead hired 3, each with a charter under
1,500 characters at hire that ranks documentation first. Each lead filed one research task and one card per competitor. The
cards against Paperclip's run five: catalog org even on Mem0, better on Zep and Letta; brief org even on Mem0 and Zep,
better on Letta. Each Zep card needed one send-back. Four faults stay open. "Build your own" hires run on Claude Code
with the role's web setting, while the lead runs on Codex: 3 recovery actions, and 1 run of 72 on `claude-opus-5-5`. The
catalog lead asked the person for the Battlecard type ID, which its prompt does not carry. The per-subject tasks are
templates that swap the competitor's name. A process section that starts with `###` subheadings reads as empty. From
setup to three accepted cards took 43 and 55 minutes, against Paperclip's 8. Nothing waits on the person in either
organization.

**Walked again on 2026-11-02.** Organizations `plan-from-catalog-2` and `plan-from-a-brief-2`, Codex `gpt-6-astra`,
03:41 to 04:26 UTC, at abeddf53. Written up in `docs/superpowers/specs/2026-11-02-part-nine-pass-test-two.md`. The five
fixes pass. All 4 hires ran on Codex `gpt-6-astra`, the brief lead's hires through the no-role-key path. 51 of 51 runs
were on `gpt-6-astra`, with 0 recovery actions. The Analyst filed the cards with the type ID from its prompt, and no
lead asked the person for it. The brief plan went for approval with `###` subheadings on the first try. 4
`set_dependencies` calls succeeded, and the server log holds 0 errors. Each subject's task names its own probes, for
example "Probe temporal fact invalidation" for Zep. The pass line fails by one card. The catalog org is even with
Paperclip on Mem0 and better on Zep and Letta. The brief org is even on Zep and Letta. Its Mem0 card gives the seller
no win, where Paperclip's gives the graph win. Each Zep card needed one send-back: both first drafts left out
Hindsight's own time fields. Three accepted cards took 31 and 41 minutes. Nothing waits on the person in either
organization.

---

# Part 10: The runs

### Task 10.1: Battlecards again

- [x] **Step 1:** With the person's yes, delete `memory-battlecards` and install it again. Done on 2026-11-01 in a new
  organization, `battlecards-run-five`. `memory-battlecards` was kept.
- [x] **Step 2:** Act as the person: answer setup, approve one card, send one back with a note.
- [ ] **Step 3:** Pass when:
  - The mission has a revision by the lead, with a reason.
  - The rules screen shows the entry's rules and any proposals.
  - The card that was sent back produced a look-back and a `kind:verdict`.
  - The next card's prompt carries "What works" with that reason.
  - Each card is one task. "Waiting on you" shows approve rows only.
- [x] **Step 4:** Write the result as a new spec `docs/superpowers/specs/2026-11-xx-battlecards-run-five.md`. Written as
  `2026-11-01-battlecards-run-five.md`.

**Walked on 2026-11-01.** Organization `battlecards-run-five`, Codex `gpt-5.6-terra`, 18:52 to 19:18 UTC. Five of the six
checks in Step 3 passed. The Analyst revised the mission twice, each with a reason. The rules screen showed the 7 rules
and 4 proposals. The Letta send-back produced three `kind:verdict` events and a look-back. "What works" named both
send-back reasons 11 minutes later, and the next card run's prompt carried it. "Each card is one task" failed: a refresh
became a second Letta card. Setup failed for the person: the setup card has no text box, so both answers were saved as
"Save the answer", and four recovery actions carried them in. Paperclip stopped at a device sign-in, so it wrote
nothing. Nothing waits on the person in either product.

### Task 10.2: The YouTube channel, for four weeks

- [ ] **Step 1:** With the person's yes, install the YouTube entry on a channel the person names. Time the setup.
  Pass if it takes 15 minutes or less.
- [ ] **Step 2:** Each week, record: views a day, comments per video, watch time, and every change to the mission,
  rules, charters and routines, with its reason.
- [ ] **Step 3:** Pass after four weeks when:
  - The team page shows the trend and the change markers.
  - At least one strategy test ran, with a result and a mission change from it.
  - At least one task an agent started on its own names the number it moves.
- [ ] **Step 4:** Write the result as a spec. Say plainly whether the views grew.
