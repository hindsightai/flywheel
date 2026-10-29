# What a solution is, and what the database holds

Written 28 October 2026.

## What we are building

A person opens the product and sees a list of business processes. Grow organic traffic. Run a YouTube
channel. Send invoices and collect payment. They pick one.

A team of agents starts running it. The person answers the few questions only a person can answer,
connects the tools the work needs, then approves the finished work. They never design a team, write
a plan, or set up a database.

That works because the thing they picked already contains all of it. **That thing is a solution.**

## What this file is for

A solution is a declaration. This file shows one written out in full, then explains each part of it
and what the database has to hold to store it.

Read `2026-10-28-the-ux-we-are-building.md` first for the screens. Read this when you are about to
design a table, write a plan, or argue about what a word means.

---

## 1. One solution, written out

This is the YouTube channel the Boss runs today, as a solution. Every value is real, taken from the
Media Network company on localhost:3100.

```
SOLUTION   Run a YouTube channel
           Publishes short videos on a schedule and reports how they performed.

TRACKS
  short_video                           one row per video, from topic to published

PRODUCES
  short_video                           completed by: publish to YouTube
    title                 text
    duration_seconds      number        53.97
    resolution            text          1080x1920
    file                  video file    15.1 MB
    sha256                text          b801bc95...
    hook                  text          the first line of narration
    slot                  time          which publish slot it takes

BEHAVES LIKE  artifact
  reviewable_output   yes    there is a video to watch before it goes out
  has_stages          yes    it moves through four steps
  owed_to_a_person    yes    somebody has to approve it
  waits_outside       no     nobody outside the company is involved
  has_window          no     no clock, only a slot
  has_arms            no     there is one version
  many_instances      no     each video is its own thing

STEPS
  fact sheet  ->  script  ->  build  ->  review  ->  scheduled
  Researcher      Producer    Editor     Reviewer    Publisher

PROMISES
  kind                  clock_slot
  times                 08:00, 11:00, 14:00, 18:00
  timezone              America/Chicago
  work in progress cap  8        start no new video while 8 finished ones wait

REPORTS
  video views               YouTube Studio connector, read daily at 07:00
  average percent watched   YouTube Studio connector, read daily at 07:00
  engaged views             YouTube Studio connector, read daily at 07:00

STOPS AT                starts at        can loosen to
  publish to YouTube    every video      a sample, then never
  change the strategy   every change     never loosens
  reply to a comment    never            -

NEEDS CONNECTED
  YouTube           required   upload, schedule, read comments
  YouTube Studio    required   the three numbers above
  a video builder   required   pick one of five
  file store        required   hold the finished video

ASKS THE PERSON
  What should this channel be about?        blocks everything
  Verify your phone number on YouTube       no agent can do this
```

### A second solution, as a test

Writing a second solution is how we find out whether the shape holds. This one is order to cash. It
is as far from a YouTube channel as the catalog goes.

```
SOLUTION   Send invoices and collect payment
           Watches the CRM for closed deals and runs each one until the money arrives.

TRACKS
  deal                                  one row per closed deal, from signature to cash
    customer              text
    amount                money         12,400.00
    closed_on             date
    po_number             text          often empty at the start
    ap_contact            text
    portal                text          Coupa, Ariba, or none
    paid_on               date          set from the bank, never by an agent

PRODUCES
  invoice                               completed by: send to the customer
    number                text          4812
    amount                money
    due_date              date
    pdf                   file
    sent_on               date

BEHAVES LIKE  case
  reviewable_output   yes    the invoice is read before it goes
  has_stages          yes    six steps
  owed_to_a_person    yes    sometimes, and not always as an approval
  waits_outside       yes    the customer's AP team controls the clock
  has_window          no     there is a due date, not a response window
  has_arms            no
  many_instances      yes    hundreds of deals, all alike

STEPS
  closed  ->  details gathered  ->  invoice drafted  ->  submitted  ->  chasing  ->  paid
  CRM watcher  Collector          Collector            Collector     Collector    Collector

PROMISES
  kind                  response_window
  duration              2 business days after a deal closes, send the first email
  work in progress cap  none

REPORTS
  invoices paid with no human touch   counted from deal rows, as a percentage
  days from close to cash             counted from deal rows, median
  amount outstanding                  counted from deal rows, with the bank's paid_on

STOPS AT                starts at        can loosen to
  send the invoice      every one        a sample
  send any email        every one        a sample, then never
  write off a debt      every one        never loosens

NEEDS CONNECTED
  CRM               required   watch for closed deals
  email             required   send the invoice and chase it
  bank              required   confirm the money arrived
  accounting        optional   file the invoice

ASKS THE PERSON
  Sign in to the customer's vendor portal and enter our bank details
                                          no agent can do this, raised per deal
```

