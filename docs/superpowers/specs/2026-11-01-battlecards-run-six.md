# Battlecards, run six: Hotsauce after Part 8

Date: 2026-11-01. Hotsauce ran from 21:09 to 21:25 UTC. Written from a live run through the screens in one browser
tab. The database, the API, the Hindsight bank and the Codex session files were read only to measure. This run checks
the Part 8 pass line of `docs/superpowers/plans/2026-10-31-teams-that-learn.md`.

**The job.** The same job as runs three and five. Three battlecards for Hindsight, the open-source agent memory
product by Vectorize, against Mem0, Zep and Letta. Public sources only. No connectors. Every claim carries its URL and
read date. No claims about customers or roadmap. Say plainly where Hindsight loses.

**What we evaluate.** The four questions of run three, the Part 8 pass line, and the memory test of run five.

1. Does the work happen on its own, and how many actions does the person take?
2. What does the person see while the team works?
3. How good is the output, and where does it end up?
4. What is wrong with the catalog entry and the catalog data behind it?

**What ran.**

| | Hotsauce run six | Hotsauce run five | Paperclip run five |
| --- | --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at 4afe7217 | same branch at e0323815 | `localhost:3100` |
| Organization | "Battlecards Run Six", slug `battlecards-run-six`, new | `battlecards-run-five` | `BATA` |
| Harness | Codex 0.166.0, `gpt-6-astra` | Codex, `gpt-5.6-terra` | Codex, subscription |
| Agents | 3: Watcher and Writer at effort `medium`, Analyst at effort `high` | 3 | 1 |
| How the job was given | Two typed setup answers, two declined connections | Two setup answers lost, four recovery actions | One paragraph |

The catalog page says "Under Codex every role runs gpt-6-astra". All 25 runs have `runs.model` and
`runs.usage.model` equal to `gpt-6-astra`. The Analyst runs at effort `high`, not `medium`. I did not touch any other
organization.

## 1. The timeline

All times UTC. Times come from the database where it holds them, and from my clock for my clicks.

| Time | What happened |
| --- | --- |
| 21:09:03 | Me: the switcher, "Create an organization", "Battlecards Run Six". The catalog opens. |
| 21:09:39 | Me: search "competitors", open the entry, pick Codex (default `gpt-6-astra`), "Build this team". Four setup tasks wait: BATTLE-2 to BATTLE-5. The team files the standing task BATTLE-1 in the backlog. |
| 21:10:17 | Me: type the first answer in the new text box on BATTLE-2. "Save the answer". The thread shows "Your answer" with my words. |
| 21:10:34 | Me: type the second answer on BATTLE-3. Saved with my words. |
| 21:10:46 | Me: decline Slack (BATTLE-4). |
| 21:11:00 | Me: decline Notion (BATTLE-5). All three agents start in the same second: Watcher on BATTLE-6 (baseline), Writer on BATTLE-7 (first cards), Analyst on BATTLE-8 (mission). |
| 21:11:32 | The Analyst writes mission revision 2 from both answers, with a reason. It proposes 5 rules, one for each limit in my answer. |
| 21:12:21 | The Watcher saves `competitor-baseline-2026-11-01` on BATTLE-6. |
| 21:12:33 | The stale card sweep routine (BATTLE-9) asks me to approve a sweep that found no cards. |
| 21:12:38 | The Writer files BATTLE-10 Mem0, BATTLE-11 Zep and BATTLE-12 Letta under BATTLE-7. Each starts in Watched with the Watcher. |
| 21:13:15 | Watcher moves Mem0 to Drafted after a source check. Zep at 21:13:55. Letta at 21:14:28. |
| 21:14:37 | The Analyst tries to move Mem0 from Review to Drafted. Refused: "Review does not lead to Drafted". It files BATTLE-13 for the Writer and blocks BATTLE-10 on it at 21:14:52. |
| 21:14:38 | Me: approve the sweep. |
| 21:15:20 | Me: accept the 5 proposed rules, by 21:15:33. |
| 21:15:50 | The Analyst signs Zep off and moves it to Published. Letta at 21:16:54, Mem0 at 21:17:40, both from timer runs with no task. |
| 21:16:55 | `hos_add_comment` answers "Internal server error" (a deadlock). Again at 21:17:42. The Analyst posts again and it works. |
| 21:17:18 | The rule holds Zep: "Send out the battlecard: BATTLE-11". Letta at 21:17:44, Mem0 at 21:18:08. |
| 21:18:15 | Me: send Zep back with a note (section 5). |
| 21:18:34 | Me: approve Letta. It is published. |
| 21:18:48 | Me: approve Mem0. It is published. |
| 21:18:50 | The Writer starts the Zep rework. At 21:19:53 its `create_task` for an Analyst review is refused ("Writer is not allowed to create tasks"). It asks me again. |
| 21:21:04 | Me: approve the reworked Zep card. Three cards accepted. |
| 21:22:31 | The look-back on BATTLE-11 by the Writer is retained. At 21:22:43 the Writer adds "Check every comparative win" to its own charter. |
| 21:23:31 | Me: a comment on the done task BATTLE-12: "Refresh the Letta battlecard. Read the Letta and Hindsight pages again and update what changed." BATTLE-12 opens again, and the Writer wakes in the same second. |
| 21:23:59 | The Writer changes nothing on the card and asks me to send it out again. |
| 21:24:48 | Me: approve. Published work still shows 3 cards. |
| 21:25:02 | Nothing waits on the person. 0 pending requests. 0 runs queued or running. |

