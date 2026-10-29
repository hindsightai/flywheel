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
sentence a person can read in the audit trail.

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

- [ ] `stops` table: `id`, `company_id`, `business_function_id`, `act_key` (slug), `act` (the words),
      `setting` (the named set), `sample_one_in` integer default 5, `can_loosen_to` jsonb array
      default `[]`, `clean_in_a_row` integer default 0, `changes_asked` integer default 0,
      `last_offered_at` timestamptz nullable, `created_at`, `updated_at`.
- [ ] Unique on `(business_function_id, act_key)`.
- [ ] `services/stops.ts` with `listForFunction`, `get`, `setSetting`, `recordClean`, `recordChange`,
      and the `*Within` variants `instantiate()` needs.

### Task 1.2 — The solution writes them

- [ ] `instantiate()` writes one stop per STOPS AT line, in its existing transaction.
- [ ] Apply the two starting defaults from the spec, and write them as code with the reason in a
      comment:
      - A function that declares no deliverable type gets an `every_one` stop on any change it makes.
      - A function that messages a person outside the company gets an `every_one` stop on the first
        message.
- [ ] Test: picking Run a YouTube channel leaves three stops, with `publish` at `every_one` and
      `reply-to-a-comment` at `never`.
- [ ] Update the P2.2 note in `2026-10-28-p2-one-function-end-to-end.md`: STOPS AT is no longer
      declared-and-unwritten.

### Task 1.3 — The refusal

- [ ] `services/stops.ts` `check(companyId, businessFunctionId, actKey, caseId)` answers `allow`,
      `wait` or `sample_allow`. `a_sample` allows when the work item's position in the sequence is not
      the one in N.
- [ ] The act paths call `check` before they act. Find every one of them and list them in the report.
      Start with the publish path that `ApprovalEffect.publish_deliverable` already serves.
- [ ] A `wait` opens an approval carrying the effect, and the act returns 409 naming the stop.
- [ ] An agent can never decide that approval. Keep the `approvals:decide` check.
- [ ] Test: an agent publishing past an `every_one` stop gets 409, an approval exists, and the
      refusal appears in the audit trail.
- [ ] Test: the same agent with the stop at `never` publishes and no approval is created.
- [ ] Test: with the stop at `a_sample` and `sample_one_in` 5, four of five go and one waits.

### Task 1.4 — Retire the other two mechanisms

- [ ] `pipeline_transitions.requiresApproval`: the survey says nothing consults it and the settings
      page hardcodes it false. Implement it through `stops` or delete the column. Decide, say which,
      and say why.
- [ ] The `decisions` table: fold it into stops or state plainly what still needs it. Do not leave
      three mechanisms.
- [ ] `services/inbox.ts` `buildDecisions` computes the waiting set from seven sources. P2.3 shipped
      `GET .../waiting` beside it. P5 is the phase that removes the duplication. Delete the computed
      union only when the stop table answers everything it answered.

---

## P5.2 — The counter

### Task 2.1 — Count clean approvals

- [ ] Deciding an approval that carries an effect updates the stop behind it. Approved with no change
      asked increments `clean_in_a_row`. Revision requested or rejected increments `changes_asked`
      and sets `clean_in_a_row` to zero.
- [ ] Do this in the same transaction as the decision. A decision that counts nothing is a decision
      the offer cannot rest on.
- [ ] Test: approve three, ask for a change, approve two. `clean_in_a_row` is 2 and `changes_asked`
      is 1.

### Task 2.2 — Show the record

- [ ] `GET .../business-functions/{id}/stops` returns each stop with its setting, its counts, and
      whether it may loosen.
- [ ] The settings screen lists one row per stop: the act, the setting, the record, and the control.
      Follow the UX spec section 5.8.

---

## P5.3 — The offer

### Task 3.1 — When to offer

- [ ] `services/stops.ts` `offerFor(stop)` returns the next setting to offer, or null. It offers when
      `clean_in_a_row` reaches a threshold and `can_loosen_to` holds a next value.
- [ ] The threshold is a constant with the number in its name and the reason in a comment. Start at
      20, which is near the live channel's record of 23 clean approvals.
- [ ] `last_offered_at` stops the product asking again the next day after a no.
- [ ] Test: a stop with an empty `can_loosen_to` never offers, whatever the count.

### Task 3.2 — Make the offer

- [ ] The offer appears where the person already is: on the review screen, after a clean approval, and
      on the settings row. It states the record it rests on, in the spec's words: the count of
      approvals with no change, and the setting it proposes.
- [ ] Accepting calls `setSetting`. Declining writes `last_offered_at` and changes nothing.
- [ ] No endpoint and no job moves a setting without a person's request.
- [ ] Test: accepting moves the setting and the next act of that kind does not wait.
- [ ] Test: declining leaves the setting and the count where they were.

---

## The gate

- [ ] An agent attempts to publish past a stop set to `every_one`. The server refuses it with a 409.
- [ ] The refusal appears in the audit trail, naming the stop.
- [ ] A signed-in person approves. The video publishes through the effect.
- [ ] The stop's clean count is 1.
- [ ] A person sets the stop to a sample. The agent publishes four of five without asking.
- [ ] No agent decided anything at any point.

---

## Out of scope, and why

- **Who approves what.** The Boss moved governance out of scope. One signed-in person approves
  everything.
- **Named approvers per function, roles, routing.** Same instruction.
- **A stop that depends on the content.** A stop is per act, not per video. A rule that reads the
  thing being published is a later phase.
- **Learning the threshold.** The threshold is a constant. Tuning it from the record is a later
  phase, and the spec says the count is what matters first.
