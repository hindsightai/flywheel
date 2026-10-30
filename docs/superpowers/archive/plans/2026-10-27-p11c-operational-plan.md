# P11c: the operational plan. Implementation plan.

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plan the Boss approves says how the work gets done, and approving it opens that work.

**Architecture:** The `org_proposal` approval subject gains one array, `workstreams`. A workstream is one named piece
of work: what it hands over, which number it moves, who leads it, and whether it is bounded or repeating. The plan
the Boss reads now answers five questions instead of four, and the fifth is how. Approving it opens one project per
workstream and one first task in each, and a repeating workstream also gets a routine on its own project with the
cadence the Boss read. The tie the spec asks for is then two foreign keys that already exist: `projects.key_result_id`
holds the number a workstream moves, and `routines.project_id` holds the project a routine repeats on. There is one
approval moment and no second document.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl.

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md` (decision D3, and D2 for the
project shape).

**House style:** `docs/superpowers/plans/2026-10-27-p11a-what-the-boss-pays.md`, which is implemented and merged.

**This plan adds no migration.** A workstream lives in the approval subject, which is already `jsonb`. The projects,
the tasks and the routines it opens are existing tables with existing columns. So there is no enum label, no journal
entry and no collision with the `0063` both P11b and P11e want.

---

## Hard dependency: P11b must land first

`docs/superpowers/plans/2026-10-27-p11b-two-shapes.md` is **not implemented**. This plan reads things it creates:

| What this plan reads | Where P11b creates it |
| --- | --- |
| `OrientationShape`, `packages/shared/src/api/shapes.ts` | P11b Task 1 |
| `orientation.shape` on the row and on `ChiefState` | P11b Task 1, Task 2, Task 3 |
| `PROPOSABLE_FROM(shape)` in `apps/server/src/services/orientation.ts` | P11b Task 3 |
| `subject.shape`, `subject.deliverable`, `subject.approach` | P11b Task 1, Task 6 |
| `propose_team` branching on the shape | P11b Task 6 |
| `aChiefAtResearch(ctx, companyBody, shape)`, a third parameter | P11b Task 4 |
| `proposeProjectPlan(ctx, token, over)` in `apps/server/src/test/fixtures.ts` | P11b Task 7 |
| `planFirstTaskText` in `apps/server/src/services/org-proposals.ts` | P11b Task 7 |

**Before Task 1, check P11b landed.** `packages/shared/src/api/shapes.ts` exists once this plan's own Task 1 runs, so
its presence proves nothing. Grep for the things the tests below actually call:
```bash
cd /Users/christopher/repos/hindsight-os
grep -c "OrientationShape" packages/shared/src/api/shapes.ts
grep -c "PROPOSABLE_FROM" apps/server/src/services/orientation.ts
grep -c "planFirstTaskText" apps/server/src/services/org-proposals.ts
grep -c "export async function proposeProjectPlan" apps/server/src/test/fixtures.ts
grep -c 'shape: OrientationShape = "initiative"' apps/server/src/test/fixtures.ts
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select column_name from information_schema.columns where table_schema='hindsight_os' and table_name='chief_orientations' and column_name='shape';"
```
Expected: a count of 1 or more for every grep, and `shape` from the query. **If any line answers 0, stop and say
P11b has not landed.** Do not write a second shape enum and do not write the column yourself.

The fifth grep is `aChiefAtResearch`'s third parameter, which P11b Task 4 adds. If P11b named that parameter
differently, read `apps/server/src/test/fixtures.ts` and use the real name. Four tests in this plan call
`aChiefAtResearch(ctx, undefined, "project")` and four call `proposeProjectPlan`.

### This plan deletes P11b's `approach`

P11b Task 6 gives a project's plan `approach`: two or three steps in the Chief's words. `workstreams` subsumes it,
because every workstream carries a name and the thing it hands over. Two fields answering "how" on one card is two
answers the Boss has to reconcile, and the repository rule is one word for one thing.

By the time this plan runs, P11b is ordinary committed code, because the gate above refuses to start before it has
landed. So deleting the field is the same kind of edit as deleting `planFirstTaskText`. The places P11b puts it, and
this plan takes it out of:

| File | P11b | This plan |
| --- | --- | --- |
| `packages/shared/src/api/chief.ts` (`OrgProposalRequest`) | P11b Task 1 | Task 1 |
| `packages/shared/src/api/approvals.ts` (the subject) | P11b Task 1 | Task 1 |
| `packages/shared/src/api/chief.test.ts` (the "deliverable and an approach" test) | P11b Task 1 | Task 1 |
| `apps/server/src/routes/agent-chief.ts` (`approach: body.approach ?? []`) | P11b Task 6 | Task 5 |
| `apps/server/src/routes/agent-chief.test.ts` (the project-plan literal and its `toMatchObject`) | P11b Task 6 | Task 5 |
| `apps/server/src/test/fixtures.ts` (`proposeProjectPlan`'s literal) | P11b Task 7 | Task 5 |
| `packages/agent-mcp/src/catalog.ts` (`propose_team`'s input and description) | P11b Task 6 | Task 9 |
| `apps/server/src/onboarding/orientation-brief.ts`, `chief-charter.md` | P11b Task 8, Task 9 | Task 10 |
| `apps/web/src/components/chief/team-board.tsx` and its messages | P11b Task 11 | Task 11 |
| `apps/web/src/test/fixtures.ts` (`projectPlanApproval`'s `approach`) | P11b Task 11 | Task 11 |
| `apps/web/src/components/approvals/approval-subject.tsx` and its messages | P11b Task 12 | Task 12 |

`deliverable` on the subject stays: it is the one thing a project-shaped company hands over, and the workstreams are
the work that reaches it.

### What this plan does to P11b Task 7

P11b Task 7 opens one project and one task when a project-shaped plan is approved, and its own comment says
"P11c turns the approach into the operational layer; until then this is what keeps the company from standing still".
Task 6 below replaces it. `planFirstTaskText` is deleted and its tests are replaced by the workstream tests. Read
P11b Task 7 before Task 6 so you delete the right lines.

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never 3100.
  Never ports 5432 to 5436.
- Never run `pnpm db:reset`. Never kill a process you did not start.
- `apps/server` runs under `tsx watch --include 'src/**/*.md'`. Editing anything in `apps/server/src` or
  `packages/shared` restarts the dev server and orphans a live agent run. The charter in Task 10 is a `.md` file inside
  that watch, so it restarts the server too. Before each of Tasks 2 to 10, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Record the number. **Do not wait for `0`. It never comes.** A measured attempt waited 25 minutes and the count
  rose from 2 to 3: this instance starts a run about every five minutes and a run lasts 3 to 20 minutes. Instead:
  write every source file your task needs in one pass, so the watcher restarts once rather than once per file.
  The runtime recovers what it orphans. `apps/server/src/index.ts:87` and `apps/server/src/runtime/recovery.ts:14`
  reconcile orphaned runs at boot and retry each once, and a measured restart produced three `orphaned` failures
  and three replacement runs within thirty seconds. Report the count you saw before and after.
- **Never run the whole `apps/server` suite.** `apps/server/vitest.config.ts` sets `fileParallelism: false`, the suite
  holds database integration tests, and it takes over ten minutes. Run only the files each task names. Task 13 is the
  one place that runs it all, in three shards.
- Server tests are vitest, foreground, `--maxWorkers=2`. Web tests are Jest. **Both exit 0 on a path that matches no
  file.** Every verification step below names the file count and the test count to read. An exit code of 0 proves
  nothing on its own.
- Run the token check after any change under `apps/web/src`:
  ```bash
  node scripts/check-design-tokens.mjs
  ```
  It must print `token lint: ok (apps/web/src, packages/ui/src)`. Read `scripts/check-design-tokens.mjs` before you
  write a class name: it bans raw hex, `font-bold`, Tailwind palette colour names, emoji and `rounded-[16px]`.
- `git add` specific paths, never `-A`. Other agents are working in this repository, so the tree is not clean. Commit
  as Chris Latimer:
  ```bash
  git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>
  ```
  **Never add a `Co-Authored-By` trailer of any kind, and never name an AI model in a commit message, a comment, or a
  test name.**
- Writing style for every string, comment, test name and commit message: Simplified Technical English at about 80%.
  Sentences under twenty words. Active voice. Present tense. No em dashes. No metaphors. No aphorisms. No "X, not Y".
- User-facing copy lives in `apps/web/src/messages/en.json` and reaches the page through next-intl. Never inline a
  sentence in a component.

## Twelve things that will catch you out

**A Zod field declared with `.default()` becomes REQUIRED in the inferred output type.** That is why every `RunUsage`
literal in the repository names `cacheWriteTokens`. The `org_proposal` subject already uses `.default([])` for
`keyResults` and `notDoing`, so copying that style for `workstreams` breaks every typed subject literal:
`apps/web/src/lib/approval-act.test.ts:47`, `apps/web/src/test/fixtures.ts:814`,
`apps/web/src/components/approvals/approval-subject.test.tsx:151`,
`apps/web/src/components/chief/team-board.test.tsx:60`, and `apps/server/src/routes/agent-chief.ts:283`. Declare
`workstreams` as `z.array(Workstream).optional()` on both the request and the subject, and read it everywhere as
`subject.workstreams ?? []`.

**Inside the new `Workstream` object, `.default(null)` is correct.** The rule above is about adding a field to an
existing type. Every `Workstream` literal in the repository will be new, so `.default(null)` costs nothing and it
matches `OrgProposalHire`, which uses `.default(null)` on four of its seven fields
(`packages/shared/src/api/approvals.ts:25-31`). Export `WorkstreamInput = z.input<typeof Workstream>` the way
`OrgProposalHireInput` is exported, so a test literal does not have to name every field.

**`Workstream` needs its own module, `packages/shared/src/api/workstreams.ts`.** `api/chief.ts:5` already imports
`api/approvals.ts`, and both files need the workstream. Putting it in either makes a cycle, and holding one list by
hand in two files is the fault a review caught in P11a. The module may import `./routines` (for `RoutineSchedule`),
`../domain/dates` and `../domain/slug`: none of those imports `./approvals`, so there is no cycle. This is the same
reason P11b creates `api/shapes.ts`.

**`Workstream` carries no `.meta({ id })`, so it inlines.** `apps/server/src/routes/openapi.test.ts:511` holds an
exhaustive `components` array and `:1159` asserts equality against it, so a `.meta({ id })` schema that reaches
`/openapi.json` without being listed fails that test. `CronSchedule`, `IntervalSchedule` and `RoutineSchedule` are
all in the array. `OrgProposalHire` and `OrgProposalKeyResult` are not, because neither carries a `.meta()`: they are
nested shapes of one subject and they inline into it. `Workstream` is the same kind of thing, so it takes no
`.meta()` and the pinned list is untouched. **If you add `.meta({ id: "Workstream" })`, you must also add
`"Workstream"` to that array.** Do not do both and do not do neither.

**`describeSchedule` has no words for a cron cadence.** `apps/server/src/services/routine-schedule.ts:290` ends the
cron branch with `` return `${schedule.expression} (${schedule.timeZone})` ``, so a Monday 09:00 cron answers
`"0 9 * * 1 (UTC)"`. The function's own comment at `:276` promises "without asking anybody to read cron" and the
interval branch keeps that promise. Task 2 gives the cron branch the same treatment, because this plan puts that
sentence in front of the Boss on the plan he approves. Write Task 2 before any test asserts the words.

**`POST /approvals/{id}/decide` does not exist.** `apps/server/src/routes/approvals.ts:40` builds three verbs:
`approve`, `reject` and `request-revision`, each taking an `ApprovalDecision` body whose field is `decisionNote`.
`apps/server/src/services/org-proposals.test.ts:16` already wraps all three as `decide(companyId, approvalId, verb,
decisionNote, approvedHires?)`. Use that helper. P11b carried the same fault and a review removed it.

**`proposeProjectPlan` and `proposeDefaultTeam` both return a bare `Approval`.**
`apps/server/src/test/fixtures.ts:741` ends `.approval`, and P11b gives `proposeProjectPlan` the same shape on
purpose. `const { approval } = await proposeProjectPlan(...)` is `undefined`, and the next line throws. Write
`const approval = await proposeProjectPlan(...)`.

**There is no `createWithin` on the routine service, and `create` cannot be called from a transaction.**
`apps/server/src/services/routines.ts:336` opens its own `db.transaction` at line 341, and the `requireCompany` at
line 337 and the `one()` at line 366 both read through `db` rather than `tx`. Calling it inside the approval's
transaction would read a company the transaction has locked and return a routine the transaction has not committed.
Task 4 extracts the insert. Keep `requireCompany` out of `createWithin`: the approval already holds the company lock.

**There are no routine tools in the agent MCP catalog.** A grep for `routine` over `packages/agent-mcp/src` returns
nothing. So an agent cannot create a routine today, and the approval is the only way a plan's routine can exist.
This plan does not add routine tools. It is why the cadence is on the plan rather than left to the hire.

**`createRoutineService` is built at `apps/server/src/app.ts:560`, and `createOrgProposalService` at `:381`.** The
org-proposal service cannot take a dependency that does not exist yet. `createRoutineService` needs only `db`, `log`,
`tasks` and `config.publicUrl`, and `config` is a parameter of `createServices` (`apps/server/src/app.ts:243`), so
Task 7 moves the construction up to just after `tasksRef.current = tasks;` rather than adding a holder. Check nothing
between the old and the new line reads `routines` before you move it:
```bash
sed -n '375,560p' apps/server/src/app.ts | grep -n "routines"
```
Expected: no output except the construction line itself.

**A cron expression from a model must be refused at propose time.** The approval is too late. `validateSchedule`
(`apps/server/src/services/routine-schedule.ts:255`) throws `ScheduleError` on an interval under one minute and on an
expression that can never match. Only five cron fields are supported, with `*`, `*/n`, `n`, `a-b`, `a-b/n` and comma
lists. There is no `@daily`, no `L` and no `#`. Task 5 validates every cadence in the route and answers 400 with the
field path. Without that, a bad expression reaches the approval and the whole decision transaction rolls back after
the Boss has clicked.

**`proposeDefaultTeam` is the fixture nearly every org-proposal test goes through**
(`apps/server/src/test/fixtures.ts:738`). A required `workstreams` would fail every one of them. Task 5 adds
`defaultTeamWorkstreams(keyResults, hires)` beside `defaultTeamHires` and has `proposeDefaultTeam` send it by
default, so no existing caller changes. The `over` parameter still lets one test send its own.

**Adding a field to a shared API type breaks typed fixtures and whole-object assertions in both apps.** `npx tsc` in
each project finds them. The two web fixtures that rebuild a whole subject are
`apps/web/src/components/approvals/approval-subject.test.tsx:151` and
`apps/web/src/components/chief/team-board.test.tsx:60`; both use
`Extract<ApprovalSubject, { kind: "org_proposal" }>` and will typecheck clean only because `workstreams` is optional.

## File structure

**Shared contract.** What a workstream is, and where it rides.
- Create `packages/shared/src/api/workstreams.ts`: the one definition of a workstream.
- Modify `packages/shared/src/index.ts`: export it.
- Modify `packages/shared/src/api/chief.ts`: `OrgProposalRequest` gains `workstreams`.
- Modify `packages/shared/src/api/approvals.ts`: the `org_proposal` subject gains `workstreams`.

