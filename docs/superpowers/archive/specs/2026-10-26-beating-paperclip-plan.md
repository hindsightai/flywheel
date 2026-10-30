# Beating Paperclip

From the side-by-side of 2026-10-26, where both products were given the same job: competitive battlecards and
a competitive analysis for Hindsight Agent Memory. Notes in `2026-10-26-paperclip-vs-hindsight-ux.md`.

## The one sentence

Hindsight has the better model and Paperclip has the better manners. Hindsight turned a paragraph into nine
measurable numbers and sourced every fact with a read date; Paperclip has no goal, no number and no scoreboard
anywhere. Paperclip asks its questions as forms, approves scope line by line, and reads a document beside the
work that made it; Hindsight asks in prose, approves all-or-nothing, and navigates away.

Nobody buys a model. They buy the manners and discover the model.

## What makes this cheap

Four of the five biggest items are not builds. The machinery is already here and is not wired up.

- `ask_user_questions` is in the agent tool catalog, with options, single or multi select, and allow-other.
  `InteractionCard` already renders it as a form on a task. The Chief does not use either.
- `InteractionCard` is rendered read-only in the task thread and live at the foot. The Chief's conversation
  renders neither.
- Artifacts already group by task; the toggle exists and flat is the default.
- `priceUsage` already falls back to a rate card when an adapter reports no cost. The card has no OpenAI rows
  and `codex-local/parse.ts` throws the model name away.

## Wave 1: the places the Boss acts

Everything here is about the moment a person has to decide something. It is where Paperclip is best and where
Hindsight loses people.

### 1.1 A question with options is a control (defect 117)

**Done.** The Chief wrote "Tell me a name to add or drop" and four indented lines, and the Boss retyped his
answer into a one line box. Twice in ten minutes.

- `chief-charter.md` now decides between the two ways to ask on one question: do you know the answers? If you
  do, `ask_user_questions`, one option per answer you would accept. If you do not, prose.
- The Chief's conversation renders interactions with `InteractionCard`, as the task page does (commit
  `c3e6cce`).
- The free text box stays. The point was never to remove typing, only to stop requiring it.
- Her conversation is a task like any other, so the inbox's Answer button would have sent the Boss to a raw
  task page. The question decision now carries `atChief`, and that button goes to her page.

Measure: the share of Chief questions that arrive with options and are answered by clicking.

### 1.2 Approve a scope, not a proposal (the single biggest gap)

**Done.** Hindsight's team proposal was Approve or Decline, in the Inbox, away from the conversation.
Paperclip's is seven checkboxes with a sentence each, "7 selected · at least 1", a stated consequence for
unchecking, and a button reading "Accept — start on the checked scope", with "Request changes" beside it.

The deeper fault was behind the controls. The Chief's own board already had a box per hire and a live count,
and unticking one sent her a sentence asking for a new proposal: the Boss waited another proposal round for a
team he had already chosen. Approving a subset was not possible at all.

What shipped:

- `ApprovalDecision` takes `approvedHires`, by name. `chooseHires` in `org-proposals.ts` hires those and only
  those. A name the proposal does not carry is refused, so a stale page cannot hire whoever replaced somebody.
- A partly approved proposal writes `partialApprovalComment` on the Chief's conversation, naming who was left
  off and which numbers now have no owner. Without it she delegates to people who were never created.
- `ApprovalSubject` takes a `selection` and draws a box per hire, with the live rule under the list and the
  cost of unticking stated on the hire's own row. The Inbox row and the Approvals card both pass one.
- `request_revision` is an `InboxAction`, so "Request changes" sits beside Approve in the Inbox for every
  approval but a hire. A hire still cannot be sent back: nobody could resubmit it.
- The buttons say what they start: "Hire the 3 checked", "Hire the 2 on the board".
- The proposal is shown where it was raised: `TeamBoard` on the Chief page, which now approves rather than
  asking her to re-plan. Declining is still how the Boss asks for a different team.

Hindsight's content was already better: each hire carries a mission in the Boss's own words and says "Owns a
key result". It was only the controls that lost.

### 1.3 Name the irreversible act in full

**Done.** Paperclip asks "Publish "Carnegie Gave Away Libraries. His Workers Faced Rifles." at Wed, 2026-10-28,
08:00 CT?" with the agent's checksum evidence in the comment above and "Changes" beside "Approve".

- `approvalAct` in `apps/web/src/lib/approval-act.ts` builds one sentence from the typed subject: the verb, the
  thing and the time. It is built from the subject and never from the requester's `title`, because the title is
  prose an agent wrote and the subject is what the server will act on.
- `ApprovalSubject` renders it above the thing, so the inbox row, the approvals card and the detail page all get
  it. The post card's "Goes out Oct 22" footer is gone: the sentence says it.
- A destructive tool call says it cannot be undone, in the sentence rather than as a badge inside a card.
- A team proposal gets no sentence: its own row already names the count and the objective, and its itemised list
  names each hire.
- "Request changes" now sits beside every reject: the approvals card and detail had it, and the inbox gained it
  in 1.2.

### 1.4 One composer rule, and say it

