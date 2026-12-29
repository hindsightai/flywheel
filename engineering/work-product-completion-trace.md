# Completion trace · marketing and competitive teams

Follow-up to [the verification](work-product-completion-verification.md). I checked the archived events from the running server, compared revision bodies with receipt links and inspected the paused database. No new runs, repairs or user actions. Times are local Mountain time on December 26, 2026, crossing midnight on December 27 in b19. Source references are relative to apps/server/src at 3c6a309a3.

## What passed

Each of the 67 completed runs had one distinct wake ID and one matching claimed signal. Marketing had four refused wakes for closed tasks and one for a dependency, plus one coalesced wake. Three Marketing 23 claims retained a slot-full code but ran. Neither competitive trace had an outstanding wake. The four tasks remaining in review are the Ready conversations with conversation agents, not unfinished production tasks. No pending operator decision was required.

Every final product matched an item in the last accepted review. Author and review runs differed. Each of the six receipts linked revisions in an accepted inventory. For all 25 products the latest user-facing receipt body equaled the currently approved body, even where revision IDs differed. Each had one completed generation of lookback and a delivered work memory case. Fifteen had retained findings. The two narrative accounts in Marketing 24 use the current terminal-work-account document. All 25 passed isWorkMemoryCurrent. These are internal deliveries. The trials establish neither external publishing nor KPI lift.

## What the final state hid

**1. A single correction rewrote four cards, twice.** Competitive 18 reopened NEW-1 at 23:48:27. Its Zep lookback identified a missing storage charge. The correction mentions storage, and only Zep was in the 23:50:43 follow-up. Competitive 19 reopened NEW-1 at 00:02:11. Its Letta lookback identified an ambiguity between the server and CLI versions. The corrected text distinguishes them. Only Letta was in the 00:05:53 follow-up. In both cases the correction started before the finding was formally closed. These were agent actions during review, not proof that retrieving a retained finding later caused the change.

Both teams bound all four outputs to a single research document. In 18 the source ID prefix changed from 01a2b63f-8e37 to 01a2b642-7a69. The attempted mixed specification retained three old IDs. In 19 the common source moved from 01a2b64c-0ce0 to 01a2b64f-46c0. The initial save was rejected. Both then hit a review conflict on Mem0. `repos/task-results.ts:32–42` requires current document revisions. `services/assignment-delivery.ts:223–229` requires every owned result's source set to match its specification. That combination forces re-saving unchanged bodies when a shared source changes. Six of eight new final card revisions were byte-identical to the first delivery. The receipt correctly suppressed unchanged bodies. Requiring valid sources is appropriate. The coupling of source acknowledgement to a new content revision is the avoidable cost. Test independently refreshing source bindings while invalidating review before considering changes to those guards.

**2. Marketing lookbacks reviewed intermediate work.** All 17 completed before the first team receipt. Fifteen of the 17 final revisions were written after the corresponding lookback ended, including every product with a finding. The original generation is deliberately preserved by `services/work-product-lookbacks.ts:90–94`. The stage outcome starts review when a specialist closes work, while the parent still needs independent review and release. For example, the Marketing 23 enterprise page closed at 22:59:25, its review flagged contradictory storage guidance at 23:00:57, and the delivered version was written at 23:07:48. Keeping a historical finding and updating current memory worked. The count of completed lookbacks cannot establish that the final edition was evaluated or that every earlier finding was resolved. Check resolution against the final revision before using an old finding as an open defect. Do not launch a second unconditional review.

**3. Calls continued after closure.** Five closed-source rejections and two memory access denials followed completion of the calling lookback task. See `services/lookback-source.ts:20` and `services/work-product-memory-search.ts:39–43`. Two Marketing 23 writes also failed after handoff. MARKEA-8 attempted to pass storage guidance to MARKEA-6 and MARKEA-13 attempted to reopen MARKEA-5. The latter overlapped task completion. Both target products were later revised, which does not establish that the attempted messages were received. The system should finish necessary follow-up before closing the review. Keep the access checks. The other failures were one unavailable comment reference, one empty patch, four source-related conflicts and six research fetch errors. Total 21 rejected or failed calls out of 3,040.

