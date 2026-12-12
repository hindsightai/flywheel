I've read both documents and the cited code. Here is my independent review.

---

# Review — Post 1 analysis (`2026-12-12-workflow-and-post-1.md`) and the review/delivery design (`2026-12-12-work-product-review-and-delivery.md`)

## Verdict

Both documents are accurate where I could check them against the code, and unusually disciplined about separating what happened historically from what still reproduces. The two "reproduced" defects are real and the code paths behave as described. The design targets the right files and the right mechanism (route every product decision through the one gate table). My concerns are about scope creep in the write-precondition change, two alternate writers the design under-specifies, and one connector-less delivery assumption.

## What I could and could not verify

- **Verified against code:** the cross-task review asymmetry, the stale-write asymmetry, the gate/obligation dedup boundary, the historical-handoff guard, and the final-stage recovery exclusions. Evidence below.
- **Could not run:** I did not execute the suite, so "both outcomes reproduced, 25 tests passed" (notes line 88) and "two failures reproduce on the current server" (design line 16) remain the authors' reported claims. The characterization fixture at `/Users/christopher/repos/hindsight-os/docs/notes/evidence/post-1-workflow/characterization.test.ts` asserts exactly the two behaviors the code supports, so the claim is consistent with the code, but it is a reported pass, not one I reproduced.

---

## Analysis review

### Strengths

- The historical/reproduced split is handled correctly. Section 2 (`notes` line 43) states plainly that the terminal-transition trace "does not establish a present-day bypass of that guard," and the guard it points to is real: `rule-holds.test.ts:970` ("resumes an unverified historical handoff only after approval and an explicit transfer of the newer revision"), backed by `unverifiedLegacyHandoff` in the `send_out` resume path at `/Users/christopher/repos/hindsight-os/apps/server/src/services/approval-effects.ts:162`.
- The stale-write asymmetry (section 4) is exactly as described. The owner path checks the base: `submitDocumentReview` rejects a mismatched base with `changed()` at `/Users/christopher/repos/hindsight-os/apps/server/src/services/document-review.ts:127`. The agent path does not: `WriteDeliverableInput` has no base-revision field (`/Users/christopher/repos/hindsight-os/apps/server/src/services/agent-api.ts:197`), and `upsertWithin` just appends a numbered revision with no precondition on the current one (`/Users/christopher/repos/hindsight-os/apps/server/src/services/documents.ts:262`).
- The cross-task claim (section 3, reproduction 1) is supported. A display-only authored approval on a support task resolves to a null target: `targetWithin` returns null when the pinned document cannot be found on that task, and `approvalDocument` falls through to `currentDeliverableRevisionOfTask` of the support task, which has no deliverable (`/Users/christopher/repos/hindsight-os/apps/server/src/services/document-review.ts:33` and `:78`). The formal-gate dedup that would otherwise collapse the pair never sees the authored approval, because `existingReviewThread` dedups only over `requestReviewObligations` rows and authored approvals create none (`/Users/christopher/repos/hindsight-os/apps/server/src/repos/request-reviews.ts:92`). This is the real crux of the duplicate, and the analysis names it correctly.
- Section 6's delivery-outside-history claim matches the projection: a handoff with an empty external reference is exactly what `workOutcomeSql` yields when `sent_out_at` is set but no evidence/receipt exists (`/Users/christopher/repos/hindsight-os/apps/server/src/repos/work-outcomes.ts:8`), and the recovery scan excludes after-handoff policies and already-sent work (`/Users/christopher/repos/hindsight-os/apps/server/src/repos/final-stage-waits.ts:93` and `:97`).

### Issues

- **[Low] "Proves" overstates agent self-report (section 1, `notes` line 31; section 6, line 77).** The claim that the browser upload "proves that inference was wrong for draft placement" rests on an agent's 17:29 report and five upload tool calls. The same document elsewhere treats agent statements skeptically ("Five tool calls do not establish five distinct files") and admits "no verified public post or subscriber send." The draft URL plus an agent report is good evidence of a draft, but "proves" is stronger than the trace supports. Downgrade to "indicates."
- **[Low] Terminal-event attribution is plausible but not isolated (section 2).** `sent_out` at 23:55:06.509 and task 888's completion at 23:55:06.552 are 43 ms apart, and the 887-run's final-stage move happened at 23:54:49. The write-up attributes the handoff to closing 888, but from the timestamps alone the final-stage move is an equally live candidate. The document is saved by deferring the fix ("Replay the historical completion sequence before changing terminal-state logic," line 99), so the conclusion is safe even though the specific cause is not pinned. Worth stating that the cause is not isolated, so the replay must instrument both the move and the close.

---

## Design review

### Strengths

