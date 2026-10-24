# The Chief who reports, and the work that takes shape — design spec (P10c)

**Status: draft for the Boss's approval, 2026-10-24 (second draft, after review).** Written after the Boss walked
the first P10b company (Alpine Pass Media) end to end. The planning worked. What he found afterwards is that the
product could not show him the plan, and the Chief would not tell him anything unless he asked. Nothing here is
built.

## Why

The walk produced a good tree: four roads under the objective, fifteen key results on five leaves, every one of them
resting on a fact, a named guess or the Boss's own words. Then the team was approved and four things went wrong.

1. **The work became a pile.** Approval created four projects, each named after a metric, each permanent, with no
   start and no end. The hires then filled them with twenty-eight tasks over one evening. A project that never ends
   cannot be finished, so nothing on the board ever says "this is done".
2. **The Chief filed things for the Boss instead of telling him.** She wrote a task called *"Two things I cannot do
   myself: YouTube Studio access, and an owner for the April fan-funding numbers"* and left it in a list. Four more
   like it: the watch-hour spec, the disclosure wording, the route inventory, the channel creation. She has the
   channels — access requests, approvals, questions, and twenty-odd blocker codes that route into the Boss's inbox
   through `NEEDS_YOU_CODES`. What she does not have is the habit of telling him what any of it means.
3. **The strategy was invisible.** Objectives have pages, but `goals` sits in the sidebar's *folded* group with
   cases and pipelines, the ones nobody opens. The question "how will we achieve this objective" could only be
   answered by opening four projects and reading twenty-eight task titles.