| | Hotsauce run six | Hotsauce run five | Paperclip run five |
| --- | --- | --- | --- |
| Time from start to setup done | 1 min 57 s (21:09:03 to 21:11:00) | 3 min 42 s | Not comparable (a 34-minute sign-in) |
| Time from setup done or the brief to three cards | 1 min 38 s (to 21:12:38) | 1 min 38 s | 5 min 7 s |
| Time to three cards the person accepts | 10 min 4 s from setup (21:21:04) | 8 min 13 s from setup | 7 min 56 s from the brief |
| Rework rounds for one send-back | 1 round, 2 min 49 s (21:18:15 to 21:21:04) | 3 rounds, 3 min 13 s | 1 round, 69 s |
| Actions the product asked for | 15: 2 answers, 2 declines, 1 sweep approval, 5 rule proposals, 4 decisions on 3 card requests (3 approves, 1 send-back), 1 approval after my refresh | 15 | 6 |
| Recovery actions the product did not ask for | 0 | 4 | 1 |
| Other actions I chose | 1 refresh comment, to test memory | 1 rule change, 1 refresh task | 1 send-back comment, 1 refresh task |
| Failed runs | 0 of 25 | 0 of 22 | 0 of 8 |

The run needed no recovery action. All four recovery actions of run five came from the setup card. The setup card now
takes words.

The first-pass time to three accepted cards is longer than run five by 1 min 51 s. Two reasons. The Watcher now holds
each card for 30 to 43 seconds of research, one card at a time. The Analyst asked for a rewrite of the Mem0 card
(BATTLE-13) before it signed off.

## 2. Does the work happen on its own

Yes. After I answered setup, the team wrote the mission, proposed my limits as rules, read the competitors, filed
three cards, researched each one, drafted, reviewed, corrected one card, and asked me to send each card out. The
Analyst caught three faults in the Mem0 card before I read it: a buyer choice that left out Hindsight Recall,
Free-plan rules applied too widely, and wording about overage rates. It filed BATTLE-13 for the Writer.

My send-back on Zep produced one rework round. My comment on a done task opened the task again and woke the Writer.
Run five needed my comments and my task to carry the setup answers in. This run needed none.

The stale card sweep ran on day one with no card to sweep and asked me to approve its empty report. That is one
action with nothing to decide.

## 3. What the person sees

- The setup questions have a text box and "Save the answer". The thread shows "Your answer" with my words. Each
  setup task still says "You accepted" above the answer, and "The runtime could not continue. The agent is waiting for
  a yes or no".
- Waiting on you listed the 5 rule proposals as "To answer", with "Accept or remove it in the team's rules". The link
  opens the rules screen. Accept worked with one click each.
- At 21:15 the team dashboard showed "Waiting on you 5" in the header tile, the banner "5 work items wait for a
  person", and under it a panel that read "Nothing waits on you". The panel does not list rule proposals.
