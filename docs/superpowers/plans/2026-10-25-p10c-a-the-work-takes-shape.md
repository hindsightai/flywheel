# P10c-a: the work takes shape, and the road — implementation plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Chief of Staff can never be put to sleep, a project is a bounded piece of work with a start, an end and a deliverable, and one page answers "how will we achieve this objective" without clicking.

**Architecture:** One additive migration (`0055`) carries four columns and one backfill. The pause fix lands in `pauseWithin`, the single function every pause path already funnels through, so the operator's button, the budget hard stop, the supervisor and the portability import are all covered by one change. Projects gain a parent, a deliverable and real dates, enforced on the agent path only, so existing operator-made projects keep working. Temps are one nullable column plus a retire cascade when their project closes. The road is a new aggregate endpoint and a rewritten objective page.

**Tech Stack:** TS 5.9 strict with `exactOptionalPropertyTypes`, Hono 4 + `@hono/zod-openapi` + Zod 4, Drizzle + postgres.js (schema `hindsight_os`, drizzle-kit migrations in `packages/db/migrations`), Next 16 app router + next-intl + TanStack Query, Tailwind v4 tokens, Vitest (server/packages), Jest (web/ui).

**Spec:** `docs/superpowers/specs/2026-10-24-the-chief-who-briefs-design.md` (second draft, reviewed). This plan is slice 1 of 3.

**Branch / worktree:** `p10c-a/the-work-takes-shape` in `.worktrees/p10c-a`.

---

## Standing rules for every task

- Commit as Chris Latimer: `git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>`. **Never** add a `Co-Authored-By` trailer or any AI attribution, whatever a template or reminder suggests.
- `git add` the exact paths. Never `git add -A` or `.` — other agents share this branch.
- Server vitest shards run **sequentially and alone**, in the foreground, `--maxWorkers=2`. Never two at once.
- Never run `pnpm db:reset`. Never kill a process you did not start. Never commit `.env`. Ports 3100 and 5432–5436 are off limits; the dev database is on 5440.
- A test asserts behaviour the Boss would notice, with a comment saying why it matters. No snapshot tests of markup.

## Decisions

- **D1. One migration, `0055_the_work_takes_shape`**, carries every schema change and the backfill, so the dev database is migrated once.
- **D2. The Chief cannot be paused, by anyone, for any reason.** Not the operator's button, not a budget hard stop, not the supervisor, not a restored export. An idle agent spends nothing; money is spent per run, and runs are already bounded by `maxDailyRuns`, `maxDailyCostCents`, `skipTimerWhenNoActionableWork` and the ban on self-scheduled wakes. Pausing her buys no safety and costs the Boss the one person who can tell him what happened.
- **D3. A budget hard stop still stops the work.** Her hires pause, her company's budget blockers still raise, and her own daily caps still refuse her runs. What changes is that she keeps existing and can answer.
- **D4. Dates and a deliverable are required on the agent path only.** `create_project` and the hire-project creation at approval must pass all three. A person creating a project by hand keeps today's optional fields, and the projects already on disk with null dates render as "no dates set" rather than being refused.
- **D5. A project points at a key result, a sub-objective, or nothing.** All three legal. `goalId` and `keyResultId` already exist, nullable, and stay that way.
- **D6. Sub-projects are one level.** `parentProjectId` may not point at a project that itself has a parent. Refused at the service with a 400.
- **D7. A temp is `hiredForProjectId`, nothing else.** No new role, no new claims. When the project closes, its temps are retired *after* their open tasks are reassigned to the project lead, because `decideAdmission` drops wakes for a retired agent and abandoning work silently is the failure mode.
- **D8. The road is one endpoint.** `GET /companies/{companyId}/goals/{id}/road` returns the subtree, its key results, the projects under each node, the objective-level projects, what is open with the Boss, and what is in flight. One call, because four calls is how a page becomes a waterfall.
- **D9. `goals` becomes `Objectives` in the `work` group, first.** The product organises around objectives; the nav says so. The route stays `/c/{slug}/goals` — renaming the route is churn with no reader benefit.

