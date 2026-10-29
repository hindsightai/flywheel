# P5 — Stops, and moving them

Three plans. P5.1 is the table and the refusal. P5.2 is the counter. P5.3 is the offer to loosen.

Read `docs/superpowers/specs/2026-10-28-what-the-product-stores.md` section 9 first. It is the source
for every shape here, including the two starting defaults and the loosening rule.

A stop is an act that waits for a person.

---

## What the survey found

**There are three approval mechanisms today.** `the-code-we-have.md` section 7 recorded them:

| Mechanism | State |
| --- | --- |
| `approvals` table | Live. Eight subject kinds. An agent can never decide one. |
| `pipeline_transitions.requiresApproval` | Written, read back, surfaced in `nextStages`. `transition()` never consults it. The settings page hardcodes it false. |
| `decisions` table | Live, separate. |

P5 replaces all three with one stop table. It does not add a fourth.

**One rule in today's code is correct and stays.** An agent can never decide an approval. It needs a
signed-in user and the `approvals:decide` claim, checked at
`apps/server/src/auth/capability-table.ts:65`. Every task below keeps that check.

**P2 declared the stops and stored none of them.** `packages/shared/src/api/solutions.ts:129` holds
`SolutionStop`: a key, the act, where it starts, and where it may loosen to.
`run-a-youtube-channel.ts:71` declares three. `instantiate()` reads the array and writes nothing.

**P2.1 added the approval effect.** `approvals.effect`, `effect_state` and `effect_error` exist, and
`ApprovalEffect` has one shape, `publish_deliverable`. So approving already does something rather
than only recording a decision. P5 builds on that rather than replacing it.

---

## What is out of scope, by instruction

The Boss said on 2026-10-28 to move governance and per-user approvals out of scope.

So P5 does **not** ship human members, roles, permissions, named approvers per function, or routing
between people. A stop waits for a person. Any signed-in user with `approvals:decide` is that person.

The program plan's old P5 summary said otherwise. It is corrected in commit `e210610`.

---

## Decisions this plan makes

**1. A stop belongs to a business function and an act.** Unique on `(business_function_id, act_key)`.
The solution declares the act; the function stores the current setting.

**2. The three settings are `every_one`, `a_sample` and `never`.** `STOP_SETTINGS` already names them
at `solutions.ts:125`. A `a_sample` stop needs a sample rate, so the row carries `sample_one_in`,
defaulting to 5.

**3. Where a stop may move is declared, and the server enforces it.** `canLoosenTo` is an ordered
list. A request to set a stop to a value not in that list is refused, even from a signed-in user.
A stop with an empty list never loosens. The YouTube `change-the-strategy` stop is that case.

**4. Loosening is always a person's act.** The product offers. It never applies. There is no
scheduled job and no threshold that moves a setting.

**5. Tightening is always allowed.** A person may move any stop back to `every_one` at any time,
whatever `canLoosenTo` says. The list restricts loosening only.

**6. The counter counts in a row, and a change resets it.** Clean approvals in a row is the number the
offer rests on. One request for a change sets it to zero. Without the reset the offer could rest on
23 approvals and 11 rejections.

**7. The server refuses the act, not the agent.** An agent that tries to publish past an
`every_one` stop gets a 409 naming the stop and the approval it must wait for. The refusal is a
sentence a person can read on the work item's own timeline.

---

## Constraints

- Ports: web 3200, API 4800, database 5440.
- Never run two server test shards at once. They share one Postgres. Use `HOS_DATABASE_URL` to take a
  database of your own when another agent is working.
- `git add` specific paths. Never `-A`.
- Generate a migration with `npx drizzle-kit generate --name <name>` from `packages/db`. Match the
  style of `packages/db/migrations/0001_business_functions.sql`.
- Simplified Technical English in every comment, test name and report. Read `CLAUDE.md` first.
- `services/pipelines.ts` is over 1000 lines. Read the transition path before changing it.

---

