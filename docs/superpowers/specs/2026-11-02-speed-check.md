# Speed check after the UX fixes

Date: 2026-11-02. The run happened from 07:05 to 07:43 UTC on branch `team-runs-on-day-one` at 1065ee99. This is the
test at the end of Task 10 of `plans/2026-11-02-ux-fixes.md`. I made one organization, `speed-check`, through the
screens at `localhost:3200` with headless Playwright. I installed "Build your own" on Codex `gpt-6-astra`. I typed the
battlecards brief of the pass tests word for word. I acted as the person until nothing waited and no run was queued or
running. Working files: `scratchpad/p10/`.

## 1. The numbers

From `run_events` and `runs` in the dev database. The Plan From A Brief and Paperclip HIN columns come from section 7a
of `2026-11-02-ux-friction.md`. I ran the same script on Plan From A Brief to check that it counts the same way.

| | Speed check | Plan From A Brief | Plan From A Brief 2 | Paperclip HIN |
| --- | --- | --- | --- | --- |
| Model | Codex, `gpt-6-astra` | Codex, `gpt-6-astra` | Codex, `gpt-6-astra` | Claude Code, `claude-opus-5` |
| Runs | 19, 0 failed | 32, 1 failed | 22, 0 failed | 18, 7 failed in a restart |
| Brief to three accepted cards | 33 min 9 s | 54 min 52 s | 41 min 16 s | 58 min, with about 4 min lost to a restart |
| Tool calls | 340 | 943 | 608 | 527 |
| Web research | 56 (16%) | 108 (11%) | 58 (10%) | 282 (54%) |
| Platform reads | 122 (36%) | 547 (58%) | 301 (50%) | 103 (20%), reads and writes |
| Platform writes | 161 (47%) | 288 (31%) | 248 (41%) | in the line above |
| `get_document` on another task | 35 | 172 | 96 | not measured |
| `get_document` on the plan or the answers | 10 | 51 | 40 | |
| `get_task_context` on another task | 38 | 155 | 66 | |
| `get_task_context` in a run with no task | 0 | 51 | 25 | |
| Timer runs | 0 | 4 to 6, 20 to 22 min | 3, 4.4 min | 0 |
| Most runs of one agent at the same time | 3 (Battlecard Researcher) | 1 | 1 | 5 (the Researcher) |
| Sessions | 7 in 19 runs | 30 in 32 runs | 17 in 22 runs | resumed on the same task |

How I counted. A web call is a tool whose name starts with `web_`, or `WebFetch` or `WebSearch`. A platform read is a
`hos_` tool whose name starts with `get_`, `list_` or `read_`, or `hos_inbox` or `hos_me`. Every other `hos_` tool is a
write. My script gives Plan From A Brief 550 reads and 281 writes. Section 7 of the friction file says 547 and 288. The
web count and the total are the same. My script counts 4 timer runs in Plan From A Brief; the friction file says 6.

The speed check is 8 min faster than Plan From A Brief 2 and 22 min faster than Plan From A Brief. It makes 64% fewer
tool calls than Plan From A Brief. Fetches of other tasks fell from 327 to 73. Web research is 16% of the calls.
Paperclip spends 54% on the web. Platform calls are still 83% of the calls.

Where the 33 minutes went:

| Time (UTC) | Event |
| --- | --- |
| 07:06:14 | Install. Team lead hired. One setup question. |
| 07:08:21 | Me: the brief. "Write the plan" starts. |
| 07:10:27 | Plan revision 2 sent for approval. |
| 07:11:09 | Me: accept. |
| 07:12:16 | Hires: Battlecard Researcher, Evidence Reviewer. |
| 07:12:37 to 07:14:23 | Result task SPEEDC-3. Under it: one research task per competitor (SPEEDC-4, 5, 6) and one check task (SPEEDC-7). |
| 07:13:49 | The Researcher starts all three research tasks at once. |
| 07:15:46 to 07:15:52 | Me: accept the 5 proposed rules in Settings. |
| 07:18:03 to 07:19:23 | Three drafts done. The check starts at 07:18:56. |
| 07:21:55 | The Reviewer reopens Mem0 and Letta. The Researcher fixes both at once. |
| 07:27:23 | The check passes all three. Then nothing runs. See fault F1. |
| 07:30:03 | Me: Wake on the Team lead's page. |
| 07:31:22 | Three cards held for my approval. |
| 07:32:16, 07:32:24 | Me: approve Mem0 and Letta. |
| 07:32:48 | Me: send back Zep. |
| 07:40:54 | Reworked Zep card held. |
| 07:41:30 | Me: approve Zep. Three cards accepted. |
| 07:42:56 | Idle. 0 pending requests, 0 queued or running runs. |

