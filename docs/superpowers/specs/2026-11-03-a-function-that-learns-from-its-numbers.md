# A function that learns from its numbers

Date: 2026-11-03. An inventory and a gap analysis. It decides nothing until the person answers section 8.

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

### 5.2 Why not a knowledge bank

The knowledge bank has the right schema language and a SQL view. It is the wrong store for this data:

- It overwrites a document on each write and keeps no history. Rank history is the point.
- It has no time series. Its closest form is one row per document per period.
- It is built for documents read by an LLM. Search Console sends 1,000 rows a day of plain numbers.
- It is separate from memory. The design doc keeps documents out of mental models.

So: take its field dialect and its schema versioning (`kb_schemas.version`, `extracted_version`, `kb_history`). Keep
the rows in the OS database, beside `facts`.

### 5.3 How this fits the five things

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

## 7. Autonomy, and the person's confidence

The goal: the person answers one question, connects one tool, and then reads. The team asks again only when a rule
the person wrote says so, or when something is wrong.

### 7.1 Defaults to change

1. Setup asks only for the site. Search Console stays a connection. The team works from web search until it is
   connected.
2. The first plan starts work at once. The person can read it and change it. Acceptance is no longer a gate.
3. No default publish hold. The hold becomes an option the person can turn on during setup or later.
4. The team asks only on an alarm: a large drop in clicks, a page removed from the index, a rule the person set.

Items 2 and 3 reverse two earlier decisions. They are listed in section 8.

### 7.2 What builds confidence

The person trusts the team when it can see three things: what the team did, what happened, and whether the team
knew what would happen.

- **The weekly report**, written by code from the records and the experiments, with the lead's comment on top. The
  same shape every week. Sent, not waited on.
- **The experiment ledger.** Every action, its prediction, and its result. A win rate per kind of action.
- **Prediction accuracy.** How often the lead's prediction came true. It should rise month by month. This is the
  number that says the team learns.
- **What the team changed and why.** Each plan revision beside the lessons that caused it.

### 7.3 The function page, as an agency report

Top to bottom:

1. The goal measure, its trend, and the week's change.
2. The weekly report.
3. Records: keywords (rank now, 7-day and 28-day change, owning page), then pages (clicks, change).
4. Experiments: running, and settled with their result.
5. What the team learned, and what it changed because of it.
6. The plan.

## 8. Decisions for the person

1. **Record types.** Add declared record types with readings per record, in the knowledge bank field dialect, stored
   in the OS database. Yes or no.
2. **Experiments.** Add the experiment ledger, with code that opens, checks and retains each one. Yes or no.
3. **Plan acceptance.** Stop gating work on plan acceptance. This reverses 2026-11-02 section 2.1 "The person
   accepts, and the work begins."
4. **Publish hold.** Remove "Hold every article for my approval" as a default from SEO and from the other entries
   that have one.
5. **Import.** The server imports Search Console rows each day through the Composio connection, and agents stop
   reading totals in a browser.
6. **Order of work.** Proposed: record types and readings, then the import, then experiments, then the report and the
   screens.

## 9. What this document does not cover

- The cost of daily imports and how long rows are kept.
- Connectors other than Search Console.
- How record types change after install, and who may change them.
- The other eleven entries. Each needs its own record types.