**Server.** Checking the layer, and opening it.
- Modify `apps/server/src/services/routine-schedule.ts`: `describeSchedule` says a cron cadence in words.
- Modify `apps/server/src/services/routines.ts`: `createWithin`.
- Modify `apps/server/src/services/orientation.ts`: the Chief reads her own layer back in her brief.
- Modify `apps/server/src/routes/agent-chief.ts`: `propose_team` checks the layer and fills what the server owns.
- Modify `apps/server/src/services/org-proposals.ts`: approval opens one project and one task per workstream, and a
  routine on each repeating one. `openFirstProject` steps aside. `planFirstTaskText` is deleted.
- Modify `apps/server/src/repos/assumptions.ts`: one update helper, `setAssumptionTestTask`.
- Modify `apps/server/src/app.ts`: the routine service moves above the org-proposal service and is handed to it.
- Modify `apps/server/src/onboarding/orientation-brief.ts`: she is told to write the layer.
- Modify `apps/server/src/onboarding/assets/chief-charter.md`: one section and three rules.
- Modify `apps/server/src/test/fixtures.ts`: `defaultTeamWorkstreams`, and `proposeProjectPlan` carries workstreams.

**Agent tools.** What the model can send.
- Modify `packages/agent-mcp/src/catalog.ts`: `propose_team`'s input and description.

**Web.** What the Boss reads before he clicks.
- Modify `apps/web/src/components/chief/team-board.tsx`: the layer on the desk.
- Modify `apps/web/src/components/approvals/approval-subject.tsx`: the layer in the Inbox and on the approval page.
- Modify `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts`.

---

## Task 1: a workstream is one piece of work with one number behind it

The contract first, because every other task reads it. Its own module, because `api/chief.ts` imports
`api/approvals.ts` and both need it.

**Files:**
- Create: `packages/shared/src/api/workstreams.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/shared/src/api/chief.ts` (gains `workstreams`, loses `approach`)
- Modify: `packages/shared/src/api/approvals.ts` (gains `workstreams`, loses `approach`)
- Test: `packages/shared/src/api/workstreams.test.ts` (new)
- Test: `packages/shared/src/api/chief.test.ts` (P11b's `approach` case)

- [ ] **Step 1: Write the failing test**

Create `packages/shared/src/api/workstreams.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { ApprovalSubject, OrgProposalRequest, Workstream, WorkstreamKind } from "../index";

const base = {
  name: "The three battlecards",
  kind: "project" as const,
  deliverable: "A battlecard for each of the three named competitors",
};

/**
 * D3: the plan says how the work gets done. A workstream is one piece of that work. It says what it hands over,
 * the number it moves, who leads it, and whether it ends or repeats. Projects are bounded and Routines repeat, so
 * both primitives already exist. The plan is what says which of them this company needs.
 */
describe("Workstream", () => {
  it("has the two kinds and nothing else", () => {
    expect(WorkstreamKind.options).toEqual(["project", "routine"]);
    expect(WorkstreamKind.safeParse("experiment").success).toBe(false);
  });

  it("takes a bounded piece of work with nothing but a name and a deliverable", () => {
    const parsed = Workstream.safeParse(base);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    // Every field the caller left out reads as null, so a reader never has to tell absent from empty.
    expect(parsed.data).toEqual({ ...base, cadence: null, cadenceDescribes: null, movesKeyResultId: null, ownerName: null, byDate: null, testsAssumptionId: null, testsAssumption: null });
  });

  it("takes a repeating piece of work with an interval or a cron cadence", () => {
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "interval", everyMinutes: 10080 } }).success).toBe(true);
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } }).success).toBe(true);
    expect(Workstream.safeParse({ ...base, kind: "routine", cadence: { kind: "weekly" } }).success).toBe(false);
  });

  it("refuses a workstream with no name and one with no deliverable", () => {
    expect(Workstream.safeParse({ ...base, name: "  " }).success).toBe(false);
    expect(Workstream.safeParse({ ...base, deliverable: "" }).success).toBe(false);
  });

  it("carries the day the world fixed and the guess it tests", () => {
    const parsed = Workstream.parse({ ...base, byDate: "2027-04-01", testsAssumptionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40" });
    expect(parsed.byDate).toBe("2027-04-01");
    expect(parsed.testsAssumptionId).toBe("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40");
    expect(Workstream.safeParse({ ...base, byDate: "next April" }).success).toBe(false);
  });
});

/**
 * D3: one approval moment, one object. The layer rides the proposal the Boss already approves. There is no second
 * document and nothing extra for him to read twice.
 *
 * Optional rather than defaulted. A `.default()` makes the field required in the inferred output type, and that
 * breaks every subject literal in both apps.
 */
describe("the plan carries the operational layer", () => {
  const hires = [
    { name: "Battlecard Lead", title: "Battlecard Lead", mission: "Writes the cards and keeps them current.", lead: true },
    { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads the competitors and feeds the cards." },
  ];

  it("takes workstreams on the request", () => {
    const parsed = OrgProposalRequest.safeParse({ hires, workstreams: [base, { ...base, name: "Keep them current", kind: "routine", deliverable: "A checked card set", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } }] });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.workstreams).toHaveLength(2);
  });

  it("still parses a request that sends none, because the route is where the shape's rule lives", () => {
    expect(OrgProposalRequest.safeParse({ hires }).success).toBe(true);
    expect(OrgProposalRequest.safeParse({ hires }).data?.workstreams).toBeUndefined();
  });

  it("caps the layer at eight, because one approval the Boss cannot read is not an approval", () => {
    const nine = Array.from({ length: 9 }, (_item, index) => ({ ...base, name: `Stream ${index}` }));
    expect(OrgProposalRequest.safeParse({ hires, workstreams: nine }).success).toBe(false);
  });

  it("takes workstreams on the subject the Boss reads", () => {
    const subject = ApprovalSubject.safeParse({ kind: "org_proposal", objective: "Win more deals against our closest competitor", budgetCents: 0, hires, workstreams: [base] });
    expect(subject.success, JSON.stringify(subject.error?.issues)).toBe(true);
  });

  it("leaves a subject written before this layer parsing exactly as it did", () => {
    const subject = ApprovalSubject.safeParse({ kind: "org_proposal", objective: "Win more deals against our closest competitor", budgetCents: 0, hires });
    expect(subject.success).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/shared && npx vitest run src/api/workstreams.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`. TypeScript refuses `Workstream` and `WorkstreamKind`. If it says
`No test files found`, the path is wrong and the exit code means nothing.

- [ ] **Step 3: Write the contract**

Create `packages/shared/src/api/workstreams.ts`:
```ts
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { RoutineSchedule } from "./routines";

/**
 * P11c D3: whether this piece of work ends or repeats.
 *
 * A `project` is bounded. It hands its deliverable over once and then it is finished. A `routine` repeats. It hands
 * the same thing over on a cadence, which is how a number keeps being read. Both primitives already exist in the
 * product. The plan is what says which of them a company needs.
 */
export const WorkstreamKind = z.enum(["project", "routine"]);
export type WorkstreamKind = z.infer<typeof WorkstreamKind>;

/**
 * P11c D3: one piece of work on the plan the Boss approves.
 *
 * Nothing tied a key result to the work that moves it. The plan answered who and never how. A board of numbers sat
 * over a company with no stated way of reaching any of them. A workstream is that statement. Approving the plan
 * opens it: one project, one first task, and a routine when it repeats.
 *
 * This module imports nothing that imports `./approvals`. `api/chief.ts` already imports `api/approvals.ts` and
 * both need this type. Either home makes a cycle, and two hand-held copies is how two lists come apart.
 */
export const Workstream = z
  .object({
    /** What this piece of work is called. It becomes the project's name, so it reads as a thing a team does. */
    name: z.string().trim().min(1).max(80),
    kind: WorkstreamKind,
    /**
     * What it hands over. Required for both kinds: a bounded workstream hands it over once and a repeating one
     * hands it over every run. A project with no deliverable is a folder, which is the fault P10c R11 names.
     */
    deliverable: z.string().trim().min(1).max(200),
    /**
     * How often a repeating workstream runs. Null on a bounded one. The server validates it and refuses a cadence
     * that can never fire. A cadence that fails at approval fails after the Boss has clicked.
     */
    cadence: RoutineSchedule.nullable().default(null),
    /** The cadence in words. Filled by the server, never by the agent, so the page and the trigger agree. */
    cadenceDescribes: z.string().max(200).nullable().default(null),
    /**
     * The key result this work moves. Required for an initiative and refused for a project shape, where the one
     * deliverable is what the work serves. This is the tie: the project opened from it carries the same id.
     */
    movesKeyResultId: Id.nullable().default(null),
    /**
     * The hire on this same proposal that leads it, by name. Null means the lead hire takes it.
     *
     * By name because that is what the Boss reads and ticks, which is how `chooseHires` already works. The agent
     * does not exist yet: it is created when he approves.
     */
    ownerName: z.string().trim().max(120).nullable().default(null),
    /**
     * The day something outside this company fixes. Null means as soon as we can. That is what the Boss asked for
     * when he said there are external time constraints. The charter already forbids an invented date.
     */
    byDate: CalendarDate.nullable().default(null),
    /**
     * The guess this work is a test of. The Boss asked for a plan that says how we think we will deliver. A piece
     * of work that settles a named guess is the honest form of that. Approval points the assumption's `testTaskId`
     * at this workstream's first task.
     */
    testsAssumptionId: Id.nullable().default(null),
    /** That guess in words. Filled by the server from the assumption row, so the page shows no identifier. */
    testsAssumption: z.string().max(1000).nullable().default(null),
  });
// No `.meta({ id })` on purpose. `OrgProposalHire` and `OrgProposalKeyResult` carry none either, so all three
// inline into the subject. A `.meta()` schema becomes a component, and `openapi.test.ts:1159` pins that list.
export type Workstream = z.infer<typeof Workstream>;
export type WorkstreamInput = z.input<typeof Workstream>;

/** Eight. One approval the Boss cannot read in one sitting is not one approval moment. */
export const WORKSTREAMS_MAX = 8;
```

Add to `packages/shared/src/index.ts`, immediately above the `./api/chief` line:
```ts
export * from "./api/workstreams";
```

In `packages/shared/src/api/chief.ts`, import it and extend the request:
```ts
import { Workstream, WORKSTREAMS_MAX } from "./workstreams";
```
Inside `OrgProposalRequest`, after `notDoing`:
```ts
    /**
     * P11c D3: how the work gets done. One to eight pieces of work, each with a deliverable and, for an
     * initiative, the number it moves. The route holds the rules, because they depend on the shape and a Zod
     * schema cannot read the orientation.
     *
     * Optional rather than defaulted: a `.default()` makes the field required in the inferred output type.
     */
    workstreams: z.array(Workstream).max(WORKSTREAMS_MAX).optional(),
```

In `packages/shared/src/api/approvals.ts`, import it and extend the `org_proposal` member of the union:
```ts
import { Workstream, WORKSTREAMS_MAX } from "./workstreams";
```
```ts
      /**
       * P11c D3: how we will deliver it. The fourth question the plan answers, after what we are trying to do, how
       * we will know, and before who will do it and what we are not doing.
       *
       * Absent on a proposal written before this layer existed, which is how those still read.
       */
      workstreams: z.array(Workstream).max(WORKSTREAMS_MAX).optional(),
```

**Delete `approach` from both files.** P11b Task 1 adds it to `OrgProposalRequest` and to the `org_proposal` subject.
Every workstream carries a name and the thing it hands over, so `approach` is a second answer to one question. Take
out the two field declarations and their comments. `deliverable` stays.

Then delete the `approach` half of P11b's own test in `packages/shared/src/api/chief.test.ts`. Its case is
`it("takes a deliverable and an approach for a project")`: drop `approach` from the literal, rename it to
`it("takes a deliverable for a project")`, and leave the "still parses a proposal that sends neither" case alone.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd packages/shared && npx vitest run --maxWorkers=2 2>&1 | tail -20
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
```
Expected: every `packages/shared` test file passes and the typecheck prints nothing.

`apps/server` and `apps/web` do **not** typecheck clean yet, and they must not: deleting `approach` leaves it named
in six files that later tasks own. Check exactly that and nothing else:
```bash
npx tsc -p apps/server/tsconfig.json --noEmit 2>&1 | tee /tmp/p11c-t1-server.txt | tail -20
npx tsc -p apps/web/tsconfig.json --noEmit 2>&1 | tee /tmp/p11c-t1-web.txt | tail -20
grep -c "approach" /tmp/p11c-t1-server.txt /tmp/p11c-t1-web.txt
grep -v "approach" /tmp/p11c-t1-server.txt /tmp/p11c-t1-web.txt
```
Expected: every error line names `approach`, and the last command prints nothing. **An error naming an
`ApprovalSubject` or `OrgProposalRequest` literal means `workstreams` was declared with `.default()`.** Go back and
make it `.optional()`.

Then run the one openapi assertion that a new schema can break:
```bash
cd apps/server && npx vitest run src/routes/openapi.test.ts --maxWorkers=2 2>&1 | tail -10
```
Expected: `Test Files  1 passed (1)`. A failure naming `Workstream` in the components diff means a `.meta({ id })`
got in. Remove it, or add `"Workstream"` to the array at `openapi.test.ts:511`. This plan removes it.

- [ ] **Step 5: Commit**

`/tmp/p11c-t1.txt`:
```
feat(shared): the plan says how the work gets done

The team proposal answered what we are trying to do, how we will know, who
will do it, and what we are not doing. It never answered how. A board of
numbers sat over a company with no stated way of reaching any of them.

The plan now carries workstreams: one to eight pieces of work, each with a
deliverable, the number it moves, who leads it, and whether it ends or
repeats on a cadence. Repeating work is where a number keeps being read. A
workstream can name the day the world fixed, and the guess it tests.

`approach` goes with it. Every workstream names the thing it hands over, so a
second list of steps is a second answer to one question.
```
```bash
git add packages/shared/src/api/workstreams.ts packages/shared/src/api/workstreams.test.ts packages/shared/src/index.ts packages/shared/src/api/chief.ts packages/shared/src/api/approvals.ts packages/shared/src/api/chief.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11c-t1.txt
```

---

## Task 2: a cron cadence is said in words

`describeSchedule` (`apps/server/src/services/routine-schedule.ts:277`) promises a sentence "without asking anybody
to read cron" and the interval branch keeps that promise. The cron branch ends
`` return `${schedule.expression} (${schedule.timeZone})` ``, so a Monday 09:00 cron answers `"0 9 * * 1 (UTC)"`.

This plan puts that sentence on the page the Boss approves, so it has to be a sentence. Do this before any other
task asserts the words.

**Files:**
- Modify: `apps/server/src/services/routine-schedule.ts`
- Test: `apps/server/src/services/routine-schedule.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/src/services/routine-schedule.test.ts`:

```ts
/**
 * P11c D3: the cadence goes on the plan the Boss approves, so it has to read as a sentence. It used to answer the
 * expression back with the zone in brackets, which is the cron the function says nobody should have to read.
 */
describe("describeSchedule: a cron cadence in words", () => {
  it("says a weekly time", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" })).toBe("Every Monday at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "30 17 * * 5", timeZone: "UTC" })).toBe("Every Friday at 17:30");
  });

  it("says a daily time", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * *", timeZone: "UTC" })).toBe("Every day at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "5 0 * * *", timeZone: "UTC" })).toBe("Every day at 00:05");
  });

  it("names a zone that is not UTC, because nine in the morning is somewhere", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1", timeZone: "America/New_York" })).toBe("Every Monday at 09:00 (America/New_York)");
  });

  it("names several weekdays", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1,3,5", timeZone: "UTC" })).toBe("Every Monday, Wednesday and Friday at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" })).toBe("Every Monday, Tuesday, Wednesday, Thursday and Friday at 09:00");
  });

  it("answers the expression back for a shape it has no sentence for", () => {
    // A day of the month, a step, or several hours. Writing a sentence for every cron is a second parser.
    expect(describeSchedule({ kind: "cron", expression: "0 9 1 * *", timeZone: "UTC" })).toBe("0 9 1 * * (UTC)");
    expect(describeSchedule({ kind: "cron", expression: "0 */4 * * *", timeZone: "UTC" })).toBe("0 */4 * * * (UTC)");
  });

  it("leaves every interval cadence exactly as it was", () => {
    expect(describeSchedule({ kind: "interval", everyMinutes: 1 })).toBe("Every minute");
    expect(describeSchedule({ kind: "interval", everyMinutes: 60 })).toBe("Every hour");
    expect(describeSchedule({ kind: "interval", everyMinutes: 1440 })).toBe("Every day");
    expect(describeSchedule({ kind: "interval", everyMinutes: 10080 })).toBe("Every 7 days");
  });
});
```

The last case is the regression guard: `RoutineTrigger.describes` already shows these words in the routines list, so
the interval branch must not move.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/routine-schedule.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`, with five new failures and every existing test in the file still passing. If
it says `No test files found`, the path is wrong and the exit code means nothing.

