# P7: the supervisor — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: built 2026-10-22 on branch `p7/supervisor` (W1–W6; the live drill is written and opt-in, not yet run — see "Live drill, recorded").** The first two drafts made the supervisor a set of rules over the blocked-reason codes with no model anywhere. Chris rejected the premise: his Paperclip supervisor is a Claude Code session that reads tasks, threads and transcripts to find where agents have broken down, and the breakdowns that cost time (an agent confidently doing the wrong thing, work marked done that was not done, two agents contradicting each other, a plan that stopped making sense) are not visible in any row. The "no LLM on the server" rule those drafts rested on was never a decision of his; it was an inference carried forward in the plans, and it is withdrawn. This draft makes the supervisor **a company agent on the operator's harness**, with the rules demoted to a cheap first pass that pages it and a set of bounds on what it may do.

**Goal:** Every stall in a company is found, explained in the operator's words, and either fixed or reduced to one question in the inbox, by an agent that reads what actually happened rather than a code; the operator never reads a log; what the supervisor found and what fixed it is remembered so the next time starts from the answer.

**Architecture:** The supervisor is hired like any agent, with the new role `supervisor`, and runs on whatever harness the operator picks (Claude Code, Codex, any adapter). Its intelligence is the model on that harness, paid for and audited exactly like every other agent's; the server adds no model call. What P7 adds to the server is **the ability to see the whole company and to act on it through the ordinary door**: wide read tools (every open task with its stall and the tail of its thread, a run's transcript, wake and admission history, the plan tree with what each subtask was asked and produced), act tools gated by two new claims (`supervision:read`, `supervision:act`) and a per-company limit page, a shipped skill that is the supervisor's procedure, triggers (the rule-based sweep and a schedule) that wake it with a brief of what looks stuck, and memory of its findings and fixes. The task monitor sentence and the `/learnings` page show its work; a drill with real stalls on a real harness proves it.

**Tech Stack:** Hono 4 + zod-openapi; Zod 4 contracts in `packages/shared`; Drizzle on Postgres (migrations 0047+); the runtime (wakes, admission, executor, prompt); `packages/agent-mcp` (the tools every agent gets, defined once in `catalog.ts` with claims and side-effect kind); `packages/skills-catalog` (shipped skills); the P3 blocker service; the P3 supervisor sweep; `services/memory.ts`; Vitest, Jest.

---

## What exists today (read before touching anything)

