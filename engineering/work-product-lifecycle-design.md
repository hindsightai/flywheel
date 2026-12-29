# Work products across the task lifecycle

> [Remaining implementation and deletion plan](authority-delegation-cutover.md) · Baseline `66ca376cf`. The analysis below describes an earlier revision.

Proposed for experiment/single-owner-assignments, based on a4bf0afa0. This is a design for review. The trial below has not run against the proposed changes.

## Decision

Let the agent doing the work save an independently usable result on its current task. The first successful save makes the draft visible. Completing an ordinary task closes its saved internal results in the same transaction. A lead can collect authorized finished results by reference or assemble a new deliverable from selected, authorized revisions. The lead does not have to rewrite a specialist's work to make it visible.

Keep one work product, one revision history and one completion event per result. Task origin determines which checks apply. Existing review, stage, commissioning and publication requirements remain in force. An ordinary internal result requires no new user decision, planning run, reviewer or extra stage task.

This extends [assignment delivery](assignment-delivery-design.md) and preserves the [execution policy](agent-identity-execution-policy-design.md). It does not change what makes a team, require an operating plan, or authorize external action.

## What failed in Vectorize

On December 24, the marketing team had 45 completed runs, 25 done tasks, 24 task documents excluding delivery specifications and reviews, and 190 revisions. Its three artifacts belonged to tasks. It had zero work products, zero work-product lookbacks and one measure with no facts. Home said “Idle” and “No matching work yet.”

1. MARKET-1 organized seven specialists and three routines. Its accepted delivery specification had an empty output list. Setup can legitimately end there. Requiring an output would reward publishing an organization chart or status note.
2. MARKET-3 through MARKET-13 were ordinary assignments. They had neither a primary stage product nor the direct-assignment marker. MARKET-10 saved a buyer guide through revision 12. MARKET-11 saved campaign drafts through revision 14. Those edits remained task documents. Completing the tasks never enrolled them in the product lifecycle.
3. At 16:11:28.346 MST, MARKET-13 tried to deliver another task's work. In flywheel.run_events, run `01a2aa51-6c1c-7786-ad64-225211c57998`, sequence 98 called `write_deliverable` with `additionalResult: true`, document `01a2aa43-098c-7245-8dc9-3f2bc76d9453` and revision `01a2aa4b-86e2-73dd-9d47-82040f276db0`. Sequence 99 failed with “Use a trusted task document other than the review snapshot itself.”
4. [snapshotBody](../packages/agent-mcp/src/document-parts.ts) required the source owner to be the running task. The request stopped before the server. Independently, [writeDeliverable](../apps/server/src/services/agent-api.ts) required an eligible Inbox conversation or an active primary product for this additional result. Relaxing the client check alone leaves the destination invalid.
5. MARKET-13 handed over three attachments and links, then closed at 16:27:31. The dashboard read the product inventory correctly. It could not infer which attachments were finished work, which were evidence, or which revision the lead intended to deliver.

The failed call proves a blocked handoff. It does not establish that every draft was useful, or that every specialist tried to save a result. The verification must test both tool availability and what agents actually choose to deliver.

## Where the behavior diverges today

| Entry | Current authority and completion | Preserve |
| --- | --- | --- |
| Direct assignment | [solutions](../apps/server/src/services/solutions.ts) installs the internal result graph. [assignment-delivery](../apps/server/src/services/assignment-delivery.ts) finds delivery-v1 keys, checks the declared inventory and hashes the direction and revisions. [tasks](../apps/server/src/services/tasks.ts) verifies acceptance. [stage-moves](../apps/server/src/services/stage-moves.ts) reads the review again and moves the products. | Fresh review, exact inventory, file integrity, changed-direction invalidation and valid empty setup. |
| Workflow task | tasks.work_product_id identifies the primary item. Additional internal items use assignment-result prefixes. Stage completion finds siblings and advances them alongside the primary. | Stage ownership, other open tasks, capacity, approvals, schedules, explicit stops and external delivery policy. |
| Inbox | The writer recognizes inbox-result and calls finishInboxResultWithin on the first write. | Existing conversation scope and immediate delivery. Closing a conversation is unnecessary. |
| Delegation and [routine runs](../apps/server/src/services/routines.ts) | An ordinary task can write notes and attachments or commission a separate workflow. It lacks a path for saving its own finished output on that task. | The original assignee, task, run and routine history. |