---

## File structure

**Migration**
- Create: `packages/db/migrations/0055_the_work_takes_shape.sql`, plus its `meta/_journal.json` entry and snapshot.
- Modify: `packages/db/src/schema.ts` — four columns.

**The pause fix**
- Modify: `apps/server/src/services/agents.ts` — `pauseWithin` refuses for `chief_of_staff`.
- Modify: `apps/server/src/routes/agents.ts` — the pause route answers 409 with a sentence.
- Modify: `apps/web/src/components/agents/agent-page.tsx` — no pause control for her.
- Test: `apps/server/src/services/agents.test.ts`, `apps/server/src/routes/agents.test.ts`.

**Shapes**
- Modify: `packages/shared/src/api/projects.ts` — `parentProjectId`, `deliverable`, `deliverableArtifactId` on `Project`, `ProjectCreate`, `ProjectPatch`; a new `AgentProjectCreate` requiring dates and a deliverable.
- Modify: `packages/shared/src/api/agents.ts` — `hiredForProjectId` on `Agent`.
- Create: `packages/shared/src/api/road.ts` — the road's response shape.

**Projects**
- Modify: `apps/server/src/repos/projects.ts`, `apps/server/src/services/projects.ts` (one-level parent check, the temp retire cascade), `apps/server/src/routes/projects.ts`, `apps/server/src/routes/agent-projects.ts`.
- Modify: `packages/agent-mcp/src/catalog.ts` — `create_project` takes `deliverable`, `startDate`, `targetDate`, `parentProjectId`.

**The road**
- Create: `apps/server/src/services/road.ts`, `apps/server/src/routes/road.ts`.
- Create: `apps/web/src/lib/api/road.ts`, `apps/web/src/components/goals/road-page.tsx` and its parts.
- Modify: `apps/web/src/app/[locale]/c/[slug]/goals/[slug]/page.tsx`, `apps/web/src/components/nav-items.ts`, `apps/web/src/messages/en.json`.

---

## Task 1: the migration

**Files:**
- Create: `packages/db/migrations/0055_the_work_takes_shape.sql`
- Modify: `packages/db/src/schema.ts`
- Test: `scripts/check-migrations.test.mjs` passes unchanged (it asserts the journal and snapshots agree)

- [ ] **Step 1: add the columns to the schema**

In `packages/db/src/schema.ts`, on the `projects` table:

```ts
  /** P10c: one level only — a project with a parent may not itself be a parent. Checked in the service. */
  parentProjectId: uuid("parent_project_id").references((): AnyPgColumn => projects.id, { onDelete: "set null" }),
  /** What this project hands over. A project is finished when this exists; empty on the projects that predate P10c. */
  deliverable: text("deliverable").notNull().default(""),
  /** The artifact that satisfies the deliverable, when it is a document rather than a state of the world. */
  deliverableArtifactId: uuid("deliverable_artifact_id").references(() => artifacts.id, { onDelete: "set null" }),
```

On the `agents` table:

```ts
  /** P10c: a temp — hired for one project, retired when it closes. Null for everyone permanent. */
  hiredForProjectId: uuid("hired_for_project_id").references(() => projects.id, { onDelete: "set null" }),
```

- [ ] **Step 2: generate the migration**

Run: `cd packages/db && npx drizzle-kit generate --name the_work_takes_shape`
Expected: `0055_the_work_takes_shape.sql` plus a journal entry and a snapshot.

- [ ] **Step 3: add the backfill by hand**

Append to `0055_the_work_takes_shape.sql`:

```sql
--> statement-breakpoint
-- P10c D2: a Chief of Staff is never paused. Every company already on disk that has a sleeping one gets her back,
-- and her blocker rows go with the pause that caused them.
UPDATE "hindsight_os"."agents" SET "status" = 'active', "paused_at" = NULL, "pause_reason" = NULL
  WHERE "role" = 'chief_of_staff' AND "status" = 'paused';
```

- [ ] **Step 4: apply it to a scratch database and check it**

```bash
psql "postgresql://hos:hos@localhost:5440/postgres" -c 'CREATE DATABASE hos_p10c_check'
HOS_DATABASE_URL="postgresql://hos:hos@localhost:5440/hos_p10c_check" node scripts/db.mjs migrate
psql "postgresql://hos:hos@localhost:5440/hos_p10c_check" -tAc "select column_name from information_schema.columns where table_schema='hindsight_os' and table_name='projects' and column_name in ('parent_project_id','deliverable','deliverable_artifact_id') order by 1"
```
Expected: three rows.

- [ ] **Step 5: run the migration guard and commit**

Run: `pnpm test:scripts`
Expected: pass.

```bash
git add packages/db/migrations packages/db/src/schema.ts
git commit -F <message file>   # feat(model): projects carry a parent, a deliverable and dates; agents carry a temp's project
```

---

## Task 2: the Chief of Staff cannot be paused

This is the task the Boss asked for four times. It goes in `pauseWithin` because every path — the operator's route, `budgets.ts:69`, `supervision.ts:362`, `portability.ts:559` — already calls it.

**Files:**
- Modify: `apps/server/src/services/agents.ts:282` (`pauseWithin`)
- Modify: `apps/server/src/routes/agents.ts:270` (the pause route)
- Modify: `apps/web/src/components/agents/agent-page.tsx`
- Test: `apps/server/src/services/agents.test.ts`, `apps/server/src/routes/agents.test.ts`

- [ ] **Step 1: write the failing tests**

In `apps/server/src/services/agents.test.ts`:

```ts
/**
 * P10c D2. A chief of staff who falls asleep is not one, and pausing her buys nothing: an idle agent spends
 * nothing, and her runs are already bounded by her own daily caps. Every pause path funnels through one function,
 * so all three reasons are proved here rather than at each caller.
 */
describe("the Chief of Staff cannot be paused", () => {
  it.each(["manual", "budget", "supervisor"] as const)("refuses a %s pause and leaves her active", async (reason) => {
    const { company, chief } = await aChiefCompany(ctx);
    await expect(ctx.services.agents.pause(company.id, chief.id, reason)).rejects.toMatchObject({ status: 409 });
    expect(await ctx.services.agents.get(company.id, chief.id)).toMatchObject({ status: "active", pauseReason: null });
  });

  it("still pauses her hires, because a budget stop stops the work", async () => {
    const { company } = await aChiefCompany(ctx);
    const hire = await hireAgent(ctx, company.id, { role: "general" });
    await ctx.services.agents.pause(company.id, hire.id, "budget");
    expect(await ctx.services.agents.get(company.id, hire.id)).toMatchObject({ status: "paused", pauseReason: "budget" });
  });
});
```

In `apps/server/src/routes/agents.test.ts`:

```ts
it("answers 409 with a sentence when the operator tries to pause the Chief of Staff", async () => {
  const { company, chief } = await aChiefCompany(ctx);
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${chief.id}/pause`, {});
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: { message: expect.stringContaining("Chief of Staff") } });
});
```

- [ ] **Step 2: run them and watch them fail**

Run: `cd apps/server && HOS_DATABASE_URL="$W9URL" npx vitest run --maxWorkers=2 src/services/agents.test.ts src/routes/agents.test.ts`
Expected: FAIL — she pauses today.

- [ ] **Step 3: refuse it in `pauseWithin`**

```ts
  async function pauseWithin(tx: Executor, companyId: string, id: string, reason: "manual" | "budget" | "supervisor"): Promise<repo.AgentRow> {
    const current = await repo.findAgent(tx, companyId, id);
    if (!current) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    /**
     * P10c D2: the Chief of Staff is never paused, by anyone, for any reason.
     *
     * She is how the Boss finds out that anything else stopped, so pausing her takes away the one thing that
     * makes a stop survivable. It also buys nothing: an idle agent spends nothing at all, money is spent per run,
     * and her runs are already bounded by `maxDailyRuns`, `maxDailyCostCents` and the rule against waking herself.
     * A budget hard stop still pauses her hires, still raises its blockers, and still refuses her own runs at the
     * cap — the work stops and she stays reachable to say so.
     */
    if (current.role === "chief_of_staff") {
      throw new ConflictError("The Chief of Staff cannot be paused; pause the work instead", { companyId, agentId: id, reason });
    }
    // … unchanged from here
```

- [ ] **Step 4: let the route say it**

The 409 travels as `ConflictError` already. Add it to the route's documented responses in `apps/server/src/routes/agents.ts`:

```ts
    409: errorResponse("The Chief of Staff cannot be paused"),
```

- [ ] **Step 5: take the control off her page**

In `apps/web/src/components/agents/agent-page.tsx`, the pause button renders only when the agent is not the Chief:

```tsx
{agent.role === "chief_of_staff" ? null : <PauseControl … />}
```

A test in `apps/web/src/components/agents/agent-page.test.tsx`:

```tsx
it("offers no pause control for the Chief of Staff, because she is never asleep", () => {
  renderAgentPage(agent({ role: "chief_of_staff", name: "Chief" }));
  expect(screen.queryByRole("button", { name: /pause/i })).not.toBeInTheDocument();
});
```

- [ ] **Step 6: run everything that pauses**

Run: `cd apps/server && HOS_DATABASE_URL="$W9URL" npx vitest run --maxWorkers=2 src/services/agents.test.ts src/routes/agents.test.ts src/services/budgets.test.ts src/services/supervision.test.ts src/services/portability.test.ts`
Expected: PASS. Fix any test that paused a Chief as a shortcut — it must pause a hire instead.

Run: `cd apps/web && npx jest src/components/agents`

- [ ] **Step 7: commit**

```bash
git add apps/server/src/services/agents.ts apps/server/src/routes/agents.ts apps/server/src/services/agents.test.ts apps/server/src/routes/agents.test.ts apps/web/src/components/agents/agent-page.tsx apps/web/src/components/agents/agent-page.test.tsx
git commit -F <message file>   # fix(chief): she is never paused, by anyone, for any reason
```

---

## Task 3: the shapes

**Files:**
- Modify: `packages/shared/src/api/projects.ts`, `packages/shared/src/api/agents.ts`
- Test: `packages/shared/src/api/projects.test.ts`

- [ ] **Step 1: the failing test**

```ts
describe("a project that can be finished", () => {
  it("carries a parent, a deliverable and the artifact that satisfies it", () => {
    const parsed = Project.parse({ ...aProject(), parentProjectId: null, deliverable: "A live channel and video one", deliverableArtifactId: null });
    expect(parsed.deliverable).toBe("A live channel and video one");
  });

  // D4: the agent path is the one that must be bounded; a person may still open a project and fill it in later.
  it("requires an agent to give a deliverable and both dates, and a person not to", () => {
    expect(AgentProjectCreate.safeParse({ name: "Launch the channel", keyResultId: ids.kr }).success).toBe(false);
    expect(ProjectCreate.safeParse({ key: "LFVP", name: "Launch the channel" }).success).toBe(true);
  });
});
```

- [ ] **Step 2: add the fields**

`Project` gains `parentProjectId: Id.nullable()`, `deliverable: z.string().max(600)`, `deliverableArtifactId: Id.nullable()`. `ProjectCreate` and `ProjectPatch` gain the same, all optional/nullable with today's defaults. A new export:

```ts
/**
 * P10c D4: what an agent must give to open a project. A project an agent opens is a bounded piece of work or it
 * is a folder, and a folder is what the Boss walked into: four projects named after metrics, no dates, twenty-eight
 * tasks. The key is derived from the name when it is not given (`deriveProjectKey`).
 */
export const AgentProjectCreate = z
  .object({
    name: ProjectName,
    key: TaskKey.optional(),
    summary: ProjectSummary.default(""),
    deliverable: z.string().trim().min(1).max(600),
    startDate: CalendarDate,
    targetDate: CalendarDate,
    goalId: Id.nullable().default(null),
    keyResultId: Id.nullable().default(null),
    parentProjectId: Id.nullable().default(null),
    leadAgentId: Id.nullable().default(null),
  })
  .refine((p) => p.targetDate >= p.startDate, { path: ["targetDate"], message: "A project ends on or after it starts" })
  .meta({ id: "AgentProjectCreate" });
```

`Agent` gains `hiredForProjectId: Id.nullable()`.

- [ ] **Step 3: run and commit**

Run: `cd packages/shared && npx vitest run`

```bash
git add packages/shared/src/api/projects.ts packages/shared/src/api/agents.ts packages/shared/src/api/projects.test.ts
git commit -F <message file>   # feat(shared): a project has an end and something it hands over
```

---

## Task 4: bounded projects through the service

**Files:**
- Modify: `apps/server/src/repos/projects.ts`, `apps/server/src/services/projects.ts`, `apps/server/src/routes/agent-projects.ts`
- Modify: `packages/agent-mcp/src/catalog.ts` (`create_project`), `packages/shared/src/tool-labels.ts` if the label changes
- Test: `apps/server/src/services/projects.test.ts`, `apps/server/src/routes/agent-projects.test.ts`, `packages/agent-mcp/src/catalog.test.ts`

- [ ] **Step 1: the failing tests**

```ts
it("refuses a sub-project of a sub-project: the hierarchy is one level deep", async () => {
  const parent = await aProject(ctx, companyId, { name: "Earn from gear" });
  const child = await aProject(ctx, companyId, { name: "Pitch the ten brands", parentProjectId: parent.id });
  await expect(ctx.services.projects.create(companyId, { ...aCreate(), parentProjectId: child.id })).rejects.toMatchObject({ status: 400 });
});

it("keeps the five dateless projects that predate this phase readable rather than refusing them", async () => {
  const old = await ctx.services.projects.create(companyId, { key: "OLD", name: "Production" });
  expect(old).toMatchObject({ startDate: null, targetDate: null, deliverable: "" });
});
```

And for the agent route:

```ts
it("refuses a project with no deliverable and no dates, naming all three fields", async () => {
  const res = await ctx.request("POST", "/api/v1/agents/me/projects", { name: "Production" }, asAgent(token));
  expect(res.status).toBe(400);
  const body = await res.json();
  expect(body.error.details.fields.map((f) => f.path)).toEqual(expect.arrayContaining(["deliverable", "startDate", "targetDate"]));
});
```

- [ ] **Step 2: run them, watch them fail, then implement**

The one-level check in `services/projects.ts`:

```ts
/** D6: a project with a parent may not itself be a parent. Two levels is a hierarchy; three is a filing cabinet. */
if (input.parentProjectId) {
  const parent = await findProject(tx, companyId, input.parentProjectId);
  if (!parent) throw new NotFoundError("Parent project not found", { companyId, projectId: input.parentProjectId });
  if (parent.parentProjectId) throw new ValidationError("Request validation failed", { fields: [{ path: "parentProjectId", message: "Sub-projects are one level deep" }] });
}
```

- [ ] **Step 3: the tool**

`create_project` in `packages/agent-mcp/src/catalog.ts` takes `deliverable`, `startDate`, `targetDate`, `parentProjectId`, and its description says what a project is now:

> Open a project for a bounded piece of work: what it hands over, when it starts and when it ends. A project is finished when its deliverable exists, so name the deliverable as a thing ("the ranked topic list", "a live channel and video one"), not as an activity. Point it at the key result it moves, or the sub-objective it serves, or at nothing when it exists to answer a question.

`catalog.test.ts` asserts the ordered list — update it if the name or order changes (it does not; only the input does).

- [ ] **Step 4: run and commit**

Run: `cd apps/server && HOS_DATABASE_URL="$W9URL" npx vitest run --maxWorkers=2 src/services/projects.test.ts src/routes/agent-projects.test.ts src/routes/projects.test.ts` and `cd packages/agent-mcp && npx vitest run`

```bash
git commit -F <message file>   # feat(projects): a project starts, ends, and hands something over
```

---

## Task 5: the hire-project path passes dates and a deliverable

P10b's approval path (`apps/server/src/services/onboarding.ts`, the propose-team approval) opens one project per hire with `startDate: null`, `targetDate: null` and no deliverable. That is the code that produced the pile.

**Files:**
- Modify: the approval path that creates hire projects (search `firstTaskText` and the project create beside it)
- Test: `apps/server/src/services/onboarding.test.ts` / the approval test that asserts the projects

- [ ] **Step 1: the failing test** — every project approval opens has a start, a target two weeks out, and a deliverable naming the number it moves.
- [ ] **Step 2: implement**, deriving the deliverable from the key result: `` `${metric} moving, with the first week's work done` `` is a placeholder the Chief rewrites; prefer asking her for it in the proposal if that is cheap, otherwise this.
- [ ] **Step 3: run, commit.**

---

## Task 6: temps

**Files:**
- Modify: `apps/server/src/services/agents.ts` (hire takes `hiredForProjectId`), `apps/server/src/services/projects.ts` (the close cascade)
- Modify: `packages/agent-mcp/src/catalog.ts` (`hire_agent` takes `hiredForProjectId`)
- Test: `apps/server/src/services/projects.test.ts`

- [ ] **Step 1: the failing test**

```ts
/**
 * D7: a temp goes when its project closes — but its open work is handed back first. `decideAdmission` drops wakes
 * for a retired agent, so retiring one with tasks still assigned abandons them where nobody will look.
 */
it("retires the temps when the project closes, after handing their open tasks to the lead", async () => {
  const project = await aProject(ctx, companyId, { name: "Pitch the ten brands", lead: { kind: "agent", id: lead.id } });
  const temp = await hireAgent(ctx, companyId, { role: "general", hiredForProjectId: project.id });
  const task = await aTask(ctx, companyId, { projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "todo" });

  await ctx.services.projects.patch(companyId, project.id, { status: "completed" });

  expect(await ctx.services.agents.get(companyId, temp.id)).toMatchObject({ status: "retired" });
  expect(await ctx.services.tasks.get(companyId, task.id)).toMatchObject({ assignee: { kind: "agent", id: lead.id } });
});

it("leaves the permanent team alone", async () => { /* lead is still active */ });
```

- [ ] **Step 2–4: implement, run, commit.**

---

## Task 7: the road endpoint

**Files:**
- Create: `packages/shared/src/api/road.ts`, `apps/server/src/services/road.ts`, `apps/server/src/routes/road.ts`
- Modify: `apps/server/src/app.ts` (mount)
- Test: `apps/server/src/routes/road.test.ts`

- [ ] **Step 1: the shape**

```ts
/** P10c D8: everything the objective page draws, in one call. */
export const Road = z.object({
  objective: GoalDetail,
  decision: z.object({ decision: ObjectiveDecision, note: z.string() }).nullable(),
  counts: z.object({ roads: z.number().int(), keyResults: z.number().int(), onFacts: z.number().int(), projectsByState: z.record(ProjectStatus, z.number().int()), openWithBoss: z.number().int() }),
  /** The sub-objectives in tree order, each with its key results and the projects under it. */
  nodes: z.array(RoadNode),
  /** Projects that serve the objective itself and carry no number. */
  objectiveProjects: z.array(RoadProject),
  openWithBoss: z.array(OpenItem),
  inFlight: z.array(InFlightItem),
}).meta({ id: "Road" });
```

- [ ] **Step 2: the failing test** — one company with the P10b fixture tree, asserting: the nodes come back in tree order, a leaf's key results carry kind/basis/owner/marks, a project under a key result appears under that key result's node, a project pointing at nothing appears in `objectiveProjects` and nowhere else, `openWithBoss` holds the items whose blocker code is in `NEEDS_YOU_CODES`, and `counts.onFacts` counts only key results whose basis is a finding.
- [ ] **Step 3–5: implement, run, commit.**

---

## Task 8: the objective page

**Files:**
- Create: `apps/web/src/lib/api/road.ts`, `apps/web/src/components/goals/road-page.tsx`, `road-node.tsx`, `road-project.tsx`, `open-with-you.tsx`
- Modify: `apps/web/src/app/[locale]/c/[slug]/goals/[goalSlug]/page.tsx`
- Modify: `apps/web/src/messages/en.json` (`goals.road.*`)
- Test: one test file per component

The prototype is the reference: https://claude.ai/artifact/Ws4aGU1bbogfgX4WvdDNLr

**Hard constraints:** product tokens only, both themes, no raw hex (`npm run lint:tokens` passes). No owner line when a number is unowned — render the *unowned* mark instead. No zeroed meters for values that are not set. Everything the Chief says stays in her conversation; this page shows the work, not her voice (her readout is slice 3).

- [ ] Steps: the failing tests per component, then build, then `cd apps/web && npx jest`, then commit.

---

## Task 9: objectives in the nav

**Files:**
- Modify: `apps/web/src/components/nav-items.ts:93-120`, `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/shell/sidebar.test.tsx`

- [ ] **Step 1: the failing test**

```ts
it("puts Objectives in the work group, because the product organises around them", () => {
  renderSidebar();
  const work = screen.getByRole("navigation");
  expect(within(work).getByRole("link", { name: "Objectives" })).toHaveAttribute("href", "/c/acme/goals");
  // It was in the folded group with cases and pipelines, where nobody looks.
  expect(FOLDED_ITEMS.map((i) => i.id)).not.toContain("goals");
});
```

- [ ] **Step 2–4: move it, correct the stale "ten things in three groups" comment, run, commit.**

---

## Task 10: the gate

- [ ] `npm run typecheck`; `npx eslint .` (0 errors); `npm run lint:tokens`; every package suite (shared, db, agent-mcp, hindsight-client, skills-catalog; ui jest; cli `npm test`); web `npx jest`; server shards 1/3, 2/3, 3/3 **sequentially**; `pnpm test:scripts`; `npm run build`.

---

## Task 11: the walk, the docs, the merge

- [ ] **The walk, which costs nothing this time.** No new agent behaviour ships in this slice, so the walk is the operator's: `pnpm db:migrate` on the dev database, then open `alpine-pass-media`, confirm the Chief shows no pause control and is active, confirm the objective page draws the road with the five projects, and confirm Objectives is in the sidebar. Record what you saw.
- [ ] **Docs:** the spec's status line, `RESUME.md`, and this plan's own Walk findings.
- [ ] **Merge** `p10c-a/the-work-takes-shape` into `develop` with `--no-ff`, gate green. **Do not push.**

## Walk findings

(filled in during Task 11)

## Deferred to the other slices

- **P10c-b:** browser-leads access requests, create-a-browser, the slug-stable browser route, the filtered catalogue, the paused-company blocked split.
- **P10c-c:** the readout, its daily routine, the trigger sweep, the charter rewrite, the cap change, and its own live walk.
