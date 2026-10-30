# P11e schedule kinds: implementation plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project says how it is scheduled. Most projects say `asap`, and the page says it in words.

**Architecture:** `projects` gains one column, `schedule_kind`, with three values. `asap` is the default and the
common case. The team runs in minutes and the world fixed no day. The agents finish the scope as fast as they
can. `by_date` carries a day the world fixed. `recurring` is work that repeats, and the company's Routines
already point at a project through `routines.project_id`. R15's nullable `targetDate` stays exactly as it is.

**One asymmetry, and it is deliberate.** The agent door refuses a target date on any kind but `by_date`. The
Boss's own door refuses nothing. A model that invents a date is the fault this product already walked into, so
the door a model calls holds the rule. The Boss may set whatever pair he likes, and the page shows him both the
kind and the day. D5 asks that `asap` be a stated intent. It does not ask the product to argue with the Boss.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl for every user-facing string.

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md`, decision D5.

**Finished context:** `docs/superpowers/plans/2026-10-27-p11a-what-the-boss-pays.md` is implemented and merged.
Read its "Four things that will catch you out" before you touch a migration.

**Ordering with P11d.** Task 6 puts the schedule line on P11d's deliverable card.
`docs/superpowers/plans/2026-10-27-p11d-deliverables-front-door.md` creates that card, and its own "What to
revisit" section asks for exactly this line. **Land P11d first.** If P11e has to land first, do Task 6 Step 4
and leave Step 3 to P11d.

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never
  use 5432 to 5436. Never run `pnpm db:reset`.
- `apps/server` runs under `tsx watch`. Editing `apps/server/src` or `packages/shared` restarts the dev server
  and orphans any live agent run. Before editing either, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Record the number. **Do not wait for `0`. It never comes.** A measured attempt waited 25 minutes and the count
  rose from 2 to 3: this instance starts a run about every five minutes and a run lasts 3 to 20 minutes. Instead:
  write every source file your task needs in one pass, so the watcher restarts once rather than once per file.
  The runtime recovers what it orphans. `apps/server/src/index.ts:87` and `apps/server/src/runtime/recovery.ts:14`
  reconcile orphaned runs at boot and retry each once, and a measured restart produced three `orphaned` failures
  and three replacement runs within thirty seconds. Report the count you saw before and after.
- **Both test runners exit 0 when the path matches no file.** So every verification step below names the file
  count and the test count. Read those two numbers. An exit code of 0 proves nothing on its own.
- **Seven files take an edit from P11d as well, so this plan does not hard-code their test counts.** They are
  `apps/web/src/components/projects/project-page.tsx` and its test, `apps/web/src/messages/en.json`,
  `apps/web/src/test/fixtures.ts`, `apps/server/src/onboarding/assets/chief-charter.md` and its
  `assets.test.ts`, `apps/server/src/routes/agent-projects.ts` and its test,
  `apps/server/src/services/projects.ts`, and `packages/agent-mcp/src/catalog.ts` and its test. For each of
  those, **run the file and write down its test count before you edit it**, then check that the count grows by
  the number this plan says. An absolute number would be right only for whichever plan lands first.
- Run the token check after any change under `apps/web/src`:
  ```bash
  node scripts/check-design-tokens.mjs
  ```
  It must print `token lint: ok (apps/web/src, packages/ui/src)`. Read it before you write a class name.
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
run at all. Commit `868aa11` repaired exactly that. Appending a data statement to a **generated** file is fine
and has precedent: `0055`, `0057`, `0058` and `0059` all do it. Snapshots record the schema, and an `UPDATE`
changes no schema.

**`.default()` makes a Zod field required in the inferred output type.** This is the trap D5 sets, because `asap`
is a default that wants to be written as one. Two different answers here, and the difference matters:

- `ProjectCreate` and `AgentProjectCreate` already work this way. Ten of the twelve fields on `ProjectCreate`
  carry a `.default()`; only `key` and `name` do not (`packages/shared/src/api/projects.ts:49-50`). All four of
  its object literals name all twelve fields today. So `scheduleKind: …default("asap")` is the house pattern,
  and Task 4 updates those four literals. They are: `apps/server/src/routes/agent-chief.ts:212`,
  `apps/server/src/services/projects.ts:260`, `apps/server/src/services/org-proposals.ts:183`,
  `apps/server/src/services/portability.ts:630`.
- `ProjectPatch` takes `.optional()`, like every other field it holds. Never `.default()` there: the patch is
  partial by definition, and a default would make every patch claim a schedule the caller never sent.

**Existing tests break in three ways, and only one of them is a typecheck.**

1. A required `scheduleKind` makes a hand-written `Project.parse` throw at runtime:
   `packages/shared/src/api/projects.test.ts:125` and `:150`.
2. The agent door's new refusal rejects every existing case that sends a target date:
   `projects.test.ts:61`, `:67`, `:82`, `:90`, and the `bounded` helper at
   `apps/server/src/routes/agent-projects.test.ts:18`. That helper has **23 call sites across 9 tests**, and one
   line fixes all of them.
3. Four web assertions read the old copy: `apps/web/src/components/goals/project-row.test.tsx:33`, `:71`, `:79`
   and `:82`, and `apps/web/src/components/projects/projects-page.test.tsx:40` with its test name at `:31`.

`packages/agent-mcp/src/catalog.test.ts:86` also asserts the sorted key list of `create_project`'s input. Tasks
1, 5, 6 and 8 fix every one of these by name.

## File structure

**Shared contract.** What a schedule kind is, and which door holds the rule.
- Modify `packages/shared/src/api/projects.ts`: the enum, the four shapes, and the agent door's refusal.
- Modify `packages/shared/src/api/portability.ts:50`: `BundleProject` carries the kind.

**Database.** The column, and what existing rows read as.
- Modify `packages/db/src/schema.ts:47` (the enum) and `:505` (the `projects` table).
- Generate `packages/db/migrations/0063_a_project_says_how_it_is_scheduled.sql`, its snapshot, and the journal.

**Server.** Carrying the column.
- Modify `apps/server/src/repos/projects.ts`: `ProjectChanges`, `toProject`.
- Modify `apps/server/src/services/projects.ts`: `createWithin`, `patch`, `AgentProjectInput`.
- Modify `apps/server/src/routes/agent-projects.ts`: pass the body's kind on.
- Modify `apps/server/src/routes/agent-chief.ts:212`, `apps/server/src/services/org-proposals.ts:183`,
  `apps/server/src/services/portability.ts:235,630`.

**The agent's instructions.** What the Chief is told.
- Modify `packages/agent-mcp/src/catalog.ts:185`: the `create_project` input and description.
- Modify `apps/server/src/onboarding/assets/chief-charter.md`: one rule beside the two date rules it has.

**Web.** What the Boss reads.
- Modify `apps/web/src/components/projects/deliverable-card.tsx` (P11d creates it): the schedule beside the
  status.
- Modify `apps/web/src/components/projects/project-page.tsx`: the Schedule control in the context pane, and the
  routines of a recurring project.
- Modify `apps/web/src/components/projects/projects-table.tsx`: the column says the schedule.
- Modify `apps/web/src/components/goals/project-row.tsx`: the objective page says the schedule.
- Modify `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts:328`.

---

## Task 1: a project carries a schedule kind

D5: `asap` is the agent default and a stated intent. A null target date used to leave the reader guessing. It
now reads `asap`.

**Files:**
- Modify: `packages/shared/src/api/projects.ts`
- Test: `packages/shared/src/api/projects.test.ts`
- Test: `apps/server/src/routes/agent-projects.test.ts:18` (the `bounded` helper only)

- [ ] **Step 1: Write the failing tests**

Append to `packages/shared/src/api/projects.test.ts`, and add `ProjectScheduleKind` to the import at the top of
the file. **Keep that import even though no test names the symbol after Step 3.** It is what makes the file fail
first: the file cannot compile until the enum exists, which is the failure this step is for.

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
   * The agent door refuses the contradiction. This is the door that invented a month on the walk, and a project
   * that says asap and carries a day has told the Boss two different things about the same work.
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

  /**
   * The Boss's door takes any pair he likes. He is looking at the project, and a product that refuses his own
   * date has told him he used it wrong. The asymmetry is the point: the rule holds where a model calls.
   */
  it("takes a target date on an asap project through the person's door, and through a patch", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations", targetDate: "2026-12-01" })).toMatchObject({ scheduleKind: "asap", targetDate: "2026-12-01" });
    expect(ProjectPatch.parse({ scheduleKind: "asap" })).toEqual({ scheduleKind: "asap" });
    expect(ProjectPatch.parse({ name: "Ops" })).toEqual({ name: "Ops" });
  });
});
```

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
    /** D5: `asap` unless the caller says otherwise. A person may still give any pair of kind and date. */
    scheduleKind: ProjectScheduleKind.default("asap"),
