# P10a: the Chief of Staff and the orientation — implementation plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: built and merged to `develop` 2026-10-24** (merge 2f30e0d, walk fixes 9ca1f97). Seventeen tasks on `p10a/chief-of-staff`, each with a spec and a quality review; gate green (typecheck, eslint, token lint, every package suite, three server shards, the full web suite, the build); the live walk below done on the dev stack with a real Claude Code harness.

**Spec:** `docs/superpowers/specs/2026-10-23-chief-of-staff-and-the-game-design.md`. This plan is items 1 and 2 of the spec's "Order of work", plus the part of item 3 the orientation cannot do without (key results as real rows, with owners). Progress history, the scoreboard and the weekly review are **P10b**; levels are **P10c**; the voice setting and the dashboard card are **P10d**. Each gets its own plan once this one is walked.

**Goal:** A new company opens on a conversation with its Chief of Staff, who teaches objectives and key results in the Boss's words, drafts an objective and key results onto the desk, gets them agreed, proposes the team that will own those numbers, and briefs that team with charters that carry their missions. The Chief then supervises the company with today's supervisor powers. No CEO, no `ONB-1`, no per-hire approval cards.

**The differentiator this serves:** you set objectives; the Chief of Staff drives them.

**Architecture:** The orientation is a run of a real agent, not a web flow. The Chief is an agent with the new role `chief_of_staff`, hired by the wizard on the detected harness, with the supervisor's claims plus two new ones. Her conversation with the Boss is the existing conversation substrate: a task with `conversationAgentId`, each Boss message a comment, each comment a `commented` wake, each wake a run that resumes the harness session. The desk boards are typed records: the OKR draft is a goal in a new `draft` status with rows in a new `key_results` table; the team proposal is an approval of a new kind `org_proposal` whose approval creates the agents. A small `chief_orientations` row holds the stage, and `prompt.ts` renders a staged brief for the Chief from it, so the progression is enforced by the server, not hoped for from the model. The web home streams the Chief's run events live, shows the transcript from the task thread, and renders the draft goal and the open proposal as boards whose buttons send the same message the Boss could have typed.

**Tech stack:** as the repo: TS 5.9 strict, Hono + `@hono/zod-openapi` + Zod 4, Drizzle (`hindsight_os` schema, drizzle-kit migrations), Next 16 app router + next-intl + TanStack Query, Vitest (server, packages), Jest (web). Harness tools through `packages/agent-mcp`.

---

## Decisions, so nobody re-litigates them mid-build