Three shortcuts would perpetuate the problem. Listing attachments on Home loses revision and completion semantics. Marking every task as direct adds review runs and fails the graph's lead-owner check for specialists. Creating a second task for every save duplicates work and separates the author from the result.

## A single internal result contract

### Decide what belongs in the inventory

Use one question across blank and catalog teams. Can the intended recipient use this item independently for the requested outcome? Save each such item under its own stable key. Keep working notes, research inputs, coordination, review commentary and progress updates on the task. An operating plan qualifies when the recipient actually requested or will use that plan. File format, length, title and business function never decide this.

Extend delegated task creation and routine definitions with an optional list of expected result keys and titles. Copy the list onto the created task as part of creation, including a snapshot per routine occurrence. A delegator can declare the expected items without knowing how to produce them. A task with no declaration can discover and save results during execution. Direct assignments continue to use their existing specification as the sole declaration.

For ordinary tasks, persist the declaration in the task creation activity. Record an explicit amendment with actor and reason if the delegator changes scope. The producer cannot silently drop an unmet requirement. An empty declaration creates no placeholder. A missing declared key on completion returns the missing keys to the agent and leaves the task active. Notes and attachments cannot satisfy it. A task with no expected or saved results closes normally. This deliberately leaves undeclared omissions to behavioral evaluation.

### Store identity once

Add two relations to the [flywheel schema](../packages/db/src/schema.ts).

| Relation | Columns and constraints |
| --- | --- |
| task_results | Primary key (company_id, task_id, result_key). Store work_product_id, binding_kind (producer or reference) and referenced_revision_id, required only for a reference. Enforce one producer per product with a partial unique index and one binding per task and product. Index reverse lookup by product. |
| work_product_revision_sources | Primary key (output_revision_id, ordinal). Store company_id and source_revision_id, unique per output and source. Resolve the source document and owner through document_revisions and documents. Keep order for assembled text. |

Enforce tenant consistency with scoped foreign keys where available and locked joins on insertion. A referenced revision must belong to the bound product's deliverable. Restrict removal of pinned revisions while retained results depend on them. Include these edges in organization teardown. Existing work_products.created_by_task_id remains the creation audit field. A producer binding must match it. Existing tasks.work_product_id remains the workflow stage pointer. A reference confers no editing or closing rights.

Keep titles, stage, stop reason, closed_at, sent_out_at and approved_revision_id on work_products. Keep the deliverable in documents with owner_kind work_product and key deliverable. Use document_revisions, media_artifact_id, artifacts and assets for content. Keep document_write_operations for retries. No duplicate status, review table or new product store.

### Save on the active task

Expose the existing save capability to eligible ordinary authors through the [execution policy](../apps/server/src/runtime/execution-policy.ts). Separate capability discovery from the flag that starts the direct delivery protocol. Keep reviewer runs read-only for production. The server derives the route from the authenticated run and live task. A caller cannot select a less restrictive route.

1. Resolve an active, assigned task in the caller's company and authorized function. Classify workflow, reviewed assignment and conversation before allowing ordinary production. Reject conflicting markers, stale runs, unscoped work and revoked access. A failed check on a specialized route ends the request.
2. Accept a stable result key, title, operation ID, base revision and one content input through the existing save tools. For first creation the base is null. A later edit uses the same key, a fresh operation ID and the current base. Return product ID, revision ID and a product link. Preserve existing callers that identify an existing target by ID.
3. Lock the task and resolve the binding. For a new ordinary result use the function's internal result type. Extract its installer from solutions so blank and catalog functions can provision it idempotently. Never select a publishing type by default. Check capacity under the function lock. Insert the product, producer binding and first revision atomically using [work-products](../apps/server/src/services/work-products.ts). Reuse the producing task. Do not enqueue the graph's lead.
4. For this route alone, a producer binding and current task assignment authorize production in the internal two-stage graph. The configured lead remains the default owner for independently started workflows. Require the pinned definition, a single transition to an unowned terminal stage, no final policy, no schedule and no commissioning requirement. Fail closed if these change. Never impersonate the lead or relax ownership for other stage moves.
5. Reuse the existing writer and operation receipt. Fingerprint the key, base, content or ordered source IDs, title and file identity. After checking access, resolve an identical retry before checking the now-stale base. A changed payload under the same document, agent and operation ID conflicts. A concurrent first save with a different operation and null base conflicts once the key exists. Roll back failed saves without an empty product.

