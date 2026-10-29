# P1: delete the old model. Implementation plan.

> **Done, 28 October 2026.** Five commits on `p1-delete-the-old-model`, `2b89461` to `5366910`.
> 449 files, 27,946 insertions, 1,142,908 deletions. Server 1,703 tests, web 722, shared 201, db 34, CLI 81,
> agent-mcp 28, skills-catalog 20. Six eslint warnings remain and all six predate this plan.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The repository holds only what the new product needs. It onboards nobody and tracks no number, and that
is the finished state of this plan.

**Architecture:** Three serial steps. The order is forced, not chosen. `orientation.ts`, `org-proposals.ts` and
`okr-tree.ts` all read `goals` and `keyResults`, so the Chief goes before the objectives. Step 3 takes the dead
code that nothing depended on. Each step ends with the repo compiling and the surviving tests passing.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl.

**Design spec:** `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md` and
`docs/superpowers/specs/2026-10-28-the-code-we-have.md`.

**Program:** `docs/superpowers/plans/2026-10-28-p12-program.md`, phase P1.

**The database can be dropped.** There are no users. `pnpm db:reset` is allowed in this plan and in no earlier one.

---

## Read this before you delete anything

**Two unrelated things in this repository are called a finding.**

| Dies | Survives |
| --- | --- |
| `findings` table, `schema.ts:5065` | `supervisor_findings` table |
| `record_fact` MCP tool | `record_finding` MCP tool, `catalog.ts:167` |
| `POST /agents/me/findings` | `POST /agents/me/supervision/findings` |
| `repos/findings.ts`, `services/evidence.ts` | `services/supervision.ts`, `services/supervisor.ts` |
| `packages/shared/src/api/findings.ts` | `SupervisorFinding` in `api/supervisor.ts:166-198` |

A grep for `finding` that does not separate these deletes the supervisor. The supervisor is not in scope.

**Three more words that look like one thing and are two.**

- `artifacts` the table is run evidence, with `taskId` and `producedByRunId`. It survives, and P2 builds
  deliverable storage on it. Only the company-level gallery dies.
- `task_attachments` and `case_attachments` are a separate concept with their own service. Untouched.
- "quarantined artifact" in `services/trust.ts:180,208` means a comment or document under review. Untouched.

---

## Decisions this plan makes

Four things the specs left ambiguous. Each is settled here so nobody stops to ask.

1. **`projects.deliverable` and `projects.deliverableArtifactId` are dropped**, along with
   `components/projects/deliverable-card.tsx` and the `attach_deliverable` MCP tool. They are the declared-deliverable
   concept from P11b and P11c, which dies with org proposals. P2 builds deliverable storage against a business
   function, on the surviving `artifacts` table.
2. **`packages/skills-catalog/skills/narrowing-the-objective/` survives.** It has no code dependency on anything
   being removed. It teaches a method and names no table, tool or route. It uses the word "objective" in the
   ordinary English sense. Rename and rewrite it in the new vocabulary in P6, not here.
3. **`MANAGER_MONTHLY_BUDGET_CENTS` is rescued before `domain/teams.ts` dies.** `services/onboarding.ts:208` is the
   only writer of a new company's starting budget. Move the constant to `packages/shared/src/domain/budgets.ts` and
   set the budget in `services/companies.ts`.
4. **The company root route redirects to `overview`.** `app/[locale]/c/[slug]/page.tsx` renders `<ChiefHome />` today.
   Deleting the file removes the route. Rewrite it. This is the only new code P1 writes.

---

## Constraints

- `git add` specific paths. Never `git add -A`.
- Dev ports: web 3200, API 4800, database 5440.
- Never run the whole `apps/server` suite. Run it in three shards.
- Each step is one branch of commits, one commit per entity, so a single revert restores one entity.
- **The 66 migrations are squashed to one baseline.** The Boss said the database can be dropped, and appending a
  removal migration meant every one of the 65 existing files created something a later file tore down. Six enums
  would have needed a rename, a create, a column retype and a drop each. `packages/db/migrations/0000_baseline.sql`
  is generated from `schema.ts` with `npx drizzle-kit generate --name baseline`, run from `packages/db`. Later steps
  edit `schema.ts` and regenerate rather than writing a migration.
