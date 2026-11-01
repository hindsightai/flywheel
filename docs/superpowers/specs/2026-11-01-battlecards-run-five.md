# Battlecards, run five: Hotsauce against Paperclip

Date: 2026-11-01. Hotsauce ran from 18:52 to 19:18 UTC. Paperclip ran from 19:26 to 19:42 UTC. Written from a live
run of both products in one browser. This is Task 8.1 of `docs/superpowers/plans/2026-10-31-teams-that-learn.md`.

**The job.** The same job as run three (`2026-10-30-memory-battlecards-run-three.md`). Three battlecards for
Hindsight, the open-source agent memory product by Vectorize, against Mem0, Zep and Letta. Public sources only. No
connectors. Every claim carries its URL and read date. No claims about customers or roadmap. Say plainly where
Hindsight loses.

**What we evaluate.** The four questions of run three:

1. Does the work happen on its own, and how many actions does the person take?
2. What does the person see while the team works?
3. How good is the output, and where does it end up?
4. What is wrong with the catalog entry and the catalog data behind it?

Then the pass criteria of Task 8.1, and one new question: does each product remember a send-back?

**What ran.**

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at e0323815 | `localhost:3100` |
| Organization | "Battlecards Run Five", slug `battlecards-run-five`, new | "Battlecards Run Five", prefix `BATA`, new |
| Harness | Codex, `gpt-5.6-terra` | Codex ("OpenAI, Subscription"), signed in at 19:26:49 |
| Agents | 3, from the catalog entry `watch-competitors` | 1, "Competitive Researcher", created at 19:26:55 |
| How the job was given | Two setup answers, two skipped connections | One paragraph, as "I have a task in mind" |

I created both organizations fresh. I did not delete `memory-battlecards`, and I changed no other organization in
either product.

**The start times differ.** Paperclip made the organization `BATA` at 18:52:22. Its step 3, "Connect a model", asked
for a Codex device sign-in on the machine that runs Paperclip. The rule for this run is to enter no credential. So I
stopped Paperclip at 18:53 and ran Hotsauce alone. The person did the sign-in at 19:26:49. Paperclip started work at
19:29:36. Compare the two products by the time from the brief, not by the clock.

## 1. The timeline

All times UTC. Times come from each product's database or API where it holds them.

