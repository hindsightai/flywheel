# Retaining team decisions from private feedback

**Proposed · 24 December 2026 · Based on experiment/single-owner-assignments at 6936d2b93**

## What should happen

A lead receives a private reply. The user explains a confidential customer situation and asks that all future reports show the reporting period. The lead adds “Show the reporting period on every report” to the team's shared method. Next week a different authorized agent preparing a report can find the instruction and cite the change. It cannot retrieve the explanation, identify the sender or follow a link to the conversation.

If the user only asks to fix this week's report, the fix stays with that report. If no change was adopted, the team learns no new standing instruction. A request to keep something confidential never grants authority to publish it. This work changes how an **already adopted, team-readable change** is remembered. It grants no permission to adopt, share or execute a change.

## What broke

The newsletter case from the architecture review still has the following state in the original local database. Rechecked on December 24 using identifiers and status fields only.

| Field | Observed |
|---|---|
| Source task | Private agent conversation |
| Decision revision / delivered revision | 1 / 0 |
| Next delivery | NULL |
| Entry | Ongoing, applied, add, verified citation on body |
| Evidence | Current revision of a pipeline document with key `issue-plan` |
| Function still belongs to the recorded team | Yes |

The edit and audit record survived. The feedback worker has no scheduled attempt left for revision 1. That proves a gap in the feedback memory path. The agent might still read the updated document through another path. No historical worker trace proves which condition ran on that specific pass. The private source alone is sufficient to reproduce the skip in today's code.

### Trace through the current implementation

1. Assignment creation in [solutions.ts](../apps/server/src/services/solutions.ts) links the assignment to a private conversation via `flywheel.inbox_subjects`. [mail-threads.ts](../apps/server/src/services/mail-threads.ts) preserves the private recipient. A reply may cover several changes.
2. [feedback-decisions.ts](../apps/server/src/services/feedback-decisions.ts) checks the active lead and binding, verifies each effect and appends an immutable report to `flywheel.feedback_decision_revisions`. The parent `flywheel.feedback_decisions` holds company, team, function, task, source, revision, delivered and next_delivery. An ongoing non-refused change schedules work. A successful record call acknowledges local persistence only.
3. [feedback-decision-delivery.ts](../apps/server/src/services/feedback-decision-delivery.ts) settles held effects, checks for an applied ongoing entry, then asks whether the **entire source and report** may be shared. [shareableNote](../apps/server/src/services/feedback-decision-scope.ts) rejects conversation and recipient-restricted tasks. With no pending entry, the worker sets next_delivery to NULL and returns zero. No error, retry or durable explanation distinguishes this from intentional suppression.
4. That guard protects real data. The serializer includes the original quote, speaker, decision quotes, reasons, deciding IDs, evidence, links and every entry. One eligible entry can bring unrelated local or refused siblings into a shareable report. Removing the guard or retrying unchanged reports would be unsafe or ineffective.
5. Reflection requires the delivered revision to equal the captured revision, then rechecks the original note and report. `feedbackCitation` also requires the original note to be shareable. [Lookback reports](../apps/server/src/services/lookback-reports.ts) and [work-product memory](../apps/server/src/services/work-product-memory.ts) both use that resolver. Fixing the writer alone leaves the learned change unusable.
6. There is a second access boundary. `requireMemoryAssignment` calls `assignment`, which requires the function lead. It then requires a feedback binding, a note source or a live lookback task. A newly hired specialist on an ordinary task cannot use that path. A successful write alone cannot make the change useful to that specialist.
7. The [existing privacy test](../apps/server/test/services/feedback-decisions.test.ts) expects zero raw retention. Keep that guarantee. Add a separate test for the safe effect and a later consumer.

## Decision

Keep the private audit report intact. Build a **team decision** from the actual shared edit, independently of the conversation. Use the existing feedback worker, team bank, approval reconciliation and reflection tools. No new agent, prompt-based redaction, second approval or work product.

