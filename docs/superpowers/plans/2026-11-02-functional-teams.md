# Functional teams Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Grow organic traffic" becomes four catalog entries. A new team takes its category's name, and an entry
can join a team that exists. Each function in a team has its own lead.

**Architecture:** The catalog stays typed constants in `packages/shared/src/solutions/`. Two new columns,
`business_functions.lead_agent_id` and `agents.business_function_id`, carry the links that today come through the
team. The install takes a `team` choice. Every function-level reader moves from the team's lead to the function's
lead.

**Tech Stack:** pnpm monorepo. Zod in `packages/shared`, Drizzle and Postgres in `packages/db`, Hono and Vitest in
`apps/server`, Next.js, next-intl and Jest in `apps/web`.

**Spec:** `docs/superpowers/specs/2026-11-02-functional-teams-design.md`. Read it before any task.

**Rules for every task (from `CLAUDE.md`):**

- Write the test first. Run it and see it fail. Then write the code.
- Run `pnpm typecheck` from the repo root and read the exit code. Never pipe it into `head`.
- Run `pnpm lint:words` after a change to `apps/web/src/messages/en.json` or to a catalog entry.
- Code comments, test names and copy are in Simplified Technical English. No em dashes.
- Commit with the author Chris Latimer. No `Co-Authored-By` trailer of any kind.
- Server tests run against the dev Postgres at `postgresql://hos:hos@localhost:5440/hindsight_os`.

**Commands:**

- Shared tests: `pnpm --filter @hindsight-os/shared test <file>`
- Skills catalog tests: `pnpm --filter @hindsight-os/skills-catalog test <file>`
- DB tests: `pnpm --filter @hindsight-os/db test src/migrate.test.ts`
- Server tests: `pnpm --filter @hindsight-os/server test <file>`
- Web tests: `cd apps/web && pnpm jest <file>`

Do not put `--` before the file. With `--`, the filter is ignored and every test file in the package runs.

---

## File map

| File | Change |
| --- | --- |
| `packages/shared/src/api/solutions.ts` | `DEFAULT_TEAM_NAMES`, `defaultTeamName()`, `SolutionInstantiate.team` |
| `packages/shared/src/api/business-functions.ts` | `BusinessFunction.leadAgentId` |
| `packages/shared/src/solutions/grow-organic-traffic.ts` | renamed to `automate-seo-strategy.ts` |
| `packages/shared/src/solutions/get-recommended-in-ai-tools.ts` | new |
| `packages/shared/src/solutions/publish-long-form-content.ts` | new |
| `packages/shared/src/solutions/distribute-content-on-social.ts` | new |
| `packages/shared/src/solutions/index.ts` | the catalog list |
| `packages/shared/src/solutions/the-twelve.test.ts` | the catalog checks |
| `packages/skills-catalog/solutions/grow-organic-traffic/` | moved to `automate-seo-strategy/` |
| `packages/skills-catalog/src/catalog.test.ts` | the moved folder |
| `packages/db/src/schema.ts` | two columns |
| `packages/db/migrations/0035_functional_teams.sql` | generated, plus the fill |
| `packages/db/src/migrate.test.ts` | the columns and the fill |
| `apps/server/src/services/solutions.ts` | the team choice, the roster, the leads, the hire |
| `apps/server/src/services/company-teams.ts` | `addMembersWithin` |
| `apps/server/src/services/plans.ts` | the function's lead, `assertMayHire`, the rename rule |
| `apps/server/src/services/team-lead.ts` | the function's lead |
| `apps/server/src/services/setup.ts` | the function's lead |
| `apps/server/src/services/tasks.ts` | either lead hands work on |
| `apps/server/src/repos/function-of-task.ts` | the function's lead, the agent's function |
| `apps/server/src/runtime/prompt.ts` | "You lead {function}" |
| `apps/server/src/services/business-functions.ts` (or where the API row is assembled) | `leadAgentId` |
| `apps/web/src/components/catalog/solution-detail.tsx` | the Team field |
| `apps/web/src/components/catalog/team-choice.tsx` | new |
| `apps/web/src/components/teams/why-nothing-runs.tsx` | each function's lead |
| `apps/web/src/messages/en.json` | the Team field copy |
| `apps/web/src/components/catalog/solution-card.tsx` | two new marks in `MARKS` |
| `packages/shared/src/api/kpis.ts` | the new count keys in `PUBLISHED_COUNT_KEYS` |
| `apps/server/src/services/agents.ts` | `assertMayHire` call, `hireByAgent` writes the function |
| `apps/server/src/services/business-functions.ts` | `assemble` carries `leadAgentId`; `createWithin` takes the lead |
| `apps/server/src/routes/openapi.test.ts` | the new component name |

---

## Task 1: The default team name for each category

**Files:**
- Modify: `packages/shared/src/api/solutions.ts` (beside `SolutionCategory`, line 71)
- Test: `packages/shared/src/solutions/the-twelve.test.ts`

- [ ] **Step 1: Write the failing test.** Add this to `the-twelve.test.ts`:

```ts
describe("the default team name", () => {
  it("names a team for each category, and New team for any work", () => {
    expect(SolutionCategory.options.map((category) => [category, defaultTeamName(category)])).toEqual([
      ["marketing", "Marketing team"],
      ["sales", "Sales team"],
      ["support", "Support team"],
      ["finance", "Finance team"],
      ["people", "People team"],
      ["research", "Research team"],
      [ANY_WORK_CATEGORY, "New team"],
    ]);
  });
});
```

Import `SolutionCategory`, `defaultTeamName` and `ANY_WORK_CATEGORY` from `../api/solutions`. If the order of
`SolutionCategory.options` differs, change the order of the expected rows to match it. Do not change the enum.

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/shared test the-twelve`. Expected: FAIL, `defaultTeamName`
  is not exported.

- [ ] **Step 3: Write the code.** In `packages/shared/src/api/solutions.ts`, after `SolutionCategory`:

```ts
/**
 * The name of a new team, by the category of the entry that makes it.
 *
 * A person who installs four marketing entries gets one Marketing team. "Build your own" has no category of work,
 * so its team starts as "New team" and takes the plan's name when the person accepts the plan.
 */
export const DEFAULT_TEAM_NAMES: Record<SolutionCategory, string> = {
  marketing: "Marketing team",
  sales: "Sales team",
  support: "Support team",
  finance: "Finance team",
  people: "People team",
  research: "Research team",
  [ANY_WORK_CATEGORY]: "New team",
};

export const defaultTeamName = (category: SolutionCategory): string => DEFAULT_TEAM_NAMES[category];
```

Export both from the package index if `packages/shared/src/index.ts` lists exports by name.

- [ ] **Step 4: Run it.** Expected: PASS. Run `pnpm typecheck`. Expected: exit 0.

- [ ] **Step 5: Commit.** `feat(shared): each category names a default team`

---

## Task 2: "Grow organic traffic" becomes "Automate SEO strategy"

**Files:**
- Rename: `packages/shared/src/solutions/grow-organic-traffic.ts` to `automate-seo-strategy.ts`
- Rename: `packages/skills-catalog/solutions/grow-organic-traffic/` to `automate-seo-strategy/`
- Modify: `packages/shared/src/solutions/index.ts`, `the-twelve.test.ts`
- Modify: `packages/skills-catalog/src/catalog.test.ts:315,320`
- Modify: `apps/server/src/services/solutions.test.ts:652`

- [ ] **Step 1: Change the tests first.**
  - In `the-twelve.test.ts:19`, change the row to `["automate-seo-strategy", "marketing", "artifact"]`.
  - Add a test:

```ts
it("has no entry for Grow organic traffic, and SEO content in its place", () => {
  expect(findSolution("grow-organic-traffic")).toBeNull();
  const seo = findSolution("automate-seo-strategy")!;
  expect(seo.identity.name).toBe("Automate SEO strategy");
  expect(seo.identity.functionName).toBe("SEO content");
});
```

  - In `catalog.test.ts:315` and `:320`, change `grow-organic-traffic` to `automate-seo-strategy`.
  - In `solutions.test.ts:652`, change the key to `automate-seo-strategy`. Keep the counts.

- [ ] **Step 2: Run them.** Shared, skills-catalog and the one server row. Expected: FAIL, no entry with the key
  `automate-seo-strategy`.

- [ ] **Step 3: Move the files.**

```bash
git mv packages/shared/src/solutions/grow-organic-traffic.ts packages/shared/src/solutions/automate-seo-strategy.ts
git mv packages/skills-catalog/solutions/grow-organic-traffic packages/skills-catalog/solutions/automate-seo-strategy
```

In `automate-seo-strategy.ts`:
  - Rename the export to `AUTOMATE_SEO_STRATEGY`.
  - Set `key: "automate-seo-strategy"`, `name: "Automate SEO strategy"` and `functionName: "SEO content"`.
  - Change the file's doc comment to name the new title.
  - Change nothing else.

In `index.ts`, replace the import, the export and the `SOLUTIONS` row. Keep the row in second place.

- [ ] **Step 4: Run the tests.** Expected: PASS. Run `pnpm typecheck` (exit 0) and `pnpm lint:words` (exit 0).

- [ ] **Step 5: Commit.** `feat(shared): Grow organic traffic becomes Automate SEO strategy`

---

## Tasks 3, 4 and 5: the three new marketing entries

Each of these tasks writes one entry. Model the entry on `automate-seo-strategy.ts`: the same sections, in the
same order, with the same kinds of comments. Every rule in `CLAUDE.md` "Prompts and skills" applies to the
charters and the plan:
- No example output.
- No domain word in a general skill.
- Write in the voice the entry teaches.

Read the checks in `the-twelve.test.ts` before you write. The new entry must pass every one of them.

Four facts about the schema that each entry must respect:

- **One deliverable type.** Each new entry tracks and produces one type. `countDoneDeliverables` counts every
  deliverable of a function, so a `count` number is right only when the function has one type.
- **One promise.** `promises` is one `CommitmentUpsert`, not a list.
- **Count keys.** Every `count` number's key must be in `PUBLISHED_COUNT_KEYS`
  (`packages/shared/src/api/kpis.ts:119`), or the recount test at `solutions.test.ts:762` fails. Add the key there
  in the same task.
- **Icons.** `SolutionIdentity.icon` takes any string. The set the card can draw is `MARKS` in
  `apps/web/src/components/catalog/solution-card.tsx:51`, one mark per entry. Add a new mark there in the same
  task when the entry needs one.

The common steps for each entry:

- [ ] **Step 1: Write the failing test.**
  - Add the entry's row to `TWELVE` in `the-twelve.test.ts`: `[key, "marketing", preset]`.
  - Raise the count at line 46 by one.
  - Raise `marketing` in the category test at line 85 by one.
  - Add a server install row to the table at `solutions.test.ts:652`, with the counts the entry declares.
  - Add a test for the entry's identity:

```ts
it("<key> names its card and its function", () => {
  const entry = findSolution("<key>")!;
  expect(entry.identity.name).toBe("<card title>");
  expect(entry.identity.functionName).toBe("<function name>");
  expect(entry.identity.category).toBe("marketing");
});
```

- [ ] **Step 2: Run it.** Expected: FAIL, the entry does not exist.
- [ ] **Step 3: Write the entry file**, add it to `index.ts` after `AUTOMATE_SEO_STRATEGY` and before
  `RUN_SOCIAL_MEDIA`, and update the count sentence in the `SOLUTIONS` doc comment.
- [ ] **Step 4: Run** shared, skills-catalog and the server row. Then run `pnpm typecheck` and `pnpm lint:words`.
  Expected: PASS and exit 0.
- [ ] **Step 5: Commit.** `feat(shared): the <card title> entry`

### Task 3: Get recommended in AI tools

- Key `get-recommended-in-ai-tools`, card title "Get recommended in AI tools", function name "AI optimization",
  preset `artifact`, icon `sparkles`. Add `sparkles: Sparkles` (from `lucide-react`) to `MARKS`.
- `oneLine`: "Finds the questions buyers ask AI tools, and writes the pages that get the organization cited."
- Tracks and produces: `source-page` (label "Source page"), completed by `publish`. A source page is written to
  win one tracked question. The citations in each AI tool are readings that the lead records with
  `record_reading`. They are not a deliverable.
- Roles:
  - The lead is the AI optimization lead (`ai-lead`). It owns the tracked questions, the report and the sign-off,
    and it hires.
  - A Researcher asks each tracked question in each AI tool and records who is cited.
  - A Writer writes the source page for a question.
- Numbers:
  - "Questions that cite us" (unit `count`, source `browser`, origin `https://chatgpt.com`).
  - "Source pages published" (source `count`, from the `source-page` rows). Add `source-pages-published` to
    `PUBLISHED_COUNT_KEYS`.
