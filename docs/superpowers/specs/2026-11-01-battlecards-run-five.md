# Battlecards, run five: Hotsauce against Paperclip

Date: 2026-11-01, 18:52 to 19:18 UTC. Written from a live run of both products in one browser, side by side. This is
Task 8.1 of `docs/superpowers/plans/2026-10-31-teams-that-learn.md`.

**The job.** The same job as run three (`2026-10-30-memory-battlecards-run-three.md`). Three battlecards for
Hindsight, the open-source agent memory product by Vectorize, against Mem0, Zep and Letta. Public sources only. No
connectors. Every claim carries its URL and read date. No claims about customers or roadmap. Say plainly where
Hindsight loses.

**What we evaluate.** The four questions of run three:

1. Does the work happen on its own, and how many actions does the person take?
2. What does the person see while the team works?
3. How good is the output, and where does it end up?
4. What is wrong with the catalog entry and the catalog data behind it?

Then the pass criteria of Task 8.1.

**What ran.**

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at e0323815 | `localhost:3100` |
| Organization | "Battlecards Run Five", slug `battlecards-run-five`, new | "Battlecards Run Five", prefix `BATA`, new |
| Harness | Codex, `gpt-5.6-terra` | Codex ("OpenAI, Subscription"), never connected |
| Agents | 3, from the catalog entry `watch-competitors` | 1, "Competitive Researcher", never created |
| How the job was given | Two setup answers, two skipped connections | Not given: the run stopped at step 3 |

I created both organizations fresh. I did not delete `memory-battlecards`, and I changed no other organization in
either product.

**Paperclip stopped at step 3.** "Connect a model" asked for a Codex device sign-in on the machine that runs
Paperclip: "Run this in a terminal on that machine and finish signing in in your browser." The rule for this run is
to enter no credential and to start no sign-in. So I recorded it at 18:53 and continued with Hotsauce only. Paperclip
made the organization `BATA` at step 1, at 18:52:22. It has 0 agents, 0 tasks and 0 approvals.

## 1. The timeline

All times UTC. Times come from the database where it holds them.

| Time | Hotsauce | Paperclip |
| --- | --- | --- |
| 18:52:22 | Start. The switcher creates "Battlecards Run Five". The catalog opens. | Start. Step 1 creates the organization `BATA`. |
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
| 19:18:19 | Nothing waits on the person in either product. 15 tasks done, 0 open. | Nothing waits. |

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Time from start to setup done | 3 min 42 s (18:52:22 to 18:56:04) | not reached |
| Time from setup done to three cards | 1 min 38 s (to 18:57:42) | not reached |
| Time to three published cards | 11 min 55 s from the start, 8 min 13 s from setup (19:04:17) | not reached |
| Actions the product asked for | 15: 2 answers, 2 declines, 7 decisions on 5 approve requests (5 approves, 2 send-backs), 4 rule proposals | 3: a name, an agent name, a model; then a device sign-in, not done |
| Recovery actions the product did not ask for | 4: 2 comments with the setup answers, 1 comment on a done task, 1 task for the lead | 0 |
| Other actions I chose | 1 rule change; 1 refresh task (BATTLE-14) to test the next prompt | 0 |
| Failed runs | 0 of 22 | 0 |

Run four needed 1 recovery action, and the person held the first approval for 8 hours. This run needed 4, and all four
come from one fault: the setup card saves no words (fault 1 below).

## 2. Does the work happen on its own

Hotsauce: yes, after setup. The team filed, reviewed, corrected and sent out three cards in 8 minutes. It caught a
wrong price on its own. The Watcher read the Mem0 pricing page, the Analyst compared it with the Writer's card, and
filed BATTLE-12 before I read the card. The look-back ran on its own, and the Writer changed its own charter from it.

The person still had to rescue setup. The two answers reached the team only through my comments and my task.

Paperclip: no. It needs a sign-in on its host before any agent runs.

## 3. What the person sees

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

## 4. The output

I read every Hotsauce card in full. I checked three price claims against their pages on 2026-11-01. All three match:
Mem0 Free and Custom, Zep Flex at $125 and Flex Plus at $375, Letta Free with three stateful agents.

