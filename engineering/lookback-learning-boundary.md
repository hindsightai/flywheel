# Lookbacks and delivery review need different jobs

Investigation at 5ce288b0e. [Trace and per-product timeline](work-product-completion-trace.md). References below are relative to apps/server/src unless otherwise noted. Proposed behavior, not implemented.

## What went wrong

A delivery reviewer asks whether this revision is ready to hand over. A lookback asks what the team should repeat or change next time, based on the request, work history, actual result and available feedback. An expensive success can teach a lesson. A single typo can warrant correction without teaching one. An ordinary success may justify no finding.

The previous implementation gave the second job authority to restart the first. I traced four independent mechanisms.

1. **A concrete instruction.** Commit 59213018a changed version 7 of `packages/skills-catalog/skills/reviewing-a-completed-work-product/SKILL.md` to version 8. Its new line 12 explicitly directs the lead to reopen the producer on finding a text defect. I checked the installed skill through `skills.current_version_id → skill_files.version_id` in all four organizations. All four contained that instruction. The older method already asked for a causal explanation and a no-finding disposition where the existing process worked. The new line contradicts that separation. Installation is evidence of availability. It cannot establish which sentence a model followed.
2. **The wrong event.** In `services/assignment-delivery.ts:52–67`, finishAssignment closes owned results before collectResults hands references to the coordinator. The parent later releases those references but has no owned products to close again. `services/stage-moves.ts:517–522` passes each own result through the stage machinery. applyOutcomeWithin captures a lookback on local closure. `services/work-product-lookbacks.ts:173–200,293–300` checks the local outcome and available lead, then opens assigned work. It has no recipient-release requirement. An open parent is invisible here.
3. **The wrong authority.** The dispatched task runs as the lead. Normal command admission checks identity, scope, active run and destination. Nothing about the act of learning prevents that lead from using a normal task update to restart production. The traces prove writes succeeded. `services/lookback-reports.ts:81–185` persists findings and closes its task. It does not reopen the producer. The agent made those calls separately, generally before reporting its finding.
4. **The wrong end signal.** Completing the report closes the task. The tool in `packages/agent-mcp/src/catalog.ts:262` describes saving a report without explaining that the run loses authority. `services/lookback-source.ts:20` and `services/work-product-memory-search.ts:39–43` correctly refuse later reads. Extending authority after closure would hide the problem.

## Replay of the decision points

I joined the actual task IDs in work_product_lookbacks.lead_task_id to their runs and counted tool events from those runs only. I compared creation and completion timestamps against the first team receipt. These are recorded behaviors, not predicted costs of the redesign.

| Team | Lookbacks finished before delivery | Lookback tool calls | WebFetch | Successful update_task | Attempted add_comment |
|---|---:|---:|---:|---:|---:|
| Marketing 23 | 9/9 | 281 | 53 | 6 | 11 |
| Marketing 24 | 8/8 | 275 | 48 | 4 | 7 |
| Competitive 18 | 0/4 | 84 | 6 | 1 | 3 |
| Competitive 19 | 0/4 | 110 | 21 | 1 | 2 |

All 17 marketing lookbacks were created before team delivery. All products came from parent-returning producers. The eight competitive products came from direct assignments. All eight lookbacks opened after the initial receipt. Competitive 18's NEW-4 reopened NEW-1 at 23:48:27 and completed its finding at 23:48:39. Competitive 19's NEW-5 reopened NEW-1 at 00:02:11 and completed at 00:02:24. Both reopenings preceded any possible learning from those retained reports. The timing fix alone misses both. Restricting writes alone still leaves 17 premature reviews. Removing the skill line alone leaves both mechanisms intact.

## Target ownership

| Decision | Current path | Replacement and deletion |
|---|---|---|
| Is this revision deliverable? | Delivery review plus a second inspection by the lookback lead | Keep `services/assignment-lifecycle.ts deliveryTransition` and the independent reviewer. Use its existing request-for-correction path for absent costs, unsupported comparisons and unresolved source contradictions before acceptance. Remove the reopen instruction and production repair examples from lookback doctrine. Do not transfer a second full review to a new agent. |
| Which product reached the intended recipient? | Any specialist terminal move can be taken as final delivery | `finishAssignment` already has the validated release set including references. Use it once for recipient delivery. Keep the worker closure and coordinator reference separate. Never use comment creation as the release event. |
| When does the outcome qualify for learning? | Local closedAt doubles as the effective boundary | Keep one eligibility decision in `captureLookbackWithin`, also used by inventory and repair. Supply committed release evidence for recipient-bound assignments. Leave non-assignment outcome classification in `workOutcomeSql`. No scheduler timer, inbox filter, or alternate inference in Home. |
| What can a retrospective change? | Normal lead rights are available on the review run | Bind a retrospective purpose to the originating task at run admission. Enforce the narrower operation set through the existing authority boundary. The execution tool surface consumes that same decision. Preserve normal lead authority in other runs. |
| What ends the review? | Closing the task leaves the harness attempting more work | Keep one transaction in `lookback-reports.complete`. After commit, use the existing terminal-run handling for this task. Return the saved result to an identical retry, never grant another write. |
| What persists? | Account, findings and one-off changes can be conflated | Keep the typed account and cited findings separate. Retain only lessons supported by the record. Apply standing changes through the existing verified feedback or method-change path. No new memory bank or feedback table. |

## Proposed implementation order

### A. Remove the repair authority first

Use the existing receipt-to-task relationship, as in `services/feedback-decision-scope.ts:77–85`. Resolve purpose from authenticated run task ID and company, never from title, slug, tool arguments or the agent's permanent role. Keep a run restricted after its receipt closes or is retired. Validate that context survives lease renewal and replay. Do not rely on a live-only lookup that silently grants normal lead access when a receipt disappears.