- **Agents are hired with a role from `AGENT_ROLES`** (`packages/shared/src/domain/roles.ts`: `ceo cto cmo cfo security engineer designer pm qa devops researcher general`) through `POST /companies/{id}/agents` (`AgentHire`: role, name, charter, `reportsToAgentId`, harness; **no `heartbeat` field** — the heartbeat is set by `AgentPatch` or by the role's default at hire); each role has default name, title and charter. A hire gets a key with claims `["*"]` capped by the agent's trust (`effectiveClaims(preset, extras, revoked)`; presets `standard | low_trust_review` in `packages/shared/src/domain/claims.ts`; the `CLAIMS` namespace is 27 strings such as `discovery:tasks:read`, `delegation:tasks:assign`, `governance:approvals:request`, `tools:use`).
- **A heartbeat is a timer wake** (`runtime/scheduler.ts` enqueues `reason: "timer"` per `HeartbeatPolicy { enabled, intervalSec, wakeOnDemand, maxConcurrentRuns, skipTimerWhenNoActionableWork, maxDailyRuns, maxDailyCostCents }`); admission refuses a timer wake when the agent has no actionable task if `skipTimerWhenNoActionableWork` is true. The run's brief (`runtime/prompt.ts`) carries a wake word per `WakeReason` and the memory recalled for the run (`memory.recallForRun`).
- **An agent's tools** are `packages/agent-mcp/src/catalog.ts`: `me, inbox, list_agents, get_agent, list_tasks, get_task, get_task_context, list_comments, list_documents, get_document, list_document_revisions, list_projects, get_project, list_goals, get_goal, create_task, update_task, add_comment, checkout_task, release_task, request_review, block_task, set_dependencies, schedule_wake, reassign_task, report_progress, upsert_document, hire_agent, request_approval, ask_user_questions, raise_decision, suggest_tasks, request_credential, get_decisions, get_approval_context, api_request`. Each names its claims and `sideEffect`. `api_request` is a generic call under `/api/v1` with the agent's key; **operator routes refuse an agent with `403 operator_only`** (`auth/agent-surface.ts`, `isAgentAllowed(method, path)`; `AGENT_ALLOWLIST` admits `ALL /api/v1/agents/me/*`). P7 opens no operator route; it adds agent-facing routes under `/agents/me/supervision` gated by the new claims.
- **The agent API** (`routes/agent-me.ts`, `services/agent-api.ts`): `me, inbox, checkout, release, forceRelease, queueComment, createTask, upsertDocument, requestReview, blockTask, setDependencies, scheduleWake, reassign`. The boundary check (`trust.assertInsideBoundary`, `outside_boundary`) fences **any agent whose `permissions.boundary` is non-null**; `agents.patch` nulls the boundary when the preset becomes `standard`. A `standard` agent's boundary is therefore the company, and P7 must do the same for `supervisor` (Task 1.1).
- **Operator-only reads the supervisor needs**: `GET /companies/{id}/runs`, `/runs/live`, `/runs/{id}`, `/runs/{id}/events`, `/runs/{id}/log` (byte range), `/runs/{id}/watchdog-decisions`, `/tasks/{id}/blockers` (the stall history), `/supervisor-actions`, `/activity`, `/costs/*`, `/budgets`, `/agents/{id}` with `pauseReason`/`lastError`. Operator-only acts: `/agents/{id}/pause|resume|clear-error`, `/runs/{id}/cancel|retry-now`, `/budget-incidents/{id}/resolve`, `PATCH /tasks/{id}`, `/tasks/{id}/force-release`.
- **The P3 supervisor** (`services/supervisor.ts`) resolves four causes by rule (`retry_exhausted`, `orphaned`, `stranded`, `provider_quota`) with bounds, records `supervisor_actions`, runs every 60 s. **It stays, as the cheap first pass**, and gains one job: paging the supervisor agent.
- **Blockers** (`packages/shared/src/api/blockers.ts`): 50 `BLOCKED_REASON_CODES`, `NEEDS_YOU_CODES`, `BLOCKED_KINDS`, `TaskBlocker` history; `agent_blocked` already carries the agent's own sentence in `params`, which is the precedent for a supervisor's finding carrying its words.
- **Memory** (`services/memory.ts`): `recallForRun` by scope tags; `retainFeedback`. **Skills** (`services/skills.ts`): `forAgent` assembles an agent's enabled skills into its prompt; `putAgents` assigns a skill to agents; shipped skills live in `packages/skills-catalog/skills/<slug>/SKILL.md` with a frontmatter contract and a catalogue test that lists them by name.
- Paperclip has no supervisor agent. Its `/learnings` is a feed of case events by day; its task **monitor** is a sentence in the properties rail with Check now. Both read `missing` in the inventory and are built here.

## Deliberately out of scope

| Not in P7 | Where it goes | Why |
|---|---|---|
| A server-side model call (classify a transcript on every run finish without a full session) | later, if the supervisor's sessions prove too costly | An optimization over a working supervisor, not a prerequisite; it would also be the first API key the server needs. |
| The supervisor hiring or firing agents on its own | never automatic | `hire_agent` exists and is itself an approval; firing is the operator's. |
| Cancelling or closing a task on its own | never automatic | It may propose it with `raise_decision`; nothing it does loses work. |
| Workspace / git conflict and egress stalls | P4b | No workspace yet. |
| Paperclip's `issue_tree_holds` | not built | Nothing here freezes a subtree. |

## Conventions for every task

- Work from `/Users/christopher/repos/hindsight-os` on branch `p7/supervisor`, cut from `develop`. Server tests need the dev Postgres (`HOS_DATABASE_URL` as the gate uses it). **Never run `pnpm db:reset`.** Never touch ports 3100 or 5432–5436; the dev DB is on 5440. Never kill a process you did not start.
- A new table: `packages/db/src/schema.ts`, `pnpm generate` in `packages/db`, rename `0NNN_<name>.sql`, fix `tag` in `_journal.json`, `node scripts/relink-migration-snapshots.mjs`, `node scripts/check-migrations.mjs`, `EXPECTED_TABLES` in `packages/db/src/tables.ts`, `TABLE_PORTABILITY` in `services/portability-map.ts`.
- A new route: the route, a `ROUTE_CAPABILITIES` entry for every mutating company route, the OpenAPI equality lists refreshed from the live document. **Every supervision route lives under `/api/v1/agents/me/supervision/…`, which the agent allowlist (`AGENT_ALLOWLIST`: `ALL /api/v1/agents/me/*`) already admits for every agent key — so `trust.requireClaims("supervision:read" | "supervision:act")` is the sole gate on each, and each route has a test that a key without the claim is refused `403 missing_claim`.** No operator route is opened to agents; the supervision routes are agent-facing views over the same services.
- A new enum value is a migration of its own (`ALTER TYPE … ADD VALUE` commits before any row uses it; see the comment on `taskActivityKind` in `schema.ts`): P7 adds `wake_reason` `supervision`, `pause_reason` `supervisor`, `blocker_resolution` `supervisor`, and nine `supervisor_action_kind` values, all in migration 0047 (Task 1.0).
- A new agent tool: one `define({...})` in `agent-mcp/src/catalog.ts` with `claims` and `sideEffect`, a catalogue test, and a line in the skill that uses it.
- A new blocked-reason code: the code, its `NEEDS_YOU`/kind placement, the sentence under `blocked.<code>` in `apps/web/src/messages/en.json`, a test that induces it. Params carry raw values; the web formats. A sentence an agent wrote (the supervisor's finding, like `agent_blocked`) travels in `params` as the agent's words, and the web shows it as such.
- Gate per workstream before merge: `npm run typecheck`, `npx eslint .`, `npm run lint:tokens`, package vitests, web `npx jest`, the three server shards one at a time, `pnpm test:scripts`, `npm run build`. Break verification: a scratchpad script that mutates each new claim check, bound or trigger and confirms a test fails.
- Commits by Chris Latimer `<chris.latimer@vectorize.io>` only. No AI trailers of any kind.

## File structure

**Created**
- `packages/skills-catalog/skills/supervising-the-company/SKILL.md` — the supervisor's procedure (W3).
- `apps/server/src/services/supervision.ts` (+ `.test.ts`) — the company view, task history, plan tree, findings, limits, triggers (W1, W2, W4).
- `apps/server/src/routes/supervision.ts` — the agent-facing and operator-facing supervision routes.
- `apps/server/src/services/supervision-live.test.ts` — W6: the live drill on a real harness, opt-in.
- `apps/server/src/services/supervisor-drill.test.ts` — W6: induced stalls with a scripted fake harness.
- `apps/web/src/components/supervisor/supervisor-page.tsx`, `apps/web/src/components/tasks/task-monitor.tsx`, `apps/web/src/components/learnings/learnings-page.tsx`, each with a test.

**Modified**
- `packages/shared/src/domain/roles.ts` (role `supervisor` with name/title/charter), `packages/shared/src/domain/claims.ts` (`supervision:read`, `supervision:act`; preset `supervisor`), `packages/shared/src/api/runtime.ts` (`WakeReason` `supervision`), `packages/shared/src/api/blockers.ts` (`supervisor_finding`, `supervisor_paged`), `packages/shared/src/api/supervisor.ts` (findings, limits, monitor, learnings contracts).
- `packages/agent-mcp/src/catalog.ts` — the new tools.
- `apps/server/src/services/supervisor.ts` — the sweep pages the supervisor agent; `runtime/prompt.ts` — the `supervision` wake word and the brief's stall list. (`runtime/admission.ts` needs no change: its no-actionable-work skip and `CHILDREN_GATED` are both `timer`-specific; Task 3.2's tests pin that.)
- `packages/db/src/schema.ts` — `supervisor_findings`, `supervisor_limits`, `task_monitors`; `supervisor_actions` gains `finding_id`.
- `apps/server/src/adapters/fake.ts` — a scripted mode for the drill (W6).

---

## W1: See the company — the read side

**Outcome.** A supervisor agent can learn everything about the company's work in a handful of calls, through its own key, with no operator route and no log file: what is open, what is stuck and for how long, who did what on each task, what every run was asked and produced, and what the system itself already tried.

### Task 1.0: the enum values and the wake reason

**Files:** `packages/shared/src/api/runtime.ts` (`WakeReason` gains `supervision`), `packages/shared/src/api/supervisor.ts` (`SupervisorActionKind` gains `paged, woke_with_instructions, paused, resumed, cleared_error, cancelled_run, retried_run, force_released, raised_budget, reassigned, finding`), `packages/shared/src/api/agents.ts` (`pauseReason` gains `supervisor`), `packages/shared/src/api/blockers.ts` (`TaskBlocker.resolvedBy` gains `supervisor`), `packages/db/src/schema.ts` (the four `hos.enum`s), migration 0047 `supervisor_enums` (`ALTER TYPE … ADD VALUE` only; no row uses a value in this file).

- [ ] **Step 1:** the shared tests that enumerate each enum (`runtime.test.ts`, `agents.test.ts`, `blockers.test.ts`) fail on the new values; the db `check-migrations` script passes only when no value is used in the migration that adds it.
- [ ] **Step 2:** add the values; `pnpm generate`; rename; relink; check. **Step 3:** commit `feat(db): the enum values P7 writes`.

### Task 1.1: the role, the claims, the preset

**Files:** `packages/shared/src/domain/roles.ts`, `packages/shared/src/domain/claims.ts`, their tests (`roles.test.ts`, `claims.test.ts`), `apps/server/src/services/agents.test.ts` (a hire with role `supervisor`).

- Role `supervisor`: name "Supervisor", title "Supervisor", charter: "You keep the company's work moving. You read what the agents did, find where work has stopped or gone wrong, fix what you are allowed to fix, and ask the operator exactly one question when you need one. You never guess from a status when you can read the thread."
- Claims `supervision:read` and `supervision:act`, appended to `CLAIMS`. Preset `supervisor` = `standard` ∪ both. The preset is the default trust of a `supervisor` hire and may be given to any agent by the operator, so a CEO agent can be a supervisor too.
- [ ] **Step 1: failing tests:** `AGENT_ROLES` includes `supervisor` with defaults; `effectiveClaims({preset: "supervisor", …})` includes both claims; a hire with `role: "supervisor"` gets the preset and a heartbeat of `intervalSec: 900, skipTimerWhenNoActionableWork: false` (its work is to look, so an empty inbox is not a reason to skip); `agents.patch` to preset `supervisor` nulls `permissions.boundary` (as it does for `standard`), so a stale low-trust boundary never fences a supervisor — `trust.assertInsideBoundary` fences any agent whose boundary is non-null.
- [ ] **Step 2:** implement: `AGENT_ROLE_HEARTBEATS` in `roles.ts` (the supervisor's row; every other role `null` = the current default) applied in `hireWithin` (`services/agents.ts`); the preset in `patch`'s boundary-clearing branch; the agent page's role picker and the hire dialog list the new role (web test).
- [ ] **Step 3:** commit `feat(agents): the supervisor role and its two claims`.

### Task 1.2: the company view

**Files:** `apps/server/src/services/supervision.ts`, `supervision.test.ts`; `routes/supervision.ts`: `GET /api/v1/agents/me/supervision/company` (`supervision:read`); `CompanySupervisionView` in `packages/shared/src/api/supervisor.ts`.

One call, one screen's worth of truth, sized for a model to read (hard caps, oldest-stall first):

```ts
export const CompanySupervisionView = z.object({
  asOf: z.iso.datetime(),
  agents: z.array(z.object({ id: Id, name: z.string(), role: AgentRole, status: AgentStatus, pauseReason: z.string().nullable(), lastError: z.string().nullable(), openTasks: z.number().int(), lastRunAt: z.iso.datetime().nullable(), lastRunOutcome: RunOutcome.nullable(), runsToday: z.number().int(), costTodayCents: z.number().int() })),
  tasks: z.array(z.object({
    id: Id, identifier: z.string(), title: z.string(), status: TaskStatus, assignee: Actor.nullable(), projectKey: z.string().nullable(), parentId: Id.nullable(),
    blockedReason: BlockedReason.nullable(), stoppedForMinutes: z.number().int().nullable(),
    lastActivityAt: z.iso.datetime().nullable(), lastActivityKind: z.string().nullable(),
    lastRun: z.object({ id: Id, finishedAt: z.iso.datetime().nullable(), status: RunStatus, outcome: RunOutcome.nullable(), summary: z.string().nullable() }).nullable(),
    openQuestion: z.boolean(), openApproval: z.boolean(), childrenOpen: z.number().int(),
    /** The last three comments, trimmed to 300 characters each: enough to see the conversation's shape without the thread. */
    threadTail: z.array(z.object({ at: z.iso.datetime(), author: z.string(), text: z.string() })).max(3),
  })).max(200),
  liveRuns: z.array(z.object({ id: Id, agentId: Id, taskId: Id.nullable(), startedAt: z.iso.datetime(), silentForSeconds: z.number().int() })),
  systemActions: z.array(SupervisorAction).max(20),   // what the rules already tried, newest first
  openDecisions: z.number().int(), openSupervisorQuestions: z.number().int(),
}).meta({ id: "CompanySupervisionView" });
```

- [ ] **Step 1: failing tests:** a company with two agents and five tasks (one blocked `approval_pending` for 3 h, one with three `no_progress` runs, one done) → the view lists the open ones oldest-stall first with `stoppedForMinutes ≥ 180`, the thread tails trimmed, the agents' last outcomes; a key without `supervision:read` → `403 missing_claim`; a `low_trust_review` key → the same.
- [ ] **Step 2:** implement as a small number of batched queries (not one per task); the thread tail comes from `task_comments` and `task_activity` joined once.
- [ ] **Step 3:** commit `feat(supervision): the company in one call`.

### Task 1.3: task history, run transcript, plan tree, the log

**Files:** `supervision.ts`, `routes/supervision.ts`: `GET /api/v1/agents/me/supervision/tasks/{id}/history`, `GET /api/v1/agents/me/supervision/runs/{id}/transcript?from=&limit=`, `GET /api/v1/agents/me/supervision/plan/{taskId}`, `GET /api/v1/agents/me/supervision/log` (system actions newest first; findings join it in Task 2.3) — all `supervision:read`; contracts `TaskHistory`, `RunTranscript`, `PlanTree`, `SupervisionLog`. **Every run lookup goes through `repos/runs.findRun(db, companyId, id)`, never `findRunById(db, id)`, which is not company-scoped.**

- **Task history**: the task, its full thread (comments and activity, oldest first), its runs with `status/outcome/summary/finishedAt/costCents`, its blocker history (`task_blockers`), its wakes with admission results (`wakes` with `status` and refusal code), the interactions on it, the supervisor actions on it. Capped at the last 50 runs and 500 thread rows with `truncated: true` when cut.
- **Run transcript**: the run's events (`run_events` after `from`, at most `limit ≤ 500`) **filtered to the allowlist `status, assistant, tool_use, tool_result, usage`** — `log` and `stderr` kinds are excluded by name, because `run_event_kind` includes them and selecting "events" would hand over the whole log — each trimmed to 2 000 characters, plus `logBytes` and a `logTail` of the last 8 KB of raw output. That tail is the one place raw output reaches an agent; the whole log stays the operator's, and a direct `GET /companies/{id}/runs/{id}/log` from an agent key stays `403 operator_only`.
- **Plan tree**: from a task or goal down: each node's title, status, assignee, what it was asked (description first 500 chars), what it produced (last run summary, documents' titles, `done` or not), blocked reason. Depth ≤ 6, nodes ≤ 300.
- [ ] **Step 1: failing tests** for each, including the caps and the claim refusal; a transcript of a run that has `log` and `stderr` events contains neither; a transcript request for a run that belongs to **a second company** → 404; the log route lists the P3 actions newest first.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): a task's history, a run's transcript, a plan's tree`.