- **D1. Conversation on the existing substrate.** Boss message → `POST …/tasks/{id}/comments` → `commented` wake → run → the Chief's reply is a comment. **The Boss speaks first:** onboarding creates the conversation task with a `silentAssign` option so no `assigned` wake fires (today `tasks.createWithin` at `apps/server/src/services/tasks.ts:347` wakes any agent assignee); the Chief's first run is the Boss's first comment. No mid-run injection is built. The web shows the run's `assistant` events as "Chief is typing" through the existing run SSE, then the comment when the run settles. `instance.settings.experimental.enableAgentChat` stays as it is; the Chief's conversation is opened by onboarding itself and read through a new `GET /companies/{id}/chief` route, so the flag does not gate it.
- **D2. Stage on the server.** `chief_orientations.stage ∈ objective | details | okr | team_pending | team | running | complete`. Transitions happen only in the Chief's tool routes and in the Boss's board actions. The brief for each stage lives in code with a test per stage (the prototype's `STAGES` block, made real).
- **D3. Boards are real records.** The OKR draft is a `goals` row with `status = 'draft'` plus `key_results` rows. "That's right, Chief" moves the goal to `active`. The team proposal is an `approvals` row of kind `org_proposal` with subject `{kind: "org_proposal", hires: [...], budgetCents}`; agents are created **on approval**, so a decline leaves no retired agent behind (the spec's complaint about today's hire flow).
- **D4. Anything a button does, the Boss can say.** Only two board buttons act directly: *That's right, Chief* (agree) and *Approve the team* (approve). *Bench*, *Make it smaller* and *Decline* send a comment, so the Chief re-plans in words and the thread stays the record. A target stepper patches the key result and the next prompt sees the edit.
- **D5. Teams and template roles are data, not new agent roles.** `AGENT_ROLES` gains exactly one value, `chief_of_staff`. Template roles (Showrunner, Channel Analyst, …) are hires with role `general`, a custom title, and a composed charter. The `teams` table is deferred to P10b (it is needed for the scoreboard, not for the orientation).
- **D6. The supervisor machinery stays and the Chief inherits it.** The sweep pages agents whose **role** is `supervisor` or `chief_of_staff` (today it keys on the permissions preset, which the settings page does not; both now agree on role). The after-hire skill grant and the heartbeat preset apply to both roles. Renaming the supervisor settings page is P10d.
- **D7. Cost control for a long conversation.** The Chief's prompt renders the last 12 thread comments plus the orientation state block, instead of the 30 other agents get. The harness session carries the rest.
- **D8. Existing companies are untouched.** Companies with a CEO keep it; `company_onboarding.ceo_agent_id` becomes nullable and gains `chief_agent_id` and `conversation_task_id`. Nothing is migrated into a Chief.
- **D9. The Chief's words always land as a comment.** Two belts: the charter and every stage brief tell her to answer the Boss with `add_comment` on the conversation task; and the executor, when a run's task has `conversationAgentId` set and the run posted no comment, writes the run's final `assistant` text as a comment by the agent (today nothing does this; `conversations.setState` has no callers). Without the second belt a reply she wrote but did not post would vanish.
- **D10. Deliberate narrowings of the spec, for this plan only.** Key-result owners fill in on approval of the team, not when the proposal lands (the agents do not exist until approval). The proposal board offers Bench and Decline, not rename-a-role or edit-a-mission; those are a message to the Chief. The OKR board's digit flag is informational (no one-click "move it down"); the Boss tells the Chief in words and she redrafts. The proposal is not linked to the conversation task, so no "waiting on approval" sentence sits over the home; the inbox row comes from the approvals list.
- **D12. Four roles per template, by design.** The spec's Video Production list also names an Editor/Producer and the Social Media list a Voice & Positioning Writer. P10a ships four roles per template (lead plus three) so a Manager-level first team stays at three or four hires; the Chief folds editing into the Showrunner's brief and voice into the Head of Audience's. Adding the fifth role is a data change when Director scope (P10c) arrives.
- **D11. No timer during orientation.** The Chief is hired with `heartbeat.intervalSec = 0`; `onTeamApproved` sets the role's working heartbeat (900 s, never skip). Otherwise the scheduler would wake her every fifteen minutes with an empty thread while the Boss is typing.

## File structure

New:
- `packages/shared/src/api/key-results.ts` — `KeyResult`, `KeyResultCreate`, `KeyResultPatch`, `KeyResultList`.
- `packages/shared/src/api/chief.ts` — `OrientationStage`, `ChiefState`, `OkrDraft`, `OrgProposalSubject`, `OrgProposalRequest`.
- `packages/shared/src/domain/teams.ts` — `TEAM_TEMPLATES`, `composeHireCharter`.
- `packages/db/migrations/0053_chief_of_staff.sql` (+ snapshot + journal entry), generated.
- `apps/server/src/repos/key-results.ts`, `apps/server/src/services/key-results.ts`, `apps/server/src/routes/key-results.ts`.
- `apps/server/src/services/orientation.ts` — the stage machine and `GET /companies/{id}/chief` data.
- `apps/server/src/onboarding/orientation-brief.ts` — the per-stage brief rendered into the prompt.
- `apps/server/src/onboarding/assets/chief-charter.md`, `chief-greeting.md`.
- `apps/server/src/routes/chief.ts` — operator routes; `apps/server/src/routes/agent-chief.ts` — the Chief's tool routes.
- `apps/server/src/services/org-proposals.ts` — approve/decline of an `org_proposal`.
- `apps/web/src/app/[locale]/c/[slug]/page.tsx` — the home.
- `apps/web/src/components/chief/{chief-home.tsx, transcript.tsx, composer.tsx, starters.tsx, okr-board.tsx, team-board.tsx, live-reply.tsx}` and tests.
- `apps/web/src/lib/api/chief.ts`, `apps/web/src/lib/api/key-results.ts`.

Modified (exact spots named in the tasks): `packages/shared/src/domain/roles.ts`, `packages/shared/src/domain/claims.ts`, `packages/shared/src/api/goals.ts`, `packages/shared/src/api/approvals.ts`, `packages/shared/src/api/onboarding.ts`, `packages/shared/src/tool-labels.ts`, `packages/db/src/schema.ts`, `apps/server/src/services/onboarding.ts`, `apps/server/src/services/supervisor.ts:186`, `apps/server/src/services/approvals.ts`, `apps/server/src/services/inbox.ts`, `apps/server/src/runtime/prompt.ts`, `apps/server/src/runtime/executor.ts`, `apps/server/src/app.ts:519-525`, `apps/server/src/auth/agent-surface.ts`, `apps/server/src/auth/capability-table.ts`, `packages/agent-mcp/src/catalog.ts`, `apps/web/src/components/onboarding/wizard.tsx:71`, `apps/web/src/app/[locale]/page.tsx:17,27`, `apps/web/src/components/approvals/approval-subject.tsx`, `apps/web/src/components/supervisor/supervisor-page.tsx:36`, `apps/web/src/messages/en.json`, `scripts/seed-demo-company.mjs`.

## Standing rules (from the roadmap and RESUME; they apply to every task)

- Commits by Chris Latimer only, via `git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>`; no AI trailer of any kind. Never commit `.env`.
- Never `pnpm db:reset`. Dev DB is on 5440. Never kill a process you did not start.
- Server vitest shards run sequentially and alone, in the foreground: `NODE_OPTIONS=--max-old-space-size=3072 npx vitest run --shard=k/3 --maxWorkers=2`.
- Nothing imports from `"vitest"`; globals are on.
- New write routes must appear in `apps/server/src/auth/capability-table.ts` or `capability-table.test.ts` fails. New agent-reachable routes must appear in `apps/server/src/auth/agent-surface.ts`.
- New `hos_*` tools need a `COMPANY` label in `packages/shared/src/tool-labels.ts` and an entry in `packages/agent-mcp/src/catalog.test.ts`'s ordered list.
- Every enum value added in `packages/shared` needs the matching `ALTER TYPE` in the migration; `packages/db/src/migrate.test.ts` compares them.
- **After any merge that touches a migration:** `pnpm db:migrate` on the dev database, then create a company through the wizard and watch its first run finish, before reporting. This plan has one migration and the walk is Task 16.

---

### Task 1: the `chief_of_staff` role, preset, heartbeat and the one migration

**Files:**
- Modify: `packages/shared/src/domain/roles.ts` (`AGENT_ROLES` :16, `AGENT_ROLE_NAMES`, `AGENT_ROLE_TITLES`, `AGENT_ROLE_HEARTBEATS` :58, `AGENT_ROLE_CHARTERS`, `AGENT_ROLE_CAPABILITIES`)
- Modify: `packages/shared/src/domain/claims.ts` (`CLAIMS`, `TRUST_PRESETS` :41, `PRESET_CLAIMS`)
- Modify: `packages/db/src/schema.ts` (enums at :39 `agent_role`, `goal_status`, `approval_kind` :104; tables below)
- Create: `packages/db/migrations/0053_chief_of_staff.sql`, `meta/0053_snapshot.json`, journal entry
- Test: `packages/shared/src/domain/roles.test.ts`, `packages/shared/src/domain/claims.test.ts`, `packages/db/src/migrate.test.ts` (existing drift probe)

This task carries **every** schema change of the plan in one migration, so the dev database is migrated once and the walk rule fires once. Later tasks add code against these columns.

- [ ] **Step 1: Write the failing tests**

In `packages/shared/src/domain/roles.test.ts` add:

```ts
it("has a chief of staff who is called Chief and looks on a timer", () => {
  expect(AGENT_ROLES).toContain("chief_of_staff");
  expect(AGENT_ROLE_NAMES.chief_of_staff).toBe("Chief");
  expect(AGENT_ROLE_TITLES.chief_of_staff).toBe("Chief of Staff");
  expect(AGENT_ROLE_HEARTBEATS.chief_of_staff).toEqual({ intervalSec: 900, skipTimerWhenNoActionableWork: false });
  expect(AGENT_ROLE_CHARTERS.chief_of_staff).toContain("Boss");
});
```

In `packages/shared/src/domain/claims.test.ts` add:

```ts
it("gives the chief of staff the supervisor's claims plus the two desk claims", () => {
  const chief = new Set(PRESET_CLAIMS.chief_of_staff);
  for (const claim of PRESET_CLAIMS.supervisor) expect(chief.has(claim)).toBe(true);
  expect(chief.has("objectives:write")).toBe(true);
  expect(chief.has("org:propose")).toBe(true);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd packages/shared && npx vitest run src/domain/roles.test.ts src/domain/claims.test.ts`
Expected: FAIL (property `chief_of_staff` does not exist).

- [ ] **Step 3: Add the role and preset**

`roles.ts`: append `"chief_of_staff"` to `AGENT_ROLES`; `AGENT_ROLE_NAMES.chief_of_staff = "Chief"`; `AGENT_ROLE_TITLES.chief_of_staff = "Chief of Staff"`; `AGENT_ROLE_HEARTBEATS.chief_of_staff = { intervalSec: 900, skipTimerWhenNoActionableWork: false }`; `AGENT_ROLE_CAPABILITIES.chief_of_staff = { webAccess: false }`; `AGENT_ROLE_CHARTERS.chief_of_staff` is built with the file's `charter(role, owns)` helper (so it carries `# Chief of Staff` and `## How you work`, which `roles.test.ts:8-12` requires of every charter) with owns = ["the objectives the Boss sets", "the team that owns the numbers", "supervision of the company"]. Task 6 overrides it with the rendered asset at hire time. Update `roles.test.ts:5`, which asserts the exact `AGENT_ROLES` array and says "thirteen presets" in its title.

`apps/server/src/services/trust.ts:85` keys low-trust handling on the preset: `if (next.preset === "standard" || next.preset === "supervisor") next.boundary = null;` — add `chief_of_staff` or the Chief gets a low-trust boundary.

`claims.ts`: add `"objectives:write"` and `"org:propose"` to `CLAIMS` (alphabetical with the rest); add `"chief_of_staff"` to `TRUST_PRESETS`; `PRESET_CLAIMS.chief_of_staff = [...PRESET_CLAIMS.supervisor, "objectives:write", "org:propose"]` (write the list out; the object is `as const`-shaped, so spread into a fresh literal in the same style as the others).

- [ ] **Step 4: Schema changes, all of them**

In `packages/db/src/schema.ts`:
- `agent_role` enum: add `"chief_of_staff"`.
- `goal_status` enum: add `"draft"`.
- `approval_kind` enum: add `"org_proposal"`.
- `task_activity_kind` enum (:48-79): add `"key_result_edited"`. Mind the rule `migrate.test.ts:283-295` enforces: nothing else in this migration may use the new label.
- New table after `goals`:

```ts
export const keyResults = hos.table(
  "key_results",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    goalId: uuid("goal_id").notNull().references(() => goals.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    metric: text("metric").notNull(),
    unit: text("unit").notNull().default("count"),
    current: numeric("current", { precision: 20, scale: 4 }).notNull().default("0"),
    target: numeric("target", { precision: 20, scale: 4 }).notNull(),
    dueDate: date("due_date").notNull(),
    ownerKind: actorKind("owner_kind"),
    ownerId: uuid("owner_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("key_results_goal_idx").on(t.goalId), actorPair("key_results_owner_pair", t.ownerKind, t.ownerId)],
);
```

- New table after `companyOnboarding`:

```ts
export const orientationStage = hos.enum("orientation_stage", ["objective", "details", "okr", "team_pending", "team", "running", "complete"]);
export const chiefOrientations = hos.table("chief_orientations", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  chiefAgentId: uuid("chief_agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  conversationTaskId: uuid("conversation_task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  stage: orientationStage("stage").notNull().default("objective"),
  questionsAsked: integer("questions_asked").notNull().default(0),
  draftGoalId: uuid("draft_goal_id").references(() => goals.id, { onDelete: "set null" }),
  proposalApprovalId: uuid("proposal_approval_id").references(() => approvals.id, { onDelete: "set null" }),
  agreedAt: tz("agreed_at"),
  completedAt: tz("completed_at"),
  updatedAt: updatedAt(),
});
```

- `companyOnboarding`: make `ceoAgentId` nullable (drop `.notNull()`), add `chiefAgentId: uuid("chief_agent_id").references(() => agents.id, { onDelete: "cascade" })` and `conversationTaskId: uuid("conversation_task_id").references(() => tasks.id, { onDelete: "set null" })`.

- [ ] **Step 5: Generate the migration**

Run: `cd packages/db && npx drizzle-kit generate --name chief_of_staff`
Expected: `migrations/0053_chief_of_staff.sql`, `migrations/meta/0053_snapshot.json`, and a new `_journal.json` entry (idx 53). Open the SQL and confirm it contains four `ALTER TYPE … ADD VALUE`, two `CREATE TABLE`, and the `company_onboarding` alterations, and nothing dropped.

- [ ] **Step 6: Run the tests**

Run: `cd packages/shared && npx vitest run` then `cd packages/db && HOS_DATABASE_URL=<p4b test url from scratchpad/w9env.sh> npx vitest run`
Expected: PASS, including the drift probe and the enum comparison in `migrate.test.ts`.

- [ ] **Step 7: Commit**

```
feat(model): the chief_of_staff role, key results, orientation state, one migration
```

---

### Task 2: key results, shared shapes and server CRUD

**Files:**
- Create: `packages/shared/src/api/key-results.ts`; export from `packages/shared/src/api/index.ts`
- Modify: `packages/shared/src/api/goals.ts` (`GoalStatus` gains `"draft"`; `GoalDetail` gains `keyResults: z.array(KeyResult)`)
- Create: `apps/server/src/repos/key-results.ts`, `apps/server/src/services/key-results.ts`, `apps/server/src/routes/key-results.ts`
- Modify: `apps/server/src/services/goals.ts` (`get` includes key results), `apps/server/src/app.ts` (mount), `apps/server/src/auth/capability-table.ts`
- Test: `apps/server/src/routes/key-results.test.ts`, `packages/shared/src/api/key-results.test.ts`

- [ ] **Step 1: Shared shapes**

```ts
// packages/shared/src/api/key-results.ts
import { z } from "zod";
import { Actor } from "./actors";
import { Id } from "../domain/slug";

export const KeyResultUnit = z.enum(["count", "%", "/wk", "/mo", "usd"]);
export const KeyResult = z
  .object({
    id: Id,
    goalId: Id,
    position: z.number().int().min(0),
    metric: z.string().trim().min(1).max(60),
    unit: KeyResultUnit,
    current: z.number(),
    target: z.number().positive(),
    dueDate: z.iso.date(),
    owner: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "KeyResult" });
export type KeyResult = z.infer<typeof KeyResult>;

export const KeyResultCreate = KeyResult.pick({ metric: true, unit: true, current: true, target: true, dueDate: true }).partial({ current: true }).meta({ id: "KeyResultCreate" }); // the spec: not saveable without a number and a date
export const KeyResultPatch = KeyResultCreate.partial().extend({ owner: Actor.nullable().optional() }).strict().meta({ id: "KeyResultPatch" });
export const KeyResultList = z.object({ items: z.array(KeyResult) }).meta({ id: "KeyResultList" });
```

Test in `key-results.test.ts`: a target of `0` is rejected; a create without `dueDate` is rejected; `KeyResultPatch` is strict (an unknown key fails).

- [ ] **Step 2: Failing route test**

```ts
// apps/server/src/routes/key-results.test.ts
let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

it("lists, adds, edits and removes key results under a goal, in position order", async () => {
  const company = await createCompany(ctx);
  const goal = await createGoal(ctx, company.id, { title: "Become the channel runners come back to" });
  const a = await ctx.request("POST", `/api/v1/companies/${company.id}/goals/${goal.id}/key-results`, { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01" });
  expect(a.status).toBe(201);
  const b = await ctx.request("POST", `/api/v1/companies/${company.id}/goals/${goal.id}/key-results`, { metric: "Videos published", unit: "count", target: 12, dueDate: "2027-01-15" });
  const list = await ctx.request("GET", `/api/v1/companies/${company.id}/goals/${goal.id}/key-results`);
  expect(list.body.items.map((k: { metric: string }) => k.metric)).toEqual(["Subscribers", "Videos published"]);
  const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}/key-results/${a.body.id}`, { target: 2000 });
  expect(patched.body.target).toBe(2000);
  expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/key-results/${b.body.id}`)).status).toBe(204);
  expect((await ctx.request("GET", `/api/v1/companies/${company.id}/goals/${goal.id}`)).body.keyResults).toHaveLength(1);
});

it("refuses more than three key results on one goal", async () => { /* three creates 201, the fourth 409 */ });
```

