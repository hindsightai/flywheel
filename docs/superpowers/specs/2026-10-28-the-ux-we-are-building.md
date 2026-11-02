# The UX we are building

Written 28 October 2026. Brought in line with `2026-10-31-data-strategy.md` on 31 October 2026.
This file is the target. Read it before you plan, before you write code, and
before you judge whether a screen is right.

The three mocks beside this file are the visual source of truth. Open them in a browser.

- `mocks/catalog.html`: the entry point. Thirteen solutions.
- `mocks/day-zero.html`: a team being set up. Five screens.
- `mocks/steady-state.html`: the same team running. Ten screens.

When this document and a mock disagree, the mock wins on layout. This document wins on behaviour.

Open questions are marked. **Do not close one by guessing.** Section 7 lists them all.

---

## 1. What the product is

Hotsauce is an agentic operating system. Agents run real business functions. They get better on their own as they
work, from their own results and from what a person tells them. Memory drives that.

The test: a person picks the YouTube channel entry and spends 15 minutes on setup. A month later the channel has
100,000 views a day, after steady growth. In that month the agents choose what to try, measure it, and keep what
works. They also do work nobody asked for, when it moves the mission.

A person picks a business process from the solution catalog. A team of agents starts running it. The entry holds the
team shape, the mission, the rules, the deliverable and the KPIs. So a person who picks an entry does not design a
team or write a plan. The person answers the questions only a person can answer and connects the tools the work
needs. Then the person approves what a rule holds.

A person can also start from nothing. The team then starts with one agent, an empty mission and the standard
guardrails. The mission forms from the tasks the person gives and the instructions the person writes. Section 6 of
`2026-10-31-data-strategy.md` describes it.

---

## 2. The words

Use these. Do not invent synonyms.

US spelling. Write **catalog**, never catalogue. The existing file
`packages/shared/src/connectors/catalogue.json` keeps its name.

| Word | Means |
| --- | --- |
| **Plan** | What one business function is trying to achieve, the measures that multiply into it, a process for each measure, the team, what it does not know yet and what good looks like. The team lead writes it, the person accepts it, and the lead revises it with a reason. Section 2.1 of `2026-10-31-data-strategy.md`. |
| **Mission** | What the organization is trying to achieve. It links the plans of its business functions. |
| **Rule** | One sentence from the person that every agent obeys until the person changes it. |
| **Guardrail** | A standard rule, from the product. Every team starts with the six guardrails. |
| **Agent, charter** | Who does the work, and how it does its part. |
| **Task** | Every piece of work. A deliverable is a task whose result goes out. |
| **Waiting on you** | A task that needs the person to *approve* or to *answer*. |
| **Memory, what the team learned** | What happened, and the mental models Hindsight builds from it. |

The catalog and the numbers use these words too. The person decided on 2026-10-31 to keep them:

| Word | Means |
| --- | --- |
| **Solution catalog** | The entry point. A list of business processes a person can start. |
| **Solution** | One entry in the catalog. It declares the mission, the rules, the deliverable types, the KPIs, the commitment and the connector slots. It may declare no deliverable type. |
| **Team** | A group of business functions with one team lead. |
| **Business function** | One unit of work a team owns. It has its own KPIs and its own deliverable type. |
| **Fact** | One number with a source and a timestamp. |
| **KPI** | A declared query over facts. |
| **Commitment** | What the function promises to produce, and how often. |

Words we do not use in new work: objective, key result, assumption, org proposal, workstream, Chief
of Staff, company. Stop, case, work item, work product and approval rule name things the five things replace.

---

## 3. Deliverables

**A deliverable is a task whose result goes out.** This is the distinction the product gets wrong if it is left to
judgment. So the entry decides it.

**A solution declares zero or more deliverable types, each with the act that completes it.** For
example, the YouTube solution declares type `short_video`, completed by `publish`.

- A task whose type is one the solution declared is a **deliverable**.
- Every other task the function does keeps its result inside the team.

An agent never decides whether what it made is a deliverable. The solution decided that before the
function started. An agent writes the type it was told to write.