### What the test found

Three things.

**TRACKS and PRODUCES are different lines.** The YouTube solution tracks a video and produces a
video, so they looked like one thing. Here the function tracks a deal and produces an invoice. The
deal never leaves the company. The invoice does. A solution has to name both.

An SRE solution tracks an incident and produces nothing.

**A person is asked for something mid-process, not at the end.** The vendor portal sign-in is raised
while a deal is in `chasing`, and it is a *do*, not a *decide*. The YouTube solution only ever asks
at the end, as an approval. The queue has to hold both.

**One number is only trustworthy because of a connector.** `paid_on` comes from the bank. Every
number under REPORTS is counted from deal rows, but two of the three are worthless if `paid_on` is
an agent's guess. The REPORTS line has to say which facts a count depends on.

Nothing else broke. The same eight lines held.

## 2. What happens when the person picks it

Picking the solution writes rows. Nothing else happens, and the person is not asked to configure
anything.

1. One **business function** row, holding everything above.
2. Six **agent** rows: Researcher, Producer, Editor 1, Editor 2, Reviewer, Publisher.
3. One **work item** per line under ASKS THE PERSON and NEEDS CONNECTED. Six items, each one owed to
   a person. They appear in Waiting on a person. That is the setup queue.
4. Nothing under PRODUCES yet. The first video starts after the person answers the first question.

So setup is work items in the normal queue. There is no wizard and no separate setup table.

## 3. What the database holds

| Thing | What it is | Where it comes from |
| --- | --- | --- |
| **solution** | the declaration above, before anyone picks it | written by us, shipped in the catalog |
| **business function** | one copy of a solution, now running for one company | written when a person picks a solution |
| **tracked type** | `short_video`, `deal`, `incident`, with its list of fields | TRACKS |
| **deliverable type** | `short_video`, `invoice`, with its list of fields | PRODUCES |
| **work item** | one piece of work. a video, a question, a connection | made by agents, or by picking a solution |
| **trait** | one yes or no fact about a work item | BEHAVES LIKE |
| **step** | one stage, with an owner and which step can follow | STEPS |
| **commitment** | the timing promise and the cap | PROMISES |
| **fact** | one number, when it was read, where it came from | a connector read, or counted from our rows |
| **KPI** | which facts to use, over what period | REPORTS |
| **stop** | an act that waits for a person, its current setting, and whether it may loosen | STOPS AT |
| **stop record** | how many times a person approved this stop unchanged, and how many times they changed it | counted as people approve |
| **approval record** | who said yes, and when | written when a person approves |
| **connector slot** | a tool the function needs, and what for | NEEDS CONNECTED |

The rest of this file explains the lines that are not obvious.

---

## 4. TRACKS and PRODUCES: types, and their own fields

**TRACKS** names the thing the function follows from start to finish. One row per video, per deal,
per incident. There is always exactly one.

**PRODUCES** names what leaves the company. A solution names zero or more. Sometimes it is the same
type as TRACKS, as with a video. Sometimes it is different, as with a deal that produces an invoice.
Sometimes there is none, as with an SRE team.

Each type carries its own list of fields.

A `short_video` has a duration, a resolution and a sha256. An `invoice` has a vendor, an amount and a
due date. An `article` has a word count and a target keyword. These do not overlap at all.

So the fields are not columns. The deliverable type declares a list of fields, and a work item of
that type carries those fields as data. Adding a new kind of deliverable needs no migration.

**This is the part that lets different teams hold different data.** The seven traits say how the
work behaves. The field list says what the work *is*. A `deal` holds a PO number and a portal name.
A `short_video` holds a duration and a sha256. Neither table could hold the other.

### Zero deliverable types is allowed

An SRE function produces nothing that leaves the company. PagerDuty wakes it, it puts the site back,
and it is judged on uptime.