- Promise: two source pages a month (`rate`, count 2, period 43,200 minutes).
- Plan: what it tries to achieve is a citation in more of the tracked questions. The measure is questions that
  cite us out of the tracked questions.

### Task 4: Publish long-form content

- Key `publish-long-form-content`, card title "Publish long-form content", function name "Content marketing",
  preset `artifact`, icon `file-text`. Add `"file-text": FileText` (from `lucide-react`) to `MARKS`.
- `oneLine`: "Writes long-form articles and explainer videos from the search research, on a monthly schedule."
- Tracks and produces: `long-form-piece` (label "Long-form piece"), completed by `publish`. A field `format` (text,
  required) says "article" or "video".
- Roles:
  - The lead is the Content lead (`content-lead`). It owns the topic list, the sign-off and the publish, and it
    hires.
  - A Staff writer writes the articles. Its role key is `writer`, the same key "Automate SEO strategy" uses, so
    Task 10 can test two functions in one team that share a role key.
  - A Video producer makes the explainer videos.
- Numbers:
  - "Long-form pieces published" (source `count`). Add `long-form-pieces-published` to `PUBLISHED_COUNT_KEYS`.
  - "Visits to long-form pages" (source `browser`, from "Google Analytics", origin
    `https://analytics.google.com`).
- Promise: three pieces a month (`rate`, count 3, period 43,200 minutes).

### Task 5: Distribute content on social

- Key `distribute-content-on-social`, card title "Distribute content on social", function name "Social
  distribution", preset `artifact`, icon `send`. "Run social media" already has `share`. Add `send: Send` (from
  `lucide-react`) to `MARKS`.
- `oneLine`: "Makes a channel version of each piece the organization published, and schedules it."
- Tracks and produces: `social-post` (label "Social post"), completed by `publish`.
- Roles:
  - The lead is the Distribution lead (`distribution-lead`). It owns the schedule and the sign-off, and it hires.
  - A Writer writes the channel versions.
- A rule in the entry says it posts only versions of work the organization already published. That is how it
  differs from "Run social media", and the charter says so.