Worked example from the real Media Network channel. Over the same period the team produced 27 fact
sheets, 27 scripts, 29 builds, 18 retention reads, 11 daily reports, and 18 published videos. The
Published Work gallery shows 18 items. The other 112 are tasks whose result stays inside the team.

### Functions with no deliverable

**Zero is a real answer.** An SRE function produces nothing that leaves the organization. It resolves
incidents and holds uptime. A function like that is judged by its KPIs alone.

For such a function:

- There is no Published Work item in the rail, and no gallery.
- Its tasks are still tasks, with traits. An incident has `has_window` and `owed_to_a_person`. It
  appears in Waiting on you and on the Task Board.
- Its KPIs are computed from its tasks. Uptime and percent resolved without a person both come from
  its own rows. A connector read is not needed.
- The business function page shows its KPIs, its agents, its commitment and its connections. The
  deliverables block is absent. It is never shown empty.

Do not render an empty gallery for a function that was never going to fill one.

### Which surface shows which

| Surface | Shows | When there is no deliverable type |
| --- | --- | --- |
| Published work | deliverables only | the item is absent from the rail |
| Waiting on you | deliverables to approve, and tasks with a request to answer | tasks with a request to answer |
| Business function page | deliverables, plus a count of the other tasks behind one link | KPIs and tasks only |
| Task board | every task | unchanged |

A task whose result stays inside the team never appears beside a deliverable in a gallery.

---

## 4. Information architecture

The left rail has two menus. The person decided both on 2026-11-01. The rail shows only what the person most
wants to see. Configuration is in Settings.

The top-level menu, on every page that is not inside a team:

```
[Organization switcher]
Search                    ⌘K
Home
Waiting on you            3     <- count of tasks waiting on this person, across teams
────────
TEAMS
  ● Video Production            <- status dot and name; opens the team dashboard
  ● Marketing
  Add a team                    <- opens the catalog

Settings                        <- the organization's settings
[account]
```

The team menu. Inside a team (`/c/<slug>/teams/<team>` and below) or on a business function page of the team,
the rail shows this menu and nothing else:

```
← All teams                     <- goes to Home, and the top-level menu returns
● Video Production              <- a heading, not a link
────────
Dashboard
Waiting on you            13
Task Board                14
Published work            31    <- only when the team shows a gallery
Plan                            <- only when the team has one function; opens /c/<slug>/f/<function>/plan
────────
AGENTS                          <- a plain label; a dot beside an agent that works now
  Casey Morgan       ●
  Wren Ito
────────
BUSINESS FUNCTIONS              <- a plain label; only when the team has more than one function
  Generated Genius AI           <- opens the function page, which leads with its plan
  Melissa Droste     paused
────────
Settings                        <- the team's settings: rules, plans, routines

[account]
```

Rules for the rail:

- Every row uses one height, one font size and one indent. No nested rails.
- A team in the top-level menu has no rows under it. Its rows are in the team menu.
- Business functions are listed flat under a label. They do not get a collapsible group of their own.
- The plan is one row. A team with one function shows a Plan row and no Business functions label. A team with
  several functions shows no Plan row. Each function row opens the function page, and that page leads with the plan.
- An agent opened from the team menu opens inside the team (`/c/<slug>/teams/<team>/agents/<id>`). Its sections,
  its runs and the agents it links stay inside the team, so the rail keeps the team menu.
- Agents, Connectors, Audit and the pages plugins add are in the organization's settings nav. Their URLs did not
  change, and their pages draw the settings nav.
- There is no New task row and no Recent tasks list.
- There is no organization-level Deliverables item. A deliverable belongs to a function.
- Rules, a link to each plan and the routines live on the team's settings page. See section 5.9.
- Collapsed, the top-level menu shows icons for Search, Home, Waiting on you, each team and Settings. The team
  menu shows icons for the back row, the four rows of work, the Plan row and Settings.

---

## 5. The screens

### 5.1 Solution catalog

Thirteen cards. Each names work the reader already knows they do.

A card carries a plain name, one sentence, the trigger, the systems it touches, and the KPI it moves.
Names are what a person would say out loud: "Grow organic traffic", "Turn visitors into customers",
"Book qualified meetings". Never a slogan.