**4. Long-term results remain untested.** The marketing leads set weekly routines and measures but allowed requests or conversations to qualify alongside signups. These are proposed measures. No customer data was connected. Recurring competitive work was explicitly excluded. The paused run cannot show next-week adaptation or a causal business improvement.

## Per-product chronology and exceptions

The current version column uses the document write timestamp, not the later approval time. The lookback end is the completion timestamp of the linked task. The revision comparison uses the body in the original receipt, not its title.
## m23 · 28 runs

| Product | Producer | Closed | Lookback ended | Current version written | First receipt | Version | Changed since first receipt |
|---|---|---|---|---|---|---|---|
| Replacement copy for hindsight.ai/enterprise | MARKEA-5 | 22:59:25 | 23:00:57 | 23:07:48 | 23:14:41 | 4 | same revision |
| Hindsight or Zep: competitor card | MARKEA-3 | 22:59:47 | 23:00:49 | 23:09:40 | 23:14:41 | 5 | same revision |
| Demo request: questions, routing, tagged links and weekly report | MARKEA-5 | 22:59:25 | 23:00:13 | 23:08:31 | 23:14:41 | 3 | same revision |
| Article draft: Who can read what an agent remembers? | MARKEA-6 | 23:00:15 | 23:02:28 | 23:08:03 | 23:14:41 | 4 | same revision |
| Hindsight or Mem0: competitor card | MARKEA-3 | 22:59:47 | 23:00:48 | 23:10:07 | 23:14:41 | 4 | same revision |
| Hindsight or the memory built into AWS and Google: competitor card | MARKEA-3 | 22:59:47 | 23:01:21 | 23:08:47 | 23:14:41 | 2 | same revision |
| Article draft: A security review of agent memory | MARKEA-6 | 23:00:15 | 23:03:02 | 23:07:35 | 23:14:41 | 3 | same revision |
| Ranked target accounts for Hindsight Enterprise, December 2026 | MARKEA-4 | 23:00:37 | 23:02:30 | 23:04:48 | 23:14:41 | 3 | same revision |
| Messages that help Hindsight users bring it to their company | MARKEA-7 | 23:00:14 | 23:02:21 | 23:12:48 | 23:14:41 | 5 | same revision |

### Rejected and failed calls

- 22:53:15 MARKEA-3 · WebFetch · maxContentLength size of 10485760 exceeded
- 22:53:53 MARKEA-4 · WebFetch · getaddrinfo ENOTFOUND jobs.nextfrontiercapital.com
- 22:55:17 MARKEA-3 · WebFetch · maxContentLength size of 10485760 exceeded
- 23:00:50 MARKEA-11 · read_lookback_source · This review is already closed.
- 23:01:01 MARKEA-8 · add_comment · This run is no longer active for this agent
- 23:02:28 MARKEA-13 · update_task · This run is no longer active for this agent
- 23:03:13 MARKEA-4 · WebFetch · No data for 30s. The site or this network isn't answering.

## m24 · 23 runs

