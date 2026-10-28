# What the product has to store

Written 28 October 2026.

The mocks show the screens we want. This file works backwards from them. For each screen it asks one
question: what does the database have to hold for that screen to be drawn at all?

It is not a schema. It names the things that have to exist, says what each one means in plain words,
and lists the decisions nobody has made yet. Somebody turns it into tables after that.

Read this when you are about to design a table, write a plan, or argue about what a word means. Read
`2026-10-28-the-ux-we-are-building.md` first, because this file assumes you have seen the screens.

Every section starts with something real, from the Media Network company on localhost:3100 or from
Vectorize.

---

## 1. Four teams that need four different screens

We tried to list the kinds of work a business does. The list broke on the third try.

**A YouTube channel.** It makes a video. A person watches it and approves it. It goes out at 18:00.

**An SRE team.** It makes nothing. PagerDuty wakes it at 03:00 and it puts the site back. There is no
video to watch and no approve button. It is judged on uptime.

**A team that runs A/B tests.** It makes an experiment. The experiment runs for three weeks while
nobody touches it, because it is waiting for enough visitors, not for a person. Its number is 2.1%
for the control and 2.8% for the variant, so one number per function is wrong. A person says yes
twice: once to start the test, once to ship the winner, three weeks apart.

**A team that collects money.** It makes nothing you can look at. It chases one deal until the cash
arrives. Halfway through, it hits a wall: somebody has to log in to the customer's vendor portal and
type our bank details. That is not an approval. That is a job handed to a person.

Those four teams need four different screens. We could write a list of four kinds of work and build
a screen for each. The fifth customer would then break the list. Two customers doing the same work
would break it as well, because they do it differently.

So the database does not store a kind of work. It stores seven yes or no facts about each piece of
work. The screen reads those seven facts and decides what to draw.

---

## 2. Work items and traits

Everything a team produces is a **work item**. One row. A video is a work item. A page from PagerDuty
is a work item. An invoice chase is a work item. So is the question "what should this channel be
about".

A **trait** is one yes or no fact about a work item. It answers "does this piece of work behave this
way". There are seven.

| Trait | The question it answers | Yes for |
| --- | --- | --- |
| `reviewable_output` | Is there something to look at before it goes out? | a video, a LinkedIn post |
| `owed_to_a_person` | Is a named person holding this up right now? | anything in the queue |
| `has_stages` | Does it move through steps? | a video: fact sheet, script, build, review |
| `waits_outside` | Does it wait on somebody who does not work here? | an invoice waiting on the customer's AP team |
| `has_window` | Is there a clock on it? | a PagerDuty page, a support ticket |
| `has_arms` | Are there two versions being compared? | an A/B test |
| `many_instances` | Are there hundreds of these, all alike? | invoices, job applicants |

The traits decide what the screen draws:

- `reviewable_output` draws the gallery and the video player.
- `owed_to_a_person` puts it in Waiting on a person and decides what the buttons say.
- `has_stages` draws the board columns.
- `waits_outside` draws a "waiting on" column and a chase button.
- `has_window` draws "9 days late" and counts time to resolve.
- `has_arms` draws the two versions side by side with their sample sizes.
- `many_instances` draws a list instead of a gallery.

A YouTube video is yes to `reviewable_output`, `has_stages` and `owed_to_a_person`, and no to the
other four. A PagerDuty page is yes to `has_window` and `owed_to_a_person`, and no to the rest.

---

## 3. The four sets we ship

Writing seven yes or no answers for every solution is tedious and easy to get wrong. So we name the
four sets that keep coming up. A solution picks a set. We call a named set a **preset**.

| Preset | Traits that are yes | Real example |
| --- | --- | --- |
| artifact | `reviewable_output`, `has_stages`, `owed_to_a_person` | a Generated Genius AI Short |
| case | `has_stages`, `waits_outside`, `owed_to_a_person`, `many_instances` | one invoice, chased until paid |
| incident | `has_window`, `owed_to_a_person` | a PagerDuty page |
| experiment | `has_arms`, `has_window`, `owed_to_a_person` | a signup-page A/B test |

A preset is a short way to write seven answers. The database stores the seven answers.

**No screen reads the preset name.** A screen asks "is `reviewable_output` yes", never "is this an
artifact". That is what lets a fifth kind of work arrive without us writing code. A fifth kind is a
set of seven answers we have not named yet.

---

## 4. What a person gets asked

Go through those four teams again and look at what the person actually has to do.

- Watch the Ford video and say yes or no.
- Decide whether DevRel gets the 2 November slot, or your own video keeps it.
- Log in to the customer's vendor portal and type our bank details.
- Verify your phone number on YouTube, because YouTube will not let the channel pin a comment until
  somebody does.

The first two are the same shape. Somebody shows you the options and you pick one. The last two are
also the same shape, and a different shape from the first two. Somebody tells you to go do a thing
that no agent can do, and you come back and say it is done.

So there are two:

**Decide.** The work item shows options. The person picks one. Approving a video is a decide with
two options. Giving away a slot is a decide with three.