- Numbers: "Posts published" (source `count`). Use the key `social-posts-published`, and add it to
  `PUBLISHED_COUNT_KEYS` unless "Run social media" already added a key of that name.
- Promise: one post a day (`clock_slot`, one time, `09:00`).

Run the catalog card tests (`cd apps/web && pnpm jest src/components/catalog`) after each of Tasks 3 to 5, because
`MARKS` changes.

---

## Task 6: Two columns, and the fill

**Files:**
- Modify: `packages/db/src/schema.ts` (`agents` at line 306, `businessFunctions` at line 4325)
- Create: `packages/db/migrations/0035_functional_teams.sql` (with `pnpm --filter @hindsight-os/db generate`)
- Test: `packages/db/src/migrate.test.ts`

- [ ] **Step 1: Write the failing test.** Add to `migrate.test.ts`:

```ts
it("0035 gives a function its lead and an agent its function, and fills both from the team", async () => {
  expect(await columnNames("business_functions")).toContain("lead_agent_id");
  expect(await columnNames("agents")).toContain("business_function_id");
});

it("0035 fills the lead and the agents of a team with one function, and moves the old SEO key", async () => {
  // Insert a company, a team with a lead, two agents on the team and one function with solution_key
  // 'grow-organic-traffic'. Then run the fill statements of 0035 again. They are idempotent.
  // Expect: business_functions.lead_agent_id = teams.lead_agent_id, both agents.business_function_id = the
  // function's id, and solution_key = 'automate-seo-strategy'.
  // Add a second team with two functions and one agent. Expect that agent's business_function_id to stay null.
});
```

Read the 0009 tests at line 289 for how this file inserts rows. Write the second test in full with that pattern.
Read the fill statements from the migration file, split on `--> statement-breakpoint`, and run each one.

- [ ] **Step 2: Run it.** Expected: FAIL, no column `lead_agent_id`.

- [ ] **Step 3: Add the columns.**

In `businessFunctions`, after `pipelineId`:

```ts
/**
 * The agent that leads this function: it writes the plan and hires the function's roles. Each function in a team
 * has its own. In a new team it is also the team's lead. Set null, the same as `teams.lead_agent_id`.
 */
leadAgentId: uuid("lead_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
```

In `agents`, after `teamId`:

```ts
/** The function this agent works for. Null for an agent a person hired by hand: its team decides. */
businessFunctionId: uuid("business_function_id").references((): AnyPgColumn => businessFunctions.id, { onDelete: "set null" }),
```

Run `pnpm --filter @hindsight-os/db generate --name functional_teams`. It writes
`0035_functional_teams.sql` and its journal entry. Append the fill:

```sql
--> statement-breakpoint
UPDATE "hindsight_os"."business_functions" AS f SET "lead_agent_id" = t."lead_agent_id"
  FROM "hindsight_os"."teams" AS t WHERE t."id" = f."team_id" AND f."lead_agent_id" IS NULL;
--> statement-breakpoint
UPDATE "hindsight_os"."agents" AS a SET "business_function_id" = f."id"
  FROM "hindsight_os"."business_functions" AS f
  WHERE f."team_id" = a."team_id" AND a."business_function_id" IS NULL
    AND (SELECT count(*) FROM "hindsight_os"."business_functions" AS o WHERE o."team_id" = a."team_id") = 1;
--> statement-breakpoint
UPDATE "hindsight_os"."business_functions" SET "solution_key" = 'automate-seo-strategy' WHERE "solution_key" = 'grow-organic-traffic';
```

- [ ] **Step 4: Run the DB tests,** including the drift test at line 401. Expected: PASS. Apply the migration to
  the dev database with `pnpm --filter @hindsight-os/db migrate`. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(db): a function has its lead, and an agent has its function`

---

## Task 7: The install input and the API row

**Files:**
- Modify: `packages/shared/src/api/solutions.ts` (`SolutionInstantiate`, line 841)
- Modify: `packages/shared/src/api/business-functions.ts`
- Modify: `apps/server/src/services/business-functions.ts` (`assemble`, line 100; `createWithin`)
- Modify: `apps/server/src/services/solutions.ts:119` (`PickInput`)
- Modify: `apps/server/src/routes/openapi.test.ts:1048`
- Test: `packages/shared/src/api/solutions.test.ts` (it exists), and the server
  business-function route test

- [ ] **Step 1: Write the failing tests.**

```ts
it("takes a new team by name, an existing team by id, or nothing", () => {
  expect(SolutionInstantiate.parse({}).team).toBeNull();
  expect(SolutionInstantiate.parse({ team: { kind: "new", name: " Growth " } }).team).toEqual({ kind: "new", name: "Growth" });
  expect(SolutionInstantiate.parse({ team: { kind: "existing", teamId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" } }).team?.kind).toBe("existing");
  expect(SolutionInstantiate.safeParse({ team: { kind: "new", name: "" } }).success).toBe(false);
});
```

On the server, extend a business-function read test: the row carries `leadAgentId` equal to the team's lead after
an install.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**

```ts
/** Where the install puts the function: a new team by name, or a team that exists. Null takes the default. */
export const SolutionTeamChoice = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("new"), name: z.string().trim().min(1).max(120) }),
    z.object({ kind: z.literal("existing"), teamId: z.uuid() }),
  ])
  .meta({ id: "SolutionTeamChoice" });
