# Part 1: easy, and working. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person picks an entry, answers one question, and sees the team working within minutes. Nothing that is
not required blocks the start or counts in "Waiting on you".

**Spec:** `docs/superpowers/specs/2026-11-03-a-function-that-learns-from-its-numbers.md`, sections 7, 8 and 9
(decisions 3, 4, 5 and 7). Later parts: record types and readings (Part 2), the Search Console import (Part 3),
experiments (Part 4), the report and screens (Part 5).

**Architecture:** A connection slot gets a level: required, recommended or suggested. Only required slots and
blocking asks hold the function in `setting_up`. A recommended slot still makes a connect task, but its request is
marked `optional` and is left out of the start check and of "Waiting on you". The lead raises a suggested slot later
with a new agent tool, which makes the same optional connect task. Optional connect tasks are listed as "Ways to do
better". Before the plan is accepted, the lead does the cheap research. The existing gates bound the cost: one agent, no hires, no routines.

**Tech stack:** Zod in `packages/shared`, Drizzle in `packages/db`, Hono and Vitest in `apps/server`, Next.js and
Jest in `apps/web`, the agent tools in `packages/agent-mcp`.

**Order:** do Task 2 before Task 1. Task 1 names the kinds Task 2 adds.

**Rules for every task:**
- Write in Simplified Technical English (see `CLAUDE.md`): comments, test names, UI copy, commit messages.
- Do not use the words objective, key result, assumption, workstream, Chief of Staff or company in new copy.
- Run `pnpm typecheck` from the repo root and read the exit code. Never pipe it.
- Commit as Chris Latimer `<chris.latimer@vectorize.io>`. Never add a Co-Authored-By trailer.
- Server tests: `cd apps/server && pnpm test <file>`. Web tests: `cd apps/web && pnpm test <path>`.
- A migration goes in `packages/db/migrations` with its journal entry and snapshot. `migrate.test.ts` checks drift.

---

## File map

| File | Change |
| --- | --- |
| `packages/shared/src/api/solutions.ts` | `SolutionConnection.level`, `unlocks`, `fallback`. `required` goes. |
| `packages/shared/src/connectors/kinds.ts` | Kinds `keyword-research` and `search-results`. Semrush and Ahrefs leave `search-performance`. |
| `packages/shared/src/solutions/*.ts` | Each slot gets a level, `unlocks` and `fallback`. The imposed source rule goes. |
| `packages/db/src/schema.ts`, `packages/db/migrations/0041_*.sql` | `tasks.setup_slot` (jsonb), `function_milestones` table. |
| `apps/server/src/services/solutions.ts` | Install: no task for a suggested slot. A recommended slot's request is optional. Milestone `installed`. |
| `apps/server/src/services/setup.ts` | The start check ignores optional requests. The plan task starts with early research. |
| `apps/server/src/services/connect-tasks.ts` | The slot is read from `tasks.setup_slot` when the entry has none. |
| `apps/server/src/services/improvements.ts` (new) | Lists optional connect tasks. `suggestConnection` makes one, with the 30-day guard. |
| `apps/server/src/services/waiting.ts`, `services/inbox.ts` | Leave optional requests out. |
| `apps/server/src/services/plans.ts` | Acceptance records the milestone. |
| `apps/server/src/services/rule-holds.ts` | Offer after 5 clean approvals. "Stop asking me" retires the rule. |
| `apps/server/src/services/milestones.ts` (new) | Records the first time a function reaches each milestone. |
| `apps/server/src/routes/*` | `GET .../business-functions/{id}/improvements`, the stop-asking route, milestones on the function. |
| `packages/agent-mcp/src/catalog.ts` | Tool `suggest_connection`. |
| `apps/web/src/components/teams/setup-progress.tsx` | Counts only what is required. Shows recommended connections apart. |
| `apps/web/src/components/improvements/ways-to-do-better.tsx` (new) | The list, on the function page and on Home. |
| `apps/web/src/components/tasks/connect-panel.tsx` | "Not now" on an optional connect task. |
| approval card of a held deliverable | "Stop asking me for this". |

---

### Task 1: A level for each connection slot

**Files:** `packages/shared/src/api/solutions.ts`, every entry in `packages/shared/src/solutions/`, tests in
`packages/shared/src/solutions/the-twelve.test.ts`.

- [ ] **Step 1: Write the failing test** in `the-twelve.test.ts`:

