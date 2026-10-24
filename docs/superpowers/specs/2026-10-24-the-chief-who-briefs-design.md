# The Chief who briefs, and the work that takes shape — design spec (P10c)

**Status: draft for the Boss's approval, 2026-10-24.** Written after the Boss walked the first P10b company
(Alpine Pass Media) end to end. The planning worked. What he found afterwards is that the product could not show him
the plan, and the Chief would not tell him anything unless he asked. Nothing here is built.

## Why

The walk produced a good tree: four roads under the objective, fifteen numbers, every one of them resting on a fact,
a named guess or the Boss's own words. Then the team was approved and the product fell apart in four ways at once.

1. **The work became a pile.** Approval created four projects, each named after a metric, each permanent, with no
   start and no end, and twenty-eight tasks were poured into them. A project that never ends cannot be finished, so
   nothing on the board ever says "this is done".
2. **The Chief filed things for the Boss instead of telling him.** She wrote a task called *"Two things I cannot do
   myself: YouTube Studio access, and an owner for the April fan-funding numbers"* and left it in a list. Four more
   like it. The only thing that reached him was the one access request, because that is the only escalation channel
   she has.
3. **The strategy was invisible.** Objectives have pages, but `goals` sits in the sidebar's *folded* group with
   cases and pipelines, the ones nobody opens. The question "how will we achieve this objective" could only be
   answered by opening four projects and reading twenty-eight task titles.
4. **Connecting an account was a dead end.** Her access request's one button drops the Boss into a catalogue of more
   than a thousand connectors with no indication of which one to pick, and the browser — the whole point of which is
   to let a person sign in once and let the team work behind that session — is absent from the path entirely. It has
   no entry point anywhere in the product: its settings render only inside a browser connection that already exists.

Each of those is a symptom of one thing. The product models the plan but does not **present** it, and the Chief
executes but does not **report**.

## The standard

The Boss already has a chief of staff: Claude, in Paperclip, which he drives by hand. He supplied a transcript as
the bar this feature has to clear. Its shape, which is the shape of a good chief of staff and not a product
invention:

- **A compact table where a table is clearer**, prose everywhere else. Role and model, one row each. No decoration.
- **The catch, volunteered.** *"One catch: Editor 1's current run is still Codex, working the Reviewer's notes on
  the v2 draft you didn't like. So the next draft that comes out may still look like the last one."* Nobody asked.
- **What she already did, including what she stopped.** *"Stopped first: Editor 1 was partway through a
  full-resolution render of the old visuals. I cancelled that render so it wouldn't finish or tie up the server."*
- **The thing that makes a feature useless, named plainly.** *"Even turned on, it couldn't reply, because the
  browser is signed in to your LinkedIn and is read-only."*
- **A proposal with a yes/no at the end**, not an open question. *"Tell me if you want either, or both."*

The one thing that transcript cannot do is start the conversation. Every line in it is a reply. **The difference
this phase ships is that the Chief writes first.**

## 1. The brief

### What it is

One message from the Chief, in her own words, that saves the Boss from digging. It is not a queue of decision rows
and it does not replace the task list. The detail stays in the task where it already lives; the brief is the layer
that tells him which of it matters.

A brief has, in this order, and only the parts that have something to say:

- **A headline sentence.** The one true thing about where the objective stands. *"Three days in, and the honest
  headline is that nothing is measured yet."*
- **Where the roads stand**, as a small table: one row per sub-objective, its numbers, its work, and a phrase for
  its state.
- **What needs him**, each with the consequence of leaving it. Two at most lead; the rest are explicitly marked as
  not urgent, because a list of five equals is a list he will not read.
- **The catch.** The dependency he would otherwise discover at the worst moment. On the walk this was that four of
  the five held items traced to one cause — the channel does not exist yet — so one action clears four.
- **What she did without asking**, including anything she stopped.
- **A proposal**, with the actions attached.

### When she writes one

