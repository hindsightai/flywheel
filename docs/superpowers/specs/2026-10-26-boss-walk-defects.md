# What a Boss sees that is broken

Found by running two companies end to end as the Boss, on 2026-10-25/26.
NFT Creative (deleted) and Northwind Works. Every line was seen in the UI or
in a live run, not reasoned about.

## Fixed in this session

1. **A hire had no clock.** Only `supervisor` and `chief_of_staff` had an entry in
   `AGENT_ROLE_HEARTBEATS`; every other hire took the column default and started with
   `intervalSec: 0`. Four agents each did one task, left it in review, and never woke
   again. Five key results stayed at zero. Fixed with `DEFAULT_HIRE_HEARTBEAT`.
2. **The Chief had no clock during onboarding.** `onboarding.ts` zeroed her timer for
   the whole orientation so it could not interrupt the Boss. She posted the objective
   tree, scheduled no wake, and the company stopped for good with no pending wake
   anywhere. Now 120s through the orientation.
3. **The tree was an approval gate.** She waited for the Boss to say the draft was
   right before `mark_okr_agreed`. A company stopped there until a human signed a
   board. She now posts it, says he can change any number, and carries on.
4. **"Come back in an hour."** Three hardcoded places sent the Boss away at the exact
   moment his company started working: the handoff line, the post-approval line, and
   the `writing-okrs` skill. All three named what is running instead.
5. **Hires were given fake human names.** The brief said "give every hire a person's
   name, first and last", against a product that names agents for their role.
6. **The desk was empty at the handoff.** The stage rendered an access card and a
   findings card; at that moment there is nothing to connect and nothing found. Added
   the work board and the live team card.
7. **The research task title** read "Find out what it takes to I want to create NFTs
   of different characters", because the template assumed an infinitive.

## Still broken

8. **The blocked board says nothing.** Nine cards in BLOCKED, every one an identical
   grey "Waiting · stopped 8m" chip. The card does not say what it waits on, whether
   that thing is moving, or which blocker is the real constraint — though the task
   knows (`blocked_reason_params.blocker` = "HCECG-2, HCECG-3") and 18 relations are
   recorded. "stopped 8m" is runtime vocabulary, not a reason.
9. **No chain is visible anywhere.** HCECG-2 → HCECG-4/5/6 → HCECG-7 is a real
   dependency ladder. No screen draws it. The Boss cannot see the critical path.
10. **`in_review` is a dead end.** Work lands there and nothing reviews it. On NFT
    Creative four agents each said "human approval is next" on four finished
    deliverables, and nobody was ever asked. Paperclip keeps the work moving when no
    *user* is assigned (`policy.ts` `reviewParticipantApplies`, `!issue.assigneeUserId`);
    Hindsight always stops.
11. **Key results never move.** Northwind produced 12 documents, including one whose
    whole purpose is "the counting rule for the key result", and every number is still
    0/251. Nothing writes `current`.
12. **The Chief does not manage her team.** Twelve documents produced; she has said
    nothing to the Boss about any of them, raised no blocker, and reported no number.
13. **Deliverables are hidden.** A task's documents sit behind an unlabelled icon that
    opens a drawer, closed by default. The task page shows a sentence *about* the work
    instead of the work.
14. **Numbers can be left unowned.** `hires` is capped at `max(4)` and a tree can carry
    more leading key results than that (Northwind: 9 numbers, 4 hires, 5 unowned).
    Nothing says who moves the rest.
15. **Internal monologue reaches the Boss.** Observed in the conversation: "I schedule
    no wake, because I wait for a person." Runtime vocabulary posted as a message.
16. **OKR jargon on the Boss's screen.** `draft`, `clarified`, `leading`, `lagging`,
    `fact`, `assumption` as bare pills on the board he is asked to read.
17. **An invisible per-agent spending limit stopped a funded company.** FIXED. Every hire
    carried `maxDailyCostCents: 500` and the Chief `700`. The company budget was $2,500 and
    $30.40 was spent, so the Boss read "NORTHW-2 is stopped by the daily cost cap of the
    Safety Researcher" as a limit he never set. No page showed the number and no page raised
    it. Hires now carry no cost cap, `0058_the_budget_is_the_spending_limit.sql` clears the
    ones already written, and a cap that is set now names its amount in the sentence.
18. **A refused run is logged as Failed.** The five red rows at 19:49-19:52 on Northwind are
    the $5 cap refusing admission. Nothing failed. The Boss reads a run table of failures
    for a policy decision.
19. **The board's "Waiting" chip hid the reason.** FIXED. A dependency wait now reads
    "Waiting on DFMWP-2, DFMWP-3" and a queued-behind-the-agent wait reads "Guide Writer is
    busy". Before, both read "Waiting".
20. **The Chief's tasks are attributed to the Boss.** DFMWP-1 shows "Boss created this task"
    over a description addressed to the Guide Writer. The Boss did not write it.
21. **Relations are blank on a task that has children.** DFMWP-1 shows "No relations" and an
    empty Parent field beside "Subtasks 5".
22. **A failed run says nothing.** FIXED. The run page showed a red "Failed" pill, a
    collapsed system group, and no reason, though `failureCode` and `failureMessage` were
    on the run the whole time. Five runs failed in four minutes on Northwind and every one
    was a dead end.
23. **The agents run a human calendar on work that takes minutes.** THE WORST ONE. Observed
    on RCCFD-3: "The due date was 30 October 2026", "round 1 closes four days early", "I
    report it on RCCFD-5 on 1 November 2026", "I wait for Guide Writer to answer the 11
    comments. My assumption says two working days". NORTHW-2: "Due 2026-10-28". The Chief:
    "see you in a few hours". The reply took one wake, which is minutes. Every agent invents
    days and weeks because nothing tells it that a company of agents does not have working
    days. A Boss watching this sees a product that invents its own delays. Systematic: the
    rule belongs in `HOW_YOU_WORK`, in the Chief's brief, and in every skill that teaches
    handing work over, so no single prompt is the place it lives.
24. **The Artifacts page is empty on a company that made fifteen documents.** FIXED. It said
    "Nothing produced yet. What your agents make will appear here." The only writer of an
    artifact row was `POST /artifacts`, which is not on the agent surface, so a company whose
    agents work by writing documents had an empty gallery for good. A document an agent
    writes now registers as a document artifact in the same transaction.
25. **Raising the limit did not start the work.** FIXED. The Boss raised Northwind's budget to
    $2,500 and the team stayed stopped, because a policy was only re-evaluated after a booked
    cost and a paused agent books none. The product's own sentence says "work resumes when
    you raise the limit". `budgets.upsert` now re-decides the stop, resumes a scope the new
    limit no longer stops, and `agents.patch` does the same for a daily cap.
26. **The product called the Boss the supervisor.** FIXED on the task strip: "The supervisor
    wrote this sentence" sat under a line that read "Chief looked at this", on a company with
    no supervisor agent. The strip now names whoever actually looked.