- [ ] **Step 3: Give the cron branch its sentence**

In `apps/server/src/services/routine-schedule.ts`, above `describeSchedule`:
```ts
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const weekdayList = new Intl.ListFormat("en", { type: "conjunction" });
/** A single value, or null when the field matches more than one thing. `*` on minute or hour has no time to say. */
const only = (field: ReadonlySet<number>): number | null => (field.size === 1 ? [...field][0]! : null);
const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * P11c D3: the two cron shapes this product actually writes, as a sentence.
 *
 * `m h * * d` is a weekly time and `m h * * *` is a daily one, and between them they cover every cadence a plan
 * has asked for. Anything else answers the expression back: a sentence for every cron is a second parser, and a
 * wrong sentence about when work runs is worse than an expression the reader can look up.
 */
function describeCron(schedule: CronSchedule): string | null {
  const fields = parseCron(schedule.expression);
  if (fields.dayOfMonthRestricted) return null;
  const minute = only(fields.minute);
  const hour = only(fields.hour);
  if (minute === null || hour === null) return null;
  if (fields.month.size !== 12) return null;
  const at = `at ${pad(hour)}:${pad(minute)}`;
  const days = fields.dayOfWeekRestricted ? weekdayList.format([...fields.dayOfWeek].sort((a, b) => a - b).map((day) => WEEKDAYS[day % 7]!)) : "day";
  return `Every ${days} ${at}`;
}
```
Then replace the cron branch's one line:
```ts
  const words = describeCron(schedule);
  if (words === null) return `${schedule.expression} (${schedule.timeZone})`;
  // Nine in the morning is somewhere. UTC is the default and saying it on every row is noise.
  return schedule.timeZone === "UTC" ? words : `${words} (${schedule.timeZone})`;
```

Read `CronFields` at `routine-schedule.ts:37` before you write this. It carries `minute`, `hour`, `dayOfMonth`,
`month`, `dayOfWeek`, `dayOfMonthRestricted` and `dayOfWeekRestricted`. `parseCron` expands `1-5` and `1,3,5` into
the set, so both forms fall out of the same code.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/routine-schedule.test.ts src/routes/routines.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  2 passed (2)` and a clean typecheck. `routines.test.ts` is in the list because it asserts
`describes` on triggers it creates; read its output for any row that now reads differently.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/routine-schedule.ts apps/server/src/services/routine-schedule.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(routines): a cron cadence is said in words"
```

---

## Task 3: the Chief reads her own layer back

`proposalForPrompt` (`apps/server/src/services/orientation.ts:134`) reduces the subject to hires and a template key.
So after the Boss sends the plan back for a revision, her brief shows her who she proposed and nothing about how.
Task 5 then refuses a new proposal with no layer, no coverage, or nothing repeating, and she has to rebuild all of
it from memory.

**Files:**
- Modify: `apps/server/src/services/orientation.ts`
- Test: `apps/server/src/services/orientation.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `describe("orientation: forPrompt")` in `apps/server/src/services/orientation.test.ts`:

```ts
/**
 * D3: she has to be able to re-propose. The brief showed her the hires and nothing about how the work gets done,
 * so a plan the Boss sent back had to be invented again from memory, against rules that refuse an incomplete one.
 */
it("shows her the pieces of work on the proposal she has on the desk", async () => {
  await toOkr();
  const approval = await anOrgProposal({
    kind: "org_proposal",
    hires: [{ name: "Head of Content", title: "Head of Content", mission: "Owns the calendar." }],
    workstreams: [
      { name: "Move returning viewers", kind: "project", deliverable: "The week-one work that moves returning viewers", movesKeyResultId: null, ownerName: "Head of Content", byDate: "2027-04-01", cadence: null, cadenceDescribes: null, testsAssumptionId: null, testsAssumption: null },
      { name: "Read returning viewers", kind: "routine", deliverable: "A weekly reading", movesKeyResultId: null, ownerName: null, byDate: null, cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, cadenceDescribes: "Every Monday at 09:00", testsAssumptionId: null, testsAssumption: null },
    ],
  });
  await orientation().onProposal(companyId, approval.id);
  expect((await orientation().forPrompt(companyId))?.proposal?.workstreams).toEqual([
    { name: "Move returning viewers", kind: "project", deliverable: "The week-one work that moves returning viewers", owner: "Head of Content", repeats: null, byDate: "2027-04-01" },
    { name: "Read returning viewers", kind: "routine", deliverable: "A weekly reading", owner: null, repeats: "Every Monday at 09:00", byDate: null },
  ]);
});

/** A proposal written before the layer reads as an empty list, so the brief never says "undefined". */
it("shows an empty list for a proposal that carries no layer", async () => {
  await toOkr();
  const approval = await anOrgProposal();
  await orientation().onProposal(companyId, approval.id);
  expect((await orientation().forPrompt(companyId))?.proposal?.workstreams).toEqual([]);
});
```

**Two existing assertions change.** `orientation.test.ts:377` and `:393` use whole-object `toEqual` on the
`forPrompt` result. The second one carries a `proposal`, so give it `workstreams: []`. The first one has
`proposal: null` and needs nothing.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. `workstreams` is `undefined` on the prompt.

- [ ] **Step 3: Carry the layer into the brief**

In `apps/server/src/services/orientation.ts`, extend `OrientationPrompt["proposal"]`:
```ts
  /**
   * `role` is the hire's title; `benched` is always false here (benching is a message, not a stored state).
   *
   * P11c D3: `workstreams` is how the work gets done, flattened for the brief. `repeats` is the cadence in the
   * words the server already wrote onto the plan, so she reads back what the Boss read.
   */
  proposal: {
    hires: { name: string; role: string; benched: false }[];
    templateKey: string | null;
    workstreams: { name: string; kind: string; deliverable: string; owner: string | null; repeats: string | null; byDate: string | null }[];
  } | null;
```
In `proposalForPrompt`, read it the same defensive way the hires are read. The subject arrives as an unvalidated
record, which is why the existing loop checks every field before it uses one:
```ts
  const streams: NonNullable<OrientationPrompt["proposal"]>["workstreams"] = [];
  for (const raw of Array.isArray(subject.workstreams) ? subject.workstreams : []) {
    const stream = asRecord(raw);
    if (!stream || typeof stream.name !== "string" || typeof stream.deliverable !== "string") continue;
    streams.push({
      name: stream.name,
      kind: stream.kind === "routine" ? "routine" : "project",
      deliverable: stream.deliverable,
      owner: typeof stream.ownerName === "string" && stream.ownerName.trim() ? stream.ownerName : null,
      repeats: typeof stream.cadenceDescribes === "string" && stream.cadenceDescribes.trim() ? stream.cadenceDescribes : null,
      byDate: typeof stream.byDate === "string" && stream.byDate.trim() ? stream.byDate : null,
    });
  }
  return { hires, templateKey, workstreams: streams };
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/orientation.test.ts src/onboarding/orientation-brief.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  2 passed (2)` and a clean typecheck. `orientation-brief.test.ts` builds an
`OrientationPrompt` by hand; if its `at()` helper names `proposal`, give that literal `workstreams: []`.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/orientation.ts apps/server/src/services/orientation.test.ts apps/server/src/onboarding/orientation-brief.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(orientation): her brief shows the plan's pieces of work"
```

---

## Task 4: the routine service can be written inside a transaction

**Without this the plan's routines cannot exist.** `apps/server/src/services/routines.ts:336` is the only way to
create one, and it opens its own `db.transaction` (line 341), reads the company through `db` (line 337) and re-reads
the routine through `db` after the commit (line 366). Called from the approval's transaction it would read a company
row the transaction has locked.

The two pieces it needs already take an `Executor`: `writeRevision` (`:170`) and `insertTrigger` (`:204`). So this is
an extraction. Nothing is rewritten.

**Files:**
- Modify: `apps/server/src/services/routines.ts`
- Test: `apps/server/src/routes/routines.test.ts`

- [ ] **Step 1: Write the failing test**

There is no `apps/server/src/services/routines.test.ts`; the service is covered through its routes. Append to
`apps/server/src/routes/routines.test.ts`:

```ts
/**
 * P11c D3: a plan's routine is created in the same transaction that hires the team, so a decision that fails
 * half-way leaves neither. The service's `create` opens its own transaction and reads the company and the created
 * row outside it, so the approval path needs this one instead.
 */
describe("routines.createWithin", () => {
  const definition = (over: Record<string, unknown> = {}) => ({
    name: "Check the cards",
    description: "From the plan the Boss approved.",
    instructions: "Read each card and fix what has changed.",
    taskTitle: "Check the cards: {date}",
    agentId: null,
    projectId: null,
    goalId: null,
    priority: 0,
    enabled: true,
    skipWhenOpen: true,
    trigger: null,
    ...over,
  });

  it("writes the routine, its first revision and its trigger inside the caller's transaction", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const project = (await createProject(ctx, companyId, { key: "OPS", name: "Operations" })) as { id: string };

    const { id } = await ctx.db.transaction((tx) =>
      ctx.services.routines.createWithin(tx, companyId, definition({ agentId: agent.id, projectId: project.id, trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, enabled: true } }), { kind: "agent", id: agent.id }),
    );

    const routine = await ctx.services.routines.get(companyId, id);
    expect(routine).toMatchObject({ name: "Check the cards", agentId: agent.id, projectId: project.id, enabled: true, revisionCount: 1 });
    expect(routine.triggers).toHaveLength(1);
    // Task 2 is why this is a sentence rather than the expression.
    expect(routine.triggers[0]?.describes).toBe("Every Monday at 09:00");
    expect(routine.triggers[0]?.nextDueAt).not.toBeNull();
  });

  it("writes nothing when the caller's transaction rolls back", async () => {
    await expect(
      ctx.db.transaction(async (tx) => {
        await ctx.services.routines.createWithin(tx, companyId, definition({ name: "Never born" }), null);
        throw new Error("the caller changed its mind");
      }),
    ).rejects.toThrow(/changed its mind/);
    expect((await ctx.services.routines.list(companyId)).some((routine) => routine.name === "Never born")).toBe(false);
  });

  it("refuses a cadence that can never fire, inside the transaction", async () => {
    await expect(
      ctx.db.transaction((tx) => ctx.services.routines.createWithin(tx, companyId, definition({ trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 0 }, enabled: true } }), null)),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
```

Three things about this file to get right:
- It sets a module-level `companyId` in `beforeEach` (`routines.test.ts:14`). There is no per-test company helper, so
  use `companyId` directly.
- Its imports at `:5` are `createCompany, createProject, hireAgent` from `../test/fixtures`. `hireAgent` and
  `createProject` are what the tests above use; neither needs adding.
- It does not import `ValidationError`. Add `import { ValidationError } from "../errors";`. The expectation is
  right: `scheduleOrThrow` (`routines.ts:189-200`) catches `ScheduleError` and rethrows it as a `ValidationError`.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/routines.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. TypeScript refuses `createWithin`. Read the test count and make sure the file's
existing tests all still ran.

- [ ] **Step 3: Extract it**

In `apps/server/src/services/routines.ts`, above the returned object:
```ts
  /**
   * P11c D3: the insert, the first revision and the first trigger, inside the caller's transaction.
   *
   * `create` below wraps this. The caller of this one already holds the company lock and is mid-decision, so there
   * is no `requireCompany` here: it reads through `db` and would look outside the transaction it is called from.
   * It answers the id rather than a `Routine`, because `assemble` reads through `db` too and the row is not
   * committed yet.
   */
  async function createWithin(tx: Executor, companyId: string, input: RoutineCreate, actor: RequestActor | null): Promise<{ id: string; secret: string | null }> {
    const id = newId();
    const [row] = await tx
      .insert(routines)
      .values({
        id,
        companyId,
        name: input.name.trim(),
        description: input.description,
        instructions: input.instructions,
        taskTitle: input.taskTitle.trim(),
        agentId: input.agentId,
        projectId: input.projectId,
        goalId: input.goalId,
        priority: input.priority,
        enabled: input.enabled,
        skipWhenOpen: input.skipWhenOpen,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      })
      .returning();
    if (!row) throw new Error("the routine vanished after insert");
    await writeRevision(tx, companyId, row, "Created", actor);
    if (!input.trigger) return { id, secret: null };
    return { id, secret: (await insertTrigger(tx, companyId, id, input.trigger)).secret };
  }
```

Replace the body of `create` (`:336`) with the wrapper, keeping its comment about the schedule:
```ts
    async create(companyId: string, input: RoutineCreate, actor: RequestActor | null): Promise<{ routine: Routine; secret: string | null }> {
      await requireCompany(companyId);
      // The schedule is validated by `insertTrigger`, which every path to a trigger goes through. Checking
      // it again here would be a second place to keep in step, and the one that gets forgotten.
      const { id, secret } = await db.transaction((tx) => createWithin(tx, companyId, input, actor));
      return { routine: await one(companyId, id), secret };
    },
```
Add `createWithin,` to the returned object, beside `get: one,`.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/routines.test.ts src/services/routine-schedule.test.ts src/services/onboarding.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  3 passed (3)` and a clean typecheck. `onboarding.test.ts` is in the list because
`apps/server/src/services/onboarding.ts:110` calls `routines.create`, deliberately outside a transaction, and that
behaviour must not change.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/routines.ts apps/server/src/routes/routines.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(routines): a routine can be created inside the caller's transaction"
```

---

## Task 5: `propose_team` checks the operational layer

The route is where the rules live. Every one of them reads the shape or a row, and a Zod schema reads neither.

Read P11b Task 6 first: it rewrites this handler's stage check and splits it on the shape. This task adds to what
P11b leaves.

**The rules, and why each one is there:**

| Rule | Why |
| --- | --- |
| At least one workstream | A plan with no stated work is the fault D3 names. |
| At most eight, and at most two more than the tree has numbers | Eight is what the Boss can read once. The second half is the ceiling on what one click starts. |
| At most two workstreams against any one number | Three projects on one number is the folder P10c found unreadable. |
| Every workstream names a deliverable | Already in the schema. A workstream with none is a folder. |
| `kind: "routine"` needs a cadence; `kind: "project"` must send none | A routine with no cadence never fires; a cadence on bounded work is a field nobody reads. |
| `kind: "routine"` sends no `byDate` | Repeating work does not end on a day. |
| Every cadence passes `validateSchedule` | The Boss clicks after this check, so a bad one never reaches him. |
| `ownerName`, when sent, is a hire on this proposal | The owner is created on approval; a name nobody proposed cannot lead anything. |
| `testsAssumptionId`, when sent, is an open assumption of this company | A settled guess needs no test. |
| An initiative: every workstream names a `movesKeyResultId` on the agreed tree | This is the tie the spec asks for. |
| An initiative: every key result a hire owns has at least one workstream | A number with no stated work is the battlecard failure. |
| An initiative: at least one workstream repeats | A number nobody reads again is not measured. |
| A project shape: no workstream names a key result | A project has none. |