## P5.1 — One stop table, and the refusal

### Task 1.1 — The table

- [x] `stops` table: `id`, `company_id`, `business_function_id`, `act_key` (slug), `act` (the words),
      `setting` (the named set), `sample_one_in` integer default 5, `can_loosen_to` jsonb array
      default `[]`, `clean_in_a_row` integer default 0, `changes_asked` integer default 0,
      `last_offered_at` timestamptz nullable, `created_at`, `updated_at`.
- [x] Unique on `(business_function_id, act_key)`.
- [x] `services/stops.ts` with `listForFunction`, `get`, `setSetting`, `recordClean`, `recordChange`,
      and the `*Within` variants `instantiate()` needs.

### Task 1.2 — The solution writes them

- [x] `instantiate()` writes one stop per STOPS AT line, in its existing transaction.
- [x] Apply the two starting defaults from the spec, and write them as code with the reason in a
      comment:
      - A function that declares no deliverable type gets an `every_one` stop on any change it makes.
      - A function that messages a person outside the company gets an `every_one` stop on the first
        message.
- [x] Test: picking Run a YouTube channel leaves three stops, with `publish` at `every_one` and
      `reply-to-a-comment` at `never`.
- [x] Update the P2.2 note in `2026-10-28-p2-one-function-end-to-end.md`: STOPS AT is no longer
      declared-and-unwritten.

### Task 1.3 — The refusal

- [x] `services/stops.ts` `check(companyId, businessFunctionId, actKey, caseId)` answers `allow`,
      `wait` or `sample_allow`. `a_sample` allows when the work item's position in the sequence is not
      the one in N.
- [x] The act paths call `check` before they act. Find every one of them and list them in the report.
      Start with the publish path that `ApprovalEffect.publish_deliverable` already serves.
- [x] A `wait` opens an approval carrying the effect, and the act returns 409 naming the stop.
- [x] An agent can never decide that approval. Keep the `approvals:decide` check.
- [x] Test: an agent publishing past an `every_one` stop gets 409, an approval exists, and the
      refusal appears on the work item's timeline.
- [x] Test: the same agent with the stop at `never` publishes and no approval is created.
- [x] Test: with the stop at `a_sample` and `sample_one_in` 5, four of five go and one waits.

### Task 1.4 — Retire the other two mechanisms

- [x] `pipeline_transitions.requiresApproval`: the survey says nothing consults it and the settings
      page hardcodes it false. Implement it through `stops` or delete the column. Decide, say which,
      and say why.
- [x] The `decisions` table: fold it into stops or state plainly what still needs it. Do not leave
      three mechanisms.
- [x] `services/inbox.ts` `buildDecisions` computes the waiting set from seven sources. P2.3 shipped
      `GET .../waiting` beside it. P5 is the phase that removes the duplication. Delete the computed
      union only when the stop table answers everything it answered.

### What P5.1 did with the three mechanisms

**`approvals` stays.** It is the one mechanism on an act. A stop that waits opens an approval carrying
`{ kind: "publish_deliverable", caseId }`, so saying yes does the act. `approvals.effect` is written for the
first time.

**`pipeline_transitions.requires_approval` is deleted**, column and field. Nothing consulted it, the settings
page hardcoded it false, and an edge cannot say which act waits: the question is per act, and `stops` answers
it per act. Migration `0006_stops.sql` drops the column.

**`decisions` stays, and it is not a gate.** `raise_decision` writes a question a person answers, and its own
description says it does not stop the run. It gates no act and carries no effect. Six tables hang off it that
a stop has no answer for: the queues, per-person snoozing, the retention window, the summary harness and its
examples. The comment at the head of `services/decisions.ts` records this.

**`buildDecisions` stays.** A stopped act reaches the inbox through the approvals loop it already has, so
stops added no source. Its other five sources are not acts on a business function and have no act key to read
a stop by: a question an agent asked, a spent budget, a comment held under review, a credential, and an
account to connect.

