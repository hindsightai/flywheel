# P10b: OKRs that hold — implementation plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: built, 2026-10-24.** Sixteen tasks on `p10b/writing-okrs`, plus eight fixes of my own and two the live walk found. Gate green (typecheck, eslint 0 errors, token lint, every package suite, 797 web tests, three server shards, the scripts suite, the build). The walk is below.

**Spec:** `docs/superpowers/specs/2026-10-24-writing-okrs-design.md` (approved). Builds on P10a as merged (`docs/superpowers/plans/2026-10-23-p10a-chief-of-staff-orientation.md`).

**Goal:** The Chief turns the Boss's objective into a tree of objectives with key results that each rest on a finding, an assumption, or the Boss's words; she does it as her own tasks in the company's machinery, after telling the Boss she needs a few hours; she asks for the accounts the team needs through the doors the product has; approving the team gives every hire a first project against the key result it owns; and a routine keeps the findings fresh and flags the numbers that rest on a changed one.

**Architecture:** Objectives are the existing `goals` tree (`parent_goal_id`). Key results gain kind, basis, measurement and a progress history. Two new tables hold the evidence: `findings` and `assumptions`. A new `access_requests` table carries "connect this account" asks that the conversation renders with the two doors. The orientation stage machine gains a `research` stage between discovery and the board; the handoff is a tool (`start_decomposition`) that creates the objective's project and the Chief's own research and drafting tasks, so the decomposition is runs on tasks under the cost guards. `draft_okr_tree` replaces `draft_okr` and refuses a key result without a basis. The web shows the tree, the findings and the access card inside the conversation; the goal pages show the tree with key results. A doctrine skill, `writing-okrs`, carries the procedure and the worked examples and is installed on the Chief at hire.

**Tech stack:** as the repo (TS 5.9 strict, Hono + zod-openapi, Drizzle, Next 16, Vitest/Jest, `packages/agent-mcp`, `packages/skills-catalog`).

---

## Decisions