```

In `ProjectPatch`. **Optional, never defaulted**, for the reason at the top of this plan:
```ts
    /** D5: the Boss changes how a project is scheduled. Nothing here refuses the pair he chooses. */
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
   * D5: at this door a target date belongs to a `by_date` schedule. The walk on 2026-10-24 found a project the
   * Chief had dated a month out because the field was there, and the board reported that month as a promise.
   * A date here now needs the caller to say the world fixed the day. The person's door holds no such rule.
   */
  .refine((project) => project.scheduleKind === "by_date" || project.targetDate === null, {
    path: ["targetDate"],
    message: "Give a target date only on a by_date schedule",
  })
```

- [ ] **Step 4: Fix the assertions the new field breaks**

The field is new, so an object that names every field has to name it. Do not loosen a `toEqual` to a
`toMatchObject`.

- `projects.test.ts:7`, the `ProjectCreate.parse` round trip: add `scheduleKind: "asap",` to the expectation.
- `projects.test.ts:125`, the first `Project.parse`: add `scheduleKind: "asap",` to the input.
- `projects.test.ts:150`, the second `Project.parse`, which carries a target date: add
  `scheduleKind: "by_date",` to the input.

- [ ] **Step 5: Fix the assertions the new refusal breaks**

Every existing agent-door case that sends a target date now has to say `by_date`. Add
`scheduleKind: "by_date"` to the **input** of each:

- `projects.test.ts:61`, the backwards-date `safeParse`. Both refinements run, so without this the test sees
  `targetDate` twice and its `toEqual(["targetDate"])` fails. With `by_date` only the order check fires.
- `projects.test.ts:67`, the `AgentProjectCreate.parse` round trip. Add it to the input, and add
  `scheduleKind: "by_date",` to the expected object.
- `projects.test.ts:82`, the `dates` helper. Both of its cases carry a target date.
- `projects.test.ts:90`, the `withDeliverable` helper. Every case carries a target date.
- `apps/server/src/routes/agent-projects.test.ts:18`, the `bounded` helper. It has 23 call sites across 9 tests
  and every body it builds sends `targetDate: "2026-11-21"`. One line fixes all of them.

- [ ] **Step 6: Run them and watch them pass**

```bash
cd packages/shared && npx vitest run src/api/projects.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
```
Expected: `Test Files 1 passed (1)` and `Tests 18 passed (18)`. Thirteen tests exist today and this task adds
five. A count of 13 means vitest matched the old file and your tests are not in it. `packages/shared`
typechecks with no output.

`apps/server/src/routes/agent-projects.test.ts` needs the database, so Task 3 runs it. Edit its `bounded` helper
now, with Step 5.

`apps/server` does **not** typecheck clean yet, and it must not. It reports four errors, one for each
`ProjectCreate` literal that does not yet name the new field. Tasks 3 and 4 clear them. Do not cast anything to
silence one.

- [ ] **Step 7: Commit**

`/tmp/p11e-t1.txt`:
```
feat(projects): a project says how it is scheduled