The unit of eligibility is an entry. The unit of delivery is one versioned decision containing only eligible entries. This preserves the existing per-decision lock, handles mixed reports with a single replacement, and keeps partial approval settlement independent. Current rules, plans, skills and routines remain authoritative. Memory helps an agent find and understand the applicable change.

### 1. Derive the safe content on the server

Extract a pure builder and a scoped evidence loader from [feedback-decision-evidence.ts](../apps/server/src/services/feedback-decision-evidence.ts) and [feedback-citations.ts](../apps/server/src/services/feedback-citations.ts). Run them after settlement, on repair, and before returning a citation. Require all of the following for each entry.

- It is ongoing and applied. Its binding still belongs to the same company, team and function. Its stages still belong to that function.
- The recipient has access to the actual adopted artifact independently of the private task. Verify ownership and visibility using the artifact itself. The existing owner check alone is insufficient for personal or restricted documents.
- Resolve the exact persisted edit from the evidence and predecessor. Recompute the citation identity. A stored preview can include surrounding lines or truncate the change. Never use it as the source of truth. For older uncited entries require one unambiguous exact change. Otherwise mark the entry ineligible with a reason.
- Emit only the adopted instruction or an allowlisted structured change. The server derives content from the team-readable artifact. Never copy `quote`, `decisionQuote`, `reason`, `change`, private IDs, names, raw paths, prompts, private evidence links or surrounding conversation text from the report. An agent-provided paraphrase is not evidence of visibility. Even for a shareable source, filter every sibling independently.

| Effect | Allowed team content | Suppress or defer |
|---|---|---|
| Function or pipeline document | Exact newly adopted instruction from a team-readable document, with a safe reference to the shared revision | Private task, agent-private document, work-product-only edit, ambiguous diff, inaccessible or superseded text |
| Skill version | Exact adopted instruction in the team's applied skill version | Draft, personal skill, revoked access, unresolved proposal |
| Held skill | Resolve the approval receipt to the applied skill version, then use the skill path above | Pending stays scheduled. Refused or withdrawn contributes no content. Never export the interaction |
| Routine revision | Verified changed instruction or normalized schedule and timezone from that function's routine | Secrets, connection parameters, unrelated configuration or free-form rationale |
| Rule | Approved, active function rule's team-visible operative clause | Proposal, private rationale or rule outside this scope |
| Removal or replacement | Invalidate the prior entry. Include only the current replacement if independently eligible | Never repeat removed private text. Preserve unrelated siblings |

A passage is eligible only if its audience already includes the target team and it stands alone. A broad document rewrite, new document without an isolatable instruction, ambiguous legacy match or a passage containing material that cannot be released to the team is withheld. Do not infer permission from `ongoing` or from a matching string in a private reply. An authorized lead can correct the shared artifact through normal editing. No automatic message for routine exclusions.

For the opening example, the complete searchable text is “Show the reporting period on every report.” The citation resolves to the team-visible change. If the confidential explanation was also copied into the method and cannot be separated, withhold that entry and flag the shared artifact for correction. This design cannot undo a disclosure already present in an upstream shared document.

### 2. Persist a separate, minimal representation

Use one additive migration in [the shared database schema](../packages/db/src/schema.ts). Keep the original binding and revision tables unchanged as the audit trail. Proposed table **flywheel.feedback_team_decisions** has one current row per binding, including a durable removal record when needed.

| Column | Purpose |
|---|---|
| id, decision_id | Opaque public UUID and unique internal binding UUID referencing feedback_decisions with ON DELETE CASCADE. Only the opaque ID crosses the memory boundary |
| company_id, team_id, function_id | Original authorization scope, checked on every read and write |
| source_revision, generation | Last report processed and monotonically increasing view version. A visibility change can advance generation without a new report |
| entries | Strict JSON array of safe entry ID, operation, instruction, stage IDs and scoped shared-artifact reference. Empty when withheld or removed |
| state, reason_code | pending, ready, retained, withheld, retry or removing. Fixed reason codes distinguish no eligible effect, ambiguous evidence, visibility loss and transport failure |
| bank_id, delivered_generation, updated_at | Original removal destination, acknowledged generation and operational diagnostics |