```ts
it("gives every connection slot a level, what it unlocks and the fallback without it", () => {
  for (const solution of ALL_SOLUTIONS) {
    for (const slot of solution.startingWork.connections) {
      expect(["required", "recommended", "suggested"]).toContain(slot.level);
      expect(slot.unlocks.length).toBeGreaterThan(0);
      if (slot.level !== "required") expect(slot.fallback.length).toBeGreaterThan(0);
    }
  }
});

it("blocks the SEO entry only on the site", () => {
  const seo = findSolution("automate-seo-strategy")!;
  expect(seo.startingWork.asks.filter((ask) => ask.blocks).map((ask) => ask.key)).toEqual(["which-site"]);
  expect(seo.startingWork.connections.filter((slot) => slot.level === "required")).toEqual([]);
});
```

Use the export the file already uses for the list of entries.

- [ ] **Step 2: Run it.** `cd packages/shared && pnpm test src/solutions/the-twelve.test.ts`. Expect FAIL: `level`
  is undefined.

- [ ] **Step 3: Change `SolutionConnection`.** Remove `required`. Add:

```ts
/**
 * How much the function needs the tool.
 *
 * `required`: the function can do nothing without it. Its task blocks the start and counts in "Waiting on you".
 * `recommended`: asked for at setup, never blocking. The team uses the fallback until it is connected.
 * `suggested`: not asked for at setup. The lead raises it with suggest_connection when the work shows it would help.
 */
level: z.enum(["required", "recommended", "suggested"]),
/** What the tool makes possible, in one sentence the person reads: "Real positions for every query." */
unlocks: z.string().min(1).max(300),
/** What the team does without it. Empty only for a required slot. */
fallback: z.string().max(300).default(""),
```

Give `level` no default, so each slot needs a decision. Add a `superRefine` line: a slot that is not required needs a
fallback. Export the type `ConnectionLevel`.

- [ ] **Step 4: Fill every entry.** For each slot in `packages/shared/src/solutions/*.ts`, set `level`, `unlocks`
  and `fallback`. Make a slot `required` only when the function can do nothing at all without it. Read each entry's
  plan before you decide, and list each decision in the commit message. For `automate-seo-strategy`:

```ts
connections: [
  { key: "search-console", label: "Search Console", purpose: "Read clicks from search and the average position.", kind: "search-performance", suggested: "googlesearchconsole", level: "recommended", unlocks: "Real clicks and positions for every query and page.", fallback: "The team estimates positions from web search and reads the site's own pages." },
  { key: "keyword-data", label: "Keyword research", purpose: "Read search volume, difficulty and the terms competitors rank for.", kind: "keyword-research", suggested: null, level: "suggested", unlocks: "Real search volume and difficulty for each term.", fallback: "The team estimates demand from web search and Search Console impressions." },
  { key: "search-results", label: "Search results", purpose: "Read the top results, their features and the questions people also ask.", kind: "search-results", suggested: null, level: "suggested", unlocks: "The top results and their features for each term, without a browser.", fallback: "The team reads the results in the browser." },
],
```

`keyword-research` and `search-results` come from Task 2, so do Task 2 first or in the same commit.

- [ ] **Step 5: Fix every reader of `required`.** `grep -rn "\.required" apps/server/src apps/web/src | grep -i slot`.
  Known readers the grep may miss:
  - `platformOf` in `apps/web/src/lib/team-work.ts` (about line 284) reads `slot.required`. Read `level === "required"`.
  - The tally in `packages/shared/src/api/solutions.ts` (about line 1141) counts connections. Skip `suggested` slots.
  - Fixtures with `required: true`: `apps/web/src/components/catalog/test-fixtures.ts` and `solution-detail.test.tsx`.
- [ ] **Step 5b: Decide each slot.** Keep a slot `required` when the function cannot start without it. The review found
  these: `run-a-youtube-channel` `google` (video hosting; the platform chip reads it), `keep-documentation-up-to-date`
  `code`, `write-and-send-the-newsletter` `sender`, `order-to-cash` `bank`, `process-vendor-invoices` `accounting`,
  `answer-support-tickets` `help-desk`. Read each one and confirm. List every decision in the commit message.
