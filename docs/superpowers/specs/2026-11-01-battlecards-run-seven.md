# Battlecards, run seven: Hotsauce after the run-six fixes

Date: 2026-11-01. Hotsauce ran from 22:29 to 23:04 UTC. Written from a live run through the screens in one browser
tab. The database, the Hindsight bank and the Codex session files were read only to measure. This run checks the Part 8
pass line of `docs/superpowers/plans/2026-10-31-teams-that-learn.md` and the twelve faults of run six.

**The job.** The same job as runs three, five and six. Three battlecards for Hindsight, the open-source agent memory
product by Vectorize, against Mem0, Zep and Letta. Public sources only. No connectors. Every claim carries its URL and
read date. No claims about customers or roadmap. Say plainly where Hindsight loses.

**What we evaluate.** The Part 8 pass line, each run-six fault, the counts against runs five and six, card quality
against Paperclip run five, and the memory test of run six.

**What ran.**

| | Hotsauce run seven | Hotsauce run six | Paperclip run five |
| --- | --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at 54fa3562 | same branch at 4afe7217 | `localhost:3100` |
| Organization | "Battlecards Run Seven", slug `battlecards-run-seven`, new | `battlecards-run-six` | `BATA` |
| Harness | Codex 0.166.0, `gpt-6-astra` | Codex 0.166.0, `gpt-6-astra` | Codex, subscription |
| Agents | 3: Watcher, Writer, Analyst | 3 | 1 |
| How the job was given | Two typed setup answers, two declined connections | the same | One paragraph |

The catalog page says "Under Codex every role runs gpt-6-astra". I kept the default. All 29 runs have `runs.model` and
`runs.usage.model` equal to `gpt-6-astra`. I did not touch any other organization.

## 1. The timeline

All times UTC. Times come from the database where it holds them, and from my clock for my clicks.

| Time | What happened |
| --- | --- |
| 22:29:15 | Me: the switcher, "Create an organization", "Battlecards Run Seven". The catalog opens. |
| 22:29:50 | Me: search "competitors", open the entry, pick Codex (default `gpt-6-astra`), "Build this team". Four setup tasks wait: BATTLE-2 to BATTLE-5. |
| 22:30:22 | Me: type the first answer on BATTLE-2, "Save the answer". |
| 22:30:40 | Me: type the second answer on BATTLE-3. |
| 22:30:48 | Me: decline Slack (BATTLE-4). |
| 22:30:57 | Me: decline Notion (BATTLE-5). Watcher (BATTLE-6), Writer (BATTLE-7) and Analyst (BATTLE-8) start in the same second. |
| 22:31:16 | The Writer files BATTLE-10 Mem0, BATTLE-11 Zep and BATTLE-12 Letta under BATTLE-7. Each has one field, `competitor`, and a short brief. Each starts in Watched with the Watcher. |
| 22:31:39 | The Analyst writes mission revision 2. At 22:31:46 it proposes 5 rules, each with a reason. |
| 22:32:01 | The stale card sweep (BATTLE-9) runs. At 22:32:34 it closes with no request to me. |
| 22:32:11 | The Watcher writes `public-page-baseline` on each card. At 22:32:26 it moves all three to Drafted. |
| 22:33:19 | The Writer moves Mem0 to Review. Zep at 22:34:24, after one refused stage name. Letta at 22:35:31. |
| 22:34:04 | The Analyst signs Mem0 off to Published. Zep at 22:35:20. Letta at 22:36:18, from a timer run. |
| 22:35:06 | Me: accept the 5 proposed rules, by 22:35:20. |
| 22:35:43 | "Send out the battlecard: BATTLE-10". Zep at 22:36:09, Letta at 22:36:45. |
| 22:37:19 | Me: send Zep back with a note (section 6). The card returns to Drafted. The Writer wakes in the same second. |
| 22:37:41 | Me: approve Mem0. |
| 22:38:09 | Me: approve Letta. |
| 22:38:47 | The Writer moves the reworked Zep card to Review. The Analyst's wake is refused: `task_locked`, held by the Writer's checkout from the 22:36:09 run. |
| 22:40:15 | An Analyst timer run takes the card. It signs Zep off at 22:41:17. The Writer's wake is refused the same way. |
| 22:45:15 | A Writer timer run takes the card and asks me again at 22:45:34. |
| 22:46:14 | Me: approve the reworked Zep card. Three cards accepted. |
| 22:47:32 | The look-back on BATTLE-11 by the Writer. The Writer adds "Check a claimed win before drafting" to its charter. |
| 22:50:33 | Me: a comment on the done task BATTLE-12: "Refresh the Letta battlecard. Read the Letta and Hindsight pages again and update what changed." BATTLE-12 opens again and the Writer wakes in the same second. |
| 22:50:52 | The Writer files BATTLE-13 for the Watcher with `forStage: "Watched"`. The Watcher files BATTLE-14 and BATTLE-15 for the Writer at 22:52:14. Each child ends in `in_review`. Nobody wakes for them. |
| 22:55:15 | An Analyst timer run reviews the children and files BATTLE-16. BATTLE-16 also ends in `in_review`. |
| 23:00:15 | An Analyst timer run reviews BATTLE-16. At 23:01:34 the Writer asks me to send the refreshed Letta card out. |
| 23:03:59 | Me: approve. Published work shows 3 cards. |
| 23:10:32 | Nothing waits on the person. 0 pending requests. 0 runs queued or running. The only open task is BATTLE-1, the standing task in the backlog. |