### Task 1.4: the tools

**Files:** `packages/agent-mcp/src/catalog.ts`, `catalog.test.ts`.

- `company_status` → the company view. `task_history {taskId}`. `run_transcript {runId, from?, limit?}`. `plan_tree {taskId | goalId}`. `supervisor_log` → `GET /agents/me/supervision/log` (Task 1.3; findings join it in 2.3). All `claims: ["supervision:read"]`, `sideEffect: "read"`.
- [ ] **Step 1: failing tests:** each tool calls its route with the agent's key and returns the body; the catalogue test's list of tool names includes the five.
- [ ] **Step 2:** implement; `api_request` is unchanged (the new routes are under `/agents/me/supervision`, so it reaches them too).
- [ ] **Step 3:** commit `feat(agent-mcp): the supervisor's five read tools`.

---

## W2: Act — the authority and its bounds

**Outcome.** A supervisor can fix what it finds, through the same policy and audit as every agent, within limits the operator sets on one page, and never twice against the operator's visible choice.

### Task 2.1: the limits

**Files:** `supervisor_limits` table (one row per company; migration 0047), `SupervisorLimits` in shared, routes `GET/PUT /companies/{id}/supervisor-limits` (`company:configure`), `apps/web/src/components/supervisor/supervisor-page.tsx` (the form section; the page grows in W5).

