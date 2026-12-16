# Owner decisions in the inbox implementation plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development to implement the tasks below. Steps use checkboxes for tracking.

**Goal.** Give the owner one understandable decision about the actual deliverable, one place to give feedback, and confidence that an accepted decision will carry through to execution.

**Architecture.** Extend the existing review obligation, attempt, conversation and receipt. The obligation identifies the decision across runs. The attempt pins what the owner saw and what acceptance authorizes. The receipt records the outcome. Keep these distinctions in the feedback, presentation, notification and execution paths.

**Stack and starting point.** TypeScript, PostgreSQL/Drizzle, React, Vitest and Playwright. Develop through `7bfcd115` already restores authored subjects, routes inbox questions into feedback, and preserves the handoff when rework replaces a held task. Keep their tests. These fixes do not implement the new review surface. [Design and incident evidence](../specs/2026-12-15-owner-decisions-and-inbox-reviews.md)

## Global constraints

- Apply the same behavior to catalog and custom functions through declared stages, capabilities and permissions. Use shared tables. Preserve the existing YouTube dashboard rendering.
- Keep the owner's early concept review, script approval and internal adversarial review. The approved scope determines whether later work needs another decision.
- Preserve private recipients, exact revisions, destination/account constraints, editor changes, inline comments and historical receipts. A feedback submission can never authorize execution.
- Introduce the backend contract before switching clients. Existing open reviews and older clients must continue to work during rollout.

## Review focus

| Case | Proof |
|---|---|
| Two runs request the same decision with different wording or keys | Tasks 1–2 return one active attempt or the existing receipt. |
| A field hidden in working notes affects a purchase or publication | Tasks 3 and 6 disclose and enforce the actual operation. |
| A mixed message arrives during reassignment, or the user retries Send | Task 4 delivers both requests exactly once and preserves the feedback. |
| The reader stays open across replacement or a permission change | Task 5 preserves the draft and prevents submitting against the wrong revision or identity. |
| An internal review discovers a flaw after approval | Task 6 distinguishes changes within approved direction from departures that need an amendment. |

## Task 1 — Give each owner decision a durable identity

**Files.** Extend `packages/db/src/schema.ts`, add the next repository migration, and extend `apps/server/src/repos/request-reviews.ts` and `apps/server/src/repos/request-threads.ts`. Add repository integration coverage for concurrent creation.

- [ ] Start with failing database tests. Race two transactions for one checkpoint occurrence. Assert one obligation and one open attempt. Change only the recipient, authorized operation, destination or explicit independent decision slot and assert independent obligations.
- [ ] Extend the shared obligation to cover checkpoint and ad hoc decisions. For checkpoints, resolve by organization, work item, checkpoint occurrence, recipient and operation scope. Persist a server-issued decision slot for an ad hoc ask. Expose the obligation ID in task handoffs. Use database uniqueness and transaction locking on the stable identity. Keep the delivery key for replaying a single submission.
- [ ] Backfill identifiable existing obligations in place. Preserve their thread IDs, open attempt IDs, exact revision bindings and receipts. For ambiguous legacy records, keep distinct history. Test migration from an older populated schema, including two similar titles that represent different decisions.
- [ ] Verify both concurrent creation and migration, then commit the storage contract independently.

## Task 2 — Route every submission and notification through that identity

**Files.** Start at `apps/server/src/services/interactions.ts`, `request-thread-authorship.ts` and `slack-inbox-worker.ts` in the same directory. Follow callers of the existing approval and review tools in `packages/agent-mcp`, including assignment, supervision and recovery.

- [ ] Replay the actual race as a failing service test. A supervisor creates a decision-bearing task, submits from its own run, and the assigned agent submits 30 seconds later with a fresh key and subject. Repeat after acceptance and with two explicitly independent slots.
- [ ] Give both runs the same obligation ID at assignment. On submission, authorize the caller, lock the obligation and return the existing attempt for the same proposition, or its receipt if already settled. Allocate and publish the first ready attempt atomically with its source and durable notification event. Keep retry/recovery safe across process restarts.
- [ ] Record changes to cover wording on the existing conversation. Replace an open attempt only when its bound material or authorized scope changes. Retire the previous action and identify the difference. Route post-acceptance departures through Task 6. Internal checks and routine handoffs stay in task activity.
- [ ] Assert inbox badge, Slack delivery and receipt counts for first submission, retries, a heading correction and a material replacement. A replacement produces one alert in the existing conversation. Unauthorized or private records must never leak through deduplication. Run the Slack worker and request-thread suites, then commit.

## Task 3 — Declare what the owner reviews and what approval permits

**Files.** Extend the checkpoint declarations in the shared API, the attempt/read models in `packages/shared/src/api/mailbox.ts`, and the approval assembly in `apps/server/src/services/interactions.ts`. Update the catalog installer and agent tool contracts consuming those declarations.

- [ ] Test two fixtures first. A rendered cut has a primary playable asset and supporting production notes. A custom purchasing function has a primary editable quote, supporting comparisons, and a purchase limit and supplier. Reuse the fixtures in the UI and execution tests.
- [ ] Add an optional owner-view declaration referencing existing fields, sections, documents or assets. Resolve it at submission to immutable IDs and values. Project the authored question, short change note, primary material, evidence and validated consequence from the attempt. Generate approval wording from the actual authorized operation. Preserve destination, account and amount where applicable. Missing required evidence must prevent authorization.
- [ ] For old open reviews, present the pinned material already on the attempt. Use a verified matching attachment for playable material. Preserve access to the complete revision. Do not guess a document's important paragraphs or display the deliverable again in the cover note.
- [ ] Audit installed stage instructions and task templates as well as catalog defaults. Compare the tool named, materials requested and authorization boundary against the effective checkpoint. Generate submission mechanics from the declaration. Preserve local domain criteria and owner-authored approval boundaries. Produce a proposed reconciliation for any change that alters those boundaries.
- [ ] Verify migration fixtures, shared schemas and catalog tests for both examples. Commit the read model and compatibility path.