### What P5.1 guards, and what it does not

`POST /cases/{id}/resolve` is the publish path. Finishing a deliverable sends it out of the company, the type
names that act in `completedBy`, and the act key is that word. The other three case writes an agent can reach
(claim, transition, block) are steps inside the company, and the spec says a function runs every step it can
without asking.

Two outward acts are not guarded by a stop, and both are named in the P5.1 report: a task comment that a chat
channel publishes outside the company, and a tool call through the gateway. Neither is an act on a business
function, so neither has an act key. The tool call has its own `tool_action` approval, which is part of the
`approvals` mechanism P5 keeps.

**Six of the eight stored stops are read by nothing.** The act key comes from the deliverable type's
`completedBy`, and only `publish` on the YouTube function matches an act path. `change-the-strategy`,
`reply-to-a-comment` and all three order-to-cash stops are rows nothing consults. The spec's
first-message default is stored and never read for the same reason.

This is the honest limit of P5 as planned, and it is worth stating plainly rather than burying: the
stop mechanism works for one act, on one function, and the table is ready for the rest. Two things
would close it, and neither is in this plan.

1. **A task comment is the one agent write that reaches outside the company today.**
   `chat-channels.ts publishComment` sends it to Slack, Discord, Telegram, email or GitHub. A task
   carries no business function, so there is no act key to read a stop by. The spec's own default
   says a function that talks to a customer stops before the first message, and today nothing does.
   Closing it means giving a task a business function, or reading the stop through the task's case.
2. **An act key only exists where a solution's STOPS AT line matches something the code does.**
   `send-the-invoice` and `write-off-a-debt` name acts no code performs yet. Those stops cannot fire
   until order-to-cash has the code to fire them.

---

## P5.2 — The counter

### Task 2.0 — Make saying yes do the act

**No task in this plan asked for this, and the gate needs it.** My gap, found by the P5.1 report.

P5.1 opens an approval carrying `{ kind: "publish_deliverable", caseId }` with
`effect_state: "pending"`, and nothing runs it. So a person approves, the row says approved, and the
work item stays open. That is the state `approvals.effect_state` and `effect_error` were added for:
`the-code-we-have.md` section 7 recorded that a `generic` approval had no way to say the act failed,
so the row read as approved while nothing went out.

- [x] Deciding an approval `approved` runs its effect. `publish_deliverable` resolves the work item
      through the act the deliverable type names in `completedBy`, the same path
      `POST /cases/{id}/resolve` takes, with the stop check skipped because the person just approved.
- [x] The effect runs in the decision's transaction. `effect_state` moves to `done`, or to `failed`
      with the sentence in `effect_error`. A failed effect never leaves the row reading approved with
      nothing done.
- [x] Model it on `taskInteractions.resolve`'s `onAccept` hook at `services/interactions.ts:108`,
      which P2's plan named as the only decision-materialises-a-thing callback in the repo.
- [x] Test: a person approves and the work item resolves, with `effect_state` `done`.
- [x] Test: an effect that throws leaves `effect_state` `failed`, `effect_error` set, and the work
      item open.
- [x] Test: an agent still cannot decide it. Keep the `approvals:decide` check.

### Task 2.1 — Count clean approvals

- [x] Deciding an approval that carries an effect updates the stop behind it. Approved with no change
      asked increments `clean_in_a_row`. Revision requested or rejected increments `changes_asked`
      and sets `clean_in_a_row` to zero.
- [x] Do this in the same transaction as the decision. A decision that counts nothing is a decision
      the offer cannot rest on.
- [x] Test: approve three, ask for a change, approve two. `clean_in_a_row` is 2 and `changes_asked`
      is 1.

### Task 2.2 — Show the record

- [x] `GET .../business-functions/{id}/stops` returns each stop with its setting, its counts, and
      whether it may loosen.
- [x] The settings screen lists one row per stop: the act, the setting, the record, and the control.
      Follow the UX spec section 5.8.

