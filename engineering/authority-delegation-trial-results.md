# Authority, delegation and delivery · live verification

Branch `refactor/authority-delegation-delivery` started at `74cc90102`. The [design](authority-and-delegation-design.md) traces the earlier Vectorize Check database against `e8734b50c`. The implementation below uses the existing PostgreSQL task, run, decision and work records. No business function gets a separate tool, approval rule, prompt branch or table.

## What changed at the failing calls

Paths below are relative to [apps/server/src](../apps/server/src). Commit IDs identify the changes independently of subsequent line shifts.

| Original failure | Implementation and boundary |
| --- | --- |
| A canceled correction run modified another task’s document. Checking the destination alone admitted it. | `e565b70b7`, `c360b0c2f`. Task cancellation and reassignment revoke active runs inside the task transaction. `auth/current-actor.ts` checks admission. `services/documents.ts → lockForWrite` takes the company and originating run locks and verifies identity, status and cancellation again before saving. A supplied base revision guards whole-body replacement. Omission cannot detect a stale copy predating the request. Removed the unwired cancellation callback. |
| Multiple siblings returning to a lead could each start a separate company run. Simultaneous closures could each see the other child as open. | `97f0c6029`. `services/tasks.ts → onClosed` locks the parent before counting open children. A waiting owner gets the task-bound return. `returnDelegation` replaces `wakeFiler` and groups eligible same-filer children of a closed parent. Parentless work retains its fallback. Dependency clearance and actual stage handoffs continue to work. |
| One attached document could create two approval threads, depending on which command arrived first. | `a4d144f83`, `803957ed3`. `services/interactions.ts → requestFromAgent` pins the attached revision and routes ordinary document review and authored permission requests through `authoredApproval`. Reuse does not repeat the transition. Replacement keeps the conversation and supersedes the old attempt. Product release, access and questions retain their distinct effects. |
| Specialists produced task notes that never became readable results. | `0277d51e1`, `7917a0662`, `c1e7f49d3`, `c23c1003f`. The existing deliverable writer accepts additional results from the producing task. `services/assignment-delivery.ts → prepareDelivery` owns inventory, required review and file checks. The closing transaction pins the result. Home and the board use the producer and lifecycle state. Plans, evidence and checklists stay on tasks. |
| A producer could not correct an internal result after reopening its task. Retrying with a new result risked duplicates. | `59213018a`, `e2088899e`, `ac94cf91c`. Resolve a sole result from its producing assignment. Require an ID if ambiguous. Restrict corrections to eligible internal text from the reopened origin. Keep completed items out of Work in Progress. |
| Reclosing corrections spawned repeated lookbacks. A lead could finish with an empty completion message even when specialists delivered. | `d9bd8ca6d`, `ac6584301`. Preserve the existing lookback for corrections to the same internal outcome. `deliveredResults` joins the approved revisions on the assignment and its finished direct children. Exclude stopped, sent, private and separately reviewed results. The original Inbox conversation carries the links. |

## How the trials were judged

Each start created a fresh organization through the normal local API, using the signed-in local Claude harness. No follow-up prompts, approvals or administrator edits to the output. Public research and internal delivery only. The marketing request is byte-identical to the saved Vectorize Check input, including the original spelling. Battlecards use the saved comparison brief. The two assignments have different goals. Counts are observations from individual runs, not controlled estimates of model speed.

A task marked done alone is insufficient. Check the approved revision against the current text, resolve each producer, examine the task history and Inbox, open the library and reader, and account for rejected calls, lookback dispatch, duplicate requests and any external delivery. The detailed local traces include each run ID, trigger, tool timeline, rejected response, result body, revision history, review record and browser captures.

### Marketing iterations

| Trial | Tasks | Runs | Products closed / saved | Lookback tasks | Decision requests | Disposition |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Vectorize Check | 33 | 70 | 0 / 0 | 0 | 6 | Earlier failure documented in the design |
| First retry | 12 | 13 | 3 / 4 | 3 | 0 | Stopped while active. Reopened authors could not correct their own results. |
| Second retry | 20 | 26 | 5 / 5 | 13 | 0 | Stopped while active. MARKET-8 through MARKET-20 were lookbacks, including repeat corrections. |
| Vectorize Live · ac6584301 | 18 | 40 | 6 / 6 | 6 | 0 | Accepted. One message with six links. Twenty rejected tool calls. |
| Vectorize Four · 35c449f0b | 12 | 35 | 5 / 5 | 5 | 0 | Accepted on second review. One message with five links. Nine rejected tool calls. |

### What happened inside Vectorize Live

