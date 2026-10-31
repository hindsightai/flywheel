# Memory battlecards, run three: Hotsauce against Paperclip

Date: 2026-10-30, 22:21 to 22:51 UTC. Written from a live run of both products in one browser, side by side.

**The job.** The same job as `2026-10-30-paperclip-vs-hotsauce-one-job.md` and
`2026-10-30-battlecards-hotsauce-vs-paperclip.md`. Three battlecards for Hindsight, the open-source agent memory
product by Vectorize, against Mem0, Zep and Letta. Public sources only. No connectors. Every claim carries its
URL and read date. No claims about customers or roadmap. Say plainly where Hindsight loses.

**What we evaluate.** Four questions, the same as the earlier runs:

1. Does the work happen on its own, and how many actions does the person take?
2. What does the person see while the team works?
3. How good is the output, and where does it end up?
4. What is wrong with the catalog entry and the catalog data behind it? This one is new in this run.

**What ran.**

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at edf7811 | `localhost:3100`, SSH tunnel to the Hostinger host |
| Organization | "Memory Battlecards", slug `memory-battlecards` | "Memory Battlecards", prefix `MEMA` |
| Harness | Codex, `gpt-5.6-terra` | Codex, adapter default |
| Agents | 3, from the catalog entry `watch-competitors` | 1, "Competitive Researcher" |
| How the job was given | Two setup answers on work items, two skipped connections | One paragraph in the onboarding task |

Before the run I deleted the Hotsauce organizations Battlecard Lab, Day One Battlecards and Memory Battlecards.
Paperclip's delete route answers 500 and its settings page offers only Archive, so Paperclip's Memory
Battlecards (MEM) and Battlecard Lab (BAT) are archived, not deleted.

## 1. The timeline

All times UTC.

| Time | Hotsauce | Paperclip |
| --- | --- | --- |
| 22:21 | Start. `/` opens the deleted organization: "Organization not found". Its "Create an organization" button goes to the sign-in page. The switcher creates it. | Start. Wizard step 1, the name. |
| 22:22 | Catalog search "competitive" finds the entry. Pick Codex, `gpt-5.6-terra`. Build. Two agents start at once. | Step 2, the agent's name. Step 3, "Connect a model". |
| 22:23 | Answer 1 saved at 22:23:13. Answer 2 saved at 22:23:28. | Codex needs a device sign-in on the remote host. |
| 22:24 | Skip Slack, skip Notion. Setup done. The Writer has filed three Battlecard work items with full cards. The Watcher has filed its baseline as three more Battlecards, and resolved them: three publish approvals wait on the person. | Waiting on the sign-in. |
| 22:34 | The Analyst approves the three cards and marks MEMORY-2 done. Nothing publishes them. | |
| 22:41 | | Sign-in done. Step 4, "Get started". |
| 22:42 | | The brief, as "I have a task in mind". Working at once. |
| 22:43 | Me: send back the three baselines ("not a battlecard"). | Me: accept the proposed task. MEMA-2 starts. |
| 22:44 | Me: file MEMORY-7, "Publish the three approved battlecards", for the Writer. | Researching. "Working for 1 minute, called 15 tools." |
| 22:45 | The Writer blocks: "An operator must resolve CASE-7, CASE-8, and CASE-9 because the case resolver rejects this agent key." | |
| 22:46 | | MEMA-2 done. Three documents on the task, rev 1. |
| 22:50 | Me: resolve CASE-7, 8 and 9 by hand on the work item pages. Published work shows 3. | |

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Time from start to three cards | 3 minutes (22:21 to 22:24) | not comparable: the sign-in held it 19 minutes |
| Time from the brief to three cards | 1 minute after the last answer | 4 minutes (22:42 to 22:46) |
| Time to cards a person can see as done | 29 minutes, and only by hand | 4 minutes |
| Actions the product asked for | 2 answers, 2 skips, 3 bad publish requests | 1 radio, 1 accept, 1 sign-in |
| Recovery actions the product did not ask for | 4: 1 filed task, 3 hand resolves | 0 |
| Failed runs | 0 of 20 | 0 |

The earlier run needed 7 recovery actions and published nothing. This one needed 4 and published 3. The
model, the answers and the first cards now work. The last step, from approval to publish, still does not.

## 2. Does the work happen on its own

Paperclip: yes. One agent, one child task, three documents, done in 4 minutes. The parent task closed itself
without the 8-minute recovery loop of the earlier run.