| Time | Hotsauce | Paperclip |
| --- | --- | --- |
| 18:52:22 | Start. The switcher creates "Battlecards Run Five". The catalog opens. | Step 1 creates the organization `BATA`. |
| 18:52:40 | Catalog search "competitors" finds the entry. Codex, `gpt-5.6-terra`. Build. | Step 2: the agent's name. |
| 18:53:10 | Four setup tasks wait on the person: two questions, Slack, Notion. | Step 3 asks for a Codex device sign-in on its host. Stopped. |
| 18:54:00 | Answer 1. The card has no text box. "Save the answer" saves the words "Save the answer". The thread says "Nothing was recorded". | |
| 18:55:27 | Me: a comment on BATTLE-1 with the answer. | |
| 18:55:35 | Me: a comment on BATTLE-2 with the second answer, then "Save the answer". | |
| 18:56:04 | Me: decline Slack and Notion. Setup done. All three agents start in the same second. | |
| 18:56:33 | The Analyst writes mission revision 2: "The answers document has no saved answer text." It proposes no rule. | |
| 18:57:26 | The Watcher asks me to approve its baseline (BATTLE-5). | |
| 18:57:42 | The Writer files three cards: BATTLE-9 Letta, BATTLE-10 Zep, BATTLE-11 Mem0. Each says "The Watcher baseline was not available". | |
| 18:59:04 | Me: approve the baseline. | |
| 18:59:38 | Me: a comment on BATTLE-7 with both answers. BATTLE-7 is done. No agent wakes. | |
| 19:00:11 | The Analyst finds that the Mem0 card names plans the pricing page does not list. It files BATTLE-12 to fix them. | |
| 19:00:23 | Me: approve the Zep card. It is published. | |
| 19:01:04 | Me: send the Letta card back. Note: "Where we win" names no point where Hindsight is better. | |
| 19:01:38 | The Analyst asks for approval again. Its next comment: the card update was refused, because the new approval wait started first. "Please send this review back once more." | |
| 19:02:58 | Me: approve the corrected Mem0 card. It is published. | |
| 19:03:17 | Me: send Letta back again: "The card text did not change." | |
| 19:04:00 | Me: file BATTLE-13 for the Analyst, with both answers: rewrite the mission and propose the rules. | |
| 19:04:16 | The Analyst writes mission revision 3 with the competitors and the limits. It proposes four rules. | |
| 19:04:17 | Me: approve Letta, round 3. Published work shows 3. The Writer is woken with `look_back`. | |
| 19:04:47 | The look-back on BATTLE-9 is retained. The Writer changes its own charter: save and read the card before each review request. | |
| 19:05 | Me: accept the four proposed rules, then change one. | |
| 19:12:24 | "What works" refreshes. It names both send-back reasons. | |
| 19:13:22 | Me: file BATTLE-14 for the Writer: name each Letta plan. I needed a next card run to test its prompt. | |
| 19:13:30 | The Writer's run on BATTLE-14 starts. Its prompt carries "What works" from 19:12:24. | |
| 19:15:27 | The Writer files the refresh as BATTLE-15, a second Letta card under BATTLE-9. The rule holds it. | |
| 19:16:14 | Me: approve BATTLE-15. Published work shows 4. | |
| 19:18:19 | Nothing waits on the person. 15 tasks done, 0 open. | |
| 19:26:49 | | The person finishes the Codex sign-in. Paperclip creates the agent at 19:26:55. |
| 19:27:33 | | `/BATA/dashboard` shows the plain dashboard, with no "Get started". |
| 19:29:30 | | Me: open `/BATA/onboarding` by its URL. The wizard starts again at the agent name. Next, then OpenAI again. "Let's get started". |
| 19:29:36 | | Me: "Get started". Paperclip creates BATA-1 "Paperclip onboarding" and asks "What would you like to do?" |
| 19:29:56 | | Me: "I have a task in mind" and the brief, one paragraph. The agent starts at once. |
| 19:30:36 | | The agent proposes one task: "Accept this single task to research and write the three battlecards?" |
| 19:32:04 | | Me: accept the task. |
| 19:32:46 | | The agent creates BATA-2 under BATA-1, assigned to itself, and starts it. |
| 19:35:03 | | BATA-2 holds one document, "Hindsight competitive battlecards: Mem0, Zep, Letta", rev 1. BATA-2 is done at 19:35:17. |
| 19:36:35 | | BATA-1 is done. It links the document. |
| 19:36:43 | | Me: send the Mem0 card back with a comment on BATA-2. BATA-2 opens again and the agent starts. |
| 19:37:52 | | Rev 2. Only the Mem0 card changed. BATA-2 is done at 19:38:04. |
| 19:39:00 | | Me: a new task, BATA-3: "Refresh the Letta battlecard." The agent starts. |
| 19:40:32 | | A refreshed Letta card on BATA-3, and the Letta part of the BATA-2 document replaced (rev 3). BATA-3 is done at 19:40:47. |
| 19:42:02 | | Nothing waits on the person. 3 tasks done, 0 open, 0 approvals. |

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Time from start to setup done | 3 min 42 s (18:52:22 to 18:56:04) | Not comparable. The sign-in held it 34 minutes (18:52:22 to 19:26:49). |
| Time from setup done or the brief to three cards | 1 min 38 s (to 18:57:42) | 5 min 7 s (19:29:56 to 19:35:03); 2 min 59 s from the accept |
| Time to three cards the person accepts as done | 8 min 13 s from setup (19:04:17) | 7 min 56 s from the brief (19:37:52), with one send-back |
| Time for one rework | 3 rounds, 3 min 13 s (19:01:04 to 19:04:17) | 1 round, 69 s (19:36:43 to 19:37:52) |
| Actions the product asked for | 15: 2 answers, 2 declines, 7 decisions on 5 approve requests (5 approves, 2 send-backs), 4 rule proposals | 6: an organization name, an agent name, a model sign-in, "Get started", the brief, 1 accept |
| Recovery actions the product did not ask for | 4: 2 comments with the setup answers, 1 comment on a done task, 1 task for the lead | 1: open the wizard by its URL and repeat two steps, because the dashboard showed no "Get started" |
| Other actions I chose | 1 rule change; 1 refresh task (BATTLE-14) to test the next prompt | 1 send-back comment (Paperclip asked for no review); 1 refresh task (BATA-3) to test memory |
| Failed runs | 0 of 22 | 0 of 8 |

