# The UX we are building

Written 28 October 2026. This file is the target. Read it before you plan, before you write code, and
before you judge whether a screen is right.

The three mocks beside this file are the visual source of truth. Open them in a browser.

- `mocks/catalog.html` — the entry point. Thirteen solutions.
- `mocks/day-zero.html` — a team being set up. Five screens.
- `mocks/steady-state.html` — the same team running. Ten screens.

When this document and a mock disagree, the mock wins on layout. This document wins on behaviour.

Open questions are marked. **Do not close one by guessing.** Section 7 lists them all.

---

## 1. What the product is

A person picks a business process from the solution catalog. A team of agents starts running it. The
person answers the questions only a person can answer, connects the tools the work needs, then
approves the finished work.

The solution already holds the team shape, the deliverable, the KPIs and the approval rules. So a
person who picks a solution does not design a team or write a plan.

A person who wants to start with nothing must also be able to. **Deferred.** That path is not
designed and is not in this program.

---

## 2. The words

Use these. Do not invent synonyms.

US spelling. Write **catalog**, never catalogue. The existing file
`packages/shared/src/connectors/catalogue.json` keeps its name.

| Word | Meaning |
| --- | --- |
| **Solution catalog** | The entry point. A list of business processes a person can start. |
| **Solution** | One entry in the catalog. It declares the deliverable types, the KPIs, the commitment, the approval rules and the connector slots. It may declare no deliverable type. |
| **Team** | A group of business functions with one team lead. The team lead replaces the Chief of Staff. |
| **Business function** | One unit of work a team owns. It has its own KPIs, its own deliverable type, and its own named approver. |
| **Work item** | One piece of work. Every piece of work is a work item. Its behaviour comes from traits. |
| **Deliverable** | A work item of the type the solution declared. See section 3. |
| **Work product** | Any other work item the function produces. See section 3. |
| **Fact** | One number with a source and a timestamp. |
| **KPI** | A declared query over facts. |
| **Commitment** | What the function promises to produce, and how often. |
| **Approval rule** | Who approves which kind of work, for which function. |

Words we do not use in new work: objective, key result, assumption, org proposal, workstream, Chief
of Staff.

---

## 3. Deliverable and work product

This is the distinction the product gets wrong if it is left to judgment. So it is not a judgment.

**A solution declares zero or more deliverable types, each with the act that completes it.** For
example, the YouTube solution declares type `short_video`, completed by `publish`.

- A work item whose type is one the solution declared is a **deliverable**.
- Every other work item the function produces is a **work product**.

An agent never decides whether what it made is a deliverable. The solution decided that before the
function started. An agent writes the type it was told to write.

Worked example from the real Media Network channel. Over the same period the team produced 27 fact
sheets, 27 scripts, 29 builds, 18 retention reads, 11 daily reports, and 18 published videos. The
Published Work gallery shows 18 items. The other 112 are work products.

### Functions with no deliverable

**Zero is a real answer.** An SRE function produces nothing that leaves the company. It resolves
incidents and holds uptime. A function like that is judged by its KPIs alone.

For such a function:

- There is no Published Work item in the rail, and no gallery.
- Its work items are still work items, with traits. An incident has `has_window` and
  `owed_to_a_person`. It appears in Waiting on a person and on the Task Board.
- Its KPIs are computed from the work records. Uptime and percent resolved without a person both
  come from its own rows, not from a connector read.
- The business function page shows its KPIs, its agents, its commitment and its connections. The
  deliverables block is absent, not empty.

Do not render an empty gallery for a function that was never going to fill one.

### Which surface shows which

| Surface | Shows | When there is no deliverable type |
| --- | --- | --- |
| Published work | deliverables only | the item is absent from the rail |
| Waiting on a person | deliverables, plus decisions and setup work | decisions, setup work and incidents |
| Business function page | deliverables, plus a count of work products behind one link | KPIs and work products only |
| Task board | every work item | unchanged |

A work product never appears beside a deliverable in a gallery.

---

## 4. Information architecture

The left rail, top to bottom:

```
Home
Needs you                       <- count of items waiting on this person

TEAMS
  Video Production              <- a team, with a status dot
    Dashboard
    Waiting on a person     13
    Task Board              14
    Published work          31
    BUSINESS FUNCTIONS          <- a plain label, not a collapsible header
      Generated Genius AI
      Chris Latimer
      DevRel
      Melissa Droste     paused
    Settings
  Marketing
  Add a team

COMPANY
  Connectors
  Audit
  Settings
```

Rules for the rail:

- Every item in a team's sub-nav uses one font size and one indent. No nested rails.
- Business functions are listed flat under a label. They do not get a collapsible group of their own.
- Agents do not appear at team level. They appear on the business function page.
- Connections do not appear at team level. They appear on the business function page and in Settings.
- There is no company-level Deliverables item. A deliverable belongs to a function.
- Approval rules live under team Settings.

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

How a solution is written, and what it declares, is open. See section 7, question 2.

### 5.2 Team dashboard

Top to bottom:

1. **A team-level row of three counts.** Published this week, waiting on a person, functions running.
   These count work items. Numbers from different platforms are never added together.
2. **A cause bar** when something is wrong, naming the cause and linking to the fix.
3. **Waiting for you.** A grid of what needs this person, mixed across functions and deliverable types.
4. **Business functions.** One card per function, each with its own three KPIs, its own deliverable
   type, and its own approver.
5. **Published work.** A grid with a platform chip on each card.
6. **Routines.**

The business function cards are the heart of this screen. Four cards side by side, showing different
KPI names and different approvers, is what makes the model legible.

### 5.3 Business function page