```ts
export const SupervisorLimits = z.object({
  mayReassign: z.boolean().default(true),
  mayWakeWithInstructions: z.boolean().default(true),
  mayPauseAgents: z.boolean().default(true),
  mayCancelRuns: z.boolean().default(true),
  mayForceRelease: z.boolean().default(true),
  /** 0 = may not raise a budget; else may raise a policy's ceiling by at most this percent per window. */
  maxBudgetRaisePercent: z.number().int().min(0).max(50).default(0),
  /** At most this many supervisor runs per hour per company; the sweep's paging respects it too. */
  maxRunsPerHour: z.number().int().min(1).max(60).default(4),
  /** Page the supervisor when a Needs-you stall is this old and the operator has not acted. */
  pageAfterMinutes: z.number().int().min(5).max(1440).default(30),
}).meta({ id: "SupervisorLimits" });
```

- [ ] **Step 1: failing tests:** GET defaults; PUT round-trips; a non-admin is refused.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): the limits the operator sets`.

### Task 2.2: the act routes and tools

**Files:** `routes/supervision.ts` (agent-facing acts under `/api/v1/agents/me/supervision/…`, all `supervision:act`, each checking the matching limit and refusing with `403 supervisor_limit` and a sentence naming the limit), `services/supervision.ts`, `packages/agent-mcp/src/catalog.ts`, tests for each.

| tool | route | what it does | bound |
|---|---|---|---|
| `wake_agent {agentId, taskId?, instructions}` | `POST …/wake` | `wakes.enqueue` with `reason: "supervision"` and the instructions in the payload; the brief shows them under "The supervisor asks" | `mayWakeWithInstructions`; one per agent+task per hour |
| `pause_agent {agentId, reason}` / `resume_agent {agentId}` / `clear_agent_error {agentId}` | `POST …/agents/{id}/pause|resume|clear-error` | `agents.pause(companyId, id, "supervisor")` — a new `pause_reason` value (Task 1.0), so a supervisor's pause is never written as `manual`; `resume(…, { onlyPauseReason: "supervisor" })`, so the operator's own pause is **structurally** out of reach, not checked; `clearError` as it is | `mayPauseAgents` |
| `cancel_run {runId, reason}` / `retry_run {runId}` | `POST …/runs/{id}/cancel|retry-now` | `runs.requestCancel` gains an `actor` and writes `result.cancelledBy: "supervisor"` (today it takes none and hardcodes `operator`); `runs.retryNow(companyId, runId, actor)` with the supervisor as actor — a non-null actor is treated as the operator's retry and `MAX_ATTEMPTS` applies, which is the intended bound | `mayCancelRuns`; retry once per run |
| `force_release {taskId}` | `POST …/tasks/{id}/force-release` | `agentApi.forceRelease` | `mayForceRelease` |
| `raise_budget {incidentId, percent}` | `POST …/budget-incidents/{id}/raise` | `budgets.resolveIncident(…, { action: "raise_budget_and_resume", amountCents: ceil(policy.amountCents × (1 + p/100)) })` | `p ≤ maxBudgetRaisePercent`; once per window |
| `reassign_task` (exists) | the existing route | `agentApi.reassign` already works on any company task; it refuses only the bound task (`p.taskId`, null on a company-scope supervision run) and done, cancelled or in-review tasks. P7 adds the `mayReassign` check and the operator-choice check to the existing path when the caller holds `supervision:act` | `mayReassign` |
| `record_finding {taskId?, agentId?, summary, cause?, resolvedBy?}` | `POST …/findings` | Task 2.3 | — |

Everything the operator chose is final, each checked where that choice actually lives (there is no one table for it):

- **Pause:** `pause_reason = 'manual'` on the agent means the operator paused it; `resume_agent` cannot touch it because it resumes only `supervisor` pauses. No window: a manual pause holds until the operator lifts it.
- **Reassign:** a `task_activity` row of kind `assigned` with `actor_kind = 'user'` on the task within the last 7 days → `reassign_task` is refused `409 operator_decided`.
- **Cancel:** `runs.result.cancelledBy = 'operator'` on the run → `retry_run` is refused `409 operator_decided`; a run the supervisor cancelled (`cancelledBy: 'supervisor'`) may be retried once.

Each has its own test. **`wakes.enqueue` refuses an agent that is paused or carries `lastError`**, so the skill (W3, step 4) orders `clear_agent_error` / `resume_agent` before `wake_agent`, and the drill asserts the refusal when the order is wrong.

- [ ] **Step 1: failing tests:** each route with the claim and the limit on → the effect and an audit row with the supervisor as actor; with the limit off → `403 supervisor_limit` and a sentence; without the claim → `403 missing_claim`; the three operator-choice refusals; `raise_budget` above the percent → refused; a second `wake_agent` within the hour → `409`.
- [ ] **Step 2:** implement; every act writes a `supervisor_actions` row with the Task 1.0 action kinds and `agentId` = the supervisor, so the existing `/supervisor-actions` list and the learnings feed show them beside the rules' own. **A new recorder, not `supervisor.record()`**: that one always re-blocks the task with its `code + params` and would overwrite a finding's sentence. `supervision.recordAction({…, cause: "supervisor_judgement", code: <the action kind>})` writes the row and touches no blocker; `cause` and `code` are `text NOT NULL` on the table and those are their values for a judged act.
- [ ] **Step 3:** commit `feat(supervision): the supervisor acts through the ordinary door, within limits`.

### Task 2.3: findings

**Files:** `supervisor_findings` table (migration 0048: `id, company_id, supervisor_agent_id, run_id, task_id (nullable), subject_agent_id (nullable), summary text, cause (BlockedReasonCode nullable), severity info|stuck|wrong, resolution text nullable, resolved_by_action_id nullable, created_at`), `SupervisorFinding` in shared, `supervisor_actions.finding_id`, codes `supervisor_finding` (needs you, kind `needs_decision`: "{agent} looked at this: {summary}") and `supervisor_paged` (waiting: "The supervisor is looking at this."), route `POST /agents/me/supervision/findings`, `GET /agents/me/supervision/log`, `GET /companies/{id}/supervisor-findings` (read).

A finding is the supervisor's one sentence about one thing: what is wrong and, when it fixed it, what it did. `record_finding` with a `taskId` sets the task's blocker to `supervisor_finding {agent, summary}` when `severity` is `stuck` or `wrong` and nothing is `resolvedBy`; when `resolvedBy` names an action the finding clears the task's open blocker with `resolvedBy: "operator"`'s sibling value `supervisor` (added to `TaskBlocker.resolvedBy`) and the sentence becomes the action's own code. A finding on an agent without a task is the agent card's line. The finding's `summary` is the supervisor's words, stored as such, like `agent_blocked`'s; it is never a code.

- [ ] **Step 1: failing tests:** a finding with `severity: stuck` on a task → the task's `blockedReason` is `supervisor_finding` with the summary in params and it is in the inbox's Needs you; a finding with `resolvedBy` → the blocker cleared `supervisor` and the action linked; the log lists findings and system actions interleaved newest first; a finding longer than 500 characters is refused with a sentence.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): findings — one sentence per thing, as the task's own`.