- A card's task page opens with "Under BATTLE-7 Write the first card for each competitor". The side panel shows the
  parent and "Waits for BATTLE-13".
- The Task Board has By lane, By agent and All tasks. All tasks shows the three cards indented under BATTLE-7, and
  BATTLE-13 under BATTLE-10. Screenshot: `scratchpad/run6/all-tasks-view.jpg`.
- Each run on a card's thread is a "Worked · 42s" row. It opens into the run's messages and folded step groups, for
  example "Read the task's context, listed the documents, listed the tasks, read a document, opened a web page · 5
  steps". A group opens into steps. "Opened a web page · https://mem0.ai/pricing" is a link. "Run output" and "Open the
  full run" sit below.
- "Searched the web" opens to `"query": ""` and a Result that is the JSON of the next tool call, a comment the agent
  posted. Screenshot: `scratchpad/run6/battle-10-searched-the-web.jpg`.
- Published work shows 3 cards. The refresh did not add a fourth.
- "What works" and "What Chris Latimer sends back, and why" were last refreshed at 21:15, before my send-back. At
  21:29 both still said no card was sent back. "What works" calls my two declines "refused setup requests".

## 4. The output

I read the three published cards in full. Copies are under `scratchpad/cards/hotsauce6/`.

**Checked claims.** I checked four claims against their pages on 2026-11-01. All four match.

| Claim on the card | Page | Result |
| --- | --- | --- |
| Hindsight's Reflect API accepts `response_schema` and returns `structured_output` beside the answer text (Zep card, the send-back fix). | `hindsight.vectorize.io/developer/api/reflect` | Match. "the response includes a `structured_output` field in addition to the markdown `text`". |
| Zep `graph.query` is for select accounts only, other accounts get `404 not_found`, and no caller-defined output schema is documented (Zep card). | `help.getzep.com/querying-a-graph` | Match. "Zep enables the operation only for select accounts." No output schema is documented. |
| Zep Flex is $125 a month with 50,000 credits; Flex Plus is $375 with 200,000; retrieval and storage cost 0 credits (Zep card). | `www.getzep.com/pricing/` | Match. |
| Letta's API Plan is $20 a month plus $0.10 per active agent; server-side tools cost $0.00015 a second (Letta card). | `docs.letta.com/pricing` | Match. |

**Against the Paperclip run-five cards** (`scratchpad/cards/paperclip5/BATA-2.r2.md` and `BATA-3.letta.md`).

| | Hotsauce run six Mem0 / Zep / Letta | Paperclip run five Mem0 / Zep / Letta |
| --- | --- | --- |
| Words | about 680 / 740 / 530 | 430 / 414 / 592 |
| Links (unique URLs) | 19 (5) / 22 (7) / 14 (3) | 13 (6) / 15 (8) / 15 (8) |
| The loss names the buyer and cites a page | yes / yes / yes. Mem0: a buyer who needs a recurring free hosted allowance, Mem0 pricing and Hindsight Cloud. Zep: a buyer who needs retrieval with no usage charge. Letta: a buyer who needs the agent runtime. | yes / yes / yes |
| Fact and judgment labelled | Judgments carry "Judgment:" on every card. Facts carry no label. | Both labelled on every card |
| A buyer test | yes / yes / yes, with the same data and scoring on both sides. No pinned settings. | yes, with pinned settings |
| Platform and OSS kept apart | Mem0: no. The card never separates Mem0 Platform from Mem0 OSS. Zep: yes, Zep and Graphiti. Hindsight: Cloud and self-hosted, on the Zep card. | yes on all three |
| Hindsight pages cited | 4 across all cards: Cloud, Reflect, Reflect API, installation | 6: overview, GitHub, installation, recall, reflect, observations |
| A win a seller can prove | Mem0: yes, Reflect returns cited answers, Mem0 search returns memories. Zep: yes after my send-back, structured output. Letta: no, "a scope comparison, not proof". | Mem0 yes after the send-back; Zep weak; Letta no |
| Prices | competitor prices on every card, checked | none |
| Objections a seller hears | 2 per card, each labelled "suggested call prompts, not recorded customer statements" | 1 per card, each a correction of a wrong claim |
| Claims about customers or roadmap | none | none |

