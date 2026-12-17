# Inbox replies and review handoffs implementation plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task by task.

**Goal:** After a person replies to a required inbox message, the thread immediately leaves Needs action. It returns only when there is a decision the person can actually make.

**Architecture:** Keep one conversation and its history of attempts. Close the actionable attempt when the person hands the work back. Keep the reason, responsible agent, and outstanding review obligation until the agent explicitly returns a decision or the work is withdrawn. Use that state in every read and write path.

**Tech stack:** TypeScript, Zod, PostgreSQL, Drizzle, React, Vitest, Jest, Playwright.

**Design:** The accepted behavior is specified below. The existing [request thread design](../specs/2026-12-03-inbox-request-threads-design.md) and [work-product review design](../specs/2026-12-12-work-product-review-and-delivery.md) define the thread, attempt, revision, and authorization contracts this change extends.

## What failed

On vm2, the owner asked the Producer to cut a paragraph. The web composer set `keepApprovalOpen: true` because the pending approval contained a document. The server saved the reply, woke the Producer, and left the original approval open. The Producer described a shorter script in a message. The owner could still approve the original 242-word text. The badge accurately reflected that stale action. Changing only the badge would leave a live authorization bug.

## Behavior to ship

| Event | Next turn and controls | What happens to the decision |
|---|---|---|
| Owner approves the displayed revision | Show the decision receipt | Apply the authorized effect once against the displayed attempt and revision. |
| Owner requests changes, including through the inline editor | Show “Changes requested · Waiting on Producer,” using the assigned role | Retire the old approval. Preserve the note, edits and comments. Require a revised submission before returning this decision. |
| Owner asks a question | Show “Waiting on Producer” | Suspend the decision. An answer can return the same revision only if its content and authorization still match. |
| Owner sends an ordinary reply | Show the receiving role as responsible | Deliver the words as written. Require an explicit handback before making a review actionable again. A reply to a plain question answers that question. |
| Agent sends an acknowledgment or progress update | The message can be unread. It creates no owner action. | The outstanding work stays with the agent. |
| Agent returns the decision | One message in the original thread contains the answer or change summary, the material and the decision controls | Create one current attempt. Show Needs action to people authorized to decide. For revised work, open the submitted revision and offer its comparison. |

## Global constraints

Apply these rules to catalog and custom teams. Use declared capabilities, permissions, actual request kind, and review state. Preserve the separate source controls for access, sign-in, or other required external actions. An ordinary reply cannot grant access, approve publication, or waive an underlying prerequisite. Preserve the sidebar's count of distinct unread-or-actionable threads.

## Review focus

Cover five cases explicitly: a reply racing an approval in another tab, an edited revision while a question is pending, multiple replies before the agent answers, a crashed agent after posting “Done,” and an older pasted-document approval with no canonical revision.

## 1. Make replying an atomic handoff

**Files:** `packages/shared/src/api/mailbox.ts`, `apps/server/src/routes/conversations.ts`, `apps/server/src/services/{request-threads,document-review}.ts`, `apps/server/src/repos/{request-threads,request-reviews}.ts`, `packages/db/src/schema.ts` and an additive migration as needed.

- [ ] Reproduce the incident in `apps/server/test/routes/conversations.test.ts`. Submit the legacy flag with the owner's cut request. Assert the old attempt loses all decision controls immediately and approving it from another tab returns 409 with zero effects. Run the test before changing behavior.
- [ ] Add an explicit reply intent (`reply`, `question`, `request_changes`; default `reply`). Accept old clients' `keepApprovalOpen` as question intent. Preserve idempotent replay of already-recorded commands. Keep guards for the expected attempt, permission, active source and delivery key.
- [ ] In the existing transaction, persist the reply, retire the attempt, update its source/obligation, and record the receiving agent and wake. On approval threads retain the originating attempt, pinned subject, intent, and owner-message ID for a later handback. For a plain question settle its source and deliver the answer. Keep later replies on the same pending handoff and advance its latest owner-message ID.
- [ ] Route direct edits, inline comments and a text-only change request through the existing document-review submission semantics. Preserve reviewer-authored text, annotations and learning evidence. Question-only text should reach the agent without becoming a standing editorial rule. Roll back the entire command on validation or permission failure.
- [ ] Run the conversations and document-review route suites. Race reply versus approve and retry each command. Assert one committed result, one wake for a replayed command, and no partial edits. Commit the contract and server transition together.

## 2. Return a real decision in the same thread