- Two tests died with the squash. Both read a numbered migration file off disk to assert a backfill statement and
  an empty file. Neither can exist with one baseline.
- `packages/db/src/migrate.test.ts` asserts `agent_role` equals `AGENT_ROLES` in exact order. That still holds, and
  the baseline satisfies it.

---

## Step 1 — The Chief of Staff, org proposals and workstreams

`goals` and `keyResults` survive this step whole. Their screens, services and routes still compile at the end of it.

### Task 1.1 — Rescue the budget constant

- [x] Create `packages/shared/src/domain/budgets.ts` with `MANAGER_MONTHLY_BUDGET_CENTS = 2500`, moved from
      `packages/shared/src/domain/teams.ts:17`.
- [x] Export it from `packages/shared/src/index.ts`.
- [x] In `apps/server/src/services/companies.ts`, create the company budget policy directly, taking the call from
      `services/onboarding.ts:208`.
- [x] Test: a new company has a month budget policy with `hardStopEnabled: true`.

### Task 1.2 — Delete the web Chief and onboarding

- [x] Delete `apps/web/src/components/chief/` (30 files), `components/onboarding/` (12 files),
      `components/approvals/use-hire-selection.ts`.
- [x] Delete `app/[locale]/onboarding/page.tsx` and `app/[locale]/companies/new/page.tsx`.
- [x] Delete `lib/api/chief.ts` + test, `lib/api/onboarding.ts`, `lib/onboarding-draft.ts`.
- [x] **Rewrite** `app/[locale]/c/[slug]/page.tsx` to redirect to `overview`.
- [x] Edit `app/[locale]/page.tsx:28,30`, which return `"/onboarding"`.
- [x] Edit `components/command-palette.tsx:152`, `components/company-context.tsx:55`,
      `components/shell/sidebar-company.tsx:59`, all of which link to `/onboarding`.
- [x] Edit `components/approvals/approval-subject.tsx`: drop the `org_proposal` variant (173-309), `HireSelection`
      (11), the `selection` prop (34-39), `owned` (53). `Checkbox` and `cn` at line 6 then go unused.
- [x] Edit `components/approvals/approval-card.tsx:12,38` and `components/inbox/decision-row.tsx:19,70,133`.
- [x] Edit `components/nav-items.ts`: delete the `chief` entry (97) and the `NavId` member (38). Make `overview` the
      first item.
- [x] Delete the 15 web test files that die with these components.

### Task 1.3 — Delete the server Chief

- [x] Delete `routes/agent-chief.ts` + test, `routes/chief.ts` + test, `routes/onboarding.ts`, `routes/structure.ts`.
- [x] Delete `services/orientation.ts` + test, `services/onboarding.ts` + test, `services/org-proposals.ts` + test,
      `services/structure.ts` + test.
- [x] Delete the whole `apps/server/src/onboarding/` directory: `orientation-brief.ts` + test, `assets.ts` + test,
      `assets/chief-charter.md`, `assets/chief-greeting.md`.
- [x] Edit `services/companies.ts`: drop the `onboarding` dep (31) and the block at 89-100, which becomes
      `return repo.toCompany(row)`.
- [x] Edit the orientation dependents: `services/key-results.ts`, `services/tasks.ts` (51, 74-77, 352-358, 365),
      `services/inbox.ts` (27, 48, 105-109, 134-135, 150), `services/access-requests.ts` (28, 34, 284, 309-310, 371,
      397-401), `services/approvals.ts` (21, 39-51, 131, 149-154).
- [x] Edit `runtime/index.ts` (13, 31, 50), `runtime/executor.ts` (28, 77-78, 316-323, 342-343, 356),
      `runtime/prompt.ts` (2, 3, 48-51, 194-196).
- [x] Edit `app.ts`: the imports, the builders at 356-373 and 388-389, `onboarding` at 625-626, the routes at 769,
      773-775, 779, 799, 833, and the service bags at 691 and 717.
- [x] Edit `app.ts:580-591`: `afterHireRef` keeps only `supervisor`, and its skill list collapses to
      `["supervising-the-company"]`.