- [ ] **Step 5c: Audit each ask's `blocks`.** `order-to-cash` has 2 asks and neither blocks. `run-a-youtube-channel`
  has 2 of 3 that do not block. Five other entries have one each. A non-blocking ask becomes optional in Task 4 and is
  listed under "Ways to do better" in Task 6. Set `blocks: true` on any ask the first work cannot do without.

- [ ] **Step 6: Run** the shared tests and `pnpm typecheck`. Expect PASS and exit 0.

- [ ] **Step 7: Commit** `feat(shared): each connection slot says how much the function needs it`.

### Task 2: Two new connector kinds

**Files:** `packages/shared/src/connectors/kinds.ts`, `kinds.test.ts`.

- [ ] **Step 1: Write the failing test:**

```ts
it("keeps search performance for the site's own numbers, and puts keyword and results data in their own kinds", () => {
  expect(findKind("search-performance")!.tools.map((tool) => tool.identity)).toEqual(["googlesearchconsole", "bingwebmastertools"]);
  expect(findKind("keyword-research")!.tools.map((tool) => tool.identity)).toEqual(["semrush", "ahrefs", "dataforseo", "moz"]);
  expect(findKind("search-results")!.tools.map((tool) => tool.identity)).toEqual(["serpapi", "dataforseo", "serper"]);
});
```