The cards are closer to Paperclip's than in run five. Each loss now names the buyer and both pages. Two of three wins
are provable. Hotsauce still gives prices, which Paperclip does not.

Paperclip is still better on three points. It keeps Mem0 Platform and Mem0 OSS apart, so its Mem0 win holds against
the edition a buyer meets. It cites 6 Hindsight pages against 4. It labels facts as well as judgments.

Each card ends with "Draft metadata", for example "The new comparison has no recorded Analyst sign-off. Person
approval remains required before publication." That text went out on the Zep card in Published work. A seller reads
team notes on a card.

**Where it ends up.** Published work, one tile per card, 3 tiles. The Letta refresh stayed on BATTLE-12. The bank
holds `deliverable:<card>:v1` for all three cards and `v2` for Letta.

## 5. The Part 8 pass line

**Part 8 passes when** battlecards run again through the screens, the Watcher researched every card, and the person
can open each search and page from the card's task page. **Result: fail.** Item 1 passes. Item 2 fails.

**(1) Did the Watcher run on every card before the Writer drafted it? Pass, with one limit.**

Stage history from `task_activity`, with the agent and the run's own task:

| Card | Watched | Drafted | Review | Published | Sent out |
| --- | --- | --- | --- | --- | --- |
| BATTLE-10 Mem0 | 21:12:38 Writer, run on BATTLE-7 | 21:13:15 Watcher, run on BATTLE-10 | 21:13:52 Writer, run on BATTLE-7 | 21:17:40 Analyst, timer run | 21:18:48 me |
| BATTLE-11 Zep | 21:12:38 Writer, run on BATTLE-7 | 21:13:55 Watcher, run on BATTLE-11 | 21:14:34 Writer, run on BATTLE-11 | 21:15:50 Analyst, run on BATTLE-11 | 21:18:15 sent back; 21:21:04 me |
| BATTLE-12 Letta | 21:12:38 Writer, run on BATTLE-7 | 21:14:28 Watcher, run on BATTLE-12 | 21:14:58 Writer, run on BATTLE-12 | 21:16:54 Analyst, timer run | 21:18:34 me; refresh 21:24:48 me |

The Watcher held each card in Watched until it finished its own source check. Each Watcher run wrote a source-check
document on the card (`mem0-source-check-2026-11-01` and two more) and opened the competitor's pricing page. The Writer
did not move any card out of Watched. Run five's fault O1 is closed.

The limit: the Writer wrote each full card in its setup run, 17 seconds after the Watcher's baseline, before the
Watcher's check of that card. The Writer's Drafted step then corrected the card against the check. The Watcher's
research per card was short: 30 to 43 seconds and 1 or 2 pages.

**(2) From each card's task page, can the person open each web search and page? Fail.**

- A page the agent opened shows as "Opened a web page · <URL>", and the URL is a link. This works. 23 page opens are
  recorded.
- A web search does not show what it searched or found. 12 of the 14 recorded `web_search` steps have
  `"query": ""`. Codex 0.166.0 writes these items with `action.type: "other"` and an empty `query`.
- No search has its pages. 0 `tool_result` rows carry `pages`. The rollout files hold the results, with URLs.
- With no result of its own, "Searched the web" shows the next tool's result. On BATTLE-10 it shows a comment the
  Analyst posted.
- Some runs that changed a card do not appear on its page. On BATTLE-10 the thread shows 3 runs. Three more runs
  changed it: the Writer's runs on BATTLE-7 at 21:13:16 (to Review) and 21:17:53 (the approval request), and the
  Analyst's timer run at 21:15:59 (sign-off). The searches and pages of those runs cannot be opened from BATTLE-10.

**(3) The tree. Pass.** All tasks shows BATTLE-10, 11 and 12 under BATTLE-7, the task that filed them. BATTLE-13 hangs
under BATTLE-10. Each card page reads "Under BATTLE-7 Write the first card for each competitor". BATTLE-1, the
standing task with `standing-instructions`, holds no child. That is by design: a deliverable hangs under it only when it
has no other parent. The setup work tasks BATTLE-6, 7 and 8 are roots.

**(4) Refusals from the stage rule, and recovery. Two refusals, both recovered.**