export type SolutionTeamChoice = z.infer<typeof SolutionTeamChoice>;
```

Add `team: SolutionTeamChoice.nullable().default(null)` to `SolutionInstantiate`, with a comment that names the
default from section 3.3 of the spec.

- `PickInput` (`apps/server/src/services/solutions.ts:119`) omits fields of `SolutionInstantiate`. Add `team?:` to
  it, the same as `strategies`, so the many `{ name, variables }` calls in the tests stay valid.
- Add `SolutionTeamChoice` to the exact list of component names in `apps/server/src/routes/openapi.test.ts:1048`.
- Add `leadAgentId: z.uuid().nullable()` to `BusinessFunction`. Set it in `assemble` in
  `apps/server/src/services/business-functions.ts`, beside `standingTaskId` at line 100.
- Give `businessFunctions.createWithin` an option `leadAgentId` beside `awaitsPlan`. Do not add it to the public
  `BusinessFunctionCreate` schema. Fix the web fixtures that build a `BusinessFunction`
(`apps/web/src/components/teams/test-fixtures.ts`, `apps/web/src/components/catalog/test-fixtures.ts`). Then run
`pnpm typecheck` and fix each place it names.

- [ ] **Step 4: Run the tests and `pnpm typecheck`.** Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(shared): the install takes a team, and a function names its lead`

---

## Task 8: The install puts the function in a team

**Files:**
- Modify: `apps/server/src/services/solutions.ts` (lines 440-571 and 730)
- Modify: `apps/server/src/services/company-teams.ts` (add `addMembersWithin` beside `setRosterWithin`)
- Modify: `apps/server/src/services/plans.ts:186-196` (the rename rule)
- Test: `apps/server/src/services/solutions.test.ts`, `apps/server/src/services/plans.test.ts`

- [ ] **Step 1: Write the failing tests.** Add a `describe("the team a pick goes into", ...)` block to
  `solutions.test.ts`. Use the existing `ctx`, `companyId` and `operatorId`. Use this helper:

```ts
const install = (key: string, input: Partial<SolutionInstantiate> = {}) =>
  ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, ...input }, { kind: "user", id: operatorId });
const teamOf = async (id: string) => (await ctx.db.select().from(teams).where(eq(teams.id, id)))[0]!;
const fnOf = async (id: string) => (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, id)))[0]!;
```

The tests:

```ts
it("makes Marketing team for the first marketing entry, under its own slug", async () => {
  const made = await install("automate-seo-strategy");
  const team = await teamOf(made.teamId);
  expect(team.name).toBe("Marketing team");
  expect(team.slug).toBe("marketing-team");
  expect(made.teamSlug).toBe("marketing-team");
  expect((await fnOf(made.businessFunctionId)).leadAgentId).toBe(team.leadAgentId);
});

it("adds a second marketing entry to Marketing team, under a lead that reports to the team's lead", async () => {
  const first = await install("automate-seo-strategy");
  const before = await teamOf(first.teamId);
  const membersBefore = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, first.teamId));
  const second = await install("get-recommended-in-ai-tools");
  expect(second.teamId).toBe(first.teamId);
  expect(second.teamSlug).toBe("marketing-team");
  const team = await teamOf(first.teamId);
  expect(team.leadAgentId).toBe(before.leadAgentId);
  const fn = await fnOf(second.businessFunctionId);
  expect(fn.leadAgentId).not.toBe(before.leadAgentId);
  const [lead] = await ctx.db.select().from(agents).where(eq(agents.id, fn.leadAgentId!));
  expect(lead!.reportsToAgentId).toBe(before.leadAgentId);
  expect(lead!.businessFunctionId).toBe(fn.id);
  const membersAfter = await ctx.db.select({ id: agents.id }).from(agents).where(eq(agents.teamId, first.teamId));
  expect(membersAfter.map((row) => row.id)).toEqual(expect.arrayContaining(membersBefore.map((row) => row.id)));
});

it("makes a new team with the name the person gave", async () => {
  const made = await install("automate-seo-strategy", { team: { kind: "new", name: "Growth" } });
  expect((await teamOf(made.teamId)).name).toBe("Growth");
  expect(made.teamSlug).toBe("growth");
});

it("puts the function in the existing team the person picked", async () => {
  const sales = await install("book-qualified-meetings");
  const made = await install("automate-seo-strategy", { team: { kind: "existing", teamId: sales.teamId } });
  expect(made.teamId).toBe(sales.teamId);
});

it("refuses a team of another organization, and writes nothing", async () => {
  const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
  const theirs = await ctx.services.solutions.instantiate(other, "automate-seo-strategy", { name: "", variables: {} }, { kind: "user", id: operatorId });
  const before = await counts();
  await expect(install("automate-seo-strategy", { team: { kind: "existing", teamId: theirs.teamId } })).rejects.toMatchObject({ details: { field: "team" } });
  expect(await counts()).toEqual(before);
});

it("makes a new team for each Build your own", async () => {
  const first = await install("start-from-nothing");
  const second = await install("start-from-nothing");
  expect(second.teamId).not.toBe(first.teamId);
  expect((await teamOf(second.teamId)).slug).toBe("new-team-2");
});

it("gives every agent the install hires the function's id", async () => {
  const made = await install("automate-seo-strategy");
  const rows = await ctx.db.select({ fn: agents.businessFunctionId }).from(agents).where(inArray(agents.id, made.agentIds));
  expect(rows.every((row) => row.fn === made.businessFunctionId)).toBe(true);
});
```