From 08:48:01 to 09:44:41 Mountain time, MARKET-1 hired five specialists. MARKET-3 and MARKET-4 established the buyer and measurement criteria. The other four producers delivered two guides, a booking path and a campaign. MARKET-9 checked claims across the four. The review document stayed attached to that task. Neither it nor the operating plan became a seventh result.

At 09:14:59 the campaign author began revising MARKET-8. At 09:20:09 a reviewer left more changes. The author closed at 09:21:43 without reading the new list. The reviewer checked the saved text and reopened the author. The corrected campaign reduced Rapid7 from 11 to 8 points because the reviewer could not reproduce part of the original evidence. The team distinguished public hiring requirements from its inference about product usage. The buyer brief flags a contract question before any campaign goes out.

MARKET-16 through MARKET-18 were new correction tasks. Six writes failed because an independent follow-up cannot edit another task’s result. The agents recovered by reopening the actual producers. This was expensive. One author generated a full body to remove one word before finding out it could not save. The other 14 rejected calls were five invalid review handbacks, three invalid revision inputs, one late lookback read, one unmatched edit, one closed checkout, one invalid routine attachment, one duplicate timed wake and one dependency cycle. No rejected call counted as a completed write.

**Change after that run.** In `35c449f0b`, the agent deliverable read and write responses expose `producerTaskId` for same-team assignment results. The write conflict names the origin. The task and review tools distinguish reopening an existing producer from creating a new task. Authority stays with the origin. A regression test runs the real endpoint on a different type of work.

Chrome also exposed a stale outcome label. The team had replaced the first signup definition, but the default dashboard chose the oldest record. In `b9db85490`, `dashboardBindings` follows successors for the automatic selection while retaining explicit goal bindings and selectable history. The original database now returns the successor KPI as primary and Chrome shows “Qualified enterprise signups”. The change was tested against a chain of three definitions with an unrelated second measure.

### Vectorize Four · December 25, 09:45:56–10:35:15 Mountain time