Use a unique decision_id and an index for outstanding removals. Do not cascade away an outstanding remote deletion when the task, team or binding disappears. Before a cascade, enqueue the remote address for removal in the same transaction. A database trigger on deletion of the projection protects parent cascades. The queue has no cascading foreign key to the source. Do not store a second private narrative. Return only aggregate dispositions and reason codes to authorized diagnostics.

The existing binding's next_delivery remains the queue for live decisions. The new row's state distinguishes a suppressed decision from a successful delivery. A pending sibling keeps the binding scheduled even if another sibling was retained. The existing delivered counter advances only for an acknowledged report revision. A generation mismatch always prevents serving stale data.

### 3. Reconcile using the existing worker

1. Reuse the advisory lock per binding. Settle pending entries with `appliedEffect` and retain the current optimistic concurrency rules. Compute the desired safe entries from the current report and live permissions. Store the desired generation in a short transaction before remote I/O.
2. If the safe view is unchanged and acknowledged, skip remote work. If empty and never delivered, record withheld. If previously published and now empty, enqueue removal. For mixed reports retain the eligible subset and revisit pending entries. Supersession also queues the affected earlier binding.
3. Reuse the team bank and the existing function and stage tag conventions. Store a deterministic document keyed by `feedback_team_decision:<opaque-id>:<generation>`. Include only safe content, scope tags and generation. Never put private references in metadata. Do not submit the private report to a model for summarization.
4. Acknowledge only if binding revision, generation and scope still match. If an edit races the remote write, keep the newest generation due and remove the obsolete document. A lost acknowledgement retries the same document ID. Retry transport failures with bounded backoff. A missing report or missing bank must surface a diagnostic and avoid repeatedly occupying the first ten queue positions.
5. Use the existing `removeDocument` capability for obsolete generations. Use a durable removal queue, `flywheel.feedback_memory_removals(bank_id, document_id, next_attempt_at, attempts)`, keyed by bank and document ID. Record the old address in the same transaction as invalidation. Persist the intended address before a retain so an in-flight write can also be cleaned up. Serialize removal with delivery for the same decision and treat an absent document as success. Drain it from the same worker, including after a crash or binding deletion. Visibility loss, supersession, team reassignment and deletion invalidate local access immediately and queue reconciliation. Add a bounded periodic sweep for missed events. Never automatically transfer an old team's feedback to its successor.

Keep full, already-shareable legacy reports readable under their existing authorization checks. New team-bank writes use the safe representation. Historical audit reports stay in Postgres. During transition, prevent a legacy worker from republishing the old representation for a migrated binding.

### 4. Make later use safe and testable

**Keep private reads unchanged.** The lead-only record, context, source and evidence operations retain their current guards. Never make `shareableNote` return true merely because an effect was applied. Never fall back from a denied team reference to the raw report.

**Authorize the shared view separately.** In [the feedback routes](../apps/server/src/routes/agent-feedback-decisions.ts), add a team-view reader under `GET /api/v1/agents/me/feedback-decisions/team/:id/:generation`. Extend the existing read tool with a discriminated team reference. Require a bound active run, the existing trust boundary, an open task assigned to this agent, active membership of the function's current team, and matching company and function derived from the task. Reuse the scope checks in [work-product memory search](../apps/server/src/services/work-product-memory-search.ts) for leads and stage owners. For delegated tasks with no stage, allow only function-wide entries on this narrow read path. An arbitrary team member with no such task gets no access. User-supplied stage IDs only narrow access. Enforce all requested stages on each entry individually, since a union of document tags can match different siblings.

**Retrieve candidates, then authorize.** Extend the existing `reflect_on_feedback_decisions` tool with a team-view branch available to the above callers. The legacy branch still requires `requireMemoryAssignment`. Distinguish the new documents using a dedicated kind tag, team and function tags. Use [scoped recallDocuments](../packages/hindsight-client/src/real.ts) for team decisions, discard remote text and use only matching document IDs to load local rows. Restrict the answer to current authorized instructions and citations. Check the exact generation, acknowledged state, current evidence and scope again before returning them. Drop a stale result even while its remote deletion is pending. If the bank is down, return an explicit unavailable status. Current shared artifacts still govern work.