Run four needed 1 recovery action, and the person held the first approval for 8 hours. This run needed 4 in Hotsauce,
and all four come from one fault: the setup card saves no words (fault 1 below). Paperclip needed 1.

## 2. Does the work happen on its own

Hotsauce: yes, after setup. The team filed, reviewed, corrected and sent out three cards in 8 minutes. It caught a
wrong price on its own. The Watcher read the Mem0 pricing page, the Analyst compared it with the Writer's card, and
filed BATTLE-12 before I read the card. The look-back ran on its own, and the Writer changed its own charter from it.

The person still had to rescue setup. The two answers reached the team only through my comments and my task.

Paperclip: yes, after the sign-in. One agent proposed one task, did it in 2 min 31 s, and closed both tasks. My
send-back comment opened BATA-2 again and woke the agent. The rework took one round. Nothing was left for me.

Paperclip never asked me to approve a card. It marked BATA-2 done and moved on. The task's "Reviewers" and
"Approvers" fields both read "None". A card goes to sellers with no person's check, unless the person reads the task
and comments. Hotsauce held every card for my approval, by the rule in the entry.

## 3. What the person sees

**Hotsauce.**

- The setup cards show a question and "Save the answer", with no place to type. After the click, the thread says
  "You accepted. Nothing was recorded."
- Each setup task also says "The runtime could not continue. The agent is waiting for a yes or no". No agent asked.
  A setup question needs words. Waiting on you lists the four setup rows as asked by "An agent".
- The comment box on a done task reads "Message Analyst" and "say what you want done". The message woke nobody.
- An approve request sits at the top of the task, with the card below it under "Show more". After two send-backs it
  shows "Sent for approval → Changed 2 times on your notes → You approve". That line is clear.
- A rule hold reads "Send out the battlecard: BATTLE-11". An agent's own request reads "Review Battlecard: Zep". Both
  send a card out. The person meets two names for one act.
- The dashboard banner says "1 work item waits for a person". The product removed work items.
- Agents write "operator approval" to the person.
- Published work shows each card's text in a tile that fits. No Slack chip. It now shows 4 cards, two of them Letta.
- The team page shows "What works", "What we know about" each competitor and "What Chris Latimer sends back, and
  why", each with its refresh time and "Correct this".

**Paperclip.**

- After the sign-in, the dashboard showed no way back into the wizard. The wizard at `/BATA/onboarding` started
  again at the agent name and asked me to pick OpenAI again. It did not create a second agent.
- The onboarding task asks one question with two choices. "I have a task in mind" opens a text box.
- The proposal is one sentence with "Details" that restate every limit of the brief. "Accept task" and "Request
  changes" sit under it.
- While the agent works, the task shows "Working for 3 seconds" and the run phase. Each step ends with one plain
  comment that says what was done and what is next.
- The inbox shows each task as unread. It holds no request. "Pending Approvals" on the dashboard read 0 for the whole
  run.
- The cards live in one document on BATA-2, with revisions. The refresh made a second document on BATA-3. There is no
  place like Published work.

## 4. The output

I read every card of both products in full.

**Hotsauce.** I checked three price claims against their pages on 2026-11-01. All three match: Mem0 Free and Custom,
Zep Flex at $125 and Flex Plus at $375, Letta Free with three stateful agents.

**Paperclip.** Its cards hold no price claims. I checked four feature claims of rev 1 and two claims of the rework
against their pages on 2026-11-01. All six match:

| Claim on the Paperclip card | Page | Result |
| --- | --- | --- |
| Mem0 OSS has no graph and no temporal reasoning, and has no Dream. OSS still uses entities to boost ranking. | `docs.mem0.ai/platform/platform-vs-oss` | Match. The page says Graph Memory is "Removed" in OSS, temporal reasoning is "Not supported", Dream is "Not available", and "OSS still extracts entities and uses them to boost ranking." |
| Zep facts carry `created_at`, `valid_at`, `invalid_at` and `expired_at`. | `help.getzep.com/facts` | Match. The page lists "The four fact timestamps". |
| Letta MemFS is Git-backed. Root files go into the prompt. It has no semantic index by default. | `docs.letta.com/concepts/memfs` | Match. "MemFS does not include a semantic or vector index by default." |
| Hindsight requires PostgreSQL with a vector extension. | `hindsight.vectorize.io/developer/installation` | Match. "Hindsight requires PostgreSQL 14+ with a vector extension". |
| Hindsight recall follows entity connections and parses time expressions (rework). | `hindsight.vectorize.io/developer/retrieval` | Match. |
| Hindsight is MIT-licensed (rework). | `github.com/vectorize-io/hindsight` | Match. |

| | Hotsauce Mem0 / Zep / Letta | Paperclip Mem0 / Zep / Letta |
| --- | --- | --- |
| Words | 437 / 356 / 336 | 430 / 414 / 592 (Letta after the refresh; 439 before) |
| URLs (unique) | 14 (4) / 13 (5) / 11 (3) | 13 (6) / 15 (8) / 15 (8) |
| URL and read date on every claim | yes | yes. Discovery questions and proposed tests carry none; they are labelled as recommendations. |
| One card per competitor | yes, one task each | no: one document holds all three cards |
| Decision first | yes | yes: a "Positioning" judgment opens each card |
| "Where we lose" with evidence | yes | yes, a specific case on each card: vector database choice (Mem0), the four-timestamp fact model (Zep), a full agent runtime and Git-diff memory (Letta) |
| "Where we win" names a sourced win | Mem0 no, Zep weak, Letta no | Mem0 yes after the send-back; Zep weak (self-operated install); Letta no ("a mechanism-fit argument, not proof") |
| Objection and answer | 2 per card | 1 per card, plus discovery questions |
| A test with a decision rule | a short test | yes, with synthetic data and pinned settings |
| Fact and judgment labelled | Letta only | every card |
| Prices | competitor prices, checked | none, for any product |
| Hindsight pricing | absent | absent |
| Claims about customers or roadmap | none | none |

Paperclip wrote the better cards again. Each loss names the buyer it applies to and the page that shows it. Each
"objection" corrects a wrong claim a seller might make about Hindsight, for example "Mem0 already has graphs". The
cards keep Mem0 Platform and Mem0 OSS apart, and Zep and Graphiti apart. The Hotsauce cards cite only the Hindsight
FAQ and GitHub page on the Hindsight side. The Paperclip cards cite five Hindsight pages: the overview, installation,
recall, reflect and observations.

Hotsauce is better on prices. Its cards give each competitor's plans, and the Analyst caught one wrong plan list.
Paperclip's cards hold no price, so a seller has no answer to "what does it cost".

Both products leave the win weak. Both cards say no public source shows a win where none was found. Paperclip names
a real win on Mem0 only after my note.

The Paperclip refresh put a second copy of the card preamble inside the Letta part of the BATA-2 document. A reader
of BATA-2 meets the preamble twice.

The Letta rework in Hotsauce took the second option of my note. It replaced the section with one sentence: no public
source shows a win. The two rework runs took 42 and 21 seconds, and their logs hold no web search.

The Watcher's baseline includes "published customer evidence" for each competitor. Its charter tells it to read
customer pages. The person said no claims about customers. No card used the evidence.

**Where it ends up.** Hotsauce: Published work, one tile per sent card. The refresh made a second Letta tile. The
first Letta card (BATTLE-9) still holds the old plan sentence. Paperclip: one document on BATA-2 with three
revisions, and a second Letta document on BATA-3. The refresh replaced the Letta part of the BATA-2 document, so the
main document stays current.

## 5. Does each product remember a send-back?

**Hotsauce: yes.** I sent the Letta card back at 19:01:04: "Where we win" names no point where Hindsight is better.

- The send-back retained `verdict:<BATTLE-9>:r1`, `r2` and `r3` in the bank `hos-battlecards-run-five`, and
  `lookback:<BATTLE-9>:<Writer>` at 19:04:47.