**The ceiling, in one line:** a plan may carry `min(8, numbers + 2)` workstreams, where `numbers` is the length of
the agreed tree's key results, and no number may carry more than two. A project shape has no numbers, so its ceiling
is the floor of that formula, which is two; that is wrong for a tactical job of three or four steps, so the ceiling
for a project shape is the plain eight. The intent is one piece of work per number plus its reading, with one spare.
A four-number tree then opens at most six projects from one click rather than eight.

**Files:**
- Modify: `apps/server/src/routes/agent-chief.ts`
- Modify: `apps/server/src/test/fixtures.ts`
- Test: `apps/server/src/routes/agent-chief.test.ts`

- [ ] **Step 1: Write the failing test**

Append to the `describe("POST /agents/me/org-proposals (propose_team)")` block in
`apps/server/src/routes/agent-chief.test.ts`:

```ts
/**
 * D3: the plan says how. An initiative's plan ties each number to the work that moves it, and at least one piece
 * of that work repeats, because a number nobody reads again is not measured.
 */
describe("the operational layer on an initiative's plan", () => {
  const weekly = { kind: "cron" as const, expression: "0 9 * * 1", timeZone: "UTC" };

  it("carries the layer onto the subject, with the cadence in words the server wrote", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const res = await propose(token, { hires, workstreams: defaultTeamWorkstreams(keyResults, hires) });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
    expect(subject.workstreams?.length).toBeGreaterThanOrEqual(2);
    const repeating = subject.workstreams!.filter((stream) => stream.kind === "routine");
    expect(repeating.length).toBeGreaterThan(0);
    // The words are the server's, from the same function that writes a trigger's own sentence (Task 2).
    expect(repeating[0]!.cadenceDescribes).toBe("Every Monday at 09:00");
    expect(subject.workstreams!.every((stream) => stream.movesKeyResultId !== null)).toBe(true);
    expect(company.id).toBeDefined();
  });

  it("refuses a plan with no workstreams", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    expect((await propose(token, { hires: defaultTeamHires(keyResults), workstreams: [] })).status).toBe(400);
  });

  /**
   * The ceiling on what one click starts. Four numbers, two pieces of work each, is eight projects and eight runs
   * at once on a live company, with no way back. P10c already found four projects unreadable.
   */
  it("refuses more work than the tree has numbers plus two, and more than two against one number", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    expect(keyResults.length).toBe(4);
    const hires = defaultTeamHires(keyResults);
    const one = defaultTeamWorkstreams(keyResults, hires)[0]!;
    // Six is the ceiling for a four-number tree, so seven is refused.
    const seven = Array.from({ length: 7 }, (_item, index) => ({ ...one, name: `Stream ${index}`, movesKeyResultId: keyResults[index % keyResults.length]!.id }));
    const res = await propose(token, { hires, workstreams: seven });
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/at most 6/);

    // Three against the first number, inside the plan's own ceiling, is still refused.
    const crowded = [...defaultTeamWorkstreams(keyResults, hires).slice(0, 3), { ...one, name: "A third on the same number" }];
    expect(crowded.filter((stream) => stream.movesKeyResultId === keyResults[0]!.id)).toHaveLength(3);
    const second = await propose(token, { hires, workstreams: crowded });
    expect(second.status).toBe(400);
    expect(await second.text()).toContain(keyResults[0]!.metric);
  });

  it("takes the plan at the ceiling: one piece of work per number, plus its reading", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    expect((await propose(token, { hires, workstreams: defaultTeamWorkstreams(keyResults, hires) })).status).toBe(201);
  });

  it("refuses a number with no work behind it, and names which number", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires).filter((stream) => stream.movesKeyResultId !== keyResults[0]!.id);
    const res = await propose(token, { hires, workstreams: streams });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(keyResults[0]!.metric);
  });

  it("refuses a plan where nothing repeats", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const bounded = defaultTeamWorkstreams(keyResults, hires).map((stream) => ({ ...stream, kind: "project" as const, cadence: null }));
    const res = await propose(token, { hires, workstreams: bounded });
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/repeats/i);
  });

  it("refuses a cadence that can never fire, before anything is written", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires).map((stream) => (stream.kind === "routine" ? { ...stream, cadence: { kind: "cron" as const, expression: "0 9 31 2 *", timeZone: "UTC" } } : stream));
    expect((await propose(token, { hires, workstreams: streams })).status).toBe(400);
    expect((await ctx.services.approvals.list(company.id, "all")).items.filter((a) => a.kind === "org_proposal")).toHaveLength(0);
  });

  it("refuses an owner nobody proposed, a key result off the tree, and a guess that is already settled", async () => {
    const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, ownerName: "Nobody At All" } : stream)) })).status).toBe(400);
    expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, movesKeyResultId: UNKNOWN_ID } : stream)) })).status).toBe(400);
    const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Three competitors is the whole set." }, { actor: { kind: "agent", id: chief.id } });
    await ctx.services.evidence.resolveAssumption(company.id, guess.id, { status: "confirmed" });
    expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream)) })).status).toBe(400);
  });

  it("carries an open guess onto the plan in words, so the page shows no identifier", async () => {
    const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Weekly posting is what returns a viewer." }, { actor: { kind: "agent", id: chief.id } });
    const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream));
    const res = await propose(token, { hires, workstreams: streams });
    expect(res.status).toBe(201);
    const subject = ((await res.json()) as { approval: Approval }).approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
    expect(subject.workstreams![0]!.testsAssumption).toBe("Weekly posting is what returns a viewer.");
  });
});

/** D2 and D3: a project's plan carries the same layer and names no number, because it has none. */
describe("the operational layer on a project's plan", () => {
  it("takes workstreams with no key result, and refuses one that names a number", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const plan = { objective: "Win more deals against our closest competitor", deliverable: "A battlecard for each of the three named competitors", hires: [{ name: "Battlecard Lead", title: "Battlecard Lead", lead: true, mission: "Writes the three cards." }, { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads each competitor." }], workstreams: [{ name: "The three battlecards", kind: "project" as const, deliverable: "A battlecard for each of the three named competitors", ownerName: "Battlecard Lead", byDate: "2027-04-01" }] };
    expect((await propose(token, plan)).status).toBe(201);
    expect((await propose(token, { ...plan, workstreams: [{ ...plan.workstreams[0]!, movesKeyResultId: UNKNOWN_ID }] })).status).toBe(400);
  });

  it("does not insist a project's plan repeats: three cards written once is a whole plan", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const res = await propose(token, { objective: "Win more deals against our closest competitor", deliverable: "A battlecard for each of the three named competitors", hires: [{ name: "Battlecard Lead", title: "Battlecard Lead", lead: true, mission: "Writes the three cards." }, { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads each competitor." }], workstreams: [{ name: "The three battlecards", kind: "project" as const, deliverable: "A battlecard for each of the three named competitors" }] });
    expect(res.status).toBe(201);
  });
});
```

In `apps/server/src/test/fixtures.ts`, beside `defaultTeamHires`:
```ts
/**
 * P11c D3: the default team's operational layer. One bounded workstream per owned number, plus one repeating
 * workstream on the first number, which is the weekly reading of it.
 *
 * Every existing caller of `proposeDefaultTeam` goes through this, so the layer is the default rather than
 * something each test spells out.
 */
export function defaultTeamWorkstreams(keyResults: readonly OwnableKeyResult[], hires: readonly OrgProposalHireInput[]): WorkstreamInput[] {
  const lead = hires.find((hire) => hire.lead === true) ?? hires[0];
  const ownerOf = (keyResultId: string): string => hires.find((hire) => hire.ownsKeyResultId === keyResultId)?.name ?? lead?.name ?? "";
  const streams: WorkstreamInput[] = keyResults.map((kr) => ({
    name: `Move ${kr.metric}`,
    kind: "project",
    deliverable: `The week-one work that moves ${kr.metric}`,
    movesKeyResultId: kr.id,
    ownerName: ownerOf(kr.id),
  }));
  const first = keyResults[0];
  if (first) {
    streams.push({ name: `Read ${first.metric}`, kind: "routine", deliverable: `A weekly reading of ${first.metric}`, cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, movesKeyResultId: first.id, ownerName: ownerOf(first.id) });
  }
  return streams;
}
```
Then send it by default from `proposeDefaultTeam` (`apps/server/src/test/fixtures.ts:738`):
```ts
export async function proposeDefaultTeam(ctx: TestContext, token: string, keyResults: readonly OwnableKeyResult[], over: Record<string, unknown> = {}): Promise<Approval> {
  const hires = defaultTeamHires(keyResults);
  const res = await ctx.request("POST", "/api/v1/agents/me/org-proposals", { templateKey: "video_production", hires, workstreams: defaultTeamWorkstreams(keyResults, hires), ...over }, asAgent(token));
  if (res.status !== 201) throw new Error(`proposeDefaultTeam: answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { approval: Approval }).approval;
}
```
P11b Task 7 adds `proposeProjectPlan`; give its plan literal one workstream the same way.

`defaultTeamWorkstreams` must stay under the route's ceiling. The video tree has four numbers, so the ceiling is six
and the fixture builds five: one per number, plus the reading of the first. The first number carries two, which is
the per-number limit. If a future fixture tree grows, this is the function that fails first and this is where to fix
it.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. The subject carries no `workstreams` and nothing is refused.

- [ ] **Step 3: Check the layer, and fill what the server owns**

In `apps/server/src/routes/agent-chief.ts`:

Imports:
```ts
import { WORKSTREAMS_MAX, type Workstream } from "@hindsight-os/shared";
import { listAssumptions } from "../repos/assumptions";
import { describeSchedule, ScheduleError, validateSchedule } from "../services/routine-schedule";
```
Add `evidence` is not needed: the assumptions come from the repo, read against `deps.db`, the way the handler already
reads `listProjects` and `listSubtreeGoals` from repos.

The 400 description on `proposeRoute` becomes:
```ts
    400: errorResponse("A hire owns a key result that is not on the draft goal, or the operational layer is wrong"),
```

After P11b's shape branch and its `fields` array, and before the `if (fields.length > 0)` throw, add the layer's
checks. They push into the **same** `fields` array, so one 400 reports every fault:
```ts
    /*
     * P11c D3: the operational layer. Nothing tied a number to the work that moves it, so a board of four numbers
     * sat over a company with no stated way of reaching any of them. These checks are the tie, held here because
     * every one of them reads the shape or a row.
     */
    const streams = body.workstreams ?? [];
    if (streams.length === 0) fields.push({ path: "workstreams", message: "A plan says how the work gets done; give one piece of work per number, plus the reading of it" });
    /*
     * The ceiling on what one click starts. Every workstream opens a project and a wake, so a four-number tree with
     * two pieces of work each is eight projects and eight runs at once on a live company, with no way back. P10c
     * already found four projects unreadable. One per number plus the reading, with one spare, is six.
     *
     * A project shape has no numbers, so the formula would give it two, and a tactical job of three or four steps
     * is a real plan. It keeps the plain eight.
     */
    const ceiling = shape === "project" ? WORKSTREAMS_MAX : Math.min(WORKSTREAMS_MAX, tree.length + 2);
    if (streams.length > ceiling) fields.push({ path: "workstreams", message: `A plan the Boss approves in one click holds at most ${ceiling} pieces of work; this one has ${streams.length}` });
    const perNumber = new Map<string, number>();
    const hireNames = new Set(body.hires.map((hire) => hire.name));
    // Read once. A workstream may name a guess it tests, and a settled guess needs no test.
    const openGuesses = new Map((await listAssumptions(deps.db, p.companyId)).filter((row) => row.status === "open").map((row) => [row.id, row.statement]));
    const covered = new Set<string>();
    const filled: Workstream[] = [];
    for (const [index, stream] of streams.entries()) {
      const at = (field: string) => `workstreams.${index}.${field}`;
      if (stream.ownerName && !hireNames.has(stream.ownerName)) fields.push({ path: at("ownerName"), message: "No hire on this proposal has that name" });
      if (stream.testsAssumptionId && !openGuesses.has(stream.testsAssumptionId)) fields.push({ path: at("testsAssumptionId"), message: "Not an open guess of this company" });
      let describes: string | null = null;
      if (stream.kind === "routine") {
        if (!stream.cadence) fields.push({ path: at("cadence"), message: "Work that repeats says how often; a routine with no cadence never runs" });
        if (stream.byDate) fields.push({ path: at("byDate"), message: "Work that repeats does not end on a day" });
        if (stream.cadence) {
          try {
            validateSchedule(stream.cadence);
            describes = describeSchedule(stream.cadence);
          } catch (err) {
            // Refused here rather than at approval: a cadence that cannot fire would roll the whole decision back
            // after the Boss has clicked.
            fields.push({ path: at("cadence"), message: err instanceof ScheduleError ? err.message : "This cadence cannot run" });
          }
        }
      } else if (stream.cadence) {
        fields.push({ path: at("cadence"), message: "Bounded work has no cadence; make it repeat or drop the cadence" });
      }
      if (shape === "project") {
        if (stream.movesKeyResultId) fields.push({ path: at("movesKeyResultId"), message: "A project has no key results; nothing here moves a number" });
      } else if (!stream.movesKeyResultId) {
        fields.push({ path: at("movesKeyResultId"), message: "Every piece of work on an initiative's plan moves one number" });
      } else if (!keyResultIds.has(stream.movesKeyResultId)) {
        fields.push({ path: at("movesKeyResultId"), message: "Not a key result of the agreed objective" });
      } else {
        covered.add(stream.movesKeyResultId);
        // Two is the work and the reading of it. A third project on one number is a folder with a metric for a name.
        const already = (perNumber.get(stream.movesKeyResultId) ?? 0) + 1;
        perNumber.set(stream.movesKeyResultId, already);
        if (already === 3) {
          const metric = tree.find((kr) => kr.id === stream.movesKeyResultId)?.metric ?? stream.movesKeyResultId;
          fields.push({ path: at("movesKeyResultId"), message: `${metric} already has two pieces of work; that is the work and the reading of it` });
        }
      }
      filled.push({ ...stream, cadenceDescribes: describes, testsAssumption: stream.testsAssumptionId ? (openGuesses.get(stream.testsAssumptionId) ?? null) : null });
    }
    if (shape !== "project" && streams.length > 0) {
      // Every number a hire answers for has stated work behind it. The battlecard company passed the old gate with
      // "pages per battlecard, at most 1", and that number read green at zero with no battlecard made.
      for (const [index, hire] of body.hires.entries()) {
        if (!hire.ownsKeyResultId || covered.has(hire.ownsKeyResultId)) continue;
        const metric = tree.find((kr) => kr.id === hire.ownsKeyResultId)?.metric ?? hire.ownsKeyResultId;
        fields.push({ path: `hires.${index}.ownsKeyResultId`, message: `No piece of work moves ${metric}; a number with no work behind it is a wish` });
      }
      // Projects move a number and routines keep it moving. A plan with nothing repeating has nobody reading it again.
      if (!streams.some((stream) => stream.kind === "routine")) {
        fields.push({ path: "workstreams", message: "Nothing on this plan repeats; one piece of work has to keep the numbers being read" });
      }
    }
