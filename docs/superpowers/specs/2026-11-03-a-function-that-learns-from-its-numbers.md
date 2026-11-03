# A function that learns from its numbers

Date: 2026-11-03. An inventory and a gap analysis. It decides nothing until the person answers section 9.

The running example is the SEO entry, `automate-seo-strategy`. Every finding comes from the code on `develop`.
The analysis applies to every entry. A YouTube channel has videos and views. Sales has leads and stages. Support has
tickets and reply times.

## 1. How an agency runs SEO

An agency shows the client five things. Each one has a fixed shape and a fixed cadence.

| What the client sees | What it holds | Cadence |
| --- | --- | --- |
| **Target keywords** | Each keyword with its monthly searches, its difficulty, its intent, and the page that should own it. | Built in week 1. Grows every month. |
| **Baseline** | Where each keyword ranks today, if at all. Clicks and impressions for each page. | Once, in week 1. |
| **Strategy** | What to do, in order of expected gain: page-two terms to push, titles to fix, new pages, clusters, pages to refresh. | Monthly. |
| **Weekly report** | Rank change for each keyword. Click change for each page. What the team did. What it does next. | Weekly. |
| **Monthly review** | What worked, what did not, and how the strategy changes because of it. | Monthly. |

The client answers one question: which site. The agency finds the rest. The client approves the strategy once, then
reads reports. The client gets involved again only when something is wrong.

A good agency also keeps a private record of every change and its result. "We rewrote 9 titles on page-two terms.
Seven moved to page one within 4 weeks." That record is why its second year is better than its first. It is what
Hindsight OS must do on its own.

## 2. The loop that makes a function learn

Seven steps. Every business function runs the same seven. Only the data differs.

1. **Observe.** Read the numbers from the source every day. For SEO: queries, pages, positions, clicks, impressions.
2. **Detect.** Turn the numbers into opportunities and alarms. Page-two terms. Pages with a low click rate for their
   position. Pages that lost clicks. Queries that are new or rising. Terms a competitor ranks for and we do not.
3. **Decide.** The lead picks what to do this week from the opportunities, by expected gain.
4. **Act.** The team does the work: a new page, a rewrite, a new title.
5. **Measure.** At a set date after the action, compare the number after with the number before. Compare it with the
   rest of the site over the same days, so a site-wide change is not credited to the action.
6. **Learn.** Record the result as a lesson: what kind of action, on what kind of target, with what effect, over how
   many cases.
7. **Adapt.** The lead changes the plan, the skills or the weights it uses in step 3, and says why, with the lessons as
   evidence.

Steps 1, 2 and 5 are arithmetic. Code does them, the same way every day. Steps 3, 4, 6 and 7 need judgment. Agents do
them.

## 3. What Hindsight OS has today

### 3.1 Data

| Need | Today | File |
| --- | --- | --- |
| Rows of work | `tasks`, with typed values in `tasks.fields`. Six field kinds. No list kind. | `packages/db/src/schema.ts`, `services/deliverable-fields.ts` |
| Things that are not work, such as keywords | None. The nearest is a task per keyword, or a markdown table. | |
| Numbers over time | `facts`: measure, value, `readAt`, optional `taskId`, `dimensions`. Append-only. | `repos/facts.ts` |
| A number per entity | Only per task. `record_reading` takes no dimensions. | `packages/agent-mcp/src/catalog.ts` |
| Units | count, percent, money_cents, seconds. No rank unit, no "lower is better". | `MEASURE_UNITS` |
| Free text the team keeps | `documents` with numbered `document_revisions`. | `services/documents.ts` |
| The plan | The `plan` document. Every write needs a reason. Revisions are kept. | `services/plans.ts` |

### 3.2 Memory

- One Hindsight bank per organization. Memories carry `fn:<slug>`, `task:<identifier>` and `kind:<kind>` tags.
- Code retains feedback, reviews, answers, verdicts, published work, plan changes and readings with a task.
- An agent retains only through `record_lookback`. Agents have no recall or reflect tool.
- Each run gets 1,500 tokens of recall on its task, plus the "What works" mental model.
- The entry's `memory.observations` text steers what the bank consolidates for the function.

### 3.3 Autonomy

After setup and plan acceptance, research, outlines, drafts, reviews, readings, plan revisions, hires and new
routines need no approval. Four things still bring the person in for SEO:

1. The `which-site` question.
2. The Search Console connection.
3. Accepting the first plan. Nothing is hired and no routine runs before it.
4. The default rule "Hold every article for my approval before it goes out", and guardrail 6 on the first write to
   a new tool.

### 3.4 Screens

