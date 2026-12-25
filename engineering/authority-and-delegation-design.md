# Who owns the next decision?

**Architecture proposal · Flywheel · December 25, 2026**

Current behavior is pinned to `e8734b50c` on `experiment/single-owner-assignments`. All proposed names, constraints and traces are design targets. No runtime changes are included.

## The decision

Keep the existing server and PostgreSQL database. Divide responsibility by who can change each business fact. **Delegation decides who owes the next move. Authority decides whether a particular execution can still act. Decisions owns consent. Work owns the result.** Scheduling runs eligible work. Inbox and Home present the records these owners produce.

The unit of coordination is a responsibility that survives individual runs and the completion of setup. An agent can work on independent responsibilities concurrently. Two runs cannot exercise the same responsibility concurrently. A team can learn from an outcome long after the producing task closes.

This changes the order of the [work-product lifecycle proposal](work-product-lifecycle-design.md). Establish execution and delegation boundaries first. Keep its revision provenance, result bindings and visibility contract. Remove the assumption that each delivery adapter gets to decide when a person must intervene.

## Before and after for the person using Flywheel

| Moment | Observed in Vectorize Check | Intended experience |
| --- | --- | --- |
| Setup ends | Inbox says setup is complete. Home lists current tasks, then an empty Result section. | Keep the orientation message. Show active work and the first saved draft as soon as it exists. End setup independently of the continuing objective. |
| A specialist finishes | The guide exists on MARKET-5. The editor verifies a version on MARKET-8. Neither creates a result. | One guide on Home. The reader opens the saved revision and can inspect its author, changes and review. Evidence stays with the work. |
| A draft is ready | Two required actions for the same website copy. One would complete a previously completed task. | With no gate, deliver a linked result and allow feedback in the existing conversation. With a required sign-off, show one decision naming exactly what acceptance permits. |
| A campaign needs staffing | An approval asks about using engineering time. Its stored effect is task completion. | The draft is already available. Only a permitted next step requiring staffing can ask for that commitment. An internal-only mandate cannot be expanded by approving the copy. |
| The team stops | Home counts five waiting items, Inbox counts six actions, Completed Work is empty. | Home links to the same actionable decisions Inbox lists. Completed Work contains usable internal outputs. Unknown signup counts remain unknown. |

## Today · the actual call paths

The trial ran from 22:10:57 to 22:57:59 MST on December 24. The company was `01a2ab9b-fdb8-75b6-89c0-1ece10d519ad`. The user authorized internal work and public research only. The following diagram shows paths exercised or available in the current implementation. Diamonds represent branches, not additional workers.

```mermaid
flowchart TB
  T["Task becomes done or canceled"] --> C["tasks.onClosed"]
  C --> P{"Open parent with<br/>no open children?"}
  C --> B["Check blocked dependents"]
  C --> F{"Notify the filer?"}
  P -->|Yes| W["Task wake"]
  B -->|Ready| W
  F -->|Yes| N["Company wake · no task ID"]
  W --> G["Task deferral and coalescing"]
  G --> A["Runtime admission"]
  N --> A
  A --> R["Agent run"]
  R --> U["Document tools"]
  R --> X["request_approval"]
  R --> Y["request_review"]
  U --> D["Task document revisions"]
  X --> M["Authored decision slot"]
  Y --> E["Review effect and task patch"]
  M --> I["Inbox requests"]
  E --> I
  E --> Z["Pending review · in_review"]
  Z -->|Previously closed| K["Reopened wake"]
  classDef danger fill:#ffe8db,stroke:#b34d23,color:#752d12
  class N,M,E danger
```

### 1. One completion can have several audiences