| Product | Producer | Closed | Lookback ended | Current version written | First receipt | Version | Changed since first receipt |
|---|---|---|---|---|---|---|---|
| When a buyer asks "why not Amazon Bedrock AgentCore Memory?" | MARKEA-5 | 23:24:34 | 23:26:44 | 23:27:25 | 23:38:02 | 3 | same revision |
| When a buyer asks "why not Mem0?" | MARKEA-5 | 23:24:34 | 23:25:56 | 23:23:51 | 23:38:02 | 2 | same revision |
| When a buyer asks "why not Zep?" | MARKEA-5 | 23:24:34 | 23:26:13 | 23:36:35 | 23:38:02 | 4 | same revision |
| When a buyer asks "why not build it ourselves on Postgres or a vector database?" | MARKEA-5 | 23:24:34 | 23:26:30 | 23:27:34 | 23:38:02 | 3 | same revision |
| Hindsight Enterprise page: replacement copy | MARKEA-4 | 23:24:52 | 23:26:31 | 23:28:31 | 23:38:02 | 3 | same revision |
| Article: When a user asks to be forgotten, what happens to what the agent already learned? | MARKEA-6 | 23:26:03 | 23:28:03 | 23:31:32 | 23:38:02 | 3 | same revision |
| Target accounts for Hindsight: 18 enterprises ranked by need and timing | MARKEA-3 | 23:27:57 | 23:28:53 | 23:27:45 | 23:38:02 | 2 | same revision |
| Existing users to enterprise conversations: messages, triggers and stop rules | MARKEA-8 | 23:30:22 | 23:32:41 | 23:34:37 | 23:38:02 | 3 | same revision |

### Rejected and failed calls

- 23:22:19 MARKEA-3 · WebFetch · No data for 30s. The site or this network isn't answering.
- 23:23:51 MARKEA-3 · WebFetch · No data for 30s. The site or this network isn't answering.
- 23:26:47 MARKEA-9 · read_lookback_source · This review is already closed.
- 23:28:57 MARKEA-15 · get_work_memory_context · This search requires an active assignment as lead, stage owner or a specialist delegated by the lead.
- 23:31:12 MARKEA-16 · read_lookback_source · Source not found in this review.
- 23:37:55 MARKEA-1 · update_task · Request validation failed

## b18 · 8 runs

| Product | Producer | Closed | Lookback ended | Current version written | First receipt | Version | Changed since first receipt |
|---|---|---|---|---|---|---|---|
| Battlecard: Hindsight vs Mem0 | NEW-1 | 23:47:12 | 23:48:02 | 23:49:34 | 23:47:12 | 4 | same body, new revision |
| Battlecard: Hindsight vs Zep | NEW-1 | 23:47:12 | 23:48:39 | 23:49:42 | 23:47:12 | 4 | body changed |
| Battlecard: Hindsight vs Cognee | NEW-1 | 23:47:12 | 23:48:22 | 23:49:50 | 23:47:12 | 4 | same body, new revision |
| Battlecard: Hindsight vs Letta | NEW-1 | 23:47:12 | 23:48:04 | 23:49:59 | 23:47:12 | 4 | same body, new revision |

### Rejected and failed calls

- 23:48:24 NEW-5 · read_lookback_source · This review is already closed.
- 23:49:08 NEW-1 · set_delivery_spec · Choose distinct, current source revisions from this task.
- 23:49:18 NEW-1 · request_delivery_review · Save the result with the current sources for battlecard-mem0

## b19 · 8 runs

| Product | Producer | Closed | Lookback ended | Current version written | First receipt | Version | Changed since first receipt |
|---|---|---|---|---|---|---|---|
| Beat Mem0 | NEW-1 | 00:00:32 | 00:01:20 | 00:04:18 | 00:00:32 | 4 | same body, new revision |
| Beat Zep | NEW-1 | 00:00:32 | 00:01:54 | 00:04:29 | 00:00:32 | 4 | same body, new revision |
| Beat Letta | NEW-1 | 00:00:32 | 00:02:25 | 00:03:31 | 00:00:32 | 4 | body changed |
| Beat Cognee | NEW-1 | 00:00:32 | 00:01:45 | 00:04:37 | 00:00:32 | 4 | same body, new revision |

### Rejected and failed calls

- 00:01:47 NEW-6 · read_lookback_source · This review is already closed.
- 00:01:49 NEW-6 · get_work_memory_context · This search requires an active assignment as lead, stage owner or a specialist delegated by the lead.
- 00:01:56 NEW-4 · read_lookback_source · This review is already closed.
- 00:03:09 NEW-1 · save_work_product · Choose distinct, current source revisions from this task.
- 00:04:03 NEW-1 · request_delivery_review · Save the result with the current sources for mem0