Every project now carries a schedule kind. `asap` is the default and the
common case: nothing outside fixes a day, and the team finishes the scope as
fast as it can. `by_date` carries a day the world fixed. `recurring` is work
that repeats.

The agent door refuses a target date on any kind but `by_date`. A model
inventing a month is the fault the walk found. The person's door refuses
nothing, because the Boss is looking at the project.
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
-- This instance holds 31 projects. Seven carry no target date, and the board printed an em dash for each of
-- them. An em dash is something the Boss cannot act on. `asap` is what those seven mean: nothing outside fixed
-- a day, so the team finishes the scope as fast as it can. The other 24 carry a date, and every one of those
-- is against a key result, which is R18 ending a hire's first project four weeks out.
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

## Task 3: the server carries the kind

**This is the task the plan turns on.** `toProject` is the one place every project read passes through, and
`createWithin` builds its insert field by field. Without this step the column exists and nothing reads it.

No rule lives here. The agent door's refusal is in the shared shape, and the Boss's patch takes whatever pair
he sends.

**Files:**
- Modify: `apps/server/src/repos/projects.ts`
- Modify: `apps/server/src/services/projects.ts`
- Modify: `apps/server/src/routes/agent-projects.ts`
- Test: `apps/server/src/routes/projects.test.ts`
- Test: `apps/server/src/routes/agent-projects.test.ts`

- [ ] **Step 1: Record the counts you start from**

```bash
cd apps/server && npx vitest run src/routes/projects.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts --maxWorkers=2
```
Expected today: `Test Files 3 passed (3)` and `Tests 35 passed (35)`, which is 7 plus 19 plus 9. Write the
number down. `agent-projects.test.ts` takes an edit from P11d as well, so check the growth rather than the
total.

- [ ] **Step 2: Write the failing tests**

In `apps/server/src/routes/projects.test.ts`, inside the `PATCH` describe block:

```ts
/**
 * D5. The Boss sets the pair he wants. He is looking at the project, so a date he typed is a date he meant, and
 * the kind he picked is the kind he meant. The product keeps both and shows both.
 */
it("takes a schedule kind, and keeps whatever pair of kind and date the Boss sends", async () => {
  const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
  const path = `${base()}/${project.id}`;
  expect(((await (await ctx.request("GET", path)).json()) as { scheduleKind: string }).scheduleKind).toBe("asap");

  expect(await (await ctx.request("PATCH", path, { scheduleKind: "by_date", targetDate: "2026-12-31" })).json()).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-12-31" });

  // Back to asap with the date still stored. The product does not argue with him, and the page shows both.
  expect(await (await ctx.request("PATCH", path, { scheduleKind: "asap" })).json()).toMatchObject({ scheduleKind: "asap", targetDate: "2026-12-31" });

  // And he can clear the date on its own.
  expect(await (await ctx.request("PATCH", path, { targetDate: null })).json()).toMatchObject({ scheduleKind: "asap", targetDate: null });

  expect(await (await ctx.request("PATCH", path, { scheduleKind: "recurring" })).json()).toMatchObject({ scheduleKind: "recurring" });
});
```

