# P11e schedule kinds: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project says how it is scheduled. Most projects say `asap`, and the page says it in words.

**Architecture:** `projects` gains one column, `schedule_kind`, with three values. `asap` is the default and the
common case. The team runs in minutes and the world fixed no day. The agents finish the scope as fast as they
can. `by_date` carries a day the world fixed. `recurring` is work that repeats, and the company's Routines
already point at a project through `routines.project_id`. R15's nullable `targetDate` stays exactly as it is.
One rule ties the two fields together: a target date is allowed only on a `by_date` schedule. That rule is what
makes `asap` a statement instead of an empty column, and the service enforces it on create and on patch.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl for every user-facing string.

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md`, decision D5.

**Finished context:** `docs/superpowers/plans/2026-10-27-p11a-what-the-boss-pays.md` is implemented and merged.
Read its "Four things that will catch you out" before you touch a migration.

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never
  use 5432 to 5436. Never run `pnpm db:reset`.
- `apps/server` runs under `tsx watch`. Editing `apps/server/src` or `packages/shared` restarts the dev server
  and orphans any live agent run. Before editing either, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Wait for `0`.
- **Both test runners exit 0 when the path matches no file.** So every verification step below names the file
  count and the test count. Read those two numbers. An exit code of 0 proves nothing on its own.
- **Never run the whole `apps/server` suite.** It sets `fileParallelism: false`, it talks to the database, and it
  takes over ten minutes. Run the named files.
- `git add` specific paths, never `-A`. Commit as Chris Latimer:
  ```bash
  git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>
  ```
  Never add a `Co-Authored-By` trailer, and never name an AI model in a commit message.
- Writing style for every comment, test name, UI string and commit message: Simplified Technical English at about
  80%. Sentences under twenty words. Active voice. Present tense. No em dashes. No metaphor. No aphorism. No
  "X, not Y".
- Every user-facing string goes in `apps/web/src/messages/en.json` and reaches the component through next-intl.

## Five things that will catch you out

**A new enum type is safe in its own transaction. An added label is not.** This plan creates a type rather than
adding a label, so the backfill can live in the migration. Verified against the dev database on 2026-10-27:

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -v ON_ERROR_STOP=1 <<'EOF'
BEGIN;
CREATE TYPE hindsight_os.p11e_probe AS ENUM ('asap','by_date','recurring');
CREATE TABLE hindsight_os.p11e_probe_t (id int);
ALTER TABLE hindsight_os.p11e_probe_t ADD COLUMN k hindsight_os.p11e_probe DEFAULT 'asap' NOT NULL;
UPDATE hindsight_os.p11e_probe_t SET k = 'by_date';
ROLLBACK;
EOF
```
That runs clean. The same shape with an existing type fails:
```
BEGIN;
ALTER TYPE hindsight_os.project_status ADD VALUE 'p11e_probe';
SELECT 'p11e_probe'::hindsight_os.project_status;
ERROR:  unsafe use of new value "p11e_probe" of enum type hindsight_os.project_status
HINT:  New enum values must be committed before they can be used.
```
The precedent is migration `0060_a_number_has_a_direction.sql`, which creates `key_result_direction` and gives
`key_results.direction` the default `'at_least'` in one file. It applied. `scripts/check-migrations.mjs` matches
`ALTER TYPE … ADD VALUE` only, so it stays quiet here and it is right to.

**The journal's `when` runs ahead of the real clock, and neither helper script keeps the spacing.** Read these
two scripts before Task 2:

- `scripts/restamp-migrations.mjs` makes `when` increase strictly with `idx`, moving an out-of-order entry to
  **one millisecond** past its predecessor. That would unblock the migrator, and it would leave the journal
  holding a 1 ms gap where every entry from idx 57 on holds 86400000. It is a repair tool for merged branches.
- `scripts/relink-migration-snapshots.mjs` repairs snapshot `id` and `prevId` only. It never touches `when`.

So set the new entry's `when` by hand to the previous entry's `when` plus 86400000, then run both scripts as
checks. Entry 62 holds `1793402448131`, so entry 63 holds **`1793488848131`**. Without this the migrator reports
"migrations applied" and silently skips the file. `drizzle-orm/pg-core/dialect.js:62` applies a migration only
when its `folderMillis` is greater than the newest `created_at` already recorded.

**Migrations are generated.** Run `pnpm --filter @hindsight-os/db generate`. A `.sql` file written by hand gets a
snapshot copied from the one before it. Three files then share an `id`, and `drizzle-kit generate` refuses to
run at all. Commit `868aa11` repaired exactly that. Appending a data statement to a **generated** file is fine and
has precedent: `0055`, `0057`, `0058` and `0059` all do it. Snapshots record the schema, and an `UPDATE` changes
no schema.

**`.default()` makes a Zod field required in the inferred output type.** This is the trap D5 sets, because `asap`
is a default that wants to be written as one. Two different answers here, and the difference matters:

- `ProjectCreate` and `AgentProjectCreate` already work this way. Every field of `ProjectCreate` carries a
  `.default()`, and all four of its object literals name all twelve fields. So `scheduleKind: …default("asap")`
  is the house pattern, and Task 4 updates those four literals. They are:
  `apps/server/src/routes/agent-chief.ts:212`, `apps/server/src/services/projects.ts:260`,
  `apps/server/src/services/org-proposals.ts:183`, `apps/server/src/services/portability.ts:630`.
- `ProjectPatch` takes `.optional()`, like every other field it holds. Never `.default()` there: the patch is
  partial by definition, and a default would make every patch claim a schedule the caller never sent.

**Existing tests break in two ways, and only one of them is a typecheck.** A required `scheduleKind` makes a
hand-written `Project.parse` throw at runtime: `packages/shared/src/api/projects.test.ts:125` and `:150`. The
new refusal is worse, because every existing agent-door case that sends a target date now fails: `projects.test.ts:61`,
`:67`, `:82`, `:90`, and the `bounded` helper at `apps/server/src/routes/agent-projects.test.ts:18`, which
fifteen tests build their bodies from. `packages/agent-mcp/src/catalog.test.ts:86` asserts the sorted key list
of `create_project`'s input. Task 1 and Task 5 fix all of these by name.

## File structure