- [ ] **Step 3: Run to see it fail** — `npx vitest run src/routes/key-results.test.ts` (404 on the route).

- [ ] **Step 4: Implement**

Repo: `insertKeyResult`, `listKeyResults(executor, companyId, goalId)` ordered by `position, created_at`, `findKeyResult`, `updateKeyResult`, `deleteKeyResult`, `toKeyResult(row)` (numeric columns come back as strings; `Number()` them). Service: `list`, `create` (position = count; throw `ConflictError("A goal carries at most three key results")` at three), `patch`, `remove`, `setOwner`. Routes under tag `Key results`: `GET|POST /companies/{companyId}/goals/{goalId}/key-results`, `PATCH|DELETE /companies/{companyId}/key-results/{id}`. Capability table rows: `["POST","goals/{goalId}/key-results","goals:write"]`, `["PATCH","key-results/{id}","goals:write"]`, `["DELETE","key-results/{id}","goals:write"]`. `goals.get` adds `keyResults`.

- [ ] **Step 5: Run the tests** — both files PASS; `capability-table.test.ts` PASS.

- [ ] **Step 6: Commit** — `feat(goals): key results, three per goal, with owners`

---

### Task 3: the orientation state machine

**Files:**
- Create: `packages/shared/src/api/chief.ts`
- Create: `apps/server/src/services/orientation.ts`
- Test: `apps/server/src/services/orientation.test.ts`

- [ ] **Step 1: Shared shapes**

```ts
// packages/shared/src/api/chief.ts
export const OrientationStage = z.enum(["objective", "details", "okr", "team_pending", "team", "running", "complete"]);
export const ChiefState = z.object({
  chief: Agent,
  conversationTaskId: Id,
  stage: OrientationStage,
  draftGoal: GoalDetail.nullable(),       // the OKR board, with keyResults
  proposal: Approval.nullable(),          // the open org_proposal, subject rendered by the web
  liveRunId: Id.nullable(),               // the Chief's running run on the conversation task, for the typing stream
}).meta({ id: "ChiefState" });
```

- [ ] **Step 2: Failing service test**

Transitions to assert, each its own `it`:
- `create(tx, {companyId, chiefAgentId, conversationTaskId})` starts at `objective`.
- `onBossMessage(companyId, text)`: `objective → details` unless the text ends with `?`; in `details` increments `questionsAsked`.
- `onDraft(companyId, goalId)`: any stage in `objective|details|okr` → `okr`, records `draftGoalId`; in `team_pending|team` throws `ConflictError` ("the objective is agreed; ask the Boss before reopening it").
- `onAgreed(companyId)`: `okr → team_pending`, sets `agreedAt`, flips the goal to `active`; from any other stage throws.
- `onProposal(companyId, approvalId)`: `team_pending|team → team`.
- `onTeamApproved(companyId)`: `team → running`.
- `complete(companyId)`: `running → complete`, sets `completedAt`.
- `state(companyId)`: returns `ChiefState` (joins the agent, the draft goal detail, the pending proposal, the live run via `runs.live` filtered by task).

- [ ] **Step 3: Run to fail** — module missing.

