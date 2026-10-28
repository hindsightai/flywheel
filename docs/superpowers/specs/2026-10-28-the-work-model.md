# The work model

Written 28 October 2026. Read `2026-10-28-the-ux-we-are-building.md` first.

This file holds the entity model the new UX needs. It is the input to P0, not the output. P0 turns it
into a signed schema.

---

## 1. Why traits, and not types

We tested a type list against real work and it broke. Three examples broke it:

- **An SRE function.** No deliverable at all. Nothing is produced and approved. Uptime is a ratio
  over a state history. A work-in-progress cap is meaningless. It still has KPIs, and it still owes
  a person work. So a solution declares **zero or more** deliverable types, and zero is a real
  answer. See the UX spec, section 3.
- **A conversion function.** The unit is an experiment that waits weeks on statistics, not on a
  person. Its KPI is per arm, not per function. It has two approvals on one object, separated by
  weeks: approve the test to run, then accept or kill the result.
- **An order-to-cash function.** The unit is a case with a counterparty. The human step is "sign in
  to the vendor portal and enter our details". That is work handed to a person, not an approval.

A fixed list of types cannot be enumerated in advance, and two teams doing the same work do it
differently. So the type is a bundle of traits, and the bundle is data.

## 2. The traits

Seven. Each one turns on a piece of UI.

| Trait | Turns on |
| --- | --- |
| `reviewable_output` | the gallery, the player, the preview |
| `owed_to_a_person` | the queue, and the button labels |
| `has_stages` | the board |
| `waits_outside` | a waiting-on column, and chasing |
| `has_window` | overdue, time to resolve |
| `has_arms` | side by side, sample size |
| `many_instances` | a list, against a gallery of one-offs |

Presets, which ship with solutions and are not code:

| Preset | Traits |
| --- | --- |
| artifact | reviewable_output, has_stages, owed_to_a_person |
| case | has_stages, waits_outside, owed_to_a_person, many_instances |
| incident | has_window, owed_to_a_person |
| experiment | has_arms, has_window, owed_to_a_person |

**No screen may branch on a preset name.** Screens read traits.

## 3. The two verbs

A person is asked for one of two things. Nothing else.

- **Decide.** N options, one gets picked. Approve a video. Let a test run. Ship a variant. Give a slot
  to one function over another.
- **Do.** A step no agent can take, with an instruction and a way to confirm it happened. Sign in to a
  vendor portal. Verify a phone number. Sign a document.

"Take over" and "choose" are not separate verbs. They are instances of these two.

## 4. Stages belong to the function

Two teams doing content marketing use different stages. One runs fact sheet, script, build, review.
Another runs brief, draft, legal, publish. Both are `artifact` preset.

So the stage list is data on the business function, never on the preset.

We already have this shape. `pipeline_stages` and `pipeline_transitions` in
`packages/db/src/schema.ts` hold stages with owners, automation and a transition graph. See section 8.

## 5. Commitment

What a function promises to produce, and how often. One table with a `kind` discriminator.

| Kind | Example | Field shape |
| --- | --- | --- |
| `clock_slot` | 4 Shorts a day at 08:00, 11:00, 14:00, 18:00 CT | times, timezone |
| `rate` | 50 outbound emails a day | count, period |
| `response_window` | first response within 2 hours | duration, from which event |

One field applies to all three: the work-in-progress cap. "Start no new Short while 8 finished Shorts
wait" is a Kanban limit, and it is the same rule as "stop screening while 20 candidates await a
decision".

A missed `clock_slot` is recorded, with a reason, and is never made up.

## 6. Facts and KPIs

One fact store. A fact carries:

- a value, and a unit
- a `source`: which connector read it, or which computation produced it
- a `read_at` timestamp
- an optional `dimension` object, for experiment arms and segments
- what it attaches to: a business function, or one work item

A KPI is a **declared query** over facts. The KPI key is a string, so "video views", "impressions"
and "invoices paid on time" need no schema change between them.

Two sources, one table:

- **Connector read.** A time series. Video views from YouTube Studio, read daily.
- **Computed from the work.** A ratio over work items. Percent of invoices paid with no human touch.

A computed KPI often still needs one external fact per item. "Paid" is a bank fact, not an agent's
claim. An agent asserting a number writes a fact with itself as the source, and the UI marks it
unverified.

**This replaces `report_key_result` and `key_result_progress`.** See section 8 for why the current
path cannot be trusted.

## 7. Approval rules

A rule is keyed on `(business_function, kind_of_work)`. The function supplies a default. A kind of
work overrides it.

A rule carries:

- which agent signs off, if any
- which person approves, in order, when there is more than one
- how often: every one, spot check, or never
- what happens if nobody answers

Two real cases prove both levels are needed:

- **DevRel.** A technical post needs the DevRel Lead to sign that the claims are true, and then the
  profile owner to approve that it goes out under their name. Two questions, two approvers.
- **A paused function with no named approver.** Its deliverables have nobody to approve them. Whether
  that function refuses to start, warns and runs, or runs and holds its output is undecided. See the
  UX spec, section 7, question 3. The rule table is where the gap shows either way.