- The look-back changed the Writer's own charter at 19:04:47.
- "What works" refreshed at 19:12:24 with "Submitting scope statements and concessions instead of competitive wins
  (Section 2 failure)".
- The Writer's next card run, on BATTLE-14 at 19:13:30, carried that "What works" in its prompt.
- The next card, BATTLE-15, kept the answer my note allowed: one sentence that no public source shows a win.

Two limits. The next run came from my task BATTLE-14, not from a schedule. "What works" also holds three wrong
statements (fault 8).

**Paperclip: no.** I sent the Mem0 card back at 19:36:43: "Where Hindsight can win" names no documented capability
that Mem0 lacks. The rework fixed the Mem0 card well. Then I gave a second card job, BATA-3 at 19:39:00, "Refresh the
Letta battlecard", with no word about the note.

- The agent's instructions did not change. `AGENTS.md` was 177 bytes with hash `5c0f2e57` before the send-back and
  after BATA-3. It is the one-sentence default from onboarding.
- The BATA-3 run started a new Codex session (`sessionIdBefore` null). The note lived only in the BATA-2 session.
- The BATA-3 run log reads the BATA-2 document 12 times. It never reads the BATA-2 comments, where the note is. It
  names no memory file. The `para-memory-files` skill is installed and was not used.
- The refreshed Letta card keeps the fault the note named. "Where Hindsight can win" reads "This is a mechanism-fit
  argument, not proof of better answers". The same card lists the facts for a sourced win: MemFS has no semantic index
  by default, and local Letta agents search conversations by full text only. It does not name them as a win.

The Paperclip test is harder than the Hotsauce test. The note was about the Mem0 card and the second job was the
Letta card. The fault was the same: a win section that names no capability gap. Hotsauce sent back and refreshed the
same card.

## 6. Task 8.1 pass criteria

| Criterion | Result | Evidence |
| --- | --- | --- |
| The mission has a revision by the lead, with a reason | pass | Revision 2 by the Analyst at 18:56:33: "The answers document has no saved answer text." Revision 3 at 19:04:16: "The task description names Mem0, Zep, and Letta, the priority order, Hindsight, and card claim limits." Revision 3 came from my recovery task BATTLE-13. |
| The rules screen shows the entry's rules and any proposals | pass | The team page listed 7 rules (6 guardrails and "Hold every battlecard for my approval before it goes out.") and, at 19:04:36, 4 proposals with Accept and Remove. The proposals came only after BATTLE-13. |
| The sent-back card produced a look-back and a `kind:verdict` | pass | Hindsight bank `hos-battlecards-run-five`: `verdict:<BATTLE-9>:r1` at 19:01:04, `r2` at 19:03:23, `r3` at 19:04:24, and `lookback:<BATTLE-9>:<Writer>` at 19:04:47. |
| The next card's prompt carries "What works" with that reason | pass | "What works" refreshed at 19:12:24, 11 minutes after the send-back. It lists "Submitting scope statements and concessions instead of competitive wins (Section 2 failure)" and "Requesting review before revisions are saved on the card". The Writer's run on BATTLE-14 at 19:13:30 has `## What the team learned` with "What works" (last refreshed 2026-11-01T19:12:24.685Z). The run happened because I filed BATTLE-14. |
| Each card is one task | fail | The first three cards were one task each (BATTLE-9, 10, 11). The pricing fix BATTLE-12 was a plain child task. The Letta refresh became BATTLE-15, a second Battlecard task for Letta, and Published work shows it as a fourth card. |
| "Waiting on you" shows approve rows only | pass | After setup, Waiting on you held only approve rows (5) and the 4 rule proposals. No agent made an answer request. During setup it held the 4 setup rows, as Answer. |

**Where the prompt is stored.** Hotsauce stores only the prompt's size with the run: a `run_events` row "prompt built"
with `chars`, `skills`, `memories` and `documents`. The text is in the Codex session file of the run,
`~/.codex/sessions/2026/11/01/rollout-*-<runs.session_id>.jsonl`, as the first user message. A person cannot read it in
the product. Paperclip keeps the full run log, with every command, at `/api/heartbeat-runs/<id>/log`.

**Rules decided.**

