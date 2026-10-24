# P10b: OKRs that hold — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** draft for the Boss's approval, 2026-10-24. Nothing here is built.

**Spec:** `docs/superpowers/specs/2026-10-24-okrs-that-hold-design.md` (approved). Builds on P10a as merged (`docs/superpowers/plans/2026-10-23-p10a-chief-of-staff-orientation.md`).

**Goal:** The Chief turns the Boss's objective into a tree of objectives with key results that each rest on a finding, an assumption, or the Boss's words; she does it as her own tasks in the company's machinery, after telling the Boss she needs a few hours; she asks for the accounts the team needs through the doors the product has; approving the team gives every hire a first project against the key result it owns; and a routine keeps the findings fresh and flags the numbers that rest on a changed one.

**Architecture:** Objectives are the existing `goals` tree (`parent_goal_id`). Key results gain kind, basis, measurement and a progress history. Two new tables hold the evidence: `findings` and `assumptions`. A new `access_requests` table carries "connect this account" asks that the conversation renders with the two doors. The orientation stage machine gains a `research` stage between discovery and the board; the handoff is a tool (`start_decomposition`) that creates the objective's project and the Chief's three tasks, so the decomposition is runs on tasks under the cost guards. `draft_okr_tree` replaces `draft_okr` and refuses a key result without a basis. The web shows the tree, the findings and the access card inside the conversation; the goal pages show the tree with key results. A doctrine skill, `okrs-that-hold`, carries the procedure and the worked examples and is installed on the Chief at hire.

**Tech stack:** as the repo (TS 5.9 strict, Hono + zod-openapi, Drizzle, Next 16, Vitest/Jest, `packages/agent-mcp`, `packages/skills-catalog`).

---

## Decisions