[Home](http://localhost:3296/c/vectorize-four/teams/marketing) · [Completed Work](http://localhost:3296/c/vectorize-four/teams/marketing/published) · [Completion thread](http://localhost:3296/c/vectorize-four/inbox?view=all&team=marketing&item=01a2ae18-4520-7120-a37f-0aecfe8ad09d)

| Origin | Author | Current result | Revision | Lookback |
| --- | --- | --- | ---: | --- |
| MARKET-3 | Product marketer | Enterprise messaging and competitor answers | 6 | MARKET-10 |
| MARKET-4 | Growth analyst | Five signup-path changes with page copy | 6 | MARKET-9 |
| MARKET-5 | Developer marketer | Engineer’s guide to enterprise evaluation | 7 | MARKET-8 |
| MARKET-6 | Content marketer | Security review guide | 7 | MARKET-11 |
| MARKET-7 | Demand generation manager | Campaign for seven prospective customers, unsent | 5 | MARKET-12 |

- **Setup and work.** The first visible draft appeared on the board before closure. Three initial pieces released the two downstream assignments. The team created weekly competitive research, content and signup-path checks. These are future schedules. No CRM, calendar or signup source was attached. The dashboard explains the missing data. This trial measured delivery, not signup lift.
- **Coordination.** Of 46 wake requests, 35 were claimed, six coalesced and five refused (three closed tasks and two dependencies). All runs were task-bound. Nine started by assignment, two by dependency clearance, five by child completion, three by schedule and sixteen by reopening. No two recorded run intervals on one task overlapped. No new correction tasks, wrong-origin writes or failed review handbacks occurred.
- **Review.** The first reviewer found gaps between the evidence and the drafts concerning operational alerts, log retention and erasure. The authors revised the original pieces. The second review accepted the delivery. These were fresh review runs by the lead, not separate human sign-offs. Check the final review document and each product separately. The setup specification has an empty output list, so its review snapshot alone cannot prove the inventory of child revisions.
- **Learning.** All five lookbacks recorded findings with retention status `delivered`. Thirty-one revisions yielded five results and five lookbacks. The history preserves the initial closure observed by each lookback. It does not imply the lookback inspected every later edit. The agents updated the shared claims register and addressed comments that arrived after another agent had saved.
- **Failures.** Of 1,701 calls, 752 were WebFetch and 108 WebSearch. One oversized fetch, two document revision errors, one invalid result base, one mismatched text edit, a rejected delivery submission, two operator-only reads and one overlong review were rejected. The team recovered without a user reply. The decline from 20 to nine rejections is descriptive. Scope and model decisions differed between runs. Sixteen reopenings and repeated full-document writes remain costly.
- **Misleading rejection.** The lead named four routines, all enabled with next-run dates. `verifyOperations` filtered out the built-in scheduler via `keptKey`, then reported an inactive owner or schedule. The lead investigated restricted routes, received two denials and corrected the specification to three routines. In `18fc1a6a6` the same gate returns the built-in names and IDs and tells the agent to leave them enabled. The failing-then-passing live database test uses a managed inventory routine. The marketing run predates that diagnostic change.
- **Receipt.** MARKET-2 remains a replyable conversation. Its two messages are the introduction and completion. All five product/revision pairs in the latter match the current and approved revisions. The other eleven tasks finished. No posted external result, cancellation-following revision or approval request was recorded.

## Competitive work · failure analysis and recovery

Same saved request each time. The criteria were fixed before starting. The four named competitors each need an independently openable product. Each card needs a defensible deal distinction, a question whose answer changes the next step, an answer to a plausible objection, conditions under which the argument fails and public evidence. No external distribution, account connections, spending or recurring competitive tracking. Internal acceptance alone is insufficient.

### Competitive Live · 18fc1a6a6

The author chose four keys. The first review revised all four cards but still treated a GitHub-star count as a rebuttal to an adoption objection. It also left a questionable cross-unit price comparison. The evidence log changed, so the first review attempt correctly failed until the author’s source references were refreshed.

Two lookbacks then identified concrete corrections. NEW-6 reopened NEW-1 at 10:44:07 for the Letta wording. NEW-4 moved the now running assignment from in progress to todo at 10:44:22 while returning a Zep cost correction. The first save failed the active-assignment check. Once active again, the assignment writer refused any closed product. The ordinary specialist writer could not bypass the assignment review. The task blocked with no user decision. This was a failed run even though it had a receipt and the individual runs had completed.

**What changed in 63f20ec1c**

1. Under the task lock, a peer’s repeat request for todo leaves a running writer in progress. A real reassignment and cancellation still use revocation.
2. The most recent transition out of done participates in `repos/assignment-replies.ts → directionHash`. The old review no longer makes a reopened producer act as the reviewer. Assignments that have never reopened retain their original hash.
3. The reviewed writer may revise an internal text result from a new run of its original assignment. It checks the expected base. Unsent internal text only. Governed, stopped, authorized and media products cannot use this shortcut. The existing approved revision stays pinned during edits.
4. `inspectDelivery` can include finished siblings. The fresh reviewer must read the current revisions. A stale snapshot fails. On completion `stage-moves.ts → afterTaskDoneWithin` advances the accepted pin without repeating the terminal stage or starting another lookback. The receipt query excludes revision IDs already attached in this thread.
5. The PostgreSQL regression uses a map and checklist. It reproduced todo replacing in-progress and an unchanged checklist reappearing in the second message. Both assertions now pass.

**Recovery, counted separately.** After restart I moved the blocked task to todo and issued a manual task wake through the local API. No new brief, source or correction text was supplied. Requeueing alone had not started a run. The author corrected Zep and Letta, then review changed Mem0 too. While review was active the two new drafts and the earlier approved pins differed. After acceptance the four approved and current revisions matched. The second message contained just three changes. Four original lookbacks remained, two with retained findings. This verifies repair of existing data, not unattended success from a clean start.

### Competitive Two · 63f20ec1c

The first recorded search was for professional guidance on how reps use this material. The first team had searched products and benchmarks only. The author suggested a concrete test using 20 conversations with changing facts. However, its specification had one key, `sales-battlecards`, and a single document with four sections. The reviewer accepted it. **Failed independent retrieval.** One product, one lookback and one receipt.

The earlier owner instruction asked for “independently usable results” but never established the unit of use. The reviewer verified that all subjects appeared. In `66bba8236`, the existing owner and review roles distinguish a set of independently selected items from one integrated result. The reviewer must derive those units from the request and match them to saved keys. The shared output schema describes the same distinction. This is an instruction for semantic judgment. The server enforces unique declared keys and complete revision reads. It cannot infer the correct number of outputs from arbitrary prose.

### Competitive Three · 66bba8236

From 10:58:11 to 11:09:28 the lead authored four separate cards and a fresh run reviewed them. The first four links appeared at 11:04:55. NEW-5 returned a Letta finding and NEW-4 a Zep finding. The original assignment reopened, corrected the two cards and passed fresh review. The second receipt linked only those two revisions. The other two lookbacks closed without findings. No manual wake, new output IDs or additional lookback tasks were needed. Eight completed runs, 306 tool calls, two rejections, 14 saved revisions. Chrome showed four separate items and the database matched all four latest approved revisions to the thread.

This exercised the repair from the first competitive run without intervention. The advice still leaned on a stock opening and the retirement of an older server. The history search had returned zero eligible matches. That rules out that lookup as the source of the wording. It does not establish why the model preferred it. In `df90122ca` I revised the existing author and review instructions for decision support to test the strongest current alternative, what changes the decision and how to check it.

### Competitive Four · df90122ca

[Completed Work](http://localhost:3296/c/competitive-four/teams/new-team/published) · [Completion thread](http://localhost:3296/c/competitive-four/inbox?view=all&team=new-team&item=01a2ae65-1714-73b8-95a7-7ea110ba1f9e)

- **11:09:50–11:12:42.** Same stored request as the first run, confirmed by byte comparison. NEW-1 researched the request, recorded evidence and specified four keys. The first saved result appeared at 11:12:03. The model itself supplied the criterion “Opens with a line a rep can say aloud” in `set_delivery_spec`. That criterion preceded the saved cards and gave the reviewer a reason to retain the format. The brief explicitly asks for soundbites. The trace does not establish a unique cause of the exact phrase “Say this”.
- **11:12:43–11:16:14.** A new run of the same lead found the counterexample of an SDK that wraps existing code, corrected the claim that a rebuild was inevitable, checked managed memory cleanup, revised the graph storage advice and separated read and write costs. It refreshed the evidence revision references and reread each result. At 11:16:06 four internal results closed and one replyable message linked all four. Ten total saved revisions. No separate user decision or scheduled competitive tracking.
- **11:16:14–11:17:17.** Four task-bound lookbacks, each closed without a finding. Two late source reads returned “This review is already closed” at 11:17:06 and 11:17:13. Neither changed a result or triggered another run. All six runs completed. Of 196 calls, 75 were WebFetch and 11 WebSearch. No overlapping execution on the same task, recorded stale write or external delivery. NEW-2 is the reply thread, the only task still in review.

| Final card | What the rep can actually do | Evidence boundary |
| --- | --- | --- |
| Mem0 | Change a customer’s plan twice. Ask for the current and previous plans. Drop the objection if both are right. | The retrieved material distinguishes additive writes and managed consolidation. It does not prove a competing deployment gives stale answers. |
| Zep | Cost one real day of messages including retrieval. Concede that a read-heavy workload may favor the alternative. | The retrieved pricing describes rounding per episode. Check how the buyer batches messages before quoting. |
| Letta | Retrofit an existing agent with supported components and count changed parts and elapsed days. Concede a new agent may favor the alternative. | Still opens on V1 retirement. The migration notice says TypeScript only, while the current overview describes JavaScript or TypeScript. Ask about the actual deployment before relying on the narrower claim. |
| Cognee | Test simultaneous writers and known answers using the buyer’s preferred infrastructure. Drop the database argument for an existing Neo4j deployment. | The retrieved graph-store guidance distinguishes local file locking from production deployment. A recommendation alone cannot exclude all other configurations. |

I inspected all four saved bodies and compared key claims with the retained fetch summaries. Every linked source had a recorded fetch. The cards support distinct decisions and have separate links. They retain a repetitive opening. This is evidence of successful internal delivery and review, with the editorial limitations above. It is neither independent certification of the vendor claims nor evidence of sales effectiveness.

## Verification and remaining design boundaries

First saved / first closed result in Mountain time was 08:56:49 / 08:58:35 for Vectorize Live and 09:53:52 / 09:55:24 for Vectorize Four. The two marketing runs preceded the competitive corrections. Later changes were exercised against the saved marketing data and by targeted tests. There was no fresh marketing run at the final competitive commit.

The targeted suites passed 1,200 server tests in 48 files, 184 MCP tests, 354 skill tests and 19 web tests. These are scoped runs at successive commits, not a repository-wide pass. The trace checks compare the latest Inbox revision per product to the current and approved revisions, check for duplicate pairs, verify the producer and closed lookback, check for unresolved requests and compare Chrome reader links and titles. Competitive Two passes those mechanical checks and fails the separate usability test. The first competitive recovery cannot count as a clean trial.

The branch narrows the proposed cutover. It keeps live compatibility paths for existing approvals, parentless work, assignment keys and separately authorized access and release. It does not migrate old pending requests, replace all lifecycle dispatch, enforce a mandatory base revision for legacy callers or establish cancellation safety for every possible service write. Both agent commands remain available for their different effects. The common document case uses one pending decision. No trial exercised paid actions, live outreach, scheduler crashes, external publication, a full recurring cycle or actual signup attribution. The marketing example still has high coordination and research cost.