- 21:14:37, Analyst on BATTLE-10: "Review does not lead to Drafted". The Analyst filed BATTLE-13 for the Writer,
  blocked BATTLE-10 on it, and moved the card to Published after BATTLE-13 closed.
- 21:15:48, Analyst on BATTLE-11: "That stage is not one of the stages of Watch competitors and keep battlecards
  current". Two seconds later it moved the card with the right stage name.

No run met "only the stage owner moves a task". Two other refusals came from permissions, not the stage rule: the
Writer's `create_task` with `forStage: "Review"` at 21:12:58 and 21:19:53 ("Writer is not allowed to create tasks").
The Writer went on without the child task each time.

## 6. Does Hotsauce remember a send-back?

**The send-back.** At 21:18:15 I sent Zep back:

> "Where we win" names self-hosting as the win. The same card says Zep offers Graphiti to self-host and Enterprise
> inside the buyer's VPC. So the section names no point where Hindsight is better. Name one capability that Hindsight
> documents and Zep's public pages do not offer. Cite the Hindsight page and the Zep page that show the gap, each with
> its read date. Say which buyer the gap matters to. Also rewrite the first sentence: "hosted memory engine available
> for their own deployment" contradicts itself.

The note gives no way out. It asks for the evidence.

**What it produced.**

- `verdict:<BATTLE-11>:r1` at 21:18:22 in the bank `hos-battlecards-run-six`, with my words and `kind:verdict`.
- The rework in one round. The Writer opened `hindsight.vectorize.io/developer/api/reflect` and wrote a new section 2:
  Reflect's `response_schema` and `structured_output`, against Zep `graph.query`, which is closed to most accounts and
  documents no output schema. It names the buyer: an application that needs named fields. I checked both pages. The
  contradictory sentence is gone.
- `lookback:<BATTLE-11>:<Writer>` at 21:22:31. It names the cause: "I checked whether each feature statement had a
  source, but not whether those sources established superiority."
- A charter change at 21:22:43: a new section "Check every comparative win" in the Writer's charter.

**Did the next card follow it? No.** The next card job was my comment on BATTLE-12, the Letta card, at 21:23:31. The
Letta card has the same fault: its win is "a scope comparison, not proof".

- The Writer's run resumed the Codex session of BATTLE-12 from 21:14:42. The charter is in the first message of that
  session only. The new section "Check every comparative win" never reached the run.
- The prompt of the new turn carried my Zep note under "What you and your team already know". It carried "What
  works" from 21:15:45, which says no card was sent back.
- The run took 38 seconds. It recorded one page open, `docs.letta.com/`. The Writer wrote "No claim changed" and left
  section 2 as it was. It asked me to send the unchanged card out again.

Run five's test was easier: the next card was the same card I sent back. This test used a different card with the same
fault, as the Paperclip test did. Paperclip also failed it.

## 7. Faults from run five

| Run five fault | Run six |
| --- | --- |
| 1. A setup question cannot take an answer | Closed. Both answers saved as typed. 0 recovery actions. |
| 2. A message on a done task wakes nobody | Closed. My comment opened BATTLE-12 and woke the Writer in the same second. |
| 3. The lead does not ask when the answers are empty | Not tested. The answers were not empty. |
| 4. An approve request locks the card before the agent saves | Not seen. |
| 5. Two request paths, one leaves no memory | Closed. Every card went out through "Send out the battlecard", and each has a `deliverable:` event. |
| 6. A refresh is a second card | Closed. The refresh stayed on BATTLE-12. Published work shows 3. |
| 7. The Writer writes before the baseline exists | Half closed. The Writer wrote 17 s after the baseline. It still writes before the Watcher's check of each card. |
| 8. "What works" gets things wrong | Open. It calls my declines "refused", and it did not refresh after the send-back. |
| 9. Optional connections hold the start | Open. The agents started at 21:11:00, when I declined the second one. |
| 10. Old words reach the person | Open. "5 work items wait for a person". "The runtime could not continue … yes or no" on setup tasks. The prompt heading "What the operator answered". |
| 11. An accepted rule loses its reason | Open. The 5 active rows have `reason` null. The 5 proposal rows keep status `proposed`. |
| 12. The look-back went to the card's filer | Closed for this run. The Writer did the rework and got the look-back. |