- The team dashboard and the function page show the latest value of each measure, and one line per measure by day.
- The function page shows the mental models, with a correct action.
- No screen shows a keyword, a rank change, a page's clicks, or the result of an action.

## 4. Gaps

Grouped by the step of the loop they break.

**Observe**
1. The numbers come from an agent reading two totals off Search Console in a browser. Nothing imports the rows per
   query and per page. The Composio connection exists but nothing reads it on a schedule.
2. The routine text tells the agent to post to `/facts`. That route skips the memory retain. `record_reading`
   retains, but it takes no keyword or page.

**Detect**
3. There is no keyword entity, so there is no target list, no baseline and no "page that owns this term".
4. Positions are stored as `count`. Progress adds them up across pages. The KPI tile shows whichever page was read
   last.
5. Nothing computes week-on-week change, page-two terms, click-rate gaps or declines.
6. An agent cannot read the history of one keyword or one page. `read_progress` returns daily totals.

**Decide and act**
7. A done article cannot change its fields. A rewrite has no place to record the new title or the new URL.
8. The plan has no list of opportunities ranked by expected gain. The lead ranks from memory and markdown.

**Measure**
9. Nothing records "this action, on this target, on this date, expecting this". Nothing schedules the check at day
   28. Nothing compares before with after, or with the rest of the site.

**Learn and adapt**
10. Lessons form only as far as the "What works" reflect relates a reading to a task by tag. There is no lesson with
    a count of cases and an effect size.
11. Content-plan changes are not retained and are not shown beside the numbers.

**Autonomy and trust**
12. Plan acceptance and the default publish hold make the person approve before anything happens.
13. Nothing shows the person why to trust the team: what it tried, what happened, and how often its predictions came
    true.

## 5. Operational data: a schema per function

Yes, each function needs declared data beyond tasks. Tasks are the work. Keywords, pages and competitors are the
things the work is about. Putting them in tasks puts 500 keywords on the task board, and a done task cannot change.

### 5.1 The proposal

A solution declares **record types**, the same way it declares deliverable types today. A record type has fields, an
identity, and the readings it carries over time.

- **Record type.** A name, fields and an identity field. For SEO: `keyword` (identity: the term), `page` (identity:
  the URL), `competitor` (identity: the domain).
- **Fields** use the field dialect of the knowledge banks (`knowledge/fields.py` in
  `hindsight-tmp-knowledge-banks`): `type`, `description`, `values` for an enum, `role`. One field language across
  Hindsight. The OS adds `rank` and `lower_is_better` to the units.
- **Records** are rows of a type, owned by a function. A change to a field keeps the old value, so "the page that owned
  this term in October" can be answered.
- **Readings** are the existing `facts`, with a `recordId`. "Position of keyword X on 3 November" is one fact. The
  facts table needs no new shape beyond that column.
- **Links** between records: a keyword's owning page, a page's cluster.
- **Agent tools:** upsert records, read a record with its reading history, query records with filters, record a
  reading for a record.
- **Screens:** a generic table per record type, built from the schema: the identity, the fields, the latest reading,
  its change over 7 and 28 days, and a sparkline. No screen is written per entry.

### 5.2 The schema is part of the plan, and it changes

The record types are not fixed at install. The team changes them as it learns what to track.

- **In the plan.** The plan gets a section, "What we track": each record type, its fields, and the readings it
  carries. From a catalog entry, the lead starts from the entry's types and fits them to the site. From nothing, the
  lead designs them from the person's first request. The person sees them in the plan, in words, beside the measures
  they serve.
- **Revisited after the plan starts.** The lead's first task after the plan is to check the types against the real
  data. Search Console shows what the data holds. The lead adds what is missing and says why.
- **Changed like the plan.** The lead adds a field, a record type or a reading with a reason. Each change is a new
  schema version with the old one kept, the same as `kb_schemas.version` and `kb_history` in the knowledge banks. A
  new field is empty on old records until the team fills it. A removed field keeps its old values. The change shows
  in the plan history and goes to memory as a change, so a later lesson can name it.
- **The person can change it too,** on the plan page, in words: "Track conversions for each page."
- **Rules apply.** A person can add a rule that holds schema changes for approval. No rule holds them by default.

### 5.3 Why not a knowledge bank

The knowledge bank has the right schema language and a SQL view. It is the wrong store for this data:

- It overwrites a document on each write and keeps no history. Rank history is the point.
- It has no time series. Its closest form is one row per document per period.
- It is built for documents read by an LLM. Search Console sends 1,000 rows a day of plain numbers.
- It is separate from memory. The design doc keeps documents out of mental models.

