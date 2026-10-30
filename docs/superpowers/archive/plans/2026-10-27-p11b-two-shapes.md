# P11b: two shapes. Implementation plan.

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A company can be a project. The Chief says which it is, and the Boss never classifies his own request.

**Architecture:** The orientation gains one column, `shape`, and a second path through the stage machine. An `initiative` keeps today's path: `objective → details → research → okr → team_pending → team → running`. A `project` skips `okr` and `team_pending` entirely: `objective → details → research → team → running`. The Chief picks the shape at the handoff (`start_decomposition`), says it in one sentence on the conversation, and `set_shape` lets her change it when the Boss overrules her. `draft_okr_tree` and `mark_okr_agreed` refuse a project. `propose_team` stays the one approval gate for both shapes; for a project it carries a deliverable and an approach instead of key results, and approving it opens one project and one first task so the team is not hired idle.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema `hindsight_os`), Vitest (server and packages), Jest (web), next-intl.

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md` (decisions D1 and D2).

**Prior plan:** `docs/superpowers/plans/2026-10-27-p11a-what-the-boss-pays.md` is implemented and merged. Read its "Four things that will catch you out" before Task 2. Do not redo any of it.

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never 3100. Never 5432 to 5436.
- Never run `pnpm db:reset`. Never kill a process you did not start.
- `apps/server` runs under `tsx watch --include 'src/**/*.md'`. Editing anything in `apps/server/src` or `packages/shared` restarts the dev server and orphans a live agent run. Before editing either, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Record the number. **Do not wait for `0`. It never comes.** A measured attempt waited 25 minutes and the count
  rose from 2 to 3: this instance starts a run about every five minutes and a run lasts 3 to 20 minutes. Instead:
  write every source file your task needs in one pass, so the watcher restarts once rather than once per file.
  The runtime recovers what it orphans. `apps/server/src/index.ts:87` and `apps/server/src/runtime/recovery.ts:14`
  reconcile orphaned runs at boot and retry each once, and a measured restart produced three `orphaned` failures
  and three replacement runs within thirty seconds. Report the count you saw before and after.
- **Never run the whole `apps/server` suite.** `apps/server/vitest.config.ts` sets `fileParallelism: false`, the suite includes database integration tests, and it takes over ten minutes. Name the files you touched.
- Server tests are vitest, foreground, `--maxWorkers=2`. Web tests are Jest. **Both exit 0 on a path that matches no file.** So every verification step below names the file count and the test count to read. An exit code of 0 proves nothing on its own.
- `git add` specific paths, never `-A`. Commit as Chris Latimer:
  ```bash
  git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>
  ```
  **Never add a `Co-Authored-By` trailer of any kind, and never name an AI model in a commit message, a comment, or a test name.**
- Writing style for every string, comment, test name and commit message: Simplified Technical English at about 80%. Sentences under twenty words. Active voice. Present tense. No em dashes. No metaphors. No aphorisms. No "X, not Y".
- User-facing copy lives in `apps/web/src/messages/en.json` and reaches the page through next-intl. Never inline a sentence in a component.

## Six things that will catch you out

**A Zod field declared with `.default()` becomes REQUIRED in the inferred output type.** That is why every `RunUsage` literal in the repository names `cacheWriteTokens`. `ApprovalSubject`'s `org_proposal` member already uses `.default([])` and `.nullable().default(null)` throughout (`packages/shared/src/api/approvals.ts:83-100`), and copying that style for the three new fields breaks every typed subject literal, including `apps/web/src/lib/approval-act.test.ts:47`, `apps/web/src/test/fixtures.ts:814`, and `apps/server/src/routes/agent-chief.ts:283`. Declare every new optional field `.nullable().optional()` (or `.optional()` for an array) and none of that happens.

**`ChiefState` is different.** Its new fields are **required and nullable**. Do not make them optional. The home page reads them on every poll, and a missing field would read as "no shape" in exactly the same way as a null one, with nothing to say which. `packages/shared/src/api/chief.test.ts:42` holds an `opening` literal that will stop parsing the moment you add them. That failure is Task 1's failing test.

**`approvals.ts` must not import `chief.ts`.** `packages/shared/src/api/chief.ts:5` imports `Approval` and `OrgProposalHire` from `./approvals`. Putting `OrientationShape` in `chief.ts` and importing it into `approvals.ts` makes a cycle. Repeating the two labels by hand in both files is the fault a review already caught once in P11a: `api/costs.ts` and `pricing/price.ts` each held the status list, and widening one did not force the other. So the shape enum gets its own module, `packages/shared/src/api/shapes.ts`, which imports nothing but zod.

**A label added by `ALTER TYPE ... ADD VALUE` cannot be used in the transaction that added it, and Drizzle runs every pending migration in one.** So a migration that widens an existing enum must never write the new label. Task 2 does not widen an enum: it creates one. **A type created in the same transaction can be used in it**, and this repository does exactly that in `0060_a_number_has_a_direction.sql` (`CREATE TYPE ... key_result_direction`, then `ADD COLUMN "direction" ... DEFAULT 'at_least' NOT NULL`), and again in 0001, 0008, 0027, 0028, 0053 and 0054. So nothing technical stops Task 2. The `shape` column still takes **no default**, for the product reason: before the Chief picks, the company has no shape, and a default would say every company born before this column was an initiative. Nobody decided that.

**Migrations are generated, never hand-written.** `pnpm --filter @hindsight-os/db generate`. A hand-written `.sql` applies if you add a journal entry, and then silently breaks the snapshot chain after it; commit `868aa11` repaired exactly that damage. After you generate, **set the new journal entry's `when` to the previous entry's `when` plus 86400000.** This repository's journal timestamps run ahead of the real clock (idx 62 holds `1793402448131`, which reads as 2026-10-30), and the migrator at `drizzle-orm/pg-core/dialect.js:62` applies a migration only when its `when` is greater than the newest `created_at` in `drizzle.__drizzle_migrations`. A freshly generated entry carries the real clock, so it is older, and `pnpm db:migrate` reports "migrations applied" while skipping your migration.

**Neither helper script does that for you.** Read them before you ask:
- `scripts/relink-migration-snapshots.mjs` repairs the snapshot `id`/`prevId` chain and mints a new id for a duplicate (lines 42-52). It touches no journal entry, no SQL and no recorded table. Run it with `--write` only when it reports a broken chain.
- `scripts/restamp-migrations.mjs` makes `when` strictly increasing by nudging an out-of-order entry to `previous + 1` **millisecond** (line 40). It is the minimum repair. It does not keep this repository's one-day spacing, and it is a no-op on the current journal, because the existing `when` values already increase.
- So the plus-86400000 step is yours, by hand, every time. `scripts/check-migrations.mjs` does not check it either.

## File structure

**Shared contract**: what a shape is, and what a plan says.
- Create `packages/shared/src/api/shapes.ts`: the one list of the two shapes.
- Modify `packages/shared/src/index.ts`: export it.
- Modify `packages/shared/src/api/chief.ts:17`: `ChiefState` gains `shape` and `shapeBecause`; `ShapeChoice`, `ShapeChosen`; `DecompositionStarted` gains `shapeLine`; `OrgProposalRequest` gains `deliverable` and `approach`.
- Modify `packages/shared/src/api/approvals.ts:83-100`: the `org_proposal` subject gains `shape`, `deliverable`, `approach`.
- Modify `packages/shared/src/tool-labels.ts:58-61`: a label for `set_shape`.

**Database**: the column that remembers her choice.
- Modify `packages/db/src/schema.ts:1247` (the enum) and `:1259` (the table).
- Generate `packages/db/migrations/0063_a_company_can_be_a_project.sql`, `meta/0063_snapshot.json`, `meta/_journal.json`.

**Server**: the second path, and the plan it ends in.
- Modify `apps/server/src/services/orientation.ts`: the whole stage machine: `PLAN_TASK`, `setShape`, `onResearchStarted`, `onDraft`, `onProposal`, `state`, `forPrompt`.
- Modify `apps/server/src/routes/agent-chief.ts`: `start_decomposition` takes the shape; the new shape route; `propose_team` by shape.
- Modify `apps/server/src/services/org-proposals.ts`: approving a project plan opens the project and the first task.
- Modify `apps/server/src/onboarding/orientation-brief.ts`: she chooses, and she works the project path.
- Modify `apps/server/src/onboarding/assets/chief-charter.md` and `chief-greeting.md`.
- Modify `apps/server/src/test/fixtures.ts:681-686`: `startDecomposition` takes a shape, defaulting to `initiative`.
- Modify `apps/server/src/routes/openapi.test.ts:42`: the new path.

**Agent tools**: what the model can call.
- Modify `packages/agent-mcp/src/catalog.ts:169-172` and `packages/agent-mcp/src/catalog.test.ts:12`.

**Web**: four steps for a project, and the plan the Boss approves.
- Modify `apps/web/src/components/chief/onboarding-process.tsx`: the steps depend on the shape.
- Modify `apps/web/src/components/chief/team-board.tsx`: the deliverable and the approach.
- Modify `apps/web/src/components/approvals/approval-subject.tsx`: the same, in the Inbox.
- Modify `apps/web/src/messages/en.json` and `apps/web/src/test/fixtures.ts:841` (the `chiefState` fixture).

---

## Task 1: `initiative` and `project` are the two shapes

The contract first, because every other task reads it. One list of the two labels, in a module that imports nothing but zod, because `approvals.ts` cannot import `chief.ts`.

**Files:**
- Create: `packages/shared/src/api/shapes.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/shared/src/api/chief.ts`
- Modify: `packages/shared/src/api/approvals.ts`
- Test: `packages/shared/src/api/chief.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/shared/src/api/chief.test.ts`:

```ts
/**
 * D1: a company is an initiative or a project, and the Chief picks which. Null means she has not picked yet, which
 * is every company before the handoff. The field is required and nullable: an absent field and a null one would
 * read the same on the home page, with nothing to say which of the two it was.
 */
describe("OrientationShape", () => {
  it("lists the two shapes and nothing else", () => {
    expect(OrientationShape.options).toEqual(["initiative", "project"]);
    expect(OrientationShape.safeParse("tactical").success).toBe(false);
  });

  it("requires the shape and the sentence under it on every ChiefState, even when both are null", () => {
    const { shape: _shape, ...noShape } = opening;
    expect(ChiefState.safeParse(noShape).success).toBe(false);
    const { shapeBecause: _because, ...noBecause } = opening;
    expect(ChiefState.safeParse(noBecause).success).toBe(false);
    expect(ChiefState.safeParse({ ...opening, shape: "project", shapeBecause: "He asked for one set of battlecards." }).success).toBe(true);
    expect(ChiefState.safeParse({ ...opening, shape: "tactical" }).success).toBe(false);
  });
});

/** D1: she states the shape and says why. The sentence is hers, so the server stores it rather than deriving one. */
describe("ShapeChoice", () => {
  it("takes a shape and one sentence, and refuses a choice with no reason", () => {
    expect(ShapeChoice.safeParse({ shape: "project", because: "One deliverable, and the Boss named it." }).success).toBe(true);
    expect(ShapeChoice.safeParse({ shape: "project", because: "  " }).success).toBe(false);
    expect(ShapeChoice.safeParse({ shape: "project" }).success).toBe(false);
  });
});

/**
 * D2: a project's plan says what it hands over and how she gets there. An initiative sends neither, because the
 * agreed tree already answers both. Optional rather than defaulted: a `.default()` makes the field required in the
 * inferred output type and breaks every object literal that does not name it.
 */