Hotsauce: the writing happens on its own and fast. The publishing does not. Four faults, each found in this run:

1. **Every role reads "this function sends out Battlecard. File one".** The prompt line added in eb5d221
   names no role. The Watcher filed its baseline as three Battlecards and asked to publish them. The person's
   queue then held three baselines and none of the real cards.
2. **The Writer starts before the answers are in.** Its first run began at 22:22:55. The second answer was
   saved at 22:23:28. None of the three cards says where Hindsight loses, which that answer asked for. The
   Analyst's charter says "Write where we lose as plainly as where we win", and it approved them anyway.
3. **Nobody publishes after the sign-off.** The Writer is told to resolve after the Analyst signs off. The
   Analyst signs off by marking the Writer's task done. A done task wakes nobody.
4. **An agent cannot resolve a work item it knows by identifier.** The Writer called `resolve_case` with
   `caseId: "CASE-7"`. The agent surface takes only a UUID in that slot and refused with `operator_only`. The
   server also answers 400 for `GET /cases/CASE-7`. The refusal sentence says "resolve is the operator's: an
   agent key cannot call it", which is false, and the Writer passed that on to the person.

## 3. What the person sees

- Waiting on a person showed the three baselines as "Publish a card to the people who sell", each with
  "Approve and publish". A person trusting the screen would have published the wrong documents.
- "Ask for a change" records the request, but the review page does not change: "Approve and publish" stays
  and no line says the request was sent.
- The three real cards appeared on no screen until they were published. The dashboard never said "3 cards
  approved, not published".
- The links "CASE-7" in an agent's comment go to `/tasks/CASE-7`, which answers "Task not found".
- The work item page of a card does not show the card. It shows "Nothing follows this stage", a Resolve box
  and a note box.
- Published work now shows each card's text (a8838a9). The text runs past the right edge of the tile.
- Each published tile still carries a "Slack" chip. Slack was skipped.

Paperclip showed "Working for 1 minute, called 15 tools" and one narrative line per step on the task, as
before. It asked for nothing it did not need.

## 4. The output

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Words per card | 205 to 232 | 542 to 593 |
| URLs per card (unique) | 7 to 10 (3 to 4) | 14 to 21 (7 to 8) |
| Read date on every claim | yes | yes |
| Says where Hindsight loses | no, on all three | yes, on all three, under its own heading |
| Objections and responses | one exchange per card | one objection per card, plus discovery questions |
| Separates fact from judgment | no | yes: "Recommendation" and "Inference" are labelled |
| Proposes how to test the claim | no | yes: a bake-off with a decision rule |
| Where it ends up | Published work, as a resolved Battlecard | Three documents on the task, and the Artifacts page |

Paperclip wrote the better cards. Each card opens with a one-sentence decision, compares the products in a
table, says where Hindsight loses, and proposes a test. Hotsauce wrote short, correct, sourced cards that
read as a summary of each pricing page. They miss the one thing the second answer asked for.

Hotsauce put its cards where a person looks for finished work. Paperclip has no equivalent of Published
work; its cards stay on the task.

## 5. The catalog entry and the data behind it

An agent read the catalog schema, the instantiation code and all 14 entries. I checked the first two
findings in the code and in this run.

### Faults in the catalog structure (every entry)

1. **Nothing fills the variables.** The pick sends only name, strategies and harness, and the server sets only
   `function_name` (`apps/server/src/services/solutions.ts:477`). `fillVariables` leaves every other hole as
   written (`packages/shared/src/api/solutions.ts:634-636`). In this run the Analyst's charter reads "You are
   the … Analyst of {{team_name}}. You own what our sellers say about {{competitors}}." No ask is linked to a
   variable, and the schema check does not look for unfilled holes. Section 9, question 1 of the catalog spec
   is open: fill the holes at pick time or read them at run time. A person must decide it.
2. **KPIs count every resolved work item in the function** (`apps/server/src/repos/facts.ts:132-188`).
   "Battlecards published" also counts the two answered questions and the two skipped connections. A report
   is matched to a count by the slug of its name, so renaming a report stops its count.
3. **"No human touch" cannot pass a stop at `every_one`.** The approval resolves the work item as the person.
   Eight entries pair this KPI with an `every_one` publish stop.
4. **Role models are vendor names** (`opus`, `sonnet`) in all 14 entries. The harness default replaces them
   under Codex.