### Task 1.4 — Delete the `chief_of_staff` role

- [x] `packages/db/src/schema.ts:38`: drop `"chief_of_staff"` from `agentRole`. Write the migration that rebuilds
      the enum type.
- [x] `packages/shared/src/domain/roles.ts`: 16, 35, 53, 61-71, 84, 104, 257-258, 308, 334.
- [x] `packages/shared/src/domain/claims.ts`: 16, 20, 25-27, 53, 60, 79, 86, the preset at 97-118, and
      `TRUST_PRESETS` at 46.
- [x] `apps/server/src`: `services/agents.ts` (275, 313), `services/trust.ts` (85), `services/projects.ts` (173-174),
      `services/conversations.ts` (142-144), `routes/agents.ts` (178, 271-276).
- [x] `apps/web/src`: `components/agents/role-picker.tsx` (8, 11), `components/agents/agent-controls.tsx` (28),
      `components/supervisor/supervisor-page.tsx` (36), `components/chats/chats-page.tsx` (53).
- [x] Update `packages/db/src/migrate.test.ts:217`, which asserts the exact role list.

### Task 1.5 — Delete org proposals, workstreams and the shapes

- [x] Delete `packages/shared/src/api/chief.ts`, `api/onboarding.ts`, `api/shapes.ts`, `api/workstreams.ts`,
      `api/structure.ts`, `domain/teams.ts`, and their five test files.
- [x] Edit `packages/shared/src/api/approvals.ts`: drop `OrgProposalHire` (26-36), `OrgProposalKeyResult` (39-48),
      the `org_proposal` variant (85-113), and `approvedHires` (174). `ApprovalKind` at 11 becomes
      `["hire_agent", "generic", "tool_action"]`.
- [x] Edit `packages/shared/src/index.ts`: the exports at 9-18, 46, 54.
- [x] `schema.ts:111-114`: drop `"org_proposal"` from `approvalKind`. Migration rebuilds the type.
- [x] Delete tables `companyOnboarding` (1232-1244) and `chiefOrientations` (1256-1290), and the enums
      `orientationStage` and `orientationShape`.
- [x] `packages/db/src/tables.ts`: remove `chief_orientations` and `company_onboarding` from `EXPECTED_TABLES`.
- [x] `services/portability-map.ts` and `services/portability.ts`: the matching rows. Keep
      `portability-map.test.ts`, which asserts two-way equality and will catch a miss.

### Task 1.6 — Delete the Chief's MCP tools and the OKR skill

- [x] `packages/agent-mcp/src/catalog.ts`: delete `start_decomposition`, `set_shape`, `draft_okr_tree`,
      `mark_okr_agreed`, `propose_team`, and the helpers `ObjectiveTitle` (26), `TreeKeyResult` (27-48),
      `TreeLeaf` (51), `TreeBranch` (52).
- [x] Update `catalog.test.ts:6-16`, which asserts the full ordered name list.
- [x] Delete `packages/skills-catalog/skills/writing-okrs/`.
- [x] Update `packages/skills-catalog/src/catalog.test.ts:11`.
- [x] Update `CLAUDE.md:61`, which uses `writing-okrs` as its example of a good skill name.

### Task 1.7 — The CLI and the scripts

- [x] Delete `scripts/seed-demo-company.mjs` (369 lines, walks the orientation).
- [x] `scripts/verify-install.mjs`: replace `assertOutcome` (36-43) and the flow (143-173), which assert the Chief
      was hired. Decide what success now means and write it.
- [x] `scripts/verify-install.test.mjs`: 2 of 3 tests die (17-27). `parseArgs` survives.
- [x] `packages/cli/esbuild.config.mjs:36-37`: stop copying the Chief's assets.
- [x] `packages/cli/src/commands/start.ts:176-177`: drop `HOS_ONBOARDING_ASSETS_DIR`.
- [x] `packages/cli/src/commands/test-drive.ts`: 34, 47, 77-79, 100, 117.
- [x] `packages/cli/src/commands/onboard.ts:183`.

### Task 1.8 — Fix the fixtures