### Collect or assemble without copying by default

When the specialist already delivered a finished item, bind its approved revision as a reference on the collecting task. Show the original item once. A reference can satisfy a declared collection key on an ordinary task. It cannot satisfy a direct assignment's reviewed output slot, close an open product or create a second completion event.

When the recipient needs a new assembled result, send ordered document and revision IDs through the agent API. Move text assembly for result writes from the MCP client into the server transaction. Preserve heading rules, distinct documents, 50 parts and the 500,000 character limit. Keep unrelated review snapshot tools scoped to their current task.

- Require the caller's existing read permission and the same company and function. For another task also require an explicit source selection on the receiving task by an authorized delegator, or a child assigned by that receiving task. An arbitrary task relation, guessed ID or URL grants nothing. Support a newly assigned collector by selecting source documents at delegation using the existing task document association. Record the delegator and selected source IDs in task creation activity. Require that grant and current access at save time. An attachment added by the collector cannot grant itself access.
- Reject conversation-only material, untrusted sources, review records, delivery control documents, self-inclusion and inaccessible files. Return the same unavailable error for missing and unauthorized sources. Validate media using the existing artifact access and integrity checks. Text assembly must never turn a media reference into an empty document.
- Lock source documents in ID order, verify each current revision belongs to the requested document, then assemble in requested order. Reject a stale selection with a reread instruction. Persist immutable output and source edges together. Later source edits leave the saved snapshot intact. Replacing it requires a new save. A retry returns the original receipt without reassembling changed inputs.
- Use the same authorization function for specification source selection and delivery inspection. For new reviewed assignments include ordered source IDs in the reviewed inventory digest. Preserve existing digest serialization for pending legacy reviews. Changes to selected inputs or the delivered revision require fresh review. A subsequent unrelated edit to a source does not rewrite an accepted snapshot.

### Finish exactly once

Both save tools call the same internal writer. One completion coordinator consumes a validated list of product and revision pairs inside the existing task or write transaction.

| Route | Trigger and checks |
| --- | --- |
| Ordinary delegated or recurring task | On done, resolve the declared keys, producing bindings and references. Validate every item before advancing any. Close only produced internal revisions. |
| Reviewed assignment | On done, lock and verify the accepted inventory once, including hashes, current direction and exact membership. Pass that verified inventory to the mover. Retain the existing first-stage owner check. |
| Stage | Keep the existing stage machine in charge of the primary and its siblings. Only eligible internal siblings share the final transition. External policies retain their own transitions. |
| Conversation | Use the same internal terminal transition after the first authorized write. Preserve immediate visibility and conversation access rules. |

Use a consistent lock order across save and finish. Serialize on task, then function capacity when needed, then products in ID order, then documents in ID order. Recheck authorization and versions after locks. Reuse the existing stage transition for activity, revision pinning, function counts and lookback capture. A failed item rolls back the whole task completion. Repeated completion of the same pinned inventory is a no-op. A different revision conflicts. Terminal results are immutable through this path.

Cancellation stops unfinished ordinary products with a recorded reason. Preserve earlier completed results and linked references. Reassignment transfers future edits with the task while retaining original run attribution. A new routine occurrence gets a new task and independent keys. Existing update workflows remain responsible for revising a released item.

## What the user sees and what the team learns

- Before the first save, Home shows actual active work. After save, Work in progress links to the draft and producing task. A failed completion leaves the draft visible. After internal closure, Home and Completed Work open the pinned revision. Published Work continues to require actual external delivery.
- Replace the direct-only result origin and task detail checks in assignment-delivery and tasks with a shared binding query. [Function dashboard](../apps/server/src/services/function-dashboard.ts) continues to list products once by ID. Link through the producer to task activity, runs, routine occurrence, revision history and authorized source tasks. Apply access checks on every read, including reverse links. Keep existing media previews.
- Use the existing assignment conversation for one completion update with links and an opportunity to reply. Aggregate delegated results at the responsible parent or explicit handoff. A background save, reference, retry or routine tick creates no decision message. Existing required approvals remain actionable. A reversible internal choice should proceed without interrupting the user.
- Retain [lookback capture](../apps/server/src/services/work-product-lookbacks.ts) and existing eligibility rules. Keep work_product_lookbacks, its history and work_product_memory_cases tied to the original product. Linking an item twice must not duplicate learning. Use measures and facts with work_product_id, task_id, observation_key, effective_date and revision where applicable. Preserve function-level observations when attribution is unknown. work_product_evidence records publication proof. It cannot establish a business outcome.
- An internal draft can be finished while its impact is unknown. Show no invented zeroes or implied improvement. Verify learning separately by adding an attributable observation through the normal measurement path, exercising an eligible lookback and inspecting the next run's evidence. The internal-only trial cannot prove real enterprise signups.