| Proposed rule | Decision | Reason |
| --- | --- | --- |
| Use only public sources for battlecard claims. | Accepted | It is my answer. |
| Give every battlecard claim its source URL and read date. | Accepted | It is my answer. |
| Do not make a battlecard claim about a competitor's customers or roadmap. | Accepted | It is my answer. |
| Give every battlecard a heading that states where Hindsight loses. | Accepted, then changed to: Give every battlecard a "Where we lose" section with at least one sourced point, or one sentence that says no public source shows a loss. | A heading alone can stay empty. |

The screen has no field for a reason on Accept or Remove. Only Change asks "Why you change it".

## 7. Faults found in Hotsauce

1. **A setup question cannot take an answer.** Both questions in the entry are `verb: "do"`.
   `setupRequestOf` turns a `do` ask into a `confirmation` (`apps/server/src/services/setup.ts`). The server keeps
   `result.note` as the answer, but `ConfirmationForm` has no text field and sends an empty body
   (`apps/web/src/components/tasks/interaction-card.tsx:252`). So the answer is the button label: "What the person told
   the team" reads "Save the answer" under each question. Run four saved real answers. I did not trace when this broke.
   This fault caused all four recovery actions.
2. **A message on a done task wakes nobody.** My comment on BATTLE-7 at 18:59:38 made no wake request. The comment box
   invites the message. It likely lives where a comment creates the `commented` wake for a task's assignee
   (`apps/server/src/services/tasks.ts`). Paperclip opened the done task BATA-2 again on my comment and woke its agent.
3. **The lead does not ask when the answers are empty.** The mission task read an answers document with no answer, kept
   the starting mission, proposed no rule and closed. The `setting-the-mission` skill and the mission task description
   (`missionTaskDescription` in `setup.ts`) do not say to ask the person.
4. **An approve request locks the card before the agent saves its change.** On the Letta rework the Analyst asked for
   approval, then its `update_task` on the card was refused because the request was pending. It asked the person to
   send the card back again. The look-back fixed the habit in the Writer's charter, but the server lets the order
   happen. It likely lives in the agent's task update and `request_approval` (`apps/server/src/services/agent-api.ts`,
   `routes/agent-governance.ts`).
5. **Two request paths send a card out, and one of them leaves no memory.** A rule hold makes "Send out the
   battlecard" with effect `send_out`. An agent's `request_approval` makes "Review Battlecard" with effect
   `complete_task`. Both publish. Only `send_out` retains `kind:published` (`apps/server/src/services/interactions.ts:515`).
   Zep and Letta went out with no `deliverable:` event in the bank.
6. **A refresh is a second card.** The Writer's charter says "A refresh of a card is a child task under it". The child
   is a Battlecard deliverable with the whole card copied. It goes out as its own tile, and the parent BATTLE-9 keeps
   the old text. The entry's `battlecard-craft` skill says "One card per competitor, kept current". The data model
   lives in the entry (`packages/shared/src/solutions/watch-competitors.ts:168-170`). Paperclip's refresh replaced the
   old Letta text in the main document.
7. **The Writer writes before the baseline exists.** Both starting tasks run at 18:56:04. All three cards say "The
   Watcher baseline was not available". The Mem0 card carried plans the page does not list until the Analyst caught
   it. The entry's `begins` have no order (`watch-competitors.ts:274-290`).
8. **"What works" gets three things wrong.** It calls my declines of Slack and Notion "failures". It calls the lead's
   mission revision 2 "sent back". It says the Letta card was approved after "replacing scope descriptions with sourced
   advantages"; the card says no source shows an advantage. The refresh took 11 minutes, against about 5 in Part 5. The
   observation strategy is in the entry's `memory.observations` and in `apps/server/src/services/companies.ts`.
9. **Optional connections still hold the start.** Both connections are `required: false`. The agents started only when
   I declined the second one.
10. **Old words reach the person.** "1 work item waits for a person" on the dashboard. "operator approval" from the
    agents; the Analyst's skill is `asking-the-operator`. "The runtime could not continue … yes or no" on each setup
    task. `pnpm lint:words` does not check these words.
11. **An accepted rule loses its reason.** The proposal row holds "The person wrote: Public sources only." The active
    row has `reason` null, and the screen gives no field for the person's own reason.
