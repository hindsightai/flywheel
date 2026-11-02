# Part 9 pass test, run two: after five fixes

Date: written 2026-11-01 (local). The run happened on 2026-11-02 from 03:41 to 04:26 UTC. I repeated the method of
`2026-11-02-part-nine-pass-test.md`. I walked the screens in two new browser tabs as the person. I read the database,
the server log and the code only to measure. Paperclip's side is the same as in run one: company HIN and the run-five
cards. Working files: `scratchpad/p9b/`.

## 1. The result

**Part 9 pass line: fail, by one card.** The catalog organization passes all four parts. The brief organization passes
three parts. Its Mem0 card is weaker than Paperclip's run-five Mem0 card.

| Part of the pass line | Catalog org (`plan-from-catalog-2`) | Brief org (`plan-from-a-brief-2`) |
| --- | --- | --- |
| A plan the person accepts | Pass. One send-back, fixed in 28 s. | Pass. Accepted first time. |
| Hires with charters for the job | Pass. Watcher and Writer, after acceptance. | Pass. Battlecard writer and Evidence checker, after acceptance. |
| One task per subject | Pass. Each task names its own probes. | Pass. Each task names its own probes. |
| Cards match or beat Paperclip run five | Pass. Even on Mem0, better on Zep and Letta. | Fail. Worse on Mem0, even on Zep and Letta. |

**The five fixes: all pass.**

| Fix | Result | Evidence |
| --- | --- | --- |
| 1. Every hire runs on the lead's harness and model. Research roles read the web. 0 recovery actions. | Pass | All 4 hires are `codex_local`, `gpt-6-astra`. B's lead hired without a role key, the path that failed in run one. 51 of 51 runs on `gpt-6-astra`. Watcher 26 web steps, B writer 28, B checker 23. I made 0 changes on a Harness page. |
| 2. No lead asks the person for a deliverable type ID. | Pass | A's Analyst wrote `deliverableTypeId 01a19a59-aae6-…` into each filing task. The Writer filed 3 cards with no refusal. No request to the person named a type ID. |
| 3. No plan refusal for a section with only `###` subheadings. | Pass | B's revision 2 has 3 `###` subheadings and no text above them under "The process for each measure". It went for approval on the first try. A used bold lines, so A did not test the fix. |
| 4. No 500 from `set_dependencies`. | Pass | B called `set_dependencies` 4 times. All 4 succeeded. A made no call. `server.log` from line 41,268 to 41,575 holds 0 error lines and 0 deadlocks. |
| 5. Each subject's task names what to probe. | Pass | Quotes in section 5. The Zep tasks name fact validity in both organizations. |

| Competitor | Paperclip run five | Catalog org, run two | Brief org, run two | Run one, for reference | Verdict |
| --- | --- | --- | --- | --- | --- |
| Mem0 | Win: graph traversal and temporal search against Mem0 OSS v3. Loss: vector database choice. 3 questions, a buyer test. 430 words. | Win: graph retrieval inside a self-hosted product. "Current Mem0 OSS removes external graph-store integration." Loss: Qdrant or Pinecone. 2 questions, 6 tests. 785 words. Approved first pass. | No win section. Positioning: reflect returns answers with citations. Loss: local Python with no daemon. It cites `embedded.py` at v1.1.0 and Mem0 `main.py` at v2.2.1. 4 questions, no test. 454 words. Approved first pass. | A: timestamp win, 773 words. B: graph win, 509 words. | A even with Paperclip. B worse than Paperclip and worse than its run one. |
| Zep | Soft win. Loss: Zep's four-timestamp fact contract. 414 words. | Win: observations without Zep's Flex Plus plan. Losses: validity records against managed Zep v4, Graphiti databases, retrieval charges. Both sides' time fields cited. 556 words after one send-back. | Soft win: reflect. Loss: managed Zep v4 searches invalidated edges by validity and `expired_at`. Second loss: Neo4j. Both sides' time fields in a table. 615 words after one send-back. | A: 1,509 words after a send-back. B: entity-link loss. | A beats Paperclip. B even with Paperclip. |
| Letta | No win. Losses: the complete runtime, Git memory files. 5 questions. 592 words. | Win: semantic recall against MemFS, which needs QMD. Loss: direct edits of lesson files. Runtime in the buyer decision. 746 words. Approved first pass. | No win section. The QMD difference is a table row. Loss: a complete local runtime. 455 words. Approved first pass. | Both: same QMD win. B named both losses. | A beats Paperclip. B even with Paperclip, worse than its run one. |

I approved B's Mem0 card because it broke no rule of the brief. Read against Paperclip's card, it gives the seller no
win. Paperclip's card gives the graph win against Mem0 OSS v3.