Two triggers, and both are needed:

- **A change crosses the bar.** Work became blocked on the Boss, a project finished, research landed that changes a
  number, a number went stale or is unmeasured, a guess the board rests on was settled or broken, or a hire has been
  idle on something she cannot clear. She judges the bar; the rule is that it is about *his* decisions, not about
  activity. A hire finishing an ordinary task is not news.
- **A daily floor.** One brief a day even when nothing crossed the bar, so silence always means "I looked", never
  "nothing ran". On a quiet day it is three lines and says so.

She never posts two briefs for the same facts. A brief supersedes the previous one.

### The rule that replaces the escalation channel question

> **A Boss-facing item may stay a task. It may never stay *only* a task.**

Whatever she creates — a task, an access request, an approval — if it needs the Boss, it appears in the next brief
with its consequence. This is the whole fix for defect 2, and it is deliberately not a new inbox object. The product
already has tasks, approvals, decisions and access requests; what it lacked was anyone reading them on the Boss's
behalf.

### Answering on demand

The Boss can ask her at any time — "where do we stand", "what worries you", "what do you need from me" — and she
answers from the state, not from memory of the conversation. She reads the tree, the numbers with their marks, the
projects with their status and dates, the open items with their age, and the evidence. This is the same content as a
brief, shaped by the question.

### Where a brief appears

In her conversation, which is the thread the Boss already reads, and at the top of the objective page. One object,
two surfaces.

## 2. The work takes shape

The vocabulary stays: objective, sub-objective, key result, project, task. What changes is what a project **is**.

| Thing | Horizon | Ends? | Carries numbers |
| --- | --- | --- | --- |
| Objective | months to a year or more | when achieved or abandoned | no |
| Sub-objective | a season, a quarter | when achieved | key results, on the leaves only |
| Project | days to weeks | **yes, always** | no |
| Task | hours to days | yes | no |

### A project is bounded

Every project gets a **start date, a target date and a deliverable** — the thing it hands over. `start_date` and
`target_date` already exist on the table and are simply never set today. The deliverable is new and is the part that
makes a project finishable: a project is done when its deliverable exists, not when someone closes it.

The deliverable is an **artifact** where there is something to hand over (a spec, a ranked list, a media kit), which
is already a first-class object with its own page and its own producing run. Where the deliverable is a state of the
world rather than a document ("a live channel with video one published"), it is a sentence, and the project says so.

### A project points at one thing, or at nothing

- at a **key result**, when its whole purpose is to move one number;
- at a **sub-objective**, when it serves the road rather than one number on it;
- at **nothing**, when it exists to answer a question — *"Is the backcountry audience big enough?"* — and its answer
  may change the plan above it.

All three are legal and the third is not a lesser case. `goal_id` and `key_result_id` both already exist, nullable.

### Sub-projects

A project may have a parent. A new nullable `parent_project_id` carries it, one level deep for now, so that "Pitch
the ten brands" can sit under "Earn from gear" without inventing a second hierarchy.

### Temps

A temp is a **lifespan, not a role**. An agent hired against one project, visibly marked while it lives, and retired
when that project closes. No new role, no new claims, no new permissions: `agent_status` already has `retired`, and
two nullable columns (`hired_for_project_id`, and the existing retire path) carry it.

Why it matters: the Chief should be able to put a researcher on a one-week question without adding a permanent
salary to the company, and the Boss should be able to see at a glance which of his people are permanent and which
are there for one job. The cost guards already cap daily runs and spend per agent, so a temp is bounded twice.

## 3. The road

The objective page becomes the place the question "how will we achieve this" is answered without clicking.

- The **objective** at the top in the Boss's words, with the decision badge and her note, the horizon, and the
  counts: roads, numbers and how many rest on facts, projects by state, and how many things are open with him.