| | Hotsauce run seven | Hotsauce run six | Hotsauce run five | Paperclip run five |
| --- | --- | --- | --- | --- |
| Time from start to setup done | 1 min 42 s (22:29:15 to 22:30:57) | 1 min 57 s | 3 min 42 s | Not comparable (a 34-minute sign-in) |
| Time from setup done to three cards filed | 19 s (to 22:31:16) | 1 min 38 s | 1 min 38 s | 5 min 7 s |
| Time to three cards the person accepts | 15 min 17 s from setup (22:46:14) | 10 min 4 s | 8 min 13 s | 7 min 56 s from the brief |
| Rework rounds for one send-back | 1 round, 8 min 55 s (22:37:19 to 22:46:14), of which 5 min 21 s waited on a stale lock | 1 round, 2 min 49 s | 3 rounds, 3 min 13 s | 1 round, 69 s |
| Actions the product asked for | 14: 2 answers, 2 declines, 5 rule proposals, 4 decisions on 3 card requests (2 approves, 1 send-back, 1 approve after rework), 1 approval after my refresh | 15 | 15 | 6 |
| Recovery actions the product did not ask for | 0 | 0 | 4 | 1 |
| Other actions I chose | 1 refresh comment, to test memory | 1 refresh comment | 1 rule change, 1 refresh task | 1 send-back comment, 1 refresh task |
| Failed runs | 0 of 29 | 0 of 25 | 0 of 22 | 0 of 8 |

The first pass was fast. All three cards waited on me 6 min 48 s after setup, against 7 min 37 s in run six. The time
to three accepted cards is longer because of the rework. A run's task checkout outlives the run, and the next stage
owner's wake is refused until a timer run takes the card (section 8, fault N1). That cost 5 min 21 s.

## 2. Does the work happen on its own

Yes. After setup the team wrote the mission, proposed my five limits as rules, filed three cards, researched them,
drafted, reviewed, and asked me to send each one out. The sweep with nothing to sweep asked me nothing.

My send-back returned Zep to Drafted. The Writer reworked it, the Analyst signed it off, and the Writer asked me again.
My comment on the done Letta task opened it again and woke the Writer. The refresh used four child tasks across three
agents. Two of those children waited for a timer run because nobody woke to review them (fault N2).

## 3. What the person sees

- The setup questions have a text box. Each setup task still says "You accepted" above my answer, and "The runtime
  could not continue. The agent is waiting for a yes or no".
- At 22:34 the team dashboard showed "Waiting on you 5", the banner "5 work items wait for a person", and under it
  four rule proposal cards with "See all". Run six showed "Nothing waits on you" there. The panel now lists them.
- A request card on the task page has "Approve" and "Ask for a change". "Ask for a change" opens a text box, "What to
  change", and "Send it back".
- A card's thread shows every run that changed it. Each row says where the run worked: "Writer, on BATTLE-7: created
  this task, moved it to another stage, added a relation"; "Watcher, on BATTLE-6: revised a document of this task";
  "Analyst, on a schedule: ...". Screenshot: `scratchpad/run7/battle-11-watcher-run-from-battle-6.jpg`.
- A search shows its query and its pages: "Searched the web: site:mem0.ai customer stories, read web pages · 2 steps",
  then 15 page titles, each a link. A page the agent opened shows its title as a link.