**Files:** `apps/server/src/services/{interactions,reconcile-request-threads,request-threads}.ts`, `apps/server/src/repos/request-reviews.ts`, `apps/server/src/runtime/prompt/{wake,review-recovery}.ts`, `packages/agent-mcp/src/catalog.ts`.

- [ ] Add failing cases in `apps/server/test/routes/agent-reviews.test.ts` and `apps/server/test/services/reconcile-request-threads.test.ts`. A progress message saying “Done” must leave the agent responsible. Retry the actual handback twice and expect one actionable attempt and one notification.
- [ ] Extend the existing structured request/review operations with a reference to the pending handoff and latest owner message. Validate them under lock. Return the response body and decision in one message. Require the current authorized actor, current revision and current action scope. Reject stale answers after intervening owner feedback. A new plain question can use the existing structured question operation.
- [ ] For explicit changes, require a newer reviewable revision. For a question, allow the same verified revision with an answer. For ordinary free text the agent acts on the feedback and explicitly submits what it is asking the person to decide. Never infer approval from prose. For legacy pasted scripts, bind a revised submission to an identified document revision before offering revision approval. Leave ambiguous snapshots readable in history.
- [ ] Include intent, thread, owner message, and pinned material in the wake. Recovery should find the outstanding handoff even if the agent already posted an acknowledgment or the original task ended. Resume the responsible agent through existing recovery, deduplicate wakes, and honor closed or withdrawn work. Recovery cannot invent an answer, resurrect an obsolete approval, or perform delivery.
- [ ] Run the agent-review and reconciliation suites. Verify a changed revision, destination or operation invalidates the earlier decision and that a different team cannot return it. Commit.

## 3. Make list, badge, reader and actions agree

**Files:** `apps/server/src/repos/request-threads.ts`, `apps/server/src/services/mailbox.ts`, `packages/shared/src/api/mailbox.ts`, `apps/web/src/components/inbox/request-thread.tsx`, `apps/web/src/components/review/{document-review-session,review-deliverable-page}.tsx`, `apps/web/src/messages/en.json`.

- [ ] In the mailbox service and request-thread component suites, test an initially read, actionable thread. After replying it contributes zero to Needs action. An unread acknowledgment contributes one to the sidebar and zero to Needs action. An unread actionable handback contributes one to each. Opening it clears unread while preserving the pending action.
- [ ] Return the waiting reason and responsible role alongside the existing attempt and permission-filtered actions. Drive the All row, Needs action filter/count, sidebar union, reader footer and standalone review controls from the same actionable state. Revalidate it on direct decision endpoints, including deep links.
- [ ] Give the reader explicit **Approve [action]**, **Request changes**, and **Ask a question** controls. Text alone is enough to request changes. Keep the ordinary thread composer available. Place the active controls below the latest conversation, label the agent's turn, and retain historical receipts. Update the selected thread and counts together on success. On failure keep the draft and reload the current decision on conflict.
- [ ] Run `pnpm -C apps/web exec jest --runInBand test/components/inbox/request-thread.test.tsx` and `pnpm -C apps/server exec vitest run test/services/mailbox.test.ts`. Check both mobile and desktop and a viewer without decision permission. Commit.

## 4. Upgrade existing threads and prove the journey

- [ ] Add an upgrade fixture for an original open attempt followed by a committed owner reply with `keepApprovalOpen: true` and an agent acknowledgment. Reconcile only when that original attempt is still current and the reply can be matched by ID. Preserve later valid handbacks and completed decisions. Make the repair idempotent and report ambiguous rows for inspection. Do not generate messages or approvals from historical prose.
- [ ] Extend `apps/web/e2e/centralized-inbox.spec.ts` with the baby-carrots sequence. Verify immediate removal from Needs action, stale approval rejection, harmless “Done,” one revised submission, the exact shorter script on reopen, and approval of that revision. In `apps/web/e2e/inline-document-review.spec.ts` run a custom report through question → answer → same-revision approval and through comments/edits → new revision. Include a plain inbox question answered without a review.
- [ ] Run `pnpm check` and `FLYWHEEL_HINDSIGHT_MODE=fake pnpm e2e centralized-inbox.spec.ts inline-document-review.spec.ts`. Verify old and new clients against the upgraded server before shipping the UI. Commit the fixtures and upgrade changes.
- [ ] At rollout compare open attempts with actionable sources, waiting handoffs with responsible recipients, and sidebar totals with distinct thread IDs. On vm2 inspect the motivating thread read-only and record which revision, if any, the owner can approve. A later legitimate decision on that thread must survive the upgrade.
