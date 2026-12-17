# Work-product review and delivery implementation plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task by task. Check off a task after verifying its observable result.

**Goal:** An owner can edit the current work, make one decision about a specific revision and action, and see who is responsible until the destination confirms the outcome.

**Architecture:** Keep product review obligations, threads, revision-bound attempts, product-linked tasks and evidence. Enforce each guarantee where the system writes the corresponding fact. Extend the existing connector delivery claim to cover browser execution and scoped operations.

**Tech stack:** TypeScript, Zod, Drizzle, PostgreSQL, Vitest, the agent MCP catalog and the web inbox.

**Spec:** [Reviewed design](../specs/2026-12-12-work-product-review-and-delivery.md) · [Incident and executable reproduction](../../notes/2026-12-12-workflow-and-post-1.md) · [Independent Claude Code review](../../notes/evidence/post-1-workflow/claude-code-review.md)

## Global constraints

Apply the same contracts to catalog and scratch teams using declared capabilities, stage policy, permissions and evidence. Use shared storage. Preserve historical receipts and owner feedback. Make no inference of permission to publish from prose, a login, a draft URL or a past generic approval. Isolate all external execution tests from real accounts.

## Review focus

| Failure to inject | Required result | Task |
| --- | --- | --- |
| Owner edits while an agent stages a file | Conflict leaves no visible asset, revision or artifact | 1 |
| Two runs, different task IDs, same decision | One active thread, same editable revision | 2 |
| Old editor or old agent client after upgrade | No stale effect, no fallback approval | 1–3 |
| Parent closes a child still awaiting approval | No product handoff until its prerequisites are met | 4 |
| Worker dies after remote success, before recording the result | One remote draft, or an explicit unresolved blocker | 6 |

## Execution order and verification

Tasks 1 and 2 address independently reproducible defects and may land separately. Task 3 switches the inbox and retires the competing producer after Task 2. Task 4 can run alongside them. Task 5 binds delivery scope to the gate from Task 2. Task 6 consumes that binding. Task 7 exercises the complete path. Each task ends in a separate commit with its focused test result. Run server commands below from `apps/server` with an isolated PostgreSQL test database. Run `pnpm check` from the repository root before release.

### Task 1. Protect every canonical revision write

**Code:** `packages/shared/src/api/work-products.ts`, `packages/agent-mcp/src/catalog.ts`, `apps/server/src/routes/agent-me.ts`, `apps/server/src/services/{agent-api,documents,document-review}.ts`, `packages/db/src/schema.ts` and its generated migration.

- [ ] Split the stale-write half of the incident fixture into `test/routes/agent-work-products.test.ts`. Verify a failing assertion on today's code: after Monday → Friday via the owner editor, an agent writing from Monday must receive 409 and the current body must still say Friday.
- [ ] Return an explicit `currentRevisionId` with the body on agent reads. Send `{baseRevisionId: UUID | null, operationId: UUID}` for canonical writes. Explicit null means create only. Preserve it through MCP serialization. Omission by a legacy replacement caller returns a precondition error explaining how to reread and retry. Never fill in the base from current server state.
- [ ] Apply compare-and-append under the product lock in `writeDeliverableWithin`. For agent writes, record operation ID and input fingerprint with the revision, uniquely scoped to the caller and target document. Check authorization before replay. Identical retry returns the original revision even after subsequent edits. Changed input with the same operation ID conflicts. Include file identity in the fingerprint. On stale input return current revision ID and applicable review-submission reference.
- [ ] Trace all callers, including file handover with `deliverable: true` and body/document handovers that write revisions. A handoff that transfers an already-authorized immutable revision keeps its existing checks. Keep generic `edit_document` refusal for deliverables. For a file staged before the transaction, clean up only unreferenced staged bytes on failure. Do not roll back a shared asset referenced elsewhere.
- [ ] Cover concurrent first creates, same-run sequential writes, retry after response loss, a stale file handover, and a fresh write adding a chart while retaining Friday. Assert revision, artifact, review, wake and asset counts across the conflict. Preserve text-only changes to an existing file. Run `pnpm exec vitest run test/routes/{agent-work-products,agent-edit-document,version-media,document-review}.test.ts` and agent MCP catalog tests before committing.

### Task 2. Resolve product reviews from any authorized task