- [x] `apps/server/src/test/fixtures.ts`: rewrite `createCompany` (50) as
      `created(ctx, "/api/v1/companies", body)`. The name and signature do not change, so 100-plus suites keep
      working. Delete `createCompanyWithChief` (40), `createCompanyWithoutChief` (60), `AChiefCompany` (547),
      `aChiefCompany` (655), `aChiefAtResearch` (677), `startDecomposition` (692),
      `aChiefCompanyWithAgreedOkr` (709), `defaultTeamHires` (729), `defaultTeamWorkstreams` (756),
      `proposeProjectPlan` (779), `proposeDefaultTeam` (799).
- [x] `apps/web/src/test/fixtures.ts`: delete `onboardingResult` (687), `DRAFT_DECISION` (762),
      `draftTreeNumbers` (768), `draftTree` (792), `draftTreeRoutes` (832), `planStream` (841),
      `orgProposalApproval` (846), `planSubject` (878), `projectPlanApproval` (886), `chiefState` (912),
      `structureProject` (1520), `structureNode` (1570), `objectiveStructure` (1583),
      `objectiveStructureRoutes` (1671).

### Step 1 gate

- [x] `pnpm -w typecheck` passes.
- [x] `pnpm --filter @hindsight-os/web test` passes.
- [x] The three `apps/server` shards pass.
- [x] `pnpm db:reset` produces a schema with no `company_onboarding` and no `chief_orientations`.
- [x] A new company can be created and has a budget. Nobody is hired into it.

---

## Step 2 — Objectives, key results, measurements, assumptions, findings

### Task 2.1 — Delete the server objective stack

- [x] Delete `routes/goals.ts` + test, `routes/key-results.ts` + test, `routes/evidence.ts`,
      `routes/agent-evidence.ts` + test.
- [x] Delete `services/goals.ts`, `services/key-results.ts`, `services/okr-tree.ts`, `services/evidence.ts`.
- [x] Delete `repos/goals.ts`, `repos/key-results.ts`, `repos/assumptions.ts`, `repos/findings.ts`.
- [x] Note: the operator key-result progress endpoint, which has no UI caller, is `routes/key-results.ts:62-74` and
      dies with the file.

### Task 2.2 — Delete the shared schemas

- [x] Delete `api/goals.ts`, `api/key-results.ts`, `api/findings.ts`, `api/assumptions.ts`, `api/okr-tree.ts`, and
      their five test files.
- [x] Edit `api/supervisor.ts`: drop `staleKeyResults` (83) and `unmeasuredKeyResults` (84). **Keep
      `SupervisorFinding` (166-198).**
- [x] Edit `api/projects.ts` (40, 42, 67-68, 92-93, 135-136), `api/tasks.ts` (36, 84, 101, 131),
      `api/routines.ts` (108, 137, 155), `api/status-cards.ts` (18), `api/documents.ts` (11),
      `api/attention.ts` (96, 102), `api/portability.ts` (20, 50, 51, 62, 77, 97, 112, 123, 179, 200),
      `api/inbox.ts` (46, 56, 60), `tool-labels.ts` (21, 22, 58-66, 68).
- [x] Edit `domain/capabilities.ts` (33, 82, 89, 92) and drop the claims `goals:write`, `objectives:write`,
      `org:propose`, `evidence:write`, `discovery:goals:read`.
- [x] Edit `services/sentences.ts` (49, 52, 57, 58) and `auth/capability-table.ts` (84, 85, 134, 135, 136, 144, 145,
      147, 151). **Keep line 65.**

### Task 2.3 — Drop the tables and the four foreign keys

- [x] `schema.ts`: drop `goals` (383-404), `keyResults` (411-459), `keyResultProgress` (5031-5060),
      `findings` (5065-5097), `assumptions` (5099-5123).
- [x] Drop the enums `goalStatus` (44), `keyResultKind`, `keyResultDirection`, `basisKind`, `measurementKind`.
- [x] Drop the `"goal"` value from `documentOwnerKind` (45), `hindsightEntityKind` (87), `resourceKind` (156),
      `summaryScopeKind` (169). Each needs the enum type rebuilt in a migration.
- [x] Drop `projects.goalId` (516), `projects.keyResultId` (518), `projects.deliverable` (533),
      `projects.deliverableArtifactId` (535), `tasks.goalId` (563) and its index (602), `routines.goalId` (4251).