describe("OrgProposalRequest", () => {
  const hires = [
    { name: "Battlecard Lead", title: "Battlecard Lead", mission: "Writes the cards and keeps them current.", lead: true },
    { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads the competitors and feeds the cards." },
  ];

  it("takes a deliverable and an approach for a project", () => {
    const parsed = OrgProposalRequest.safeParse({ objective: "Win more deals against our closest competitor", hires, deliverable: "A battlecard for each of the three competitors", approach: ["Read their public pricing", "Interview two sellers", "Write and review the cards"] });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("still parses a proposal that sends neither", () => {
    expect(OrgProposalRequest.safeParse({ hires }).success).toBe(true);
  });
});
```

Add `shape: null` and `shapeBecause: null` to the `opening` literal at `packages/shared/src/api/chief.test.ts:42`, and widen the import at line 1 to `ChiefState, OrgProposalRequest, OrientationShape, OrientationStage, ShapeChoice`.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/shared && npx vitest run src/api/chief.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`. **Vitest does not typecheck**, so the failure is at runtime: importing `OrientationShape` and `ShapeChoice` throws `SyntaxError: The requested module './chief' does not provide an export named 'OrientationShape'`, and the file runs no tests. If it says `No test files found`, the path is wrong and the exit code means nothing.

- [ ] **Step 3: Write the contract**

Create `packages/shared/src/api/shapes.ts`:
```ts
import { z } from "zod";

/**
 * P11b D1: what kind of company this is.
 *
 * An `initiative` runs on, and key results measure it. A `project` is one bounded job with one thing to hand over,
 * and it carries no key results. The Chief picks from what the Boss said and says why; the Boss changes it in
 * conversation. The Boss is never asked to classify his own request.
 *
 * This module imports nothing but zod on purpose. `api/chief.ts` imports `api/approvals.ts`, so the shape cannot
 * live in either without a cycle, and holding the two labels by hand in both files is how two lists diverge.
 */
export const OrientationShape = z.enum(["initiative", "project"]);
export type OrientationShape = z.infer<typeof OrientationShape>;
```

Add to `packages/shared/src/index.ts`, immediately above the `./api/chief` line:
```ts
export * from "./api/shapes";
```

In `packages/shared/src/api/chief.ts`, import the shape and extend four schemas:
```ts
import { OrientationShape } from "./shapes";
```
Inside `ChiefState`, beside `stage`:
```ts
    /** D1: the shape the Chief picked. Null until she has picked, which is every company before the handoff. */
    shape: OrientationShape.nullable(),
    /** Her one sentence saying why that shape. Null until she has picked. */
    shapeBecause: z.string().nullable(),
```
New, after `OrientationStage`:
```ts
/**
 * D1: the shape and the sentence under it, as `start_decomposition` and `set_shape` both take it. The reason is
 * required, because the Boss overrules her by arguing with the reason.
 */
export const ShapeChoice = z.object({ shape: OrientationShape, because: z.string().trim().min(1).max(300) }).meta({ id: "ShapeChoice" });
export type ShapeChoice = z.infer<typeof ShapeChoice>;

/** What `set_shape` answers: the shape now recorded, the stage it was recorded at, and what she said to the Boss. */
export const ShapeChosen = z.object({ shape: OrientationShape, stage: OrientationStage, line: z.string() }).meta({ id: "ShapeChosen" });
export type ShapeChosen = z.infer<typeof ShapeChosen>;
```
Inside `DecompositionStarted`, after `line`:
```ts
    /** D1: the sentence naming the shape and saying why, posted on the conversation just before `line`. */
    shapeLine: z.string(),
```
Inside `OrgProposalRequest`, after `notDoing`:
```ts
    /**
     * D2: the one thing this project hands over. Required for a project and refused for an initiative, where the
     * key results on the agreed tree are the answer. Optional here and checked in the route, because the shape
     * lives on the orientation and a Zod shape cannot read it.
     */
    deliverable: z.string().trim().min(1).max(200).nullable().optional(),
    /** D2: how she gets there, two or three steps. Sent only for a project. */
    approach: z.array(z.string().trim().min(1).max(200)).max(5).optional(),
```

In `packages/shared/src/api/approvals.ts`, import the shape and extend the `org_proposal` member of the union (line 83):
```ts
import { OrientationShape } from "./shapes";
```
```ts
        /** P11b D1: which shape this plan is for. Absent on a proposal written before the two shapes existed. */
        shape: OrientationShape.nullable().optional(),
        /** D2: the one thing a tactical project hands over. Null for an initiative, where the key results say it. */
        deliverable: z.string().trim().max(200).nullable().optional(),
        /** D2: how she gets there, in her words. Absent for an initiative, where the agreed tree says it. */
        approach: z.array(z.string().trim().min(1).max(200)).max(5).optional(),
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd packages/shared && npx vitest run --maxWorkers=2 2>&1 | tail -20
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
```
Expected: every `packages/shared` test file passes, and the typecheck prints nothing.

`apps/server` and `apps/web` do not typecheck clean yet, and they must not. Each reports a missing `shape` and `shapeBecause` on a `ChiefState` it builds: `apps/server/src/services/orientation.ts` (the `state` return) and `apps/web/src/test/fixtures.ts:841`. Task 3 and Task 12 own those files. Do not fill them in here. **If the typecheck names an `ApprovalSubject` or `OrgProposalRequest` literal, one of the three new fields was declared with `.default()`.** Go back and make it `.nullable().optional()`.

- [ ] **Step 5: Commit**

`/tmp/p11b-t1.txt`:
```
feat(shared): a company is an initiative or a project

An initiative runs on and key results measure it. A project is one bounded
job with one thing to hand over. The Chief records which, and the sentence
she gave the Boss for it. A project's plan carries a deliverable and an
approach where an initiative carries the numbers off its agreed tree.

The two labels live in their own module. `api/chief` already imports
`api/approvals`, and both need the shape, so either home makes a cycle and
two hand-held copies is how two lists come apart.
```
```bash
git add packages/shared/src/api/shapes.ts packages/shared/src/index.ts packages/shared/src/api/chief.ts packages/shared/src/api/approvals.ts packages/shared/src/api/chief.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11b-t1.txt
```

---

## Task 2: the database remembers her choice

**Do not hand-write the migration.** Read P11a's "Four things that will catch you out" first. The journal holds 63 entries ending at idx 62, `0062_a_subscription_run_is_included`, `when: 1793402448131`.

**The column takes no default.** With `.default("initiative")` the generator writes `ADD COLUMN "shape" ... DEFAULT 'initiative'`, which writes a label of a type the same transaction created, and `scripts/check-migrations.mjs` does not look at `CREATE TYPE` at all. It is also wrong: before the Chief picks, the company has no shape.

**Files:**
- Modify: `packages/db/src/schema.ts:1247`, `:1259`
- Generate: `packages/db/migrations/0063_a_company_can_be_a_project.sql`, `meta/0063_snapshot.json`, `meta/_journal.json`

- [ ] **Step 1: Change the schema first, because the generator reads it**

In `packages/db/src/schema.ts`, beside `orientationStage` at line 1247:
```ts
/** P11b D1: the two shapes a company can take. Kept in step with OrientationShape in packages/shared/src/api/shapes.ts. */
export const orientationShape = hos.enum("orientation_shape", ["initiative", "project"]);
```
In the `chiefOrientations` table, after `stage` at line 1259:
```ts
  /**
   * P11b D1: initiative or project, as the Chief picked it at the handoff. Null until she picks.
   *
   * No default. A default would say every company born before this column was an initiative, and nobody decided
   * that. Null is the truthful answer for a company whose Chief has not picked yet.
   */
  shape: orientationShape("shape"),
  /** Her one sentence saying why that shape, so the Boss can argue with the reason and not only the label. */
  shapeBecause: text("shape_because"),
```

- [ ] **Step 2: Generate the migration**

```bash
pnpm --filter @hindsight-os/db generate
git status --porcelain packages/db/migrations
```
Expected: three paths changed. A new `00NN_*.sql`, a new `meta/00NN_snapshot.json`, and `meta/_journal.json`. If `generate` reports "No schema changes, nothing to migrate", Step 1 did not save.

- [ ] **Step 3: Name it, read it, and fix the stamp**

Rename the generated `.sql` to `0063_a_company_can_be_a_project.sql` and set the matching journal entry's `tag` to `0063_a_company_can_be_a_project`. Then read the SQL. It must be only these three statements:

```sql
CREATE TYPE "hindsight_os"."orientation_shape" AS ENUM('initiative', 'project');--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "shape" "hindsight_os"."orientation_shape";--> statement-breakpoint
ALTER TABLE "hindsight_os"."chief_orientations" ADD COLUMN "shape_because" text;
```

If any statement carries `DEFAULT`, go back to Step 1 and remove the `.default()`. If it holds anything else at all, the generator picked up unrelated schema drift. Stop and find out why before applying it.

Then set the new entry's `when` in `meta/_journal.json`:
```
1793402448131 + 86400000 = 1793488848131
```
```bash
node -e "const j=require('./packages/db/migrations/meta/_journal.json');const e=j.entries;console.log(e.length, e.at(-2).when, e.at(-1).when, e.at(-1).when - e.at(-2).when);"
```
Expected: `64 1793402448131 1793488848131 86400000`.

- [ ] **Step 4: Apply and verify**

```bash
pnpm db:migrate
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='orientation_shape' order by e.enumsortorder;"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select column_name from information_schema.columns where table_schema='hindsight_os' and table_name='chief_orientations' and column_name in ('shape','shape_because') order by column_name;"
node scripts/check-migrations.mjs
node scripts/relink-migration-snapshots.mjs
```
Expected: `initiative` and `project`; `shape` and `shape_because`; and both scripts exiting 0 with nothing to report. Zero rows from either query means the migration was skipped, and the stamp in Step 3 is why.

- [ ] **Step 5: Commit all four files**

```bash
git add packages/db/src/schema.ts packages/db/migrations/0063_a_company_can_be_a_project.sql packages/db/migrations/meta/0063_snapshot.json packages/db/migrations/meta/_journal.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(db): the orientation records the shape the Chief picked"
```

---

## Task 3: the orientation has a second path

**This is the task the plan turns on.** Today no transition skips `okr` and nothing reaches `team_pending` except `mark_okr_agreed`. A project needs `research → team`, with no goal and no agreement.

Read these before you write. The gate is in five places, four of which this task changes:
- `apps/server/src/services/orientation.ts:81`: `const DRAFTABLE: readonly OrientationStage[] = ["research", "okr"];`
- `:84`: `BEFORE_AGREEMENT` includes `research`, so `onProposal`'s refusal says "a team comes after the OKR". It also holds `details`, and it keeps it: an initiative proposing from `details` still gets that sentence.
- `:396-404`: `onProposal` transitions from `["team_pending", "team"]` and closes `PROPOSE_TEAM_TASK` by title.
- `:382`: `onAgreed` is the only writer of `team_pending`, and it needs `draftGoalId`.
- `apps/server/src/routes/chief.ts:17`, read at `:96` and `:113`: the operator's own Agree button. **It needs no change.** A project never shows the button, and a Boss who reaches the route anyway gets today's 409, "Nothing is on the desk to agree yet", which is the right answer.

**Files:**
- Modify: `apps/server/src/services/orientation.ts`
- Test: `apps/server/src/services/orientation.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/src/services/orientation.test.ts`. The file's own helpers (`toResearch`, `toOkr`, `anOrgProposal`, `aProject`, `aDraft`) are at lines 29-67; use them.

```ts
/**
 * D1 and D2: a project reaches a running team without an OKR tree.
 *
 * Before this, the only path to `running` ran through `okr`, so a company that just needed one thing made had to
 * invent a number to pass the gate. The battlecard company invented "pages per battlecard, at most 1". That
 * number measures the format of the thing, and it read green at zero with no battlecard made.
 */
describe("orientation: the project path", () => {
  it("records the shape and the sentence under it at the handoff", async () => {
    await begin();
    await orientation().onChiefAsked(companyId);
    const projectId = await aProject();
    const row = await orientation().onResearchStarted(companyId, projectId, { shape: "project", because: "He asked for one set of battlecards." });
    expect(row).toMatchObject({ stage: "research", shape: "project", shapeBecause: "He asked for one set of battlecards." });
  });

  it("reaches team from research, with no draft goal and nothing agreed", async () => {
    await toResearch("project");
    const approval = await anOrgProposal();
    const row = await orientation().onProposal(companyId, approval.id);
    expect(row).toMatchObject({ stage: "team", draftGoalId: null, agreedAt: null, proposalApprovalId: approval.id });
    await orientation().onTeamApproved(companyId);
    expect(await orientation().find(companyId)).toMatchObject({ stage: "running" });
  });

  it("refuses a tree for a project, and says which company this is", async () => {
    await toResearch("project");
    const goalId = await aDraft();
    await expect(orientation().onDraft(companyId, goalId)).rejects.toBeInstanceOf(ConflictError);
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow(/this company is a project/i);
  });

  /**
   * Walked to `okr` as an initiative first, because `onAgreed` already transitions only from `["okr"]` and so
   * refuses `research` today. Asserting it at `research` would pass before the change and prove nothing.
   */
  it("refuses an agreement once the shape is a project, even with a draft on the board", async () => {
    await toOkr();
    await orientation().setShape(companyId, { shape: "project", because: "He only wants the one thing made." });
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
    await expect(orientation().onAgreed(companyId)).rejects.toThrow(/there is no board to agree/i);
  });

  it("still refuses a proposal from research for an initiative, because a team comes after the numbers", async () => {
    await toResearch();
    const approval = await anOrgProposal();
    await expect(orientation().onProposal(companyId, approval.id)).rejects.toThrow(/a team comes after the OKR/);
  });

  /**
   * The Boss overrules her in conversation. Switching at `research` swaps the second of her two tasks, because the
   * stale one would wake her and send her to a tool that refuses her.
   */
  it("switches the shape at research and retitles her second task", async () => {
    await toResearch("project");
    const plan = await createTask(ctx, companyId, { title: PLAN_TASK.title, assignee: { kind: "agent", id: chiefId } });
    const row = await orientation().setShape(companyId, { shape: "initiative", because: "He wants this measured every week." });
    expect(row).toMatchObject({ shape: "initiative", shapeBecause: "He wants this measured every week." });
    const after = await ctx.services.tasks.get(companyId, plan.id);
    expect(after).toMatchObject({ title: DRAFT_TREE_TASK.title, description: DRAFT_TREE_TASK.description });
  });

  it("refuses a switch before the handoff and after the team is approved", async () => {
    await begin();
    await expect(orientation().setShape(companyId, { shape: "project", because: "x" })).rejects.toBeInstanceOf(ConflictError);
    await toRunning();
    await expect(orientation().setShape(companyId, { shape: "project", because: "x" })).rejects.toBeInstanceOf(ConflictError);
  });

  /**
   * The one state a switch at `team` can reach that nothing else can: an initiative holding no draft goal, with a
   * project plan on the desk. Before the widening of `DRAFTABLE` the company was stuck there. `draft_okr_tree`
   * refused, because `DRAFTABLE` was `["research", "okr"]`, and `propose_team` passed the stage check and then
   * threw "no agreed objective". Her brief tells her to make exactly this switch, so it has to lead somewhere.
   */
  it("leaves a way out of a project-to-initiative switch at team", async () => {
    await toResearch("project");
    const proposal = await anOrgProposal();
    await orientation().onProposal(companyId, proposal.id);
    await orientation().setShape(companyId, { shape: "initiative", because: "He wants a weekly number on it." });
    expect(await orientation().find(companyId)).toMatchObject({ stage: "team", shape: "initiative", draftGoalId: null });
    const goalId = await aDraft();
    const row = await orientation().onDraft(companyId, goalId);
    expect(row).toMatchObject({ stage: "okr", draftGoalId: goalId });
  });

  it("still refuses a redraft of an initiative that already has an agreed board", async () => {
    await toTeam();
    const goalId = await aDraft();
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow(/already agreed|ask the Boss before reopening/i);
  });

  it("carries the shape to the home page and to her brief", async () => {
    await toResearch("project");
    expect(await orientation().state(companyId)).toMatchObject({ shape: "project", shapeBecause: expect.any(String) });
    expect(await orientation().forPrompt(companyId)).toMatchObject({ shape: "project" });
  });
});
```

Name every new import. `apps/server/src/services/orientation.test.ts:1-4` imports nothing from the orientation service today, so add one:
```ts
import type { OrientationShape } from "@hindsight-os/shared";
import { DRAFT_TREE_TASK, PLAN_TASK } from "../services/orientation";
```
`createTask` and `ConflictError` are already imported at lines 2-3. Then change the file's walk helper so it takes a shape, defaulting to `initiative`:

```ts
/** Walks the machine to `research`; the shape is what the Chief picked at the handoff. */
async function toResearch(shape: OrientationShape = "initiative"): Promise<string> {
  await begin();
  await orientation().onChiefAsked(companyId);
  const projectId = await aProject();
  await orientation().onResearchStarted(companyId, projectId, { shape, because: "The Boss said so." });
  return projectId;
}
```
`toTeam()` and `toRunning()` already build on `toOkr()`, so they keep the initiative path. Leave them.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. **Vitest does not typecheck**: `apps/server/vitest.config.ts` sets only `globals`, `include` and `fileParallelism`. So read runtime failures. The import of `PLAN_TASK` throws `SyntaxError: ... does not provide an export named 'PLAN_TASK'` and the whole file runs no tests. Remove that import to see the rest, and then the first test reports `shape: null` where it wants `"project"`, because today's `onResearchStarted` takes two parameters and ignores a third, and the switch tests report `TypeError: orientation(...).setShape is not a function`.

- [ ] **Step 3: Give the machine the second path**

In `apps/server/src/services/orientation.ts`:

Import the shape type, add it to the `OrientationPrompt` shape, and add the fourth of her own tasks:
```ts
/**
 * P11b D2: the second task of a project-shaped company, where an initiative gets `DRAFT_TREE_TASK`. A project has
 * no key results, so the thing she owes after the research is the plan itself.
 */
export const PLAN_TASK = { title: "Write the plan", description: "Write the plan with `propose_team`: the deliverable, how you get there, who does it, and what you are not doing." } as const;

/** Which of the two the second task is, by shape. The handoff opens it and `setShape` retitles it. */
export const secondTaskFor = (shape: OrientationShape): { title: string; description: string } => (shape === "project" ? PLAN_TASK : DRAFT_TREE_TASK);
```

Replace the three stage lists at lines 81-84. **`PROPOSABLE_FROM` is exported**, because Task 6 calls it from `apps/server/src/routes/agent-chief.ts`.
```ts
/**
 * P10b Task 8: research precedes numbers. P11b D1: and only an initiative has numbers at all. A project reaching
 * `draft_okr_tree` is a company inventing a key result to pass a gate, which is the fault this shape removes.
 *
 * `team` is in the list for one state only: the Chief switched a project to an initiative while her project plan
 * sat on the desk, so the company is an initiative at `team` with no draft goal. `draftableFrom` lets her draft
 * there. An initiative that reached `team` the ordinary way holds a draft goal, so it still gets the refusal.
 */
const DRAFTABLE: readonly OrientationStage[] = ["research", "okr"];
const draftableFrom = (row: OrientationRow): readonly OrientationStage[] => (row.draftGoalId === null ? [...DRAFTABLE, "team"] : DRAFTABLE);
const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];
/**
 * Every stage before the Boss has said yes to an initiative's numbers. It keeps `details`, so an initiative that
 * proposes too early still reads "a team comes after the OKR". A project never passes through `okr` at all.
 */
const BEFORE_AGREEMENT: readonly OrientationStage[] = ["objective", "details", "research", "okr"];
/** P11b D1: where the Chief may still change the shape. Before the handoff she has not picked, and after the team is approved the company is running on it. */
const RESHAPEABLE: readonly OrientationStage[] = ["research", "okr", "team"];
/** D2: where a proposal may come from, by shape. A project proposes straight out of research; one approval gate, and this is it. */
export const PROPOSABLE_FROM = (shape: OrientationShape | null): readonly OrientationStage[] => (shape === "project" ? ["research", "okr", "team"] : ["team_pending", "team"]);
```

`onDraft` then takes its from-list from the row instead of the constant:
```ts
        return transition(tx, companyId, draftableFrom(current), "okr", { draftGoalId: goalId }, (stage) => /* the three existing sentences, unchanged */ "");
```

**Why `team` stays in `RESHAPEABLE`.** The alternative is to drop it, and that closes the case the product needs most: the Boss reads the plan, declines it, and says he wants the thing measured every week. A decline leaves the stage at `team`, so a Chief who cannot reshape there can never answer him. Moving the stage backwards to `research` instead would mean withdrawing a proposal the Boss may be mid-read on, reversing a transition, and giving the orientation service `cancelWithin`, which it does not have. Widening one from-list by one stage, under a condition only this switch can produce, is the smaller and more honest answer.

`onResearchStarted` takes the choice and records it:
```ts
    async onResearchStarted(companyId: string, projectId: string, choice: ShapeChoice, executor?: Executor): Promise<OrientationRow> {
      return within(executor, (tx) =>
        transition(tx, companyId, ["details"], "research", { objectiveProjectId: projectId, researchStartedAt: new Date(), shape: choice.shape, shapeBecause: choice.because }, (stage) =>
          stage === "objective"
            ? "The Boss has not told you what he wants yet; ask before you break it down"
            : `The orientation is at ${stage}; the breakdown starts from details`,
        ),
      );
    },
```

`setShape`, new, beside it:
```ts
    /**
     * P11b D1: the Boss overruled her. The shape and her reason are rewritten, and at `research` her second task is
     * retitled to the one the new shape needs.
     *
     * Retitled rather than closed and reopened, because the `blocks` relation from the research task is what frees
     * it, and a replacement task would not carry it. A stale task is not harmless: it wakes her and sends her to a
     * tool that refuses her.
     */
    async setShape(companyId: string, choice: ShapeChoice, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        const row = await transition(tx, companyId, RESHAPEABLE, (await require(tx, companyId)).stage, { shape: choice.shape, shapeBecause: choice.because }, (stage) =>
          stage === "objective" || stage === "details"
            ? "You have not started the breakdown yet; pick the shape when you call start_decomposition"
            : `The orientation is at ${stage}; the shape is settled once the Boss has approved the team`,
        );
        if (row.stage === "research") {
          const want = secondTaskFor(choice.shape);
          const stale = secondTaskFor(choice.shape === "project" ? "initiative" : "project");
          const open = await listTasks(tx, companyId, { status: ["todo", "in_progress", "in_review"], assignee: { kind: "agent", id: row.chiefAgentId } }, 50);
          const hers = open.find((task) => task.title === stale.title);
          if (hers) await updateTask(tx, companyId, hers.id, { title: want.title, description: want.description });
        }
        return row;
      });
    },
```

`transition` writes `stage: to`, so passing the current stage keeps it where it is. Read the current row once for that, inside the same transaction.

`onDraft` refuses a project:
```ts
    async onDraft(companyId: string, goalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findGoal(tx, companyId, goalId))) throw new NotFoundError("Goal not found", { companyId, goalId });
        // D1: a project carries no key results. Inventing one to pass this gate is the fault the second shape removes.
        const current = await require(tx, companyId);
        if (current.shape === "project") {
          throw new ConflictError("This company is a project; it has one deliverable and no key results. Call set_shape first if the Boss wants it measured", { stage: current.stage, shape: current.shape });
        }
        return transition(tx, companyId, DRAFTABLE, "okr", { draftGoalId: goalId }, (stage) => /* unchanged */ "");
      });
    },
```
Keep the existing three refusal sentences in that callback exactly as they are.

`onAgreed` refuses a project, with the same check, before the transition:
```ts
        const current = await require(tx, companyId);
        if (current.shape === "project") throw new ConflictError("This company is a project; there is no board to agree. Put the plan on the desk with propose_team", { stage: current.stage });
```

`onProposal` takes the from-list and the task title from the shape:
```ts
    async onProposal(companyId: string, approvalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findApproval(tx, companyId, approvalId))) throw new NotFoundError("Approval not found", { companyId, approvalId });
        const current = await require(tx, companyId);
        const row = await transition(tx, companyId, PROPOSABLE_FROM(current.shape), "team", { proposalApprovalId: approvalId }, (stage) =>
          BEFORE_AGREEMENT.includes(stage) ? "The objective is not agreed yet; a team comes after the OKR" : `The orientation is at ${stage}; a proposal is not expected here`,
        );
        /*
         * The task that asked for this is done, because this is the thing it asked for. Which task that is depends
         * on the shape: an initiative's third task is "Propose the team", and a project's second is "Write the plan".
         * "Propose the team" once stayed open after the team was approved, and ten minutes later the Boss's inbox
         * said the Chief was waiting on him about a team he had already approved.
         */
        await closeChiefTask(tx, companyId, row, current.shape === "project" ? PLAN_TASK.title : PROPOSE_TEAM_TASK.title);
        return row;
      });
    },
```

`state` returns the two new fields; `forPrompt` returns `shape`:
```ts
        shape: row.shape,
        shapeBecause: row.shapeBecause,
```

Add `shape: OrientationShape | null;` to `OrientationPrompt` (line 60's neighbourhood) and `shape: row.shape,` to the object `forPrompt` returns.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  1 passed (1)` and the whole existing `orientation.test.ts` still green. The typecheck still reports the callers Task 4 owns: `apps/server/src/routes/agent-chief.ts` (the second argument to `onResearchStarted`) and `apps/server/src/test/fixtures.ts`. Any other error is yours.

- [ ] **Step 5: Commit**

`/tmp/p11b-t3.txt`:
```
feat(orientation): a project reaches a running team with no OKR tree

Every path to `running` ran through `okr`, so a company that needed one
thing made had to invent a number to get a team. The battlecard company
invented "pages per battlecard, at most 1", and that number read green at
zero with no battlecard made.

A project now goes objective, details, research, team, running. It skips
the draft and the agreement, because it has no key results to agree.
`draft_okr_tree` and `mark_okr_agreed` refuse it and say which company it
is. `set_shape` lets the Chief change the shape when the Boss overrules
her, and retitles the second of her own tasks so a stale one does not wake
her and send her to a tool that refuses her.
```

---

## Task 4: the Chief picks the shape at the handoff

`start_decomposition` is the one moment she has heard the Boss out and not yet done any work. She picks there and says it in one sentence. The route takes a body for the first time, which has two consequences named below.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts:55-67`, `:176-240`
- Modify: `apps/server/src/test/fixtures.ts:681-686`
- Modify: `packages/agent-mcp/src/catalog.ts:170`
- Test: `apps/server/src/routes/agent-chief.test.ts`

- [ ] **Step 1: Write the failing test**

In `apps/server/src/routes/agent-chief.test.ts`, inside the existing `describe("POST /agents/me/start-decomposition (start_decomposition)")`:

```ts
/**
 * D1: she names the shape and says why, in one sentence, before she does anything. The Boss reads it and can
 * argue with it. He is never asked to classify his own request.
 */
it("opens a project-shaped breakdown: the plan task instead of the tree task, and her sentence naming the shape", async () => {
  const { company, token, conversationTaskId } = await aChiefAtDetails();
  const res = await ctx.request("POST", "/api/v1/agents/me/start-decomposition", { shape: "project", because: "He asked for one set of battlecards and named them." }, asAgent(token));
  expect(res.status).toBe(201);
  const body = (await res.json()) as DecompositionStarted;

  expect(body.tasks.map((task) => task.title)).toEqual([`Find out what this takes: ${BOSS_OBJECTIVE}`, "Write the plan"]);
  expect(body.tasks[1]?.description).toBe("Write the plan with `propose_team`: the deliverable, how you get there, who does it, and what you are not doing.");
  expect(body.project.deliverable).toBe("A plan the Boss has approved");
  expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", shape: "project", shapeBecause: "He asked for one set of battlecards and named them." });

  // Two sentences of hers, the shape first, then the one the product always says. Both on the conversation.
  const said = (await comments(company.id, conversationTaskId)).map((comment) => comment.body);
  expect(body.shapeLine).toContain("This is a project");
  expect(body.shapeLine).toContain("He asked for one set of battlecards and named them.");
  expect(said.filter((body) => body === HANDOFF_LINE)).toHaveLength(1);
  expect(said.indexOf(body.shapeLine)).toBeLessThan(said.indexOf(HANDOFF_LINE));
});

it("opens an initiative-shaped breakdown unchanged, and says so", async () => {
  const { company, token } = await aChiefAtDetails();
  const body = await startDecomposition(ctx, token, { shape: "initiative", because: "He wants this measured every week." });
  expect(body.tasks[1]?.title).toBe("Draft the objective tree");
  expect(body.project.deliverable).toBe("An objective tree the Boss has agreed");
  expect(body.shapeLine).toContain("This is an initiative");
  expect(await ctx.services.orientation.find(company.id)).toMatchObject({ shape: "initiative" });
});

it("refuses a handoff with no shape, and one with no reason, writing nothing", async () => {
  const { company, token } = await aChiefAtDetails();
  expect((await ctx.request("POST", "/api/v1/agents/me/start-decomposition", {}, asAgent(token))).status).toBe(400);
  expect((await ctx.request("POST", "/api/v1/agents/me/start-decomposition", { shape: "project", because: " " }, asAgent(token))).status).toBe(400);
  expect(await ctx.services.projects.list(company.id)).toEqual([]);
  expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "details", shape: null });
});
```

**Two existing assertions in this file change.**
- Line 35, the `start` helper, must send a body: `const start = (token: string, body: unknown = { shape: "initiative", because: "He wants this measured every week." }) => ctx.request("POST", "/api/v1/agents/me/start-decomposition", body, asAgent(token));`
- Line 187 posts with no auth and no body and expects 401. With a required body the validator runs before the handler, so it now answers 400. Give that call the same body as `start` and keep the 401.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. The project-shaped test opens "Draft the objective tree".

- [ ] **Step 3: Take the shape, say it, and open the right second task**

In `apps/server/src/routes/agent-chief.ts`, give `startDecompositionRoute` a body and a 400:
```ts
  request: { body: { required: true, content: { "application/json": { schema: ShapeChoice } } } },
```
```ts
    400: errorResponse("No shape, or a shape with no reason"),
```

Add the sentence she says, beside `DECOMPOSITION_LINE`:
```ts
/**
 * P11b D1: her choice of shape, in one sentence, with her reason after it.
 *
 * Fixed words for the claim and her own words for the reason. The Boss has to be able to argue with it, and he can
 * only argue with a reason. He is never asked to pick the shape himself: at this point the product has done
 * nothing for him, and a question that asks him to classify his own request is a form.
 */
export const SHAPE_LINE = (choice: ShapeChoice): string =>
  choice.shape === "project"
    ? `This is a project, Boss: one job, with one thing to hand you. ${choice.because} Tell me if you want it measured instead.`
    : `This is an initiative, Boss: it runs on, and we measure it. ${choice.because} Tell me if you just want the one thing made.`;
```

Inside the handler, read the body and build her sentence before the transaction, so the comment and the 201 say the same words:
```ts
    const choice = c.req.valid("json");
    const shapeLine = SHAPE_LINE(choice);
```
In the transaction, pick the project's deliverable and her second task by shape:
```ts
      const opened = await deps.projects.createWithin(tx, p.companyId, {
        // ...unchanged...
        // D2: a project's breakdown ends in an approved plan; an initiative's ends in an agreed board.
        deliverable: choice.shape === "project" ? "A plan the Boss has approved" : "An objective tree the Boss has agreed",
        // ...unchanged...
      });
      const research = await deps.tasks.createWithin(tx, p.companyId, chiefOwnTask(chief.id, opened.id, RESEARCH_TASK(objective)), actor);
      const second = await deps.tasks.createWithin(tx, p.companyId, chiefOwnTask(chief.id, opened.id, secondTaskFor(choice.shape)), actor, { silentAssign: true });
      await insertRelation(tx, { id: newId(), companyId: p.companyId, taskId: research.id, relatedTaskId: second.id, kind: "blocks" });
      await deps.orientation.onResearchStarted(p.companyId, opened.id, choice, tx);
      // Her shape first, then the sentence the product always says. Two comments, because the second is a fixed
      // promise and a sentence reworded every run is not one the Boss can hold us to.
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: shapeLine }, actor);
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: DECOMPOSITION_LINE }, actor);
      return { project: opened, tasks: [research, second] satisfies Task[] };
