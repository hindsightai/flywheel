# Learning from Inbox feedback

**Design · December 24, 2026 · Single-user Flywheel**

## Product decision

Feedback given in an Inbox conversation can and should change how the responsible team works. The conversation recipient determines who answers. The scope of the instruction determines what the team learns. A single recipient does not imply that the instruction is confidential.

Keep the current Inbox access controls, organization and team boundaries, and existing approval and publishing rules. Respect explicit instructions to keep something confidential. Defer multi-user Inbox design until that feature exists. Do not add a user-count check, sharing prompt, new approval, or global memory bank.

| User says | Expected behavior |
|---|---|
| “Move the deadline into the subject of this issue.” | Revise this issue. A lookback can describe what changed without prescribing it for future issues. |
| “Keep deadlines in the subject for future staff updates.” | The lead adopts the instruction in the team's working method. Record the applied decision. A later writer follows it even if no lookback took place. |
| “That worked well.” | Treat this as evidence for a lookback. Do not infer a permanent rule without sufficient context. |
| “Stop putting deadlines in subject lines.” | Update the method and supersede the previous decision. Historical examples remain historical. |
| “Keep this between us.” | Keep the restricted material out of shared methods, feedback memory and lookbacks. |
| “Thanks.” | No new task, rule or memory write just because there was a reply. |

## What the newsletter case actually showed

I checked the existing database, the team's Hindsight documents and scoped semantic recall on December 24. The same instruction took three paths.

| Path | Evidence |
|---|---|
| Applied change | The current pipeline document with key `issue-plan` contains the deadline instruction. The feedback report records a verified, ongoing, applied addition. |
| Feedback decision | `flywheel.feedback_decisions` has revision 1, delivered 0 and NULL next_delivery. The corresponding Hindsight decision document was absent and recall with `kind:feedback_decision` returned zero results. |
| Lookback | The bank contained one work-product document tagged `kind:work_product` and `kind:lookback`. Scoped recall retrieved the exact preference about future subject lines. The report included the supporting conversation. That is consistent with the single-user requirement. |

The earlier review inferred lost knowledge from the delivery counter alone. That inference was wrong. The dedicated write failed, but the lookback preserved the lesson. The unanswered question is whether the **next relevant run uses it**. The first mention of “subject line” occurs at character 2,345 in the 4,061-character report. [priorFindings](../apps/server/src/services/assignment-delivery.ts) supplies only the first 1,500 characters of each of the latest three reports. Semantic recall found what the default excerpt missed.

## Where the paths diverge

1. [Mail routing](../apps/server/src/services/mail-threads.ts) and [assignment replies](../apps/server/src/repos/assignment-replies.ts) direct the conversation to its owner. Keep those rules.
2. [Feedback routing](../apps/server/src/services/feedback-router.ts) already binds a reply received by the lead to that task. A separate branch skips a recipient-scoped Inbox source before classification when the owner is someone else. A specialist may therefore receive feedback that the lead never evaluates.
3. [Decision capture](../apps/server/src/services/feedback-decisions.ts) verifies the source, scope and effect. It appends an immutable report to `flywheel.feedback_decision_revisions` and schedules delivery on the existing binding. This is the audit trail.
4. [Delivery](../apps/server/src/services/feedback-decision-delivery.ts) tests [shareableNote](../apps/server/src/services/feedback-decision-scope.ts). The presence of a conversation agent or mail recipient disqualifies the task. With no pending changes, the worker clears the next attempt. Reflection, source reads and citations apply related checks. Fixing the writer alone leaves the decision inaccessible.
5. [Work-product memory](../apps/server/src/services/work-product-memory-delivery.ts) independently includes the completed lookback body. [Similar-work search](../apps/server/src/services/work-product-memory-search.ts) uses Hindsight to rank relevant work, then verifies current local evidence. It does not depend on feedback delivery succeeding.

## Proposed changes

### 1. Route the instruction once

Use the existing person-note and feedback router. Separate eligibility for team learning from permission to open a conversation. For an authenticated user reply, resolve the company, responsible team and function from the trusted note, assignment and thread relationships. Some conversation tasks have no direct function ID. Do not guess from the organization alone. Reject missing or inconsistent scope, quarantined sources, explicit restrictions and unrelated recipients.

Keep the lead fast path. For a specialist's conversation, let the existing classifier route actionable team feedback to the lead while the specialist remains responsible for the reply. Reuse the unique company/source binding and existing wake deduplication. A single message must not produce two replies, two owners or duplicate changes. Preserve separate authorization for restricted reviews and approvals. Do not globally loosen `mailVisibleTo` or grant every agent access to the Inbox.

