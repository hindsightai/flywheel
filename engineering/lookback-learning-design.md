# Learning from delivered work

Implementation proposal against `3f7fcc8ab`. [Investigation](lookback-learning-boundary.md) · [Recorded failures](work-product-completion-trace.md). Server paths are relative to `apps/server/src`. All new names below are proposed.

## Decision

Delivery review owns defects in the work. A lookback owns learning from the work. A lead acting as a retrospective reviewer may read the case, explain a success or failure, and record a grounded lesson. That run cannot change production. The next authorized production run can apply a lesson. Existing user feedback, approval and standing method changes retain their own authority.

The unit remains one released work product, not a task, an entire team, or a revision. Do not turn the number of findings into a success measure. A well-run case may need only a short account and no finding. A finding is useful if the team can identify what to repeat or change, why, and what later evidence would test it.

**Non-goals.** No automatic external research pass, arbitrary delay, mandatory human review, new scheduler, queue, classifier, finding-to-task automation, or second review for every edit. No changes to external publication authority. Later measured results continue through existing checks. Delivery without readings proves delivery only.

## Before and after

| Event | Current path | Proposed path |
|---|---|---|
| Specialist finishes work intended for a recipient | finishAssignment → close product → capture → dispatch → coordinator later reviews a reference | finishAssignment → close product locally → bind reference → wait. No recipient outcome yet. |
| Coordinator delivers references | finishAssignment → close owned items only → notifyDelivery | finishAssignment → validate all pins → close owned items → commit first release for visible owned and referenced items → applyOutcomeWithin once per newly released item → notifyDelivery |
| Standalone assignment delivers four items | Four stage closures each start effects before the release set is assembled | Same release operation as the coordinator, with four owned IDs and zero references |
| Internal supporting work | Local closure can start a full customer-facing retrospective | Keep task history and supporting evidence. No independent recipient retrospective for an input. |
| Ordinary tracked case, stop, external publication | Stage or proof → applyOutcomeWithin → projected outcome | Same path, including stop and publication rules |
| A defect is caught before acceptance | Delivery review or lookback agent reopens a producer | Delivery review requests correction using existing output keys. Re-read changed pins before acceptance. |
| A defect is discovered after release | Lead in lookback updates the producer, triggering another delivery cycle | Lead records the evidence and process implication. The report cannot issue production commands. Ordinary authorized correction remains possible. |
| Report succeeds | complete_lookback saves and closes. Harness can try more actions. | Same transaction → durable result → terminal tool response → executor finalizes successfully. Only an identical retry may read the result. |
| Later work begins | Most recent three reports, truncated, can carry stale repair instructions | Existing scoped history carries the lesson, its context and evidence reference. Current instructions take precedence. |

## 1. Represent the missing fact once

**Owner:** `services/assignment-delivery.ts:52–67 finishAssignment`. It sees the validated inventory, the reviewed state, visible results, producer and recipient. Neither the dashboard nor the lookback dispatcher should infer delivery.

The four trials have 25 products and zero rows in `flywheel.work_product_internal_releases`. That table requires a manifest, review, source and human approval ID (`packages/db/src/schema.ts:6354–6366`). Do not forge approval rows. `task_results.referenced_revision_id` can be overwritten by collectResults. `task_comments.delivered_work` is absent without a thread and deliberately omits identical bodies. A review may be accepted before a close rolls back. Neither closed_at nor approved_revision_id preserves the first recipient handoff across corrections.

Add two nullable columns on `flywheel.work_products` in a single additive migration and the Drizzle schema. No new table.

| Column | Meaning | Writer |
|---|---|---|
| `first_delivered_revision_id uuid` | First revision successfully released to the intended recipient on the internal assignment path | Only the release operation in finishAssignment |
| `first_delivered_at timestamptz` | Database wall time sampled once after locking the release set | Same update |

Write both or neither. Add a nullable reference to document revisions consistent with the existing approved pin after testing deletion and tenant teardown. Never cascade deletion of a revision into deletion of a product. Reject partial pairs in the writer and the preflight. Keep these fields out of generic patch, import overrides and generated public input schemas. The pair is immutable. Current approved content stays in approved_revision_id. A release that fails later rolls back both fields. Do not store review state, duplicated bodies or a second completion status.