- Section 1 solves the duplicate at its source: bind a product decision to the existing active-gate unique constraint from any authorized task, and "Never fall through to creating a generic product approval" (design line 25). That is the correct lever, because it pulls the support-task decision into the `requestReviewObligations` table where `existingReviewThread` can already dedup it.
- Section 4 is the right discipline: prove the terminal guard by replay before touching it, rather than rewriting terminal-state logic on a historical trace.
- The rollout keeps the two reproduced defects first and independent (design line 56), which matches what the code lets you fix without deployment history.

### Issues

- **[Medium] The write-precondition change is broader than the demonstrated failure, and the design should say so louder.** The incident failure (section 4) was a *stale* full-body write based on a seven-hour-old revision. A mandatory base-revision check (409 on mismatch, design line 32) fixes that lost-update case. It does not stop an agent that re-reads revision 19 and then overwrites it wholesale, dropping the owner's Note — that write passes the version check. The design concedes this ("It cannot establish that an intentional rewrite respected the owner's direction," line 34), but the body still reads as though the check protects the owner's edit. State explicitly: the precondition prevents lost updates; preserving the owner's direction stays with the writer and the diff shown in review.
- **[Medium] Alternate writers are under-enumerated.** The design says "Inventory alternate writes to the canonical document, including generic document endpoints" (line 36). There is a second first-class writer it does not name: `hand_over` with `deliverable: true` writes a new canonical revision through the same `writeDeliverableWithin` with no base revision (`/Users/christopher/repos/hindsight-os/apps/server/src/services/agent-api.ts:453`, calling `:491`). If the precondition lands only on `PUT /agents/me/deliverable`, the file-handover path reopens the same hole. Name `hand_over deliverable:true` alongside the generic document endpoints.
- **[Medium] Connector-less delivery needs the remote-reference path as the default, not the fallback.** Section 3 says "Reconcile using the provider's idempotency key or a verified remote reference before retrying" (line 44). The actual destination (Substack) had no publishing connector and was driven by browser automation, which has no provider idempotency key. For every connector-less destination the only reconciliation signal is the verified remote reference (search drafts for the approved revision). The notes already shows the duplicate-upload risk ("Five tool calls do not establish five distinct files," line 77). Make the remote-reference check the primary reconciliation for browser-driven destinations; the idempotency key applies only to real connectors.
- **[Low] Exposing the revision ID on reads is asserted but not wired.** Section 2 says "Expose the revision ID on agent reads." The current `DeliverableRead` returns `deliverable: WorkProductDeliverable | null` (`/Users/christopher/repos/hindsight-os/apps/server/src/services/agent-api.ts:191`) and the write input carries no base field. This is a real prerequisite, not a given; call it a first task so the client can supply the base it is now required to send.
- **[Low] Distinguishing a product review from a scoped asset decision on a support task rests entirely on the new "explicit purpose."** Section 1 keeps three legitimate uses of the authored path (share a document, scope an asset decision, ask a question). The only thing separating "support task asks for the whole product" from "support task signs off one asset" is the caller-supplied purpose/effect. That makes the agent tool-schema change load-bearing. The design mentions "tool description," but the rollout should gate the whole change on that schema plus retiring `reviewRecoverySection` (`/Users/christopher/repos/hindsight-os/apps/server/src/runtime/prompt/review-recovery.ts`), which today actively coaches the reconstruct-a-review behavior the design wants gone.

### Missing tests

The acceptance lists are good; add these:

- Same-run iterative authoring: an agent writes revision N, re-reads, writes N+1 with the correct base — must succeed without a self-inflicted 409. Without this, the precondition can break ordinary multi-write runs.
- `hand_over deliverable:true` against a canonical document with a stale base — must 409 on the same rule as the `PUT` path.
- Fresh write after an owner edit, where the agent re-reads the owner's revision and adds a chart — must succeed and must carry the owner's body forward (the "fresh write can add the chart" case, extended to assert the owner's line survives).
- Connector-less delivery with two upload attempts and no idempotency key: the second attempt must reconcile against the remote draft reference and must not produce a second remote write (direct guard for the `notes` section 6 risk).

---

## Actionable changes (ordered)

1. Convert the two reproductions into failing contract tests, then land them independently (as the design says).
2. Add the base-revision precondition to every canonical writer — `PUT /agents/me/deliverable`, `hand_over deliverable:true`, and any generic `edit_document`/upsert path to a `work_product` deliverable — and expose the revision ID on reads first.
3. Route product decisions through the gate from any authorized task; delete `reviewRecoverySection` only after every supported caller can resume the canonical thread.
4. For delivery, make the verified-remote-reference the default reconciliation for connector-less destinations; keep the idempotency key for real connectors.
5. Replay the 887→888 completion sequence with both the final-stage move and the task close instrumented before changing any terminal-state code.

## Correctness note

I could not run the suite, so the "reproduced / 25 passing" statements in both documents are reported results, consistent with the code I read but not independently re-run here.