Add `inArray` to the `drizzle-orm` import and `type SolutionInstantiate` to the `@hindsight-os/shared` import.

Also add this test to `plans.test.ts`, because this task changes the rename rule:

```ts
it("renames a Build your own team to the plan's name, also the second one", async () => {
  // Install start-from-nothing twice. Accept the second one's plan with the name "Research desk".
  // Expect the second team's name to be "Research desk", and the first team's name to stay "New team".
});
```

Two existing
tests change meaning:
  - "builds a second team from the same solution, under its own slug" (line 412). With the default, a second
    YouTube pick joins Marketing team. Change the test to pass `team: { kind: "new", name: "Second channel" }`. Keep
    its claim about the function's slug.
  - "puts all five agents in the team and makes the Producer its lead" (line 196). It still holds for a new team.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `solutions.ts` has no team lookup. Import `findTeam` and `listTeams` from `../repos/teams`. Add
    `addMembersWithin` to the `Pick` that types `deps.teams`.
  - In `company-teams.ts`, add `addMembersWithin(tx, companyId, teamId, agentIds)`. It checks the agents with
    `requireAgents`, then sets `teamId` on those agents only. It does not touch the lead or the other members.
  - In `solutions.ts` `instantiate`, replace the line at 471 with a team step:
    1. `input.team?.kind === "existing"`: find the team in this company (`repo.findTeam`). If it is not found,
       throw `ValidationError("Pick a team of this organization", { field: "team" })`.
    2. `input.team?.kind === "new"`: create a team with that name. The slug is `freeSlug(slugFor(name, solution.key),
       teamSlugsTaken)`.
    3. Null and the entry's category is not `ANY_WORK_CATEGORY`: find the team whose name equals
       `defaultTeamName(category)`. Use it if it exists. Otherwise create it.
    4. Null and "Build your own": always create one, named "New team", with the next free slug.
  - Read the existing team's `leadAgentId` before the hires. When the team has a lead, the entry's lead hire gets
    `reportsToAgentId: teamLead`. Today it is null for the lead (line 501).
  - After the hires:
    - New team: keep `setRosterWithin`.
    - Existing team with a lead: call `addMembersWithin`.
    - Existing team with no lead: call `setRosterWithin` with the entry's lead, and keep the current members.
  - Pass `leadAgentId` to `businessFunctions.createWithin`. Then set `business_function_id` on every agent of
    `agentIds` in the same transaction.
  - Return `teamSlug` as the slug of the team used (line 730).
  - Keep `team_name: input.variables.team_name ?? name` at line 469. The spec, section 3.3, says why.
  - Find the team slug helper `teamSlugFor`. Keep it for the plan rename in `plans.ts`. The install no longer
    calls it.
  - The rename at `plans.ts:186-196`: a second "Build your own" makes the function "New team 2" in a team called
    "New team 2". A function the person names on the setup page has another name than its team. So the rename
    applies when the team holds exactly one function, and the team's name is the function's name or
    `defaultTeamName(ANY_WORK_CATEGORY)`. A functional team, such as "Marketing team", never matches.

- [ ] **Step 4: Run** `solutions.test.ts`, `routes/solutions.test.ts`, `catalog-plan.test.ts`,
  `routes/teams.test.ts` and `plans.test.ts` (its tests at lines 247-275 cover the rename). Expected: PASS. Fix any test that read the team slug as the function slug. Run
  `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(server): an install puts its function in a team, and a second function gets its own lead`

---

## Task 9: Each function's lead writes its plan and runs its setup

**Files:**
- Modify: `apps/server/src/services/plans.ts:29-34`, `:62-70`, `:175-196`
- Modify: `apps/server/src/services/team-lead.ts`
- Modify: `apps/server/src/services/setup.ts:253-272`
- Modify: `apps/server/src/repos/function-of-task.ts:251-256`
- Modify: `apps/server/src/services/tasks.ts:815`, `:908`
- Modify: `apps/server/src/services/agents.ts:675` (the `assertMayHire` call passes `hirer.teamId` today)
- Modify: `leadOfPipeline` (`git grep -n "function leadOfPipeline" apps/server/src`)
- Test: `apps/server/src/services/plans.test.ts`, `apps/server/src/repos/function-of-task.test.ts`, the tasks
  service test

