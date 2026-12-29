# Authority, delegation, decisions and delivery
## Remaining refactor and deletion plan

[Implementation, deletions and verification results](authority-delegation-verification.md) · Runtime tested at `f4933ff43`.

**Proposed against `refactor/authority-delegation-delivery` at `66ca376cf`.** This is a design, not a record of shipped behavior. Source links point into this checkout. Line numbers describe that commit. It supersedes the remaining implementation sequence in the [original design](authority-and-delegation-design.md#implementation-boundaries-and-retirement). See also [result identity](work-product-lifecycle-design.md#store-identity-once) and the [live trials](authority-delegation-trial-results.md).

**The change worth making** is to stop different callers reconstructing the same business decision from different evidence. Today the scheduler knows how to serialize a task, but a delegate can return to an agent with no task. A worker can be authenticated before its execution is revoked. A decision can take a different path depending on the tool. A product's external identifier determines what its author can do. A new class around each of those checks would leave the contradictions intact.

Keep one server, the existing database, scheduler, Inbox, work products and lookbacks. Use narrow transaction functions in existing modules. No new queue, planner, generic policy engine, domain event bus or table per business function. This change does not decide what a good marketing strategy is. The marketing reviewer accepted an empty parent inventory after inspecting five specialist results. This design makes the five revisions accountable to review. Strategic adequacy remains a separate evaluation.

### What the last four commits did and did not remove

| Commit | Now owned in one place | Still decided elsewhere |
|---|---|---|
| `34de3c82e` | An open agent-owned parent's current assignee gets the last-child return. | Without that parent, creator, sibling and successor inference survives. |
| `05d5a1916` | `requireActiveRun` checks run identity, status, cancellation and an optional live key lease. | The decision to take the write lock is still local to individual commands. |
| `29e1ca7a8` | `finishAssignment` validates and releases. `notifyDelivery` suppresses previously delivered revision IDs. | The receipt selects a different population than the parent's review snapshot. |
| `66ca376cf` | `resolveDecisionOwner` and `pinDecisionMaterial` handle owner and exact document validation. | Request necessity, effect, pending lookup and replacement still span several functions. |

## 1. Before and after

Each pair follows the same operation from the same entry point. Solid arrows show calls or control flow. Dotted arrows show data reads. The left side describes the baseline. The right side names the proposed calls. The source map below links each path to the implementation.

### 1A. Approval and review requests

**Before · 66ca376cf**

```mermaid
flowchart TD
  A[agent-governance approvals] --> I[requestFromAgent]
  B[agent-api.requestReview] --> X[Select effect in adapter]
  X --> I
  I --> P[resolveDecisionOwner]
  P --> K[Pending effect lookup]
  K --> M[pinDecisionMaterial]
  M --> AP[authoredApproval]
  M --> O[Other pending paths]
  AP --> R[Reuse or open attempt]
  O --> R
```

**After · proposed**

```mermaid
flowchart TD
  A[agent-governance approvals] --> I[requestFromAgent]
  B[agent-api.requestReview] --> I
  I --> Q[resolveDecision]
  Q --> P[resolveDecisionOwner]
  P --> M[pinDecisionMaterial]
  M --> K[Check gate and slot once]
  K --> R[Reuse or open attempt]
  K --> N[No human request]
```

**Removed** — effect selection in the review adapter and competing ordinary pending lookups. The policy may also refuse the action or route internal review. Neither outcome creates an Inbox approval. Separate release and access gates remain.

### 1B. Task completion

**Before · 66ca376cf**

```mermaid
flowchart TD
  C[tasks.onClosed] --> D[Release dependencies]
  C --> H[afterWorkProductTaskDone]
  H --> F[finishAssignment]
  H --> S[afterTaskDoneWithin]
  F --> S
  F --> N[notifyDelivery]
  N -. releasedResults .-> W[(Parent and child products)]
  C --> R[returnDelegation]
  R --> U[Parent or filer wake]
```

**After · proposed**

```mermaid
flowchart TD
  C[tasks.onClosed] --> D[Release dependencies]
  C --> H[afterWorkProductTaskDone]
  H --> F[finishAssignment]
  H --> S[afterTaskDoneWithin]
  F --> V[finishResults]
  V --> S
  V --> N[notifyDelivery]
  C --> R[completeDelegation]
  R --> U[Task wake or no wake]
```

**Removed** — the notification’s second inventory query and the implicit filer wake. Stage work still uses the stage machine. The next two pairs expand the return and release branches. Arrows show distinct responsibilities, not parallel transactions.

### 1C. Returning a delegated task

**Before · 66ca376cf**

```mermaid
flowchart TD
  C[tasks.onClosed] --> R[returnDelegation]
  R --> P{Open agent parent?}
  P -->|Yes| G[countOpenChildren]
  G -->|Last child| W[wakes.enqueue on parent]
  P -->|No| F[Check creator and siblings]
  F -. successor lookup .-> S[hasOpenSuccessor]
  F -->|Eligible filer| U[wakes.enqueue without task]
```

**After · proposed**

```mermaid
flowchart TD
  C[tasks.onClosed] --> R[completeDelegation]
  R --> P{Return mode?}
  P -->|Parent| G[countOpenChildren]
  G -->|Last required child| W[wakes.enqueue on parent]
  P -->|Record| F[Store outcome only]
  R -->|Transferred| S[Use existing successor task]
```

**Removed** — the grouped creator scan, successor inference and taskless return. Both versions wait when required children remain. The proposed version checks the return obligation when creating, transferring and closing a task.

### 1D. Reviewing and delivering an assignment

**Before · 66ca376cf**

```mermaid
flowchart TD
  A[finishAssignment] --> V[prepareDelivery]
  V --> I[deliveryInventory]
  I -. externalRef prefix .-> P[(Producer products)]
  V --> S[afterTaskDoneWithin]
  S --> N[notifyDelivery]
  N --> R[releasedResults]
  R -. child search .-> B[(Additional approved products)]
  R --> T[insertComment]
```

**After · proposed**

```mermaid
flowchart TD
  A[finishAssignment] --> V[prepareDelivery]
  V --> I[resolveResults]
  I -. producers and references .-> P[(task_results)]
  V --> F[finishResults]
  F --> S[afterTaskDoneWithin]
  S --> N[notifyDelivery]
  N --> T[insertComment]
```

**Removed** — prefix dispatch and late discovery of child products. The reviewed set constrains the receipt. A reference can appear in the message without being released twice. In both diagrams the caller resumes after stage processing.

### 1E. Authority for a run-bound mutation

**Before · 66ca376cf**

```mermaid
flowchart TD
  A[Authenticated agent command] --> P[requireActiveRun / admit]
  P --> T[Mutation transaction]
  T -->|Document| D[lockForWrite]
  D --> L[requireActiveRun / lock]
  L --> W[Write after target checks]
  T -->|Other commands| O[Command-specific checks]
  O --> W
```

**After · proposed**

```mermaid
flowchart TD
  A[Authenticated agent command] --> P[requireActiveRun / admit]
  P --> T[Mutation transaction]
  T --> M[authorizeMutation]
  M --> L[requireActiveRun / lock]
  L --> D[Verify destination grant]
  D --> W[Write after target checks]
```

**Removed** — each command choosing whether to recheck a run before writing. An invalid origin rejects the mutation. Both versions retain the distributed lease fence and resource-specific permissions.

### Source map for the before diagrams

| Question | Current evidence in source | Why this matters |
|---|---|---|
| Who can write? | [current-actor.ts](../apps/server/src/auth/current-actor.ts) resolves a principal. [app.ts](../apps/server/src/app.ts#L1086) installs the extra lease fence only in API process mode. [documents.ts](../apps/server/src/services/documents.ts#L208) locks company then run when the agent has a run ID. [tasks.ts](../apps/server/src/services/tasks.ts#L317) revokes on cancellation and at L1381 on a changed open assignment. | An HTTP check cannot fence a later transaction. An active run alone does not grant destination rights. |
| Who runs next? | [tasks.ts](../apps/server/src/services/tasks.ts#L310) releases blockers, advances work, calls delegation and handles setup. [delegation.ts](../apps/server/src/services/delegation.ts#L9) locks the parent, otherwise uses the filer and [hasOpenSuccessor](../apps/server/src/repos/tasks.ts#L13). [scheduler.snapshot](../apps/server/src/runtime/scheduler.ts#L137) looks up a running task only when the wake has a task ID. | A taskless return loses the unit the scheduler can serialize. A later task created during a run is not proof of transfer. |
| Is a person required? | [agent-governance.ts](../apps/server/src/routes/agent-governance.ts#L237) submits approval. [agent-api.ts](../apps/server/src/services/agent-api.ts#L1500) handles scope, prior acceptance, held release, routine checks and effect. [interactions.ts](../apps/server/src/services/interactions.ts#L1331) also checks pending effects, prior commands and thread state. [decision-policy.ts](../apps/server/src/services/decision-policy.ts) does not decide necessity. | Two tools may describe the same commitment. The accepted action must be fixed by server state. |
| What was delivered? | [agent-api.ts](../apps/server/src/services/agent-api.ts#L632) owns the review protocol and keyed creation. L1382 resolves additional results. Both already reuse `writeDeliverableWithin` at L408. [assignment-delivery.ts](../apps/server/src/services/assignment-delivery.ts) builds inventory. [stage-moves.ts](../apps/server/src/services/stage-moves.ts#L467) separately handles assignment completion, correction and stage siblings. [delivery-receipt.ts](../apps/server/src/services/delivery-receipt.ts) joins the parent and finished direct children. | A parent with no local products can pass review without its snapshot covering what the user actually receives. Rewriting the low-level writer alone would miss this. |

### Contract map for the after diagrams

The existing caller owns commit and rollback. No nested service commits.

| Owner | Proposed contract | Must never do |
|---|---|---|
| Authority | `authorizeMutation(tx, origin, target)` returns the locked origin or rejects. | Infer rights from a destination's active state, choose a reviewer or wake anyone. |
| Tasks and delegation | `completeDelegation(tx, closed, transition)` returns one of wait, record, resume(taskId), transferred(taskId). | Choose a recipient by scanning unrelated creations. A return never grants access. |
| Decisions | `resolveDecision(tx, request)` returns continue, internal review, request, reuse, replace, already satisfied or deny, with the scoped effect where applicable. | Deliver messages, assign a stage or execute an external operation. |
| Work | `resolveResults(tx, task)` and `finishResults(tx, verified)` produce the exact released revision pairs. | Discover extra products during notification or infer policy from a string prefix. |
| Inbox | Persist the returned attempt or render the returned release list in the existing thread. | Recompute business eligibility, change authorization or close an assignment. |

## 2. Authority — one enforceable write boundary

**Retain** [run-authority.ts](../apps/server/src/auth/run-authority.ts), claims, private visibility, product ownership, active team checks, worker lease recovery and the distinction between human, system and agent actors. Identity, liveness and permission answer different questions.

1. Inventory every registered mutation from the HTTP router and MCP catalog to the transaction that writes. Include internal calls that bypass HTTP. For each record the command, transaction owner, origin, target permission, lock order and test. Keep a parameterized route coverage test. A newly registered mutation without a classification fails CI. Do not introduce a runtime dispatch registry.
2. Use a discriminated origin supplied by trusted authentication. Run-bound commands must carry company, agent, run, originating task when present and the bound lease key when distributed. A missing run on a run-required command is a denial. Standing credentials retain only their explicitly allowed commands. Company-scoped runs require an explicit destination grant. User and system entry points retain their existing checks. No fallback from an invalid agent to system.
3. Acquire the locks once at the start of the business transaction. Resolve IDs without authorizing from unlocked data. For affected commands use the worker ownership fence where applicable, company when required, function capacity, related tasks in stable ID order, originating run, products in stable ID order, documents in stable ID order, then decision records. If a newly discovered relationship changes the lock set, roll back, reload and retry the whole idempotent command. Never hold these locks over model or network calls.
4. Recheck assignment, allowed phase, active principal, revocation and current lease under the locks. Use `requireActiveRun(..., "lock")` once. A corrected document on another task requires an explicit permitted destination, not just the same team. For canonical deliverables keep mandatory expected-base checks. For other full replacements require an expected base on the new contract, with explicit null for create. Reject stale data with the current revision. Keep section edit conflict checks.
5. Cancellation and reassignment lock the same origin and revoke before commit. A writer that committed first is historical. A writer that loses cannot change business state. Keep run accounting, cleanup and lease recovery possible after revocation. Authorizing irreversible dispatch requires a separate final lease, rule and payload check. An uncertain already-dispatched effect goes through existing recovery, never an automatic resend.

**Concrete migration order.** First inventory [agent-api.ts](../apps/server/src/services/agent-api.ts#L664) function → task and L1386 task → primary product, [documents.ts](../apps/server/src/services/documents.ts#L208) company → run and [tasks.ts](../apps/server/src/services/tasks.ts#L310) child → parent. Convert both ends of each competing lock path together. Move admission for task create/patch/comment, assignment actions, ordinary writes, document upsert/edit, review requests, stage transitions and stop into their transaction owners. Then cover runtime tools, held actions, file finalization, routines, access callbacks and worker-side dispatch. Validate staged file metadata before commit, discard orphan staging on refusal. Delete repeated liveness queries only after each caller uses the common check. Keep the early HTTP rejection for fast failures.

**First-pass mutation inventory.** These are the starting points for the coverage test. Enumerate verbs and actions from the actual registrations before asserting coverage. A route with both reads and writes must be classified per action.

| Entry under `apps/server/src` | Required enforcement and retirement |
|---|---|
| `routes/agent-me.ts` → `services/agent-api.ts` task creation, reassignment, blocking, dependencies and comments | Revalidate the original task, unrelated destination grant and acting role inside the task mutation. Remove adapter copies of liveness checks, retain task status guards. |
| `agent-api.assignmentDelivery`, `writeDeliverable`, `upsertDocument`, `handOverSelected`, file and stage operations | Use the same origin for preflight and final commit. Preserve the write-operation ID across retries. A rejected commit cannot leave a visible asset. |
| `routes/agent-governance.ts`, `agent-reviews.ts`, `agent-feedback-decisions.ts` | Verify actor before claim, response or publication. Keep recipient privacy, exact material, feedback scope and attempt checks. |
| `routes/agent-lookbacks.ts`, `agent-similar-work.ts`, `agent-work-definitions.ts` | Classify reads separately. For writes, require an active review or applicable definition authority. No reopened claim after a lookback closes. |
| `routes/agent-tools.ts`, `agent-team-setup.ts`, `agent-skills.ts` and worker dispatch | Separate configuration edits from execution. Preserve tool, credential, account, spend and access gates. Verify no execution after revocation even if the initial request succeeded. |

**Tests.** Pause after authentication, after acquiring origin, and before save on two connections. Cancel, reassign, reopen, expire the lease and change the base in turn. Assert no revision, wake, receipt or decision is left by a loser. Race two children closing against cancellation of their parent. Test wrong company, an authorized cross-task edit, standing access, a human edit, a system repair and a late worker accounting update. Extend `runtime/distributed.test.ts`, `routes/agent-edit-document.test.ts`, `routes/agent-keys.test.ts` and `services/documents.test.ts`.

## 3. Delegation — make the return destination explicit

Use the existing task graph. A parent describes responsibility for the combined result. A dependency describes work that cannot start yet. A stage transition assigns the next worker. Do not collapse these three semantics into one notification.

**Creation.** Change [tasks.createWithin](../apps/server/src/services/tasks.ts#L1003) and the agent task creation adapter to store a checked `flywheel.tasks.return_mode` with values `parent` or `record`. Add it nullable for migration only. Record the initial choice in the existing creation activity for audit. A column lets admission and closure use one predicate without replaying JSON history. Use `parent` for a real coordinating parent and `record` for self-contained work. A request for a later answer must have an active coordinating task, normally the delegating run's task. Bind its ID as `parent_task_id` after checking scope and cycles. Do not infer that every child needs a later answer. A recurring operation can file a self-contained recurring task. A setup task may close before such work finishes. If a later decision is required, create or select the actual ongoing assignment before closing setup. Never manufacture a coordinator for each result.

**Transfer.** Use the existing parent validation and `parent_changed` event in [tasks.patch](../apps/server/src/services/tasks.ts#L1350). The agent patch field allowlist currently excludes parent changes. Do not grant arbitrary reparenting through it. Expose transfer through the authorized delegation command with the expected previous parent and reject stale transfers. Keep current ownership on the task, not in the activity payload. A deliberate replacement of the return destination changes the parent and mode under locks and appends a `parent_changed` activity with previous parent, new parent, actor and reason. Distinguish an explicit successor from another task created by the same agent. A successor that owes the same decision takes the dependent children in the same transaction. Reassignment of the parent alone needs no rewrite. Do not mutate historical creation records. For existing ambiguous rows use the migration procedure below.

| State at child close | Transaction result |
|---|---|
| Record only | Store the outcome. No company wake. |
| More required children remain | Lock the parent and wait. Count only open children that return to this parent. Apply the same predicate in admission and task reads. |
| Last required child, parent active | Queue one wake for the parent's current assignee on the parent ID. Use the existing finish stamp for idempotency. Failed or canceled children remain visible in the task tree. |
| Parent closing with obligations | Refuse done and return the outstanding IDs, or explicitly transfer them before closure. A deliberate cancellation retires or transfers those obligations. Never wake the original filer by default. |
| Next stage or dependent task starts | Preserve the real stage or dependency wake. If it is also the return destination, enqueue once with both reasons available in task activity. Distinct responsibilities may legitimately start different tasks. |
| Parent unassigned or human-owned | Preserve task state. No automatic company run or invented approval. A later assignment reads completed children. |

The parent lock must cover child admission as well as completion. [wakes.enqueue](../apps/server/src/services/wakes.ts#L87) and [scheduler.snapshot](../apps/server/src/runtime/scheduler.ts#L137) continue to coalesce, defer and serialize. Workers read the full tree on resume. A merged wake payload is never the inventory. Keep scheduled wake times, dependency descriptions, revision handbacks and genuine stage-choice prompts intact.

**Delete after migration.** Remove the creator fallback and group scan in `returnDelegation`, `repo.hasOpenSuccessor`, its run join, the `filed:` return key builder, `filedTask` and `filedTasks` writers, then their [prompt readers](../apps/server/src/runtime/prompt/wake.ts#L88) once the pending queue is drained. Replace the boolean `stageHandedOn` with the actual transitioned task ID when available. Keep creator and run columns for audit. Old tests asserting a taskless filer wake become migration tests and then tests for the explicit return contract.

**Tests.** Extend `services/wakes.test.ts`, `services/stage-moves.test.ts` and scheduler admission tests. Reassign while two children finish concurrently. Crash after enqueue before claim and after claim before completion. Recover with one effective return, no lost sibling, no simultaneous owner and no early timed wake. Verify a task created for an unrelated purpose cannot suppress the return.

## 4. Decisions — choose the effect before opening a thread

[authoredApproval](../apps/server/src/services/interactions.ts#L1053) builds a slot from task, owner team, recipient, checkpoint, artifact and independent purpose. [claimApprovalDecision](../apps/server/src/repos/interactions.ts#L460) writes `approval:<slot>`. The database has a unique index on company, task and non-null idempotency key. This protects a claimed slot. It cannot prove that a request was necessary or that two callers picked the same effect.

**Proposed command.** Both adapters submit authenticated actor, source task, intended operation, subject or scope, optional requested decision, draft and retry key. Determine the authoritative operation under lock from task state, active rules, explicit user directions, held action and product checkpoint. Do not infer mandatory consent from agent prose, a document being present, a tool name or a draft. Do not treat missing authorization as permission.

| Verified state | Policy result | Observable behavior |
|---|---|---|
| Reversible internal work, no required acceptance or unresolved choice | `continue` | No pending record, hold, fake approval or implicit task completion. The agent continues working. |
| Independent quality gate | `internal_review` | Reuse the assignment reviewer or stage. No automatic human escalation. |
| Consequential choice reserved to the person, explicit user review or human rule | `request` | Show the actual proposal and consequence. Preserve a replyable record if the task later closes. |
| Missing required access | Existing access protocol | Resume only on verified access. Keep one Inbox. |
| Send, publish, spend or other governed effect | Evaluate the existing rule and held action | Deny forbidden actions. Bind consent to destination, revision or payload, amount or limit and rule. Copy acceptance never authorizes release. |
| Same pending or fulfilled commitment | `reuse` or `already_satisfied` | Return its receipt without a second hold, message, callback or action. |
| Material changed | `replace` only with the expected attempt and valid authority | Same thread, fresh attempt. Reject stale answers. Preserve prior scope and history. |
| Cannot establish a mandatory gate | `deny` with the missing fact | Re-read the governing record. No execution or invented escalation. |

**One transaction.** Keep separate claims and transport validation. Move effect selection from [requestReview](../apps/server/src/services/agent-api.ts#L1542) and pending resolution from [requestFromAgent](../apps/server/src/services/interactions.ts#L1331) to the existing decision policy. Preserve artifact and product scope verification. Use the existing company and task locks. Pass the authenticated submitter separately from the resolved assignee.

1. Resolve transport retry by delivery key and fingerprint. Same key with different content conflicts. A receipt proves the request happened, not that its approval still applies.
2. Resolve a stable business slot independently of title, tool and revision. Keep existing task slots compatible. Use product checkpoint identity for a cross-task release. Keep amendments on their accepted baseline. An independent purpose requires a distinct operation, not a paraphrase of an open request.
3. Compare the commitment inside the slot. A newer revision of the same document changes the commitment, not the conversation. Never reuse consent between effects. Both command orders must agree. If two pending legacy candidates exist, refuse a third and preserve both for reconciliation.
4. Only a new or replacement request may change holds or insert an attempt. Separate always-required validation from mutation hooks. Commit task, thread, attempt and effect together. Retain answer, change, withdrawal and access handlers.
5. Migrate callers expecting a `TaskInteraction` to a typed result before changing the return type. Both routes and the [MCP catalog](../packages/agent-mcp/src/catalog.ts) must distinguish no request from approval. Return the existing thread ID on reuse.

**Other writers are live.** Searching only for `requestFromAgent` misses these entry points. Give each a typed origin and require the same policy result before creating a new attempt. Do not force an already-governed operation through agent approval a second time.

| Caller | Preserve | Remove after conversion |
|---|---|---|
| [held-acts.ts](../apps/server/src/services/held-acts.ts#L525) | Reopen a changed held action against its original subject and actual permission. | Caller-owned choice of duplicate pending action when policy already returned a matching attempt. |
| [rule-holds.ts](../apps/server/src/services/rule-holds.ts#L696) | Rule evaluation and the exact act held. Approval cannot silently release a different operation. | Independent choice between insert and reopen once the policy returns the transition. |
| [plans.ts](../apps/server/src/services/plans.ts#L423) | Optional planning currently refuses approval at L426. Older required plans may have existing decisions and revisions. | Remove legacy plan creation only after an inventory proves no configured required-plan customers remain. Keep original replies readable. |
| [interactions.ts](../apps/server/src/services/interactions.ts#L567) | Transactional insertion, attempt history and answer processing. | Remove direct creation from the public service interface once all external callers use the typed policy outcome. Make the insert helper private. |

**Delete** ordinary effect inference in `agent-api.requestReview`, duplicate owner and pending searches in `requestFromAgent`, local `slotOf` construction in `authoredApproval` after moving it to policy and the extra unscoped `priorAuthoredRequest` read after centralizing replay. Retain scoped lookup methods used elsewhere. Remove contradictory instructions from the MCP descriptions and `asking-the-person-to-answer-or-approve` skill. Keep separate permissions and scoped review inputs while clients require them. Do not use prompt text as enforcement.

**Proof.** Split the current one-material test in `routes/interactions.test.ts` into an ungated internal document producing zero requests and mandatory acceptance producing one. Exercise both command orders and concurrent supervisor/assignee sessions. Include mandatory stale material, separate send approval, wrong scope, withdrawn request, amendment, late reply, two independent choices, retry after restart and denial. Verify rows, effect counts and thread IDs across Home and Inbox with `routes/agent-reviews.test.ts`, `services/legacy-review-replies.test.ts` and `services/work-product-review-delivery-journey.test.ts`.

## 5. Work — one identity and release inventory

### Schema changes

Adopt the two shared relations in the [lifecycle proposal](work-product-lifecycle-design.md#store-identity-once). Neither exists in the baseline. A column on `work_products` alone could identify the producer but could not bind the exact child revision a parent reviewed without copying work.

| Storage in `flywheel` | Contract |
|---|---|
| `tasks.return_mode` | Parent mode requires a valid same-company parent. Use the same open-returning-child predicate in task summaries, `countOpenChildren`, scheduler admission and completion. Check existing indexes before adding one. Handle the current set-null parent FK by transferring or retiring obligations before removal. |
| `task_results` | Primary key (company_id, task_id, result_key). One binding per task and product. Partial unique producer per company and product. Store work_product_id, binding_kind, referenced_revision_id. Producer matches created_by_task_id and has no pinned reference. Reference requires an approved revision of that product. No editing, sending or closing rights follow from a reference. |
| `work_product_revision_sources` | Ordered edges (company_id, output_revision_id, ordinal, source_revision_id), unique source per output. Verify scope, readability and same-company provenance. Reject self-reference. Never duplicate source text. |
| Existing records | Work products own title, stage, approved revision, stop and send state. Keep documents, revisions, artifacts, assets, evidence, measurements, write-operation receipts and lookbacks. Existing review documents retain the accepted snapshot. No second completion flag, review table or delivery store. |

Update [schema.ts](../packages/db/src/schema.ts) and generate migrations after checking the journal, currently through `0229_optional_planning.sql`. Enforce scoped foreign keys where available, otherwise validate locked joins. Protect pinned revisions from removal. Delete dependent edges explicitly during organization teardown. Historical source links that cannot be established remain unknown.

### Save, review and release

**Before · 66ca376cf**

```mermaid
sequenceDiagram
  participant A as Agent adapter
  participant W as Work
  participant R as Result storage
  participant S as Stage moves
  participant I as Inbox
  A->>W: Save with operation ID and expected base
  W->>R: Resolve product by external reference
  A->>W: Request review
  W->>R: Read assignment inventory
  W-->>A: Snapshot of local products
  A->>W: Finish against accepted snapshot
  W->>R: Recheck local inventory under lock
  alt Changed or missing local item
    W-->>A: Conflict with no partial closure
  else Valid
    W->>S: Release produced items only
    S-->>W: Pinned releases
    W->>I: Notify for assignment
    I->>R: Query approved parent and child products
    R-->>I: Links may exceed reviewed inventory
  end
```

**After · proposed**

```mermaid
sequenceDiagram
  participant A as Agent adapter
  participant W as Work
  participant R as Result storage
  participant S as Stage moves
  participant I as Inbox
  A->>W: Save with operation ID and expected base
  W->>R: Bind once and store sources for saved revision
  A->>W: Request review
  W->>R: Resolve producers and included references
  W-->>A: Snapshot of keys, revisions and evidence
  A->>W: Finish against accepted snapshot
  W->>R: Recheck membership under lock
  alt Changed or missing item
    W-->>A: Conflict with no partial closure
  else Valid
    W->>S: Release produced items only
    S-->>W: Pinned releases
    W->>I: Deliver verified releases and references
  end
```

**Save.** Move target resolution from `agent-api.ts` L378–488, L833–862 and L1382–1414 behind one result writer. Retain the existing document writer, blob staging, trust checks, file hash and operation ledger. Additional items use a stable operation-based key. Declared results use their specified key. Retry selects the same binding. Explicit IDs must match. Never guess among multiple outputs. Recheck the producer and phase instead of trusting a caller's `reviewedAssignment` flag. Use the stage pointer for a primary stage product. Preserve conversation visibility and immediate internal completion.

**Collect.** Distinguish recipient results from supporting tasks when delegating. For a requested child result, bind an eligible release to the coordinating task under a stable key derived from child ID and result key. Exclude private, stopped, separately governed, sent and note-only work. An updated reference invalidates pending review. Preserve prior accepted snapshots. Select the new revision for the next generation. Inclusion and scheduling are independent. A record-only result may appear on the dashboard without waking the lead. A coordinator may not close while promised outputs are missing.

**Review.** Build one sorted inventory of producer and reference keys, product and revision IDs, source IDs, file hashes, direction and required operations. Require a read of each reviewed result. Reject missing keys, changes since review, unread references, missing files and paused assignments. Empty setup is legitimate with verified active owners and schedules and no promised output. Never accept an empty snapshot then attach five children. Retain reopen and direction invalidation in [assignment-replies.ts](../apps/server/src/repos/assignment-replies.ts). A reviewer can correct an authorized draft, never a referenced product.

**Release.** Keep `finishAssignment` as coordinator. Pass verified pairs to [stage-moves.ts](../apps/server/src/services/stage-moves.ts#L467). Factor first internal release and correction into explicit operations. Preserve graph transitions, media policy, external consent and `goOut`. For closed internal text, advance the pin only through an authorized correction with current base and applicable review. Keep the previous pin during edits. No second terminal transition, lookback, duplicate revision link or reopened work in progress. A corrected child after parent completion uses the original reference to locate the recipient. Apply the governing review before updating that reference and sending the changed pair. Do not reopen setup.

**Read.** Give `notifyDelivery` the verified visible pairs. Delete the `releasedResults` child join. Keep one-thread deduplication and the setup-only message. Use bindings for task links, dashboard, Completed Work, memory eligibility and lookback evidence. Read models apply visibility rules but cannot select a different accepted revision. Keep draft and approved pointers distinct.

### Delete identity encoded in external references

| Current sites under `apps/server/src` | Replacement |
|---|---|
| `repos/assignment-review.ts`, `services/assignment-delivery.ts` | Remove `PREFIX` and its re-export. Replace LIKE, startsWith, slicing and untracked filtering in `taskResults`, `deliveryInventory` and `resultOrigin` with binding queries. |
| `services/agent-api.ts`, `services/work-products.ts` | Remove prefix generators, producer and correction checks, special Inbox detection and move refusal. Use declared workflow policy and bindings. |
| `services/stage-moves.ts` | Remove prefix validation and `assignment-result:` sibling scan. Select bound siblings eligible for the same internal transition. Preserve unrelated and externally governed products. |
| `services/function-dashboard.ts`, `repos/work-product-reads.ts`, `services/delivery-receipt.ts` | Remove separate prefix filters and relationship guesses. Compare IDs, approved revisions, permissions and links across surfaces. |
| `services/lookback-evidence.ts`, `services/work-product-lookbacks.ts`, `routes/agent-similar-work.ts` | Resolve author, correction status and source evidence from bindings. Preserve task and team scope. |

Preserve `external_ref` for genuine external identifiers and historical values. A user-supplied string must never grant authority. The `delivery-v1` execution mode and versioned document keys have different meanings and remain in use.

## 6. Retirement plan and migration checks

### Dead code already present

I ran `pnpm exec tsc --noEmit --incremental false --noUnusedLocals --noUnusedParameters` in `apps/server` at the baseline. It reported 19 unused declarations, 11 under `src` and eight under `test`. This is an audit, not a passing build or proof that all exported symbols are live. No source deletions are part of this design change.

| Disposition | Exact baseline findings |
|---|---|
| Delete unused imports after checking for module side effects | `services/tasks.ts:9` inArray left by the delegation extraction, `services/audit.ts:1` inArray and sql, `services/team-setup.ts:3` pipelineTransitions, `services/trust.ts:2` tasks. |
| Delete unused private wrapper | [browsers.ts:2640](../apps/server/src/services/browsers.ts#L2640) personHandle. Preserve personBrowser, human access checks, live provider routing and session recovery. |
| Inspect before removing parameters | `environments/providers/kubernetes.ts:535` redact, `services/attention.ts:142` companyId, `services/held-acts.ts:645` companyId, `services/rule-release.ts:75` row, `services/skills.ts:253` companyId. Prove caller scoping and redaction first. If an unused parameter exposes a missing safeguard, add a failing test and enforce it. Otherwise remove it and update callers, or document a genuinely required public callback signature. |
| Clean tests without deleting behavior | `test/routes/activity-audit.test.ts:3` and `attention.test.ts:4` asAgent, `agent-work-products.test.ts:644` written, `tasks.test.ts:811,874` functionId/typeId, `tool-action-requests.test.ts:7,19` TOOLS_NOT_READABLE/company, `test/services/stage-moves.test.ts:652` workProductId. Preserve awaited mutations, replace ignored results with assertions where meaningful. |

For exports, trace static imports, barrel exports, runtime registration, generated clients, harness descriptions and string-based dispatch. Candidate internal-only exports include `listPendingForTask` in `repos/interactions.ts` and `validateOwner` in `services/documents.ts`. Both still have callers inside their files. Narrow their export only after checking package consumers. Deleting the functions would be a regression. Do not hide warnings with underscore renames, disable lint or retain a second implementation behind a permanent flag.

### Preflight and backfill

Read-only observation from the local verification database, 25 December 2026. All 24 products used `delivery-v1/`. All 24 had distinct company/producer/reference tuples, tenant and function matches and an approved revision. Eleven producers had a parent. This does not prove which children were intended for delivery or that the approved revision belongs to the correct document.

```sql
SELECT count(*) AS candidates,
       count(DISTINCT (w.company_id,w.created_by_task_id,w.external_ref)) AS unique_keys,
       count(*) FILTER (WHERE t.company_id=w.company_id
                         AND t.business_function_id=w.business_function_id) AS scoped,
       count(w.approved_revision_id) AS pinned,
       count(t.parent_task_id) AS child_producers
FROM flywheel.work_products w
LEFT JOIN flywheel.tasks t ON t.id=w.created_by_task_id
WHERE w.external_ref LIKE 'delivery-v1/%';
```

1. **Expand only.** Add the nullable routing column, bindings and provenance edges. Add no new writer yet. Build separate database fixtures for a stage primary plus siblings, Inbox first save, legacy pending approvals, human-owned tasks, a no-output routine, external identifiers resembling old prefixes, stopped work and failed media. Keep a copy of the old database for replay.
2. **Compute the migration report.** Classify every active delegated task and pending, deferred or scheduled wake. For an open real parent with an outstanding obligation bind the parent. For completed setup with active children require proof of a successor or record-only intent. If unknown, keep the cohort on the old reader and resolve manually. Preserve due times and refusal history. Do not infer record-only from a missing parent. For closed historical tasks retain recorded activity. Reopening previously ambiguous work requires an explicit destination.
3. **Resolve results.** Verify type, creation task, company, function, scope, key uniqueness, current and approved document ownership, media and history. Read the old key only inside migration. Map assignment results to producers, stage companions to their actual creating stage tasks, and conversation results to their authorized conversation. Never assume a prefix alone denotes internal work. Reconstruct references only from proven membership such as an existing receipt with verified IDs. Do not synthesize historic source edges from the latest spec. Quarantine ambiguous records in the report with reason and IDs. Rerunning must insert zero new bindings or edges and never overwrite a conflict.
4. **Compare without side effects.** On a restored database compute old and proposed return task, due time, decision slot, effect, inventory, pins, visible links and lookback eligibility per command. Allow differences only for listed defects with test cases. No shadow writes, emails, wakes, model calls, publish actions or holds.
5. **Cut over one owner at a time.** Pause admissions and drain or revoke affected executions, reconcile late changes under lock, switch one transactional writer and all relevant readers together. Avoid mixed worker versions. Finish pending legacy attempts by their original IDs. Do not broaden consent or infer it from history. Verify the old queue has no live payloads requiring retired readers. Remove the compatibility path and switch in the same release sequence, then enforce final constraints.
6. **Rollback.** Before new data is written the previous reader can resume. Afterwards stop admission and use a version capable of reading the new bindings. Revert only the affected behavior, preserving new records, cancellations, approved pins and answered attempts. Never start both schedulers, replay delivery or roll back over a completed external action. Restore a snapshot only in an isolated rehearsal. A code downgrade incapable of reading new writes is blocked.

### Commit and verification ledger

Each row is a reviewable change or pair of expand/contract commits. Each behavior change starts with a failing regression on the named baseline. Attach a before/after trace and a deletion diff. A preparatory change cannot be marked finished until its listed removal lands.

| Order | Change and deletion | Required evidence |
|---|---|---|
| 0 | Remove verified dead imports and wrapper. Clean test locals. Separate any missing safeguards from mechanical cleanup. | Repeat unused scan, compare findings by symbol, ordinary typecheck, browser and permission tests. |
| 1 | Inventory mutations and move enforcement to origin-owned transactions. Delete redundant liveness checks. | Two-connection races, lease expiry and rollback. Every mutating endpoint has a named classification and test. |
| 2 | Add return mode. Migrate creation, transfer, cancellation and admission. Remove inferred successors and filer returns. | Check `repos/tasks.countOpenChildren` L428 and its consumers in `runtime/scheduler.ts`, `services/delegation.ts`, `services/work-capacity.ts` and `services/agent-api.ts`. A record-only child never blocks admission. Preserve total counts in UI where needed. |
| 3 | Move both existing decision callers to server-derived policy. Delete ordinary pending/effect selection from adapters. | Zero, one and separate-effect cases, legacy replies, permission matrix and concurrent submissions. |
| 4 | Add result bindings and revision sources. Backfill, rehearse rollback and unify writer selection. | Same keys after retry, no duplicate products, scopes validated, idempotent migration, current draft distinct from approved pin. |
| 5 | Use one snapshot for review, release, receipt, reads and learning. Delete prefix dispatch, sibling scans and duplicate pin updates. | Failed second item rolls back first. Stable media and external gates. Correct one child without duplicate notifications or lookbacks. |
| 6 | Delete temporary comparators, fallback readers, obsolete tests, redundant exports, stale skill examples and unused dependencies. Update generated artifacts via their normal generators. | No unclassified active record, caller, flag or pending wake. No change to old migration files or unrelated public APIs. Rehearse upgrade from baseline and clean install. |
| 7 | Run the integrated branch through fresh teams and inspect the actual work and user experience. | Both scenarios pass on the **same revision**. Any further behavior change restarts both final trials. |

### Mechanical checks and behavioral release gate

From the repo root. Run database tests sequentially against an isolated test cluster. The unused scan is expected to fail before cleanup. Search matches require classification, not indiscriminate deletion.

```sh
git diff --check 66ca376cf..HEAD
git diff --stat 66ca376cf..HEAD -- apps/server/src packages/db apps/server/test
rg -n 'hasOpenSuccessor|filedTasks?|wakeFiler|delivery-v1/|assignment-result:|inbox-result:' apps/server/src
rg -n 'findOpenOwnApprove|claimApprovalDecision|authoredApprovals|requestFromAgent|wouldSendOut' apps/server/src
rg -n 'requireActiveRun|revokeTaskRuns|fenceAgentWrites' apps/server/src
(cd apps/server && pnpm exec tsc --noEmit --incremental false --noUnusedLocals --noUnusedParameters)
(cd apps/server && pnpm typecheck && pnpm exec vitest run --maxWorkers=2)
(cd packages/db && pnpm typecheck && pnpm test)
(cd packages/agent-mcp && pnpm exec vitest run)
(cd packages/skills-catalog && pnpm exec vitest run)
(cd apps/web && pnpm exec tsc --noEmit && pnpm exec jest --runInBand test/components/teams/assignment-delivery.test.tsx test/components/teams/work-board-page.test.tsx)
```

Run the original unchanged marketing brief twice on fresh teams, followed by the unchanged competitive brief twice. Save input hashes, commit, harness version and organization IDs. No operator coaching or manual wake counts as success. Use internal work and public sources only. At creation, delegation, first draft, review, release, correction and lookback capture the user-facing Home, Work in Progress, Inbox and Completed Work, plus task, run, wake, decision, producer, revision and receipt IDs. Replay every rejected write against its cause. Count model runs and research separately from orchestration.

- **Marketing** requires no unexplained approval, taskless return or lost assignment. For each visible specialist result trace the producer, reviewed membership, approved pin and link. Schedule and measure definitions must be real. A missing connection is unknown, never zero. Inspect the plan and report separately whether it explains how the outcome will be achieved. Completion of this refactor alone cannot establish that.
- **Competitive work** requires four independent, readable results from the unchanged four-item request, no hardcoded count in production, no merging of independently usable items and a reviewed correction that changes only affected links. Inspect source accuracy and usefulness separately from lifecycle correctness.
- **Generalization** requires an unrelated inventory reconciliation team, a recurring check with no event, one with a handoff and late evidence, an Inbox-only result and a staged media workflow with a denied release. Preserve historical answers, timers, privacy and access recovery. Never run a live external dispatch in these tests.

**Reject the cutover** for any duplicate decision or effect, stale write, lost required handoff, duplicate wake for one responsibility, unreviewed receipt, missing visible result, changed consent scope, unexplained old reader or unscheduled rollback dependency. A lower run count or a file extraction is insufficient. The final review must identify the sole owner and the deleted alternative for every decision above.