- The Task Board's All tasks view shows the three cards under BATTLE-7. Screenshot: `scratchpad/run7/all-tasks-view.jpg`.
  The refresh children BATTLE-13 to 16 sit under BATTLE-12.
- Published work shows 3 cards. The refresh did not add a fourth.
- "What works" names my send-back reason 45 seconds after I sent it (section 7). It still calls my two declines
  "refusal events".

## 4. The output

I read the three published cards in full. Copies are under `scratchpad/cards/hotsauce7/`: each first version
(`*.r1.md`), the reworked Zep card (`BATTLE-11.r2.md`), the refreshed Letta card (`BATTLE-12.refresh.md`), and the three
final cards (`*.final.md`).

**Checked claims.** I checked four claims against their pages on 2026-11-01. All four match.

| Claim on the card | Page | Result |
| --- | --- | --- |
| Hindsight's PostgreSQL design handles vector search, full-text search, relational data and graph queries in one database (Zep card, the send-back fix). | `hindsight.vectorize.io/developer/storage` | Match. The page lists pgvector, tsvector, relational data, JSON and recursive CTEs for graph queries. |
| Zep documents Konig as its graph database. Graphiti documents Neo4j, FalkorDB and Amazon Neptune. Neither offers PostgreSQL on that page (Zep card). | `help.getzep.com/graphiti/getting-started/overview` | Match. The page names those backends and does not mention PostgreSQL. |
| Mem0 Free lists 50,000 adds and 10,000 retrievals a month with your LLM key, and covers model calls for 30 days (Mem0 card). | `mem0.ai/pricing` | Match. The first 30 days allow 10,000 adds and 1,000 retrievals. The card does not give these lower numbers. |
| Letta schedules outside Cloud sandboxes need an active Letta session. A Cloud schedule whose target is offline falls back to the Cloud sandbox (Letta card, the refresh). | `docs.letta.com/configuration/schedules` | Match. |

**Against the Paperclip run-five cards** (`scratchpad/cards/paperclip5/BATA-2.r2.md` and `BATA-3.letta.md`). The
Paperclip column is copied from run six.

| | Hotsauce run seven Mem0 / Zep / Letta | Hotsauce run six | Paperclip run five Mem0 / Zep / Letta |
| --- | --- | --- | --- |
| Words | 504 / 552 / 843 | about 680 / 740 / 530 | 430 / 414 / 592 |
| Links (unique URLs) | 10 (5) / 12 (6) / 23 (9) | 19 (5) / 22 (7) / 14 (3) | 13 (6) / 15 (8) / 15 (8) |
| The loss names the buyer and cites a page | yes / yes / yes. Mem0: a small hosted workload that fits a recurring free allowance, Mem0 pricing and Hindsight Cloud. Zep: a buyer who needs no charge per retrieval, Zep pricing and Hindsight Cloud. Letta: a buyer who wants a ready agent with scheduled actions, Letta Agent and Letta schedules. | yes on all three | yes on all three |
| Fact and judgment labelled | Judgments carry "Judgment:" on every card. Facts carry no label. | the same | Both labelled on every card |
| A buyer test | yes / yes / yes, the same data on both sides. No pinned settings. | yes, no pinned settings | yes, with pinned settings |
| Platform and OSS kept apart | Mem0: no, the card never names Mem0 open source. Zep: yes, Zep and Graphiti. Letta: yes after the refresh, Cloud, local runtime, App Server and the MemFS search mod. | Mem0 no, Zep yes | yes on all three |
| Hindsight pages cited | 6 across all cards: overview, Cloud, Recall, storage, quick start, Cloud billing | 4 | 6 |
| A win a seller can prove | Mem0: weak. Hindsight Cloud includes the models, Mem0 Free needs your key after 30 days. The card says this is about operations, not accuracy or cost. Zep: yes after my send-back, the PostgreSQL backend gap, checked on both pages. Letta: partial. The card names a documentation gap and says it "does not prove a capability advantage". | Mem0 yes, Zep yes after send-back, Letta no | Mem0 yes after the send-back; Zep weak; Letta no |
| Prices | competitor prices on every card | the same | none |
| Objections a seller hears | Mem0 2, labelled "Possible objection". Zep 3 and Letta 3, written as "Buyer:" lines with no label. | 2 per card, labelled | 1 per card |
| Team notes on the card | none | "Draft metadata" on every card | none |
| Claims about customers or roadmap | none | none | none |