```
`keyResultIds` and `tree` already exist in this handler. P11b makes `tree` an empty array for a project shape, which
is why the coverage block is guarded on the shape.

Then put the filled layer on the subject:
```ts
      // The cadence in words and the guess in words are the server's, like the key results: the plan then says what
      // the rows say, and the page never has to show an identifier.
      workstreams: filled,
      // P11b's `approach` is gone. Delete `approach: body.approach ?? []` from this literal, and delete the
      // project-shape check above that refuses a deliverable on an initiative's `approach`. `deliverable` stays.
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/agent-chief.test.ts src/services/orientation.test.ts src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  3 passed (3)` and a clean typecheck. Every pre-existing test in `agent-chief.test.ts` and
`org-proposals.test.ts` still passes, because `proposeDefaultTeam` now sends a layer that satisfies the rules.

- [ ] **Step 5: Commit**

`/tmp/p11c-t3.txt`:
```
feat(chief): the plan names the work behind every number

A team proposal could name four numbers and no work. The route now refuses
that: every number a hire answers for has at least one piece of work behind
it, and one piece of work on the plan repeats, because a number nobody
reads again is not measured.

The server writes the cadence in words and the tested guess in words, the
way it already writes the key results off the agreed tree. So the page says
what the rows say and shows no identifier. A cadence that can never fire is
refused here. After the Boss has clicked it is too late.
```

---

## Task 6: approving the plan opens the work

**This is the task the plan turns on.** Today `openFirstProject` runs inside the hire loop, behind
`if (!hire.ownsKeyResultId) continue;` (`apps/server/src/services/org-proposals.ts:238`). A hire that owns no number
gets no project, no task and no `assigned` wake, while `onTeamApproved` still flips the home page to the running
view. The plan's layer replaces that: the work comes from what the Boss read. Who owns a number no longer decides it.

**What changes, exactly:**
- `setOwnerWithin` stays inside the hire loop, unchanged. A number still gets its owner.
- `openFirstProject` runs only when the plan carries **no** workstreams. That is every proposal written before this
  layer and nothing else. Two projects per number from one approval is the folder problem P10c R19 was fixing, in
  reverse.
- One workstream opens one project, one first task and one `assigned` wake, whatever its kind and whoever leads it.
  So a hire that owns no number but leads a workstream now starts working.
- P11b Task 7's `planFirstTaskText` and its block are deleted. This replaces them.
- **Two of R19's three guarantees are kept.** `hireProjectBounds` still gives a project that moves a number an end
  (`org-proposals.ts:67`), and the first task still names the metric, the current value, the target and the date the
  way `firstTaskText` does (`:91`). The third, a guaranteed project named after the first reading of each number, is
  gone; the plan says what the reading is instead. That loss is named under "What this plan does not do".

`formatAmount` (`:36`), `formatDueDate` (`:47`), `hireProjectBounds` (`:67`), `OwnedKeyResultRow` (`:16`) and
`NotFoundError` are all already in this file. Import nothing new except `Workstream` as a type.

**The dropped owner.** `chooseHires` lets the Boss approve the plan without a hire. A workstream whose `ownerName`
was dropped has nobody, so it falls to the lead among the approved hires, and the conversation comment says so. Her
charter already tells her to give a hire its work in conversation; a workstream silently handed to somebody else is
worse than one she is told about.

**Files:**
- Modify: `apps/server/src/services/org-proposals.ts`
- Test: `apps/server/src/services/org-proposals.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/src/services/org-proposals.test.ts`:

```ts
/**
 * D3: the Boss approves one page and the work starts. One piece of work on the plan is one project with one task in
 * it, led by the hire the plan named, with the `assigned` wake that makes it run.
 */
describe("approving the operational layer", () => {
  it("opens one project per piece of work, carrying the number it moves and the day the world fixed", async () => {
    const { company, token, keyResults, tree, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, byDate: "2027-04-01" } : stream));
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);

    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(streams.length);
    for (const stream of streams) {
      const project = opened.find((p) => p.name === stream.name);
      expect(project, stream.name).toBeDefined();
      expect(project).toMatchObject({ status: "active", keyResultId: stream.movesKeyResultId ?? null, deliverable: stream.deliverable });
      expect(project!.startDate).toBe(new Date().toISOString().slice(0, 10));
      expect(project!.lead?.kind).toBe("agent");
    }
    // The day the world fixed wins over the default.
    expect(opened.find((p) => p.name === streams[0]!.name)!.targetDate).toBe("2027-04-01");
    // P10c R17, R18: work that moves a number still ends, four weeks out or on the number's own date when sooner.
    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + 28);
    for (const project of opened.filter((p) => p.keyResultId !== null && p.name !== streams[0]!.name)) {
      expect(project.targetDate, project.name).not.toBeNull();
      expect(project.targetDate! <= horizon.toISOString().slice(0, 10)).toBe(true);
    }
    // The number's own objective, so the objective page shows the work under it.
    const krs = await keyResultsOf(company.id, tree);
    for (const project of opened.filter((p) => p.keyResultId !== null)) {
      expect(project.goalId).toBe(krs.find((kr) => kr.id === project.keyResultId)!.goalId);
    }
  });

  it("opens one first task per piece of work, assigned to the hire the plan named, with its wake", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

    const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
    const projects = await projectsOf(company.id);
    for (const stream of streams) {
      const project = projects.find((p) => p.name === stream.name)!;
      const tasks = await tasksIn(company.id, project.id);
      expect(tasks, stream.name).toHaveLength(1);
      const owner = team.find((agent) => agent.name === stream.ownerName)!;
      expect(tasks[0]).toMatchObject({ assignee: { kind: "agent", id: owner.id } });
      expect(tasks[0]!.description).toContain(stream.deliverable);
      // P10c R19: the figures the hire has to move, in the task, because it has not read the board.
      const kr = keyResults.find((item) => item.id === stream.movesKeyResultId)!;
      expect(tasks[0]!.description, stream.name).toContain(kr.metric);
      expect(tasks[0]!.description, stream.name).toContain(String(kr.target));
    }
    // Every hire the plan gave work to is woken. The wake is what starts the run.
    for (const name of new Set(streams.map((stream) => stream.ownerName))) {
      const owner = team.find((agent) => agent.name === name)!;
      expect(await assignedWakes(company.id, owner.id), name).not.toHaveLength(0);
    }
  });

  it("opens no first-reading project when the plan says what the work is", async () => {
    const { company, token, keyResults, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    // P10c R19's project is named after the metric. Every project here is named after a piece of work on the plan.
    expect(opened.some((p) => keyResults.some((kr) => kr.metric === p.name))).toBe(false);
    expect(opened.some((p) => p.deliverable.startsWith("The first reading of"))).toBe(false);
  });

  it("leaves a proposal written before this layer opening exactly what it used to", async () => {
    const { company, token, keyResults, tree, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    // `workstreams: undefined` is what an approval raised before P11c carries.
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { workstreams: undefined });
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
    const krs = await keyResultsOf(company.id, tree);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(krs.length);
    expect(opened.every((p) => p.keyResultId !== null)).toBe(true);
  });

  it("hands a dropped owner's work to the lead, and tells the Chief on her conversation", async () => {
    const { company, token, keyResults, conversationTaskId } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    const dropped = hires.find((hire) => hire.lead !== true)!.name;
    const kept = hires.filter((hire) => hire.name !== dropped).map((hire) => hire.name);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "", kept)).status).toBe(200);

    const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(team.some((agent) => agent.name === dropped)).toBe(false);
    const orphaned = streams.filter((stream) => stream.ownerName === dropped);
    expect(orphaned.length).toBeGreaterThan(0);
    const projects = await projectsOf(company.id);
    for (const stream of orphaned) {
      const project = projects.find((p) => p.name === stream.name)!;
      expect(project.lead?.kind).toBe("agent");
      expect(team.some((agent) => agent.id === project.lead!.id)).toBe(true);
    }
    const said = (await comments(company.id, conversationTaskId)).map((comment) => comment.body);
    expect(said.some((body) => body.includes(dropped) && /now lead/i.test(body))).toBe(true);
  });
});
```

Delete the two P11b Task 7 tests about `planFirstTaskText` and the project-shape first task, and replace them with
one project-shape test in this same describe:

```ts
/** D2 and D3: a project's plan opens the same way, with no number on any of it. */
it("opens a project shape's work with no key result and no goal on any project", async () => {
  const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
  const approval = await proposeProjectPlan(ctx, token);
  expect((await decide(company.id, approval.id, "approve", "")).status).toBe(200);
  const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
  const projects = await projectsOf(company.id);
  for (const stream of subject.workstreams ?? []) {
    const project = projects.find((p) => p.name === stream.name)!;
    expect(project).toMatchObject({ keyResultId: null, goalId: null, status: "active", deliverable: stream.deliverable });
    expect(await tasksIn(company.id, project.id)).toHaveLength(1);
  }
  expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "running" });
});
```

`decide`, `agentsOf`, `projectsOf`, `tasksIn`, `assignedWakes`, `keyResultsOf` and `comments` are this file's own
helpers, at lines 16 to 30. Use them. Do not add a helper that duplicates one that is already there.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. The new tests find the metric-named projects and no workstream projects.

- [ ] **Step 3: Open one project and one task per piece of work**

In `apps/server/src/services/org-proposals.ts`:

Delete `planFirstTaskText` and the `if (subject.shape === "project" && subject.deliverable)` block P11b Task 7 added.
Then add, beside `firstTaskText`:
```ts
/**
 * P11c D3: the first task of one piece of work on the plan.
 *
 * It repeats what the Boss read, because the hire reading this task has not read the plan. A repeating workstream
 * gets one too: its routine does not fire until the cadence comes round, and a hire with nothing until next Monday
 * is the idle team P10b D11 was written to fix.
 */
export function workstreamTaskText(
  stream: Pick<Workstream, "name" | "kind" | "deliverable" | "cadenceDescribes" | "byDate" | "testsAssumption">,
  keyResult: OwnedKeyResultRow | null,
): { title: string; description: string } {
  /*
   * P10c R19: the figures go in front of the hire.
   *
   * `firstTaskText` wrote "Move {metric} from {from} to {to} by {date}", and the failure the spec cites is a number
   * reading green at zero. The hire that is given the work has to read where the number stands and where it has to
   * get to, because it has not read the board.
   */
  const number = keyResult ? ` It moves ${keyResult.metric} from ${formatAmount(keyResult.current, keyResult.unit)} to ${formatAmount(keyResult.target, keyResult.unit)} by ${formatDueDate(keyResult.dueDate)}.` : "";
  const when = stream.byDate ? ` The date is fixed outside this company: ${formatDueDate(stream.byDate)}.` : "";
  const repeats = stream.kind === "routine" && stream.cadenceDescribes ? ` This work repeats: ${stream.cadenceDescribes}. The routine opens its own task each time. Get the first one ready.` : "";
  const tests = stream.testsAssumption ? ` We are still guessing this: ${stream.testsAssumption}. What you find settles it.` : "";
  return {
    title: stream.kind === "routine" ? `Set up: ${stream.name}` : `Deliver: ${stream.deliverable}`,
    description: `The Boss approved this plan. ${stream.name} hands over: ${stream.deliverable}.${number}${when}${repeats}${tests} Hand it over on this project, then tell the Chief it is ready.`,
  };
}

/** What the Chief is told when the Boss dropped the hire a piece of work was given to. */
export function reassignedComment(moves: readonly { name: string; to: string }[]): string {
  return `${moves.map((move) => `${move.name}`).join(", ")}: the hire named for ${moves.length === 1 ? "it" : "them"} is not on the team, so ${moves[0]!.to} now leads ${moves.length === 1 ? "it" : "them"}.`;
}
```

In `hireTeam`, before the hire loop:
```ts
    /*
     * P11c D3: the plan says what the work is, so the work comes from the plan rather than from who owns a number.
     *
     * The old path opened a project only for a hire that owned a key result, which left a hire that owned none with
     * no project, no task and no wake while the home page moved to the running view. It also opened nothing at all
     * for a project-shaped plan, because no hire there owns a number.
     *
     * A plan with no layer is one raised before this existed. Those keep the old path exactly.
     */
    const plan = subject.workstreams ?? [];
```
P11b Task 7 already declares `const hiredByName = new Map<string, string>();` here. Leave it where it is.
P11b Task 7 already declares `hiredByName` and already fills it inside the loop with
`hiredByName.set(hire.name, agent.id);`. Do not add either a second time. Delete only P11b's
`if (subject.shape === "project" && subject.deliverable)` block and its `planFirstTaskText` helper.

Guard the old path:
```ts
      if (!hire.ownsKeyResultId) continue;
      await deps.keyResults.setOwnerWithin(tx, companyId, hire.ownsKeyResultId, { kind: "agent", id: agent.id });
      // The number still gets its owner either way. Only the project is the plan's job now.
      if (plan.length > 0) continue;
      const keyResult = await deps.findKeyResult(tx, companyId, hire.ownsKeyResultId);
      if (!keyResult) throw new NotFoundError("Key result not found", { companyId, keyResultId: hire.ownsKeyResultId });
      await openFirstProject(tx, companyId, company.taskKey, takenProjectKeys, agent.id, keyResult, by);
```
After the loop and before the partial-approval comment:
```ts
    const leadId = hiredByName.get((chosen.find((hire) => hire.lead) ?? chosen[0])?.name ?? "") ?? hired[0];
    const reassigned: { name: string; to: string }[] = [];
    const startDate = new Date().toISOString().slice(0, 10);
    for (const stream of plan) {
      const named = stream.ownerName ? hiredByName.get(stream.ownerName) : undefined;
      if (stream.ownerName && !named && leadId) reassigned.push({ name: stream.name, to: chosen.find((hire) => hire.lead)?.name ?? chosen[0]?.name ?? "the lead" });
      const ownerId = named ?? leadId;
      // Nobody at all means the Boss approved nothing, which `chooseHires` already refuses. Belt and braces.
      if (!ownerId) continue;
      const owner: Actor = { kind: "agent", id: ownerId };
      const keyResult = stream.movesKeyResultId ? await deps.findKeyResult(tx, companyId, stream.movesKeyResultId) : null;
      // A number deleted between the proposal and the approval. Without this the insert takes a dangling uuid and
      // the whole decision dies on a foreign key, with a Postgres message rather than one the operator can act on.
      if (stream.movesKeyResultId && !keyResult) throw new NotFoundError("Key result not found", { companyId, keyResultId: stream.movesKeyResultId });
      // The key comes from the workstream's own name, which is a short phrase the Chief wrote. `objectiveWords`
      // once produced `IWCBCA` from a sentence, which is why the objective is not used here.
      const key = deriveProjectKey(stream.name, takenProjectKeys, company.taskKey);
      takenProjectKeys.add(key);
      /*
       * P10c R17, R18: a project that moves a number ends when the plan says, or four weeks out, or on the
       * number's own date when that is sooner. A project with no end is a folder: nothing is late and nothing is
       * finished. `byDate` wins because it is a day the world fixed and `hireProjectBounds` is a default.
       *
       * Work against no number gets `byDate` or nothing. D5 makes `asap` what a null date says out loud, and
       * nothing reads it until P11e lands.
       */
      const bounds = keyResult ? hireProjectBounds(new Date(), keyResult.dueDate) : null;
      const project = await deps.projects.createWithin(tx, companyId, {
        key,
        name: stream.name,
        summary: "",
        status: "active",
        goalId: keyResult?.goalId ?? null,
        // This is the tie: the number the Boss read is on the project that moves it.
        keyResultId: stream.movesKeyResultId,
        lead: owner,
        startDate: bounds?.startDate ?? startDate,
        targetDate: stream.byDate ?? bounds?.targetDate ?? null,
        parentProjectId: null,
        deliverable: stream.deliverable,
        deliverableArtifactId: null,
      });
      const text = workstreamTaskText(stream, keyResult);
      // Not silent: the `assigned` wake is what starts the owner's first run.
      await deps.tasks.createWithin(tx, companyId, { title: text.title, description: text.description, status: "todo", priority: 0, assignee: owner, projectId: project.id, parentTaskId: null, goalId: keyResult?.goalId ?? null, dueDate: null }, by);
    }
    const conversation = conversationTaskId(approval);
    if (reassigned.length > 0 && conversation) {
      await deps.tasks.addCommentInTx(tx, companyId, conversation, { body: reassignedComment(reassigned) }, by);
    }