**Do.** The work item gives an instruction and a way to say it is finished. Sign in somewhere. Verify
a number. Sign a document.

Nothing else is asked of a person. "Take over this incident" is a do. "Choose which variant ships" is
a decide.

---

## 5. Stages

The Generated Genius AI channel runs a video through four steps: fact sheet, script, build, review.

Another company doing the same job would run brief, draft, legal, publish. Both are the artifact
preset. Both are yes to `has_stages`. The steps are different.

So the list of steps is stored on the business function, not on the preset. Each function names its
own.

We already have this. `pipeline_stages` and `pipeline_transitions` in `packages/db/src/schema.ts`
store steps with an owner and a list of which step can follow which. See section 9.

---

## 6. What a function promises

The Generated Genius AI registry entry says this, in English, in a markdown document:

> 4 Shorts a day, published at 08:00, 11:00, 14:00 and 18:00 US Central; bank cap 8 (start no new
> Short while 8 finished Shorts wait for a slot or a preview)

Two separate things are in that sentence. The first is a promise about timing. The second is a limit
on how much unfinished work piles up.

Timing comes in three shapes, and only three:

| Shape | What it means | Example |
| --- | --- | --- |
| `clock_slot` | Go out at these exact times | 4 Shorts a day at 08:00, 11:00, 14:00, 18:00 CT |
| `rate` | Do this many per period, any time | 50 outbound emails a day |
| `response_window` | Answer within this long after something happens | first reply to a support ticket within 2 hours |

The limit is one number and it applies to all three. Chris Latimer's channel stops at 3 finished
videos waiting. Generated Genius AI stops at 8. An applicant-screening function would stop at 20
candidates waiting on a decision. Same rule, different number.

One thing only applies to `clock_slot`. If 11:00 arrives and nothing has been approved, that slot is
gone. It is written down with the reason and never made up. That is why the real channel shows 25
skipped slots out of 37. A `rate` function just does the work later.

---

## 7. Where numbers come from

Three real numbers, and they reach us three different ways.

**22,140 video views.** The Publisher opens YouTube Studio and reads it, once a day at 07:00 CT.

**Uptime 99.4%.** Nobody reads this anywhere. It is worked out from the incident rows we already
have: how long the site was down, divided by the time in the period.

**$12,400 invoice 4812 paid on 14 November.** The bank tells us. Then "percent of invoices paid with
no human touch" is worked out from our own case rows, but only because the bank confirmed the money
arrived. An agent saying it was paid is not good enough.

All three land in the same place. We store a **fact**: one number, what it measures, when it was
read, and where it came from. The source is either a connector, or a calculation over our own rows,
or an agent's word.

A **KPI** says which facts to use and over what period. "Video views, last 7 days, this function."
"Invoices paid with no human touch, this quarter, as a percentage of all invoices." The name of the
KPI is just text, so "video views", "impressions" and "invoices paid on time" need no code change
between them.

Two extra details:

- An A/B test needs its numbers split by version. So a fact can carry a label, such as
  `variant = B`, and a sample size.
- When an agent is the source, the screen says so. The number shows as unverified until a connector
  or a calculation backs it up.

This replaces `report_key_result` and `key_result_progress`. Section 9 says why the ones we have
cannot be trusted.

---

## 8. Who approves what

Three real cases from the Media Network company.

**A Generated Genius AI video.** The Reviewer agent checks the cut. Then Chris approves it. One
person.

**A DevRel post.** It publishes on Chris Latimer's LinkedIn profile. The DevRel Lead signs that the
claims about the product are true. Then Chris approves it, because it goes out under his name. Two
different questions, two different approvers, same piece of work.

**A comment reply.** The Publisher writes it and posts it. Nobody is asked.

So a rule needs to know two things before it can answer: which business function, and which kind of
work. The DevRel function needs one rule for a post and a different rule for a comment reply. The
function sets a default and a kind of work can override it.

A rule says:

- which agent checks it first, if any
- which people approve, and in what order when there is more than one
- how often: every one, a sample, or never
- what happens if nobody answers

There is a fourth case and it is not settled. Melissa Droste's function is paused and nobody is named
to approve its videos. Does that function refuse to start, start and warn, or run and pile up output
nobody can release? Undecided. See the UX spec, section 7, question 3.

One thing in today's code is right and stays. An agent can never approve anything. Approving needs a
signed-in person and the `approvals:decide` claim, checked at
`apps/server/src/auth/capability-table.ts:65`.

---

## 9. What the code already gives us

### 9.1 The case work type is built, and no agent can reach it

Someone already built cases and pipelines here. Eleven tables in `packages/db/src/schema.ts`, lines
3953 to 4204. About 3,100 lines of code. 36 HTTP routes. Five screens. One migration made it:
`packages/db/migrations/0039_cases_and_pipelines.sql`.

It works and nobody uses it, for one reason. **None of the 65 agent tools in
`packages/agent-mcp/src/catalog.ts` mentions a case or a pipeline.** Every one of the 36 routes is
for a signed-in person. There is no door an agent can walk through.

