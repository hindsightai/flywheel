# Centralized Inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Give the boss one place to hear from the team, reply, and complete every outstanding decision.

**Architecture:** Keep conversation history in task threads. Project existing requests into one authorized inbox read model with stable domain identifiers. Record only the recipient state, message delivery keys and resolution history that cannot be recovered reliably from existing records. Existing domain services remain responsible for applying decisions.

**Tech Stack:** TypeScript, Zod, Hono, Drizzle/PostgreSQL, Next.js, next-intl, Vitest and Playwright.

**Spec:** [Centralized inbox design](../specs/2026-12-03-centralized-inbox-design.md)

## Global Constraints

- Identify an agent by its role and team. Address the person as the boss. Use existing localized components and design tokens.
- Separate unread messages from owed actions. One obligation contributes one to Needs action across all entry points. Opening or discussing it never resolves it.
- Use subject threads as the implementation default. Preserve existing direct-chat URLs and histories. Dismissing feedback or resolving an action leaves its conversation available.
- Keep credential values and live browser URLs out of transcripts, previews, logs and receipts. Preserve version checks, permissions, and organization boundaries.

## Review Focus

1. Two distinct obligations on one task versus one obligation shown by multiple sources (task 1).
2. An old chat, a fresh subject, and a repeated send to the same agent (task 2).
3. Catalog installation with a required setup step or a delayed agent (task 3).
4. A feedback window closes during typing, or another person decides first (tasks 4 and 5).
5. An interrupted sign-in with two browser sessions for the same team (task 6).

---

For each task below, first run its named regression test and confirm it fails on the expected behavior. Run the same test after implementation, then commit that slice when green. Run server tests with `pnpm --filter @hindsight-os/server exec vitest run <test-file>` and web component tests with the equivalent web filter. Test paths are relative to each package.

### 1. Establish one inventory for counts and rows

- [ ] Create `packages/shared/src/api/mailbox.ts` and `apps/server/src/services/mailbox.ts`. Expose `listMailbox(companyId, userId, teamId?): Promise<Mailbox>` with counts and typed rows keyed by source kind and ID, optional thread, sender role and team, timestamp, and the permitted action. Add the authenticated GET route under the company and register it in the server app.
- [ ] In `test/routes/mailbox.test.ts`, seed a connected setup interaction and its sign-in, two independent requests on one task, a person-assigned task, and another organization. Assert one actionable row for setup with its sign-in available, two for the independent requests, and zero leaked rows. Assert `needsActionCount === distinctOutstandingRows.length` for each scope.
- [ ] Compose the producers behind `services/{waiting,inbox,attention,improvements}.ts`. Cover task interactions, assigned work, rule proposals and trust offers, sign-ins/reauthentication, budget decisions, held content, credential proposals and human-fixable blockers. Include optional improvements and relevant updates separately. Group shared prerequisites by an explicit source relationship rather than task ID alone. Query pre-existing pending records on first read. Reuse this count in attention/sidebar responses at cutover.

### 2. Deliver durable subject threads and replies

- [ ] Extend `packages/db/src/schema.ts`, generate the migration, and adapt `services/conversations.ts` and `routes/conversations.ts`. Preserve the existing unique direct-chat index for rollback compatibility. Store each new subject’s recipient and delivery key in a separate table with a unique origin per boss and organization. Give new subject threads independent IDs and task-backed comments. Keep legacy find/open restricted to the legacy thread. Verify migration against an existing conversation and its comments.
- [ ] Add authenticated create-thread and reply endpoints. Create with agent ID, subject, first body and client delivery key. Reply with thread ID, body and delivery key. Verify company membership, thread access and addressee on reads and writes. Persist comment and idempotency identity together. Use the existing task comment/agent wake path, with one wake per delivered boss message. Incoming agent replies update unread state for the boss. Keep legacy experimental chat gating on legacy routes; the inbox conversation path is available on standard installs.
- [ ] In `test/routes/mailbox-threads.test.ts`, cover two subjects for one agent, duplicate send after timeout, agent reply to the correct subject, another user guessing the ID, and an unavailable agent. Expect a retained history and actionable delivery failure for unavailable recipients. An inbox read must never create a thread.

### 3. Introduce the team lead on catalog start

