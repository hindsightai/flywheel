# P7: the supervisor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: planned, 2026-10-22; reviewed twice and corrected (eleven findings in the first pass, seven in the second; each is fixed below and noted where it bit).** P7 is the last parity phase; P8 (Hindsight as the system of record) follows it.

**Goal:** Every stall in a company is either resolved by the system or reduced to exactly one question in the inbox, the operator never reads a log to learn why work stopped, and what resolved a stall is remembered so the same stall is resolved the same way next time and the question is not asked twice.

**Architecture:** The supervisor that shipped in P3 (`apps/server/src/services/supervisor.ts`: four causes, one sweep a minute, one `supervisor_actions` row per act, the task's sentence rewritten to what was done) grows in six workstreams, in this order so that nothing a detector writes is ever a sentence without a remedy: **W1** the detectors as pure predicates and the new codes with their sentences; **W2** the policy table and the one-question mechanism; **W3** the sweep that detects, decides and acts, with the bounded actions and the task monitor; **W4** remember — rules and memory; **W5** the surfaces (`/learnings`, the strip, the supervisor page); **W6** the stall drill, whose skeleton is written in W1 and is the definition of done. **D5 holds throughout: no LLM anywhere in the supervisor.** Every detection is a predicate over rows, every fingerprint is exact, every judgement is a rule the operator can read on a page.

**Tech Stack:** Hono 4 + zod-openapi, Zod 4 contracts in `packages/shared`, Drizzle on Postgres (migrations 0047+), the runtime's phases, the P3 blocker service and `BLOCKED_REASON_CODES` (sentences rendered on the web from `code + params` through `blocked.<code>` in `apps/web/src/messages/en.json`; the server has no renderer and stores no prose), the P3 inbox's computed decision rows, Hindsight retain/recall through `services/memory.ts`, Vitest (server), Jest (web).

---

## What exists today (read before touching anything)

- `apps/server/src/services/supervisor.ts` owns four causes (`retry_exhausted`, `orphaned`, `stranded`, `provider_quota`) with bounds (`RETRY_COOLDOWN_MS`, `QUOTA_GRACE_MS`, `MAX_RETRIES_PER_RUN`, `MAX_RELEASES_PER_TASK`), one `supervisor_actions` row per act (`cause`, `action`, `code`, `params`), and `SupervisorActionKind = retried | reconciled | released_and_rewoke | waited_and_rewoke` (`packages/shared/src/api/supervisor.ts`). The runtime phase `supervisor` runs it every 60 s. `GET /companies/{id}/supervisor-actions` lists the rows. Tests: `services/supervisor.test.ts` (9 cases: `scene()`, `blocked()`, `actions()`) — new tests follow their shape.
- `packages/shared/src/api/blockers.ts`: `BLOCKED_REASON_CODES` (**47** codes), `NEEDS_YOU_CODES`, `isNeedsYou`, `BLOCKED_KINDS` (five kinds the inbox groups by), `TaskBlocker` (one row per set; `resolvedBy: wake_admitted | run_advanced | operator | superseded`). `daily_run_cap` and `daily_cost_cap` already exist, in `NEEDS_YOU_CODES`, kind `budget`. The task carries `blockedReason {code, params, since}`; the inbox shows kind + "stopped 9h"; the task page's `task-action-strip.tsx` shows the sentence and, for causes whose fix is one existing call, a remedy button (`REMEDY_FOR`). P6a built the place a remedy appears; P7 decides which remedy a cause gets and when it is safe unasked.
- `services/blockers.ts` (`block`, `clear`, `blockAgent`, `history`) is the only writer of a task's sentence. The supervisor never writes a sentence directly; it records an action whose `code + params` the blocker service puts on the task.
- A run's **outcome** is persisted on `runs.outcome` by the executor (`runtime/executor.ts`, `decideOutcome`; the values are `RunOutcome` in `packages/shared/src/api/runtime.ts`: `advanced | blocked | needs_followup | completed | failed | no_progress`, computed from effects the executor counts with database reads — not a pure function). The executor bounds no-progress continuations (`MAX_CONTINUATIONS = 2`, then a one-shot comment and `stranded`); the scheduler derives `noProgressStreak` from `runs.outcome`. P7 reads `runs.outcome`; it re-implements none of this.
- The inbox (`packages/shared/src/api/inbox.ts`): `InboxDecision` is a discriminated union of six **computed** kinds (`approval`, `question`, `budget_incident`, `promotion`, `tool_approval`, `secret_proposal`), each assembled in `services/inbox.ts` from its own table with `sentence: InboxSentenceKey, params, since, actions`. Nothing in the inbox is stored prose. P7 adds a seventh computed kind the same way.
- The decisions service (P6b W9) stores operator-authored `title`/`detail` text and feeds `/decisions`, queues, stats and training export. **The supervisor does not use it** (review finding 9): a supervisor question would be stored prose, would leak into queues and export, and `decide` needs a user id the supervisor does not have. Supervisor questions get their own table, rendered from `cause + params`.
- The attention feed (`services/attention.ts`, `ATTENTION_KINDS`) already carries `sign_in_needed` rows for a saved login a person has to renew (browsers part 3), linking to the connection page.
- Chat channel refusals (`chat-channels.ts`, `refuse("at_mention_required")` and the rest) are kept as deliveries in state `filtered` with their reason, visible on the channel's activity. That is the stuck-work table's "chat/channel binding denied" row, covered in P5b; it is not a task stall and gets no code here.
- Memory (`services/memory.ts`): `recallForRun` (tags scoped to the agent, its teams, the company, the goal) and `retainFeedback` (operator prose, by design). Budgets: `resolveIncident(companyId, id, input)` takes no actor, and `raise_budget_and_resume.amountCents` **replaces** the policy amount (it is the new ceiling, not an increment). There is no extendable run deadline: `executionControlDeadlineAt` is the executor's own 60-second finalize window, set and cleared by it (review finding 7), so "extend a deadline once" is not a thing this product can do and the roadmap's example is dropped.
- Paperclip's `/learnings` is a feed of case events (reviews, forced moves) grouped by day; its task **monitor** is a per-issue sentence in the properties rail (`Monitor: Cleared — last checked 4d ago · after attempt 1`) with Check now. Both read `missing` in the inventory and both are P7's.

## Deliberately out of scope, or already covered

| Row | Where it goes | Why |
|---|---|---|
| Workspace / git conflict stalls, sandbox egress stalls | P4b | No workspace and no egress boundary yet; a sentence about a stall that cannot happen is a lie. |
| Chat/channel binding denied | covered (P5b) | A `filtered` delivery with its reason on the channel page; it has no task to stall. |
| Extend an execution deadline | not a thing | See above; `deadline` stays with the runtime's bounded retry. |
| Any LLM-judged detection | never (D5) | Every predicate is over rows an operator can inspect. |
| Automatic reassignment, cancellation, closing | never automatic | The supervisor asks, with the candidate pre-filled. Nothing it does loses work. |
| A supervisor agent that writes prose | P8 at the earliest | P7 is rules. |
| Paperclip's `issue_tree_holds` | not built | Nothing here freezes a subtree. |

## Conventions for every task

- Work from `/Users/christopher/repos/hindsight-os` on branch `p7/supervisor`, cut from `develop`. Server tests need the dev Postgres (`HOS_DATABASE_URL` as the gate uses it). **Never run `pnpm db:reset`.** Never touch ports 3100 or 5432–5436; the dev DB is on 5440.
- A new blocked-reason code is one commit: the code in `BLOCKED_REASON_CODES` (plus `NEEDS_YOU_CODES` where the operator owns it, and its `BLOCKED_KINDS` mapping), the sentence under `blocked.<code>` in `apps/web/src/messages/en.json`, and a test that induces it. The existing catalogue tests (`services/blockers.test.ts`; the web's blocked-sentence test, find it with `grep -rln "BLOCKED_REASON_CODES" apps/web/src`) assert every code has a sentence that renders with its params.
- A new table: `packages/db/src/schema.ts`, `pnpm generate` in `packages/db`, rename to `0NNN_<name>.sql`, fix `tag` in `migrations/meta/_journal.json`, `node scripts/relink-migration-snapshots.mjs`, `node scripts/check-migrations.mjs`, add to `EXPECTED_TABLES` (`packages/db/src/tables.ts`) and `TABLE_PORTABILITY` (`apps/server/src/services/portability-map.ts`).
- A new route: the route, a `ROUTE_CAPABILITIES` entry for every mutating company route (`auth/capability-table.ts`), and the OpenAPI equality lists in `routes/openapi.test.ts` refreshed from the live document.
- Params carry raw values (cents, counts, ISO times); the web formats. No sentence is ever stored as prose on a row.
- Gate per workstream before merge to `develop`: `npm run typecheck`, `npx eslint .`, `npm run lint:tokens`, package vitests, web `npx jest`, the three server shards run **one at a time**, `pnpm test:scripts`, `npm run build`. Break verification: a scratchpad script that mutates each new predicate, bound or invariant and confirms a test fails.
- Commits by Chris Latimer `<chris.latimer@vectorize.io>` only. No AI trailers of any kind.

## File structure

**Created**
- `apps/server/src/services/supervisor-detect.ts` (+ `.test.ts`) — W1: the eight detectors, pure predicates over rows.
- `apps/server/src/services/supervisor-policy.ts` (+ `.test.ts`) — W2: the policy table as data, total over `BlockedReasonCode`.
- `apps/server/src/services/supervisor-questions.ts` (+ `.test.ts`) — W2: ask once per fingerprint, answer, apply, mute.
- `apps/server/src/services/supervisor-rules.ts` (+ `.test.ts`) — W4: fingerprints widened into rules; retain for recall.
- `apps/server/src/services/learnings.ts` (+ `.test.ts`) — W5: the feed.
- `apps/server/src/services/supervisor-drill.test.ts` — W6 (skeleton in W1): one case per inducible cause.
- `scripts/stall-drill.mjs` (+ `.test.mjs`) — W6: the drill against a running instance.
- `apps/web/src/components/inbox/supervisor-question-card.tsx`, `apps/web/src/components/tasks/task-monitor.tsx`, `apps/web/src/components/learnings/learnings-page.tsx`, `apps/web/src/components/supervisor/supervisor-page.tsx`, each with a test.

**Modified**
- `apps/server/src/services/supervisor.ts` — the sweep becomes detect → policy → act / ask / apply rule → record → remember. The four existing paths and their nine tests stay.
- `packages/shared/src/api/blockers.ts`, `packages/shared/src/api/supervisor.ts`, `packages/shared/src/api/inbox.ts`, `apps/web/src/messages/en.json`.
- `packages/db/src/schema.ts` — `supervisor_policies`, `supervisor_questions`, `supervisor_rules`, `task_monitors`; `supervisor_actions` gains `question_id`, `rule_id`.
- `apps/server/src/services/inbox.ts`, `apps/server/src/routes/supervisor.ts`, `apps/web/src/components/tasks/task-action-strip.tsx`.

---

## W1: Detect — the predicates, the codes, and the drill's skeleton

**Outcome.** Eight cross-run stalls have a predicate each, every new stall has a code and a sentence, and the drill lists every case it will have to pass. Nothing is wired into the sweep yet (review finding 10: a detector that writes a Needs-you sentence before the question mechanism exists produces exactly the orphaned sentence this phase removes).

### Task 1.1: the drill's skeleton

**Files:** Create `apps/server/src/services/supervisor-drill.test.ts` with `databaseSuffix: "drill"`.

- [ ] **Step 1:** write one `it.todo` per cause in the W2 policy table whose disposition is not `leave`, plus one per `leave` cause that the runtime clears on its own (so the drill proves the sentence appears and then goes), named `"<cause>: <disposition> — <what the inbox reads>"`. Causes in `NOT_INDUCIBLE = { instance_draining: "an instance setting", hire_pending_approval: "P1's own inbox item; induced in agent-hire.test.ts" }` are listed, not todo'd.
- [ ] **Step 2:** write the `toReadExactly(inbox)` matcher now (it fails if one task appears in both `items` and `decisions`, if two open supervisor questions share a fingerprint, or if a `NEEDS_YOU` sentence has neither a strip remedy in `REMEDY_FOR` nor a decision), and the `induce` helpers' signatures with `throw new Error("not yet")` bodies.
- [ ] **Step 3:** run it; every case is todo; commit `test(supervisor): the stall drill, as a list of what P7 must prove`.

### Task 1.2: the cross-run detectors, as pure predicates

**Files:** Create `apps/server/src/services/supervisor-detect.ts`, `supervisor-detect.test.ts`.

Each detector is a pure function of rows the sweep loads, tested without a database; each threshold is a named constant with the reason for the number.

```ts
export const UNPRODUCTIVE_RUNS = 3;             // the executor's two continuations, then one more: three completed runs with outcome no_progress
export const BOUNCE_WINDOW_MS = 24 * 3600_000;
export const BOUNCE_REASSIGNMENTS = 3;          // A→B→A→B inside a day is a disagreement, not a handoff
export const QUESTION_AGING_MS = 24 * 3600_000; // a question nobody answered for a day is being missed, not considered
export const CHILD_SILENCE_MS = 48 * 3600_000;  // a parent waiting on children none of which has had activity in two days
export const WAKE_REFUSAL_STREAK = 5;           // five heartbeat wakes refused for one reason: the heartbeat is a fiction

export interface DetectInput {
  task: TaskRow;
  runs: RunRow[];                       // newest first, at most 10; the predicate reads `status` and `outcome`
  activity: ActivityRow[];              // the task's last 24 h
  interactions: InteractionRow[];       // pending ones
  children: TaskRow[];
  childActivityAt: Map<string, Date>;   // last activity per child
  wakes: WakeRow[];                     // newest first, at most 10
  /** The connections the task's agent is bound to (through its profile's grants), with `health` and `healthMessage` from `tool_connections`. */
  connections: Array<{ id: string; name: string; health: ToolConnectionHealth; healthMessage: string | null }>;
  /** Saved logins the agent was refused on this task since the last sweep: the `browser_profile_not_allowed` / needs_sign_in refusals recorded in `tool_invocations` for the task, joined to `browser_identities` with `status = 'needs_sign_in'`. */
  refusedLogins: Array<{ identityId: string; name: string; connectionId: string }>;
  now: Date;
}
export type Detection = { cause: BlockedReasonCode; params: BlockedReasonParams } | null;

export function detectUnproductiveStreak(i: DetectInput): Detection   // runs[0..2] all status completed, outcome "no_progress" → "unproductive_streak" {agent, count: 3}
export function detectBouncing(i: DetectInput): Detection             // ≥3 "assigned" activity rows in the window alternating two agent ids → "bouncing" {agent, other, count}
export function detectQuestionAging(i: DetectInput): Detection        // a pending interaction older than QUESTION_AGING_MS → "question_unanswered" {agent, hours}
export function detectSilentChildren(i: DetectInput): Detection       // task has open children and max(childActivityAt) older than CHILD_SILENCE_MS → "children_silent" {count, days}
export function detectHeartbeatRefused(i: DetectInput): Detection     // wakes[0..4] all status refused with one `reason` → "heartbeat_refused" {agent, count: 5, reason}
export function detectStuckDependency(i: DetectInput & { blockerOf: (taskId: string) => BlockedReason | null }): Detection // a dependency whose own blocker is in NEEDS_YOU_CODES → "dependency_stuck" {blocker, cause}
export function detectConnectionUnhealthy(i: DetectInput): Detection  // a bound connection with health "failed" or "missing_secret" and a tool call on this task that failed on it in the window → "connection_unhealthy" {agent, connection}
export function detectSignInNeeded(i: DetectInput): Detection         // refusedLogins non-empty → "sign_in_needed" {agent, login}
```

- [ ] **Step 1:** write the failing tests, one `it` per predicate (eight), a positive and a negative case each from a hand-built `DetectInput` (three `no_progress` runs → fires; two → null; four alternating assignments in 20 h → fires; in 30 h → null; a `failed` connection with a failed call → fires, a `failed` connection nobody called → null; one refused login → fires; and so on).
- [ ] **Step 2:** `npx vitest run src/services/supervisor-detect.test.ts` — FAIL, module not found.
- [ ] **Step 3:** implement the eight predicates. `detectUnproductiveStreak` counts `runs` with `status === "completed" && outcome === "no_progress"` (review finding 5: the executor's effect counting needs the database and is not reused).
- [ ] **Step 4:** PASS. **Step 5:** commit `feat(supervisor): eight cross-run stall detectors, as predicates over rows`.

### Task 1.3: the new codes and their sentences

**Files:** Modify `packages/shared/src/api/blockers.ts`, `apps/web/src/messages/en.json`, the two catalogue tests.

| code | owner | kind | sentence (params in braces; the web formats hours, days, cents, dates) |
|---|---|---|---|
| `unproductive_streak` | needs you | agent_stopped | "{agent} has run {count} times on this task without moving it. Say what is wanted, or hand it to someone else." |
| `bouncing` | needs you | needs_decision | "This task has gone back and forth between {agent} and {other} {count} times today. Decide who owns it." |
| `question_unanswered` | needs you | needs_decision | "{agent} asked a question {hours} hours ago and is waiting on the answer." |
| `children_silent` | needs you | waiting | "Waiting on {count} subtasks, none of which has moved in {days} days." |
| `heartbeat_refused` | needs you | setup | "{agent}'s heartbeat has been refused {count} times: {reason}. Nothing will run until that changes." |
| `dependency_stuck` | needs you | waiting | "Waiting on {blocker}, which is itself stopped." (the dependency's own sentence is linked, not repeated) |
| `connection_unhealthy` | needs you | setup | "{agent} needs {connection}, which is not working." |
| `sign_in_needed` | needs you | setup | "{agent} needs the saved login {login}, which a person has to sign in to again." |
| `supervisor_asked` | the supervisor's | needs_decision | "Asked you a question." (the question card carries the words) |
| `supervisor_raised_budget` | the supervisor's | waiting | "Raised {agent}'s budget to {amountCents} within your limit and resumed it." |
| `supervisor_rewoke` | the supervisor's | waiting | "Woke {agent} again." |
| `supervisor_reminded` | the supervisor's | waiting | "Reminded {agent}'s channel about its question." |
| `supervisor_applied_rule` | the supervisor's | waiting | "Resolved the same way as last time; you decided this on {date}." |

No `daily_cap` (review finding 3: `daily_run_cap` and `daily_cost_cap` already exist and keep their shipped grouping). No `supervisor_extended_deadline` (finding 7).

- [ ] **Step 1:** add the codes; the two catalogue tests fail on missing sentences. **Step 2:** add the sentences and kinds; PASS. **Step 3:** commit `feat(blockers): eight stall codes and five supervisor codes, each with its sentence`.

---

## W2: Resolve — the policy table and the one question

**Outcome.** A disposition for every code, total at the type level; the operator's limits on a page; a question asked exactly once per fingerprint, answered in the inbox, applied by the supervisor. Still nothing new in the sweep.

### Task 2.1: the policy table and the operator's limits

**Files:** Create `apps/server/src/services/supervisor-policy.ts`, `supervisor-policy.test.ts`; `supervisor_policies` table (one row per company; migration 0047); `SupervisorPolicy` in shared; routes `GET/PUT /companies/{id}/supervisor-policy` (`company:configure`).

```ts
export const SupervisorPolicy = z.object({
  /** 0 = never raise a budget unasked. Else the new ceiling is amount × (1 + percent/100), once per window. */
  autoRaiseBudgetPercent: z.number().int().min(0).max(50).default(0),
  /** Retry an exhausted run once more after the cool-down (the P3 behaviour); false = ask instead. */
  autoRetryExhausted: z.boolean().default(true),
  /** Resume an agent paused for budget once the window rolls over. */
  autoResumeAfterWindow: z.boolean().default(true),
  /** Remind the asker's channel when a question ages past this many hours; 0 = never. */
  remindQuestionAfterHours: z.number().int().min(0).max(168).default(24),
  /** Apply a remembered rule without asking (W4). false = ask, with the rule pre-selected. */
  applyRememberedRules: z.boolean().default(true),
}).meta({ id: "SupervisorPolicy" });

export type Disposition = "automatic" | "bounded" | "ask" | "leave";
export interface CauseRule { disposition: Disposition; scope: "task" | "agent" | "run" | "connection" | "company"; question?: QuestionSpec; existingInboxItem?: boolean }
/** A row, or a function of the reason for the two codes whose disposition depends on a param (`agent_paused` by `pauseReason`, `inactivity` by `level`) — the same split `isNeedsYou(reason)` already makes. */
export const POLICY: Record<BlockedReasonCode, CauseRule | ((reason: BlockedReason) => CauseRule)> = { /* the table below, exactly */ };
export function dispositionFor(reason: BlockedReason, policy: SupervisorPolicy): CauseRule;
```

`Record<BlockedReasonCode, …>` is what makes the table total: a code without a row fails typecheck (review finding 2). `dispositionFor` takes the whole `BlockedReason`, not the code, so the param-split rows can read `params.pauseReason` and `params.level`. The table, which the test compares against `POLICY`:

| cause | disposition | scope | what happens | bound |
|---|---|---|---|---|
| `retry_exhausted` | automatic (`ask` when `autoRetryExhausted` is false) | run | retry once after cool-down (P3) | `MAX_RETRIES_PER_RUN` |
| `orphaned` | automatic | run | reconcile (P3) | once |
| `stranded` | automatic | task | release and re-wake (P3) | `MAX_RELEASES_PER_TASK` |
| `provider_quota` | automatic | run | retry after grace (P3) | — |
| `awaiting_reply`, `completed_without_progress` | automatic | task | one continuation re-wake → `supervisor_rewoke`; recurrence is `unproductive_streak`'s | once per task |
| `admission_lock` | automatic | run | re-wake once | once per run |
| `adapter_failed`, `upstream_error`, `environment_unavailable`, `deadline`, `inactivity` below critical | leave | — | the runtime's bounded retry; `retry_exhausted` takes over | — |
| `unproductive_streak` | ask | task | options: `reassign:{candidate}`, `instruct` (opens the thread), `leave` | one per task |
| `bouncing` | ask | task | options: `assign:{agent}`, `assign:{other}` | one per task |
| `question_unanswered` | bounded → ask | task | remind the asker's channel at `remindQuestionAfterHours`; at twice that, ask: `answer` (opens the thread), `withdraw` (an operator path the interactions service does not have today; Task 3.2 adds `withdrawByOperator`, which marks the interaction `withdrawn`, delivers nothing, and re-wakes the asker with the reason) | one reminder, one question |
| `children_silent` | ask | task | options: `chase` (re-wake each child's agent once), `finish` (opens the task) | one per task |
| `heartbeat_refused`, `heartbeat_disabled`, `no_harness`, `setup_invalid`, `setup_invalid_default`, `agent_error`, `auth_required`, `stopped_inactive`, `run_incomplete` | ask | agent (`run_incomplete`: run) | one option each, **new to the question card** (the strip's `REMEDY_FOR` today has only `resume_agent` and `clear_error`): `enable` → `agents.patch({heartbeat…})`, `set_harness` → navigation to the agent page, `clear_error` → `agents.clearError`, `sign_in` → navigation to the harness sign-in, `resume` → `agents.resume`, `retry` → `runs.retryNow` | one per agent per cause |
| `agent_paused` with `pauseReason: manual` | leave | — | the operator did it; the strip's Resume | — |
| `agent_paused` with `pauseReason: budget` | bounded | agent | resume when the window rolls over if `autoResumeAfterWindow` | once per window |
| `dependency_stuck` | leave | — | the dependency's own stall is the one to act on | — |
| `connection_unhealthy` | ask | connection | option `fix` (opens the connection page); clears when the health check passes | one per connection |
| `sign_in_needed` | leave (existing inbox item) | — | the attention feed's `sign_in_needed` row is the item; the sentence links to it | — |
| `daily_run_cap`, `daily_cost_cap` | leave | — | the window rolls over; never raised unasked | — |
| `budget_hard_stop`, `budget_would_exceed` | bounded, else leave (existing inbox item) | agent | with `autoRaiseBudgetPercent > 0` and no raise this window: `resolveIncident(…, { action: "raise_budget_and_resume", amountCents: ceil(policy.amountCents × (1 + p/100)) })` → `supervisor_raised_budget`; else the budget incident is the question | once per window |
| `budget_unpriced` | ask | company | option `price` (opens pricing) | one per model |
| `inactivity` at `level: critical` | leave (existing inbox item) | — | the watchdog decision is the question | — |
| `agent_blocked` | ask | task | the agent's own words; options `accept`, `override` (clears the block and re-wakes) | one per block |
| `approval_pending`, `question_pending`, `confirmation_pending`, `tool_approval_pending`, `secret_proposal_pending`, `hire_pending_approval` | leave (existing inbox item) | — | each is already exactly one inbox row; aging becomes `question_unanswered` | — |
| `dependency`, `waiting_on_children`, `task_locked`, `slot_full`, `coalesced`, `deferred`, `throttled`, `nothing_actionable`, `instance_draining` | leave | — | runtime waits that clear themselves | — |
| `supervisor_retried`, `supervisor_retried_failed`, `supervisor_reconciled`, `supervisor_released`, `supervisor_quota_cleared`, and the five new `supervisor_*` | leave | — | the supervisor's own last word; `supervisor_retried_failed` is in `NEEDS_YOU_CODES` and the strip's Retry is its remedy | — |

"Existing inbox item" is a named predicate, not a feeling (review finding 8): `existingInboxItem` is true for exactly the causes whose row `services/inbox.ts` already computes (the six `InboxDecision` kinds), for `inactivity` at critical (a watchdog decision), and for `sign_in_needed` (an attention row). The question mechanism refuses to ask for those.

- [ ] **Step 1: failing tests:** `dispositionFor({code, params, since}, policy)` matches the table for every code (the test iterates `BLOCKED_REASON_CODES` with empty params, then `agent_paused` with each `pauseReason` and `inactivity` with each `level`); `retry_exhausted` with `autoRetryExhausted: false` → `ask`; `budget_hard_stop` with percent 0 → `leave`.
- [ ] **Step 2:** implement `POLICY` as data and `dispositionFor` as the one function that reads the operator's limits into it.
- [ ] **Step 3:** the table, the routes, and the policy's GET/PUT test (defaults are P3's behaviour; PUT round-trips).
- [ ] **Step 4:** commit `feat(supervisor): a disposition per cause, total, and the limits the operator sets`.

### Task 2.2: asking exactly one question

**Files:** Create `apps/server/src/services/supervisor-questions.ts`, `supervisor-questions.test.ts`; `supervisor_questions` table (migration 0048); `SupervisorQuestion` in shared; `InboxDecision` gains `kind: "supervisor_question"`; `services/inbox.ts` computes it; routes `POST /companies/{id}/supervisor-questions/{questionId}/answer` (`tasks:write`) and `GET /companies/{id}/supervisor-questions` (read); `apps/web/src/components/inbox/supervisor-question-card.tsx` (+ test).

The table: `id, company_id, task_id (nullable), agent_id (nullable), connection_id (nullable), cause, scope_kind, scope_id, fingerprint, params jsonb, option_ids jsonb, status open|answered|withdrawn, asked_at, answered_at, answered_by_user_id, answer_option_id, remember_scope (nullable), muted_until (nullable)`; **unique partial index `(company_id, fingerprint) where status = 'open'`** — the invariant lives in the database, not in a check.

The **fingerprint** is `${cause}:${scopeKind}:${scopeId}` with `scopeKind` from the policy row's `scope` and `scopeId` the task, agent, run, connection or (for `company`) the literal `company`; never null, never an empty string (a stall with no subject of the right kind is not asked about — it is logged and left). A question's words are rendered on the web from `supervisorQuestion.<cause>.title`, `.detail` and `.options.<optionId>` with `params` (review finding 9: nothing stored is prose; option ids are stable keys such as `reassign`, `assign`, `leave`, with the candidate's name in `params`).

Answering: `answer(companyId, questionId, { optionId, remember?: "task" | "agent" | "company" }, user)` validates the option against `option_ids`, applies it through existing calls with the operator as actor (`tasks.patch` for `assign`/`reassign`, `wakes.enqueue` for `chase`/`override`, `interactions.withdrawByOperator` for `withdraw` (new in Task 3.2; the agent-only `withdraw` refuses anyone but the asker), `agents.resume`/`clearError` and the rest for the agent remedies; `instruct`, `answer`, `fix`, `price`, `finish` are navigation only and clear nothing), writes `answered`, clears the blocker with `resolvedBy: "operator"` where the answer resolves it, records a `supervisor_actions` row with `question_id`, and, for `leave`, sets `muted_until = now + MUTE_MS (7 d)` on the question so the sweep asks nothing for that fingerprint until then. `remember` hands the answer to W4.

- [ ] **Step 1: failing tests:** `ask(companyId, {cause: "bouncing", scope: task, params, optionIds})` twice → one row; the inbox lists one `supervisor_question` with `since`; `answer` with `assign` → the task reassigned, the row `answered`, the action row carries the id; `answer` with `leave` → muted, and `ask` within 7 days returns the muted row and creates nothing; `ask` for a cause with `existingInboxItem` → throws `ConflictError("already an inbox item")`; the unique index refuses a second open row directly through the repo.
- [ ] **Step 2:** implement the service, the inbox kind, the card (the sentence, the options as buttons, "do this every time" with its scope, "stopped 9h").
- [ ] **Step 3:** commit `feat(supervisor): one question per stall, rendered from its cause, answered in the inbox`.

---

## W3: The sweep — detect, decide, act or ask; the bounded actions; the monitor

**Outcome.** The sweep runs the detectors, consults the policy, and for every open stall either acts, asks (once), or leaves it with a reason the monitor shows. From here on, the drill's cases turn green one by one.

### Task 3.1: the sweep

**Files:** Modify `apps/server/src/services/supervisor.ts`, `supervisor.test.ts`; `repos/supervisor.ts` gains `listTasksForDetection(db, companyId, limit)` (one batched load of `DetectInput` per task: the last 10 runs, 24 h of activity, pending interactions, children with their last activity, the last 10 wakes, the agent's bound connections with their health, and the login refusals recorded on the task).

- [ ] **Step 1: failing tests**, in the suite's shape, one per detector: three `no_progress` runs → after `sweep()`, `blocked()` reads `unproductive_streak` **and** the inbox holds one `supervisor_question` for that task; four alternating assignments → `bouncing` and one question; a dependency on a task blocked `approval_pending` → `dependency_stuck`, no question (leave); a `sign_in_needed` refusal on a browser tool → the sentence and no question.
- [ ] **Step 2:** the sweep, per company, loads detection input for open tasks with an assignee and no open `NEEDS_YOU` blocker, runs the detectors in a fixed order (`heartbeat_refused`, `connection_unhealthy`, `sign_in_needed`, `question_unanswered`, `bouncing`, `unproductive_streak`, `dependency_stuck`, `children_silent`; the first that fires wins), writes the blocker through `blockers.block()`, then for every open blocker (new or old) reads `dispositionFor(cause, policy)`: `automatic` → the existing act paths; `bounded` → Task 3.2; `ask` → `questions.ask()` (idempotent per fingerprint; muted returns at once); `leave` → nothing. A blocker whose detector no longer fires is cleared `superseded` on the next sweep, and its open question is `withdrawn`.
- [ ] **Step 3:** PASS; break check: each threshold to `Infinity`, each `ask` to `leave` in a scratch copy, and watch the test fail.
- [ ] **Step 4:** commit `feat(supervisor): the sweep detects, decides, and acts or asks`.

### Task 3.2: the bounded actions

**Files:** `supervisor.ts`, `supervisor.test.ts`; `services/budgets.ts` gains nothing new (`resolveIncident` is called as it is, with the id of the **open incident covering the agent**, found through the same covering predicate `budgets.provider` uses — `listOpenIncidents`; with no open incident nothing is raised and the stall is left to the runtime); `services/interactions.ts` gains two operator paths: `remind(companyId, interactionId)`, which re-sends the question through the asking agent's channel if it has one (P5b `channels`) and otherwise posts a short system comment on the task, counting either way; and `withdrawByOperator(companyId, interactionId, user)`, which marks the interaction `withdrawn`, clears its `question_pending` blocker `operator`, and re-wakes the asker with `reason: "question_answered"` and a payload saying it was withdrawn — the agent-only `withdraw` keeps refusing anyone but the asker.

- [ ] **Step 1: failing tests:** `budget_hard_stop` on a $100 monthly policy with `autoRaiseBudgetPercent: 10` and an open incident → `resolveIncident(companyId, incident.id, …)` is called with `amountCents: 11000` (finding 6); the same stall with no open incident → nothing is called and the sentence is unchanged; the agent resumes, the blocker reads `supervisor_raised_budget {amountCents: 11000}`, and a second hard stop in the same window raises nothing (the incident is the inbox item). With percent 0 → nothing, and the incident stays the one item. `agent_paused` for budget, window rolled over, `autoResumeAfterWindow` → resumed once. `question_unanswered` at 25 h → `remind` called once, `supervisor_reminded`; at 49 h → one question with `answer`/`withdraw`; answering `withdraw` → the interaction `withdrawn`, the blocker cleared `operator`, the asker woken.
- [ ] **Step 2:** implement; the "once per window" bound is a `supervisor_actions` lookup by `cause + agent_id + created_at > window start`.
- [ ] **Step 3:** commit `feat(supervisor): raise within a limit, resume after the window, remind once`.

### Task 3.3: the task monitor

**Files:** `task_monitors` table (migration 0049: `task_id` pk, `company_id`, `last_checked_at`, `next_check_at`, `attempt`, `verdict`); `TaskMonitor` in shared; routes `GET /companies/{id}/tasks/{taskId}/monitor` (read), `POST …/monitor/check` (`tasks:write`); `apps/web/src/components/tasks/task-monitor.tsx` in the properties pane (+ test); `apps/web/src/messages/en.json` `monitor.*`.

Definitions: `verdict` is `clear` (no open blocker), `watching` (an open blocker the policy leaves or acts on), `asked` (an open supervisor question or an existing inbox item for the cause), `resolved` (the task's latest word is a `supervisor_*` code). `attempt` = count of `supervisor_actions` for the task. `last_checked_at` = when the sweep (or Check now) last evaluated this task; `next_check_at` = `last_checked_at + 60 s` (the phase interval; shown as "next check in a moment", a countdown is not built). **Check now** runs, for that one task and in this order: the detectors, the policy (acting or asking exactly as the sweep would), the monitor update; it answers the fresh row. The sweep writes the monitor for every task it evaluated; a task with no assignee has no row and the rail shows nothing.

- [ ] **Step 1: failing tests:** clear task → `clear`, `attempt 0`; after an induced `bouncing` and a sweep → `asked`, `attempt 0`; after the question is answered → `clear`; after a `retry_exhausted` the supervisor retried → `resolved`, `attempt 1`; Check now on a task whose blocker's detector no longer fires → `clear` and `last_checked_at` now. Web: the rail renders `Monitor: Asked you — last checked 4m ago · after attempt 1` from the row; Check now posts and re-renders.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervisor): the task monitor sentence and Check now`.

---

## W4: Remember — rules and memory

**Outcome.** What unblocked a situation and what the operator answered is kept so the same stall is resolved the same way next time and the question is not asked twice. Visible only as a sentence: "Resolved the same way as last time; you decided this on 22 Oct."

### Task 4.1: rules

**Files:** Create `apps/server/src/services/supervisor-rules.ts`, `supervisor-rules.test.ts`; `supervisor_rules` table (migration 0050: `id, company_id, cause, scope_kind task|agent|company, scope_id, option_id, args jsonb, source_question_id, created_by_user_id, created_at, last_applied_at, apply_count, revoked_at`; unique `(company_id, cause, scope_kind, scope_id) where revoked_at is null`); `SupervisorRule` in shared; routes `GET /companies/{id}/supervisor-rules` (read), `DELETE …/{ruleId}` (`company:configure`).

A rule is made only when the operator answers a question with `remember` set (never by default). Its scope is the answer's: this task, this agent, or the company — never wider than the question's own subject allows (`bouncing` on a task may be remembered for the task or the company; `agent_error` for the agent or the company). On a later stall, before asking, the sweep calls `rules.find(companyId, cause, candidates)` with the stall's task, agent and `company` ids; the narrowest match wins. With `applyRememberedRules: true` the supervisor applies the rule's option exactly as `answer()` would (same code path, actor `null`, `rule_id` on the action row), records `supervisor_applied_rule {date: rule.created_at}`, and asks nothing. With it false, the question is asked with `params.rememberedOptionId` set and the card pre-selects it. **A rule applied to a fingerprint that stalls again within `RULE_BACKOFF_MS = 24 h` is not applied again; the question is asked with `params.ruleDidNotHold = 1`** — a rule that stops working must not loop. Revoking a rule is a soft delete and is itself a learnings event.

- [ ] **Step 1: failing tests:** answer a `bouncing` question with `remember: "task"` → a rule row; induce the same bounce → no question, the task assigned per the rule, `supervisor_applied_rule` on the task, `apply_count 1`; induce it again within 24 h → a question with `ruleDidNotHold`; revoke → a plain question; a rule scoped to the agent applies on another of that agent's tasks; one scoped to the task does not; `applyRememberedRules: false` → a question with `rememberedOptionId`.
- [ ] **Step 2:** implement. **Step 3:** break check: remove the backoff and watch the loop test fail. **Step 4:** commit `feat(supervisor): rules — the operator's answer, remembered and applied`.

### Task 4.2: memory, invisible

**Files:** `services/memory.ts` gains `retainSupervisor(input: { company, agent, task, record: SupervisorMemoryRecord })`; `supervisor.ts` calls it after every action, every applied rule and every answered question; `memory.test.ts` and `supervisor.test.ts`.

What is retained is not prose and not a code: a **structured line an agent can read and a test can assert**, language-neutral, with the entity names that mean something to the agent: `supervisor | cause=bouncing | task=ACME-12 | agent=writer | resolution=assign:writer | by=operator | remember=task | at=2026-10-22T14:03:00Z`. Tags: the agent's scope tags (as `retainFeedback`), `task:<identifier>`, `kind:supervisor`. `recallForRun` already recalls by scope, so an agent's next run on a task like that one sees what the operator decided — the agent changes before the supervisor has to act. The user never sees the word memory; the task's sentence is the only surface.

- [ ] **Step 1: failing tests:** after an answered question the fake Hindsight bank holds one item tagged `kind:supervisor` with the agent's scope and the structured line; `recallForRun` for that agent on a new task returns it. After a `retried` action, likewise. A retain failure is logged and the sweep continues.
- [ ] **Step 2:** implement. **Step 3:** commit `feat(supervisor): resolutions and answers retained as memory the agent recalls`.

---

## W5: Surfaces

### Task 5.1: `/learnings`

**Files:** Create `apps/server/src/services/learnings.ts` (+ test), `LearningEvent`/`LearningEventList` in shared, route `GET /companies/{id}/learnings?before=&limit=` (read), `apps/web/src/components/learnings/learnings-page.tsx` (+ test) at `/c/{slug}/learnings`, a nav item beside cases and pipelines, `en.json` `learnings.*`.

`LearningEvent { id, at, kind, params, taskId?, agentId?, href }` with `kind` one of `supervisor_action` (params: `cause`, `action`, the action's `code`/`params`), `question_answered` (params: `cause`, `optionId`, `remembered`), `rule_applied`, `rule_revoked`, `feedback_retained` (P3 `retainFeedback`: params `agent`, `task`; the text is not repeated here), `case_review`, `case_forced_move` (P6b W11 case events). The web renders `learnings.<kind>` with params; the page groups by day; filters by kind and agent; pagination by `before`.

- [ ] **Step 1: failing tests:** a company with one event of each source → seven rows newest first; `before` pages; an empty company → the empty-state sentence; the web groups by day and renders each sentence.
- [ ] **Step 2:** implement the feed as a `UNION ALL` over the source tables (no new table; the sources are the record). **Step 3:** commit `feat(learnings): what the company learned, by day`.

### Task 5.2: the strip and the agent card know what the supervisor did

**Files:** `apps/web/src/components/tasks/task-action-strip.tsx` (+ test), the agent card's stall line (find it: `grep -rln "blockedReason" apps/web/src/components/agents`).

- For `supervisor_asked`: the question card inline (the same component as the inbox), so the operator answers where they are.
- For `supervisor_raised_budget`: an **Undo** that calls `resolveIncident`'s path with the previous `amountCents` (carried in the action's `params.previousAmountCents`) and marks the fingerprint muted for `MUTE_MS`; for `supervisor_applied_rule`: **Not this time** (reverses the applied option the same way `answer` applied it, mutes) and **Stop doing this** (revokes the rule).
- [ ] **Step 1: failing tests:** the strip posts the answer for an inline question; Undo posts the previous amount; Stop doing this deletes the rule. **Step 2:** implement. **Step 3:** commit `feat(tasks): the strip answers the supervisor and undoes it`.

### Task 5.3: the supervisor's page

**Files:** `apps/web/src/components/supervisor/supervisor-page.tsx` (+ test) at `settings/supervisor`: the policy form (2.1), the rules list with revoke (4.1), open questions, the last 50 actions (existing route). No routes beyond those above.

- [ ] **Step 1: failing tests:** the form round-trips the policy; revoke posts the delete; actions render their sentences; an open question's card answers. **Step 2:** implement. **Step 3:** commit `feat(supervisor): the settings page — limits, rules, questions, what it did`.

---

## W6: Review — the stall drill

### Task 6.1: the drill, filled in

**Files:** `apps/server/src/services/supervisor-drill.test.ts` (from Task 1.1).

- [ ] **Step 1:** replace each `it.todo` with the case, in the policy table's order. Each case: `scene()`, `induce.<cause>(s)` (the fake adapter, fake MCP, fake provider, fake browser and fake Hindsight the suites already have), the runtime ticked and drained, `supervisor.sweep(at)` with the clock advanced past the cause's bound, then `expect(await inbox(s)).toReadExactly(...)` and `expect(logReads).toBe(0)` (the drill's `ctx.request` wrapper counts any call to a run-log or run-events route and the matcher fails on one).
- [ ] **Step 2:** the suite's last test asserts coverage: every code in `BLOCKED_REASON_CODES` is induced by some case or named in `NOT_INDUCIBLE` with its reason.
- [ ] **Step 3:** the suite prints one summary line computed from the policy table and the outcomes: `N stalls: a resolved, b asked, c left to the runtime, 0 silent, 0 double`. `silent` (a Needs-you sentence with no remedy and no question) and `double` (two items for one stall) are failures.
- [ ] **Step 4:** commit `test(supervisor): the stall drill — every cause induced, the inbox read, nothing else`.

### Task 6.2: the drill against a running instance

**Files:** `scripts/stall-drill.mjs`, `scripts/stall-drill.test.mjs`.

- [ ] **Step 1: failing test** (`scripts/stall-drill.test.mjs`, the scripts suite): given a recorded transcript of inbox answers (a fixture JSON with one `silent` case and one `double` case), `summarize(transcript)` returns the summary line and `exitCode(summary)` is non-zero; a clean transcript exits zero.
- [ ] **Step 2:** `node scripts/stall-drill.mjs` — the same scenes over HTTP against `HOS_API_URL` with a board key, for a release check on a real machine with a real harness. Prints the inbox after each scene and the summary line; exits non-zero on any `silent` or `double`. The pure parts (`summarize`, `exitCode`) are exported for the test.
- [ ] **Step 3:** commit `chore(scripts): the stall drill for a running instance`.

### Task 6.3: close

- [ ] Re-walk the inventory: the `/learnings` and task-monitor rows read `done`; the roadmap's P7 section lists what landed per workstream and what was left out; the status line says P7 shipped.
- [ ] Full gate; merge `p7/supervisor` to `develop`.

---

## Decisions

1. **Rules, not models.** A detection is a predicate an operator can read in `supervisor-detect.ts` with its threshold and the reason for the number; a disposition is a row in `POLICY`; a resolution is a row on the settings page. No LLM decides anything (D5), and nothing here is a manager agent. The memory in W4 changes the *agent's* behaviour through recall; it never changes the supervisor's.
2. **Exactly one question.** Per fingerprint `${cause}:${scopeKind}:${scopeId}`, enforced by the partial unique index `(company_id, fingerprint) where status = 'open'` and refused outright for causes with an existing inbox item. Two items for one stall is the failure this phase exists to prevent; the drill's matcher is its test.
3. **Not the decisions service.** A supervisor question is rendered from `cause + params`, lives in its own table, and never reaches `/decisions`, queues, stats or training export. Nothing the supervisor writes is prose.
4. **Bounded means once.** Every automatic or bounded action happens once per bound (per run, per task, per window) and the next occurrence is a question.
5. **The operator's answer outranks the rule.** `leave` and every Undo mute the fingerprint for seven days; a rule that recurs within a day is not re-applied. Nothing the supervisor does is repeated against an operator's visible choice.
6. **Nothing loses work.** Retry, re-wake, release, reconcile, raise within a limit, resume after a window, remind, apply a remembered answer, ask. Never cancel, close, delete, or reassign unasked.
7. **Defaults are P3's behaviour.** An operator who never opens the supervisor page gets what shipped in P3 plus the new detections and questions; nothing raises a budget unasked until they set a percent.
8. **Order prevents orphaned sentences.** The question mechanism (W2) lands before any new detector is wired into the sweep (W3), so no Needs-you sentence ever appears without its remedy.

## Open points, named rather than decided

- Which channel a `question_unanswered` reminder uses when the asking agent has several (P5b): the first bound one, until someone asks for a choice.
- A countdown for `next_check_at` as Paperclip shows: not built; "last checked" is the sentence.