- [x] `packages/db/src/tables.ts`: remove `assumptions`, `findings`, `goals`, `key_result_progress`, `key_results`.
      **Keep `artifacts` and `supervisor_findings`.**

### Task 2.4 — Edit every surviving server file

- [x] `services/supervision.ts`. **This is the only surviving file that imports a removed table.** Drop the `goals`
      import (2), `staleKeyResultIds` (10), `countUnmeasuredKeyResults` (11), 186-187, 217-218, and the `goalId`
      branch of `planTree` (283, 313-325).
- [x] `services/projects.ts` (10, 14, 110-111, 202-223, 269-270, 308-310), `services/tasks.ts` (36, 48, 246, 425,
      442, 469, 546-548), `services/documents.ts` (23), `services/memory.ts` (8, 9, 33-37, 44-46, 82-106),
      `services/routines.ts` (47, 139, 248, 341, 391, 445), `services/status-cards.ts` (50),
      `services/conversations.ts` (112), `services/attention.ts` (197), `services/agent-api.ts` (78, 261),
      `services/public-mcp-catalog.ts` (112-120, 131, 168).
- [x] The six files that send `goalId: null` in a task create: `services/chat-channels.ts:1144`,
      `services/chat-email.ts:311`, `services/interactions.ts:94`, `services/pipelines.ts:331`,
      `services/browsers.ts:712`, `services/skills.ts:682`.
- [x] `repos/tasks.ts` (23, 47-48, 59-62, 81, 91, 176), `repos/projects.ts` (14, 37, 38).
- [x] `routes/supervision.ts` (31, 76-77), `routes/agent-projects.ts` (93-94), `routes/agent-me.ts` (55, 109),
      `auth/agent-surface.ts` (40-41).
- [x] `runtime/executor.ts` (13, 296, 300), `runtime/prompt.ts` (250).
- [x] `services/portability.ts`: 35 hits. `services/portability-map.ts`: the matching rows.
- [x] `routes/openapi.test.ts`: about 25 paths. **Keep 25, 51, 122-123, 372.**

### Task 2.5 — Delete the web objective screens

- [x] Delete `app/[locale]/c/[slug]/goals/page.tsx` and `goals/[goalSlug]/page.tsx`.
- [x] Delete `components/goals/` (17 files), `components/goal-status-badge.tsx`,
      `components/overview/objective-scoreboard.tsx` + test, `components/projects/deliverable-card.tsx`.
- [x] Delete `lib/api/goals.ts`, `lib/api/key-results.ts` + test, `lib/api/structure.ts`, `lib/api/findings.ts`
      (already dead, zero importers), `lib/goal-tree-marks.ts` + test.
- [x] Edit `lib/format.ts`: drop `count` (38), `formatKeyResultValue` (41-53), `hasDigit` (56), `PERCENT_STEP` (58),
      `PERCENT_CAP` (60), `stepFor` (66-69), `steppedTarget` (72-78), `DIRECTION_SUFFIX` (86). **Keep `formatDate`,
      `formatDateTime` and `formatMoney`, which have more than 20 importers.**
- [x] Edit the goal selectors in eight components: `tasks/task-rail.tsx`, `tasks/new-task-dialog.tsx`,
      `tasks/tasks-page.tsx`, `tasks/task-toolbar.tsx`, `projects/new-project-dialog.tsx`, `projects/projects-page.tsx`,
      `projects/projects-table.tsx`, `projects/project-page.tsx`.
- [x] Edit `components/overview/overview-page.tsx` (18, 68-69), `components/shell/quick-task.tsx` (69),
      `components/routines/routines-page.tsx` (171), `components/status/status-page.tsx` (17),
      `lib/api/keys.ts`, `lib/api/tasks.ts` (29, 50), `lib/approval-act.ts` (41-42, 47).
- [x] Edit `components/nav-items.ts`: delete the `goals` entry (114) and the `NavId` member (56).
- [x] Edit `messages/en.json`: the `goals` namespace, `nav.goals`, `overview.scoreboard.*`,
      `approvals.orgProposal.*`, `tasks.filterGoal`, `tasks.anyGoal`, `tasks.noGoal`, `task.goal`,
      `projects.noGoal`, `projects.columns.goal`, `tasks.deliverables.*`.