And in the `POST` describe block:

```ts
/** A project a person opens says `asap` unless they chose otherwise. */
it("creates an asap project by default and takes the kind the caller gives", async () => {
  expect((await post({ key: "SKD", name: "Schedules" })).body).toMatchObject({ scheduleKind: "asap", targetDate: null });
  expect((await post({ key: "BYD", name: "By a day", scheduleKind: "by_date", targetDate: "2026-12-31" })).body).toMatchObject({ scheduleKind: "by_date", targetDate: "2026-12-31" });
});
```

In `apps/server/src/routes/agent-projects.test.ts`, the asymmetry at the door a model calls:

```ts
/**
 * D5. The rule holds here and nowhere else. A model that invents a month is the fault the walk on 2026-10-24
 * found, and the board then reported that month to the Boss as a day somebody had chosen.
 */
it("refuses an agent a target date unless the schedule says by_date, and names the field", async () => {
  const chief = await aChiefCompany(ctx);
  const refused = await open(chief.token, bounded({ name: "Production", scheduleKind: "asap" }));
  expect(refused.status).toBe(400);
  expect(((await refused.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((field) => field.path)).toContain("targetDate");
  expect((await opened(chief.token, bounded({ name: "Production" }))).scheduleKind).toBe("by_date");
});
```

That second line depends on Task 1 Step 5 adding `scheduleKind: "by_date"` to `bounded`. Read the top of each
file and match its existing helpers.

- [ ] **Step 3: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/routes/projects.test.ts src/routes/agent-projects.test.ts --maxWorkers=2
```
Expected: two files failing. `scheduleKind` is absent from every response.

- [ ] **Step 4: Carry the column**

`apps/server/src/repos/projects.ts`, in `ProjectChanges`:
```ts
  /** D5: how the project is scheduled. The caller chooses it; this only writes it. */
  scheduleKind?: ProjectScheduleKind;
```
Add `ProjectScheduleKind` to the `@hindsight-os/shared` type import.

In `toProject`, beside the dates:
```ts
    scheduleKind: row.scheduleKind,
```

`apps/server/src/services/projects.ts`. Add `ProjectScheduleKind` to the `@hindsight-os/shared` type import at
line 2. In `createWithin`, in the `repo.insertProject` call beside `targetDate`:
```ts
        scheduleKind: input.scheduleKind,
```

In `patch`, after the existing `targetDate` line:
```ts
        if (patch.scheduleKind !== undefined) changes.scheduleKind = patch.scheduleKind;
```

Add `scheduleKind` to `AgentProjectInput`:
```ts
  /** D5: `asap` unless the caller said the world fixed the day. The shared shape defaults it and checks it. */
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
Expected: `Test Files 3 passed (3)`, and a test count **three higher** than the number you wrote down in
Step 1. That is 38 if P11d has not landed.
`apps/server/src/services/projects.test.ts:149` asserts what an old project reads as; add
`scheduleKind: "asap"` to that `toMatchObject`.

- [ ] **Step 7: Commit**

`/tmp/p11e-t3.txt`:
```
feat(projects): the server reads and writes the schedule kind

`toProject` carries the column, so every read of a project says how it is
scheduled. The create and the patch write it.

No rule lives here. The agent door's shape refuses a target date on any kind
but `by_date`. The Boss's patch takes whatever pair he sends.
```

---

## Task 4: every internal create says which kind it opened

Four object literals build a `ProjectCreate`. Each one now names the kind, and each one has a different answer.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts:212`
- Modify: `apps/server/src/services/org-proposals.ts:183`
- Modify: `apps/server/src/services/portability.ts:235,630`
- Modify: `packages/shared/src/api/portability.ts:50`
- Test: `apps/server/src/services/org-proposals.test.ts`, `apps/server/src/routes/agent-chief.test.ts`

- [ ] **Step 1: Write the failing tests**

In `apps/server/src/services/org-proposals.test.ts`, inside the test named "dates every project approval opens
and says what it hands over", add to the per-key-result loop:

```ts
      // D5: the project holds a day, so the row says which kind of day it is. R18 chose it, and R18 stands.
      expect(project.scheduleKind, kr.metric).toBe("by_date");
