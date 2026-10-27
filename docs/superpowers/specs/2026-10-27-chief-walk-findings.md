# The Chief walk of 2026-10-27

A new company, the Boss's own objective, driven through the UI. "Hindsight Developer Content": a team that
researches trending agent-memory topics and publishes technically credible content for developers.

## Fixed during the walk

- **Her conversation never refreshed.** `useThread` had no `refetchInterval`. The Boss answered her question,
  she worked for minutes, and the page sat on the last thing she had said before his answer. A reload brought in
  two messages, three account requests and the live work board at once. Nothing was wrong with the company; the
  page was not asking. Now three seconds while a run is live, twenty while none is. Proved live: "What I found"
  went from 5 to 7 with no reload.
- **Two children with the same key.** A custom team may reuse a `roleKey`, and the Chief proposed two hires both
  keyed `researcher`. The board and the approval card keyed their rows off it alone, so React was free to
  duplicate or drop a row.
- **Two hires could share a name.** The Boss approves hire by hire and a ticked hire is named, not numbered, so
  two hires with one name made a tick ambiguous. The propose route refuses it.
- **Hires were named after tasks.** "Battlecard Production", "Claim Verification". The charter asked for a name
  that says what the hire does; it now asks for a job title a real company would put on a team page, and puts
  the work in the mission.

- **The desk put its own board last.** She wrote "I put four hires on your desk" and the accounts card, the work
  board and seven findings stood between that sentence and the team. The step's board goes first now; a step with
  no decision of its own keeps the accounts first.
- **The board card did not fit the card.** A stop and an assignee shared one row in a 260px column and the stop
  could not shrink, so the agent's name ran out past the card onto the column behind. They each get a line, and
  where the busy agent is the card's own assignee the chip stops repeating the name.

## What worked

- **A question with options is a control.** She asked twice with `ask_user_questions`: four options, a free-text
  box, a disabled Submit until one is picked, and a clear "Chief is waiting for an answer" line while it was
  open. Answering collapsed it to "You answered" with the chosen line, and a toast said the agent had been
  woken. This is the single biggest improvement in the walk.
- **Findings carry their provenance.** Seven findings, each with a Source link, a read date and the question it
  answers. Real numbers: 54.1k stars against Mem0's 67.9k, ten posts between 1 and 21 October. Paperclip has
  nothing like this.
- **The account requests say what breaks.** "Without it, every reader number on the board is unmeasured and we
  can only count posts we published." Three of them, each with the sign-in page, in the conversation and in the
  inbox.
- The wizard says company. The starters read as a team's objectives. Command and Enter sends. "1 running" in the
  sidebar and "Chief is speaking" agree.

- **The team she proposed.** Head of Developer Content, Agent Memory Research Analyst, Developer Relations
  Engineer, Developer Audience Manager. Every one is a title a company would put on a team page.
- **The project key.** `HDC` from the company's name. Before the fix this objective would have keyed off the
  Boss's own sentence.
- **Approving a scope.** Benching one hire gave "3 people on the board. 1 benched: approving starts without
  them.", the amber "Developer Audience Manager owned a number. Leave them off and that number has no owner.",
  and a button reading "Hire the 3 on the board". Approving hired all four and started them in one step.

## Still wrong

- **The stepper does not move.** It read "1 of 5 · Objective" while she was two questions and a research run
  deep. `details` and `research` both leave it on step 1, so the one progress indicator on the page says nothing
  for the first several minutes.
- **A waiting task and a running task look the same.** Both carry a spinner on "What is happening now"; only the
  words underneath differ ("Waiting its turn").
- **She says the handoff twice.** The scripted line ("That's your objective, Boss. Let's get started...") and
  then her own paraphrase of it, back to back.
- **She promises one question and asks two.** "One question, then I go and work out what this takes", then "One
  more question, then I start work." Each run asks one, which is the rule; the promise is what is wrong.
- **Nothing says what she is doing while she does it.** Run events name every tool call and the page shows none
  of them. The portrait holds a 270px column through a multi-minute wait.
- **A project per key result gives key soup.** `AMTRME`, `SPPTPB`, `PPMNFR`, `PPHB` — each is the initials of a
  metric sentence ("Agent memory topics ranked by measured engagement"). The objective project's key is fixed;
  the hire projects still key off the metric they move. The board reads as five unrelated companies.
- **Two prefixes in one company.** Her conversation is `HINDSI-1` (the company task key) and the work is
  `HDC-1`, `AMTRME-4`. Paperclip has one.
- **Duplicate access requests.** The accounts card went from "3 waiting on you" to "5", with Umami asked for
  twice.