**Shared contract.** What a schedule kind is, and which door may set one.
- Modify `packages/shared/src/api/projects.ts`: the enum, the four shapes, and the agent door's refusal.
- Modify `packages/shared/src/api/portability.ts:50`: `BundleProject` carries the kind.

**Database.** The column, and what existing rows read as.
- Modify `packages/db/src/schema.ts:47` (the enum) and `:505` (the `projects` table).
- Generate `packages/db/migrations/0063_a_project_says_how_it_is_scheduled.sql`, its snapshot, and the journal.

**Server.** Carrying the kind, and holding the one rule.
- Modify `apps/server/src/repos/projects.ts`: `ProjectChanges`, `toProject`.
- Modify `apps/server/src/services/projects.ts`: `createWithin`, `patch`, and `requireScheduleAgrees`.
- Modify `apps/server/src/routes/agent-projects.ts`: pass the body's kind on.
- Modify `apps/server/src/routes/agent-chief.ts:212`, `apps/server/src/services/org-proposals.ts:183`,
  `apps/server/src/services/portability.ts:235,630`.

**The agent's instructions.** What the Chief is told.
- Modify `packages/agent-mcp/src/catalog.ts:185`: the `create_project` input and description.
- Modify `apps/server/src/onboarding/assets/chief-charter.md`: one rule beside the two date rules it has.

**Web.** What the Boss reads.
- Modify `apps/web/src/components/projects/project-page.tsx`: the schedule row, and the routines of a
  recurring project.
- Modify `apps/web/src/components/projects/projects-table.tsx`: the column says the schedule.
- Modify `apps/web/src/components/goals/project-row.tsx`: the objective page says the schedule.
- Modify `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts:328`.

---

## Task 1: a project carries a schedule kind

D5: `asap` is the agent default and a stated intent. A null target date used to say nothing. It now says `asap`.

**Files:**
- Modify: `packages/shared/src/api/projects.ts`
- Test: `packages/shared/src/api/projects.test.ts`
- Test: `apps/server/src/routes/agent-projects.test.ts:18` (the `bounded` helper only)

- [ ] **Step 1: Write the failing tests**

Append to `packages/shared/src/api/projects.test.ts`:

```ts
/**
 * D5. Most projects in this product have no outside day. The team runs in minutes and finishes the scope as fast
 * as it can, and the row used to show that as an empty date cell. The kind says it in a word the Boss can read.
 */
describe("ProjectScheduleKind", () => {
  it("defaults a created project to asap on both doors", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations" }).scheduleKind).toBe("asap");
    expect(AgentProjectCreate.parse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24" }).scheduleKind).toBe("asap");
  });

  it("takes by_date with the day the world fixed, and recurring for work that repeats", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", scheduleKind: "by_date", targetDate: "2026-12-01" }).scheduleKind).toBe("by_date");
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", scheduleKind: "recurring" }).scheduleKind).toBe("recurring");
    expect(ProjectCreate.safeParse({ key: "OPS", name: "Operations", scheduleKind: "whenever" }).success).toBe(false);
  });

  /**
   * The agent door refuses the contradiction, because this is the door that invented a month on the walk. A
   * project that says asap and carries a day has told the Boss two different things about the same work.
   */
  it("refuses a target date on an asap schedule at the agent door, naming the date", () => {
    const parsed = AgentProjectCreate.safeParse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24", targetDate: "2026-11-21" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join("."))).toContain("targetDate");
  });

  it("takes a target date at the agent door when the schedule says by_date", () => {
    const parsed = AgentProjectCreate.parse({ name: "Ship it", deliverable: "The thing", startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date" });
    expect(parsed).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-11-21" });
  });

  it("lets a patch change the kind alone, and takes no kind at all", () => {
    expect(ProjectPatch.parse({ scheduleKind: "recurring" })).toEqual({ scheduleKind: "recurring" });
    expect(ProjectPatch.parse({ name: "Ops" })).toEqual({ name: "Ops" });
  });
});
```

Add `ProjectScheduleKind` to the import at the top of the file.

- [ ] **Step 2: Run them and watch them fail**

```bash
cd packages/shared && npx vitest run src/api/projects.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`. TypeScript refuses `ProjectScheduleKind`, which does not exist yet.

- [ ] **Step 3: Declare the kind and put it on the four shapes**

`packages/shared/src/api/projects.ts`, beside `ProjectStatus`:

```ts
/**
 * D5: how a project is scheduled, said out loud.
 *
 * `asap` is the default and the common case. The team runs in minutes, nothing outside fixed a day, and the
 * agents finish the scope as fast as they can. `by_date` carries a day the world fixed: a conference, a
 * contract, a launch the Boss named. `recurring` is work that repeats, and the company's routines point at it.
 *
 * R15's nullable `targetDate` stays. `asap` is what a null target date now says.
 */
export const ProjectScheduleKind = z.enum(["asap", "by_date", "recurring"]);
export type ProjectScheduleKind = z.infer<typeof ProjectScheduleKind>;
```

In `Project`, beside the dates:
```ts
    /** D5: how this project is scheduled. Every project has one, and most of them say `asap`. */
    scheduleKind: ProjectScheduleKind,
```

In `ProjectCreate`:
```ts
    /** D5: `asap` unless the caller says otherwise. The service refuses a target date on any other kind. */
    scheduleKind: ProjectScheduleKind.default("asap"),
```

In `ProjectPatch`. **Optional, never defaulted**, for the reason at the top of this plan:
```ts
    /** D5: the Boss can change how a project is scheduled. Clear the target date in the same patch. */
    scheduleKind: ProjectScheduleKind.optional(),
```

In `AgentProjectCreate`, beside `targetDate`:
```ts
    /**
     * D5: `asap` is what an agent gets, and it is what most agent work is. The charter tells her to choose
     * `by_date` only when something outside this company fixed the day.
     */
    scheduleKind: ProjectScheduleKind.default("asap"),
```

And a second refusal on `AgentProjectCreate`, after the existing one:
```ts
  /*
   * D5: a target date belongs to a `by_date` schedule. The walk on 2026-10-24 found a project the Chief had
   * dated a month out because the field was there, and the board reported that month as a promise. A date now
   * needs the caller to say the world fixed the day.
   */
  .refine((project) => project.scheduleKind === "by_date" || project.targetDate === null, {
    path: ["targetDate"],
    message: "Give a target date only on a by_date schedule",
  })
```

