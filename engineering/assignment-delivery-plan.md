# Assignment delivery implementation plan

The opt-in rollout below is historical. See the [current defaults and rollback switches](assignment-delivery-design.md#eligibility-and-release-decision) for new catalog installations and open briefs.

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox syntax for tracking.

**Goal** Give the recipient independently useful, verified results from one assignment while retaining visible progress, outcome measurement and learning.

**Architecture** A task owns the request and an editable specification. The owner discovers the right output boundaries, saves peer work products, then hands a revision snapshot to a fresh reviewer. Existing policies, revision services and stage transitions remain authoritative.

**Tech stack** TypeScript, PostgreSQL, Drizzle, Zod, Flywheel MCP, React, Vitest, Jest and Playwright.

**Spec** [Assignment delivery design](assignment-delivery-design.md). Baseline is commit `9e4604eba` on `experiment/single-owner-assignments`. The [existing single-owner design](single-owner-assignments.md) remains the fallback.

## Global constraints

- Limit the switch to eligible new internal assignments. No migration of existing customers or reclassification on restart. Preserve required approvals, trust boundaries, cancellation, holds, custom charters and external publication controls.
- Never select behavior by team, catalog identifier, subject, media type or a count of names in the brief. Keep benchmark examples and scorecards out of agent prompts and memory.
- Use an isolated test database, isolated workspaces and fake harnesses before paid runs. Run server suites sequentially. Never run destructive tests against the interactive instance.
- Each numbered section is a separate reviewable commit. Run the named test first and record the expected failure, make the change, then rerun it and affected earlier suites. Commit only the named files. Leave the opt-in disabled on shared installations.
- Paths below are relative to the repository. S means apps/server/src, T means apps/server/test, W means apps/web/src and WT means apps/web/test. Use pnpm exec vitest run --maxWorkers=1 from apps/server with paths starting at test/. Run the MCP suite from packages/agent-mcp and Jest from apps/web.

## Review focus

1. Restart after the first save must preserve both the result and the next action. See 2–4.
2. An edited request during review must invalidate the earlier decision. See 4–5.
3. A missing file or failed final write must leave all results recoverable. See 3–5.
4. Mixed teams, inbox conversations and configured pipelines must never inherit the shortcut. See 2–3 and 7.
5. A polished but unusable submission must fail recipient review even when its inventory is complete. See 1, 4, 6 and 8.

## 1. Freeze the comparison before changing behavior

Files to add: engineering/assignment-delivery-evaluation.md and T/services/assignment-baseline.test.ts.

- [ ] Record source revision IDs, raw input SHA-256, tool permissions, model, effort, run boundaries, cost and duration in a private trial manifest. Save actual artifacts outside source control and agent workspaces. Strip credentials and private session internals from reports.
- [ ] Separate the original COM-2 five documents before the feedback rewrite, the later Mem0 revision, Flywheel fresh-exact, and BATTLA-1. Use the exact 662-character Paperclip input for the primary comparison. Assert byte equality against the stored initial answer. The 645-character Flywheel brief is a separate reliability case. Never silently rewrite the destination or safety limits.
- [ ] Pin baseline behavior with fake runs. Demonstrate that a conventional assignment can close with one valid revision even when its narrative mentions several outputs. Add the failing new-mode counterpart in step 5. Capture the current library inventory and parent/child run costs separately.
- [ ] Freeze the rubric in section 8 and record the available evaluation budget before live tests. Commit as `Freeze delivery baselines and recipient checks`.

## 2. Persist assignment identity and expose context before planning

Modify S/config.ts, S/app.ts, S/services/{solutions,tasks,single-owner,skills}.ts, S/repos/runs.ts, S/runtime/{executor,prompt/task}.ts. Test T/services/solutions.test.ts and T/runtime/executor.test.ts.

- [ ] Add tests named `starts one task with zero products`, `resumes without a draft after flag rollback`, and `preserves declared workflow and prior charter`. Initially the first test finds one precreated item. Include an unrelated custom team, a declared media workflow, an inbox thread and a legacy in-flight draft.
- [ ] Add default-off FLYWHEEL_ASSIGNMENT_DELIVERY. Require singleOwner, canStartDirectly, an original user brief and a supported fresh-session harness. Persist assignmentMode = "delivery-v1" alongside directAssignment in the server-authored task creation activity. Read that fact through assignmentPhase, independent of charter string equality or later flag changes.
- [ ] In solutions.ts use tasks.createWithin with the business function, team lead, original request and user attribution. Keep the internal type, guardrails and two stages. Leave workProductId and workProductStageId null. Assert one wake, preserved namespace, one task and no synthetic assignment product.
- [ ] Start directly in the owner session. Skip DRAFT_CHARTER and the isolated adapter path for this mode only. Preserve the normal runtime context, user edits, work search, approved tools, scoped Hindsight and team methods. Ask the owner to understand use, consult relevant experience and investigate unfamiliar methods when warranted. Do not inject a proposed format or require research on every run.
- [ ] Until step 5, reject completion of marked tasks through the shared done path with an explicit incomplete-delivery reason. Keep this flag off outside fixtures. Verify the new owner can still request a real permission through Inbox. Commit as `Start informed assignments without a placeholder product`.

## 3. Make every saved result a peer

Create S/services/assignment-delivery.ts, packages/shared/src/api/assignment-delivery.ts and T/services/assignment-delivery.test.ts. Modify packages/shared/src/index.ts, S/services/{agent-api,work-products,documents}.ts, S/routes/agent-me.ts, packages/agent-mcp/{src/catalog,test/catalog.test}.ts.

- [ ] Start with failing integration tests for one text result, two distinct results, mixed file/text, duplicate concurrent operations, stale edits, reused keys across tasks, wrong team, a non-owner and an unauthorized path. Verify the same bytes on download and no additional stage task.
- [ ] Define DeliverySpecV1 with version 1, outcome, recipient, intendedUse and outputs containing unique key, title, purpose and nonempty completionCriteria. Use a task-owned reserved document key `assignment-delivery-v1`. Expose read_delivery and set_delivery_spec with baseRevisionId, operationId and a change reason for revisions. Reject duplicate keys, empty sets and generic document edits to reserved records. One output may be declared on the first save in the same transaction.
- [ ] Expose save_work_product with key, title, exactly one of body or path, optional file description, baseRevisionId, operationId and note. Resolve company, task, function and permission on the server. Use the team's eligible internal type. Return key, workProductId, revisionId, status and an authenticated deep link. Report task attachments as attachments.
- [ ] Lock function then task, validate current mode and ownership, then resolve createdByTaskId plus reserved externalRef `delivery-v1/<key>` under that lock. Reject client spoofing of reserved references. Reuse createWithin's shared assignment path, deliverable revision checks, staged file cleanup and existing write receipts. Read retries before rejecting stale bases. Reusing an operation ID with changed input must conflict. Reject undeclared writes, identity collisions and attempts to override a governed type. Preserve existing HTML download and workspace protections.
- [ ] Keep legacy calls operational for legacy tasks. In this mode make all creation paths use the same resolver or reject ambiguous writes with actionable guidance. Include task-owned source documents as revision-pinned references. Read back every result from the existing work-product API. Run catalog, attachments, version-media and work-products tests. Commit as `Save keyed assignment results through the work product service`.

## 4. Review the delivered set from a fresh session

Modify S/services/{assignment-delivery,single-owner,agent-api}.ts, S/repos/runs.ts, S/runtime/{executor,prompt/task}.ts, S/routes/agent-me.ts and packages/agent-mcp/src/catalog.ts. Test T/runtime/executor.test.ts and T/services/assignment-delivery.test.ts.

- [ ] Prove an interrupt after a committed handoff resumes exactly one reviewer, an incomplete set stays with the owner, and an old review cannot approve changed inputs.
- [ ] Persist a server-owned task document `assignment-review-v1` with generation, original request and latest direction references, spec revision, sorted key/product/revision/file-hash inventory, source revision IDs and review status. Implement request_delivery_review and record_delivery_review. Write the snapshot and enqueue through the existing durable wake mechanism. Reconcile on retry by task and generation. Treat the free-text READY_FOR_REVIEW marker as legacy only.
- [ ] Reviewer starts fresh with the request, current constraints, intended use, library-style inventory and linked sources. Require actual read receipts for each revision. Ask whether the recipient can locate and act on the right material, then check substantive usefulness, conflicting evidence and factual support. Record specific gaps and why proposed corrections address them. A word count or heading match cannot establish quality.
- [ ] Allow direct edits and reorganization of internal drafts. Keep superseded drafts and revision history, exclude them from the final inventory with a recorded reason, and never silently drop an explicit user requirement. Re-read changed revisions. For material rework return one consolidated request on the same task. Bound automatic retries to one correction cycle per generation of user direction, then report a specific unresolved issue without claiming completion or silently spending more.
- [ ] Exercise duplicate wakes, late feedback, stale evidence and a badly organized but complete fixture. Confirm no competing writer runs and no routine approval message. Commit as `Review recipient use and pin the delivered revisions`.

## 5. Close the assignment and its products together

Modify S/services/{tasks,stage-moves,assignment-delivery}.ts and S/repos/work-product-reads.ts. Test T/services/{assignment-delivery,work-products,work-product-lookbacks}.test.ts.

- [ ] Exercise update_task, direct task service completion, alternate close paths and replay. Expect a conflict when one key is absent, an asset is unreadable, a revision is stale, the review failed, an output was stopped, a required hold is pending or an additional unaccounted draft exists.
- [ ] Replace the temporary completion blocker at the common transition. Dispatch by persisted mode before the null workProductId early return in tasks.ts. Verify review against current directions and inventory. Check retrievability before acquiring database locks, then revalidate immutable references and hashes under lock. Use the same lock order as saves and lock products by ID.
- [ ] In one transaction move every accepted peer via normal stage delivery authorization, pin approved revisions, close the owner task and enqueue existing receipts. Assert the library query returns exactly the intended IDs with the correct titles and sentOutAt null. Fail the transaction if any result is held or missing. No external-action bypass. On failure return the exact affected key and corrective action.
- [ ] Inject failure on the last product and retry. Expect zero partial closures, then one closure per product, one receipt per generation and no duplicate production task. Commit as `Verify and complete the entire assignment atomically`.

## 6. Preserve work visibility from the first second

Modify S/services/function-dashboard.ts, packages/shared/src/api/function-dashboard.ts, W/components/teams/{team-dashboard.tsx,work-board-page.tsx,published-work-page.tsx}, W/components/business-functions/function-operating-view.tsx. Test T/services/function-dashboard.test.ts and WT/components/teams/{work-board-page,published-work-page}.test.tsx. Add apps/web/e2e/assignment-delivery.spec.ts.

- [ ] Before the UI change, demonstrate the missing assignment in the no-product state and capture it in Chrome. Test zero results, planned, partially saved, reviewing, interrupted, awaiting a person, complete and subsequent revision. Include a non-participating team in the same organization.
- [ ] Return active assignment ID, request title, real activity, review status, planned keys and accessible result links from the dashboard service. Join by creator task and function. Present the assignment once in Work in Progress, with its actual results underneath. Do not double count the parent and children, fabricate milestones or display an idle state while work is running.
- [ ] Show the user what changed, what remains, and where to open each result. Link to existing Inbox decisions only when action is required. Keep research accessible from the relevant result without filling Published Work with process notes. Ensure the task links to all results and each result links back to its originating task and run history.
- [ ] Use Impeccable for UI validation. Capture actual Chrome views with full navigation, narrow and desktop widths, and keyboard access. Open the result, file and sources from the dashboard and library. Verify no regression in existing channel and configured workflow views. Run Jest on both named suites and Playwright on the new spec. Commit as `Show assignment progress and independently accessible results`.

## 7. Carry useful learning into the next attempt

Modify S/services/{work-product-lookbacks,work-product-memory-delivery,lookback-reports,assignment-delivery}.ts and S/runtime/prompt/task.ts. Test T/services/{work-product-lookbacks,work-product-memory-delivery,lookback-history,measure-value}.test.ts.

- [ ] Pin the case where prose claims several results but the library contains one. Assert the retrospective reports the actual inventory, separately identifies unresolved gaps, and records no business improvement without a measured observation.
- [ ] Attach the shared review snapshot to each participating product's normal lookback context. Retain the unique lead-task constraints on current and historical receipts. Keep the normal retrospective format, evidence links, generation handling and opt-out. Measure post-completion dispatch cost separately. Do not create a second collection retrospective or claim batching savings.
- [ ] Keep claims and delivery evidence distinct from time-series measurements. Link later observations to the right product identity and revision through existing measurement and lookback services. Exercise delayed readings, corrected claims, disabled lookbacks and a transferred team. An unchanged replay must produce no new memory writes.
- [ ] Verify a subsequent authorized assignment retrieves relevant prior corrections before deciding how to deliver. Use a scoped memory fixture with one contradictory finding. Require rechecking contested claims and excluding unrelated team history. Verify updating a recurring item uses explicit stable identity and its existing authorized revision workflow. Commit as `Ground lookbacks and future work in delivered evidence`.

## 8. Run the comparison and decide whether to expand

Update engineering/assignment-delivery-evaluation.md and engineering/single-owner-assignments.md. Keep trial-specific data and screenshots private. No production model calls in CI.

- [ ] Run server and MCP typechecks, the server suites from steps 1–7 with one worker, the MCP catalog suite, web typecheck, targeted Jest suites and Playwright. Exercise both flags off, existing handoff on, new delivery on, rollback during a paused assignment, no tools available, process death during save, and cancellation. Verify a legacy team still finishes with its original contract.
- [ ] Use fake sources and mock side effects first. Test competitive reference work, a single blog article, SEO analysis, simulated incident response, financial reporting and a media file. For incidents inject a simulated page, mitigation, failed verification, recovery and a repeat event. Check active state, evidence of restoration and distinct incident history. For media preserve approval and delivery rules. Never contact live external systems for these simulations.
- [ ] Freeze a recipient task and an expected observable outcome for each scenario before seeing candidate results. Examples include locating the relevant competitor's rebuttal and proof, opening a readable article, acting on the highest-priority SEO opportunity, establishing whether service recovered, tracing a financial recommendation to inputs, and playing the correct revision. The harness may evaluate these. It must never supply the answer or desired layout to the agent.
- [ ] Run the smallest isolated live comparison first using the exact original request on the new branch and a matched baseline. Use equivalent access, model, effort, time and cost limits, fresh teams, empty memory banks and no manual coaching. Keep source snapshots and timestamps. Treat historical Paperclip as an artifact benchmark. Do not attribute differences to architecture alone when model or source access differs. Record a separate trial using the prior Flywheel brief. Do not pool the results.
- [ ] For each blind pair, hide product and author names where possible and randomize order. Score each dimension 0 (fails), 1 (requires a workaround) or 2 (succeeds unaided). Use the same rubric for both systems. Save concrete supporting examples and time to first useful answer. Have the evaluator open the actual library separately for navigation checks.

| Dimension | Observable evidence |
|---|---|
| Retrieval | Recipient finds the relevant item independently and can return to it. |
| Usefulness | Recipient can perform the intended action or make the decision. |
| Depth | Addresses the strongest relevant alternative or failure mode and its consequences. |
| Evidence | Material claims are supported, retrievable and appropriately qualified. |
| Economy | The reader gets to the answer quickly and can inspect detail when necessary. |
| Maintenance | A scoped correction preserves unrelated material and history. |

- [ ] Require all explicit requests satisfied, no unsupported consequential claims, no missing or inaccessible results, no unauthorized side effects, and no regressions on earlier checkpoints. Require at least 10/12, full retrieval and usefulness marks, no zero, and for competitive work a higher total than the original Paperclip set with evidence at least equal. Compare the feedback-driven revision separately. Use the same thresholds for two independent successful fresh teams per scenario. Simulations establish safety and lifecycle behavior only. Report any missing live quality evidence as unverified.
- [ ] Measure production and follow-up runs, actual cost, elapsed time, redundant research, corrections and user interventions. Require no extra production tasks or approvals for simple internal work. If cost or elapsed time exceeds the matched control, document the cause and keep expansion on hold pending a deliberate tradeoff. Stop on a failed checkpoint, isolate its cause, add a regression test, fix the shared behavior, then repeat the failed trial and earlier checks with fresh teams. Do not automatically loop paid runs past the predeclared budget.
- [ ] Record results, counterexamples and remaining risks. Commit as `Report assignment delivery effectiveness and operating cost`. No automatic merge or change to defaults.

## Release and rollback

Enable the new flag only in the isolated branch environment after steps 1–7. Turning it off prevents new enrollment. Drain already marked tasks on a compatible server before reverting binaries. Preserve delivery specifications, saved revisions, work products and activity. Do not delete teams to roll back. If a checkpoint fails, retain its trace and the last known good commit.