One rule from today's code is correct and stays: **an agent can never decide an approval.** Deciding
needs a signed-in user and the `approvals:decide` claim
(`apps/server/src/auth/capability-table.ts:65`).

## 8. What the code already gives us

### 8.1 A case archetype exists, and nothing can reach it

`packages/db/src/schema.ts` lines 3953 to 4204 hold eleven tables: `pipelines`, `pipeline_stages`,
`pipeline_transitions`, `cases`, `case_events`, `case_blockers`, `case_task_links`, `case_labels`,
`case_attachments`, `pipeline_automation_executions`. One migration created them,
`packages/db/migrations/0039_cases_and_pipelines.sql`.

Around 3,100 lines of code. `apps/server/src/services/pipelines.ts` is 960 lines. There are 36 HTTP
routes and five screens.

Parts worth keeping as they are:

- One table with a nullable `pipelineId`, so a case exists before anyone picks its pipeline.
- Transitions as a graph in data. A move with no edge is refused, and the refusal names the stages
  (`services/pipelines.ts:702`).
- `case_task_links` with a `work` and `output` role. That is the request and work split already made.
- An event timeline rendered as sentences.
- Automation executions recorded even when nothing ran, so "nothing happened" has an answer.
- `GET .../cases/{id}/context-pack`, which is what an agent harness needs in one read.

Three gaps:

1. **Zero agent tools.** No tool in the 65 in `packages/agent-mcp/src/catalog.ts` names a case or a
   pipeline. All 36 routes are operator-only. There is no `/agents/me/cases` door.
2. A skill, `packages/skills-catalog/skills/working-a-case/SKILL.md`, teaches an agent to claim, move
   and resolve a case. Every action it teaches needs a tool that does not exist.
3. `pipeline_transitions.requiresApproval` is written, read back and surfaced, and `transition()`
   never consults it. The case moves regardless. Implement it or delete it.

**So P4 adds agent tools and links. It does not build a pipeline.**

### 8.2 No automated path moves any metric

`key_results.current` has four writers:

| Writer | File | Records a reading? |
| --- | --- | --- |
| `recordProgress` | `apps/server/src/services/key-results.ts:264` | yes |
| `patch` | `services/key-results.ts:199` | **no** |
| `create` | `services/key-results.ts:139` | **no** |
| `replaceWithin` | `services/key-results.ts:171` | **no** |

So the current value and the latest reading can disagree. An agent with `objectives:write` moves a
number through `PATCH /agents/me/key-results/{id}` and leaves no trace. `draft_okr_tree` deletes key
results, and `keyResultProgress.keyResultId` cascades, so a redraft destroys the measurement history
(`schema.ts:5038`).

`measurementCadence` is stored and read by nothing. `connectionId` is checked for existence and never
used to fetch anything. `services/access-requests.ts:352` writes a connection id onto its own row and
never propagates it to `key_results.connection_id`, so the loop the schema comment describes stops one
table short.

Every number in the product today is a person or an agent asserting it.

### 8.3 Three approval mechanisms

1. `approvals`, 16 columns, `schema.ts:943`. Eight subject kinds in
   `packages/shared/src/api/approvals.ts:56-117`. `budget_override` is declared, rendered twice, and
   created by nothing.
2. `pipeline_transitions.requiresApproval`, declared and unenforced.
3. `decisions`, `schema.ts:4457`, deliberately separate. The inbox computes approvals, questions,
   incidents and proposals; `decisions` holds only the asks nothing else owns.

Two approval kinds carry a second record, so the approval row is not the whole decision. A
`hire_agent` approval has a matching pending agent row, and the web client bypasses the generic
endpoint for it. `tool_action` hands its decision to another service
(`apps/server/src/services/approvals.ts:112`).

P5 consolidates these into one mechanism.

### 8.4 Connections are real

OAuth with discovery, dynamic client registration, PKCE and refresh
(`apps/server/src/services/aggregator-oauth.ts`). A sealed-box credential vault across seven tables.
An MCP client over stdio and streamable HTTP. A built-in browser with four launcher kinds that a
person drives and agents reuse (`apps/server/src/services/browser-launcher.ts`).

The connector catalog is `packages/shared/src/connectors/catalogue.json`, 1,622 entries, not in
`packages/agent-mcp`. **Only 44 entries carry a non-empty `methods[]`**, so only 44 connect without an
aggregator.

So P2's connect ticket wires existing machinery. It does not build OAuth.

## 9. Questions P0 must answer

The full list is in the UX spec, section 7. These four are the ones that change this file's schema.
A recommendation is not a decision.

1. **Does a business function belong to exactly one team?** Recommend yes, with a shared channel as a
   separate thing both functions point at.
2. **Is the commitment one table or three?** Recommend one, with a `kind` column.
3. **Where does a deliverable file live?** An 18 MB video must play in the review screen. Recommend
   object storage with a per-deliverable-type size limit, never one global constant.
4. **Do traits ship as flags or as a declared preset?** Recommend flags in the schema, presets in the
   solution, expanded on instantiation.

Three more sit in the UX spec and block plans rather than schema: how a solution declares its
starting work, what happens with no named approver, and how a person starts with no solution at all.