```
The existing `const conversation = conversationTaskId(approval);` below this is now a duplicate. Keep one
declaration, above both comments.

Import `Workstream` as a type from `@hindsight-os/shared`.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/agent-chief.test.ts src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  3 passed (3)` and a clean typecheck. Read the test counts: `org-proposals.test.ts` must report
more tests than before, and none skipped.

- [ ] **Step 5: Commit**

`/tmp/p11c-t4.txt`:
```
feat(org-proposals): approving the plan opens the work it describes

A project and a first task were opened only for a hire that owned a key
result. A hire that owned none got no project, no task and no wake, and the
home page still moved to the running view. A project-shaped plan opened
nothing at all, because no hire there owns a number.

One piece of work on the plan is now one project, carrying the number it
moves and the deliverable the Boss read, led by the hire the plan named,
with one task and its wake. Only a day the world fixed becomes a target
date. A dropped owner's work goes to the lead and the Chief is told.
```

---

## Task 7: a repeating piece of work gets its routine

A `routine` workstream has a project and a task now, and nothing that repeats. The routine is what makes it repeat,
and the approval is the only place one can be created: there are no routine tools in the agent MCP catalog.

**Files:**
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/services/org-proposals.ts`
- Test: `apps/server/src/services/org-proposals.test.ts`

- [ ] **Step 1: Write the failing test**

Append to the `describe("approving the operational layer")` block:

```ts
/**
 * D5 and D3: a repeating piece of work gets its routine, on its own project, with the cadence the Boss read. The
 * link from a routine to a project has existed since P6b W10 and nothing ever created one from a plan.
 */
it("creates one routine per repeating piece of work, on that work's project, with its cadence", async () => {
  const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
  const hires = defaultTeamHires(keyResults);
  const streams = defaultTeamWorkstreams(keyResults, hires);
  const repeating = streams.filter((stream) => stream.kind === "routine");
  expect(repeating.length).toBeGreaterThan(0);
  const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
  expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

  const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
  const projects = await projectsOf(company.id);
  const routines = await ctx.services.routines.list(company.id);
  // One per repeating workstream, and none for the bounded ones.
  const fromPlan = routines.filter((routine) => streams.some((stream) => stream.name === routine.name));
  expect(fromPlan).toHaveLength(repeating.length);
  for (const stream of repeating) {
    const routine = fromPlan.find((r) => r.name === stream.name)!;
    const project = projects.find((p) => p.name === stream.name)!;
    expect(routine).toMatchObject({ projectId: project.id, enabled: true, skipWhenOpen: true, revisionCount: 1 });
    expect(routine.agentId).toBe(team.find((agent) => agent.name === stream.ownerName)!.id);
    expect(routine.triggers).toHaveLength(1);
    expect(routine.triggers[0]).toMatchObject({ kind: "schedule", enabled: true });
    // Task 2 made both sentences come out of the same function, so they are equal rather than merely similar.
    expect(routine.triggers[0]!.describes).toBe(stream.cadenceDescribes);
    expect(routine.nextDueAt).not.toBeNull();
    expect(routine.instructions).toContain(stream.deliverable);
  }
});

/**
 * A plan with nothing repeating is refused for an initiative, so the bounded case is a project shape. Its one
 * piece of work hands its deliverable over once, and nothing repeats it.
 */
it("creates no routine for a bounded piece of work", async () => {
  const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
  const approval = await proposeProjectPlan(ctx, token);
  const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
  expect((subject.workstreams ?? []).every((stream) => stream.kind === "project")).toBe(true);
  expect((await decide(company.id, approval.id, "approve", "")).status).toBe(200);
  // Asserted by name rather than by count: `onboarding.ts:104` gives every company a weekly refresh routine.
  const fromPlan = (await ctx.services.routines.list(company.id)).filter((routine) => (subject.workstreams ?? []).some((stream) => stream.name === routine.name));
  expect(fromPlan).toHaveLength(0);
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. `fromPlan` is empty.

- [ ] **Step 3: Hand the routine service to the approval, then use it**

In `apps/server/src/app.ts`, move the `createRoutineService` construction from line 560 to immediately after
`tasksRef.current = tasks;`, keeping its whole comment block with it. Then add it to the org-proposal service:
```ts
  const orgProposals = createOrgProposalService({ db: deps.db, log: deps.log, agents, keyResults, orientation, tasks, projects, routines, findKeyResult });
```
Check the move first:
```bash
sed -n '375,560p' apps/server/src/app.ts | grep -n "routines"
```
Expected: only the construction line. Anything else reads `routines` before it exists and the move is unsafe.

In `apps/server/src/services/org-proposals.ts`, the deps gain one seam:
```ts
  /**
   * P11c D3: a repeating piece of work on the plan gets its routine here, in the decision's own transaction. The
   * service's own `create` opens a transaction and reads the company and the new row outside it, so this is the
   * transactional one. There are no routine tools in the agent catalog, so this is the only way a plan's routine
   * can exist.
   */
  routines: Pick<RoutineService, "createWithin">;
```
Inside the workstream loop, after the first task:
```ts
      if (stream.kind !== "routine" || !stream.cadence) continue;
      /*
       * D5: the routine is what makes the work repeat, and it sits on this workstream's own project so the project
       * page can show it. The cadence is the one the Boss read on the plan, and the trigger's own sentence comes
       * from the same function that wrote `cadenceDescribes`, so the two always agree.
       */
      await deps.routines.createWithin(
        tx,
        companyId,
        {
          name: stream.name,
          description: `From the plan the Boss approved. It hands over: ${stream.deliverable}`,
          instructions: `${stream.name} hands over: ${stream.deliverable}. Do it for this run, put it on this project, and report what it reads.`,
          taskTitle: `${stream.name}: {date}`,
          agentId: ownerId,
          projectId: project.id,
          goalId: keyResult?.goalId ?? null,
          priority: 0,
          enabled: true,
          skipWhenOpen: true,
          trigger: { kind: "schedule", schedule: stream.cadence, enabled: true },
        },
        by,
      );
```
`RoutineCreate` declares every field with a `.default()`, so the inferred output type requires all of them. Name all
eleven, as above, or the typecheck fails.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/routes/routines.test.ts src/services/onboarding.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  3 passed (3)` and a clean typecheck. If `app.ts` fails to compile, the move went below a line
that reads `routines`.

- [ ] **Step 5: Commit**

`/tmp/p11c-t5.txt`:
```
feat(org-proposals): a repeating piece of work gets its routine

Projects are bounded and Routines repeat, and nothing ever created a
routine from a plan. An agent cannot create one either: there are no
routine tools in the catalog.

Approving a plan now creates one routine per repeating piece of work, on
that work's own project, with the cadence the Boss read and the hire the
plan named. The trigger's sentence comes from the same function that wrote
the cadence onto the plan, so the page and the schedule agree.
```

---

## Task 8: a piece of work that is a test settles the guess under it

The Boss asked for a plan that says how we are going to deliver, "or at least how we think we are". A workstream that
names an open guess is that sentence in the model. `assumptions.test_task_id` exists and is described as "The work
that settles it; null when nobody has been given the question yet". Nothing has ever written it from a plan.

**Files:**
- Modify: `apps/server/src/repos/assumptions.ts`
- Modify: `apps/server/src/services/org-proposals.ts`
- Test: `apps/server/src/services/org-proposals.test.ts`

- [ ] **Step 1: Write the failing test**

Append to the `describe("approving the operational layer")` block:

```ts
/**
 * D3: the Boss said this sometimes needs experimentation. A piece of work that names an open guess is that, and
 * approving the plan points the guess at the task that will settle it.
 */
it("points the guess at the first task of the work that tests it", async () => {
  const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
  const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Weekly posting is what returns a viewer." }, { actor: { kind: "agent", id: chief.id } });
  expect(guess.testTaskId).toBeNull();
  const hires = defaultTeamHires(keyResults);
  const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream));
  const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
  expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

  const project = (await projectsOf(company.id)).find((p) => p.name === streams[0]!.name)!;
  const tasks = await tasksIn(company.id, project.id);
  expect(tasks).toHaveLength(1);
  const after = (await ctx.services.evidence.listAssumptions(company.id)).find((row) => row.id === guess.id)!;
  expect(after.testTaskId).toBe(tasks[0]!.id);
  expect(after.status).toBe("open");
  // The hire reads the guess in the task, because it has not read the plan.
  expect(tasks[0]!.description).toContain("Weekly posting is what returns a viewer.");
});

it("leaves every other guess alone", async () => {
  const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
  const untouched = await ctx.services.evidence.recordAssumption(company.id, { statement: "Nobody tests this one." }, { actor: { kind: "agent", id: chief.id } });
  const proposal = await proposeDefaultTeam(ctx, token, keyResults);
  expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
  expect((await ctx.services.evidence.listAssumptions(company.id)).find((row) => row.id === untouched.id)!.testTaskId).toBeNull();
});
```

Read the evidence service's own method names at `apps/server/src/services/evidence.ts` before you write this. If
`recordAssumption` and `listAssumptions` are named differently there, use the real names.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  1 failed (1)`. `testTaskId` is still null.

- [ ] **Step 3: One repo helper, one call**

In `apps/server/src/repos/assumptions.ts`, beside `resolveOpenAssumption`:
```ts
/**
 * P11c D3: give an open guess the work that settles it.
 *
 * Only an open one. A settled guess needs no test, and the route already refuses one on a plan; this predicate is
 * the race guard for a guess settled between the proposal and the approval.
 */
export async function setAssumptionTestTask(db: Executor, companyId: string, id: string, taskId: string): Promise<AssumptionRow | null> {
  const [row] = await db
    .update(assumptions)
    .set({ testTaskId: taskId })
    .where(and(eq(assumptions.companyId, companyId), eq(assumptions.id, id), eq(assumptions.status, "open")))
    .returning();
  return row ?? null;
}
```

In `apps/server/src/services/org-proposals.ts`, import it beside the other repo imports and call it after the task:
```ts
      const task = await deps.tasks.createWithin(tx, companyId, { title: text.title, description: text.description, status: "todo", priority: 0, assignee: owner, projectId: project.id, parentTaskId: null, goalId: keyResult?.goalId ?? null, dueDate: null }, by);
      /*
       * D3: the guess now has the work that settles it. The row has carried a `test_task_id` since P10b and nothing
       * ever wrote it, so every guess on every board read "nobody has been given this question".
       *
       * A guess settled between the proposal and the approval writes nothing and is not an error: the plan is
       * still the plan, and the work still runs.
       */
      if (stream.testsAssumptionId) await setAssumptionTestTask(tx, companyId, stream.testsAssumptionId, task.id);
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/org-proposals.test.ts src/services/orientation.test.ts --maxWorkers=2 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
```
Expected: `Test Files  2 passed (2)` and a clean typecheck.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/repos/assumptions.ts apps/server/src/services/org-proposals.ts apps/server/src/services/org-proposals.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(org-proposals): a plan's test gives its guess the work that settles it"
```

---

## Task 9: the tool says what a piece of work is

The model cannot send what the tool does not describe. `propose_team` is one `define` line in
`packages/agent-mcp/src/catalog.ts`.

**Files:**
- Modify: `packages/agent-mcp/src/catalog.ts`
- Test: `packages/agent-mcp/src/catalog.test.ts`

- [ ] **Step 1: Write the failing test**

In `packages/agent-mcp/src/catalog.test.ts`, append:

```ts
/**
 * P11c D3: the plan answers how. A model that is not told the field exists sends four questions and never the
 * fifth, and the server then refuses every proposal it writes.
 */