4. **The browser door was hidden exactly when it was needed.** The access card does render a "Sign in once" button,
   but only when the company already has a browser connection (`access-card.tsx`: *"a door to nowhere is worse than
   no door"*). A new company has none, so the Boss saw one button, "Connect it", which opens a catalogue of 1,622
   connectors. Nothing offered to create a browser, and nothing told him that signing in once is the easy path.

Each is a symptom of one thing. The product models the plan but does not **present** it, and the Chief executes but
does not **report**.

## The standard

The Boss already has a chief of staff: Claude, in Paperclip, driven by hand. He supplied a transcript as the bar.
Its shape, which is the shape of a good chief of staff and not a product invention:

- **A compact table where a table is clearer**, prose everywhere else.
- **The catch, volunteered.** *"One catch: Editor 1's current run is still Codex, working the Reviewer's notes on
  the v2 draft you didn't like. So the next draft that comes out may still look like the last one."*
- **What she already did, including what she stopped.** *"Stopped first: Editor 1 was partway through a
  full-resolution render of the old visuals. I cancelled that render so it wouldn't tie up the server."*
- **The thing that makes a feature useless, named plainly.** *"Even turned on, it couldn't reply, because the
  browser is signed in to your LinkedIn and is read-only."*
- **A proposal with a yes/no at the end.** *"Tell me if you want either, or both."*

Every line in that transcript is a reply. **The difference this phase ships is that she writes first.**

## 1. The readout

Called a **readout**, not a brief: `orientationBrief()` and the per-stage *briefs* already mean the Chief's own
prompt text, and two meanings of one word inside one service is how a codebase rots.

### What it is

One message from the Chief that saves the Boss from digging. It is not a queue of decision rows and it does not
replace the task list. The detail stays in the task where it already lives; the readout is the layer that says
which of it matters.

A readout has, in this order, and only the parts with something to say:

- **A headline sentence.** The one true thing about where the objective stands.
- **Where the roads stand**, as a small table: one row per sub-objective, its numbers, its work, a phrase for its
  state.
- **What needs him.** At most two carried as `lead`, the rest marked not urgent, because five equals is a list he
  will not read. Each names the consequence of leaving it.
- **The catch**, when two or more open items share one cause. On the walk, four of five traced to the channel not
  existing, so one action cleared four.
- **What she did without asking**, including anything she stopped.
- **A proposal**, with its actions attached.

### How it is written, and what that costs

**One scheduled run a day, and nothing else.** A company-level routine (`everyMinutes: 1440`, `skipWhenOpen`,
assigned to the Chief) creates a task, the task is actionable, the `assigned` wake admits, and that run sweeps the
state and writes the readout. This is exactly the mechanism P10b's refresh routine already uses, and it is chosen
because the alternative does not work: her heartbeat carries `skipTimerWhenNoActionableWork: true`, and once the
orientation's tasks close she has no actionable work, so a timer wake is refused with `nothing_actionable` and the
quiet-day readout would never be written.

The same run decides which kind it is. If a trigger matched, it is a full readout; if nothing matched, it is three
lines that say so, which is what makes silence mean "I looked" rather than "nothing ran". There is no separate
event-driven run: things that already wake her (a Boss comment, an approval decided, a dependency cleared) may
produce a readout within that run, but no new wake reasons are added.

**The cost, stated plainly.** The walk measured the Chief at ~$0.69 a run, and 8 runs for $5.48 against a shipped
cap of `maxDailyCostCents: 500` — she overspent her own cap on the walk day. One readout a day is one run, about
seventy cents. The decision this spec makes: **raise `AGENT_ROLE_HEARTBEATS.chief_of_staff` to `maxDailyRuns: 14`
and `maxDailyCostCents: 700`**, which buys the readout plus the runs she already needed, and leaves the company's
$25 monthly hard stop untouched. Anything beyond that is a bug, not a feature, and `daily_run_cap` refuses with
`keep: true`, so an overrun queues rather than disappears.

### The rule that replaces "quiet is a signal to stay quiet"

The charter currently says: *"If nothing has changed since your last look and no question of yours has been
answered, post nothing, schedule no wake, and end the run… a run that only says 'still waiting' is a run you should
not have had."* That rule exists because of the $72 incident and it is right about *polling*. It is wrong about
*reporting*, and it is why she went silent for three days with five things waiting on the Boss.

It is replaced by:

> **Quiet is a signal to say so once.** Never wake yourself to look again, never ask the same question twice, never
> post "still waiting". But once a day, in the run the clock gives you, tell the Boss where things stand even when
> the answer is "nothing moved and here is why".

And the standing rule that fixes defect 2:

> **A Boss-facing item may stay a task. It may never stay *only* a task.** Whatever you create, if it needs the
> Boss, it appears in the next readout with the consequence of leaving it.

`apps/server/src/onboarding/assets/chief-charter.md` and the `running` stage of
`apps/server/src/onboarding/orientation-brief.ts` both change; the latter today says a stale or unmeasured number is
*"the only board news worth interrupting him for"* and *"if the Boss has not replied since your last message, do not
post again"*.

### Triggers, as a closed list

The model judges the *wording*. It does not judge whether a readout exists. The run sweeps these predicates over
state, and any match makes the readout a full one:

1. a task or project is blocked on the Boss, or an access request, approval or question is open for him;
2. a project moved to `completed` or `cancelled` since the last readout;
3. a finding was recorded that supersedes one a key result rests on (the `stale` mark);
4. a key result is unmeasured and its connection has not arrived;
5. an assumption was resolved, or the task that would settle it closed without settling it;
6. an agent has been idle with no actionable work for more than a day.

Each is a query over rows that already exist, so each is testable without a model in the loop.

### Answering on demand

The Boss can ask at any time, and she answers from the same sweep rather than from memory of the conversation. This
rides the `commented` wake that already exists and costs what a reply already costs; it adds no new run source.

### Where it appears

Her conversation, which is the thread he already reads, and the top of the objective page. One object, two surfaces.

### The object

A `readouts` table rather than a reuse of `summary_slots`, and the reason is recorded here so the next reader does
not have to guess: `summary_slots` is keyed one-per-scope-and-slot with revisions, which is a *current text* with
history. A readout is a dated message with an author, a kind, and a list of the items it named, and the Boss reads
back through them. The two shapes disagree, and bending one into the other would cost more than a table.

| Column | Why |
| --- | --- |
| `id`, `company_id`, `goal_id` (nullable) | the objective it is about; null for a company with no tree yet |
| `author_agent_id` | who wrote it; the Chief today, a supervisor later |
| `kind` (`quiet` \| `full`) | makes the quiet-day case assertable |
| `body` | her words |
| `items` (jsonb: `{kind, id, lead}[]`) | what it named, so "a Boss-facing item appears in the next readout" is a test |
| `fingerprint` | over the named items, so "never two readouts for the same facts" is a test; the pattern already exists on `status_cards` |
| `supersedes_id` (nullable) | the readout this replaces |
| `created_at` | |

## 2. The work takes shape

The vocabulary stays: objective, sub-objective, key result, project, task. What changes is what a project **is**.

| Thing | Horizon | Ends? | Carries numbers |
| --- | --- | --- | --- |
| Objective | months to a year or more | when achieved or abandoned | no |
| Sub-objective | a season, a quarter | when achieved | key results, on the leaves only |
| Project | days to weeks | **yes, always** | no |
| Task | hours to days | yes | no |

### A project is bounded

Every project gets a **start date, a target date and a deliverable**. The dates already exist on the table, are
fully plumbed through the repo, the service, the routes, the table column and the project page's own date inputs —
what is true is narrower than "unused": **the Chief passes null for both** (`routes/agent-chief.ts`), and so does
the hire-project creation at approval. Enforcement therefore lands in one place: the `create_project` tool's input
and the agent route behind it require all three. Projects created by a person keep today's optional dates, and the
five dateless projects on the walk company render as "no dates set" rather than being refused retroactively.

The deliverable is the thing the project hands over, and a project is done when it exists. Where that is a document
it is an **artifact**, which already carries its producing run and agent — though there is no per-artifact page
today, only the gallery, so `deliverable_artifact_id` links to the producing **task** until one exists. Where the
deliverable is a state of the world ("a live channel with video one published") it is a sentence, and the project
says so. Closing stays an act, by the owner or the Chief: the product shows whether the deliverable exists, it does
not flip the status by itself.

### A project points at one thing, or at nothing

- at a **key result**, when its whole purpose is to move one number;
- at a **sub-objective**, when it serves the road rather than one number on it;
- at **nothing**, when it exists to answer a question — *"Is the backcountry audience big enough?"* — whose answer
  may change the plan above it.

All three are legal and the third is not a lesser case. `goal_id` and `key_result_id` both already exist, nullable.

### Sub-projects

A nullable `parent_project_id`, one level deep, so "Pitch the ten brands" can sit under "Earn from gear" without
inventing a second hierarchy.

### Temps

A temp is a **lifespan, not a role**: one nullable column, `hired_for_project_id`. No new role, no new claims, no
new permissions. When the project moves to `completed` or `cancelled`, `services/projects.ts` retires every agent
hired for it, and that cascade is specified rather than assumed: the temp's open tasks are reassigned to the
project's lead, and the retire happens after, because `decideAdmission` drops wakes for a retired agent and
abandoning its in-flight work silently is the failure mode. `Agent` gains `hiredForProjectId` so the team strip can
mark it, and the Chief view's roster filter makes room for the badge.

## 3. The road

The objective page answers "how will we achieve this" without clicking.

- The **objective** at the top in the Boss's words, with the decision badge and her note, the horizon, and counts:
  roads, numbers and how many rest on facts, projects by state, and how many things are open with him.
- Her **readout**, newest, directly under it.
- The **road**: each sub-objective in order, the one line saying why it is on the tree, its key results with kind,
  basis, owner and marks, then the bounded projects under it with dates, staffing, deliverable and progress.
  Collapsible, first roads open.
- Work that serves the **objective itself** and carries no number sits above the roads.
- A rail with **what is open with him** (one line each), **what is in flight**, and a composer that posts to her
  conversation, which is the existing path and the existing cost.

This needs a read the API does not have. `GoalTreeNode` carries no projects and no counts, and `GoalDetail` is one
goal. A new `GET /companies/{id}/goals/{id}/road` returns the subtree with its key results, the projects under each
node, the objective-level projects, the open-with-him items and the in-flight list, in one call.

And `goals` leaves the folded group. It joins the `work` group as the first item, labelled **Objectives**, which is
the word the product now uses everywhere else; `nav.goals` changes with it and the group comment that still says
"ten things in three groups" is corrected.

## 4. Connectivity with context

- **The browser leads when there is one, and can be created when there is not.** The access card's "Sign in once"
  becomes the primary action and "Connect it" the secondary, reversing P10b's ordering deliberately. When the
  company has no browser, the card offers to set one up instead of hiding the door; that path needs P10b's own
  deferred item, a **slug-stable route for browser saved logins**, because today the link needs a connection id
  that does not exist yet.
- **The catalogue opens on what she asked for.** An access request carries a free-text `account`, so the mapping is
  specified rather than wished for: the catalogue opens pre-filtered by that string, and the builtin browser is
  pinned to the top of the connectors browse list by honouring the `featured` flag that `builtin.json` already sets
  and nothing reads.
- **The inbox row and the card say what goes unmeasured without it**, which the purpose text already carries.

## 5. The silences

- **A paused agent.** The composer accepted a message to a paused Chief, showed it in the transcript, and gave no
  sign she would never answer. Her conversation says she is paused, with the reason, and offers to wake her.
- **Blocked because the company is paused.** Today every task in a paused company carries `agent_paused`, which is
  in `NEEDS_YOU_CODES`, so a pause fills the Boss's "Needs you" with work that is not stuck. This needs a new code
  with its sentence in `en.json`, a `blockedKind`, and a `NEEDS_YOU_CODES` decision — the shared catalogue and the
  messages are asserted against each other by a web test, so all four move together.

## Data model

One migration, additive.

| Change | Why |
| --- | --- |
| `projects.parent_project_id` (nullable FK) | sub-projects |
| `projects.deliverable` (text, default `''`) | what it hands over |
| `projects.deliverable_artifact_id` (nullable FK) | the artifact that satisfies it |
| `agents.hired_for_project_id` (nullable FK) | a temp's lifespan |
| `readouts` table | as above |

Not a migration, but moving with it: a new blocked reason code and its message, `AGENT_ROLE_HEARTBEATS` raised to
14 runs and 700 cents, and the `featured` flag honoured in the connector browse list.

## How this ships

Three slices, in this order. Each is useful alone, and the order is not arbitrary: the readout reports on what the
first slice creates, so briefing before the work has shape means briefing about the pile.

1. **P10c-a — the work takes shape, and the road.** The migration, bounded projects with dates enforced on the
   agent path, project → key result / sub-objective / nothing, sub-projects, temps with their retire cascade, the
   `road` endpoint and the objective page, `goals` out of the folded group. No agent behaviour change, no new runs,
   no cost risk, every requirement testable without a model.
2. **P10c-b — connectivity and the silences.** Browser-leads, create-a-browser, the slug-stable browser route, the
   filtered catalogue and the `featured` flag, the paused-agent composer, the paused-company blocked split. Pure UI
   and plumbing, no runs.
3. **P10c-c — the Chief who reports.** The `readouts` object and its tool, the daily routine, the trigger sweep,
   the charter and stage-brief rewrite, the cap change, and a live walk that records the real cost. The only slice
   with cost and judgement risk, and the only one that needs a walk to validate.

## What this does not do

- No new escalation object. The readout names what already exists.
- No second hierarchy; sub-projects are one level.
- No change to the OKR tree or the evidence model. P10b stands.
- Temps get no special permissions, no separate billing, no new role.
- No per-artifact page. Deliverables link to the producing task until there is one.
- The scoreboard and levels, deferred from P10b, are deferred again, to P10d with voice and the dashboard card.

## What cannot be tested, and what replaces it

The model's judgement is confined to wording. Everything structural is a query:

| Requirement | Test |
| --- | --- |
| "she judges the bar" | the six trigger predicates, each over existing rows |
| "in her own words" | not asserted; body non-empty, sections in order, empty sections omitted |
| "the catch, volunteered" | present when two or more named items share a cause |
| "at most two lead" | `items[].lead` is a field; at most two are true |
| "on a quiet day, three lines" | `kind = 'quiet'` |
| "never two for the same facts" | `fingerprint` equality |
| "a Boss-facing item appears in the next readout" | the item's id is in `items` |
| "the daily floor" | one readout per calendar day per company |

## Worked example: Alpine Pass Media, regrouped

**Before the roads:** *What it takes to monetise this channel* (done, delivered nine facts), *Is the backcountry
audience big enough?* (running, one temp, one week, delivers an audience read, points at no number).

**Publish often enough:** *Launch the channel* (27 Oct → 12 Nov, Juno plus a temp on thumbnails, delivers a live
channel and video one), *The production spec* (planned), *The watch-hour spec* (waiting on the Boss).

**Pass the gates:** *Verify the gate definitions* (done, delivered the gate spec and caught the February change),
*Rank 20 topics by earnable watch hours* (running), *The weekly watch-hour read* (blocked until Studio connects).

**Earn from gear:** *Sign up the affiliate programmes* (running), *Pitch the ten brands* (planned, Marta plus a
temp on contact research).

**Sell route guides:** *Stand up the list and capture page* (running), *The free mini-guide* (waiting on the route
inventory), *Storefront and price ladder* (planned, temp).

And her readout on top of it, unprompted, which the Boss reads instead of any of the above.

## The prototype

https://claude.ai/artifact/Ws4aGU1bbogfgX4WvdDNLr — the objective page with her readout, built against the real
Alpine Pass data in the product's own tokens, both themes.
