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
- **The model is knowable and unsaid.** The run's own `system/init` event carries `claude-opus-5[1m]`. Her name
  tag says "runs on Claude Code" and the agents page says "the CLI's default model".