Hotsauce now matches Paperclip on Hindsight pages cited and on keeping team notes off the card. Paperclip is still
better on two points. It keeps Mem0 Platform and Mem0 OSS apart. It labels facts as well as judgments. The Mem0 card
was approved before the Writer learned the open-source lesson, so its win is weaker than run six's.

**Where it ends up.** Published work, 3 tiles. The bank `hos-battlecards-run-seven` holds `deliverable:<card>:v1` for
each card.

## 5. The Part 8 pass line

**Part 8 passes when** battlecards run again through the screens: the Watcher researched every card, and the person
can open each search and page from the card's task page. **Result: pass.** Items 1 and 2 pass. Items 3 and 4 hold.

**(1) Stage history. Pass, with one limit.**

From `task_activity`, with the agent and the task of the run that made the move:

| Card | Filed | Watched to Drafted | Drafted to Review | Review to Published | Sent out |
| --- | --- | --- | --- | --- | --- |
| BATTLE-10 Mem0 | 22:31:16 Writer, run on BATTLE-7 | 22:32:26 Watcher, run on BATTLE-6 | 22:33:19 Writer, run on BATTLE-10 | 22:34:04 Analyst, run on BATTLE-10 | 22:37:41 me |
| BATTLE-11 Zep | 22:31:16 Writer, run on BATTLE-7 | 22:32:26 Watcher, run on BATTLE-6 | 22:34:24 Writer, run on BATTLE-11 | 22:35:20 Analyst, run on BATTLE-11 | 22:37:19 sent back to Drafted; 22:38:47 Writer to Review; 22:41:17 Analyst to Published, timer run; 22:46:14 me |
| BATTLE-12 Letta | 22:31:16 Writer, run on BATTLE-7 | 22:32:26 Watcher, run on BATTLE-6 | 22:35:31 Writer, run on BATTLE-12 | 22:36:18 Analyst, timer run | 22:38:09 me; refresh 23:03:59 me |

- Each card was filed with its required field only, `fields: {"competitor": ...}`, and a brief that names the
  answers and the input task. The card text came later, in the Writer's run on the card.
- The Watcher wrote `public-page-baseline` on each card at 22:32:11, before any draft. The Writer drafted each card in
  its own run after 22:32:26.
- Nobody skipped a stage. The send-back put Zep in Drafted, and it went through Review again. At 22:38:42 the Writer
  tried to finish the card from Drafted and was refused: "This task is in Drafted. It goes out from Published only."

The limit: the Watcher researched all three cards in one run on BATTLE-6, in 1 min 38 s. That run opened `mem0.ai`,
read the Zep and Letta home, pricing and blog pages, and made one search. Most page reading on Zep and Letta came from
the Writer and the Analyst. In the refresh the Watcher did its own check of the Letta card first (BATTLE-13).

**(2) Every search and page from each card's task page. Pass.**

- The card pages show every run that changed the card. BATTLE-10: 5 of 5. BATTLE-11: 10 of 10. BATTLE-12: 11 of 11.
  I counted the runs on each page against the runs in `task_activity` and `runs`. The runs include the Writer's run on
  BATTLE-7, the Watcher's run on BATTLE-6, the timer runs and the run on BATTLE-16.
- I opened every run on the three pages. They hold 56 unique page links on BATTLE-11, 26 on BATTLE-10 and 31 on
  BATTLE-12. I opened "Mem0 vs Letta" from the Watcher's search on BATTLE-10. It went to `mem0.ai/compare/mem0-vs-letta`
  in a new tab.
- Recorded web steps: 3 `web_search`, 12 `web_browse`, 19 `web_open_page`, 6 `web_find_in_page`. Every one has a
  result. Every result has pages: 41, 44, 82 and 26.
- **Searches with an empty query: 0 of 3.** **Searches with no pages: 0 of 3.** The 12 `web_browse` items are Codex
  web items with no query. The page shows them as "Read web pages" with their page links.
- The refresh research of BATTLE-13, 14 and 15 shows on those child tasks, which the card page lists above the thread.
  It does not show on BATTLE-12 itself, because those runs did not change it.

**(3) The tree. Pass.** All tasks shows BATTLE-10, 11 and 12 under BATTLE-7. BATTLE-13 to 16 hang under BATTLE-12.
BATTLE-1, the standing task, holds no child.