Header carries the platform chip, the function name, and who approves its work.

Then its own three KPIs with the date each was read. Then the agents. Then the strategy the team
follows. Then the pipeline by stage. Then the commitment, such as publish slots. Then two columns:
what the team learned and published work on the left, who approves what and connections on the right.

Work products appear here as a five-line count behind one link to the board.

### 5.4 Waiting on a person

The queue. It holds setup work at day zero and finished deliverables in steady state, because both
are work items with the `owed_to_a_person` trait. There is no separate setup table and no separate
setup screen.

Filter rows: by person, then by business function.

Each item shows which approval step it is at, as a chain:

```
✓ Reviewer signed off  →  ● You approve       One step. You own this channel.
✓ Technical Reviewer   →  ● DevRel Lead  →  ○ You     Three steps, it posts under your name.
```

Not every item is a deliverable. A decision belongs here too, such as two functions wanting the same
publish slot.

### 5.5 Review a deliverable

The deliverable is the object on the screen. A video plays. A post renders. A document shows its
diagram.

Beside it: what it is, who signed it off, what changed since the last version, which slot it takes,
and the metric it moves. A link to the underlying task sits at the bottom, small.

Two buttons: approve, and ask for a change.

### 5.6 A decide work item

The question, a text box, and a send button. Below that, ways to get help if the person is not sure:
research it, ask me questions, copy a channel I like.

A trail on the right shows how the item got here, every step with a timestamp.

When the person has not answered, the trail says the team has researched nothing. The research result
is a second screen, reached only by choosing to research.

### 5.7 A connect work item

Leads with the built-in browser as the recommended path. States plainly that we never see the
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

Tabs: who approves what, connections, people, team details.

The rules table has one row per function and kind of work: agent sign-off, the person who approves,
how often, and what happens if nobody answers.

---

## 6. What must hold

Three kinds of requirement. They are enforced in different places, so they are listed separately.

### 6.1 The server enforces these

Each one is testable.

1. **An approval decision requires a signed-in human user.** The server refuses a decision from an
   agent principal. This already holds today, at `apps/server/src/auth/capability-table.ts:65`, and
   it stays.
2. **An agent sign-off is recorded as a sign-off, never as an approval.** They are separate records
   with separate columns. A sign-off does not satisfy an approval rule.
3. **A deliverable cannot complete without the approval its rule names.** The completing act, such as
   publish, is refused.
4. **A fact carries a source and a timestamp.** There is no path that writes a number without both.

### 6.2 Every screen does these

1. **A KPI tile shows a real number with the date it was read, or shows nothing and names the
   connection that would fill it.** It never shows a number a person typed.
2. **A work product never appears beside a deliverable in a gallery.** See section 3.
3. **Numbers from different platforms are not added.** They may sit in one grid when each card says
   which platform reported it.
4. **A person is asked for one of two things:** *decide*, or *do a step no agent can take*.
5. **Plain business language.** Name what the reader recognises. No slogans, no metaphors, no
   "X, not Y".

### 6.3 Behaviour of specific parts

These are not general requirements. They belong to the thing that owns them.

- **A question put to a person is not answered by the team.** When a work item asks the person to
  decide, the team does not substitute its own answer. It may offer to research, and research only
  when asked. This does not stop a solution from declaring work that starts with no question. See
  section 7, question 2.
- **A `clock_slot` commitment that passes with nothing approved is recorded as skipped, with a
  reason, and is never made up.** This is a property of that commitment kind. It is why the real
  channel shows 25 skipped slots out of 37. A `rate` commitment behaves differently.

---

## 7. Open questions

Do not close one of these by guessing. Each needs a decision.

1. **How a solution is defined.** Being answered now in
   `2026-10-28-the-solution-catalog.md`, with the YouTube channel as the first entry. It has to
   carry the agents, the skills, the routines, the connector slots and the starting work. Until it
   is written, no plan can instantiate a solution.

2. **Does a business function belong to exactly one team?** DevRel publishes on Chris Latimer's
   LinkedIn profile. Two functions, one channel, shared slots.

3. **Is the commitment one table or three?** Clock slot, rate and response window behave differently.

4. **Where does a deliverable file live?** An 18 MB video must play in the review screen.

5. **Do traits ship as flags or as a declared preset?**

**Out of scope for now:** who approves what, named approvers, roles and routing. One person owns the
company and approves everything. The Settings tab in the mock that shows a rules table waits.

---

## 8. The work model in one page

The full model is in `2026-10-28-what-the-product-stores.md`. The short version:

A work item's behaviour comes from **traits**, not from a type name:

| Trait | Turns on |
| --- | --- |
| `reviewable_output` | the gallery, the player, the preview |
| `owed_to_a_person` | the queue, and the button labels |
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

A fifth bundle is a new combination of existing traits. It is never a migration.

No screen branches on a bundle name. Screens read traits.

---

## 9. Where the numbers come from

One fact store per team. A fact carries a source, a timestamp, a value, an optional dimension, and
what it attaches to, either a function or one work item.

Two kinds of source:

- **A connector read.** Video views from YouTube Studio, read on a schedule.
- **The work itself.** Percent of invoices paid with no human touch, computed from case rows.

A computed KPI often still needs one external fact per item. "Paid" comes from the bank, not from an
agent saying so.

A KPI is a declared query over facts. An agent asserting a number writes a fact with itself as the
source, and the UI marks it unverified.

---

## 10. What this replaces

The Chief of Staff entry point, org proposals, workstreams, objectives, key results, assumptions,
measurements, `report_key_result`, and the company-level deliverables surface.

See `2026-10-28-the-code-we-have.md` for what exists today, and the P12 program plan for the order.