12. **The look-back went to the Writer.** The Analyst did both reworks. The look-back names the card's filer.

## 8. The catalog entry and the data behind it

**Hotsauce.** Run three's structure faults, as this run shows them:

- Fault 1 is closed. No document of the organization holds `{{`. Each charter reads "You are the Analyst of the Watch
  competitors and keep battlecards current team."
- Fault 2: the KPI tiles now read "Counted from battlecard rows".
- Fault 4 is open. The role models are still `opus` and `sonnet`.
- Fault 5 is open. A refresh files a second card.
- Fault 6 is half closed. The connections are optional and the tile chip is gone, but they still hold the start.

New in `watch-competitors`:

- Both setup asks are `verb: "do"` with `confirmLabel: "Save the answer"`. A question that needs words is declared as
  an act to confirm (fault 1).
- The Writer's starting task says "Say who they are, where they are strong and where we win". It does not say "where
  we lose". The skill and the person's answer do.
- The Watcher's charter tells it to read "customers" pages. The person's answer forbids claims about customers.
- The memory strategy asks to "Record which cards sellers used to win deals". Nothing in the team records a deal.
- The Writer's charter makes a refresh a child Battlecard task. The skill says one card per competitor (fault 6).
- The Writer's starting task tells it to read the baseline "when it exists", and the two tasks start together
  (fault 7).

**Paperclip** has no catalog. The data behind its one agent:

- The agent's instructions are one sentence that names its role and the organization. Nothing in them is about
  battlecards, and nothing is added after a send-back.
- The agent's Codex settings hold `"search": false`. The agent read every page with `curl` (40 calls in the BATA-3
  run).
- The agent can create agents and skills (`canCreateAgents`, `canCreateSkills`). It used neither.
- The proposed task carries no reviewer and no approver. Nothing asks the person before a card counts as done.

## 9. What Paperclip does better

From this run:

- **The cards.** Each loss names the buyer it applies to and the page that shows it. Facts and judgments are labelled
  on every card. Each card separates the product editions. Each card proposes a test with pinned settings.
- **Fewer actions, and no rescue.** It asked for 3 actions after the sign-in: "Get started", the brief, 1 accept. It
  kept every limit of the brief. Hotsauce lost both setup answers and needed 4 recovery actions.
- **A send-back on a done task works.** My comment opened BATA-2 again and woke the agent. The rework took one round
  and 69 seconds, changed only the Mem0 card, and named a sourced win. Hotsauce needed three rounds for one rework,
  and a comment on a done task woke nobody.
- **A refresh keeps one current card.** It replaced the Letta part of the main document. Hotsauce made a second
  card and left the old one.
- **The run is readable.** The full log of each run, with each command, is on the API. Hotsauce keeps only the
  prompt's size.

## 10. What Hotsauce does better

- **It remembers a send-back.** The note became a verdict, a look-back, a charter change and a "What works" line in
  the next prompt. Paperclip forgot the note when the next task started a new session.
- **The person approves every card.** The rule holds each card until the person approves it. Paperclip marks a card
  done with no review.
- **A second check.** The Analyst caught a wrong price before I read the card. Paperclip has one agent and no
  reviewer.
- **Prices.** Each card gives the competitor's plans. Paperclip's cards give none.
- **Where the result lives.** Published work shows each sent card. Paperclip's cards stay in task documents.
- **Speed after setup.** Three cards 98 seconds after setup. Paperclip took 5 minutes from the brief.

## 11. What this run did not do

- I did the Paperclip half after the Hotsauce half, so the two halves did not run side by side.
- I checked three price claims on the Hotsauce cards and six feature claims on the Paperclip cards. I did not check
  the Hotsauce feature claims or the remaining Paperclip claims.
- I did not read the Watcher's baseline in full.
- I did not wait for a scheduled routine in either product. Each next card run came from my task, BATTLE-14 and
  BATA-3.
- The Paperclip memory test used a different card from the one I sent back.
- I did not fix any fault. A code change restarts the dev server and stops running agents.

Artifacts of the run: every Hotsauce card version is in the session scratchpad under `cards/hotsauce`. Every Paperclip
document revision, the BATA-3 run log and the agent's instructions bundle are under `cards/paperclip5`. Both
organizations stay up for review.