```

In `apps/server/src/routes/agent-chief.test.ts:102`, the assertion on the project `start_decomposition` opens,
add the other answer:

```ts
    // D5: the Chief's own breakdown is finished when the Boss has agreed a board. No outside day fixes that.
    expect(body.project).toMatchObject({ scheduleKind: "asap", targetDate: null });
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/agent-chief.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`. The hire's project reads `asap` and the test wants `by_date`. Vitest
transpiles without typechecking, so the literal with no `scheduleKind` still runs. `input.scheduleKind` is then
`undefined`, Drizzle leaves the column out of the insert, and the database default fills in `asap`. The
`agent-chief` file passes already, because the objective project has no date and so reads `asap`.

`npx tsc -p apps/server/tsconfig.json --noEmit` is the other half of this failure. It names each of the four
literals that does not yet carry the field.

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
               * A bundle written before this phase carries a target date and no kind, so it parses as `asap`.
               * A stored date means somebody chose a day, which is `by_date`.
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

- [ ] **Step 1: Record the counts, then change the test**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2
cd ../../apps/server && npx vitest run src/onboarding/assets.test.ts --maxWorkers=2
```
Both files take an edit from P11d as well. Write both counts down. This task adds no test to either, so both
counts must be unchanged at the end.

In `packages/agent-mcp/src/catalog.test.ts`, **replace** the key-list assertion at line 86 rather than adding
one beside it, then add four lines to the same test:

```ts
    // D5: the kind is the field the model fills in, and asap is what it gets when it says nothing.
    expect(Object.keys(create.input).sort()).toEqual(["deliverable", "goalId", "key", "keyResultId", "leadAgentId", "name", "parentProjectId", "scheduleKind", "startDate", "targetDate"]);
    expect(create.description).toMatch(/as soon as possible/i);
    const input = z.object(create.input);
    expect(input.safeParse({ name: "Production", deliverable: "A week of footage, cut", startDate: "2026-10-24", scheduleKind: "whenever" }).success).toBe(false);
    expect(input.parse({ name: "Production", deliverable: "A week of footage, cut", startDate: "2026-10-24" }).scheduleKind).toBeUndefined();
```

The `const input = z.object(create.input)` line already exists further down the test. Put these assertions
beside the existing ones rather than declaring `input` twice.

The last line is what keeps the existing body assertion true. The catalog's input leaves the field out when the
model says nothing, and the shared shape supplies `asap` at the server.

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

In its `description`, replace the two sentences about the target date with this. The phrase "as soon as
possible" is what Step 1 asserts, so keep it:
```
Say how the work is scheduled. `asap` means you finish the scope as soon as possible, and it is what you get when you say nothing. It is almost always the right answer. Use `by_date` only when something outside this company fixes the day, and then give that day as targetDate. The server refuses a targetDate on any other kind. Use `recurring` for work that repeats, and attach the routines that do it. A date you invented is a promise the board reports as real.
```

- [ ] **Step 4: Add the rule to the charter**

`apps/server/src/onboarding/assets/chief-charter.md`. The two rules it already holds are at lines 112 and 115.
The first says a key result's date is a real outside date and today is not one. The second says a project's
dates are not outside dates, so never say how long something takes. Replace the third bullet, the one beginning
"Give a project a target date only when", with:

```markdown
- Every project says how it is scheduled, and `asap` is almost always the answer. It means you finish the scope
  as soon as possible. It is a choice you made, and the Boss reads it as one.
- Use `by_date` only when something outside this company fixes the day: a conference, a contract, a launch the
  Boss named. Give that day, and only that day. A date you invented is a promise, and the board reports it to
  the Boss as though somebody had chosen it. The server refuses you a target date on any other kind.
- Use `recurring` for work that repeats, and put the routines that do it on that project.
```

Also update the `create_project` row of the desk table at line 75, keeping the tool name in backticks because
`apps/server/src/onboarding/assets.test.ts:14` pins every tool name in that table:
```markdown
| `create_project` | Work that moves one number. Give a deliverable, a start date and how it is scheduled. |
```

Read the two date rules again after you write this. All three must agree. A key result carries an outside date.
A project carries one only when the world fixed the day. `asap` is the honest answer the rest of the time.

Write no em dash. `assets.test.ts:23` asserts the charter holds none.

- [ ] **Step 5: Run it and watch it pass**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2
cd ../../apps/server && npx vitest run src/onboarding/assets.test.ts src/services/onboarding.test.ts --maxWorkers=2
```
Expected: every file green, and both recorded counts unchanged. `assets.test.ts` is the file that pins the
charter's tool list and its em dash rule, so it is the one that catches a broken edit.

The charter reaches the Chief through `apps/server/src/onboarding/assets.ts:21`, which reads the file at
startup. A running dev server needs a restart to serve the new text.

- [ ] **Step 6: Commit**

---

## Task 6: the deliverable card says the schedule

**This task edits P11d's card**, `apps/web/src/components/projects/deliverable-card.tsx`. D4 asks the card to
lead with the promise, the state and the thing, and when a project is due is part of its state. P11d's own
"What to revisit" section asks for this line in the card's header row beside the status badge. Land P11d first.

The context pane gains the control, which is the pattern the status already follows: the card shows the badge
and the pane holds the select.

**Files:**
- Modify: `apps/web/src/components/projects/deliverable-card.tsx`
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Modify: `apps/web/src/test/fixtures.ts:328`
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Record the count, then write the failing tests**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Write the test count down. P11d edits this file too, so check the growth rather than the total.

This file's `routes` helper comes from P11d and takes a `Partial<Project>`:
```ts
const routes = (overrides: Partial<Project> = {}): MockRoute[] => [ … ];
```
Use that argument. Do not pass a leading override route. `mockFetch` picks the **first** matching route
(`apps/web/src/test/mock-fetch.ts:32` uses `routes.find`), and one file needs one way to override one path. If
P11e lands before P11d, add P11d's helper exactly as its Task writes it.

```ts
/**
 * D5 with D4. When a project is due is part of its state, so it sits beside the status. Almost every project
 * carries no outside day, and the card used to show that as nothing at all.
 */