- [ ] **Step 4: Fix the existing assertions the new field and the new refusal break**

Two groups. Do not loosen a `toEqual` to a `toMatchObject` for either.

**The field is new, so an object that names every field has to name it.**

- `projects.test.ts:7`, the `ProjectCreate.parse` round trip: add `scheduleKind: "asap",` to the expectation.
- `projects.test.ts:125`, the first `Project.parse`: add `scheduleKind: "asap",` to the input.
- `projects.test.ts:150`, the second `Project.parse`, which carries a target date: add
  `scheduleKind: "by_date",` to the input.

**The refusal is new, so every existing agent-door case that sends a target date has to say `by_date`.** Five
places send one today, and each would now be refused. Add `scheduleKind: "by_date"` to the **input** of each:

- `projects.test.ts:61`, the backwards-date `safeParse`. Both refinements run, so without this the test sees
  `targetDate` twice and its `toEqual(["targetDate"])` fails. With `by_date` only the order check fires.
- `projects.test.ts:67`, the `AgentProjectCreate.parse` round trip. Add it to the input and to the expected
  object, where the value is `"by_date"`.
- `projects.test.ts:82`, the `dates` helper. Both of its cases carry a target date.
- `projects.test.ts:90`, the `withDeliverable` helper. Every case carries a target date.
- `apps/server/src/routes/agent-projects.test.ts:18`, the `bounded` helper. Fifteen tests build their body from
  it and every one sends `targetDate: "2026-11-21"`. One line fixes all of them.

- [ ] **Step 5: Run them and watch them pass**

```bash
cd packages/shared && npx vitest run src/api/projects.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
```
Expected: `Test Files 1 passed (1)` and `Tests 18 passed (18)`. Thirteen tests exist today and this task adds
five. A count of 13 means vitest matched the old file and your tests are not in it. `packages/shared`
typechecks with no output.

`apps/server/src/routes/agent-projects.test.ts` needs the database, so Task 3 runs it. Edit its `bounded`
helper now, with the rest of Step 4.

`apps/server` does **not** typecheck clean yet, and it must not. Tasks 2 to 4 clear those errors. Do not cast
anything to silence one.

- [ ] **Step 6: Commit**

`/tmp/p11e-t1.txt`:
```
feat(projects): a project says how it is scheduled

A null target date said nothing. It now says `asap`, which is what most work
in this product is: no outside day, and the team finishes the scope as fast as
it can. `by_date` carries a day the world fixed. `recurring` is work that
repeats. The agent door refuses a target date on any kind but `by_date`,
because the field being there is why the Chief invented a month on the walk.
```
```bash
git add packages/shared/src/api/projects.ts packages/shared/src/api/projects.test.ts apps/server/src/routes/agent-projects.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11e-t1.txt
```

---

## Task 2: the column, and what every existing project reads as

**Do not hand-write the migration.** Read the gotchas above first. The journal holds 63 entries ending at
`0062_a_subscription_run_is_included`, so this one is 0063 and its `when` is `1793488848131`.

**Files:**
- Modify: `packages/db/src/schema.ts:47` (the enum) and `:505` (the `projects` table)
- Generate: `packages/db/migrations/0063_a_project_says_how_it_is_scheduled.sql`,
  `meta/0063_snapshot.json`, `meta/_journal.json`

- [ ] **Step 1: Change the schema first, because the generator reads it**

`packages/db/src/schema.ts`, beside `projectStatus` at line 47:
```ts
/** D5: how a project is scheduled. `asap` is the default; `by_date` holds a day the world fixed; `recurring` repeats. */
export const projectScheduleKind = hos.enum("project_schedule_kind", ["asap", "by_date", "recurring"]);
```

In the `projects` table, after `targetDate`:
```ts
    /**
     * D5: how this project is scheduled.
     *
     * Every row that predates this phase takes the default. A row carrying a target date is restated as
     * `by_date` by the same migration, because somebody had already chosen that day.
     */
    scheduleKind: projectScheduleKind("schedule_kind").notNull().default("asap"),
```

- [ ] **Step 2: Generate the migration**

```bash
pnpm --filter @hindsight-os/db generate
git status --porcelain packages/db/migrations
```
Expected: three paths changed. A new `00NN_*.sql`, a new `meta/00NN_snapshot.json`, and `meta/_journal.json`.

- [ ] **Step 3: Give it the plan's name and read what it wrote**

Rename the generated `.sql` to `0063_a_project_says_how_it_is_scheduled.sql`, and set the matching entry's `tag`
in `meta/_journal.json` to `0063_a_project_says_how_it_is_scheduled`. The SQL must hold exactly these two
statements and nothing else:

```sql
CREATE TYPE "hindsight_os"."project_schedule_kind" AS ENUM('asap', 'by_date', 'recurring');--> statement-breakpoint
ALTER TABLE "hindsight_os"."projects" ADD COLUMN "schedule_kind" "hindsight_os"."project_schedule_kind" DEFAULT 'asap' NOT NULL;
```

Anything else means the generator picked up unrelated schema drift. Stop and find out why.

- [ ] **Step 4: Add the header and the backfill**

Put this comment at the top of the generated file:

```sql
-- A project says how it is scheduled.
--
-- This instance holds 31 projects. Seven carry no target date, and the board drew an em dash for each of them.
-- The dash looks like data and carries none. `asap` is what those seven mean: nothing outside fixed a day, so
-- the team finishes the scope as fast as it can. The other 24 carry a date, and every one of those is against
-- a key result, which is R18 ending a hire's first project four weeks out.
--
-- The backfill is safe in this file because the type is created in this file. Postgres refuses a new enum
-- *label* inside the transaction that added it, and Drizzle runs every pending migration in one. A type that
-- is new in the current transaction carries no such restriction, which is why 0060 could default
-- key_results.direction to 'at_least' in the file that created the type.
```

Append the backfill after the column:

```sql
--> statement-breakpoint
-- A project that already holds a target date had a day somebody chose, so it reads as `by_date`. The rest keep
-- the column default.
UPDATE "hindsight_os"."projects" SET "schedule_kind" = 'by_date' WHERE "target_date" IS NOT NULL;
```