- **D1. One migration, `0054_okrs_that_hold`**, carries every schema change (Task 1), so the dev database is migrated once and the walk rule fires once.
- **D2. Key results stay capped at three per goal**; a tree has many leaves. `MAX_KEY_RESULTS_PER_GOAL` and the per-leaf bound in the tree tool agree.
- **D3. Basis is required at the API.** A key result without `basisKind` is a 400 from `draft_okr_tree` and from the operator `POST key-results`. `basisKind: "boss"` needs `basisNote` (the Boss's words); `finding`/`assumption` need `basisId` owned by the company.
- **D4. Evidence is company knowledge**, so recording it is a standard claim: a new claim `evidence:write` in the `standard`, `supervisor` and `chief_of_staff` presets. Reading is the existing discovery read surface.
- **D5. Agents create projects through `/agents/me/projects`** (claim `delegation:tasks:create`, the claim that already lets them create tasks). Goals are created only through the tree tool. Routines are created by the server at onboarding, never by an agent.
- **D6. The handoff is a tool, not a brief.** `start_decomposition` creates the project and her first two tasks (the third, proposing the team, is created by `onAgreed`, because `propose_team` is refused before `team_pending`), moves the stage to `research`, and the conversation gets her fixed "give me a few hours" line from the tool's response, so the Boss hears the same sentence every time.
- **D7. Access requests are their own rows**, not interactions and not secret proposals. A request names an account and why; the web renders the two doors (Connectors, or the browser connection's page to add a saved login) and the operator marks it connected by choosing the connection; the Chief sees the state through `GET /agents/me/access-requests`. Credentials never pass through the conversation; `request_credential` stays the only door for a value.
- **D8. Unmeasured is a derived state.** A key result whose `measurementKind` is `platform` and whose `connectionId` is null renders *unmeasured*; nothing is stored for it.
- **D9. Stale is a derived state.** A finding carries `supersededById`; a key result whose basis finding is superseded renders *stale* and appears in the Chief's hourly brief. The refresh routine's run records the new finding with `supersedes`.
- **D10. The stepper gains a step.** Objective · Research · Key results · Team · Go. `details` maps to Objective; `research` to Research.
- **D11. The hires start the same hour.** Approving the org proposal creates, per hire, a project against the key result it owns (key derived from the metric) and a first task assigned to the hire, in the approval transaction. Their `assigned` wakes start their first runs. The cost guards (daily caps, the $25 hard stop) bound this.
- **D12. `draft_okr` is removed**, with its route and tool; the tree tool is the only board writer. The P10a tests that used it move to the tree tool.
- **D13. Tool names, settled once.** The evidence tools are `record_fact`, `record_assumption`, `resolve_assumption`. The existing `record_finding` stays what it is: the supervision tool for a finding about a stall (`packages/agent-mcp/src/catalog.ts:116`, claim `supervision:act`). The spec's prose calls the evidence tool `record_finding`; this plan supersedes it. Nothing anywhere else may use the colliding name.
- **D14. Project keys are letters.** `ProjectCreate.key` is required and matches `^[A-Z]{2,6}$` (`packages/shared/src/domain/slug.ts:29`); `services/projects.ts` only *rejects* a taken key. A new exported `deriveProjectKey(name, taken, companyTaskKey)` derives two to six uppercase letters from a name and disambiguates with letters, never digits (`SUBS` → `SUBSA` → `SUBSB` → …, then a two-letter fallback). Tasks 7 and 10 both call it.
- **D15. The walk raises the Chief's caps and puts them back.** The flow costs more runs than a day's cap allows (see Task 15's arithmetic), and the caps exist for a Boss who walks away, not for a walk under supervision. The walk's first step patches her heartbeat to `maxDailyRuns: 25, maxDailyCostCents: 1200`; its last step restores `AGENT_ROLE_HEARTBEATS.chief_of_staff` and pauses every agent. The company's $25 hard stop is never raised.

## File structure

New: `packages/skills-catalog/skills/writing-okrs/SKILL.md`; `packages/shared/src/api/{findings,assumptions,access-requests,okr-tree}.ts`; `apps/server/src/{repos,services,routes}/{findings,assumptions,access-requests}.ts`; `apps/server/src/routes/agent-evidence.ts`, `agent-projects.ts`; `apps/server/src/services/okr-tree.ts`; `apps/web/src/components/chief/{okr-tree-board,findings-card,access-card}.tsx`; `apps/web/src/lib/api/{findings,access-requests}.ts`; migration `0054_okrs_that_hold`.

Modified: `packages/db/src/schema.ts`, `packages/db/src/tables.ts`, `packages/shared/src/domain/claims.ts`, `packages/shared/src/api/{key-results,goals,chief,projects}.ts`, `packages/agent-mcp/src/catalog.ts` (+test), `packages/shared/src/tool-labels.ts` (+test), `packages/skills-catalog/src/catalog.test.ts`, `apps/server/src/app.ts:542-548`, `apps/server/src/services/{key-results,orientation,org-proposals,onboarding,goals,projects,supervisor}.ts`, `apps/server/src/routes/{agent-chief,key-results,goals,chief}.ts`, `apps/server/src/onboarding/{orientation-brief.ts,assets/chief-charter.md}`, `apps/server/src/auth/{capability-table,agent-surface}.ts`, `apps/web/src/components/chief/{onboarding-process,okr-board,team-board,chief-stage}.tsx`, `apps/web/src/components/goals/{goal-tree,goal-page}.tsx`, `apps/web/src/messages/en.json`, `scripts/seed-demo-company.mjs`.

## Standing rules

As P10a's: commits by Chris Latimer only, no AI trailer; never `pnpm db:reset`; dev DB on 5440; server shards sequential and alone in the foreground; nothing imports from `"vitest"`; new write routes in `capability-table.ts`; agent routes in `agent-surface.ts`; new tools in `tool-labels.ts` and `catalog.test.ts`'s ordered list; enum additions mirrored in the migration; after the merge, `npm run db:migrate` on the dev database and a wizard walk before reporting; every agent of a walk company paused when the walk ends.

---

### Task 1: the migration

**Files:** `packages/db/src/schema.ts`, `packages/db/src/tables.ts`, `packages/shared/src/domain/claims.ts` (+test), `packages/shared/src/api/chief.ts` (`OrientationStage`), `apps/server/src/services/portability-map.ts`, migration `0054_okrs_that_hold` (+snapshot +journal).

- [x] Enums: `orientation_stage` gains `"research"` after `details` (and `DRAFTABLE` becomes `["research", "okr"]` in Task 8, so a tree cannot be drafted before the research task exists); new `key_result_kind` (`gate|leading|lagging|outcome`), `basis_kind` (`finding|assumption|boss`), `measurement_kind` (`platform|agent_report|boss`), `assumption_status` (`open|confirmed|refuted`), `access_request_status` (`pending|connected|declined`). Shared mirrors in `api/chief.ts` (stage) and the new API files (Task 2); `migrate.test.ts` compares enums, so both sides land here.
- [x] `key_results` gains: `kind key_result_kind NOT NULL DEFAULT 'lagging'`, `basis_kind basis_kind NOT NULL DEFAULT 'boss'` (existing rows read as the Boss's), `basis_id uuid`, `basis_note text NOT NULL DEFAULT ''`, `measurement_kind measurement_kind NOT NULL DEFAULT 'boss'`, `measurement_cadence text NOT NULL DEFAULT 'weekly'`, `connection_id uuid REFERENCES tool_connections(id) ON DELETE SET NULL`; index `(company_id)`.
- [x] New `key_result_progress` (id, company_id, key_result_id cascade, value numeric(20,4), source measurement_kind, note, recorded_by_kind/id actor pair, run_id, recorded_at); index `(key_result_id, recorded_at)`.
- [x] New `findings` (id, company_id, statement text, source_url text, source_document_id → documents set null, applies_to text, confidence smallint 1..5, retrieved_at tz, established_by_kind/id actor pair, run_id, superseded_by_id → findings set null, created_at, updated_at); index `(company_id, created_at)`.
- [x] New `assumptions` (id, company_id, statement, test_task_id → tasks set null, status assumption_status default open, resolved_by_finding_id → findings set null, raised_by_kind/id, created_at, resolved_at).
- [x] New `access_requests` (id, company_id, account text, purpose text, origins jsonb string[] default [], requested_by_kind/id, status default pending, connection_id → tool_connections set null, decided_by_kind/id, decided_at, created_at); partial unique `(company_id, account) WHERE status='pending'`.
- [x] `projects` gains `key_result_id uuid REFERENCES key_results(id) ON DELETE SET NULL`.
- [x] `chief_orientations` gains `objective_project_id → projects set null`, `research_started_at tz`.
- [x] `claims.ts`: `"evidence:write"` in `CLAIMS` and in the `standard`, `supervisor`, `chief_of_staff` presets; `claims.test.ts` inventory updated.
- [x] `tables.ts` and `portability-map.ts` (`findings: exported`, `assumptions: exported`, `key_result_progress: exported`, `access_requests: runtime`).
- [x] Generate: `cd packages/db && npx drizzle-kit generate --name okrs_that_hold`; confirm nothing dropped and no statement uses a label added in the same migration (`migrate.test.ts:283-295`).
- [x] Run `packages/shared` and `packages/db` suites; `npm run typecheck`. Commit `feat(model): evidence, key result kinds and bases, access requests, the research stage`.

### Task 2: shared shapes

**Files:** `packages/shared/src/api/key-results.ts`, new `findings.ts`, `assumptions.ts`, `access-requests.ts`, `okr-tree.ts`; `goals.ts` (`GoalTreeNode` gains `keyResults: KeyResultSummary[]`, `description`, `ownerName?`); `projects.ts` (`keyResultId` nullable on `Project`, `ProjectCreate`, `ProjectPatch`); `chief.ts` (`ChiefState` gains `findings: Finding[]`, `assumptions: Assumption[]`, `accessRequests: AccessRequest[]`, `objectiveProjectId`); `index.ts` exports; tests per file.

- [x] `KeyResult` gains `kind`, `basis: { kind, id, note }`, `measurement: { kind, cadence, connectionId }`, `unmeasured: boolean` (derived), `stale: boolean` (derived), `latestProgress: { value, at, source } | null`. `KeyResultCreate` requires `kind` and `basis`; refine: `boss` needs a non-empty note, the others need an id. `KeyResultProgressCreate = { value, source, note? }`.
- [x] `Finding`, `FindingCreate = { statement 1..1000, sourceUrl?: url, sourceDocumentId?, appliesTo 1..80, confidence 1..5, retrievedAt?: datetime (default now), supersedesId? }`; `Assumption`, `AssumptionCreate = { statement, testTaskId? }`, `AssumptionResolve = { status: confirmed|refuted, findingId? }`.
- [x] `AccessRequest`, `AccessRequestCreate = { account 1..80, purpose 1..600, origins: url[] ≤10 }`, `AccessRequestDecide = { status: connected|declined, connectionId?: Id }` (connected requires a connection), plus `AccessRequestView` carrying the two doors the server resolves: `connectorsHref` and `browserConnectionId | null`.
- [x] `OkrTreeDraft`:
  ```ts
  { objective: { title 1..160 (no digits), decision: "as_is"|"clarified"|"scoped"|"pushed_back", decisionNote ≤600 },
    children: Array<{ title 1..160 (no digits), why 1..300,
      keyResults?: KeyResultCreate[] (1..3),
      children?: Array<same without children> }> (1..4 at each level, depth ≤ 3),
    research: { findingIds: Id[], assumptionIds: Id[] } }
  ```
  refine: key results only on nodes without children; every `basis.id` must be in `research` (the server checks ownership too).
- [x] Commit `feat(shared): the shapes of a tree that holds`.

### Task 3: the skill

**Files:** `packages/skills-catalog/skills/writing-okrs/SKILL.md`; `packages/skills-catalog/src/catalog.test.ts:11` (ordered list gains `writing-okrs` between `hosted-browser` and `operating-principles`); `apps/server/src/app.ts:542-548` (install both `supervising-the-company` and `writing-okrs` for `chief_of_staff`; supervisors keep only the first); `apps/server/src/services/onboarding.test.ts:108` and `routes/agent-hire.test.ts:81` (assert both skills on a chief).

- [x] Frontmatter: `name: writing-okrs`, `description` (one line), `version: 1`, `tags: [doctrine]`. Body sections, in the repo's doctrine voice: 1. The objective is the Boss's decision (the four moves, with the rule that she never rewrites silently and the Boss can lock the words); 2. Decompose before you measure (gates, mechanisms, capabilities; one sentence, no digits, says why; three deep); 3. Key results only on leaves; 4. Kind and basis on every key result (the four kinds and what each target is); 5. Research precedes numbers (`record_fact` with a source and date; `record_assumption` with the task that tests it; `web_search`/browser to confirm a rule); 6. One owner who can move it; 7. Say how it will be measured (`measurement`, the connection, `request_access` when none exists); 8. Review by the tree (stale bases, leading on track with lagging off, what to tell the Boss). Worked examples: the ski channel tree verbatim from the spec; the three refinement cases. No "paperclip"/"hindsight" in the body (`catalog.test.ts:28`).
- [x] Run `packages/skills-catalog` tests, the two server tests. Commit `feat(skills): writing-okrs`.

### Task 4: findings and assumptions

**Files:** `apps/server/src/repos/{findings,assumptions}.ts`, `services/evidence.ts` (one service: `recordFinding`, `listFindings`, `recordAssumption`, `resolveAssumption`, `listAssumptions`, `staleKeyResultIds(companyId)`), `routes/agent-evidence.ts` (`POST|GET /agents/me/findings`, `POST|GET /agents/me/assumptions`, `POST /agents/me/assumptions/{id}/resolve`; claim `evidence:write` for writes), operator reads `GET /companies/{id}/findings`, `GET /companies/{id}/assumptions` (new file `routes/evidence.ts`); `packages/agent-mcp/src/catalog.ts` tools `record_fact`, `record_assumption`, `resolve_assumption` (D13; `record_fact`'s description: "a fact the company has established, with the source you read it from and the date you read it"), labels ("Recorded a fact", "Recorded an assumption", "Resolved an assumption"); `catalog.test.ts` ordered list; `packages/shared/src/tool-labels.ts` (+test).

- [x] Tests (`routes/agent-evidence.test.ts`): a chief records a fact with a URL and it lists with `retrievedAt`; a `supersedesId` marks the old one superseded; an assumption with a test task resolves to confirmed with a finding; a `general` hire with the standard preset can record a fact (D4); the operator list reads them.
- [x] Commit `feat(evidence): findings and assumptions, recorded by agents, read by the Boss`.

### Task 5: key results with kind, basis, measurement, progress

**Files:** `apps/server/src/{repos,services,routes}/key-results.ts`; `services/okr-tree.ts` (Task 6 uses it); `routes/key-results.test.ts`.

- [x] `toKeyResult` reads the new columns, computes `unmeasured` and joins the latest progress; `stale` comes from `evidence.staleKeyResultIds`. `create`/`replaceWithin` validate the basis (D3) and that a `finding`/`assumption` basis id belongs to the company. New `POST /companies/{id}/key-results/{id}/progress` (operator, `goals:write`) and `POST /agents/me/key-results/{id}/progress` (the owner or the Chief; claim `objectives:write` or ownership) writing `key_result_progress` and updating `current`; tool `report_key_result` (label "Reported a key result"). `PATCH` may set `measurement.connectionId`.
- [x] Tests: create without a basis → 400 naming the field; a `boss` basis needs a note; progress appends and updates `current`; `unmeasured` true for a platform-measured key result with no connection, false once patched with one; `stale` true after its finding is superseded.
- [x] Commit `feat(goals): key results carry their kind, their basis and how they are measured`.

### Task 6: the tree

**Files:** `apps/server/src/services/okr-tree.ts` (`draftWithin(tx, companyId, chiefId, draft)`: under `lockCompany`, finds the orientation's draft root (or creates it, status `draft`, title = `objective.title`, description carries the decision and note), deletes the previous draft subtree's key results and child goals that are still `draft`, creates children (status `draft`, `parentGoalId`), replaces key results on leaves via `keyResults.replaceWithin`, records `decision`/`decisionNote` on the root goal's description or a new `goals.decision` jsonb — choose `description` with a fixed prefix to avoid a column; `orientation.onDraft(root.id, tx)`); `routes/agent-chief.ts` (`POST /agents/me/okr-tree` replaces `okr-drafts`; `okr-drafts/agree` stays; `onAgreed` flips the whole draft subtree to `active`); `services/goals.ts` `tree` returns `keyResults` per node and `ownerName`; `packages/agent-mcp/src/catalog.ts` tool `draft_okr_tree` (replaces `draft_okr`; input `OkrTreeDraft`'s raw shape; description per the skill); labels; remove `draft_okr` everywhere (catalog list, labels, tests, `agent-chief.test.ts`, fixtures `aChiefCompanyWithAgreedOkr` now posts a tree with the ski-channel shape and recorded findings).

- [x] Tests: a tree with two children and key results on both lands as four `draft` goals and five key results; a key result on a parent → 400; a basis id not in `research` or not the company's → 400; redrafting replaces the subtree; agreement flips every node to `active`; `GET goals/tree` shows key results under their leaves with kind and basis; a tree deeper than three → 400.
- [x] Commit `feat(chief): the objective tree replaces the single board`.

### Task 7: agents create projects

**Files:** `apps/server/src/services/projects.ts` (new exported `deriveProjectKey(name, taken: Set<string>, companyTaskKey: string): string` per D14, unit-tested on its own; `createWithin` accepts `keyResultId`), `apps/server/src/routes/agent-projects.ts` (`POST /agents/me/projects { name, key?, goalId?, keyResultId?, leadAgentId? }` → 201 Project; an absent key comes from `deriveProjectKey`; claim `delegation:tasks:create`; the lead defaults to the caller), `packages/agent-mcp/src/catalog.ts` tool `create_project` (label "Created a project"), `catalog.test.ts`, `agent-surface.test.ts` assertion.

- [x] Tests: `deriveProjectKey` returns letters only, two to six of them, never the company's task key, and walks `SUBS → SUBSA → SUBSB` when taken; the chief creates a project against a key result and it lists under the goal with `keyResultId`; a second project from the same name gets the next letter key; a hire with the standard preset can create one.
- [x] Commit `feat(projects): an agent opens a project against a key result`.

### Task 8: the handoff is her own work

**Files:** `apps/server/src/routes/agent-chief.ts` (`POST /agents/me/start-decomposition` → 201 `{ project, tasks, line }`), `services/orientation.ts` (`onResearchStarted(companyId, projectId, executor?)`: `details → research`, records `objectiveProjectId`; **`DRAFTABLE` becomes `["research", "okr"]`**, so a tree cannot be drafted before the research task exists — `onDraft(companyId, goalId, executor?)` keeps its signature), `apps/server/src/repos/task-relations.ts` (the `blocks` rows; `TaskCreate` has no `blockedByTaskIds` field, so the chain is written as relations in the same transaction), `onboarding/orientation-brief.ts` (new `research` paragraph; `details` ends with "when you have the three things, call `start_decomposition`"; `okr` paragraph shows findings count and stale/unmeasured marks), `catalog.ts` tool `start_decomposition` (label "Started the breakdown"), `routes/chief.ts` (`ChiefState` gains findings, assumptions, access requests, `objectiveProjectId`), `services/tasks.ts` (the Chief's own comments at `research` do not move the stage).

- [x] `start_decomposition` creates: a project named after the objective (key from `deriveProjectKey`, `goalId` null for now; `okr-tree.draftWithin` sets `projects.goal_id` when it creates the root), and **two** tasks assigned to the Chief with their deliverables in the description ("Find out what it takes to <objective>: record each fact with `record_fact` and each guess with `record_assumption`", "Draft the objective tree with `draft_okr_tree`; every key result needs a basis"), the second blocked by the first through a `blocks` relation written with `repos/task-relations` in the same transaction (a `dependency_cleared` wake frees it, `services/tasks.ts:213`). The third task, "Propose the team with `propose_team`; one owner per leading key result", is **not** created here: `propose_team` is refused until the stage is `team_pending`, so `orientation.onAgreed` creates that task and its `assigned` wake when the Boss agrees. Returns `line`: `"That's your objective, Boss. Give me a few hours to find out what it actually takes, and I'll bring you the breakdown and the team to deliver it. I'll post what I find as I find it."` The route posts `line` as her comment on the conversation (so the Boss hears the same sentence every time), without waking her (it is her own comment).
- [x] Tests: from `details`, the tool creates the project and two tasks assigned to the chief, the second blocked by the first, the first with an `assigned` wake, the stage is `research`, and the conversation carries the line by her with no wake; from `objective` → 409; a second call → 409 (already started); `draft_okr_tree` from `details` → 409 (the `DRAFTABLE` change makes "research precedes numbers" enforced, not advised); agreeing creates the propose-team task with its wake. Fixtures: `aChiefCompanyWithAgreedOkr` now calls `start_decomposition`, records two facts, then posts the tree.
- [x] Commit `feat(chief): the breakdown is her own work: a project and two tasks at the handoff`.

### Task 9: access requests

**Files:** `apps/server/src/{repos,services,routes}/access-requests.ts` (agent: `POST|GET /agents/me/access-requests`, claim `tools:request`; operator: `GET /companies/{id}/access-requests`, `POST …/{id}/decide`), `services/access-requests.ts` resolves the two doors: the web builds `/c/{slug}/connectors` itself, so the service returns `browserConnectionId` (the company's browser tool connection, or null). **`browserProviderOf` lives in the web** (`apps/web/src/components/connectors/browser-settings-section.tsx:15`), so the service needs its own detection: match the connection's provider the way the browser launcher does (`hindsight://browser` / `api.browser-use.com`) and reuse the one that exists: `providerOf(row)` already does exactly this at `apps/server/src/services/browsers.ts:304` (matching `https://api.browser-use.com` and `LOCAL_BROWSER_URL` at :94), but it is closure-scoped inside `createBrowserService` (:170), so **lift it to module scope and export it** rather than writing a second copy; it takes a connection row, not a company; `catalog.ts` tool `request_access` (label "Asked for access to an account"); **the inbox is three closed enums and a union, so all of these change together**: `packages/shared/src/api/inbox.ts` (`InboxSentenceKey` gains `access_request`; `InboxAction` gains `connect`; the `InboxDecision` union gains `{ kind: "access_request", …, request: AccessRequest }`), `apps/server/src/services/inbox.ts` (the row: `sentence: "access_request"`, params `{ requester, account }`, actions `["connect", "decline"]`), `apps/web/src/components/inbox/decision-row.tsx` (its `decision.kind === …` branches at :70, :84, :90, :105, :128, :146 and a button for `connect`) and `decision-row.test.tsx`, `apps/web/src/messages/en.json` (`decisions.sentence.access_request` **and** `decisions.action.connect`); `routes/chief.ts` includes pending requests in `ChiefState`.

- [x] Tests: the chief asks for "YouTube Studio" with origins and a purpose → pending, appears in the inbox and in `ChiefState`; deciding `connected` with a connection id sets `status` and `connectionId` and wakes the chief (`commented` via an operator comment "Connected YouTube Studio as <name>"); a second pending ask for the same account → 409; declining posts the reason as a comment.
- [x] Commit `feat(access): the Chief asks for an account through the doors the product has`.

### Task 10: the team starts the same hour

**Files:** `apps/server/src/services/org-proposals.ts` — its deps today are `agents.hireWithin`, `keyResults.setOwnerWithin`, `orientation.onTeamApproved`, `tasks.addCommentInTx` (`org-proposals.ts:11-18`); add `projects.createWithin`, `tasks.createWithin` and a key-result read (metric, current, target, date), and wire them in `app.ts`. On approval, per hire with `ownsKeyResultId`: `projects.createWithin` named after the metric (the key from `deriveProjectKey`, D14 — nothing derives one today), `goalId` = the key result's goal, `keyResultId`, lead = the hire; one first task assigned to the hire: "Plan how you will move <metric> from <current> to <target> by <date>; read the objective tree and the findings; your first deliverable is a plan as a document and your first week's tasks"), `onboarding/assets/chief-charter.md` (she creates the first tasks for hires without a key result), tests in `org-proposals.test.ts`.

- [x] **The existing test inverts.** `org-proposals.test.ts:50` asserts every hire has **no** wake, with the comment at :35 that "approval alone must not start four runs"; under D11 that is exactly what it now does. Rewrite both, and say in the comment why the rule changed (the first walk found an idle team).
- [x] Tests: approval creates one project per owned key result with `keyResultId`, a letter key from `deriveProjectKey`, and a first task assigned to the hire; each hire has one `assigned` wake and no more; a hire with no `ownsKeyResultId` gets no project and no wake.
- [x] Commit `feat(chief): approval opens each hire's first project and task`.

### Task 11: the refresh routine and stale bases

**Files:** `apps/server/src/services/onboarding.ts` — after the Chief is hired, in the same transaction's post-commit step, `routines.create(companyId, input, actor)` with exactly:
```ts
{ name: "Refresh the findings", description: "Re-check what the company believes against its sources.",
  instructions: "Re-check every fact older than seven days against the source you read it from. When it has changed, record the new one with `record_fact` and point `supersedes` at the old. Then say in the Boss's conversation which key results now rest on a changed fact. If nothing changed, say nothing and end the run.",
  taskTitle: "Refresh the findings ({date})", agentId: <the Chief>, projectId: null, goalId: null,
  priority: 1, enabled: true, skipWhenOpen: true,
  trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 10_080 }, enabled: true } }
```
(`RoutineCreate` requires `name` and `taskTitle`; `packages/shared/src/api/routines.ts:12,61,128`.) Also `services/orientation.ts` `forPrompt` and `routes/chief.ts` surface `stale` and `unmeasured` per key result; `onboarding/orientation-brief.ts`'s running paragraph mentions them; and the supervision company view gains `staleKeyResults`/`unmeasuredKeyResults` counts — find the `company_status` payload builder in `apps/server/src/services/supervision.ts` first and extend that one place.
- [x] Tests: onboarding creates the routine with the seven-day trigger assigned to the chief and the repeat creates no second; superseding a finding marks its key results stale in `GET goals/{id}` and in `forPrompt`.
- [x] Commit `feat(chief): a weekly refresh of the findings; a changed fact flags the numbers on it`.

### Task 12: the briefs and the charter

**Files:** `apps/server/src/onboarding/orientation-brief.ts` (every stage rewritten to point at the skill: `objective` carries the four moves and the lock rule; `details` is discovery plus the access ask; `research` says what her two open tasks are, that the team task comes once the Boss agrees, and that the conversation hears findings as they land; `okr` presents the tree with bases and asks what to change; `team_pending`/`team` unchanged in substance; `running` mentions the hires' first tasks and the refresh routine), `assets/chief-charter.md` (the desk section names `draft_okr_tree`, `record_fact`, `record_assumption`, `request_access`, `create_project`, `start_decomposition`; removes `draft_okr`), tests.
- [x] Commit `feat(chief): the briefs follow the skill`.

### Task 13: the web

**Files:** `apps/web/src/components/chief/okr-tree-board.tsx` (replaces `okr-board.tsx` on the desk: the objective with its decision badge, sub-objectives indented with their why, key results under leaves with a kind badge, the basis as a chip ("fact", "assumption", "you said") that reveals the statement on hover/expand, an *unmeasured* mark and a *stale* mark; while draft: the stepper on targets and the confirmation only), `findings-card.tsx` (at `research` and later: "What I found" with statement, source link, date; assumptions listed as "Still to prove" with their test task), `access-card.tsx` (pending requests: account, purpose, two buttons: "Connect it" → `/c/{slug}/connectors?section=browse`, "Sign in once" → `/c/{slug}/connectors/{browserConnectionId}` when present; and a "Mark connected" chooser listing the company's connections for the operator), `onboarding-process.tsx` (five steps; `research` step shows the findings card; `okr` shows the tree board; `team_pending` the compact tree), `chief-stage.tsx` (desk slot carries the cards in order: access, findings, board), `goals/goal-tree.tsx` (key results under leaves with current/target, kind, unmeasured, stale), `goals/goal-page.tsx` (basis and measurement per key result; projects listed under the key result they target), `lib/api/{findings,access-requests}.ts`, en.json namespaces `chief.tree.*`, `chief.findings.*`, `chief.access.*`, `goals.keyResults.*` additions; tests per component.
- [x] **Keep `data-testid="okr-board"` on the tree board** so the P10a tests that locate it still work, and update the ones that assert its insides. Breaking today and listed as steps: `apps/web/src/components/chief/okr-board.test.tsx` (all eight cases; it imports `OkrBoard`, `formatKeyResultValue`, `hasDigit`, `stepFor`, `steppedTarget` — move the exported helpers to the tree board or `lib/format.ts` rather than deleting them), `chief-home.test.tsx:108,123`, `onboarding-process.test.tsx:54,65,73,86,94,120`, `live-reply.test.tsx:24,31`. Server and shared, from the tool rename in Task 6: `packages/shared/src/tool-labels.test.ts:28`, `packages/agent-mcp/src/catalog.test.ts:12`, `apps/server/src/routes/agent-chief.test.ts:22-73`.
- [x] Commit `feat(web): the tree, what she found, and the accounts she needs, in the conversation`.

### Task 14: gate

- [x] The full gate as P10a's Task 15 (typecheck, eslint, token lint, package suites, three server shards sequentially, full web jest, scripts, build).

### Task 15: the live walk

- [x] **First, raise her caps for the walk (D15).** `PATCH /companies/{id}/agents/{chiefId}` with `heartbeat.maxDailyRuns: 25, maxDailyCostCents: 1200`. The arithmetic the cap would otherwise break: greeting 1, her question 1, discovery turns 1–2, the run that calls `start_decomposition` 1, the research task 1–3, the tree task 1, the agree run 1, the propose-team task 1, the `approval_approved` run 1, plus one or two hourly heartbeats (`skipTimerWhenNoActionableWork` does not skip while her own tasks are open) = **11–15 runs**. `admission.ts:89-90` refuses at `runsToday >= maxDailyRuns` for every wake, not only timers, with `keep: true`, so at twelve she stalls for the calendar day and the walk cannot finish. At roughly 22 cents a run that is 240–330 cents, inside `maxDailyCostCents` either way. The four hires' first runs add 80–100 cents; the company's $25 hard stop is not at risk and is not raised.
- [x] `npm run db:migrate` on the dev database; a fresh company through the wizard on the real harness. Objective "Create a YouTube channel to make money"; answer discovery with the ski-channel facts; watch her call `start_decomposition` and hear the line; watch the research task record facts (the findings card fills in the conversation); watch the tree land with bases; agree; watch the proposal; approve; confirm each hire has a project against its key result and a first task that started; confirm the refresh routine exists with its seven-day trigger; confirm the access request for YouTube Studio appears with both doors.
- [x] **Last, put the caps back** (`AGENT_ROLE_HEARTBEATS.chief_of_staff`) and pause every agent in the walk company. Record the real run count and cost in Walk findings.

### Task 16: docs and merge

- [ ] Spec status; RESUME; roadmap; demo seed updated to a tree with bases and one access request; merge `p10b/writing-okrs` to `develop` with `--no-ff`, gate green; do not push.

## Walk findings

Walked 2026-10-24 on a fresh company, **Alpine Pass Media**, with the real Claude Code harness. The company was
created through the wizard on a stack started from this worktree against its own database (`hindsight_os_p10b` on
the compose Postgres, port 5440) rather than on the operator's dev stack: that stack serves the main checkout, its
scheduler ticks every thirty seconds against `hindsight_os`, and a walk company there would have been run by
`develop`'s code, which has none of these tools. Both stacks were left as they were found; the walk's stack was
stopped afterwards and its database kept as evidence.

**The objective.** "Create a YouTube channel to make money", then, when she asked, a backcountry ski touring
channel in the Alps for intermediate resort skiers, from scratch, $2,000 a month by the end of next year, ten hours
a week, filming solo. She took the objective as `clarified` — she put the subject into the title and said why in a
note that ends "If any of that wording is wrong, say it and it changes; otherwise it stays yours."

**The research** produced **nine findings and five named guesses** in one run, every finding with a source and the
date she read it. Two of them decide the board: the Partner Program's current bar, and that **from 1 February 2027
it doubles for new applicants** — eight thousand watch hours, not four. She also found the lower fan-funding tier
below full monetization. None of it was recited from memory; the briefs now forbid that and she obeyed them.

**The tree** came back four sub-objectives wide and two deep, fifteen key results on five leaves: the publishing
cadence, the two gates (fan funding first, then the full Program at the doubled bar), the gear money, and the
Boss's own route guides. The gates are `gate`, the cadence `leading`, the money `lagging`. The revenue lines sum to
exactly the $2,000 a month he asked for. Every number names the fact or the guess under it, and the eight-thousand
hour target points at the February 2027 finding — which is the whole thesis of this phase, working.

**The team** was custom, four hires, one owner per number, and her rationale named two gaps without being asked:
nobody on the team can film the Alps, and every gate number is unmeasured until YouTube Studio is connected. She
raised the access request herself. Approval opened a project per hire named after the number it owns, each with its
first task, and all four started. The refresh routine exists, every seven days, next due a week out, `skipWhenOpen`.
She closed all three of her own breakdown tasks herself.

**Two defects, both fixed on the branch.**

1. **The project and her research task were named after the wrong sentence** (`52ff338`). `start_decomposition`
   took the latest message on the conversation, which by then is always the discovery answer, so the project was
   called "Starting from scratch, nothing exists yet". It now takes his **first** message, which is what the stage
   machine treats as his objective. The walk's rows were renamed by hand afterwards; the project key `SFSNEY` was
   left as it was, since identifiers were already allocated against it.
2. **The demo seed had been broken since Task 6** (`a0dedb4`) — it still posted to `/agents/me/okr-drafts`. It now
   walks the P10b orientation and leaves a tree, two findings, a guess and a pending access request behind it.

**Cost: 17 runs, $13.02** — the Chief 8 runs for $5.48, the four hires 9 runs for $7.54. The plan's estimate
(11–15 Chief runs at ~22 cents, plus 80–100 cents for the hires) was **wrong in both directions**: she needed fewer
runs than predicted but each cost about three times as much, because the research run does a lot of real reading,
and the hires' first tasks are not cheap work — they cost eight times the estimate between them. The company's $25
hard stop was never tripped, but at that burn it was perhaps four hire runs away. Anyone budgeting a walk of this
shape should plan on **$12–15, not $3–4**. Every agent was paused at the end and the Chief's heartbeat was restored
to the shipped caps (`intervalSec` 3600, `maxDailyRuns` 12, `maxDailyCostCents` 500).

## Deferred

The scoreboard card and the HUD meters (read the tree); the weekly review, if the Boss confirms it; levels (P10c); voice and the dashboard card (P10d); a slug-stable route for browser saved logins (today the door needs the browser connection's id).
