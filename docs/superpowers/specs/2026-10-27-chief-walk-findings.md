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
