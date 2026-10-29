# P3: Governance and money — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Complete. P3 shipped on `p3-governance-money`: approvals with typed subjects, comments and linked tasks; interactions in the task thread; budgets with reservations, incidents, and pause propagation; the priced cost ledger with summaries; trust presets with the low-trust boundary and quarantine; the decisions inbox; and P7 slice two (the supervisor). Three items the roadmap's P3 row listed were deferred rather than built, and the roadmap now says so: AI subscriptions and provider quota windows moved to P4 (they belong with the adapter that bills them), and principal grants and the `/decisions` queue pages moved to P6 (they need real roles and decision models).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the P3 row of `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`: approvals (request, decide, resubmit, comments, linked tasks, wake on approve, agent-initiated hires folded in), human-in-the-loop interactions in the task thread (questions, confirmations, checkbox confirmations, item verdicts, suggested tasks, with delivery tracking and re-wake), budgets (policies per company, project, and agent; reservations at admission; incidents with keep-paused / raise-and-resume; pause propagation), costs (usage receipts, cost events priced from a rate card, summaries by agent, model, provider, project, user; a Costs page; cost on the run row and the task), trust (presets `standard` and `low_trust_review`, a low-trust boundary with output quarantine and a one-question promotion, assignment authorization, per-agent claims enforced once at the server route), the decisions inbox (one list, one sentence per row, one or two buttons, ordered by age, counted in the sidebar, mirrored inline on the task page), and P7 slice two (automatic resolution of runtime-only stalls with the reason sentence rewritten to say what was done, every governance stall reduced to exactly one inbox question, and a `supervisor_actions` record of every automatic action).

**Architecture:** Unchanged from P2: Hono + Zod OpenAPI routes over services over Drizzle repositories in `apps/server`; contracts in `packages/shared`; Next.js pages in `apps/web` over TanStack Query hooks keyed under `["company", id, …]`. P3 reuses four P2 seams exactly as P2 wrote them: the wake queue (`wakes.enqueue(executor | null, EnqueueInput)`), the pure admission decision (`decideAdmission(snapshot)` over a snapshot the scheduler loads), the task blocker mechanism (`blockers.block` / `blockers.clear`, one open `task_blockers` row per task, `tasks.blockedReason: { code, params, since }` rendered by the web from `en.json`), and the agent door (`requireAgentPrincipal(deps.principal, c)` → `AgentPrincipal { agentId, companyId, keyId, claims, runId, taskId }`, `requireRun(p)` for in-run writes, catalog entries in `packages/agent-mcp/src/catalog.ts` that each make one HTTP call). The inbox keeps P0's `items` / `unread` / `unreadCount` / Dismiss and P2's four reasons, and gains a `decisions` array whose members carry `{ kind, sentence, params, since, actions }` for the web to render.

**Spec:** the roadmap's standing rules (Paperclip is the spec; no invented fields; the memory system is invisible; every stall is one sentence and at most one question), the inventory rows A1 approvals/costs/decisions, A2 approvals/costs, A3 approvals/budgets/trust, A8 governance and money, C4 claims, and the comparison document's Flow 4 and stuck-work rows for approval pending, waiting on a question, budget hard stop, daily caps, and agent paused.

**Out of scope (later sub-projects):** finance events, invoices, cost adjustments, AI subscriptions and provider quota windows (P4), decision queues, decision models, and the `/decisions` and `/decisions/queues/:key` pages of inventory A1 (P6 — P3's decisions inbox is the existing `/inbox`, not a new page), principal grants for users and real roles (P6 auth; P3 reads `company_members.role` and agent claims only), tool-access policies (P5), the sandbox requirement of low trust (P4; P3 enforces the boundary and quarantine only), announcements and inbox views (P6). Three of these — subscriptions and quota windows, principal grants, and the decisions pages — are listed on the roadmap's own P3 row, so **Task 13 Step 4 moves them to P4 and P6 on the roadmap** as part of flipping this plan's Status line. The roadmap is not edited before then.

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os` on a branch `p3-governance-money` cut from `main` after P1 and P2 merged. Paths are relative to it. Server tests need the compose Postgres (`pnpm db:up`); web tests need nothing; visual checks need `pnpm dev`. Never run `pnpm db:reset`.
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution line.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit.
- No memory-system wording in UI copy (no bank, scope, tag, retain, reflect, disposition, or "Hindsight" except as the product name). `pnpm lint:tokens` must pass (no raw hex, `font-bold`, `border-gray-*`, Tailwind palette colors, or emoji). One gradient button per view. Status and severity through the `Badge` tone system.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `consistent-type-imports` are on: optional props as `?: X | undefined`, `import type` for types, patch objects built by conditional assignment.
- All UI strings come from `apps/web/src/messages/en.json` through next-intl; no ICU plurals (the Jest mock does not evaluate them; write two keys when a count changes the words).
- Every sentence shown for a stall or a decision is written once, in `en.json` (`blocked.<code>` for stalls, `decisions.sentence.<key>` for inbox rows), rendered from a code and params by `renderBlockedSentence` / `renderDecisionSentence` in `apps/web/src/lib/`. The server never composes product copy; `apps/server/src/services/sentences.ts` holds only the six messages the API body itself must carry — the five 403 messages and the one 400 message that says a reviewed agent needs a boundary — because a `ForbiddenError` / `ValidationError` body has no `{code, params}` renderer on the other side. Nothing else in `apps/server` composes a sentence.
- **Test-count baseline.** Measured on `p2-runtime-core` at `f0f234b`: shared **62**, db **11**, agent-mcp **8**, web **156**, server **280 passed | 2 skipped**. The P2 cleanup list and P1 both land before P3 and shift these numbers; every expected count below is written as `baseline + k`. At Task 1 Step 0 the implementer re-measures the five numbers on the branch point and keeps the deltas.
- **Traps encoded in the tests below:** one-letter fixture names fail `Slug` min 2 (use "CEO", "CTO", "Writer", "Intern", "Guard"); web mock routes take `(body: unknown) =>` functions; a mock route must be stateful when post-mutation state is asserted; use `findBy*` / `waitFor` after a load; MCP tools must pass `inputSchema`; the migrator applies every file in one transaction, so a new enum value may not be used by DML or a default in the migration that adds it (P3's migration adds values and creates tables only); P2's inbox tests assert the four task groups and stay green.

---

## What P3 adds to P2's seams (each item names the task that writes the code)

1. **Blocked reason codes.** `BLOCKED_REASON_CODES` gains `approval_pending`, `question_pending`, `confirmation_pending`, `budget_hard_stop`, `budget_would_exceed`, `budget_unpriced`, `supervisor_retried`, `supervisor_retried_failed`, `supervisor_reconciled`, `supervisor_released`, `supervisor_quota_cleared`; `NEEDS_YOU_CODES` gains the governance ones; `en.json` `blocked.*` gains one sentence each (Task 1, Task 11).
2. **Governance blockers.** `apps/server/src/services/governance-blockers.ts`: `release(tx, { companyId, taskId, codes, resolvedBy })` clears the task's blocker only when its code is one of `codes`, then `recompute(tx, companyId, taskId)` re-blocks with the oldest still-open governance cause from registered providers (approvals → interactions → budgets) (Task 4; providers registered in Tasks 4, 5, 7).
3. **Claims.** `packages/shared/src/domain/claims.ts` becomes the inventory namespace with presets; the catalog's `claims:` are renamed in the same commit; keys issued at hire carry `["*"]`; the server route is the single enforcement point: `trust.requireClaims(p, required)` = `effectiveClaims(agent.permissions)` capped by `agent_api_keys.claims` (Task 3).
4. **Run binding.** P2's in-run action routes keep `requireRun`. The governance door (`/agents/me/approvals*`, `/agents/me/hires`, `/agents/me/tasks/{id}/interactions`, `/agents/me/interactions/{id}/withdraw`) requires an agent key but not a run: Paperclip authenticates these by key and binds a run only when the header is present, and the Playwright flow drives them from outside a run. `sourceRunId` is `p.runId` when bound, else null (Tasks 4, 5).
5. **Fixtures.** `apps/server/src/test/fixtures.ts` gains `asAgent`, `wakesFor`, `startRun`, `finishRun`, `boundAgent` (Task 3).
6. **Run service hooks.** `runs.onFinished(listener)` called inside `finish`'s `apply` after `record`, on that transaction (writes that must commit with the run); `runs.afterFinished(listener)` called once that transaction has committed (anything that reads back or takes another lock); `runs.onUsage(listener)` called by `appendEvent` for `usage` events; `runs.attachBilling(fn)` fills `Run.billedCents`; `RunUsage.cacheWriteTokens` default 0 (Task 6).
7. **Admission.** `AdmissionSnapshot.agent.pauseReason` and `AdmissionSnapshot.budget` (from `budgets.checkAdmission`); the `agent_paused` line answers `budget_hard_stop` when `pauseReason === "budget"`; one `budget` line after `daily_cost_cap`; `costTodayCents` reads `cost_events`; `budgets.hold` right after `runs.create` in `admitOne` (Task 7).
8. **Pause reason.** `agents.pause_reason`, `projects.pause_reason`, `companies.pause_reason`; `agents.pause(companyId, id, reason = "manual")` / `resume(companyId, id, { onlyPauseReason? })` with `pauseWithin` / `resumeWithin` transaction bodies (Task 7).
9. **Hire fold.** `agents.hireByAgent(companyId, requester, input)` calls P1's `hire(companyId, input, { kind: "agent", id })`, strips `apiKey`, opens a `hire_agent` approval; P1's `/approve` and `/decline` resolve the open approval (Task 4).
10. **Runtime phases.** `runtime.registerPhase(name, { everyMs, run })`, iterated at the end of `scheduler.tick` (Task 5).
11. **Supervisor seams.** `recovery.reconcileOrphans(runId?)`, `executor.isInflight(runId)`, `agentApi.forceRelease(companyId, taskId, actor | null, clearAssignee)`, `runs.retryNow(companyId, id, actor | null)` (Task 9).
12. **Inbox.** `Inbox` keeps `items` and `unreadCount` and gains `decisions`; P1's `hires` is removed (a hire is an approval row); badge = `unreadCount + decisions.length`; `Overview.awaitingYou = items.length + decisions.length` (Tasks 1, 8, 11).
13. **Thread.** `ThreadItem` gains an `interaction` member; `TaskPriority` moves to `domain/priority.ts` to avoid the import cycle (Task 5).
14. **Migration.** `0006_governance_money.sql` after P1's `0004_p1_onboarding.sql` and `0005_p1_hire_approval.sql` (Task 2).
15. **One new wake reason.** `WakeReason` and the `wake_reason` Postgres enum gain `question_answered` — the only value P3 adds to a P2 enum, and what the answer-delivery wake carries. P2 reserved `approval_approved` and nothing else, so this one is a real `ALTER TYPE` in `0006` (Task 1, Task 2). Two maps keyed by the enum move with it, both in Task 2 Step 4 because that is the step that has to make `pnpm check` green again: `WAKE_WORDS` in `apps/server/src/runtime/prompt.ts` (a `Record<WakeReason, string>`, so a missing entry fails the server typecheck) and `runs.trigger` in `en.json` (untyped, so a missing entry is a bare key in the Runs table).
16. **Runtime handle.** `createRuntime`'s `RuntimeDeps` gains `budgets` and `costs` (the scheduler needs both), its return exposes them, and it gains a late-bound `supervisor` slot filled by `attachSupervisor` after the service is built (Tasks 7, 9).
17. **The answer in the prompt.** `PromptInput` gains `answers: AnsweredInteraction[]` and `buildRunPrompt` renders `## What the operator answered` right under the wake reason, with every sentence a person typed in its own `fence`; `executor.ts`'s `buildContext` fills it from `listInteractionsForTask`, skipping `pending` and `withdrawn`. The prompt's `thread` is comments-only and does not run through `mergeThread`, so Task 5's `interaction` `ThreadItem` reaches the web and not the agent — this is how a `question_answered` wake becomes something the agent can read, and there is no tool to call for it (Task 5 Step 6).
18. **Approval subjects.** `Approval.subject` is a typed `ApprovalSubject` union (post, document, task action, hire, budget override, unrenderable) and the web renders it through one `ApprovalSubject` component on the inbox row, the card, and the detail page, so the operator decides from the thing itself; identifiers and evidence stay collapsed. Roadmap allowed enhancement 2: **Task 10**, which runs before Task 11 renders it. Migration `0007_approval_subject.sql`.

## Library facts verified before writing

- **Pricing (Anthropic first-party API, checked 2026-10-19 against the Claude API reference, cached 2026-06-24):** per million tokens, input / output: `claude-fable-5-1` $10 / $50 (cache read $0.25), `claude-fable-5` $10 / $50, `claude-opus-5` $5 / $25, `claude-opus-4-8` $5 / $25, `claude-opus-4-7` $5 / $25, `claude-opus-4-6` $5 / $25, `claude-sonnet-5` $2 / $10, `claude-sonnet-4-6` $3 / $15, `claude-haiku-4-5` $1 / $5. Cache reads bill at 0.1× input (Fable 5.1 excepted), cache writes at 1.25× input (5-minute TTL; the adapter does not report the TTL, so 1.25× is used and the event is `estimated`). Subscription-backed logins report no cost and produce `unpriced` events, as Paperclip's `subscription_included` runs do.
- **Drizzle 0.45 / drizzle-kit 0.31:** `numeric(name, { precision, scale })` reads back as a string; `uniqueIndex(...).on(...).where(sql\`...\`)` is a partial unique index; new enum values are emitted as `ALTER TYPE ... ADD VALUE`; `pnpm db:generate --name governance_money` names the file.
- **Zod 4** (`z.discriminatedUnion`, `z.iso.datetime`, `.meta({ id })`) as P2 uses it; `@hono/zod-openapi` 1.6 registers `.meta({ id })` schemas as components.
- **packages/ui** exports `Badge`, `Button`, `IconButton`, `Tabs`, `Table`, `Select`, `Dialog`, `AlertDialog`, `Checkbox`, `RadioGroup`, `RadioGroupItem`, `Switch`, `Input`, `Textarea`, `Label`, `StatTile`, `Avatar`, `Card`, `Skeleton`, `cn`, `formatCompact`.
- **lucide-react 0.553** has `ShieldAlert`, `Wallet`, `Coins`, `CircleDollarSign`, `MessageCircleQuestion`, `ListChecks`, `Gavel`.
- **Web test helpers** (`apps/web/src/test/*`): `renderWithProviders(ui, { company })`, `mockFetch(routes)` (full path or RegExp; body may be `(body: unknown) => …`), `pendingFetch`, `failingFetch`, `apiError`; fixtures `ids`, `api()`, `company()`, `agent()`, `task()`, `taskSummary()`, `taskDetail()`, `inbox()` (`{ items, unreadCount }`), `overview()`, `run()`, `comment()`, `project()`; `jest.setup.ts` mocks next-intl with a `t` that **looks the key up in the real `src/messages/en.json`** and substitutes `{placeholders}`, returning the key itself only when the lookup misses — so a web test asserts the English, and a bare key in an assertion is a sign the key was never added; it also mocks `@/i18n/navigation` and `sonner`.
- **Server test harness** (`apps/server/src/test/harness.ts`): `createTestContext(configOverrides?, { runtime: "manual" | "auto" })` with `ctx.request(method, path, body?, headers?)`, `ctx.reset()`, `ctx.operator`, `ctx.db`, `ctx.runtime` (`tick`, `drain`, `runs`, `wakes`, `blockers`, `agents`, `recovery`, `executor`; P3 adds `registerPhase` in Task 5, `budgets` and `costs` in Task 7, and `supervisor` in Task 9, all on the `createRuntime` return — see Task 9 Step 3b), `ctx.fakeAdapter.behave({ sleepMs, failWith, noComment, … })` / `releaseAll()`; fixtures `createCompany`, `hireAgent` (201 body carries `apiKey.token`), `createProject`, `createTask`, `createGoal`, `UNKNOWN_ID`.
- **P1 (lands first):** `agents.status` gains `pending_approval`; `agents.hired_by_agent_id`; `hire(companyId, input, actor)` forces `pending_approval` for an agent actor; `POST …/agents/{id}/approve|decline`; `Inbox.hires`; the catalog's `hire_agent` is live and posts to `/companies/{id}/agents`; the scheduler drops wakes of `pending_approval` agents with `hire_pending_approval`; migration `0004_p1_onboarding.sql`.
- **P2 cleanup (lands first):** `HeartbeatPolicyPatch` for `AgentPatch`; refused wakes get key `${key}#refused:${row.id}`; `purpose: "run"` keys require the run header and a running run and are revoked at boot and after the run; `schedule_wake` with `notBefore` is refused `keep: true` while a run is running and scheduled wakes are keyed on `notBefore`; `retainOperatorFeedback` is exported on the task service; `lastOutputAt` is bumped at the top of `appendLog`; the watchdog clears a blocker only when the task's code is `inactivity`; `claimLockTimeoutMs` scheduler dep.

## Decisions

**Rate card in `packages/shared`, adapter-reported cost first, unknown models unpriced.** `packages/shared/src/pricing/rate-card.ts` holds one card per provider in whole cents per million tokens with a `version`; `priceUsage` prefers the adapter's integer `run.costCents` (`reported`), then the card (`estimated`, rates stored on the event), else `unpriced` at zero. Paperclip compiles static cards in too.

**Reservations at admission, actuals at finalization, breach check in both places.** `budgets.checkAdmission` refuses when `observed + held + reservation > amount` (or on unpriced usage under `block`); `budgets.hold` runs right after the run row exists; the finish books one `cost_events` row (`run:{runId}`) and settles the reservation, and the budget re-evaluation follows once that has committed. The supervisor sweep releases holds whose run is terminal.

**A finish has two listener hooks, and a budget is never evaluated inside the transaction that finishes a run.** `runs.onFinished(listener: (run, tx) => Promise<void>)` is called inside `finish`'s `apply` on that transaction and may only *write* the rows that must commit with the run — the `run:{runId}` cost event and the reservation settle, so the ledger can never drift from the runs it bills and a throw rolls the finish back; `runs.afterFinished(listener: (run) => Promise<void>)` is called once that transaction has committed, before `finish` returns, and owns everything that reads back or takes another lock — evaluating every covering policy, opening the warn or hard incident, and pausing the scope (which cancels the agent's other runs and therefore locks run rows the finish transaction was still holding). A failure in an `afterFinished` listener is logged and swallowed: the run has already finished, and the next supervisor sweep sees the same state.

**An unanswered question ages in the inbox and is never answered for the user.** One pending interaction = one `question_pending` / `confirmation_pending` blocker and one inbox row; rows are ordered oldest first; after 24 hours the row carries `params.days` and the web appends the aged suffix. Nothing expires it; the only ways out are the operator's answer or the asking agent's withdrawal. Paperclip's interaction verbs are ask/respond/accept/reject/skip/withdraw/cancel/verdicts (inventory A2, `routes/issues.ts`), so it *does* offer the operator a cancel and a skip; both are dropped here under standing rule 2, because each is a third button on a row whose whole point is one question with one or two answers, and neither tells the asking agent anything the answer or the withdrawal does not. Nothing is added to replace them.

**The answer is in the prompt, not behind a tool call.** A `question_answered` wake exists because the answer is ready, so the woken agent reads it in the document it is already given: `buildRunPrompt` renders `## What the operator answered` directly under the wake reason, with the question the agent asked, what the operator chose, ticked, declined or created, and every sentence the person typed in its own `fence` (Task 5 Step 6). It is not the thread: the prompt's `thread` is comments only, filled in `executor.ts` from `listCommentsForTask` and never through `mergeThread`, so Task 5's `interaction` `ThreadItem` is the web's and the API's, not the agent's. And it is not a tool: a `get_my_answer` would add a step and a decision the agent can get wrong — standing rule 2 — in exactly the case where there is nothing left to decide.

**Low-trust quarantine covers documents and comments.** Stored with `sourceTrust.state = "quarantined"`; agent-facing reads replace the body with one fixed sentence; user-facing reads show it with a badge; Publish / Keep hidden is the one question.

**A quarantined artifact is an inbox decision, the fifth kind.** The operator sees every pending decision in one list, with one sentence and at most one question each, so Publish / Keep hidden ages beside the approvals, the questions, and the budget incidents instead of hiding on a page of its own: `InboxDecision` keeps its `promotion` member (Task 1), `buildDecisions` builds and ages those rows with the rest (Task 8), and `decision-row.tsx` renders the sentence and its two buttons (Task 11).

**Windows are UTC day, week (Monday), month.** `lifetime` is not offered.

**Hire approvals are approvals.** An agent's hire creates the `pending_approval` agent (P1) and a `hire_agent` approval; approve activates and wakes the requester with `approval_approved`; reject retires. P1's two routes stay as aliases.

**Agents never decide approvals in P3.** `governance:approvals:decide` is in the namespace, granted to no preset.

**Claims enforced once, at the server route.** Catalog entries declare `claims` for documentation; the route calls `trust.requireClaims(p, required)`, which intersects the agent's effective claims with the key's `claims` (`["*"]` at hire means no cap). A missing claim is `403 forbidden` with code `missing_claim` and the sentence "{Agent} is not allowed to {verb}".

**Supervisor policy per runtime stall, bounded, recorded as code + params.** `retry_exhausted` → one more retry after a cool-down, once per run chain; `orphaned` with a run row still running and no process in this server → `reconcileOrphans(runId)`; `stranded` → force-release and one manual wake, once per task; `provider_quota` → a run still `scheduled_retry` whose `retryAt` is more than the grace period in the past is retried now. Every action is a `supervisor_actions` row (`cause`, `action`, `code`, `params`) and a `supervisor_action` activity; the task's blocker becomes the `supervisor_*` code.

---

## File structure for this sub-project

```
packages/shared/src/
  api/approvals.ts, interactions.ts, budgets.ts, costs.ts, trust.ts, supervisor.ts   (new; approvals.ts gains ApprovalSubject in Task 10)
  api/inbox.ts                 + InboxDecision union, Inbox.decisions
  api/blockers.ts              + 11 codes, NEEDS_YOU_CODES
  api/errors.ts                + 4 ApiErrorCode values the new 403s carry
  api/tasks.ts                 + TaskActivityKind values, ThreadItem interaction member, TaskComment.sourceTrust
  api/documents.ts             + Document.sourceTrust
  api/agents.ts                + Agent.pauseReason, AgentHireByAgent, AgentHireRequested
  api/runtime.ts               + WakeReason "question_answered", RunUsage.cacheWriteTokens, Run.billedCents
  api/projects.ts, companies.ts  + pauseReason
  domain/claims.ts             (rewritten) CLAIMS, PRESET_CLAIMS, effectiveClaims
  domain/priority.ts           TaskPriority (moved)
  domain/windows.ts            utcWindow
  pricing/rate-card.ts, pricing/price.ts
packages/db/src/schema.ts      + enums, columns, 10 tables; migrations/0006_governance_money.sql, 0007_approval_subject.sql
packages/agent-mcp/src/catalog.ts   claims renamed; governance entries
apps/server/src/
  services/sentences.ts        five 403 messages + one 400 message
  services/trust.ts, governance-blockers.ts, approvals.ts, interactions.ts, costs.ts, budgets.ts, supervisor.ts
  services/inbox.ts            + decisions
  repos/approvals.ts, interactions.ts, cost-events.ts, usage-receipts.ts, budget-policies.ts, budget-reservations.ts, budget-incidents.ts, supervisor-actions.ts
  routes/trust.ts, approvals.ts, interactions.ts, costs.ts, budgets.ts, supervisor.ts, agent-governance.ts
  runtime/admission.ts, scheduler.ts, index.ts, runs.ts, recovery.ts, executor.ts  (seams above)
  runtime/prompt.ts            + the new wake reason's wake word (Task 2), + AnsweredInteraction and the "What the operator answered" section (Task 5)
  test/fixtures.ts             + asAgent, wakesFor, startRun, finishRun, boundAgent
apps/web/src/
  lib/decisions.ts             renderDecisionSentence
  lib/api/approvals.ts, interactions.ts, budgets.ts, costs.ts, trust.ts
  components/inbox/decision-row.tsx, decision-list.tsx; inbox-page.tsx (+ decisions group)
  components/approvals/approvals-page.tsx, approval-card.tsx, approval-detail.tsx, approval-subject.tsx
  components/tasks/interaction-card.tsx, task-decisions.tsx; task-thread.tsx, task-page.tsx
  components/budgets/budget-section.tsx, budget-incident-card.tsx
  components/costs/costs-page.tsx, cost-breakdown-table.tsx
  components/agents/trust-section.tsx; agent-page.tsx (+ Trust, Budget tabs)
  app/[locale]/c/[slug]/approvals/page.tsx, approvals/[approvalId]/page.tsx, costs/page.tsx
  e2e/governance.spec.ts
```

---

### Task 1: Shared contracts, the claim namespace, blocked codes, UTC windows, and the rate card

**Files:**
- Create: `packages/shared/src/api/approvals.ts`, `interactions.ts`, `budgets.ts`, `costs.ts`, `trust.ts`, `supervisor.ts`, `packages/shared/src/domain/priority.ts`, `domain/windows.ts`, `packages/shared/src/pricing/rate-card.ts`, `pricing/price.ts`
- Modify: `packages/shared/src/domain/claims.ts` (rewrite), `api/blockers.ts`, `api/errors.ts`, `api/inbox.ts`, `api/tasks.ts`, `api/documents.ts`, `api/agents.ts`, `api/runtime.ts`, `api/projects.ts`, `api/companies.ts`, `packages/shared/src/index.ts`, `api/blockers.test.ts`, `api/inbox-overview.test.ts`, `api/runtime.test.ts`
- Test: `packages/shared/src/domain/claims.test.ts`, `domain/windows.test.ts`, `pricing/price.test.ts`, `api/governance.test.ts`

- [ ] **Step 0: Re-measure the baseline**

Run on the branch point (after P1 and the P2 cleanup merged): `pnpm --filter @hindsight-os/shared test`, `pnpm --filter @hindsight-os/db test`, `pnpm --filter @hindsight-os/agent-mcp test`, `pnpm --filter @hindsight-os/web test`, `pnpm --filter @hindsight-os/server test`. Write the five numbers down; every "baseline + k" below is relative to them. (Measured on `p2-runtime-core` at `f0f234b`: shared 62, db 11, agent-mcp 8, web 156, server 280 + 2 skipped.)

- [ ] **Step 1: Write the failing tests**

`packages/shared/src/domain/claims.test.ts`:
```ts
import { CLAIMS, effectiveClaims, PRESET_CLAIMS } from "./claims";

describe("claims", () => {
  it("names every claim of the inventory namespace exactly once", () => {
    expect([...CLAIMS].sort()).toEqual(
      [
        "api:call", "api:discover", "cases:read", "cases:write", "company:admin",
        "delegation:agents:create", "delegation:tasks:assign", "delegation:tasks:create", "dependencies:write",
        "discovery:agents:read", "discovery:goals:read", "discovery:projects:read", "discovery:tasks:read",
        "governance:approvals:comment", "governance:approvals:decide", "governance:approvals:read", "governance:approvals:request",
        "portability:export", "routines:read", "routines:write", "secrets:metadata:read", "secrets:values:read",
        "workspace:control", "workspace:read",
      ].sort(),
    );
  });

  it("gives standard agents discovery, delegation, dependencies, approval request/read/comment, and workspace read; never decide", () => {
    expect(PRESET_CLAIMS.standard).toContain("delegation:agents:create");
    expect(PRESET_CLAIMS.standard).not.toContain("governance:approvals:decide");
    expect(PRESET_CLAIMS.low_trust_review).toEqual([]);
  });

  it("adds extras and removes revocations, ignoring unknown strings", () => {
    const claims = effectiveClaims({ preset: "low_trust_review", extraClaims: ["discovery:tasks:read", "nope"], revokedClaims: [] });
    expect(claims).toEqual(["discovery:tasks:read"]);
    const standard = effectiveClaims({ preset: "standard", extraClaims: [], revokedClaims: ["delegation:agents:create"] });
    expect(standard).not.toContain("delegation:agents:create");
    expect(standard).toContain("delegation:tasks:create");
  });
});
```

`packages/shared/src/domain/windows.test.ts`:
```ts
import { utcWindow } from "./windows";

describe("utcWindow", () => {
  const now = new Date("2026-10-21T15:30:00.000Z"); // a Wednesday
  it("day is the UTC calendar day", () => {
    expect(utcWindow("day", now)).toEqual({ start: new Date("2026-10-21T00:00:00.000Z"), end: new Date("2026-10-22T00:00:00.000Z") });
  });
  it("week starts on Monday 00:00 UTC", () => {
    expect(utcWindow("week", now)).toEqual({ start: new Date("2026-10-19T00:00:00.000Z"), end: new Date("2026-10-26T00:00:00.000Z") });
    expect(utcWindow("week", new Date("2026-10-18T23:59:59.000Z")).start).toEqual(new Date("2026-10-12T00:00:00.000Z"));
  });
  it("month is the UTC calendar month and rolls over December", () => {
    expect(utcWindow("month", now)).toEqual({ start: new Date("2026-10-01T00:00:00.000Z"), end: new Date("2026-11-01T00:00:00.000Z") });
    expect(utcWindow("month", new Date("2026-12-31T12:00:00.000Z")).end).toEqual(new Date("2027-01-01T00:00:00.000Z"));
  });
});
```

`packages/shared/src/pricing/price.test.ts`:
```ts
import { findRate, RATE_CARD } from "./rate-card";
import { priceUsage } from "./price";

const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 500_000, cacheWriteTokens: 200_000 };

describe("rate card", () => {
  it("has a version and prices Opus 5 at $5 in, $25 out, cache read 10%, cache write 125%", () => {
    expect(RATE_CARD.anthropic?.version).toMatch(/^anthropic-\d{4}-\d{2}$/);
    expect(findRate("anthropic", "claude-opus-5")).toEqual({ model: "claude-opus-5", inputPerMillion: 500, cachedInputPerMillion: 50, cacheWritePerMillion: 625, outputPerMillion: 2500 });
  });
  it("matches a dated alias by prefix and returns null for an unknown model or provider", () => {
    expect(findRate("anthropic", "claude-sonnet-5-20260401")?.model).toBe("claude-sonnet-5");
    expect(findRate("anthropic", "claude-2")).toBeNull();
    expect(findRate("openai", "gpt-6-sol")).toBeNull();
  });
});

describe("priceUsage", () => {
  it("prefers the adapter's reported cost", () => {
    expect(priceUsage({ provider: "anthropic", model: "claude-opus-5", reportedCostCents: 123, ...usage })).toEqual({ status: "reported", costCents: 123, pricing: null });
  });
  it("prices tokens from the card as estimated, in cents with six decimals", () => {
    const priced = priceUsage({ provider: "anthropic", model: "claude-opus-5", reportedCostCents: null, ...usage });
    // input 1M×500 + cached 0.5M×50 + cacheWrite 0.2M×625 + output 0.1M×2500 = 500 + 25 + 125 + 250 cents
    expect(priced).toEqual({ status: "estimated", costCents: 900, pricing: { version: RATE_CARD.anthropic!.version, model: "claude-opus-5", inputPerMillion: 500, cachedInputPerMillion: 50, cacheWritePerMillion: 625, outputPerMillion: 2500 } });
    expect(priceUsage({ provider: "anthropic", model: "claude-haiku-4-5", reportedCostCents: null, inputTokens: 7, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0 }).costCents).toBeCloseTo(0.0022, 6);
  });
  it("marks an unknown model or a missing provider unpriced with zero cost", () => {
    expect(priceUsage({ provider: "openai", model: "gpt-6-sol", reportedCostCents: null, ...usage })).toEqual({ status: "unpriced", costCents: 0, pricing: null });
    expect(priceUsage({ provider: null, model: null, reportedCostCents: null, ...usage }).status).toBe("unpriced");
  });
});
```

`packages/shared/src/api/governance.test.ts`:
```ts
import { Approval, ApprovalDecision } from "./approvals";
import { BLOCKED_REASON_CODES, isNeedsYou } from "./blockers";
import { BudgetPolicyUpsert } from "./budgets";
import { Inbox } from "./inbox";
import { InteractionCreate, InteractionRespond } from "./interactions";
import { AgentTrustPatch } from "./trust";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-19T00:00:00.000Z";
/** Module scope, beside ID and at: Task 10 adds a second top-level describe that parses `{ ...base, subject }`. */
const base = { id: ID, companyId: ID, kind: "hire_agent", status: "pending", title: "Hire an Engineer", rationale: "We need one.", payload: { agentId: ID }, requestedBy: { kind: "agent", id: ID }, decisionNote: null, decidedBy: null, decidedAt: null, createdAt: at, updatedAt: at };

describe("approvals", () => {
  it("parses an approval and rejects an unknown kind", () => {
    expect(Approval.parse(base).kind).toBe("hire_agent");
    expect(Approval.safeParse({ ...base, kind: "promotion" }).success).toBe(false);
    expect(ApprovalDecision.parse({}).decisionNote).toBe("");
  });
});

describe("interactions", () => {
  it("requires at least one question with at least one option unless free text is allowed", () => {
    const ok = InteractionCreate.safeParse({ kind: "questions", title: "Two things", payload: { questions: [{ id: "q1", prompt: "Which?", options: [{ id: "a", label: "A" }] }] } });
    expect(ok.success).toBe(true);
    const bad = InteractionCreate.safeParse({ kind: "questions", title: "x", payload: { questions: [{ id: "q1", prompt: "Which?", options: [] }] } });
    expect(bad.success).toBe(false);
    expect(InteractionRespond.parse({ answers: [{ questionId: "q1", optionIds: ["a"] }] }).answers[0]?.otherText).toBeUndefined();
  });
  it("rejects a confirmation payload on a questions interaction", () => {
    expect(InteractionCreate.safeParse({ kind: "questions", title: "x", payload: { prompt: "Go?" } }).success).toBe(false);
  });
});

describe("budgets, blockers, inbox, trust", () => {
  it("defaults warnPercent 80, hard stop on, unpriced block, window month", () => {
    const p = BudgetPolicyUpsert.parse({ scopeKind: "agent", scopeId: ID, amountCents: 5000 });
    expect(p).toMatchObject({ windowKind: "month", warnPercent: 80, hardStopEnabled: true, unpricedUsagePolicy: "block", reservationCents: 0 });
    expect(BudgetPolicyUpsert.safeParse({ scopeKind: "agent", scopeId: ID, amountCents: 5000, warnPercent: 100 }).success).toBe(false);
  });
  it("adds the governance codes and marks the ones only the operator can clear as needs-you", () => {
    for (const code of ["approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "supervisor_retried", "supervisor_retried_failed", "supervisor_reconciled", "supervisor_released", "supervisor_quota_cleared"]) expect(BLOCKED_REASON_CODES).toContain(code);
    expect(isNeedsYou({ code: "approval_pending", params: {}, since: at })).toBe(true);
    expect(isNeedsYou({ code: "supervisor_retried", params: {}, since: at })).toBe(false);
    expect(isNeedsYou({ code: "supervisor_retried_failed", params: {}, since: at })).toBe(true);
  });
  it("accepts a decision row next to the task items and rejects an unknown decision kind", () => {
    const approval = { ...base, kind: "generic", title: "Buy", rationale: "", payload: {}, requestedBy: null };
    const parsed = Inbox.parse({ items: [], unreadCount: 0, decisions: [{ kind: "approval", sentence: "generic_approval", params: { requester: "CEO", title: "Buy" }, since: at, actions: ["approve", "decline"], approval, tasks: [] }] });
    expect(parsed.decisions[0]?.kind).toBe("approval");
    expect(Inbox.safeParse({ items: [], unreadCount: 0, decisions: [{ kind: "mention", sentence: "x", params: {}, since: at, actions: [] }] }).success).toBe(false);
  });
  it("trust patch allows preset, extras, revocations, boundary, and assignment only", () => {
    expect(AgentTrustPatch.parse({ preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [ID] } }).preset).toBe("low_trust_review");
    expect(AgentTrustPatch.safeParse({ claims: ["company:admin"] }).success).toBe(false);
  });
});
```

Run: `pnpm --filter @hindsight-os/shared test`
Expected: FAIL with `Cannot find module './windows'`, `'./rate-card'`, `'./price'`, `'./approvals'`, `'./budgets'`, `'./interactions'`, `'./trust'`; the claims test fails on the namespace.

- [ ] **Step 2: The claim namespace and presets**

`packages/shared/src/domain/claims.ts` (replace the file):
```ts
/**
 * The inventory's claim namespace (C4). A claim names one class of agent action. The server route is the
 * single enforcement point: `effectiveClaims(agent.permissions)` capped by the key's `claims` (`["*"]` = no cap).
 */
export const CLAIMS = [
  "api:call",
  "api:discover",
  "cases:read",
  "cases:write",
  "company:admin",
  "delegation:agents:create",
  "delegation:tasks:assign",
  "delegation:tasks:create",
  "dependencies:write",
  "discovery:agents:read",
  "discovery:goals:read",
  "discovery:projects:read",
  "discovery:tasks:read",
  "governance:approvals:comment",
  "governance:approvals:decide",
  "governance:approvals:read",
  "governance:approvals:request",
  "portability:export",
  "routines:read",
  "routines:write",
  "secrets:metadata:read",
  "secrets:values:read",
  "workspace:control",
  "workspace:read",
] as const;
export type Claim = (typeof CLAIMS)[number];
const CLAIM_SET: ReadonlySet<string> = new Set(CLAIMS);
export const isClaim = (value: string): value is Claim => CLAIM_SET.has(value);

export const TRUST_PRESETS = ["standard", "low_trust_review"] as const;
export type TrustPresetName = (typeof TRUST_PRESETS)[number];

/** Default claims per preset. `governance:approvals:decide` is granted to nobody: the operator decides. */
export const PRESET_CLAIMS: Readonly<Record<TrustPresetName, readonly Claim[]>> = Object.freeze({
  standard: [
    "discovery:agents:read",
    "discovery:goals:read",
    "discovery:projects:read",
    "discovery:tasks:read",
    "delegation:tasks:create",
    "delegation:tasks:assign",
    "delegation:agents:create",
    "dependencies:write",
    "governance:approvals:request",
    "governance:approvals:read",
    "governance:approvals:comment",
    "workspace:read",
    "api:call",
  ],
  low_trust_review: [],
});

/** Tool classes a low-trust agent may use; P5 enforces them against its tool catalog. */
export const LOW_TRUST_TOOL_CLASSES = ["git.read", "github.pr.read", "tests.local"] as const;
export type ToolClassName = (typeof LOW_TRUST_TOOL_CLASSES)[number];

export interface ClaimsInput {
  preset: TrustPresetName;
  extraClaims: readonly string[];
  revokedClaims: readonly string[];
}

/** Preset defaults ∪ extras − revocations, unknown strings dropped, order of CLAIMS, no duplicates. */
export function effectiveClaims(input: ClaimsInput): Claim[] {
  const granted = new Set<Claim>(PRESET_CLAIMS[input.preset]);
  for (const claim of input.extraClaims) if (isClaim(claim)) granted.add(claim);
  for (const claim of input.revokedClaims) if (isClaim(claim)) granted.delete(claim);
  return CLAIMS.filter((claim) => granted.has(claim));
}

/** The key's claims cap the agent's: `["*"]` (issued at hire) caps nothing. */
export function capClaims(effective: readonly Claim[], keyClaims: readonly string[]): Claim[] {
  if (keyClaims.includes("*")) return [...effective];
  return effective.filter((claim) => keyClaims.includes(claim));
}
```
`api:call` is in the standard preset because P2's `api_request` tool is live for every agent today; removing it would be a regression.

- [ ] **Step 3: UTC windows and the priority move**

`packages/shared/src/domain/windows.ts`:
```ts
export type WindowKind = "day" | "week" | "month";

export interface Window {
  start: Date;
  end: Date;
}

/** UTC calendar windows: the day, the ISO week (Monday 00:00), or the month containing `now`. Half-open [start, end). */
export function utcWindow(kind: WindowKind, now: Date): Window {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (kind === "day") return { start: new Date(Date.UTC(y, m, d)), end: new Date(Date.UTC(y, m, d + 1)) };
  if (kind === "week") {
    const sinceMonday = (now.getUTCDay() + 6) % 7;
    return { start: new Date(Date.UTC(y, m, d - sinceMonday)), end: new Date(Date.UTC(y, m, d - sinceMonday + 7)) };
  }
  return { start: new Date(Date.UTC(y, m, 1)), end: new Date(Date.UTC(y, m + 1, 1)) };
}
```

`packages/shared/src/domain/priority.ts` (moved out of `api/tasks.ts` so `api/interactions.ts` can import it without a cycle):
```ts
import { z } from "zod";

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low (spec §5). */
export const TaskPriority = z.number().int().min(0).max(4);
export type TaskPriority = z.infer<typeof TaskPriority>;
```
In `packages/shared/src/api/tasks.ts` delete the two `TaskPriority` lines and add `import { TaskPriority } from "../domain/priority"; export { TaskPriority };` (keep `export type TaskPriority` through the re-export).

- [ ] **Step 4: The rate card and the pricing function**

`packages/shared/src/pricing/rate-card.ts`:
```ts
/**
 * Static rate cards, whole cents per million tokens. Updated by editing this file and bumping `version`;
 * cost events keep the rates they were priced with, so an update never re-prices history.
 */
export interface Rate {
  model: string;
  inputPerMillion: number;
  cachedInputPerMillion: number;
  cacheWritePerMillion: number;
  outputPerMillion: number;
}

export interface ProviderRateCard {
  version: string;
  rates: readonly Rate[];
}

const anthropic = (model: string, input: number, output: number, cached = input / 10): Rate => ({
  model,
  inputPerMillion: input,
  cachedInputPerMillion: cached,
  cacheWritePerMillion: input * 1.25,
  outputPerMillion: output,
});

export const RATE_CARD: Readonly<Record<string, ProviderRateCard | undefined>> = Object.freeze({
  anthropic: {
    version: "anthropic-2026-10",
    rates: [
      anthropic("claude-fable-5-1", 1000, 5000, 25),
      anthropic("claude-fable-5", 1000, 5000),
      anthropic("claude-opus-5", 500, 2500),
      anthropic("claude-opus-4-8", 500, 2500),
      anthropic("claude-opus-4-7", 500, 2500),
      anthropic("claude-opus-4-6", 500, 2500),
      anthropic("claude-sonnet-5", 200, 1000),
      anthropic("claude-sonnet-4-6", 300, 1500),
      anthropic("claude-haiku-4-5", 100, 500),
    ],
  },
  // openai and google rows arrive with their adapters (P4); until then their models are unpriced.
});

/** Exact model id first, then the longest rate whose id is a prefix of a dated alias (`claude-sonnet-5-20260401`). */
export function findRate(provider: string, model: string): Rate | null {
  const card = RATE_CARD[provider];
  if (!card) return null;
  const exact = card.rates.find((rate) => rate.model === model);
  if (exact) return exact;
  const prefixed = card.rates.filter((rate) => model.startsWith(`${rate.model}-`)).sort((a, b) => b.model.length - a.model.length);
  return prefixed[0] ?? null;
}
```

`packages/shared/src/pricing/price.ts`:
```ts
import { findRate, RATE_CARD, type Rate } from "./rate-card";

export type CostStatusValue = "reported" | "estimated" | "unpriced";

/** `provider` and `model` are nullable because P2's `RunUsage` has them nullable (the fake harness reports both; a bootstrap failure neither). */
export interface UsageToPrice {
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  /** P2's `FinishInput.costCents` / `Run.costCents`: the adapter's integer cents, or null when it does not price. */
  reportedCostCents: number | null;
}

export interface AppliedPricing extends Rate {
  version: string;
}

export interface PricedUsage {
  status: CostStatusValue;
  /** Cents, fractional (six decimals are kept by the column). */
  costCents: number;
  pricing: AppliedPricing | null;
}

/** Adapter-reported cost first, then the rate card, otherwise unpriced at zero. */
export function priceUsage(usage: UsageToPrice): PricedUsage {
  if (usage.reportedCostCents !== null) return { status: "reported", costCents: usage.reportedCostCents, pricing: null };
  if (!usage.provider || !usage.model) return { status: "unpriced", costCents: 0, pricing: null };
  const rate = findRate(usage.provider, usage.model);
  const card = RATE_CARD[usage.provider];
  if (!rate || !card) return { status: "unpriced", costCents: 0, pricing: null };
  const perMillion = (tokens: number, cents: number) => (tokens * cents) / 1_000_000;
  const costCents =
    perMillion(usage.inputTokens, rate.inputPerMillion) +
    perMillion(usage.cachedInputTokens, rate.cachedInputPerMillion) +
    perMillion(usage.cacheWriteTokens, rate.cacheWritePerMillion) +
    perMillion(usage.outputTokens, rate.outputPerMillion);
  return { status: "estimated", costCents: Number(costCents.toFixed(6)), pricing: { version: card.version, ...rate } };
}
```

- [ ] **Step 5: The API contracts**

`packages/shared/src/api/approvals.ts`:
```ts
import { z } from "zod";
import { Id } from "../domain/slug";
import { Actor } from "./actors";
import { TaskSummary } from "./tasks";

export const ApprovalKind = z.enum(["hire_agent", "budget_override", "generic"]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

export const ApprovalStatus = z.enum(["pending", "revision_requested", "approved", "rejected", "cancelled"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

const Title = z.string().trim().min(1).max(200);
/** The requester's one paragraph: what is asked and why. Shown under the inbox sentence verbatim. */
const Rationale = z.string().trim().max(2000);
const Note = z.string().trim().max(2000);

const approvalShape = {
  id: Id,
  companyId: Id,
  kind: ApprovalKind,
  status: ApprovalStatus,
  title: Title,
  rationale: Rationale,
  payload: z.record(z.string(), z.unknown()),
  requestedBy: Actor.nullable(),
  decisionNote: z.string().nullable(),
  decidedBy: Actor.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};
export const Approval = z.object(approvalShape).meta({ id: "Approval" });
export type Approval = z.infer<typeof Approval>;

export const ApprovalComment = z
  .object({ id: Id, companyId: Id, approvalId: Id, author: Actor.nullable(), body: z.string(), createdAt: z.iso.datetime() })
  .meta({ id: "ApprovalComment" });
export type ApprovalComment = z.infer<typeof ApprovalComment>;

export const ApprovalDetail = z.object({ ...approvalShape, tasks: z.array(TaskSummary), comments: z.array(ApprovalComment) }).meta({ id: "ApprovalDetail" });
export type ApprovalDetail = z.infer<typeof ApprovalDetail>;

/** A user or an agent requests one. `hire_agent` payloads are produced by the hire action, never posted raw. */
export const ApprovalCreate = z
  .object({
    kind: ApprovalKind.exclude(["budget_override", "hire_agent"]).default("generic"),
    title: Title,
    rationale: Rationale.default(""),
    payload: z.record(z.string(), z.unknown()).default({}),
    taskIds: z.array(Id).max(20).default([]),
  })
  .meta({ id: "ApprovalCreate" });
export type ApprovalCreate = z.infer<typeof ApprovalCreate>;
export type ApprovalCreateInput = z.input<typeof ApprovalCreate>;

export const ApprovalDecision = z.object({ decisionNote: Note.default("") }).meta({ id: "ApprovalDecision" });
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const ApprovalResubmit = z.object({ rationale: Rationale.optional(), payload: z.record(z.string(), z.unknown()).optional() }).meta({ id: "ApprovalResubmit" });
export type ApprovalResubmit = z.infer<typeof ApprovalResubmit>;

export const ApprovalCommentCreate = z.object({ body: z.string().trim().min(1).max(20000) }).meta({ id: "ApprovalCommentCreate" });
export type ApprovalCommentCreate = z.infer<typeof ApprovalCommentCreate>;

export const ApprovalLink = z.object({ taskId: Id }).meta({ id: "ApprovalLink" });
export type ApprovalLink = z.infer<typeof ApprovalLink>;

/** `status=pending` means pending or revision_requested (both need the operator); `all` lists everything. */
export const ApprovalListQuery = z.object({ status: z.enum(["pending", "all"]).default("pending") });
export type ApprovalListQuery = z.infer<typeof ApprovalListQuery>;

export const ApprovalList = z.object({ items: z.array(Approval) }).meta({ id: "ApprovalList" });
export type ApprovalList = z.infer<typeof ApprovalList>;
```

`packages/shared/src/api/interactions.ts`:
```ts
import { z } from "zod";
import { TaskPriority } from "../domain/priority";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

export const InteractionKind = z.enum(["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks"]);
export type InteractionKind = z.infer<typeof InteractionKind>;

/** `withdrawn` is the asking agent taking it back. Paperclip also has `cancel` and `skip`; both are dropped under standing rule 2 (Decisions), and nothing replaces them. */
export const InteractionStatus = z.enum(["pending", "answered", "accepted", "rejected", "withdrawn"]);
export type InteractionStatus = z.infer<typeof InteractionStatus>;

/** How the answer reached the agent. `not_applicable` for pending and withdrawn rows. */
export const DeliveryStatus = z.enum(["not_applicable", "pending", "delivered", "failed"]);
export type DeliveryStatus = z.infer<typeof DeliveryStatus>;

const Key = z.string().trim().min(1).max(64);
const Label = z.string().trim().min(1).max(200);
const Prompt = z.string().trim().min(1).max(4000);

export const QuestionOption = z.object({ id: Key, label: Label, description: z.string().max(1000).optional() });
export const Question = z
  .object({
    id: Key,
    prompt: Prompt,
    selectionMode: z.enum(["single", "multi"]).default("single"),
    required: z.boolean().default(true),
    allowOther: z.boolean().default(false),
    options: z.array(QuestionOption).max(20),
  })
  .refine((q) => q.options.length > 0 || q.allowOther, "A question needs options or free text");
export const QuestionsPayload = z.object({ questions: z.array(Question).min(1).max(10) });

export const ConfirmationPayload = z.object({
  prompt: Prompt,
  details: z.string().max(20000).default(""),
  acceptLabel: Label.default("Approve"),
  rejectLabel: Label.default("Decline"),
  rejectRequiresReason: z.boolean().default(false),
});

export const CheckboxPayload = ConfirmationPayload.extend({
  options: z.array(QuestionOption).min(1).max(200),
  defaultSelectedOptionIds: z.array(Key).default([]),
  minSelected: z.number().int().min(0).default(0),
  maxSelected: z.number().int().min(1).optional(),
});

export const VerdictItem = z.object({ id: Key, label: Label, description: z.string().max(4000).optional(), href: z.url().optional() });
export const ItemVerdictsPayload = z.object({
  prompt: Prompt,
  items: z.array(VerdictItem).min(1).max(100),
  verdicts: z.array(z.enum(["approve", "reject", "defer"])).min(1).default(["approve", "reject", "defer"]),
  requireReasonOn: z.array(z.enum(["approve", "reject", "defer"])).default(["reject"]),
});

export const SuggestedTask = z.object({
  clientKey: Key,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).default(""),
  priority: TaskPriority.default(0),
  assignee: Actor.nullable().default(null),
  projectId: Id.nullable().default(null),
  parentClientKey: Key.nullable().default(null),
});
export const SuggestedTasksPayload = z.object({ prompt: Prompt.default("Create these tasks?"), tasks: z.array(SuggestedTask).min(1).max(50) });

/** One create body for every kind; the payload is validated against the kind. */
export const InteractionCreate = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("questions"), title: Label, payload: QuestionsPayload }),
    z.object({ kind: z.literal("confirmation"), title: Label, payload: ConfirmationPayload }),
    z.object({ kind: z.literal("checkbox_confirmation"), title: Label, payload: CheckboxPayload }),
    z.object({ kind: z.literal("item_verdicts"), title: Label, payload: ItemVerdictsPayload }),
    z.object({ kind: z.literal("suggested_tasks"), title: Label, payload: SuggestedTasksPayload }),
  ])
  .meta({ id: "InteractionCreate" });
export type InteractionCreate = z.infer<typeof InteractionCreate>;
export type InteractionCreateInput = z.input<typeof InteractionCreate>;

export const Answer = z.object({ questionId: Key, optionIds: z.array(Key).default([]), otherText: z.string().trim().max(4000).optional() });
export const InteractionRespond = z.object({ answers: z.array(Answer).min(1).max(10) }).meta({ id: "InteractionRespond" });
export type InteractionRespond = z.infer<typeof InteractionRespond>;

export const InteractionAccept = z.object({ selectedOptionIds: z.array(Key).optional(), selectedClientKeys: z.array(Key).optional() }).meta({ id: "InteractionAccept" });
export type InteractionAccept = z.infer<typeof InteractionAccept>;

export const InteractionReject = z.object({ reason: z.string().trim().max(4000).default("") }).meta({ id: "InteractionReject" });
export type InteractionReject = z.infer<typeof InteractionReject>;

export const Verdict = z.object({ id: Key, verdict: z.enum(["approve", "reject", "defer"]), reason: z.string().trim().max(4000).default("") });
export const InteractionVerdicts = z.object({ verdicts: z.array(Verdict).min(1).max(100) }).meta({ id: "InteractionVerdicts" });
export type InteractionVerdicts = z.infer<typeof InteractionVerdicts>;

export const TaskInteraction = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    kind: InteractionKind,
    status: InteractionStatus,
    title: Label,
    payload: z.record(z.string(), z.unknown()),
    result: z.record(z.string(), z.unknown()).nullable(),
    requestedByAgentId: Id.nullable(),
    sourceRunId: Id.nullable(),
    resolvedBy: Actor.nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    delivery: DeliveryStatus,
    deliveredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskInteraction" });
export type TaskInteraction = z.infer<typeof TaskInteraction>;

export const TaskInteractionList = z.object({ items: z.array(TaskInteraction) }).meta({ id: "TaskInteractionList" });
export type TaskInteractionList = z.infer<typeof TaskInteractionList>;
```

`packages/shared/src/api/budgets.ts`:
```ts
import { z } from "zod";
import { Id } from "../domain/slug";

export const BudgetScopeKind = z.enum(["company", "project", "agent"]);
export type BudgetScopeKind = z.infer<typeof BudgetScopeKind>;
export const BudgetWindowKind = z.enum(["day", "week", "month"]);
export type BudgetWindowKind = z.infer<typeof BudgetWindowKind>;
export const UnpricedUsagePolicy = z.enum(["block", "allow"]);
export type UnpricedUsagePolicy = z.infer<typeof UnpricedUsagePolicy>;

const Cents = z.number().int().min(0);

export const BudgetPolicy = z
  .object({
    id: Id,
    companyId: Id,
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    scopeName: z.string(),
    windowKind: BudgetWindowKind,
    amountCents: Cents,
    reservationCents: Cents,
    warnPercent: z.number().int().min(1).max(99),
    hardStopEnabled: z.boolean(),
    unpricedUsagePolicy: UnpricedUsagePolicy,
    isActive: z.boolean(),
    /** Computed for the current window. */
    observedCents: z.number().min(0),
    heldCents: z.number().min(0),
    unpricedEventCount: z.number().int().min(0),
    windowStart: z.iso.datetime(),
    windowEnd: z.iso.datetime(),
    state: z.enum(["ok", "warning", "hard_stop"]),
    pausedForBudget: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "BudgetPolicy" });
export type BudgetPolicy = z.infer<typeof BudgetPolicy>;

/** One policy per scope and window; saving amount 0 deactivates it. */
export const BudgetPolicyUpsert = z
  .object({
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    windowKind: BudgetWindowKind.default("month"),
    amountCents: Cents,
    reservationCents: Cents.default(0),
    warnPercent: z.number().int().min(1).max(99).default(80),
    hardStopEnabled: z.boolean().default(true),
    unpricedUsagePolicy: UnpricedUsagePolicy.default("block"),
  })
  .meta({ id: "BudgetPolicyUpsert" });
export type BudgetPolicyUpsert = z.infer<typeof BudgetPolicyUpsert>;
export type BudgetPolicyUpsertInput = z.input<typeof BudgetPolicyUpsert>;

export const BudgetIncident = z
  .object({
    id: Id,
    companyId: Id,
    policyId: Id,
    scopeKind: BudgetScopeKind,
    scopeId: Id,
    scopeName: z.string(),
    windowKind: BudgetWindowKind,
    windowStart: z.iso.datetime(),
    windowEnd: z.iso.datetime(),
    thresholdKind: z.enum(["warn", "hard"]),
    amountLimitCents: Cents,
    amountObservedCents: z.number().min(0),
    /** The amount the inbox proposes: observed + 25%, rounded up to the next whole dollar, at least a dollar over the limit. */
    suggestedAmountCents: Cents,
    status: z.enum(["open", "resolved", "dismissed"]),
    resolution: z.enum(["keep_paused", "raise_budget_and_resume"]).nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "BudgetIncident" });
export type BudgetIncident = z.infer<typeof BudgetIncident>;

export const BudgetIncidentResolve = z
  .discriminatedUnion("action", [z.object({ action: z.literal("keep_paused") }), z.object({ action: z.literal("raise_budget_and_resume"), amountCents: Cents.min(1) })])
  .meta({ id: "BudgetIncidentResolve" });
export type BudgetIncidentResolve = z.infer<typeof BudgetIncidentResolve>;

export const BudgetOverview = z
  .object({ policies: z.array(BudgetPolicy), incidents: z.array(BudgetIncident), pausedAgentCount: z.number().int(), pausedProjectCount: z.number().int() })
  .meta({ id: "BudgetOverview" });
export type BudgetOverview = z.infer<typeof BudgetOverview>;

export const BudgetScopeQuery = z.object({ scopeKind: BudgetScopeKind.optional(), scopeId: Id.optional() });
export type BudgetScopeQuery = z.infer<typeof BudgetScopeQuery>;
```

`packages/shared/src/api/costs.ts`:
```ts
import { z } from "zod";
import { Id } from "../domain/slug";

export const CostStatus = z.enum(["reported", "estimated", "unpriced"]);
export type CostStatus = z.infer<typeof CostStatus>;

const Tokens = z.number().int().min(0);
const Cents = z.number().min(0);

export const CostEvent = z
  .object({
    id: Id,
    companyId: Id,
    agentId: Id.nullable(),
    taskId: Id.nullable(),
    projectId: Id.nullable(),
    runId: Id.nullable(),
    provider: z.string(),
    model: z.string(),
    inputTokens: Tokens,
    cachedInputTokens: Tokens,
    cacheWriteTokens: Tokens,
    outputTokens: Tokens,
    costCents: Cents,
    status: CostStatus,
    pricingVersion: z.string().nullable(),
    occurredAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "CostEvent" });
export type CostEvent = z.infer<typeof CostEvent>;

/** A manual event (Paperclip `POST /companies/:id/cost-events`); the `run:` idempotency namespace is reserved for runs. */
export const CostEventCreate = z
  .object({
    agentId: Id.nullable().default(null),
    taskId: Id.nullable().default(null),
    provider: z.string().trim().min(1).max(64),
    model: z.string().trim().min(1).max(128),
    inputTokens: Tokens.default(0),
    cachedInputTokens: Tokens.default(0),
    cacheWriteTokens: Tokens.default(0),
    outputTokens: Tokens.default(0),
    costCents: z.number().int().min(0).nullable().default(null),
    idempotencyKey: z.string().trim().min(1).max(200).refine((k) => !k.startsWith("run:"), "run: keys are reserved").optional(),
    occurredAt: z.iso.datetime().optional(),
  })
  .meta({ id: "CostEventCreate" });
export type CostEventCreate = z.infer<typeof CostEventCreate>;
export type CostEventCreateInput = z.input<typeof CostEventCreate>;

/** Inclusive from, exclusive to; both optional, default = the current UTC month to date. */
export const CostRangeQuery = z.object({ from: z.iso.datetime().optional(), to: z.iso.datetime().optional() });
export type CostRangeQuery = z.infer<typeof CostRangeQuery>;

export const CostSummary = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    costCents: Cents,
    eventCount: z.number().int(),
    estimatedEventCount: z.number().int(),
    unpricedEventCount: z.number().int(),
    inputTokens: Tokens,
    cachedInputTokens: Tokens,
    cacheWriteTokens: Tokens,
    outputTokens: Tokens,
    runCount: z.number().int(),
  })
  .meta({ id: "CostSummary" });
export type CostSummary = z.infer<typeof CostSummary>;

export const CostBreakdownRow = z
  .object({ key: z.string().nullable(), label: z.string(), costCents: Cents, eventCount: z.number().int(), unpricedEventCount: z.number().int(), inputTokens: Tokens, cachedInputTokens: Tokens, outputTokens: Tokens, runCount: z.number().int() })
  .meta({ id: "CostBreakdownRow" });
export type CostBreakdownRow = z.infer<typeof CostBreakdownRow>;

export const CostBreakdownBy = z.enum(["agent", "model", "provider", "project", "user"]);
export type CostBreakdownBy = z.infer<typeof CostBreakdownBy>;

export const CostBreakdown = z.object({ by: CostBreakdownBy, from: z.iso.datetime(), to: z.iso.datetime(), rows: z.array(CostBreakdownRow) }).meta({ id: "CostBreakdown" });
export type CostBreakdown = z.infer<typeof CostBreakdown>;

/** The task and its subtasks. */
export const TaskCost = z.object({ taskId: Id, costCents: Cents, runCount: z.number().int(), inputTokens: Tokens, outputTokens: Tokens, unpricedEventCount: z.number().int() }).meta({ id: "TaskCost" });
export type TaskCost = z.infer<typeof TaskCost>;
```

`packages/shared/src/api/trust.ts`:
```ts
import { z } from "zod";
import { CLAIMS, LOW_TRUST_TOOL_CLASSES, TRUST_PRESETS } from "../domain/claims";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

export const TrustPreset = z.enum(TRUST_PRESETS);
export type TrustPreset = z.infer<typeof TrustPreset>;
/** The zod form of the claim namespace; the `Claim` type itself lives in domain/claims.ts. */
export const ClaimSchema = z.enum(CLAIMS);
export const ToolClass = z.enum(LOW_TRUST_TOOL_CLASSES);

/** Where a low-trust agent may act. Required when the preset is low_trust_review; null otherwise. */
export const LowTrustBoundary = z.object({ allowedToolClasses: z.array(ToolClass).default([]), projectIds: z.array(Id).default([]), taskIds: z.array(Id).default([]) }).meta({ id: "LowTrustBoundary" });
export type LowTrustBoundary = z.infer<typeof LowTrustBoundary>;

export const AssignmentPolicy = z.object({ mode: z.enum(["company_default", "protected"]).default("company_default"), blockAssignment: z.boolean().default(false) }).meta({ id: "AssignmentPolicy" });
export type AssignmentPolicy = z.infer<typeof AssignmentPolicy>;

/** The stored column on `agents.permissions`. */
export interface AgentPermissions {
  preset: TrustPreset;
  extraClaims: string[];
  revokedClaims: string[];
  boundary: LowTrustBoundary | null;
  assignment: AssignmentPolicy;
}
export const DEFAULT_AGENT_PERMISSIONS: Readonly<AgentPermissions> = Object.freeze({ preset: "standard", extraClaims: [], revokedClaims: [], boundary: null, assignment: { mode: "company_default", blockAssignment: false } });

/** What the agent page's Trust section shows: the stored choice and the computed result. */
export const AgentTrust = z
  .object({ agentId: Id, preset: TrustPreset, extraClaims: z.array(ClaimSchema), revokedClaims: z.array(ClaimSchema), boundary: LowTrustBoundary.nullable(), assignment: AssignmentPolicy, effectiveClaims: z.array(ClaimSchema) })
  .meta({ id: "AgentTrust" });
export type AgentTrust = z.infer<typeof AgentTrust>;

export const AgentTrustPatch = z
  .object({ preset: TrustPreset.optional(), extraClaims: z.array(ClaimSchema).optional(), revokedClaims: z.array(ClaimSchema).optional(), boundary: LowTrustBoundary.nullable().optional(), assignment: AssignmentPolicy.optional() })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "AgentTrustPatch" });
export type AgentTrustPatch = z.infer<typeof AgentTrustPatch>;

/**
 * Stamped on comments and documents written by a low-trust agent. `keptHidden` remembers a Keep-hidden decision so the
 * inbox asks once. The field is `state`, never `disposition`: standing rule 3 forbids that word, and this component is
 * reachable in `/openapi.json` on `TaskComment` and `Document`, so it is not an internal name.
 */
export const SourceTrust = z
  .object({ state: z.enum(["quarantined", "promoted"]), sourceAgentId: Id, sourceRunId: Id.nullable(), promotedBy: Actor.nullable(), promotedAt: z.iso.datetime().nullable(), keptHidden: z.boolean().optional() })
  .meta({ id: "SourceTrust" });
export type SourceTrust = z.infer<typeof SourceTrust>;

export const PromotionArtifactKind = z.enum(["comment", "document"]);
export const Promotion = z.object({ kind: PromotionArtifactKind, id: Id, title: z.string(), taskId: Id.nullable(), sourceAgentId: Id, since: z.iso.datetime() }).meta({ id: "Promotion" });
export type Promotion = z.infer<typeof Promotion>;
export const PromotionList = z.object({ items: z.array(Promotion) }).meta({ id: "PromotionList" });
```

`packages/shared/src/api/supervisor.ts`:
```ts
import { z } from "zod";
import { Id } from "../domain/slug";
import { BlockedReasonCode, BlockedReasonParams } from "./blockers";

export const SupervisorActionKind = z.enum(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke"]);
export type SupervisorActionKind = z.infer<typeof SupervisorActionKind>;

/** `code` + `params` render through `blocked.<code>` on the web; no sentence is stored. */
export const SupervisorAction = z
  .object({ id: Id, companyId: Id, taskId: Id.nullable(), runId: Id.nullable(), agentId: Id.nullable(), cause: BlockedReasonCode, action: SupervisorActionKind, code: BlockedReasonCode, params: BlockedReasonParams, createdAt: z.iso.datetime() })
  .meta({ id: "SupervisorAction" });
export type SupervisorAction = z.infer<typeof SupervisorAction>;

export const SupervisorActionList = z.object({ items: z.array(SupervisorAction) }).meta({ id: "SupervisorActionList" });
export type SupervisorActionList = z.infer<typeof SupervisorActionList>;
```

- [ ] **Step 6: Edits to existing contracts**

`packages/shared/src/api/errors.ts`: append four codes to `ApiErrorCode`, after `"missing_claim"`:
```ts
  // P3: `ForbiddenError` promotes `details.code` to `error.code` (apps/server/src/errors.ts), so every code a 403 can
  // carry has to be in this enum or the response body fails its own `ApiError` contract.
  "outside_boundary",
  "assignment_blocked",
  "not_requester",
  "not_the_asker",
```
These are the four codes Task 3's `assertInsideBoundary` / `assertCanAssign`, Task 4's `resubmit`, and Task 5's `withdraw` throw. `missing_claim` is already there (P2).

`packages/shared/src/api/blockers.ts`: append to `BLOCKED_REASON_CODES`, after the last entry P1 left there (`hire_pending_approval`):
```ts
  // P3 governance (the operator's), budgets, and the supervisor's own "what it did" codes
  "approval_pending",
  "question_pending",
  "confirmation_pending",
  "budget_hard_stop",
  "budget_would_exceed",
  "budget_unpriced",
  "supervisor_retried",
  "supervisor_retried_failed",
  "supervisor_reconciled",
  "supervisor_released",
  "supervisor_quota_cleared",
```
and extend `NEEDS_YOU_CODES` with `"approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "supervisor_retried_failed"`. The four `supervisor_*` "did it" codes stay in the runtime group: the system handled them. Update the comment on `BlockedReasonParams` to list the new placeholders: `title, scope, window, days`.

`packages/shared/src/api/inbox.ts` (replace the file; P0's `items` / `unread` / `unreadCount` are unchanged, P1's `hires` is removed because a hire is now an approval row):
```ts
import { z } from "zod";
import { Approval } from "./approvals";
import { BlockedReasonParams } from "./blockers";
import { BudgetIncident } from "./budgets";
import { TaskInteraction } from "./interactions";
import { Task, TaskSummary } from "./tasks";
import { Promotion } from "./trust";

/** Why a task is in the inbox (spec §6, P2). `needs_you` wins over everything (a stall only the operator can clear); `waiting` is a stall the runtime will clear itself. */
export const InboxReason = z.enum(["needs_you", "awaiting_review", "assigned_to_you", "waiting"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z
  .object({
    task: Task,
    reason: InboxReason,
    /** Roadmap P0: no read mark for the current user, or activity on the task since it. */
    unread: z.boolean(),
  })
  .meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

/** The one or two verbs a decision row offers. The web maps each to a button and one request. */
export const InboxAction = z.enum(["approve", "decline", "answer", "keep_paused", "raise_budget", "publish", "keep_hidden"]);
export type InboxAction = z.infer<typeof InboxAction>;

/** The `en.json` key under `decisions.sentence.*` the web renders with `params`. */
export const InboxSentenceKey = z.enum(["hire_approval", "generic_approval", "question", "confirmation", "suggested_tasks", "budget_incident", "promotion"]);
export type InboxSentenceKey = z.infer<typeof InboxSentenceKey>;

const decision = { sentence: InboxSentenceKey, params: BlockedReasonParams, since: z.iso.datetime(), actions: z.array(InboxAction).max(2) };

/** P3: everything that needs one answer from the operator, one row each, no read state (it leaves when answered). */
export const InboxDecision = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("approval"), ...decision, approval: Approval, tasks: z.array(TaskSummary) }),
    z.object({ kind: z.literal("question"), ...decision, interaction: TaskInteraction, task: TaskSummary }),
    z.object({ kind: z.literal("budget_incident"), ...decision, incident: BudgetIncident }),
    z.object({ kind: z.literal("promotion"), ...decision, promotion: Promotion, task: TaskSummary.nullable() }),
  ])
  .meta({ id: "InboxDecision" });
export type InboxDecision = z.infer<typeof InboxDecision>;

/** Dismissed tasks are left out until something happens on them. The sidebar badge is `unreadCount + decisions.length`. */
export const Inbox = z.object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative(), decisions: z.array(InboxDecision) }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
```

`packages/shared/src/api/tasks.ts`:
- `TaskPriority` as in Step 3.
- extend `TaskActivityKind` after `"comment_queued"` with `"approval_requested", "approval_decided", "question_asked", "question_answered", "budget_incident", "supervisor_action", "promoted"`.
- `TaskComment` gains `sourceTrust: SourceTrust.nullable()` (`import { SourceTrust } from "./trust"`; `trust.ts` imports nothing from `tasks.ts`).
- `ThreadItem` gains a third member `z.object({ type: z.literal("interaction"), interaction: TaskInteraction })` (`import { TaskInteraction } from "./interactions"`; `interactions.ts` imports `TaskPriority` from `../domain/priority`, so there is no cycle).

`packages/shared/src/api/documents.ts`: `Document` gains `sourceTrust: SourceTrust.nullable()` (and therefore `DocumentDetail`).

`packages/shared/src/api/agents.ts`:
- `Agent` gains `pauseReason: z.enum(["manual", "budget"]).nullable()` after `status`.
- append:
```ts
/** The agent door's hire (`POST /api/v1/agents/me/hires`): a role, an optional name, why, and the task the hire is for. */
export const AgentHireByAgent = z
  .object({ role: AgentRole.default("general"), name: AgentName.optional(), rationale: z.string().trim().max(2000).default(""), taskId: Id.nullable().default(null) })
  .meta({ id: "AgentHireByAgent" });
export type AgentHireByAgent = z.infer<typeof AgentHireByAgent>;
export type AgentHireByAgentInput = z.input<typeof AgentHireByAgent>;

/** The 201 of an agent's hire: the pending agent (no key: the requester never sees another agent's key) and the approval that gates it. */
export const AgentHireRequested = z.object({ agent: Agent, approval: z.lazy(() => Approval) }).meta({ id: "AgentHireRequested" });
export type AgentHireRequested = z.infer<typeof AgentHireRequested>;
```
with `import { Approval } from "./approvals";` (`approvals.ts` imports `TaskSummary` from `tasks.ts`, not `agents.ts`; `z.lazy` keeps the OpenAPI registration order independent).

`packages/shared/src/api/runtime.ts`:
- `WakeReason` gains **one** new label, `"question_answered"`, appended after `"recovery"`:
```ts
  /** Orphan reconciliation on boot. */
  "recovery",
  /** P3: the operator answered a question or a confirmation the agent asked, and the answer is waiting for it. */
  "question_answered",
```
  P2 reserved `approval_approved` but not this one, and `wake_reason` is a Postgres enum, so an insert with an unknown label throws `22P02`. Task 2 Step 2 adds the same label to `packages/db/src/schema.ts`'s `wakeReason`, and Task 2 Step 3's generated migration therefore carries one `ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'question_answered';`. Nothing in that migration file uses the value, so the single-transaction migrator still applies it.
- `RunUsage` gains `cacheWriteTokens: z.number().int().nonnegative().default(0)` after `cachedInputTokens` (the `claude_local` parser fills it from `cache_creation_input_tokens` in Task 6; `codex_local`, the fake, and the HTTP adapter report no cache writes). The default is a default on *parse input* only: `RunUsage` the type is `z.infer`, the output type, where the property is required — so every literal annotated or contextually typed as `RunUsage` writes `cacheWriteTokens: 0` out by hand. There are six of them, all outside `packages/shared`; Task 2 Step 4 lists them, because that is the step whose gate is `pnpm typecheck`.
- `Run` gains `billedCents: z.number().min(0).nullable()` after `costCents`: what the ledger booked (reported or estimated), or null when no event exists yet.

`packages/shared/src/api/projects.ts`: `Project` gains `pauseReason: z.enum(["manual", "budget"]).nullable()`. `packages/shared/src/api/companies.ts`: `Company` gains the same field.

`packages/shared/src/index.ts` append:
```ts
export * from "./api/approvals";
export * from "./api/interactions";
export * from "./api/budgets";
export * from "./api/costs";
export * from "./api/trust";
export * from "./api/supervisor";
export * from "./domain/priority";
export * from "./domain/windows";
export * from "./pricing/rate-card";
export * from "./pricing/price";
```
(`domain/claims` is already exported.)

- [ ] **Step 7: Fix the shared tests the edits touch**

`packages/shared/src/api/blockers.test.ts`: the exact list in "lists every runtime-only stall cause" gains P3's eleven codes at the end (after `hire_pending_approval`, which P1 added); keep `expect(BlockedReasonCode.safeParse("budget").success).toBe(false)`.

`packages/shared/src/api/inbox-overview.test.ts`: every `Inbox.parse` / `safeParse` call gains `decisions: []`; P1's `hires` key and its one assertion are removed.

`packages/shared/src/api/runtime.test.ts`: the `expect(WakeReason.options).toEqual([…])` list in "has the wake reasons the runtime emits and the run lifecycle from the roadmap" gains `"question_answered"` as its seventeenth and last entry.

`packages/shared/src/api/runtime.test.ts`, `agents.test.ts`, `tasks.test.ts`, `documents.test.ts`, `projects.test.ts`, `companies.test.ts`: any literal object parsed against `Run`, `Agent`, `TaskComment`, `Document`, `Project`, or `Company` gains the new nullable field (`billedCents: null`, `pauseReason: null`, `sourceTrust: null`). No file in `packages/shared` holds a `RunUsage` literal, so nothing here answers `cacheWriteTokens`; the six typed literals that it does break are in `apps/server` and `apps/web`, and they are fixed in Task 2 Step 4 (Step 8 below typechecks `packages/shared` alone, so this task cannot see them).

- [ ] **Step 8: Run tests, typecheck**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: **shared baseline + 18** (claims 3, windows 3, rate card 2, priceUsage 3, governance 7); typecheck exits 0. `apps/server`, `apps/web`, and `packages/agent-mcp` typechecks fail until Task 2 (`Inbox`, `Run`, `Agent` changed shape; the catalog's claims no longer exist); Task 2's commit lands with the shims that make `pnpm check` green again.

- [ ] **Step 9: Commit**

```bash
git add packages/shared
git commit -m "feat(shared): governance and money contracts, claim namespace, blocked codes, UTC windows, rate card"
```

---

### Task 2: Schema, migration `0006_governance_money`, and the compile shims

**Files:**
- Modify: `packages/db/src/schema.ts`, `packages/db/src/migrate.test.ts`, `packages/agent-mcp/src/catalog.ts` (claims rename), `packages/agent-mcp/src/catalog.test.ts`, `apps/server/src/services/agent-keys.ts`, `apps/server/src/repos/{agents,runs,tasks,projects,companies,task-comments,documents}.ts` (mappings), `apps/server/src/services/inbox.ts` (shim), `apps/server/src/services/overview.ts`, `apps/server/src/routes/inbox.test.ts` (P1's `hires` tests removed), `apps/server/src/db/blocked.ts` (no change), `apps/web/src/test/fixtures.ts`, `apps/web/src/components/inbox/inbox-page.tsx` (P1's HiresGroup removed), `apps/web/src/components/sidebar-with-inbox.tsx`, `apps/server/src/runtime/prompt.ts` (the new wake reason's wake word), `apps/server/src/adapters/claude-local/parse.ts` and `parse.test.ts`, `apps/server/src/adapters/codex-local/parse.ts` and `parse.test.ts`, `apps/server/src/adapters/fake.ts`, `apps/server/src/adapters/http.ts`, `apps/server/src/runtime/runs.test.ts`, `apps/web/src/messages/en.json` (the new wake reason's Runs-table label)
- Create: `packages/db/migrations/0006_governance_money.sql` (generated)
- Test: `packages/db/src/migrate.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `packages/db/src/migrate.test.ts` inside `describe("migrate")`:
```ts
  it("0006 creates the governance and money tables, the partial unique index, and the pause and permission columns", async () => {
    const tables = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'hindsight_os' and table_name in
      ('approvals','task_approvals','approval_comments','task_interactions','budget_policies','budget_reservations','budget_incidents','cost_events','run_usage_receipts','supervisor_actions')
      order by table_name`;
    expect(tables.map((r) => r.table_name)).toEqual([
      "approval_comments", "approvals", "budget_incidents", "budget_policies", "budget_reservations", "cost_events",
      "run_usage_receipts", "supervisor_actions", "task_approvals", "task_interactions",
    ]);
    const [open] = await t.sql<{ indexdef: string }[]>`select indexdef from pg_indexes where schemaname = 'hindsight_os' and indexname = 'budget_incidents_open_unique'`;
    expect(open?.indexdef).toMatch(/WHERE \(status = 'open'/);
    const cols = await t.sql<{ table_name: string; column_name: string }[]>`select table_name, column_name from information_schema.columns where table_schema = 'hindsight_os' and column_name in ('pause_reason','permissions','source_trust') order by table_name, column_name`;
    expect(cols.map((c) => `${c.table_name}.${c.column_name}`)).toEqual(["agents.pause_reason", "agents.permissions", "companies.pause_reason", "documents.source_trust", "projects.pause_reason", "task_comments.source_trust"]);
    const labels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'hindsight_os' and ty.typname = 'task_activity_kind'`;
    expect(labels.map((l) => l.enumlabel)).toEqual(expect.arrayContaining(["approval_requested", "approval_decided", "question_asked", "question_answered", "budget_incident", "supervisor_action", "promoted"]));
    const wakeLabels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'hindsight_os' and ty.typname = 'wake_reason'`;
    expect(wakeLabels.map((l) => l.enumlabel)).toContain("question_answered");
  });
```
and add the ten table names to `EXPECTED_TABLES` in alphabetical position (`approval_comments`, `approvals` before `company_members`... the full sorted list is what `information_schema` returns: `agent_api_keys, agent_task_sessions, agent_wakeup_requests, agents, approval_comments, approvals, budget_incidents, budget_policies, budget_reservations, companies, company_members, company_onboarding, company_secrets, cost_events, document_revisions, documents, goals, hindsight_links, projects, queued_comments, run_events, run_logs, run_usage_receipts, run_watchdog_decisions, runs, supervisor_actions, task_activity, task_approvals, task_blockers, task_checkouts, task_comments, task_inbox_dismissals, task_interactions, task_read_states, task_relations, tasks, users`; `company_onboarding` and `company_secrets` are P1's).

Run: `pnpm --filter @hindsight-os/db test`
Expected: FAIL: the table list is empty and the index is undefined.

- [ ] **Step 2: Schema**

Append to the enum block of `packages/db/src/schema.ts`:
```ts
// ---- P3 governance and money ----
export const approvalKind = hos.enum("approval_kind", ["hire_agent", "budget_override", "generic"]);
export const approvalStatus = hos.enum("approval_status", ["pending", "revision_requested", "approved", "rejected", "cancelled"]);
export const interactionKind = hos.enum("interaction_kind", ["questions", "confirmation", "checkbox_confirmation", "item_verdicts", "suggested_tasks"]);
export const interactionStatus = hos.enum("interaction_status", ["pending", "answered", "accepted", "rejected", "withdrawn"]);
export const deliveryStatus = hos.enum("delivery_status", ["not_applicable", "pending", "delivered", "failed"]);
export const budgetScopeKind = hos.enum("budget_scope_kind", ["company", "project", "agent"]);
export const budgetWindowKind = hos.enum("budget_window_kind", ["day", "week", "month"]);
export const unpricedUsagePolicy = hos.enum("unpriced_usage_policy", ["block", "allow"]);
export const reservationState = hos.enum("reservation_state", ["held", "settled", "released"]);
export const thresholdKind = hos.enum("threshold_kind", ["warn", "hard"]);
export const incidentStatus = hos.enum("incident_status", ["open", "resolved", "dismissed"]);
export const incidentResolution = hos.enum("incident_resolution", ["keep_paused", "raise_budget_and_resume"]);
export const costStatus = hos.enum("cost_status", ["reported", "estimated", "unpriced"]);
export const pauseReason = hos.enum("pause_reason", ["manual", "budget"]);
export const supervisorActionKind = hos.enum("supervisor_action_kind", ["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke"]);
```
Extend `taskActivityKind` with `"approval_requested", "approval_decided", "question_asked", "question_answered", "budget_incident", "supervisor_action", "promoted"` after `"comment_queued"`, and extend `wakeReason` with `"question_answered"` after `"recovery"` (Task 1 Step 6: the shared `WakeReason` gained the same label, and `wake_reason` is a Postgres enum, so without this every answer-delivery insert throws `22P02`). Extend the `@hindsight-os/shared` type import with `AgentPermissions, BlockedReasonCode, SourceTrust`.

Add columns (every one nullable or defaulted, so the migration needs no DML):
- `agents`: `pauseReason: pauseReason("pause_reason")` after `pausedAt`; `permissions: jsonb("permissions").$type<AgentPermissions>().notNull().default(sql\`'{"preset":"standard","extraClaims":[],"revokedClaims":[],"boundary":null,"assignment":{"mode":"company_default","blockAssignment":false}}'::jsonb\`)` after `harness`.
- `projects` and `companies`: `pauseReason: pauseReason("pause_reason")`.
- `taskComments` and `documents`: `sourceTrust: jsonb("source_trust").$type<SourceTrust>()`.

Add tables after `agentTaskSessions`:
```ts
// ---- P3 governance and money tables ----

export const approvals = hos.table(
  "approvals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: approvalKind("kind").notNull(),
    status: approvalStatus("status").notNull().default("pending"),
    title: text("title").notNull(),
    rationale: text("rationale").notNull().default(""),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    requestedByKind: actorKind("requested_by_kind"),
    requestedById: uuid("requested_by_id"),
    decisionNote: text("decision_note"),
    decidedByKind: actorKind("decided_by_kind"),
    decidedById: uuid("decided_by_id"),
    decidedAt: tz("decided_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("approvals_company_status_idx").on(t.companyId, t.status, t.kind), actorPair("approvals_requested_by_pair", t.requestedByKind, t.requestedById), actorPair("approvals_decided_by_pair", t.decidedByKind, t.decidedById)],
);

export const taskApprovals = hos.table(
  "task_approvals",
  {
    companyId: companyId(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    approvalId: uuid("approval_id").notNull().references(() => approvals.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.approvalId] }), index("task_approvals_approval_idx").on(t.approvalId)],
);

export const approvalComments = hos.table(
  "approval_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    approvalId: uuid("approval_id").notNull().references(() => approvals.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("approval_comments_approval_idx").on(t.approvalId, t.createdAt), actorPair("approval_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskInteractions = hos.table(
  "task_interactions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    kind: interactionKind("kind").notNull(),
    status: interactionStatus("status").notNull().default("pending"),
    title: text("title").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    requestedByAgentId: uuid("requested_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    sourceRunId: uuid("source_run_id"),
    idempotencyKey: text("idempotency_key"),
    resolvedByKind: actorKind("resolved_by_kind"),
    resolvedById: uuid("resolved_by_id"),
    resolvedAt: tz("resolved_at"),
    delivery: deliveryStatus("delivery").notNull().default("not_applicable"),
    deliveryAttempts: integer("delivery_attempts").notNull().default(0),
    deliveredAt: tz("delivered_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("task_interactions_task_idx").on(t.taskId, t.createdAt),
    index("task_interactions_company_status_idx").on(t.companyId, t.status),
    uniqueIndex("task_interactions_idempotency_unique").on(t.companyId, t.taskId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    actorPair("task_interactions_resolved_by_pair", t.resolvedByKind, t.resolvedById),
  ],
);

export const budgetPolicies = hos.table(
  "budget_policies",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    scopeKind: budgetScopeKind("scope_kind").notNull(),
    scopeId: uuid("scope_id").notNull(),
    windowKind: budgetWindowKind("window_kind").notNull().default("month"),
    amountCents: integer("amount_cents").notNull().default(0),
    reservationCents: integer("reservation_cents").notNull().default(0),
    warnPercent: integer("warn_percent").notNull().default(80),
    hardStopEnabled: boolean("hard_stop_enabled").notNull().default(true),
    unpricedUsagePolicy: unpricedUsagePolicy("unpriced_usage_policy").notNull().default("block"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("budget_policies_scope_window_unique").on(t.companyId, t.scopeKind, t.scopeId, t.windowKind),
    check("budget_policies_warn_range", sql`${t.warnPercent} BETWEEN 1 AND 99`),
    check("budget_policies_amounts", sql`${t.amountCents} >= 0 AND ${t.reservationCents} >= 0`),
  ],
);

export const budgetReservations = hos.table(
  "budget_reservations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id").notNull().references(() => budgetPolicies.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    projectId: uuid("project_id"),
    amountCents: integer("amount_cents").notNull().default(0),
    state: reservationState("state").notNull().default("held"),
    createdAt: createdAt(),
    settledAt: tz("settled_at"),
  },
  (t) => [unique("budget_reservations_policy_run_unique").on(t.policyId, t.runId), index("budget_reservations_held_idx").on(t.policyId, t.state)],
);

export const budgetIncidents = hos.table(
  "budget_incidents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id").notNull().references(() => budgetPolicies.id, { onDelete: "cascade" }),
    scopeKind: budgetScopeKind("scope_kind").notNull(),
    scopeId: uuid("scope_id").notNull(),
    windowKind: budgetWindowKind("window_kind").notNull(),
    windowStart: tz("window_start").notNull(),
    windowEnd: tz("window_end").notNull(),
    thresholdKind: thresholdKind("threshold_kind").notNull(),
    amountLimitCents: integer("amount_limit_cents").notNull(),
    amountObservedCents: numeric("amount_observed_cents", { precision: 20, scale: 6 }).notNull(),
    status: incidentStatus("status").notNull().default("open"),
    resolution: incidentResolution("resolution"),
    resolvedAt: tz("resolved_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("budget_incidents_open_unique").on(t.policyId, t.windowStart, t.thresholdKind).where(sql`${t.status} = 'open'`), index("budget_incidents_company_status_idx").on(t.companyId, t.status)],
);

export const costEvents = hos.table(
  "cost_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** No FK: the ledger outlives a pruned run row. */
    runId: uuid("run_id"),
    responsibleUserId: uuid("responsible_user_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costCents: numeric("cost_cents", { precision: 20, scale: 6 }).notNull().default("0"),
    status: costStatus("status").notNull(),
    pricingVersion: text("pricing_version"),
    pricing: jsonb("pricing").$type<Record<string, unknown>>(),
    occurredAt: tz("occurred_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("cost_events_company_key_unique").on(t.companyId, t.idempotencyKey),
    index("cost_events_company_occurred_idx").on(t.companyId, t.occurredAt),
    index("cost_events_agent_occurred_idx").on(t.agentId, t.occurredAt),
    index("cost_events_project_occurred_idx").on(t.projectId, t.occurredAt),
    index("cost_events_task_idx").on(t.taskId),
    index("cost_events_run_idx").on(t.runId),
    check("cost_events_non_negative", sql`${t.costCents} >= 0`),
  ],
);

export const runUsageReceipts = hos.table(
  "run_usage_receipts",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    runId: uuid("run_id").notNull(),
    sequence: integer("sequence").notNull(),
    receipt: jsonb("receipt").$type<Record<string, unknown>>().notNull(),
    complete: boolean("complete").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [unique("run_usage_receipts_run_sequence_unique").on(t.runId, t.sequence), check("run_usage_receipts_sequence_positive", sql`${t.sequence} >= 1`)],
);

export const supervisorActions = hos.table(
  "supervisor_actions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    cause: text("cause").notNull(),
    action: supervisorActionKind("action").notNull(),
    /** The blocked-reason code the task now carries and the params its sentence needs; the web renders them, nothing is stored as prose. */
    code: text("code").notNull(),
    params: jsonb("params").$type<Record<string, string | number>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("supervisor_actions_company_recent_idx").on(t.companyId, t.createdAt), index("supervisor_actions_task_idx").on(t.taskId), index("supervisor_actions_run_idx").on(t.runId)],
);
```
Add `numeric` and `uniqueIndex` to the `drizzle-orm/pg-core` import (`boolean` is already there).

- [ ] **Step 3: Generate the migration**

Run: `pnpm db:generate --name governance_money && ls packages/db/migrations && head -40 packages/db/migrations/0006_governance_money.sql`
Expected: `packages/db/migrations/0006_governance_money.sql` and `meta/0006_snapshot.json` written and `meta/_journal.json` gains `{ "idx": 6, "tag": "0006_governance_money" }` (`--name` sets the tag; nothing is renamed by hand). The SQL contains 15 `CREATE TYPE`, eight `ALTER TYPE … ADD VALUE …` — seven on `"hindsight_os"."task_activity_kind"` and this one:
```sql
ALTER TYPE "hindsight_os"."wake_reason" ADD VALUE 'question_answered';
```
— ten `CREATE TABLE`, the `ALTER TABLE … ADD COLUMN` lines for `agents` (`pause_reason`, `permissions` with its jsonb default), `projects`, `companies`, `task_comments`, `documents`, the FKs, the indexes, and the two partial unique indexes (`WHERE idempotency_key IS NOT NULL`, `WHERE status = 'open'`). No statement in the file reads a value added by an `ALTER TYPE` in the file — no DML, and no column default naming `question_answered` — so the one-transaction migrator applies it. If the generator wrote `0004_…` instead, P1's migration has not landed on this branch: stop and rebase.

Run: `pnpm --filter @hindsight-os/db test`
Expected: **db baseline + 1**.

- [ ] **Step 4: Compile shims so `pnpm check` is green again**

The shared changes broke four packages; this step makes them compile with no new behaviour, and Tasks 3–12 replace each shim.

`apps/server/src/services/agent-keys.ts`: `DEFAULT_AGENT_CLAIMS` becomes `["*"] as const` (the key caps nothing; the agent's preset decides). Drop the `CLAIMS` import.

`packages/agent-mcp/src/catalog.ts`: rename every `claims:` to the new namespace, one tool at a time: `me`, `list_agents`, `get_agent` → `["discovery:agents:read"]`; `list_projects`, `get_project` → `["discovery:projects:read"]`; `list_goals`, `get_goal` → `["discovery:goals:read"]`; `inbox`, `list_tasks`, `get_task`, `get_task_context`, `list_comments` → `["discovery:tasks:read"]`; `create_task` → `["delegation:tasks:create"]`; `reassign_task` → `["delegation:tasks:assign"]`; `set_dependencies` → `["dependencies:write"]`; `api_request` → `["api:call"]`; `hire_agent` → `["delegation:agents:create"]`; `update_task`, `checkout_task`, `release_task`, `add_comment`, `report_progress`, `upsert_document`, `list_documents`, `get_document`, `list_document_revisions`, `suggest_tasks`, `request_review`, `block_task`, `schedule_wake`, `ask_user_questions` → `[]` (always on, as Paperclip's `report_progress`, `write_document`, `schedule_wake`, `request_human_input` are). `packages/agent-mcp/src/catalog.test.ts`: the loop no longer requires `t.claims.length > 0`; it keeps "every declared claim is in CLAIMS" and "unique names" and "side-effect class".

`apps/server/src/routes/agent-me.ts`: the P2 `requireClaim(p, "tasks:create")` → `"delegation:tasks:create"`, `"tasks:assign"` → `"delegation:tasks:assign"`, `"dependencies:write"` unchanged; delete the `requireClaim` lines for `documents:write`, `tasks:write`, and `wakes:schedule` (Task 3 replaces the remaining three with `trust.requireClaims`).

Repository mappings (each a one-line addition to the `to*` function; the service code that writes the columns comes in later tasks): `repos/agents.ts` `toAgent` adds `pauseReason: row.pauseReason`; `repos/runs.ts` `toRun` adds `billedCents: null` (Task 6 fills it); `repos/task-comments.ts` `toTaskComment` adds `sourceTrust: row.sourceTrust ?? null`; `repos/documents.ts` `toDocument` adds `sourceTrust: row.sourceTrust ?? null`; `repos/projects.ts` `toProject` and `repos/companies.ts` `toCompany` add `pauseReason: row.pauseReason`.

`apps/server/src/services/inbox.ts`: `listForCompany` returns `{ items, unreadCount, decisions: [] }`; P1's `hires` query is deleted. `apps/server/src/services/overview.ts`: `awaitingYou: inboxResult.items.length + inboxResult.decisions.length`. `apps/server/src/routes/inbox.test.ts`: P1's two `hires` tests are deleted (the behaviour returns as approvals in Task 4; the P1 catalog test that posts `hire_agent` to `/companies/{id}/agents` is deleted in Task 4 when the tool is repointed).

`apps/web/src/test/fixtures.ts`: `inbox()` returns `decisions: []` (drop `hires`); `agent()` gains `pauseReason: null`; `run()` gains `billedCents: null`; `comment()` and `documentRow()` gain `sourceTrust: null`; `project()` and `company()` gain `pauseReason: null`. `apps/web/src/components/inbox/inbox-page.tsx`: P1's `HiresGroup` and its two tests are deleted; `apps/web/src/components/sidebar-with-inbox.tsx`: badge is `inbox.data ? inbox.data.unreadCount + inbox.data.decisions.length : undefined`.

`apps/server/src/runtime/prompt.ts`: `WAKE_WORDS` is a `Record<WakeReason, string>` with no index signature, so Task 1 Step 6's seventeenth label makes the whole map a TS2741 ("Property 'question_answered' is missing") until it has an entry. Add it last, after `recovery`. This map is what the agent reads under "Why you were woken", so the entry is one sentence in the voice of the sixteen above it, and it covers every interaction kind the operator can answer (questions, a confirmation, verdicts, suggested tasks), not questions alone:
```ts
  question_answered: "The operator answered what you asked.",
```

Every `RunUsage` literal that is **annotated or contextually typed** rather than fed through `RunUsage.parse` now has to write `cacheWriteTokens` out: `.default(0)` makes the property optional on the schema's *input* and **required** on `z.infer`'s *output*, and `RunUsage` the type is the output type. Six such literals on `main`, each a one-line addition of `cacheWriteTokens: 0` after `cachedInputTokens`:
- `apps/server/src/adapters/codex-local/parse.ts`, in `usageFrom` (declared `RunUsage | null`) — codex reports no cache writes.
- `apps/server/src/adapters/claude-local/parse.ts`, the `state.usage = { … }` assignment (`ClaudeParseResult.usage: RunUsage | null`) — a literal `0` here is a shim; Task 6 Step 3 splits the fold and fills it for real.
- `apps/server/src/adapters/fake.ts` and `apps/server/src/adapters/http.ts`, both contextually typed by `AdapterExecutionResult.usage` (`adapters/contract.ts`). The HTTP `Reply` schema keeps exactly the token fields it accepts today, so the adapter writes `0` and does not start reading a fourth field off the wire.
- `apps/server/src/runtime/runs.test.ts`, the `runs.finish(…)` call (`FinishInput.usage`, `runtime/runs.ts`).
- `apps/web/src/test/fixtures.ts`, `run()` (returns `Run`).

Two assertions sit on exact equality behind those literals and move with them: the `expect(r.usage).toEqual({ … })` in `apps/server/src/adapters/codex-local/parse.test.ts` and the one in `apps/server/src/adapters/claude-local/parse.test.ts`. Both gain `cacheWriteTokens: 0` (Task 6 Step 3 changes the claude one once more, when the fold is actually split). `adapters/http.test.ts` and `adapters/codex-local/execute.test.ts` match their usage with `toMatchObject` and need nothing. No test is added or removed by any of this, so the counts below are unchanged.

`apps/web/src/messages/en.json`: `runs.trigger` is a parallel map of the same sixteen wake reasons, read as ``t(`trigger.${run.invocationSource}`)`` by `apps/web/src/components/runs/run-list.tsx`. next-intl is untyped here, so a missing label is not a compile error — it is a bare key in the Runs table's Trigger column for every run the answer delivery wakes, from Task 5 on. Add the seventeenth after `"recovery"`, in the voice of the short labels around it:
```json
      "question_answered": "Answered"
```

Run: `pnpm typecheck && pnpm lint && pnpm test`
Expected: every package typechecks; **server baseline − 2** (P1's two inbox `hires` tests), **web baseline − 2** (P1's HiresGroup tests), **shared baseline + 18**, **db baseline + 1**, **agent-mcp baseline + 0** (the claims rename and the dropped `t.claims.length > 0` assertion change no count). From here on "baseline" for server and web means these adjusted numbers.

- [ ] **Step 5: Commit**

```bash
git add packages/db packages/agent-mcp apps/server apps/web
git commit -m "feat(db): approvals, interactions, budgets, costs, trust, and supervisor tables; claim namespace in the catalog"
```

---
### Task 3: Trust, claims enforced at the route, the low-trust boundary, and the test fixtures

**Files:**
- Create: `apps/server/src/services/trust.ts`, `apps/server/src/services/sentences.ts`, `apps/server/src/routes/trust.ts`
- Modify: `apps/server/src/app.ts` (the trust service and route), `apps/server/src/repos/agents.ts` (`permissions` read and write), `apps/server/src/routes/agent-me.ts` (the three remaining claim checks become `trust.requireClaims`), `apps/server/src/routes/tasks.ts` (assignment authorization on create and patch, quarantine on the comment write), `apps/server/src/routes/documents.ts` (quarantine on the agent's write, redaction on the agent's read), `apps/server/src/services/agent-api.ts` (`upsertDocument` and the comment path stamp `sourceTrust`), `apps/server/src/test/fixtures.ts`, `packages/agent-mcp/src/catalog.test.ts`
- Test: `apps/server/src/services/trust.test.ts`, `apps/server/src/routes/trust.test.ts`, `apps/server/src/routes/agent-claims.test.ts`

> The catalog's `claims:` were already renamed to the inventory namespace in Task 2 Step 4 (the shim commit, so `pnpm check` stays green between tasks). This task adds the one enforcement point the namespace exists for; the catalog keeps declaring claims for documentation only.

- [ ] **Step 1: Write the failing tests**

`apps/server/src/services/trust.test.ts`:
```ts
import { DEFAULT_AGENT_PERMISSIONS } from "@hindsight-os/shared";
import { createTrustService } from "./trust";
import { createTestContext, silentLog, type TestContext } from "../test/harness";
import { createCompany, hireAgent } from "../test/fixtures";

let ctx: TestContext;
let trust: ReturnType<typeof createTrustService>;
beforeAll(async () => {
  ctx = await createTestContext();
  trust = createTrustService({ db: ctx.db, log: silentLog });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const agentPrincipal = (companyId: string, agentId: string, claims: string[]) => ({ kind: "agent" as const, agentId, companyId, keyId: "k", claims, runId: null, taskId: null });

describe("trust", () => {
  it("stores the standard preset at hire and computes effective claims", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const view = await trust.get(company.id, agent.id);
    expect(view.preset).toBe("standard");
    expect(view.effectiveClaims).toContain("delegation:tasks:create");
    expect(view.effectiveClaims).not.toContain("governance:approvals:decide");
    expect(view.boundary).toBeNull();
    expect(view.assignment).toEqual(DEFAULT_AGENT_PERMISSIONS.assignment);
  });

  it("caps the agent's claims by the key's and answers a missing claim with 403 missing_claim", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    // The hire's key carries ["*"], so the preset decides.
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["*"]), ["delegation:tasks:create"])).resolves.toBeUndefined();
    // A narrowed key caps it even though the preset grants the claim.
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["discovery:tasks:read"]), ["delegation:tasks:create"])).rejects.toMatchObject({
      status: 403,
      code: "missing_claim",
      message: "Writer is not allowed to create tasks.",
    });
    // Low trust grants nothing, so the key's ["*"] caps nothing and the claim is still missing.
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [] } });
    await expect(trust.requireClaims(agentPrincipal(company.id, agent.id, ["*"]), ["delegation:tasks:create"])).rejects.toMatchObject({ status: 403, code: "missing_claim" });
  });

  it("keeps a low-trust agent inside its boundary", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    const project = (await createProject(ctx, company.id, { name: "Site" })) as { id: string };
    const inside = (await createTask(ctx, company.id, { title: "Inside", projectId: project.id })) as { id: string };
    const outside = (await createTask(ctx, company.id, { title: "Outside" })) as { id: string };
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [project.id], taskIds: [] } });
    const p = agentPrincipal(company.id, agent.id, ["*"]);
    await expect(trust.assertInsideBoundary(p, { taskId: inside.id })).resolves.toBeUndefined();
    await expect(trust.assertInsideBoundary(p, { taskId: outside.id })).rejects.toMatchObject({ status: 403, code: "outside_boundary", message: "Intern is only allowed to work on the tasks you listed for it." });
    // A standard agent has no boundary, so nothing is refused.
    await trust.patch(company.id, agent.id, { preset: "standard", boundary: null });
    await expect(trust.assertInsideBoundary(p, { taskId: outside.id })).resolves.toBeUndefined();
  });

  it("quarantines a low-trust agent's output, hides it from agents, and promotes it once", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    await trust.patch(company.id, agent.id, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    const stamp = await trust.sourceTrustFor(ctx.db, company.id, agent.id, null);
    expect(stamp).toMatchObject({ state: "quarantined", sourceAgentId: agent.id, sourceRunId: null });
    // An agent reading it sees one fixed sentence instead of the body; the operator sees the body.
    expect(trust.redactForAgent({ body: "secret", sourceTrust: stamp }, { kind: "agent", agentId: "other", companyId: company.id, keyId: "k", claims: ["*"], runId: null, taskId: null }).body).toBe(
      "This was written by an agent under review and is hidden until the operator publishes it.",
    );
    expect(trust.redactForAgent({ body: "secret", sourceTrust: stamp }, { kind: "user", user: ctx.operator }).body).toBe("secret");
    // A standard agent's output is never stamped.
    await trust.patch(company.id, agent.id, { preset: "standard", boundary: null });
    expect(await trust.sourceTrustFor(ctx.db, company.id, agent.id, null)).toBeNull();
  });

  it("refuses assignment to a protected agent that blocks it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const guard = (await hireAgent(ctx, company.id, { role: "security", name: "Guard" })) as { id: string };
    await trust.patch(company.id, guard.id, { assignment: { mode: "protected", blockAssignment: true } });
    await expect(trust.assertCanAssign(ctx.db, company.id, { kind: "agent", id: guard.id })).rejects.toMatchObject({
      status: 403,
      code: "assignment_blocked",
      message: "Guard does not take work assigned from outside.",
    });
    await trust.patch(company.id, guard.id, { assignment: { mode: "company_default", blockAssignment: false } });
    await expect(trust.assertCanAssign(ctx.db, company.id, { kind: "agent", id: guard.id })).resolves.toBeUndefined();
  });
});
```
(add `createProject, createTask` to the fixtures import.)

`apps/server/src/routes/trust.test.ts`:
```ts
import { createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("trust routes", () => {
  it("reads and patches an agent's trust and refuses a boundaryless low-trust patch", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
    const read = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ agentId: agent.id, preset: "standard", boundary: null });

    const bad = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details.fields[0].path).toBe("boundary");

    const ok = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [] } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ preset: "low_trust_review", effectiveClaims: [], boundary: { allowedToolClasses: ["git.read"] } });

    const extras = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["discovery:tasks:read"] });
    expect((await extras.json()).effectiveClaims).toEqual(["discovery:tasks:read"]);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {})).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${"019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50"}/trust`)).status).toBe(404);
  });

  it("lists the quarantined artifacts awaiting one decision and publishes one", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    const task = (await createTask(ctx, company.id, { title: "Review me", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const comment = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token));
    expect(comment.status).toBe(201);
    expect((await comment.json()).sourceTrust).toMatchObject({ state: "quarantined" });

    const list = await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`);
    expect(list.status).toBe(200);
    const items = (await list.json()).items as { kind: string; id: string }[];
    expect(items).toHaveLength(1);
    expect(items[0]!.kind).toBe("comment");

    const decide = await ctx.request("POST", `/api/v1/companies/${company.id}/promotions/${items[0]!.id}/decide`, { kind: "comment", action: "publish" });
    expect(decide.status).toBe(204);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`)).json()).items as unknown[])).toHaveLength(0);
    const thread = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/thread`)).json();
    const promoted = (thread.items as { type: string; comment?: { sourceTrust: { state: string } } }[]).find((i) => i.type === "comment");
    expect(promoted!.comment!.sourceTrust.state).toBe("promoted");
  });

  it("keeps a decision of keep hidden, so the inbox asks once", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    const task = (await createTask(ctx, company.id, { title: "Review me", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/promotions/${comment.id}/decide`, { kind: "comment", action: "keep_hidden" })).status).toBe(204);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/promotions`)).json()).items as unknown[])).toHaveLength(0);
  });
});
```
(import `asAgent, createTask` from the fixtures too.)

`apps/server/src/routes/agent-claims.test.ts`:
```ts
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("claims at the route", () => {
  it("answers a missing claim with 403 missing_claim and one sentence, and lets the claim through", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Parent", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);

    const ok = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child" }, boundAgent(agent.apiKey.token, run.id));
    expect(ok.status).toBe(201);

    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { revokedClaims: ["delegation:tasks:create"] });
    const refused = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child 2" }, boundAgent(agent.apiKey.token, run.id));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "missing_claim", message: "Writer is not allowed to create tasks.", details: { claim: "delegation:tasks:create" } } });
  });

  it("keeps the run binding on the in-run routes and the key-only door on the governance routes", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    // No run header: the in-run action is 401, as P2 wrote it.
    expect((await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child" }, asAgent(agent.apiKey.token))).status).toBe(401);
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- trust agent-claims`
Expected: FAIL with `Cannot find module './trust'` and `asAgent is not a function`.

- [ ] **Step 2: The six sentences the API body itself carries**

`apps/server/src/services/sentences.ts` (the only product copy the server owns: an error body has no `{code, params}` renderer on the other side, so these six are written once, here, and nowhere else):
```ts
/**
 * The five 403 messages and the one 400 message the API answers with. Everything else the operator reads is
 * an `en.json` key rendered from a code and params by the web (standing rule: the server never composes copy).
 */
export const sentences = {
  /** A missing claim. `verb` comes from VERBS below, so one claim always reads the same way. */
  notAllowed: (agent: string, verb: string) => `${agent} is not allowed to ${verb}.`,
  outsideBoundary: (agent: string) => `${agent} is only allowed to work on the tasks you listed for it.`,
  assignmentBlocked: (agent: string) => `${agent} does not take work assigned from outside.`,
  notRequester: () => "Only whoever asked for this can send it back for a decision.",
  notTheAsker: (agent: string) => `Only ${agent} can take its own question back.`,
  /** The one 400: a reviewed agent with no boundary would be a free agent, so the patch is refused rather than guessed at. */
  boundaryRequired: () => "An agent under review needs a boundary: the projects or tasks it may work on.",
};

/** One verb per claim, used by `notAllowed`. A claim with no verb reads as its own name, which is a bug worth seeing. */
export const CLAIM_VERBS: Readonly<Record<string, string>> = Object.freeze({
  "api:call": "call the API",
  "api:discover": "browse the API",
  "cases:read": "read cases",
  "cases:write": "change cases",
  "company:admin": "administer the company",
  "delegation:agents:create": "hire agents",
  "delegation:tasks:assign": "hand tasks to other agents",
  "delegation:tasks:create": "create tasks",
  "dependencies:write": "change what blocks a task",
  "discovery:agents:read": "see the other agents",
  "discovery:goals:read": "see the goals",
  "discovery:projects:read": "see the projects",
  "discovery:tasks:read": "see the tasks",
  "governance:approvals:comment": "comment on an approval",
  "governance:approvals:decide": "decide approvals",
  "governance:approvals:read": "see approvals",
  "governance:approvals:request": "ask for approval",
  "portability:export": "export the company",
  "routines:read": "see the routines",
  "routines:write": "change the routines",
  "secrets:metadata:read": "see which secrets exist",
  "secrets:values:read": "read secret values",
  "workspace:control": "control the workspace",
  "workspace:read": "read the workspace",
});
```
There is no money formatter here: every amount the operator reads is formatted by the web, and no server message names one.

- [ ] **Step 3: The trust service**

`apps/server/src/repos/agents.ts`: `AgentChanges` gains `permissions?: AgentPermissions` (the column exists since Task 2) and a reader:
```ts
export async function setAgentPermissions(db: Executor, companyId: string, agentId: string, permissions: AgentPermissions): Promise<void> {
  await db.update(agents).set({ permissions, updatedAt: new Date() }).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
}
```
with `import type { AgentPermissions } from "@hindsight-os/shared";`.

`apps/server/src/services/trust.ts`:
```ts
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { documents, taskComments, tasks, type Database, type Executor } from "@hindsight-os/db";
import {
  capClaims,
  DEFAULT_AGENT_PERMISSIONS,
  effectiveClaims,
  type Actor,
  type AgentPermissions,
  type AgentTrust,
  type AgentTrustPatch,
  type Claim,
  type Promotion,
  type SourceTrust,
} from "@hindsight-os/shared";
import type { Principal } from "../auth/current-actor";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent, setAgentPermissions } from "../repos/agents";
import { CLAIM_VERBS, sentences } from "./sentences";

/** What an agent sees instead of a quarantined body. One sentence, fixed, never composed from data. */
export const QUARANTINED_BODY = "This was written by an agent under review and is hidden until the operator publishes it.";

export interface TrustServiceDeps {
  db: Database;
  log: Logger;
}

const stored = (permissions: AgentPermissions | null): AgentPermissions => permissions ?? { ...DEFAULT_AGENT_PERMISSIONS, extraClaims: [], revokedClaims: [] };

export function createTrustService(deps: TrustServiceDeps) {
  const { db } = deps;

  async function load(executor: Executor, companyId: string, agentId: string) {
    const agent = await findAgent(executor, companyId, agentId);
    if (!agent) throw new NotFoundError("Agent not found", { companyId, agentId });
    return agent;
  }

  const view = (agentId: string, permissions: AgentPermissions): AgentTrust => ({
    agentId,
    preset: permissions.preset,
    extraClaims: permissions.extraClaims.filter((c): c is Claim => CLAIM_VERBS[c] !== undefined),
    revokedClaims: permissions.revokedClaims.filter((c): c is Claim => CLAIM_VERBS[c] !== undefined),
    boundary: permissions.boundary,
    assignment: permissions.assignment,
    effectiveClaims: effectiveClaims(permissions),
  });

  return {
    async get(companyId: string, agentId: string): Promise<AgentTrust> {
      const agent = await load(db, companyId, agentId);
      return view(agent.id, stored(agent.permissions));
    },

    /** Low trust without a boundary would be a free agent; the patch is refused rather than guessed at. */
    async patch(companyId: string, agentId: string, patch: AgentTrustPatch): Promise<AgentTrust> {
      const agent = await load(db, companyId, agentId);
      const current = stored(agent.permissions);
      const next: AgentPermissions = {
        preset: patch.preset ?? current.preset,
        extraClaims: patch.extraClaims ? [...patch.extraClaims] : current.extraClaims,
        revokedClaims: patch.revokedClaims ? [...patch.revokedClaims] : current.revokedClaims,
        boundary: patch.boundary !== undefined ? patch.boundary : current.boundary,
        assignment: patch.assignment ?? current.assignment,
      };
      if (next.preset === "low_trust_review" && !next.boundary) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "boundary", message: sentences.boundaryRequired() }] });
      }
      if (next.preset === "standard") next.boundary = null;
      await setAgentPermissions(db, companyId, agentId, next);
      return view(agentId, next);
    },

    /** The single enforcement point: the preset's claims capped by the key's (`["*"]` at hire caps nothing). */
    async requireClaims(p: Extract<Principal, { kind: "agent" }>, required: readonly Claim[]): Promise<void> {
      if (required.length === 0) return;
      const agent = await load(db, p.companyId, p.agentId);
      const granted = new Set(capClaims(effectiveClaims(stored(agent.permissions)), p.claims));
      const missing = required.find((claim) => !granted.has(claim));
      if (missing) throw new ForbiddenError(sentences.notAllowed(agent.name, CLAIM_VERBS[missing] ?? missing), { code: "missing_claim", claim: missing });
    },

    /** Low trust only: the task must be in the boundary's `taskIds`, or in one of its `projectIds`. */
    async assertInsideBoundary(p: Extract<Principal, { kind: "agent" }>, where: { taskId?: string | null | undefined; projectId?: string | null | undefined }): Promise<void> {
      const agent = await load(db, p.companyId, p.agentId);
      const boundary = stored(agent.permissions).boundary;
      if (!boundary) return;
      let projectId = where.projectId ?? null;
      if (where.taskId) {
        if (boundary.taskIds.includes(where.taskId)) return;
        const [row] = await db.select({ projectId: tasks.projectId }).from(tasks).where(and(eq(tasks.companyId, p.companyId), eq(tasks.id, where.taskId))).limit(1);
        projectId = row?.projectId ?? null;
      }
      if (projectId && boundary.projectIds.includes(projectId)) return;
      throw new ForbiddenError(sentences.outsideBoundary(agent.name), { code: "outside_boundary", ...(where.taskId ? { taskId: where.taskId } : {}) });
    },

    /** The stamp a low-trust agent's comment or document carries, or null for a standard agent. */
    async sourceTrustFor(executor: Executor, companyId: string, agentId: string, runId: string | null): Promise<SourceTrust | null> {
      const agent = await findAgent(executor, companyId, agentId);
      if (!agent || stored(agent.permissions).preset !== "low_trust_review") return null;
      return { state: "quarantined", sourceAgentId: agentId, sourceRunId: runId, promotedBy: null, promotedAt: null };
    },

    /** Agent-facing reads of a quarantined body get the one fixed sentence; the operator's reads are untouched. */
    redactForAgent<T extends { body: string; sourceTrust: SourceTrust | null }>(value: T, p: Principal): T {
      if (p.kind !== "agent" || !value.sourceTrust || value.sourceTrust.state !== "quarantined") return value;
      if (value.sourceTrust.sourceAgentId === p.agentId) return value; // an agent always reads back its own words
      return { ...value, body: QUARANTINED_BODY };
    },

    /** Paperclip's ProtectedAgentAuthorizationPolicy.blockAssignment: a protected agent takes no outside work. */
    async assertCanAssign(executor: Executor, companyId: string, assignee: Actor | null): Promise<void> {
      if (!assignee || assignee.kind !== "agent") return;
      const agent = await findAgent(executor, companyId, assignee.id);
      if (!agent) return; // the actor validator answers an unknown agent with its own 404
      const policy = stored(agent.permissions).assignment;
      if (policy.blockAssignment) throw new ForbiddenError(sentences.assignmentBlocked(agent.name), { code: "assignment_blocked", agentId: agent.id });
    },

    /** The one question per quarantined artifact: Publish, or Keep hidden. Oldest first, so the inbox can order by age. */
    async promotions(companyId: string): Promise<Promotion[]> {
      const commentRows = await db
        .select({ id: taskComments.id, taskId: taskComments.taskId, body: taskComments.body, sourceTrust: taskComments.sourceTrust, createdAt: taskComments.createdAt })
        .from(taskComments)
        .where(and(eq(taskComments.companyId, companyId), isNotNull(taskComments.sourceTrust), sql`${taskComments.sourceTrust} ->> 'state' = 'quarantined'`, sql`${taskComments.sourceTrust} -> 'keptHidden' is null`));
      const documentRows = await db
        .select({ id: documents.id, ownerKind: documents.ownerKind, ownerId: documents.ownerId, title: documents.title, sourceTrust: documents.sourceTrust, createdAt: documents.createdAt })
        .from(documents)
        .where(and(eq(documents.companyId, companyId), isNotNull(documents.sourceTrust), sql`${documents.sourceTrust} ->> 'state' = 'quarantined'`, sql`${documents.sourceTrust} -> 'keptHidden' is null`));
      const items: Promotion[] = [
        ...commentRows.map((row) => ({ kind: "comment" as const, id: row.id, title: row.body.slice(0, 80), taskId: row.taskId, sourceAgentId: row.sourceTrust!.sourceAgentId, since: row.createdAt.toISOString() })),
        ...documentRows.map((row) => ({ kind: "document" as const, id: row.id, title: row.title, taskId: row.ownerKind === "task" ? row.ownerId : null, sourceAgentId: row.sourceTrust!.sourceAgentId, since: row.createdAt.toISOString() })),
      ];
      return items.sort((a, b) => Date.parse(a.since) - Date.parse(b.since) || (a.id < b.id ? -1 : 1));
    },

    /** Publish promotes it for everyone; Keep hidden records the decision so the question is asked once. */
    async decide(companyId: string, kind: "comment" | "document", id: string, action: "publish" | "keep_hidden", actor: Actor): Promise<void> {
      const table = kind === "comment" ? taskComments : documents;
      const [row] = await db.select({ id: table.id, sourceTrust: table.sourceTrust }).from(table).where(and(eq(table.companyId, companyId), eq(table.id, id))).limit(1);
      if (!row || !row.sourceTrust) throw new NotFoundError("No quarantined artifact with that id", { kind, id });
      const next: SourceTrust =
        action === "publish"
          ? { ...row.sourceTrust, state: "promoted", promotedBy: actor, promotedAt: new Date().toISOString() }
          : { ...row.sourceTrust, keptHidden: true };
      await db.update(table).set({ sourceTrust: next }).where(and(eq(table.companyId, companyId), eq(table.id, id)));
      deps.log.info("quarantined artifact decided", { companyId, kind, id, action });
    },
  };
}

export type TrustService = ReturnType<typeof createTrustService>;
```

- [ ] **Step 4: The route and the wiring**

`apps/server/src/routes/trust.ts`:
```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentTrust, AgentTrustPatch, PromotionArtifactKind, PromotionList } from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TrustService } from "../services/trust";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Trust"];
const trustJson = (description: string) => ({ description, content: { "application/json": { schema: AgentTrust } } });

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/trust",
  tags,
  summary: "The agent's trust: its preset, its boundary, who may assign to it, and the claims that result",
  request: { params: CompanyScopedIdParam },
  responses: { 200: trustJson("Trust"), 404: errorResponse("Agent not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/agents/{id}/trust",
  tags,
  summary: "Change the preset, the extra or revoked claims, the boundary, or who may assign to the agent",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentTrustPatch } } } },
  responses: { 200: trustJson("Trust"), 400: errorResponse("Validation failed; a reviewed agent needs a boundary"), 404: errorResponse("Agent not found") },
});

const promotionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/promotions",
  tags,
  summary: "Comments and documents written under review that are waiting for Publish or Keep hidden, oldest first",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Promotions", content: { "application/json": { schema: PromotionList } } }, 404: errorResponse("Company not found") },
});

const DecideBody = z.object({ kind: PromotionArtifactKind, action: z.enum(["publish", "keep_hidden"]) });
const decideRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/promotions/{id}/decide",
  tags,
  summary: "Publish a quarantined comment or document, or keep it hidden; the question is asked once",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DecideBody } } } },
  responses: { 204: { description: "Decided" }, 400: errorResponse("Validation failed"), 401: errorResponse("Operator only"), 404: errorResponse("Not found") },
});

export function trustRoutes(deps: { trust: TrustService; principal: PrincipalResolver; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.trust.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.trust.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(promotionsRoute, async (c) => c.json({ items: await deps.trust.promotions(c.req.valid("param").companyId) }, 200));
  app.openapi(decideRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    const body = c.req.valid("json");
    await deps.trust.decide(companyId, body.kind, id, body.action, await deps.currentActor(c));
    return c.body(null, 204);
  });
  return app;
}
```

`apps/server/src/app.ts`: `const trust = createTrustService({ db: deps.db, log: deps.log });` right after `blockers`, add `trust` to the returned services and to the destructuring in `createApp`, pass it into `createTaskService`, `createDocumentService`, `createAgentApiService`, and `agentMeRoutes`, and register `app.route("/", trustRoutes({ trust, principal, currentActor }));` after the agent routes.

- [ ] **Step 5: Apply the checks at the three routes**

`apps/server/src/routes/agent-me.ts`: replace the three surviving `requireClaim` calls with the service, and add the boundary check to every route that names a task:
```ts
  app.openapi(createTaskRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["delegation:tasks:create"]);
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.agentApi.createTask(p, c.req.valid("json")), 201);
  });
  app.openapi(dependenciesRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["dependencies:write"]);
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.agentApi.setDependencies(p, c.req.valid("param").id, c.req.valid("json").blockedByTaskIds), 200);
  });
  app.openapi(reassignRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["delegation:tasks:assign"]);
    const body = c.req.valid("json");
    await deps.trust.assertCanAssign(deps.db, p.companyId, { kind: "agent", id: body.assigneeAgentId });
    return c.json(await deps.agentApi.reassign(p, c.req.valid("param").id, body.assigneeAgentId, body.reason), 200);
  });
```
and `await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id })` at the top of `checkout`, `release`, `requestReview`, `block`, and `schedule-wake` (the remaining five task-scoped routes). `AgentMeRouteDeps` gains `trust: TrustService` and `db: Database`.

`apps/server/src/routes/tasks.ts`: the two writes that take an assignee and the comment write:
```ts
  app.openapi(createTaskRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const body = c.req.valid("json");
    await deps.trust.assertCanAssign(deps.db, companyId, body.assignee ?? null);
    return c.json(await deps.tasks.create(companyId, body, await deps.currentActor(c)), 201);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const body = c.req.valid("json");
    if (body.assignee !== undefined) await deps.trust.assertCanAssign(deps.db, companyId, body.assignee);
    return c.json(await deps.tasks.patch(companyId, id, body, await deps.currentActor(c)), 200);
  });
  app.openapi(addCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const p = await deps.principal(c);
    const actor = await deps.currentActor(c);
    const sourceTrust = p.kind === "agent" ? await deps.trust.sourceTrustFor(deps.db, companyId, p.agentId, p.runId) : null;
    return c.json(await deps.tasks.addComment(companyId, id, c.req.valid("json"), actor, sourceTrust ? { sourceTrust } : {}), 201);
  });
```
`TaskRouteDeps` gains `trust: TrustService` and `db: Database`. `tasks.addComment` / `addCommentInTx` take `options.sourceTrust?: SourceTrust | undefined` and pass it to `comments.insertComment`; a quarantined comment is **silent** (it wakes nobody until it is published), so `options.silent ||= Boolean(options.sourceTrust)`. `thread` wraps each comment in `deps.trust.redactForAgent` only when the caller is an agent — the task route has the principal, so pass it down as `thread(companyId, taskId, principal)`.

`apps/server/src/routes/documents.ts` and `services/agent-api.ts`: `upsertDocument` stamps the same way (`documents.create` / `revise` take `sourceTrust`), and the document read routes map through `redactForAgent` when the principal is an agent. `DocumentRouteDeps` gains `trust` and `principal`.

Run: `pnpm --filter @hindsight-os/server test -- trust agent-claims`
Expected: the three suites pass (**10 new server tests**: `services/trust.test.ts` 5, `routes/trust.test.ts` 3, `routes/agent-claims.test.ts` 2).

- [ ] **Step 6: The new test fixtures**

`apps/server/src/test/fixtures.ts` (append; `hireAgent`'s 201 body already carries `apiKey.token`):
```ts
import type { Run, RunUsage } from "@hindsight-os/shared";

/** The agent door: a standing key, no run. The governance routes (approvals, hires, interactions) take exactly this. */
export const asAgent = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** An in-run action: the key plus the run binding P2's `requireRun` insists on. */
export const boundAgent = (token: string, runId: string): Record<string, string> => ({ authorization: `Bearer ${token}`, "x-hos-run-id": runId });

/** A running run for the agent, without a tick: the route-level tests need the binding, not the scheduler. */
export async function startRun(ctx: TestContext, companyId: string, agentId: string, taskId: string | null, invocationSource: "manual" | "assigned" = "manual"): Promise<Run> {
  const created = await ctx.runtime.runs.create(null, { companyId, agentId, taskId, wakeId: null, invocationSource, harness: "fake" });
  return ctx.runtime.runs.start(created.id);
}

/** Finish a run the way the executor would, so the cost and budget listeners fire. Usage defaults to one priced Opus 5 turn. */
export async function finishRun(
  ctx: TestContext,
  runId: string,
  overrides: Partial<{ status: "completed" | "failed"; usage: RunUsage | null; costCents: number | null; outcome: "progress" | "no_progress" | "failed" }> = {},
): Promise<Run> {
  // Exactly P2's `RunUsage` shape plus Task 1's `cacheWriteTokens`: provider, model, inputTokens, outputTokens,
  // cachedInputTokens, cacheWriteTokens. There is no `turns` field — an extra key is an excess-property error.
  const usage: RunUsage = { provider: "anthropic", model: "claude-opus-5", inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  return ctx.runtime.runs.finish(runId, {
    status: overrides.status ?? "completed",
    exitCode: 0,
    signal: null,
    usage: overrides.usage === undefined ? usage : overrides.usage,
    costCents: overrides.costCents ?? null,
    summary: null,
    outcome: overrides.outcome ?? "progress",
    effects: null,
    failureCode: null,
    failureMessage: null,
    result: {},
  });
}

/** Every wake row for the agent, newest first, so a test can assert the reason and detail of a wake the server enqueued. */
export async function wakesFor(ctx: TestContext, companyId: string, agentId: string) {
  return (await ctx.runtime.wakes.list(companyId, agentId)).items;
}
```
(`RunUsage` on `main` is exactly `{ inputTokens, outputTokens, cachedInputTokens, model, provider }`; Task 1 adds `cacheWriteTokens` and nothing else. If the P2 cleanup or P1 added a field, copy it from `packages/shared/src/api/runtime.ts` — and add nothing that is not there, because the literal is annotated and an extra key is an excess-property error.)

`packages/agent-mcp/src/catalog.test.ts`: keep "every declared claim is in CLAIMS", "unique names", and "side-effect class"; the `t.claims.length > 0` assertion was already dropped in Task 2.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm --filter @hindsight-os/agent-mcp test`
Expected: **server baseline + 10**, agent-mcp unchanged, typecheck exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/server packages/agent-mcp
git commit -m "feat(server): trust presets, claims enforced at the route, the low-trust boundary and quarantine, and the agent test fixtures"
```

---

### Task 4: Approvals, the governance blocker recompute, and the agent-initiated hire fold

**Files:**
- Create: `apps/server/src/repos/approvals.ts`, `apps/server/src/services/approvals.ts`, `apps/server/src/services/governance-blockers.ts`, `apps/server/src/routes/approvals.ts`, `apps/server/src/routes/agent-governance.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/services/agents.ts` (`hireByAgent`, and P1's `approve` / `decline` resolve the open approval), `apps/server/src/routes/agents.ts` (P1's two routes), `packages/agent-mcp/src/catalog.ts` and `catalog.test.ts` (`hire_agent` repointed and unstubbed, `request_approval` and `get_approval_context` added before `api_request`, the committed name list and stub assertions edited; `decide_approval` is not added — agents never decide), `apps/server/src/routes/openapi.test.ts` (paths)
- Delete: the P1 catalog test that posts `hire_agent` to `/companies/{id}/agents`
- Test: `apps/server/src/services/approvals.test.ts`, `apps/server/src/routes/approvals.test.ts`, `apps/server/src/routes/agent-hire.test.ts`

- [ ] **Step 1: Write the failing tests**

`apps/server/src/routes/approvals.test.ts`:
```ts
import { asAgent, createCompany, createTask, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function company() {
  const c = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  return { id: c.id, agent };
}

describe("approvals", () => {
  it("an agent asks, the task says why it stopped, the operator approves, and the agent is woken", async () => {
    const { id, agent } = await company();
    const task = (await createTask(ctx, id, { title: "Ship it", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200 on ads", rationale: "The campaign needs a budget.", taskIds: [task.id] }, asAgent(agent.apiKey.token));
    expect(asked.status).toBe(201);
    const approval = (await asked.json()) as { id: string; status: string; kind: string; requestedBy: { kind: string; id: string } };
    expect(approval).toMatchObject({ status: "pending", kind: "generic", requestedBy: { kind: "agent", id: agent.id } });

    const blocked = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(blocked.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Spend $200 on ads", agent: "Writer" } });

    const decided = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/approve`, { decisionNote: "Go ahead." });
    expect(decided.status).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "approved", decisionNote: "Go ahead.", decidedBy: { kind: "user" } });
    // The blocker is gone and the requester has an approval_approved wake.
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect((await wakesFor(ctx, id, agent.id)).some((w) => w.reason === "approval_approved")).toBe(true);
  });

  it("rejects with a note, leaves the task unblocked, and wakes nobody", async () => {
    const { id, agent } = await company();
    const task = (await createTask(ctx, id, { title: "Ship it", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Buy a server", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/reject`, { decisionNote: "Not this quarter." });
    expect(await res.json()).toMatchObject({ status: "rejected", decisionNote: "Not this quarter." });
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect((await wakesFor(ctx, id, agent.id)).some((w) => w.reason === "approval_approved")).toBe(false);
  });

  it("asks for a revision, and only the requester may resubmit", async () => {
    const { id, agent } = await company();
    const other = (await hireAgent(ctx, id, { role: "designer", name: "Intern" })) as { apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Rename the product", rationale: "v1" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const revision = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/request-revision`, { decisionNote: "Say what it costs." });
    expect(await revision.json()).toMatchObject({ status: "revision_requested", decisionNote: "Say what it costs." });
    // The operator has no Resubmit: only whoever asked can send it back.
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals/" + approval.id + "/resubmit", { rationale: "v2, $0." }, asAgent(other.apiKey.token))).status).toBe(403);
    const resubmitted = await ctx.request("POST", `/api/v1/agents/me/approvals/${approval.id}/resubmit`, { rationale: "v2, $0." }, asAgent(agent.apiKey.token));
    expect(await resubmitted.json()).toMatchObject({ status: "pending", rationale: "v2, $0." });
  });

  it("carries comments and the linked tasks on the detail, and lists only what needs the operator by default", async () => {
    const { id, agent } = await company();
    const task = (await createTask(ctx, id, { title: "Ship it", assignee: { kind: "agent", id: agent.id } })) as { id: string; identifier: string };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/comments`, { body: "What is the return?" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/agents/me/approvals/${approval.id}/comments`, { body: "Three new customers." }, asAgent(agent.apiKey.token))).status).toBe(201);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${id}/approvals/${approval.id}`)).json();
    expect(detail.comments).toHaveLength(2);
    expect(detail.tasks[0]).toMatchObject({ identifier: task.identifier });

    expect(((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals`)).json()).items as unknown[])).toHaveLength(1);
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/approve`, {});
    expect(((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals`)).json()).items as unknown[])).toHaveLength(0);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals?status=all`)).json()).items as unknown[])).toHaveLength(1);
  });

  it("re-blocks a task with the next open governance cause and never leaves two blockers", async () => {
    const { id, agent } = await company();
    const task = (await createTask(ctx, id, { title: "Two asks", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const first = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "First", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const second = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Second", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${first.id}/approve`, {});
    const after = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(after.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Second" } });
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${second.id}/approve`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const history = (await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}/blockers`)).json()).items as { resolvedAt: string | null }[];
    expect(history.filter((row) => row.resolvedAt === null)).toHaveLength(0);
  });

  it("needs the approval-request claim and a key, not a run", async () => {
    const { id, agent } = await company();
    const run = await startRun(ctx, id, agent.id, null);
    expect(run.status).toBe("running");
    await ctx.request("PATCH", `/api/v1/companies/${id}/agents/${agent.id}/trust`, { revokedClaims: ["governance:approvals:request"] });
    const refused = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token));
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toMatchObject({ code: "missing_claim", message: "Writer is not allowed to ask for approval." });
    // Nobody may decide through the agent door, whatever its claims say.
    expect((await ctx.request("POST", `/api/v1/agents/me/approvals/${run.id}/approve`, {}, asAgent(agent.apiKey.token))).status).toBe(404);
  });
});
```

`apps/server/src/routes/agent-hire.test.ts`:
```ts
import { asAgent, createCompany, hireAgent, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("an agent hiring an agent", () => {
  it("creates a pending agent and the approval that gates it, and never leaks the new key", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern", rationale: "We need a second pair of hands." }, asAgent(ceo.apiKey.token));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { agent: { id: string; status: string; name: string }; approval: { id: string; kind: string; status: string; title: string } };
    expect(body.agent).toMatchObject({ status: "pending_approval", name: "Intern" });
    expect(body).not.toHaveProperty("agent.apiKey");
    expect(JSON.stringify(body)).not.toContain("hos_");
    expect(body.approval).toMatchObject({ kind: "hire_agent", status: "pending" });

    const approve = await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${body.agent.id}/approve`, {});
    expect(approve.status).toBe(200);
    expect((await approve.json()).status).toBe("active");
    // P1's route resolved the approval, and the requester was woken.
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/approvals/${body.approval.id}`)).json()).status).toBe("approved");
    expect((await wakesFor(ctx, c.id, ceo.id)).some((w) => w.reason === "approval_approved")).toBe(true);
  });

  it("declining retires the pending agent and rejects the approval", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string }; approval: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${body.agent.id}/decline`, {})).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/approvals/${body.approval.id}`)).json()).status).toBe("rejected");
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${body.agent.id}`)).json()).status).toBe("retired");
  });

  it("refuses the hire when the requester has no hiring claim", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/agents/${agent.id}/trust`, { revokedClaims: ["delegation:agents:create"] });
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Writer is not allowed to hire agents.");
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- approvals agent-hire`
Expected: FAIL, every request 404 (no routes yet).

- [ ] **Step 2: The repository**

`apps/server/src/repos/approvals.ts`:
```ts
import { and, asc, eq, inArray } from "drizzle-orm";
import { approvalComments, approvals, taskApprovals, type Executor } from "@hindsight-os/db";
import type { Approval, ApprovalComment, ApprovalKind, ApprovalStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ApprovalRow = typeof approvals.$inferSelect;
export type ApprovalCommentRow = typeof approvalComments.$inferSelect;

/** Pending and revision_requested both need the operator; the inbox and the default list use this set. */
export const OPEN_APPROVAL_STATUSES = ["pending", "revision_requested"] as const satisfies readonly ApprovalStatus[];

export function toApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as ApprovalKind,
    status: row.status as ApprovalStatus,
    title: row.title,
    rationale: row.rationale,
    payload: row.payload,
    requestedBy: toActor(row.requestedByKind, row.requestedById),
    decisionNote: row.decisionNote,
    decidedBy: toActor(row.decidedByKind, row.decidedById),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const toApprovalComment = (row: ApprovalCommentRow): ApprovalComment => ({
  id: row.id,
  companyId: row.companyId,
  approvalId: row.approvalId,
  author: toActor(row.authorKind, row.authorId),
  body: row.body,
  createdAt: row.createdAt.toISOString(),
});

export async function insertApproval(db: Executor, row: typeof approvals.$inferInsert): Promise<ApprovalRow> {
  const [inserted] = await db.insert(approvals).values(row).returning();
  if (!inserted) throw new Error("insert into approvals returned no row");
  return inserted;
}

export async function findApproval(db: Executor, companyId: string, id: string): Promise<ApprovalRow | null> {
  const [row] = await db.select().from(approvals).where(and(eq(approvals.companyId, companyId), eq(approvals.id, id))).limit(1);
  return row ?? null;
}

/** `FOR UPDATE`: two approve clicks on the same row must not both wake the requester. */
export async function lockApproval(db: Executor, companyId: string, id: string): Promise<ApprovalRow | null> {
  const [row] = await db.select().from(approvals).where(and(eq(approvals.companyId, companyId), eq(approvals.id, id))).limit(1).for("update");
  return row ?? null;
}

export async function updateApproval(db: Executor, id: string, changes: Partial<typeof approvals.$inferInsert>): Promise<ApprovalRow | null> {
  const [row] = await db.update(approvals).set({ ...changes, updatedAt: new Date() }).where(eq(approvals.id, id)).returning();
  return row ?? null;
}

/** Oldest first, so the inbox's age order and this list agree. */
export async function listApprovals(db: Executor, companyId: string, statuses?: readonly ApprovalStatus[]): Promise<ApprovalRow[]> {
  const where = statuses ? and(eq(approvals.companyId, companyId), inArray(approvals.status, [...statuses])) : eq(approvals.companyId, companyId);
  return db.select().from(approvals).where(where).orderBy(asc(approvals.createdAt), asc(approvals.id));
}

/** The open approvals of one task, oldest first: `governance-blockers.recompute` asks for exactly this. */
export async function listOpenApprovalsForTask(db: Executor, companyId: string, taskId: string): Promise<ApprovalRow[]> {
  return db
    .select({ approval: approvals })
    .from(taskApprovals)
    .innerJoin(approvals, eq(approvals.id, taskApprovals.approvalId))
    .where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.taskId, taskId), inArray(approvals.status, [...OPEN_APPROVAL_STATUSES])))
    .orderBy(asc(approvals.createdAt), asc(approvals.id))
    .then((rows) => rows.map((row) => row.approval));
}

export async function listTaskIdsForApproval(db: Executor, companyId: string, approvalId: string): Promise<string[]> {
  return db
    .select({ taskId: taskApprovals.taskId })
    .from(taskApprovals)
    .where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.approvalId, approvalId)))
    .then((rows) => rows.map((row) => row.taskId));
}

export async function linkTask(db: Executor, companyId: string, approvalId: string, taskId: string): Promise<void> {
  await db.insert(taskApprovals).values({ companyId, approvalId, taskId }).onConflictDoNothing();
}

export async function unlinkTask(db: Executor, companyId: string, approvalId: string, taskId: string): Promise<void> {
  await db.delete(taskApprovals).where(and(eq(taskApprovals.companyId, companyId), eq(taskApprovals.approvalId, approvalId), eq(taskApprovals.taskId, taskId)));
}

export async function insertApprovalComment(db: Executor, row: typeof approvalComments.$inferInsert): Promise<ApprovalCommentRow> {
  const [inserted] = await db.insert(approvalComments).values(row).returning();
  if (!inserted) throw new Error("insert into approval_comments returned no row");
  return inserted;
}

export async function listApprovalComments(db: Executor, companyId: string, approvalId: string): Promise<ApprovalCommentRow[]> {
  return db
    .select()
    .from(approvalComments)
    .where(and(eq(approvalComments.companyId, companyId), eq(approvalComments.approvalId, approvalId)))
    .orderBy(asc(approvalComments.createdAt), asc(approvalComments.id));
}
```

- [ ] **Step 3: The governance blocker recompute**

`apps/server/src/services/governance-blockers.ts` — the one place that decides which governance cause a task shows, so approvals, interactions (Task 5), and budgets (Task 7) can never fight over the task's single open blocker:
```ts
import type { Executor } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams } from "@hindsight-os/shared";
import type { BlockerService } from "./blockers";
import { findTask } from "../repos/tasks";

/** One open governance cause on a task: the oldest wins, because the inbox orders by age and the task must agree. */
export interface GovernanceCause {
  code: BlockedReasonCode;
  params: BlockedReasonParams;
  since: Date;
}

/** A provider answers "what is still open on this task, and since when". Registered by Tasks 4, 5, and 7. */
export type GovernanceProvider = (tx: Executor, companyId: string, taskId: string) => Promise<GovernanceCause | null>;

/** Every code the recompute may own. `release` only clears one of these, so a watchdog or dependency sentence is never stolen. */
export const GOVERNANCE_CODES: readonly BlockedReasonCode[] = ["approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced"];

export function createGovernanceBlockers(deps: { blockers: BlockerService }) {
  const providers: GovernanceProvider[] = [];
  return {
    /** Approvals register first, then interactions, then budgets; the oldest cause still wins regardless of order. */
    register(provider: GovernanceProvider): void {
      providers.push(provider);
    },

    /**
     * Clear the task's blocker only when it is one of `codes` (what the caller just resolved), then re-block with the
     * oldest cause any provider still reports. A task that stopped for a dependency keeps that sentence untouched.
     */
    async release(tx: Executor, input: { companyId: string; taskId: string; codes: readonly BlockedReasonCode[]; resolvedBy: "operator" | "run_advanced" }): Promise<void> {
      const task = await findTask(tx, input.companyId, input.taskId);
      if (!task) return;
      if (task.blockedReasonCode && input.codes.includes(task.blockedReasonCode as BlockedReasonCode)) {
        await deps.blockers.clear(tx, { companyId: input.companyId, taskId: input.taskId, resolvedBy: input.resolvedBy });
      }
      await this.recompute(tx, input.companyId, input.taskId);
    },

    /** Re-block with the oldest still-open governance cause, or leave the task alone when there is none. */
    async recompute(tx: Executor, companyId: string, taskId: string): Promise<GovernanceCause | null> {
      const task = await findTask(tx, companyId, taskId);
      if (!task) return null;
      const causes: GovernanceCause[] = [];
      for (const provider of providers) {
        const cause = await provider(tx, companyId, taskId);
        if (cause) causes.push(cause);
      }
      causes.sort((a, b) => a.since.getTime() - b.since.getTime());
      const oldest = causes[0];
      if (!oldest) return null;
      // A non-governance sentence (a dependency, the watchdog) is the runtime's, not ours: never overwrite it.
      if (task.blockedReasonCode && !GOVERNANCE_CODES.includes(task.blockedReasonCode as BlockedReasonCode)) return null;
      await deps.blockers.block(tx, { companyId, taskId, cause: oldest.code, params: oldest.params });
      return oldest;
    },
  };
}

export type GovernanceBlockers = ReturnType<typeof createGovernanceBlockers>;
```

- [ ] **Step 4: The approval service**

`apps/server/src/services/approvals.ts`:
```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Actor,
  Approval,
  ApprovalComment,
  ApprovalCreate,
  ApprovalDetail,
  ApprovalKind,
  ApprovalList,
  ApprovalResubmit,
  ApprovalStatus,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as repo from "../repos/approvals";
import { insertActivity } from "../repos/task-activity";
import { findTask, toTaskSummary } from "../repos/tasks";
import type { GovernanceBlockers } from "./governance-blockers";
import { sentences } from "./sentences";
import type { WakeService } from "./wakes";

export interface ApprovalServiceDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  governance: GovernanceBlockers;
}

export interface CreateApprovalInput extends ApprovalCreate {
  /** `hire_agent` and `budget_override` come from the hire and the budget services, never from a posted body. */
  kind?: ApprovalKind | undefined;
}

const DECIDABLE: readonly ApprovalStatus[] = ["pending", "revision_requested"];

export function createApprovalService(deps: ApprovalServiceDeps) {
  const { db } = deps;

  async function requesterName(tx: Executor, companyId: string, requestedBy: Actor | null): Promise<string> {
    if (requestedBy?.kind !== "agent") return "Someone";
    return (await findAgent(tx, companyId, requestedBy.id))?.name ?? "An agent";
  }

  /** The provider the governance recompute asks: the oldest open approval linked to the task. */
  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const [oldest] = await repo.listOpenApprovalsForTask(tx, companyId, taskId);
    if (!oldest) return null;
    const row = repo.toApproval(oldest);
    return { code: "approval_pending" as const, params: { title: row.title, agent: await requesterName(tx, companyId, row.requestedBy) }, since: oldest.createdAt };
  };
  deps.governance.register(provider);

  /** Inside the caller's transaction: the row, the links, the task activity, and the task's sentence. */
  async function createWithin(tx: Executor, companyId: string, input: CreateApprovalInput, requestedBy: Actor | null): Promise<Approval> {
    const row = await repo.insertApproval(tx, {
      id: newId(),
      companyId,
      kind: input.kind ?? "generic",
      status: "pending",
      title: input.title,
      rationale: input.rationale,
      payload: input.payload,
      requestedByKind: requestedBy?.kind ?? null,
      requestedById: requestedBy?.id ?? null,
    });
    for (const taskId of input.taskIds) {
      if (!(await findTask(tx, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      await repo.linkTask(tx, companyId, row.id, taskId);
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: requestedBy?.kind ?? null, actorId: requestedBy?.id ?? null, kind: "approval_requested", data: { approvalId: row.id, title: row.title } });
      await deps.governance.recompute(tx, companyId, taskId);
    }
    return repo.toApproval(row);
  }

  async function decide(companyId: string, id: string, next: Extract<ApprovalStatus, "approved" | "rejected" | "revision_requested">, decisionNote: string, decidedBy: Actor): Promise<Approval> {
    const { approval, wake } = await db.transaction(async (tx) => {
      const row = await repo.lockApproval(tx, companyId, id);
      if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
      if (!DECIDABLE.includes(row.status as ApprovalStatus)) throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      const updated = (await repo.updateApproval(tx, id, { status: next, decisionNote, decidedByKind: decidedBy.kind, decidedById: decidedBy.id, decidedAt: new Date() }))!;
      const taskIds = await repo.listTaskIdsForApproval(tx, companyId, id);
      for (const taskId of taskIds) {
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: decidedBy.kind, actorId: decidedBy.id, kind: "approval_decided", data: { approvalId: id, status: next } });
        // revision_requested still needs the requester, so the sentence stays; the other two resolve it.
        if (next !== "revision_requested") await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" });
      }
      const requester = repo.toApproval(updated).requestedBy;
      // Paperclip wakes the requester on approve only: a rejection is read in the thread, not acted on.
      const wake = next === "approved" && requester?.kind === "agent" ? { agentId: requester.id, taskId: taskIds[0] ?? null } : null;
      if (wake) {
        await deps.wakes.enqueue(tx, { companyId, agentId: wake.agentId, taskId: wake.taskId, reason: "approval_approved", detail: `approval:${id}`, requestedBy: decidedBy, payload: { approvalId: id } });
      }
      return { approval: repo.toApproval(updated), wake };
    });
    deps.log.info("approval decided", { companyId, approvalId: id, status: next, woke: wake?.agentId ?? null });
    return approval;
  }

  return {
    createWithin,
    provider,

    async create(companyId: string, input: CreateApprovalInput, requestedBy: Actor | null): Promise<Approval> {
      return db.transaction((tx) => createWithin(tx, companyId, input, requestedBy));
    },

    async list(companyId: string, status: "pending" | "all"): Promise<ApprovalList> {
      const rows = await repo.listApprovals(db, companyId, status === "pending" ? repo.OPEN_APPROVAL_STATUSES : undefined);
      return { items: rows.map(repo.toApproval) };
    },

    async get(companyId: string, id: string): Promise<ApprovalDetail> {
      const row = await repo.findApproval(db, companyId, id);
      if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
      const taskIds = await repo.listTaskIdsForApproval(db, companyId, id);
      const tasks = [];
      for (const taskId of taskIds) {
        const task = await findTask(db, companyId, taskId);
        if (task) tasks.push(toTaskSummary(task));
      }
      return { ...repo.toApproval(row), tasks, comments: (await repo.listApprovalComments(db, companyId, id)).map(repo.toApprovalComment) };
    },

    approve: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "approved", decisionNote, by),
    reject: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "rejected", decisionNote, by),
    requestRevision: (companyId: string, id: string, decisionNote: string, by: Actor) => decide(companyId, id, "revision_requested", decisionNote, by),

    /** Only the requester sends it back; there is no operator Resubmit (Paperclip has none). */
    async resubmit(companyId: string, id: string, input: ApprovalResubmit, by: Actor): Promise<Approval> {
      return db.transaction(async (tx) => {
        const row = await repo.lockApproval(tx, companyId, id);
        if (!row) throw new NotFoundError("Approval not found", { approvalId: id });
        if (row.status !== "revision_requested") throw new ConflictError(`This is ${row.status}; only an approval sent back for a revision can be resubmitted`, { status: row.status });
        if (row.requestedByKind !== by.kind || row.requestedById !== by.id) throw new ForbiddenError(sentences.notRequester(), { code: "not_requester" });
        const changes: Partial<typeof row> = { status: "pending", decisionNote: null, decidedByKind: null, decidedById: null, decidedAt: null };
        if (input.rationale !== undefined) changes.rationale = input.rationale;
        if (input.payload !== undefined) changes.payload = input.payload;
        const updated = (await repo.updateApproval(tx, id, changes))!;
        for (const taskId of await repo.listTaskIdsForApproval(tx, companyId, id)) await deps.governance.recompute(tx, companyId, taskId);
        return repo.toApproval(updated);
      });
    },

    async comment(companyId: string, id: string, body: string, author: Actor): Promise<ApprovalComment> {
      if (!(await repo.findApproval(db, companyId, id))) throw new NotFoundError("Approval not found", { approvalId: id });
      return repo.toApprovalComment(await repo.insertApprovalComment(db, { id: newId(), companyId, approvalId: id, authorKind: author.kind, authorId: author.id, body }));
    },

    async link(companyId: string, id: string, taskId: string): Promise<void> {
      if (!(await repo.findApproval(db, companyId, id))) throw new NotFoundError("Approval not found", { approvalId: id });
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      await db.transaction(async (tx) => {
        await repo.linkTask(tx, companyId, id, taskId);
        await deps.governance.recompute(tx, companyId, taskId);
      });
    },

    async unlink(companyId: string, id: string, taskId: string): Promise<void> {
      await db.transaction(async (tx) => {
        await repo.unlinkTask(tx, companyId, id, taskId);
        await deps.governance.release(tx, { companyId, taskId, codes: ["approval_pending"], resolvedBy: "operator" });
      });
    },

    /** P1's `/approve` and `/decline` call this so a hire has exactly one record, the approval. */
    async resolveHireApproval(tx: Executor, companyId: string, agentId: string, outcome: "approved" | "rejected", by: Actor): Promise<string | null> {
      const open = (await repo.listApprovals(tx, companyId, repo.OPEN_APPROVAL_STATUSES)).find((row) => row.kind === "hire_agent" && row.payload.agentId === agentId);
      if (!open) return null;
      await repo.updateApproval(tx, open.id, { status: outcome, decisionNote: null, decidedByKind: by.kind, decidedById: by.id, decidedAt: new Date() });
      const requester = repo.toApproval(open).requestedBy;
      if (outcome === "approved" && requester?.kind === "agent") {
        const taskId = typeof open.payload.taskId === "string" ? open.payload.taskId : null;
        await deps.wakes.enqueue(tx, { companyId, agentId: requester.id, taskId, reason: "approval_approved", detail: `approval:${open.id}`, requestedBy: by, payload: { approvalId: open.id, hiredAgentId: agentId } });
      }
      return open.id;
    },
  };
}

export type ApprovalService = ReturnType<typeof createApprovalService>;
```

- [ ] **Step 5: The hire fold**

`apps/server/src/services/agents.ts` — one new method, which reuses P1's `hireWithin` so there is exactly one hire path:
```ts
    /**
     * P3: an agent hires. P1's `hire` already forces `pending_approval` for an agent actor; this adds the approval that
     * gates it and strips the key, because the requester never sees another agent's credential.
     */
    async hireByAgent(companyId: string, requester: { kind: "agent"; id: string }, input: AgentHireByAgent): Promise<AgentHireRequested> {
      return db.transaction(async (tx) => {
        const hired = await hireWithin(tx, companyId, { role: input.role, ...(input.name ? { name: input.name } : {}), status: "active" } as AgentHire, requester);
        const { apiKey: _apiKey, ...agent } = hired;
        const asked = await deps.approvals.createWithin(
          tx,
          companyId,
          {
            kind: "hire_agent",
            title: `Hire ${agent.name}`,
            rationale: input.rationale,
            payload: { agentId: agent.id, role: agent.role, ...(input.taskId ? { taskId: input.taskId } : {}) },
            taskIds: input.taskId ? [input.taskId] : [],
          },
          requester,
        );
        log.info("agent hire requested by an agent", { companyId, agentId: agent.id, requesterId: requester.id, approvalId: asked.id });
        return { agent, approval: asked };
      });
    },
```
The seam between the two services is a cycle — the agent service needs the approval service, and the approval service's wakes and blockers are built before either — so it is late-bound the way `app.ts`'s wake kicker is: a holder object with a default that throws, whose fields are replaced once both services exist. Written out in full, because nothing of this shape exists in `apps/server/src` yet (the only holders on main are `const kicker = { kick: () => {} }` in `app.ts` and `runtime/index.ts`, and `appRef` in the test harness):

`apps/server/src/services/agents.ts`:
```ts
/** The two approval calls the agent service makes. A `Pick<>` of the service, so the holder below is type-checked against it. */
export type ApprovalSeam = Pick<ApprovalService, "createWithin" | "resolveHireApproval">;

export interface AgentServiceDeps {
  // … P1's deps unchanged …
  /** Late-bound: `app.ts` builds the approval service after this one and fills the holder it passes here. */
  approvals: ApprovalSeam;
}
```
`apps/server/src/app.ts`, where the services are assembled:
```ts
  // Late binding: the agent service needs the approval service, which needs wakes and the governance recompute.
  // A thrown default rather than null, so `deps.approvals.createWithin` is a function type and the dep needs no guard.
  const notBuiltYet = (): never => {
    throw new Error("the approval service is not built yet");
  };
  const approvalRef: ApprovalSeam = { createWithin: notBuiltYet, resolveHireApproval: notBuiltYet };
  const agents = createAgentService({ /* … */ approvals: approvalRef });
  const governance = createGovernanceBlockers({ blockers });
  const approvals = createApprovalService({ db: deps.db, log: deps.log, wakes, governance });
  // The dep holds this very object, so replacing its fields is enough; nothing re-reads a service reference.
  approvalRef.createWithin = approvals.createWithin;
  approvalRef.resolveHireApproval = approvals.resolveHireApproval;
```
Both are plain closures on the approval service's own `deps` and `repo`, never `this`, so assigning them out of the object is safe. `createApprovalService` must therefore run before the first request, which it does: `createServices` builds every service before `createApp` mounts a route.

P1's `approve` and `decline` each gain one line inside their transaction, right after the status change:
```ts
        await deps.approvals.resolveHireApproval(tx, companyId, id, "approved", actor);
```
and `"rejected"` in `decline`. The two routes keep their paths and bodies, so P1's tests and the web keep working; the approval is now the record.

The catalog's `hire_agent` is repointed from P1's company route to the agent door:
```ts
  define({ name: "hire_agent", title: "Hire agent", description: "Hire a new agent for a role; the operator approves before it starts.", input: { role: z.string().default("general"), name: z.string().min(1).max(120).optional(), rationale: z.string().max(2000).default(""), taskId: Id.optional() }, claims: ["delegation:agents:create"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/hires", { ...a, taskId: a.taskId ?? env.taskId ?? null }) }),
```
and two entries are added **immediately after `ask_user_questions` and before `api_request`**, because `api_request` is the generic fallback and the committed test asserts it is last:
```ts
  define({ name: "request_approval", title: "Ask for approval", description: "Ask the operator to approve something before you do it; the task shows that it is waiting.", input: { title: z.string().min(1).max(200), rationale: z.string().max(2000).default(""), taskId: Id.optional() }, claims: ["governance:approvals:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/approvals", { title: a.title, rationale: a.rationale, taskIds: [a.taskId ?? env.taskId].filter((id): id is string => Boolean(id)) }) }),
  define({ name: "get_approval_context", title: "Approval status", description: "The approvals you asked for and where each stands.", input: {}, claims: ["governance:approvals:read"], sideEffect: "read", call: (_a, api) => api("GET", "/api/v1/agents/me/approvals") }),
```
There is no `decide_approval` tool: `governance:approvals:decide` is granted to no preset (Decisions), so the operator decides.

**`packages/agent-mcp/src/catalog.test.ts` must be edited in this commit**, or three committed assertions fail. The file asserts the whole name list in order, and asserts `hire_agent` is still a stub:
- the `expect(CATALOG.map((t) => t.name)).toEqual([…])` list becomes exactly these 33 names, in this order:
```ts
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "list_projects", "get_project", "list_goals", "get_goal",
      "create_task", "update_task", "checkout_task", "release_task", "add_comment", "report_progress", "upsert_document", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake", "reassign_task", "hire_agent", "ask_user_questions", "request_approval", "get_approval_context", "api_request",
```
- in the second case, `expect(liveTools().map((t) => t.name)).not.toContain("hire_agent")` and `expect(CATALOG.find((t) => t.name === "hire_agent")?.stub).toBe("P3")` are **deleted**: `hire_agent` loses its `stub: "P3"` here, so it is live. `expect(liveTools().at(-1)?.name).toBe("api_request")` stays and still passes, which is why the two new entries go before it. The `ask_user_questions` exclusion stays for one more task and is deleted in Task 5.

- [ ] **Step 6: The two routes**

`apps/server/src/routes/approvals.ts` (the operator's door) registers:
`GET /api/v1/companies/{companyId}/approvals` (query `ApprovalListQuery`), `POST` the same path (`ApprovalCreate`, by the operator), `GET …/approvals/{id}` → `ApprovalDetail`, `POST …/approvals/{id}/approve`, `/reject`, `/request-revision` (each `ApprovalDecision`, 200 `Approval`, 409 when already decided), `POST …/approvals/{id}/comments` (`ApprovalCommentCreate`, 201 `ApprovalComment`), `POST …/approvals/{id}/tasks` (`ApprovalLink`, 204), `DELETE …/approvals/{id}/tasks/{taskId}` (204). Each handler is one call: `requireUser(deps.principal, c)` for the three decisions, `deps.currentActor(c)` for the attribution. **No resubmit route here** — the operator cannot resubmit.

`apps/server/src/routes/agent-governance.ts` (the agent door: a key, no run; `sourceRunId` is `p.runId` when a run header happens to be present):
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Approval, ApprovalComment, ApprovalCommentCreate, ApprovalCreate, ApprovalList, ApprovalResubmit, AgentHireByAgent, AgentHireRequested } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (governance)"];

const askRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals",
  tags,
  summary: "Ask the operator to approve something; the linked tasks show that they are waiting",
  request: { body: { required: true, content: { "application/json": { schema: ApprovalCreate } } } },
  responses: { 201: { description: "Requested", content: { "application/json": { schema: Approval } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim"), 404: errorResponse("Task not found") },
});
const myApprovalsRoute = createRoute({ method: "get", path: "/api/v1/agents/me/approvals", tags, summary: "The approvals this agent asked for and where each stands", responses: { 200: { description: "Approvals", content: { "application/json": { schema: ApprovalList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") } });
const resubmitRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals/{id}/resubmit",
  tags,
  summary: "Send an approval back for a decision after a revision was asked for; only the requester may",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ApprovalResubmit } } } },
  responses: { 200: { description: "Pending again", content: { "application/json": { schema: Approval } } }, 401: errorResponse("No agent key"), 403: errorResponse("Not the requester"), 404: errorResponse("Not found"), 409: errorResponse("Not awaiting a revision") },
});
const commentRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals/{id}/comments",
  tags,
  summary: "Answer a question the operator left on an approval",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ApprovalCommentCreate } } } },
  responses: { 201: { description: "Commented", content: { "application/json": { schema: ApprovalComment } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim"), 404: errorResponse("Not found") },
});
const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/hires",
  tags,
  summary: "Hire an agent for a role; it stays pending until the operator approves, and no key is returned",
  request: { body: { required: true, content: { "application/json": { schema: AgentHireByAgent } } } },
  responses: { 201: { description: "Requested", content: { "application/json": { schema: AgentHireRequested } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim"), 404: errorResponse("Task not found") },
});

export function agentGovernanceRoutes(deps: { principal: PrincipalResolver; approvals: ApprovalService; agents: AgentService; trust: TrustService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(askRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    const body = c.req.valid("json");
    const taskIds = body.taskIds.length > 0 ? body.taskIds : p.taskId ? [p.taskId] : [];
    return c.json(await deps.approvals.create(p.companyId, { ...body, taskIds }, { kind: "agent", id: p.agentId }), 201);
  });
  app.openapi(myApprovalsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:read"]);
    const all = await deps.approvals.list(p.companyId, "all");
    return c.json({ items: all.items.filter((row) => row.requestedBy?.kind === "agent" && row.requestedBy.id === p.agentId) }, 200);
  });
  app.openapi(resubmitRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    return c.json(await deps.approvals.resubmit(p.companyId, c.req.valid("param").id, c.req.valid("json"), { kind: "agent", id: p.agentId }), 200);
  });
  app.openapi(commentRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:comment"]);
    return c.json(await deps.approvals.comment(p.companyId, c.req.valid("param").id, c.req.valid("json").body, { kind: "agent", id: p.agentId }), 201);
  });
  app.openapi(hireRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["delegation:agents:create"]);
    return c.json(await deps.agents.hireByAgent(p.companyId, { kind: "agent", id: p.agentId }, c.req.valid("json")), 201);
  });
  return app;
}
```
`app.ts` builds `const governance = createGovernanceBlockers({ blockers });` before the services that register with it, `const approvals = createApprovalService({ db: deps.db, log: deps.log, wakes, governance });`, sets `approvalRef.service = approvals`, and routes `approvalRoutes` and `agentGovernanceRoutes`. `routes/openapi.test.ts` gains the eleven new paths and the `Approval`, `ApprovalCreate`, `ApprovalDecision`, `ApprovalResubmit`, `ApprovalDetail`, `ApprovalList`, `ApprovalComment`, `ApprovalCommentCreate`, `ApprovalLink`, `AgentHireByAgent`, `AgentHireRequested` components. Its path assertion is already an equality, so a new route must be listed here or this suite goes red; its *components* assertion is only a presence check until Task 13 Step 1 turns it into an equality, so until then an omission here fails nothing — list all eleven anyway, because Task 13's equality will name whatever was skipped.

Delete `apps/server/src/routes/agent-mcp-live.test.ts`'s P1 case that posts `hire_agent` to `/companies/{id}/agents` and replace it with one that posts to `/api/v1/agents/me/hires` and asserts a 201 with `approval.status === "pending"`.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: **server baseline + 19** (Task 3's 10, plus approvals 6 and hire 3; the P1 inbox-hire replacement and the openapi path list are edits to existing cases, not new ones); typecheck exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/server packages/agent-mcp
git commit -m "feat(server): approvals with comments and linked tasks, the governance blocker recompute, and agent-initiated hires as approvals"
```

---

### Task 5: Interactions in the task thread, runtime phases, and the delivery retry

**Files:**
- Create: `apps/server/src/repos/interactions.ts`, `apps/server/src/services/interactions.ts`, `apps/server/src/routes/interactions.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/runtime/index.ts` (`registerPhase`), `apps/server/src/runtime/scheduler.ts` (run the phases at the end of `tick`), `apps/server/src/runtime/prompt.ts` and `prompt.test.ts` (the answered-interaction section), `apps/server/src/runtime/executor.ts` and `executor.test.ts` (`buildContext` loads the answers), `apps/server/src/services/tasks.ts` (`thread` merges interactions), `apps/server/src/routes/agent-governance.ts` (the ask and withdraw entries), `packages/agent-mcp/src/catalog.ts` and `catalog.test.ts` (`ask_user_questions` unstubbed and `suggest_tasks` repointed; the `ask_user_questions` exclusion deleted), `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/services/interactions.test.ts`, `apps/server/src/routes/interactions.test.ts`, `apps/server/src/runtime/phases.test.ts`

- [ ] **Step 1: Write the failing tests**

`apps/server/src/routes/interactions.test.ts`:
```ts
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function scene() {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, company.id, { title: "Pick a name", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  return { companyId: company.id, agent, task };
}

describe("interactions", () => {
  it("asks one question, blocks the task, answers it, and wakes the agent once", async () => {
    const { companyId, agent, task } = await scene();
    const asked = await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }] } },
      asAgent(agent.apiKey.token),
    );
    expect(asked.status).toBe(201);
    const interaction = (await asked.json()) as { id: string; status: string; delivery: string };
    expect(interaction).toMatchObject({ status: "pending", delivery: "not_applicable" });

    const blocked = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(blocked.blockedReason).toMatchObject({ code: "question_pending", params: { title: "Which name?", agent: "Writer" } });

    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interaction.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending", result: { answers: [{ questionId: "q1", optionIds: ["a"] }] } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const wakes = await wakesFor(ctx, companyId, agent.id);
    expect(wakes.filter((w) => w.reason === "question_answered")).toHaveLength(1);
  });

  it("blocks with confirmation_pending for a confirmation and records accept and reject", async () => {
    const { companyId, agent, task } = await scene();
    const confirm = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Delete the old files?", payload: { prompt: "Delete the old files?", rejectRequiresReason: true } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("confirmation_pending");
    const rejected = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${confirm.id}/reject`, { reason: "Keep them for now." });
    expect(await rejected.json()).toMatchObject({ status: "rejected", result: { reason: "Keep them for now." } });

    const second = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "checkbox_confirmation", title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${second.id}/accept`, { selectedOptionIds: ["a"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { selectedOptionIds: ["a"] } });
  });

  it("records item verdicts and creates the suggested tasks the operator accepted", async () => {
    const { companyId, agent, task } = await scene();
    const verdicts = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "item_verdicts", title: "Review these three", payload: { prompt: "Review these three", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const decided = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${verdicts.id}/verdicts`, { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] });
    expect(await decided.json()).toMatchObject({ status: "answered", result: { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] } });

    const suggested = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "suggested_tasks", title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${suggested.id}/accept`, { selectedClientKeys: ["k1"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted" });
    const children = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?parentTaskId=${task.id}`)).json()).items as { title: string }[];
    expect(children.map((t) => t.title)).toEqual(["Write the changelog"]);
  });

  it("lets the asking agent withdraw its own question and nobody else, and offers no operator cancel", async () => {
    const { companyId, agent, task } = await scene();
    const other = (await hireAgent(ctx, companyId, { role: "designer", name: "Intern" })) as { apiKey: { token: string } };
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(other.apiKey.token))).status).toBe(403);
    const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(agent.apiKey.token));
    expect(await withdrawn.json()).toMatchObject({ status: "withdrawn" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    // There is no operator cancel and no dismiss: the only verbs are answer and withdraw.
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/cancel`, {})).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/dismiss`, {})).status).toBe(404);
  });

  it("puts the interaction in the thread and refuses an answer twice", async () => {
    const { companyId, agent, task } = await scene();
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json()).items as { type: string; interaction?: { id: string } }[];
    expect(thread.some((item) => item.type === "interaction" && item.interaction!.id === asked.id)).toBe(true);
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {});
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {})).status).toBe(409);
  });

  it("binds a run when the header is present and none when it is not", async () => {
    const { companyId, agent, task } = await scene();
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const bound = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Bound?", payload: { prompt: "Bound?" } }, boundAgent(agent.apiKey.token, run.id))).json()) as { sourceRunId: string | null };
    expect(bound.sourceRunId).toBe(run.id);
    const free = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Free?", payload: { prompt: "Free?" } }, asAgent(agent.apiKey.token))).json()) as { sourceRunId: string | null };
    expect(free.sourceRunId).toBeNull();
  });
});
```

`apps/server/src/runtime/phases.test.ts`:
```ts
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

describe("runtime phases", () => {
  it("runs a registered phase no more often than its interval", async () => {
    let runs = 0;
    ctx.runtime.registerPhase("test", { everyMs: 60_000, run: async () => void runs++ });
    const t0 = new Date("2026-10-21T10:00:00.000Z");
    await ctx.runtime.tick(t0);
    await ctx.runtime.tick(new Date(t0.getTime() + 30_000));
    expect(runs).toBe(1);
    await ctx.runtime.tick(new Date(t0.getTime() + 61_000));
    expect(runs).toBe(2);
  });

  it("a phase that throws does not fail the tick", async () => {
    ctx.runtime.registerPhase("boom", { everyMs: 1, run: async () => { throw new Error("nope"); } });
    await expect(ctx.runtime.tick(new Date())).resolves.toMatchObject({ claimed: 0 });
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- interactions phases`
Expected: FAIL: `registerPhase is not a function` and every interaction request 404.

- [ ] **Step 2: Runtime phases**

`apps/server/src/runtime/scheduler.ts`: a phase registry and one loop at the very end of `tick`'s body, after `deps.executor.sweep(now)`:
```ts
export interface Phase {
  /** No more often than this; the tick runs every `tickMs`, and a kick can run it sooner. */
  everyMs: number;
  run(now: Date): Promise<void>;
}

// inside createScheduler, next to `followUps`:
  const phases = new Map<string, { phase: Phase; lastAt: number }>();
```
and, inside the `try` of the tick, after the sweep:
```ts
        // Periodic work that is not wake admission: the interaction delivery retry (Task 5) and the supervisor sweep (Task 9).
        for (const [name, entry] of phases) {
          if (now.getTime() - entry.lastAt < entry.phase.everyMs) continue;
          entry.lastAt = now.getTime();
          try {
            await entry.phase.run(now);
          } catch (err) {
            log.error("runtime phase failed", { phase: name, error: err instanceof Error ? err.message : String(err) });
          }
        }
```
and on the returned object:
```ts
    /** Registering the same name twice replaces it, so a re-created service never doubles its sweep. */
    registerPhase(name: string, phase: Phase): void {
      phases.set(name, { phase, lastAt: 0 });
    },
```
`apps/server/src/runtime/index.ts` re-exports it on the runtime handle: `registerPhase: scheduler.registerPhase,` next to `tick`. (`lastAt: 0` means every phase runs on the first tick, which is what both callers want.)

- [ ] **Step 3: The repository**

`apps/server/src/repos/interactions.ts`:
```ts
import { and, asc, eq, inArray, lt, or } from "drizzle-orm";
import { taskInteractions, type Executor } from "@hindsight-os/db";
import type { DeliveryStatus, InteractionKind, InteractionStatus, TaskInteraction } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type InteractionRow = typeof taskInteractions.$inferSelect;

/** Pending is the only status that holds a task; the inbox and the recompute both read this set. */
export const OPEN_INTERACTION_STATUSES = ["pending"] as const satisfies readonly InteractionStatus[];

export function toTaskInteraction(row: InteractionRow): TaskInteraction {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    kind: row.kind as InteractionKind,
    status: row.status as InteractionStatus,
    title: row.title,
    payload: row.payload,
    result: row.result ?? null,
    requestedByAgentId: row.requestedByAgentId,
    sourceRunId: row.sourceRunId,
    resolvedBy: toActor(row.resolvedByKind, row.resolvedById),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    delivery: row.delivery as DeliveryStatus,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertInteraction(db: Executor, row: typeof taskInteractions.$inferInsert): Promise<InteractionRow> {
  const [inserted] = await db.insert(taskInteractions).values(row).returning();
  if (!inserted) throw new Error("insert into task_interactions returned no row");
  return inserted;
}

export async function findInteraction(db: Executor, companyId: string, id: string): Promise<InteractionRow | null> {
  const [row] = await db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id))).limit(1);
  return row ?? null;
}

/** `FOR UPDATE`: two Approve clicks on one card must not both create the suggested tasks. */
export async function lockInteraction(db: Executor, companyId: string, id: string): Promise<InteractionRow | null> {
  const [row] = await db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id))).limit(1).for("update");
  return row ?? null;
}

export async function updateInteraction(db: Executor, id: string, changes: Partial<typeof taskInteractions.$inferInsert>): Promise<InteractionRow | null> {
  const [row] = await db.update(taskInteractions).set({ ...changes, updatedAt: new Date() }).where(eq(taskInteractions.id, id)).returning();
  return row ?? null;
}

export async function listInteractionsForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId)))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
}

/** Pending rows of the company, oldest first: the inbox's decision list and the blocker recompute. */
export async function listPendingInteractions(db: Executor, companyId: string): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES])))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
}

export async function findPendingForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES])))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/** Answers whose wake never landed: `delivery` still pending or failed, under the attempt ceiling, older than the grace. */
export async function listUndelivered(db: Executor, before: Date, maxAttempts: number): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(or(eq(taskInteractions.delivery, "pending"), eq(taskInteractions.delivery, "failed")), lt(taskInteractions.updatedAt, before), lt(taskInteractions.deliveryAttempts, maxAttempts)))
    .orderBy(asc(taskInteractions.updatedAt))
    .limit(50);
}
```

- [ ] **Step 4: The interaction service**

`apps/server/src/services/interactions.ts` — one resolve path for every kind, so the delivery tracking, the activity, the blocker release, and the re-wake are written once:
```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  Actor,
  InteractionAccept,
  InteractionCreate,
  InteractionReject,
  InteractionRespond,
  InteractionVerdicts,
  SuggestedTasksPayload,
  TaskInteraction,
  TaskInteractionList,
} from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as repo from "../repos/interactions";
import { insertActivity } from "../repos/task-activity";
import { findTask } from "../repos/tasks";
import type { GovernanceBlockers } from "./governance-blockers";
import { sentences } from "./sentences";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

export interface InteractionServiceDeps {
  db: Database;
  log: Logger;
  wakes: Pick<WakeService, "enqueue">;
  tasks: Pick<TaskService, "create">;
  governance: GovernanceBlockers;
}

/** The two codes an open interaction can put on a task: a question asks for a choice, a confirmation for a yes or no. */
const CODE_FOR_KIND = { questions: "question_pending", item_verdicts: "question_pending", suggested_tasks: "question_pending", confirmation: "confirmation_pending", checkbox_confirmation: "confirmation_pending" } as const;

/** The delivery retry: an answer whose wake was refused is tried again every minute, at most five times. */
export const DELIVERY_MAX_ATTEMPTS = 5;
export const DELIVERY_RETRY_AFTER_MS = 60_000;

export function createInteractionService(deps: InteractionServiceDeps) {
  const { db } = deps;

  const provider = async (tx: Executor, companyId: string, taskId: string) => {
    const row = await repo.findPendingForTask(tx, companyId, taskId);
    if (!row) return null;
    const agent = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
    return { code: CODE_FOR_KIND[row.kind as keyof typeof CODE_FOR_KIND], params: { title: row.title, agent: agent?.name ?? "The agent" }, since: row.createdAt };
  };
  deps.governance.register(provider);

  async function load(tx: Executor, companyId: string, id: string) {
    const row = await repo.lockInteraction(tx, companyId, id);
    if (!row) throw new NotFoundError("Interaction not found", { interactionId: id });
    if (row.status !== "pending") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
    return row;
  }

  /** The answer is delivered by waking the asking agent; `delivery` remembers whether that worked. */
  async function deliver(tx: Executor, row: repo.InteractionRow, by: Actor): Promise<"pending" | "failed"> {
    if (!row.requestedByAgentId) return "failed";
    const outcome = await deps.wakes.enqueue(tx, {
      companyId: row.companyId,
      agentId: row.requestedByAgentId,
      taskId: row.taskId,
      reason: "question_answered",
      detail: `interaction:${row.id}`,
      requestedBy: by,
      payload: { interactionId: row.id },
    });
    return outcome.kind === "enqueued" || outcome.kind === "coalesced" || outcome.kind === "deferred" || outcome.kind === "duplicate" ? "pending" : "failed";
  }

  /** Every verb lands here: record the result, release the sentence, deliver, write the activity. */
  async function resolve(
    companyId: string,
    id: string,
    status: "answered" | "accepted" | "rejected",
    result: Record<string, unknown>,
    by: Actor,
    onAccept?: (tx: Executor, row: repo.InteractionRow, by: Actor) => Promise<void>,
  ): Promise<TaskInteraction> {
    return db.transaction(async (tx) => {
      const row = await load(tx, companyId, id);
      if (onAccept) await onAccept(tx, row, by);
      const delivery = await deliver(tx, row, by);
      const updated = (await repo.updateInteraction(tx, id, {
        status,
        result,
        resolvedByKind: by.kind,
        resolvedById: by.id,
        resolvedAt: new Date(),
        delivery,
        deliveryAttempts: 1,
        ...(delivery === "pending" ? { deliveredAt: new Date() } : {}),
      }))!;
      await insertActivity(tx, { id: newId(), companyId, taskId: row.taskId, actorKind: by.kind, actorId: by.id, kind: "question_answered", data: { interactionId: id, status, kind: row.kind } });
      await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["question_pending", "confirmation_pending"], resolvedBy: "operator" });
      return repo.toTaskInteraction(updated);
    });
  }

  /** Suggested tasks the operator ticked become real tasks, parented to the asking task, in the same transaction. */
  const createSuggested = (selected: readonly string[] | undefined) => async (tx: Executor, row: repo.InteractionRow, by: Actor) => {
    if (row.kind !== "suggested_tasks") return;
    const payload = row.payload as unknown as SuggestedTasksPayload;
    const keys = selected ?? payload.tasks.map((t) => t.clientKey);
    // The asking agent is the author where it still exists (`requested_by_agent_id` is ON DELETE SET NULL); otherwise
    // the operator who accepted is. Never `id: ""` — `tasks.create` validates the actor and would answer its own 404.
    const author: Actor = row.requestedByAgentId ? { kind: "agent", id: row.requestedByAgentId } : by;
    for (const suggestion of payload.tasks) {
      if (!keys.includes(suggestion.clientKey)) continue;
      await deps.tasks.create(
        row.companyId,
        {
          title: suggestion.title,
          description: suggestion.description,
          status: "todo",
          priority: suggestion.priority,
          assignee: suggestion.assignee,
          projectId: suggestion.projectId,
          parentTaskId: row.taskId,
          goalId: null,
          dueDate: null,
        },
        author,
        tx,
      );
    }
  };

  return {
    provider,

    /** The agent door: a key, and the run only when the header named one. */
    async ask(companyId: string, agentId: string, taskId: string, runId: string | null, input: InteractionCreate): Promise<TaskInteraction> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return db.transaction(async (tx) => {
        const row = await repo.insertInteraction(tx, {
          id: newId(),
          companyId,
          taskId,
          kind: input.kind,
          status: "pending",
          title: input.title,
          payload: input.payload as unknown as Record<string, unknown>,
          requestedByAgentId: agentId,
          sourceRunId: runId,
          idempotencyKey: runId ? `${runId}:${input.title}` : null,
          delivery: "not_applicable",
        });
        await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: "agent", actorId: agentId, kind: "question_asked", data: { interactionId: row.id, kind: input.kind, title: input.title } });
        await deps.governance.recompute(tx, companyId, taskId);
        return repo.toTaskInteraction(row);
      });
    },

    async list(companyId: string, taskId: string): Promise<TaskInteractionList> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { items: (await repo.listInteractionsForTask(db, companyId, taskId)).map(repo.toTaskInteraction) };
    },

    respond: (companyId: string, id: string, input: InteractionRespond, by: Actor) => resolve(companyId, id, "answered", { answers: input.answers }, by),
    verdicts: (companyId: string, id: string, input: InteractionVerdicts, by: Actor) => resolve(companyId, id, "answered", { verdicts: input.verdicts }, by),
    reject: (companyId: string, id: string, input: InteractionReject, by: Actor) => resolve(companyId, id, "rejected", { reason: input.reason }, by),
    accept: (companyId: string, id: string, input: InteractionAccept, by: Actor) =>
      resolve(
        companyId,
        id,
        "accepted",
        { ...(input.selectedOptionIds ? { selectedOptionIds: input.selectedOptionIds } : {}), ...(input.selectedClientKeys ? { selectedClientKeys: input.selectedClientKeys } : {}) },
        by,
        createSuggested(input.selectedClientKeys),
      ),

    /** The asking agent takes its own question back; nobody else can, and the operator cannot cancel it at all. */
    async withdraw(companyId: string, id: string, agentId: string): Promise<TaskInteraction> {
      return db.transaction(async (tx) => {
        const row = await load(tx, companyId, id);
        if (row.requestedByAgentId !== agentId) {
          const asker = row.requestedByAgentId ? await findAgent(tx, companyId, row.requestedByAgentId) : null;
          throw new ForbiddenError(sentences.notTheAsker(asker?.name ?? "the agent that asked"), { code: "not_the_asker" });
        }
        const updated = (await repo.updateInteraction(tx, id, { status: "withdrawn", resolvedByKind: "agent", resolvedById: agentId, resolvedAt: new Date(), delivery: "not_applicable" }))!;
        await deps.governance.release(tx, { companyId, taskId: row.taskId, codes: ["question_pending", "confirmation_pending"], resolvedBy: "run_advanced" });
        return repo.toTaskInteraction(updated);
      });
    },

    /** The 60 s phase: an answer whose wake was refused (the agent was paused, say) is delivered again when it can be. */
    async retryDeliveries(now: Date): Promise<number> {
      let delivered = 0;
      for (const row of await repo.listUndelivered(db, new Date(now.getTime() - DELIVERY_RETRY_AFTER_MS), DELIVERY_MAX_ATTEMPTS)) {
        // No asking agent left to wake (the row's `requested_by_agent_id` was nulled by a retirement): nothing to retry.
        if (!row.requestedByAgentId) continue;
        const asker: Actor = { kind: "agent", id: row.requestedByAgentId };
        await db.transaction(async (tx) => {
          const delivery = await deliver(tx, row, asker);
          await repo.updateInteraction(tx, row.id, { delivery, deliveryAttempts: row.deliveryAttempts + 1, ...(delivery === "pending" ? { deliveredAt: new Date() } : {}) });
          if (delivery === "pending") delivered += 1;
        });
      }
      if (delivered > 0) deps.log.info("redelivered answers", { delivered });
      return delivered;
    },
  };
}

export type InteractionService = ReturnType<typeof createInteractionService>;
```
`tasks.create` gains an optional fourth parameter `executor?: Executor` so the suggested-task creation is atomic with the accept. Its body is **not** yet a function of a `tx` — P2 wrote it as an inline `db.transaction(async (tx) => { … })` — so extract that arrow first, exactly as `finish` in `runtime/runs.ts` is written:
```ts
    async create(companyId: string, input: TaskCreate, actor: RequestActor, executor?: Executor): Promise<Task> {
      await requireCompany(companyId);
      // Lifted verbatim out of the P2 `db.transaction(async (tx) => { … })`; nothing inside it changes.
      const apply = async (tx: Executor) => { /* … the whole P2 body, unchanged … */ };
      const row = executor ? await apply(executor) : await db.transaction(apply);
      log.info("task created", { companyId, taskId: row.id, identifier: row.identifier });
      return repo.toTask(row);
    },
```
`log.info` stays outside `apply`, so a caller's rollback does not leave a "task created" line behind.

- [ ] **Step 5: The thread, the routes, and the catalog**

`packages/shared/src/api/tasks.ts` already carries the `interaction` member (Task 1). `apps/server/src/services/tasks.ts`: `mergeThread` gains a third input and `thread` reads it:
```ts
export function mergeThread(commentRows: readonly comments.CommentRow[], activityRows: readonly ActivityRow[], interactionRows: readonly InteractionRow[] = []): ThreadItem[] {
  const keyed: { at: number; id: string; item: ThreadItem }[] = [
    ...commentRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "comment" as const, comment: comments.toTaskComment(row) } })),
    ...activityRows
      .filter((row) => row.kind !== "commented")
      // The card carries the question and its answer, so the two activity rows beside it would say it twice.
      .filter((row) => row.kind !== "question_asked" && row.kind !== "question_answered")
      .map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "activity" as const, activity: toTaskActivity(row) } })),
    ...interactionRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "interaction" as const, interaction: toTaskInteraction(row) } })),
  ];
  keyed.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return keyed.map((entry) => entry.item);
}
```
and `thread` loads `listInteractionsForTask` in the same `Promise.all`. `TaskServiceDeps` gains nothing: the repo is imported directly.

`apps/server/src/routes/interactions.ts` (the operator's door; every handler is `deps.interactions.<verb>` with `deps.currentActor(c)`):
`GET /api/v1/companies/{companyId}/tasks/{id}/interactions` → `TaskInteractionList`; `POST …/interactions/{id}/respond` (`InteractionRespond`), `/accept` (`InteractionAccept`), `/reject` (`InteractionReject`), `/verdicts` (`InteractionVerdicts`) — each 200 `TaskInteraction`, 404 not found, 409 already answered. **There is no `/cancel` and no `/dismiss`**: an unanswered question ages in the inbox and the only ways out are the operator's answer and the asking agent's withdrawal (Decisions).

`apps/server/src/routes/agent-governance.ts` gains:
```ts
const askQuestionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/interactions",
  tags,
  summary: "Ask the operator a question, a confirmation, a set of verdicts, or to accept suggested tasks; the task shows that it is waiting",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: InteractionCreate } } } },
  responses: { 201: { description: "Asked", content: { "application/json": { schema: TaskInteraction } } }, 401: errorResponse("No agent key"), 404: errorResponse("Task not found") },
});
const withdrawRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/interactions/{id}/withdraw",
  tags,
  summary: "Take back a question you asked; the task stops waiting",
  request: { params: IdParam },
  responses: { 200: { description: "Withdrawn", content: { "application/json": { schema: TaskInteraction } } }, 401: errorResponse("No agent key"), 403: errorResponse("Not the agent that asked"), 404: errorResponse("Not found"), 409: errorResponse("Already answered") },
});
```
with handlers that call `requireAgentPrincipal` (no `requireRun`), `trust.assertInsideBoundary(p, { taskId })` for the ask, and pass `p.runId`. Asking needs no claim: Paperclip's `request_human_input` is always on.

`packages/agent-mcp/src/catalog.ts`: `ask_user_questions` — the last `stub: "P3"` in the file, now that Task 4 unstubbed `hire_agent` — becomes real, and `suggest_tasks` (never a stub; P2 pointed it at the task route) is repointed at the interactions door. Both keep `claims: []`, and neither moves in the list, so the name list Task 4 wrote stays correct:
```ts
  define({ name: "ask_user_questions", title: "Ask the operator", description: "Ask the operator up to ten multiple-choice questions and stop until they answer.", input: { taskId: Id.optional(), title: z.string().min(1).max(200), questions: z.array(z.object({ id: z.string().min(1).max(64), prompt: z.string().min(1).max(4000), selectionMode: z.enum(["single", "multi"]).default("single"), allowOther: z.boolean().default(false), options: z.array(z.object({ id: z.string().min(1).max(64), label: z.string().min(1).max(200) })).max(20) })).min(1).max(10) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { kind: "questions", title: a.title, payload: { questions: a.questions } }) }),
  define({ name: "suggest_tasks", title: "Suggest tasks", description: "Propose follow-up tasks for the operator to accept; nothing is created until they do.", input: { taskId: Id.optional(), title: z.string().min(1).max(200).default("Suggested tasks"), suggestions: z.array(z.object({ title: z.string().min(1).max(200), description: z.string().max(5000).default("") })).min(1).max(20) }, claims: [], sideEffect: "write", call: (a, api, env) => api("POST", `/api/v1/agents/me/tasks/${taskId(env, a.taskId)}/interactions`, { kind: "suggested_tasks", title: a.title, payload: { tasks: a.suggestions.map((s, i) => ({ clientKey: `s${i + 1}`, title: s.title, description: s.description })) } }) }),
```
(`ask_user_questions` loses its `stub: "P3"`, so `liveTools()` now includes it; `confirm_with_user` is **not** added — Paperclip's agents reach confirmations through the same `request_human_input` surface and one tool per shape would be a second name for the same thing.)

**`packages/agent-mcp/src/catalog.test.ts` must be edited in this commit too.** `expect(liveTools().map((t) => t.name)).not.toContain("ask_user_questions")` is **deleted**; no `stub` is left in the file, so `liveTools()` is now the whole `CATALOG` and the case's name changes from "hides the P3 stubs from the model and keeps the generic request last" to "keeps the generic request last". What survives in it is the one assertion that still has work to do:
```ts
  it("keeps the generic request last", () => {
    expect(liveTools()).toHaveLength(CATALOG.length);
    expect(liveTools().at(-1)?.name).toBe("api_request");
  });
```
The name list in the first case is unchanged from Task 4's — nothing is added or reordered here. (The `stub?: "P3"` field itself stays on the descriptor type: P4 and P5 add their own stubs.)

`app.ts`: build `interactions` after `tasks` and `governance`, register the two routes, and register the phase:
```ts
  runtime.registerPhase("interaction-delivery", { everyMs: 60_000, run: (now) => interactions.retryDeliveries(now).then(() => undefined) });
```

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm --filter @hindsight-os/agent-mcp test`
Expected: **server baseline + 27** (interactions 6, phases 2, on top of Task 4's 19); **agent-mcp baseline + 0**, with the `ask_user_questions` exclusion deleted and the case renamed — its loop covers the newly live tool; typecheck exits 0. The P2 thread test still passes: it asserts comments and activity, and no interaction exists in it.

- [ ] **Step 6: The answer in the agent's prompt**

Everything above delivers a *wake*; this step is what the woken agent actually **reads**. Without it the feature is dead on arrival: Task 2 Step 4's wake word says "The operator answered what you asked," and the agent would have nowhere to see the answer.

The decision, and why it is not the thread: `apps/server/src/runtime/prompt.ts` takes `thread: { author; body; createdAt }[]`, and `apps/server/src/runtime/executor.ts`'s `buildContext` fills it from `listCommentsForTask` alone. It never calls `services/tasks.ts`'s `mergeThread`, so Step 5's `interaction` `ThreadItem` — the one the web renders — reaches the API and the task page and **not** the prompt. Pushing interactions through `thread` would mean flattening a typed card into one `body` string and losing the pairing between the question the agent asked and the answer the operator gave. So the answer gets its own rendered section, written in the prompt builder like P2's `## Thread` and `## Documents`, and **no MCP tool**: a `get_my_answer` call would add a step and a decision to a run that exists *because* the answer is already ready, and an agent that forgot to call it would act blind.

Written first, in `apps/server/src/runtime/prompt.test.ts` — `base` gains one line, `answers: [],` after `thread`, and the existing "omits empty sections" case gains `"## What the operator answered"` to its `absent` list (a four-backtick fence, because the expectations below contain three-backtick runs):
````ts
  it("renders the operator's answer to a question under the wake reason, with their own words fenced", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      wakeReason: "question_answered" as const,
      answers: [
        {
          kind: "questions" as const,
          status: "answered" as const,
          title: "Which name?",
          payload: { questions: [{ id: "q1", prompt: "Which name?", allowOther: true, options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }] },
          result: { answers: [{ questionId: "q1", optionIds: ["a"], otherText: "Northstar, and drop the tagline." }] },
          answeredBy: "Dana",
          answeredAt: "2026-10-21T10:00:00.000Z",
        },
      ],
    });
    expect(prompt).toContain("The operator answered what you asked.");
    expect(prompt).toContain('### "Which name?" — answered by "Dana" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain('You asked: "Which name?"');
    expect(prompt).toContain('They chose: "Northstar"');
    expect(prompt).toContain("They typed this instead:\n```\nNorthstar, and drop the tagline.\n```");
    const at = prompt.indexOf("## What the operator answered");
    expect(at).toBeGreaterThan(prompt.indexOf("## Why you were woken"));
    expect(at).toBeLessThan(prompt.indexOf("## What you and your team already know"));
  });
  it("fences a decline's reason and each verdict's reason, and quotes the title and the person on the heading line", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "confirmation" as const, status: "rejected" as const, title: "Delete the old files?\n## How to work", payload: { prompt: "Delete the old files?" }, result: { reason: "Keep them until the audit." }, answeredBy: "Dana\n## Task", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "item_verdicts" as const, status: "answered" as const, title: "Review these two", payload: { prompt: "Review these two", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] }, result: { verdicts: [{ id: "i1", verdict: "approve", reason: "" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain('### "Delete the old files?\\n## How to work" — rejected by "Dana\\n## Task" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain("They declined.");
    expect(prompt).toContain("Their reason, in their words:\n```\nKeep them until the audit.\n```");
    expect(prompt).toContain('- "One": approve');
    expect(prompt).toContain('Why they said that about "Two":\n```\nOut of scope.\n```');
    // The person's words are fenced, and their heading-line text is quoted, so neither can open a section of its own.
    expect(prompt.split("\n").filter((l) => l === "## How to work")).toHaveLength(1);
  });
  it("names the options the operator ticked and only the tasks they actually created", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "checkbox_confirmation" as const, status: "accepted" as const, title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] }, result: { selectedOptionIds: ["a"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "suggested_tasks" as const, status: "accepted" as const, title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] }, result: { selectedClientKeys: ["k1"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain("They approved.");
    expect(prompt).toContain('They ticked: "logs"');
    expect(prompt).toContain('They created these as subtasks of this task: "Write the changelog"');
    expect(prompt).not.toContain("Email the customer");
  });
````
and the end-to-end case in `apps/server/src/runtime/executor.test.ts` (which proves the wiring, not just the renderer; add `asAgent` to its fixtures import):
````ts
  it("an agent woken by question_answered reads the operator's words in its prompt", async () => {
    const asker = await hireAgent(ctx, companyId, { name: "Asker", title: "A", harness: { kind: "fake", config: {} } });
    const t = await createTask(ctx, companyId, { title: "Pick a name", assignee: { kind: "agent", id: asker.id }, status: "todo" });
    await run(); // drains the `assigned` wake, so the next call is the answer's
    const asked = await (
      await ctx.request(
        "POST",
        `/api/v1/agents/me/tasks/${t.id}/interactions`,
        { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", allowOther: true, options: [{ id: "a", label: "Northstar" }] }] } },
        asAgent(asker.apiKey.token),
      )
    ).json();
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"], otherText: "Northstar, and drop the tagline." }] });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.HOS_WAKE_REASON).toBe("question_answered");
    expect(call.prompt).toContain("## What the operator answered");
    expect(call.prompt).toContain('They chose: "Northstar"');
    expect(call.prompt).toContain("```\nNorthstar, and drop the tagline.\n```");
  });
````

`apps/server/src/runtime/prompt.ts` — the import line gains `InteractionKind` (`import type { InteractionKind, TaskStatus, WakeReason } from "@hindsight-os/shared";`), `PromptInput` gains `answers: AnsweredInteraction[];` right after `thread`, and this goes above `buildRunPrompt`, beside `fence` and `WAKE_WORDS`:
```ts
/** One interaction the operator has resolved, as the prompt renders it: what the agent asked, and what the person did with it. */
export interface AnsweredInteraction {
  kind: InteractionKind;
  /** `pending` and `withdrawn` rows never get here: the first has no answer yet and the second is the agent's own retraction. */
  status: "answered" | "accepted" | "rejected";
  title: string;
  /** The row's `payload` and `result` verbatim — `Record<string, unknown>` on the wire, so every read below is defensive. */
  payload: Record<string, unknown>;
  result: Record<string, unknown>;
  answeredBy: string;
  answeredAt: string;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The label the asking agent wrote for an id, quoted; an id whose option the payload no longer carries shows as the id. */
function labelFor(options: unknown, id: string): string {
  const hit = arr(options).find((o) => typeof o === "object" && o !== null && str((o as { id?: unknown }).id) === id) as { label?: unknown } | undefined;
  return JSON.stringify(hit ? str(hit.label) : id);
}

/**
 * Rendered the way this file already renders people's text: our labels on the outside, and every sentence a person typed
 * in its own `fence`. Titles, names and the labels the asking agent wrote are `JSON.stringify`d on their label line, so
 * none of them can open a section of its own.
 */
function renderAnswer(a: AnsweredInteraction): string[] {
  const out: string[] = ["", `### ${JSON.stringify(a.title)} — ${a.status} by ${JSON.stringify(a.answeredBy)} (${a.answeredAt})`];
  switch (a.kind) {
    case "questions": {
      for (const raw of arr(a.payload.questions)) {
        const q = raw as { id?: unknown; prompt?: unknown; options?: unknown };
        const given = arr(a.result.answers).find((x) => str((x as { questionId?: unknown }).questionId) === str(q.id)) as { optionIds?: unknown; otherText?: unknown } | undefined;
        out.push("", `You asked: ${JSON.stringify(str(q.prompt))}`);
        const chosen = arr(given?.optionIds).map((id) => labelFor(q.options, str(id)));
        out.push(chosen.length > 0 ? `They chose: ${chosen.join(", ")}` : "They chose none of the options.");
        const other = str(given?.otherText).trim();
        if (other) out.push("They typed this instead:", fence(other));
      }
      break;
    }
    case "confirmation":
    case "checkbox_confirmation": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`, a.status === "rejected" ? "They declined." : "They approved.");
      if (a.kind === "checkbox_confirmation") {
        const ticked = arr(a.result.selectedOptionIds).map((id) => labelFor(a.payload.options, str(id)));
        out.push(ticked.length > 0 ? `They ticked: ${ticked.join(", ")}` : "They ticked nothing.");
      }
      break;
    }
    case "item_verdicts": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`);
      for (const raw of arr(a.result.verdicts)) {
        const v = raw as { id?: unknown; verdict?: unknown; reason?: unknown };
        const label = labelFor(a.payload.items, str(v.id));
        out.push(`- ${label}: ${str(v.verdict)}`);
        const why = str(v.reason).trim();
        // The fence opens at column 0, never indented under the bullet, so the backtick run is the only thing that ends it.
        if (why) out.push(`Why they said that about ${label}:`, fence(why));
      }
      break;
    }
    case "suggested_tasks": {
      // `accept` with no `selectedClientKeys` created every suggestion (the service's `selected ?? payload.tasks`).
      const keys = a.result.selectedClientKeys === undefined ? null : arr(a.result.selectedClientKeys).map((k) => str(k));
      const taken = arr(a.payload.tasks)
        .filter((t) => keys === null || keys.includes(str((t as { clientKey?: unknown }).clientKey)))
        .map((t) => JSON.stringify(str((t as { title?: unknown }).title)));
      out.push("", a.status === "rejected" || taken.length === 0 ? "They created none of the tasks you suggested." : `They created these as subtasks of this task: ${taken.join(", ")}`);
      break;
    }
  }
  // Every verb but `verdicts` can carry one reason, and a decline usually does; `item_verdicts` carries one per item instead.
  const reason = str(a.result.reason).trim();
  if (reason) out.push("Their reason, in their words:", fence(reason));
  return out;
}
```
and in `buildRunPrompt`, immediately after the `wakeComments` loop and before the memory section:
```ts
  if (input.answers.length > 0) {
    // Directly under the wake reason, above everything older: for a `question_answered` run this is why the run exists.
    lines.push("", "## What the operator answered", "These are questions you asked and what the operator did with them. Act on the answer; do not ask again.");
    for (const a of input.answers) lines.push(...renderAnswer(a));
  }
```

`apps/server/src/runtime/executor.ts`: the prompt import becomes `import { buildRunPrompt, type AnsweredInteraction } from "./prompt";`, add `import { listInteractionsForTask, toTaskInteraction } from "../repos/interactions";`, and in `buildContext` — after the `documents` loop, where `label` is already in scope — read the rows:
```ts
    const answers: AnsweredInteraction[] = [];
    if (task) {
      // Every interaction a person has resolved on this task, oldest first. A `pending` row holds the task blocked
      // (there is nothing to read yet) and a `withdrawn` one is the agent's own retraction, so neither is rendered.
      for (const row of await listInteractionsForTask(db, run.companyId, task.id)) {
        const i = toTaskInteraction(row);
        if (i.status === "pending" || i.status === "withdrawn") continue;
        answers.push({
          kind: i.kind,
          status: i.status,
          title: i.title,
          payload: i.payload,
          result: i.result ?? {},
          answeredBy: await label(i.resolvedBy?.kind ?? null, i.resolvedBy?.id ?? null),
          answeredAt: i.resolvedAt ?? i.updatedAt,
        });
      }
    }
```
and the `buildRunPrompt` call gains one line after `thread: thread.slice(-30),`:
```ts
      answers: answers.slice(-10),
```
The last ten, like the thread's last thirty: an answer stays in the prompt after the run that was woken for it, so an agent that was interrupted still reads what the operator said, and a task with a long history cannot crowd out its own description. `metrics` is left alone — it is a log line, and no caller reads a field that is not there.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: **server baseline + 31** (Step 5's 27, plus prompt 3 and executor 1); typecheck exits 0. Before the two files are edited the four new cases fail on `answers` not existing in `PromptInput` and on `## What the operator answered` being absent.

- [ ] **Step 7: Commit**

```bash
git add apps/server packages/agent-mcp packages/shared
git commit -m "feat(server): thread interactions with delivery tracking, re-wake, runtime phases, and the answer in the agent's prompt"
```

---

### Task 6: Costs — usage receipts, the priced ledger, and the summaries

**Files:**
- Create: `apps/server/src/repos/usage-receipts.ts`, `apps/server/src/repos/cost-events.ts`, `apps/server/src/services/costs.ts`, `apps/server/src/routes/costs.ts`
- Modify: `apps/server/src/runtime/runs.ts` (`onFinished`, `afterFinished`, `onUsage`, `attachBilling`), `apps/server/src/repos/runs.ts` (`toRun` fills `billedCents` through the attached filler), `apps/server/src/adapters/claude-local/parse.ts` and `parse.test.ts` (`cache_creation_input_tokens` → `cacheWriteTokens`), `apps/server/src/app.ts`, `apps/server/src/services/activity.ts` (today's cost reads `cost_events`), `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/services/costs.test.ts`, `apps/server/src/routes/costs.test.ts`

- [ ] **Step 1: Write the failing tests**

`apps/server/src/services/costs.test.ts`:
```ts
import { createCompany, createProject, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("costs", () => {
  it("books one priced event per finished run and puts the amount on the run row", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);
    await finishRun(ctx, run.id); // 1M input tokens of Opus 5 = 500 cents
    const events = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as { costCents: number; status: string; provider: string; runId: string }[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ costCents: 500, status: "estimated", provider: "anthropic", runId: run.id });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/runs/${run.id}`)).json()).billedCents).toBe(500);
  });

  it("prefers the adapter's reported cost, marks an unknown model unpriced, and never books a run twice", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const reported = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, reported.id, { costCents: 42 });
    const unknown = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, unknown.id, { usage: { provider: "openai", model: "gpt-6-sol", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 10 } });
    const events = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as { costCents: number; status: string }[];
    expect(events.map((e) => ({ costCents: e.costCents, status: e.status }))).toEqual(expect.arrayContaining([{ costCents: 42, status: "reported" }, { costCents: 0, status: "unpriced" }]));
    // The `run:` key is unique per company, so a replayed finish books nothing new.
    await ctx.runtime.runs.appendEvent(reported.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 1 });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/cost-events`)).json()).items as unknown[]).length).toBe(2);
  });

  it("keeps a usage receipt per usage event, numbered from one", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, null);
    await ctx.runtime.runs.appendEvent(run.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 10, outputTokens: 2 });
    await ctx.runtime.runs.appendEvent(run.id, "usage", { provider: "anthropic", model: "claude-opus-5", inputTokens: 20, outputTokens: 4 });
    const receipts = await ctx.db.execute("select sequence, complete from hindsight_os.run_usage_receipts order by sequence");
    expect(receipts.map((r: { sequence: number }) => r.sequence)).toEqual([1, 2]);
  });

  it("summarises and breaks down by agent, model, provider, project, and user", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const one = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const two = (await hireAgent(ctx, company.id, { role: "designer", name: "Intern" })) as { id: string };
    const project = (await createProject(ctx, company.id, { name: "Site" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", projectId: project.id, assignee: { kind: "agent", id: one.id } })) as { id: string };
    await finishRun(ctx, (await startRun(ctx, company.id, one.id, task.id)).id);
    await finishRun(ctx, (await startRun(ctx, company.id, two.id, null)).id, { usage: { provider: "anthropic", model: "claude-haiku-4-5", inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 } });

    const summary = await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json();
    expect(summary).toMatchObject({ costCents: 600, eventCount: 2, estimatedEventCount: 2, unpricedEventCount: 0, runCount: 2 });

    const byAgent = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=agent`)).json()).rows as { label: string; costCents: number }[];
    expect(byAgent).toEqual([{ label: "Writer", key: one.id, costCents: 500, eventCount: 1, unpricedEventCount: 0, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, runCount: 1 }, expect.objectContaining({ label: "Intern", costCents: 100 })]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=model`)).json()).rows as { label: string }[]).map((r) => r.label)).toEqual(["claude-opus-5", "claude-haiku-4-5"]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=provider`)).json()).rows as { label: string }[]).map((r) => r.label)).toEqual(["anthropic"]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=project`)).json()).rows as { label: string; costCents: number }[])).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Site", costCents: 500 })]),
    );
    // Both runs are on agent-assigned tasks woken by nobody, so the by-person breakdown is one unattributed row:
    // the server sends `key: null` and an empty label, and the web names it from `en.json`.
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=user`)).json()).rows as { key: string | null; label: string }[])).toEqual([
      expect.objectContaining({ key: null, label: "", costCents: 600 }),
    ]);
    const taskCost = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/cost`)).json();
    expect(taskCost).toMatchObject({ taskId: task.id, costCents: 500, runCount: 1 });
  });

  it("attributes a manual cost event to the operator who posted it, and refuses a reserved idempotency key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const ok = await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { agentId: agent.id, provider: "anthropic", model: "claude-opus-5", inputTokens: 1_000_000, idempotencyKey: "manual-1" });
    expect(ok.status).toBe(201);
    expect((await ok.json()).costCents).toBe(500);
    // The by-person breakdown has a named row, not an unattributed one (inventory A2's by-user column).
    const byUser = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/breakdown?by=user`)).json()).rows as { key: string | null; label: string; costCents: number }[];
    expect(byUser).toEqual([{ key: ctx.operator.id, label: ctx.operator.displayName, costCents: 500, eventCount: 1, unpricedEventCount: 0, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, runCount: 0 }]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { agentId: agent.id, provider: "anthropic", model: "claude-opus-5", idempotencyKey: "manual-1" })).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/cost-events`, { provider: "anthropic", model: "claude-opus-5", idempotencyKey: "run:abc" })).status).toBe(400);
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- costs`
Expected: FAIL: every cost route is 404 and `billedCents` is null.

- [ ] **Step 2: The two repositories**

`apps/server/src/repos/cost-events.ts` — the whole ledger read side; every aggregate selects the same fragment object, so the summary, the breakdown, and the task subtree can never disagree:
```ts
import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { agents, costEvents, projects, tasks, users, type Executor } from "@hindsight-os/db";
import type { BudgetScopeKind, CostBreakdownBy, CostBreakdownRow, CostEvent, CostSummary, TaskCost } from "@hindsight-os/shared";

export type CostEventRow = typeof costEvents.$inferSelect;
export type NewCostEventRow = typeof costEvents.$inferInsert;

/** `numeric(20, 6)` reads back as a string (Library facts), and so does `sum()` over it; the contract is a number of cents. */
const cents = (value: string | number | null | undefined) => Number(value ?? 0);

export function toCostEvent(row: CostEventRow): CostEvent {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    taskId: row.taskId,
    projectId: row.projectId,
    runId: row.runId,
    provider: row.provider,
    model: row.model,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    outputTokens: row.outputTokens,
    costCents: cents(row.costCents),
    status: row.status,
    pricingVersion: row.pricingVersion,
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** `inserted: false` means `(company_id, idempotency_key)` was already there: the caller's write is a replay, and the stored row is returned instead. */
export async function insertCostEvent(db: Executor, row: NewCostEventRow): Promise<{ row: CostEventRow; inserted: boolean }> {
  const [created] = await db.insert(costEvents).values(row).onConflictDoNothing({ target: [costEvents.companyId, costEvents.idempotencyKey] }).returning();
  if (created) return { row: created, inserted: true };
  const [existing] = await db
    .select()
    .from(costEvents)
    .where(and(eq(costEvents.companyId, row.companyId), eq(costEvents.idempotencyKey, row.idempotencyKey)))
    .limit(1);
  if (!existing) throw new Error("insert into cost_events returned no row and no conflicting row");
  return { row: existing, inserted: false };
}

export interface CostEventFilter {
  from: Date;
  to: Date;
  agentId?: string;
  taskId?: string;
  runId?: string;
}

/** Newest first, like every other list in the server. `from` is inclusive, `to` exclusive. */
export async function listCostEvents(db: Executor, companyId: string, filter: CostEventFilter, limit: number): Promise<CostEventRow[]> {
  const conditions: SQL[] = [eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, filter.from), lt(costEvents.occurredAt, filter.to)];
  if (filter.agentId) conditions.push(eq(costEvents.agentId, filter.agentId));
  if (filter.taskId) conditions.push(eq(costEvents.taskId, filter.taskId));
  if (filter.runId) conditions.push(eq(costEvents.runId, filter.runId));
  return db.select().from(costEvents).where(and(...conditions)).orderBy(desc(costEvents.occurredAt), desc(costEvents.id)).limit(limit);
}

/** The one aggregate the summary and the breakdown share. `count(distinct run_id)` ignores nulls, so a manual event never inflates `runCount`. */
const aggregate = {
  costCents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`,
  eventCount: count(),
  estimatedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'estimated'))::int`,
  unpricedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'unpriced'))::int`,
  inputTokens: sql<number>`coalesce(sum(${costEvents.inputTokens}), 0)::int`,
  cachedInputTokens: sql<number>`coalesce(sum(${costEvents.cachedInputTokens}), 0)::int`,
  cacheWriteTokens: sql<number>`coalesce(sum(${costEvents.cacheWriteTokens}), 0)::int`,
  outputTokens: sql<number>`coalesce(sum(${costEvents.outputTokens}), 0)::int`,
  runCount: sql<number>`count(distinct ${costEvents.runId})::int`,
};

/** The Costs page's tiles. `from` and `to` are added by the service, which owns the window. An empty window is all zeroes, never no row. */
export async function sumCostEvents(db: Executor, companyId: string, from: Date, to: Date): Promise<Omit<CostSummary, "from" | "to">> {
  const [row] = await db
    .select(aggregate)
    .from(costEvents)
    .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)));
  return {
    costCents: cents(row?.costCents),
    eventCount: row?.eventCount ?? 0,
    estimatedEventCount: row?.estimatedEventCount ?? 0,
    unpricedEventCount: row?.unpricedEventCount ?? 0,
    inputTokens: row?.inputTokens ?? 0,
    cachedInputTokens: row?.cachedInputTokens ?? 0,
    cacheWriteTokens: row?.cacheWriteTokens ?? 0,
    outputTokens: row?.outputTokens ?? 0,
    runCount: row?.runCount ?? 0,
  };
}

/**
 * The grouping key and the name shown beside it. `model` and `provider` are their own label; the other three join the
 * row that holds the name. A null key is the remainder (no agent, no project, nobody responsible): `label` comes back
 * empty and the web names it from `en.json`, because the server writes no product copy.
 */
function dimension(by: CostBreakdownBy): { key: SQL<string | null>; label: SQL<string> } {
  switch (by) {
    case "agent":
      return { key: sql<string | null>`${costEvents.agentId}`, label: sql<string>`coalesce(${agents.name}, '')` };
    case "project":
      return { key: sql<string | null>`${costEvents.projectId}`, label: sql<string>`coalesce(${projects.name}, '')` };
    case "user":
      return { key: sql<string | null>`${costEvents.responsibleUserId}`, label: sql<string>`coalesce(${users.displayName}, '')` };
    case "model":
      return { key: sql<string | null>`${costEvents.model}`, label: sql<string>`${costEvents.model}` };
    case "provider":
      return { key: sql<string | null>`${costEvents.provider}`, label: sql<string>`${costEvents.provider}` };
  }
}

/**
 * Biggest spender first, then by name so the order is stable; the web shows each row's share of the total.
 * All three joins are on a primary key, so none of them can multiply a cost event into two rows.
 */
export async function breakdownCostEvents(db: Executor, companyId: string, by: CostBreakdownBy, from: Date, to: Date): Promise<CostBreakdownRow[]> {
  const { key, label } = dimension(by);
  const rows = await db
    .select({ key, label, ...aggregate })
    .from(costEvents)
    .leftJoin(agents, eq(agents.id, costEvents.agentId))
    .leftJoin(projects, eq(projects.id, costEvents.projectId))
    .leftJoin(users, eq(users.id, costEvents.responsibleUserId))
    .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)))
    .groupBy(key, label)
    .orderBy(desc(sql`coalesce(sum(${costEvents.costCents}), 0)`), asc(label));
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    costCents: cents(row.costCents),
    eventCount: row.eventCount,
    unpricedEventCount: row.unpricedEventCount,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    runCount: row.runCount,
  }));
}

/**
 * The task and everything under it: `WITH RECURSIVE` walks `tasks.parent_task_id` down from one task, then the ledger
 * is summed over the branch. For a leaf the CTE yields exactly one id — the task's own — so the answer is that task's
 * events alone, and all zeroes when it has none. Written raw because Drizzle 0.45 has no recursive-CTE builder; the
 * tables are interpolated (so the schema qualifier stays right) and the columns are named as the schema names them.
 * `execute` over postgres-js hands back the rows themselves, so `rows[0]` is the row, not `result.rows[0]`.
 */
export async function sumForTaskSubtree(db: Executor, companyId: string, taskId: string): Promise<Omit<TaskCost, "taskId">> {
  const rows = await db.execute<{ cost_cents: string; run_count: number; input_tokens: number; output_tokens: number; unpriced_event_count: number }>(sql`
    with recursive subtree as (
      select root.id
        from ${tasks} root
       where root.company_id = ${companyId} and root.id = ${taskId}
      union all
      select child.id
        from ${tasks} child
        join subtree on child.parent_task_id = subtree.id
       where child.company_id = ${companyId}
    )
    select coalesce(sum(e.cost_cents), 0) as cost_cents,
           count(distinct e.run_id)::int as run_count,
           coalesce(sum(e.input_tokens), 0)::int as input_tokens,
           coalesce(sum(e.output_tokens), 0)::int as output_tokens,
           (count(*) filter (where e.status = 'unpriced'))::int as unpriced_event_count
      from ${costEvents} e
      join subtree on subtree.id = e.task_id
     where e.company_id = ${companyId}
  `);
  const row = rows[0];
  return {
    costCents: cents(row?.cost_cents),
    runCount: row?.run_count ?? 0,
    inputTokens: row?.input_tokens ?? 0,
    outputTokens: row?.output_tokens ?? 0,
    unpricedEventCount: row?.unpriced_event_count ?? 0,
  };
}

/** What one agent has cost in a window: admission's `costTodayCents`, read from the ledger and never from `runs.cost_cents`. */
export async function sumForAgentInWindow(db: Executor, agentId: string, from: Date, to: Date): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)` })
    .from(costEvents)
    .where(and(eq(costEvents.agentId, agentId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)));
  return cents(row?.total);
}

/** One budget policy's window: the whole company, one project's tasks, or one agent. `scopeId` is unused for the company scope. */
export async function sumInWindowForScope(
  db: Executor,
  companyId: string,
  scope: { scopeKind: BudgetScopeKind; scopeId: string },
  from: Date,
  to: Date,
): Promise<{ costCents: number; unpricedEventCount: number }> {
  const conditions: SQL[] = [eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)];
  if (scope.scopeKind === "agent") conditions.push(eq(costEvents.agentId, scope.scopeId));
  if (scope.scopeKind === "project") conditions.push(eq(costEvents.projectId, scope.scopeId));
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`, unpriced: sql<number>`(count(*) filter (where ${costEvents.status} = 'unpriced'))::int` })
    .from(costEvents)
    .where(and(...conditions));
  return { costCents: cents(row?.total), unpricedEventCount: row?.unpriced ?? 0 };
}

/** `Run.billedCents` for a page of runs in one query. A run with no event is absent from the map, and reads back null: an unpriced run is not a zero-cost run. */
export async function sumByRun(db: Executor, runIds: readonly string[]): Promise<Map<string, number>> {
  if (runIds.length === 0) return new Map();
  const rows = await db
    .select({ runId: costEvents.runId, total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)` })
    .from(costEvents)
    .where(inArray(costEvents.runId, [...runIds]))
    .groupBy(costEvents.runId);
  const billed = new Map<string, number>();
  for (const row of rows) if (row.runId) billed.set(row.runId, cents(row.total));
  return billed;
}
```
`cost-events.ts` has no `cacheWriteTokens` in `CostBreakdownRow` and no `estimatedEventCount`: the shared `aggregate` selects both, and the two mappers drop what their contract does not carry. `cost-breakdown-table.tsx` (Task 12) renders an empty `label` as `costs.breakdown.unattributed` from `en.json`.

`apps/server/src/repos/usage-receipts.ts`:
```ts
import { and, eq, sql } from "drizzle-orm";
import { runUsageReceipts, type Executor } from "@hindsight-os/db";

/** The next sequence for the run; receipts are numbered from one so a gap means a lost usage event. */
export async function nextSequence(db: Executor, runId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`coalesce(max(${runUsageReceipts.sequence}), 0)` }).from(runUsageReceipts).where(eq(runUsageReceipts.runId, runId));
  return (row?.n ?? 0) + 1;
}

/** One row per usage event the adapter reported, kept verbatim: the ledger is derived, the receipt is evidence. */
export async function insertReceipt(db: Executor, row: typeof runUsageReceipts.$inferInsert): Promise<void> {
  await db.insert(runUsageReceipts).values(row).onConflictDoNothing({ target: [runUsageReceipts.runId, runUsageReceipts.sequence] });
}

export async function markComplete(db: Executor, companyId: string, runId: string): Promise<void> {
  await db.update(runUsageReceipts).set({ complete: true }).where(and(eq(runUsageReceipts.companyId, companyId), eq(runUsageReceipts.runId, runId)));
}
```

- [ ] **Step 3: The four run-service seams, written out in full**

`apps/server/src/runtime/runs.ts` — four additions and nothing else changes:

(a) the listener fields, next to `const { db, log, bus } = deps;`. There are **two** finish hooks, and which one a listener uses is the rule from the Decisions: a listener that only writes rows which must commit with the run goes in the transaction; a listener that reads back or takes another lock goes after the commit.
```ts
  /**
   * P3, in-transaction: called inside `finish`'s `apply` on that transaction. A listener here may only WRITE, and only
   * the rows that must commit with the run: the `run:<id>` cost event and the reservation settle. Throwing rolls the
   * finish back, which is the point — the ledger can never drift from the runs it bills.
   */
  const finishedListeners: ((run: repo.RunRow, tx: Executor) => Promise<void>)[] = [];
  /**
   * P3, post-commit: called once `finish`'s own transaction has committed, before `finish` returns. Everything that
   * reads the ledger back or takes another lock lives here — budget evaluation, opening an incident, pausing a scope
   * (which cancels the agent's other runs and so locks run rows the finish transaction was still holding). A throw is
   * logged and swallowed: the run has already finished, and the next supervisor sweep sees the same state.
   */
  const afterFinishedListeners: ((run: repo.RunRow) => Promise<void>)[] = [];
  /** P3: one call per `usage` event, for the usage receipts. */
  const usageListeners: ((run: repo.RunRow, data: Record<string, unknown>) => Promise<void>)[] = [];
  /** P3: fills `Run.billedCents` from the ledger; until a filler is attached every run reads null. */
  let billingFiller: ((runIds: readonly string[]) => Promise<Map<string, number>>) | null = null;
```

(b) `appendEvent` calls the usage listeners, after the event row exists so a receipt never precedes its event:
```ts
  async function appendEvent(runId: string, kind: RunEventKind, data: Record<string, unknown>, executor?: Executor): Promise<void> {
    const run = await load(runId);
    if (ADAPTER_EVENT_KINDS.has(kind)) await repo.updateRun(executor ?? db, runId, { lastOutputAt: new Date() });
    const row = await insertRunEvent(executor ?? db, newId(), run.companyId, runId, kind, boundPayload(data));
    bus.publish(runId, run.companyId, toRunEvent(row));
    if (kind === "usage") {
      for (const listener of usageListeners) {
        // A receipt that cannot be written must not lose the event the operator can already see.
        try {
          await listener(run, data);
        } catch (err) {
          log.warn("usage listener failed", { runId, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  }
```

(c) `finish` calls the in-transaction listeners inside `apply`, right after `record`, so the cost event and the run row commit together (the Decisions' "actuals at finalization"); the post-commit listeners run once `apply`'s transaction has closed:
```ts
        await record(tx, updated, "run_finished", { status: input.status, outcome: input.outcome, failureCode: input.failureCode, costCents: input.costCents });
        // The ledger books this run's cost and settles its reservations on this very transaction, so a crash between
        // the two is impossible and the `run:<id>` key makes a replay a no-op.
        for (const listener of finishedListeners) await listener(updated, tx);
        return updated;
      };
      const row = executor ? await apply(executor) : await db.transaction(apply);
      // Post-commit. Only when `finish` owned the transaction: with a caller's executor the caller's transaction is
      // still open, and evaluating a budget inside it is the deadlock this rule exists to prevent. No caller passes an
      // executor in P2 or P3 — the executor, the scheduler, retryNow and requestCancel all call `finish(id, input)` —
      // and if one ever does, its budgets are re-evaluated by the next supervisor sweep instead.
      if (!executor) {
        for (const listener of afterFinishedListeners) {
          try {
            await listener(row);
          } catch (err) {
            log.warn("after-finish listener failed", { runId: id, error: err instanceof Error ? err.message : String(err) });
          }
        }
      }
      await appendEvent(id, "status", statusData(row, { status: input.status, outcome: input.outcome, failureCode: input.failureCode }));
```
(the rest of `finish` — the `log.info` and `return repo.toRun(row)` — is unchanged) and four methods on the returned object:
```ts
    /** Inside `finish`'s transaction, after the activity row, on that `tx`. Writes only; throwing rolls the finish back. */
    onFinished(listener: (run: repo.RunRow, tx: Executor) => Promise<void>): void {
      finishedListeners.push(listener);
    },
    /** After `finish`'s transaction commits, before it returns. For work that reads back or takes another lock; a throw is logged, not rethrown. */
    afterFinished(listener: (run: repo.RunRow) => Promise<void>): void {
      afterFinishedListeners.push(listener);
    },
    /** Called by `appendEvent` for every `usage` event, outside any transaction. */
    onUsage(listener: (run: repo.RunRow, data: Record<string, unknown>) => Promise<void>): void {
      usageListeners.push(listener);
    },
    /** One batched lookup per list, so `GET /runs` stays a single extra query. */
    attachBilling(fn: (runIds: readonly string[]) => Promise<Map<string, number>>): void {
      billingFiller = fn;
    },
```
Every reader that returns `Run`s passes them through one helper:
```ts
  /** Fills `billedCents` from the ledger; null until the cost service attaches itself (and in the P2 tests, which never do). */
  async function withBilling(rows: readonly repo.RunRow[]): Promise<Run[]> {
    const runs = rows.map(repo.toRun);
    if (!billingFiller || runs.length === 0) return runs;
    const billed = await billingFiller(runs.map((run) => run.id));
    return runs.map((run) => ({ ...run, billedCents: billed.get(run.id) ?? null }));
  }
```
used by `get`, `list`, `live`, and `finish`'s return. `repos/runs.ts`'s `toRun` keeps `billedCents: null` (Task 2's shim) and stays the single mapper.

`RunUsage.cacheWriteTokens` is parsed in `apps/server/src/adapters/claude-local/parse.ts` (the adapter is a directory; there is no `claude-local.ts`). P2's parser **folds** the cache-write tokens into the input count in **three** expressions, not two — the per-message accumulator, and *both* halves of the `result` record's ternary: the `modelUsage` `reduce` (camelCase keys, and the branch the committed fixture actually takes) and the snake_case fallback. So the field cannot simply be added: priced through the rate card that would bill every cache write twice, once at 1.0× input and once at 1.25×. Split all three, and widen the map the first one writes into — Task 2 Step 4 put a shim `cacheWriteTokens: 0` on the `state.usage` literal; this step is where the number becomes real.

```ts
      // parse.ts:55 and :73 — the per-message map gains the dimension in both its type and its zero value, or
      // `prev.cacheWrite` below does not exist (TS2339).
      const perMessage = new Map<string, { input: number; output: number; cached: number; cacheWrite: number }>();
      …
        const prev = perMessage.get(message.id) ?? { input: 0, output: 0, cached: 0, cacheWrite: 0 };
      // per-message accumulator (the `assistant` record): one more max-accumulated dimension, and `input` is now
      // `input_tokens` alone, because the creation tokens have their own.
      perMessage.set(message.id, {
        input: Math.max(prev.input, message.usage.input_tokens ?? 0),
        output: Math.max(prev.output, message.usage.output_tokens ?? 0),
        cached: Math.max(prev.cached, message.usage.cache_read_input_tokens ?? 0),
        cacheWrite: Math.max(prev.cacheWrite, message.usage.cache_creation_input_tokens ?? 0),
      });
```
`perMessage` is written here and read nowhere else on `main` — every reported number comes from the `result` record below — so this half changes no behaviour; it is split so the two accumulators cannot drift apart later.

```ts
      // the `result` record's totals. BOTH halves of the ternary fold, and the seed carries the fourth dimension, or
      // `totals.cacheWrite` does not exist on the `modelUsage` half of the union (TS2339).
      const totals = models.length > 0
        ? models.reduce((acc, m) => ({ input: acc.input + (modelUsage[m]!.inputTokens ?? 0), output: acc.output + (modelUsage[m]!.outputTokens ?? 0), cached: acc.cached + (modelUsage[m]!.cacheReadInputTokens ?? 0), cacheWrite: acc.cacheWrite + (modelUsage[m]!.cacheCreationInputTokens ?? 0) }), { input: 0, output: 0, cached: 0, cacheWrite: 0 })
        : { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 };
      state.usage = { inputTokens: totals.input, outputTokens: totals.output, cachedInputTokens: totals.cached, cacheWriteTokens: totals.cacheWrite, model: models.length > 1 ? "mixed" : (models[0] ?? state.model), provider: "anthropic" };
```
`apps/server/src/adapters/claude-local/parse.test.ts`: the `expect(r.usage).toEqual({ … })` in the streamed-usage case had `cacheWriteTokens: 0` from Task 2 Step 4's shim; now it carries the real numbers. `__fixtures__/stream.jsonl`'s `result` record has a `modelUsage` entry (so the `reduce` half is the one under test) with `inputTokens` 900, `outputTokens` 80, `cacheReadInputTokens` 300 and `cacheCreationInputTokens` 300: the case becomes `inputTokens: 900, outputTokens: 80, cachedInputTokens: 300, cacheWriteTokens: 300` — 900 + 300 is the 1200 it asserted before the split, so it still covers the same bytes. The fixture needs no edit, and the test count does not move. `codex_local`'s parser, the fake adapter and the HTTP adapter keep the explicit `cacheWriteTokens: 0` Task 2 Step 4 gave them — those providers report no cache writes, and the field is required on the inferred type, so there is no default to leave.

- [ ] **Step 4: The cost service**

`apps/server/src/services/costs.ts`:
```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import { priceUsage, utcWindow, type Actor, type BudgetScopeKind, type CostBreakdown, type CostBreakdownBy, type CostEvent, type CostEventCreate, type CostSummary, type TaskCost } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/cost-events";
import { findTask } from "../repos/tasks";
import { insertReceipt, markComplete, nextSequence } from "../repos/usage-receipts";
import { findWake } from "../repos/wakes";
import type { RunService } from "../runtime/runs";
import type { RunRow } from "../repos/runs";

export interface CostServiceDeps {
  db: Database;
  log: Logger;
  runs: Pick<RunService, "onFinished" | "onUsage" | "attachBilling">;
}

/** The window a cost query defaults to: the current UTC month to date (the budgets' default window too). */
export const defaultRange = (now = new Date()) => ({ from: utcWindow("month", now).start, to: now });

export function createCostService(deps: CostServiceDeps) {
  const { db } = deps;

  /**
   * Who the run is billed to when the breakdown is grouped by person. Inventory A2's costs row lists a by-user
   * breakdown, and Paperclip resolves a "responsible user" during admission; this is that resolution, in order:
   * the task's user assignee (whose work this is), then the user who asked for the wake. An agent-assigned task woken
   * by a timer has nobody responsible, and the event is unattributed — `key: null`, which the web names from `en.json`.
   */
  async function responsibleUserFor(tx: Executor, run: RunRow): Promise<string | null> {
    if (run.taskId) {
      const task = await findTask(tx, run.companyId, run.taskId);
      if (task?.assigneeKind === "user" && task.assigneeId) return task.assigneeId;
    }
    if (run.wakeId) {
      const wake = await findWake(tx, run.wakeId);
      if (wake?.requestedByKind === "user" && wake.requestedById) return wake.requestedById;
    }
    return null;
  }

  /** One event per run, keyed `run:<id>`: a replayed finish, a retried transaction, or a double listener books nothing twice. */
  async function book(tx: Executor, input: { companyId: string; agentId: string | null; taskId: string | null; projectId: string | null; runId: string | null; responsibleUserId: string | null; idempotencyKey: string; occurredAt: Date; usage: Parameters<typeof priceUsage>[0] }): Promise<{ event: CostEvent; inserted: boolean }> {
    const priced = priceUsage(input.usage);
    const { row, inserted } = await repo.insertCostEvent(tx, {
      id: newId(),
      companyId: input.companyId,
      agentId: input.agentId,
      taskId: input.taskId,
      projectId: input.projectId,
      runId: input.runId,
      responsibleUserId: input.responsibleUserId,
      idempotencyKey: input.idempotencyKey,
      provider: input.usage.provider ?? "unknown",
      model: input.usage.model ?? "unknown",
      inputTokens: input.usage.inputTokens,
      cachedInputTokens: input.usage.cachedInputTokens,
      cacheWriteTokens: input.usage.cacheWriteTokens,
      outputTokens: input.usage.outputTokens,
      costCents: String(priced.costCents),
      status: priced.status,
      pricingVersion: priced.pricing?.version ?? null,
      pricing: priced.pricing ? { ...priced.pricing } : null,
      occurredAt: input.occurredAt,
    });
    return { event: repo.toCostEvent(row), inserted };
  }

  const service = {
    /**
     * Every finished run books exactly one event, from the usage the adapter reported (or nothing when it reported
     * none). Registered as an in-transaction `onFinished` listener and therefore writes on the finish's own `tx`: the
     * ledger row and the run row commit together, so the ledger can never drift from the runs it bills. It only
     * writes — the budget evaluation that reads this row back is a post-commit listener (Decisions).
     */
    async onRunFinished(run: RunRow, tx: Executor): Promise<CostEvent | null> {
      const usage = run.usage;
      if (!usage && run.costCents === null) return null;
      const { event } = await book(tx, {
        companyId: run.companyId,
        agentId: run.agentId,
        taskId: run.taskId,
        projectId: run.taskId ? ((await findTask(tx, run.companyId, run.taskId))?.projectId ?? null) : null,
        runId: run.id,
        responsibleUserId: await responsibleUserFor(tx, run),
        idempotencyKey: `run:${run.id}`,
        occurredAt: run.finishedAt ?? new Date(),
        usage: {
          provider: usage?.provider ?? null,
          model: usage?.model ?? run.model ?? null,
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          cachedInputTokens: usage?.cachedInputTokens ?? 0,
          cacheWriteTokens: usage?.cacheWriteTokens ?? 0,
          reportedCostCents: run.costCents,
        },
      });
      await markComplete(tx, run.companyId, run.id);
      return event;
    },

    /** The receipt is evidence, not accounting: the ledger is booked once at finish. */
    async onUsageEvent(run: RunRow, data: Record<string, unknown>): Promise<void> {
      await insertReceipt(db, { id: newId(), companyId: run.companyId, runId: run.id, sequence: await nextSequence(db, run.id), receipt: data, complete: false });
    },

    async billedFor(runIds: readonly string[]): Promise<Map<string, number>> {
      return repo.sumByRun(db, runIds);
    },

    /** A manual event is the operator's own: they are the responsible person on the by-person breakdown. */
    async create(companyId: string, input: CostEventCreate, by: Actor): Promise<CostEvent> {
      const { event, inserted } = await book(db, {
        companyId,
        agentId: input.agentId,
        taskId: input.taskId,
        projectId: input.taskId ? ((await findTask(db, companyId, input.taskId))?.projectId ?? null) : null,
        runId: null,
        responsibleUserId: by.kind === "user" ? by.id : null,
        idempotencyKey: input.idempotencyKey ?? `manual:${newId()}`,
        occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
        usage: { provider: input.provider, model: input.model, inputTokens: input.inputTokens, outputTokens: input.outputTokens, cachedInputTokens: input.cachedInputTokens, cacheWriteTokens: input.cacheWriteTokens, reportedCostCents: input.costCents },
      });
      if (!inserted) throw new ConflictError("A cost event with that key already exists", { idempotencyKey: input.idempotencyKey });
      return event;
    },

    async list(companyId: string, range: { from?: string | undefined; to?: string | undefined }): Promise<{ items: CostEvent[] }> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { items: (await repo.listCostEvents(db, companyId, window, 500)).map(repo.toCostEvent) };
    },

    async summary(companyId: string, range: { from?: string | undefined; to?: string | undefined }): Promise<CostSummary> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { ...(await repo.sumCostEvents(db, companyId, window.from, window.to)), from: window.from.toISOString(), to: window.to.toISOString() };
    },

    async breakdown(companyId: string, by: CostBreakdownBy, range: { from?: string | undefined; to?: string | undefined }): Promise<CostBreakdown> {
      const window = range.from || range.to ? { from: new Date(range.from ?? 0), to: new Date(range.to ?? Date.now()) } : defaultRange();
      return { by, from: window.from.toISOString(), to: window.to.toISOString(), rows: await repo.breakdownCostEvents(db, companyId, by, window.from, window.to) };
    },

    /** The task and its subtasks, so a parent shows what the whole branch cost. */
    async forTask(companyId: string, taskId: string): Promise<TaskCost> {
      if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { taskId });
      return { taskId, ...(await repo.sumForTaskSubtree(db, companyId, taskId)) };
    },

    /** Admission reads the ledger for its daily cap, never `runs.cost_cents`. */
    spentCentsForAgentToday(agentId: string, now = new Date()): Promise<number> {
      const day = utcWindow("day", now);
      return repo.sumForAgentInWindow(db, agentId, day.start, day.end);
    },

    /**
     * What one budget scope has spent in one window, with the unpriced count that scope's policy needs (Task 7's
     * `observe` and `checkAdmission` are its only callers). It takes an `Executor` rather than using `db`, because
     * admission runs inside the scheduler's claim transaction and must see that transaction's own holds.
     */
    spentCentsInWindowForScope(
      tx: Executor,
      companyId: string,
      scope: { scopeKind: BudgetScopeKind; scopeId: string },
      from: Date,
      to: Date,
    ): Promise<{ costCents: number; unpricedEventCount: number }> {
      return repo.sumInWindowForScope(tx, companyId, scope, from, to);
    },
  };

  // In-transaction: the ledger row commits with the run row. The budget re-evaluation that reads it back is
  // registered on `afterFinished` by the budget service (Task 7), never here.
  deps.runs.onFinished(async (run, tx) => void (await service.onRunFinished(run, tx)));
  deps.runs.onUsage((run, data) => service.onUsageEvent(run, data));
  deps.runs.attachBilling((runIds) => service.billedFor(runIds));
  return service;
}

export type CostService = ReturnType<typeof createCostService>;
```

`apps/server/src/services/activity.ts`: `sumCompanyCostCentsInWindow` is replaced by `costs.summary` over the UTC day, so the hub's "today" tile and the Costs page can never disagree. `ActivityServiceDeps` gains `costs: Pick<CostService, "summary">` and the `today.costCents` line becomes `Math.round((await deps.costs.summary(companyId, { from: window.start.toISOString(), to: window.end.toISOString() })).costCents)`.

- [ ] **Step 5: The routes**

`apps/server/src/routes/costs.ts` registers, all operator-only:
- `GET /api/v1/companies/{companyId}/cost-events` (query `CostRangeQuery`) → `{ items: CostEvent[] }`
- `POST /api/v1/companies/{companyId}/cost-events` (`CostEventCreate`) → 201 `CostEvent`, 400 on a `run:` key (the schema refuses it), 409 on a duplicate key. The handler is `deps.costs.create(companyId, c.req.valid("json"), await deps.currentActor(c))`, so the event's responsible person is the operator who posted it.
- `GET /api/v1/companies/{companyId}/costs/summary` (query `CostRangeQuery`) → `CostSummary`
- `GET /api/v1/companies/{companyId}/costs/breakdown` (query `CostRangeQuery.extend({ by: CostBreakdownBy })`) → `CostBreakdown`
- `GET /api/v1/companies/{companyId}/tasks/{id}/cost` → `TaskCost`

`app.ts` builds `const costs = createCostService({ db: deps.db, log: deps.log, runs });` right after `runs` (so the listeners are attached before any run can finish), passes it to `createActivityService`, and registers `costRoutes({ costs })`.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: **server baseline + 32** (costs 5 on top of Task 5's 27); the P2 activity test still passes (its one finished run now books an event and the tile reads the same number); typecheck exits 0.

- [ ] **Step 6: Commit**

```bash
git add apps/server
git commit -m "feat(server): usage receipts, the priced cost ledger, run billing, and cost summaries"
```

---

### Task 7: Budgets — policies, reservations at admission, incidents, and pause propagation

**Files:**
- Create: `apps/server/src/repos/budget-policies.ts`, `budget-reservations.ts`, `budget-incidents.ts`, `apps/server/src/services/budgets.ts`, `apps/server/src/routes/budgets.ts`
- Modify: `apps/server/src/runtime/admission.ts` (two fields, two lines), `apps/server/src/runtime/scheduler.ts` (the snapshot and `budgets.hold`), `apps/server/src/runtime/index.ts` (`RuntimeDeps.services` gains `budgets` and `costs`; the return exposes them — written out in Task 9 Step 3b), `apps/server/src/services/agents.ts` (`pause` / `resume` take a reason), `apps/server/src/repos/agents.ts` (`AgentChanges.pauseReason`), `apps/server/src/repos/projects.ts` and `repos/companies.ts` (`setPauseReason`), `apps/server/src/routes/agents.ts` (the pause route), `apps/server/src/services/projects.ts` and `companies.ts` (`pauseReason` in the mapping), `apps/server/src/app.ts`, `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/runtime/admission.test.ts` (extend), `apps/server/src/services/budgets.test.ts`, `apps/server/src/routes/budgets.test.ts`

- [ ] **Step 1: Write the failing tests**

Add to `apps/server/src/runtime/admission.test.ts` (it builds a snapshot through a `base()` helper; give the two new fields defaults there: `budget: null`, `agent: { …, pauseReason: null }`):
```ts
  it("answers a budget hard stop with budget_hard_stop and keeps the wake", () => {
    const decision = decideAdmission(base({ budget: { code: "budget_hard_stop", params: { scope: "Writer", window: "month" } } }));
    expect(decision).toEqual({ kind: "refuse", code: "budget_hard_stop", params: { agent: "Writer", scope: "Writer", window: "month" }, keep: true, agentLevel: true });
  });

  it("answers a reservation that would exceed the budget, and unpriced usage under block", () => {
    expect(decideAdmission(base({ budget: { code: "budget_would_exceed", params: { scope: "Acme", window: "month" } } })).code).toBe("budget_would_exceed");
    expect(decideAdmission(base({ budget: { code: "budget_unpriced", params: { scope: "Acme", window: "month" } } })).code).toBe("budget_unpriced");
  });

  it("an agent paused for budget answers budget_hard_stop, not agent_paused", () => {
    const paused = base({ agent: { ...base({}).agent, status: "paused", pauseReason: "budget" } });
    expect(decideAdmission(paused)).toMatchObject({ code: "budget_hard_stop", keep: true, agentLevel: true });
    const manual = base({ agent: { ...base({}).agent, status: "paused", pauseReason: "manual" } });
    expect(decideAdmission(manual)).toMatchObject({ code: "agent_paused", keep: false });
  });

  it("checks the daily cost cap before the budget, so the cap's sentence wins when both apply", () => {
    const both = base({ agent: { ...base({}).agent, heartbeat: { ...base({}).agent.heartbeat, maxDailyCostCents: 100 } }, costTodayCents: 500, budget: { code: "budget_hard_stop", params: {} } });
    expect(decideAdmission(both).code).toBe("daily_cost_cap");
  });
```

`apps/server/src/routes/budgets.test.ts`:
```ts
import { createCompany, createProject, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("budgets", () => {
  it("upserts one policy per scope and window, and deactivates it at zero", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const created = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000 });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ scopeKind: "agent", scopeName: "Writer", windowKind: "month", amountCents: 1000, warnPercent: 80, hardStopEnabled: true, state: "ok", observedCents: 0, heldCents: 0, pausedForBudget: false });
    const again = await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 2000 });
    expect((await again.json()).amountCents).toBe(2000);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).policies as unknown[])).toHaveLength(1);
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 0 });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).policies as { isActive: boolean }[])[0]!.isActive).toBe(false);
    expect((await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, warnPercent: 100 })).status).toBe(400);
  });

  it("warns at the warn percent and hard-stops at the limit, pausing the agent for budget", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 600, warnPercent: 50 });
    // One run of 500 cents: over 50% of 600, under the limit.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    let overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(overview.policies[0]).toMatchObject({ state: "warning", observedCents: 500 });
    expect(overview.incidents).toHaveLength(1);
    expect(overview.incidents[0]).toMatchObject({ thresholdKind: "warn", status: "open" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("active");

    // A second run crosses it: the agent is paused for budget and a hard incident is open.
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    expect(overview.policies[0]).toMatchObject({ state: "hard_stop", pausedForBudget: true });
    expect(overview.incidents.filter((i: { thresholdKind: string }) => i.thresholdKind === "hard")).toHaveLength(1);
    expect(overview.pausedAgentCount).toBe(1);
    const paused = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json();
    expect(paused).toMatchObject({ status: "paused", pauseReason: "budget" });
  });

  it("keeps the agent paused, or raises the budget and resumes it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const hard = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string; suggestedAmountCents: number }[]).find((i) => i.thresholdKind === "hard")!;
    // observed 500 + 25% = 625 → the next whole dollar, 700.
    expect(hard.suggestedAmountCents).toBe(700);

    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${hard.id}/resolve`, { action: "keep_paused" })).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");

    // Raising it resumes the agent and closes the incident.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
    const second = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).incidents as { id: string; thresholdKind: string; status: string }[]).find((i) => i.thresholdKind === "hard" && i.status === "open")!;
    const resolved = await ctx.request("POST", `/api/v1/companies/${company.id}/budget-incidents/${second.id}/resolve`, { action: "raise_budget_and_resume", amountCents: 5000 });
    expect(await resolved.json()).toMatchObject({ status: "resolved", resolution: "raise_budget_and_resume" });
    const resumed = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json();
    expect(resumed).toMatchObject({ status: "active", pauseReason: null });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).policies as { amountCents: number }[])[0]!.amountCents).toBe(5000);
  });

  it("a manual pause survives a budget resume, and the pause route is the only way to pause", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/pause`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).pauseReason).toBe("manual");
    // P2 refuses `PATCH { status: "paused" }` with 400; the route is the only door.
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { status: "paused" })).status).toBe(400);
    // A budget resume never lifts a manual pause.
    await ctx.runtime.agents.resume(company.id, agent.id, { onlyPauseReason: "budget" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");
  });

  it("holds a reservation at admission, refuses the wake when the hold would exceed the budget, and releases it when the run ends", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, reservationCents: 400 });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json();
    // The run has finished in the fake, so the hold is settled and the ledger carries the actual.
    expect(overview.policies[0].heldCents).toBe(0);
    expect(overview.policies[0].observedCents).toBeGreaterThan(0);

    // With almost no budget left, the next wake is refused before a run exists.
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: Math.ceil(overview.policies[0].observedCents) + 10, reservationCents: 400 });
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual", taskId: task.id });
    await ctx.runtime.tick();
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("budget_would_exceed");
  });

  it("pauses the project and the company when their own budget is spent", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
    const project = (await createProject(ctx, company.id, { name: "Site" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Work", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const elsewhere = (await createTask(ctx, company.id, { title: "Other work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "project", scopeId: project.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/projects/${project.id}`)).json()).pauseReason).toBe("budget");
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()).pausedProjectCount)).toBe(1);
    // A project's incident covers that project's tasks and nothing else: the task in no project is untouched.
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${elsewhere.id}`)).json()).blockedReason).toBeNull();
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- budgets admission`
Expected: FAIL: the budget routes are 404 and `decideAdmission` knows no `budget` field.

- [ ] **Step 2: Admission — two fields and two lines**

`apps/server/src/runtime/admission.ts`:
```ts
export interface AdmissionSnapshot {
  agent: { id: string; name: string; status: string; pausedAt: Date | null; /** Why it is paused: the operator's hand, or a budget hard stop (which answers a different sentence). */ pauseReason: "manual" | "budget" | null; lastError: string | null; harness: AgentHarness | null; heartbeat: HeartbeatPolicy };
  …
  costTodayCents: number;
  /** From `budgets.checkAdmission`: the first covering policy that refuses, or null. Loaded under the claim lock. */
  budget: { code: Extract<BlockedReasonCode, "budget_hard_stop" | "budget_would_exceed" | "budget_unpriced">; params: BlockedReasonParams } | null;
  …
}
```
and in `decideAdmission`, the paused line gains the budget branch and one line goes after the daily cost cap:
```ts
  if (s.agent.status === "paused" || s.agent.pausedAt) {
    // A budget hard stop reads as a budget stop, with the two buttons the incident offers, not as "resume the agent".
    if (s.agent.pauseReason === "budget") return { kind: "refuse", code: "budget_hard_stop", params: { ...agentParams, scope: s.agent.name, window: "month" }, keep: true, agentLevel: true };
    return { kind: "refuse", code: "agent_paused", params: agentParams, keep: false, agentLevel: true };
  }
```
```ts
  if (policy.maxDailyCostCents !== null && s.costTodayCents >= policy.maxDailyCostCents) return { kind: "refuse", code: "daily_cost_cap", params: agentParams, keep: true, agentLevel: true };
  // The caps are the agent's own policy and are checked first, so their sentence wins when both apply.
  if (s.budget) return { kind: "refuse", code: s.budget.code, params: { ...agentParams, ...s.budget.params }, keep: true, agentLevel: true };
```
A refused budget wake keeps `keep: true` with no `notBefore`, so it waits for the next tick or the finalizer's kick — exactly what `slot_full` does, and what resolving the incident makes moot.

`apps/server/src/runtime/scheduler.ts`: the snapshot gains `pauseReason: agent.pauseReason`, `costTodayCents` now reads the ledger (`await deps.costs.spentCentsForAgentToday(agent.id, now)`), and `budget: await deps.budgets.checkAdmission(tx, { companyId: wake.companyId, agentId: agent.id, projectId: taskSnapshot?.projectId ?? null })` (the task snapshot gains `projectId`). `SchedulerDeps` gains `budgets: Pick<BudgetService, "checkAdmission" | "hold">` and `costs: Pick<CostService, "spentCentsForAgentToday">`. In `admitOne`, one line right after the run row exists:
```ts
    const run = await deps.runs.create(tx, { … });
    // The reservation exists before the process does, so two wakes admitted in the same tick cannot both fit in the last of the budget.
    await deps.budgets.hold(tx, run.id, { companyId: wake.companyId, agentId: agent.id, projectId: taskSnapshot?.projectId ?? null });
```

- [ ] **Step 3: The three repositories**

`apps/server/src/repos/budget-policies.ts`:
```ts
import { and, asc, eq, or } from "drizzle-orm";
import { budgetPolicies, type Executor } from "@hindsight-os/db";
import type { BudgetPolicy, BudgetScopeKind, BudgetWindowKind, UnpricedUsagePolicy } from "@hindsight-os/shared";

export type PolicyRow = typeof budgetPolicies.$inferSelect;
export type NewPolicyRow = typeof budgetPolicies.$inferInsert;

/** The stored half of a `BudgetPolicy`. The service adds the window, the observed and held amounts, the state, and the scope's name. */
export type BudgetPolicyBase = Omit<BudgetPolicy, "scopeName" | "observedCents" | "heldCents" | "unpricedEventCount" | "windowStart" | "windowEnd" | "state" | "pausedForBudget">;

export const toBudgetPolicyBase = (row: PolicyRow): BudgetPolicyBase => ({
  id: row.id,
  companyId: row.companyId,
  scopeKind: row.scopeKind as BudgetScopeKind,
  scopeId: row.scopeId,
  windowKind: row.windowKind as BudgetWindowKind,
  amountCents: row.amountCents,
  reservationCents: row.reservationCents,
  warnPercent: row.warnPercent,
  hardStopEnabled: row.hardStopEnabled,
  unpricedUsagePolicy: row.unpricedUsagePolicy as UnpricedUsagePolicy,
  isActive: row.isActive,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** One policy per (company, scope, window): a second save edits the first, and the service passes `isActive: amountCents > 0`. */
export async function upsertPolicy(db: Executor, row: NewPolicyRow & { isActive: boolean }): Promise<PolicyRow> {
  const [upserted] = await db
    .insert(budgetPolicies)
    .values(row)
    .onConflictDoUpdate({
      target: [budgetPolicies.companyId, budgetPolicies.scopeKind, budgetPolicies.scopeId, budgetPolicies.windowKind],
      set: {
        amountCents: row.amountCents,
        reservationCents: row.reservationCents,
        warnPercent: row.warnPercent,
        hardStopEnabled: row.hardStopEnabled,
        unpricedUsagePolicy: row.unpricedUsagePolicy,
        isActive: row.isActive,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!upserted) throw new Error("upsert into budget_policies returned no row");
  return upserted;
}

export async function findPolicy(db: Executor, companyId: string, id: string): Promise<PolicyRow | null> {
  const [row] = await db.select().from(budgetPolicies).where(and(eq(budgetPolicies.companyId, companyId), eq(budgetPolicies.id, id))).limit(1);
  return row ?? null;
}

/** `asc(scopeKind)` is the enum's own order — company, project, agent — so a list reads outermost first. */
export async function listPolicies(db: Executor, companyId: string, scope: { scopeKind?: BudgetScopeKind | undefined; scopeId?: string | undefined }): Promise<PolicyRow[]> {
  const conditions = [eq(budgetPolicies.companyId, companyId)];
  if (scope.scopeKind) conditions.push(eq(budgetPolicies.scopeKind, scope.scopeKind));
  if (scope.scopeId) conditions.push(eq(budgetPolicies.scopeId, scope.scopeId));
  return db.select().from(budgetPolicies).where(and(...conditions)).orderBy(asc(budgetPolicies.scopeKind), asc(budgetPolicies.createdAt), asc(budgetPolicies.id));
}

/**
 * The active policies whose scope covers one run: the company, the run's project when it has one, and its agent.
 * `checkAdmission` and `hold` both read exactly this, so a reservation is never held against a policy admission
 * ignored. The company row needs no `scopeId` match — `companyId` has already narrowed it to one company.
 */
export async function listCovering(db: Executor, companyId: string, scope: { agentId: string; projectId: string | null }): Promise<PolicyRow[]> {
  const agentScope = and(eq(budgetPolicies.scopeKind, "agent"), eq(budgetPolicies.scopeId, scope.agentId));
  const covers = scope.projectId
    ? or(eq(budgetPolicies.scopeKind, "company"), and(eq(budgetPolicies.scopeKind, "project"), eq(budgetPolicies.scopeId, scope.projectId)), agentScope)
    : or(eq(budgetPolicies.scopeKind, "company"), agentScope);
  return db
    .select()
    .from(budgetPolicies)
    .where(and(eq(budgetPolicies.companyId, companyId), eq(budgetPolicies.isActive, true), covers))
    .orderBy(asc(budgetPolicies.scopeKind), asc(budgetPolicies.id));
}
```

`apps/server/src/repos/budget-reservations.ts`:
```ts
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { budgetReservations, runs, type Executor } from "@hindsight-os/db";

export type ReservationRow = typeof budgetReservations.$inferSelect;

/** `onConflictDoNothing` on (policy, run): a retried claim transaction never holds the same budget twice. */
export async function insertReservation(db: Executor, row: typeof budgetReservations.$inferInsert): Promise<void> {
  await db.insert(budgetReservations).values(row).onConflictDoNothing({ target: [budgetReservations.policyId, budgetReservations.runId] });
}

/** What one policy is holding right now. `amount_cents` is an `integer` column, so the sum casts to a number, unlike the `numeric` ledger. */
export async function sumHeld(db: Executor, policyId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${budgetReservations.amountCents}), 0)::int` })
    .from(budgetReservations)
    .where(and(eq(budgetReservations.policyId, policyId), eq(budgetReservations.state, "held")));
  return row?.total ?? 0;
}

/** The run finished and its actual is in the ledger: the hold becomes a settlement. Only `held` rows move, so a replay is a no-op. */
export async function settleForRun(db: Executor, runId: string): Promise<number> {
  const rows = await db
    .update(budgetReservations)
    .set({ state: "settled", settledAt: new Date() })
    .where(and(eq(budgetReservations.runId, runId), eq(budgetReservations.state, "held")))
    .returning({ id: budgetReservations.id });
  return rows.length;
}

/** The supervisor's drain (Task 9): a hold whose run is terminal and which was never settled, because the process died between the two. */
export async function releaseForRun(db: Executor, runId: string): Promise<number> {
  const rows = await db
    .update(budgetReservations)
    .set({ state: "released", settledAt: new Date() })
    .where(and(eq(budgetReservations.runId, runId), eq(budgetReservations.state, "held")))
    .returning({ id: budgetReservations.id });
  return rows.length;
}

/** Held rows whose run is already terminal, oldest first. `scheduled_retry` is not terminal: that run will spend the hold. */
export async function listHeldForTerminalRuns(db: Executor, limit: number): Promise<{ runId: string; policyId: string; companyId: string }[]> {
  return db
    .select({ runId: budgetReservations.runId, policyId: budgetReservations.policyId, companyId: budgetReservations.companyId })
    .from(budgetReservations)
    .innerJoin(runs, eq(runs.id, budgetReservations.runId))
    .where(and(eq(budgetReservations.state, "held"), inArray(runs.status, ["completed", "failed", "cancelled"])))
    .orderBy(asc(budgetReservations.createdAt))
    .limit(limit);
}
```

`apps/server/src/repos/budget-incidents.ts`:
```ts
import { and, asc, eq, type SQL } from "drizzle-orm";
import { budgetIncidents, type Executor } from "@hindsight-os/db";
import type { BudgetIncident, BudgetScopeKind, BudgetWindowKind } from "@hindsight-os/shared";

export type IncidentRow = typeof budgetIncidents.$inferSelect;
export type NewIncidentRow = typeof budgetIncidents.$inferInsert;

/** The stored half of a `BudgetIncident`; the service adds the scope's name and the amount it proposes. */
export type BudgetIncidentBase = Omit<BudgetIncident, "scopeName" | "suggestedAmountCents">;

export const toBudgetIncidentBase = (row: IncidentRow): BudgetIncidentBase => ({
  id: row.id,
  companyId: row.companyId,
  policyId: row.policyId,
  scopeKind: row.scopeKind as BudgetScopeKind,
  scopeId: row.scopeId,
  windowKind: row.windowKind as BudgetWindowKind,
  windowStart: row.windowStart.toISOString(),
  windowEnd: row.windowEnd.toISOString(),
  thresholdKind: row.thresholdKind as "warn" | "hard",
  amountLimitCents: row.amountLimitCents,
  /** `numeric(20, 6)` reads back as a string (Library facts). */
  amountObservedCents: Number(row.amountObservedCents),
  status: row.status as BudgetIncident["status"],
  resolution: row.resolution as BudgetIncident["resolution"],
  resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

/** `onConflictDoNothing` against `budget_incidents_open_unique`: one open incident per policy, window, and threshold, however often a run finishes. */
export async function openIncident(db: Executor, row: NewIncidentRow): Promise<IncidentRow | null> {
  const [inserted] = await db.insert(budgetIncidents).values(row).onConflictDoNothing().returning();
  return inserted ?? null;
}

export async function findIncident(db: Executor, companyId: string, id: string): Promise<IncidentRow | null> {
  const [row] = await db.select().from(budgetIncidents).where(and(eq(budgetIncidents.companyId, companyId), eq(budgetIncidents.id, id))).limit(1);
  return row ?? null;
}

/** Oldest first, so the inbox's age order and this list agree. */
export async function listOpenIncidents(db: Executor, companyId: string): Promise<IncidentRow[]> {
  return db
    .select()
    .from(budgetIncidents)
    .where(and(eq(budgetIncidents.companyId, companyId), eq(budgetIncidents.status, "open")))
    .orderBy(asc(budgetIncidents.createdAt), asc(budgetIncidents.id));
}

/** The operator answered the one question; the row is the record of which answer. */
export async function resolveIncident(db: Executor, id: string, resolution: "keep_paused" | "raise_budget_and_resume"): Promise<IncidentRow> {
  const [row] = await db.update(budgetIncidents).set({ status: "resolved", resolution, resolvedAt: new Date() }).where(eq(budgetIncidents.id, id)).returning();
  if (!row) throw new Error("update of budget_incidents returned no row");
  return row;
}
```
(`amountObservedCents` is written as a string by the service — `String(observedCents)` — because the column is `numeric`; it is read back through `Number(...)` in exactly one place, this mapper.)

- [ ] **Step 4: The budget service**

`apps/server/src/services/budgets.ts`:
```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import { utcWindow, type BlockedReasonCode, type BlockedReasonParams, type BudgetIncident, type BudgetIncidentResolve, type BudgetOverview, type BudgetPolicy, type BudgetPolicyUpsert, type BudgetScopeKind } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import * as incidents from "../repos/budget-incidents";
import * as policies from "../repos/budget-policies";
import * as reservations from "../repos/budget-reservations";
import { findCompanyById } from "../repos/companies";
import { findProject } from "../repos/projects";
import type { RunRow } from "../repos/runs";
import { findTask } from "../repos/tasks";
import type { AgentService } from "./agents";
import type { CostService } from "./costs";
import type { RunService } from "../runtime/runs";

export interface BudgetServiceDeps {
  db: Database;
  log: Logger;
  costs: Pick<CostService, "spentCentsInWindowForScope">;
  agents: Pick<AgentService, "pause" | "resume">;
  /** Both finish hooks: `onFinished` settles inside the transaction, `afterFinished` evaluates once it has committed. */
  runs: Pick<RunService, "onFinished" | "afterFinished">;
  /** Project and company pausing lives here rather than in their services: a budget is the only thing that pauses them. */
  setProjectPause(companyId: string, projectId: string, reason: "budget" | null): Promise<void>;
  setCompanyPause(companyId: string, reason: "budget" | null): Promise<void>;
}

/** The amount the inbox proposes when the operator raises a budget: observed + 25%, rounded up to the next dollar, at least a dollar over the limit. */
export function suggestedAmountCents(observed: number, limit: number): number {
  const raised = Math.max(observed * 1.25, limit + 100);
  return Math.ceil(raised / 100) * 100;
}

/** Spent + held against the limit: `ok`, `warning` past the warn percent, `hard_stop` at or over the limit. */
export function stateOf(policy: { amountCents: number; warnPercent: number }, observedCents: number, heldCents: number): "ok" | "warning" | "hard_stop" {
  if (policy.amountCents <= 0) return "ok";
  const total = observedCents + heldCents;
  if (total >= policy.amountCents) return "hard_stop";
  if (total >= (policy.amountCents * policy.warnPercent) / 100) return "warning";
  return "ok";
}

export function createBudgetService(deps: BudgetServiceDeps) {
  const { db } = deps;

  async function scopeName(tx: Executor, companyId: string, scopeKind: BudgetScopeKind, scopeId: string): Promise<string> {
    if (scopeKind === "agent") return (await findAgent(tx, companyId, scopeId))?.name ?? "An agent";
    if (scopeKind === "project") return (await findProject(tx, companyId, scopeId))?.name ?? "A project";
    return (await findCompanyById(tx, companyId))?.name ?? "The company";
  }

  /** What one policy has spent and holds in its current window; the one query every caller shares. */
  async function observe(tx: Executor, row: policies.PolicyRow, now: Date) {
    const window = utcWindow(row.windowKind, now);
    const spent = await deps.costs.spentCentsInWindowForScope(tx, row.companyId, { scopeKind: row.scopeKind, scopeId: row.scopeId }, window.start, window.end);
    return { window, observedCents: spent.costCents, unpricedEventCount: spent.unpricedEventCount, heldCents: await reservations.sumHeld(tx, row.id) };
  }

  /** Whether the scope is already paused for a budget. One query, shared by `evaluate` and `present`. */
  async function pausedForBudget(row: policies.PolicyRow): Promise<boolean> {
    if (row.scopeKind === "agent") return (await findAgent(db, row.companyId, row.scopeId))?.pauseReason === "budget";
    if (row.scopeKind === "project") return (await findProject(db, row.companyId, row.scopeId))?.pauseReason === "budget";
    return (await findCompanyById(db, row.companyId))?.pauseReason === "budget";
  }

  /** Pausing the scope: the agent through its own service (so its runs are cancelled and its wakes refused), the others in place. */
  async function pauseScope(row: policies.PolicyRow): Promise<void> {
    if (row.scopeKind === "agent") await deps.agents.pause(row.companyId, row.scopeId, "budget");
    else if (row.scopeKind === "project") await deps.setProjectPause(row.companyId, row.scopeId, "budget");
    else await deps.setCompanyPause(row.companyId, "budget");
  }

  /** Resuming lifts only a budget pause: an agent the operator paused by hand stays paused. */
  async function resumeScope(row: policies.PolicyRow): Promise<void> {
    if (row.scopeKind === "agent") await deps.agents.resume(row.companyId, row.scopeId, { onlyPauseReason: "budget" });
    else if (row.scopeKind === "project") await deps.setProjectPause(row.companyId, row.scopeId, null);
    else await deps.setCompanyPause(row.companyId, null);
  }

  /**
   * After every booked cost, and only once that cost has committed: open the warn or hard incident, and pause on a
   * hard stop. Never called inside a finish transaction — `pauseScope` cancels the agent's other runs, which locks run
   * rows (Decisions).
   */
  async function evaluate(row: policies.PolicyRow, now: Date): Promise<void> {
    if (!row.isActive || row.amountCents <= 0) return;
    const { window, observedCents, heldCents } = await observe(db, row, now);
    const state = stateOf(row, observedCents, heldCents);
    if (state === "ok") return;
    const thresholdKind = state === "hard_stop" ? ("hard" as const) : ("warn" as const);
    await incidents.openIncident(db, {
      id: newId(),
      companyId: row.companyId,
      policyId: row.id,
      scopeKind: row.scopeKind,
      scopeId: row.scopeId,
      windowKind: row.windowKind,
      windowStart: window.start,
      windowEnd: window.end,
      thresholdKind,
      amountLimitCents: row.amountCents,
      amountObservedCents: String(observedCents),
    });
    // Already paused for this budget: pausing again would cancel runs that are already cancelled, and a cancel is
    // itself a finish, so the second pass is also what keeps the cascade of finishes from re-entering forever.
    if (state === "hard_stop" && row.hardStopEnabled && !(await pausedForBudget(row))) {
      await pauseScope(row);
      deps.log.warn("budget hard stop", { companyId: row.companyId, scopeKind: row.scopeKind, scopeId: row.scopeId, observedCents, amountCents: row.amountCents });
    }
  }

  const service = {
    /**
     * The admission gate, pure of side effects: the first covering policy that cannot take this run.
     * `observed + held + reservation > amount` refuses with `budget_would_exceed`; at or over the limit it is
     * `budget_hard_stop`; unpriced events in the window under `block` are `budget_unpriced`.
     */
    async checkAdmission(tx: Executor, input: { companyId: string; agentId: string; projectId: string | null }): Promise<{ code: Extract<BlockedReasonCode, "budget_hard_stop" | "budget_would_exceed" | "budget_unpriced">; params: BlockedReasonParams } | null> {
      const now = new Date();
      for (const row of await policies.listCovering(tx, input.companyId, { agentId: input.agentId, projectId: input.projectId })) {
        if (row.amountCents <= 0) continue;
        const { observedCents, heldCents, unpricedEventCount } = await observe(tx, row, now);
        const params = { scope: await scopeName(tx, input.companyId, row.scopeKind, row.scopeId), window: row.windowKind };
        if (row.unpricedUsagePolicy === "block" && unpricedEventCount > 0) return { code: "budget_unpriced", params };
        if (!row.hardStopEnabled) continue;
        if (observedCents + heldCents >= row.amountCents) return { code: "budget_hard_stop", params };
        if (observedCents + heldCents + row.reservationCents > row.amountCents) return { code: "budget_would_exceed", params };
      }
      return null;
    },

    /** Right after `runs.create`, inside the claim transaction: one held row per covering policy with a reservation. */
    async hold(tx: Executor, runId: string, input: { companyId: string; agentId: string; projectId: string | null }): Promise<number> {
      let held = 0;
      for (const row of await policies.listCovering(tx, input.companyId, { agentId: input.agentId, projectId: input.projectId })) {
        if (!row.isActive || row.reservationCents <= 0) continue;
        await reservations.insertReservation(tx, { id: newId(), companyId: row.companyId, policyId: row.id, runId, agentId: input.agentId, projectId: input.projectId, amountCents: row.reservationCents, state: "held" });
        held += 1;
      }
      return held;
    },

    /**
     * In-transaction half (`runs.onFinished`): the hold becomes the actual, on the finish's own `tx`, beside the
     * `run:<id>` cost event the cost service writes there. Both commit with the run row, so a held reservation can
     * never outlive the run that holds it. Nothing here reads the ledger back and nothing here takes another lock.
     */
    async settleOnFinish(run: RunRow, tx: Executor): Promise<void> {
      await reservations.settleForRun(tx, run.id);
    },

    /**
     * Post-commit half (`runs.afterFinished`): every covering policy is re-evaluated against the ledger row that has
     * just committed. This is the half that must not run inside the finish — `evaluate` can pause the scope, and
     * pausing an agent cancels its other runs, which takes `SELECT … FOR UPDATE` on run rows the finish transaction
     * was still holding, including its own.
     */
    async evaluateAfterFinish(run: RunRow): Promise<void> {
      // A run row carries no project, so a run's project is its task's — the same lookup the cost service does for
      // the ledger row. A run with no task (a heartbeat, a manual wake) is covered by the company policy only.
      const projectId = run.taskId ? ((await findTask(db, run.companyId, run.taskId))?.projectId ?? null) : null;
      for (const row of await policies.listCovering(db, run.companyId, { agentId: run.agentId, projectId })) await evaluate(row, new Date());
    },

    async upsert(companyId: string, input: BudgetPolicyUpsert): Promise<BudgetPolicy> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const row = await policies.upsertPolicy(db, { id: newId(), companyId, ...input, isActive: input.amountCents > 0 });
      return service.present(row, new Date());
    },

    async present(row: policies.PolicyRow, now: Date): Promise<BudgetPolicy> {
      const { window, observedCents, heldCents, unpricedEventCount } = await observe(db, row, now);
      const paused = await pausedForBudget(row);
      return {
        ...policies.toBudgetPolicyBase(row),
        scopeName: await scopeName(db, row.companyId, row.scopeKind, row.scopeId),
        observedCents,
        heldCents,
        unpricedEventCount,
        windowStart: window.start.toISOString(),
        windowEnd: window.end.toISOString(),
        state: stateOf(row, observedCents, heldCents),
        pausedForBudget: Boolean(paused),
      };
    },

    async overview(companyId: string): Promise<BudgetOverview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const now = new Date();
      const rows = await policies.listPolicies(db, companyId, {});
      const presented = [];
      for (const row of rows) presented.push(await service.present(row, now));
      const open = await incidents.listOpenIncidents(db, companyId);
      const incidentViews: BudgetIncident[] = [];
      for (const row of open) {
        const policy = presented.find((p) => p.id === row.policyId);
        incidentViews.push({
          ...incidents.toBudgetIncidentBase(row),
          scopeName: policy?.scopeName ?? (await scopeName(db, companyId, row.scopeKind, row.scopeId)),
          suggestedAmountCents: suggestedAmountCents(Number(row.amountObservedCents), row.amountLimitCents),
        });
      }
      return {
        policies: presented,
        incidents: incidentViews,
        pausedAgentCount: presented.filter((p) => p.scopeKind === "agent" && p.pausedForBudget).length,
        pausedProjectCount: presented.filter((p) => p.scopeKind === "project" && p.pausedForBudget).length,
      };
    },

    /** The one question a budget incident asks, with its two answers. */
    async resolveIncident(companyId: string, id: string, input: BudgetIncidentResolve): Promise<BudgetIncident> {
      const row = await incidents.findIncident(db, companyId, id);
      if (!row) throw new NotFoundError("Budget incident not found", { incidentId: id });
      if (row.status !== "open") throw new ConflictError(`This was already ${row.status}`, { status: row.status });
      const policy = await policies.findPolicy(db, companyId, row.policyId);
      if (!policy) throw new NotFoundError("Budget policy not found", { policyId: row.policyId });
      if (input.action === "raise_budget_and_resume") {
        await policies.upsertPolicy(db, { id: policy.id, companyId, scopeKind: policy.scopeKind, scopeId: policy.scopeId, windowKind: policy.windowKind, amountCents: input.amountCents, reservationCents: policy.reservationCents, warnPercent: policy.warnPercent, hardStopEnabled: policy.hardStopEnabled, unpricedUsagePolicy: policy.unpricedUsagePolicy, isActive: true });
        await resumeScope(policy);
      }
      const resolved = await incidents.resolveIncident(db, id, input.action);
      return { ...incidents.toBudgetIncidentBase(resolved), scopeName: await scopeName(db, companyId, row.scopeKind, row.scopeId), suggestedAmountCents: suggestedAmountCents(Number(row.amountObservedCents), row.amountLimitCents) };
    },

    /**
     * The governance provider: a task carries a budget stall only when an open hard incident actually covers *it* —
     * the whole company, the task's own project, or the agent the task is assigned to. Matching on nothing but
     * `thresholdKind` would stamp `budget_hard_stop` on every task the recompute touched the moment one agent went
     * over its own budget, which is the opposite of one sentence that says why *this* task stopped.
     * `listOpenIncidents` is oldest first, so `find` returns the oldest covering incident, which is the one the
     * inbox row for it is also ordered by.
     */
    async provider(tx: Executor, companyId: string, taskId: string) {
      const task = await findTask(tx, companyId, taskId);
      if (!task) return null;
      const agentId = task.assigneeKind === "agent" ? task.assigneeId : null;
      const covers = (row: incidents.IncidentRow): boolean => {
        if (row.scopeKind === "company") return true;
        if (row.scopeKind === "project") return task.projectId !== null && row.scopeId === task.projectId;
        return agentId !== null && row.scopeId === agentId;
      };
      const open = (await incidents.listOpenIncidents(tx, companyId)).find((row) => row.thresholdKind === "hard" && covers(row));
      if (!open) return null;
      return { code: "budget_hard_stop" as const, params: { scope: await scopeName(tx, companyId, open.scopeKind, open.scopeId), window: open.windowKind }, since: open.createdAt };
    },
  };

  // The two halves, each on its own hook. This split is the Decisions' rule, and it is the whole of it: settle inside
  // the transaction so the ledger cannot drift, evaluate after it commits so a budget is never evaluated inside a finish.
  deps.runs.onFinished((run, tx) => service.settleOnFinish(run, tx));
  deps.runs.afterFinished((run) => service.evaluateAfterFinish(run));
  return service;
}

export type BudgetService = ReturnType<typeof createBudgetService>;
```
One note for the implementer: `costs.spentCentsInWindowForScope(tx, companyId, scope, from, to)` arrives in Task 6, written beside `spentCentsForAgentToday` in the cost service, over `repos/cost-events.ts`'s `sumInWindowForScope`; nothing new is written here.

- [ ] **Step 5: Pause propagation**

`apps/server/src/repos/agents.ts` first, because every write below goes through it and `AgentChanges` has no index signature: a `pauseReason` key on an object literal passed to `repo.updateAgent` is TS2345 until the field exists. `AgentRow` is declared above `AgentChanges` in the same file and `AgentRow["pauseReason"]` is exactly the `pause_reason` enum Task 2 Step 2 added, so the two labels are not spelled a second time here:
```ts
  pausedAt?: Date | null;
  /** Why it is paused: the operator's hand, or a budget hard stop (the two answer different sentences). `null` clears it on resume. */
  pauseReason?: AgentRow["pauseReason"];
```
`updateAgent` itself needs no change — it spreads `changes` into `.set()`, and `pauseReason` maps to `pause_reason`. Under `exactOptionalPropertyTypes` the key is still only ever assigned conditionally, as the comment above `AgentChanges` says; `{ pauseReason: null }` is a value, not an absent key, so the resume below type-checks.

`apps/server/src/services/agents.ts`:
```ts
    /** `reason` distinguishes the operator's pause from a budget hard stop, which answers a different sentence and offers different buttons. */
    async pause(companyId: string, id: string, reason: "manual" | "budget" = "manual"): Promise<Agent> {
      const row = await db.transaction((tx) => pauseWithin(tx, companyId, id, reason));
      await deps.runs.cancelActiveForAgent(companyId, id, reason === "budget" ? "Paused by a budget hard stop" : "Paused by the operator");
      return present(db, row);
    },

    /** `onlyPauseReason` makes a budget resume a no-op on an agent the operator paused by hand. */
    async resume(companyId: string, id: string, options: { onlyPauseReason?: "manual" | "budget" | undefined } = {}): Promise<Agent> {
      return present(db, await db.transaction((tx) => resumeWithin(tx, companyId, id, options)));
    },
```
with the two transaction bodies lifted out of the P2 methods unchanged, except that `pauseWithin` writes `pauseReason: reason`, `resumeWithin` returns the row untouched when `options.onlyPauseReason && current.pauseReason !== options.onlyPauseReason`, and the resume clears `pauseReason: null`.

`pauseWithin` has to write `pauseReason` on P2's early-return branch too — `apps/server/src/services/agents.ts`'s `pause` opens with `if (current.status === "paused") return current;`, so an agent the operator already paused by hand would keep `pauseReason: "manual"` when a hard stop pauses it. Then Step 4's `pausedForBudget(row)` is false forever, the guard it feeds (`state === "hard_stop" && row.hardStopEnabled && !(await pausedForBudget(row))`) never fires, and the cascade it bounds is bounded only by the active-run set shrinking: `pauseScope` on every finish, a cancel per attempt, and each cancel is itself a finish. So on that branch update `pause_reason` and return — the column only, no second `refusePendingWakesForAgent` and no second `blockers.blockAgent`, since the agent is already paused and already blocked:
```ts
      // Already paused: the status does not change, but the reason does, and `pausedForBudget` is what stops the
      // cascade of finishes from re-pausing forever.
      if (current.status === "paused") {
        if (current.pauseReason === reason) return current;
        return (await repo.updateAgent(tx, companyId, id, { pauseReason: reason }))!;
      }
```
The outer `pause` still calls `runs.cancelActiveForAgent` after the transaction either way, which is what the first budget pause of a manually paused agent wants (its runs were already cancelled, and a cancel of nothing is a no-op). The blocker cause stays `agent_paused` for a manual pause and becomes `budget_hard_stop` for a budget one, so the task's sentence matches the admission decision.

`apps/server/src/routes/agents.ts`: the pause route body becomes `z.object({ reason: z.enum(["manual"]).default("manual") })` — the operator can only pause by hand; `budget` is the service's own. `PATCH … { status: "paused" }` keeps failing with 400 (`SettableAgentStatus` is `["active"]`), which is what the budget test asserts.

`apps/server/src/services/projects.ts` and `companies.ts`: `toProject` / `toCompany` already map `pauseReason` (Task 2); add `setPauseReason(companyId, id, reason)` to each repo and wire them into `BudgetServiceDeps.setProjectPause` / `setCompanyPause`.

- [ ] **Step 6: The routes and the wiring**

`apps/server/src/routes/budgets.ts`:
- `GET /api/v1/companies/{companyId}/budgets` (query `BudgetScopeQuery`) → `BudgetOverview`
- `PUT /api/v1/companies/{companyId}/budgets` (`BudgetPolicyUpsert`) → 200 `BudgetPolicy`
- `POST /api/v1/companies/{companyId}/budget-incidents/{id}/resolve` (`BudgetIncidentResolve`) → 200 `BudgetIncident`, 409 when already resolved

`app.ts` builds `const budgets = createBudgetService({ db: deps.db, log: deps.log, costs, agents, runs, setProjectPause, setCompanyPause });` after `costs` and `agents`, passes `budgets` and `costs` into `createRuntime` (and on into the scheduler), registers `budgetRoutes({ budgets })`, and registers the provider: `governance.register((tx, companyId, taskId) => budgets.provider(tx, companyId, taskId));`.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: **server baseline + 42** (budgets 6, admission 4, on top of Task 6's 32); the P2 admission and scheduler suites still pass (the two new snapshot fields default to `null`); typecheck exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/server
git commit -m "feat(server): budget policies, reservations at admission, incidents with keep-paused and raise-and-resume, and budget pauses"
```

---

### Task 8: The decisions inbox on the server

**Files:**
- Modify: `apps/server/src/services/inbox.ts`, `apps/server/src/services/overview.ts`, `apps/server/src/app.ts`, `apps/server/src/routes/inbox.test.ts` (extend; P2's four groups stay)
- Test: `apps/server/src/services/inbox-decisions.test.ts`

- [ ] **Step 1: Write the failing test**

`apps/server/src/services/inbox-decisions.test.ts`:
```ts
import { asAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("the decisions inbox", () => {
  it("lists one row per open approval, pending interaction, quarantined artifact, and budget incident, oldest first", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string; identifier: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [task.id] }, asAgent(agent.apiKey.token));
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token));
    // Under review, so its next comment is quarantined and asks its own one question.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Findings" }, asAgent(agent.apiKey.token));
    await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 100 });
    await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    const kinds = (inbox.decisions as { kind: string }[]).map((d) => d.kind);
    // Four kinds, one list: the order is the order they arrived in, not a ranking by kind.
    expect(kinds).toEqual(["approval", "question", "promotion", "budget_incident"]);
    // Oldest first, and every row carries a code and params, never a sentence the server wrote.
    const since = (inbox.decisions as { since: string }[]).map((d) => Date.parse(d.since));
    expect(since).toEqual([...since].sort((a, b) => a - b));
    expect(inbox.decisions[0]).toMatchObject({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, actions: ["approve", "decline"] });
    expect(inbox.decisions[1]).toMatchObject({ sentence: "confirmation", params: { agent: "Writer", title: "Go?" }, actions: ["answer"] });
    expect(inbox.decisions[2]).toMatchObject({ sentence: "promotion", params: { agent: "Writer", title: "Findings" }, actions: ["publish", "keep_hidden"] });
    expect(inbox.decisions[3]).toMatchObject({ sentence: "budget_incident", actions: ["keep_paused", "raise_budget"] });
    for (const decision of inbox.decisions as Record<string, unknown>[]) {
      expect(Object.values(decision).every((value) => typeof value !== "string" || !String(value).includes(" is "))).toBe(true);
    }
  });

  it("marks a row older than a day with its age in days", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.db.execute(`update hindsight_os.approvals set created_at = now() - interval '3 days' where id = '${approval.id}'`);
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.decisions[0].params.days).toBe(3);
  });

  it("keeps P0's unread state and P2's four task groups beside the decisions, and counts both in the overview", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [theirs.id] }, asAgent(agent.apiKey.token));

    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.items.map((item: { reason: string }) => item.reason)).toEqual(["needs_you", "assigned_to_you"]);
    expect(inbox.unreadCount).toBe(2);
    expect(inbox.decisions).toHaveLength(1);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${company.id}/overview`)).json();
    expect(overview.awaitingYou).toBe(3);
    void mine;
  });

  it("drops a decision as soon as it is answered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/approvals/${approval.id}/approve`, {});
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()).decisions as unknown[])).toHaveLength(0);
  });

  it("uses the hire sentence for a hire approval and offers approve and decline", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, company.id, { role: "ceo" })) as { apiKey: { token: string } };
    await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern" }, asAgent(ceo.apiKey.token));
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json();
    expect(inbox.decisions[0]).toMatchObject({ kind: "approval", sentence: "hire_approval", params: { requester: "CEO", name: "Intern" }, actions: ["approve", "decline"] });
  });
});
```

Also extend `apps/server/src/routes/inbox.test.ts`: every existing assertion stays (the four reasons, the unread flag, the dismiss behaviour) and each `expect(body)` gains `decisions: []` where the whole body is compared.

Run: `pnpm --filter @hindsight-os/server test -- inbox`
Expected: FAIL: `decisions` is `[]` (Task 2's shim) and `awaitingYou` counts only the tasks.

- [ ] **Step 2: Build the decisions**

`apps/server/src/services/inbox.ts` — the P0 and P2 halves are untouched; one function is added and `listForCompany` returns it:
```ts
export interface InboxServiceDeps {
  db: Database;
  /** Read-only views the decisions are built from; each already orders its own rows oldest first. */
  approvals: Pick<ApprovalService, "list" | "get">;
  budgets: Pick<BudgetService, "overview">;
  trust: Pick<TrustService, "promotions">;
}

/** Whole days a row has been waiting; the web appends the aged suffix from `params.days` (Decisions). */
export const daysWaiting = (since: string, now: Date): number => Math.floor((now.getTime() - Date.parse(since)) / 86_400_000);

/** The key under `decisions.sentence.*` and the one or two verbs each kind offers. Codes and params only: no sentence is composed here. */
export async function buildDecisions(deps: InboxServiceDeps, companyId: string, now = new Date()): Promise<InboxDecision[]> {
  const decisions: InboxDecision[] = [];

  for (const approval of (await deps.approvals.list(companyId, "pending")).items) {
    const detail = await deps.approvals.get(companyId, approval.id);
    const requester = await actorLabel(deps.db, companyId, approval.requestedBy);
    const params: BlockedReasonParams =
      approval.kind === "hire_agent"
        ? { requester, name: typeof approval.payload.name === "string" ? approval.payload.name : approval.title }
        : { requester, title: approval.title };
    decisions.push({ kind: "approval", sentence: approval.kind === "hire_agent" ? "hire_approval" : "generic_approval", params, since: approval.createdAt, actions: ["approve", "decline"], approval, tasks: detail.tasks });
  }

  for (const row of await listPendingInteractions(deps.db, companyId)) {
    const interaction = toTaskInteraction(row);
    const task = await findTask(deps.db, companyId, row.taskId);
    if (!task) continue;
    const agent = row.requestedByAgentId ? await findAgent(deps.db, companyId, row.requestedByAgentId) : null;
    const sentence = row.kind === "suggested_tasks" ? "suggested_tasks" : row.kind === "confirmation" || row.kind === "checkbox_confirmation" ? "confirmation" : "question";
    decisions.push({ kind: "question", sentence, params: { agent: agent?.name ?? "An agent", title: row.title, identifier: task.identifier }, since: interaction.createdAt, actions: ["answer"], interaction, task: toTaskSummary(task) });
  }

  for (const incident of (await deps.budgets.overview(companyId)).incidents) {
    decisions.push({ kind: "budget_incident", sentence: "budget_incident", params: { scope: incident.scopeName, window: incident.windowKind }, since: incident.createdAt, actions: ["keep_paused", "raise_budget"], incident });
  }

  for (const promotion of await deps.trust.promotions(companyId)) {
    const task = promotion.taskId ? await findTask(deps.db, companyId, promotion.taskId) : null;
    const agent = await findAgent(deps.db, companyId, promotion.sourceAgentId);
    decisions.push({ kind: "promotion", sentence: "promotion", params: { agent: agent?.name ?? "An agent", title: promotion.title }, since: promotion.since, actions: ["publish", "keep_hidden"], promotion, task: task ? toTaskSummary(task) : null });
  }

  // Oldest first: the thing that has waited longest is the thing to answer next (Decisions).
  decisions.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  // A row that has waited a day or more carries its age; the web reads `params.days` and appends the suffix from en.json.
  return decisions.map((decision) => {
    const days = daysWaiting(decision.since, now);
    return days >= 1 ? ({ ...decision, params: { ...decision.params, days } } as InboxDecision) : decision;
  });
}
```
with `actorLabel(db, companyId, actor)` resolving an agent's name or the user's name (the existing `repos/users.ts` and `repos/agents.ts` readers; a null actor is `"Someone"`). `listForCompany` becomes:
```ts
  async function listForCompany(companyId: string, user: User): Promise<Inbox> {
    const items: InboxItem[] = [];
    for (const row of await listInboxRows(db, companyId, user.id)) {
      const task = toTask(row.task);
      const reason = inboxReason(task, user.id);
      if (reason) items.push({ task, reason, unread: row.unread });
    }
    items.sort(compareInboxItems);
    return { items, unreadCount: items.filter((item) => item.unread).length, decisions: await buildDecisions(deps, companyId) };
  }
```

`apps/server/src/services/overview.ts`: one line.
```ts
        awaitingYou: inboxResult.items.length + inboxResult.decisions.length,
```

`app.ts` builds `inbox` after `approvals`, `budgets`, and `trust`, passing all three in.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: **server baseline + 47** (inbox decisions 5 on top of Task 7's 42); P2's inbox route test still asserts its four groups; typecheck exits 0.

- [ ] **Step 3: Commit**

```bash
git add apps/server
git commit -m "feat(server): the decisions inbox — approvals, questions, budget incidents, and promotions as one aged list"
```

---

### Task 9: The supervisor (P7 slice two)

**Files:**
- Create: `apps/server/src/repos/supervisor-actions.ts`, `apps/server/src/services/supervisor.ts`, `apps/server/src/routes/supervisor.ts`
- Modify: `apps/server/src/runtime/recovery.ts` (`reconcileOrphans(runId?)`), `apps/server/src/runtime/executor.ts` (`isInflight`), `apps/server/src/runtime/runs.ts` (`retryNow` takes `Actor | null`), `apps/server/src/runtime/index.ts` (the late-bound `supervisor` slot), `apps/server/src/repos/task-blockers.ts` (`listOpenBlockersByCause`), `apps/server/src/repos/budget-reservations.ts` (`listHeldForTerminalRuns`), `apps/server/src/services/agent-api.ts` (`forceRelease` takes `Actor | null`), `apps/server/src/app.ts` (the service and the sweep phase), `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/services/supervisor.test.ts`

- [ ] **Step 1: Write the failing test**

`apps/server/src/services/supervisor.test.ts`:
```ts
import { createCompany, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function scene(title = "Stuck") {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  const task = (await createTask(ctx, company.id, { title, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  return { companyId: company.id, agentId: agent.id, taskId: task.id };
}

const blocked = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()).blockedReason;
const actions = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-actions`)).json()).items as { cause: string; action: string; code: string; params: Record<string, unknown> }[]);

describe("the supervisor", () => {
  it("retries an exhausted run once after the cool-down and rewrites the sentence to what it did", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: run.id });
    // Inside the cool-down the supervisor leaves it alone.
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("retry_exhausted");
    // Past it, one retry is scheduled and the sentence says so.
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    expect(await blocked(companyId, taskId)).toMatchObject({ code: "supervisor_retried", params: { agent: "Writer" } });
    expect(await actions(companyId)).toEqual([expect.objectContaining({ cause: "retry_exhausted", action: "retried", code: "supervisor_retried" })]);
    // Once per run chain: a second sweep does nothing more.
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 40 * 60_000));
    expect(await actions(companyId)).toHaveLength(1);
  });

  it("says plainly when its one retry also failed, which is a question for the operator", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: run.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    const retry = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(retry.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed again", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 4, detail: "crashed again" }, runId: retry.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 25 * 60_000));
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_retried_failed");
  });

  it("reconciles an orphan whose run row says running but no process is in this server", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "orphaned", params: { agent: "Writer" }, runId: run.id });
    expect(ctx.runtime.executor.isInflight(run.id)).toBe(false);
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_reconciled");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "orphaned", action: "reconciled", code: "supervisor_reconciled" });
    expect(["failed", "scheduled_retry"]).toContain((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}`)).json()).status);
  });

  it("leaves a run that is really in flight alone", async () => {
    const { companyId, agentId, taskId } = await scene();
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const live = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items[0] as { id: string };
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "orphaned", params: { agent: "Writer" }, runId: live.id });
    expect(ctx.runtime.executor.isInflight(live.id)).toBe(true);
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("orphaned");
    expect(await actions(companyId)).toHaveLength(0);
    void agentId;
  });

  it("force-releases a stranded task and wakes the agent once", async () => {
    const { companyId, agentId, taskId } = await scene();
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "stranded", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_released");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "stranded", action: "released_and_rewoke", code: "supervisor_released" });
    // Once per task: a second sweep adds nothing.
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "stranded", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 60_000));
    expect(await actions(companyId)).toHaveLength(1);
    void agentId;
  });

  it("retries a provider-quota run whose retry time is well past, and waits while it is not", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    const retryAt = new Date(Date.now() + 60_000);
    await ctx.runtime.runs.finish(run.id, { status: "scheduled_retry", exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "provider_quota", failureMessage: "rate limited", result: {}, retryAt });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "provider_quota", params: { agent: "Writer", retryAt: retryAt.toISOString() }, runId: run.id });
    // Still scheduled and not yet overdue: the runtime handles it, the supervisor does not.
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("provider_quota");
    // `retryAt` more than the grace period in the past, and the run is still `scheduled_retry`: the promotion was lost.
    await ctx.runtime.supervisor.sweep(new Date(retryAt.getTime() + 11 * 60_000));
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_quota_cleared");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "provider_quota", action: "waited_and_rewoke", code: "supervisor_quota_cleared" });
  });

  it("releases a held reservation whose run is terminal, and stores no sentence anywhere", async () => {
    const { companyId, agentId, taskId } = await scene();
    await ctx.request("PUT", `/api/v1/companies/${companyId}/budgets`, { scopeKind: "agent", scopeId: agentId, amountCents: 10_000, reservationCents: 200 });
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.budgets.hold(ctx.db, run.id, { companyId, agentId, projectId: null });
    await ctx.runtime.runs.finish(run.id, { status: "cancelled", exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "cancelled", failureMessage: null, result: {} });
    await ctx.db.execute(`update hindsight_os.budget_reservations set state = 'held' where run_id = '${run.id}'`);
    await ctx.runtime.supervisor.sweep(new Date());
    expect(((await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json()).policies as { heldCents: number }[])[0]!.heldCents).toBe(0);
    const rows = await ctx.db.execute("select params from hindsight_os.supervisor_actions");
    for (const row of rows as { params: Record<string, unknown> }[]) expect(Object.values(row.params).some((v) => typeof v === "string" && String(v).includes(" is "))).toBe(false);
  });
});
```

Run: `pnpm --filter @hindsight-os/server test -- supervisor`
Expected: FAIL. `Runtime` is `ReturnType<typeof createRuntime>` and that literal has neither field, so `ctx.runtime.supervisor` and `ctx.runtime.budgets` are `tsc` errors ("Property 'supervisor' does not exist on type …") before they are runtime failures. Step 3b adds both to the literal.

- [ ] **Step 2: The four seams, written out in full**

`apps/server/src/runtime/recovery.ts` — one optional argument, so the supervisor can reconcile exactly one run instead of every running row:
```ts
export function createRecovery(deps: { db: Database; log: Logger; finalizeOrphan(runId: string): Promise<boolean> }) {
  return {
    /** Boot (no argument): every running or queued row. The supervisor (one runId): just that one. */
    async reconcileOrphans(runId?: string): Promise<{ orphaned: number; retried: number; runKeysRevoked: number }> {
      const runKeysRevoked = runId ? 0 : await revokeStaleRunKeys(deps.db);
      if (runKeysRevoked > 0) deps.log.warn("revoked per-run keys left behind by a dead process", { runKeysRevoked });
      const rows = runId ? [{ id: runId }] : await listRunsByStatus(deps.db, ["running", "queued"]);
      let orphaned = 0;
      let retried = 0;
      for (const run of rows) {
        orphaned += 1;
        if (await deps.finalizeOrphan(run.id)) retried += 1;
      }
      if (orphaned > 0 && !runId) deps.log.warn("reconciled orphaned runs after restart", { orphaned, retried });
      return { orphaned, retried, runKeysRevoked };
    },
  };
}
```

`apps/server/src/runtime/executor.ts` — one line on the returned object, next to `drain`:
```ts
    /** Whether this process is actually running the run. A `running` row with no entry here is an orphan. */
    isInflight(runId: string): boolean {
      return inflight.has(runId);
    },
```

`apps/server/src/runtime/runs.ts` — `retryNow` widens its actor so the supervisor can be the author of a retry without impersonating anyone:
```ts
    /** Paperclip's retry_failed_run. `actor` is null when the supervisor retries: the `supervisor_actions` row is the record. */
    async retryNow(companyId: string, id: string, actor: Actor | null): Promise<WakeupResult> {
      const run = await repo.findRun(db, companyId, id);
      if (!run) throw new NotFoundError("Run not found", { runId: id });
      if (run.status !== "scheduled_retry" && run.status !== "failed") throw new ConflictError(`Run is ${run.status}; only a scheduled or failed run can be retried`, { status: run.status });
      // The supervisor's one extra attempt is deliberate, so it is allowed past MAX_ATTEMPTS; the operator's is not.
      if (actor !== null && run.status === "failed" && run.attempt >= MAX_ATTEMPTS) throw new ConflictError("Retries are exhausted for this run; wake the agent for a fresh attempt", { code: "retry_exhausted", attempt: run.attempt });
      if (run.status === "scheduled_retry") {
        await this.finish(id, { status: "failed", exitCode: run.exitCode, signal: run.signal, usage: run.usage, costCents: run.costCents, summary: run.summary, outcome: "failed", effects: run.effects, failureCode: run.failureCode as FailureCode, failureMessage: run.failureMessage, result: { ...(run.result ?? {}), retried: true } });
      }
      const outcome = await deps.wakes.enqueue(null, { companyId, agentId: run.agentId, taskId: run.taskId, reason: "retry", detail: `now:${run.id}`, requestedBy: actor, payload: { retryOfRunId: run.id, attempt: run.attempt + 1 } });
      if (outcome.kind === "refused") return { wake: outcome.wake, run: null, refused: outcome.reason };
      if (outcome.kind === "enqueued" || outcome.kind === "deferred") return { wake: outcome.wake, run: null, refused: null };
      if (outcome.kind === "coalesced") return { wake: outcome.into, run: null, refused: null };
      return { wake: null, run: null, refused: null };
    },
```

`apps/server/src/services/agent-api.ts` — `forceRelease(companyId, taskId, actor: Actor | null, clearAssignee)`: the signature widens and the two writes that used `actor.kind` / `actor.id` become `actor?.kind ?? null` / `actor?.id ?? null` (the activity row's actor columns are already nullable, which is how the blocker service writes its own rows).

- [ ] **Step 3: The repository and the service**

`apps/server/src/repos/supervisor-actions.ts`:
```ts
import { and, count, desc, eq } from "drizzle-orm";
import { supervisorActions, type Executor } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams, SupervisorAction, SupervisorActionKind } from "@hindsight-os/shared";

export type SupervisorActionRow = typeof supervisorActions.$inferSelect;
export type NewSupervisorActionRow = typeof supervisorActions.$inferInsert;

export const toSupervisorAction = (row: SupervisorActionRow): SupervisorAction => ({
  id: row.id,
  companyId: row.companyId,
  taskId: row.taskId,
  runId: row.runId,
  agentId: row.agentId,
  cause: row.cause as BlockedReasonCode,
  action: row.action as SupervisorActionKind,
  code: row.code as BlockedReasonCode,
  params: row.params as BlockedReasonParams,
  createdAt: row.createdAt.toISOString(),
});

export async function insertAction(db: Executor, row: NewSupervisorActionRow): Promise<SupervisorActionRow> {
  const [inserted] = await db.insert(supervisorActions).values(row).returning();
  if (!inserted) throw new Error("insert into supervisor_actions returned no row");
  return inserted;
}

/** Newest first, like every other list in the server. */
export async function listActions(db: Executor, companyId: string, limit = 50): Promise<SupervisorActionRow[]> {
  return db.select().from(supervisorActions).where(eq(supervisorActions.companyId, companyId)).orderBy(desc(supervisorActions.createdAt), desc(supervisorActions.id)).limit(limit);
}

/** The retry bound: at most `MAX_RETRIES_PER_RUN` actions for one cause on one run chain. */
export async function countActionsForRun(db: Executor, runId: string, cause: BlockedReasonCode): Promise<number> {
  const [row] = await db.select({ n: count() }).from(supervisorActions).where(and(eq(supervisorActions.runId, runId), eq(supervisorActions.cause, cause)));
  return row?.n ?? 0;
}

/** The release bound: at most `MAX_RELEASES_PER_TASK` actions for one cause on one task. */
export async function countActionsForTask(db: Executor, taskId: string, cause: BlockedReasonCode): Promise<number> {
  const [row] = await db.select({ n: count() }).from(supervisorActions).where(and(eq(supervisorActions.taskId, taskId), eq(supervisorActions.cause, cause)));
  return row?.n ?? 0;
}
```

`apps/server/src/services/supervisor.ts`:
```ts
import { newId, type Database } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams, SupervisorAction, SupervisorActionKind, SupervisorActionList } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { releaseForRun, listHeldForTerminalRuns } from "../repos/budget-reservations";
import { findRunById } from "../repos/runs";
import * as repo from "../repos/supervisor-actions";
import { insertActivity } from "../repos/task-activity";
import { listOpenBlockersByCause } from "../repos/task-blockers";
import type { AgentApiService } from "./agent-api";
import type { BlockerService } from "./blockers";
import type { Executor as RunExecutor } from "../runtime/executor";
import type { Recovery } from "../runtime/recovery";
import type { RunService } from "../runtime/runs";

/** Bounds from the plan's Decisions. Each one is the point at which waiting longer tells the operator nothing new. */
export const RETRY_COOLDOWN_MS = 10 * 60_000;
export const QUOTA_GRACE_MS = 10 * 60_000;
/** Per run chain for a retry, per task for a release: the supervisor acts once and then the operator is asked. */
export const MAX_RETRIES_PER_RUN = 1;
export const MAX_RELEASES_PER_TASK = 1;

export interface SupervisorServiceDeps {
  db: Database;
  log: Logger;
  blockers: BlockerService;
  runs: Pick<RunService, "retryNow">;
  recovery: Pick<Recovery, "reconcileOrphans">;
  executor: Pick<RunExecutor, "isInflight">;
  agentApi: Pick<AgentApiService, "forceRelease">;
}

/** The four causes the supervisor owns. Everything else on a task is the operator's or the runtime's own. */
const HANDLED: readonly BlockedReasonCode[] = ["retry_exhausted", "orphaned", "stranded", "provider_quota"];

export function createSupervisorService(deps: SupervisorServiceDeps) {
  const { db } = deps;

  /** One record per action: the cause, what was done, and the code and params the task's new sentence renders from. */
  async function record(input: { companyId: string; taskId: string | null; runId: string | null; agentId: string | null; cause: BlockedReasonCode; action: SupervisorActionKind; code: BlockedReasonCode; params: BlockedReasonParams }): Promise<void> {
    await repo.insertAction(db, { id: newId(), companyId: input.companyId, taskId: input.taskId, runId: input.runId, agentId: input.agentId, cause: input.cause, action: input.action, code: input.code, params: input.params });
    if (input.taskId) {
      // The task's sentence becomes what the supervisor did, so the operator reads the outcome rather than the stall.
      await deps.blockers.block(null, { companyId: input.companyId, taskId: input.taskId, cause: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) });
      await insertActivity(db, { id: newId(), companyId: input.companyId, taskId: input.taskId, actorKind: null, actorId: null, kind: "supervisor_action", data: { cause: input.cause, action: input.action, code: input.code, params: input.params, ...(input.runId ? { runId: input.runId } : {}) } });
    }
    deps.log.info("supervisor acted", { companyId: input.companyId, taskId: input.taskId, cause: input.cause, action: input.action, code: input.code });
  }

  return {
    /** Registered as a 60 s runtime phase. One pass over the open blockers it owns, plus the held-reservation drain. */
    async sweep(now = new Date()): Promise<{ acted: number; reservationsReleased: number }> {
      let acted = 0;
      for (const blocker of await listOpenBlockersByCause(db, HANDLED, 100)) {
        const agent = blocker.runId ? (await findRunById(db, blocker.runId))?.agentId ?? null : null;
        const agentRow = agent ? await findAgent(db, blocker.companyId, agent) : null;
        const params: BlockedReasonParams = { agent: agentRow?.name ?? String(blocker.params.agent ?? "The agent") };
        const base = { companyId: blocker.companyId, taskId: blocker.taskId, runId: blocker.runId, agentId: agent };

        if (blocker.cause === "retry_exhausted") {
          // One more attempt after a cool-down, once per run chain; if that one failed too, say so and stop.
          if (now.getTime() - blocker.since.getTime() < RETRY_COOLDOWN_MS) continue;
          if (!blocker.runId) continue;
          if ((await repo.countActionsForRun(db, blocker.runId, "retry_exhausted")) >= MAX_RETRIES_PER_RUN) continue;
          const earlier = await repo.countActionsForTask(db, blocker.taskId, "retry_exhausted");
          if (earlier >= MAX_RETRIES_PER_RUN) {
            await record({ ...base, cause: "retry_exhausted", action: "retried", code: "supervisor_retried_failed", params: { ...params, detail: String(blocker.params.detail ?? "") } });
            acted += 1;
            continue;
          }
          await deps.runs.retryNow(blocker.companyId, blocker.runId, null);
          await record({ ...base, cause: "retry_exhausted", action: "retried", code: "supervisor_retried", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "orphaned") {
          // A run row that says running with no process in this server. One that is really in flight is left alone.
          if (!blocker.runId) continue;
          const run = await findRunById(db, blocker.runId);
          if (!run || (run.status !== "running" && run.status !== "queued")) continue;
          if (deps.executor.isInflight(blocker.runId)) continue;
          await deps.recovery.reconcileOrphans(blocker.runId);
          await record({ ...base, cause: "orphaned", action: "reconciled", code: "supervisor_reconciled", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "stranded") {
          // Clear the lock and wake the agent once; a second stranding is a question for the operator.
          if ((await repo.countActionsForTask(db, blocker.taskId, "stranded")) >= MAX_RELEASES_PER_TASK) continue;
          await deps.agentApi.forceRelease(blocker.companyId, blocker.taskId, null, false);
          await record({ ...base, cause: "stranded", action: "released_and_rewoke", code: "supervisor_released", params });
          acted += 1;
          continue;
        }

        if (blocker.cause === "provider_quota") {
          // The predicate: a run still `scheduled_retry` whose `retryAt` is more than the grace period in the past.
          // That is a promotion the scheduler lost; a retry time still ahead (or already promoted) is not ours.
          if (!blocker.runId) continue;
          const run = await findRunById(db, blocker.runId);
          if (!run || run.status !== "scheduled_retry" || !run.retryAt) continue;
          if (now.getTime() - run.retryAt.getTime() <= QUOTA_GRACE_MS) continue;
          await deps.runs.retryNow(blocker.companyId, blocker.runId, null);
          await record({ ...base, cause: "provider_quota", action: "waited_and_rewoke", code: "supervisor_quota_cleared", params });
          acted += 1;
        }
      }
      // A reservation whose run is terminal holds budget nothing will ever spend.
      let reservationsReleased = 0;
      for (const row of await listHeldForTerminalRuns(db, 100)) {
        await releaseForRun(db, row.runId);
        reservationsReleased += 1;
      }
      return { acted, reservationsReleased };
    },

    async list(companyId: string): Promise<SupervisorActionList> {
      return { items: (await repo.listActions(db, companyId)).map(repo.toSupervisorAction) as SupervisorAction[] };
    },
  };
}

export type SupervisorService = ReturnType<typeof createSupervisorService>;
```
`apps/server/src/repos/task-blockers.ts` gains one reader. It is **`listOpenBlockersByCause`**, not `listOpenBlockers`: `repos/task-relations.ts` already exports `listOpenBlockersForTask`, which is about *tasks that block a task*, and two readers a letter apart with unrelated meanings is how the wrong one gets imported.
```ts
/** Open blockers across every company whose `cause` is one of `causes`, oldest first: the supervisor's one pass. */
export async function listOpenBlockersByCause(db: Executor, causes: readonly BlockedReasonCode[], limit: number): Promise<BlockerRow[]> {
  if (causes.length === 0) return [];
  return db
    .select()
    .from(taskBlockers)
    .where(and(isNull(taskBlockers.resolvedAt), inArray(taskBlockers.cause, [...causes])))
    .orderBy(asc(taskBlockers.since), asc(taskBlockers.id))
    .limit(limit);
}
```
(add `asc` and `inArray` to the `drizzle-orm` import; `and` and `isNull` are already there.) `services/supervisor.ts` imports and calls it under that name.

`apps/server/src/routes/supervisor.ts`: `GET /api/v1/companies/{companyId}/supervisor-actions` → `SupervisorActionList` (newest first). There is no route that triggers it: a manual trigger is exactly what standing rule 2 forbids.

- [ ] **Step 3b: The runtime handle — `budgets`, `costs`, and the late-bound `supervisor`**

`createRuntime` returns a fixed object literal and `Runtime = ReturnType<typeof createRuntime>`, so a field that is not in that literal does not exist on the type: `ctx.runtime.supervisor.sweep(…)` (ten calls in the test above) and `ctx.runtime.budgets.hold(…)` are both `tsc` errors until the literal carries them, and assigning `ctx.runtime.supervisor = …` from `app.ts` is an error too. The supervisor cannot simply be built inside `createRuntime` the way the watchdog is, because it needs `agentApi.forceRelease` *and* `recovery` *and* `executor`, so it is late-bound — the third holder in this file's own idiom, next to `kicker`.

`apps/server/src/runtime/index.ts`, written out:
```ts
import type { BudgetService } from "../services/budgets";
import type { CostService } from "../services/costs";
import type { SupervisorService } from "../services/supervisor";

export interface RuntimeDeps {
  // … P2's db, log, config, registry, bus, runs, autoKick, claimLockTimeoutMs unchanged …
  services: {
    blockers: BlockerService;
    wakes: WakeService;
    keys: AgentKeyService;
    agents: AgentService;
    tasks: TaskService;
    agentApi: AgentApiService;
    memory?: RunMemory | undefined;
    /** P3 (Task 7): the scheduler's admission reads both, so they are built before the runtime and passed in here. */
    budgets: Pick<BudgetService, "checkAdmission" | "hold">;
    costs: Pick<CostService, "spentCentsForAgentToday">;
  };
}

export function createRuntime(deps: RuntimeDeps) {
  // … P2's body unchanged: harnessConfigured, kicker, watchdog, executor, scheduler, autoKick, recovery …
  const recovery = createRecovery({ db, log, finalizeOrphan: executor.finalizeOrphan });
  // Late binding (Task 9): the supervisor needs recovery, executor, runs, and agentApi, so `app.ts` builds it after
  // this function returns and attaches it here. A getter that throws rather than an optional field, so the type stays
  // `SupervisorService` for every caller and a premature read fails where the mistake is, not twenty frames later.
  let supervisor: SupervisorService | null = null;
  return {
    bus,
    runs,
    wakes: services.wakes,
    blockers: services.blockers,
    agents: services.agents,
    budgets: services.budgets,
    costs: services.costs,
    scheduler,
    executor,
    watchdog,
    recovery,
    harnessConfigured,
    tick: scheduler.tick,
    kick: scheduler.kick,
    drain: scheduler.drain,
    registerPhase: scheduler.registerPhase,
    start: scheduler.start,
    stop: scheduler.stop,
    /** Called exactly once, by `app.ts`, immediately after `createSupervisorService`. */
    attachSupervisor(service: SupervisorService): void {
      supervisor = service;
    },
    get supervisor(): SupervisorService {
      if (!supervisor) throw new Error("the supervisor is not attached yet");
      return supervisor;
    },
  };
}
export type Runtime = ReturnType<typeof createRuntime>;
```
(`registerPhase` arrived in Task 5 Step 2; `budgets` and `costs` in Task 7 Step 6. The three `import type` lines point back at `apps/server/src/services/*`, which import from `runtime/*` — a type-only cycle, erased by `verbatimModuleSyntax`, as `services/supervisor.ts` already does with `runtime/recovery` and `runtime/executor`.)

`apps/server/src/app.ts`:
```ts
  const supervisor = createSupervisorService({ db: deps.db, log: deps.log, blockers, runs, recovery: runtime.recovery, executor: runtime.executor, agentApi });
  runtime.attachSupervisor(supervisor);
  runtime.registerPhase("supervisor", { everyMs: 60_000, run: (now) => supervisor.sweep(now).then(() => undefined) });
```
`apps/server/src/test/harness.ts`: the `ctx.runtime` the harness hands back is the runtime handle itself, so it gains `supervisor`, `budgets`, and `costs` with no change there; its documented surface in the Conventions above gains the three names.

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm --filter @hindsight-os/server lint`
Expected: **server baseline + 54** (supervisor 7 on top of Task 8's 47); the P2 watchdog and recovery suites still pass (`reconcileOrphans()` with no argument is unchanged); typecheck and lint exit 0.

- [ ] **Step 4: Commit**

```bash
git add apps/server
git commit -m "feat(server): the supervisor resolves runtime stalls automatically and records every action as a code"
```

---

### Task 10: An approval shows the thing being approved (allowed enhancement 2)

> **Run this before Task 11, which renders what it adds.** It was appended after the plan's first pass, when the roadmap's allowed-enhancement list gained item 2; the file is numbered in execution order, so it sits here. Everything in it is a delta on Task 1's `api/approvals.ts` and Task 4's approval service.

**What it closes.** Roadmap allowed enhancement 2: *an approval request renders its subject inline, in the form the subject will take, so the decision can be made from the card without navigating anywhere.* Observed in Paperclip: a card asked "Approve publication of this exact rebuilt DevRel package at the proposed time?" behind a collapsed Details disclosure and a version chip, under a thread of document UUIDs, revision hashes, and references to five other tasks; nothing on screen said what would be published. The subject was a LinkedIn post with an image. Paperclip's `approvals.payload` is free-form `jsonb` and its four renderers (`ui/src/components/ApprovalPayload.tsx`, behaviour read only) show fields, not content: `hire_agent` lists name, role, title, capabilities, adapter; `request_board_approval` lists title, summary, recommendedAction, nextActionOnApproval, risks, proposedComment. A post has no renderer at all, which is the bug.

**The fix, in one sentence:** the approval row carries a typed `subject` that is enough to render the thing itself, the web renders it through one component used by all three surfaces, and an approval whose subject cannot be rendered says so plainly instead of asking the operator to approve an identifier. The question and the two buttons are unchanged: this adds no decision and no field for the operator to fill in.

**Files:**
- Modify: `packages/shared/src/api/approvals.ts` (the `ApprovalSubject` union, `Approval.subject`), `packages/shared/src/api/governance.test.ts`, `apps/server/src/repos/approvals.ts` and `services/approvals.ts` (store and read it), `apps/server/src/services/agents.ts` (the hire's subject), `apps/server/src/services/budgets.ts` (the budget override's subject), `apps/server/src/routes/agent-governance.ts` (the ask body accepts it), `packages/agent-mcp/src/catalog.ts` (`request_approval` takes the subject), `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts` (`approval()`)
- Create: `apps/web/src/components/approvals/approval-subject.tsx`
- Test: `apps/web/src/components/approvals/approval-subject.test.tsx`, plus two cases in `apps/server/src/routes/approvals.test.ts`

- [ ] **Step 1: Write the failing tests**

Add to `packages/shared/src/api/governance.test.ts`:
```ts
describe("approval subjects", () => {
  it("accepts a post, a document, a task action, a hire, and a budget override, and rejects an unknown subject", () => {
    expect(ApprovalSubject.parse({ kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: at }).kind).toBe("post");
    expect(ApprovalSubject.parse({ kind: "document", title: "Launch post", body: "# Launch" }).previousBody).toBeNull();
    expect(ApprovalSubject.parse({ kind: "task_action", action: "Publish the launch post", taskIdentifier: "OPS-12", taskTitle: "Launch" }).kind).toBe("task_action");
    expect(ApprovalSubject.parse({ kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." }).kind).toBe("hire");
    expect(ApprovalSubject.parse({ kind: "budget_override", scopeName: "Writer", windowKind: "month", limitCents: 1000, observedCents: 1200 }).kind).toBe("budget_override");
    // The honest fallback: an approval that cannot show its subject says so rather than showing an id.
    expect(ApprovalSubject.parse({ kind: "unrenderable" }).kind).toBe("unrenderable");
    expect(ApprovalSubject.safeParse({ kind: "linkedin_package", id: ID }).success).toBe(false);
    // Every approval has one; an older row with no subject reads as unrenderable.
    expect(Approval.parse({ ...base, subject: { kind: "unrenderable" } }).subject.kind).toBe("unrenderable");
  });
});
```
(`base` is the module-scope literal Task 1 Step 1 declares beside `ID` and `at`; give it `subject: { kind: "unrenderable" }` there too, so the first `describe`'s `Approval.parse(base)` keeps passing.)

Add to `apps/server/src/routes/approvals.test.ts`:
```ts
  it("stores the subject the agent sent and gives it back on the row, the detail, and the inbox", async () => {
    const { id, agent } = await company();
    const task = (await createTask(ctx, id, { title: "Launch", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const subject = { kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: "2026-10-22T09:00:00.000Z" };
    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Publish the launch post", rationale: "It is ready.", subject, taskIds: [task.id] }, asAgent(agent.apiKey.token));
    expect((await asked.json()).subject).toEqual(subject);
    const approval = (await (await ctx.request("GET", `/api/v1/companies/${id}/approvals`)).json()).items[0] as { id: string; subject: { kind: string; body: string } };
    expect(approval.subject).toMatchObject({ kind: "post", body: "We shipped it." });
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals/${approval.id}`)).json()).subject.kind).toBe("post");
    expect(((await (await ctx.request("GET", `/api/v1/companies/${id}/inbox`)).json()).decisions[0].approval.subject.kind)).toBe("post");
  });

  it("gives a hire approval a hire subject and an approval with no subject the honest fallback", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { apiKey: { token: string } };
    const hired = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern" }, asAgent(ceo.apiKey.token))).json()) as { approval: { subject: { kind: string; name: string; role: string } } };
    expect(hired.approval.subject).toMatchObject({ kind: "hire", name: "Intern", role: "engineer" });
    const bare = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Something" }, asAgent(ceo.apiKey.token))).json()) as { subject: { kind: string } };
    expect(bare.subject.kind).toBe("unrenderable");
  });
```

`apps/web/src/components/approvals/approval-subject.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import { ApprovalSubject } from "./approval-subject";
import { approval } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";

describe("ApprovalSubject", () => {
  it("renders a post as the post: its body, its image, where it goes, and when", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ title: "Publish the launch post", subject: { kind: "post", body: "We shipped it.", imageUrl: "https://example.test/a.png", account: "linkedin:acme", scheduledAt: "2026-10-22T09:00:00.000Z" } })} />);
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /image attached to the post/i })).toHaveAttribute("src", "https://example.test/a.png");
    expect(screen.getByText("linkedin:acme")).toBeInTheDocument();
    expect(screen.getByTestId("approval-subject-schedule")).toHaveTextContent(/22 Oct 2026/);
  });

  it("renders a document, and marks the lines a revision changes", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "document", title: "Launch post", body: "One\nTwo changed", previousBody: "One\nTwo" } })} />);
    expect(screen.getByText("Launch post")).toBeInTheDocument();
    expect(screen.getByTestId("approval-subject-diff")).toHaveTextContent("Two changed");
    expect(screen.getByTestId("approval-subject-diff")).toHaveTextContent("Two");
  });

  it("renders a task action as one sentence with its target, a hire, and a budget override", () => {
    const { unmount } = renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "task_action", action: "Publish the launch post", taskIdentifier: "OPS-12", taskTitle: "Launch" } })} />);
    expect(screen.getByText("Publish the launch post")).toBeInTheDocument();
    expect(screen.getByText(/OPS-12/)).toBeInTheDocument();
    unmount();
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "hire", name: "Intern", role: "engineer", title: "Engineer", charter: "Ship the site." } })} />);
    expect(screen.getByText("Intern")).toBeInTheDocument();
    expect(screen.getByText("Ship the site.")).toBeInTheDocument();
  });

  // `jest.setup.ts`'s next-intl mock resolves keys against the real `en.json`, so these assert the English Step 4
  // adds, not the key — a key coming back would mean the mock found nothing, which is the failure worth seeing.
  it("says plainly when it cannot show the subject, and never shows an identifier instead", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "unrenderable" } })} />);
    expect(screen.getByText("The agent did not include what it wants approved, so there is nothing to show here. Ask it in a comment before deciding.")).toBeInTheDocument();
    expect(screen.queryByText(/[0-9a-f]{8}-[0-9a-f]{4}/)).not.toBeInTheDocument();
  });

  it("keeps the identifiers and the evidence collapsed, never as the primary content", () => {
    renderWithProviders(<ApprovalSubject approval={approval({ subject: { kind: "post", body: "We shipped it.", imageUrl: null, account: "linkedin:acme", scheduledAt: null } })} />);
    const evidence = screen.getByRole("button", { name: "Identifiers and references" });
    expect(evidence).toHaveAttribute("aria-expanded", "false");
    // The subject is above the disclosure in the DOM, so it is what the operator reads first.
    expect(screen.getByText("We shipped it.").compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
```

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/web test -- approval-subject`
Expected: FAIL: `ApprovalSubject` is not exported and the component does not exist.

- [ ] **Step 2: The contract**

`packages/shared/src/api/approvals.ts` — one union and one field. The member set is Paperclip's renderer set plus the one it was missing, and nothing else: no field here is something a person types, and none is a decision.
```ts
/**
 * What is actually being approved, in a form the web can render as the thing itself (roadmap allowed enhancement 2).
 * Paperclip stores a free-form payload and renders field lists, so an approval about a post showed no post; here the
 * subject is typed, and the one shape that cannot be rendered says so. `payload` stays for the machinery (ids, the
 * agent to activate, the policy to raise); `subject` is what a person reads.
 */
export const ApprovalSubject = z
  .discriminatedUnion("kind", [
    /** A post as it will appear: the body, the image, the account it goes out from, and when. */
    z.object({
      kind: z.literal("post"),
      body: z.string().max(20000),
      imageUrl: z.url().nullable().default(null),
      /** The destination as the agent names it ("linkedin:acme"), not an internal id. */
      account: z.string().trim().min(1).max(200),
      scheduledAt: z.iso.datetime().nullable().default(null),
    }),
    /** A document, with the previous body when this revises one, so the web can mark what changed. */
    z.object({ kind: z.literal("document"), title: Title, body: z.string().max(500000), previousBody: z.string().max(500000).nullable().default(null), documentId: Id.nullable().default(null) }),
    /** An action on a task, in one sentence, with the task it acts on. */
    z.object({ kind: z.literal("task_action"), action: z.string().trim().min(1).max(500), taskIdentifier: z.string().trim().min(1).max(32), taskTitle: Title, taskId: Id.nullable().default(null) }),
    /** A hire: Paperclip's HireAgentPayload fields, in this product's vocabulary. */
    z.object({ kind: z.literal("hire"), name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(32), title: z.string().trim().min(1).max(120), charter: z.string().max(20000).default("") }),
    /** A budget override: Paperclip's BudgetOverridePayload fields. */
    z.object({ kind: z.literal("budget_override"), scopeName: z.string().trim().min(1).max(200), windowKind: z.enum(["day", "week", "month"]), limitCents: z.number().int().min(0), observedCents: z.number().min(0) }),
    /** The honest fallback: the requester sent nothing renderable, and the card says so. */
    z.object({ kind: z.literal("unrenderable") }),
  ])
  .meta({ id: "ApprovalSubject" });
export type ApprovalSubject = z.infer<typeof ApprovalSubject>;
export type ApprovalSubjectInput = z.input<typeof ApprovalSubject>;
```
`approvalShape` gains `subject: ApprovalSubject` after `payload` (so `Approval`, `ApprovalDetail`, and the inbox decision all carry it), and `ApprovalCreate` gains `subject: ApprovalSubject.default({ kind: "unrenderable" })`. `ApprovalResubmit` gains `subject: ApprovalSubject.optional()`, because a revision usually changes the thing, not the rationale.

- [ ] **Step 3: Store it**

`packages/db/src/schema.ts`: `approvals` gains `subject: jsonb("subject").$type<ApprovalSubject>().notNull().default(sql\`'{"kind":"unrenderable"}'::jsonb\`)`. Run `pnpm db:generate --name approval_subject` → `0007_approval_subject.sql` (one `ALTER TABLE … ADD COLUMN`, no DML, so the one-transaction migrator is fine) and add the column to `packages/db/src/migrate.test.ts`'s column assertion.

`apps/server/src/repos/approvals.ts`: `toApproval` adds `subject: row.subject`; nothing else changes.

`apps/server/src/services/approvals.ts`: `createWithin` passes `subject: input.subject`, and `resubmit`'s `changes` gains `if (input.subject !== undefined) changes.subject = input.subject;`.

`apps/server/src/services/agents.ts`: the hire's approval is built with a real subject, from what the hire already decided — no new input:
```ts
          {
            kind: "hire_agent",
            title: `Hire ${agent.name}`,
            rationale: input.rationale,
            subject: { kind: "hire", name: agent.name, role: agent.role, title: agent.title, charter: agent.charter },
            payload: { agentId: agent.id, role: agent.role, ...(input.taskId ? { taskId: input.taskId } : {}) },
            taskIds: input.taskId ? [input.taskId] : [],
          },
```

`apps/server/src/services/budgets.ts`: where a `budget_override` approval is raised, its subject is `{ kind: "budget_override", scopeName, windowKind: row.windowKind, limitCents: row.amountCents, observedCents }` — the same four numbers the incident already carries.

`apps/server/src/routes/agent-governance.ts`: nothing to change — the ask body is `ApprovalCreate`, which now carries `subject`. `packages/agent-mcp/src/catalog.ts`'s `request_approval` gains the input so an agent can send the thing it wants approved:
```ts
  define({ name: "request_approval", title: "Ask for approval", description: "Ask the operator to approve something before you do it. Send the thing itself (the post, the document, the action) so they can decide from the card.", input: { title: z.string().min(1).max(200), rationale: z.string().max(2000).default(""), subject: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("post"), body: z.string().max(20000), imageUrl: z.string().url().optional(), account: z.string().min(1).max(200), scheduledAt: z.string().optional() }),
    z.object({ kind: z.literal("document"), title: z.string().min(1).max(200), body: z.string().max(500000), previousBody: z.string().max(500000).optional(), documentId: Id.optional() }),
    z.object({ kind: z.literal("task_action"), action: z.string().min(1).max(500), taskIdentifier: z.string().min(1).max(32), taskTitle: z.string().min(1).max(200) }),
  ]).optional(), taskId: Id.optional() }, claims: ["governance:approvals:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/approvals", { title: a.title, rationale: a.rationale, ...(a.subject ? { subject: a.subject } : {}), taskIds: [a.taskId ?? env.taskId].filter((id): id is string => Boolean(id)) }) }),
```
(`hire`, `budget_override`, and `unrenderable` are not offered to agents: the first two are the server's own, and the third is what an omitted subject becomes.)

- [ ] **Step 4: The one component the three surfaces share**

`apps/web/src/test/fixtures.ts` gains `approval(overrides?)` returning a valid `Approval` with `subject: { kind: "unrenderable" }` by default.

`apps/web/src/components/approvals/approval-subject.tsx` — the subject first, at full size; the identifiers and the chain of evidence inside a collapsed `Disclosure` (the P0 component, which the hire dialog and settings already use), never as the primary content:
```tsx
"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { Approval, ApprovalDetail } from "@hindsight-os/shared";
import { Badge, Card } from "@hindsight-os/ui";
import { formatDateTime } from "@/lib/format";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";

/** Lines the revision adds or removes, marked in place. A whole-document diff library would be a dependency for one view. */
function diffLines(body: string, previous: string): { text: string; change: "added" | "removed" | "same" }[] {
  const before = previous.split("\n");
  const after = body.split("\n");
  const kept = new Set(before.filter((line) => after.includes(line)));
  return [
    ...before.filter((line) => !kept.has(line)).map((text) => ({ text, change: "removed" as const })),
    ...after.map((text) => ({ text, change: kept.has(text) ? ("same" as const) : ("added" as const) })),
  ];
}

/**
 * Roadmap allowed enhancement 2: the thing being approved, rendered as the thing. Used by the inbox decision row,
 * the approval card, and the approval detail page, so all three show the operator the same subject.
 */
export function ApprovalSubject({ approval, compact = false }: { approval: Approval | ApprovalDetail; compact?: boolean }) {
  const t = useTranslations("approvals");
  const subject = approval.subject;

  const evidence = (
    <Disclosure label={t("evidence")}>
      <dl className="flex flex-col gap-1 text-[12px] text-muted-foreground">
        <div className="flex gap-2">
          <dt>{t("evidenceId")}</dt>
          <dd className="font-mono">{approval.id}</dd>
        </div>
        {Object.entries(approval.payload).map(([key, value]) => (
          <div key={key} className="flex gap-2">
            <dt>{key}</dt>
            <dd className="font-mono break-all">{String(value)}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );

  if (subject.kind === "unrenderable") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">{t("subjectUnavailable")}</p>
        {evidence}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {subject.kind === "post" ? (
        <Card className="flex flex-col gap-3 p-[17px]">
          <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-foreground">{subject.body}</p>
          {subject.imageUrl ? <Image src={subject.imageUrl} alt={t("postImageAlt")} width={640} height={360} className="rounded-[12px] object-cover" unoptimized /> : null}
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <Badge variant="info">{subject.account}</Badge>
            <span data-testid="approval-subject-schedule">{subject.scheduledAt ? t("postAt", { at: formatDateTime(subject.scheduledAt) }) : t("postNow")}</span>
          </div>
        </Card>
      ) : null}

      {subject.kind === "document" ? (
        <Card className="flex flex-col gap-2 p-[17px]">
          <h3 className="text-[13px] font-semibold text-foreground">{subject.title}</h3>
          {subject.previousBody === null ? (
            <Markdown className={compact ? "max-h-48 overflow-y-auto" : undefined}>{subject.body}</Markdown>
          ) : (
            <ul data-testid="approval-subject-diff" className={compact ? "max-h-48 overflow-y-auto font-mono text-[12px]" : "font-mono text-[12px]"}>
              {diffLines(subject.body, subject.previousBody).map((line, index) => (
                <li key={`${index}-${line.text}`} className={line.change === "added" ? "bg-success/10 text-foreground" : line.change === "removed" ? "bg-destructive/10 text-muted-foreground line-through" : "text-muted-foreground"}>
                  {line.text}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {subject.kind === "task_action" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.action}</p>
          <p className="text-[12px] text-muted-foreground">
            <span className="font-mono">{subject.taskIdentifier}</span> · {subject.taskTitle}
          </p>
        </Card>
      ) : null}

      {subject.kind === "hire" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.name}</p>
          <p className="text-[12px] text-muted-foreground">{subject.title}</p>
          <p className="text-[13px] text-foreground">{subject.charter}</p>
        </Card>
      ) : null}

      {subject.kind === "budget_override" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.scopeName}</p>
          <p className="text-[13px] text-foreground">{t("overrideAmounts", { limit: (subject.limitCents / 100).toFixed(2), observed: (subject.observedCents / 100).toFixed(2) })}</p>
        </Card>
      ) : null}

      {evidence}
    </div>
  );
}
```
`apps/web/src/messages/en.json` gains, under `approvals`:
```json
    "evidence": "Identifiers and references",
    "evidenceId": "Approval",
    "subjectUnavailable": "The agent did not include what it wants approved, so there is nothing to show here. Ask it in a comment before deciding.",
    "postImageAlt": "Image attached to the post",
    "postAt": "Goes out {at}",
    "postNow": "Goes out as soon as you approve",
    "overrideAmounts": "Limit ${limit} · spent ${observed}"
```
No ICU plurals, and every string is one sentence or one label.

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/db test && pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/web test -- approval-subject && pnpm lint:tokens`
Expected: **shared +1** (19 in all), **db +0** (the column joins the existing assertion), **server baseline + 56** (two approval cases), **web +5**; `lint:tokens` passes (`bg-success/10` and `bg-destructive/10` are tokens, not palette colours).

- [ ] **Step 5: Commit**

```bash
git add packages/shared packages/db packages/agent-mcp apps/server apps/web
git commit -m "feat(approvals): an approval carries a typed subject and the web renders the thing being approved"
```

---

### Task 11: Web — the decisions inbox, the approval pages, task decisions, and the new sentences

> Task 10 (above) must already be merged: this task renders `approval.subject` through its `ApprovalSubject` component on all three surfaces.

**Files:**
- Create: `apps/web/src/lib/decisions.ts`, `apps/web/src/lib/api/approvals.ts`, `apps/web/src/lib/api/interactions.ts`, `apps/web/src/components/inbox/decision-row.tsx`, `decision-list.tsx`, `apps/web/src/components/approvals/approvals-page.tsx`, `approval-card.tsx`, `approval-detail.tsx`, `apps/web/src/components/tasks/interaction-card.tsx`, `task-decisions.tsx`, `apps/web/src/app/[locale]/c/[slug]/approvals/page.tsx`, `approvals/[approvalId]/page.tsx`
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/inbox/inbox-page.tsx`, `apps/web/src/components/tasks/task-page.tsx`, `task-thread.tsx`, `apps/web/src/components/nav-items.ts`, `apps/web/src/lib/api/keys.ts`, `apps/web/src/test/fixtures.ts`
- Test: `apps/web/src/lib/decisions.test.ts`, `apps/web/src/components/inbox/decision-list.test.tsx`, `apps/web/src/components/approvals/approvals-page.test.tsx`, `approval-detail.test.tsx`, `apps/web/src/components/tasks/interaction-card.test.tsx`

- [ ] **Step 1: Write the failing tests**

`apps/web/src/lib/decisions.test.ts`:
```ts
import { renderBlockedSentence } from "./blocked-reason";
import { renderDecisionSentence } from "./decisions";

describe("renderDecisionSentence", () => {
  it("renders one sentence per decision kind from its key and params", () => {
    expect(renderDecisionSentence({ sentence: "hire_approval", params: { requester: "CEO", name: "Intern" } })).toBe("CEO wants to hire Intern.");
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200 on ads" } })).toBe("Writer is asking you to approve: Spend $200 on ads.");
    expect(renderDecisionSentence({ sentence: "question", params: { agent: "Writer", title: "Which name?", identifier: "OPS-12" } })).toBe("Writer is waiting on an answer about OPS-12: Which name?");
    expect(renderDecisionSentence({ sentence: "confirmation", params: { agent: "Writer", title: "Delete the old files?" } })).toBe("Writer needs a yes or no: Delete the old files?");
    expect(renderDecisionSentence({ sentence: "suggested_tasks", params: { agent: "Writer", title: "Two follow-ups" } })).toBe("Writer suggested some follow-up tasks: Two follow-ups.");
    expect(renderDecisionSentence({ sentence: "budget_incident", params: { scope: "Writer", window: "month" } })).toBe("Writer has spent its budget for the month and is paused.");
    expect(renderDecisionSentence({ sentence: "promotion", params: { agent: "Intern", title: "Findings" } })).toBe("Intern wrote something while under review: Findings.");
  });

  it("appends the age when the row has waited a day or more, and fills a missing name", () => {
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200", days: 1 } })).toBe("Writer is asking you to approve: Spend $200. Waiting since yesterday.");
    expect(renderDecisionSentence({ sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200", days: 3 } })).toBe("Writer is asking you to approve: Spend $200. Waiting 3 days.");
    expect(renderDecisionSentence({ sentence: "question", params: { title: "Which name?", identifier: "OPS-12" } })).toContain("The agent");
  });

  it("renders each of P3's eleven new stall sentences with no leftover placeholder", () => {
    for (const code of ["approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "supervisor_retried", "supervisor_retried_failed", "supervisor_reconciled", "supervisor_released", "supervisor_quota_cleared"] as const) {
      const sentence = renderBlockedSentence({ code, params: { agent: "Writer", title: "Spend $200", scope: "Writer", window: "month", detail: "crashed", attempts: 3 }, since: "2026-10-19T00:00:00.000Z" });
      expect(sentence).not.toContain("{");
      expect(sentence.length).toBeGreaterThan(10);
    }
  });
});
```

`apps/web/src/components/inbox/decision-list.test.tsx`:
```tsx
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InboxPage } from "./inbox-page";
import { api, approval, company, ids, inbox, interaction, task, taskSummary } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";

const co = company();

function withDecisions() {
  // Stateful: after the approve POST the inbox must come back without the row.
  let decided = false;
  return mockFetch([
    {
      path: api(`/companies/${co.id}/inbox`),
      body: () =>
        inbox({
          items: [],
          decisions: decided
            ? []
            : [
                { kind: "approval", sentence: "generic_approval", params: { requester: "Writer", title: "Spend $200" }, since: "2026-10-19T00:00:00.000Z", actions: ["approve", "decline"], approval: approval({ title: "Spend $200" }), tasks: [] },
                // `taskSummary` takes a whole Task, not overrides: `taskSummary(t: Task = task()): TaskSummary`.
                { kind: "question", sentence: "confirmation", params: { agent: "Writer", title: "Go?" }, since: "2026-10-19T01:00:00.000Z", actions: ["answer"], interaction: interaction(), task: taskSummary(task({ identifier: "OPS-12" })) },
                { kind: "promotion", sentence: "promotion", params: { agent: "Intern", title: "Findings" }, since: "2026-10-19T02:00:00.000Z", actions: ["publish", "keep_hidden"], promotion: { kind: "comment", id: ids.comment, title: "Findings", taskId: null, sourceAgentId: ids.writer, since: "2026-10-19T02:00:00.000Z" }, task: null },
              ],
        }),
    },
    { method: "POST", path: api(`/companies/${co.id}/approvals/${ids.approval}/approve`), body: () => ((decided = true), approval({ status: "approved" })) },
  ]);
}

describe("the decisions group", () => {
  it("shows one row per decision, oldest first, with one sentence and at most two buttons", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Writer is asking you to approve: Spend $200.");
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    // A question row sends the operator to the task, where the card is: one answer surface, not two.
    expect(screen.getByRole("link", { name: /OPS-12/ })).toBeInTheDocument();
    // A quarantined artifact is a decision like any other: one sentence, two buttons, in the same list.
    expect(rows[2]).toHaveTextContent("Intern wrote something while under review: Findings.");
    expect(screen.getByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep hidden" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Dismiss" })).toHaveLength(0);
  });

  it("renders the thing being approved on the row, not just its title", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    await screen.findByText("Writer is asking you to approve: Spend $200.");
    // approval() carries a post subject, so the post body is on the row itself (roadmap allowed enhancement 2).
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
  });

  it("approving removes the row", async () => {
    withDecisions();
    renderWithProviders(<InboxPage />, { company: co });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByText("Writer is asking you to approve: Spend $200.")).not.toBeInTheDocument());
  });

  it("shows the empty state only when there are no tasks and no decisions", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/inbox`), body: inbox({ items: [], decisions: [] }) }]);
    renderWithProviders(<InboxPage />, { company: co });
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
  });
});
```

`apps/web/src/components/approvals/approvals-page.test.tsx` and `approval-detail.test.tsx` cover: the pending list with one card each and the subject rendered on the card; **no `bg-primary-gradient` anywhere on the list view** with two pending approvals rendered (`expect(container.querySelectorAll(".bg-primary-gradient")).toHaveLength(0)`) and exactly one on the detail view; Approve and Decline posting to the right paths; "Ask for a revision" opening a note field and posting `request-revision`; **no Resubmit button anywhere** (`expect(screen.queryByRole("button", { name: /resubmit/i })).not.toBeInTheDocument()`); the detail page showing the subject, the rationale, the linked tasks as links, the comments oldest first, and a comment composer; a decided approval showing its status and note with the buttons gone.

`apps/web/src/components/tasks/interaction-card.test.tsx` covers: a `questions` card rendering one `RadioGroup` per question (a `multi` question renders `Checkbox`es), the free-text field appearing only when `allowOther`, and Submit posting `respond`; a `confirmation` card rendering the prompt with the payload's `acceptLabel` and `rejectLabel` and requiring a reason when `rejectRequiresReason`; a `checkbox_confirmation` card pre-ticking `defaultSelectedOptionIds`; an `item_verdicts` card with three verdicts per item and a reason field on reject; a `suggested_tasks` card listing the titles with a tick each and Create posting `accept` with `selectedClientKeys`; an answered card rendering the answer read-only with no buttons; and **no Dismiss and no Cancel** on any of them.

Run: `pnpm --filter @hindsight-os/web test -- decisions decision-list approvals approval-detail interaction-card`
Expected: FAIL: the modules do not exist.

- [ ] **Step 2: The sentences**

`apps/web/src/messages/en.json`: `blocked` gains the eleven P3 codes. Every one is one sentence, in the operator's terms, and says what to do where there is something to do:
```json
    "approval_pending": "{agent} is waiting for you to approve: {title}.",
    "question_pending": "{agent} is waiting for an answer: {title}.",
    "confirmation_pending": "{agent} is waiting for a yes or no: {title}.",
    "budget_hard_stop": "{scope} has spent its budget for the {window} and is paused. Keep it paused, or raise the budget to carry on.",
    "budget_would_exceed": "The next run would take {scope} over its budget for the {window}; raise the budget to carry on.",
    "budget_unpriced": "Some of this {window}'s usage could not be priced, so {scope} is holding until you allow unpriced usage or raise the budget.",
    "supervisor_retried": "The last run failed, so it was retried automatically; nothing is needed from you.",
    "supervisor_retried_failed": "The run failed again after an automatic retry: {detail}. Change {agent}'s setup, reassign the task, or close it.",
    "supervisor_reconciled": "A run was left behind by a restart; it was tidied up and will be tried again.",
    "supervisor_released": "{agent} was stuck holding this task, so it was handed back and started again.",
    "supervisor_quota_cleared": "The model provider's rate limit has passed and the run was started again."
```
and `blockedFallback` gains `"title": "something", "scope": "This company", "window": "month", "days": "a while"`.

A new `decisions` block holds the inbox row sentences and the buttons:
```json
  "decisions": {
    "heading": "Decisions",
    "sentence": {
      "hire_approval": "{requester} wants to hire {name}.",
      "generic_approval": "{requester} is asking you to approve: {title}.",
      "question": "{agent} is waiting on an answer about {identifier}: {title}",
      "confirmation": "{agent} needs a yes or no: {title}",
      "suggested_tasks": "{agent} suggested some follow-up tasks: {title}.",
      "budget_incident": "{scope} has spent its budget for the {window} and is paused.",
      "promotion": "{agent} wrote something while under review: {title}."
    },
    "agedYesterday": "Waiting since yesterday.",
    "agedDays": "Waiting {days} days.",
    "action": {
      "approve": "Approve",
      "decline": "Decline",
      "answer": "Answer",
      "keep_paused": "Keep paused",
      "raise_budget": "Raise the budget",
      "publish": "Publish",
      "keep_hidden": "Keep hidden"
    }
  },
```
`apps/web/src/lib/decisions.ts`:
```ts
import type { BlockedReasonParams, InboxSentenceKey } from "@hindsight-os/shared";
import messages from "@/messages/en.json";

type Catalog = { decisions: { sentence: Record<string, string>; agedYesterday: string; agedDays: string }; blockedFallback: Record<string, string> };
const catalog = messages as unknown as Catalog;

/**
 * The one place a decision becomes words, the twin of `renderBlockedSentence`. The server sends a key and params and
 * never a sentence, so the inbox, the page, and a later locale all read the same copy from `en.json`.
 */
export function renderDecisionSentence(decision: { sentence: InboxSentenceKey | string; params: BlockedReasonParams }): string {
  const template = catalog.decisions.sentence[decision.sentence] ?? decision.sentence;
  const sentence = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = decision.params[key];
    if (value !== undefined) return String(value);
    return catalog.blockedFallback[key] ?? "";
  });
  const days = typeof decision.params.days === "number" ? decision.params.days : 0;
  // Written as two keys, not an ICU plural: the test mock does not evaluate plurals (Conventions).
  if (days === 1) return `${sentence} ${catalog.decisions.agedYesterday}`;
  if (days > 1) return `${sentence} ${catalog.decisions.agedDays.replace("{days}", String(days))}`;
  return sentence;
}
```

- [ ] **Step 3: The hooks**

`apps/web/src/lib/api/keys.ts` gains `approvals: (companyId, status) => ["company", companyId, "approvals", status]`, `approval: (companyId, id) => ["company", companyId, "approvals", "detail", id]`, `interactions: (companyId, taskId) => ["company", companyId, "tasks", "detail", taskId, "interactions"]`.

`apps/web/src/lib/api/approvals.ts`: `useApprovals(companyId, status)`, `useApproval(companyId, id)`, and the mutations `useApproveApproval`, `useRejectApproval`, `useRequestRevision`, `useCommentOnApproval` — each `onSuccess` invalidating `queryKeys.company(companyId)` (which covers the inbox, the overview, the approval, and the linked tasks in one), each `onError` going through `useErrorToast()`, as P2's hooks do. There is **no `useResubmitApproval`**: resubmission is the requester's, and the requester is an agent.

`apps/web/src/lib/api/interactions.ts`: `useTaskInteractions(companyId, taskId)` and `useRespondToInteraction`, `useAcceptInteraction`, `useRejectInteraction`, `useSubmitVerdicts`, all invalidating `queryKeys.company(companyId)`.

- [ ] **Step 4: The inbox group**

`apps/web/src/test/fixtures.ts`'s `ids` gains `approval` and `interaction` (the two ids the decision rows and the approval pages address), in the same style as the existing entries, and the fixtures gain `interaction(overrides?)` returning a valid pending `TaskInteraction`. `approval()` arrived in Task 10.

`apps/web/src/components/inbox/decision-row.tsx` renders one `<li>`: the sentence from `renderDecisionSentence`, the subject (for an approval, `<ApprovalSubject approval={decision.approval} compact />`; for a budget incident the limit and the spend; for a promotion the title), a link to the task when the decision has one, and one button per `decision.actions` entry — at most two, labelled from `decisions.action.*`. `answer` is a `Link` to the task page rather than a button: the question is answered on its card, so there is one answer surface. `approve` / `decline` call the approval mutations; `keep_paused` / `raise_budget` call the incident resolve (raise sends `incident.suggestedAmountCents`, so the operator does not invent a number); `publish` / `keep_hidden` call the promotion decide.

`decision-list.tsx` is the group wrapper: `<section aria-labelledby="inbox-decisions">`, the heading `decisions.heading` with the count, and the rows in the order the server sent them (oldest first; the web never re-sorts). `inbox-page.tsx` renders it **above** the four reason groups and widens the empty-state condition to `inbox.data.items.length === 0 && inbox.data.decisions.length === 0`.

- [ ] **Step 5: The approval pages**

`approval-card.tsx`: the title, the requester and the age, `<ApprovalSubject approval={approval} compact />`, the rationale, and the actions — `Approve` as the **default** (solid) variant, an outline `Decline`, and a plain `Ask for a revision` that reveals a `Textarea` for the note. **No gradient on the card**: `approvals-page.tsx` renders one card per pending approval, so a gradient here would be N gradient buttons on one view, against the convention. The gradient `Approve` lives only on `approval-detail.tsx`, which shows exactly one approval. The same rule applies to `decision-row.tsx`: its buttons are default and outline, because the inbox renders one row per decision. A `revision_requested` card shows the note and says it is with the requester; a decided card shows the status badge, the note, and no buttons.

`approvals-page.tsx`: a `PageHeader`, a `Tabs` of `pending` / `all`, `TableSkeleton` while pending, `ErrorState` on failure, `EmptyState` (icon `Gavel`) when nothing is waiting, and the cards otherwise, each linking to its detail page. No gradient button on this view at all.

`approval-detail.tsx`: the full subject (not compact), the rationale, the linked tasks as `Link`s to `/c/{slug}/tasks/{identifier}`, the comment thread oldest first with `ActorChip` and `formatDateTime`, a composer that posts a comment, and the same three actions — and here `Approve` is `variant="gradient"`, the one gradient button on the view, because this view is one approval. The evidence disclosure inside `ApprovalSubject` is the only place identifiers appear.

`app/[locale]/c/[slug]/approvals/page.tsx` and `approvals/[approvalId]/page.tsx` are the thin server components P2's pages already model (`generateMetadata` through `pageTitle`, then the client component). `nav-items.ts` gains the Approvals item (icon `Gavel`) between Inbox and Tasks.

- [ ] **Step 6: The task's decisions**

`interaction-card.tsx` renders one pending interaction as a form, by kind, with exactly one question and one or two buttons:
- `questions`: one `RadioGroup` per question (`Checkbox`es when `selectionMode === "multi"`), the `allowOther` free-text field only when the payload allows it, and one Submit.
- `confirmation`: the prompt, the collapsed `details` behind a `Disclosure`, and the payload's `acceptLabel` / `rejectLabel`; a reject with `rejectRequiresReason` reveals the reason field and keeps Submit disabled until it is filled.
- `checkbox_confirmation`: the options as `Checkbox`es, `defaultSelectedOptionIds` pre-ticked, `minSelected` / `maxSelected` enforced in the button's disabled state.
- `item_verdicts`: one row per item with its three verdicts, a reason field on the verdicts in `requireReasonOn`.
- `suggested_tasks`: the titles with a tick each and one Create button that posts `accept` with the ticked `selectedClientKeys`.
An answered, accepted, rejected, or withdrawn interaction renders read-only with its result and no buttons. There is **no Dismiss and no Cancel** on any card: the operator answers, or the asking agent withdraws.

`task-decisions.tsx` is the inline mirror the plan's goal asks for: the task page's pending interactions and the approvals linked to this task, above the description, so the operator never has to find the inbox to answer something on the task they are already reading. `task-thread.tsx`'s `mergeRuns` gains the `interaction` member (its `at` is `interaction.createdAt`) and renders it with `InteractionCard`. `task-page.tsx` renders `<TaskDecisions …/>` under the blocked-reason line.

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint:tokens && pnpm lint`
Expected: **web baseline + 28** (decisions 3, decision list 4, approvals page 5, approval detail 4, interaction card 7, plus Task 10's 5); `lint:tokens` and `lint` exit 0. The P2 inbox and task-page suites still pass (the fixtures' `decisions: []` keeps the new group hidden).

- [ ] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat(web): the decisions inbox, approval pages, interaction cards on the task, and the governance sentences"
```

---

### Task 12: Web — budgets, costs, and trust

**Files:**
- Create: `apps/web/src/lib/api/budgets.ts`, `apps/web/src/lib/api/costs.ts`, `apps/web/src/lib/api/trust.ts`, `apps/web/src/components/budgets/budget-section.tsx`, `budget-incident-card.tsx`, `apps/web/src/components/costs/costs-page.tsx`, `cost-breakdown-table.tsx`, `apps/web/src/components/agents/trust-section.tsx`, `apps/web/src/app/[locale]/c/[slug]/costs/page.tsx`
- Modify: `apps/web/src/components/agents/agent-page.tsx` (Trust and Budget tabs), `apps/web/src/components/runs/run-card.tsx` (the run's billed cost), `apps/web/src/components/tasks/task-properties-pane.tsx` (the task's cost), `apps/web/src/components/activity/activity-page.tsx` (today's cost links to Costs), `apps/web/src/messages/en.json`, `apps/web/src/components/nav-items.ts`, `apps/web/src/lib/api/keys.ts`, `apps/web/src/test/fixtures.ts`
- Test: `apps/web/src/components/budgets/budget-section.test.tsx`, `apps/web/src/components/costs/costs-page.test.tsx`, `apps/web/src/components/agents/trust-section.test.tsx`

- [ ] **Step 1: Write the failing tests**

`apps/web/src/components/budgets/budget-section.test.tsx`:
```tsx
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BudgetSection } from "./budget-section";
import { agent, api, budgetIncident, budgetOverview, budgetPolicy, company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";

const co = company();
const writer = agent({ name: "Writer" });

describe("BudgetSection", () => {
  it("shows the limit, what is spent, and the state, and saves a new limit", async () => {
    let amount = 1000;
    mockFetch([
      { path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`), body: () => budgetOverview({ policies: [budgetPolicy({ scopeId: writer.id, scopeName: "Writer", amountCents: amount, observedCents: 250 })] }) },
      { method: "PUT", path: api(`/companies/${co.id}/budgets`), body: (body: unknown) => ((amount = (body as { amountCents: number }).amountCents), budgetPolicy({ amountCents: amount })) },
    ]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByText("$10.00")).toBeInTheDocument();
    expect(screen.getByText("$2.50 spent")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Monthly limit"));
    await userEvent.type(screen.getByLabelText("Monthly limit"), "50");
    await userEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(screen.getByText("$50.00")).toBeInTheDocument());
  });

  it("shows a warning state and a hard stop with the two answers, and keeps paused", async () => {
    let resolved = false;
    mockFetch([
      { path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`), body: () => budgetOverview({ policies: [budgetPolicy({ scopeName: "Writer", amountCents: 500, observedCents: 500, state: "hard_stop", pausedForBudget: true })], incidents: resolved ? [] : [budgetIncident({ scopeName: "Writer", thresholdKind: "hard", amountLimitCents: 500, amountObservedCents: 520, suggestedAmountCents: 700 })] }) },
      { method: "POST", path: new RegExp("/budget-incidents/.*/resolve"), body: () => ((resolved = true), budgetIncident({ status: "resolved", resolution: "keep_paused" })) },
    ]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByText("Writer has spent its budget for the month and is paused.")).toBeInTheDocument();
    // The raise button proposes the amount; the operator never invents a number.
    expect(screen.getByRole("button", { name: "Raise to $7.00 and resume" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep paused" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep paused" })).not.toBeInTheDocument());
  });

  it("offers no budget fields the operator has to invent: one amount, and the rest behind More", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`), body: budgetOverview({ policies: [budgetPolicy({ scopeId: writer.id })] }) }]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByLabelText("Monthly limit")).toBeInTheDocument();
    expect(screen.queryByLabelText("Warn at")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByLabelText("Warn at")).toBeInTheDocument();
    expect(screen.getByLabelText("Hold back for each run")).toBeInTheDocument();
  });
});
```

`apps/web/src/components/costs/costs-page.test.tsx` covers: the summary tiles (spend, runs, tokens) from `/costs/summary`; the breakdown table switching between Agent, Model, Provider, Project, and Person through a `Select` and re-fetching with the new `by`; a row showing the share of the total; the unpriced count shown as a plain line when it is above zero and hidden when it is zero; `TableSkeleton` while pending, `ErrorState` on failure, and `EmptyState` (icon `Coins`) when nothing has been spent.

`apps/web/src/components/agents/trust-section.test.tsx` covers: the preset as two `RadioGroupItem`s ("Standard" and "Under review") with the stored one selected; choosing "Under review" revealing the boundary pickers and keeping Save disabled until at least one project or task is chosen (the 400 the server would answer never happens); the effective claims rendered as `Badge`s and not as a checklist (claims are not a thing the operator invents); the assignment switch ("Only its manager assigns work to it"); and saving posting the patch and showing the new state.

Run: `pnpm --filter @hindsight-os/web test -- budget-section costs-page trust-section`
Expected: FAIL: the modules do not exist.

- [ ] **Step 2: The hooks and the fixtures**

`apps/web/src/lib/api/keys.ts` gains `budgets`, `costSummary`, `costBreakdown`, `taskCost`, `agentTrust`, `promotions`. `apps/web/src/test/fixtures.ts` gains `budgetPolicy()`, `budgetIncident()`, `budgetOverview()`, `costSummary()`, `costBreakdown()`, and `agentTrust()`, each a complete valid object with overrides (`approval()` came in Task 10 and `interaction()` in Task 11).

`lib/api/budgets.ts`: `useBudgets(companyId, scope?)`, `useSaveBudget(companyId)`, `useResolveBudgetIncident(companyId)`.
`lib/api/costs.ts`: `useCostSummary(companyId, range)`, `useCostBreakdown(companyId, by, range)`, `useTaskCost(companyId, taskId)`.
`lib/api/trust.ts`: `useAgentTrust(companyId, agentId)`, `usePatchAgentTrust(companyId, agentId)`, `usePromotions(companyId)`, `useDecidePromotion(companyId)`.
Each mutation invalidates `queryKeys.company(companyId)` and reports failures through `useErrorToast()`.

- [ ] **Step 3: Budgets**

`budget-section.tsx` is one card, used on the agent page's Budget tab, the project page, and settings (the company scope). It shows the limit as money, the spend as `"{amount} spent"`, a progress bar whose tone comes from `state` (`ok` neutral, `warning` warning, `hard_stop` destructive), one `Input` labelled "Monthly limit" in dollars, and a `Save budget` button. `warnPercent`, `reservationCents`, `hardStopEnabled`, and `unpricedUsagePolicy` live behind the P0 `Disclosure` labelled "More" — they have server defaults, so the operator never meets them unless they want to.

`budget-incident-card.tsx` renders one open incident: the sentence from `renderDecisionSentence({ sentence: "budget_incident", params })`, the limit and the spend, and two buttons — `Keep paused`, and `Raise to {amount} and resume` where the amount is `incident.suggestedAmountCents` formatted as money. Nothing to type: the server computed the proposal.

- [ ] **Step 4: Costs**

`costs-page.tsx`: `PageHeader`, three `StatTile`s (spend this month, runs, tokens), the unpriced line when `unpricedEventCount > 0` ("Some usage could not be priced." — one sentence, from `en.json`), and `cost-breakdown-table.tsx` under a `Select` of the five groupings. The table is `packages/ui`'s `Table` with right-aligned `tabular-nums` money and token columns and a share column. `app/[locale]/c/[slug]/costs/page.tsx` is the thin server component; `nav-items.ts` gains the Costs item (icon `Coins`) after Activity.

`run-card.tsx` shows `run.billedCents` as money when it is not null (and nothing when it is, because an unpriced run is not a zero-cost run); `task-properties-pane.tsx` shows `useTaskCost` as one line ("Cost so far: $x.xx"); `activity-page.tsx`'s today tile becomes a `Link` to the Costs page.

- [ ] **Step 5: Trust**

`trust-section.tsx` on the agent page's Trust tab: the preset as a `RadioGroup` of two items with one line of explanation each ("Standard — works across the company." / "Under review — works only where you say, and what it writes waits for you."), the boundary pickers (`TaskPicker` and a project `Select`, both existing components) revealed only for the reviewed preset, the effective claims as read-only `Badge`s, and one `Switch` for `assignment.blockAssignment`. One gradient `Save` on the view. The agent page's `Tabs` gains `trust` and `budget` after `documents`, both lazy (`TabsContent` mounts its child only when selected, which P2's tabs already do).

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint:tokens && pnpm lint`
Expected: **web baseline + 39** (budgets 3, costs 4, trust 4, on top of Task 11's 28); `lint:tokens` and `lint` exit 0.

- [ ] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): budget sections and incidents, the costs page, and the agent trust section"
```

---

### Task 13: OpenAPI coverage, the Playwright governance flow, and the full gate

**Files:**
- Modify: `apps/server/src/routes/openapi.test.ts`, `apps/web/playwright.config.ts` (the runtime env for the private server), `.github/workflows/ci.yml` (the same two variables), `docs/superpowers/plans/2026-10-19-p3-governance-money.md` (the Status line), `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` (Step 4 moves P3's three deferred items to P4 and P6)
- Create: `apps/web/e2e/governance.spec.ts`

- [ ] **Step 1: Finish the OpenAPI assertion**

`apps/server/src/routes/openapi.test.ts`: the path list gains, in sorted position:
```
      "/api/v1/agents/me/approvals",
      "/api/v1/agents/me/approvals/{id}/comments",
      "/api/v1/agents/me/approvals/{id}/resubmit",
      "/api/v1/agents/me/hires",
      "/api/v1/agents/me/interactions/{id}/withdraw",
      "/api/v1/agents/me/tasks/{id}/interactions",
      "/api/v1/companies/{companyId}/agents/{id}/trust",
      "/api/v1/companies/{companyId}/approvals",
      "/api/v1/companies/{companyId}/approvals/{id}",
      "/api/v1/companies/{companyId}/approvals/{id}/approve",
      "/api/v1/companies/{companyId}/approvals/{id}/comments",
      "/api/v1/companies/{companyId}/approvals/{id}/reject",
      "/api/v1/companies/{companyId}/approvals/{id}/request-revision",
      "/api/v1/companies/{companyId}/approvals/{id}/tasks",
      "/api/v1/companies/{companyId}/approvals/{id}/tasks/{taskId}",
      "/api/v1/companies/{companyId}/budget-incidents/{id}/resolve",
      "/api/v1/companies/{companyId}/budgets",
      "/api/v1/companies/{companyId}/cost-events",
      "/api/v1/companies/{companyId}/costs/breakdown",
      "/api/v1/companies/{companyId}/costs/summary",
      "/api/v1/companies/{companyId}/interactions/{id}/accept",
      "/api/v1/companies/{companyId}/interactions/{id}/reject",
      "/api/v1/companies/{companyId}/interactions/{id}/respond",
      "/api/v1/companies/{companyId}/interactions/{id}/verdicts",
      "/api/v1/companies/{companyId}/promotions",
      "/api/v1/companies/{companyId}/promotions/{id}/decide",
      "/api/v1/companies/{companyId}/supervisor-actions",
      "/api/v1/companies/{companyId}/tasks/{id}/cost",
      "/api/v1/companies/{companyId}/tasks/{id}/interactions",
```
the component list gains the forty schemas P3 registers: `Approval`, `ApprovalComment`, `ApprovalCommentCreate`, `ApprovalCreate`, `ApprovalDecision`, `ApprovalDetail`, `ApprovalLink`, `ApprovalList`, `ApprovalResubmit`, `ApprovalSubject`, `AgentHireByAgent`, `AgentHireRequested`, `AgentTrust`, `AgentTrustPatch`, `AssignmentPolicy`, `BudgetIncident`, `BudgetIncidentResolve`, `BudgetOverview`, `BudgetPolicy`, `BudgetPolicyUpsert`, `CostBreakdown`, `CostBreakdownRow`, `CostEvent`, `CostEventCreate`, `CostSummary`, `InboxDecision`, `InteractionAccept`, `InteractionCreate`, `InteractionReject`, `InteractionRespond`, `InteractionVerdicts`, `LowTrustBoundary`, `Promotion`, `PromotionList`, `SourceTrust`, `SupervisorAction`, `SupervisorActionList`, `TaskCost`, `TaskInteraction`, `TaskInteractionList`.

**The components assertion becomes an equality.** P2 wrote it as `for (const name of components) expect(doc.components.schemas[name], name).toBeDefined();`, which checks presence per name and so fails nothing when a name is missing from the list — `ApprovalLink` was missing from the list above until this review, and no test would have said so. Replace that line with:
```ts
    // Equality, not presence: a schema that reaches /openapi.json without being listed here is a contract nobody
    // reviewed, and a name listed here that no route registers is a dead entry. Either way the diff names it.
    expect(Object.keys(doc.components.schemas).sort()).toEqual([...components].sort());
```
Run it once and add whatever the diff names: the P0–P2 schemas the list already carries are not exhaustive either, and this is the commit that makes `components` the real list. Then three structural assertions:
```ts
    expect(doc.components.schemas.ThreadItem.oneOf).toHaveLength(3);
    expect(doc.components.schemas.InboxDecision.oneOf).toHaveLength(4);
    expect(doc.components.schemas.ApprovalSubject.oneOf).toHaveLength(6);
```

Run: `pnpm --filter @hindsight-os/server test -- openapi`
Expected: PASS; a missing *or unlisted* route or component names itself in the diff.

- [ ] **Step 2: The Playwright governance flow**

The private e2e server must run the runtime with the fake harness, so the flow can start a real run: `apps/web/playwright.config.ts`'s `server` entry gains `HOS_RUNTIME: "on"` and `HOS_FAKE_ADAPTER: "1"` to its `env` (the operator's `pnpm dev` on :4800 is untouched, and the flow's own agent lands on the fake). `.github/workflows/ci.yml`'s `e2e` job gains the same two under its `env:` block, next to `HOS_HINDSIGHT_MODE: fake`, so CI and a local `pnpm e2e` behave identically.

`apps/web/e2e/governance.spec.ts` — one approval and one question, end to end, driven through the agent door with the key from the hire's 201 body:
```ts
import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// P3 as one flow: hire an agent, take its key from the 201, have it ask for an approval over the agent door and a
// question on its task, answer both in the UI, and watch the task's sentence appear and clear. The agent API is
// driven directly (Playwright is the operator, not the agent), so no run is needed except where the route insists.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E gov ${stamp}`;
const company = { name, slug: slugify(name) };

async function removeCompany(request: APIRequestContext, id: string | null) {
  if (!id) return;
  expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`)).status());
}

test("P3 flow: an approval and a question, asked by an agent and answered by the operator", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    // The company and the agent are set up through the API: the UI paths for both are the P0 flow's job.
    const created = await request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } });
    expect(created.ok()).toBe(true);
    companyId = ((await created.json()) as { id: string }).id;

    const hired = await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } });
    expect(hired.status()).toBe(201);
    // The plaintext key is in the hire's 201 body, this once (Task 1 of P2).
    const agent = (await hired.json()) as { id: string; apiKey: { token: string } };
    const token = agent.apiKey.token;
    expect(token).toBeTruthy();

    const task = await request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Launch the site", assignee: { kind: "agent", id: agent.id } } });
    const { id: taskId, identifier } = (await task.json()) as { id: string; identifier: string };

    await test.step("the agent asks for an approval with the thing it wants approved", async () => {
      // The governance door takes a key and no run: no x-hos-run-id header here.
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/approvals`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          title: "Publish the launch post",
          rationale: "The copy is final.",
          subject: { kind: "post", body: "The new site is live.", account: "linkedin:acme", scheduledAt: null },
          taskIds: [taskId],
        },
      });
      expect(asked.status()).toBe(201);
    });

    await test.step("the inbox shows one decision, with the post on the row", async () => {
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(page.getByText("Writer is asking you to approve: Publish the launch post.")).toBeVisible();
      // Allowed enhancement 2: the thing itself, not an identifier.
      await expect(page.getByText("The new site is live.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    });

    await test.step("the task says it is waiting for the approval", async () => {
      await page.goto(`/c/${company.slug}/tasks/${identifier}`);
      await expect(page.getByText("Writer is waiting for you to approve: Publish the launch post.")).toBeVisible();
    });

    await test.step("approving clears the sentence and the row", async () => {
      await page.goto(`/c/${company.slug}/approvals`);
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Publish the launch post")).toHaveCount(0);
      await page.goto(`/c/${company.slug}/tasks/${identifier}`);
      await expect(page.getByText("Writer is waiting for you to approve")).toHaveCount(0);
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(page.getByText("Writer is asking you to approve")).toHaveCount(0);
    });

    await test.step("the agent asks a question on the task and the operator answers it on the card", async () => {
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/interactions`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { kind: "questions", title: "Which headline?", payload: { questions: [{ id: "q1", prompt: "Which headline?", options: [{ id: "a", label: "We are live" }, { id: "b", label: "Hello world" }] }] } },
      });
      expect(asked.status()).toBe(201);

      await page.goto(`/c/${company.slug}/tasks/${identifier}`);
      await expect(page.getByText("Writer is waiting for an answer: Which headline?")).toBeVisible();
      await page.getByRole("radio", { name: "We are live" }).click();
      await page.getByRole("button", { name: "Submit" }).click();
      await expect(page.getByText("Writer is waiting for an answer")).toHaveCount(0);
      await expect(page.getByText("We are live")).toBeVisible();
      // There is no operator cancel and no dismiss on a question.
      await expect(page.getByRole("button", { name: "Cancel question" })).toHaveCount(0);
    });

    await test.step("the agent sees the answer waiting for it", async () => {
      const wakes = await request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/wakes`);
      const reasons = ((await wakes.json()) as { items: { reason: string }[] }).items.map((w) => w.reason);
      expect(reasons).toContain("approval_approved");
      expect(reasons).toContain("question_answered");
    });

    await test.step("a budget hard stop asks one question with two answers", async () => {
      await request.put(`${apiUrl}/api/v1/companies/${companyId}/budgets`, { data: { scopeKind: "agent", scopeId: agent.id, amountCents: 1 } });
      // One real run on the fake harness books a cost, which crosses the one-cent budget.
      await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, { data: { reason: "manual", taskId } });
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(page.getByText("Writer has spent its budget for the month and is paused.")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: /Raise to .* and resume/ })).toBeVisible();
      await page.getByRole("button", { name: /Raise to .* and resume/ }).click();
      await expect(page.getByText("Writer has spent its budget")).toHaveCount(0);
      expect(((await (await request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}`)).json()) as { status: string }).status).toBe("active");
    });

    await test.step("the costs page shows what the run cost", async () => {
      await page.goto(`/c/${company.slug}/costs`);
      await expect(page.getByRole("heading", { name: "Costs" })).toBeVisible();
      await expect(page.getByText("Writer")).toBeVisible();
    });
  } finally {
    await removeCompany(request, companyId);
  }
});
```

Run: `pnpm e2e governance.spec.ts`
Expected: the flow passes; `foundation.spec.ts` still passes unchanged (`pnpm e2e` runs both).

- [ ] **Step 3: The full gate**

Run: `pnpm check`
Expected, all green: `pnpm typecheck`, `pnpm lint`, `pnpm lint:tokens`, `pnpm test`, `pnpm test:scripts`, `pnpm build`. Final counts, relative to the baselines re-measured at Task 1 Step 0 and adjusted by Task 2 Step 4:
- shared **baseline + 19** (Task 1's 18, Task 10's 1)
- db **baseline + 1**
- agent-mcp **baseline + 0** — with `catalog.test.ts`'s name list and stub assertions edited in Tasks 4 and 5; the count is unchanged, the file is not
- server **baseline + 56**
- web **baseline + 39**

If a number is short, the missing tests name themselves in the per-task expectations above; do not adjust the expectations to match the code.

Then walk the flows the roadmap reviews on (`pnpm dev`, one browser):
1. Inbox → the decisions group above the four task groups, one sentence and at most two buttons per row, the thing being approved visible on an approval row, oldest first.
2. An approval detail → the subject rendered, the rationale, the linked tasks, the comments, Approve / Decline / Ask for a revision, and no Resubmit.
3. A task with a pending question → the card in the thread and mirrored above the description, answered in one click, the sentence gone.
4. An agent page → Trust (two presets, the boundary only when reviewed) and Budget (one amount, the rest behind More).
5. Costs → the tiles and the five breakdowns.
6. A budget hard stop → the agent paused, one question, two answers, and the agent active again after raising it.

- [ ] **Step 4: Flip the Status line, move the roadmap's three carve-outs, and commit**

This is the last step of the plan, and it is the one that updates the roadmap. P3 does **not** close everything the roadmap's P3 row lists: three items are deferred, and a Status line that said "Complete" while the roadmap still claimed them would be the plan lying about itself. Move them, in `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`:

1. The Sequence table's P3 row, Closes column: `A2 approvals/costs, A3 approvals/budgets/trust, A1 approvals/costs/decisions pages` → `A2 approvals/costs, A3 approvals/budgets/trust, A1 approvals/costs pages`. (Inventory A1's decisions row is `/decisions` and `/decisions/queues/:key` — the decision-queue pages, which P3 does not build. P3's decisions inbox is the existing `/inbox`, not a new page.)
2. `## P3: governance and money`, the Budgets bullet: delete `subscriptions and quota windows,` from it.
3. `## P3: governance and money`, the Trust bullet: delete `principal grants,` from it.
4. `## P4: every harness and execution environment`, the adapters bullet, which already ends `…auth sessions, skill listing and sync hooks, quota windows.`: make it `…auth sessions, skill listing and sync hooks, AI subscriptions and provider quota windows.` — the quota windows are an adapter's, and the subscription rows (`ai_subscriptions`, `ai_subscription_connections`, `ai_subscription_prices`) belong with the provider that bills them.
5. `## P6: skills, plugins, routines, pipelines, auth, remaining surfaces`: in the Routines bullet, `decisions and decision queues` → `decisions and decision queues with their `/decisions` and `/decisions/queues/:key` pages`; in the Auth bullet, after `instance admins`, add `principal grants`.

Nothing is dropped from the roadmap: each item lands in the sub-project that owns the machinery it needs. Do not touch any other row.

Then, in **this** file, the `**Status:**` line at the top becomes:
```
**Status:** Complete. P3 shipped on `p3-governance-money`: approvals with typed subjects, comments and linked tasks; interactions in the task thread; budgets with reservations, incidents, and pause propagation; the priced cost ledger with summaries; trust presets with the low-trust boundary and quarantine; the decisions inbox; and P7 slice two (the supervisor). Three items the roadmap's P3 row listed were deferred rather than built, and the roadmap now says so: AI subscriptions and provider quota windows moved to P4 (they belong with the adapter that bills them), and principal grants and the `/decisions` queue pages moved to P6 (they need real roles and decision models).
```

```bash
git add apps/server apps/web .github/workflows/ci.yml docs/superpowers/plans/2026-10-19-p3-governance-money.md docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md
git commit -m "test(e2e): the governance flow — an approval, a question, and a budget stop end to end"
```

---
