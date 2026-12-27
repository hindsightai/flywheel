# Work-product completion · consolidate the consequences of delivery

Design for item 5 · baseline `ec0bae7cc` · paths relative to `apps/server/src`

## Decision

Expand the existing `recordResultWithin` in `services/stage-moves.ts:179–188` into the single operation that applies completion effects. Rename it `applyOutcomeWithin` and remove the old export in the same change. Move receipt handling out of HTTP into `createWorkProductService`. Keep all writes in the transaction that records the evidence or changes the stage.

The observable contract is that one completed product has one current lookback generation when enabled, one result check per eligible offset and a first-publication milestone only when publication is established. A corrected revision can replace the current content without becoming a second delivery. The user's delivery receipt, the evidence document and the lookback receipt have different identities and lifetimes. Keep all three.

Do not add a completion table, event bus, background worker, callback registry, second outcome classifier or per-catalog switches. An asynchronous consumer would expose partially completed work after commit and require a new retry protocol. A generic list of callbacks would still leave each caller choosing which effects to run.

## Current and proposed execution

Each row describes the same entry point before and after. Arrows show calls inside the existing transaction. L means capture an eligible lookback, M refresh work memory, R record the publication milestone and schedule eligible result checks, C recount function activity.

| Entry | Before | After |
|---|---|---|
| Lightweight assignment | `releaseAssignmentItem:477–496 → moveTo → enter → goOut → L M R` | `releaseAssignmentItem → moveTo → enter → goOut → applyOutcomeWithin(stage)` |
| Ordinary terminal stage | `goOut:191–219 → write activity → L M R` | `goOut → write activity → applyOutcomeWithin(stage)` |
| Publication confirmed after handoff | `work-products.ts:300–375 recordPublication → C L M R` | `recordPublication → applyOutcomeWithin(publication)` |
| Already sent work with a publication receipt | `routes/work-memory-receipts.ts:204–209 → L M C R` | `recordReceipt → applyOutcomeWithin(publication)` |
| Receipt while stage is open | HTTP route writes evidence and may patch the task or finish an ownerless stage | `recordReceipt → tasks.patch or finishOwnerlessWithin → existing stage path` |
| Stop | `stopWithin:365–368 → C L M` | `stopWithin → C → applyOutcomeWithin(stop)` |
| Tool verification, ordinary or reconciled | `tool-invocations.ts:329,380 → verifyDeliveryResult:220–236 → evidence → verification → L` | Keep the evidence-only path pending the ordering test below. Never infer publication from a successful tool call. |
| Correction | `releaseAssignmentItem:484 → pinCorrection:466–474` | Keep the authorized revision change. Check current memory after the new pin. Never re-enter the initial release path. |

The first two rows already converge. Preserve that convergence. The actual duplication is the selection of downstream effects at the stage, publication and receipt sites. A stop has no successful result. A stage change can require a recount even when nothing completed.

## 1. Replace the inner result writer in place

Use the existing stage service closure. It already has the logger, task service, type lookup and result scheduling dependencies. The following is the proposed TypeScript contract. Derive the metadata field types from the existing evidence inputs and task row when implementing.

```ts
type OutcomeCause =
  | { kind: "stage"; taskId: string | null }
  | { kind: "stop" }
  | { kind: "publication"; observationId: string; publicationTimePrecision?: string }
  | { kind: "publication"; revisionId: string }

async function applyOutcomeWithin(
  tx: Executor, work: repo.WorkProductRow, cause: OutcomeCause
): Promise<void>
```

The caller holds the company-scoped work lock. Pass the updated row from the stage mutation. For evidence-only changes pass the locked product and read the current outcome after inserting evidence. The cause identifies the mutation and the provenance for the milestone. A caller cannot supply status, completion time, eligibility, a list of effects or a skip flag.

1. For publication confirmation, recount once using the existing company, function and logger. Standardize both publication paths on C L M R after checking lock order below. Leave the movement recount after cancellation in `moveTo:321–323`, the task path at `:520` and the stop recount in place. Adding a universal recount here would double-count calls on moves and miss nonterminal moves.
2. Call `captureLookbackWithin(tx, work)` and then `refreshWorkMemoryWithin(tx, work.id)`. Keep memory refresh even when lookbacks are disabled, already exist or cannot be captured. Stop here for a stop. Leave the stop reason, pilot callback, cancellation and activity in `stopWithin`.
3. Reuse the existing result writer body. Read `workOutcomeSql()` under the lock. Return when there is no completedAt or the type is not a deliverable. Only status published calls `recordFirstPublicationWithin`. Pass the task ID only when present and preserve the exact observation ID, precision or publication revision field from the original caller. Never spread the cause discriminator into stored metadata. Use the projected completion time for both milestone and checks.
4. Call `putResultCheckWithin` with the same task provenance and published flag. Preserve its handling of a legacy null offset, missing offsets, existing scheduled checks and unavailable readers in `services/schedule.ts:407–446`. Do not deduplicate on product ID alone.