The test for a solution:

1. It names work the reader already does.
2. It has a real trigger, real systems, and a real output.
3. It decomposes into a KPI, the strategies that move it, and connectors that exist in our catalog.

Sections 1 and 7 of `2026-10-28-the-solution-catalog.md` define it.

### 5.2 Team dashboard

Top to bottom:

1. **A team-level row of three counts.** Published this week, waiting on you, functions running.
   These count tasks. Numbers from different platforms are never added together.
2. **A cause bar** when something is wrong, naming the cause and linking to the fix.
3. **Waiting on you.** A grid of what needs this person, mixed across functions and deliverable types.
4. **Business functions.** One card per function, each with its own three KPIs and its own deliverable
   type. Each card carries one line of its plan, "The plan", with the summary and "Read the plan".
5. **Published work.** A grid with a platform chip on each card.
6. **Routines.**

The business function cards matter most on this screen. Four cards side by side show different KPI
names. That makes the model legible.

### 5.3 Business function page

Header carries the platform chip and the function name.

Then the plan, as `mocks/catalog.html` draws "The plan". It shows the first lines of "What we are trying to
achieve", whether the person accepted it, the last revision with its author, time and reason, and "Read the plan".
A plan that waits for the person says so and links its request. Before the lead writes the first revision, one line
says "The team lead is writing the plan." The entry's old strategy block is gone.

"Read the plan" opens the plan page (`/c/<slug>/f/<function>/plan`). It shows every section as markdown under its
heading, names the fixed headings the plan does not cover yet, and says whether the person accepted it. "History"
lists each revision with its reason, author and time. Each revision shows its changes against the revision before
it. The person can restore an earlier revision, or change the plan and give a reason.

Then its own three KPIs with the date each was read. Then the agents. Then the pipeline by stage. Then the commitment, such as publish slots. Then two columns:
what the team learned and published work on the left, and connections on the right.

The function's other tasks appear here as a count, behind one link to the board.

### 5.4 Waiting on you

One list. It holds every task that needs the person, at day zero and in steady state. There is no separate
setup table and no separate setup screen.

Each task in the list carries one request, with one of two verbs:

- **Approve.** A rule holds a deliverable, or another act, until the person approves it. The person approves it
  or asks for a change.
- **Answer.** A setup question, a choice between options, a connection to make, or a step no agent can take. The
  person answers in the task. For a step, the person answers when the step is done.

This list replaces six kinds of request: approvals, `in_review`, case asks, agent questions, confirmations and
decision cards.

Filter rows: by person, then by business function.

Each task to approve shows which step it is at, as a chain:

```
✓ Reviewer signed off  →  ● You approve
```

The first request of a new business function is its plan. The task shows the plan in full, with no height cap.
A revision of an earlier plan also shows "Changes since revision N". The person approves it or asks for a change
with a note. Nobody is hired before the person accepts it.

Not every task here is a deliverable. A choice belongs here too, such as two functions wanting the same
publish slot. It carries a request to answer.

### 5.5 Review a deliverable

This screen opens the deliverable task. The task's result is the object on the screen. A video plays. A post
renders. A document shows its diagram.

Beside it: what it is, who signed it off, what changed since the last version, which slot it takes,
and the metric it moves.

Two buttons: approve, and ask for a change.

### 5.6 A task with a question

A task with a request to answer. The screen shows the question, a text box, and a send button. Below that are
ways to get help. They are for a person who is not sure: research it, ask me questions, copy a channel I like.

A trail on the right shows how the task got here, every step with a timestamp.

When the person has not answered, the trail says the team has researched nothing. The research result
is a second screen, reached only by choosing to research.

### 5.7 A task to connect a tool

A task with a request to answer. The person answers by connecting the tool.

The screen leads with the built-in browser as the recommended path. It states plainly that we never see the
password and the session stays in the workspace.

Below: alternative connectors from our catalog. **Each option states what it cannot do**, because the
choice changes what the function can do. If a connector cannot read comments, picking it leaves the
comment reply routine off, and the person has to know that before picking.