So: take its field dialect and its schema versioning (`kb_schemas.version`, `extracted_version`, `kb_history`). Keep
the rows in the OS database, beside `facts`.

### 5.4 How this fits the five things

The data strategy holds five things: plan, rules, agents, tasks and memory. It keeps the numbers as measures. Record
types extend the numbers. A reading gets a subject. The person still reads five things. The numbers now say which
keyword moved.

## 6. The learning mechanism

### 6.1 Who does what

| Step | Hindsight OS | Hindsight memory | Agents |
| --- | --- | --- | --- |
| Observe | Imports from connectors on a schedule. Stores records and readings. | | Read sources no connector serves. |
| Detect | Computes signals with fixed rules: page-two terms, click-rate gaps, declines, new queries. | | Add judgment: intent, fit with the site, competitor gaps. |
| Decide | Lists opportunities with expected gain. | Recalls what worked on similar targets. | The lead picks the week's work. |
| Act | Tasks, routines, publish. | | The team works. |
| Measure | Keeps the experiment ledger. Schedules the check. Computes before, after and the site trend. | | |
| Learn | Retains each settled experiment as a memory with tags. | Consolidates them into lessons. Keeps "What works" current. | Write the look-back: why it worked or did not. |
| Adapt | Versions the plan, the skills and the weights, with the reason. | Gives the evidence for the change. | The lead revises the plan. |

The rule: **the OS keeps the facts and does the arithmetic. Memory keeps the experience and the reasons.** Memory
never holds the raw time series. It holds what the series meant.

### 6.2 The experiment

The missing unit is the **experiment**. Each action the lead takes on a record opens one:

- the record (keyword or page), the kind of action (new page, rewrite, new title, internal links), and the date;
- the reading before, taken by code at the start;
- the lead's prediction: "position from 14 to under 10 within 28 days";
- the check date.

At the check date, code reads the record again, computes the change, and subtracts the change of the rest of the site
over the same days. It marks the experiment won, lost or unclear. It retains the result to memory with the tags
`fn:`, `kind:experiment`, `action:<kind>` and the record's identity.

The bank then holds lessons with counts: "New titles on page-two terms: 7 of 9 moved to page one, median +5 places."
The "What works" model reads these. The lead reads "What works" before step 3. The weights in step 3 change because
of it, and the plan revision cites the lessons.

### 6.3 What adapts

- **What to work on.** The order of opportunities, from the win rate of each kind of action.
- **How the work is done.** A skill or a charter changes when a lesson repeats. The writer's page shape is an example.
- **What to stop.** Terms with no clicks after a set time. Kinds of action that lose.
- **Where to look.** New queries and competitor terms enter the target list without a person.

## 7. Confidence, in five milestones

The person gains confidence in steps. Each step has its own moment, its own evidence and its own risk. The product
must reach each one as fast as it can, and must never make the person feel the team is more work for them.

| Milestone | The person thinks | Evidence on screen | Target time |
| --- | --- | --- | --- |
| **1. Easy, and working** | "That was easy, and I can see it working." | One question answered. Agents visibly reading the site. First findings appear. | Under 5 minutes from picking the entry. |
| **2. It knows what it is doing** | "This thing seems to know what it is doing." | A plan that names the person's own pages, buyers and terms. A target keyword list with a baseline. | The same hour. |
| **3. It did real work** | "This thing did real work." | The first pages, published, following the plan, at an acceptable quality. | Day 1 to 3. |
| **4. It is smart** | "It does what I would do with more time, or with an agency." | Opportunities ranked by gain. Experiments with predictions. The weekly report. | Week 1 to 2. |
| **5. It works** | "It works." | Traffic and visitors rising. | Week 4 to 12. |

The product measures the time each organization takes to reach each milestone. That number is how we judge every
change to setup.

### 7.1 Milestone 1: easy, and working

The risk here is the feeling "this will make work for me". Today the setup card reads "3 of 5 settled, 2 wait on
you", and "Waiting on you" counts setup items. That is the feeling.

- **One question.** The site. Nothing else blocks.
- **Work starts at once.** Within a minute the team reads the site and posts what it found: how many pages, who the
  site sells to, the terms it seems to rank for. The person sees agents working before setup is done.
- **No setup checklist that counts against the person.** Suggestions are not "Waiting on you". See section 8.
- **Make do.** Every capability has a fallback. Without Search Console, the team builds the baseline from web search
  and the site's own pages. Without a site connector, the team hands over finished pages to paste.

### 7.2 Milestones 2 to 4: real work

- **The plan** is the first finished product. It must be specific to the site, so it reads as earned. It is
  reassurance, not proof.
- **The first published pages** are the largest step. They must follow the plan, and the person must be able to see
  that they do: each page names the term, the plan line it serves, and the evidence for the term.