- Her **brief**, newest, directly under it.
- The **road**: each sub-objective in order, stating in one line why it is on the tree, then its key results with
  kind, basis, owner and marks, then the bounded projects under it with their dates, staffing, deliverable and
  progress. Collapsible, with the first roads open.
- Work that serves the **objective itself** and carries no number sits above the roads, because that is where a
  question that could change the plan belongs.
- A rail with **what is open with him** (one line each, no cards), **what is in flight now**, and a composer to ask
  her about this page.

And `goals` comes out of the sidebar's folded group. The product organizes around objectives; the nav should say so.

## 4. Connectivity with context

An access request must answer "what do I connect, and how" without the Boss guessing.

- **The browser leads.** Signing in once in a browser the team then works behind is the easiest path for most
  accounts a person already owns, and it is what the product spent a phase building. The access request's primary
  action is to sign in through the browser; connecting an account is the secondary.
- **A browser can be created from the request.** Today there is no entry point at all: browser settings render only
  inside a browser connection that already exists, so the only way in is to find it in the catalogue. The request's
  primary action sets one up when the company has none.
- **She says which one and why.** The request already carries the account, the purpose and the origins. The card and
  the inbox row show the purpose and name what goes unmeasured without it, and the catalogue, when it is the right
  answer, opens filtered to the thing she asked for rather than to a thousand rows.

## 5. The silences

Two places where the product says nothing and should speak.

- **A paused agent.** The Boss typed a message to the Chief and the composer accepted it, showed it in the
  transcript, and gave no sign that she was paused and would never answer. Her conversation says she is paused, with
  the reason, and offers to wake her.
- **A blocked-because-paused task.** When a company is paused, every task in it reads as blocked for a reason that
  tells the Boss nothing about his work. The blocked view separates "blocked because the company is paused" from
  "blocked on something real".

## Data model

Additive only. One migration.

| Change | Why |
| --- | --- |
| `projects.parent_project_id` (nullable, FK) | sub-projects |
| `projects.deliverable` (text, default `''`) | what the project hands over |
| `projects.deliverable_artifact_id` (nullable, FK) | the artifact that satisfies it, when there is one |
| `agents.hired_for_project_id` (nullable, FK) | a temp's lifespan |
| `briefs` table | id, company_id, goal_id, author agent, body, the items it names, created_at |
| `projects.start_date` / `target_date` | exist already; become required for a project the Chief opens |

## What this does not do

- No new escalation object. The brief names what already exists.
- No second hierarchy. Sub-projects are one level, and only because the work needed it.
- No change to the OKR tree, the evidence model or the cost guards. P10b stands.
- Temps get no special permissions, no separate billing and no new role.

## Worked example: Alpine Pass Media, as it would read

The same twenty-eight tasks the walk produced, regrouped.

**Before the roads:** *What it takes to monetise this channel* (done, delivered nine facts), *Is the backcountry
audience big enough?* (running, one temp researcher, one week, delivers an audience read, points at no number).

**Publish often enough:** *Launch the channel* (27 Oct → 12 Nov, Juno plus a temp on thumbnails, delivers a live
channel and video one), *The production spec* (planned), *The watch-hour spec* (waiting on the Boss).

**Pass the gates:** *Verify the gate definitions* (done, delivered the gate spec and caught the February change),
*Rank 20 topics by earnable watch hours* (running), *The weekly watch-hour read* (blocked until Studio connects).

**Earn from gear:** *Sign up the affiliate programmes* (running), *Pitch the ten brands* (planned, Marta plus a temp
on contact research, delivers a media kit and ten named contacts with what each will pay).

**Sell route guides:** *Stand up the list and capture page* (running), *The free mini-guide* (waiting on the Boss's
route inventory), *Storefront and price ladder* (planned, temp).

And her brief on top of it, unprompted, which the Boss reads instead of any of the above.

## The prototype

https://claude.ai/artifact/Ws4aGU1bbogfgX4WvdDNLr — the objective page with her brief, built against the real
Alpine Pass data in the product's own tokens, both themes.