**Code:** `packages/agent-mcp/src/catalog.ts`, `apps/server/src/{routes/agent-me,services/interactions,services/reviews,services/document-review,repos/request-reviews}.ts`, review obligation and attempt records in `packages/db/src/schema.ts`.

- [ ] In `test/routes/agent-reviews.test.ts`, invert the other characterization: the report lead and chart-task agent concurrently request the same product checkpoint. Expect identical thread IDs, one active obligation and editable targets pinned to the canonical document. Also test a permitted, separate chart decision on that same revision.
- [ ] Extend the request tool with a discriminated scope for product checkpoint or task artifact. Product calls name the product and workflow checkpoint; asset calls name the owned artifact. Allow ordinary questions and read-only shares through their existing paths. Validate the actual subject, team, company, recipient and authority before lookup or creation. An asset request targeting the canonical article must resolve to an authorized product gate or fail explicitly.
- [ ] Resolve the execution task and effect from current workflow state. Keep the initiating task/run as provenance. Extend `reviewGate` and `existingReviewThread` so the active occurrence survives task replacement and rework. Use the existing unique index on company/product/active gate. Its key distinguishes recipient, checkpoint occurrence and intended effect, including destination and operation when supplied by Task 5. Use conflict-safe insertion and refetch inside the transaction. A closed checkpoint returns its recorded result or a precise prerequisite error.
- [ ] On a changed revision create a fresh attempt in the same open thread. Reject submissions from the old attempt, including when sent from a still-open browser tab. Commit receipt, effect and wake together or use the existing transactional scheduling seam. Duplicate submission returns the original receipt. Test changed recipients, distinct effects, cross-team denial, replaced tasks and reply-without-approval. Run `pnpm exec vitest run test/routes/{agent-reviews,document-review}.test.ts test/services/{reviews,review-handoff-stall}.test.ts`.

### Task 3. Present and resume the actual owner decision

**Code:** `apps/web/src/components/inbox/{request-thread,mail-decision,document-reader}.tsx`, `apps/web/src/components/review/document-review-session.tsx`, `apps/server/src/runtime/prompt/review-recovery.ts`, agent tool schemas and interaction dispatcher from Task 2.

- [ ] Render the actionable heading, button and subject from the verified effect. Assert distinct controls for asset acceptance, approval to upload a draft and authorization to publish; agent prose remains in the message. A document share opens the reader without a decision. A product edit opens the exact attempt, shows changes and retains anchored comments, including unresolved anchors.
- [ ] For old pending requests, resume a formal gate only when the recorded binding is unambiguous. Show the actual consequence of legacy task approval or generic assent. Preserve answered receipts and conversations. Never merge by title or body. For an unbound privileged action, open one fresh, scoped decision. Exercise this with copies of historical row shapes.
- [ ] Switch every supported request producer to the validated schema, including completion-triggered reviews. Remove instructions to reconstruct an approval with a new delivery key once the recovery test resumes the existing thread. Verify a stale client receives an actionable error instead of creating another product approval.
- [ ] Run server `test/runtime/prompt/wake.test.ts` and `test/routes/agent-reviews.test.ts` with Vitest; from `apps/web` run `pnpm exec vitest run test/components/inbox test/components/review`. Verify the reworker receives the owner's submission and the existing lookback still sees it.

### Task 4. Replay the historical terminal transition

**Code:** `apps/server/test/services/rule-holds.test.ts`, `apps/server/src/services/{tasks,stage-moves,approval-effects,agent-api}.ts`.

- [ ] Recreate the final-stage move on 887, assignment of 888 to a second run, and the parent run closing 888 before any owner receipt. Snapshot pending holds, product events, authorized revision and handoff artifacts after **each** command. Repeat for owner action and recovery entry points.
- [ ] Require zero unauthorized handoffs, while a support task can close normally. Then approve the exact revision and explicitly transfer it. Require one handoff and permit later owner confirmation. If current code passes, commit the regression alone. If it fails, identify the first invalid transition and route that caller through the existing guard.
- [ ] Run `pnpm exec vitest run test/services/{rule-holds,stage-moves,stage-refusals,historical-work-outcomes}.test.ts`. Keep the historical-resume case green.

### Task 5. Bind the delivery promise at plan acceptance and approval