describe("the schedule", () => {
  it("says the schedule on the card, beside the status", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(within(card).getByText("Active")).toBeInTheDocument();
    expect(within(card).getByText("As soon as possible")).toBeInTheDocument();
  });

  it("names the day on a by_date project", async () => {
    mockFetch(routes({ scheduleKind: "by_date", targetDate: "2026-12-01" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(within(await screen.findByTestId("project-deliverable")).getByText("Due Dec 1, 2026")).toBeInTheDocument();
  });

  // One render each, because each render takes its own query client and its own fetch table.
  it("says the work repeats on a recurring project", async () => {
    mockFetch(routes({ scheduleKind: "recurring" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(within(await screen.findByTestId("project-deliverable")).getByText("Repeating work")).toBeInTheDocument();
  });

  /**
   * The Boss sets the pair he wants. The patch carries only the field he changed, and the date he typed earlier
   * stays on the page where he can read it and clear it.
   */
  it("changes the kind from the context pane and leaves his date alone", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes({ scheduleKind: "by_date", targetDate: "2026-12-01" }), { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ scheduleKind: "asap", targetDate: "2026-12-01" }) }]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByRole("heading", { name: "Operations" });
    expect(screen.getByLabelText("Target date")).toHaveValue("2026-12-01");
    await user.click(screen.getByRole("combobox", { name: "Schedule" }));
    await user.click(await screen.findByRole("option", { name: "As soon as possible" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ scheduleKind: "asap" });
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: four new failures.

- [ ] **Step 3: Give the fixture a kind, and the card a line**

`apps/web/src/test/fixtures.ts:328`, in `project()`, beside `targetDate: null`:
```ts
    /** D5: a project nothing outside dated. Seven of the 31 projects on the Boss's instance read this way. */
    scheduleKind: "asap",
```

`apps/web/src/components/projects/deliverable-card.tsx`, in the header row beside `ProjectStatusBadge`:
```tsx
        <div className="ml-auto flex items-center gap-2">
          {/* D5: when the work is due is part of the project's state, so it reads beside the status. */}
          <span className="whitespace-nowrap text-[12px] tabular-nums text-muted-foreground">{scheduleLine(project, t, formatDate)}</span>
          <ProjectStatusBadge status={project.status} />
        </div>
```
and above the component:
```tsx
/**
 * What the card says about when.
 *
 * `by_date` with a day names the day, because the day is the fact. Every other state names the kind, which is
 * the statement the caller made. A `by_date` project whose day nobody has chosen says so.
 */
function scheduleLine(project: Project, t: (key: string, values?: Record<string, string>) => string, format: (date: string) => string): string {
  if (project.scheduleKind === "by_date") return project.targetDate ? t("dueOn", { date: format(project.targetDate) }) : t("noDay");
  return t(project.scheduleKind);
}
```
Read P11d's card before you edit it and keep its `useTranslations` namespace. The keys below sit under
`projects.page.deliverable` so this helper reads them from the card's own `t`. Add
`import { formatDate } from "@/lib/format";` to the card, which does not import it today.

`apps/web/src/messages/en.json`, under `projects.page.deliverable`:
```json
      "asap": "As soon as possible",
      "recurring": "Repeating work",
      "dueOn": "Due {date}",
      "noDay": "By a fixed date"
```

- [ ] **Step 4: Give the context pane the control**

`apps/web/src/components/projects/project-page.tsx`. Import `ProjectScheduleKind` from `@hindsight-os/shared`,
add `const tk = useTranslations("projects.scheduleKind");`, and put a Schedule row above the existing dates:

```tsx
            <PropertyRow label={t("schedule")}>
              <Select
                value={project.scheduleKind}
                onValueChange={(value) => {
                  const parsed = ProjectScheduleKind.safeParse(value);
                  // Only the field he changed. His date is his, and the server keeps whatever pair he sends.
                  if (parsed.success) update({ scheduleKind: parsed.data });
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
```

Leave the existing start date and target date rows alone, so the Boss can always read and clear a date whatever
the kind says.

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
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
```
Expected: every suite green, a test count **four higher** than the number you wrote down in Step 1, and
`token lint: ok (apps/web/src, packages/ui/src)`.

- [ ] **Step 6: Commit**

---

## Task 7: a recurring project shows the routines on it

D5 puts Routines on a `recurring` project. The link already exists: `routines.project_id` references
`projects.id` (`packages/db/src/schema.ts:4230`), and `Routine` carries `projectId` and `projectName`
(`packages/shared/src/api/routines.ts:106`). No page showed it from the project.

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
it("lists the routines of a recurring project, and leaves another project's alone", async () => {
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

  mockFetch([...routes({ scheduleKind: "recurring" }), { path: `${base}/routines`, body: { items: [standup, elsewhere] } }]);
  renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
  await screen.findByRole("heading", { name: "Operations" });
  expect(await screen.findByRole("link", { name: "Morning standup" })).toHaveAttribute("href", `/c/acme/routines/${standup.id}`);
  expect(screen.queryByText("Weekly review")).not.toBeInTheDocument();
});
```

The routine link is `/c/{slug}/routines/{id}`, which the routines list uses
(`apps/web/src/components/routines/routines-page.tsx:93`) and the app route serves
(`apps/web/src/app/[locale]/c/[slug]/routines/[id]/page.tsx`). The object above matches the local `Routine`
fixture in `apps/web/src/components/routines/routines-page.test.tsx:42`.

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
 * Its own component so the hook runs only where the section does. A project that does not repeat has no reason
 * to ask the server for routines at all.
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
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
```
Expected: every suite green, a test count **five higher** than the number you wrote down in Task 6 Step 1, and
`token lint: ok (apps/web/src, packages/ui/src)`.

- [ ] **Step 5: Commit**

---

## Task 8: the two lists say the schedule

Two lists show a project's date. The projects table prints `—` for a null one, and an em dash is something the
Boss cannot act on. The objective page prints "No dates set". Both now say the schedule.

Both files belong to this plan alone, so these counts are exact.

**Files:**
- Modify: `apps/web/src/components/projects/projects-table.tsx`
- Modify: `apps/web/src/components/goals/project-row.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/projects/projects-page.test.tsx`, `apps/web/src/components/goals/project-row.test.tsx`

- [ ] **Step 1: Fix the four assertions that read the old copy**

Do this first. Three of them pass today and fail the moment the component changes. A reader who skips this step
then cannot tell a new fault from an expected one.

`apps/web/src/components/projects/projects-page.test.tsx`:
- `:31`, the test name: change "lists key, name, status, goal, lead, and target" to "lists key, name, status,
  goal, lead, and schedule".
- `:40`, `expect(within(row).getByText("—")).toBeInTheDocument()`: the cell now prints the schedule, so assert
  `expect(within(row).getByText("As soon as possible")).toBeInTheDocument()`.

`apps/web/src/components/goals/project-row.test.tsx`. The `project()` fixture now defaults to `asap`, and the
new row expression leads with the kind. So three of these fixtures have to say which kind they mean:
- `:21`, the fixture behind the assertion at `:33` ("Oct 27, 2026 → Nov 12, 2026"): add
  `scheduleKind: "by_date",`.
- `:69`, the fixture behind the assertion at `:71` ("No dates set"): this project is the `asap` case, so change
  the assertion to `expect(row).toHaveTextContent("As soon as possible")`. Keep the `not.toHaveTextContent("—")`
  line and the deliverable and task assertions. Update the test name and its comment, which both talk about
  dates that are not set.
- `:78`, the fixture behind the assertion at `:79` ("Starts Nov 16, 2026"): add `scheduleKind: "by_date",`.
- `:81`, the fixture behind the assertion at `:82` ("Due Dec 1, 2026"): add `scheduleKind: "by_date",`.

- [ ] **Step 2: Write the failing tests**

In `apps/web/src/components/projects/projects-page.test.tsx`:
```ts
/**
 * The column printed an em dash for every project nothing outside had dated, which is 7 of the 31 on this
 * instance. The column now names the schedule, and shows a date where the schedule has one.
 */
it("names the schedule in the column, and the day on a dated project", async () => {
  mockFetch(routes([project(), project({ id: ids.project2, key: "VID", name: "Videos", scheduleKind: "by_date", targetDate: "2026-12-01" })]));
  renderWithProviders(<ProjectsPage />, { company: company() });
  expect(await screen.findByText("As soon as possible")).toBeInTheDocument();
  expect(screen.getByText("Dec 1, 2026")).toBeInTheDocument();
  expect(screen.queryByText("—")).not.toBeInTheDocument();
});
```
`routes()` in that file takes the project list as its argument (`projects-page.test.tsx:10`), and `ids.project2`
already exists in `apps/web/src/test/fixtures.ts:159`.

In `apps/web/src/components/goals/project-row.test.tsx`:
```ts
/** D5: the row says what a project with no day means, which is that the team finishes as fast as it can. */
it("says the work repeats on a recurring project", () => {
  renderRow(structureProject({ scheduleKind: "recurring", startDate: null, targetDate: null }));
  expect(screen.getByTestId("objective-project")).toHaveTextContent("Repeats");
});
```

- [ ] **Step 3: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/projects/projects-page.test.tsx src/components/goals/project-row.test.tsx
```
Expected: both suites fail.

- [ ] **Step 4: Say the schedule**

`apps/web/src/components/projects/projects-table.tsx`. Add `const tk = useTranslations("projects.scheduleKind");`
and replace the last cell:
```tsx
              {/* A day where the schedule has one, and the kind everywhere else. */}
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">
                {project.scheduleKind === "by_date" && project.targetDate ? formatDate(project.targetDate) : tk(project.scheduleKind)}
              </TableCell>
```
Change the header to `{t("columns.schedule")}`, and in `en.json` rename `projects.columns.targetDate` to
`projects.columns.schedule` with the value `"Schedule"`. `projects-table.tsx` is the only reader of that key.

`apps/web/src/components/goals/project-row.tsx`, replace the `when` expression:
```tsx
  /*
   * What the row says about when. The kind answers first, because `asap` and `recurring` are statements and an
   * empty date cell was not one. A `by_date` project reads its dates, and says so when it has no day yet.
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
A project that says `asap` and carries a day reads `asap` here, and its page shows both. The kind is the
statement the caller made, and the row has one line for it.

`en.json`, under `goals.objective`:
```json
      "asap": "As soon as possible",
      "repeats": "Repeats",
```

- [ ] **Step 5: Run the whole web suite**

```bash
cd apps/web && npx jest
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
```
Expected: every suite green, and `token lint: ok (apps/web/src, packages/ui/src)`.
`projects-page.test.tsx` holds 6 tests today and ends with 7. `project-row.test.tsx` holds 4 and ends with 5.
Read the suite and test totals. Another page's `project()` fixture may need `scheduleKind`, and
`structureProject` inherits it from `project()` through `Project.extend`.

- [ ] **Step 6: Commit**

---

## Task 9: watch it on a live company

The tests prove the shapes. This proves the product.

- [ ] **Step 1: Run every suite this plan touched**

```bash
cd packages/shared && npx vitest run --maxWorkers=2
cd ../agent-mcp && npx vitest run --maxWorkers=2
cd ../../apps/web && npx jest
cd ../server && npx vitest run src/routes/projects.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts src/services/org-proposals.test.ts src/routes/agent-chief.test.ts src/routes/portability.test.ts src/onboarding/assets.test.ts src/services/onboarding.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
npx tsc -p apps/server/tsconfig.json --noEmit
node scripts/check-migrations.mjs
node scripts/check-design-tokens.mjs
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

- The projects list names the schedule where it used to print an em dash.
- The project page's deliverable card shows the schedule beside the status badge.
- The context pane's Schedule select changes the kind, and the target date stays where it was.
- Choosing `recurring` shows the Routines section.
- The objective page row names the schedule.

- [ ] **Step 5: Record what you saw**

Append the numbers to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what you did not verify.

---

## What this plan does not do

- **No rule on the Boss's own door.** He may set `asap` with a day, and the product keeps both and shows both.
  The refusal lives on the agent door, where a model inventing a month is the fault the walk found. D5 asks that
  `asap` be a stated intent. It does not ask the product to argue with the Boss.
- **No routine is created, moved or refused.** The link from a routine to a project already exists and P11e only
  shows it. P11c owns connecting routines to a plan, and that is where a `recurring` project gets its
  operational layer.
- **No `recurring` requirement on a routine's project.** A routine can still point at an `asap` project, as
  every routine on this instance does. Refusing that would stop work that runs today, and the decision belongs
  with P11c.
- **No change to R18.** `hireProjectBounds` still ends a hire's first project four weeks out, or on the
  number's own due date when that is sooner. That project reads `by_date`. The charter tells an agent to date a
  project only when something outside fixes the day. Four weeks is this company's own bound, so the two rules
  disagree. The disagreement covers most of the data: of the 31 projects on this instance, all 24 that carry a
  date are R18's hire projects. So `by_date` on this instance mostly means "R18 chose the day". R18 is the
  Boss's rule and it stands until he says otherwise. Task 4 records the tension in a comment at the one line
  where it lives. **Show the Boss this bullet.** The fix is a product decision: either R18's bound stops being
  a target date, or `by_date` admits a day the product chose.
- **No schedule control in the create dialog.** `apps/web/src/components/projects/new-project-dialog.tsx` sends
  no dates today, so every project a person opens by hand reads `asap`. The Boss changes it on the page. A
  third control in a dialog that holds four would need its own reason.
- **No filter or sort by schedule kind.** The lists name the kind. Nothing selects on it, because no page has
  asked.