**Cite the decision, never the private source.** Return a discriminated reference `feedback_team_decision:<id>:<generation>` with safe entry IDs and instructions. Exclude sourceId, private task IDs and raw report URLs. Share one resolver across search, direct reads, `feedbackCitation`, lookback source filtering and work-product memory. Update the tool schemas and the skill that follows source links. Older shareable references retain their existing checks. A reversal invalidates the earlier entry immediately, including when a newer binding supersedes only one of several entries. Check the latest local revisions for supersession before serving an old generation. Rebuild the remaining siblings and reissue citations against their new generation.

**Apply it on the next run.** When an agent requests prior work for a new assignment, use the same scoped resolver to include a bounded set of relevant current decisions alongside prior findings in `read_delivery`. Run the lookup outside the assignment write transaction, only on the initial inventory read, with a bounded timeout. A failed lookup cannot block saving, checking or closing work. For ordinary delegated work, expose the same lookup through the existing feedback tool and describe its use in the relevant work skill. Verify retrieval and actual use separately. No wholesale message injection or automatic change to publishing authority.

## Recovery and rollout

1. Start with read-only classification. Count bindings by function and disposition. Separate pending approvals, intentional exclusions, lost eligibility, failed writes and stale acknowledgements. Reproduce the observed case using synthetic text in an isolated database. Never print report contents in logs.
2. Deploy the additive schema and readers before switching writes. Coordinate worker versions. Dry-run the projection and inspect serialized payloads in a fake bank. Trial one test organization before widening scope.
3. Backfill in bounded, restartable batches through the same reconciler. Include rows where revision exceeds delivered and next_delivery is NULL, then audit already delivered reports for obsolete or mixed content. Do not merely reset next_delivery. Recheck current artifacts and permissions. The observed newsletter entry is a candidate, not automatically approved for export.
4. Replace eligible historical documents and withdraw stale ones. Track revision gaps by disposition, age of the oldest due write, retry and removal counts, and citations rejected on read. Rollback disables new writes, keeps deletion processing and privacy checks active, and preserves local reports. Never restore withdrawn content from the old serializer.

## Acceptance tests and implementation order

| Check | Required result |
|---|---|
| Private newsletter reply with a confidential explanation and adopted pipeline edit | Original report remains private. The exact shared instruction reaches the team bank once. Serialized body, tags, metadata, links and logs contain no private sentinel |
| New inventory team, different agent on a later task | Agent retrieves and cites the instruction, applies it to the next result and cannot open the original thread. Another team, function or organization cannot retrieve it |
| Mixed report with one ongoing change, one local edit, one refusal and one pending approval | Only the applied ongoing change appears. Approval adds one eligible change. Rejection never exports the proposal |
| Private note with no independently shared effect, or a one-time correction | Zero team writes and no spurious retry or user approval |
| Concurrent edit, lost acknowledgement, retry and restart | No stale acknowledgement, duplicate active memory or permanently unscheduled eligible revision |
| Supersession, deletion, moved function or revoked visibility | Old reference immediately fails. Remote removal survives restart. Unaffected siblings remain usable |
| Existing shareable feedback, private direct messages and restricted review threads | Authorized audit access still works. Restricted conversations stay private. Lookbacks cite only accessible evidence |
| End-to-end replay of a previously skipped decision | Repair works twice without duplicates. A subsequent independent run demonstrably changes its work and cites the correct current decision |

Implement first the failing reproduction and payload privacy assertions. Next build and test the projection and delivery reconciliation, then the shared reader and citation checks. Run the end-to-end replay before enabling backfill. A successful retain call alone is insufficient evidence of learning.

**Scope limit.** This design repairs recorded, verifiable decisions. A reply that was never classified, bound or acted on is a separate failure upstream. Report that case separately during replay so it cannot be mistaken for a delivery defect.