**Done.** Enter sent to the Chief; Command and Enter sent on a task. Both were labelled (commit `680b736`) and
they still disagreed. The task composer's rule now holds in both: Command and Enter sends, Enter is a new line.
The Chief's box is `rows={2}` and still grows with the words. Both buttons carry the same sentence and the same
`aria-keyshortcuts`.

## Wave 2: seeing what came out

### 2.1 Finish the handover (108, 115)

**Already done, outside this plan.** The declared-deliverables work of 2026-10-26 shipped the route, four
tests and the prompt teaching, and shipped no `hand_over` tool, so no agent could call it: eleven finished
tasks and a gallery reading zero. Commit `ae72641` added the tool to `packages/agent-mcp`. Nothing in this
plan depends on that being done again; it is recorded here so the next person does not go looking for it.

**Still in scope:**

- Make the gallery's unit the work, not the artifact: group by task by default, with a count and the newest
  content as the card, and a stack that opens, which is Paperclip's shape. The toggle already exists and flat
  is the default.
- An empty gallery should say what makes something appear in it.
- Verify a real handover end to end on a live company. The route is tested against bytes on disk; no agent has
  yet called the tool, because the tool did not exist until after the running companies were hired.

### 2.2 Read a deliverable beside the work that made it

**Done.** Paperclip keeps the conversation on the left and opens the document in a right panel with a revision
line. This opened a sheet over the whole page, so the Boss could read the thing or the thread it came out of,
never both.

- The document takes the right column, which is where the rail was, and closing it gives the rail back. Files
  and the browser stay sheets: a file list is not read against the thread, and the browser is the work itself.
- `DocumentsPanel` gained a `narrow` layout for that column. Its 240px list down the side left the document
  300px to be read in, so the list goes above it as a row of chips and the document takes the width.
- The revision line was already there: `Revision 2 · by Battlecard Production · Oct 26, 2026, 3:14 PM`, with
  History beside it.
- **No comment count.** Documents in this product have no comments: there is no table, no route and no schema
  for them. Adding one is a feature, not a label, and it is not in this plan.

### 2.3 Link every identifier, everywhere (the Boss's own report)

**Done** for comments, documents and the Chief's lines: `linkify-identifiers.ts` is a remark plugin on
`Markdown`, so one change covers all three (commit `337fa4f`). Teaching the Chief to name objects by their
identifier is still open, and is a charter change.


`TIDEWA-13`, `HINDSI-1` and the rest are plain text inside documents, comments and the Chief's sentences. She
wrote "the tree is on your desk" and gave no way to open it.

- Linkify identifiers in the markdown renderer, which covers comments and documents at once.
- Teach the Chief to name objects by their identifier so the linkifier has something to catch.

## Wave 3: not lying to the Boss

These are small and they are what makes a product feel trustworthy.

### 3.1 A ceiling nobody measured is not met (113)

**Done:** `keyResultMeasured` and `keyResultMet` in `packages/shared/src/api/key-results.ts` (commit `e7e68d4`).


"1 of 9 numbers at target" on a four-minute-old company, and the one at target is "pages per battlecard, 0,
under 1", green, with no battlecard in existence. `keyResultMet` answers `current <= target` and never asks
whether anybody took a reading, while the same row says "Not measured".

- `keyResultMet` returns false when there is no reading.
- The headline counts met, open and unmeasured separately.

### 3.2 The budget must bind (101)

"Month spend $70.16 of $2,500.00" counted 26 Claude runs and ignored 153 Codex runs. A Codex-only company can
never trip its cap.

**Done:**

- `codex-local/parse.ts` hardcoded `model: null`, so every Codex run reached `priceUsage` unpriceable. Codex's
  own JSON stream never names a model — `thread.started` carries a thread id and `turn.completed` three token
  counts — so the adapter's configured model is the only source, and it is threaded in. It stays null when the
  operator left the field empty and codex used its CLI default, which nothing here can know.
- The spend tile says what it cannot see: `Overview.unpricedRunsMonth` is the count of the month's runs the
  figure leaves out, and the tile shows it in place of the budget line and turns warning when it is above zero.

**Still open, and it needs the Boss:**

- The OpenAI rate card rows. I will not write prices from memory; that is the same fault as an invented target
  date, and it would make the cap bind on numbers nobody chose. `RATE_CARD.openai` needs real figures: input,
  cached input, cache write and output cents per million, for each model the company runs, and a version string.
  Until they exist, Codex runs price as `unpriced` and the tile says so rather than understating the month.

### 3.3 Eighteen warnings on a two-minute-old board

**Done.** Nine "Not measured" and nine "No owner" chips on a tree two minutes old, where both were the expected
state.

No clock is involved, because age was never the question. The question is whether a team exists, and the owners
answer it. `nobodyOwnsAnything` in `apps/web/src/lib/goal-tree-marks.ts`: while every number is unowned, the
tree says so once at the top and marks no row. "Not measured" is shown only on a row that has an owner, where it
means that the person whose job this is has not taken a reading; on an unowned row it only repeated "No owner",
and the Boss read it as "somebody should go and count this" when nobody was ever going to.