[Task closure](../apps/server/src/services/tasks.ts#L312) runs on the task transaction. These branches have different purposes.

| Branch | Current condition and consequence |
| --- | --- |
| Parent | If the parent exists, remains open, has an agent assignee and has zero open children, enqueue on **that parent task**. The reason is `children_completed` or `cancelled`. |
| Dependency | Inspect separately related blocked tasks and remaining open blockers. Clearing the last blocker can resume a different assignee. If a blocker remains, update the waiting reason. Otherwise release the dependency hold and, only if governance allows, unblock and enqueue. The trial had ten `dependency_cleared` runs. This is a real dependency edge. |
| Product | [afterWorkProductTaskDone](../apps/server/src/services/tasks.ts#L550) can advance the workflow, hand responsibility to a stage task or ask a stage owner to select a path. A product choice can itself use a taskless wake. |
| Filer | When work was not handed on, [wakeFiler](../apps/server/src/services/tasks.ts#L507) considers the agent that created the task. It skips non-agent cases, self-assignment, an open parent assigned to the filer, and a qualifying open task already handed back by a run of the closed task. Otherwise it queues the creator with `taskId: null` and a `filedTask` payload. |

The comment above `wakeFiler` records the original failure. A producer filed work, finished its own task and never learned the result. Deleting the fallback alone would reintroduce that failure. Here MARKET-1 closed after setup. It had 19 direct children in the final tree, nine created after closure. It could no longer serve as an open coordination point.

[Wake enqueue](../apps/server/src/services/wakes.ts#L112) checks for running work and merges due pending wakes inside the immediate, task-bound branch. Scheduled wakes retain their time. [Admission](../apps/server/src/runtime/admission.ts#L110) checks an existing run for a task and also enforces agent capacity. Capacity limits how many runs can start. It does not tell the scheduler which two runs own the same decision.

The database confirms **all 18 company-scoped child-completion runs** joined to `agent_wakeup_requests.payload` containing `filedTask`. Eleven overlapped another run of the lead. The other 11 child-completion runs had task scope and went to the claims editor. The remaining triggers were 22 assignments, ten dependencies, four reopenings, three comments, one cancellation and one schedule. These counts describe triggers. They do not establish that all 29 completion runs were unnecessary.

### 2. The two approval paths share a service but disagree on identity

Both MCP tools reach [requestFromAgent](../apps/server/src/services/interactions.ts#L1317). The split occurs **inside** that service as well as in the adapters.

| | Authored permission request | Workflow review |
| --- | --- | --- |
| Entry | `request_approval` with a document subject and no effect | [requestReview](../apps/server/src/services/agent-api.ts#L1474) derives a prior review effect, a held or prospective send-out, or ordinary task completion |
| Actor | For a qualifying supervisor, the service records the initiator and substitutes the assignee as decision owner. | The adapter selects the bound owner or caller and validates the scope. |
| Material | Pin the current attached subject. Canonical product deliverables must use product review. | Resolve the product revision or, for an ordinary task, select a current attached document. Multiple attachments require selection. |
| Reuse | [authoredApproval](../apps/server/src/services/interactions.ts#L1058) locks the company and uses a slot built from task, team, recipient, checkpoint, optional artifact and independent purpose. | [findPending](../apps/server/src/services/interactions.ts#L1355) considers a review thread or product gate, then the [open approval lookup](../apps/server/src/repos/interactions.ts#L501) scoped to task, requesting agent, effect and optional gate. |
| Task state | The observed permission request left MARKET-13 done. | A pending review patches the task to `in_review` and appends a silent comment in the same transaction. |

[Task patch](../apps/server/src/services/tasks.ts#L1505) can enqueue a `reopened` wake on the closed-to-open transition. This is why a review that merely waits for a human can generate another assignee run. The trial recorded four reopened runs. An example is MARKET-11, where the assignee reported that it made no changes while waiting for the decision.

Three other mechanisms are easy to confuse with these requests. The internal `request_delivery_review` and `record_delivery_review` sequence accepts the assignment inventory without a user decision. A configured stage or send-out rule can hold an attempted transition until the required evidence and consent exist. A commissioning approval binds an accepted interaction to a product through `work_product_commissions`. Neither an informational question nor a browser access handoff constitutes approval. The six observed requests were all `task_interactions.kind = approve`, not six distinct approval systems.

The existing company lock, thread receipts and retry checks protect specific operations. Neither path enforces one outstanding decision for this subject across both identities. Adding a lock without changing that identity would still admit the following **sequential** requests.

```mermaid
sequenceDiagram
  participant A as Lead run A
  participant T as MARKET-13
  participant B as Lead run B
  participant I as Inbox
  A->>I: 22:36:05 · Approve wording v15
  B->>T: 22:36:38 · get_task
  T-->>B: done
  B->>T: 22:36:53 · get_task and list in_review
  T-->>B: done · absent from review list
  B->>I: 22:37:06 · Review wording v15
  I->>T: Set in_review
  Note over A,I: Two pending requests for one revision
```

The two source runs were `01a2abb1-6d13-76eb-8945-bc4b84d2130d` and `01a2abb2-6fb2-75e3-aea1-5d27f78658dd`. Both were lead runs. The first interaction's recorded requester was the specialist. Its scope was `exact_material`. The second effect was `complete_task`. Both pinned revision `01a2abae-971b-75c5-80c4-859a66b344ea`. Run B's events 105 and 107 show the task status and review list it consulted. Neither response surfaced the first request by title. This identifies a missing shared decision lookup. It does not imply that no other API could have found the request.

The [asking skill](../packages/skills-catalog/skills/asking-the-person-to-answer-or-approve/SKILL.md#L93) offers approval for prepared work. The [tool catalog](../packages/agent-mcp/src/catalog.ts) also exposes review. All five runs that generated the six requests read the former instruction. That shows exposure, not proof of the model's motivation. A correct server must tolerate either choice.

### 3. Cancellation changes the task while a writer can remain live

The [task patch path](../apps/server/src/services/tasks.ts#L1515) records cancellation and conditionally calls `onTaskCancelled` after the patch write returns. When the caller supplies a transaction, that return alone does not guarantee the outer commit. At this revision the server source declares and calls that optional hook but supplies no implementation under `apps/server/src`. Both affected runs ended as completed with null `cancel_requested_at`.

[trustOfWrite](../apps/server/src/services/agent-api.ts#L563) checks the destination boundary and source trust. [upsertDocument and editDocument](../apps/server/src/services/agent-api.ts#L1387) delegate to document revision or edit operations. A run on one task can write a document owned by another. Checking the destination alone misses cancellation of the **originating** task. Distributed [worker leases](../apps/server/src/runtime/run-leases.ts) govern worker ownership. An unexpired worker lease does not establish that the business assignment is still valid.

| Origin | Cancellation | Persisted write | Consequence |
| --- | --- | --- | --- |
| MARKET-30 | 22:50:40.479 | 22:53:14.321 via upsert | Campaign v18 superseded MARKET-29's v17. The lead commissioned repair on MARKET-32. |
| MARKET-33 | 22:55:32.023 | 22:55:46.388 via edit | Test plan v7 was saved 14.4 seconds after cancellation. |

These are committed revisions joined through `document_revisions.run_id` to the canceled task. They demonstrate failure of end-to-end enforcement even if the tool process was already running when cancellation arrived.

### 4. The work exists, but its delivery path was never entered

MARKET-1's accepted setup review had an empty result inventory. Later runs saved 25 task documents outside MARKET-1. There were **zero** calls to save, create, write or hand over a product in this trial. The editor was a specialist hired by the lead. Its 19 runs were distinct from the initial assignment's built-in review. The team chose that editorial process.

Task documents do not populate the [function dashboard inventory](../apps/server/src/services/function-dashboard.ts). The database held zero products, zero lookbacks, one measure and zero facts. No account connection was authorized, so missing signup data was appropriate. The earlier Vectorize Ops run actually attempted a cross-task save and was rejected. [That trace](work-product-lifecycle-design.md#what-failed-in-vectorize) describes a separate failure.


## After · four bounded contexts in one server

Keep domain rules with the records they govern. Each module exposes commands that accept an existing transaction, typed identifiers and an authenticated principal. Only the owning module writes its records. A thin application handler composes those commands. No module can trigger an agent by importing another module's repository.

```mermaid
flowchart TB
  IN["Agent tools · UI · routines"] --> H["Application command"]
  H --> A["Authority<br/>Can this actor still act?"]
  A -->|Authorized transaction| D["Delegation<br/>Who owes the next move?"]
  A -->|Authorized transaction| C["Decisions<br/>What permission is required?"]
  A -->|Authorized transaction| W["Work<br/>Which revision is deliverable?"]
  D --> S["Scheduler · existing wake queue"]
  S --> R["Run with a scoped claim"]
  R --> IN
  C --> I["Inbox · outstanding decisions and replies"]
  W --> V["Home · Completed Work · outcomes"]
  D -.-> V
  C -.-> V
  W -.-> I
  classDef domain fill:#dcf3ed,stroke:#19755f,color:#113f35
  class A,D,C,W domain
```

Solid lines show commands or primary projections. Dotted lines show additional read inputs. The application handler invokes Authority once and then whichever domain commands the operation requires. Authority has no dependency on the other modules' repositories. It consumes locked facts supplied by their public interfaces.

| Owner | Owns and enforces | Must never decide |
| --- | --- | --- |
| **Authority** | Agent identity, active run claim, current assignment, capability and resource grants. Validates a proposed action at commit. | Whether the work is good, which agent to hire, or whether a draft should be published. |
| **Delegation** | Task state, responsibility, blocking relations, handback conditions, reassignment and pending coordination. | Consent, document contents or how an Inbox message is rendered. |
| **Decisions** | Which user commitment is pending, its exact scope, pinned evidence, replacement, answer and single application of that answer. | Manually setting task status or releasing a document. Calls the owning command through the handler. |
| **Work** | Producer, editable draft, expected base, result revisions, evidence, review requirements and permitted transitions. | Scheduling a lead directly or manufacturing user approval from a task status. |

Execution policy still selects the agent's role and session as described in [agent identity](agent-identity-execution-policy-design.md). Runtime executes admitted work. Inbox owns conversation delivery, read state and replies. Measurements and lookbacks keep their existing stores. These are collaborators with narrow contracts. None becomes a second owner of the four facts above.

### Authority · make stale execution harmless

Add a monotonic `authority_epoch` to tasks and a captured epoch to task runs. Increment it on cancellation, reassignment, revocation, terminal closure and reopening. A task returning to the same assignee must still invalidate earlier executions. A run closes its own task as its last business mutation. Subsequent run accounting remains legal. Submit a final revision and completion as one command when both are required.

For non-task coordination, bind the run to the responsibility row and its claim generation described below. The authenticated run ID determines the origin. Never infer it from the task ID supplied as a tool argument. A run may write another task's document only if its origin remains active **and** it has a current destination grant. Read access alone is insufficient. An explicit correction assignment can authorize editing a closed task's draft. Released revisions stay immutable.

```mermaid
sequenceDiagram
  participant U as User or supervisor
  participant D as Delegation
  participant A as Authority
  participant W as Work
  U->>D: Cancel duplicate assignment
  D->>D: Lock origin and increment epoch
  D->>A: Revoke claim and request run stop
  D-->>U: Commit cancellation
  W->>A: Old run requests edit on another task
  A->>D: Lock origin and compare captured epoch
  D-->>A: Origin canceled and epoch changed
  A-->>W: Reject stale execution
  Note over D,W: No revision, completion wake or user request
```

**Transaction contract.** All agent mutations enter the same application boundary, including comments, task creation, document create/edit/upsert, approvals, tool actions and scheduled changes. Lock coordination rows, then affected tasks in ID order, then run and worker claim, decision, product and document rows in stable order. Read and validate the current state under these locks. A worker lease must match its generation and be live when distributed execution is in use. Local execution uses the same business checks without requiring a distributed lease. Compare the expected document base even for a valid writer. Existing operation receipts can return the original result of an authorized retry without replaying effects.

If the write commits first, it remains in history. If cancellation commits first, the write returns a non-retryable stale-run error. Signal process termination after commit to save compute. A stale worker can still report usage and exit. It cannot create a follow-up or mark a newer assignment done. Human decisions and trusted system transitions use authenticated principals and explicit purposes, never a synthetic agent run.

External calls require a separate boundary. Revalidate the exact approved action at dispatch, use the provider's idempotency key where supported and record an uncertain result for reconciliation after a timeout. Cancellation cannot retract an already accepted external call. Never retry an ambiguous irreversible action automatically.

### Delegation · give completion a destination

Use the existing task as the responsibility for ordinary assignments. When an objective outlives setup, use the existing business function and a named responsibility within it. The default coordination owner is the current lead. Scope by company, function and stable responsibility ID. Do not key by agent name, task title or model-generated prose.

A child carries one return destination selected when delegating. Keep `parent_task_id` for lineage. Keep `task_relations` for prerequisites. Neither field by itself means “wake the person who filed this.” Preserve three handback choices.

| Return condition | What happens on completion |
| --- | --- |
| Record only | Persist result and activity. No model run. Useful for independent recurring outputs. |
| Resume waiting task | Resume the parent when its required group is terminal. Include results, cancellations and failures separately. A required failure prevents successful completion. |
| Notify standing owner | Add a signal to the durable responsibility. Deliver once when its declared group is ready, or immediately on a material blocker, changed direction or required handoff. |

Default dependent work to resume its waiting task. Default independent work with a promised handoff to the standing owner. Otherwise record only. Derive these defaults from recorded obligations. The owner can declare an earlier checkpoint when delegating. If a waiting parent closes first, transfer outstanding handbacks to the standing owner in that transaction, or reject closure when no owner exists. Never silently discard a result. A canceled duplicate has no return obligation once the surviving assignment is linked.

**One consumer per responsibility.** Reuse `agent_wakeup_requests` as the durable signal log. A signal has a stable source transition ID and destination. Duplicate delivery cannot create a second signal. Admission locks the destination and claims all currently eligible signals as a batch, preserving each source ID. Signals arriving during a run remain pending. At completion, acknowledge only the claimed batch and schedule one continuation if actionable signals remain. Preserve future schedules, genuine dependency releases and urgent user direction. No waiting period or polling model call is required.

A crashed worker loses its claim through the existing recovery mechanism. A successor advances the generation, reclaims unacknowledged signals and reads committed child assignments before acting. Enforce one active follow-up per origin obligation and requested transition with a database uniqueness constraint. Different agents responding to the same correction must reference the same work revision and review finding. Free-form unrelated tasks remain possible. A uniqueness constraint cannot infer that two unrelated prose descriptions mean the same thing.

```mermaid
flowchart LR
  subgraph Before
    direction TB
    B1["A finishes"] --> R1["Lead run 1"]
    B2["B finishes"] --> R2["Lead run 2"]
    B3["C finishes"] --> R3["Lead run 3"]
    R1 --> Q1["Approval"]
    R2 --> Q2["Review of same draft"]
    R3 --> Q3["Another follow-up"]
  end
  subgraph After
    direction TB
    A1["A finishes"] --> G["Declared group"]
    A2["B finishes"] --> G
    A3["C finishes"] --> G
    G --> R["One owner reads all results"]
    R --> Q["Deliver or request required consent"]
  end
  Before ~~~ After
```

The proposed path assumes one group and no intervening blocker. Independent tasks retain parallelism. Do not globally set agent concurrency to one. That would serialize unrelated work and leave the duplicate decision paths intact.

### Decisions · one question before any request

**What is the team unable to do within its current authority?** If it can finish the requested internal work, finish it. A user may still give feedback. If a rule forbids an action outright, reject the action. An approval cannot override that prohibition. Only an allowed but gated transition creates a consent request.

Expose one agent-facing command for requesting a decision. It names the intended next action, subject, relevant revision, rationale and consequence. The server derives the gate and permitted effect from existing policy. Agents cannot choose a database effect or turn a normal completion into a review by selecting another tool.

| Situation | Server response |
| --- | --- |
| Draft ready, no mandatory gate | Return the result link and normal completion path. No required action. |
| A missing fact only the user knows | Keep a replyable question in Inbox. The answer supplies information and grants no authority. |
| A login or resource is required | Keep the existing access flow in Inbox with its verification and resume behavior. |
| Human acceptance required for a revision | Pin the revision and explain exactly what acceptance changes. |
| Release or spend requires consent | Pin destination, payload, amount or limit and governing policy. Permission to accept copy never authorizes sending it. |
| Independent internal quality check | Assign review inside Work. No user interaction unless a separate human gate applies. |

A decision's stable identity is company, recipient, controlled resource, governing gate and commitment scope. Resolve a task document and its promoted result to the same canonical resource through stored provenance where the gate covers the same material. Do not deduplicate distinct commitments merely because they share a file. Keep the requested revision and payload digest on the attempt. Exclude model wording, submitting agent, tool name, run ID and incidental task effect from identity.

Lock the decision slot and enforce one open attempt per slot. Same material returns the existing thread. Changed material requires an explicit replacement against the observed attempt ID. Keep prior text and status visible. An answer compares the pinned attempt and current policy, records the receipt and applies the authorized domain transition once in the same transaction. If stale, show what changed. Closing a related task must not silently erase an unanswered question or revive completed work. Explicit withdrawal records a reason. Preserve the existing late-reply behavior.

### Work · let the recipient find what was produced

Use the [result contract](work-product-lifecycle-design.md#store-identity-once) for stable keys, source revisions and producer bindings. Save an independently useful item once. A correction updates that draft using an expected base. An editor records findings on the exact revision. Assign another task only if ownership actually changes or independent execution is required. Recheck affected claims when a revised section invalidates prior evidence. Preserve a full review whenever policy requires one.

On completion, Work enforces the applicable gate, pins the revision and records one transition. The handler atomically closes the assignment and records its handback. Inbox can send one linked delivery message at the promised boundary. Home and Completed Work read the same product. A later measurement can supply evidence to the existing lookback. Internal completion neither publishes externally nor creates an invented KPI reading.


## Implementation boundaries and retirement

### Storage delta

All names below are proposed changes to the [existing schema](../packages/db/src/schema.ts). Keep one transactional database. Use tenant-scoped keys throughout.

| Existing home | Minimal change | Invariant |
| --- | --- | --- |
| `tasks`, `runs`, `run_worker_leases` | Task epoch, captured run epoch, optional standing responsibility and generation on a run. Keep worker leases separate. | A stale origin cannot mutate business state, even on a fresh destination. |
| New `delegation_responsibilities` | One row per standing responsibility with company, function, current owner, generation and active run. Ordinary task work needs no additional row. | One active coordination claim per responsibility. Owner change revokes the old generation. |
| `tasks`, `task_relations` | Return mode and destination, optional group and obligation key. Use existing prerequisites. Seal group membership when delegation is committed. | One return destination per obligation. A unique active follow-up per obligation and transition. |
| `agent_wakeup_requests` | Destination reference and indexed due signals. Use existing idempotency key, payload, status and run ID to preserve the claim batch. | A retry of the same transition cannot multiply work. |
| `task_interactions`, `request_threads`, `request_thread_attempts` | Add a server-derived decision key to approval interactions. Partial unique index for live keyed approvals, including changes requested. Keep thread and attempt receipts. | One outstanding decision per commitment. A revision change cannot inherit consent. |
| `work_products`, `documents`, `document_revisions` | Existing lifecycle proposal adds producer links and revision sources. Reuse the current revision pointer for compare-and-set. | One result with auditable lineage. No second delivery status on tasks. |

Avoid a generic event bus, grants database, second scheduler or replacement Inbox. Start with module interfaces in `apps/server/src`. Restrict repository imports to each owner with automated import-boundary tests. Keep cross-domain reads in projections. Keep policy code out of HTTP routes, prompts and projections.

### Ship in independently reversible slices

| Order | Replace and prove | Remove once switched |
| --- | --- | --- |
| 1 · Authority | Inventory every mutating MCP and service entry. Add failing transaction races for upsert and edit. Introduce origin checks, cancellation and expected-base enforcement. Cover other writes before claiming enforcement. | Direct agent repository writes, duplicate per-adapter liveness tests and the unwired cancellation callback once stop dispatch is owned. Keep target permissions and worker recovery. |
| 2 · Delegation | Shadow-compute destinations on real completion traces without sending wakes. Reconcile pending and timed requests. Transfer outstanding obligations before retiring old ownership. | `wakeFiler` fallback, handed-back inference and independent completion enqueues for migrated obligations. Preserve real dependencies, timers, browser access and stage choices through explicit destinations. |
| 3 · Decisions | Map both legacy tools into the same policy resolver. Compare existing and proposed decisions without sending messages. Cut over both entry points together. | Separate discretionary and review pending lookups for migrated decisions, agent-selected completion effects, overlapping tool guidance and duplicated pending checks. Keep genuine release and access controls. |
| 4 · Work | Route saved results through the shared writer and lifecycle. Compare task history, dashboard, completed inventory and lookbacks. | Prefix dispatch, duplicated terminal paths and sibling discovery described in the lifecycle design. Keep attachment and note tools for their original purposes. |
| 5 · Cleanup | Require no legacy writers and no unresolved migration exceptions. Remove compatibility readers and feature switches in a dedicated change. | Old tool registrations, dead branches, temporary shadow metrics and dual-policy tests. |

**Cutover rules.** Drain pre-epoch runs or explicitly revoke and reissue them. Never infer a valid epoch for an already-running process. Backfill only unambiguous active obligations. Keep old approvals readable and answerable by their original attempt IDs. If multiple pending requests share a candidate key, preserve them, block new duplicates and require explicit reconciliation before enabling uniqueness for that group. A replacement must not broaden the original consent.

One writer per command throughout rollout. Shadow calculations have no side effects. On rollback, stop new admissions for the affected cohort, drain or revoke outstanding claims, and retain readers for new records. Never turn off cancellation checks, replay a consent receipt or run both schedulers over the same obligations. No historical task note becomes a published result by migration.

### Why this shape

| Option | Benefit | Cost and decision |
| --- | --- | --- |
| Patch the current handlers | Small first diff | Leaves approval identity, cancellation and handback rules duplicated. Every new tool must rediscover the same exceptions. Reject as the target. |
| Split into network services | Independent deployment | Atomic cancellation, consent and document saves become distributed coordination problems. No demonstrated need for that cost. Defer. |
| Bounded modules in one process | One owner per fact, transactional enforcement, incremental removal | Requires disciplined imports and explicit lock ordering. Recommended. |

## Verification contract

Run the before case at the pinned revision. At each slice, repeat it against the candidate and rerun all previous cases. Use real Postgres transactions and production-default execution policy. An agent's final narrative cannot establish a pass.

| Replay | Acceptance condition |
| --- | --- |
| MARKET-30 and MARKET-33 | Pause a writer before commit. Race cancellation in both orders. Repeat with reassignment, reopening, worker replacement, upsert and edit on a different task's document. No post-revocation revision or follow-up survives. |
| Lost producer handoff | Close setup with delegated work still open. Complete the last child after restart. The current owner receives the complete inventory exactly once. A canceled child is accounted for explicitly. |
| Three simultaneous completions | Race two schedulers, add a fourth signal during the run, crash before acknowledgment and retry. One active owner, no lost signals, no duplicate follow-up. Unrelated work runs concurrently. |
| MARKET-13 | Submit both legacy commands sequentially and concurrently from different actors. Ungated draft yields zero decisions. Mandatory acceptance yields one. A separately authorized release has a separate scope. Stale approval cannot affect a replacement. |
| MARKET-11 | Finish internal campaign materials under the original restrictions. No booking, spending or outreach. A hypothetical future commitment cannot block internal delivery. |
| Inbox continuity | Replay a late answer after task completion, an explicit withdrawal, a change request, an access handoff and a refused release. Compare the action IDs shown by Home and Inbox. |
| Long-running operation | Exercise a blank team and a recurring operational check, including a no-incident cycle, a real handoff and an observation arriving after completion. Verify result lineage, lookback eligibility and preserved media behavior. |

Run the [unchanged marketing brief](work-product-lifecycle-design.md#verification-and-release-criteria) twice on new teams, sequentially. Record trigger counts, overlapping ownership, duplicate decisions, writes after revocation, promises versus visible results, time to first useful result and unanswered interruptions. Inspect the actual documents and capture Inbox, Home and Completed Work. Require zero duplicate decisions, zero stale writes, no lost required handoff, no unauthorized external action and every promised usable result discoverable. Report run counts alongside delivered scope. A lower count alone is not success.

### Reproduce the key observations

Read-only queries for the original trial. Run inside a read-only transaction with the search path set to `flywheel`. Substitute the company ID above for the psql variable `c`. Timestamps below are stored instants. Display them in America/Denver for comparison.

```sql
-- Which taskless completions were filer notifications?
SELECT r.scope, w.payload ? 'filedTask' AS filed, count(*)
FROM runs r JOIN agent_wakeup_requests w ON w.id = r.wake_id
WHERE r.company_id = :'c' AND r.invocation_source = 'children_completed'
GROUP BY 1, 2;

-- Look through the recorded requester to the actual run.
SELECT t.identifier, i.created_at, i.requested_by_agent_id, r.agent_id,
       i.payload #>> '{reviewedDocument,revisionId}' AS revision,
       i.payload ->> 'decisionScope' AS scope,
       i.payload #>> '{effect,kind}' AS effect, i.source_run_id
FROM task_interactions i JOIN tasks t ON t.id = i.task_id
JOIN runs r ON r.id = i.source_run_id
WHERE i.company_id = :'c' AND i.kind = 'approve'
ORDER BY i.created_at;

-- Only count writes by runs already active at the cancellation.
SELECT t.identifier, a.created_at AS revoked, dr.created_at AS written,
       dr.document_id, dr.revision_number, r.cancel_requested_at
FROM task_activity a JOIN tasks t ON t.id = a.task_id
JOIN runs r ON r.task_id = t.id AND r.started_at <= a.created_at
JOIN document_revisions dr ON dr.run_id = r.id AND dr.created_at > a.created_at
WHERE t.company_id = :'c' AND a.kind = 'status_changed'
  AND a.data ->> 'after' = 'cancelled'
ORDER BY dr.created_at;
```

**Reference boundary.** Paperclip's deployed commit `bba6a45f0d` checks the parent and all children in `server/src/services/issues.ts`, function `getWakeableParentAfterChildCompletion`. It excludes ordinary completed parents and makes an onboarding exception. Flywheel already has an all-children check. The material difference in this trace is the additional filer path after setup closes. The two teams had different briefs and cancellation histories. This design makes no claim about a controlled performance ratio.