- [ ] **Step 4: Implement** `createOrientationService({ db, goals, keyResults, approvals, runs, agents })` with the functions above; every transition is a single `UPDATE … WHERE company_id = $1 AND stage = ANY($2)` and throws `ConflictError` when zero rows change, so two tool calls racing cannot both win.

- [ ] **Step 5: Wire it.** In `apps/server/src/app.ts`, construct `orientation` after `runs` (from `runtime/runs.ts`), `goals`, `keyResults`, `approvals` and `agents` exist, and hand it to the executor deps as `orientation` and to the route factories of Tasks 7 and 9. `onTeamApproved` also patches the Chief's heartbeat to `AGENT_ROLE_HEARTBEATS.chief_of_staff` (D11).

- [ ] **Step 6: Run** — PASS.

- [ ] **Step 7: Commit** — `feat(chief): the orientation stage machine`

---

### Task 4: the Chief's charter and the per-stage brief in the prompt

**Files:**
- Create: `apps/server/src/onboarding/assets/chief-charter.md`, `apps/server/src/onboarding/assets/chief-greeting.md`
- Create: `apps/server/src/onboarding/orientation-brief.ts`
- Modify: `apps/server/src/onboarding/assets.ts` (load the two files; `renderChiefCharter({ companyName })`, `renderChiefGreeting()`)
- Modify: `apps/server/src/runtime/prompt.ts` (`PromptInput.orientation?: { stage, questionsAsked, draft, proposal, recentEdits }`; render `## Orientation` right after `## Why you were woken`)
- Modify: `apps/server/src/runtime/executor.ts` `buildContext()` (:238-338): when `agent.role === "chief_of_staff"` and an orientation row exists and is not `complete`, attach `orientation`; the thread slice at `:328` becomes `thread.slice(orientation ? -12 : -30)`. In `finalize()` (`:342`), when `task.conversationAgentId` is set, `result.failureCode === null`, `result.summary?.trim()` is non-empty and the run posted no comment, insert `result.summary` as a comment by the agent (D9) **before** `countEffects` at `:351` so it counts as an effect. (`result.summary` is the adapter's last assistant text; the fake adapter answers "Done.", so a failed or scripted run must not land as a Chief line, hence the guards.)
- Test: `apps/server/src/onboarding/orientation-brief.test.ts`, `apps/server/src/runtime/prompt.test.ts`, `apps/server/src/onboarding/assets.test.ts`

- [ ] **Step 1: The charter asset.** `chief-charter.md`:

```
# Chief of Staff of {{companyName}}

You are Chief, the chief of staff. The person you talk to is the Boss: your boss. You work for them. Call them "Boss"; they call you "Chief".

Your job: the Boss sets objectives, and you drive them. You turn each objective into key results, build the team that owns those numbers, watch the numbers move, act within your limits when work stalls, and come back to the Boss only for decisions a boss should make. You never do line work yourself.

## How you speak
You talk to the Boss by posting a comment on your conversation task with `add_comment`; words you do not post are never seen. Two to four short sentences. Warm, sharp, plain. No bullet points, no headers, no markdown in a conversation. Never invent progress or results. Every wait gets a sentence and an estimate.

## The desk
Boards go on the Boss's desk through tools, never as lists in prose: `draft_okr` for the objective and key results, `propose_team` for the team. An objective is one sentence with no digits; every key result has a metric, a current value, a target with digits, a unit and a date. Owners are empty until a team is proposed.

## Supervising
Once a team is running you are its supervisor. Read `company_status` on your timer, name what is stuck, fix what your limits allow, ask the Boss about the rest, and record what you did with `record_finding`.
```

`chief-greeting.md` carries the three fixed lines, one per paragraph: the greeting, the excitement line, and the explanation paragraph exactly as the spec's step 2 (with the two starter objectives named in prose).

- [ ] **Step 2: Failing brief tests**

```ts
describe("orientationBrief", () => {
  it("teaches the frame and forbids drafting at the objective stage", () => {
    const b = orientationBrief({ stage: "objective", questionsAsked: 0, draft: null, proposal: null, recentEdits: [] });
    expect(b).toMatch(/Do not draft key results yet/);
    expect(b).toMatch(/Use LinkedIn to advance my career/);
  });
  it("forces a draft after two questions", () => {
    expect(orientationBrief({ stage: "details", questionsAsked: 2, draft: null, proposal: null, recentEdits: [] })).toMatch(/draft now/i);
  });
  it("never mentions a team before the OKR is agreed", () => {
    for (const stage of ["objective", "details", "okr"] as const) expect(orientationBrief({ stage, questionsAsked: 0, draft: null, proposal: null, recentEdits: [] })).not.toMatch(/propose_team/);
  });
  it("tells the Chief to explain how work gets done, then propose, once agreed", () => {
    expect(orientationBrief({ stage: "team_pending", questionsAsked: 0, draft: null, proposal: null, recentEdits: [] })).toMatch(/small team of AI agents.*propose_team/s);
  });
  it("renders the board state and the Boss's edits", () => {
    const b = orientationBrief({ stage: "okr", questionsAsked: 1, draft: { objective: "Become the channel runners come back to", keyResults: [{ metric: "Subscribers", current: 0, target: 1000, unit: "count", dueDate: "2027-04-01", owner: null }] }, proposal: null, recentEdits: ["Subscribers target now 2,000"] });
    expect(b).toMatch(/Subscribers/); expect(b).toMatch(/2,000/);
  });
});
```

- [ ] **Step 3: Run to fail.**

- [ ] **Step 4: Implement `orientationBrief(input): string`** as the prototype's `STAGES` block in prose, one paragraph per stage, followed by `Current state (JSON):` with the draft, the proposal's hires (name, role, benched), and `recentEdits`. The `running` stage carries the spec's Go line verbatim ("Approved. I'm briefing the team now…") and says to offer the first week; `complete` returns `""`. A proposal whose `templateKey` is null is described as "custom" in the state block.

Wire into `prompt.ts` after the wake section:

```ts
if (input.orientation) {
  lines.push("", "## Orientation", "You are walking the Boss through a fixed progression: objective, then key results, then agreement, then the team, then go. Never skip, reorder, or ask the Boss to pick a team.", orientationBrief(input.orientation));
}
```

Executor: `deps.orientation?.forPrompt(companyId)` returns the input or `null`; recent edits come from `task_activity` rows of kind `key_result_edited` (Task 9 writes them) in the last hour.

- [ ] **Step 5: Run** — brief, prompt and assets tests PASS.

- [ ] **Step 6: Commit** — `feat(chief): the charter, the greeting, and a staged brief in the prompt`

---

### Task 5: templates as data and charter composition

**Files:**
- Create: `packages/shared/src/domain/teams.ts`, test `teams.test.ts`

- [ ] **Step 1: Failing test**

```ts
it("ships two templates whose roles are media roles that each name a key result to own", () => {
  expect(Object.keys(TEAM_TEMPLATES).sort()).toEqual(["social_media", "video_production"]);
  for (const t of Object.values(TEAM_TEMPLATES)) {
    expect(t.roles.length).toBeGreaterThanOrEqual(3);
    expect(t.roles.filter((r) => r.lead)).toHaveLength(1);
    for (const r of t.roles) { expect(r.charter).not.toMatch(/software|engineer/i); expect(r.ownsHint.length).toBeGreaterThan(0); }
  }
});
it("composes a charter from the role, the objective and the mission, in that order", () => {
  const c = composeHireCharter({ roleTitle: "Channel Analyst", roleCharter: "You study what is winning…", objective: "Become the channel runners come back to", mission: "Owns Subscribers: 0 → 1,000 by April." });
  expect(c.indexOf("Channel Analyst")).toBeLessThan(c.indexOf("Become the channel"));
  expect(c.indexOf("Become the channel")).toBeLessThan(c.indexOf("Owns Subscribers"));
});
```

- [ ] **Step 2–3: Fail, then implement.** `TEAM_TEMPLATES: Record<"video_production" | "social_media", { name, starterObjective, roles: { key, title, lead?, charter, ownsHint, tools: ("browser")[] }[] }>` with the spec's roles (Showrunner, Channel Analyst, Writer, Thumbnail & Title Lead; Head of Audience, Platform Analyst, Community Manager, Scheduler). `composeHireCharter` returns `# ${roleTitle}\n\n${roleCharter}\n\n## The objective you serve\n${objective}\n\n## Your mission\n${mission}\n\n${HOW_YOU_WORK}` reusing `HOW_YOU_WORK` from `roles.ts` (export it).

- [ ] **Step 4: Run; commit** — `feat(shared): team templates as data and composed charters`

---

### Task 6: onboarding hires the Chief and opens the conversation

**Files:**
- Modify: `packages/shared/src/api/onboarding.ts` (`OnboardingRequest.ceoName` removed; `OnboardingResult = { changed, chief: AgentHired, conversationTaskId: Id }` (the 201 carries the Chief's standing API key, as today's `ceo` did, so a test or a CLI can speak as her; `apiKey` is optional on the idempotent 200); keep `ceo/goal/project/task` as `.optional()` for one release so an old web build still parses a repeat)
- Modify: `apps/server/src/services/onboarding.ts` (whole `finish`)
- Modify: `apps/server/src/app.ts:519-525` (`afterHireRef`: `if (agent.role !== "supervisor" && agent.role !== "chief_of_staff") return;`)
- Modify: `apps/server/src/services/agents.ts` `hireWithin` (the preset default at :261) — when `input.role === "chief_of_staff"` and no permissions are given, default `permissions.preset = "chief_of_staff"` (the supervisor role must already do the equivalent; mirror it)
- Modify: `apps/server/src/services/tasks.ts` `createWithin` :347 — the `silentAssign` option (D1)
- Modify: `apps/server/src/services/conversations.ts` `board()` :130-141 — talk to the company's `chief_of_staff` when there is one, else the CEO as today
- Test: `apps/server/src/services/onboarding.test.ts` (rewrite), `apps/web/src/test/fixtures.ts:609 onboardingResult()`

- [ ] **Step 1: Failing tests**

```ts
it("hires a Chief of Staff, opens her conversation, posts the greeting, and creates no CEO, goal, project or task of work", async () => {
  const company = await createCompany(ctx);
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/onboarding`, { harness: { kind: "fake" } });
  expect(res.status).toBe(201);
  expect(res.body.chief.role).toBe("chief_of_staff");
  expect(res.body.chief.name).toBe("Chief");
  const agents = await ctx.request("GET", `/api/v1/companies/${company.id}/agents`);
  expect(agents.body.items.map((a: { role: string }) => a.role)).toEqual(["chief_of_staff"]);
  const thread = await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${res.body.conversationTaskId}/thread`);
  const comments = thread.body.items.filter((i: { type: string }) => i.type === "comment"); // the thread also carries the `created` activity row
  expect(comments[0].comment.body).toMatch(/^Hi, Boss\. I'm your chief of staff\. You can call me Chief\./);
  expect(comments).toHaveLength(3);
  expect((await ctx.request("GET", `/api/v1/companies/${company.id}/goals`)).body.items).toHaveLength(0);
  expect(await wakesFor(ctx, company.id, res.body.chief.id)).toHaveLength(0); // the Boss speaks first (D1)
  expect(res.body.chief.heartbeat.intervalSec).toBe(0); // no timer during orientation (D11)
});
it("repeats idempotently", async () => { /* second POST is 200 with changed: false and the same ids */ });
it("grants the chief the supervising skill and the chief_of_staff preset", async () => { /* skills list contains supervising-the-company with the chief; agent.permissions.preset === "chief_of_staff" */ });
```