- [ ] **Step 5: Set the journal timestamp by hand**

In `meta/_journal.json`, set entry 63's `when` to `1793488848131`. That is entry 62's `1793402448131` plus
86400000. Then:

```bash
node scripts/restamp-migrations.mjs
node scripts/relink-migration-snapshots.mjs
node scripts/check-migrations.mjs
```
Expected: "timestamps already increase with numbering", an intact snapshot chain, and
`migrations: 64 files, no enum label used before its transaction commits`. If `restamp` reports entry 63 out of
order, you left the generator's real-clock stamp in place. Fix the number rather than letting the script nudge
it by one millisecond.

- [ ] **Step 6: Apply and verify against real rows**

```bash
pnpm db:migrate
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='project_schedule_kind' order by e.enumsortorder;"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select schedule_kind, count(*), count(target_date) as with_a_date from hindsight_os.projects group by 1 order by 1;"
```
Expected: three labels, `asap`, `by_date`, `recurring`. Then two rows, measured on this instance on 2026-10-27:
`asap` with 7 projects and 0 dates, `by_date` with 24 projects and 24 dates. An empty label list means the
journal entry is missing or misnamed, or its `when` is older than the newest applied migration.

- [ ] **Step 7: Commit all four files**

```bash
git add packages/db/src/schema.ts packages/db/migrations/0063_a_project_says_how_it_is_scheduled.sql packages/db/migrations/meta/0063_snapshot.json packages/db/migrations/meta/_journal.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(db): projects carry a schedule kind"
```

---

## Task 3: the server carries the kind, and holds the one rule

**This is the task the plan turns on.** `toProject` is the one place every project read passes through, and
`createWithin` builds its insert field by field. Without this step the column exists and nothing reads it.

The rule: a target date is allowed only on a `by_date` schedule. It is checked on the pair after the patch is
applied, because a patch can change either field alone.

**Files:**
- Modify: `apps/server/src/repos/projects.ts`
- Modify: `apps/server/src/services/projects.ts`
- Modify: `apps/server/src/routes/agent-projects.ts`
- Test: `apps/server/src/routes/projects.test.ts`

- [ ] **Step 1: Write the failing tests**

In `apps/server/src/routes/projects.test.ts`, inside the `PATCH` describe block:

```ts
/**
 * D5. The kind and the date have to agree, and the patch is where they stop agreeing: the Boss types a date into
 * a project that says asap, or picks asap on a project that holds a date. Both are one patch, and both are the
 * product reporting two different things about the same work.
 */
it("takes a schedule kind, and refuses a target date that the kind does not allow", async () => {
  const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
  const path = `${base()}/${project.id}`;
  expect(((await (await ctx.request("GET", path)).json()) as { scheduleKind: string }).scheduleKind).toBe("asap");

  // The date alone, on a project that says asap: refused, and the field named.
  const bare = await ctx.request("PATCH", path, { targetDate: "2026-12-31" });
  expect(bare.status).toBe(400);
  expect(((await bare.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((f) => f.path)).toEqual(["targetDate"]);

  // The kind and the date together: taken.
  const dated = await ctx.request("PATCH", path, { scheduleKind: "by_date", targetDate: "2026-12-31" });
  expect(dated.status).toBe(200);
  expect(await dated.json()).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-12-31" });

  // Back to asap while the date is still stored: refused, because the stored date would contradict the kind.
  expect((await ctx.request("PATCH", path, { scheduleKind: "asap" })).status).toBe(400);

  // The Boss clears the date in the same patch, which is what the page sends.
  expect(await (await ctx.request("PATCH", path, { scheduleKind: "asap", targetDate: null })).json()).toMatchObject({ scheduleKind: "asap", targetDate: null });

  // Recurring work has no end, so it has no target date either.
  expect(await (await ctx.request("PATCH", path, { scheduleKind: "recurring" })).json()).toMatchObject({ scheduleKind: "recurring", targetDate: null });
});
```

And in the `POST` describe block:

```ts
/** A person's door is lenient about what is missing and strict about what contradicts. */
it("creates an asap project by default and refuses a create that dates an asap project", async () => {
  expect((await post({ key: "SKD", name: "Schedules" })).body).toMatchObject({ scheduleKind: "asap", targetDate: null });
  expect((await post({ key: "BYD", name: "By a day", scheduleKind: "by_date", targetDate: "2026-12-31" })).body).toMatchObject({ scheduleKind: "by_date" });
  const clash = await post({ key: "CLS", name: "Clash", targetDate: "2026-12-31" });
  expect(clash.res.status).toBe(400);
  expect(clash.body.error.details.fields.map((f: { path: string }) => f.path)).toEqual(["targetDate"]);
});
```

Read the top of the file and match its existing `post`, `base` and `createProject` helpers.

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/routes/projects.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`, with 7 existing tests passing and the 2 new ones failing.

- [ ] **Step 3: Carry the column**

`apps/server/src/repos/projects.ts`, in `ProjectChanges`:
```ts
  /** D5: how the project is scheduled. The service checks it against the target date; this only writes it. */
  scheduleKind?: ProjectScheduleKind;
```
Add `ProjectScheduleKind` to the `@hindsight-os/shared` type import.

In `toProject`, beside the dates:
```ts
    scheduleKind: row.scheduleKind,
```

- [ ] **Step 4: Hold the rule in one function, and call it from both writes**

`apps/server/src/services/projects.ts`. Add `ProjectScheduleKind` to the `@hindsight-os/shared` type import at
line 2, then put this beside the other guards:

```ts
/**
 * D5: a target date belongs to a `by_date` schedule.
 *
 * Checked on the pair rather than on either field, because a patch changes one of them at a time: the Boss
 * types a date into a project that says `asap`, or picks `asap` on a project that already holds a date. Either
 * one leaves the product saying two different things about the same work, so the caller sends both or sends
 * neither. The page does send both.
 *
 * The field named is the date, because the date is the thing the Boss can see on the row.
 */
function requireScheduleAgrees(scheduleKind: ProjectScheduleKind, targetDate: string | null): void {
  if (scheduleKind === "by_date" || targetDate === null) return;
  throw new ValidationError("Request validation failed", { fields: [{ path: "targetDate", message: "Give a target date only on a by_date schedule" }] });
}
```

In `createWithin`, before the insert:
```ts
    requireScheduleAgrees(input.scheduleKind, input.targetDate);