### Transaction and deletion map

1. In `assignment-delivery.ts:319–363`, extract the existing destination resolution out of collectResults. Call it once before stage mutation. Return the destination under lock and pass it to the remaining binding writer. Preserve its creation audience, existing reference preference, conflicting-destination refusal, tenant, function and detached correction checks. Do not substitute parentTaskId or return_mode for audience. A child with an independent audience and deliverable must still be able to deliver.
2. In finishAssignment build the visible release set once from prepareDelivery, including references. Keep current review and file checks. For work destined for a coordinator write the existing bindings only. A supporting input gets no recipient release. For a delivering assignment use every visible owned and referenced item, including a coordinator with zero owned results. Resolve solely from recorded audience and delivery ownership. Do not require an Inbox subject.
3. Reuse the existing task and product locks. Acquire required parent and child task IDs in the established order before product locks. If the destination appears during collection, retry the existing transaction on changed relationships instead of acquiring a parent lock late. Lock product IDs in sorted order, re-read company, function, revision and stopped state. Reject a changed or missing pin atomically. Do not trust a caller-supplied revision.
4. Keep goOut responsible for stage activity and local closure. In `stage-moves.ts:191–232` remove the assignment-local call that starts successful outcome processing on mere internal closure. Continue the existing local memory refresh where needed. Keep applyOutcomeWithin for native stages, stops and proofs. In finishAssignment, after all owned moves succeed, update the two fields with a single guarded update for previously unpinned products. Use RETURNING to identify first releases. Pass only returned rows through the existing applyOutcomeWithin with the delivering task ID. Do not run a second loop of effects in collectResults or notifyDelivery. Preserve the existing correction refresh in pinCorrection.
5. Keep receipt creation in the same transaction. Failure after item N, memory capture, result scheduling or receipt insertion must leave no partial release. Replay of the same close creates no new pin or effects. A later producer amendment to an already delivered reference can notify the parent as today but cannot change the first release. Rejected, cancelled, hidden and abandoned inputs never get a fabricated release.

### Read and repair behavior

`repos/work-outcomes.ts:6 workOutcomeSql` remains the only SQL interpretation. For an assignment-produced internal result without an external policy, use the first release time for successful completedAt. Prior to release the task can be done and the artifact available to the coordinator without counting it as delivered. Preserve local closedAt for stage guards. Use the existing nonterminal outcome representation and ensure the item remains discoverable from its producing task. Test the library, filters, counts, pagination, work in progress and dashboard together. Do not add web eligibility predicates. Explicitly test a supporting input is not presented as perpetual active work. Leave native cases, stopped items and policy-controlled external work on their existing branches.

`services/work-product-lookbacks.ts:62–138` consumes that projection, including during inventory and historical repair. Do not add a second parent check in dispatchCandidates. Use the first release revision in `services/lookback-evidence.ts:55` for the reviewed assignment, with separately labeled later corrections. Keep `terminal-work-account.ts:68–71` on the current approved pin. Preserve the first lookback generation across corrections. Suppress historical repair of unresolved legacy assignment outcomes. Test timing of result offsets from first release instead of the earlier local close.

## 2. Remove production authority from the retrospective run

**Owner:** `runtime/execution-policy.ts` defines one additional discriminant, `{kind:"lookback", skillMode:"lookback", workProductId, generation}`. The discriminator selects capabilities, not agent identity. A team lead on a normal job retains current production tools.