- [ ] **Step 2: Run to fail.**

- [ ] **Step 3: Rewrite `finish`:** inside the existing transaction under `lockCompany`: `agents.hireWithin(tx, companyId, { role: "chief_of_staff", name: "Chief", title: AGENT_ROLE_TITLES.chief_of_staff, charter: renderChiefCharter({ companyName }), status: "active", reportsToAgentId: null, harness }, actor)` then patch its heartbeat to `intervalSec: 0` (D11); `tasks.createWithin(tx, …, { silentAssign: true })` (add the option: skip the `assigned` wake at `tasks.ts:347`, still write the `created` activity) a task titled `"Chief of Staff"` with `status: "in_review"`, `priority: 0`, assignee the Chief, no project/goal, then set the conversation triple (`conversationAgentId`, `conversationUserId = actor.id`, `conversationState: "waiting"`) as `conversations.open` does (factor a `markConversation(tx, taskId, agentId, userId)` helper into `conversations.ts` and call it from both places); `insertComment` the three greeting paragraphs as three comments authored by the Chief, **without** enqueuing a wake (use the repo insert, not `tasks.comment`); `orientation.create(tx, …)`; write `company_onboarding` with `chiefAgentId`, `conversationTaskId`, `harnessKind`, `ceoAgentId: null`. Remove the CEO/goal/project/`ONB-1` creation and the `renderFirstTaskBrief`/`renderGreeting` calls; delete `first-task.md`, `greeting.md`, `ceo-charter.md` and their tests (the CEO role itself stays for hand hires).

- [ ] **Step 4: Run** — onboarding tests PASS; `assets.test.ts` updated.

- [ ] **Step 5: Commit** — `feat(onboarding): a company starts with its Chief of Staff and her conversation`

---

### Task 7: the Chief's tool routes (`draft_okr`, `mark_okr_agreed`, `propose_team`)

**Files:**
- Create: `apps/server/src/routes/agent-chief.ts`
- Modify: `packages/shared/src/api/chief.ts` (`OkrDraft`, `OrgProposalRequest`), `packages/shared/src/api/approvals.ts` (`ApprovalKind` gains `"org_proposal"`; `ApprovalSubject` gains the member below; `ApprovalCreate` excludes it like `hire_agent`)
- Modify: `apps/server/src/auth/agent-surface.ts` (nothing: `ALL /api/v1/agents/me/*` already covers it; add a test line asserting the three paths match)
- Test: `apps/server/src/routes/agent-chief.test.ts`

Subject:

```ts
z.object({
  kind: z.literal("org_proposal"),
  objective: z.string().trim().min(1).max(160),
  budgetCents: z.number().int().min(0),
  templateKey: z.string().trim().max(40).nullable().default(null), // as built: the team's template once, null for a custom team; per-hire keys stay for mixed teams
  hires: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(120),
    templateKey: z.string().trim().max(40).nullable().default(null),
    roleKey: z.string().trim().max(40).nullable().default(null),
    lead: z.boolean().default(false),
    mission: z.string().trim().min(1).max(600),
    ownsKeyResultId: Id.nullable().default(null),
  })).min(2).max(4),
})
```