| | Mem0 (BATTLE-11) | Zep (BATTLE-10) | Letta (BATTLE-9, then BATTLE-15) |
| --- | --- | --- | --- |
| Words | 437 | 356 | 336 |
| URLs (unique) | 14 (4) | 13 (5) | 11 (3) |
| URL and read date on every claim | yes | yes | yes |
| Five parts in the skill's order | yes | yes | yes |
| "Where we lose" with evidence | yes | yes | yes |
| "Where we win" names a sourced win | no: an interface difference, "not a performance comparison" | weak: open source, and Zep's Graphiti is open source too | no: one sentence says no public source shows a win |
| Claims about customers or roadmap | none | none | none |
| Fact and judgment labelled | no | no | yes |
| Hindsight pricing | absent | absent | absent |

The cards obey every limit the person set. They are honest about losses. They are weak where a seller needs them
most: no card names a win a seller can prove. The Hindsight side of each card cites only the FAQ and the GitHub page.
No card gives Hindsight's own price.

The first Mem0 card named Hobby, Starter at $19 and Pro at $249. The page lists Free and Custom. The Analyst caught it.

The Letta rework took the second option of my note. It replaced the section with one sentence: no public source shows
a win. That follows the note. The two rework runs took 42 and 21 seconds, and their logs hold no web search.

The Watcher's baseline includes "published customer evidence" for each competitor. Its charter tells it to read
customer pages. The person said no claims about customers. No card used the evidence.

Where it ends up: Published work, one tile per sent card. The refresh made a second Letta tile. The first Letta card
(BATTLE-9) still holds the old plan sentence.

Paperclip wrote nothing in this run. In runs three and four its cards were longer and better: a one-sentence decision,
a table, a loss section and a test.

## 5. Task 8.1 pass criteria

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
the product.

**Rules decided.**

| Proposed rule | Decision | Reason |
| --- | --- | --- |
| Use only public sources for battlecard claims. | Accepted | It is my answer. |
| Give every battlecard claim its source URL and read date. | Accepted | It is my answer. |
| Do not make a battlecard claim about a competitor's customers or roadmap. | Accepted | It is my answer. |
| Give every battlecard a heading that states where Hindsight loses. | Accepted, then changed to: Give every battlecard a "Where we lose" section with at least one sourced point, or one sentence that says no public source shows a loss. | A heading alone can stay empty. |

The screen has no field for a reason on Accept or Remove. Only Change asks "Why you change it".

## 6. Faults found in Hotsauce

1. **A setup question cannot take an answer.** Both questions in the entry are `verb: "do"`.
   `setupRequestOf` turns a `do` ask into a `confirmation` (`apps/server/src/services/setup.ts`). The server keeps
   `result.note` as the answer, but `ConfirmationForm` has no text field and sends an empty body
   (`apps/web/src/components/tasks/interaction-card.tsx:252`). So the answer is the button label: "What the person told
   the team" reads "Save the answer" under each question. Run four saved real answers. I did not trace when this broke.
   This fault caused all four recovery actions.
2. **A message on a done task wakes nobody.** My comment on BATTLE-7 at 18:59:38 made no wake request. The comment box
   invites the message. It likely lives where a comment creates the `commented` wake for a task's assignee
   (`apps/server/src/services/tasks.ts`).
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
   lives in the entry (`packages/shared/src/solutions/watch-competitors.ts:168-170`).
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

## 7. The catalog entry and the data behind it

Run three's structure faults, as this run shows them:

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

## 8. What Paperclip does better

In this run Paperclip produced nothing, so the comparison is about the start only.

- It makes the organization at the first step and asks for one field per step.
- It names the one thing it needs, a model sign-in, and shows the exact command. Hotsauce asked for two answers and
  then dropped them.
- It asks for nothing it does not use. Hotsauce still asks about Slack and Notion, which no step uses.

From runs three and four, not seen again here: Paperclip's cards open with a one-sentence decision, compare in a table,
label facts and judgments on every card, and propose a test with a decision rule.

Hotsauce is better in this run at everything after setup: speed (three cards 98 seconds after setup), a review that
caught a wrong price, a rule hold on every card, a look-back that changed a charter, and a prompt that carries what the
team learned.

## 9. What this run did not do

- Paperclip never ran an agent. I entered no sign-in, by the rule of this run.
- I checked three price claims against their pages. I did not check the feature claims.
- I did not read the Watcher's baseline in full.
- I did not wait for a scheduled routine. The next card run came from my task BATTLE-14.
- I did not fix any fault. A code change restarts the dev server and stops running agents.

Artifacts of the run: every card version is in the session scratchpad under `cards/hotsauce`. Both organizations stay
up for review.
