# The UX we are building

Written 28 October 2026. This file is the target. Read it before you plan, before you write code, and
before you judge whether a screen is right.

The three mocks beside this file are the visual source of truth. Open them in a browser.

- `mocks/catalog.html` — the entry point. Thirteen cards.
- `mocks/day-zero.html` — a team being set up. Five screens.
- `mocks/steady-state.html` — the same team running. Ten screens.

When this document and a mock disagree, the mock wins on layout. This document wins on rules.

---

## 1. What the product is

A person picks a business process from a catalogue. A team of agents starts running it. The person
answers the few questions only a person can answer, connects the tools the work needs, then approves
the finished work.

The person never designs a team, writes an objective, or proposes a plan. The catalogue entry already
holds all of that.

---

## 2. The nouns

Use these words. Do not invent synonyms.

| Word | Meaning |
| --- | --- |
| **Catalogue entry** | A declaration of a business process. It states the deliverable, the KPIs, the commitment, the approval rules and the connector slots. |
| **Team** | A group of business functions with one team lead. The team lead replaces the Chief of Staff. |
| **Business function** | One unit of work a team owns. It has its own KPIs, its own kind of deliverable, and its own named approver. |
| **Work item** | One piece of work. Its behaviour comes from traits, not from a type name. |
| **Deliverable** | The finished thing that leaves the company. A video, a post, a paid invoice. |
| **Work product** | Something made on the way to a deliverable. A fact sheet, a script, a build. Never shown beside deliverables. |
| **Fact** | One number with a source and a timestamp. |
| **KPI** | A declared query over facts. |
| **Commitment** | What the function promises to produce, and how often. |
| **Approval rule** | Who approves which kind of work, for which function. |

Words we do not use: objective, key result, assumption, org proposal, workstream, Chief of Staff.

---

## 3. Information architecture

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
- Business functions are listed flat under a label. They do not get their own collapsible group.
- Agents do not appear at team level. They appear on the business function page.
- Connections do not appear at team level. They appear on the business function page and in Settings.
- There is no company-level Deliverables item. A deliverable belongs to a function.
- Approval rules live under team Settings, not at the top level.

---

## 4. The screens

### 4.1 Catalogue

Thirteen cards. Each card names work the reader already knows they do.

A card carries a plain name, one sentence of description, the trigger, the systems it touches, and the
KPI it moves. Names are what a person would say out loud: "Grow organic traffic", "Turn visitors into
customers", "Book qualified meetings". Never a slogan.

The test for an entry:

1. It names work the reader already does.
2. It has a real trigger, real systems, and a real output.
3. It decomposes into a KPI, the strategies that move it, and connectors that exist in our catalogue.

### 4.2 Team dashboard

Top to bottom:

1. **A team-level row of three counts.** Published this week, waiting on a person, functions running.
   These count work. They never add numbers from different platforms.
2. **A cause bar** when something is wrong, naming the cause and linking to the fix.
3. **Waiting for you.** A grid of what needs this person, mixed across functions and deliverable kinds.
4. **Business functions.** One card per function, each with its own three KPIs, its own deliverable
   type, and its own approver.
5. **Published work.** A grid with a platform chip on each card.
6. **Routines.**

The business function cards are the heart of this screen. Four cards sitting side by side, showing
different KPI names and different approvers, is what makes the model legible.

### 4.3 Business function page

Header carries the platform chip, the function name, and who approves its work.

Then its own three KPIs with the date each was read. Then the agents. Then the strategy the team
follows. Then the pipeline by stage. Then the publish slots. Then two columns: what the team learned
and published work on the left, who approves what and connections on the right.

Work products appear here as a five-line count behind one link to the board. They never appear on a
deliverables surface.

### 4.4 Waiting on a person

The queue. It holds setup tickets at day zero and finished deliverables in steady state. The same
screen, the same shape.

Filter rows: by person, then by business function.

Each item shows which approval step it is at, as a chain:

```
✓ Reviewer signed off  →  ● You approve       One step. You own this channel.
✓ Technical Reviewer   →  ● DevRel Lead  →  ○ You     Three steps, it posts under your name.
```