it("asks propose_team for the operational layer, and says what each kind of work is", () => {
  const tool = CATALOG.find((entry) => entry.name === "propose_team")!;
  expect(Object.keys(tool.input).sort()).toContain("workstreams");
  expect(tool.description).toContain("workstreams");
  expect(tool.description).toContain("project");
  expect(tool.description).toContain("routine");
  expect(tool.description).toMatch(/cadence/i);
  expect(tool.description).toMatch(/moves/i);
  const parsed = z.object(tool.input).safeParse({
    hires: [
      { name: "Lead", title: "Lead", mission: "Leads it.", lead: true },
      { name: "Analyst", title: "Analyst", mission: "Reads it." },
    ],
    workstreams: [
      { name: "Move returning viewers", kind: "project", deliverable: "The week-one work that moves returning viewers", movesKeyResultId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40", ownerName: "Lead" },
      { name: "Read returning viewers", kind: "routine", deliverable: "A weekly reading of returning viewers", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, movesKeyResultId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40" },
    ],
  });
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
});
```

Read the top of the file for how it imports `CATALOG` and `z`, and reuse that.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  1 failed (1)`.

- [ ] **Step 3: Add the field and the sentences**

In `packages/agent-mcp/src/catalog.ts`, above the `propose_team` line:
```ts
/**
 * P11c D3: one piece of work on the plan, as the model sends it. The cadence is the same shape a routine trigger
 * takes, so a cron expression that cannot fire is refused by the route with the reason in the field.
 */
const PlanWorkstream = z.object({
  name: z.string().min(1).max(80),
  kind: z.enum(["project", "routine"]),
  deliverable: z.string().min(1).max(200),
  cadence: z.union([z.object({ kind: z.literal("interval"), everyMinutes: z.number().int().min(1).max(525_600) }), z.object({ kind: z.literal("cron"), expression: z.string().min(1).max(100), timeZone: z.string().min(1).max(64) })]).nullable().optional(),
  movesKeyResultId: Id.nullable().optional(),
  ownerName: z.string().min(1).max(120).nullable().optional(),
  byDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A calendar date, YYYY-MM-DD").nullable().optional(),
  testsAssumptionId: Id.nullable().optional(),
});
```
Add `workstreams: z.array(PlanWorkstream).min(1).max(8)` to `propose_team`'s input. **Delete `approach` from the
input and from the description**: P11b Task 6 adds both, and every workstream names the thing it hands over.

Then append to the description. Each sentence stays under twenty words:

"Give `workstreams`: one to eight pieces of work saying how this gets delivered. Each has a `name`, a `deliverable`
naming the thing it hands over, and a `kind`. `project` is bounded work. It hands its deliverable over once.
`routine` is work that repeats. It needs a `cadence`: either `{kind:'interval',everyMinutes}` or
`{kind:'cron',expression,timeZone}` with five standard cron fields. For an initiative, every piece of work names in
`movesKeyResultId` the one number it moves. Give one piece of work per number, plus the reading of it. Never more
than two against one number. At least one piece of work repeats, because a number nobody reads again is not
measured. For a project, no piece of work names a number, and nothing has to repeat. Name the hire that leads each
one in `ownerName`, from this same proposal. Give `byDate` only when something outside this company fixes the day.
When a piece of work tests a guess you recorded, give `testsAssumptionId`. The guess then gets that work as the
thing that settles it. Approving the plan opens one project and one first task for each piece of work. Each
repeating one also gets its routine."

- [ ] **Step 4: Run it and watch it pass**

```bash
cd packages/agent-mcp && npx vitest run --maxWorkers=2 2>&1 | tail -20
cd "$(git rev-parse --show-toplevel)" && npx tsc -p packages/agent-mcp/tsconfig.json --noEmit
```
Expected: every `agent-mcp` file green and a silent typecheck. `catalog.test.ts` also asserts the exact tool order;
no tool was added here, so that assertion must still pass untouched.

- [ ] **Step 5: Commit**

---

## Task 10: her brief and her charter teach her to write it

Without this the field exists and no model ever fills it, so every proposal she writes is refused by Task 5.

**Files:**
- Modify: `apps/server/src/onboarding/orientation-brief.ts`
- Modify: `apps/server/src/onboarding/assets/chief-charter.md`
- Test: `apps/server/src/onboarding/orientation-brief.test.ts`, `apps/server/src/onboarding/assets.test.ts`

- [ ] **Step 1: Write the failing test**

In `apps/server/src/onboarding/orientation-brief.test.ts`:

```ts
/**
 * D3: the plan answers how. She is told at the two stages where she writes it, because a field nobody is told
 * about is a field nobody fills, and the route refuses the proposal without it.
 */
it("teaches her the operational layer where she proposes the team", () => {
  for (const stage of ["team_pending", "research"] as const) {
    const brief = orientationBrief(at(stage, stage === "research" ? { shape: "project" } : {}));
    expect(brief, stage).toMatch(/workstreams/);
    expect(brief, stage).toMatch(/hands over/);
  }
});

it("tells her which kind of work is which, and what each number needs", () => {
  const brief = orientationBrief(at("team_pending"));
  expect(brief).toMatch(/bounded/);
  expect(brief).toMatch(/repeats/);
  expect(brief).toMatch(/one number/);
  expect(brief).toMatch(/at least one piece of work/);
  // D5's rule out loud: a date only when the world fixed it.
  expect(brief).toMatch(/outside this company fixes the day/);
});

it("tells her a piece of work can be a test of a guess she recorded", () => {
  expect(orientationBrief(at("team_pending"))).toMatch(/testsAssumptionId/);
});

/** D2 and D3: a project's plan carries the same layer, and nothing on it has to repeat. */
it("tells her a project's plan names no number and need not repeat", () => {
  const brief = orientationBrief(at("research", { shape: "project" }));
  expect(brief).toMatch(/workstreams/);
  expect(brief).toMatch(/No piece of work on a project names a number/);
  expect(brief).not.toMatch(/approach/);
});
```

In `apps/server/src/onboarding/assets.test.ts`:

```ts
/** D3: the charter is what she reads on every run, so the layer belongs there too. */
it("names the operational layer and the two kinds of work", () => {
  const charter = renderChiefCharter({ companyName: "Acme" });
  expect(charter).toContain("## How the work gets done");
  expect(charter).toContain("bounded");
  expect(charter).toContain("repeats");
  expect(charter).toContain("Every number has at least one piece of work behind it.");
  expect(charter).toContain("One piece of work on the plan is one project.");
  expect(charter).toContain("Never more than two against one number.");
  // The number-with-no-work failure, named once so she knows what the rule is for.
  expect(charter).toContain("A number with no work behind it is a wish.");
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/onboarding/orientation-brief.test.ts src/onboarding/assets.test.ts --maxWorkers=2 2>&1 | tail -30
```
Expected: `Test Files  2 failed (2)`.

- [ ] **Step 3: Write the paragraphs and the section**

In `apps/server/src/onboarding/orientation-brief.ts`, add to the `team_pending` paragraph, after the
`propose_team` sentence:
```ts
        "The plan also says how the work gets done. Give `workstreams`. Each piece of work has a name and a `deliverable` naming the thing it hands over.",
        "A piece of work is `project` when it is bounded. It hands its deliverable over once and is then finished.",
        "A piece of work is `routine` when it repeats. It then needs a `cadence`: every so many minutes, or a cron expression in a named timezone. The interval form is the easier of the two.",
        "Every piece of work names in `movesKeyResultId` the one number it moves. A number with no work behind it is a wish.",
        "Give one piece of work per number, plus the reading of it. That is the ceiling. Never more than two against one number, and never more than two more than the tree has numbers.",
        "At least one piece of work repeats, because a number nobody reads again is not measured. The weekly reading of a number is that piece of work.",
        "Name the hire that leads each piece of work in `ownerName`. Give `byDate` only when something outside this company fixes the day.",
        "When a piece of work is a test of a guess you recorded, give its id in `testsAssumptionId`. The Boss then reads that you are still guessing, and the guess gets the work that settles it.",
        "The Boss approves this once. Approval opens one project and one first task for each piece of work. Each repeating one also gets its routine.",
```

In the `research` paragraph's project branch (P11b Task 8 writes that branch), append:
```ts
        "The plan also says how. Give `workstreams`: one to eight pieces of work, each with a name and the thing it hands over.",
        "No piece of work on a project names a number, because a project has none. Nothing has to repeat either: three cards written once is a whole plan.",
```

In `apps/server/src/onboarding/assets/chief-charter.md`, add a section immediately after `## Two shapes` (which P11b
Task 9 adds):

```markdown
## How the work gets done

The plan says how. It carries one to eight pieces of work, and each one names the thing it hands over.

- A piece of work is **bounded** when it hands its deliverable over once and is then finished.
- A piece of work **repeats** when it hands the same thing over on a cadence. A reading of a number repeats.

Every number has at least one piece of work behind it. A number with no work behind it is a wish.

Give one piece of work per number, plus the reading of it. Never more than two against one number. At least one
piece of work on an initiative's plan repeats, because a number nobody reads again is not measured.

One piece of work on the plan is one project. The Boss approves the plan, and each piece of work opens. It carries
its deliverable, the hire you named leads it, and it holds one task. A repeating piece of work also gets a routine
on that project, on the cadence he read.

Give a piece of work a date only when something outside this company fixes the day.

When a piece of work is a test of a guess you recorded, name the guess. The Boss asked how we are going to deliver,
or at least how we think we are. A named guess with work against it is the honest answer.
```

In the desk table, change the `propose_team` row:
```markdown
| `propose_team` | The team, and the one page the Boss reads before anybody is hired. One owner for each number, the pieces of work behind each number, and `notDoing`. |
```
Add to the rules under the table:
```markdown
- The plan is the one page the Boss reads, and it answers five questions: what we are trying to do, how we will
  know, how we will deliver it, who will do it, and what we are not doing. `workstreams` is the third.
- Never write a second plan document. There is one plan and one approval moment, and `propose_team` is both.
```
P11b Task 9's charter adds nothing about `approach`, so there is nothing to delete there. If it does by the time
you read it, delete that line too.

Rewrite `## Supervising the team`'s first paragraph:
```markdown
The Boss approves the team. Every piece of work on the plan then starts at once, as its own project with a first
task for the hire you named. A repeating piece of work runs on its cadence from then on.
```

Check the whole charter for em dashes before you commit: an existing test asserts it has none.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/onboarding/orientation-brief.test.ts src/onboarding/assets.test.ts src/services/onboarding.test.ts --maxWorkers=2 2>&1 | tail -20
```
Expected: `Test Files  3 passed (3)`, and the charter's "uses none of the memory engine's vocabulary" and "no em
dash" tests still green.

- [ ] **Step 5: Commit**

`/tmp/p11c-t8.txt`:
```
feat(onboarding): the Chief is told to say how the work gets done

Her brief and her charter described a plan that answered four questions.
The fifth is how, and a field nobody is told about is a field nobody fills.

She now reads what a bounded piece of work is, what a repeating one is, that
every number needs work behind it, and that one piece of work has to repeat.
She reads that a date comes only from outside this company, and that a piece
of work can be a test of a guess she recorded.
```

---

## Task 11: the plan on the desk says how we will deliver it

`apps/web/src/components/chief/team-board.tsx` reads `subject.hires` (`:46`) and `subject.budgetCents` (`:94`) off
the plan, and takes the owned metrics from a `keyResults` prop (`:17`, `:34`, `:83`) that `StepBoard` fills from the
live tree. So it says who, and the number each hire owns, and nothing about how. It is the card the Boss approves
from on the home page.

P11b Task 11 adds the deliverable and the approach to it. This task adds the layer and takes the approach out.

**Files:**
- Modify: `apps/web/src/components/chief/team-board.tsx`
- Modify: `apps/web/src/messages/en.json`
- Modify: `apps/web/src/test/fixtures.ts`
- Test: `apps/web/src/components/chief/team-board.test.tsx`

- [ ] **Step 1: Write the failing test**

In `apps/web/src/components/chief/team-board.test.tsx`:

```ts
/**
 * D3: the card the Boss approves from says how the work gets done. It used to say who, and nothing else, so a
 * board of four numbers sat over a plan with no stated way of reaching any of them.
 */
it("lists the pieces of work with the number each one moves", () => {
  mockFetch(routes());
  renderBoard();
  const plan = screen.getByTestId("team-plan");
  expect(plan).toHaveTextContent("How we will deliver it");
  const rows = within(plan).getAllByTestId("team-stream");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("Move returning viewers");
  expect(rows[0]).toHaveTextContent("Hands over The week-one work that moves returning viewers");
  expect(rows[0]).toHaveTextContent("Moves Returning viewers per video");
  expect(rows[0]).toHaveTextContent("Led by Mara Quinn");
  expect(rows[0]).toHaveTextContent("As soon as we can");
  // The repeating one says how often, in the words the server wrote.
  expect(rows[1]).toHaveTextContent("Read returning viewers");
  expect(rows[1]).toHaveTextContent("Repeats: Every Monday at 09:00");
  // No identifier reaches the page.
  expect(within(plan).queryByText(/019a0f6e/)).toBeNull();
});

it("says the day the world fixed, and marks a piece of work that is a test", () => {
  mockFetch(routes());
  renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: [{ ...planStream(), byDate: "2027-04-01", testsAssumption: "Weekly posting is what returns a viewer." }] } }));
  const row = within(screen.getByTestId("team-plan")).getByTestId("team-stream");
  expect(row).toHaveTextContent("By Apr 1, 2027");
  expect(row).toHaveTextContent("A test");
  expect(row).toHaveTextContent("Weekly posting is what returns a viewer.");
});

it("falls back when the live tree no longer carries the number, and when a cadence has no words", () => {
  mockFetch(routes());
  renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: [{ ...planStream(), movesKeyResultId: ids.keyResult3, kind: "routine", cadence: { kind: "interval", everyMinutes: 10080 }, cadenceDescribes: null }] } }));
  const row = within(screen.getByTestId("team-plan")).getByTestId("team-stream");
  expect(row).toHaveTextContent("Moves one of the numbers");
  expect(row).toHaveTextContent("Repeats on a set cadence");
  expect(row).not.toHaveTextContent("undefined");
  expect(row).not.toHaveTextContent("null");
});

it("leaves the section out of a plan written before the layer existed", () => {
  mockFetch(routes());
  renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: undefined } }));
  expect(screen.queryByTestId("team-plan")).toBeNull();
  // The hires are still there, so an old plan reads exactly as it did.
  expect(hires()).toHaveLength(4);
});
```

**Widen `renderBoard` to take an approval.** It is one line at `team-board.test.tsx:19` and reads the module-level
`proposal` today:
```ts
const renderBoard = (onActed?: () => void, approval: Approval = proposal) => renderWithProviders(<TeamBoard approval={approval} companyId={ids.company} keyResults={chiefState().draftGoal!.keyResults} onActed={onActed} />);
```
`chiefState().draftGoal!.keyResults` carries `ids.keyResult1` and `ids.keyResult2`, which is why
`ids.keyResult3` above is the number the live tree does not have. If `ids.keyResult3` is not in
`apps/web/src/test/fixtures.ts`, use any id the draft goal does not carry.

Add two helpers to `apps/web/src/test/fixtures.ts` beside `orgProposalApproval`, and give that fixture two
workstreams by default:
```ts
/** One piece of work on the plan, bounded, on the first number, led by the lead hire. */
export function planStream(overrides: Partial<Workstream> = {}): Workstream {
  return { name: "Move returning viewers", kind: "project", deliverable: "The week-one work that moves returning viewers", cadence: null, cadenceDescribes: null, movesKeyResultId: ids.keyResult1, ownerName: "Mara Quinn", byDate: null, testsAssumptionId: null, testsAssumption: null, ...overrides };
}

/** The `org_proposal` subject of `orgProposalApproval`, so a test can rebuild it with one field changed. */
export function planSubject(): Extract<ApprovalSubject, { kind: "org_proposal" }> {
  return orgProposalApproval().subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
}
```
and inside `orgProposalApproval`'s subject, after `notDoing`:
```ts
      // P11c D3: how we will deliver it. One bounded piece of work on the first number, and the weekly reading of it.
      workstreams: [planStream(), { ...planStream(), name: "Read returning viewers", kind: "routine", deliverable: "A weekly reading of returning viewers", cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, cadenceDescribes: "Every Monday at 09:00" }],
```
`planStream` is declared above `orgProposalApproval` in the file, and `planSubject` below it, because it calls it.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/chief/team-board.test.tsx 2>&1 | tail -30
```
Expected: `Test Suites: 1 failed, 1 total`. `team-plan` does not exist. If it says `No tests found`, the path is
wrong and the exit code means nothing.

- [ ] **Step 3: Render the layer**

In `apps/web/src/components/chief/team-board.tsx`, read the layer beside the hires:
```ts
  // D3: how the work gets done. Empty on a plan written before this layer existed, which is how those still read.
  const streams = subject.workstreams ?? [];
  const metricOf = (id: string | null) => (id ? keyResults.find((kr) => kr.id === id)?.metric : undefined);
```
Add one section between the title block and the hires `<ul>`, guarded on `streams.length > 0`, with
`data-testid="team-plan"` on the section and `data-testid="team-stream"` on each `<li>`. Each row carries, in order:

| Part | Copy |
| --- | --- |
| the name | the string itself |
| what it hands over | `t("team.handsOver", { deliverable })` |
| the number it moves | `t("team.moves", { metric })` when `metricOf` found one, else `t("team.movesOne")` |
| who leads it | `t("team.ledBy", { name })`, left out when `ownerName` is null |
| the timing | a repeating one with words: `t("team.repeats", { cadence })`; a repeating one without: `t("team.repeatsUnknown")`; else `t("team.by", { date })` when `byDate` is set; else `t("team.asap")` |
| a test | `<Badge variant="neutral">{t("team.aTest")}</Badge>` and the statement, only when `testsAssumption` is set |

`movesOne` is the fallback the hire row already has as `ownsKeyResult`: the subject names a number the live tree no
longer carries, so the row can say it moves one without saying which. Without it the row renders "Moves undefined".

`repeatsUnknown` covers a `cadenceDescribes` of null, which is every plan approved before Task 2 landed. Without it
the row renders "Repeats null".

The file imports `formatMoney` from `@/lib/format` at `:8` and has no date helper. Widen that import to
`import { formatDate, formatMoney } from "@/lib/format";`. Read `scripts/check-design-tokens.mjs` before you write
a class name.