For YouTube the data does not exist. `packages/shared/src/connectors/catalogue.json` holds 1,622
entries and 44 of them carry a non-empty `methods` array. Counted 28 October 2026. Both YouTube
entries are among the 1,578 with `methods: []`, and the first lists
`sources: ["builtin","composio","arcade"]` with no tool named for any of them.

So the screen can state a limit for the 44 and must not invent one for the rest. For YouTube it shows
the built-in browser and names the other sources without claiming any limit.

Then what the team will do with the connection, as a permission list, including what is refused.

On the right: what this unblocks, what it cannot reach, and what happens if it is removed.

**Three parts of this screen have no data behind them.** Found while building P2.5.

| Part | What is missing |
| --- | --- |
| What a connector cannot do | A per-tool list for 1,578 of the 1,622 catalogue entries |
| The permission list, including what is refused | Nothing stores a permission set per connection. A solution's TOOLS DENIED is per role and per tool name, with no link to a connector slot |
| What this unblocks, and what breaks if it is removed | Nothing links a slot to the routines or the numbers that need it. `reports[].from` is free text such as "YouTube Studio", not a slot key |

Each one needs a table or a field that does not exist. Until they exist the screen leaves that part
out rather than filling it with a guess.

### 5.8 Settings

Tabs: connections, people, team details.

Settings has no Stops tab. Rules live on the team's settings page, section 5.9.

The organization's settings nav also lists Agents, Connectors, Audit and the pages plugins add.

### 5.9 The team page

The team has two pages. The Dashboard holds the blocks of section 5.2, then blocks 3 and 4 below. The team's
Settings page (`/c/<slug>/teams/<team>/settings`) holds blocks 1 and 2, then the team's routines.

1. **Rules.** Every rule, in the person's words. Each rule shows where it came from. The source is the catalog
   entry, a guardrail, the person, or a proposal from the lead agent. A rule may carry a setting, such as "publish
   after 12 hours with no answer". A proposed rule shows Accept and Drop. Only the
   person adds, changes or drops a rule. A rule whose act the server holds says "The server holds this". Every
   other rule says "Checked by the agents and by review". "History" lists earlier versions.
2. **The plan.** One block per business function: the summary, whether the person accepted it, the last revision
   and its reason, and "Read the plan". The plan page holds the sections and the history (section 5.3). This block
   holds no second copy.
3. **Is this team getting better?** One chart, on one timeline. It shows the function's numbers and a marker for
   each change the agents made. For the YouTube channel: views a day, comments per video and watch time. A person
   who comes back after a month sees the climb and the choices that caused it.
4. **What the team learned.** The mental models Hindsight builds from memory, such as "What works". Each one shows
   its content and when Hindsight last refreshed it. The person can read every one. The person does not edit a
   model. The person corrects one with a comment, and the correction replaces the wrong fact.

---

## 6. What must hold

Three kinds of requirement. They are enforced in different places, so they are listed separately.

### 6.1 The server enforces these

Each one is testable.

1. **An approval decision requires a signed-in human user.** The server refuses a decision from an
   agent principal. This already holds today, at `apps/server/src/auth/capability-table.ts:65`, and
   it stays.
2. **An agent sign-off is recorded as a sign-off, never as an approval.** They are separate records
   with separate columns. A sign-off does not satisfy a rule.
3. **A deliverable cannot complete without the approval its rule names.** The completing act, such as
   publish, is refused.
4. **A fact carries a source and a timestamp.** There is no path that writes a number without both.
5. **The server holds an act a rule names, where the server sees the act.** The server sees two kinds of act:
   sending out a deliverable, and a call to a connector tool. An act in the browser is out of its sight. There the
   agent stops and asks by itself, and each review checks that it did.
6. **An agent can never change a rule.** The server refuses a create, a change or a drop from an agent
   principal. An agent may only propose a rule.
7. **Every plan change is a revision with a reason.** The person can restore an earlier revision. The server
   refuses a restore from an agent principal.

### 6.2 Every screen does these

1. **A KPI tile shows a real number with the date it was read, or shows nothing and names the
   connection that would fill it.** It never shows a number a person typed.