```
and in the `repo.insertProject` call, beside `targetDate`:
```ts
        scheduleKind: input.scheduleKind,
```

In `patch`, after the existing `startDate` and `targetDate` lines:
```ts
        if (patch.scheduleKind !== undefined) changes.scheduleKind = patch.scheduleKind;
        // The pair after the patch, which is why this reads `current` for whichever field the patch left alone.
        requireScheduleAgrees(patch.scheduleKind ?? current.scheduleKind, patch.targetDate !== undefined ? patch.targetDate : current.targetDate);
```
Place it before `repo.updateProject` so a refused patch writes nothing.

Add `scheduleKind` to `AgentProjectInput`:
```ts
  /** D5: `asap` unless the caller said the world fixed the day. The shared shape defaults it. */
  scheduleKind: ProjectScheduleKind;
```
and carry it in `createDerivingKey`'s `createWithin` call:
```ts
          scheduleKind: input.scheduleKind,
```

- [ ] **Step 5: Carry it through the agent door**

`apps/server/src/routes/agent-projects.ts`, in the `createDerivingKey` call:
```ts
      scheduleKind: body.scheduleKind,
```
Update the route's 400 description to name the new refusal.

- [ ] **Step 6: Run them and watch them pass**

```bash
cd apps/server && npx vitest run src/routes/projects.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts --maxWorkers=2
```
Expected: `Test Files 3 passed (3)` and `Tests 38 passed (38)`. Thirty-six exist today across those three files
and this task adds two. `apps/server/src/services/projects.test.ts:149` asserts what an old project reads as;
add `scheduleKind: "asap"` to that `toMatchObject`.

- [ ] **Step 7: Commit**

`/tmp/p11e-t3.txt`:
```
feat(projects): the schedule kind and the target date have to agree

A target date belongs to a `by_date` schedule. The check reads the pair after
the patch, because a patch changes one field at a time: a date typed into a
project that says `asap`, or `asap` picked on a project that holds a date. The
caller sends both fields or neither, and the error names the date.
```

---

## Task 4: every internal create says which kind it opened

Four object literals build a `ProjectCreate`. Each one now names the kind, and each one has a different answer.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts:212`
- Modify: `apps/server/src/services/org-proposals.ts:183`
- Modify: `apps/server/src/services/portability.ts:235,630`
- Modify: `packages/shared/src/api/portability.ts:50`
- Test: `apps/server/src/services/org-proposals.test.ts`

- [ ] **Step 1: Write the failing test**

In `apps/server/src/services/org-proposals.test.ts`, inside the test named "dates every project approval opens
and says what it hands over", add to the per-key-result loop:

```ts
      // D5: the project holds a day, so the row says which kind of day it is. R18 chose it, and R18 stands.
      expect(project.scheduleKind, kr.metric).toBe("by_date");
```

And in `apps/server/src/routes/agent-chief.test.ts:102`, the assertion on the project `start_decomposition`
opens, add the other answer:

```ts
    // D5: the Chief's own breakdown is finished when the Boss has agreed a board. No outside day fixes that.
    expect(body.project).toMatchObject({ scheduleKind: "asap", targetDate: null });
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/agent-chief.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`. The hire's project reads `asap` and the test wants `by_date`. The
`agent-chief` file passes already, because the objective project has no date and so reads `asap`.

- [ ] **Step 3: Name the kind in each of the four literals**

`apps/server/src/routes/agent-chief.ts:212`, the objective project:
```ts
        // D5: nothing outside fixes the day. This project is finished when the Boss has agreed a board.
        scheduleKind: "asap",
```

`apps/server/src/services/org-proposals.ts:183`, the hire's first project:
```ts
        /*
         * D5 with R18. `hireProjectBounds` always returns a day, so the kind is `by_date`.
         *
         * R18 chose that day: four weeks out, or the number's own due date when that is sooner. The charter
         * tells an agent to date a project only when something outside this company fixed the day, and four
         * weeks is this company's own bound. R18 is the Boss's rule and it stands, so the kind reports the day
         * R18 chose. Raise it with him before changing either.
         */
        scheduleKind: "by_date",
```

`apps/server/src/services/portability.ts:235`, the export:
```ts
scheduleKind: p.scheduleKind,
```

`apps/server/src/services/portability.ts:630`, the import:
```ts
              /*
               * A bundle written before this phase carries a target date and no kind, so it parses as `asap`
               * and the create would refuse it. A stored date means somebody chose a day, which is `by_date`.
               */
              scheduleKind: project.targetDate ? "by_date" : project.scheduleKind,
```

`packages/shared/src/api/portability.ts:50`, on `BundleProject`:
```ts
scheduleKind: ProjectScheduleKind.default("asap")
```
Import `ProjectScheduleKind` from `./projects`.

- [ ] **Step 4: Run them and watch them pass**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/agent-chief.test.ts src/routes/portability.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: `Test Files 3 passed (3)`, every test green, and both typechecks silent. A remaining server error
names a `ProjectCreate` literal you have not updated.

- [ ] **Step 5: Commit**

---

## Task 5: the Chief is told how to choose

The tool asks for the kind, and the charter says when each one is right. The charter already holds two rules
about dates. This is the third, and it has to agree with both.

**Files:**
- Modify: `packages/agent-mcp/src/catalog.ts:185`
- Modify: `apps/server/src/onboarding/assets/chief-charter.md`
- Test: `packages/agent-mcp/src/catalog.test.ts`

- [ ] **Step 1: Write the failing test**

In `packages/agent-mcp/src/catalog.test.ts`, extend the `create_project` test:

```ts
    // D5: the kind is the field the model fills in, and asap is what it gets when it says nothing.
    expect(Object.keys(create.input).sort()).toEqual(["deliverable", "goalId", "key", "keyResultId", "leadAgentId", "name", "parentProjectId", "scheduleKind", "startDate", "targetDate"]);
    expect(create.description).toMatch(/as soon as possible/i);
    const input = z.object(create.input);
    expect(input.safeParse({ name: "Production", deliverable: "A week of footage, cut", startDate: "2026-10-24", scheduleKind: "whenever" }).success).toBe(false);
    expect(input.parse({ name: "Production", deliverable: "A week of footage, cut", startDate: "2026-10-24" }).scheduleKind).toBeUndefined();
```