- **D1. One migration, `0054_okrs_that_hold`**, carries every schema change (Task 1), so the dev database is migrated once and the walk rule fires once.
- **D2. Key results stay capped at three per goal**; a tree has many leaves. `MAX_KEY_RESULTS_PER_GOAL` and the per-leaf bound in the tree tool agree.
- **D3. Basis is required at the API.** A key result without `basisKind` is a 400 from `draft_okr_tree` and from the operator `POST key-results`. `basisKind: "boss"` needs `basisNote` (the Boss's words); `finding`/`assumption` need `basisId` owned by the company.
- **D4. Evidence is company knowledge**, so recording it is a standard claim: a new claim `evidence:write` in the `standard`, `supervisor` and `chief_of_staff` presets. Reading is the existing discovery read surface.
- **D5. Agents create projects through `/agents/me/projects`** (claim `delegation:tasks:create`, the claim that already lets them create tasks). Goals are created only through the tree tool. Routines are created by the server at onboarding, never by an agent.
- **D6. The handoff is a tool, not a brief.** `start_decomposition` creates the project and the three tasks, moves the stage to `research`, and the conversation gets her fixed "give me a few hours" line from the tool's response, so the Boss hears the same sentence every time.
- **D7. Access requests are their own rows**, not interactions and not secret proposals. A request names an account and why; the web renders the two doors (Connectors, or the browser connection's page to add a saved login) and the operator marks it connected by choosing the connection; the Chief sees the state through `GET /agents/me/access-requests`. Credentials never pass through the conversation; `request_credential` stays the only door for a value.
- **D8. Unmeasured is a derived state.** A key result whose `measurementKind` is `platform` and whose `connectionId` is null renders *unmeasured*; nothing is stored for it.
- **D9. Stale is a derived state.** A finding carries `supersededById`; a key result whose basis finding is superseded renders *stale* and appears in the Chief's hourly brief. The refresh routine's run records the new finding with `supersedes`.
- **D10. The stepper gains a step.** Objective · Research · Key results · Team · Go. `details` maps to Objective; `research` to Research.
- **D11. The hires start the same hour.** Approving the org proposal creates, per hire, a project against the key result it owns (key derived from the metric) and a first task assigned to the hire, in the approval transaction. Their `assigned` wakes start their first runs. The cost guards (daily caps, the $25 hard stop) bound this.
- **D12. `draft_okr` is removed**, with its route and tool; the tree tool is the only board writer. The P10a tests that used it move to the tree tool.

## File structure

New: `packages/skills-catalog/skills/okrs-that-hold/SKILL.md`; `packages/shared/src/api/{findings,assumptions,access-requests,okr-tree}.ts`; `apps/server/src/{repos,services,routes}/{findings,assumptions,access-requests}.ts`; `apps/server/src/routes/agent-evidence.ts`, `agent-projects.ts`; `apps/server/src/services/okr-tree.ts`; `apps/web/src/components/chief/{okr-tree-board,findings-card,access-card}.tsx`; `apps/web/src/lib/api/{findings,access-requests}.ts`; migration `0054_okrs_that_hold`.

Modified: `packages/db/src/schema.ts`, `packages/db/src/tables.ts`, `packages/shared/src/domain/claims.ts`, `packages/shared/src/api/{key-results,goals,chief,projects}.ts`, `packages/agent-mcp/src/catalog.ts` (+test), `packages/shared/src/tool-labels.ts` (+test), `packages/skills-catalog/src/catalog.test.ts`, `apps/server/src/app.ts:542-548`, `apps/server/src/services/{key-results,orientation,org-proposals,onboarding,goals,projects,supervisor}.ts`, `apps/server/src/routes/{agent-chief,key-results,goals,chief}.ts`, `apps/server/src/onboarding/{orientation-brief.ts,assets/chief-charter.md}`, `apps/server/src/auth/{capability-table,agent-surface}.ts`, `apps/web/src/components/chief/{onboarding-process,okr-board,team-board,chief-stage}.tsx`, `apps/web/src/components/goals/{goal-tree,goal-page}.tsx`, `apps/web/src/messages/en.json`, `scripts/seed-demo-company.mjs`.

## Standing rules

As P10a's: commits by Chris Latimer only, no AI trailer; never `pnpm db:reset`; dev DB on 5440; server shards sequential and alone in the foreground; nothing imports from `"vitest"`; new write routes in `capability-table.ts`; agent routes in `agent-surface.ts`; new tools in `tool-labels.ts` and `catalog.test.ts`'s ordered list; enum additions mirrored in the migration; after the merge, `npm run db:migrate` on the dev database and a wizard walk before reporting; every agent of a walk company paused when the walk ends.

---

### Task 1: the migration

**Files:** `packages/db/src/schema.ts`, `packages/db/src/tables.ts`, `packages/shared/src/domain/claims.ts` (+test), `packages/shared/src/api/chief.ts` (`OrientationStage`), `apps/server/src/services/portability-map.ts`, migration `0054_okrs_that_hold` (+snapshot +journal).

- [ ] Enums: `orientation_stage` gains `"research"` after `details`; new `key_result_kind` (`gate|leading|lagging|outcome`), `basis_kind` (`finding|assumption|boss`), `measurement_kind` (`platform|agent_report|boss`), `assumption_status` (`open|confirmed|refuted`), `access_request_status` (`pending|connected|declined`). Shared mirrors in `api/chief.ts` (stage) and the new API files (Task 2); `migrate.test.ts` compares enums, so both sides land here.
- [ ] `key_results` gains: `kind key_result_kind NOT NULL DEFAULT 'lagging'`, `basis_kind basis_kind NOT NULL DEFAULT 'boss'` (existing rows read as the Boss's), `basis_id uuid`, `basis_note text NOT NULL DEFAULT ''`, `measurement_kind measurement_kind NOT NULL DEFAULT 'boss'`, `measurement_cadence text NOT NULL DEFAULT 'weekly'`, `connection_id uuid REFERENCES tool_connections(id) ON DELETE SET NULL`; index `(company_id)`.
- [ ] New `key_result_progress` (id, company_id, key_result_id cascade, value numeric(20,4), source measurement_kind, note, recorded_by_kind/id actor pair, run_id, recorded_at); index `(key_result_id, recorded_at)`.
- [ ] New `findings` (id, company_id, statement text, source_url text, source_document_id → documents set null, applies_to text, confidence smallint 1..5, retrieved_at tz, established_by_kind/id actor pair, run_id, superseded_by_id → findings set null, created_at, updated_at); index `(company_id, created_at)`.
- [ ] New `assumptions` (id, company_id, statement, test_task_id → tasks set null, status assumption_status default open, resolved_by_finding_id → findings set null, raised_by_kind/id, created_at, resolved_at).
- [ ] New `access_requests` (id, company_id, account text, purpose text, origins jsonb string[] default [], requested_by_kind/id, status default pending, connection_id → tool_connections set null, decided_by_kind/id, decided_at, created_at); partial unique `(company_id, account) WHERE status='pending'`.
- [ ] `projects` gains `key_result_id uuid REFERENCES key_results(id) ON DELETE SET NULL`.
- [ ] `chief_orientations` gains `objective_project_id → projects set null`, `research_started_at tz`.
- [ ] `claims.ts`: `"evidence:write"` in `CLAIMS` and in the `standard`, `supervisor`, `chief_of_staff` presets; `claims.test.ts` inventory updated.
- [ ] `tables.ts` and `portability-map.ts` (`findings: exported`, `assumptions: exported`, `key_result_progress: exported`, `access_requests: runtime`).
- [ ] Generate: `cd packages/db && npx drizzle-kit generate --name okrs_that_hold`; confirm nothing dropped and no statement uses a label added in the same migration (`migrate.test.ts:283-295`).
- [ ] Run `packages/shared` and `packages/db` suites; `npm run typecheck`. Commit `feat(model): evidence, key result kinds and bases, access requests, the research stage`.

### Task 2: shared shapes

**Files:** `packages/shared/src/api/key-results.ts`, new `findings.ts`, `assumptions.ts`, `access-requests.ts`, `okr-tree.ts`; `goals.ts` (`GoalTreeNode` gains `keyResults: KeyResultSummary[]`, `description`, `ownerName?`); `projects.ts` (`keyResultId` nullable on `Project`, `ProjectCreate`, `ProjectPatch`); `chief.ts` (`ChiefState` gains `findings: Finding[]`, `assumptions: Assumption[]`, `accessRequests: AccessRequest[]`, `objectiveProjectId`); `index.ts` exports; tests per file.

- [ ] `KeyResult` gains `kind`, `basis: { kind, id, note }`, `measurement: { kind, cadence, connectionId }`, `unmeasured: boolean` (derived), `stale: boolean` (derived), `latestProgress: { value, at, source } | null`. `KeyResultCreate` requires `kind` and `basis`; refine: `boss` needs a non-empty note, the others need an id. `KeyResultProgressCreate = { value, source, note? }`.
- [ ] `Finding`, `FindingCreate = { statement 1..1000, sourceUrl?: url, sourceDocumentId?, appliesTo 1..80, confidence 1..5, retrievedAt?: datetime (default now), supersedesId? }`; `Assumption`, `AssumptionCreate = { statement, testTaskId? }`, `AssumptionResolve = { status: confirmed|refuted, findingId? }`.
- [ ] `AccessRequest`, `AccessRequestCreate = { account 1..80, purpose 1..600, origins: url[] ≤10 }`, `AccessRequestDecide = { status: connected|declined, connectionId?: Id }` (connected requires a connection), plus `AccessRequestView` carrying the two doors the server resolves: `connectorsHref` and `browserConnectionId | null`.
- [ ] `OkrTreeDraft`:
  ```ts
  { objective: { title 1..160 (no digits), decision: "as_is"|"clarified"|"scoped"|"pushed_back", decisionNote ≤600 },
    children: Array<{ title 1..160 (no digits), why 1..300,
      keyResults?: KeyResultCreate[] (1..3),
      children?: Array<same without children> }> (1..4 at each level, depth ≤ 3),
    research: { findingIds: Id[], assumptionIds: Id[] } }
  ```
  refine: key results only on nodes without children; every `basis.id` must be in `research` (the server checks ownership too).
- [ ] Commit `feat(shared): the shapes of a tree that holds`.

### Task 3: the skill

**Files:** `packages/skills-catalog/skills/okrs-that-hold/SKILL.md`; `packages/skills-catalog/src/catalog.test.ts:11` (ordered list gains `okrs-that-hold` between `hosted-browser` and `operating-principles`); `apps/server/src/app.ts:542-548` (install both `supervising-the-company` and `okrs-that-hold` for `chief_of_staff`; supervisors keep only the first); `apps/server/src/services/onboarding.test.ts:108` and `routes/agent-hire.test.ts:81` (assert both skills on a chief).

- [ ] Frontmatter: `name: okrs-that-hold`, `description` (one line), `version: 1`, `tags: [doctrine]`. Body sections, in the repo's doctrine voice: 1. The objective is the Boss's decision (the four moves, with the rule that she never rewrites silently and the Boss can lock the words); 2. Decompose before you measure (gates, mechanisms, capabilities; one sentence, no digits, says why; three deep); 3. Key results only on leaves; 4. Kind and basis on every key result (the four kinds and what each target is); 5. Research precedes numbers (`record_finding` with a source and date; `record_assumption` with the task that tests it; `web_search`/browser to confirm a rule); 6. One owner who can move it; 7. Say how it will be measured (`measurement`, the connection, `request_access` when none exists); 8. Review by the tree (stale bases, leading on track with lagging off, what to tell the Boss). Worked examples: the ski channel tree verbatim from the spec; the three refinement cases. No "paperclip"/"hindsight" in the body (`catalog.test.ts:28`).
- [ ] Run `packages/skills-catalog` tests, the two server tests. Commit `feat(skills): okrs-that-hold`.

### Task 4: findings and assumptions

**Files:** `apps/server/src/repos/{findings,assumptions}.ts`, `services/evidence.ts` (one service: `recordFinding`, `listFindings`, `recordAssumption`, `resolveAssumption`, `listAssumptions`, `staleKeyResultIds(companyId)`), `routes/agent-evidence.ts` (`POST|GET /agents/me/findings`, `POST|GET /agents/me/assumptions`, `POST /agents/me/assumptions/{id}/resolve`; claim `evidence:write` for writes), operator reads `GET /companies/{id}/findings`, `GET /companies/{id}/assumptions` (new file `routes/evidence.ts`); `packages/agent-mcp/src/catalog.ts` tools `record_finding` (replaces nothing; note the existing supervision tool is `record_finding` too: rename the new one `record_evidence`? No: the supervision tool is a *finding about a stall*. To avoid two tools with one name, the evidence tools are `record_fact`, `record_assumption`, `resolve_assumption`; descriptions say "a fact the company has established, with its source"), labels ("Recorded a fact", "Recorded an assumption", "Resolved an assumption"); `catalog.test.ts` list.

- [ ] Tests (`routes/agent-evidence.test.ts`): a chief records a fact with a URL and it lists with `retrievedAt`; a `supersedesId` marks the old one superseded; an assumption with a test task resolves to confirmed with a finding; a `general` hire with the standard preset can record a fact (D4); the operator list reads them.
- [ ] Commit `feat(evidence): findings and assumptions, recorded by agents, read by the Boss`.

### Task 5: key results with kind, basis, measurement, progress

**Files:** `apps/server/src/{repos,services,routes}/key-results.ts`; `services/okr-tree.ts` (Task 6 uses it); `routes/key-results.test.ts`.

- [ ] `toKeyResult` reads the new columns, computes `unmeasured` and joins the latest progress; `stale` comes from `evidence.staleKeyResultIds`. `create`/`replaceWithin` validate the basis (D3) and that a `finding`/`assumption` basis id belongs to the company. New `POST /companies/{id}/key-results/{id}/progress` (operator, `goals:write`) and `POST /agents/me/key-results/{id}/progress` (the owner or the Chief; claim `objectives:write` or ownership) writing `key_result_progress` and updating `current`; tool `report_key_result` (label "Reported a key result"). `PATCH` may set `measurement.connectionId`.
- [ ] Tests: create without a basis → 400 naming the field; a `boss` basis needs a note; progress appends and updates `current`; `unmeasured` true for a platform-measured key result with no connection, false once patched with one; `stale` true after its finding is superseded.
- [ ] Commit `feat(goals): key results carry their kind, their basis and how they are measured`.

### Task 6: the tree

**Files:** `apps/server/src/services/okr-tree.ts` (`draftWithin(tx, companyId, chiefId, draft)`: under `lockCompany`, finds the orientation's draft root (or creates it, status `draft`, title = `objective.title`, description carries the decision and note), deletes the previous draft subtree's key results and child goals that are still `draft`, creates children (status `draft`, `parentGoalId`), replaces key results on leaves via `keyResults.replaceWithin`, records `decision`/`decisionNote` on the root goal's description or a new `goals.decision` jsonb — choose `description` with a fixed prefix to avoid a column; `orientation.onDraft(root.id, tx)`); `routes/agent-chief.ts` (`POST /agents/me/okr-tree` replaces `okr-drafts`; `okr-drafts/agree` stays; `onAgreed` flips the whole draft subtree to `active`); `services/goals.ts` `tree` returns `keyResults` per node and `ownerName`; `packages/agent-mcp/src/catalog.ts` tool `draft_okr_tree` (replaces `draft_okr`; input `OkrTreeDraft`'s raw shape; description per the skill); labels; remove `draft_okr` everywhere (catalog list, labels, tests, `agent-chief.test.ts`, fixtures `aChiefCompanyWithAgreedOkr` now posts a tree with the ski-channel shape and recorded findings).

- [ ] Tests: a tree with two children and key results on both lands as four `draft` goals and five key results; a key result on a parent → 400; a basis id not in `research` or not the company's → 400; redrafting replaces the subtree; agreement flips every node to `active`; `GET goals/tree` shows key results under their leaves with kind and basis; a tree deeper than three → 400.
- [ ] Commit `feat(chief): the objective tree replaces the single board`.

### Task 7: agents create projects

**Files:** `apps/server/src/routes/agent-projects.ts` (`POST /agents/me/projects { name, key?, goalId?, keyResultId?, leadAgentId? }` → 201 Project; the key derives from the name when absent; claim `delegation:tasks:create`; the lead defaults to the caller), `services/projects.ts` (`createWithin` accepts `keyResultId`), `packages/agent-mcp/src/catalog.ts` tool `create_project` (label "Created a project"), `catalog.test.ts`, `agent-surface.test.ts` assertion.

- [ ] Tests: the chief creates a project against a key result and it lists under the goal with `keyResultId`; a key collision gets a numbered key; a hire with the standard preset can create one.
- [ ] Commit `feat(projects): an agent opens a project against a key result`.

### Task 8: the handoff is her own work

**Files:** `apps/server/src/routes/agent-chief.ts` (`POST /agents/me/start-decomposition` → 201 `{ project, tasks, line }`), `services/orientation.ts` (`onResearchStarted(projectId)`: `details → research`; `onDraft` now allows `research`; `DRAFTABLE` gains it), `onboarding/orientation-brief.ts` (new `research` paragraph; `details` ends with "when you have the three things, call `start_decomposition`"; `okr` paragraph shows findings count and stale/unmeasured marks), `catalog.ts` tool `start_decomposition` (label "Started the breakdown"), `routes/chief.ts` (`ChiefState` gains findings, assumptions, access requests, `objectiveProjectId`), `services/tasks.ts` (the Chief's own comments at `research` do not move the stage).

- [ ] `start_decomposition` creates: a project named after the objective (key from its words, `goalId` = the draft root if one exists, else null until the tree lands; `okr-tree.draftWithin` sets `projects.goal_id` when it creates the root), three tasks assigned to the Chief with the deliverables named in their descriptions ("Find out what it takes to <objective>: record each fact with `record_fact`…", "Draft the objective tree with `draft_okr_tree`; every key result needs a basis", "Propose the team with `propose_team`; one owner per leading key result"), `blockedByTaskIds` chaining them, and returns `line`: `"That's your objective, Boss. Give me a few hours to find out what it actually takes, and I'll bring you the breakdown and the team to deliver it. I'll post what I find as I find it."` The route posts `line` as her comment on the conversation (so the Boss hears the same sentence every time), without waking her (it is her own comment).
- [ ] Tests: from `details`, the tool creates the project and three chained tasks assigned to the chief, each with an `assigned` wake, the stage is `research`, and the conversation has the line; from `objective` → 409; a second call → 409 (already started).
- [ ] Commit `feat(chief): the breakdown is her own work: a project and three tasks at the handoff`.

### Task 9: access requests

**Files:** `apps/server/src/{repos,services,routes}/access-requests.ts` (agent: `POST|GET /agents/me/access-requests`, claim `tools:request`; operator: `GET /companies/{id}/access-requests`, `POST …/{id}/decide`), `services/access-requests.ts` resolves the two doors: `connectorsHref` is a path the web builds (`/c/{slug}/connectors`), so the service returns `browserConnectionId` (the company's `self_hosted`/`browser_use_cloud` tool connection id, or null) and the web composes hrefs; `catalog.ts` tool `request_access` (label "Asked for access to an account"); `services/inbox.ts` adds an `access_request` decision row (`sentence: "access_request"`, params `{ requester, account }`, actions `connect|decline`), en.json sentence; `routes/chief.ts` includes pending requests in `ChiefState`.

- [ ] Tests: the chief asks for "YouTube Studio" with origins and a purpose → pending, appears in the inbox and in `ChiefState`; deciding `connected` with a connection id sets `status` and `connectionId` and wakes the chief (`commented` via an operator comment "Connected YouTube Studio as <name>"); a second pending ask for the same account → 409; declining posts the reason as a comment.
- [ ] Commit `feat(access): the Chief asks for an account through the doors the product has`.

### Task 10: the team starts the same hour

**Files:** `apps/server/src/services/org-proposals.ts` (on approval, per hire with `ownsKeyResultId`: `projects.createWithin` named after the metric (`"Subscribers"` → key `SUBS`-style via the existing key derivation), `goalId` = the key result's goal, `keyResultId`, lead = the hire; one first task assigned to the hire: "Plan how you will move <metric> from <current> to <target> by <date>; read the objective tree and the findings; your first deliverable is a plan as a document and your first week's tasks"), `onboarding/assets/chief-charter.md` (she creates the first tasks for hires without a key result), tests in `org-proposals.test.ts`.

- [ ] Tests: approval creates one project per owned key result with `keyResultId` and a first task assigned to the hire, each hire has an `assigned` wake, the daily caps still hold (a hire's heartbeat is `intervalSec: 0`).
- [ ] Commit `feat(chief): approval opens each hire's first project and task`.

### Task 11: the refresh routine and stale bases

**Files:** `apps/server/src/services/onboarding.ts` (after the Chief is hired, `routines.create` a routine "Refresh the findings" assigned to her, interval 7 days, `skipWhenOpen`, instructions: re-check every finding older than seven days against its source; record a new fact with `supersedes` when it changed; say in the conversation which key results now rest on a changed fact), `services/orientation.ts` `forPrompt` and `routes/chief.ts` surface `stale` and `unmeasured` per key result; `onboarding/orientation-brief.ts` running paragraph mentions them; `services/supervisor.ts` unchanged (her hourly look reads the tree via `company_status`? no: add `stale`/`unmeasured` counts to the supervision `company_status` payload in `services/supervision.ts`).
- [ ] Tests: onboarding creates the routine with the seven-day trigger assigned to the chief and the repeat creates no second; superseding a finding marks its key results stale in `GET goals/{id}` and in `forPrompt`.
- [ ] Commit `feat(chief): a weekly refresh of the findings; a changed fact flags the numbers on it`.

### Task 12: the briefs and the charter

**Files:** `apps/server/src/onboarding/orientation-brief.ts` (every stage rewritten to point at the skill: `objective` carries the four moves and the lock rule; `details` is discovery plus the access ask; `research` says what the three tasks are and that the conversation hears findings as they land; `okr` presents the tree with bases and asks what to change; `team_pending`/`team` unchanged in substance; `running` mentions the hires' first tasks and the refresh routine), `assets/chief-charter.md` (the desk section names `draft_okr_tree`, `record_fact`, `record_assumption`, `request_access`, `create_project`, `start_decomposition`; removes `draft_okr`), tests.
- [ ] Commit `feat(chief): the briefs follow the skill`.

### Task 13: the web

**Files:** `apps/web/src/components/chief/okr-tree-board.tsx` (replaces `okr-board.tsx` on the desk: the objective with its decision badge, sub-objectives indented with their why, key results under leaves with a kind badge, the basis as a chip ("fact", "assumption", "you said") that reveals the statement on hover/expand, an *unmeasured* mark and a *stale* mark; while draft: the stepper on targets and the confirmation only), `findings-card.tsx` (at `research` and later: "What I found" with statement, source link, date; assumptions listed as "Still to prove" with their test task), `access-card.tsx` (pending requests: account, purpose, two buttons: "Connect it" → `/c/{slug}/connectors?section=browse`, "Sign in once" → `/c/{slug}/connectors/{browserConnectionId}` when present; and a "Mark connected" chooser listing the company's connections for the operator), `onboarding-process.tsx` (five steps; `research` step shows the findings card; `okr` shows the tree board; `team_pending` the compact tree), `chief-stage.tsx` (desk slot carries the cards in order: access, findings, board), `goals/goal-tree.tsx` (key results under leaves with current/target, kind, unmeasured, stale), `goals/goal-page.tsx` (basis and measurement per key result; projects listed under the key result they target), `lib/api/{findings,access-requests}.ts`, en.json namespaces `chief.tree.*`, `chief.findings.*`, `chief.access.*`, `goals.keyResults.*` additions; tests per component.
- [ ] Commit `feat(web): the tree, what she found, and the accounts she needs, in the conversation`.

### Task 14: gate

- [ ] The full gate as P10a's Task 15 (typecheck, eslint, token lint, package suites, three server shards sequentially, full web jest, scripts, build).

### Task 15: the live walk

- [ ] `npm run db:migrate` on the dev database; a fresh company through the wizard on the real harness. Objective "Create a YouTube channel to make money"; answer discovery with the ski-channel facts; watch her call `start_decomposition` and hear the line; watch the research task record facts (the findings card fills in the conversation); watch the tree land with bases; agree; watch the proposal; approve; confirm each hire has a project against its key result and a first task; confirm the refresh routine exists; confirm the access request for YouTube Studio appears with both doors. Budget for the walk: roughly eight runs; pause every agent at the end. Record findings in this plan.

### Task 16: docs and merge

- [ ] Spec status; RESUME; roadmap; demo seed updated to a tree with bases and one access request; merge `p10b/okrs-that-hold` to `develop` with `--no-ff`, gate green; do not push.

## Walk findings

(filled in during Task 15)

## Deferred

The scoreboard card and the HUD meters (read the tree); the weekly review, if the Boss confirms it; levels (P10c); voice and the dashboard card (P10d); a slug-stable route for browser saved logins (today the door needs the browser connection's id).