### What P5.2 did

**Saying yes does the act.** `services/approval-effects.ts` is what a decision hands the effect to.
`approvals.decide` calls it inside the deciding transaction, so one transaction holds the decision, the
act and the count. `publish_deliverable` closes the work item through `pipelines.resolveCaseWithin`,
which is the close `POST /cases/{id}/resolve` performs.

**It cannot re-enter the stop check.** The route calls `stops.guard`. The close does not call it, and the
effect calls the close straight. `guard` also answers `allow` to anybody but an agent, and the person
deciding is signed in, so a second guard would have nothing to refuse either way.

**A failed act keeps the decision and says why.** The act runs in a savepoint. An act that throws rolls
back to the savepoint, the row still reads approved, `effect_state` reads `failed`, and `effect_error`
carries the sentence. A rejection writes `failed` with "A person refused it, so the act did not happen."
A revision requested leaves `pending`, because the requester may resubmit and a person may then approve.

**The count records what the person decided.** A clean approval counts even when the act then fails:
the number is what the person decided about the work, and an act that broke afterwards is not a change
they asked for. The stop is read by the id the approval's payload carries, so the count reaches it even
when the work item is gone.

**The screen.** `GET .../business-functions/{id}/stops` lists every stored stop, and
`PUT .../stops/{actKey}` moves one setting. Settings has a page of its own, Who approves what, with one
row per stop: the act, the record, where it may move, and the control. The control offers every
tightening and only the loosenings `canLoosenTo` declares, and the server refuses anything else.

**What P5.2 did not do.** The business function page's "who approves what" list read the solution's declared
`startsAt` and never the stored setting, so it was wrong for a stop a person had moved. Task 3.0 below fixed
it. The approval screens show neither `effect_state` nor `effect_error`, so a person reads a failed act on the
work item and never on the approval. That one is still open.

---

## P5.3 — The offer

### Task 3.0 — The function page shows the wrong setting

P5.2 found this and could not fix it inside its own scope.

`apps/web/src/components/business-functions/business-function-page.tsx:220` reads the solution's
declared `startsAt`. It never reads the stored setting. So a person moves a stop to a sample on the
settings screen, returns to the function page, and the page still says every one.

This matters more now than it did an hour ago. P5.3 puts the offer on that page, and an offer that
rests on a setting the page is reading wrong is worse than no offer.

- [x] The function page reads the stored stop, through the route P5.2 shipped:
      `GET .../business-functions/{id}/stops`.
- [x] Add the stops route to the shared `teamRoutes` fixture. Every team screen test uses it, which is
      why P5.2 left this alone.
- [x] Test: a stop stored at `a_sample` shows as a sample on the function page, whatever the solution
      declared.

### Task 3.1 — When to offer

- [x] `services/stops.ts` `offerFor(stop)` returns the next setting to offer, or null. It offers when
      `clean_in_a_row` reaches a threshold and `can_loosen_to` holds a next value.
- [x] The threshold is a constant with the number in its name and the reason in a comment. Start at
      20, which is near the live channel's record of 23 clean approvals.
- [x] `last_offered_at` stops the product asking again the next day after a no.
- [x] Test: a stop with an empty `can_loosen_to` never offers, whatever the count.

### Task 3.2 — Make the offer

- [x] The offer appears where the person already is: on the review screen, after a clean approval, and
      on the settings row. It states the record it rests on, in the spec's words: the count of
      approvals with no change, and the setting it proposes.
- [x] Accepting calls `setSetting`. Declining writes `last_offered_at` and changes nothing.
- [x] No endpoint and no job moves a setting without a person's request.
- [x] Test: accepting moves the setting and the next act of that kind does not wait.
- [x] Test: declining leaves the setting and the count where they were.

### What P5.3 did

**The function page reads the row.** It read the solution's declared `startsAt` and said every one for a stop a
person had moved. It now reads `GET .../business-functions/{id}/stops`, and a stop stored at `a_sample` shows as
one in 5. The shared `teamRoutes` fixture answers the stops route for every function it builds, so every team
screen test has the row.