- [ ] **Step 2: Run** `cd packages/shared && pnpm test src/connectors/kinds.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.** Add both keys to the key list. Add the two rows:

```ts
{ key: "keyword-research", label: "Keyword research", phrase: "keyword research", job: "Gives the searches, the difficulty and the competitors of a term.", tools: [tool("semrush", "Semrush"), tool("ahrefs", "Ahrefs"), tool("dataforseo", "DataForSEO"), tool("moz", "Moz")] },
{ key: "search-results", label: "Search results", phrase: "search results", job: "Gives the results a search engine shows for a term.", tools: [tool("serpapi", "SerpApi"), tool("dataforseo", "DataForSEO"), tool("serper", "Serper")] },
```

Remove Semrush and Ahrefs from `search-performance`.

- [ ] **Step 4: Check the tasks that already exist.** NEWCOM-7 in the dev database closed as "Connected Ahrefs". Do
  not change it. Check `apps/server/src/services/ways-to-connect.ts` for a kind list it must also learn.
- [ ] **Step 5: Run** the kinds test, `apps/server` tests for `ways-to-connect`, and `pnpm typecheck`.
- [ ] **Step 6: Commit** `feat(shared): keyword research and search results are kinds of their own`.

### Task 3: Migration 0041

**Files:** `packages/db/src/schema.ts`, `packages/db/migrations/0041_optional_connections_and_milestones.sql`, the
journal, the snapshot, `packages/db/src/migrate.test.ts`.

- [ ] **Step 1: Add to the schema:**
  - `tasks.setupSlot`: `jsonb("setup_slot").$type<SolutionConnection | null>()`, nullable. The slot of a connect
    task that the lead raised. A task from an entry keeps reading its slot from the entry.
  - Table `function_milestones`: `companyId`, `businessFunctionId` (cascade delete), `key` (text), `reachedAt`
    (timestamptz), `detail` (jsonb, default `{}`). Primary key `(business_function_id, key)`.
- [ ] **Step 2: Write the SQL** by hand and copy the snapshot, as was done for 0039 and 0040.
- [ ] **Step 3: Run** `cd packages/db && pnpm test` and `pnpm db:migrate` from the root. Expect no drift.
- [ ] **Step 4: Commit** `feat(db): the slot of a raised connect task, and milestones`.

### Task 4: Install, and the start check

**Files:** `apps/server/src/services/solutions.ts` (`startingWork`, `instantiateWithin`), `services/setup.ts`
(`startFunctionIfNothingOwed`), `services/interactions.ts` (where `setup: true` is added). Tests beside each.

- [ ] **Step 1: Write the failing tests** in the install tests:
  - Installing the SEO entry makes one blocking task, "Which site do we optimize?", and one connect task for Search
    Console. The connect task's request has `payload.setup === true` and `payload.optional === true`.
  - It makes no task for `keyword-data` or `search-results`.
  - Answering only the site moves the function to `running` and assigns "Write the plan".
  - An ask with `blocks: false` does not hold the start either. Today `blocks` is never read.
- [ ] **Step 2: Run** them. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `startingWork()` skips slots with `level === "suggested"`.
  - The request of a recommended slot, and of an ask with `blocks: false`, carries `optional: true`.
  - `startFunctionIfNothingOwed` adds `` sql`coalesce(${taskInteractions.payload}->>'optional', 'false') <> 'true'` ``
    to the owed query.
  - A function with no blocking item starts at install. Today install always writes `setting_up`
    (`services/solutions.ts` about line 617), and the `!owesThePerson` branch (about line 769) only assigns the plan.
    Base `owesThePerson` on blocking items only. When nothing blocks, set `running` and run `catchUpRoutines` (export it
    from `setup.ts`).
  - Zod drops unknown keys: `ConfirmationPayload` in `packages/shared/src/api/interactions.ts` is a plain object, and
    `setup: true` survives only because `raiseSetupWithin` (`services/interactions.ts` about line 586) adds it after the
    parse. Give `raiseSetupWithin` an `{ optional }` option and add `optional: true` the same way.
  - An optional connect task that is answered later still closes and writes the answer. It does not start anything.
- [ ] **Step 4: Update the tests that assert the old behaviour:** `setup-answers.test.ts` (about lines 178 to 227),
  `solutions.test.ts` (about lines 291, 709, 717 and 889, including "one of four" and the task counts per entry).
- [ ] **Step 4b: Run** the install, setup and connect-task tests. Expect PASS.
- [ ] **Step 5: Commit** `feat(server): only what is required holds a function in setup`.

### Task 5: Optional requests leave "Waiting on you"

**Files:** `apps/server/src/services/waiting.ts`, `services/inbox.ts`, their tests. The web counts come from these.

- [ ] **Step 1: Failing test:** a function with a pending optional connect request has nothing in `waiting` and no
  inbox item for it. A blocking setup request is still listed.
- [ ] **Step 1b: Failing test:** the Search Console connect task also makes an access request
  (`services/solutions.ts` about lines 762 to 764), and `inbox.ts` (about line 167) lists it as a decision. An access
  request whose task is an optional connect task is not in the inbox and not in "Waiting on you".
- [ ] **Step 2: Implement** the same `optional` filter in both, for interactions and for access requests. Keep one helper, `isOptionalRequest(payload)`, in
  `services/setup.ts` beside `isSetupRequest`, and use it in both places.
- [ ] **Step 3: Run** the tests. Commit `fix(server): a recommended connection is not something the person owes`.

### Task 6: Ways to do better, and the lead's suggestion

**Files:** create `apps/server/src/services/improvements.ts` and its test. Modify `services/connect-tasks.ts`,
`packages/agent-mcp/src/catalog.ts`, the agent tool route that serves it, and the routes file for business functions.

- [ ] **Step 1: Write the failing tests** in `improvements.test.ts`:
  - `list(companyId, functionId)` returns the open optional connect tasks of the function. Each item has the task
    identifier, the label, `unlocks`, `fallback`, and `why` and `cost` when the lead raised it.
  - `suggestConnection(companyId, agentId, { businessFunctionId, slotKey or kind, why, cost })`:
    - makes an optional connect task with `setupSlot` set, assigned like a setup connect task;
    - refuses with `ConflictError` code `already_suggested` while an open task for the same kind exists;
    - refuses with code `dismissed_recently` when the person declined one for that kind in the last 30 days, and
      names the date the guard ends;
    - refuses a kind for which the organization already has a connected tool, with code `already_connected`.
  - `connect-tasks` `view` works for a raised task: the slot comes from `setupSlot`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement.**
  - A raised task sets both `setupSlotKey` and `setupSlot`. `slotOfRow` returns null when `setupSlotKey` is null, and
    `connectedWithin` filters on `isNotNull(setupSlotKey)`. Add `setupSlot` to the `extra` parameter of
    `tasks.createWithin` (`services/tasks.ts` about line 1008).
  - In `connect-tasks.ts`, `slotOfRow` returns `row.setupSlot` when the entry has no slot with that key.
  - `list` also returns open optional asks (non-blocking setup questions), as rows of kind `ask`.
  - `suggestConnection` builds the slot from the entry's suggested slot when `slotKey` is given. Otherwise it builds
    it from the kind, with `unlocks` from `why`.
  - `why` and `cost` go in the request payload and in the task description. Cost is the team's own words, for
    example "40 terms have no volume figure".
  - The 30-day guard reads declined optional connect tasks of the kind. Declining is the existing reject path.
- [ ] **Step 3b: Shared shapes.** Add `Improvement` (kind `connection` or `ask`, task id and identifier, label,
  unlocks, fallback, why, cost) to `packages/shared/src/api/`. Add `setupOptional: boolean` to the `Task` API shape.
  Add `optional: boolean` to `ConnectTaskView`.
- [ ] **Step 4: Add the tool** `suggest_connection` to `packages/agent-mcp/src/catalog.ts`, with the input
  `{ businessFunctionId, slotKey?, kind?, why, cost }`. Its description: "Tell the person a tool would make this work
  better. Say what you could not do without it, and what it cost. It never blocks your work. Do not wait for it."
  Give the tool to every role. Serve it on the agent route under `/api/v1/agents/me/...`, the same way the other agent
  tools are served, and add it to the HTTP tool text in `apps/server/src/runtime/prompt.ts` (about line 542).
- [ ] **Step 5: Route** `GET /api/v1/companies/{companyId}/business-functions/{id}/improvements`, and the same list
  for the whole organization at `GET /api/v1/companies/{companyId}/improvements`. Capability: the one that reads tasks.
- [ ] **Step 6: Run** the tests and `pnpm typecheck`. Commit `feat: the lead suggests a tool, and the person sees
  ways to do better`.

### Task 7: The screens

**Files:** `apps/web/src/components/teams/setup-progress.tsx`, create
`apps/web/src/components/improvements/ways-to-do-better.tsx` and `apps/web/src/lib/api/improvements.ts`, modify
`business-functions/business-function-page.tsx`, the Home page in `components/overview/`,
`components/tasks/connect-panel.tsx`, `messages/en.json`. Tests beside each.

- [ ] **Step 1: Failing tests:**
  - The setup card counts only blocking requests. With the site answered and Search Console open, the card is gone,
    and the function shows as running.
  - The function page shows "Ways to do better" with one row per improvement: the label, what it unlocks, the
    fallback in use now, and the lead's reason when there is one. The row opens the connect task.
  - Home shows the same list for the organization, under its own heading, and "Waiting on you" stays at its count.
  - The connect panel of an optional task has "Not now". It declines the request. The row leaves the list.
  - An optional setup task is not on the task board and not in `boardCount` (`apps/web/src/lib/team-work.ts` about
    line 197). It has no assignee, so on the board it would sit with nobody to move it.
  - The setup card reads `setupOptional` from each task (`setup-progress.tsx` about line 23 counts every task today).
- [ ] **Step 2: Implement.** Copy, in STE:
  - Heading: "Ways to do better".
  - Row line two: "Unlocks: {unlocks}". Line three: "Until then: {fallback}".
  - The "Not now" button. Its result: "The team will not ask again for 30 days."
- [ ] **Step 3: Run** the web tests, `pnpm typecheck` and `pnpm lint:words`. Commit
  `feat(web): recommended tools wait under Ways to do better`.

### Task 8: Work before the plan is accepted

**Files:** `apps/server/src/services/setup.ts` (`planTaskDescription`) and its test.

No dollar cap. Cost estimates are wrong on a subscription harness, and a cap small enough to matter stops the lead
before the plan exists. The gates that exist bound the cost before acceptance: only the lead works, nobody is hired,
and no routine fires.

- [ ] **Step 1: Failing tests:**
  - The plan task tells the lead to read the site first and post what it found as a comment on the plan task within
    its first run, before it writes the plan. It tells the lead to build the target list and the baseline from what it
    can reach now, and to name the tools that would make it better with `suggest_connection`.
- [ ] **Step 2: Implement.** Keep the hire gate and the routine gate as they are. The lead works alone before
  acceptance, so this is the cheap work. The plan task lines, in order:
  1. The entry's first research, from a new field `plan.firstLook` on `SolutionDraftPlan` (a sentence or two). The
     general text names no domain. It says: "Before you write the plan, do the first look below. Post what you found as
     a comment on this task." The SEO entry's `firstLook`: "Read the site at the address the person gave. Say how many
     pages it has, who it is for and what it sells." A team from nothing has no `firstLook`: the lead reads the
     person's request instead.
  2. Build what the plan needs from what you can reach now. Do not wait for a tool.
  3. When a tool would make the work better, say so with suggest_connection. Then go on without it.
  4. The existing lines: write the plan, propose rules, ask for acceptance, hire, file the first tasks.
- [ ] **Step 3: Run** the tests. Commit `feat(server): the lead researches before it writes the plan`.

### Task 9: The publish hold is easy to remove

**Files:** `apps/server/src/services/rule-holds.ts`, the rules route, the approval card of a held deliverable in
`apps/web/src/components/` (find it with `grep -rn "send_out_deliverable" apps/web/src`). Tests beside each.

- [ ] **Step 1: Failing tests:**
  - The offer comes after 5 clean approvals in a row. Rename the constant to `CLEAN_APPROVALS_BEFORE_AN_OFFER`.
  - `POST .../rules/{id}/stop-holding` retires a person's hold rule and approves nothing by itself. Only the person can
    call it. It returns the rule, so the card can undo.
  - The card of a held deliverable shows "Stop asking me for this". After it, the card says "The team will publish
    without asking. Undo." Undo restores the rule.
- [ ] **Step 2: Implement.** `services/rules.ts` (about line 102) refuses any change to a dropped rule, so there is no
  restore path. Undo writes a new rule with the old text, act and setting, by the person. Update
  `rule-holds.test.ts` (about lines 194 to 273), which asserts 20.
- [ ] **Step 3: Run** the tests. Commit `feat: a person stops a publish hold from the card it holds`.

### Task 10: Milestones

**Files:** create `apps/server/src/services/milestones.ts` and its test. Call it from install, the first comment of
an agent on a function's task, `write_plan`, plan acceptance, and the publish of a deliverable. Add the milestones to
the function's API shape in `packages/shared`.

- [ ] **Step 1: Failing test:** `reach(tx, companyId, functionId, key, detail)` writes a row the first time and
  does nothing later. Keys: `installed`, `first_finding`, `plan_written`, `plan_accepted`, `first_published`.
  The function's API shape has `milestones: { key, reachedAt }[]`.
- [ ] **Step 2: Implement** with `insert ... on conflict do nothing`. A failure to write a milestone must not fail
  the action that reached it: log it and go on.
- [ ] **Step 3: Run** the tests. Commit `feat(server): record when a function first reaches each milestone`.

### Task 11: The imposed source rule leaves the entries

**Files:** `automate-seo-strategy.ts`, `publish-long-form-content.ts`, `run-a-youtube-channel.ts`,
`run-social-media.ts`, `distribute-content-on-social.ts`, `get-recommended-in-ai-tools.ts`, `watch-competitors.ts`
in `packages/shared/src/solutions/`, and their tests.

- [ ] **Step 1: Search.** `grep -rn -i "every claim\|primary source\|carries its source\|claim you cannot source\|source for every claim" packages/shared/src/solutions packages/skills-catalog`.
- [ ] **Step 2: Rewrite each line** so it holds no sourcing rule of ours. Where a style guide template exists, add a
  heading "Claims and sources" with no body. The person or the lead fills it. Where the claim check is the whole job
  of the function, as in `watch-competitors`, keep it: a battlecard with a false claim fails its purpose. Name each
  kept line in the commit message.
- [ ] **Step 3: Run** the shared tests and the skills catalog tests. Commit
  `fix(solutions): the team follows the person's style guide on sources, not a rule of ours`.

### Task 12: Walk it in the browser

- [ ] Make a new organization on http://localhost:3200. Pick "Automate SEO strategy".
- [ ] Time it. Answer only the site. Check: the setup card is gone, "Waiting on you" shows 0 for setup, Search
  Console is under "Ways to do better", and the lead posts a first finding on "Write the plan".
- [ ] Wait for the plan. Check that it names the site's own pages. Accept it.
- [ ] Check the milestones on the function: `installed`, `first_finding`, `plan_written`, `plan_accepted`, with times.
- [ ] Report the minutes from pick to first finding, and from pick to plan.

---

## Not in this part

- The scrub step and the other seomachine techniques. They go into the SEO entry after Part 2, because the brief and
  the checklist read the record types.
- Showing the milestones on a screen.
- "The team says what changed" after a tool is connected later (spec section 8).
- The publish hold as a visible switch at setup (spec 7.5). The card's "Stop asking me for this" is in Task 9.
- Pages to paste when no site connector exists (spec 7.1).
- The "cost doubled" exception to the 30-day guard. It needs numbers the team does not record until Part 2.