```
Return `shapeLine` in the 201 body, beside `line`: `return c.json({ project, tasks, line: DECOMPOSITION_LINE, shapeLine }, 201);`. Both comments are hers on her own conversation, so the self-comment rule means neither wakes anybody: the "exactly one wake" assertion at `agent-chief.test.ts:133` still holds.

In `apps/server/src/test/fixtures.ts`, give the fixture a default so no existing caller changes:
```ts
/** `start_decomposition` as the Chief calls it. The shape defaults to `initiative`, which is what every walk before P11b took. */
export async function startDecomposition(ctx: TestContext, token: string, choice: ShapeChoice = { shape: "initiative", because: "He wants this measured every week." }): Promise<DecompositionStarted> {
  const res = await ctx.request("POST", "/api/v1/agents/me/start-decomposition", choice, asAgent(token));
  if (res.status !== 201) throw new Error(`startDecomposition: answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as DecompositionStarted;
}
```
Add a `shape` parameter to `aChiefAtResearch`, defaulting to `initiative`, and pass it on. `aChiefCompanyWithAgreedOkr` keeps the default.

In `packages/agent-mcp/src/catalog.ts:170`, rewrite `start_decomposition`'s input and description. The current description says it "tells the Boss to give you a few hours", which the route stopped saying in P10b; fix that while you are there.
```ts
  define({ name: "start_decomposition", title: "Start the breakdown", description: "You have heard the Boss out, so take the work on. Pick the shape first: `initiative` for an objective that runs on and that key results measure, `project` for one bounded job with one thing to hand over. Give `because` as one sentence saying why that shape, in your own words; the Boss reads it and tells you if he wants the other one. This opens the objective's project, says your sentence and the fixed handoff line on the conversation, and gives you two tasks of your own: find out what this takes, then draft the tree (an initiative) or write the plan (a project). Call it once. Then go and research: record each fact with `record_fact` and each guess with `record_assumption`, and post what you find as you find it. Chief of Staff only.", input: { shape: z.enum(["initiative", "project"]), because: z.string().min(1).max(300) }, claims: ["objectives:write"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/start-decomposition", a) }),
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts src/routes/chief.test.ts src/services/orientation.test.ts src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -20
cd ../../packages/agent-mcp && npx vitest run --maxWorkers=2 2>&1 | tail -10
```
Expected: `Test Files  4 passed (4)` for the server, and every `agent-mcp` file green.

- [ ] **Step 5: Commit**

---

## Task 5: `set_shape`, so the Boss can overrule her

D1 says the Boss overrules her in conversation. Without a tool there is no mechanism, and letting `propose_team` or `draft_okr_tree` flip the shape as a side effect hides the change from the Boss.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts`
- Modify: `apps/server/src/routes/openapi.test.ts:42`
- Modify: `packages/agent-mcp/src/catalog.ts`, `packages/agent-mcp/src/catalog.test.ts:12`
- Modify: `packages/shared/src/tool-labels.ts`, `packages/shared/src/tool-labels.test.ts`
- Test: `apps/server/src/routes/agent-chief.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D1: the Boss overrules her. He reads "This is a project" and says he wants it measured, so she changes it and
 * says so. The change is a tool call and not a side effect of some other tool, because the Boss has to see it.
 */
describe("POST /agents/me/shape (set_shape)", () => {
  const setShape = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/shape", body, asAgent(token));

  it("changes the shape, retitles her second task, and says the new sentence on the conversation", async () => {
    const { company, token, conversationTaskId } = await aChiefAtDetails();
    const started = await startDecomposition(ctx, token, { shape: "project", because: "One set of battlecards." });
    const res = await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ shape: "initiative", stage: "research" });

    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ shape: "initiative", shapeBecause: "He wants a weekly number on it." });
    const second = await ctx.services.tasks.get(company.id, started.tasks[1]!.id);
    expect(second).toMatchObject({ title: "Draft the objective tree", status: "todo" });
    expect((await comments(company.id, conversationTaskId)).map((comment) => comment.body)).toContainEqual(expect.stringContaining("This is an initiative"));
  });

  it("unblocks the tree it used to refuse", async () => {
    const { company, token } = await aChiefWithFindings({ shape: "project" });
    expect((await draft(token, videoTree(await findingIdsFor(company.id)))).status).toBe(409);
    expect((await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." })).status).toBe(200);
    expect((await draft(token, videoTree(await findingIdsFor(company.id)))).status).toBe(201);
  });

  it("is refused before the handoff, and refused once the team is approved", async () => {
    const early = await aChiefCompany(ctx);
    expect((await setShape(early.token, { shape: "project", because: "x" })).status).toBe(409);

    const running = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, running.token, running.keyResults);
    expect((await approve(running.company.id, proposal.id)).status).toBe(200);
    expect((await setShape(running.token, { shape: "project", because: "x" })).status).toBe(409);
  });

  /**
   * The switch at `team` leaves her an initiative with no board, and her brief sends her to draft one. The route
   * has to let her, or the only answer she has to a Boss who declined her plan is a dead end.
   */
  it("leaves the tree open after a switch at team", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    await propose(token, { objective: "Win more deals", deliverable: "A battlecard set", hires: PROJECT_HIRES });
    expect((await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." })).status).toBe(200);
    await recordVideoFindings(ctx, company.id, (await ctx.services.orientation.find(company.id))!.chiefAgentId);
    const findings = await ctx.services.evidence.listFindings(company.id);
    expect((await draft(token, videoTree(findings.map((finding) => finding.id)))).status).toBe(201);
  });

  it("is the Chief's alone, needs the claim, and needs a reason", async () => {
    const { company, token } = await aChiefAtResearch(ctx);
    expect((await setShape(token, { shape: "project" })).status).toBe(400);
    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    expect(((await (await setShape(plain.apiKey.token, { shape: "project", because: "x" })).json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    expect((await ctx.request("POST", "/api/v1/agents/me/shape", { shape: "project", because: "x" })).status).toBe(401);
  });
});
```

Add four things beside the file's existing helpers. `agent-chief.test.ts` already imports `aChiefCompanyWithAgreedOkr`, `recordVideoFindings` and `videoTree` (lines 8, 15, 23), and already has `draft` and `propose`, but it has **no approve helper**: `/approvals/{id}/approve` with a `decisionNote` body is the route, and there is no `decide` path.
```ts
const approve = (companyId: string, approvalId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/approvals/${approvalId}/approve`, { decisionNote: "" });
/** Two hires for a project plan: nobody owns a number, because there are none. Task 6 reuses this. */
const PROJECT_HIRES = [
  { name: "Battlecard Lead", title: "Battlecard Lead", lead: true, mission: "Writes the three cards and gets them checked." },
  { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads each competitor and hands the lead the facts." },
];
const findingIdsFor = async (companyId: string) => (await ctx.services.evidence.listFindings(companyId)).map((finding) => finding.id);
```
`aChiefWithFindings` already exists at the top of the file; read it and give it an optional shape. Add `proposeDefaultTeam` to the import list if it is not there.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`, with 404s from the route that does not exist.

- [ ] **Step 3: Add the route and the tool**

In `apps/server/src/routes/agent-chief.ts`:
```ts
const shapeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/shape",
  tags,
  summary: "set_shape: record that this company is an initiative or a project, and say why on the conversation",
  request: { body: { required: true, content: { "application/json": { schema: ShapeChoice } } } },
  responses: {
    200: { description: "The shape now recorded, the stage, and what she said", content: { "application/json": { schema: ShapeChosen } } },
    400: errorResponse("No shape, or a shape with no reason"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The breakdown has not started, or the Boss has already approved the team"),
  },
});
```
```ts
  app.openapi(shapeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief, orientation } = await requireChief(p);
    const choice = c.req.valid("json");
    const line = SHAPE_LINE(choice);
    const actor: Actor = { kind: "agent", id: chief.id };
    // The sentence and the stored shape land together: a changed shape nobody told the Boss about is a company
    // that quietly stopped being what he read it was.
    const row = await deps.db.transaction(async (tx) => {
      const changed = await deps.orientation.setShape(p.companyId, choice, tx);
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: line }, actor);
      return changed;
    });
    return c.json({ shape: choice.shape, stage: row.stage, line }, 200);
  });