- At `runtime/executor.ts:505–506`, resolve the receipt before the ordinary-task shortcut in `services/assignment-delivery.ts:31–39 executionForTask`. Extract that entry point into execution-policy if needed to avoid an assignment service importing review policy. Use the existing company + lead_task_id binding from `services/lookback-reports.ts:53 assignedLookback`. Share its lookup with admission. Check the current team, lead, generation and unresolved disposition. Never classify by title, catalog slug, task text, environment flag or model output.
- Persist purpose and generation in the existing run marks before issuing credentials. A lookback may never downgrade to standard because a receipt closed, was retired, or changed hands. Missing or stale binding denies new work. Fresh sessions for lookbacks. A missing purpose on an older still-active review requires drain and reissue, never a permissive default.
- Define the permitted operation set once alongside the existing shared tool definitions. Include read_lookback_source, reflect_on_lookbacks, scoped feedback reads and reflection, access to the assigned review instructions, complete_lookback and required lifecycle bookkeeping. Use cited evidence access for the product, revisions, tasks and comments. No general task enumeration, update_task, add_comment, edit_document, saves, workflow moves, delegation, generic connector dispatch or publication. No shell, browser or native web tools on this duty. Explicitly test direct harness tools as well as MCP discovery.
- The MCP menu, dynamic tools and credential scope consume the same operation set. `auth/run-authority.ts:141 lockCommand` must enforce purpose against the authenticated run under lock, including zero-claim writes. Check route operations at the authenticated agent boundary before side effects as well, because reads and tool dispatch are not all task mutations. Bind the allowlisted operations to registered endpoints using the existing tool-to-route contract. Test a direct request and a renamed alias. No reliance on a client-provided operation string. Reject unclassified agent endpoints for this duty. Preserve existing run heartbeat and finalization.
- `lookback-reports.complete` is the only permitted user-facing write. Recheck assigned receipt inside its transaction. Its private calls to save the account, record the report, refresh memory and close its own task run under that specific command. Do not grant generic document or task writes to the reviewer. Restrict destinations to the bound review. A normal lead cannot claim this purpose to bypass existing review checks.

This deliberately narrows the earlier investigation's suggestion to allow method edits directly. A retrospective can recommend a method change and cite it. A normal lead run uses the existing governed plan, skill, rule or feedback mechanism to adopt it. That separates a recommendation from permission to modify instructions. No autonomous follow-up task for each recommendation.

## 3. Stop at completion and make the lesson usable

Replace version 8 of `packages/skills-catalog/skills/reviewing-a-completed-work-product/SKILL.md` with a new version. Delete line 12, the mandate to reopen production, instructions to open follow-ups or edit team methods, and reliance on tools the purpose cannot access. Remove the automatic changing-how-the-team-works dependency if no remaining instruction requires it. Inspect the actual mounted files and grants on fresh and upgraded teams. Respect customized skills. The server restriction applies regardless of skill version.

The review brief should ask what the user intended, what actually happened, which decision mattered, and what evidence would justify acting differently. Keep existing cited findings, account and no_finding shapes. Express uncertainty when measurements are missing. Put the reusable recommendation and its conditions first. A typo caught by normal review alone needs no finding. A repeated omission caused by a faulty comparison method can support one. For example, a useful lesson from the Zep trace is to compare recurring storage, writing and reading fees over the same period. The directive to reopen NEW-1 has no place in future assignment context.

In `packages/agent-mcp/src/catalog.ts:262` mark complete_lookback terminal in the existing tool definition. Return the saved disposition and revision after commit. The harness adapter must report successful termination to the executor, without cancelling a successful run or awaiting a final free-text reply. On transports that cannot stop generation immediately, close the tool session to new operations and ignore trailing model text. Do not execute queued sibling writes. An aborted transaction keeps the review open. Restrict identical replay to its recorded result through the existing retry admission. Reject a materially different replay. Today `lookback-reports.ts:83` can return an existing disposition without checking the submitted content. Compare canonical input against saved evidence or persist its digest with the existing review if reconstruction is lossy. Never retry through normal lead authority.

For later consumption, change `assignment-delivery.ts:298–316 priorFindings` so it cannot prefill a new assignment with a stale outstanding task from an old report. Prefer the existing scoped reflection and current evidence links over unqualified truncated historical prose. Do not remove the fallback until a fixture proves relevant lessons remain available when recall is unavailable. Keep single-user Inbox feedback and permanent user directions independent. Test one later assignment that uses the recommendation, another where it does not apply and a later owner instruction that overrides it.