Each of these reads `teams.leadAgentId` through a join on the function's team. Change each to read
`businessFunctions.leadAgentId`. In `tasks.ts`, keep the team's lead and add the function's lead: either one may
hand work on.

- [ ] **Step 1: Write the failing tests** in `plans.test.ts`. Build two functions in one team with the Task 8
  install: "automate-seo-strategy", then "get-recommended-in-ai-tools".

```ts
it("sends each function's plan task to its own lead", async () => { /* answer setup for both; read the plan task of each; expect its assignee to be that function's leadAgentId */ });
it("lets the first function hire while the second function's plan waits", async () => { /* accept the first plan only; prepareRoleHire by the first lead does not throw */ });
it("refuses the plan of the first function from the second function's lead", async () => { /* write_plan as lead two on function one: ForbiddenError */ });
it("keeps the team's name when a plan is accepted in a team with two functions", async () => { /* accept with planName "Search"; team name stays "Marketing team" */ });
it("keeps Marketing team's name when the plan of its only function is accepted", async () => { /* one install; accept with planName "Search"; team stays "Marketing team" */ });
it("lets only the function's lead or the team's lead hand the function's work on", async () => { /* tasks.ts:815 and :908: lead two hands on a task of function two; the team's lead may too; lead two on a task of function one is refused */ });
it("lets the function's lead act as its lead, and refuses the other function's lead", async () => { /* team-lead.ts */ });
it("finds the function's lead from its pipeline", async () => { /* leadOfPipeline of function two is lead two */ });
```

Write each body in full. Use `test/open-the-plan.ts` and `test/setup-requests.ts` the way `solutions.test.ts`
uses them. Update `test/open-the-plan.ts` where it reads the team's lead (2 places) so it reads the function's
lead.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `assertMayHire` (`plans.ts:62-70`) takes the hirer's function: the function the hirer leads, or the hirer's
    `business_function_id`. Today it takes a team and checks every function in it. Change its caller at
    `services/agents.ts:675` to pass the hirer's function.
  - The rename at `plans.ts:186-196` applies only when the team has exactly one function and still has that
    function's name.

- [ ] **Step 4: Run** `plans.test.ts`, `function-of-task.test.ts`, `routes/setup-answers.test.ts`,
  `solutions.test.ts`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(server): each function's lead writes its plan, and one function's plan does not stop another's hires`

---

## Task 10: A hire belongs to the hirer's function

**Files:**
- Modify: `apps/server/src/services/solutions.ts`, `prepareRoleHire` (line 751)
- Modify: `apps/server/src/services/agents.ts`, `hireByAgent` (lines 665-700), and `hireWithin`, which must take
  `businessFunctionId`
- Test: `apps/server/src/routes/agent-hire.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - In a team with "automate-seo-strategy" and "publish-long-form-content", both plans accepted, the second lead
    hires `roleKey` "writer". Both entries have a `writer` role (Task 4).
  - The new agent's `business_function_id` is the second function.
  - Its title and charter come from the second entry.
  - Its instance count counts only the second function's writers.
  - It runs on the second lead's harness.
  - A `hire_agent` call by the second lead with no `roleKey` also gives the new agent the second function's id.

- [ ] **Step 2: Run it.** Expected: FAIL. Today the first function's role matches first.

- [ ] **Step 3: Write the code.**
  - Find the hirer's function: the function whose `lead_agent_id` is the hirer, else the hirer's
    `business_function_id`.
  - Read only that function. Take `suggested` from its solution only.
  - The `same` query (line 770) filters on `agents.businessFunctionId`.
  - The lead at line 777 is that function's `leadAgentId`.
  - The hire writes `business_function_id`.
  - An agent with no function and no led function keeps today's team-wide behaviour.

- [ ] **Step 4: Run** `agent-hire.test.ts` and `solutions.test.ts`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(server): a hire belongs to the hirer's function`

---

## Task 11: A run with no task reads the agent's own function

**Files:**
- Modify: `apps/server/src/repos/function-of-task.ts:204-207` (`scopeOfCall`), `:281-284` (`filesTypeOfItsTeam`),
  and `deliverableTypesOfTeam`
- Test: `apps/server/src/repos/function-of-task.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - In a team with two functions, `scopeOfCall` for the second lead with no task returns the second function.
  - `filesTypeOfItsTeam` for a writer of the second function returns the second function's type, also when the
    first function has a writer too.
  - `deliverableTypesOfTeam` for that writer returns only the second function's types.
  - The rules a run with no task gets, for the second lead, are only the second function's rules and the
    organization's guardrails.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - The agent's function comes first: `business_function_id`, else the function it leads.
  - The team-wide lookup stays the fallback for an agent with neither.
  - Role keys match inside the agent's function.

- [ ] **Step 4: Run** `function-of-task.test.ts` and the executor tests (`git grep -l scopeOfCall apps/server/src`).
  Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(server): a run with no task reads the agent's own function`

---

## Task 12: The prompt names the function the lead leads