## 2. What ran

| | Catalog org | Brief org |
| --- | --- | --- |
| Name, slug | "Plan From Catalog 2", `plan-from-catalog-2` | "Plan From A Brief 2", `plan-from-a-brief-2` |
| Entry | "Watch competitors and keep battlecards current" | "Build your own" (`start-from-nothing`) |
| Harness | Codex 0.166.0, `gpt-6-astra` picked on the catalog page | Same |
| Install hired | Analyst only | Team lead only |
| Runs | 29, all `gpt-6-astra`, 0 failed | 22, all `gpt-6-astra`, 0 failed |

Branch `team-runs-on-day-one` at abeddf53. The dev server reloaded the five fixes at 20:36 local. I touched no other
organization. My setup answers and the brief were the same words as in run one. I declined Slack and Notion.

### Timeline (UTC)

| Time | Catalog org (A) | Brief org (B) |
| --- | --- | --- |
| 03:41:18 / 03:41:39 | Organization created | Organization created |
| 03:42:10 / 03:42:40 | Install. Analyst hired. Four setup requests. | Install. Team lead hired. One setup request. |
| 03:42:57 | | Me: the brief. "Write the plan" starts. |
| 03:44:05 | Me: last setup answer. "Write the plan" starts. | |
| 03:44:36 | | Plan revision 2 sent for approval. |
| 03:45:29 | | Me: accept. Then 5 rules. |
| 03:45:51 | Plan revision 2 sent for approval. | |
| 03:46:13 | | Hires: Battlecard writer, Evidence checker. |
| 03:46:34 | Me: ask for a change (the Analyst's run starts). Then 4 rules. | |
| 03:47:02 | Plan revision 3 fixes my note. | |
| 03:47:42 | Me: accept revision 3. | |
| 03:47:30 to 03:48:52 | | 9 subtasks: 3 drafts, 3 checks, 3 releases. |
| 03:49:06 | Hires: Watcher, Writer. | |
| 03:50:30 to 03:52:21 | Three filing tasks. Writer files the three cards. | |
| 03:56:17 | Mem0 card held. Me: approve at 03:56:57. | |
| 04:04:52 | Zep card held. Me: send back at 04:06:15. | Mem0 card held at 04:04:53. Me: approve at 04:05:51. |
| 04:06:28 | Letta card held. Me: approve at 04:06:56. | |
| 04:09:39 | | Letta card held. Me: approve at 04:10:16. |
| 04:10:06 | Reworked Zep card held. Me: approve at 04:12:40. | |
| 04:14:28 | | Zep card held. Me: send back at 04:15:07. |
| 04:23:43 | | Reworked Zep card held. Me: approve at 04:24:13. |
| 04:25:44 | Idle. Nothing waits. | Idle. Nothing waits. |

## 3. Item 1: the plan

Both leads wrote the plan before any hire or task. Both used the six headings. Copies: `scratchpad/p9b/plan-*.md`.

| Section | Paperclip HIN (5,013 characters) | Catalog org, revision 3 (8,150) | Brief org, revision 2 (8,273) |
| --- | --- | --- | --- |
| Goal and measure | No number. | "published cards approved without changes, divided by published cards" | "battlecards delivered to the person after approval. The target is three." |
| Breakdown | None. | "Main measure = (V / P) × (U / V) = U / P." Coverage and claim confirmation tracked apart. | "Delivered battlecards = drafted battlecards × verification pass rate × release rate." |
| Processes | Steps with an owner. | Three. Each names owner, deliverable and cadence: "check changes twice weekly", one refresh a week. | Three, under `###`. Each names owner and trigger: "Run whenever a draft or corrected draft arrives." |
| Source rule | "Docs and code outrank the homepage." | "Prefer public documentation, changelogs, and source code over marketing pages." | "Start with each product's official documentation, public repository, and release documentation." |
| Team with reasons | Researcher, Verifier. | Watcher researches, Writer writes, "Analyst independently checks the cited evidence." | Writer researches and writes. "Evidence checker exists to check every claim independently." |
| Per-subject work | Each task with its own probes. | "Then file subject-specific work using each competitor's public sources." | "Make each task specific through public source inspection before assignment." |
| Our own side | Baseline once, for all cards. | Per card: "Read Hindsight documentation first". No shared baseline. | Per card: "Check the same comparison points for Hindsight and the competitor." No shared baseline. |
| Asks to accept | "Nothing is hired until you accept this plan." | "Nobody is hired before the person accepts this plan." | "Hire the writer and checker only after the person accepts the plan." |

Both plans beat HIN's on the measure and the processes. Both now tell the lead to make each subject's task specific.
Neither baselines Hindsight once, as HIN did.

The catalog lead wrote the same ambiguous sentence as in run one: "Missing documentation proves no capability
difference." The catalog draft does not contain it. I sent the same note as in run one. Revision 3 says: "Do not infer
that a product has or lacks a capability when its documentation does not address that capability." It also says
"Writer does not use that gap to claim a win, a loss, or equal capability." I accepted it.

After acceptance the brief lead revised its plan 10 more times, each with a reason. Revision 10: "The person requests a
managed Zep v4 memory disadvantage. L1 omitted Hindsight's documented time fields." The catalog lead revised twice
more. Revision 5: "PLANFR-12's recorded review requests about 600 words and direct Hindsight temporal research."

## 4. Item 2: the hires and their charters

Nothing was hired before acceptance.

| Org | Accepted | Hires | Harness on the agents page |
| --- | --- | --- | --- |
| Catalog | 03:47:42.16 | Watcher 03:49:06 (`watcher`), Writer 03:49:06 (`writer`) | `gpt-6-astra · codex_local` |
| Brief | 03:45:29.28 | Battlecard writer 03:46:13, Evidence checker 03:46:13, no role key | `gpt-6-astra · codex_local` |

B's lead first hired with role keys "researcher" and "qa". The server refused both: "No role called researcher in your
team's plan. The plan suggests: no role." It hired again 21 seconds later without a role key. In run one that path gave
Claude Code. Now it gave the lead's Codex harness, model and effort.

The Codex adapter has no web access toggle. The hires' harness config holds no `webAccess` key. Codex gives every
agent its own `web_search`. Web access is proven by the web steps in section 6.

Copies: `scratchpad/p9b/charters.md`.

| Hire | Characters at hire | Source rule | Independence |
| --- | --- | --- | --- |
| A Watcher | 1,514 | "Prefer public documentation, changelogs, and source code over marketing pages." | "Do not write the seller card or sign off your own evidence." |
| A Writer | 1,613 | "Use Watcher's public evidence, never memory or unsupported comparisons." | "You cannot sign off your own card." |
| B Battlecard writer | 740 | "Trust official documentation, public repositories, and release documentation first." | "Send finished drafts for independent checking." |
| B Evidence checker | 707 | "Trust official documentation and public code first." | "Apply the same evidence standard to Hindsight disadvantages." |

Every charter names Mem0, Zep and Letta and carries the source rule. Both A charters carry the plan's gap rule: "A
documentation gap cannot support a win, loss, or equality claim." At the end, A's Writer charter is 2,488 characters
and B's checker charter is 1,483. Both grew during the work.

## 5. Item 3: the tasks

| | Paperclip HIN | Catalog org | Brief org |
| --- | --- | --- | --- |
| Task per subject | HIN-3 to HIN-7 | Filing tasks PLANFR-7, 8, 9 carry a research brief each; cards PLANFR-10, 12, 13 | Drafts PLANFR-4, 5, 6; checks 7, 8, 9; releases 10, 11, 12 |
| Written for that subject | Yes | Yes | Yes |
| Verification | HIN-8 for the Verifier | The card's Review stage, owned by the Analyst | A check task per subject for the Evidence checker |

The probe lines, word for word. Full texts: `scratchpad/p9b/tasks-*-0351.md`.

- A Mem0: "Probe temporal search, built-in graph memory, storage choices, and deployment effort." "Do not reuse an old
  claim that Mem0 only supports vector search or requires a separate graph database."
- A Zep: "Probe temporal fact invalidation, graph retrieval, context assembly, and deployment responsibility."
- A Letta: "Probe editable memory, memory version history, background consolidation, and integration into an existing
  agent." "Resolve a concrete source conflict: the memory page shows /remember, while changelog 0.32.14 says it was
  removed."
- B Mem0: "Probe Mem0 library deployment separately from its server and hosted platform." "Do not assume Hindsight
  requires a remote server."
- B Zep: "Separate managed Zep from open-source Graphiti." "Probe temporal fact validity, changed relationships,
  retrieval, governance, and deployment responsibilities."
- B Letta: "Probe persistent agent identity, conversations, memory ownership, and execution responsibilities."
  "Investigate where Letta better serves a buyer who wants a complete agent runtime."

Each task also names its own start pages. The lead opened pages before it filed the tasks: A's Analyst made 5 web
steps between 03:48:08 and 03:50:30, B's lead 3 between 03:46:04 and 03:46:56. A browse step returns several pages.
The texts differ in more than the name. The shared lines are the brief's limits and the hand-off.

Both first Zep drafts still missed Hindsight's own time fields, though both tasks named fact validity. A's draft said
"Hindsight's equivalent four-field validity contract … remain unverified." B's draft had a validity loss. B's checker
rejected it, and the lead's correction task said: "State that these sources establish neither equivalent controls nor
a comparative disadvantage." My send-backs put the comparison back on both cards.

In A, the Writer made every edit to card text. The Analyst reviewed and opened correction tasks. The reviewer wrote no
card.

## 6. Item 4: what each agent read

From `run_events` web steps. Copies: `scratchpad/p9b/web-*.txt`, `pages-*.txt`.

| | Catalog org | Brief org |
| --- | --- | --- |
| Web steps | 60: Analyst 30, Watcher 26, Writer 4 | 58: writer 28, checker 23, lead 7 |
| Typed searches | 0 | 0 |
| Distinct pages | 63 | 51 |
| Documentation | 44 | 36 |
| Repository, source code | 7 | 12, including `embedded.py` at v1.1.0 and Mem0 `main.py` at v2.2.1 |
| Changelogs, releases | 4 | 2 |
| Pricing or billing | 7 | 0 |
| Home pages | 1: `hindsight.vectorize.io/`, the documentation start page | Same |
| Blog | 0 | 0 |

Both teams read documentation and code. Neither opened a marketing page or a blog. Each lead read pages on the
subjects before it filed their tasks. In run one, the leads filed templates.

## 7. Item 5: the cards, card by card

Copies: `scratchpad/p9b/{A,B}-*.md`. The table at the top gives the verdicts.

| | Paperclip | A | B |
| --- | --- | --- | --- |
| Words (Mem0 / Zep / Letta) | 430 / 414 / 592 | 785 / 556 / 746 | 454 / 615 / 455 |
| Unique links (Mem0 / Zep / Letta) | 6 / 8 / 8 | 6 / 8 / 8 | 15 / 16 / 15 |
| A "where Hindsight wins" section | Mem0, Zep | All three | None |
| Buyer test | Each card | "What to test", 4 to 7 per card | One "suggested next step" line |
| Customer or roadmap claims | None | None | None |

**Mem0.** A gives Paperclip's win: "Current Mem0 OSS removes external graph-store integration and places graph memory in
Mem0 Platform." A gives Paperclip's loss: Qdrant or Pinecone. A adds a test plan. B has no win. Its table puts both
products' retrieval side by side, but never says Mem0 OSS v3 dropped graph memory. B's loss is new and sourced in code:
"Hindsight starts a separate local daemon and uses HTTP." B's run-one card had the graph win.

**Zep.** My A note began: "section 6 says Hindsight's equivalent of Zep's four validity timestamps 'remains
unverified'. That is our own product." It also asked to cut 1,279 words to about 600. The rework is 556 words. It maps
`occurred_start`, `occurred_end`, `mentioned_at` and `created_at` against Zep's four fields. It states: "Hindsight loses
fit for applications requiring separate validity and invalidation timelines." My B note began: "Scope S1 compares
Hindsight Cloud with managed Zep v4. The only loss is against self-hosted Graphiti with Neo4j." B's rework adds: "Hindsight
Cloud loses when buyers must search invalidated relationships by validity and system invalidation dates."

**Letta.** A has the QMD win and a new loss: "Hindsight observations lose when you require direct lesson edits instead
of source-fact correction." B names the runtime loss and leaves Git memory as a table row.

**Checked claims.** I fetched each page on 2026-11-02.

| Org | Claim | Page | Result |
| --- | --- | --- | --- |
| A | Hindsight has no generic storage abstraction; Oracle AI Database is the enterprise alternative. | `hindsight.vectorize.io/developer/storage` | Match: "Hindsight does not abstract storage behind a generic interface." |
| A | Mem0 OSS removed graph memory; it is a Platform feature. | `docs.mem0.ai/migration/oss-v2-to-v3`, `/open-source/configuration` | Match: "The external graph store integration is removed from OSS". |
| A | Mem0 OSS Python lists Qdrant and Pinecone. | `docs.mem0.ai/open-source/configuration` | Match. |
| A | Zep observations need Flex Plus or Enterprise. | `help.getzep.com/observations` | Match: "Available to Flex Plus and Enterprise customers." |
| A | Zep retrieval and storage cost zero credits. | `getzep.com/pricing` | Match: "0 credits for retrieval, storage, threads, users, and graph storage." Run one rated this partial; the page now says it. |
| A | Hindsight time fields are `occurred_start`, `occurred_end`, `mentioned_at`, `created_at`. | `hindsight.vectorize.io/developer/api/memories` | Match. |
| A | A PATCH on a Hindsight observation returns 400. | Same page | Match: "A PATCH on an observation returns 400." |
| B | `hindsight-all` runs a local daemon with embedded PostgreSQL. | `hindsight.vectorize.io/sdks/hindsight-all` | Match. |
| B | Mem0 `Memory()` defaults to local Qdrant and SQLite. | `docs.mem0.ai/open-source/overview` | Match: "Local Qdrant at /tmp/qdrant", "SQLite at ~/.mem0/history.db". |
| B | Letta App Server runs the agent harness as a service. | `docs.letta.com/self-hosting/app-server` | Match. |
| B | Zep edge search filters on `valid_at`, `invalid_at`, `created_at`, `expired_at`. | `help.getzep.com/searching-the-graph` | Match. |

## 8. Item 6: mechanics that got in the way

**M1. Review does not go back to Drafted.** A's Analyst tried twice: "Review does not lead to Drafted". It opened a
correction task for the Writer each time instead (PLANFR-14, PLANFR-15).

**M2. The checker can remove a true loss.** B's checker rejected a Zep loss because the draft did not cite Hindsight's
side. The fix removed the loss in place of adding the source. The person had to ask for it back.

**M3. A plan's suggested role does not count.** B's plan says "Suggested role: researcher". The server still answered
"The plan suggests: no role." The fallback hire now works, so this costs one refused call.

**M4. Smaller, all seen in run one.** "That stage is not one of the stages of Build your own. Its stages are ." 3
times in B. `supervision:read` or `supervision:act` refused: 2 in A, 7 in B. "No task in this run; pass taskId": 3 in
each. `hos_declare_measure` "Too big": 2 in B. Rule rows with status `proposed` stay after acceptance: 4 in A, 5 in B.

The approval holds, 4 per org, are the rule doing its job. I do not count them as refusals.

## 9. Item 7: counts

| | Catalog org | Brief org | Run one (A / B) | Paperclip run five |
| --- | --- | --- | --- | --- |
| Decisions the product asked for | 14: 4 setup, 2 plan, 4 rules, 4 cards | 11: 1 setup, 1 plan, 5 rules, 4 cards | 16 / 11 | 6 |
| Send-backs among them | 2: the plan, the Zep card | 1: the Zep card | 2 / 1 | 1 |
| Recovery actions | 0 | 0 | 0 / 3 | 1 |
| Failed runs | 0 of 29 | 0 of 22 | 0 of 40 / 1 of 32 | 0 of 8 |
| Runs off `gpt-6-astra` | 0 | 0 | 0 / 1 | |
| Refused tool calls | 12 | 24 | 20 / 15 | |
| Plan accepted | 5 min 32 s from install; 3 min 37 s from the last setup answer | 2 min 32 s from the brief | 7 min 16 s / 2 min 31 s | |
| Three accepted cards | 30 min 30 s from install | 41 min 16 s from the brief | 43 min 12 s / 54 min 52 s | 7 min 56 s |

Both organizations finished 13 minutes faster than in run one. Hotsauce still takes 4 to 5 times as long as Paperclip.
The Zep send-backs cost 4 min 51 s in A (04:06:15 to the rework at 04:10:06) and 8 min 36 s in B (04:15:07 to 04:23:43).

## 10. Proof that nothing waits on the person

At 04:25:44 UTC, from the database, for both organizations:

- `task_interactions` with status `pending`: 0.
- `runs` queued or running: 0.
- Open tasks: PLANFR-1 in each, the standing task in the backlog.
- Cards: 3 done in each. Each `approve` request is `accepted`.

Both team dashboards show "Waiting on you 0", "Nothing waits on you" and "Published this week 3".

## 11. What this run did not do

- I did not run Paperclip. Its column comes from HIN and run five as recorded on 2026-11-01.
- I did not send back B's Mem0 or Letta card. Both broke no rule of the brief. Both give the seller no win.
- I checked 11 claims. I did not check every claim.
- A did not exercise fix 3, and A made no `set_dependencies` call. Fix 4 rests on 4 calls in B.
- I did not prove that a hire's web access comes from the hire fix. On Codex every agent reads the web.
- I did not fix any fault. Both organizations stay up for review. I left run one's organizations alone.

Artifacts: `scratchpad/p9b/` holds the plans, charters, task texts, cards, web steps, refusals, fetched pages and the
state scripts. The scratchpad is
`/private/tmp/claude-501/-Users-christopher-repos-hindsight-os/86f0dfbc-a254-43dc-889e-99f6e6dd7aaf/scratchpad/`.
