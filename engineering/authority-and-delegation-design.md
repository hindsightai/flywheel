# Who owns the next decision?

> [Remaining implementation and deletion plan](authority-delegation-cutover.md) · Baseline `66ca376cf`. The analysis below describes an earlier revision.

**Architecture proposal · Flywheel · December 25, 2026**

Current behavior is pinned to `e8734b50c` on `experiment/single-owner-assignments`. All proposed names, constraints and traces are design targets. No runtime changes are included.

## What the code actually did

Two different completions woke the same lead. The run for MARKET-14 asked for approval on MARKET-13. The run for MARKET-10 also picked up MARKET-13, this time through review. Both inserted a pending interaction. Only one claimed the existing database slot. Separately, two canceled tasks wrote to MARKET-11 through a shared document writer while their runs were still running.

Start with [the scheduler](#1-one-completion-can-have-several-audiences), [the two approval inserts](#2-the-two-approval-paths-share-a-service-but-disagree-on-identity) or [the post-cancellation writes](#3-cancellation-changes-the-task-while-a-writer-can-remain-live). The implementation sections below distinguish persisted facts from reconstructed code paths. The diagrams use source file names relative to `apps/server/src`. Line references are for `e8734b50c`. The database records prove which runs, revisions and interactions existed. They are not an instrumented trace of every intermediate call.

**Recommendation.** Start by reusing the existing task admission, approval claim and revision transaction. Keep four logical owners inside this server. Defer new stores until a replay demonstrates an invariant the existing ones cannot enforce. This changes the sequence in the [work-product lifecycle proposal](work-product-lifecycle-design.md).

## Before and after for the person using Flywheel

| Moment | Observed in Vectorize Check | Intended experience |
| --- | --- | --- |
| Setup ends | Inbox says setup is complete. Home lists current tasks, then an empty Result section. | Keep the orientation message. Show active work and the first saved draft as soon as it exists. End setup independently of the continuing objective. |
| A specialist finishes | The guide exists on MARKET-5. The editor verifies a version on MARKET-8. Neither creates a result. | One guide on Home. The reader opens the saved revision and can inspect its author, changes and review. Evidence stays with the work. |
| A draft is ready | Two required actions for the same website copy. One would complete a previously completed task. | With no gate, deliver a linked result and allow feedback in the existing conversation. With a required sign-off, show one decision naming exactly what acceptance permits. |
| A campaign needs staffing | An approval asks about using engineering time. Its stored effect is task completion. | The draft is already available. Only a permitted next step requiring staffing can ask for that commitment. An internal-only mandate cannot be expanded by approving the copy. |
| The team stops | Home counts five waiting items, Inbox counts six actions, Completed Work is empty. | Home links to the same actionable decisions Inbox lists. Completed Work contains usable internal outputs. Unknown signup counts remain unknown. |

## Today · the actual call paths

The trial ran from 22:10:57 to 22:57:59 MST on December 24. The company was `01a2ab9b-fdb8-75b6-89c0-1ece10d519ad`. The user authorized internal work and public research only.

### 1. One completion can have several audiences

#### Trace A · From a closed task to a company run

```mermaid
sequenceDiagram
  participant T as services/tasks.ts
  participant W as services/wakes.ts
  participant DB as PostgreSQL
  participant S as runtime/scheduler.ts
  participant R as runtime/runs.ts
  rect rgb(235,245,241)
  Note over T,DB: Task write transaction · MARKET-14 or MARKET-10
  T->>DB: patch → repo.updateTask and status_changed
  T->>T: onClosed → afterWorkProductTaskDone
  T->>T: No handoff → wakeFiler
  T->>W: enqueue(tx) · taskId null · filedTask
  W->>W: Skip task-bound branch at line 113
  W->>DB: repos/wakes.insertWake → agent_wakeup_requests
  end
  rect rgb(235,240,249)
  Note over DB,R: Separate claimPass transaction · one savepoint per wake
  S->>DB: claimDueWakes · FOR UPDATE SKIP LOCKED
  S->>S: admitOne → snapshot · no task row to lock
  S->>S: decideAdmission · agent capacity still applies
  S->>R: runs.create(tx) with wake.taskId null
  R->>DB: repos/runs.insertRun · scope company
  S->>DB: budgets.hold and updateWake to claimed
  end
```

| Source and branch | What gets read or written |
| --- | --- |
| [tasks.patch](../apps/server/src/services/tasks.ts#L1475) → [onClosed](../apps/server/src/services/tasks.ts#L312) | The patch updates the task, records activity and calls closure inside the write. Closure derives `finish` from the task ID and completion timestamp, falling back to updated time. It clears blockers and handles pending interactions before dispatch. |
| [onClosed, lines 385–387](../apps/server/src/services/tasks.ts#L385) → [wakeFiler](../apps/server/src/services/tasks.ts#L507) | For a done task, evaluate product handoff first. If it did not hand on, evaluate the filer. This path names the completed child in the payload and deliberately leaves the destination task null. |
| [enqueue](../apps/server/src/services/wakes.ts#L87) → [insertWake](../apps/server/src/repos/wakes.ts#L56) | The immediate task branch requires `input.taskId && !input.notBefore`. A null ID skips both running-task deferral and merging with an existing pending task wake. The insert still uses conflict suppression on company and idempotency key. |
| [claimPass](../apps/server/src/runtime/scheduler.ts#L326) → [claimDueWakes](../apps/server/src/repos/wakes.ts#L131) → [admitOne](../apps/server/src/runtime/scheduler.ts#L201) | The scheduler locks due wake rows. [snapshot](../apps/server/src/runtime/scheduler.ts#L137) builds checkout, blockers, child count and running-run facts only when it loaded a task. The two wake rows are distinct, so locking one does not protect the other's business decision. |
| [admitOne, lines 295–313](../apps/server/src/runtime/scheduler.ts#L295) → [runs.create](../apps/server/src/runtime/runs.ts#L151) → [insertRun](../apps/server/src/repos/runs.ts#L56) | Pass through the wake ID, reason and nullable task ID. `scope: input.taskId ? "task" : "company"` determines run scope. Reserve budget and mark the wake claimed in that transaction. |

**Why the existing uniqueness check passed.** The [key function](../apps/server/src/services/wakes.ts#L45) combines reason, agent, task or a dash, detail and optional schedule time. Both rows used the same lead and a dash. Their details differed. These are distinct deliveries of two valid completion events.

| Trigger | Wake row | Recorded detail after the shared prefix | Resulting lead run |
| --- | --- | --- | --- |
| MARKET-14 | `01a2abb1-6d02-7569-b303-7ebef5883b70` | `filed:01a2aba4-f746-73f6-ab9c-f5ae4cbb70a8@2026-12-25T05:34:21.434Z` | A, started 22:34:21 MST |
| MARKET-10 | `01a2abb2-6fa3-74c8-9d14-b09931d1d113` | `filed:01a2aba0-3d19-77f7-a9a2-47f651f488a5@2026-12-25T05:35:27.644Z` | B, started 22:35:27 MST |

A wake for one finished assignment does not reserve another task the lead subsequently reads. Even perfect duplicate-event suppression leaves this case open.

#### Other closure branches that must survive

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

#### Trace B · Two different insert paths inside requestFromAgent

```mermaid
sequenceDiagram
  participant A as MCP caller
  participant API as HTTP and agent-api.ts
  participant I as services/interactions.ts
  participant Q as repos/interactions.ts
  participant DB as PostgreSQL
  rect rgb(235,245,241)
  Note over A,DB: Run A · request_approval · 22:36:05
  A->>API: POST agents/me/approvals
  API->>I: requestFromAgent · no effect
  I->>I: Lock company and task · substitute assignee
  I->>I: pinApprovalSubject → authoredApproval
  I->>Q: requestApprovalWithin → insertInteraction
  Q->>DB: INSERT task_interactions
  I->>Q: claimApprovalDecision(slot)
  Q->>DB: UPDATE idempotency_key = approval + slot
  I->>DB: publishInteraction → thread and attempt
  end
  rect rgb(235,240,249)
  Note over A,DB: Run B · request_review · 22:37:06
  A->>API: POST agents/me/tasks/{id}/request-review
  API->>I: requestFromAgent · complete_task
  I->>Q: findPending → findOpenOwnApprove
  Q->>DB: SELECT by task, agent, effect and gate
  DB-->>Q: No matching pending row
  I->>I: Select attached task document v15
  I->>Q: requestApprovalWithin → insertInteraction
  Q->>DB: INSERT task_interactions · key NULL
  I->>API: hooks.after → tasks.patch in_review
  I->>DB: publishInteraction → second thread and attempt
  end
```

**A.** [MCP request_approval](../packages/agent-mcp/src/catalog.ts#L387) → [agent-governance askRoute](../apps/server/src/routes/agent-governance.ts#L236). The handler checks the approval claim, uses the first explicit task ID or the run task, verifies the boundary and submits a subject without an effect. [requestFromAgent](../apps/server/src/services/interactions.ts#L1317) starts the transaction. It stores the lead as initiator and uses the assignee as requester. [Lines 1416–1423](../apps/server/src/services/interactions.ts#L1416) pin the subject and return early into `authoredApproval`. The [new-request branch](../apps/server/src/services/interactions.ts#L1212) inserts through [requestApprovalWithin](../apps/server/src/services/interactions.ts#L572), then [claimApprovalDecision](../apps/server/src/repos/interactions.ts#L460) updates the pending row with the slot key before publication.

**B.** [MCP request_review](../packages/agent-mcp/src/catalog.ts#L324) → [agent-me requestReviewRoute](../apps/server/src/routes/agent-me.ts#L323) → [agentApi.requestReview](../apps/server/src/services/agent-api.ts#L1501). This call resolved to `complete_task`. The [pending lookup](../apps/server/src/services/interactions.ts#L1355) uses the review path. The task had no canonical work product, so [lines 1401–1410](../apps/server/src/services/interactions.ts#L1401) resolve the attached task document. [Lines 1476–1498](../apps/server/src/services/interactions.ts#L1476) create the interaction and invoke the [after hook](../apps/server/src/services/agent-api.ts#L1543) in the same transaction. The hook patches the task and writes a silent comment. This branch never enters the authored slot claim.

Both paths feed [publishInteraction](../apps/server/src/services/interactions.ts#L962), which invokes [publishAuthoredRequest](../apps/server/src/services/request-thread-authorship.ts#L177). For a new conversation [createRequestThreadWithin](../apps/server/src/repos/request-threads.ts#L98) writes the thread and source, appends a message and records a request attempt. Thread source mappings bind a source interaction ID to a conversation. Two different interaction IDs can therefore produce two conversations. A delivery retry receipt cannot infer that separate submissions concern the same decision.

| Persisted field | A · permission | B · review |
| --- | --- | --- |
| `task_interactions.id` | `01a2abb3-0487-76f3-b39b-487789e3bf70` | `01a2abb3-f08b-76cc-9b0d-bc7116c1909a` |
| `requested_by_agent_id` | `01a2ab9e-b18a-723c-96d8-d082e0952d38` | `01a2ab9c-00e5-715c-bfde-24f1f8a48166` |
| `payload.effect.kind` | Absent | `complete_task` |
| `idempotency_key` | `approval:01a2aba4-bf39-727d-9e26-8a21301e658b:01a2ab9c-00d8-7092-acf6-f0ff937fd9e9::::` | SQL NULL |
| `payload.requestAttemptId` | `01a2abb3-049e-70c2-a690-31a21c9fc145` | `01a2abb3-f09e-7164-a128-03fae1e57e6e` |

The [actual unique index](../packages/db/src/schema.ts#L988) covers `(company_id, task_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. The second row is outside it. The lookup also differs on **both requester and effect**. Serializing these two submissions would not fix this case. The first had already committed when the second run checked.

The two source runs were `01a2abb1-6d13-76eb-8945-bc4b84d2130d` and `01a2abb2-6fb2-75e3-aea1-5d27f78658dd`. Both were lead runs. The first interaction's recorded requester was the specialist. Its scope was `exact_material`. The second effect was `complete_task`. Both pinned revision `01a2abae-971b-75c5-80c4-859a66b344ea`. Run B's events 105 and 107 show the task status and review list it consulted. Neither response surfaced the first request by title. This identifies a missing shared decision lookup. It does not imply that no other API could have found the request.

The [asking skill](../packages/skills-catalog/skills/asking-the-person-to-answer-or-approve/SKILL.md#L93) offers approval for prepared work. The [tool catalog](../packages/agent-mcp/src/catalog.ts) also exposes review. All five runs that generated the six requests read the former instruction. That shows exposure, not proof of the model's motivation. A correct server must tolerate either choice.

### 3. Cancellation changes the task while a writer can remain live

#### Trace C · A canceled origin edits another task's document

```mermaid
sequenceDiagram
  participant T as services/tasks.ts
  participant P as auth/current-actor.ts
  participant A as services/agent-api.ts
  participant D as services/documents.ts
  participant DB as PostgreSQL
  T->>DB: patch · UPDATE tasks SET status = cancelled
  T->>DB: record status_changed and onClosed effects
  Note over T,DB: MARKET-30 canceled 22:50:40 · run still running
  P->>DB: SELECT run by ID, company and agent
  DB-->>P: running · taskId MARKET-30
  P-->>A: agent-me route supplies principal and ownerId
  A->>A: trustOfWrite checks destination MARKET-11
  alt MARKET-30 · upsert_document
    A->>D: list by owner and key → revise with full body
  else MARKET-33 · edit_document
    A->>D: edit with change function
  end
  rect rgb(235,245,241)
  Note over D,DB: reviseWith transaction
  D->>DB: Read document owner · task, no product lock
  D->>DB: Lock company, then document FOR UPDATE
  D->>DB: Read prior revision and max revision number
  D->>DB: INSERT document_revisions with run_id
  D->>DB: UPDATE documents.current_revision_id
  end
```

| Boundary | Implemented check | What happened here |
| --- | --- | --- |
| [Actor resolution](../apps/server/src/auth/current-actor.ts#L52) | Validate the key and named run against agent, company and running status. Distributed per-run keys also need a matching unexpired worker lease. | The selected fields are run ID, status and task ID. There is no join to the origin task status in this lookup. A canceled task can still have a running run. |
| [POST /api/v1/agents/me/documents](../apps/server/src/routes/agent-me.ts#L277) | Require a run. Pipeline plan writes take a separate route. [upsertDocument](../apps/server/src/services/agent-api.ts#L1387) resolves the explicit owner before falling back to the run task, then finds the existing key. | MARKET-30 wrote the whole campaign body on MARKET-11. The existing-key branch calls `documents.revise` with body and optional summary. It does not pass an expected base revision. |
| [POST /api/v1/agents/me/documents/{id}/edit](../apps/server/src/routes/agent-me.ts#L291) | Require a run and exactly one change form. [editDocument](../apps/server/src/services/agent-api.ts#L1407) checks the target and trust. | MARKET-33 edited the test plan on MARKET-11. [The edit adapter](../apps/server/src/services/documents.ts#L421) supplies a function over the latest body. This is a distinct operation with the same authority gap. |
| [reviseWith](../apps/server/src/services/documents.ts#L337) | [lockOwningWorkProduct](../apps/server/src/services/documents.ts#L201) returns immediately for task documents. Lock company and [lockDocument](../apps/server/src/repos/documents.ts#L112), guard the record and load its current body. `assertDeliverableBase` is conditional on a canonical work-product deliverable. | Neither branch locks or checks the originating assignment here. The row lock serializes v17 and v18. It cannot tell whether the second author still has permission. The full-body path uses its supplied text even if the prior body changed. |
| [insertRevision](../apps/server/src/repos/documents.ts#L161) → [setCurrentRevision](../apps/server/src/repos/documents.ts#L124) | Allocate max revision number plus one and move the current pointer in the same transaction. | Both rows have null `document_revisions.task_id`. Follow `document_revisions.run_id → runs.task_id` for the origin and `document_revisions.document_id → documents.owner_id` for the destination. Both destinations were MARKET-11. |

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

These are code ownership boundaries within the existing server. There is no new orchestration service. The green nodes in the diagram are proposed edits. Other nodes are existing functions or tables.

```mermaid
flowchart TB
  O["tasks.onClosed"] --> F["Replace wakeFiler destination selection"]
  F --> W["wakes.enqueue → agent_wakeup_requests"]
  W --> S["scheduler.snapshot → decideAdmission"]
  S --> R["runtime/runs.create → runs"]
  R --> P["current-actor principal"]
  P --> A["agentApi.upsertDocument or editDocument"]
  A --> D["documents.reviseWith"]
  D --> V["Check origin and expected base inside tx"]
  V --> I["insertRevision → setCurrentRevision"]
  P --> B["interactions.requestFromAgent"]
  B --> C["Resolve required gate and slot before branching"]
  C --> K["claimApprovalDecision or return existing"]
  K --> U["publishInteraction"]
  classDef proposed fill:#dcf3ed,stroke:#19755f,color:#113f35
  class F,V,C proposed
```

| Boundary | Existing code to change | Existing code to keep |
| --- | --- | --- |
| Authority | Check the origin inside the mutation transaction using the authenticated run ID. Start in `documents.reviseWith` and the create path. | Principal resolution, worker lease, trust boundary, destination permission and document lock each protect a different fact. |
| Delegation | Replace the unconditional choice of a null destination **after** the filer checks with a recorded return task for related work. | Task lineage, blockers, checkout, wake rows, deferred handling and budget admission. |
| Decisions | Resolve a required commitment before the no-effect and review branches in `requestFromAgent`. | Existing slot claim, thread delivery receipts, evidence pins and permitted effects. |
| Work | Make saving a usable result available to the producer through the existing writer. | Task notes, work-product revision history, stage protections, publication evidence and lookbacks. |

Execution policy still selects the agent's role and session as described in [agent identity](agent-identity-execution-policy-design.md). Runtime executes admitted work. Inbox owns conversation delivery, read state and replies. Measurements and lookbacks keep their existing stores. These are collaborators with narrow contracts. None becomes a second owner of the four facts above.

### Authority · make stale execution harmless

On cancellation, have `tasks.patch` record revocation on the originating active runs in the task transaction using the existing `runs.cancel_requested_at`. Reuse the same invalidation on reassignment and supersession. Reopening a task must not clear an older run's revocation. Finish accounting separately from business mutations. A valid author can save the final revision and close the task in one transaction.

In `reviseWith`, resolve the immutable run-to-origin relationship from `actor.runId`. For the observed task-document path, lock the company, origin task, run and destination document in a consistent order shared with cancellation. Validate current assignment, allowed execution role, run status and cancellation under those locks. A transferred correction assignment may explicitly edit a different task's draft. A company-scoped run must demonstrate a destination grant. Missing origin is never a wildcard. Preserve separate human and system command paths. Inventory product-first lock order before extending the change to canonical product writes. Do not invert it in a second entry point.

For whole-body updates require an expected current revision under the document lock. For changes applied to current text keep the existing change checks. Validate origin in both. If cancellation commits first, reject the stale run before revision insertion. If the writer commits first, retain its history. Signaling the process to exit reduces cost but cannot enforce either ordering. Test the create path, multi-edit and direct service callers independently before claiming full coverage.

External calls require a separate boundary. Revalidate the exact approved action at dispatch, use the provider's idempotency key where supported and record an uncertain result for reconciliation after a timeout. Cancellation cannot retract an already accepted external call. Never retry an ambiguous irreversible action automatically.

### Delegation · give completion a destination

Use a real existing task ID as the return address for related delegated work. In the trial, setup and ongoing coordination shared MARKET-1 even after setup was done. If the work needs a later decision, keep an actual coordination assignment open for that decision. Bind dependent assignments to it using their existing parent relationship at creation. Close setup independently. Do not manufacture a coordinator for self-contained work.

```mermaid
sequenceDiagram
  participant T as tasks.onClosed
  participant W as wakes.enqueue
  participant S as scheduler.snapshot
  participant A as decideAdmission
  Note over T,A: Proposed change limited to related assignments
  T->>T: Resolve open parent and countOpenChildren
  alt Required siblings remain
    T->>T: Record outcome without waking the filer
  else Group complete
    T->>W: Use parent.id as taskId
    W->>W: Existing running task → defer
    W->>W: Existing due pending wake → coalesce
    W->>S: Otherwise schedule one task-bound wake
    S->>S: lockTask and findRunningRunForTask
    S->>A: Pass taskSnapshot with runningRunId
    A-->>S: Defer if another run still owns this task
  end
```

**One return path.** For a waiting parent, leave the current last-child rule in place and prevent an additional filer notification for that same handback. A prerequisite clearing still resumes the blocked assignee. A record-only output needs no lead run. A truly parentless handoff must retain the fallback until an explicit successor exists. On closure of a coordinator, transfer unresolved obligations or refuse premature close. Do not reopen setup to simulate ongoing ownership.

**Concurrency test before deletion.** Two children can finish simultaneously. Serialize the last-child decision on the parent, re-read the open children after acquiring that lock and test with two independent database connections. A task-specific wake still needs to carry all source outcomes. Read child results from the task tree on resume, rather than assuming a merged payload retained every child. Reuse the existing scheduler's due-time and deferral paths. Prove the crash and restart cases before retiring the fallback. A serialized lead still needs a decision claim because a later run can repeat an earlier choice.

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

For the ordinary task case, resolve an existing open decision under the existing company and task locks before patching the task or inserting a thread. Normalize the assignee and initiating author consistently. Use the existing task slot and `claimApprovalDecision` for the same required commitment regardless of the tool. If a request matches an open decision, return its existing receipt. Do not run `hooks.after` on reuse. If one branch would merely re-complete an already closed task with no policy requiring review, reject that transition and return the existing result or pending decision.

Keep distinct gates for acceptance and external release even when they cite the same revision. Require explicit replacement when material changes. A revision cannot inherit earlier consent. The existing unique index is task-scoped. Cross-task release identity belongs to the product checkpoint path. Test that separately before broadening uniqueness. Keep replyable questions, access verification, declined requests and change requests on their current protocols.

### Work · let the recipient find what was produced

Use the [result contract](work-product-lifecycle-design.md#store-identity-once) for stable keys, source revisions and producer bindings. Save an independently useful item once. A correction updates that draft using an expected base. An editor records findings on the exact revision. Assign another task only if ownership actually changes or independent execution is required. Recheck affected claims when a revised section invalidates prior evidence. Preserve a full review whenever policy requires one.

On completion, Work enforces the applicable gate, pins the revision and records one transition. The handler atomically closes the assignment and records its handback. Inbox can send one linked delivery message at the promised boundary. Home and Completed Work read the same product. A later measurement can supply evidence to the existing lookback. Internal completion neither publishes externally nor creates an invented KPI reading.


## Implementation boundaries and retirement

### Storage decisions

The first three changes use the existing [schema](../packages/db/src/schema.ts). Reuse `runs.cancel_requested_at` for revoked runs, `tasks.parent_task_id` for a real waiting parent, `agent_wakeup_requests.task_id` for task-bound admission and `task_interactions.idempotency_key` for a pending task decision. The request fingerprint remains a retry check. A business decision and a transport retry have different identities.

Defer the proposed responsibility table, extra generation counters and second decision index. The separate [result design](work-product-lifecycle-design.md#store-identity-once) still proposes new provenance relations. That is a separate migration and needs its own review.

### Ship in independently reversible slices

| Order | Replace and prove | Remove once switched |
| --- | --- | --- |
| 1 · Authority | Inventory every mutating MCP and service entry. Add failing transaction races for upsert and edit. Introduce origin checks, cancellation and expected-base enforcement. Cover other writes before claiming enforcement. | Direct agent repository writes, duplicate per-adapter liveness tests and the unwired cancellation callback once stop dispatch is owned. Keep target permissions and worker recovery. |
| 2 · Delegation | Shadow-compute destinations on real completion traces without sending wakes. Reconcile pending and timed requests. Transfer outstanding obligations before retiring old ownership. | `wakeFiler` fallback, handed-back inference and independent completion enqueues for migrated obligations. Preserve real dependencies, timers, browser access and stage choices through explicit destinations. |
| 3 · Decisions | Map both existing tools into the same policy resolver. Compare existing and proposed decisions without sending messages. Cut over both entry points together. | Separate discretionary and review pending lookups for migrated decisions, agent-selected completion effects, overlapping tool guidance and duplicated pending checks. Keep genuine release and access controls. |
| 4 · Work | Route saved results through the shared writer and lifecycle. Compare task history, dashboard, completed inventory and lookbacks. | Prefix dispatch, duplicated terminal paths and sibling discovery described in the lifecycle design. Keep attachment and note tools for their original purposes. |
| 5 · Cleanup | Require no legacy writers and no unresolved migration exceptions. Remove compatibility readers and feature switches in a dedicated change. | Old tool registrations, dead branches, temporary shadow metrics and dual-policy tests. |

**Cutover rules.** Drain existing runs or explicitly revoke and reissue them before switching write enforcement. Backfill only unambiguous active obligations. Keep old approvals readable and answerable by their original attempt IDs. If multiple pending requests share a candidate key, preserve them, block new duplicates and require explicit reconciliation before enabling uniqueness for that group. A replacement must not broaden the original consent.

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
| Three simultaneous completions | Race two schedulers, add a fourth signal during the run, crash before acknowledgment and retry. One active return task, no lost signals, no duplicate follow-up. Unrelated work runs concurrently. |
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
SELECT t.identifier, i.id, i.created_at, i.requested_by_agent_id, r.agent_id,
       i.idempotency_key, i.payload->> 'requestAttemptId' AS attempt,
       w.payload #>> '{filedTask,identifier}' AS trigger_task, w.id AS wake,
       i.payload #>> '{reviewedDocument,revisionId}' AS revision,
       i.payload ->> 'decisionScope' AS scope,
       i.payload #>> '{effect,kind}' AS effect, i.source_run_id
FROM task_interactions i JOIN tasks t ON t.id = i.task_id
JOIN runs r ON r.id = i.source_run_id
LEFT JOIN agent_wakeup_requests w ON w.id = r.wake_id
WHERE i.company_id = :'c' AND i.kind = 'approve'
ORDER BY i.created_at;

-- Only count writes by runs already active at the cancellation.
SELECT t.identifier, a.created_at AS revoked, dr.created_at AS written,
       dr.document_id, dr.revision_number, dr.task_id, dest.identifier AS destination,
       r.cancel_requested_at, r.finished_at
FROM task_activity a JOIN tasks t ON t.id = a.task_id
JOIN runs r ON r.task_id = t.id AND r.started_at <= a.created_at
JOIN document_revisions dr ON dr.run_id = r.id AND dr.created_at > a.created_at
JOIN documents d ON d.id = dr.document_id
JOIN tasks dest ON d.owner_kind = 'task' AND dest.id = d.owner_id
WHERE t.company_id = :'c' AND a.kind = 'status_changed'
  AND a.data ->> 'after' = 'cancelled'
ORDER BY dr.created_at;
```

**Reference boundary.** Paperclip's deployed commit `bba6a45f0d` checks the parent and all children in `server/src/services/issues.ts`, function `getWakeableParentAfterChildCompletion`. It excludes ordinary completed parents and makes an onboarding exception. Flywheel already has an all-children check. The material difference in this trace is the additional filer path after setup closes. The two teams had different briefs and cancellation histories. This design makes no claim about a controlled performance ratio.