- **The model is knowable and unsaid.** The run's own `system/init` event carries `claude-opus-5[1m]`. Her name
  tag says "runs on Claude Code" and the agents page says "the CLI's default model".
- **One exhausted quota is discovered once per run.** The operator's Claude subscription hit its monthly limit at
  about 15:36 UTC on 2026-10-27. The adapter did the right thing with each refusal: it read the reset time out of
  the provider's answer and parked the run until `19:00:00 UTC`, which is exactly the hour the provider named.
  It did that 888 times in four minutes, at a peak of 141 runs a minute, before the pending wakes ran out.
  Each run is cheap, because it fails before it spends a token. The waste is the churn, and the ledger now holds
  888 rows that say one thing.

  The two Codex companies kept working through all of it and completed 15 runs, because a ChatGPT subscription is
  a separate quota. So the product already degrades per provider, which is the hard part. What it does not do is
  remember. A first `provider_quota` refusal names an hour, and every covering scope could park on that hour at
  once, the way a budget refusal already parks a wake with `notBefore`. Admission is the natural home: it already
  refuses a wake without starting a run.

## The P11c walk of 2026-10-27, on Codex

Two companies, both driven through the UI with Codex as the harness: "P11c Walk Test" (an initiative, win more
deals against a named competitor) and "P11c Project Walk" (a project, three one-page competitor battlecards).

### The initiative

Her handoff sentence: "This is an initiative, Boss: it runs on, and we measure it. This is an initiative because
the competitive win rate must improve and remain measurable across future deals. Tell me if you just want the one
thing made." She picked `initiative` from "Win more deals against our closest competitor" without being asked to
classify it, which is D1's rule holding.

She asked which company was the closest competitor; the team could not find it from public sources. I told her
Clari, and the tree, the plan, and every workstream used that name across all four key results and six pieces of
work. She drafted the tree before I answered rather than blocking on it.

The plan on her desk: a `TEAM PROPOSAL` card headed "Team proposal", with "How we will deliver it" above the
hires, six workstream rows (the ceiling for four key results: `min(8, 4+2)`), each with `Hands over`, `Moves`,
`Led by`, and the cadence in words: "Repeats: Every day", "Repeats: Every 7 days", "Repeats: Every 30 days", "As
soon as we can" for the two bounded ones. No raw cron expression anywhere. One workstream carried "A test" with
the guess statement in words, no identifier. I did not scroll to the `notDoing` section in the browser, but the
approval's own subject carried three lines ("We are not changing product pricing or packaging.", etc.), so the
data was there even though I did not eyeball the rendered block.

Approving opened 7 projects (the objective project plus the six pieces of work), one open task per workstream
project (four `Deliver:`, two `Set up:` for the routines), four routines with `next_due_at` in the future and
enabled, and 24 runs in the ten minutes around the decision. Every key result had one or two projects behind it
and none had zero or three. Both open guesses that named a `testsAssumptionId` now carry the real task id of the
workstream that tests them (`RCBI-1` and `BCB-1`), confirmed by reading the row back after approval: Task 8 holds
end to end, not only in the test suite.

### The project

Her handoff: she read "written once" and picked `project` directly, no question asked about shape. At `research`
she asked "Boss, which approved P11c value proposition should every card use?" in prose rather than as
options, and separately asked for the battlecard use and the three competitor names as `ask_user_questions` cards.
I answered all of them in the conversation thread rather than the structured control in two cases, because the
questions had already left the structured stage by the time I reached them; the structured ones worked exactly
as the initiative's did.

The plan: "What we hand over" named the three battlecards; "How we will deliver it" listed four workstreams, all
`kind: project`, all "As soon as we can", none naming a number. Approving it opened five projects (the objective
project plus four pieces of work), each with `key_result_id` and `goal_id` both null, one `Deliver:` task each,
and no routine beyond the company's own standing weekly refresh. The stepper's home page moved to the running
view with no number anywhere on it.

### What I did not verify

- I did not decline a plan or bench a hire on a workstream-carrying proposal live; `org-proposals.test.ts` covers
  the dropped-owner reassignment, this walk did not exercise it.
- I did not open the Inbox or Approvals list page for either proposal before approving it, so Task 12's
  `org-proposal-workstreams` section is confirmed by its own test suite rather than by a screenshot from this walk.
- Two of the project's narrowing questions arrived as plain prose rather than `ask_user_questions` cards; I did
  not dig into why those two were prose and the others were cards, since the brief leaves the choice to her
  judgment per question.
- I did not watch a routine actually fire; `next_due_at` sat one, seven, and twenty-eight days out, past the
  window of this walk.