The last line is the one that keeps the existing body assertion true. The catalog's input leaves the field out
when the model says nothing, and the shared shape supplies `asap` at the server.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`, with the key-list assertion failing.

- [ ] **Step 3: Add the field and the sentences**

`packages/agent-mcp/src/catalog.ts:185`, in `create_project`'s `input`:
```ts
scheduleKind: z.enum(["asap", "by_date", "recurring"]).optional(),
```

In its `description`, replace the two sentences about the target date with:
```
Say how the work is scheduled. `asap` is almost always right: you finish the scope as fast as you can, and it is what you get when you say nothing. Use `by_date` only when something outside this company fixes the day, and then give that day as targetDate. Use `recurring` for work that repeats, and attach the routines that do it. A date you invented is a promise the board reports as real, so give no date on an `asap` project.
```

- [ ] **Step 4: Add the rule to the charter**

`apps/server/src/onboarding/assets/chief-charter.md`. The two rules it already holds are at lines 112 and 115.
The first says a key result's date is a real outside date and today is not one. The second says a project's
dates are not outside dates, so never say how long something takes. Replace the third bullet, the one beginning
"Give a project a target date only when", with:

```markdown
- Every project says how it is scheduled, and `asap` is almost always the answer. It means you finish the scope
  as fast as you can. It is a choice you made, and the Boss reads it as one.
- Use `by_date` only when something outside this company fixes the day: a conference, a contract, a launch the
  Boss named. Give that day, and only that day. A date you invented is a promise, and the board reports it to
  the Boss as though somebody had chosen it.
- Use `recurring` for work that repeats, and put the routines that do it on that project.
```

Also update the `create_project` row of the desk table at line 75:
```markdown
| `create_project` | Work that moves one number. Give a deliverable, a start date and how it is scheduled. |
```

Read the two date rules again after you write this. All three must agree. A key result carries an outside
date. A project carries one only when the world fixed the day. `asap` is the honest answer the rest of the time.

- [ ] **Step 5: Run it and watch it pass**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2
cd ../../apps/server && npx vitest run src/services/onboarding.test.ts --maxWorkers=2
```
Expected: `Test Files 1 passed (1)` and `Tests 12 passed (12)` for the catalog, and the onboarding file green.
The charter reaches the Chief through `apps/server/src/onboarding/assets.ts:21`, which reads the file at
startup, so a running dev server needs a restart to serve the new text.

- [ ] **Step 6: Commit**

---

## Task 6: the project page says the schedule

**Files:**
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Modify: `apps/web/src/test/fixtures.ts:328`
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Write the failing test**

In `apps/web/src/components/projects/project-page.test.tsx`:

```ts
/**
 * The target date field on its own told the Boss nothing when it was empty, and empty is what almost every
 * project is. The schedule says what the empty date means, and the date appears only where a date belongs.
 */
it("shows the schedule and hides the date on an asap project", async () => {
  mockFetch(routes());
  renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
  await screen.findByRole("heading", { name: "Operations" });
  expect(screen.getByRole("combobox", { name: "Schedule" })).toHaveTextContent("As soon as possible");
  expect(screen.queryByLabelText("Target date")).not.toBeInTheDocument();
});

it("shows the date on a by_date project", async () => {
  mockFetch([{ path: `${base}/projects/${ids.project}`, body: project({ scheduleKind: "by_date", targetDate: "2026-12-01" }) }, ...routes()]);
  renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
  await screen.findByRole("heading", { name: "Operations" });
  expect(await screen.findByLabelText("Target date")).toHaveValue("2026-12-01");
});

/** Picking a kind that holds no date clears the date in the same patch, because the server refuses the pair. */
it("clears the target date when the Boss moves a dated project to asap", async () => {
  const user = userEvent.setup();
  const dated = project({ scheduleKind: "by_date", targetDate: "2026-12-01" });
  const calls = mockFetch([
    { path: `${base}/projects/${ids.project}`, body: dated },
    { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project() },
    ...routes(),
  ]);
  renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
  await screen.findByRole("heading", { name: "Operations" });
  await user.click(screen.getByRole("combobox", { name: "Schedule" }));
  await user.click(await screen.findByRole("option", { name: "As soon as possible" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
  expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ scheduleKind: "asap", targetDate: null });
});
```

`mockFetch` picks the **first** matching route (`apps/web/src/test/mock-fetch.ts:31` uses `routes.find`), so an
override for a path `routes()` already holds goes before the spread.

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: `Tests: 3 failed, 2 passed, 5 total`. Two tests exist today.

- [ ] **Step 3: Give the fixture a kind**

`apps/web/src/test/fixtures.ts:328`, in `project()`, beside `targetDate: null`:
```ts
    /** D5: a project nothing outside dated. Almost every project on the Boss's instance reads this way. */
    scheduleKind: "asap",
```

- [ ] **Step 4: Replace the date row with a schedule**

`apps/web/src/components/projects/project-page.tsx`. Import `ProjectScheduleKind` from `@hindsight-os/shared`,
add `const tk = useTranslations("projects.scheduleKind");`, and replace the `targetDate` `PropertyRow` with:

```tsx
            <PropertyRow label={t("schedule")}>
              <Select
                value={project.scheduleKind}
                onValueChange={(value) => {
                  const parsed = ProjectScheduleKind.safeParse(value);
                  // A kind that holds no date clears the date in the same patch. The server refuses the pair,
                  // and a date the row no longer shows is worse than no date at all.
                  if (parsed.success) update(parsed.data === "by_date" ? { scheduleKind: parsed.data } : { scheduleKind: parsed.data, targetDate: null });
                }}
                {...disabled}
              >
                <SelectTrigger aria-label={t("schedule")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ProjectScheduleKind.options.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {tk(kind)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            {project.scheduleKind === "by_date" ? (
              <PropertyRow label={t("targetDate")}>
                <Input type="date" aria-label={t("targetDate")} value={project.targetDate ?? ""} onChange={(event) => update({ targetDate: event.target.value || null })} disabled={patch.isPending} />
              </PropertyRow>
            ) : null}
```