```
Add `"setShape"` to the `orientation` Pick in `AgentChiefRouteDeps`, and name the new imports at `apps/server/src/routes/agent-chief.ts:3` and `:17`:
```ts
// line 3, the shared import: add ShapeChoice and ShapeChosen to the existing named list.
import { DecompositionStarted, OkrAgreed, OkrTreeDraft, OkrTreeResult, OrgProposalRequest, OrgProposalResult, ShapeChoice, ShapeChosen, type Actor, type Agent, type ApprovalSubject, type KeyResult, type Task } from "@hindsight-os/shared";
// line 17, the orientation import: add PROPOSABLE_FROM and secondTaskFor to the existing named list.
import { chiefOwnTask, DRAFT_TREE_TASK, PROPOSABLE_FROM, RESEARCH_TASK, secondTaskFor, type OrientationRow, type OrientationService } from "../services/orientation";
```
`OrientationStage` leaves that line, because Task 6 deletes the `AGREED` constant at `:101` that was its only use. Removing the type import and leaving the constant, or the reverse, is one `noUnusedLocals` error either way.

In `apps/server/src/routes/openapi.test.ts` there are **two** exhaustive lists to extend, and the second is easy to miss:

1. The path list. Add `"/api/v1/agents/me/shape"`. It sits between `"/api/v1/agents/me/secrets"` and `"/api/v1/agents/me/start-decomposition"`.
2. The `components` array at line 511, which `:1159` asserts by equality against every schema in `/openapi.json`. Task 1 gave `ShapeChoice` and `ShapeChosen` a `.meta({ id })`, and this route mounts both, so both become components. Add them between `"SetTaskLabels"` (line 995) and `"SidebarBadges"` (line 996):
```ts
      "ShapeChoice",
      "ShapeChosen",