We also ship a skill, `packages/skills-catalog/skills/working-a-case/SKILL.md`, that teaches an
agent to claim a case, move it and resolve it. Every action it teaches needs a tool that does not
exist, so an agent following it fails on the first step.

Parts worth keeping exactly as they are:

- A case can exist before anyone decides which pipeline it belongs to. `pipelineId` is nullable.
- The legal moves between steps are rows in a table, not code. A move with no row is refused, and the
  refusal names both steps (`services/pipelines.ts:702`).
- `case_task_links` separates the request from the work done about it, with roles `work` and `output`.
  We would have had to invent that.
- Every automation attempt is written down, including the ones where there was nothing to run. So
  "why has nothing happened" has an answer.
- `GET .../cases/{id}/context-pack` returns everything needed to work a case in one read. That is what
  an agent harness wants.

Three things to fix:

1. No agent tools. This is the whole reason it is unused.
2. The skill teaches actions that are impossible.
3. `pipeline_transitions.requiresApproval` is written and read back, and `transition()` never looks at
   it. The case moves whatever it says. The settings screen cannot even set it to true. Implement it
   or delete it.

**So the work left here is the agent door. The pipeline is already built.**

### 9.2 Nothing in the product measures anything

`key_results.current` has four writers. Only one of them writes down a reading.

| Writer | File | Writes a reading? |
| --- | --- | --- |
| `recordProgress` | `apps/server/src/services/key-results.ts:264` | yes |
| `patch` | `services/key-results.ts:199` | **no** |
| `create` | `services/key-results.ts:139` | **no** |
| `replaceWithin` | `services/key-results.ts:171` | **no** |

`KeyResultPatch` accepts `current` (`packages/shared/src/api/key-results.ts:255`). So an agent with
`objectives:write` sends `PATCH /api/v1/agents/me/key-results/{id}`, the number changes, and no
reading is written. The number on screen and the last reading can say different things.

`keyResultProgress.keyResultId` deletes on cascade (`schema.ts:5038`), and `replaceWithin` deletes key
results. So redrafting the tree throws away the measurement history.

`report_key_result` takes a `source` of `platform`, `agent_report` or `boss`. Nothing checks that a
`platform` reading came from a connection.

No screen in the web app moves a number. The only mutation the client sends is `usePatchKeyResult`,
and its two callers send a target and an owner.

**Every number in the product today is a person or an agent typing it.**

### 9.3 There are three approval mechanisms

1. The `approvals` table, 16 columns, 8 kinds of subject in
   `packages/shared/src/api/approvals.ts:56-117`. One kind, `budget_override`, is declared and drawn
   on screen and created by nothing.
2. `pipeline_transitions.requiresApproval`, which nothing enforces. See 9.1.
3. The `decisions` table, `schema.ts:4457`. This one is separate on purpose. The inbox works out
   approvals, questions and incidents from their own tables; `decisions` holds only the asks that no
   other table owns.

Two kinds of approval keep a second record somewhere else, so the approval row is not the whole
story. Approving a hire also has to move a pending agent row, and the web client skips the normal
endpoint to do it. A tool action hands its decision to a different service
(`services/approvals.ts:112`).

These three become one.

### 9.4 Connecting a tool already works

We do not have to build OAuth. `apps/server/src/services/aggregator-oauth.ts` does discovery, client
registration, PKCE, code exchange and refresh. Credentials go into a sealed-box vault across seven
tables and are never read back.

The built-in browser works too. A person clicks and types in it on the page, and agents reuse the
login afterwards. Four ways to launch it: local, relay, ssh, sandbox.

The connector list is `packages/shared/src/connectors/catalogue.json`, 1,622 entries. **Only 44 of
them can be connected without going through Composio or Arcade**, because only 44 carry their own
connection methods.

---

## 10. What is not decided

These four are open. Each one changes what the tables look like, so each one has to be answered
before anybody writes a migration. A recommendation below is a suggestion, not an answer.

1. **Can a business function belong to more than one team?** DevRel publishes on Chris Latimer's
   LinkedIn profile, so two functions share one channel and fight over its slots. Recommend one team
   owns a function, and the shared channel is a third thing both point at.
2. **Is timing one table or three?** `clock_slot`, `rate` and `response_window` hold different
   fields. Recommend one table with a column saying which shape it is.
3. **Where does the video file live?** An 18 MB video has to play in the review screen. Paperclip
   caps attachments at 10 MiB, which is why every finished video there is a file path typed into a
   ticket description. Recommend object storage, with a size limit set per kind of deliverable rather
   than one number for everything.
4. **Does a solution store a preset name or seven answers?** Recommend seven answers in the database,
   a preset name in the solution, expanded when the solution is started.

Three more questions sit in the UX spec, section 7. They block plans rather than the schema: how a
person starts with no solution at all, what work a solution starts with, and what a function does
when nobody is named to approve its work.