When a solution names no deliverable type:

- There is no Published Work item in the rail, and no gallery.
- Its work items are still work items. An incident is owed to a person and has a clock on it.
- Its numbers are counted from its own rows, not read from a connector.
- The business function page leaves the deliverables block out. It does not draw an empty one.

### Deliverable against work product

The Media Network team produced 27 fact sheets, 27 scripts, 29 builds, 18 retention reads, 11 daily
reports and 18 published videos in the same period. Published Work shows 18.

A work item whose type is named under PRODUCES is a **deliverable**. Everything else the function
makes is a **work product**. An agent never judges which it made. The solution decided before the
function started.

---

## 5. BEHAVES LIKE: the seven traits

Four teams need four different screens.

**A YouTube channel** makes a video, a person watches it and approves it, and it goes out at 18:00.

**An SRE team** makes nothing. There is no video to watch and no approve button.

**A team running A/B tests** makes an experiment that sits for three weeks waiting for visitors, not
for a person. Its number is 2.1% for the control and 2.8% for the variant, so one number is wrong.

**A team collecting money** chases one deal until the cash arrives. Halfway through, somebody has to
log in to the customer's vendor portal and type our bank details. That is not an approval. It is a
job handed to a person.

We could name four kinds of work and build a screen for each. The fifth customer would break that.

So the database stores seven yes or no answers about each piece of work, and the screen reads them.

| Trait | The question | What it draws |
| --- | --- | --- |
| `reviewable_output` | Is there something to look at before it goes out? | the gallery and the player |
| `owed_to_a_person` | Is a named person holding this up? | the Waiting on a person queue |
| `has_stages` | Does it move through steps? | the board columns |
| `waits_outside` | Does it wait on somebody outside the company? | a waiting-on column and a chase button |
| `has_window` | Is there a clock on it? | "9 days late", and time to resolve |
| `has_arms` | Are two versions being compared? | the two side by side, with sample sizes |
| `many_instances` | Are there hundreds, all alike? | a list instead of a gallery |

Four sets come up often enough to name. A named set is a **preset**.

| Preset | Yes to | Example |
| --- | --- | --- |
| artifact | `reviewable_output`, `has_stages`, `owed_to_a_person` | a Generated Genius AI Short |
| case | `has_stages`, `waits_outside`, `owed_to_a_person`, `many_instances` | one invoice, chased until paid |
| incident | `has_window`, `owed_to_a_person` | a PagerDuty page |
| experiment | `has_arms`, `has_window`, `owed_to_a_person` | a signup-page A/B test |

A preset is shorthand. The database stores the seven answers.

**No screen reads the preset name.** A screen asks whether `reviewable_output` is yes. It never asks
whether something is an artifact. A fifth kind of work is a set of seven answers nobody has named.

---

## 6. STEPS

The Generated Genius AI channel runs fact sheet, script, build, review. Another company doing the
same job would run brief, draft, legal, publish. Both are the artifact preset.

So the steps belong to the business function, not to the preset. Each function names its own, with
an owner per step and a list of which step may follow which.

We already have this. `pipeline_stages` and `pipeline_transitions` in `packages/db/src/schema.ts`
hold exactly that. See section 10.

---

## 7. PROMISES

Timing comes in three shapes and only three.

| Shape | Meaning | Example |
| --- | --- | --- |
| `clock_slot` | go out at these exact times | 4 Shorts a day at 08:00, 11:00, 14:00, 18:00 CT |
| `rate` | this many per period, any time | 50 outbound emails a day |
| `response_window` | answer within this long after something happens | first reply within 2 hours |

The work in progress cap is one number and applies to all three. Generated Genius AI stops at 8
finished videos waiting. Chris Latimer's channel stops at 3. An applicant-screening function would
stop at 20 candidates waiting on a decision.

One rule applies only to `clock_slot`. If 11:00 arrives and nothing is approved, that slot is gone.
It is written down with the reason and never made up. The real channel shows 25 skipped slots out of
37 because of this. A `rate` function just does the work later.

---

## 8. REPORTS

Three real numbers reach us three different ways.

**22,140 video views.** The Publisher opens YouTube Studio and reads it, daily at 07:00 CT.

**Uptime 99.4%.** Nobody reads this anywhere. It is counted from the incident rows we already hold.