### Task 2.6 — Delete the remaining MCP tools

- [x] `packages/agent-mcp/src/catalog.ts`: delete `record_fact`, `record_assumption`, `resolve_assumption` (178),
      `amend_key_result`, `report_key_result`, `list_goals` (86), `get_goal` (87), `attach_deliverable`.
- [x] Edit, do not delete: `plan_tree` (150) drops its `goalId` input; `create_project` (187) drops `goalId` and
      `keyResultId`.
- [x] **Keep `record_finding` (167).** That is the supervisor's tool.
- [x] Update `catalog.test.ts`.

### Step 2 gate

- [x] `pnpm -w typecheck` passes.
- [x] All suites pass.
- [x] `pnpm db:reset` produces a schema with no `goals`, `key_results`, `key_result_progress`, `findings` or
      `assumptions`, and with `artifacts` and `supervisor_findings` present.
- [x] `grep -rn "report_key_result" apps packages` returns nothing.

---

## Step 3 — The dead code

### Task 3.1 — The company deliverables gallery

- [x] Delete `app/[locale]/c/[slug]/artifacts/page.tsx` and `components/artifacts/` (2 files).
- [x] Edit `components/nav-items.ts`: the `artifacts` entry (108) and the `NavId` member (44).
- [x] Edit `lib/api/artifacts.ts`: drop `useRemoveArtifact` (40-48). Keep the rest; the server side is untouched.
- [x] Edit `messages/en.json`: `nav.artifacts`.

### Task 3.2 — `budget_override`

- [x] `schema.ts:111-114`: drop `"budget_override"` from `approvalKind`. Migration rebuilds the type.
- [x] `packages/shared/src/api/approvals.ts`: the variant (74) and the `.exclude()` list (154), which becomes
      `["hire_agent", "tool_action"]`.
- [x] `apps/web/src/components/approvals/approval-subject.tsx` (166-171), `lib/approval-act.ts` (41).

### Task 3.3 — The seven unenforced flags

- [x] `packages/shared/src/api/instance-settings.ts`: drop `enableDecisions`, `enableRoutines`, `enablePipelines`,
      `enableSkills`, `enablePlugins`, `enableStatusCards`, `enableBoardChat` (44-56) and their defaults (156-162).
      **Keep `enableAgentChat` (42, 155) and its reader at `services/conversations.ts:41`.**
- [x] `apps/web/src/components/instance/instance-settings-page.tsx`: `FLAGS` (20-26). **Keep line 19.**
- [x] `components/instance/instance-settings-page.test.tsx`: 10-17, 72, 77.

### Task 3.4 — Small things

- [x] Delete `apps/web/src/app[locale]-tmp`, a tracked 0-byte stray.
- [x] `packages/plugin-sdk/src/manifest.ts:100`: drop `"goal"` from `entityTypes`.
- [x] `packages/hindsight-client` test fixtures: the `goal:video-1` tags.

### Step 3 gate

- [x] `pnpm -w typecheck` passes.
- [x] All suites pass.
- [x] `pnpm build` succeeds.
- [x] The app runs. The rail holds: overview, inbox, tasks, projects, routines, agents, skills, connectors, browser,
      audit. Ten items where there were thirteen.

---

## What this plan does not do

It writes no new screen, no new table and no new tool, except the one redirect in Task 1.2.

After it, the product onboards nobody and tracks no number. `pnpm verify:install` and `pnpm db:seed` stop meaning
anything until P2 replaces them. That is expected, and P12 accepts it.

## Counts, for checking the work

| | Delete | Edit |
| --- | --- | --- |
| `packages/shared/src` | 21 files | 16 files |
| `apps/server/src` | 34 files | 40 files |
| `apps/web/src` | 76 files | 30 files |
| Other packages and scripts | 3 | 8 |

402 test files exist. 46 die, 69 need edits, 28 reference a removed word in prose only and need nothing.
`packages/ui` has zero references. The six Playwright specs have zero references to the removed model.