**(4) Refusals in transcripts, and recovery. 11 refused calls of five kinds, all recovered.**

- Stage name: at 22:34:20 (BATTLE-11) and 22:53:06 (BATTLE-14) `hos_move_task` with `stageKey: "Review"` answered
  "That stage is not one of the stages". The stage key is `review`. The Writer retried with the key.
- At 22:53:11 the Writer's move of child BATTLE-14 to `review` answered "A task enters Watched first". A child filed
  with `forStage` has an owner but no stage. The Writer set the status to `in_review` instead.
- At 22:38:42 the Writer's `update_task` done on Zep in Drafted was refused. It moved the card to Review.
- Five calls in timer runs answered "No task in this run; pass taskId". Each agent passed the id next.
- `hos_api_request GET /rules` was refused twice for the Analyst: a bad path, then "operator_only". It used the
  answers document instead.
- Two wakes were refused with `task_locked` (fault N1). These are not tool calls, and the agents did not see them. Timer runs recovered both.

## 6. Does Hotsauce remember a send-back?

**The send-back.** At 22:37:19 I sent Zep back:

> "Where we win" names running and changing the engine yourself as the win. Zep publishes Graphiti, its graph engine,
> as open source. The card answers that by limiting the comparison to Zep's hosted product. So the section names no
> point where Hindsight is better. Name one capability that Hindsight documents and that neither Zep nor Graphiti
> offers on its public pages. Cite the Hindsight page and the Zep or Graphiti page that show the gap, each with its
> read date. Say which buyer the gap matters to.

The note asks for evidence and gives no way out.

**What it produced.**

- `verdict:<BATTLE-11>:r1` at 22:37:29 in the bank `hos-battlecards-run-seven`.
- The rework in one round. The Writer read the Graphiti repository, the Zep overview and the Hindsight storage page.
  It made two searches with queries and pages. It wrote a new section 2: Hindsight runs on PostgreSQL, Zep runs on
  Konig, Graphiti runs on Neo4j, FalkorDB or Amazon Neptune. The buyer is a platform team that requires PostgreSQL. I
  checked both pages.
- The Analyst checked the PostgreSQL claim again in its timer run before sign-off.
- `lookback:<BATTLE-11>:<Writer>` at 22:47:31. A charter change at 22:47:32: "Check a claimed win before drafting",
  with "For Zep, this includes Graphiti" and "Do not create a win by excluding a relevant competitor option".
- "What works" named the send-back at 22:38:04 and called it "Documenting concrete capability gaps across all
  competitor distributions".

**Did the next card follow it? Yes.** The next card job was my comment on BATTLE-12 at 22:50:33.

- The Writer's run resumed the Codex session of BATTLE-12 from 22:34:33. The new turn's message carried the changed
  charter, including "Check a claimed win before drafting". Run six's resumed session did not get it.
- The Writer's first act was to file BATTLE-13 for the Watcher: "Check Letta's hosted product and relevant public
  open-source distributions. Check the memory retrieval advantage across all relevant options."
- The Watcher found the Letta win too broad. Letta also offers a local runtime, a self-hosted App Server and a MemFS
  search mod with semantic and hybrid search. It filed BATTLE-14 and BATTLE-15 for the Writer.
- The refreshed card narrows the win to "one documented operation combining four retrieval strategies". It cites
  Hindsight Recall, Letta self-hosting, Letta MemFS and the MemFS search mod. It adds schedule limits from the Letta
  schedules page. It says the gap "does not prove a capability advantage".

Run six's refresh changed nothing on the card. This refresh applied the lesson to a different card.

## 7. Faults from run six