---

## W3: The skill — what a supervisor does

**Outcome.** A supervisor woken with a brief knows how to work: what to read first, what counts as stuck or wrong, what it may fix on its own, when to ask, and how to leave the company better informed than it found it. The skill is the product's judgement, written down, and the operator can read and fork it like any shipped skill.

### Task 3.1: `supervising-the-company`

**Files:** `packages/skills-catalog/skills/supervising-the-company/SKILL.md`, `packages/skills-catalog/src/catalog.test.ts` (the shipped list), `apps/server/src/services/agents.ts` (after a `supervisor` hire **commits**, `skills.install(companyId, "supervising-the-company", null, [...alreadyAssigned, newAgentId], actor)` — not `putAgents`, which deletes every assignment for the skill before inserting the ids it is given and opens its own transaction, so it can neither run inside `hireWithin` nor be passed one id; test in `agents.test.ts` that two supervisors both keep the skill).

The procedure, in the skill's own words (this is the spec; the file says it better):

1. **Triage from the brief, then the company.** The wake brief lists what paged you (tasks and causes) or says it is the schedule. Call `company_status` once. Order by `stoppedForMinutes`, then by `lastRunOutcome` of `no_progress`, then by agents with `lastError` or a pause.
2. **Read before judging.** For each candidate: `task_history`. If a run looks wrong, `run_transcript` for that run only. If the task is part of a plan, `plan_tree` to see whether the plan still makes sense. Never decide from a status alone; the thread and the transcript are where the breakdown shows.
3. **Name what is wrong in one sentence.** Stuck (nothing will happen without a change), wrong (something happened that should not have: the wrong task done, done claimed and not done, two agents contradicting), or fine (leave it, and say so only if you were paged about it).
4. **Fix what is yours to fix.** In this order of preference: if the agent is paused by you or in error, `resume_agent` / `clear_agent_error` first — a wake is refused while either holds; then comment with specific instructions and `wake_agent`; `reassign_task` to the agent whose charter fits, with a reason in the comment; `retry_run` or `cancel_run` for a run that is plainly dead or plainly looping; `force_release` a task an agent abandoned; `resume_agent` or `clear_agent_error` when the cause is gone; `raise_budget` within your limit when the work is worth it and say why. Each of these is refused if the operator set a limit or already chose; take the refusal as the answer.
5. **Ask exactly one question when the decision is a person's.** `raise_decision` with the options you would choose between, or `ask_user_questions` when you need a fact. One per thing. Check `get_decisions` first; it may already be answered.
6. **Record the finding.** `record_finding` for everything you judged stuck or wrong, with what you did or asked. A finding is the sentence the operator reads on the task; write it for them.
7. **Leave nothing silent.** A task you were paged about ends your run with a finding, an action, a question, or an explicit "fine, because…".
8. **Never:** hire or fire, cancel a task, undo what the operator did by hand, read a log when the transcript answers, act twice on the same thing in one run, or spend past your budget.