- **Strategic work** shows on the function page: the keyword table, the opportunities, the experiments and their
  predictions, and the weekly report.

### 7.3 Milestone 5: results

SEO takes weeks to show clicks. The function page shows the leading signs first: impressions, then positions, then
clicks. Each experiment that settles shows its result. The weekly report says what moved and why the team thinks so.

### 7.4 Plan acceptance

Open. Two costs pull against each other. A gate slows milestone 2. A wrong plan without a gate spends money and
tokens on the wrong work.

Proposed: split the work by cost.

- **Before acceptance, the team does what the plan needs anyway.** It reads the site, builds the keyword list and
  the baseline, and drafts the first outlines. This work is cheap, makes nothing public, and is visible at once.
  It is what reaches milestones 1 and 2.
- **Acceptance starts the expensive work.** Hiring the full team, writing and publishing pages, and paid tools.
- **Acceptance is one click,** shown as the milestone-2 moment: "Here is the plan. Start." The person can also change
  the plan in words first.
- **No dollar cap.** Cost estimates are wrong on a subscription harness, and a small cap stops the lead before the
  plan exists. The gates bound the cost: only the lead works, nobody is hired, and no routine fires.

### 7.5 Publish hold

Keep "Hold every article for my approval" on by default. People do not trust the team yet. Make it easy to remove:

- Each approval card has "Stop asking me for this". One click removes the rule, with an undo.
- After 5 approvals in a row with no change, the product offers to stop holding, or to hold 1 in 5. Today the offer
  comes after 20 (`services/rule-holds.ts`).
- Setup shows the hold as a visible switch, on, so the person knows it exists.

### 7.6 The function page, as an agency report

Top to bottom:

1. The goal measure, its trend, and the week's change.
2. The weekly report.
3. Records: keywords (rank now, 7-day and 28-day change, owning page), then pages (clicks, change).
4. Experiments: running, and settled with their result.
5. What the team learned, and what it changed because of it.
6. The plan, with "What we track".

## 8. Required, recommended and suggested

Three levels for anything the team needs from the person: a connection, an answer, an access.

| Level | Blocks work | When it is shown | Counts in "Waiting on you" | SEO example |
| --- | --- | --- | --- | --- |
| **Required** | Yes | At setup. | Yes | The site. |
| **Recommended** | No. The team uses a fallback. | At setup, as optional, with what it unlocks. | No | Search Console. |
| **Suggested** | No | Later, when the team hits a limit it can name. | No | Semrush, Ahrefs, SerpAPI, a CMS connector. |

Rules:

- **An entry declares each connection's level, what it unlocks, and the fallback without it.** Required is rare.
  Today every connection in `startingWork.connections` keeps the function in `setting_up` until it is settled. That
  must change.
- **A suggestion comes from evidence, at the moment it would help.** "I estimated search volume for 40 terms from web
  search. Semrush gives real volumes, and the ranking would be better." It is attached to the work it improves.
- **A suggestion says what it costs to ignore it,** in the team's own numbers where it can: hours of browser reading,
  terms without a volume, a slower check.
- **Suggestions collect in one place,** "Ways to do better", on the function page and the home page. They never
  interrupt. They never count in "Waiting on you".
- **Dismissed means dismissed.** The team does not raise the same suggestion again for 30 days, unless the cost it
  names doubles.
- **Connecting one later improves the work at once.** The team says what changed: "Search Console is connected. The
  baseline now has real positions for 214 queries."

## 9. Decisions for the person

1. **Record types.** Add declared record types with readings per record. Use the knowledge-bank field format. Store
   them in the OS database. They are part of the plan and change with it.
2. **Experiments.** Add the experiment log, with code that opens, checks and retains each one.
3. **Plan acceptance.** Section 7.4: cheap, private work starts before acceptance. Acceptance starts the expensive
   work. No dollar cap: the hire and routine gates bound the cost.
4. **Publish hold.** Keep it on by default. Add "Stop asking me for this". Offer to stop after 5 clean approvals.
5. **Three levels.** Required, recommended and suggested, as in section 8. Only the site is required for SEO.
6. **Import.** The server imports Search Console rows each day through the Composio connection when it is connected.
7. **Milestone timing.** Measure the time to each milestone for every organization.
8. **Order of work.** Proposed: the three levels and the setup changes first, because they move milestone 1. Then
   record types and readings, the import, experiments, and the report and screens.

## 10. What this document does not cover

- The cost of daily imports and how long rows are kept.
- Connectors other than Search Console.
- The other eleven entries. Each needs its own record types, levels and fallbacks.