`apps/web/src/messages/en.json`, under `projects`:
```json
    "scheduleKind": {
      "asap": "As soon as possible",
      "by_date": "By a fixed date",
      "recurring": "Repeating work"
    },
```
and under `projects.page`, beside `targetDate`:
```json
      "schedule": "Schedule",
```
Change `projects.page.targetDate` from `"Target"` to `"Target date"`. The label then matches the one the tests
query, and it reads as a date to somebody who sees it alone.

- [ ] **Step 5: Run them and watch them pass**

```bash
cd apps/web && npx jest src/components/projects
```
Expected: `Test Suites: 2 passed, 2 total` and `Tests: 11 passed, 11 total`. Eight exist today across the two
test files in that directory and this task adds three.

- [ ] **Step 6: Commit**

---

## Task 7: a recurring project shows the routines on it

D5 puts Routines on a `recurring` project. The link already exists: `routines.project_id` has pointed at a
project since P6b W10, and `Routine` carries `projectId` and `projectName`. Nothing showed it from the project.

**Files:**
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D5: a recurring project is where routines attach. The link has existed since P6b W10 and no page showed it,
 * so a project whose work repeats read as a project with nothing in it.
 */
it("lists the routines of a recurring project, and says so when it has none", async () => {
  const recurring = project({ scheduleKind: "recurring" });
  const standup = {
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40",
    name: "Morning standup",
    description: "",
    instructions: "Read the board.",
    taskTitle: "Standup for {date}",
    agentId: ids.writer,
    agentName: "Wren Ito",
    projectId: ids.project,
    projectName: "Operations",
    goalId: null,
    priority: 0,
    enabled: true,
    skipWhenOpen: true,
    triggers: [],
    lastRun: null,
    nextDueAt: null,
    revisionCount: 1,
    createdBy: null,
    createdAt: "2026-10-22T00:00:00.000Z",
    updatedAt: "2026-10-22T00:00:00.000Z",
  };
  const elsewhere = { ...standup, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f41", name: "Weekly review", projectId: null, projectName: null };

  mockFetch([{ path: `${base}/projects/${ids.project}`, body: recurring }, ...routes(), { path: `${base}/routines`, body: { items: [standup, elsewhere] } }]);
  renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
  await screen.findByRole("heading", { name: "Operations" });
  expect(await screen.findByRole("link", { name: "Morning standup" })).toHaveAttribute("href", `/c/acme/routines/${standup.id}`);
  expect(screen.queryByText("Weekly review")).not.toBeInTheDocument();
});
```

The routine link is `/c/{slug}/routines/{id}`, which is what the routines list uses
(`apps/web/src/components/routines/routines-page.tsx:93`) and what the app route serves
(`apps/web/src/app/[locale]/c/[slug]/routines/[id]/page.tsx`).

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: one new failure. The page requests no routines.

- [ ] **Step 3: Add the section as its own component**

In `apps/web/src/components/projects/project-page.tsx`. Import `useRoutines` from `@/lib/api/routines`. Write it
as a separate component. `useRoutines` takes no `enabled` option (`apps/web/src/lib/api/routines.ts:41`), so a
hook in `ProjectPageContent` would fetch the company's routines on every project page.

```tsx
/**
 * D5: the routines of a recurring project.
 *
 * Its own component so the hook runs only where the section does. `useRoutines` has no `enabled` option, and a
 * project that does not repeat has no reason to ask the server for routines at all.
 */
function RecurringRoutines({ companyId, slug, projectId }: { companyId: string; slug: string; projectId: string }) {
  const t = useTranslations("projects.page");
  const routines = useRoutines(companyId);
  const mine = (routines.data?.items ?? []).filter((routine) => routine.projectId === projectId);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("routines")}</h2>
      {mine.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noRoutines")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {mine.map((routine) => (
            <li key={routine.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-3">
              <Link href={`/c/${slug}/routines/${routine.id}`} className="text-[13px] font-semibold text-foreground hover:underline">
                {routine.name}
              </Link>
              <span className="text-[12px] text-muted-foreground">{routine.enabled ? t("routineOn") : t("routineOff")}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
```

Render it in `ProjectPageContent`, after the tasks section:
```tsx
          {project.scheduleKind === "recurring" ? <RecurringRoutines companyId={companyId} slug={slug} projectId={project.id} /> : null}
```

`apps/web/src/messages/en.json`, under `projects.page`:
```json
      "routines": "Routines",
      "noRoutines": "No routine writes work into this project yet",
      "routineOn": "On",
      "routineOff": "Off",
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/projects
```
Expected: `Test Suites: 2 passed, 2 total` and `Tests: 12 passed, 12 total`.

- [ ] **Step 5: Commit**

---

## Task 8: the lists stop drawing an em dash

Two lists show a project's date. The projects table prints `—` for a null one, and that dash carries no fact.
The objective page prints "No dates set". Both now say the schedule.

**Files:**
- Modify: `apps/web/src/components/projects/projects-table.tsx`
- Modify: `apps/web/src/components/goals/project-row.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/projects/projects-page.test.tsx`, `apps/web/src/components/goals/project-row.test.tsx`

- [ ] **Step 1: Write the failing tests**

In `apps/web/src/components/projects/projects-page.test.tsx`:
```ts
/**
 * The column printed an em dash for every project nothing outside had dated, which is almost all of them. An em
 * dash looks like a value and carries none. The column says the schedule and shows a date where there is one.
 */
it("says the schedule in the column instead of drawing a dash", async () => {
  mockFetch(routes([project(), project({ id: ids.project2, key: "VID", name: "Videos", scheduleKind: "by_date", targetDate: "2026-12-01" })]));
  renderWithProviders(<ProjectsPage />, { company: company() });
  expect(await screen.findByText("As soon as possible")).toBeInTheDocument();
  expect(screen.queryByText("—")).not.toBeInTheDocument();
});
```
`routes()` in that file takes the project list as its argument (`projects-page.test.tsx:10`), and `ids.project2`
already exists in `apps/web/src/test/fixtures.ts:159`.

In `apps/web/src/components/goals/project-row.test.tsx`:
```ts
/** D5: the row says what the missing date means, which is that the work finishes as fast as the team can. */
it("says the schedule on a project with no outside day, and the dates on one with a day", () => {
  renderRow(structureProject({ scheduleKind: "asap", startDate: "2026-11-16", targetDate: null }));
  expect(screen.getByText("As soon as possible")).toBeInTheDocument();
  const { unmount } = renderRow(structureProject({ scheduleKind: "recurring", startDate: null, targetDate: null }));
  expect(screen.getByText("Repeats")).toBeInTheDocument();
  unmount();
  renderRow(structureProject({ scheduleKind: "by_date", startDate: "2026-11-16", targetDate: "2026-12-01" }));
  expect(screen.getByText(/2026/)).toBeInTheDocument();
});
```
The existing test at `project-row.test.tsx:69` asserts "No dates set" on a project with neither date. That
project now reads `asap`, so update it rather than keeping both.

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/projects/projects-page.test.tsx src/components/goals/project-row.test.tsx
```
Expected: both suites fail.

- [ ] **Step 3: Say the schedule**

`apps/web/src/components/projects/projects-table.tsx`. Add `const tk = useTranslations("projects.scheduleKind");`
and replace the last cell:
```tsx
              {/* A date where the world fixed one, and the schedule everywhere else. An em dash reads as data. */}
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">
                {project.scheduleKind === "by_date" && project.targetDate ? formatDate(project.targetDate) : tk(project.scheduleKind)}
              </TableCell>
```
Change the header to `{t("columns.schedule")}`, and in `en.json` rename `projects.columns.targetDate` to
`projects.columns.schedule` with the value `"Schedule"`. `projects-table.tsx` is the only reader of that key.

`apps/web/src/components/goals/project-row.tsx`, replace the `when` expression:
```tsx
  /*
   * What the row says about when. The schedule answers first, because `asap` and `recurring` carry no date and
   * an empty date cell told the Boss nothing. Only `by_date` reads the dates.
   */
  const when =
    project.scheduleKind === "recurring"
      ? t("repeats")
      : project.scheduleKind === "asap"
        ? t("asap")
        : project.targetDate
          ? project.startDate
            ? t("dateRange", { start: formatDate(project.startDate), target: formatDate(project.targetDate) })
            : t("dueOn", { date: formatDate(project.targetDate) })
          : project.startDate
            ? t("startsOn", { date: formatDate(project.startDate) })
            : t("noDates");
```
Update the component's doc comment, which today says the row names a missing bound. It now names the schedule.

`en.json`, under `goals.objective`:
```json
      "asap": "As soon as possible",
      "repeats": "Repeats",
```

- [ ] **Step 4: Run the whole web suite**

```bash
cd apps/web && npx jest
```
Expected: every suite green. Read the suite and test totals. A project fixture used by another page may need
`scheduleKind`, and `structureProject` inherits it from `project()` through `Project.extend`.

- [ ] **Step 5: Commit**

---

## Task 9: watch it on a live company

The tests prove the shapes. This proves the product.

- [ ] **Step 1: Run every suite this plan touched**

```bash
cd packages/shared && npx vitest run --maxWorkers=2
cd ../agent-mcp && npx vitest run --maxWorkers=2
cd ../../apps/web && npx jest
cd ../server && npx vitest run src/routes/projects.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts src/services/org-proposals.test.ts src/routes/agent-chief.test.ts src/routes/portability.test.ts src/services/onboarding.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
npx tsc -p apps/server/tsconfig.json --noEmit
node scripts/check-migrations.mjs
```
Read each file count and test count. Do not run the whole `apps/server` suite.

- [ ] **Step 2: Read what the existing companies now say**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "
select c.slug, p.key, p.schedule_kind, p.target_date
from hindsight_os.projects p join hindsight_os.companies c on c.id = p.company_id
order by c.slug, p.key;"
```
Expected: every project carries a kind, and no `asap` row carries a date.

- [ ] **Step 3: Make a company and let the Chief open a project**

Through the UI at `http://localhost:3200`. Give the Chief an objective, let her reach `start_decomposition`, and
approve the team she proposes. Then:

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select key, name, schedule_kind, start_date, target_date from hindsight_os.projects where company_id='$C' order by key;"
```
Expected: the objective project reads `asap` with no date. Each hire's project reads `by_date` with the day R18
chose.

- [ ] **Step 4: Read the pages**

- The projects list shows "As soon as possible" where it used to show an em dash.
- The project page shows a Schedule row, and the Target date field only on a `by_date` project.
- Moving a dated project to `asap` succeeds and clears the date.
- Moving a project to `recurring` shows the Routines section.
- The objective page row says the schedule instead of "No dates set".

- [ ] **Step 5: Record what you saw**

Append the numbers to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what you did not verify.

---

## What this plan does not do

- **No routine is created, moved or refused.** The link from a routine to a project already exists and P11e only
  shows it. P11c owns connecting routines to a plan, and that is where a `recurring` project gets its operational
  layer.
- **No change to R18.** `hireProjectBounds` still ends a hire's first project four weeks out, or on the
  number's own due date when that is sooner. That project reads `by_date`. The charter tells an agent to date a
  project only when something outside fixes the day. Four weeks is this company's own bound, so the two rules
  disagree. The disagreement covers most of the data: of the 31 projects on this instance, all 24 that carry a
  date are R18's hire projects. So `by_date` on this instance mostly means "R18 chose the day"
  rather than "the world fixed the day". R18 is the Boss's rule and it stands until he says otherwise. Task 4
  records the tension in a comment at the one line where it lives. **Show the Boss this bullet.** The fix is a
  product decision: either R18's bound stops being a target date, or `by_date` admits a day the product chose.
- **No schedule control in the create dialog.** `apps/web/src/components/projects/new-project-dialog.tsx` sends
  no dates today, so every project a person opens by hand reads `asap`, which is the honest answer. The Boss
  changes it on the page. Adding a third control to a dialog that holds four would need its own reason.
- **No `recurring` requirement on a routine's project.** A routine can still point at an `asap` project, as every
  routine on this instance does. Refusing that would stop work that runs today, and the decision belongs with
  P11c.
- **No filter or sort by schedule kind.** The lists say the kind. Nothing yet selects on it, because no page has
  asked.