**The offer is a rule over the record.** `offerFor(stop)` answers the setting to offer, or null. It writes
nothing. Four questions have to answer yes: the solution declares a looser setting, the stop is not already on
the loosest one it declared, `cleanInARow` reaches `CLEAN_APPROVALS_BEFORE_AN_OFFER_20`, and the product is out
of the quiet period `QUIET_DAYS_AFTER_AN_OFFER_30` holds it in. `GET .../stops` carries the answer as `offer`,
so the threshold lives on the server and one screen never disagrees with another about it.

**The offer appears on the review screen and on the settings row.** It states the count of approvals with no
change and the setting it proposes. Deciding an approval refreshes the company, which refreshes the stops, so
the approval that earns the offer brings it onto the screen the person is already on.

**A person answers it, through one door.** `POST .../stops/{actKey}/offer` takes `yes` or `no`. The server reads
the offer again before it writes, so an answer to an offer the record no longer earns is refused with 409
`no_offer`. `yes` moves the setting through `setSetting`, which still refuses a loosening the solution never
declared, and sets `cleanInARow` back to zero: the new setting earns its own record. `no` leaves the setting and
the count. Both write `last_offered_at`. The claim is `approvals:decide`, which no agent holds.

**No offer can appear for a stop no act path fires.** `cleanInARow` moves only when a person decides an approval
a stop opened. Six of the eight stored stops open no approval, their count stays at zero, and a count of zero
offers nothing. A test reads all three stops of a fresh pick and finds `offer` null on every one.

---

## The gate

- [x] An agent attempts to publish past a stop set to `every_one`. The server refuses it with a 409.
- [x] The refusal appears on the work item's timeline, naming the stop.

      Corrected wording. The earlier line said "the audit trail", which reads as a row in
      `agent_action_audit`. There is none: that middleware covers `/api/v1/agents/me/*`, and an agent
      publishes through `POST /cases/{id}/resolve`. The refusal is a `note` case event carrying the
      sentence, the act key, the setting and the approval id. The timeline is where a person reading
      that work item will look, so this is the right place and the wrong word.
- [x] A signed-in person approves. The video publishes through the effect.
- [x] The stop's clean count is 1.
- [x] A person sets the stop to a sample. The agent publishes four of five without asking.
- [x] No agent decided anything at any point.

### What proves each line

Every line is proved by a test in `apps/server/src/services/stops.test.ts`. No agent drove a live server through
them by hand.

1. `refuses the act with a 409, opens the approval that carries it, and writes the refusal on the work item`.
   The body reads `stopped` and names the act.
2. The same test. The refusal is a `note` on the work item's timeline, carrying the sentence, the act key, the
   setting and the approval id. It is not a row in `agent_action_audit`: that middleware covers
   `/api/v1/agents/me/*`, and an agent publishes through `POST /cases/{id}/resolve`.
3. `publishes the video, says the act is done, and counts one clean approval`. The work item reads resolved and
   `effect_state` reads `done`.
4. The same test. `cleanInARow` is 1.
5. `publishes four of five after a person moves the stop to a sample`. The person moves it through
   `PUT .../stops/publish`, and the five acts answer 200, 200, 200, 200, 409.
6. `refuses an agent that tries to approve the act it was refused` answers 403 `operator_only`, and
   `refuses an agent that answers the offer` answers 403. No agent holds `approvals:decide`
   (`auth/capability-table.ts:65`).

---

## Out of scope, and why

- **Who approves what.** The Boss moved governance out of scope. One signed-in person approves
  everything.
- **Named approvers per function, roles, routing.** Same instruction.
- **A stop that depends on the content.** A stop is per act, not per video. A rule that reads the
  thing being published is a later phase.
- **Learning the threshold.** The threshold is a constant. Tuning it from the record is a later
  phase, and the spec says the count is what matters first.