The stall cost 2 min 40 s, the time until I pressed Wake. The Zep send-back cost 8 min 6 s.

## 2. The checks

| Check | Result | Evidence |
| --- | --- | --- |
| "Working now" dot in the menu | Pass | The menu link reads "Battlecard Researcher, working now" with a green dot while it runs. The Evidence Reviewer had no dot while idle. Screenshot `t3-board-All-tasks.png`. |
| "After SPEEDC-n" on waiting cards | Pass, with a fault | SPEEDC-3 showed "After SPEEDC-4, SPEEDC-5, SPEEDC-6, SPEEDC-7". SPEEDC-7 showed only "After SPEEDC-4". It waited on 4, 5 and 6. See F2. |
| No false "Blocked" | Pass | The Blocked chip showed 0 in every capture. No card said Blocked. Waiting cards sat in To do. |
| Work under a task for the result | Pass | SPEEDC-3 "Three Hindsight battlecards against Mem0, Zep and Letta" holds SPEEDC-4 to SPEEDC-10. Nothing hangs under "Write the plan". |
| No standing task | Pass | The organization has 10 tasks. None is a standing task. |
| Function and team take the plan's name | Pass, with a fault | Both became "Sales Battlecards" at acceptance, 07:11:09. The addresses keep `new-team` and `new-team-team`. The approval request said "Accept the plan of New team". See F3. |
| An agent runs more than one task (Task 10) | Pass | The Researcher ran SPEEDC-4, 5 and 6 together from 07:13:49. Its page listed all three under "Now". `maxConcurrentRuns` is 5. |
| No timer runs (Task 10) | Pass | `heartbeat.enabled` is false on all 3 agents. 0 timer runs. The agent page says "Check-ins Off". |
| Fewer tasks per deliverable (Task 10) | Pass | One research-and-write task per competitor, one check for all three. Plan From A Brief used 9 tasks for 3 cards. |
| The person is never left with a stalled team | Fail | F1. |

Screenshots in `scratchpad/p10/`: `t1` to `t7-final`, each with `-dashboard`, `-board`, `-board-All-tasks`,
`-board-By-lane` and one `-agent-` file per agent. `t2` and `t4` show agents at work. `t5-stalled` shows the stall.
`review-8`, `review-9`, `review-9b` and `review-10` show the cards.

## 3. Faults found

**F1. A parent task does not wake when a reopened child finishes again.** At 07:27:23 SPEEDC-7 passed all three cards.
SPEEDC-3 went to To do. No wake was made. The wake key is `dependency_cleared:{agent}:{task}:{blocker}`. SPEEDC-7 had
cleared SPEEDC-3 once at 07:24:09, so the second clearance had the same key and made no wake. The dashboard said
"Nothing waits on you" and showed no cause. A person would wait forever. I pressed Wake on the Team lead's page. That is
1 recovery action.

**F2. "After" names only part of the blockers.** `tasks.blocked_reason_params` for SPEEDC-7 held "SPEEDC-4". The
`task_blockers` row held "SPEEDC-4, SPEEDC-6". `task_relations` holds 4, 5 and 6.

**F3. The name comes late.** The plan request said "New team". The team and the function keep the old address.

**F4. Accepted rules leave their proposed rows.** 5 rows stay `proposed` beside 5 `active` copies. Pass test two
recorded the same fault (M4).

**F5. Writes are now the largest share.** 161 writes (47%), of which 36 are `hos_report_progress`, 22
`hos_upsert_document`, 21 `hos_update_task` and 21 `hos_add_comment`.

## 4. The cards

| Card | Words on the page | My decision |
| --- | --- | --- |
| Mem0 | 796 | Approved first pass. Graph and temporal ranking are in Mem0 Platform, not OSS. Loss: a local Python app that cannot run a daemon. |
| Zep | 816, then 933 | Sent back once. The first card said "Hindsight parity remains unconfirmed" for time fields. Hindsight documents `occurred_start`, `occurred_end`, `mentioned_at` and `created_at`. The rework puts them beside Zep's four fields and states the loss. Approved. |
| Letta | 747 | Approved first pass. Win: combined retrieval against default MemFS. Loss: no supplied agent runtime. |

Word counts include the page around the card.

## 5. What this run did not do

- I did not run Paperclip. Its column comes from section 7a.
- I did not check the claims in the cards against their sources.
- I did not compare the cards with Paperclip's run-five cards line by line.
- I did not fix F1 to F5.
- I measured one run. Agent choices change from run to run.
- I used headless Playwright, not the Chrome extension.