**Invoice 4812, $12,400, paid 14 November.** The bank tells us. Then "percent of invoices paid with
no human touch" is counted from our own rows, but only because the bank confirmed the money arrived.
An agent saying it was paid is not enough.

All three become a **fact**: one number, what it measures, when it was read, and where it came from.
The source is a connector, a count over our own rows, or an agent's word.

A **KPI** holds a name, which facts to use, over what period, and how to combine them. "Video views,
last 7 days, this function." "Invoices paid with no human touch, this quarter, as a percentage of
all invoices." The name is text, so adding a new KPI needs no code change.

Two more details:

- An A/B test splits its numbers by version, so a fact can carry a label such as `variant = B`, and
  a sample size.
- When an agent is the source, the screen says so, and the number shows as unverified until a
  connector or a count backs it up.

This replaces `report_key_result` and `key_result_progress`. Section 10 says why those cannot be
trusted.

---

## 9. STOPS AT

**The function runs every step it can without asking.** It stops only at an act that reaches outside
the company, or that it cannot undo. It gets as far as it can before asking.

The Generated Genius AI channel does the topic, the fact sheet, the script, the build and the review
without asking anybody. It stops at publish. The video is finished and watchable when it reaches the
queue.

### A stop is a setting, not a fixed property

The Boss wants to review every video now. Later, he wants the channel to make videos and publish
them without him.

So a stop has a current setting, and the setting moves:

| Setting | What happens |
| --- | --- |
| every one | every single one waits for a person |
| a sample | one in N waits. The rest go. The person can still look at any of them afterwards |
| never | the agent acts. The person reads what happened later |

The **solution declares where a stop starts**, and whether it can loosen at all. The business
function stores the current setting. The person moves it.

| Solution | Stops at | Starts at | Can loosen to |
| --- | --- | --- | --- |
| YouTube channel | publish to YouTube | every video | a sample, then never |
| YouTube channel | change the strategy | every change | never loosens |
| YouTube channel | reply to a comment | never | - |
| Order to cash | send the invoice | every one | a sample |
| Order to cash | send any email | every one | a sample, then never |
| Order to cash | write off a debt | every one | never loosens |
| SRE | any change to a system | every one | a sample, much later |

Two starting defaults:

- **A function with no deliverable stops before it changes anything.** An SRE team reads everything
  and diagnoses freely. It asks before it touches a system.
- **A function that talks to a customer stops before the first message.** Order to cash reviews even
  a chase email at the start.

### How a stop earns the right to loosen

The product keeps one count per stop: how many times the person approved unchanged, and how many
times they asked for a change or refused.

After enough clean approvals in a row, the product offers to loosen the stop and shows the record it
is offering on. "You have approved the last 23 videos without a change. Move to one in five?" The
person says yes or no. The product never loosens a stop by itself.

**Keep the count from the first version.** It costs almost nothing, and without it the stop can
never move. Offering the change, and the screen that does it, come later.

An agent can never approve. Approving needs a signed-in person and the `approvals:decide` claim,
checked at `apps/server/src/auth/capability-table.ts:65`.

**Out of scope for now:** who approves what, named approvers per function, roles, and routing between
people. One person owns the company and approves everything. The mock shows a rules table under
Settings; that screen waits.

---

## 10. What the existing code gives us

The full inventory is in `2026-10-28-the-code-we-have.md`. Two findings change what we build.

### The case work type is built, and no agent can reach it

Eleven tables in `packages/db/src/schema.ts` lines 3953 to 4204, about 3,100 lines of code, 36 HTTP
routes and five screens. One migration made it: `packages/db/migrations/0039_cases_and_pipelines.sql`.

Nobody uses it for one reason. **None of the 65 agent tools in `packages/agent-mcp/src/catalog.ts`
mentions a case or a pipeline.** All 36 routes are for a signed-in person. There is no door an agent
can walk through. We also ship a skill, `working-a-case`, that teaches an agent to claim and move a
case using tools that do not exist.

Worth keeping as it is:

- A case exists before anyone decides which pipeline it belongs to. `pipelineId` is nullable.
- Legal moves between steps are rows, not code. A move with no row is refused and the refusal names
  both steps (`services/pipelines.ts:702`).