**Files:**
- Modify: `apps/server/src/runtime/prompt.ts:348-351`, and its callers at `runtime/executor.ts:259`, `:416`
- Test: `apps/server/src/runtime/prompt.test.ts:597-649` and `apps/server/src/runtime/executor.test.ts:468`,
  `:489`. Both use the `PLAN_LEAD` constants.

- [ ] **Step 1: Write the failing test.** The Plan section for the lead of "SEO content" opens with "You lead SEO
  content, so you own the plan." The Plan section for another agent reads "The lead of SEO content owns this."

- [ ] **Step 2: Run it.** Expected: FAIL.

- [ ] **Step 3: Write the code.** Turn `PLAN_LEAD` and `PLAN_LEAD_OTHERS` into functions of the function name.
  Pass the name from the two executor callers.

- [ ] **Step 4: Run** the prompt and executor tests. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `fix(server): the prompt names the function its lead leads`

---

## Task 13: The setup page asks for the team

**Files:**
- Create: `apps/web/src/components/catalog/team-choice.tsx`
- Modify: `apps/web/src/components/catalog/solution-detail.tsx:85-91`
- Modify: `apps/web/src/messages/en.json` (the `catalog` namespace the detail page uses)
- Test: `apps/web/src/components/catalog/solution-detail.test.tsx`

- [ ] **Step 1: Write the failing tests** in `solution-detail.test.tsx`. Use the file's own mock routes, and add
  the teams route that `useTeams` reads.

```tsx
it("selects the existing team with the category's name, and sends it", async () => { /* teams: [{ id: T1, name: "Marketing team" }]; the radio "Add to Marketing team" is checked; press start; the body's team is { kind: "existing", teamId: T1 } */ });
it("offers a new team with the category's name when none exists, and sends the name the person typed", async () => { /* teams: []; the field "Team name" holds "Marketing team"; type "Growth"; press start; team is { kind: "new", name: "Growth" } */ });
it("selects a new team for Build your own, also when a New team exists", async () => { /* ... */ });
it("goes to the team the install answers with", async () => { /* the answer has teamSlug "marketing-team"; the router goes to /c/<org>/teams/marketing-team/waiting */ });
```

Write each body in full, in the style of the tests already in that file.

- [ ] **Step 2: Run them.** `cd apps/web && pnpm jest src/components/catalog/solution-detail.test.tsx`.
  Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `TeamChoice` takes the teams, the default name and the value, and returns `SolutionTeamChoice`. It draws:
    - A `SectionLabel` "Team".
    - One radio for each existing team ("Add to {name}").
    - One radio "New team", with a text field "Team name". The field shows only while that radio is on.
    - The default follows section 3.2 of the spec.
    - An organization with no teams shows only the name field.
  - In `solution-detail.tsx`, hold the choice in state, draw `TeamChoice` above the start button, and send
    `team` in `pick.mutate`.
  - Add the strings to `en.json`: `team`, `addToTeam` ("Add to {name}"), `newTeam` ("New team"), `teamName`
    ("Team name").
  - Use our colours and the `Button`, `SectionLabel` and input styles the page already uses. Take no colour from a
    mock.

- [ ] **Step 4: Run** the catalog tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the setup page asks which team the function joins`

---

## Task 14: The team page reads each function's lead

**Files:**
- Modify: `apps/web/src/components/teams/why-nothing-runs.tsx:46`
- Test: the why-nothing-runs tests (`git grep -l whyNothingRuns apps/web/src`)

- [ ] **Step 1: Write the failing test.** In a team with two functions, the second function's lead is paused and
  the team's lead is active. The cause names the second function's lead.

- [ ] **Step 2: Run it.** Expected: FAIL.

- [ ] **Step 3: Write the code.** Read `fn.leadAgentId` for each function. Fall back to `work.team.leadAgentId`
  when it is null.

- [ ] **Step 4: Run** the teams tests and `pnpm typecheck`.

- [ ] **Step 5: Commit.** `fix(web): the team page reads each function's lead`

---

## Task 15: Check it end to end

- [ ] **Step 1: Run every suite.**
  - `pnpm typecheck` (read the exit code)
  - `pnpm lint:words`
  - The shared, skills-catalog, db and server tests
  - `cd apps/web && pnpm jest`

  Write down the counts.
- [ ] **Step 2: Apply the migration** to the dev database, if Task 6 did not. Read back one existing function and
  check that `lead_agent_id` is set.
- [ ] **Step 3: Check in Chrome** at `http://localhost:3200`, on a new local organization. Do not change an
  existing organization.
  1. Open "Automate SEO strategy". The Team field shows "New team" with "Marketing team". Start it. The address is
     `/c/<org>/teams/marketing-team/waiting`.
  2. Open "Get recommended in AI tools". The Team field selects "Add to Marketing team". Start it.
  3. On the Marketing team page, check two function cards. In the team menu, check both leads.
  4. Act as the person. Answer every setup request and accept both plans. Check that each lead hires its own
     roles. Leave nothing waiting on the person.
  5. Take a screenshot of the team page.
- [ ] **Step 4: Report.** Give the test counts and what Chrome showed. Say what was not done.