5. **A deliverable type has no identity and no field descriptions.** Nothing says "one per competitor", so a
   recheck files a second card (CASE-13 in this run). Agents fill dates the server knows (`published-on`,
   `last-checked-on`, `sent-on`).
6. **A connection slot is linked to no act.** Every slot has one option. Slack's purpose says "Publish the
   card where the people who sell will see it", but publishing never posts to Slack. The tile chip shows the
   first required slot whether or not it was connected. Ten entries have placeholder slots such as "Your CRM".
7. **BEGINS tasks have no order and no role for the deliverable.** The Writer's first task runs beside the
   Watcher's and before the answers.
8. **The banned-word lint reads only `en.json`.** Entry strings reach the screens. "What this company never
   says" is in this entry's second question. Five other entries have the word in a question, a stop or a title.

### Faults in the `watch-competitors` data

- The KPI promises "read each competitor daily". The routine runs Monday and Thursday. The charter promises
  one card a week. These three disagree.
- `what-changed` is required, but a first card follows no change.
- The stop `change-the-competitor-list` guards an act no code performs.
- Slack and Notion are required. Neither is used. They held the start of every run.
- The weekly review asks for "questions sellers asked". Nothing reads where sellers talk.
- The Writer's charter and the `battlecard-craft` skill disagree. The charter says each version is a new
  work item. The skill says "one card, kept current".

## 6. Where each is better

Paperclip is better at:
- Finishing. One agent, one task, done, with nothing left for the person.
- The card itself: decision first, losses stated, facts and judgments labelled, a test proposed.
- Asking only what it needs.

Hotsauce is better at:
- Speed to a first draft: cards existed 3 minutes after the start.
- A review step: the Analyst read and approved every card.
- Where the result lives: Published work is a place a person can open.
- Setup that needs no terminal. Paperclip needed a device sign-in on the remote host.

## 7. Recommendations, in order

1. **Make publishing an agent act that works.** Accept the identifier `CASE-n` wherever a case id is taken,
   in the agent surface and on the server. Fix the refusal sentence: a slot that is not an id is a bad
   argument, not an operator-only route.
2. **Name the role that files each deliverable.** Add the role to the deliverable type in the entry, and
   print the filing lines only in that role's prompt.
3. **Wake the filer when its work is approved.** When the Analyst marks a task done that has open
   deliverables of its assignee, wake the assignee, or let the sign-off resolve them.
4. **Hold the BEGINS work until the answers are in.** The Writer must not start before the last setup answer.
5. **Show approved-but-unpublished cards on the dashboard.** Show the card on its work item page.
6. Then the catalog changes in section 5, starting with variables (after the open question is decided), KPIs
   counted by type, and a deliverable identity field.

## 8. What this run did not do

- I did not read the Paperclip Zep and Letta cards in full. The counts in section 4 cover all six cards.
- I did not check a single claim in either product's cards against its source page.
- I did not fix any defect found here. A code change restarts the dev server and kills running agents.
- I did not delete Paperclip's archived organizations, and I kept "Hindsight Competitive Intel" (HIN).
- The Hotsauce cards went out without a person's approval, because I resolved them by hand. The publish stop
  never fired for them.

Artifacts of the run: the six cards are in the session scratchpad under `cards/hotsauce` and
`cards/paperclip`. The organizations stay up for review.

## 9. Run four, 2026-10-31

The same job, the same answers and the same brief, after the plan
`2026-10-31-routines-that-run-and-work-you-can-trace.md`. Hotsauce ran at branch `team-runs-on-day-one`, f643c47.
Before the run I deleted the Hotsauce organization `memory-battlecards` and archived Paperclip's `MEMA`.

All times UTC.