- [ ] In `services/solutions.ts`, create the introduction in the same transaction as successful installation using the installed function, lead and recipient as its stable origin. Return the thread ID in the install response. Append the role-authored introduction without triggering a redundant agent run. Do not depend on the first scheduled task or a model response.
- [ ] Update `apps/web/src/components/catalog/start-form.tsx` and the actual post-install destination to show the introduction immediately with **Reply to team lead** opening that thread. Use the approved “Hi boss, I’m your team lead for …” copy with the actual team and catalog-specific intended first work. Bind an existing prerequisite directly when present.
- [ ] Extend `test/services/solutions.test.ts` for immediate delivery, blocked setup, successful retry/refresh and transaction rollback. Assert one introduction per install, no extra required action, and no introduction from a failed install.

### 4. Put the request and its evidence in the work pane

- [ ] Replace the redirect in `apps/web/src/app/[locale]/c/[slug]/inbox/page.tsx` with `components/inbox/mailbox-page.tsx`. Implement list, work pane, thread composer, recipient picker, independent unread marker, optional, required and resolved views, and durable deep links. Restore selection/scroll on mobile Back. Preserve drafts on send failure or navigating between rows.
- [ ] Mount/refactor forms in `components/tasks/{interaction-card,document-decision-bar}.tsx` and `components/review/decision-bar.tsx`. Reuse existing mutations for all six interaction kinds. Show plan revision, artifact preview, send destination/content, hire and rule scope as applicable. Preserve rich review with return to the same item. Adapt budget, held-content, credential and trust decisions to their existing authorized endpoints.
- [ ] Record an outcome tied to the specific request when its domain transition succeeds, regardless of entry point. Use the existing transaction for decisions with persistent side effects. Revalidate and return the recorded outcome after a concurrent decision. Never infer approval from message text. Refresh row, history, and badge together.
- [ ] Add `test/components/inbox/mailbox-page.test.tsx` and extend server domain tests. Verify clarifying reply keeps approval pending, stale plan cannot approve a newer revision, shared decisions clear for every eligible viewer, and a secure credential submission leaves no value in history.

### 5. Model optional feedback explicitly

- [ ] Extend `packages/shared/src/api/interactions.ts`, the question tool in `packages/agent-mcp/src/catalog.ts`, and `apps/server/src/services/{interactions,improvements}.ts`. Carry the current course, what feedback can change, and an observable close condition keyed to a work milestone, revision, terminal state or real deadline. Update agent-facing guidance so an expected answer creates an actionable request. Keep existing optional setup asks valid while their work is open.
- [ ] Implement per-recipient feedback and dismissal receipts. On read and on submit, evaluate source validity. A superseded or expired invitation shows why it closed. Preserve late typed text locally. A submitted response reaches the team once with its original context.
- [ ] Add `test/routes/mailbox-feedback.test.ts` for dismiss and answer by one recipient, a second recipient still eligible, automatic closure for both, legacy optional tasks, and expiration during submission. In the component suite verify Dismiss and Give feedback and the unchanged required count.

### 6. Bring browser and connection handoffs into Inbox

- [ ] Reuse `components/tasks/{connect-panel,task-browser-panel}.tsx` from a browser request detail. Open the browser ID returned for the request. Show Resume after navigating away, with a discoverable Browser requests filter over the same rows. Preserve provider-specific OAuth/credential paths.
- [ ] Complete only on confirmed connection and handback as required by the domain flow. A failed, cancelled, or interrupted login remains recoverable. Returning to Inbox restores the selected conversation. Confirmed completion from the task screen updates the same row.
- [ ] Add `test/components/inbox/browser-handoff.test.tsx` with two sessions for one team. Assert the requested session opens and resumes, opening alone does not resolve it, and a handback finishes the correct request once.

### 7. Switch entry points and verify the complete journey

- [ ] Route Waiting on You, old decision aliases, team filters, sidebar, task board, overview, and request toasts to canonical Inbox URLs. Update `components/nav-items.ts`, `components/shell/sidebar.tsx`, `components/organization-events.tsx`, and legacy route tests. Mirror live updates across all entry points. Preserve URLs for source tasks, documents and review pages.
- [ ] Add `apps/web/e2e/centralized-inbox.spec.ts`. On desktop and mobile, start a catalog team, see its immediate introduction, reply, receive an agent reply, open a required request, review evidence, decide, and inspect the receipt. Also exercise legacy navigation, browser resume, optional expiry, and work already pending before rollout. Use controlled agent/browser fixtures for reproducible transitions.
- [ ] Run `pnpm e2e -- centralized-inbox.spec.ts`, the affected governance, browser, catalog, and chat suites, then `pnpm check`. Inspect desktop and mobile for focus, overflow, role/team labels, and Back behavior. Require matching counts across inbox, teams, and sidebar before retiring the old default route.