Trace `auth/run-authority.ts:129–219` and the actual service entry points with negative tests. Authorize the report operation once under lock, including its internal account write, memory refresh and task completion. A nested call must not inherit permission to patch unrelated tasks. Allow cited evidence reads, scoped reflection, report completion and normal runtime bookkeeping. Keep existing verified process-improvement capabilities where the destination is the team method. A report must not edit production documents, change a producing task, request another delivery review, message a producer into doing rework, or perform an external write. Test direct HTTP as well as tool calls. If any path bypasses admission, route it through the existing owner before declaring the restriction effective. A reduced MCP menu alone is insufficient.

Remove v8's reopening instruction, update the catalog version and test the installed upgrade as well as a clean install. Preserve user-edited skills via the existing upgrade process. The server still enforces the restriction for old installs. A newly discovered serious defect belongs in a cited finding. Any exceptional remediation is a separately authorized production decision. No automatic task, interruption or corrective receipt follows from a finding alone. Keep ordinary user-requested corrections working.

### B. Separate local closure from recipient release

Do not delay all products with a parent. `collectResults:319ff` distinguishes recipient results from private inputs and preserves destinations through existing references. Move that resolution before the owned stage move and reuse it. Do not duplicate the destination lookup or use return_mode alone. A recipient-bound specialist still closes and updates current work memory. It cannot initiate retrospective work for the recipient. A cancelled or rejected parent has not delivered the specialist's result.

Use the committed accepted inventory for reviewed assignments, joined to the successful parent finish. An accepted review alone can be followed by a failed close. The release set is the visible products from prepareDelivery, including references. At the existing finish transaction call the same outcome owner for newly released references in stable product ID order, after validating current pins. Direct owned items must take that edge exactly once. Preserve native stage completion, true stops, disabled lookbacks and independent work without an Inbox thread. Test the timing of result checks separately. A metric anchored to recipient delivery cannot start at the earlier specialist handoff.

Before adding any schema, prove whether the current durable rows identify the first released revision and time across reopen, correction, reassignment, thread removal and historical import. A mutable reference alone cannot. `delivery-receipt.ts:32–58` deliberately suppresses unchanged bodies and only covers a thread. If existing evidence cannot reconstruct release, persist the exact released IDs and pins in the existing assignment close activity in the same transaction. Do not add a second event stream. Make the capture and repair paths read the same release fact. Unknown historical release evidence must not launch a wave of retrospective jobs. Retain old findings and original pins. Never rewrite them to appear current.

### C. Make the learning evidence useful

Use the release pin for the history under review. Retain the current memory refresh on authorized correction. Report which process decision helped or failed, what evidence supports it, and how a later run would tell whether a change helped. An issue already caught during normal review can justify no finding. Do not force web research, a new deliverable, a rule change or a numeric KPI for every work product. A confirmed handoff is evidence of delivery. It establishes no conversion or sales result.

Keep the existing scheduled result checks for measured outcomes. Use later readings and user feedback through the existing learning mechanisms. Verify that a later relevant assignment retrieves and uses the lesson. The three truncated reports in `assignment-delivery.ts:298–316 priorFindings` cannot by themselves prove learning. Test recall against a relevant earlier case outside those three. Keep the original report immutable. No automatic second lookback on every edit.

### D. Treat source coupling as an independent defect

In both competitive traces a shared evidence document changed. `repos/task-results.ts:32–42` checks current source revisions. `assignment-delivery.ts:223–229` requires the declared source set to equal the saved result's set. Re-saving all four cards produced six unchanged bodies. Removing lookback-driven rewrites eliminates this specific trigger, but user-directed corrections can reproduce it.

Keep the current-source and independent-review checks. First test a user change to one result with a shared evidence document. Preserve the reviewed source identities with the historical review. Permit a new reviewed binding to reuse equal content only if the new source identities enter review validity and can be audited independently. Never mutate a historical revision's evidence edges or silently carry approval forward. This is a separate change from lookback timing and permissions.

## Acceptance and rejection tests

1. Reconstruct the first specialist close with the parent still open. Run normal dispatch, inventory and historical repair independently. Expect no recipient retrospective. Run parent rejection, rollback, cancellation and finally successful release in separate fixtures. Verify one eligible generation per released product, with approved pins and no duplicate checks. Compare direct assignment and non-assignment controls.
2. Hold the producer lock and race parent release against a correction. A stale pin fails or the selected release commits atomically. Test multiple references, a recipient with no Inbox thread and a change with an unchanged body.
3. Replay the exact successful lookback task updates and attempted cross-task comments from the traces. Assert unchanged task, wake, comment, revision and activity rows. Repeat with the same agent on authorized production work and require success. Test old installed doctrine, arbitrary invocation names, raw routes and tool calls.
4. Inject a report failure before commit. The reviewer can retry. After success a lost acknowledgement can read the same receipt without another report. No subsequent harness tool executes. Do not change normal authorization errors into successes.
5. Supply a process failure, a routine correction caught in review, and a costly success. Require a supported lesson, no forced finding, and an evidence-backed improvement respectively. Confirm later use with a fresh assignment and a contrary result. Check that learning does not override current user direction.
6. Repeat the unchanged marketing and competitive sequence on one runtime. Keep all attempts. Inspect the reviewer’s actual work for the defects it used to miss. Reject a superficially quiet run that simply delivered the original bad claim. Count work reopened by lookbacks, receipt timing, later retrieval, redundant saves and calls after completion. No business-function-specific prompts, thresholds or classifiers.

The recorded replay establishes the dispatch and authority defects. It does not predict how a new model run will behave. No production change or new agent run was made during this investigation.