Keep `repos/work-outcomes.ts:6 workOutcomeSql` authoritative. `captureLookbackWithin:62–76` also reads that projection with the observation ID, supports dry runs and handles stopped products. Preserve that read in this change. It is a repeated query, not a competing definition of completion. Changing its snapshot or bypassing its lock belongs to the later performance review.

Delete the direct L and M calls in `goOut` and `stopWithin`, and C L M R in both confirmation paths. Delete their unused imports. Keep the pre-entry memory refresh in `moveTo:320` until a test establishes it is redundant for every nonterminal transition. Keep document and field-edit refreshes. Those changes can occur without delivery.

## 2. Make the receipt route an adapter

At `app.ts:499–502` inject the existing task service narrowed to `Pick<TaskService, "patch">` into the work-product service. Replace `recordResultWithin` in its moves dependency with `applyOutcomeWithin` and add `finishOwnerlessWithin`. No new service factory or mutable reference. Pass only `Pick<WorkProductService, "recordReceipt">` through `app.ts:1115` and `routes/agent-similar-work.ts:49–52` for the write operation. Delete `WorkReceiptCompletion` and the route's direct task and stage access. Preserve dependencies still used by GET and sibling endpoints.

Move the POST transaction at `routes/work-memory-receipts.ts:74–211` to `services/work-products.ts` next to `recordPublication`. If the large transaction obscures that service, put its body in a private sibling function with the same dependencies, without another public service. The route authenticates, parses the existing IDs and request union and returns the unchanged 200 response. The service accepts company ID, product ID, authenticated user and parsed input. Use its existing tenancy dependency to enforce publication ownership before the transaction. Preserve the existing bank permission path, 403, tenant-scoped 404, conflict responses and response revision ID.

Keep the following ordering inside `recordReceipt`.

1. Lock company then work. Read the policy, stage mapping and evidence gate. Retain both mapped legacy and configured receipts. Keep the refusal directing an after-handoff policy to the existing confirmation command. The paths have different evidence and replay rules.
2. Validate settlement date and mapped field or the current approved publication revision and timestamp. Preserve existing owner-document identity, trust checks and byte comparison. An identical publication receipt returns its original document revision before any effects. A conflicting publication already accepted still returns 409.
3. Upsert the document and record evidence with the same idempotency key when the gate requires it. Preserve the conditional payment field write and associated activity.
4. For gated work open at entry, filter active tasks to this stage and exclude waiting tasks. Exactly one with no pending approval uses `tasks.patch` with the same transaction and actor. Zero uses `finishOwnerlessWithin`. Multiple tasks or a pending approval leave the work waiting. Never fall through from this branch to publication processing after the nested stage transition.
5. Only a non-bank receipt on work already sent at entry takes the publication branch. Pass the approved input revision ID as milestone provenance. Return the saved receipt document revision ID to HTTP. These IDs are different. Keep the agent and operator publication method's observation ID and source precision separate.

The receipt route currently recounts after the lookback write. The operator path recounts before it. Exercise simultaneous confirmations and a competing stage completion with barriers on separate connections. If C first introduces a lock inversion or changes a trigger's view, keep C at the two transaction boundaries in its original order and consolidate L M R only. Do not introduce an ordering flag.

## 3. Establish which paths must stay separate

**Verified tools.** `verifyDeliveryResult` locks the invocation, validates the proof, records evidence and writes deliveryVerification. It can complete before a stage exits. Its replay returns early. The normal and lookup callers open their own transactions. Trace both with real evidence policies. At each commit record projected status, completedAt, stage, observation, lookback generation, milestone and scheduled offsets. Run proof before stage exit, proof after a permitted handoff, duplicate proof and scheduled publication. A draft upload can have completedAt when publication is not expected. A handoff with publication expected can remain open. Neither status name is sufficient.

If every supported final proof reaches the stage or confirmation operation before result checks are due, keep the evidence-only capture and its original timing. If a final proof can be the last writer with missing effects, add a verified-proof cause to the same operation and pass a narrowed method from the existing composition root to both tool transactions. Replace the direct capture there. Preserve early proof capture for open work. Check that invocation-to-work locking cannot deadlock with stage-to-invocation reads. A failing database reproduction is required before this extra wiring. Do not call a stage transition to manufacture a completion.