- `case_task_links` separates the request from the work done about it.
- Every automation attempt is recorded, including the ones with nothing to run.
- `GET .../cases/{id}/context-pack` returns everything needed to work a case in one read.

To fix: add the agent tools, fix the skill, and either implement
`pipeline_transitions.requiresApproval` or delete it. `transition()` never looks at it today.

### Connecting a tool already works

`apps/server/src/services/aggregator-oauth.ts` does discovery, client registration, PKCE, code
exchange and refresh. Credentials go into a sealed-box vault across seven tables and are never read
back. The built-in browser works: a person signs in on the page and agents reuse the login. Four
launch modes: local, relay, ssh, sandbox.

The connector list is `packages/shared/src/connectors/catalogue.json`, 1,622 entries. **Only 44 can
be connected without going through Composio or Arcade.**

---

## 11. What is not decided

Each one changes a table, so each needs an answer before anybody writes a migration. A
recommendation below is a suggestion.

1. **Can a business function belong to more than one team?** DevRel publishes on Chris Latimer's
   profile, so two functions share one channel and fight over its slots. Recommend one team owns a
   function, and the shared channel is a third thing both point at.
2. **Is timing one table or three?** Recommend one table with a column saying which shape it is.
3. **Where does the video file live?** An 18 MB video has to play in the review screen. Paperclip
   caps attachments at 10 MiB, which is why every finished video there is a file path typed into a
   ticket description. Recommend object storage with a size limit per deliverable type.
4. **Does a business function store a preset name or seven answers?** Recommend seven answers in the
   database, a preset name in the solution, expanded when somebody picks it.
5. **How does a type declare its fields?** A list of name and type pairs is the obvious answer.
   Whether the server validates a work item against it, and what happens when a solution changes its
   field list after a function is already running, is open.
6. **Can one REPORTS line say which facts it depends on?** Order to cash counts three numbers from
   its own rows, and two of them are worthless unless the bank set `paid_on`. A count that silently
   rests on an agent's guess is the failure we are trying to end.

Three more sit in the UX spec, section 7, and block plans rather than tables: how a person starts
with no solution at all, what work a solution starts with, and what a function does when nobody is
named to approve its work.

---

## 12. Decisions taken before P2

Section 11 listed these as open. P2 cannot write a table without them, so each is settled here, with the
reason and with what would change the answer.

**1. A business function belongs to exactly one team.**

DevRel publishes on Chris Latimer's LinkedIn profile, so two functions share one channel and fight over its
slots. That makes the channel a shared thing, not the function. A function has one owner and one place its work
appears. The channel becomes its own row in a later phase, and both functions point at it. Nothing in P2 needs
a shared channel, so P2 does not build one.

*What would change this:* a customer whose two teams genuinely own one function between them. We have not met one.

**2. Timing is one table with a `kind` column.**

`clock_slot`, `rate` and `response_window` hold different fields, so three tables would each be small and
tidy. One table wins because every screen that asks "what does this function promise" has to read all three,
and because the work-in-progress cap applies to all three and would otherwise be duplicated. The unused columns
are null.

**3. A deliverable's bytes live in object storage, with a size limit per deliverable type.**

Paperclip caps every attachment at 10 MiB in one constant, which is why each of its finished videos is a file
path typed into a ticket description. One global number cannot be right for both a 58-second video and a PDF
invoice. The deliverable type declares its own limit. P2 uses the local file store the `artifacts` table
already writes to; swapping in S3 later changes the storage driver and no schema.

**4. A business function stores seven trait answers. A solution stores a preset name.**

The database holds the seven booleans, because that is what a screen reads and because a function can later
differ from the preset it came from. The solution holds the short name, because a person writes solutions by
hand and seven booleans per entry is a transcription error waiting to happen. Instantiation expands the name
into the booleans once.

**5. A type declares its fields as a list of name and kind pairs.**

`{ name: "duration_seconds", kind: "number" }`. The kinds are text, number, date, money, file and boolean. The
server validates a work item's fields against its type on write, so a missing required field is a 400 rather
than a screen that renders nothing.

A solution that changes its field list after a function is already running is **out of scope for P2**. The
running function keeps the fields it was instantiated with. Nothing re-reads the solution.

**6. A function with no named approver.** Moot for now. Governance is out of scope, one person owns the
company, and that person approves everything. The question returns with P5.