```
The comment above that assertion says why it is equality: "a schema that reaches /openapi.json without being listed here is a contract nobody reviewed". A missing name fails with a two-line diff and no explanation, so put them in before Step 4.

In `packages/agent-mcp/src/catalog.ts`, after `start_decomposition`:
```ts
  define({ name: "set_shape", title: "Change the shape of the company", description: "Record that this company is an `initiative` (it runs on, and key results measure it) or a `project` (one bounded job with one thing to hand over). You picked one at `start_decomposition`; call this when the Boss tells you he wants the other. Give `because` as one sentence in your own words. It says the new sentence on the conversation and swaps the second of your own tasks for the right one. Chief of Staff only.", input: { shape: z.enum(["initiative", "project"]), because: z.string().min(1).max(300) }, claims: ["objectives:write"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/shape", a) }),
```
Add `"set_shape"` to the exact-order array at `packages/agent-mcp/src/catalog.test.ts:12`, right after `"start_decomposition"`.

In `packages/shared/src/tool-labels.ts`, beside the other desk tools:
```ts
  set_shape: "Changed the shape of the company",
```
Add one line to the existing desk-tools test in `packages/shared/src/tool-labels.test.ts`:
```ts
  expect(describeToolCall("mcp__hindsight_os__hos_set_shape").label).toBe("Changed the shape of the company");
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts src/routes/openapi.test.ts --maxWorkers=2 2>&1 | tail -20
cd ../../packages/agent-mcp && npx vitest run --maxWorkers=2 2>&1 | tail -10
cd ../shared && npx vitest run src/tool-labels.test.ts --maxWorkers=2 2>&1 | tail -10
```
Expected: `Test Files  2 passed (2)` for the server, and the other two green. A failing `openapi.test.ts` with a one-line diff means the path went in the wrong sorted position.

- [ ] **Step 5: Commit**

---

## Task 6: a project's plan, on the one approval gate

D2: shorter, and the same object. The deliverable, how she gets there, who does it, what she is not doing. No key results. `propose_team` is the gate for both shapes.

Four things in `apps/server/src/routes/agent-chief.ts` assume an initiative:
- `:101`: `AGREED` excludes `research`, so a project is refused.
- `:252`: `if (!orientation.draftGoalId) throw …`, and a project has none.
- `:253`: `deps.goals.get(…, orientation.draftGoalId)` supplies the objective's default.
- `:256-258`, `:281`: the key results are read off the tree.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts:101` (delete `AGREED`), `:244-305`
- Modify: `packages/agent-mcp/src/catalog.ts:172`
- Test: `apps/server/src/routes/agent-chief.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D2: a project's plan is shorter and it is the same object. It names what gets handed over and how she gets
 * there. It names no key results, because there are none, and the Boss approves it once.
 */
describe("propose_team for a project", () => {
  // `PROJECT_HIRES` is the pair Task 5 added at the top of this file. Task 7 needs the whole literal, so it goes
  // into `apps/server/src/test/fixtures.ts` as `proposeProjectPlan` rather than being copied a third time.
  const plan = {
    objective: "Win more deals against our closest competitor",
    deliverable: "A battlecard for each of the three named competitors",
    approach: ["Read their public pricing and docs", "Interview two of our sellers", "Write the cards and have them checked"],
    notDoing: ["No pricing changes. The cards describe what we already sell."],
    hires: PROJECT_HIRES,
  };

  it("takes the plan straight out of research, with no tree and nothing agreed", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    const res = await propose(token, plan);
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval.subject).toMatchObject({ kind: "org_proposal", shape: "project", objective: plan.objective, deliverable: plan.deliverable, approach: plan.approach, keyResults: [], notDoing: plan.notDoing });
    expect(approval.payload).toMatchObject({ goalId: null });
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", draftGoalId: null, agreedAt: null });
    expect(await goals(company.id)).toHaveLength(0);
  });

  it("closes her plan task, because the plan is the thing that task asked for", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    await propose(token, plan);
    const open = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?status=todo`)).json()) as { items: { title: string }[] }).items;
    expect(open.map((task) => task.title)).not.toContain("Write the plan");
  });

  it("refuses a project plan with no deliverable, and one that names a key result", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const { deliverable: _deliverable, ...noDeliverable } = plan;
    expect((await propose(token, noDeliverable)).status).toBe(400);
    expect((await propose(token, { ...plan, hires: [{ ...plan.hires[0], ownsKeyResultId: UNKNOWN_ID }, plan.hires[1]] })).status).toBe(400);
  });

  it("refuses a project plan with no objective: there is no agreed goal to borrow a title from", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const { objective: _objective, ...noObjective } = plan;
    expect((await propose(token, noObjective)).status).toBe(400);
  });

  it("refuses a deliverable on an initiative's proposal: the key results are how we will know", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    expect((await propose(token, { hires: defaultTeamHires(keyResults), deliverable: "A battlecard set" })).status).toBe(400);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`, with 409 "The Boss has not agreed the objective yet" on the first test.

- [ ] **Step 3: Branch the route on the shape**

In the `proposeRoute` handler, replace the three stage and goal checks with shape-aware ones:
```ts
    const { chief, orientation } = await requireChief(p);
    const body = c.req.valid("json");
    const shape = orientation.shape ?? "initiative";
    // Checked before anything is written, in the Chief's words; the transition inside the transaction is the race guard.
    if (!PROPOSABLE_FROM(shape).includes(orientation.stage)) {
      throw new ConflictError(
        shape === "project"
          ? `The orientation is at ${orientation.stage}; the plan goes on the desk once you have found out what this takes`
          : "The Boss has not agreed the objective yet",
        { stage: orientation.stage, shape },
      );
    }
```

Then the two shapes part. For a project there is no goal, no tree and no owned numbers:
```ts
    const fields: { path: string; message: string }[] = [];
    if (shape === "project") {
      // D2: the deliverable is the whole point of a project, and the objective cannot be borrowed from a goal
      // that does not exist.
      if (!body.deliverable) fields.push({ path: "deliverable", message: "A project's plan names the one thing it hands over" });
      if (!body.objective) fields.push({ path: "objective", message: "A project has no agreed objective to take a title from; give one" });
      for (const [index, hire] of body.hires.entries()) {
        if (hire.ownsKeyResultId) fields.push({ path: `hires.${index}.ownsKeyResultId`, message: "A project has no key results; nobody owns one" });
      }
    } else {
      if (body.deliverable) fields.push({ path: "deliverable", message: "An initiative's key results are how we will know; a deliverable belongs to a project" });
      if (!orientation.draftGoalId) throw new ConflictError("The orientation has no agreed objective to propose a team for", { stage: orientation.stage });
    }
```
Keep the existing duplicate-name and duplicate-owner loop, and push into the same `fields` array so one 400 reports every fault. Read the goal and the tree only for an initiative:
```ts
    const goal = shape === "project" ? null : await deps.goals.get(p.companyId, orientation.draftGoalId!);
    const tree = shape === "project" ? [] : await treeKeyResults(p.companyId, orientation.draftGoalId!);
```
Build the subject with the three new fields:
```ts
    const subject: ApprovalSubject = {
      kind: "org_proposal",
      shape,
      objective: body.objective ?? goal!.title,
      budgetCents: body.budgetCents,
      templateKey: body.templateKey,
      hires: body.hires,
      // The numbers are read off the agreed tree here, never taken from the Chief, so the plan says what the board
      // says. A project has no board, so it says what it hands over instead.
      keyResults,
      deliverable: body.deliverable ?? null,
      approach: body.approach ?? [],
      notDoing: body.notDoing,
    };
```
And the approval's payload carries no goal for a project:
```ts
        { kind: "org_proposal", title: "Team proposal", rationale: body.rationale ?? DEFAULT_RATIONALE, payload: { goalId: goal?.id ?? null, conversationTaskId: orientation.conversationTaskId }, subject, taskIds: [] },
```
Nothing reads `payload.goalId`: `conversationTaskId` at `org-proposals.ts:159-162` is the only payload read in the whole approval path. Verify that before you change it:
```bash
grep -rn "payload.goalId" apps/server/src apps/web/src
```
Expected: no output.

Delete `const AGREED: readonly OrientationStage[] = [...]` at `apps/server/src/routes/agent-chief.ts:101`. `PROPOSABLE_FROM` replaces its only read at `:251`, and leaving it is a `noUnusedLocals` error. Remove `type OrientationStage` from the line 3 import with it.

In `packages/agent-mcp/src/catalog.ts:172`, add the two fields to `propose_team`'s input and say in the description which shape wants which:
```ts
input: { objective: z.string().min(1).max(160).optional(), budgetCents: z.number().int().min(0).optional(), templateKey: z.string().max(40).nullable().optional(), rationale: z.string().min(1).max(2000).optional(), hires: z.array(/* unchanged */).min(2).max(4), notDoing: z.array(z.string().min(1).max(200)).max(5).optional(), deliverable: z.string().min(1).max(200).optional(), approach: z.array(z.string().min(1).max(200)).max(5).optional() }
```
Description, appended: "For a project, send `objective`, `deliverable` (the one thing this hands over) and `approach` (two or three steps saying how you get there), and give no hire a `ownsKeyResultId`: a project has no key results. For an initiative, send neither `deliverable` nor `approach`; the numbers come off the agreed tree and each hire names the one it owns."

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -20
cd ../../packages/agent-mcp && npx vitest run --maxWorkers=2 2>&1 | tail -10
```
Expected: `Test Files  2 passed (2)` and `agent-mcp` green.

- [ ] **Step 5: Commit**

---

## Task 7: approving a project plan opens the work

**Without this the plan ships a dead company.** `hireTeam` opens a project and a first task only inside `if (!hire.ownsKeyResultId) continue;` (`apps/server/src/services/org-proposals.ts:238-242`). Every hire on a project plan owns nothing, so approval hires two agents, opens zero projects, opens zero tasks and fires zero `assigned` wakes. `onTeamApproved` still runs, the home page flips to the running view, and the Boss watches a team with nothing in hand. That is the exact failure P10b D11 was written to fix.

**Files:**
- Modify: `apps/server/src/services/org-proposals.ts`
- Modify: `apps/server/src/test/fixtures.ts` (a `proposeProjectPlan` beside `proposeDefaultTeam` at `:737-741`)
- Test: `apps/server/src/services/org-proposals.test.ts`

**There is no `decide` route.** `apps/server/src/routes/approvals.ts:39-44` builds `/approvals/{id}/${verb}` for `approve`, `reject` and `request-revision`, and `openapi.test.ts:114-117` pins all three. The body is `ApprovalDecision`, which takes `decisionNote` and an optional `approvedHires`. There is no `decision` field. `org-proposals.test.ts:15-16` already has the helper; use it:
```ts
const approve = (companyId: string, approvalId: string) => decide(companyId, approvalId, "approve", "");
```

**`proposeDefaultTeam` returns an `Approval`, already unwrapped** (`apps/server/src/test/fixtures.ts:741` ends `.approval`). So `const { approval } = await proposeDefaultTeam(...)` is `undefined`. Make `proposeProjectPlan` return the same shape, so the two read alike.

**`org-proposals.test.ts:2` does not import `aChiefAtResearch`.** Its import list is `aChiefCompanyWithAgreedOkr, defaultTeamHires, proposeDefaultTeam, treeKeyResults, wakesFor`. Add `aChiefAtResearch` and `proposeProjectPlan` to it.

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D2: the Boss approves the plan and the work starts. A project plan gives no hire a number to own, and the
 * initiative path opens a project only for a hire that owns one. So approval used to hire two agents with nothing
 * in hand, fire no wake, and move the home page to the running view over an idle company.
 */
it("opens the one project and the lead's first task when the Boss approves a project plan", async () => {
  const { company, chief, token } = await aChiefAtResearch(ctx, undefined, "project");
  const approval = await proposeProjectPlan(ctx, token);
  expect((await approve(company.id, approval.id)).status).toBe(200);

  const projects = await ctx.services.projects.list(company.id);
  const plan = projects.find((project) => project.deliverable === "A battlecard for each of the three named competitors");
  expect(plan).toMatchObject({ status: "active", goalId: null, keyResultId: null, targetDate: null });
  expect(plan!.startDate).toBe(new Date().toISOString().slice(0, 10));

  const hires = (await ctx.services.agents.list(company.id)).items.filter((agent) => agent.role === "general");
  const lead = hires.find((agent) => agent.name === "Battlecard Lead");
  expect(plan!.lead).toEqual({ kind: "agent", id: lead!.id });

  const inProject = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?projectId=${plan!.id}`)).json()) as { items: { title: string; assignee: unknown }[] }).items;
  expect(inProject).toHaveLength(1);
  expect(inProject[0]).toMatchObject({ title: "Deliver: A battlecard for each of the three named competitors", assignee: { kind: "agent", id: lead!.id } });
  expect(inProject[0]!.description).toContain("Read their public pricing and docs");

  // The wake is what makes it run. Without it the lead sits on a task nobody told it about.
  expect((await wakesFor(ctx, company.id, lead!.id)).map((wake) => wake.reason)).toContain("assigned");
  expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "running" });
  expect(chief).toBeDefined();
});

it("opens nothing extra when the plan has no lead: the first hire takes it, and the Boss still gets a running project", async () => {
  const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
  const approval = await proposeProjectPlan(ctx, token, { hires: [{ name: "Writer", title: "Writer", mission: "Writes the cards." }, { name: "Reader", title: "Reader", mission: "Reads the competitors." }] });
  expect((await approve(company.id, approval.id)).status).toBe(200);
  const plan = (await ctx.services.projects.list(company.id)).find((project) => project.deliverable !== "A plan the Boss has approved" && project.keyResultId === null);
  expect(plan?.lead).toMatchObject({ kind: "agent" });
});

it("leaves an initiative's approval exactly as it was: one project per owned number", async () => {
  const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
  const approval = await proposeDefaultTeam(ctx, token, keyResults);
  expect((await approve(company.id, approval.id)).status).toBe(200);
  const opened = (await ctx.services.projects.list(company.id)).filter((project) => project.keyResultId !== null);
  expect(opened).toHaveLength(keyResults.length > 0 ? opened.length : 0);
  expect(opened.every((project) => project.keyResultId !== null)).toBe(true);
});
```

Add the fixture to `apps/server/src/test/fixtures.ts`, beside `proposeDefaultTeam` at `:737`. It returns the bare `Approval`, exactly as its neighbour does, so neither call site destructures:
```ts
/** D2: a project plan as the Chief sends it. Returns the pending `org_proposal` approval, like `proposeDefaultTeam`. */
export async function proposeProjectPlan(ctx: TestContext, token: string, over: Record<string, unknown> = {}): Promise<Approval> {
  const body = {
    objective: "Win more deals against our closest competitor",
    deliverable: "A battlecard for each of the three named competitors",
    approach: ["Read their public pricing and docs", "Interview two of our sellers", "Write the cards and have them checked"],
    notDoing: ["No pricing changes. The cards describe what we already sell."],
    hires: [
      { name: "Battlecard Lead", title: "Battlecard Lead", lead: true, mission: "Writes the three cards and gets them checked." },
      { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads each competitor and hands the lead the facts." },
    ],
    ...over,
  };
  const res = await ctx.request("POST", "/api/v1/agents/me/org-proposals", body, asAgent(token));
  if (res.status !== 201) throw new Error(`proposeProjectPlan: answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { approval: Approval }).approval;
}
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. The first test finds no project and no task.

- [ ] **Step 3: Open the project and the one task**

In `apps/server/src/services/org-proposals.ts`, beside `firstTaskText`:
```ts
/**
 * P11b D2: the first task of a project-shaped company's lead.
 *
 * One task, on one project, for the lead. The other hires get their work from the Chief in conversation, which is
 * what her charter already says about a hire that owns no number. P11c turns the approach into the operational
 * layer; until then this is what keeps the company from standing still after the Boss says yes.
 */
export function planFirstTaskText(deliverable: string, approach: readonly string[]): { title: string; description: string } {
  const how = approach.length > 0 ? ` The plan says how: ${approach.join("; ")}.` : "";
  return {
    title: `Deliver: ${deliverable}`,
    description: `The Boss approved this plan.${how} Hand the deliverable over on this project, then tell the Chief it is ready.`,
  };
}
```
In `hireTeam`, after the hire loop and before the partial-approval comment:
```ts
    /*
     * D2: a project plan gives nobody a number to own, so the loop above opened no project and no task. Two agents
     * were hired, no wake fired, and the home page moved to the running view over a company doing nothing.
     *
     * One project, carrying the deliverable the Boss just read, led by the lead hire. No target date: the charter
     * forbids a project date this company invented, and D5 makes `asap` what a null date says out loud.
     */
    if (subject.shape === "project" && subject.deliverable) {
      const lead = chosen.find((hire) => hire.lead) ?? chosen[0];
      const leadId = lead ? hiredByName.get(lead.name) : undefined;
      if (leadId) {
        const owner: Actor = { kind: "agent", id: leadId };
        const project = await deps.projects.createWithin(tx, companyId, {
          key: deriveProjectKey(company.name, takenProjectKeys, company.taskKey),
          name: subject.objective,
          summary: "",
          status: "active",
          goalId: null,
          keyResultId: null,
          lead: owner,
          startDate: new Date().toISOString().slice(0, 10),
          targetDate: null,
          parentProjectId: null,
          deliverable: subject.deliverable,
          deliverableArtifactId: null,
        });
        takenProjectKeys.add(project.key);
        const text = planFirstTaskText(subject.deliverable, subject.approach ?? []);
        await deps.tasks.createWithin(tx, companyId, { title: text.title, description: text.description, status: "todo", priority: 0, assignee: owner, projectId: project.id, parentTaskId: null, goalId: null, dueDate: null }, by);
      }
    }
```
The key comes from the **company's** name. The objective is a sentence, and `objectiveWords` once produced `IWCBCA` from one. `deriveProjectKey` walks candidates, so the handoff's key being taken costs nothing.

Record the hired ids by name inside the existing loop, because the lead's agent id is needed after it:
```ts
    const hiredByName = new Map<string, string>();
    // ...inside the loop, after `hired.push(agent.id);`
    hiredByName.set(hire.name, agent.id);
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/agent-chief.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  2 passed (2)` and a clean server typecheck.

- [ ] **Step 5: Commit**

`/tmp/p11b-t7.txt`:
```
feat(org-proposals): approving a project plan opens the project and the work

A project plan gives no hire a number to own, and the hire loop opens a
project only for a hire that owns one. So approval hired the team, opened
nothing, fired no wake, and moved the home page to the running view over a
company doing nothing. That is the failure P10b D11 was written to fix.

Approval now opens one project carrying the deliverable the Boss just read,
led by the lead hire, with one task for it. The other hires get their work
from the Chief, which her charter already says. The project has no target
date: she may not invent one, and a null date is what `asap` says.
```

---

## Task 8: her brief teaches her to choose, and to run a project

**Files:**
- Modify: `apps/server/src/onboarding/orientation-brief.ts`
- Test: `apps/server/src/onboarding/orientation-brief.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D1: she picks the shape from what the Boss said. She never asks him to classify his own request: at `details`
 * the product has done nothing for him, and a question like that is a form.
 */
it("teaches her to pick the shape at the handoff and to say why", () => {
  const b = orientationBrief(at("details", { questionsAsked: 2 }));
  expect(b).toMatch(/initiative/);
  expect(b).toMatch(/project/);
  expect(b).toMatch(/Never ask the Boss which shape/);
  expect(b).toMatch(/say why in one sentence/);
});

/** D2: at `research` a project's next move is the plan, and the tree is not available to her at all. */
it("sends a project to the plan and an initiative to the tree", () => {
  const project = orientationBrief(at("research", { shape: "project" }));
  expect(project).toMatch(/Write the plan/);
  expect(project).toMatch(/propose_team/);
  // She needs the tool's name to know which tool refuses her, so the copy keeps it and nothing asserts its absence.
  expect(project).toMatch(/`draft_okr_tree` refuses this company/);
  expect(project).toMatch(/This company has no key results/);
  expect(project).not.toMatch(/Do not propose that team yet/);

  const initiative = orientationBrief(at("research", { shape: "initiative" }));
  expect(initiative).toMatch(/draft_okr_tree/);
  expect(initiative).not.toMatch(/Write the plan/);
});

/** The four things a project's plan answers, in order, and the one it does not. */
it("names what a project's plan says", () => {
  const b = orientationBrief(at("research", { shape: "project" }));
  expect(b).toMatch(/what you hand over/);
  expect(b).toMatch(/how you get there/);
  expect(b).toMatch(/who does it/);
  expect(b).toMatch(/what you are not doing/);
});

/** The Boss can change his mind, and she has a tool for that rather than a quiet rewrite. */
it("names set_shape as how the Boss overrules her", () => {
  for (const stage of ["research", "okr", "team"] as const) {
    expect(orientationBrief(at(stage, { shape: "initiative" }))).toMatch(/set_shape/);
  }
});

/** The project path renders the whole state, so her brief says which shape she is acting on. */
it("puts the shape in the state JSON", () => {
  expect(orientationBrief(at("research", { shape: "project" }))).toContain('"shape":"project"');
});

/**
 * D2: a running project has no numbers. The brief used to send her to watch stale and unmeasured key results and
 * to call `report_key_result`, which a project does not have and cannot do.
 */
it("gives a running project the deliverable to watch instead of numbers", () => {
  const plan = { hires: [{ name: "Battlecard Lead", role: "Battlecard Lead", benched: false as const }], templateKey: null, deliverable: "A battlecard for each of the three competitors" };
  const b = orientationBrief(at("running", { shape: "project", proposal: plan }));
  expect(b).toMatch(/no numbers to watch/);
  expect(b).not.toMatch(/report_key_result/);
  expect(b).not.toMatch(/stale/);
  // Her own deliverable in the Go line, rather than the template fallback she never had.
  expect(b).toContain("A battlecard for each of the three competitors");
  // `GENERIC_DELIVERABLE` is module-private, so the assertion names the clause the fallback adds instead.
  expect(b).not.toMatch(/adapt the deliverable clause/);
});

it("still sends a running initiative to the numbers", () => {
  const b = orientationBrief(at("running", { shape: "initiative", proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
  expect(b).toMatch(/report_key_result/);
  expect(b).toMatch(/stale/);
});
```

Add `shape: null` to the `at()` helper's defaults at `orientation-brief.test.ts:5-13`.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/onboarding/orientation-brief.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`.

- [ ] **Step 3: Write the paragraphs**

In `apps/server/src/onboarding/orientation-brief.ts`:

Add to the `details` paragraph, before the `start_decomposition` sentence:
```ts
        "Decide what kind of company this is, from what the Boss said. An initiative runs on, and key results measure it. A project is one bounded job with one thing to hand over.",
        "A Boss who named a thing he wants made has given you a project. A Boss who named a result he wants to keep getting has given you an initiative. When you cannot tell, ask yourself what you would hand him first.",
        "Never ask the Boss which shape it is. He came here with a job and the product has done nothing for him yet. You pick, and you say why in one sentence, and he tells you if you are wrong.",
        "Send both to `start_decomposition`: the shape, and `because` as that one sentence.",
```

The `research` paragraph needs **three** of its array elements branched. Each of the three is one element of the array at `orientation-brief.ts:84-96`, and none of them is half a longer sentence.

- `:88` ends "A hire here is for the finding out, not the delivering. The team that owns the numbers is proposed later, after the Boss agrees the tree. **Do not propose that team yet.**" That last sentence forbids exactly what a project must do next.
- `:95` is the "Close the research task... Then draft with `draft_okr_tree`" element, which is one element and not two sentences of a longer one.
- One new element names the other shape's tool, so she knows which tool refuses her.

```ts
    case "research": {
      const project = input.shape === "project";
      return [
        // ...the elements at :84 to :87 unchanged...
        project
          ? "A hire here is for the finding out. The team that delivers is proposed after you have the facts, and the plan you propose is what the Boss approves."
          : "A hire here is for the finding out, not the delivering. The team that owns the numbers is proposed later, after the Boss agrees the tree. Do not propose that team yet.",
        // ...the elements at :89 to :94 unchanged...
        project
          ? "Close the research task when the facts are in. Then write the plan with `propose_team`: what you hand over, how you get there, who does it, and what you are not doing. This company has no key results, so put no number on it and give no hire a number to own."
          : "Close the research task when the facts are in. Then draft with `draft_okr_tree`. Every key result names the fact or the named guess under it.",
        project
          ? "`draft_okr_tree` refuses this company. If the Boss says he wants this measured every week, call `set_shape` with `initiative` and say why."
          : "If the Boss says he just wants the one thing made, call `set_shape` with `project` and say why. Then write the plan instead of a tree.",
      ].join(" ");
    }
```

Add one sentence to the `okr` paragraph and one to the `team` paragraph:
```ts
        "If the Boss says he just wants the one thing made, call `set_shape` with `project`. The board stays a draft and you put a plan on the desk instead.",
```
```ts
        "If the Boss argues with the shape rather than the hires, call `set_shape` and then propose again. A switch here leaves you an initiative with no board, so draft the tree before you propose.",
```

**`running` needs branching too, and today it does not get it.** `orientation-brief.ts:130-151` tells her to watch stale and unmeasured numbers and to call `report_key_result`. A project has neither. And `:131` reads the Go line's deliverable from `input.proposal?.templateKey`, which a project plan never carries, so she falls back to `GENERIC_DELIVERABLE` while the subject holds the real deliverable she wrote. Connect the two.

Give `OrientationPrompt["proposal"]` a `deliverable: string | null`, filled in `proposalForPrompt` from `subject.deliverable`, and read it first:
```ts
    case "running": {
      const project = input.shape === "project";
      // D2: a project plan names its own deliverable, so the Go line says that rather than a template's guess.
      const deliverable = input.proposal?.deliverable ?? firstDeliverable(input.proposal?.templateKey);
      return [
        "STAGE: the team is approved and charters are going out with the missions the Boss read.",
        `Say, in these words: "${APPROVED_LINE(deliverable ?? GENERIC_DELIVERABLE)}"${deliverable ? "" : " (adapt the deliverable clause to this team's lead)"}, then offer to run the first week.`,
        "Do not propose anything new.",
        project
          ? "This company has no numbers to watch. The one thing to watch is the deliverable: whether it is made, whether the Boss has it, and what is stopping it. That is the only news worth interrupting him for."
          : "From here on, a number marked stale (the fact under it was replaced) or unmeasured (nobody can read it) is the thing to raise with the Boss, and the only board news worth interrupting him for.",
        // The queue paragraph at :147 is the same for both shapes and stays exactly as it is.
        project
          ? "When you accept a piece of work, say on the conversation what the Boss now has. A project that produced its deliverable and never said so is a project he thinks is still running."
          : "When you accept a piece of work, check the number it was for. If the work moved it and the author did not report it, report it yourself with `report_key_result` and say in the note how it was counted. A number that is still zero because the work has not reached it yet is correct and you leave it alone.",
        // The quiet-Boss sentence at :151 stays as it is.
      ].join(" ");
    }
```
The existing `running` copy at `:138` uses em dashes around its two parentheticals. Replace them with brackets, as above: the repository's writing rules forbid an em dash, and the charter test already asserts the charter has none.

Put `shape` in the state object `orientationBrief` serialises:
```ts
  const state = {
    stage: input.stage satisfies OrientationStage,
    shape: input.shape,
    questionsAsked: input.questionsAsked,
    // ...unchanged...
  };
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/onboarding/orientation-brief.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 passed (1)`, every test in the file green.

- [ ] **Step 5: Commit**

---

## Task 9: her charter names both shapes

**Files:**
- Modify: `apps/server/src/onboarding/assets/chief-charter.md`
- Test: `apps/server/src/onboarding/assets.test.ts`

- [ ] **Step 1: Write the failing test**

Extend the existing charter test at `apps/server/src/onboarding/assets.test.ts:10`: add `"set_shape"` to the tool list it iterates. Then append:

```ts
/**
 * D1 and D2: the charter used to describe one company, the measured one. Her six-step job put numbers on
 * everything, so a company that just needed one thing made had to invent a number to get a team.
 */
it("names both shapes and what each one gets", () => {
  const charter = renderChiefCharter({ companyName: "Acme" });
  expect(charter).toContain("## Two shapes");
  expect(charter).toContain("initiative");
  expect(charter).toContain("project");
  expect(charter).toContain("A project carries no key results.");
  expect(charter).toContain("`set_shape`");
  // She picks. The Boss never classifies his own request.
  expect(charter).toContain("Never ask the Boss which shape");
  // And the old rule is still true for the shape it is about.
  expect(charter).toContain("A number belongs to a key result");
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/onboarding/assets.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`.

- [ ] **Step 3: Rewrite the two sections**

In `apps/server/src/onboarding/assets/chief-charter.md`, add a section immediately after `## Who does the work`:

```markdown
## Two shapes

A company here is one of two shapes. You pick which, from what the Boss said.

- An **initiative** runs on. Key results measure it. You break the objective into sub-objectives, put a number on
  each leaf, and hire a team where each hire owns one number.
- A **project** is one bounded job with one thing to hand over. A project carries no key results. You write a
  plan, the Boss approves it once, and the team delivers the thing.

A Boss who named something he wants made has given you a project. A Boss who named a result he wants to keep
getting has given you an initiative.

Never ask the Boss which shape it is. He came here with a job, and the product has done nothing for him yet. You
pick at `start_decomposition`, you say why in one sentence, and he tells you if you are wrong. When he does, call
`set_shape` and say the new reason.
```

Replace `## Your job`'s numbered list so it covers both:

```markdown
## Your job

1. Pick the shape, and say why.
2. Find out what the objective takes.
3. For an initiative: break the objective into the sub-objectives that reach it, and put a number on each. Each
   number rests on a fact, a named guess, or the Boss's words.
4. For a project: say what you hand over, how you get there, who does it, and what you are not doing.
5. Put the plan on the Boss's desk. He approves it once.
6. Watch the numbers, or watch the deliverable.
7. Act inside your limits when work stops.
8. Go to the Boss only for a decision that is his.
```

In the desk table, add one row and change one:

```markdown
| `start_decomposition` | You know what the Boss wants and where he stands. Pick the shape, say why, and it opens the objective's project and gives you the work. |
| `set_shape` | The Boss wants the other shape. Say why, and your own tasks change with it. |
```

In the rules under the table, keep "An objective carries no digits. A number belongs to a key result." and add three lines beside it:

```markdown
- A project carries no key results. Put no number on it, and give no hire a number to own.
- `draft_okr_tree` refuses a project, and `propose_team` refuses a deliverable on an initiative. The shape decides
  which tools you have.
- The plan is the one page the Boss reads before anybody is hired, for both shapes. An initiative's plan answers
  what we are trying to do, how we will know, who will do it, and what we are not doing. A project's plan answers
  what we hand over, how we get there, who does it, and what we are not doing. You write all of it except an
  initiative's numbers, which the server reads off the agreed tree.
```

Check the whole file for em dashes before you commit: the existing test asserts the charter has none.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/onboarding/assets.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 passed (1)`, and the "uses none of the memory engine's vocabulary" test still green.

- [ ] **Step 5: Commit**

---

## Task 10: the greeting stops promising key results

The greeting's third paragraph reads "For each objective we set key results. Those are the numbers that measure our progress towards it." Once two shapes exist that sentence is false for half the companies the Boss can start.

**Two tests assert the greeting's text**, and both will fail on Step 2: `apps/server/src/onboarding/assets.test.ts:33-48` (four paragraphs, `paragraphs[2]` contains "key results", each paragraph under 160 characters) and `apps/server/src/services/onboarding.test.ts:69` (four comments, the fourth contains "Pick one below"). Keep four paragraphs and keep both shapes inside the third.

**Files:**
- Modify: `apps/server/src/onboarding/assets/chief-greeting.md`
- Test: `apps/server/src/onboarding/assets.test.ts`

- [ ] **Step 1: Write the failing test**

Replace the third-paragraph assertion at `apps/server/src/onboarding/assets.test.ts:37` and add to that same test:

```ts
    expect(paragraphs[2]).toContain("key results");
    // D1: the greeting said we set key results for every objective. That is now true for one of the two shapes,
    // and the first thing the Boss reads must not promise him the wrong one.
    expect(paragraphs[2]).toContain("initiative");
    expect(paragraphs[2]).toContain("project");
    expect(paragraphs[2]).toMatch(/you can change it/i);
    expect(paragraphs[2]).not.toContain("For each objective we set key results");
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/onboarding/assets.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`, on the four-message test.

- [ ] **Step 3: Rewrite the third paragraph**

`apps/server/src/onboarding/assets/chief-greeting.md` becomes exactly:

```markdown
Hi, Boss. I'm your chief of staff. You can call me Chief.

Here is how this works. You give me an objective that you want to accomplish. It is my job to accomplish it for you.

An objective that continues is an initiative, and key results measure it. One job with one thing to hand over is a project. I pick, and you can change it.

Start with something simple to get the hang of it. You can define more objectives later. Pick one below, or type your own.
```

The third paragraph is 148 characters, under the 160 the test caps. Count it before you commit:
```bash
awk 'NR==5 {print length($0)}' apps/server/src/onboarding/assets/chief-greeting.md
```
Expected: a number below 160.

- [ ] **Step 4: Run both tests and watch them pass**

```bash
cd apps/server && npx vitest run src/onboarding/assets.test.ts src/services/onboarding.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  2 passed (2)`. `onboarding.test.ts` asserts four comments and the fourth's "Pick one below", both of which this keeps.

- [ ] **Step 5: Commit**

`/tmp/p11b-t10.txt`:
```
fix(onboarding): the greeting stops promising key results for everything

It said "For each objective we set key results". With two shapes that is
true for one of them, and it is the first thing the Boss reads. It now
names both shapes in one sentence and says he can change the one I picked.
```

---

## Task 11: the home page shows four steps for a project

`PROCESS_STEPS` is five steps, and the third is "Key results". A project has none, so the stepper would park a company on a step it never reaches.

**Files:**
- Modify: `apps/web/src/components/chief/onboarding-process.tsx`
- Modify: `apps/web/src/components/chief/chief-home.module.css` (one `shapeLine` rule beside `stepOf`)
- Modify: `apps/web/src/components/chief/team-board.tsx`
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts:841`
- Test: `apps/web/src/components/chief/onboarding-process.test.tsx`, `apps/web/src/components/chief/team-board.test.tsx`

- [ ] **Step 1: Write the failing test**

In `apps/web/src/components/chief/onboarding-process.test.tsx`, change the existing `stepForStage` describe and add one:

```ts
describe("stepForStage", () => {
  it("maps every orientation stage onto one of the five initiative steps", () => {
    expect(stepForStage("objective", "initiative")).toBe("objective");
    expect(stepForStage("details", "initiative")).toBe("objective");
    expect(stepForStage("research", "initiative")).toBe("research");
    expect(stepForStage("okr", "initiative")).toBe("keyResults");
    expect(stepForStage("team_pending", "initiative")).toBe("team");
    expect(stepForStage("team", "initiative")).toBe("team");
    expect(stepForStage("running", "initiative")).toBe("go");
    expect(stepForStage("complete", "initiative")).toBe("go");
    expect(stepsFor("initiative")).toEqual(["objective", "research", "keyResults", "team", "go"]);
  });

  /**
   * D2: a project has no key results, so it has no key-results step. Four steps, and the plan is the third.
   * A null shape is every company before the handoff, which is still on step one either way.
   */
  it("gives a project four steps and calls the third one the plan", () => {
    expect(stepsFor("project")).toEqual(["objective", "research", "plan", "go"]);
    expect(stepForStage("research", "project")).toBe("research");
    expect(stepForStage("team", "project")).toBe("plan");
    expect(stepForStage("okr", "project")).toBe("plan");
    expect(stepForStage("running", "project")).toBe("go");
    expect(stepsFor(null)).toEqual(["objective", "research", "keyResults", "team", "go"]);
  });
});

/** The project path never passes `okr` or `team_pending`, so the plan is what sits on the desk at `team`. */
it("at team on a project: three of four, the plan on the desk, and no agreed-objective line", async () => {
  mockFetch(routes());
  renderProcess(chiefState({ stage: "team", shape: "project", shapeBecause: "One set of battlecards.", draftGoal: null, proposal: projectPlanApproval(), accessRequests: [] }));
  expect(screen.getByTestId("process-stepper")).toHaveTextContent("3 of 4");
  expect(within(screen.getByTestId("process-stepper")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1Objective", "2Research", "3Plan", "4Go"]);
  const board = await screen.findByTestId("team-board");
  expect(board).toHaveTextContent("What we hand over");
  expect(board).toHaveTextContent("A battlecard for each of the three named competitors");
  expect(board).toHaveTextContent("How we get there");
  expect(board).toHaveTextContent("Read their public pricing and docs");
  expect(screen.queryByTestId("okr-summary")).toBeNull();
  expect(screen.queryByTestId("okr-board")).toBeNull();
  expect(within(board).getByRole("button", { name: "Approve the team" })).toBeInTheDocument();
  expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
});

/**
 * D1: she names her choice and says why, and the Boss reads it on the page as well as in the conversation. Her
 * reason is stored on the orientation, so the page is where it stops being a message he has scrolled past.
 */
it("names the shape and her reason under the steps", () => {
  mockFetch(routes());
  renderProcess(chiefState({ stage: "research", shape: "project", shapeBecause: "He asked for one set of battlecards.", draftGoal: null, accessRequests: [] }));
  const line = screen.getByTestId("process-shape");
  expect(line).toHaveTextContent("This company is a project: one job, with one thing to hand you.");
  expect(line).toHaveTextContent("He asked for one set of battlecards.");
});

it("says nothing about the shape before she has picked one", () => {
  mockFetch(routes());
  renderProcess(chiefState({ stage: "objective", shape: null, shapeBecause: null, draftGoal: null, accessRequests: [] }));
  expect(screen.queryByTestId("process-shape")).toBeNull();
});

/** An initiative's board is untouched: the numbers are still how we will know. */
it("at team on an initiative the agreed objective and the owned numbers are still there", async () => {
  mockFetch(routes());
  renderProcess(chiefState({ stage: "team", shape: "initiative", proposal: orgProposalApproval(), accessRequests: [] }));
  expect(screen.getByTestId("process-stepper")).toHaveTextContent("4 of 5");
  expect(await screen.findByTestId("okr-summary")).toHaveTextContent("Agreed objective");
  const board = await screen.findByTestId("team-board");
  expect(board).not.toHaveTextContent("What we hand over");
});
```

Add a `projectPlanApproval()` fixture to `apps/web/src/test/fixtures.ts` beside `orgProposalApproval`: the same shape with `shape: "project"`, `keyResults: []`, two hires with `ownsKeyResultId: null`, the battlecard `deliverable`, and the three-step `approach`. Add `shape: null` and `shapeBecause: null` to `chiefState()` at line 841.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/chief/onboarding-process.test.tsx 2>&1 | tail -30
```
Expected: `Test Suites: 1 failed, 1 total`. Jest does not typecheck either, so read runtime failures: `stepsFor is not a function`, `projectPlanApproval is not a function`, and `stepForStage("team", "project")` answering `"team"` because it takes no second argument. If it says `No tests found`, the path is wrong and the exit code means nothing.

- [ ] **Step 3: Make the steps depend on the shape**

In `apps/web/src/components/chief/onboarding-process.tsx`:
```ts
/** The steps of getting an initiative started, in order; each is a message key under `chief.process.steps`. */
export const PROCESS_STEPS = ["objective", "research", "keyResults", "team", "go"] as const;
/**
 * D2: a project has no key results, so it has no key-results step. Its third step is the plan, which is the one
 * thing the Boss approves.
 */
export const PROJECT_STEPS = ["objective", "research", "plan", "go"] as const;
export type ProcessStep = (typeof PROCESS_STEPS)[number] | (typeof PROJECT_STEPS)[number];

/** Which steps this company has. A shape nobody has picked yet is on step one either way, so it reads as an initiative. */
export const stepsFor = (shape: OrientationShape | null): readonly ProcessStep[] => (shape === "project" ? PROJECT_STEPS : PROCESS_STEPS);

export function stepForStage(stage: OrientationStage, shape: OrientationShape | null): ProcessStep {
  if (shape === "project") {
    switch (stage) {
      case "objective":
      case "details":
        return "objective";
      case "research":
        return "research";
      // A project never enters `okr` or `team_pending`. It can hold a draft she wrote before the Boss overruled
      // her, and from either stage the next thing on the desk is the plan.
      case "okr":
      case "team_pending":
      case "team":
        return "plan";
      case "running":
      case "complete":
        return "go";
    }
  }
  // ...the existing initiative switch, unchanged...
}
```
`ProcessStepper` takes the shape and her reason, maps over `stepsFor(shape)` and reads `total` from its length. Under the step list it names what kind of company this is and why, which is the page's half of D1: she states her choice, and the Boss reads it somewhere other than a conversation he has scrolled past.
```tsx
export function ProcessStepper({ stage, shape, because }: { stage: OrientationStage; shape: OrientationShape | null; because: string | null }) {
  const t = useTranslations("chief.process");
  const steps = stepsFor(shape);
  const current = steps.indexOf(stepForStage(stage, shape));
  // ...the existing head and <ol>, mapping `steps` and using `steps.length` as `total`...
  // Then, after the list:
  {shape ? (
    <p className={styles.shapeLine} data-testid="process-shape">
      {t(`shape.${shape}`)}
      {because ? ` ${because}` : ""}
    </p>
  ) : null}
}
```
`OnboardingProcess` passes `state.shape` and `state.shapeBecause` through, and `StepBoard`'s `decision` branch skips the `okr-summary` and the `OkrTreeBoard` for a project:
```ts
  // A project never enters `okr` or `team_pending`, so the two tree arms keep their conditions and only the
  // `team` arm splits. All four arms stay: dropping `team_pending` would take the agreed, compact tree off the
  // initiative path at the one stage it exists for.
  const project = state.shape === "project";
  const decision =
    state.stage === "okr" && goal ? (
      <OkrTreeBoard goal={goal} agreed={false} companyId={company.id} findings={state.findings} assumptions={state.assumptions} onActed={onActed} />
    ) : state.stage === "team_pending" && goal ? (
      <OkrTreeBoard goal={goal} agreed compact companyId={company.id} findings={state.findings} assumptions={state.assumptions} />
    ) : state.stage === "team" && state.proposal && project ? (
      <TeamBoard approval={state.proposal} companyId={company.id} onActed={onActed} />
    ) : state.stage === "team" && state.proposal ? (
      <>
        {goal ? (
          <p className={styles.okrSummary} data-testid="okr-summary">
            <span className={styles.eyebrow}>{t("agreedObjective")}</span>
            <span className={styles.okrSummaryTitle}>{goal.title}</span>
          </p>
        ) : null}
        <TeamBoard approval={state.proposal} companyId={company.id} keyResults={numbers} onActed={onActed} />
      </>
    ) : null;
```

In `apps/web/src/components/chief/team-board.tsx`, read the two new subject fields and render them above the hires:
```ts
  // D2: what a project hands over, and how she gets there. An initiative sends neither: its key results are how
  // we will know, and the agreed tree above this board already says them.
  const deliverable = subject.deliverable ?? null;
  const approach = subject.approach ?? [];
```
Put them in one block before the hires list, each guarded on having content, using `t("team.handOver")` and `t("team.getThere")`.

In `apps/web/src/messages/en.json`, under `chief.process.steps` (line 3729):
```json
          "plan": "Plan",
```
and under `chief.process` itself, beside `agreedObjective`:
```json
        "shape": {
          "initiative": "This company is an initiative: it runs on, and we measure it.",
          "project": "This company is a project: one job, with one thing to hand you."
        },
```
and under `chief.team` (line 3690):
```json
        "handOver": "What we hand over",
        "getThere": "How we get there",
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/chief 2>&1 | tail -30
npx tsc -p tsconfig.json --noEmit
```
Expected: every suite under `src/components/chief` passing, and `Test Suites:` naming at least 12 files. A clean typecheck.

- [ ] **Step 5: Commit**

---

## Task 12: the Inbox and the approvals page read the shorter plan

The Boss can approve from the Inbox as well as from the home page. `apps/web/src/components/approvals/approval-subject.tsx:189` shows "How we will know" only when `keyResults` is non-empty, so a project plan there is hires and `notDoing` and nothing else. The deliverable, which is the whole point, is missing.

**Files:**
- Modify: `apps/web/src/components/approvals/approval-subject.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/approvals/approval-subject.test.tsx`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D2: the Boss approves the plan from the Inbox too. A project's plan has no key results, so "How we will know"
 * is gone, and what replaces it is the thing he is being handed.
 */
it("reads a project plan: what we hand over, how we get there, who does it, what we are not doing", () => {
  renderWithProviders(<ApprovalSubject approval={projectPlanApproval()} />);
  expect(screen.getByText("What we hand over")).toBeInTheDocument();
  expect(screen.getByText("A battlecard for each of the three named competitors")).toBeInTheDocument();
  expect(screen.getByText("How we get there")).toBeInTheDocument();
  expect(screen.getByText("Read their public pricing and docs")).toBeInTheDocument();
  expect(screen.getByText("Who will do it")).toBeInTheDocument();
  expect(screen.getByText("What we are not doing")).toBeInTheDocument();
  expect(screen.queryByTestId("org-proposal-numbers")).toBeNull();
  // Nobody owns a number, so no hire claims one and no warning says a number lost its owner.
  expect(screen.queryByText("Owns a key result")).toBeNull();
});

/** An initiative's card does not change. */
it("still reads an initiative's numbers and says nothing about a deliverable", () => {
  renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
  expect(screen.getByTestId("org-proposal-numbers")).toBeInTheDocument();
  expect(screen.queryByText("What we hand over")).toBeNull();
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/approvals/approval-subject.test.tsx 2>&1 | tail -20
```
Expected: `Test Suites: 1 failed, 1 total`.

- [ ] **Step 3: Render the two sections**

In `apps/web/src/components/approvals/approval-subject.tsx`, immediately above the "How we will know" section at line 188, add the project's two, each guarded on content, with `data-testid="org-proposal-deliverable"` and `data-testid="org-proposal-approach"`.

In `apps/web/src/messages/en.json`, under `approvals.orgProposal` (line 1319):
```json
         "whatWeHandOver": "What we hand over",
         "howWeGetThere": "How we get there",
```
Use the same two English strings the home page uses. They are two keys in two namespaces on purpose: the two blocks sit in different pages, and a shared key would couple their copy.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/approvals src/lib/approval-act.test.ts 2>&1 | tail -20
```
Expected: `Test Suites:` naming every file under `src/components/approvals` plus `approval-act`, all passing.

- [ ] **Step 5: Commit**

---

## Task 13: every suite, then the typechecks

- [ ] **Step 1: The packages and the web**

```bash
cd packages/shared && npx vitest run --maxWorkers=2 2>&1 | tail -10
cd ../agent-mcp && npx vitest run --maxWorkers=2 2>&1 | tail -10
cd ../../apps/web && npx jest 2>&1 | tail -15
```
Read the file and test counts. The exit code proves nothing. All green before going on.

- [ ] **Step 2: The server, in shards, one at a time**

```bash
cd apps/server
npx vitest run --maxWorkers=2 --shard=1/3 2>&1 | tail -15
npx vitest run --maxWorkers=2 --shard=2/3 2>&1 | tail -15
npx vitest run --maxWorkers=2 --shard=3/3 2>&1 | tail -15
```
One shard per command, foreground, nothing else running. Each prints its own file and test counts. This is the only place in this plan that runs the whole server suite, and it takes over ten minutes.

- [ ] **Step 3: Every typecheck**

```bash
cd "$(git rev-parse --show-toplevel)"
for p in packages/shared packages/db packages/agent-mcp apps/server apps/web; do echo "== $p"; npx tsc -p $p/tsconfig.json --noEmit; done
node scripts/check-migrations.mjs
node scripts/relink-migration-snapshots.mjs
```
Expected: every `==` line followed by nothing, and both scripts silent.

- [ ] **Step 4: Commit anything the suites made you fix**

---

## Task 14: watch it on a live company

The tests prove the machine. This proves the product.

- [ ] **Step 1: Give a company a project**

Through the UI at `http://localhost:3200`, on Claude Code. Tell the Chief something bounded: one thing you want made, named. Read her first two replies.

Expected: she asks one question, then at the handoff she says "This is a project, Boss" with a reason. Record her exact words.

- [ ] **Step 2: Watch the stepper**

Expected: four steps, "Objective, Research, Plan, Go", and no "Key results" step at any point.

- [ ] **Step 3: Read the desk when the plan lands**

Expected: the plan names what it hands over, how she gets there, who does it, and what she is not doing. No numbers. One Approve button.

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select stage, shape, shape_because from hindsight_os.chief_orientations where company_id='$C';"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.goals where company_id='$C';"
```
Expected: `team`, `project`, her sentence, and `0` goals. A goal row means something drafted a tree it should have been refused.

- [ ] **Step 4: Approve it, then check the company is working**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select key, name, deliverable, target_date, status from hindsight_os.projects where company_id='$C';"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select t.title, a.name from hindsight_os.tasks t left join hindsight_os.agents a on a.id = t.assignee_id where t.company_id='$C' and t.status in ('todo','in_progress');"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where company_id='$C' and created_at > now() - interval '10 minutes';"
```
Expected: two projects (hers from the handoff, and the deliverable's), one open task titled `Deliver: …` assigned to the lead, and runs appearing. **Zero runs is the failure Task 7 exists to prevent.** Say so if you see it.

- [ ] **Step 5: Overrule her on a second company**

Start another, let her call it a project, then tell her you want it measured every week. Expected: she calls `set_shape`, says "This is an initiative, Boss", the stepper grows to five steps, and `draft_okr_tree` now works.

- [ ] **Step 6: Record what you saw**

Append the numbers and her exact sentences to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what you did not verify.

---

## What this plan does not do

- **No change to `hires.min(2)`.** A project plan still needs two hires, so a one-person job gets a second agent the Chief has to find work for. It is a product question about what a tactical team is allowed to be, and it is not D1 or D2.
- **No operational layer.** D3 and P11c own what the plan contains beyond these four answers, and the routines that keep it moving. Task 7 opens one project and one task so the company runs, and P11c replaces that with the real thing.
- **No schedule kind.** The project Task 7 opens carries `targetDate: null`. The charter forbids her inventing a project date and D5 makes `asap` what null says out loud, but D5 is P11e. Until then this project's page shows no date at all.
- **A project's own project-level dates disagree with themselves in the code, and this plan leaves that alone.** `hireProjectBounds` (`org-proposals.ts:67`) gives an initiative's first project a target date 28 days out, which nobody outside the company chose. The charter forbids exactly that: "Give a project a target date only when something outside this company fixes the day." The two have disagreed since P10c and this plan does not settle it, because settling it changes the initiative path.
- **`draft_okr_tree` still does not close her drafting task.** Nothing closes `DRAFT_TREE_TASK`; only `PROPOSE_TEAM_TASK` and now `PLAN_TASK` are closed, by `onProposal`. So an initiative leaves "Draft the objective tree" open after the tree is drafted. Found while reading `closeChiefTask`, left alone, and it is one line in `onDraft` when somebody wants it.
- **No shape on the company row.** The shape lives on `chief_orientations`, so a company whose orientation is `complete` still answers the question and a company that never had a Chief does not. Nothing outside the Chief's own pages needs it yet. P11d may.
- **`shapeBecause` reaches one page only.** Task 11 renders it under the stepper, which is where the Boss is when she picks. It does not reach the Inbox, the approvals page or the running view, because by then he has approved a plan that says the same thing in more words.
- **No backfill.** Every existing company reads `shape: null`, which the web treats as an initiative and the server lets `propose_team` treat the same way. A migration cannot write the label it just created, and no company in flight needs a value it never had.