## 8. New faults

1. **A web search records no query and no pages.** `webSearchCall` takes `query` or `action.queries`. Codex 0.166.0
   sends `action.type: "other"` with `query: ""` for 12 of 14 searches. `rollout.ts` looks for `web_search_end`
   records. The rollout files hold none. They hold `event_msg` `item_completed` records with `item.kind: "web.search"`
   and `results`. So `pagesOf` always returns null.
   (`apps/server/src/adapters/codex-local/parse.ts:95-103`, `apps/server/src/adapters/codex-local/rollout.ts:84-88`.)
2. **A search with no result shows the next tool's result.** The transcript pairs a `tool_result` with the step before
   it. "Searched the web" on BATTLE-10 shows the JSON of a comment. Likely in the web run transcript's pairing of
   `tool_use` and `tool_result` (`apps/web/src/components/runs/`).
3. **A card's page hides the runs that changed it from another task.** A run belongs to one task. The Writer's runs on
   BATTLE-7 and the Analyst's timer runs moved and signed cards. The card page shows only runs whose `task_id` is the
   card. Likely in the task thread query (`apps/web/src/components/tasks/task-conversation.tsx`) and the run's
   `task_id`, set at wake (`apps/server/src/services/wakes.ts`).
4. **The Writer cannot file the child task the plan gives it.** `create_task` with `forStage: "Review"` is refused:
   "Writer is not allowed to create tasks" (claim `delegation:tasks:create`). The Writer can file a Battlecard
   deliverable, but not a step task. The role permissions come from the entry
   (`packages/shared/src/solutions/watch-competitors.ts`).
5. **A send-back skips review.** A send-back sets the card to `todo` and leaves it in Published. No stage holds the
   rework, so the Writer sent the new Zep card to me with no Analyst check. The card says so: "The new comparison has
   no recorded Analyst sign-off." Likely where a send-back decision changes the task
   (`apps/server/src/services/interactions.ts`).
6. **A resumed session misses a charter change.** The reopened run resumed a Codex session from before the charter
   change. The charter is only in the session's first message. The look-back's lesson did not reach the next card.
   Likely in the Codex adapter's resume path (`apps/server/src/adapters/codex-local/`) and the prompt builder.
7. **A comment can deadlock.** Two `hos_add_comment` calls answered 500, "deadlock detected", in `bumpCoalesced`
   called from `addCommentInTx` (`apps/server/src/repos/wakes.ts:76`, `apps/server/src/services/tasks.ts:595`). The
   Analyst posted again. The person never saw it.
8. **Card text carries team notes.** "Draft metadata" with sign-off status goes out on the card. The entry's
   `battlecard-craft` skill does not say what stays off the card (`watch-competitors.ts`).
9. **The dashboard counts rule proposals but does not list them.** "Waiting on you 5" over a panel that reads "Nothing
   waits on you". Likely in the team dashboard's waiting panel (`apps/web/src/app/[locale]/c/[slug]/teams/`).
10. **"What works" did not refresh after the send-back.** It stayed at 21:15 for at least 14 minutes, so the next
    prompt said no card was sent back. Run five took 11 minutes. The refresh is in Hindsight's observation strategy
    (`apps/server/src/services/companies.ts`).
11. **A sweep with nothing to sweep asks the person.** BATTLE-9 ran on day one with no cards and asked for approval.
12. **Agent tools reject task identifiers.** Four calls failed with "BATTLE-7 is not an id". The agents then used the
    UUID.

## 9. What this run did not do

- I ran Hotsauce only. The Paperclip columns come from run five.
- I sent back exactly one card. The Letta win stays weak because the note was about Zep.
- I checked four claims. I did not check every claim.
- I did not read the Watcher's baseline in full.
- I did not wait for a scheduled routine. The refresh came from my comment.
- I did not fix any fault.

Artifacts: the three cards and their fields under `scratchpad/cards/hotsauce6/`, and two screenshots under
`scratchpad/run6/`. The scratchpad is
`/private/tmp/claude-501/-Users-christopher-repos-hindsight-os/86f0dfbc-a254-43dc-889e-99f6e6dd7aaf/scratchpad/`. The
organization stays up for review.