| Run six fault | Run seven |
| --- | --- |
| 1. A web search records no query and no pages | Closed. 3 of 3 searches have a query and pages. All 40 web steps have pages. |
| 2. A search with no result shows the next tool's result | Closed. Every web step has its own result. |
| 3. A card's page hides the runs that changed it from another task | Closed. The card pages show 5, 10 and 11 runs, the same counts as the database. Each run names the task it worked, or "on a schedule". |
| 4. The Writer cannot file the child task the plan gives it | Closed. The Writer, the Watcher and the Analyst filed 4 children with `forStage`. 0 refusals. A new fault follows from it (N2). |
| 5. A send-back skips review | Closed. Zep went from Published to Drafted, then Review, then Published, with an Analyst sign-off. |
| 6. A resumed session misses a charter change | Closed. The resumed Letta turn at 22:50:36 carried the new charter section. |
| 7. A comment can deadlock | Closed. 0 tool results with "Internal server error" or "deadlock" across 6 agent comments and 1 of mine. |
| 8. "What works" did not refresh after the send-back | Closed. It named the send-back at 22:38:04, 45 s after it. It refreshed 6 more times by 22:48:41. |
| 9. A sweep with nothing to sweep asks the person | Closed. BATTLE-9 closed at 22:32:34 with 0 requests. |
| 10. Agent tools reject task identifiers | Closed. 20 calls passed a `BATTLE-` identifier. 0 failed. |
| 11. The Writer writes the card before the Watcher's research | Closed. Each card was filed with `competitor` and a brief. The Writer drafted after the Watcher's baseline. |
| 12. Card text carries team notes | Closed. No card names a sign-off, an agent or draft metadata. |
| Dashboard counts rule proposals but does not list them | Closed. The panel listed 4 proposals and "See all". |

Faults from run five that stay open:

- Optional connections hold the start. The agents started at 22:30:57, when I declined the second one.
- Old words reach the person. "5 work items wait for a person". "You accepted" and "The runtime could not continue …
  yes or no" on setup tasks. "What works" calls my declines "refusal events".
- An accepted rule loses its reason. The 5 active rows have `reason` null. The 5 proposal rows keep status `proposed`.

## 8. New faults

1. **N1. A finished run's checkout blocks the next stage owner.** The Writer's run checked out BATTLE-11 at 22:36:09
   and ended. The checkout stayed. Admission refuses any wake for another agent while a checkout exists
   (`apps/server/src/runtime/admission.ts:113`). It does not ask whether the holding run is still live. `checkout()`
   in `apps/server/src/services/agent-api.ts:235-239` treats a checkout from an ended run as stale, so only a timer run
   that calls checkout gets in. Cost: 1 min 28 s for the Analyst and 3 min 53 s for the Writer.
2. **N2. A child task filed with `forStage` has no stage, and nobody reviews it.** The child gets the stage owner but
   `stage_id` stays null. A move to Review is refused, "A task enters Watched first"
   (`apps/server/src/services/tasks.ts:1099-1101`). The agents set `in_review` by hand. That wakes nobody, so the
   Analyst saw BATTLE-13 to 15 at 22:55:15 and BATTLE-16 at 23:00:15, in timer runs. Cost: about 5 min 40 s of the
   11-minute refresh. Likely in `ownerOfStageFor` and task creation (`apps/server/src/services/agent-api.ts:151-167`).
3. **N3. `hos_move_task` takes the stage key only, and `forStage` takes the name.** "Review" is refused for a move and
   accepted for `forStage`. Two refusals in this run, one in run six (`apps/server/src/services/tasks.ts:1094`).
4. **N4. A refresh does not move the card through its stages.** BATTLE-12 stayed in Published while four children did
   the work. The Analyst reviewed the children, not the card. The send-back path now uses the stages. The comment path
   does not.
5. **N5. The Watcher searched for customer pages.** Its one search was "site:mem0.ai customer stories". The answer
   forbids customer claims. No card carries one.
6. **N6. Zep and Letta objections carry no label.** "Buyer:" lines read as recorded statements. Run six labelled every
   objection as a suggestion. The `battlecard-craft` skill in `packages/shared/src/solutions/watch-competitors.ts`
   does not require the label.

## 9. What this run did not do

- I ran Hotsauce only. The Paperclip columns come from run five, through run six.
- I sent back exactly one card. The Mem0 win stays weak because the note was about Zep and the Mem0 card was approved
  before the lesson.
- I checked four claims. I did not check every claim.
- I did not read the Watcher's baseline documents in full.
- I did not wait for a scheduled routine. The refresh came from my comment.
- The page I opened from BATTLE-10 opened in a tab outside my tab group. I could not close it.
- I did not fix any fault.

Artifacts: the cards under `scratchpad/cards/hotsauce7/`, two screenshots and the state log under `scratchpad/run7/`.
The scratchpad is
`/private/tmp/claude-501/-Users-christopher-repos-hindsight-os/86f0dfbc-a254-43dc-889e-99f6e6dd7aaf/scratchpad/`. The
organization stays up for review.

## Card quality, read side by side (added 2026-11-01)