Not every item is a deliverable. A decision belongs here too, such as two functions wanting the same
publish slot.

### 4.5 Review a deliverable

The deliverable is the object on the screen. A video plays. A post renders. A document shows its
diagram.

Beside it: what it is, who signed it off, what changed since the last version, which slot it takes,
and the metric it moves. A link to the underlying ticket sits at the bottom, small.

Two buttons: approve, and ask for a change.

### 4.6 A decide ticket

The question, a text box, and a send button. Below that, three ways to get help if the person is not
sure: research it, ask me questions, copy a channel I like.

A trail on the right shows how the ticket got here, every step with a timestamp.

**The team has not researched anything yet.** The research screen is a second screen, reached only by
choosing it.

### 4.7 A connect ticket

Leads with the built-in browser as the recommended path, stating plainly that we never see the
password and the session stays in the workspace.

Below: alternative connectors from our catalogue, each one honest about what it cannot do.

Then what the team will do with the connection, as a permission list, including what is refused.

On the right: what this unblocks, what it cannot reach, and what happens if it is removed.

### 4.8 Settings

Tabs: who approves what, connections, people, team details.

The rules table has one row per function and kind of work: agent sign-off, the person who approves,
how often, and what happens if nobody answers.

---

## 5. The laws

These hold on every screen. Breaking one is a defect.

1. **Never research or assume before the person answers.** A team lead that guesses has taken the
   decision away.
2. **A person is asked for one of two verbs.** *Decide*, or *do a step no agent can take*. Nothing else.
3. **A KPI tile either shows a real number with the date it was read, or shows nothing and names the
   connection that would fill it.** It never shows a number somebody typed.
4. **Deliverables and work products are separate surfaces.** The chef plates the meal. The person sees
   the plate.
5. **Numbers from different platforms never add.** Views and impressions sit in the same grid only
   when each card says which platform reported it.
6. **An agent never approves its own work.** An agent reviewer signs off quality. Only a person
   approves what leaves the company.
7. **Setup and steady state use one queue.** Setup is not a wizard.
8. **A function with no named approver cannot start.**
9. **Say what a connector cannot do before the person picks it.**
10. **A slot that passes is never made up.** Say so where it matters.
11. **Plain business language.** Name what the reader recognises. No slogans, no metaphors, no
    "X, not Y".

---

## 6. The work model in one page

The full model is in `2026-10-28-the-work-model.md`. The short version:

A work item's behaviour comes from **traits**, not from a type name:

| Trait | Turns on |
| --- | --- |
| has a reviewable output | the gallery, the player, the preview |
| a person owes it something | the queue, and the button labels |
| moves through stages | the board |
| waits on someone outside the company | a waiting-on column, and chasing |
| has a deadline or a window | overdue, time to resolve |
| has comparison arms | side by side, sample size |
| many identical instances | a list, against a gallery of one-offs |

Common bundles, which are data and not code:

- **artifact** = reviewable + stages + owed. A video, a post, an article.
- **case** = stages + waits-outside + owed + many instances. An invoice, an applicant, a deal.
- **incident** = window + owed. A page, an outage.
- **experiment** = arms + window + owed. An A/B test.

A fifth bundle is a new combination of existing traits. It is never a migration.

---

## 7. Where the numbers come from

One fact store per team. A fact carries a source, a timestamp, a value, an optional dimension, and
what it attaches to, either a function or one work item.

Two kinds of source:

- **A connector read.** Video views from YouTube Studio, read on a schedule.
- **The work itself.** Percent of invoices paid with no human touch, computed from case rows.

A computed KPI still often needs one external fact per item. "Paid" comes from the bank, not from an
agent saying so.

A KPI is a declared query over facts. An agent asserting a number is one fact source among several,
and the UI marks it unverified.

---

## 8. What this replaces

The Chief of Staff entry point, org proposals, workstreams, objectives, key results, assumptions,
measurements, `report_key_result`, and the company-level deliverables surface.

See `2026-10-28-the-code-we-have.md` for what exists today, and the P12 program plan for the order.