### 2. Reuse existing decisions and Hindsight

Keep the existing binding, revision history, pending-approval reconciliation, evidence checks, retry logic, team bank and stable `feedback_decision:<id>` document ID. **No new table, queue or parallel decision API.** Use the team-learning eligibility check consistently for routing, retention, reflection and citations. Keep original-thread access separate.

The lead applies a lasting change through the existing plan, skill, rule or routine mechanism. [Effect verification](../apps/server/src/services/feedback-decision-evidence.ts) must still prove adoption. A suggestion, pending approval or one-off work-product edit cannot stand in for an applied team instruction. A decision may occur after a product closes or without any product, so keep feedback delivery independent of lookback timing.

Build the searchable decision from the applicable ongoing, applied entries. Include the adopted change, relevant rationale and verified evidence. Keep the complete report locally. Do not turn local, pending, refused or unrelated sibling entries into guidance because one entry qualified. Use the same filtered entries for text, tags, references and links. When superseded, preserve the audit history and exclude obsolete guidance when resolving current decisions. If no current entries remain, withdraw the indexed guidance through the existing Hindsight client. Recheck scope on read, including while updates are pending.

For a transient failure keep the retry due. For intentional exclusions record a structured reason in existing diagnostics without logging message bodies. Preserve the revision check when a newer edit arrives during retention. Do not count a recorded revision as a successful remote write.

### 3. Let lookbacks evaluate results

A lookback should connect feedback to the work it affected, explain what changed and identify observed results or missing evidence. Reuse the existing decision citation when available. A lookback must still work if the feedback worker is delayed. Feedback received later should update the method and decision without reopening every historical product.

A decision answers “What did we agree to do?” A lookback answers “What happened when we did it?” Allow both to reference the same change. Do not treat those references as two independent observations, or let an old finding overrule a newer directive.

### 4. Verify retrieval before adding another retrieval path

Run a new, independently assigned task against the existing bank. Trace the exact tags, candidate IDs, authorized local references, excerpts returned to the agent and final work. Test both an ordinary specialist and a lead. Direct bank recall proves availability only. The current feedback reader limits access to leads on particular tasks, and similar-work search has separate assignment checks.

Use the current shared method as the first source of operating instructions. For relevant history, reuse scoped semantic search and the existing local evidence resolver. If a result matches beyond the truncated preview, return the relevant finding or the existing full evidence reference. Deduplicate by decision or work-product revision. Preserve the short recent-history fallback during provider failure. Keep remote retrieval outside write transactions.

If delegated specialists cannot obtain applicable guidance, extend the existing authorized work-context reader to resolve the adopted instruction for an active assignment in that team and function. Do not give a specialist the lead's raw conversation or decision-management permissions. Only add this change if the replay demonstrates the gap.

## Implementation and verification order

1. **Reproduce first.** Use a synthetic newsletter and a separate inventory team. Capture the source, routing, applied revision, bank document, recall result and next-run output independently. Include a relevant finding beyond character 1,500 and outside the latest three reports.
2. **Fix eligibility and delivery.** Cover lead and specialist conversations. Exercise a decision with no work product, a work product with no lasting instruction, and both together. Verify one response, one effective change and no extra work product. Keep orphaned or mismatched recipients inaccessible.
3. **Verify later use.** Start a fresh session with no original chat. A writer must include the deadline without being reminded. An inventory agent must apply a changed reconciliation rule. Reverse each instruction and repeat. Check another team cannot retrieve either decision. Verify that local-only feedback stays local and no action grants publication authority.
4. **Exercise failures.** Delay approval, lose a write acknowledgment, race a subsequent revision, disable lookbacks, remove evidence and disconnect Hindsight. Check that a successful lookback cannot mask failed decision delivery, and a successful delivery cannot mask a retrieval failure.
5. **Repair confirmed gaps.** Dry-run a scoped scan of bindings where revision exceeds delivered and next_delivery is NULL. Revalidate current scope, evidence and supersession. Requeue eligible decisions through the existing worker with a revision guard. Do not replay user replies or reapply edits. A second pass must be idempotent. Audit already-retained mixed reports separately.

**Done means** the next relevant work reflects the user's current direction, the change is explainable from existing evidence, and an unrelated task does not inherit a one-off correction. No new Inbox interaction is required.