## Task 4 — Accept one feedback submission and handle its contents

**Files.** Extend the reply contract in `packages/shared/src/api/mailbox.ts`, `apps/server/src/services/request-threads.ts`, `interactions.ts`, `feedback-router.ts` and `document-review-handoff.ts`. Reuse the existing revision-request, stage-rework, wake and durable-feedback paths.

- [ ] Add a neutral feedback intent alongside legacy reply intents. Require the shown attempt, reviewed revision where applicable, delivery key and exact owner text. In one transaction persist the message, bind its revision, hand the turn to the responsible agent and record its receipt. A replay returns that receipt. Keep execution unauthorized.
- [ ] Give the receiving agent one handoff with the owner's text, reviewed material and permitted outcomes. It may answer in-thread, initiate rework with the same note, do both, or ask for clarification. Commit outcomes against the original message ID so recovery can complete a missing answer or revision without duplicating the other. Reuse server revision checks when starting rework. A question answered without a change returns the same decision to the owner.
- [ ] Route the same message through the existing task-comment feedback policy. Keep the lasting-instruction decision distinct from acting on this deliverable. The receipt and waiting status must reflect what actually happened. Show “Feedback sent” on delivery and “Waiting for revised cut” only after rework starts.
- [ ] Exercise a question, correction, mixed message, ambiguous instruction, repeated Send, agent restart and a stage move replacing the original task. Assert one message, one handoff, zero approvals and the expected answer/revision on the same thread. Run the feedback-router, send-back and request-thread suites, then commit.

## Task 5 — Replace the four review buttons

**Files.** `apps/web/src/components/inbox/request-thread.tsx`, `document-reader.tsx`, `apps/web/src/messages/en.json`, `apps/web/test/components/inbox/request-thread.test.tsx` and `apps/web/e2e/inline-document-review.spec.ts`.

- [ ] Write component tests against the Task 3 fixtures. For the cut, assert a playable file, **Approve cut for upload**, **Feedback for the Producer**, and **Send**. For the quote, assert the pinned quote and the purchasing consequence. Assert one action area whether the reader is open or closed.
- [ ] Build one shared review action area. Bind approval to the current attempt and validated consequence. Submit the feedback box through Task 4. Put supporting notes behind a labeled disclosure. Preserve the existing inline editor and comments on editable documents. Keep ordinary messages and structured access or choice requests on their existing controls.
- [ ] Persist an unsent draft against user, thread and shown attempt. On replacement, explain what changed, retain the text, display the replacement and require deliberate resubmission. On permission loss, block sending and keep the draft scoped to its author. Existing receipts remain readable.
- [ ] Verify keyboard flow and desktop/mobile layouts. Play the cut, type feedback, expand and close notes, edit/comment on the quote, switch threads and retry Send. Confirm one action area, no lost text, one message and no accidental approval. Commit the shared UI.

## Task 6 — Preserve accepted direction and handle amendments

**Files.** Extend shared decision storage and `apps/server/src/repos/request-reviews.ts`. Apply it in `apps/server/src/services/interactions.ts`, `document-review.ts`, downstream work-product writes, stage release, external execution and `lookback-reports.ts`.

- [ ] On approval, store the scope (investigation, direction, exact material or execution), accepted values and revision/asset references with the receipt. Pass applicable baseline IDs to downstream tasks. Preserve owner edits and bind comment responses to the revised passages.
- [ ] Check base revision and protected fields on writes and again at release. Allow internal alternatives and permitted copyedits. For prose direction, record the agent's account of compliance, affected passages and any proposed departure. A semantic conflict needs an explicit disposition before release.
- [ ] Present a material departure as one amendment in the original conversation with the accepted choice, proposed difference, evidence and consequence of declining. Acceptance replaces only the affected scope. Decline preserves the original decision. If neither path is executable under that decision, show the actual block.
- [ ] Test three distinctions: restructuring a script within an approved topic proceeds to script review; changing wording the owner explicitly approved requires an amendment; changing a supplier or price invalidates the old execution authority. Race acceptance against replacement. Assert that stale clicks have no effect, each permitted external action executes once, and the lookback can retrieve the owner edits, feedback and outcome. Commit.

## Task 7 — Roll out to existing teams and verify against real review shapes

- [ ] Rehearse migration on a production-shaped copy. Compare open decisions, receipts, pinned assets, permissions and recipient scope before and after. Verify the old fishpond link opens the same revision and media under the new controls. Verify a custom team's open quote gets the same behavior. Use fixtures or a copy for decisions that would affect real work.
- [ ] Ship additive storage and compatible reads first, then submission producers, unified feedback and presentation, then baseline enforcement. Enable clients only against a server supporting the new intent. A client rollback must preserve decisions already recorded in the new format.
- [ ] Run server, shared, agent-tool and web tests, the Playwright review flows on desktop/mobile, and the existing dashboard parity suite. Require CI and the release workflow to pass before upgrading vm2. Verify service health and read both an existing review and its receipt after deployment.
- [ ] Compare duplicate open obligations, stale-action conflicts, repeated alerts per decision event and samples of cover-note repetition before and after rollout. Investigate any lost feedback, authorization-scope mismatch, or alert emitted by a presentation-only change before expanding rollout.