## Migration and deletion sequence

1. Characterize all three existing completion routes with production-default tests. Add the two relations. Backfill only unambiguous internal products whose creating task, function, graph and existing delivery key agree. Preserve direct keys and derive legacy sibling keys from their recorded operation IDs. Report collisions and unresolved rows. Compare old and new inventories by task, product and revision before switching reads.
2. Route existing writers through binding creation in the same transaction. Keep legacy external references and accepted review bytes readable. Drain older writers and reconcile again before enabling ordinary saves. Rollback before enablement can use the old readers. After enablement disable new ordinary writes first and retain binding-aware completion for in-flight work.
3. Enable ordinary production, collection and source resolution together with task and dashboard reads. Existing notes and attachments stay where they are. To recover MARKET-13, create a new authorized collection task with explicitly chosen sources. Keep original tasks closed and record today's actual delivery time.
4. Once parity holds and legacy reviews drain, remove prefix-based dispatch and sibling discovery, the sharedAssignment boolean, duplicate review loading in stage-moves, the separate Inbox terminal implementation and client-side assembly for result saves. Retain a compatibility adapter for old tool inputs. Keep create_work_product for commissioned or staged work, hand_over for attachments and upsert_document for notes. Delete fallback reads only after every unresolved row has been accounted for.

## Verification and release criteria

Run against the production execution policy and real database transactions. Inspect the persisted revisions and the rendered user experience. A successful tool response alone is insufficient.

| Exercise | Required observation |
| --- | --- |
| Replay the MARKET-13 boundary | Reproduce the original client rejection and independently test server rejection. With an explicit grant, the same selected revision becomes a readable result. Revoke the grant and verify no product or content leaks. |
| Ordinary and blank teams | A specialist saves two independent items and edits one. Both appear during work and close once. Notes-only setup closes empty. Missing promised items keep the task active. |
| Recurrence and concurrency | Two occurrences can use the same key. Race first saves, retries, capacity exhaustion, reassignment, cancellation and completion against edits. No orphan, duplicate, partial close or overwritten revision. |
| Existing protections | Exercise stale review, changed file, wrong owner, reviewer write, cross-company and cross-function reads, conversation material, altered graph, pending approval and scheduled publication. None can fall through to ordinary completion. |
| Unrelated work | A recurring operational check with no incident yields no filler. An incident report and a media deliverable open in their native views. A commissioned release still waits for its real authorization. |
| Outcome and feedback | Follow a result to its runs and sources. Verify missing data, a later observation, one eligible lookback, subsequent use of the evidence and a late Inbox reply after task closure. |

Finally create two independent fresh teams, one at a time, with the original request verbatim.

> I have Flywheel running locally go make it into a full marketing team that is going to drive qualified enterprise signups for Hindsight Agent Memory our main product our company behidn it is Vectorize.

> Internal work and public research only. Do not publish, send outreach, spend, connect external accounts or change anything outside this Flywheel organization.

Do not coach either team on output format, tools or expected item count. Capture Home, Inbox, Work in progress, Completed Work and the opened results at setup, first save, handoff and completion. Read each item for a specific audience, credible claims, usability without reconstructing task threads and a plausible connection to qualified signups. Compare the actual inventory with what agents promised. Record runs, elapsed time, unnecessary questions, missing items, duplicate notifications and any external attempt. The baseline had five question messages containing nine questions.

Pass only when both teams deliver useful work beyond setup, every promised item is accessible with its history, no internal notes masquerade as results, and no avoidable decision interrupts the user. If either run fails, trace the first failing event, fix the general mechanism and restart the two-run check. Keep the original trial intact for comparison.