**Code:** `apps/server/src/services/{plans,rule-holds,work-evidence}.ts`, `apps/server/src/repos/{request-reviews,completion-evidence}.ts`, shared work-product contract and database schema.

- [ ] In `test/services/plans.test.ts`, install an article team and create a custom team sending a client report to a portal. Test explicit manual handoff, declared connection, usable browser with no connector, expired session, and no usable route. Assert discovery performs no external write.
- [ ] Persist the resolved destination/account, operation, actor, allowed execution method and required evidence using the function's declarations and plan version. Pin this scope to the review or policy authorization alongside the revision. Bind a declared material check to the actual revision: four diagram files or placeholders alone do not satisfy four embedded references. Apply an equivalent configured check for the custom report.
- [ ] A change in revision, operation, destination or account requires revalidation and an appropriate new authorization before dispatch. A public-release grant and a draft-upload grant have distinct effects and evidence. Reuse the accepted destination without asking the owner again. A failed access check yields a precise blocker owned by the delivery actor.
- [ ] Verify plan acceptance, gate identity and evidence checks with `pnpm exec vitest run test/services/{plans,rule-holds,work-evidence}.test.ts test/routes/agent-reviews.test.ts`. Add the changed-destination concurrency case to Task 2's tests.

### Task 6. Claim and reconcile external execution

**Code:** `apps/server/src/services/{delivery-calls,browsers,work-evidence}.ts`, `apps/server/src/repos/{final-stage-waits,work-outcomes}.ts`, delivery invocation storage and browser/connector dispatch callers.

- [ ] Trace `claimDeliveryCall`. Today it can return null for a task without a product and searches prior invocations by product, connection and tool. Create the failing test for a conversation-triggered product delivery. Resolve or create the authorized product-linked execution task before dispatch. Reject an unresolved target for this operation; ordinary non-delivery tool calls remain available.
- [ ] Claim by authorized operation occurrence, revision and resolved destination. Check authorization under lock and store the claim before the external write. Use the same claim semantics for the declared browser delivery path. Reuse existing invocation storage where possible; keep one authoritative claim if a shared record is needed for transports with different invocation schemas. Concurrent dispatchers cannot both send.
- [ ] Store remote reference, actor, time, attempt, revision, destination and verification result as product-linked evidence. On a lost connector response, reconcile using its original provider key when supported. For browsers, verify the saved remote identity and content in the intended account. If the result cannot be identified safely, persist an uncertain blocker and surface its owner. Recovery may inspect or resume an authorized operation; it must never retry a blind send.
- [ ] Add `apps/server/test/services/product-delivery-execution.test.ts` with a simulated destination counting writes. Kill the worker immediately after successful upload; resume twice. Assert one remote object and one verified result. Exercise ambiguous lookup, identical titles in different accounts, no connector key, concurrent starts, expired session, delivery through a conversation, and a subsequent denied public release. Confirm connector flows with the existing test suite before committing.

### Task 7. Verify what the owner sees and roll out

**Code:** `apps/server/src/repos/work-outcomes.ts`, `packages/shared/src/api/work-products.ts`, existing work-product and inbox consumers, `apps/server/test/services/{work-outcomes,historical-work-outcomes}.test.ts`, `apps/web/test/components/work-products/`.

- [ ] Project authorized, blocked, uncertain, draft uploaded, handed to owner and published states from the actual grant, attempt and accepted evidence. Draft verification never increments published counts. Explicit manual handoff shows the owner as responsible where appropriate. Preserve known historical events, including legitimately verified publication.
- [ ] Run the entire owner journey on both teams. Edit and comment, submit for revision, reject a stale writer, accept the corrected revision, upload once, and observe the remote draft in product history even when the action started in the inbox. Verify a separate release grant is necessary only where declared. Assert the current revision, outstanding inbox actions, next actor, external write count and evidence after each step.
- [ ] Ship additive schema/reads first, then updated clients and enforced write/review contracts, then scoped execution and its projections. Audit old open reviews and uncertain invocations read-only. Check for duplicate live gates, conflicts that mutated records, and authorized work with neither evidence nor a responsible actor. Historical cleanup must never enqueue delivery.
- [ ] Run `pnpm check`. Release each boundary only with its listed regressions passing. If dispatch must be disabled, stop new claims, retain receipts and uncertain attempts, and reconcile those attempts before enabling dispatch again.