**Corrections.** Keep `pinCorrection` limited to already closed, authorized internal text work. In a single transaction compare the approved pin, current memory account and library after correction. Verify the previous Inbox receipt still opens the previous revision. If memory uses the old pin, refresh it immediately after the changed pin only. The existing early return handles identical revisions. Preserve original closure, publication history, review generation and result checks. Never rewrite a historical review to describe a different revision.

**Repair.** Keep `work-memory-inventory.ts:62` and `historical-work-outcomes.ts:94–100` using the narrow lookback helper directly. A dry run must write nothing. Repairing a missing review must not trigger new operational work. Test ordinary delivery before opening inventory or running repair so the repair cannot hide a missed capture.

**Authority.** Leave the selection and binding of approved revisions in stage entry, governed tool claims, approval effects and authorized corrections untouched. `applyOutcomeWithin` has no permission to select a revision, accept a review, authorize a send or mark a task done. The assignment delivery receipt remains owned by the assignment transaction. Preserve rollback if any item in a multi-item release fails.

## 4. Implementation and rejection tests

Use isolated PostgreSQL with production defaults. First capture the following cases on the baseline. Keep a separate record of any current failure. Do not make broken behavior the expected result.

| Scenario | Required observation after commit |
|---|---|
| Catalog and custom assignments, same input shape | Approved revision visible in library and receipt. Internal closure only. One eligible lookback per product. No publication milestone. |
| Terminal deliverable and tracked non-deliverable | Compare closedAt, sentOutAt, activity and memory. Only eligible deliverables schedule checks. |
| Handoff then publication by operator, lead and mapped user receipt | Before confirmation no premature publication. After confirmation original observed time, precision, source IDs and correct check windows. Replaying cannot add rows. |
| Bank settlement with zero, one, two active tasks and a held approval | Only the permitted transition occurs. Field activity once. No second application when patch enters a terminal stage. |
| Stop, disabled lookbacks, missing reader, multiple offsets | Stopped review when enabled. No success milestone for stop. Memory still refreshes when disabled. Missing reader preserves existing behavior. Compare offset sets, not just totals. |
| Two concurrent confirmations and conflicting retry | Same receipt or existing conflict semantics, no duplicate activity, milestone, generation or task. Count transaction retries and assert no deadlock retry. |
| Inject failure after evidence, capture and scheduling separately | Roll back document revision, observation, stage and task mutations, activity, memory, receipt and scheduled checks together. Retry succeeds once. |
| Independent text correction, tool proof and repair | Use the ordering and historical assertions in section 3. Compare raw state before any read that can repair it. |

Start with `apps/server/test/routes/final-stage-receipts.test.ts`, `test/services/work-product-memory.test.ts`, `assignment-delivery.test.ts` and `solutions.test.ts` under the server package. Retain the existing API and mutation inventory checks. Extend the existing boundary tests to reject direct route writes and direct result scheduling outside its owner. Exercise the check with a deliberately invalid import and an aliased call.

**Causal verification.** In a disposable copy suppress capture inside the shared operation. Initial stage delivery and both confirmation paths that first become eligible there must lose their expected review. Suppress scheduling separately. The same eligible paths must lose the expected offsets. Restore the implementation and rerun. A path still passing requires tracing earlier writes, replay, fixture setup or repair before claiming consolidation. Count calls as well as durable rows, since deduplication can hide a double invocation.

**Commit sequence.** First commit baseline characterizations. Second replace the result operation and remove duplicate live sequences. Third move receipt orchestration and delete route dependencies. Fourth address only demonstrated proof or correction gaps. Review the call graph and removed decisions after each commit. Reject a parallel result writer, a route-level task decision, a new business-function condition or a caller-selected effects list.

Run the full server, type, API and migration checks. Record the existing 0230 and 0232 release hold independently. This design needs no migration. Finally repeat the unchanged marketing and competitive trials from [the lifecycle verification](assignment-lifecycle-completion.md) on one runtime commit. Inspect delivered revisions, receipts, checks, lookbacks and retained findings. Those trials use internal delivery. They cannot validate external publication or settlement. The database scenarios remain mandatory.

## Exit condition

The change is complete when live stage and publication callers invoke one effect owner, receipt transport contains no workflow decisions, every remaining direct capture has a demonstrated separate lifecycle, and the rollback, ordering and mutation tests above pass. Document any remaining exceptions with a reproducing trace. This document proposes the change. It makes no claim that these experiments have run.