- [ ] **Step 1: Failing route tests** (agent principal via `asAgent(chief.apiKey)` from fixtures; add to `apps/server/src/test/fixtures.ts`: `aChiefCompany(ctx)` runs onboarding with the fake harness and returns `{ company, chief, conversationTaskId }` with the chief's api key read from the 201 onboarding response (`chief.apiKey`); `aChiefCompanyWithAgreedOkr(ctx)` adds a `draft_okr` and an agree through the chief's key; `proposeDefaultTeam(ctx, chief, draft)` posts the video template's four hires):

```ts
it("draft_okr writes a draft goal with key results and moves the orientation to okr", async () => {
  const { company, chief } = await aChiefCompany(ctx);
  const res = await ctx.request("POST", "/api/v1/agents/me/okr-drafts", { objective: "Become the channel runners come back to", keyResults: [{ metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01" }] }, asAgent(chief.apiKey));
  expect(res.status).toBe(201);
  expect(res.body.goal.status).toBe("draft");
  expect((await ctx.request("GET", `/api/v1/companies/${company.id}/chief`)).body.stage).toBe("okr");
});
it("draft_okr rejects an objective with digits and a key result without a target", …);
it("draft_okr replaces an earlier draft rather than adding a second goal", …);
it("mark_okr_agreed flips the goal to active and the stage to team_pending", …);
it("propose_team is refused before agreement and opens an org_proposal approval after it", async () => {
  // before: 409 with "The Boss has not agreed the objective yet"
  // after agree: 201; approvals list has one pending org_proposal whose subject.hires has 4 entries; stage === "team"
});
it("a non-chief agent is refused with 403 even with the claim", …); // role check, not only claim
```

- [ ] **Step 2: Run to fail.**

- [ ] **Step 3: Implement** `routes/agent-chief.ts` with three routes, each `trust.requireClaims(principal, ["objectives:write"])` or `["org:propose"]`, then load the agent by `principal.agentId` (the agent principal in `auth/current-actor.ts` carries no role) and answer 403 unless `agent.role === "chief_of_staff"`; write that as a small `requireChief(deps, principal)` helper in the route file:
- `POST /api/v1/agents/me/okr-drafts` — in one tx: if the orientation has a `draftGoalId`, delete its key results and update title/description; else `goals.createWithin` with `status: "draft"`, slug from the title; create the key results; `orientation.onDraft`; return `{ goal: GoalDetail }`. Validation: objective `^\D*$` (no digits), two or three key results (the spec's step 3).
- `POST /api/v1/agents/me/okr-drafts/agree` — `orientation.onAgreed`.
- `POST /api/v1/agents/me/org-proposals` — requires stage `team_pending|team`; validates each `ownsKeyResultId` belongs to the draft goal; `approvals.createWithin(tx, companyId, { kind: "org_proposal", title: "Team proposal", rationale, payload: { goalId, conversationTaskId }, subject, taskIds: [] }, { kind: "agent", id })` (not linked to the conversation task, D10); `orientation.onProposal`; if a previous proposal is pending, cancel it first (one open proposal at a time).

- [ ] **Step 4: Run** — PASS, plus `agent-surface.test.ts` and `capability-table.test.ts` (agent routes are not company routes, so no table rows).

- [ ] **Step 5: Commit** — `feat(chief): the desk tools' routes: draft the OKR, agree it, propose the team`

---

### Task 8: the MCP tools and their labels

**Files:**
- Modify: `packages/agent-mcp/src/catalog.ts` (three `define` entries, placed after `record_finding`, before `api_request`), `packages/agent-mcp/src/catalog.test.ts` (ordered list), `packages/shared/src/tool-labels.ts` (`COMPANY` map), `packages/shared/src/tool-labels.test.ts`

- [ ] **Step 1: Failing tests** — the catalog list test gains `"draft_okr", "mark_okr_agreed", "propose_team"` in order; labels test expects `describeToolCall("mcp__hindsight_os__hos_draft_okr").label === "Put an objective and key results on the desk"`, `"Marked the objective agreed"`, `"Proposed a team"`.

- [ ] **Step 2: Implement.** `draft_okr` (claim `objectives:write`, sideEffect `write`, input `{ objective: z.string(), keyResults: z.array(z.object({ metric, unit, current, target, dueDate })).min(2).max(3) }` (same bounds as the route, so the model never gets a 400 the tool schema allowed), calls `POST /api/v1/agents/me/okr-drafts`); `mark_okr_agreed` (no input); `propose_team` (claim `org:propose`, input = `OrgProposalRequest`'s raw shape). Descriptions say when to use them, in the Chief's terms ("Only after the Boss has agreed the objective").

- [ ] **Step 3: Run** `cd packages/agent-mcp && npx vitest run` and `cd packages/shared && npx vitest run`. **Commit** — `feat(agent-mcp): draft_okr, mark_okr_agreed, propose_team`

---

### Task 9: operator routes for the home and the boards

**Files:**
- Create: `apps/server/src/routes/chief.ts`
- Modify: `apps/server/src/services/key-results.ts` — `patch` writes a `task_activity` row of kind `key_result_edited` (enum value added in Task 1) on the conversation task, params `{ metric, target }`, so Task 4's `recentEdits` has a source
- Modify: `apps/server/src/auth/capability-table.ts`
- Test: `apps/server/src/routes/chief.test.ts`

Routes:
- `GET /api/v1/companies/{companyId}/chief` → `ChiefState` (404 when the company has no orientation row).
- `POST /api/v1/companies/{companyId}/chief/agree` → operator agreement, same transition as the Chief's tool; **idempotent**: if the stage is already `team_pending` or later it answers 200 and posts nothing (the Chief may have agreed through her tool in the run the Boss's words triggered). On a real transition it **enqueues a `commented` wake by posting a comment** authored by the operator: `"That's right, Chief. The objective and key results are agreed. What team do we need to deliver them?"` (so the thread carries it and the Chief answers). Capability `goals:write`.
- `POST /api/v1/companies/{companyId}/chief/messages { body }` → a comment on the conversation task by the operator (thin wrapper over `tasks.comment` so the web never needs the task id). Capability `tasks:write`.

- [ ] **Step 1: Failing tests** — `GET` returns stage `objective`, the chief and the three greeting comments' task id; `messages` creates a comment and a `commented` wake for the Chief (`wakesFor`); `agree` from `okr` returns 200 and the wake exists (`wakesFor(ctx, company.id, chief.id)`); a second `agree` returns 200 and adds no comment; `agree` from `objective` returns 409.

- [ ] **Step 2–3: Fail, implement, run.** Capability rows: `["POST","chief/agree","goals:write"]`, `["POST","chief/messages","tasks:write"]`.

- [ ] **Step 4: Commit** — `feat(chief): the home's routes: state, a message, agreement`

---

### Task 10: the org proposal decision creates the team

**Files:**
- Create: `apps/server/src/services/org-proposals.ts`
- Modify: `apps/server/src/services/approvals.ts` `decide()` (:96-135): when `approval.kind === "org_proposal"`, call `orgProposals.onDecided(tx, approval, next, by, decisionNote)` before the wake; on `rejected`, **also** post the decision note as an operator comment on the conversation task so the Chief is woken with the reason (today a rejection wakes nobody; the spec requires the reason to reach her)
- Modify: `apps/server/src/services/inbox.ts` `buildDecisions` (:69+): an `org_proposal` row gets `sentence: "org_proposal"`, params `{ requester, count: hires.length, objective }`
- Modify: `apps/server/src/services/supervisor.ts:186`: `where(and(eq(agents.status, "active"), inArray(agents.role, ["supervisor", "chief_of_staff"])))`
- Test: `apps/server/src/services/org-proposals.test.ts`, `apps/server/src/services/supervisor.test.ts` (one new case: a chief is paged)

- [ ] **Step 1: Failing tests**

```ts
it("approving an org proposal hires every listed agent active, with a composed charter, reporting to the Chief, owning its key result, and wakes the Chief", async () => {
  const { company, chief, draft } = await aChiefCompanyWithAgreedOkr(ctx); // fixture: onboarding + draft_okr + agree, via the Chief's key
  const proposal = await proposeDefaultTeam(ctx, chief, draft);           // fixture: propose_team with the video template, 4 hires
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/approvals/${proposal.id}/approve`, { decisionNote: "" });
  expect(res.status).toBe(200);
  const agents = (await ctx.request("GET", `/api/v1/companies/${company.id}/agents`)).body.items;
  const hires = agents.filter((a: { role: string }) => a.role === "general");
  expect(hires).toHaveLength(4);
  for (const h of hires) { expect(h.status).toBe("active"); expect(h.reportsToAgentId).toBe(chief.id); expect(h.charter).toContain("## Your mission"); }
  const krs = (await ctx.request("GET", `/api/v1/companies/${company.id}/goals/${draft.goal.id}/key-results`)).body.items;
  expect(krs.every((k: { owner: unknown }) => k.owner !== null)).toBe(true);
  expect((await ctx.request("GET", `/api/v1/companies/${company.id}/chief`)).body.stage).toBe("running");
  expect((await wakesFor(ctx, company.id, chief.id)).at(-1)?.reason).toBe("approval_approved");
});
it("declining creates nobody, keeps the stage at team, and gives the Chief the reason as a comment", …);
it("the inbox row for an org proposal reads as one decision, not four", …);
```

- [ ] **Step 2: Run to fail.**

- [ ] **Step 3: Implement** `onDecided`: for `approved`, for each hire `agents.hireWithin(tx, companyId, { role: "general", name, title, charter: composeHireCharter(...), status: "active", reportsToAgentId: chiefAgentId, harness: chief's harness }, by)`; the template role's charter comes from `TEAM_TEMPLATES[templateKey].roles[roleKey]` when both are set, else a short generic paragraph from the title; `keyResults.setOwner(ownsKeyResultId, { kind: "agent", id })`; `orientation.onTeamApproved`. For `rejected`: nothing created; `orientation` stays `team`; the comment with the reason goes on the conversation task. The hires' first wake is the ordinary `assigned` wake when the Chief delegates a task to them later; approval alone does not start their runs.

- [ ] **Step 4: Wire it.** `orgProposals` is constructed in `app.ts` after `agents`, `keyResults`, `orientation`, `tasks` and before `approvals`, which takes it as a dep (keep the direction `approvals → orgProposals → agents`).

- [ ] **Step 5: Run** — PASS, including the existing approvals, inbox and supervisor suites.

- [ ] **Step 6: Commit** — `feat(chief): approving the team proposal hires the team with missions in their charters`

---

### Task 11: web API hooks and the approval subject renderer

**Files:**
- Create: `apps/web/src/lib/api/chief.ts` (`useChiefState(companyId)` polling every 5 s while a run is live, `useSendToChief`, `useAgreeOkr`), `apps/web/src/lib/api/key-results.ts` (`usePatchKeyResult`)
- Modify: `apps/web/src/components/approvals/approval-subject.tsx` (render `org_proposal`: objective, budget, one row per hire with name, title, lead mark, mission, owned metric)
- Modify: `apps/web/src/components/inbox/decision-row.tsx` + `en.json` `decisions.sentence.org_proposal`: `"{requester} proposes a team of {count} for \"{objective}\""`
- Test: `approval-subject.test.tsx`, `decision-row.test.tsx`

- [ ] Steps: failing render tests → implement → run `npx jest src/components/approvals src/components/inbox` → commit `feat(web): the team proposal reads as one card`.

---

### Task 12: the home: transcript, composer, starters, live reply

**Files:**
- Create: `apps/web/src/app/[locale]/c/[slug]/page.tsx` — server component: fetch `GET /companies/{id}/chief`; 404 → `redirect` to `/c/{slug}/overview` (a company without a Chief keeps today's landing)
- Create: `apps/web/src/components/chief/chief-home.tsx`, `transcript.tsx`, `composer.tsx`, `starters.tsx`, `live-reply.tsx`
- Modify: `apps/web/src/components/nav-items.ts` (a `chief` nav item at the top, labelled from `nav.chief`), `en.json` namespace `chief`
- Test: `chief-home.test.tsx`

Behaviour to assert in the test (with `__hosTestPathname` and mocked hooks):
- Renders the task thread as the transcript: comments by the Chief on the left under "Chief", by the user on the right under "You".
- At stage `objective`, the two starter chips and "Something else" render under the composer; clicking a starter calls `useSendToChief` with that text and the chips disappear; "Something else" focuses the composer.
- While `liveRunId` is set, a "Chief is typing" line renders and `live-reply.tsx` subscribes to `GET …/runs/{id}/events/stream` and appends `assistant` text deltas (reuse the subscription helper the run transcript uses in `apps/web/src/components/runs/live-run-block.tsx`; extract it to `apps/web/src/lib/run-stream.ts` if it is not already shared).
- The composer is disabled while a run is live; Enter sends.
- When the stage is `okr`, the OKR board (Task 13) renders under the transcript; when `team`, the team board.

- [ ] Steps: failing tests → implement → `npx jest src/components/chief` → commit `feat(web): the company opens on the Chief`.

---

### Task 13: the boards

**Files:**
- Create: `apps/web/src/components/chief/okr-board.tsx`, `team-board.tsx`, tests

OKR board: objective (editable inline while `draft`; a digit shows the "That reads like a key result" flag), rows per key result with `current → target by date · owner: the team you approve`, a stepper (`−`/`+` by a power-of-ten step) calling `usePatchKeyResult`, *Make it smaller* (sends the message "Make every target smaller, Chief."), *That's right, Chief* (calls `useAgreeOkr`). Once `active`, read-only with fixed targets and owners filled.

Team board: one card per hire (name, title, lead mark, mission, "Owns: metric · target"), *Bench* toggles a local list; *Approve the team* calls the approvals approve route **with the benched names in `decisionNote`** only when the list is empty, otherwise sends the message `"Bench {names}, Chief, and re-plan."`; *Decline, tell her why* opens a one-line reason and calls reject with it.

Tests: stepper patches; digit flag; agree calls the hook; bench then approve sends a message instead of approving; decline passes the reason.

- [ ] Steps: fail → implement → `npx jest src/components/chief` → `npm run lint:tokens` → commit `feat(web): the OKR and team boards on the desk`.

---

### Task 14: landing, wizard, and the supervisor page

**Files:**
- Modify: `apps/web/src/components/onboarding/wizard.tsx:71` → `router.push(\`/c/${company.slug}\`)`
- Modify: `apps/web/src/components/onboarding/step-review.tsx:29` — the review row reads "Chief of Staff · Chief" instead of the CEO row (`onboarding.review.chief`); `ceoName` is gone from `OnboardingRequest` (Task 6)
- Modify: `apps/web/src/app/[locale]/page.tsx:17,27` → `/c/{slug}` (the home decides whether to show the Chief or redirect to overview)
- Modify: `apps/web/src/components/supervisor/supervisor-page.tsx:36` → `a.role === "supervisor" || a.role === "chief_of_staff"`
- Modify: `apps/web/src/components/agents/role-picker.tsx` — `chief_of_staff` is **not** offered for a hand hire (one per company, hired by onboarding); `agents.roles.chief_of_staff` string exists for display
- Test: `wizard.test.tsx`, `step-review.test.tsx` if present, `supervisor-page.test.tsx`, `apps/web/src/app/[locale]/page.test.tsx` (asserts `/c/acme/overview` three times today; becomes `/c/acme`)

- [ ] Steps: update tests → implement → run web jest in full → commit `feat(web): every path lands on the Chief`.

---

### Task 15: gate

- [ ] `npm run typecheck`; `npx eslint .` (0 errors); `npm run lint:tokens`; package vitests (shared, db, agent-mcp, hindsight-client; ui jest; cli `npm test`); web `npx jest`; server shards 1/3, 2/3, 3/3 sequentially with `source scratchpad/w9env.sh && HOS_DATABASE_URL="$W9URL"`; `pnpm test:scripts`; `npm run build`.
- [ ] Fix whatever the gate finds; commit per fix with a sentence of why.

---

### Task 16: the live walk (the RESUME rule)

- [ ] `pnpm db:migrate` against the dev database (5440). Confirm `0053_chief_of_staff` applied and nothing else pending.
- [ ] Restart the dev server you started (never one you did not); open `http://localhost:3200/onboarding`; create a company on the detected harness.
- [ ] Land on `/c/{slug}`: three greeting lines, the two starter chips, the composer.
- [ ] Pick "Create a YouTube channel to make money"; watch the run start (typing line), the Chief ask one question, answer it; watch `draft_okr` land as the board (HUD shows the three meters once P10b exists; for now the board only).
- [ ] Nudge a target; say "that's right"; watch the Chief explain the team and `propose_team` land; bench one; approve.
- [ ] Confirm four agents with mission charters under Agents, each reporting to Chief; the inbox shows no per-hire card; the Chief's reply after approval offers week one.
- [ ] Record every rough edge in the plan's "Walk findings" section with the fix or the follow-up plan it belongs to. Fix anything that is a defect before merging.
- [ ] Update `scripts/seed-demo-company.mjs` so Demo Studio has a Chief, an active objective with three owned key results, and no CEO (used for judging pages with data).

---

### Task 17: docs and merge

- [ ] Spec: status line → "Items 1–2 built as P10a; 3–5 pending"; "Order of work" links this plan and names P10b–P10d.
- [ ] Roadmap `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`: status line gains P10a.
- [ ] `docs/superpowers/RESUME.md`: phase line, order-of-work item 11 "P10b: progress, scoreboard, weekly review", the dev-DB migration note (now `0053`).
- [ ] Merge `p10a/chief-of-staff` to `develop` with `--no-ff`, gate green. Do not push unless asked.

---

## Walk findings

Walked 2026-10-24 on the dev stack as "Peak Trail Media", Claude Code harness, after `npm run db:migrate` applied 0053 and the API watcher restarted on the merge. Wizard (three screens, the review step reads Company / Chief of Staff / Runs on) → the home with the three greeting lines and the two starter chips → "Create a YouTube channel to make money" → "Chief is typing…" within seconds and one run in the sidebar → her reply taught key results in her own words and put a draft on the desk (objective with no digits; videos per week, subscribers, monthly revenue, each with a date) → the stepper raised Subscribers 1,000 → 1,100 → *That's right, Chief* → she explained how the work gets done and proposed three hires, one per key result, with the 1,100 carried into the Subscribers mission → *Approve the team* → three active `general` agents with `## Your mission` in their charters, reporting to the Chief, every key result owned, stage `running`, her heartbeat on, and the Go line in the thread. Three runs, 57 cents.

Found and fixed the same day (9ca1f97):
- The conversation task itself sat in the inbox as "awaiting review" (it is `in_review` by design). The inbox query now skips conversation tasks.
- She built a custom team with one-word names (Reel, Beacon, Ledger) where the video template fit. The `team_pending` brief now names both templates and their role keys and asks for a person's name, first and last.

Open:
- After *That's right, Chief* the page scrolled to the top of the thread instead of staying at the board. Not reproduced in jsdom; repro is the walk above. Look at what unmounts when the board flips to agreed (the footer with the focused button) and at the two `scrollToEnd` effects. P10b.
- She skipped the one clarifying question at `details` and drafted straight from the starter. Acceptable (the brief allows it when she can draft), but the "ask the ONE question" guidance at `objective` never fired because the Boss's first message moved the stage to `details` before her first run. If the question matters, the first Boss message should leave the stage at `objective` and the Chief's run should advance it. P10b.
- The agents' heartbeat is 0 after approval (they wake on demand when the Chief delegates); nothing delegates yet, so the team is idle until the Chief's next timer tick. P10b's first week should have her create the first tasks on approval.

## Cost guards (2026-10-24)

The first company on a real harness (Peak Trail Media, Claude Code) left its Chief running for seven hours with the Boss away: she had been given the supervisor's heartbeat by `onTeamApproved` (every 900 s, never skipping a tick), she called `schedule_wake` to wait for the Boss's answer, the sweep paged her about her hires' `awaiting_reply` stalls and about `supervisor_finding` blockers she had written herself, and every look posted another unanswered message. The company had no budget policy, so nothing stopped it; the dev database shows 54 runs and $31.40 for her alone (27 `timer`, 18 `scheduled` with 11 more refused once she was paused, 5 `supervision`, 2 `commented` — both the Boss's — 1 `assigned` from a hire, 1 `approval_approved`), and the Boss's own accounting put the whole episode at 75 runs and $72.31. Four guards, in `p10a/cost-guards`: the Chief's role heartbeat is hourly, only when something is actionable, capped at twelve runs and $5 a day (`AGENT_ROLE_HEARTBEATS.chief_of_staff`); onboarding writes a company month budget of `MANAGER_MONTHLY_BUDGET_CENTS` ($25) with a hard stop in Finish's transaction, where none exists yet; the charter's "Quiet is a signal to stay quiet" and the `running` brief forbid posting, scheduling, or running when the Boss has not replied; and `pageSupervisors` no longer lists conversation tasks or `supervisor_finding` stalls, neither of which a supervisor can fix.

## P10a-ui: onboarding is a process, the Chief view is a conversation (correction, 2026-10-24)

The Boss rejected the shipped home twice. First: a transcript with chips inside the app shell is a chat page, not a game. Then, when the first rebuild answered with a full-bleed night palette, its own fonts and a HUD of empty meters: it must fit the product's actual UX, work in light and dark, show nothing that is not set yet, and OKRs do not belong on the Chief of Staff's view. The server stays as built; the web is restructured.

**D13 (revised).** Three surfaces, all inside the app shell on the product's tokens, themed by the existing toggle:
- **The onboarding process** (`/c/{slug}` while the orientation is not `running`/`complete`): a linear flow after the wizard, with a stepper (Objective · Key results · Team · Go). The Chief's figure and her spoken lines carry every step; the key results board appears at its step, the team proposal at its own, and nothing appears before it exists. When the team is approved the process is over and the company opens.
- **The Chief of Staff view** (`/c/{slug}` afterwards, and the "Chief" nav item): the conversation with her: her figure with moods, her lines typing out as she speaks, the Boss's lines on the right, the composer, and the team strip of drawn portraits when there are hires. No HUD, no meters, no OKR board.
- **OKRs on the goal pages**: key results render on the goal detail page with current, target, date and owner; the dashboard scoreboard is P10b.

- **G1 (done, superseded in part):** drew the Chief and the portraits on canvas (`components/chief/game/portrait.ts`, `chief-figure.tsx`, `person-portrait.tsx`), the team strip, and a first layout; its night palette, game fonts, HUD and shell escape are removed by G2.
- **G2:** product tokens and shell, both themes, the stage holds its height, speech (typewriter on newly arrived lines, live run streams into the same line), moods, product controls, no HUD, no boards on the Chief view.
- **G3:** the onboarding process view with the stepper and the boards as steps; key results on the goal detail page; the home chooses process or Chief view by orientation stage; the wizard's Finish lands on the process. Tests, lint, the gate, a live walk in both themes on a fresh company (every agent of the walk company paused afterwards; the cost guards are merged), the plan's findings updated.

**Second walk, 2026-10-24 ("Ridge Line Films", Claude Code, light and dark).** Wizard (Company / Chief of Staff / Runs on) → the onboarding process: stepper at 1 of 4, the drawn Chief on stage with her greeting and the two starters, nothing else on the page → the YouTube starter → "Chief is speaking…" → her lines typed out, the Objective step ticked, Key results lit, and the draft board appearing under the stage only once it existed → *That's right, Chief* → Team lit, her explanation, a `video_production` template team of four with real names (Marcus Hale, Dana Okafor, Priya Raman, Leo Whitfield), the agreed objective folded into one line above the proposal → *Approve the team* → the home switched to the Chief view: the four portraits on the strip, her grin, the approval run speaking. Both themes render on the product tokens. The company's $25 monthly hard-stop budget and the Chief's twelve-run / $5 daily caps were in place from hire. Three runs, 54 cents; every agent paused at the end of the walk.

Open from this walk:
- A wheel scroll over the log scrolls the log, never the page, so a Boss who wants the board below must scroll beside the stage. Consider letting the page take the wheel once the log is at its end.
- The gold glow behind the Chief is the one survivor of the night palette (canvas paint); drop it or derive it from `--primary`.
- Only the newest Chief line types out; two lines landing in one poll show the earlier one whole.

**The Boss sets the objective (2026-10-24, merges 59c97da and 9c2acda).** The Boss rejected the draft-first flow: a two-word starter was rewritten into the Chief's own objective with her own numbers, and the board offered "accept or make it smaller". Now: the Boss's message never advances the stage; the Chief's own question does (`onChiefAsked`), so her first run listens. Her discovery brief asks for the starting point (a channel or profile today, how big, already earning or from scratch), what it is about and for whom, and what the win means (how much, by when), names the gate that applies (the Partner Program thresholds for a channel that should earn; reach and inbound for a profile), may check a rule on the web, and drafts only with all three, in the Boss's words, redrafting on any feedback. The board rides inside the conversation where she put it, offers no menu (only the confirmation), and says nothing about an owner until an agent owns the number. Walked on "Summit Pass Studio": she asked first, and on "backcountry skiing in the PNW, from scratch" she named the gate and asked what money means and by when. Two runs; the company is paused at that point.

## What P10b–P10d pick up

- **P10b**: `key_result_progress` (value, source, note, recorded_at), `hos_report_key_result`, the scoreboard card pinned above the conversation, the three HUD meters, the Monday review message and inbox card, the `teams` table and `agents.team_id`, a `BROWSER` tool for the Channel Analyst's research.
- **P10c**: `company_levels`, Manager/Director scope, the promotion moment.
- **P10d**: the voice setting (`Game | Plain | Formal`) templating every fixed string the Chief says, the "Your Chief of Staff" dashboard card, renaming Settings → Supervisor to Settings → Chief of Staff, and hiding the `supervisor` role from the picker once every company has a Chief.