2. **A task whose result stays inside the team never appears beside a deliverable in a gallery.** See section 3.
3. **Numbers from different platforms are not added.** They may sit in one grid when each card says
   which platform reported it.
4. **A person is asked for one of two things:** *approve*, or *answer*. See section 5.4.
5. **Plain business language.** Name what the reader recognises. No slogans, no metaphors, no
   "X, not Y".

### 6.3 Behaviour of specific parts

These are not general requirements. They belong to the thing that owns them.

- **A question put to a person is not answered by the team.** When a task asks the person to
  answer, the team does not substitute its own answer. It may offer to research, and research only
  when asked. This does not stop a solution from declaring work that starts with no question. See
  section 7, question 2.
- **A `clock_slot` commitment that passes with nothing approved is recorded as skipped, with a
  reason, and is never made up.** This is a property of that commitment kind. It is why the real
  channel shows 25 skipped slots out of 37. A `rate` commitment behaves differently.

---

## 7. Open questions

Do not close one of these by guessing. Each needs a decision.

1. ~~**How a solution is defined.**~~ Closed. `2026-10-28-the-solution-catalog.md` defines an entry,
   with the YouTube channel as the first one. An entry carries the mission, the rules, the agents, the skills,
   the routines, the connector slots and the starting work.

2. **Does a business function belong to exactly one team?** DevRel publishes on Chris Latimer's
   LinkedIn profile. Two functions, one channel, shared slots.

3. **Is the commitment one table or three?** Clock slot, rate and response window behave differently.

4. **Where does a deliverable file live?** An 18 MB video must play in the review screen.

5. **Do traits ship as flags or as a declared preset?**

**Out of scope for now:** who approves what, named approvers, roles and routing. One person owns the
organization and approves everything.

---

## 8. The work model in one page

The full model is in `archive/specs/2026-10-28-what-the-product-stores.md`. The short version:

Traits stay, on the task. A task's behaviour comes from its **traits**. A type name does not set it:

| Trait | Turns on |
| --- | --- |
| `reviewable_output` | the gallery, the player, the preview |
| `owed_to_a_person` | Waiting on you, and the button labels |
| `has_stages` | the board |
| `waits_outside` | a waiting-on column, and chasing |
| `has_window` | overdue, time to resolve |
| `has_arms` | side by side, sample size |
| `many_instances` | a list, against a gallery of one-offs |

Common bundles, which are data and not code:

- **artifact** = reviewable_output + has_stages + owed_to_a_person. A video, a post, an article.
- **case** = has_stages + waits_outside + owed_to_a_person + many_instances. An invoice, an applicant.
- **incident** = has_window + owed_to_a_person. A page, an outage.
- **experiment** = has_arms + has_window + owed_to_a_person. An A/B test.

The bundle `case` keeps its name in code (`PRESET_NAMES`, `packages/shared/src/api/solutions.ts:20`). It names a
set of traits on a task.

A fifth bundle is a new combination of existing traits. It is never a migration.

No screen branches on a bundle name. Screens read traits.

---

## 9. Where the numbers come from

One fact store per team. A fact carries a source, a timestamp, a value, an optional dimension, and
what it attaches to, either a function or one task, such as a deliverable.

Two kinds of source:

- **A connector read.** Video views from YouTube Studio, read on a schedule.
- **The work itself.** Percent of invoices paid with no human touch, computed from task rows.

A computed KPI often still needs one external fact per item. "Paid" comes from the bank. An agent's
word does not make an invoice paid.

A KPI is a declared query over facts. An agent asserting a number writes a fact with itself as the
source, and the UI marks it unverified.

---

## 10. What this replaces

The Chief of Staff entry point, org proposals, workstreams, objectives, key results, assumptions,
measurements, `report_key_result`, and the organization-level deliverables surface.

The five things replace these too: stops and "ask first" tool policies become rules. Cases merge into tasks. The six
kinds of request become a task waiting on you. See section 4 of `2026-10-31-data-strategy.md`.

See `archive/specs/2026-10-28-the-code-we-have.md` for what existed on 28 October, and
`plans/2026-10-31-teams-that-learn.md` for the order.