### 3.4 Dates and identifiers a person would choose (97, 99, 105, 114)

**Done.**

- `AgentProjectCreate.targetDate` is nullable, which reverses R15 on the Boss's call. An agent cannot know when
  a project ends: the team runs in minutes and the world does not, so a required field made the Chief invent a
  month and the board reported it as chosen. R14 still holds wherever there is an end to check. The charter and
  the `create_project` tool both say to give a date only when something outside fixes the day.
- The refresh routine fired every seven days and re-checked facts older than seven days, on companies finished
  in hours: inert twice over, and two numbers written independently in two places that had to agree. There is
  one number now, `REFRESH_PERIOD_HOURS`, and it is 24.
- The objective project's key comes from the company's name, not the project's. A project is named after what
  the Boss said, which is a sentence: his gave `IWCBCA`, and every task under it read `IWCBCA-4`. The company's
  name is the one name somebody chose, which is what Paperclip keys its whole organization off.

## Wave 4: the thing neither product has

The plan document and the objective tree are the same promise written twice. Paperclip's is readable and
unmeasurable. Hindsight's is measurable and unreadable: nine rows that do not explain themselves and do not
open (defect 109), under a nav item the Boss has called useless.

**Done.** The plan is generated from the tree, and it is the team proposal.

- The `org_proposal` subject answers four questions in order: what we are trying to do (`objective`), how we
  will know (`keyResults`), who will do it (`hires`, each with the number it owns named), and what we are not
  doing (`notDoing`).
- `keyResults` is filled by the server from the agreed tree, never by the Chief. The page then says what the
  board says, and she cannot promise a number nobody has. A test sends her own numbers and they are discarded.
- `notDoing` is hers: one to three lines, taught in the charter and in `propose_team`. An objective is a choice,
  and a plan that names no alternative has not made one.
- It is the itemised approval of 1.2, so the page and the checkboxes are one object. There is no second place
  to agree with it and no second copy to drift.
- Each hire used to read "Owns a key result", which sent the Boss to the board to find out which. It names the
  metric now, and falls back to the old line for a proposal raised before these fields existed.

This is the feature Paperclip cannot copy without building objectives first, and it is the reason to choose
Hindsight.

## Wave 5: orientation, once the above is true

**Done:**

- **Live state in one voice.** The Chief page said "Nothing is running on this just now" while the sidebar said
  "1 running". Both were true: the work board counts tasks in the objective's own project, and the sidebar
  counts live runs across the company. Neither said which, so the Boss could not tell which one lied. Each line
  now says what it counts.
- **Say the model, not the harness.** With no model chosen the agents page read "Claude" or "Codex" alone,
  which he reads as the model, and two agents on different models looked identical. It says the CLI's default
  model is in use, which is the true answer and is also the thing to fix.
- **One word for one thing.** The product says company 92 times and the onboarding wizard said organization
  twice. The wizard says company.
- **Starter examples a buyer recognises.** "Use LinkedIn to advance my career" and "Create a YouTube channel
  to make money" are now "Win more deals against our closest competitor" and "Build a video channel that brings
  us customers". The first is the job the Boss actually gave a company on the walk and takes a custom team; the
  second is still a channel, so `video_production` keeps a way in. Their message keys were `linkedin` and
  `youtube`, which named the old copy rather than the idea; they are `competitor` and `channel`.

**Not done, and why:**

- **A "recent" list in the sidebar.** This is a feature, not a label: it needs per-user recent-view state that
  survives navigation and carries live badges. Nothing in the product records what the Boss looked at. It is the
  largest item left in this plan and it is the one with the least evidence behind it — one line of a side-by-side
  note. It should be its own spec.
- **Let the Boss set the model per task.** Also a feature: a model on the task, threaded through admission into
  the adapter, and a control for it. The agents page change above makes the current model honest, which is what
  the defect was about; choosing one per task is new work.

## Order, and why

1. **1.1** is first because it is a charter change and a component already written, and it fixes the thing a
   new user hits in their first two minutes.
2. **1.2** is the biggest single gap and the clearest theft from Paperclip.
3. **3.1** before anything is demonstrated, because a scoreboard that opens by overstating is worse than none.
4. **2.1 and 2.3** next: they are what the Boss has complained about twice, in his words, about finding the
   work product and moving between things.
5. **Wave 4** when the above is solid. It is the differentiator and it is wasted on a product people cannot
   drive.

## What I would not do

- Do not chase Paperclip's look. Hindsight already has a full dark mode: a `ThemeProvider`, a toggle in the
  shell and in the onboarding header, and tokens written per theme. The side-by-side screenshots show
  Paperclip dark and Hindsight light only because light is the default a new browser lands on. Its mascot is
  charming, and neither the theme nor the mascot is why anyone would switch.
- Do not add a plan document as a second object alongside the tree. That is the duplication Wave 4 removes.
- Do not drop the Chief for Paperclip's name-your-own-first-agent. Starting with a manager who proposes a team
  is Hindsight's better answer; it is the approval of that team that needs the work.