- [ ] **Step 1:** the catalogue test lists the new skill; the hire test shows a supervisor has it.
- [ ] **Step 2:** write the skill; no product name in it (the catalogue's borrowed-names test).
- [ ] **Step 3:** commit `feat(skills): supervising-the-company — what a supervisor does`.

### Task 3.2: the brief

**Files:** `runtime/prompt.ts` (the wake word: "You were woken to supervise. What looks stuck is listed below; the company is one call away."; the brief renders the wake payload's `stalls: [{taskIdentifier, cause, stoppedForMinutes}]` and, for `wake_agent`, the instructions block "The supervisor asks" for the woken agent), tests in `prompt.test.ts` and `admission.test.ts`. The `supervision` `WakeReason` itself lands in Task 1.0. `admission.ts` is unchanged: the no-actionable-work skip and `CHILDREN_GATED` are `timer`-only, so a `supervision` wake is already admitted; the test pins it so a later change cannot silently gate the supervisor.

- [ ] **Step 1: failing tests:** the brief for a `supervision` wake with two stalls renders both lines; a `supervision` wake with `actionableTasks: 0` is admitted (pinned); an ordinary agent's brief after `wake_agent` shows the instructions under its own heading.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(runtime): the supervision wake and the supervisor's brief`.

---

## W4: Triggers and memory

**Outcome.** The supervisor is woken when it is needed, not constantly: by the rule-based sweep for stalls the rules cannot resolve or that have aged past the operator's threshold, and on its own schedule otherwise. What it found and fixed is remembered, for it and for the agents it supervised.

### Task 4.1: the sweep pages the supervisor

**Files:** `services/supervisor.ts`, `supervisor.test.ts`.

After its own four causes, the sweep looks for: any open `NEEDS_YOU` blocker older than `pageAfterMinutes` with no operator activity on the task since it was set; any task whose last three runs ended `no_progress`; any agent with `lastError` for longer than `pageAfterMinutes`; any live run silent longer than the watchdog's `suspicious` threshold. For each company with at least one hit and a `supervisor`-preset agent that is active, it enqueues one `supervision` wake carrying up to 20 stalls, sets `supervisor_paged` on each paged task that has no `NEEDS_YOU` blocker (it never overwrites one), and records `paged`. Bounds: one page per company per `60 / maxRunsPerHour` minutes; a task paged in the last hour is not listed again unless its cause changed. A company with no supervisor agent is left exactly as P3 left it.

- [ ] **Step 1: failing tests:** a company with a supervisor and an `approval_pending` blocker 31 min old → one `supervision` wake for the supervisor with that task in the payload; the same company 5 min later with a new stall → no second wake (bound); a company without a supervisor → none; the operator commented on the task → not paged.
- [ ] **Step 2:** implement. **Step 3:** break check: the bound removed → a second wake appears and the test fails. **Step 4:** commit `feat(supervisor): the rules page the supervisor agent`.

### Task 4.2: memory

**Files:** `services/memory.ts` (`retainFinding(company, supervisor, finding)` with a **nullable task** — `retainFeedback` requires one, so this is its own function — tagged with the subject agent's scope tags, `task:<identifier>` when there is one, and `kind:supervisor`; `recallForSupervision(company, supervisor, stalls)` with an **explicit query string** built from the paged tasks' identifiers and causes, over `kind:supervisor`, `maxTokens: 1500` — `recallForRun` builds its query from the task and goal titles and returns `[]` when both are empty, which a company-scope supervision run always is), `supervision.ts` (retain after every finding), `runtime/prompt.ts` (the supervision brief calls the new recall), tests.

Retained content is the finding's own sentence plus a structured trailer: `… | task=ACME-12 | agent=writer | cause=unproductive_streak | action=reassigned:editor | at=2026-10-22T14:03:00Z`. The subject agent recalls it on its next run (so an agent that was corrected knows it); the supervisor recalls it on its next supervision run (so it starts from the answer).

- [ ] **Step 1: failing tests:** after a finding, the fake Hindsight bank holds one item with both scope tag sets; the subject agent's `recallForRun` returns it; the supervisor's `supervision` brief includes it under "What you found before". A retain failure is logged and the finding still lands.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): findings remembered, for the supervisor and the supervised`.

---

## W5: Surfaces

### Task 5.1: the task monitor

**Files:** `task_monitors` table (migration 0049: `task_id` pk, `company_id`, `last_checked_at`, `last_checked_by` `rules|supervisor`, `attempt`, `verdict`), `TaskMonitor` in shared, routes `GET /companies/{id}/tasks/{id}/monitor`, `POST …/monitor/check` (`tasks:write`), `apps/web/src/components/tasks/task-monitor.tsx` (+ test) in the properties pane.

`verdict`: `clear` (no open blocker), `watching` (a waiting-kind blocker), `needs_you` (a Needs-you blocker with no finding), `supervisor` (the latest word is a finding or a supervisor action; the finding's summary is the detail), `paged` (a supervision wake is queued or running for it). `attempt` counts supervisor actions and findings on the task. `last_checked_at` is the later of the sweep's evaluation and the supervisor's last finding. **Check now** does two things in order: runs the rule sweep for that task, then, if a supervisor agent exists, enqueues a `supervision` wake with just that task (counted against `maxRunsPerHour`; refused with a sentence when the hour is spent) and sets `paged`. The rail reads `Monitor: Supervisor — "Writer is editing the wrong document" · checked 4m ago · after attempt 2`.

- [ ] **Step 1: failing tests:** the five verdicts from induced states; Check now pages once and refuses the second within the bound; the web renders the sentence and posts Check now.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): the task monitor sentence and Check now`.

### Task 5.2: `/learnings`

**Files:** `services/learnings.ts` (+ test), `LearningEvent`/`LearningEventList` in shared, route `GET /companies/{id}/learnings?before=&limit=`, `apps/web/src/components/learnings/learnings-page.tsx` (+ test) at `/c/{slug}/learnings`, nav item beside cases and pipelines.

`LearningEvent { id, at, kind, params, text?, taskId?, agentId?, href }` with `kind` one of `finding` (text = the summary), `supervisor_action`, `system_action` (the rules'), `decision_answered` (a supervisor-raised decision the operator answered), `feedback_retained`, `case_review`, `case_forced_move`. Grouped by day; filters by kind and agent; a `UNION ALL` over the source tables, no new table.

- [ ] **Step 1: failing tests:** one event per source → seven rows newest first; paging; empty state; the web groups by day.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(learnings): what the company learned, by day`.

### Task 5.3: the supervisor page

**Files:** `apps/web/src/components/supervisor/supervisor-page.tsx` (+ test) at `settings/supervisor`.

Sections: who the supervisor is (the agent, with Hire one if none, linking to the hire dialog with the role preset), the limits form (2.1), findings (newest first, with the task link), system actions, and a "Page the supervisor now" button (a company-wide `supervision` wake with the current stalls, bounded like Check now).

- [ ] **Step 1: failing tests:** no supervisor → the hire prompt; the form round-trips; findings render; the page-now button posts and shows the bound's sentence when refused.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervision): the supervisor page`.

### Task 5.4: the strip and the inbox

**Files:** `apps/web/src/components/tasks/task-action-strip.tsx` (+ test), `apps/web/src/components/inbox/*` (the Needs-you row for `supervisor_finding`).

- `supervisor_finding`: the summary as the sentence, "Ask the supervisor to look again" (Check now) as the remedy, and the decision card inline when the supervisor raised one for this task (existing `decision` inbox kind, matched by `taskId`).
- `supervisor_paged`: the sentence and nothing to press.
- [ ] **Step 1: failing tests:** both renderings; the remedy posts Check now. **Step 2:** implement. **Step 3:** commit `feat(tasks): the strip shows the supervisor's finding and asks it to look again`.

---

## W6: Review — the drill, scripted and live

### Task 6.1: a scripted supervisor

**Files:** `apps/server/src/adapters/fake.ts` (a `script` mode: the fake harness, given a list of tool calls in the run's config, performs them through the real agent MCP client against the real API with the run's key, in order, and finishes), `supervisor-drill.test.ts`.

The scripted fake is not a model; it is the way to prove the plumbing end to end: that a supervisor run can see the company, read a history and a transcript, act within limits, record a finding, and that everything lands where the operator looks. One case per act tool and per trigger, each: induce the stall with the fakes, let the sweep page the supervisor (or Check now), run the scripted supervisor (`company_status`, `task_history`, the act, `record_finding`), then assert: the task's sentence, the inbox (one row, never two), the `supervisor_actions` and `supervisor_findings` rows, the audit row with the supervisor as actor, the memory item, and that no operator route was called by the agent key (`403 operator_only` count is zero because the agent routes exist; a direct `GET /companies/{id}/runs/{id}/log` from the agent key is still refused).

- [ ] **Step 1:** the `it.todo` list, one per row of the W2 table plus one per trigger in 4.1 plus the operator-choice refusals and the limits.
- [ ] **Step 2:** the scripted fake and the first case green; then the rest.
- [ ] **Step 3:** commit `test(supervision): the drill — a scripted supervisor through the real door`.

### Task 6.2: the live drill

**Files:** `apps/server/src/services/supervision-live.test.ts`, opt-in with `HOS_LIVE_SUPERVISOR=1` and a `claude` or `codex` binary on PATH (as `claude-live.test.ts` does).

Hire a real supervisor on the real harness. Induce three stalls a model can only find by reading: a task whose thread shows the agent answered a different question than it was asked; a task marked done whose document is empty; two agents whose last comments contradict each other. Page the supervisor. Assert, within a budget cap: three findings exist, each names the right task, at least one action or decision per finding, no operator-only route was called, and the run's cost is on the ledger. The assertions are on rows, not on the model's prose.

- [ ] **Step 1:** the scaffold, as `routes/claude-live.test.ts` does it: `const enabled = process.env.HOS_LIVE_SUPERVISOR === "1" && binary !== null; describe.skipIf(!enabled)(…)` with three `it.todo` stalls named for what the model must notice.
- [ ] **Step 2:** the fixtures: three companies' worth of thread, document and comment rows written through the API (not the db), a `maxDailyCostCents` on the supervisor's heartbeat as the budget cap.
- [ ] **Step 3:** the assertions on `supervisor_findings`, `supervisor_actions`, decisions, the audit log and the cost ledger; run it on this machine before closing P7 and record the run (cost, duration, what it found) in this plan under "Live drill, recorded".
- [ ] **Step 4:** commit `test(supervision): the live drill on a real harness`.

### Task 6.3: close

- [ ] Re-walk the inventory: `/learnings` and the task monitor read `done`; the roadmap's P7 section says what landed and what was left out; the status line says P7 shipped.
- [ ] Full gate; merge `p7/supervisor` to `develop`.

---

## Decisions

1. **The supervisor is an agent.** Its model is the operator's harness, its cost is on the ledger, its tools go through the same policy and audit, its trust is a preset the operator can fence. The server's intelligence is the view it offers and the bounds it enforces, not a judgement of its own.
2. **Rules page; they do not decide.** The P3 sweep keeps its four safe, certain fixes and otherwise exists to notice and to bound. It wakes the supervisor rather than guessing.
3. **The operator's choice is final for seven days.** A manual pause is not undone, a hand reassignment is not redone, a cancelled run is not retried. Checked in the service, refused with a sentence.
4. **One finding per thing, in the supervisor's words.** Stored as its words, like `agent_blocked`, because an operator asked for a sentence written for them, not a code. Everything else on a row stays `code + params`.
5. **Bounded means once and within a limit.** Per agent and task per hour for a wake, per run for a retry, per window for a budget, and a company-wide runs-per-hour cap that the sweep and Check now both respect.
6. **Nothing it does loses work.** No hire, no fire, no task cancelled, no document deleted. It proposes those with a decision.
7. **The skill is the judgement.** What counts as stuck or wrong, the order of remedies, and when to ask are written in a skill the operator can read and fork, not in code.
8. **No server-side model call in P7.** Deliberately deferred, not forbidden: the first supervisor should prove whether full sessions are enough before a cheaper classifier is added.

## Open points, named rather than decided

- Whether a company may have more than one supervisor (today: the sweep pages the first active `supervisor`-preset agent; a second is ignored with a log line).
- The default `intervalSec` for a supervisor hire (15 min here; the drill's cost numbers will say whether that is right).
- Whether `company_status` should carry the whole thread tail for tasks with an open finding, since the supervisor will read those first anyway.

## What landed, by workstream (2026-10-22)

- **W1.** Enum migration 0047; role `supervisor` with charter, heartbeat (15 min, never skips) and preset; claims `supervision:read`/`supervision:act`; `services/supervision.ts` with the company view, task history, run transcript (log and stderr excluded, 8 KB tail), plan tree (recursive schema registered as `PlanNode`), log; five read tools in the agent catalogue. Tests: `routes/supervision.test.ts`.
- **W2.** Migration 0048 (`supervisor_limits`, `supervisor_findings`, `supervisor_actions.finding_id`); the nine act routes and tools; the `supervisor` pause reason; `requestCancel` records who cancelled; operator-choice checks per kind; findings as the task's sentence (`supervisor_finding`). Tests: `routes/supervision-acts.test.ts`.
- **W3.** Skill `supervising-the-company`, installed on a supervisor hire through a late-bound `afterHire` seam; the `supervision` wake word, "What looks stuck" and "The supervisor asks" in the brief; admission pinned. Tests: `runtime/prompt.test.ts`, `admission.test.ts`, `routes/agent-hire.test.ts`.
- **W4.** `supervisor.pageSupervisors` (aged Needs-you stalls the operator left alone, three no-progress runs, agents in error, silent runs; one page per `60/maxRunsPerHour` minutes; no task twice in an hour; `supervisor_paged` where nothing stronger is said); `memory.retainFinding` and `recallForSupervision`. Tests: `services/supervisor.test.ts`, `routes/supervision-acts.test.ts` (memory).
- **W5.** The task monitor, computed from rows rather than a table (verdicts clear/watching/needs_you/supervisor/paged; Check now pages within the bound); `GET /learnings` as a union over findings, acts, answered decisions and case moves by a person; the Learnings page, the Supervisor settings page, the monitor row in the task rail, the strip's "Ask the supervisor to look again". Tests: `routes/supervision-surfaces.test.ts`, web tests for each component.
- **W6.** The fake adapter's `script` mode; `services/supervisor-drill.test.ts` (a scripted supervisor paged by the rules sees the company, wakes the writer with instructions, records a finding; a refusal inside a run; the schedule); `services/supervision-live.test.ts` (opt-in, `HOS_LIVE_SUPERVISOR=1`).

**Deviations from the plan, named.** The task monitor is computed, not a `task_monitors` table: every value it shows is already on a row, and a second copy would drift. The learnings feed's case rows are `transitioned`/`resolved` case events by a person (the schema has no review or forced-move kind). `pageSupervisors` also lists `silent_run` as a cause string in the brief; it is not a blocked-reason code and sets no blocker.

## Live drill, recorded

Not yet run. `HOS_LIVE_SUPERVISOR=1 npx vitest run src/services/supervision-live.test.ts` on a machine with the claude CLI signed in; record cost, duration and what it found here.