**Delete P11b's `approach` block.** P11b Task 11 renders `subject.approach` under `t("team.getThere")` beside the
deliverable. Take out the block, the `const approach = subject.approach ?? [];` line and the `chief.team.getThere`
message. Keep the deliverable block and `chief.team.handOver`.

In `apps/web/src/messages/en.json`, under `chief.team`:
```json
        "howWeDeliver": "How we will deliver it",
        "handsOver": "Hands over {deliverable}",
        "moves": "Moves {metric}",
        "movesOne": "Moves one of the numbers",
        "ledBy": "Led by {name}",
        "repeats": "Repeats: {cadence}",
        "repeatsUnknown": "Repeats on a set cadence",
        "by": "By {date}",
        "asap": "As soon as we can",
        "aTest": "A test",
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/chief 2>&1 | tail -30
npx tsc -p tsconfig.json --noEmit
node ../../scripts/check-design-tokens.mjs
```
Expected: every suite under `src/components/chief` passing and `Test Suites:` naming at least 12 files, a clean
typecheck, and `token lint: ok (apps/web/src, packages/ui/src)`.

- [ ] **Step 5: Commit**

---

## Task 12: the Inbox and the approval page read the layer too

The Boss can approve from the Inbox, from the approvals list and from the approval page. All three go through
`ApprovalSubject`, whose `org_proposal` branch shows four questions. The fifth goes between "How we will know"
(line 188) and "Who will do it" (line 207).

**Files:**
- Modify: `apps/web/src/components/approvals/approval-subject.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/approvals/approval-subject.test.tsx`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * D3: the same plan, wherever the Boss reads it. The Inbox row and the approval page render this branch, so the
 * fifth question has to be here as well as on the desk.
 */
it("reads how we will deliver it, between how we will know and who will do it", () => {
  renderWithProviders(<ApprovalSubject approval={orgProposalApproval()} />);
  expect(screen.getByText("How we will deliver it")).toBeInTheDocument();
  const plan = screen.getByTestId("org-proposal-plan");
  const sections = Array.from(plan.querySelectorAll("[data-testid]")).map((node) => node.getAttribute("data-testid"));
  expect(sections.indexOf("org-proposal-workstreams")).toBeGreaterThan(sections.indexOf("org-proposal-numbers"));
  const rows = screen.getAllByTestId("org-proposal-stream");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("Move returning viewers");
  expect(rows[0]).toHaveTextContent("Moves Returning viewers per video");
  expect(rows[1]).toHaveTextContent("Repeats: Every Monday at 09:00");
  expect(screen.queryByText(/019a0f6e/)).toBeNull();
});

it("leaves the section out of a plan that carries none", () => {
  renderWithProviders(<ApprovalSubject approval={orgProposalApproval({ subject: { ...planSubject(), workstreams: undefined } })} />);
  expect(screen.queryByTestId("org-proposal-workstreams")).toBeNull();
  expect(screen.getByTestId("org-proposal-numbers")).toBeInTheDocument();
});
```

**Widen the two existing tests rather than writing a third over the same ground.**

- `:113` asserts the whole plan. It now sees the new section too; add
  `expect(screen.getByTestId("org-proposal-workstreams")).toBeInTheDocument();` and leave the rest.
- `:149` sets `keyResults: []` and keeps the rest of the base subject, so `movesKeyResultId` on each workstream
  matches nothing and the row would read "Moves undefined". Its name becomes
  `it("leaves out the sections a proposal has nothing for, and falls back when a number is not on the subject")`,
  unchanged, and it gains two lines:
  ```ts
    // The workstream still says it moves one, because it does; it just cannot say which.
    expect(screen.getAllByText("Moves one of the numbers")).toHaveLength(2);
    expect(screen.queryByText(/Moves undefined/)).toBeNull();
  ```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/approvals/approval-subject.test.tsx 2>&1 | tail -20
```
Expected: `Test Suites: 1 failed, 1 total`.

- [ ] **Step 3: Render it**

In `apps/web/src/components/approvals/approval-subject.tsx`, add the section between the two, with
`data-testid="org-proposal-workstreams"` on the `<section>` and `data-testid="org-proposal-stream"` on each `<li>`.
It reads the metric from `subject.keyResults` through the existing `owned` helper at line 53, so no new lookup is
needed. Each row carries the same six parts the desk shows, with the same two fallbacks, under
`approvals.orgProposal` keys. The file already imports `formatDate`; check before you add it.

**Delete P11b's `approach` block.** P11b Task 12 renders it with `data-testid="org-proposal-approach"` beside
`org-proposal-deliverable`. Take out that block and the `approvals.orgProposal.howWeGetThere` message. Keep the
deliverable block and `whatWeHandOver`.

In `apps/web/src/messages/en.json`, under `approvals.orgProposal`:
```json
      "howWeDeliver": "How we will deliver it",
      "handsOver": "Hands over {deliverable}",
      "moves": "Moves {metric}",
      "movesOne": "Moves one of the numbers",
      "ledBy": "Led by {name}",
      "repeats": "Repeats: {cadence}",
      "repeatsUnknown": "Repeats on a set cadence",
      "by": "By {date}",
      "asap": "As soon as we can",
      "aTest": "A test",
```
The same ten English strings live under two namespaces on purpose. The two blocks sit on different pages, and a
shared key would couple their copy. That is the reason P11b gives for the same split.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/approvals src/components/inbox src/lib/approval-act.test.ts 2>&1 | tail -20
npx tsc -p tsconfig.json --noEmit
node ../../scripts/check-design-tokens.mjs
```
Expected: every suite under `src/components/approvals` and `src/components/inbox` plus `approval-act`, all passing; a
clean typecheck; `token lint: ok`.

- [ ] **Step 5: Commit**

`/tmp/p11c-t10.txt`:
```
feat(web): the plan says how we will deliver it, wherever he reads it

The desk card said who and nothing else. The Inbox card and the approval
page said four of the plan's questions. Both now say the fifth: the pieces
of work, what each hands over, the number it moves, who leads it, when it
is due, and whether it repeats.

A plan written before this layer existed shows no section, so an old
approval reads exactly as it did.
```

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
One shard per command, foreground, nothing else running. Each prints its own file and test counts. This is the only
place in this plan that runs the whole server suite, and it takes over ten minutes.

- [ ] **Step 3: Every typecheck, and the two checks**

```bash
cd "$(git rev-parse --show-toplevel)"
for p in packages/shared packages/db packages/agent-mcp apps/server apps/web; do echo "== $p"; npx tsc -p $p/tsconfig.json --noEmit; done
node scripts/check-design-tokens.mjs
node scripts/check-migrations.mjs
```
Expected: every `==` line followed by nothing, `token lint: ok (apps/web/src, packages/ui/src)`, and from
`check-migrations.mjs` a line reading `migrations: <N> files, no enum label used before its transaction commits`.
It prints that count on success and is not silent. This plan writes no migration, so a complaint from it came from
somebody else's branch. Say so rather than fixing it.

**Do not run `scripts/relink-migration-snapshots.mjs`.** It calls `writeFileSync` on every snapshot it relinks
(`:83`), so it is a repair tool and not a check. Other agents are working in this repository, and this plan touches
no migration at all.

- [ ] **Step 4: Commit anything the suites made you fix**

---

## Task 14: watch it on a live company

The tests prove the machine. This proves the product.

- [ ] **Step 1: Give a company an initiative**

Through the UI at `http://localhost:3200`, on Claude Code. Tell the Chief something that continues, so she picks
`initiative`. Let her research and draft the tree.

Expected: she reaches the plan. Record her exact words at the handoff.

- [ ] **Step 2: Read the plan on the desk**

Expected: five blocks. What we are trying to do, how we will know, how we will deliver it, who will do it, what we
are not doing. Every number on the board has at least one piece of work under it. At least one piece of work says
"Repeats:" followed by a sentence, never a cron expression.

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select jsonb_array_length(subject->'workstreams') from hindsight_os.approvals where company_id='$C' and kind='org_proposal' order by created_at desc limit 1;"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select ws->>'name', ws->>'kind', ws->>'cadenceDescribes', ws->>'byDate' from hindsight_os.approvals a, jsonb_array_elements(a.subject->'workstreams') ws where a.company_id='$C' and a.kind='org_proposal';"
```
Expected: a count between 1 and the ceiling (numbers plus two, capped at eight), and one row per piece of work. A
`cadenceDescribes` of `null` on a `routine` row means the server did not fill it, and Task 5 is why. A
`cadenceDescribes` that reads like `0 9 * * 1 (UTC)` means Task 2 did not land.

- [ ] **Step 3: Approve it, then check the company is working**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select p.key, p.name, p.deliverable, p.key_result_id is not null as moves_a_number, p.target_date, p.status from hindsight_os.projects p where p.company_id='$C';"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select t.title, a.name from hindsight_os.tasks t left join hindsight_os.agents a on a.id=t.assignee_id where t.company_id='$C' and t.status in ('todo','in_progress');"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select r.name, p.key, t.next_due_at, t.enabled from hindsight_os.routines r join hindsight_os.projects p on p.id=r.project_id left join hindsight_os.routine_triggers t on t.routine_id=r.id where r.company_id='$C';"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where company_id='$C' and created_at > now() - interval '10 minutes';"
```
Expected: one project per piece of work plus the Chief's own from the handoff; one open `Deliver:` or `Set up:` task
per project, each assigned to a hire; one routine per repeating piece of work with a `next_due_at` in the future; and
runs appearing. **Zero runs is the failure this plan exists to prevent.** Say so if you see it.

- [ ] **Step 4: Check no number is left without work**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select k.metric, count(p.id) as pieces_of_work from hindsight_os.key_results k join hindsight_os.goals g on g.id=k.goal_id left join hindsight_os.projects p on p.key_result_id=k.id where g.company_id='$C' group by k.metric order by 2;"
```
Expected: every metric with a count of one or two, and none with three or more. A zero is the tie failing and a
three is the ceiling failing; Task 5 holds both checks.

- [ ] **Step 5: Do the same for a project shape**

Start another company and tell the Chief one bounded thing you want made. Expected: four steps on the stepper, a plan
that names the deliverable and the pieces of work and no number, one project per piece of work on approval, and no
routine unless she asked for one.

- [ ] **Step 6: Record what you saw**

Append the numbers and her exact sentences to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what
you did not verify.

---

## Beyond D3, and said so

Two things in this plan are not in D3. Both are here on purpose and the Boss can cut either.

- **Task 8, the assumption test.** D3 asks for the operational layer. The Boss's own words ask for a plan that says
  "how we are going to deliver the outcomes we want, or at least how we think we are. Sometimes this requires
  experimentation." Task 8 answers that second sentence: a piece of work can name an open guess, and approval gives
  the guess the task that settles it. It is one field, one repo helper and one line in the loop. Cut it and the rest
  of the plan stands.
- **`byDate` is D5's field, used before D5 lands.** The Boss's words also say "there are external time constraints",
  and `byDate` is where one goes. D5 makes `asap` what a null `targetDate` says out loud, and that is P11e. Until
  P11e ships, a workstream with no `byDate` and no number opens a project whose `targetDate` is null and no page
  says anything about it: `project-page.tsx` draws nothing and the lists draw an em dash. So the Boss can set a date
  on the plan and the product will not show it back to him until P11e. Everything with a number does get an end,
  from `hireProjectBounds`.

---

## What this plan does not do

- **It does not keep the guaranteed reading project.** P10c R19 opened one project per owned number, named after the
  metric, with the deliverable "The first reading of {metric}, and the week-one work that moves it". The server
  guaranteed it. This plan replaces that guarantee with three weaker things: every owned number has work behind it,
  at least one piece of work repeats, and her brief and charter say the reading of a number is a piece of work. The
  end dates and the figures in the first task are kept (`hireProjectBounds`, the metric sentence in
  `workstreamTaskText`). A Chief who writes four bounded workstreams and one unrelated routine passes every check
  and leaves no number being read. The live walk in Task 14 is what finds that out.
- **It delivers one tie directly and one at two hops.** D3 asks for a key result tied to the projects that move it
  **and** the routines that keep it moving. The project tie is direct: `projects.key_result_id`. The routine tie is
  two hops, through `routines.project_id` and that project's `key_result_id`, plus `routines.goal_id` for the
  objective. There is no `routines.key_result_id`, so "every routine for this number" has no index behind it. Adding
  the column means touching `definitionOf` (`apps/server/src/services/routines.ts:40`), `patch` and `restore`, or a
  restore silently nulls it. Nothing needs it yet.
- **It does not fix `onProposal` closing a chief task by title.** `apps/server/src/services/orientation.ts` closes
  `PROPOSE_TEAM_TASK.title` (and, after P11b, `PLAN_TASK.title`) by string match. This plan adds no task of the
  Chief's own, so the brittleness is unchanged. The fix is to store the task id on the orientation row, and it
  touches every chief task rather than this layer.
- **It does not change `hires.min(2).max(4)`.** A plan with one piece of work still needs two hires, so a one-person
  job gets a second agent. `ApprovalSubject` and `OrgProposalRequest` each state the bound, so widening one would
  not force the other. It is a product question about what a tactical team is allowed to be.
- **It adds no routine tools.** An agent still cannot create, read or fire a routine. Approving a plan is the only
  way one exists. A hire that wants a different cadence has to go through the Chief, and the Chief has to re-propose.
  That is a real limit and it is the next thing somebody will ask for.
- **It does not show the layer anywhere but the plan.** The objective page, the key result row and the project page
  do not say which plan a project came from. P11d leads the project page with the deliverable and P11e Task 7 lists
  a recurring project's routines, so both of those pages improve on their own. Nothing links back to the plan.
- **It does not re-open work when the Boss changes the plan.** A re-proposal cancels the earlier approval
  (`apps/server/src/routes/agent-chief.ts`), and approving the new one opens its own projects. Nothing closes the
  projects the cancelled plan opened, because nothing was approved from it. A plan approved twice would open
  everything twice; `onProposal` and the one-proposal-on-the-desk lock make that hard to reach and this plan does not
  prove it impossible.

## The riskiest things in this plan

1. **The hard dependency on P11b.** Eight things this plan reads do not exist yet, including two test fixtures. The
   gate above Task 1 greps for all of them and stops if any is missing.
2. **Deleting `approach`.** It touches eleven files P11b wrote, listed in the table above. Task 1 leaves both apps
   failing their typecheck on purpose, and its Step 4 proves every remaining error names `approach` and nothing else.
3. **A model writing a cron expression.** `parseCron` supports five fields, `*`, `*/n`, `n`, `a-b`, `a-b/n` and
   lists. No `@daily`, `L` or `#`. Task 5 refuses a bad one with the reason in the field path, so the model can read
   it and try again. The tool description offers the interval form first, because it is the easier of the two.
4. **Replacing the R19 reading project.** Named in full above. The live walk is what says whether the Chief writes
   work as good as the guarantee this removes.
5. **Six projects from one click.** The ceiling is `min(8, numbers + 2)` with two per number, so a four-number plan
   opens at most six projects and six runs together. That is still a lot at once and it is the plan the Boss
   approved. Task 14 Step 3 counts the runs.
6. **Moving `createRoutineService` up in `app.ts`.** The grep in Task 7 is the check. A service built before
   something it needs fails at startup, in the one file every test loads. The typecheck says nothing.
7. **`describeSchedule` is used by the routines pages already.** Task 2 changes what the cron branch answers, so
   `RoutineTrigger.describes` changes on every existing cron trigger in the product. That is the point, and the last
   case of Task 2's test pins the interval branch so only the cron half moves.