| Time | Hotsauce | Paperclip |
| --- | --- | --- |
| 06:11 | Start. The switcher creates "Memory Battlecards". | Start. Wizard steps 1 and 2. |
| 06:12 | Codex, build. Two starting tasks wait in the backlog. 0 runs. | Step 3 needs a device sign-in on the remote host. |
| 06:14:45 | Two answers, two skips. Setup done. All three agents start in the same second. | Waiting on the sign-in. The first code expired at 06:31. The second SSH session dropped. |
| 06:16 | Draft cards for Mem0, Zep and Letta. | |
| 06:24 | One approval waits on the person: "Publish a card to the people who sell: CASE-7". | |
| 06:38 | The Writer blocks MEMORY-2. Its reason: the person must clear the approval first. | |
| 14:24 | | Third code. Sign-in done. "Get started". |
| 14:25:14 | | The brief, as "I have a task in mind". |
| 14:25:56 | | Me: accept the proposed task. MEMAA-2 starts. |
| 14:30 | Still waiting on the approval. 111 runs, 101 of them check-ins. 0 failed. | MEMAA-2 done. Three documents on the task. MEMAA-1 stays open, and the agent starts a closeout loop. |
| 14:34 | Me: approve CASE-7. It publishes. The approval wakes the Writer on no task. It finds "no assigned task or open work item" and stops. MEMORY-2 stays blocked. | |
| 14:53 | Me: a comment on MEMORY-2, "Send the Zep and Letta cards for approval too." The Writer asks with `request_approval`, twice. "Waiting on a person" says "Nothing waits on you". | |
| 15:08 | Me: approve both. They carry no publish. The Writer then resolves CASE-8 and CASE-9, and the stop asks again. | |
| 15:18 | Me: "Approve all 2". CASE-8 and CASE-9 publish. Published work shows 3. MEMORY-2 goes to review. | |

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Time from setup or brief to three cards | 1 minute (06:14:45 to 06:16) | 5 minutes (14:25:14 to 14:30) |
| Time to cards a person can see as done | Not comparable. I held the first approval for 8 hours, then all three published 44 minutes after it. | 5 minutes |
| Actions the product asked for | 2 answers, 2 skips, 5 approvals for 3 cards | 1 radio and the brief, 1 accept, 1 sign-in |
| Recovery actions the product did not ask for | 1 comment | 0 |
| Failed runs | 0 of 111 | 0 |

**What changed since run three.**

- Hotsauce held the work until both answers were in. The agents started in the same second as the last skip.
- The publish stop fired. Hotsauce asked the person before it published. In run three the Analyst approved the
  cards itself, and I resolved them by hand.
- No role filed a baseline as a battlecard. Run three had three of them.
- Hotsauce asked for one approval, for CASE-7. The Writer then blocked MEMORY-2 with the sentence "The operator must
  clear approval 01a190a0-… before I can resolve CASE-7, CASE-8, and CASE-9". The id meant nothing to a person,
  and nothing linked to the approval.

**Why the publish stalled.** Five faults, each fixed on this branch:

1. The stop linked its approval to the work item's tasks. An agent's card has none, so MEMORY-2 named no approval,
   and the approval woke the Writer on no task. The stop now also links the run's task (6660f33).
2. The refusal ended "It waits for approval <id>", and `resolve_case` and the `working-a-case` skill said "say so on
   your task and stop". The Writer did, and never sent CASE-8 and CASE-9. The refusal names no id now, and all three
   say to go on with the other cases (6660f33).
3. A block on a task that an open approval holds replaced the approval's sentence, and nothing cleared it. The
   approval keeps its sentence now (6660f33).
4. "Waiting on a person" listed no approval an agent asked for on a task. It lists them now, with a link to the
   approval (2b06bd5).
5. `request_approval` did not say that a case goes out through `resolve_case`. So the person approved CASE-8 and
   CASE-9 twice. Its description says so now (e9aded2).

The approval page for a `request_approval` names CASE-8 but does not show the card. The person approves a card they
cannot read on that page. This is not fixed.

**The cards.** Paperclip wrote the better cards again.

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Mem0 | about 380 words, 3 sources | 667 words, 8 sources |
| Zep | about 370 words, 4 sources | 709 words, 9 sources |
| Letta | about 390 words, 5 sources | 754 words, 7 sources |

The Hotsauce Mem0 card cites only the Hindsight docs home, Mem0's pricing page and one blog post. Its "Where we
win" section says no public source supports a win. The Paperclip Mem0 card compares retrieval, learning across
sessions, the integration boundary and self-hosting, and it cites a page for each one. The Hotsauce word counts
come from the JSON of each work item and are approximate.

**What run four did not do.**

- I held CASE-7 for 8 hours, because I treated the approval as the person's. In this run I am the person. The
  Hotsauce time to published cards is not comparable for that reason.
- I did not read the Zep and Letta cards of either product in full.
- I did not check any claim against its source page.
- The Paperclip sign-in took three codes over 8 hours, because the person was asleep. The Paperclip times start
  at the brief.