I read Paperclip's run-five cards (`BATA-2` rev 3 and the Letta refresh) and Hotsauce's run-seven final cards in full.
Paperclip still writes the better card for Mem0 and Letta. Zep is even.

| | Paperclip run five | Hotsauce run seven | Better |
| --- | --- | --- | --- |
| Mem0 win | Graph traversal and temporal search against Mem0 OSS v3, which removed its graph store. Qualified by edition: the win does not apply to Mem0 Platform. Sourced on both sides. | "Hindsight Cloud includes the models." An operations point, and the card says so. | Paperclip |
| Mem0 open source vs Platform | Kept apart, and the objection answer starts with "qualify the edition". | Not named. The card compares hosted plans only. | Paperclip |
| Zep win | Self-operated memory, compared with Graphiti and Zep BYOC. Soft. | No PostgreSQL backend in Zep (Konig) or Graphiti (Neo4j, FalkorDB, Neptune). Sourced on both sides. | Hotsauce |
| Zep loss | Zep's four timestamps per fact, when the buyer needs that contract. | Hindsight Cloud meters recall; Zep lists retrieval at zero credits. | Paperclip |
| Letta | "Adding memory or adopting a runtime" frames the choice in one line. Two losses. The dreaming objection is corrected with a source. | Long and defensive. The win is "these pages do not document one equivalent operation", followed by five sentences on what that does not prove. | Paperclip |
| Prices | None. | On every card, with plan limits. | Hotsauce |
| Words a seller can say | Seller lines on the Mem0 card; discovery questions on every card. | "Say:" lines on every card. No discovery questions. | Even |
| Density | About 450 words per competitor, mostly facts with sources. | 500 to 840 words per card, one sentence per line, the same disclaimer in most sections. | Paperclip |

**What each product actually did (SEEN, from the run logs and prompts).**

Paperclip's agent got a 6,090-character prompt. It holds the person's paragraph, one added sentence ("Distinguish
documented facts from comparative judgments") and API notes. It holds no research method. In one run the agent:

1. searched once for the documentation of all four products, ours first: "Hindsight Vectorize retain recall reflect
   documentation, Mem0 documentation graph memory self host, Zep documentation temporal knowledge graph, Letta
   documentation memory blocks agent";
2. opened `hindsight.vectorize.io` and `help.getzep.com/overview`, then searched three more times;
3. said before writing: "Mem0 distinguishes its managed platform from OSS, Zep's default docs are v4, and Letta now
   emphasizes MemFS. I'm checking those boundaries before writing the win/loss guidance";
4. cited documentation pages: `docs.mem0.ai/platform/platform-vs-oss`, Zep's `facts`, `zep-vs-graphiti`,
   `policy-based-access-control` and `querying-a-graph`, Letta's `memfs`, `shared-memory`, `self-hosting` and
   `configuration/memory`, and Hindsight's `retrieval`, `observations`, `installation` and `reflect`.

Hotsauce's agents got 24,000 to 59,000 characters each, and did what those words told them:

- The setup task told the Watcher: "read the product, pricing and customer pages of each competitor". Its charter
  says "product, pricing, customers and announcements". The Watcher's baseline run (5 web steps, all three
  competitors) read the three home pages, the three pricing pages, Letta's agent page, four blog posts, and searched
  "site:mem0.ai customer stories". It read no documentation page of any competitor.
- The card task told the Writer: "Name the objections a seller will hear and their pricing posture". The craft skill
  says "Prices and limits change fastest. Give the figure, the page and the date every time."
- The Writer's Mem0 draft read Mem0's pricing page and one Mem0 blog post, and four Hindsight pages. It never opened
  Mem0's documentation, so it never saw `platform-vs-oss`, the page that carried Paperclip's Mem0 win.
- The Zep draft read Zep's home, pricing and one blog post. Its PostgreSQL win came after the send-back, in a run
  with 8 web steps.
- The Letta draft read Letta's agent page, its pricing page and `memfs`.
- The craft skill says "When public pages cannot answer a question, say so on the card. A named gap is more useful
  than a guess" and "Name the claims that nobody has proved". The Letta card's win is a "documentation gap" followed
  by five sentences on what the gap does not prove.

So the difference is in what each agent read. Paperclip's model went to the documentation on its own. Hotsauce's
instructions sent its agents to home, pricing, blog and customer pages, and asked for prices twice.