## 4. Avoid rewriting identical results when evidence changes

Treat this as a separate commit with an independent failing test. The current `work_product_revision_sources` key is output revision + ordinal. Replacing those rows would change historical provenance. Keep them as authorship evidence. Keep `repos/task-results.ts:32–42 validateSources` for new source sets.

Use the existing versioned delivery specification for the **reviewed** source set. In `assignment-delivery.ts:223–229`, replace unconditional equality with an explicit evidence refresh in the current review. A changed source set invalidates prior acceptance. A reviewer must acknowledge the exact tuple of output key, content revision, specification revision and ordered source IDs after reading the changed evidence. Persist that tuple in the existing versioned review inventory. It must participate in the snapshot comparison under the same locks. A new spec by itself cannot approve unchanged content. A new source revision during review invalidates the acknowledgement. Historical release reads must use the historical inventory. Existing reviews without refresh evidence keep strict equality. Do not weaken the current-source check, infer relevance from equal text, or rewrite the authoring edges.

Replay the original four-output shared-document example under an authorized producer. Expect four items reassessed, one changed body, one new content revision, one correction receipt and zero new lookbacks. Force a stale acknowledgement and require rollback. A presentation-only change must not bind unrelated evidence by accident.

## 5. Rollout and rejection gates

1. **Containment first.** Ship the restricted run and revised skill together, including terminal replay tests. A persisted v8 instruction cannot reopen a producer even when the same lead could do so in a normal run. Do not retire the normal reviewer's correction path.
2. **Expand storage, then switch release ownership.** Apply nullable fields first. Rehearse on a backup. Drain old production and review writers before enabling the new semantics. Backfill only unequivocal original receipts with validated company, product and revision ownership. Never use current time, the latest revision or a specialist close as a substitute. Report ambiguous IDs and block cutover for affected organizations until reconciled. Preserve existing reports, findings and generations. Rehearse twice and compare bytes. Existing 0230/0232 release hold remains. Older writers cannot be resumed against the new semantic contract without a compatible predecessor.
3. **Prove ownership.** Suppress the first-release write in a disposable copy. Recipient history, lookback eligibility and release-anchored checks must fail together. Suppress the run restriction with the MCP menu unchanged. Direct API tests must fail. Remove terminal behavior and detect a second attempted tool call. Test an actual sandboxed harness run with a prohibited action, not only a compiler scan.
4. **Run the trace matrix.** Specialist closure followed by parent rejection, cancellation, rollback and acceptance. Direct delivery without a thread. Multiple references and a zero-owned coordinator. Duplicate completion, correction before dispatch, transfer, disabled lookbacks, repair, legacy rows, stop, handoff pending publication and late measurement. Verify no ordinary product delay or second generation. Test a user-directed shared-source correction separately.
5. **Repeat the four fresh trials.** Same inputs, same runtime, two marketing then two competitive. Require no lookback-originated production writes, no retrospective before delivery, no extra operations after completion, exact independent visible products, no duplicate release effects and no manual rescue. Audit factual defects caught by the original runs. A quieter system that still ships the same broken claims fails. Use a subsequent relevant assignment to verify learning. Report technical delivery, factual quality and later adoption separately.

## Expected replay differences

| Recorded event | Required result under this design |
|---|---|
| Marketing 23 specialist closes the page at 22:59:25 | Work visible to the coordinator. No retrospective during draft review. |
| Marketing 23 team delivers at 23:14:41 | The release pin is the accepted 23:07:48 revision. Its history includes the earlier contradiction. |
| Competitive 18 NEW-4 tries to reopen NEW-1 at 23:48:27 | The operation is absent from the menu and denied on a direct request. The lead may record the recurring-cost lesson. |
| Competitive 19 NEW-5 identifies a version ambiguity | Preserve the distinction between product and package versions as evidence. Do not restart production. |
| A later authorized correction changes one output | Current memory refreshes, original receipt and lesson stay pinned, and unchanged bodies keep their revision IDs. |

This is a proposed contract. None of the proposed migration, authority changes or future trial results are claimed to exist.
