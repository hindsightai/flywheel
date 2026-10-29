# P3 — Measure from connectors

Four plans. P3.1 and P3.2 are the tables and the reader. P3.3 reads from outside. P3.4 draws it.

Read `docs/superpowers/specs/2026-10-28-what-the-product-stores.md` section 8 first. It is the source
for every shape here.

---

## What P1 and P2 changed

**There is no metric path at all now.** P1 deleted `goals`, `key_results`, `key_result_progress`,
`measurements`, `assumptions` and `findings`. `report_key_result` went with them. So P3 does not
replace a mechanism. It writes the first one.

The survey in `the-code-we-have.md` section 6 recorded why the old one went: `key_results.current` had
four writers and only one recorded a reading, so the current value and the latest reading could
disagree. A redraft destroyed the history. Nothing checked that a reading marked `platform` came from
a connection.

**P2 declared the numbers and stored none of them.** `packages/shared/src/api/solutions.ts:110`
holds `SolutionReport`: a name, a source of `connector`, `count` or `agent`, what supplies it, and the
time of day it is read. `run-a-youtube-channel.ts:66` declares three of them. `instantiate()` reads
the array and writes nothing, because there is no table. P3 writes the table and makes
`instantiate()` fill it.

---

## One fact the plan has to face

The solution says `source: "connector"`, `from: "YouTube Studio"`. There is no such connector.

`packages/shared/src/connectors/catalogue.json` holds two YouTube entries. Both carry `methods: []`.
The first lists `sources: ["builtin","composio","arcade"]` and names toolkits for Composio and Arcade,
but no file in the repository says which tools any of them expose. So nothing can call an API for
video views today.

What can read the number is the built-in browser, on `studio.youtube.com`, which P2.5 wires for
sign-in.

That is neither of the three sources the spec names. A machine reading a rendered page is more
trustworthy than an agent's recollection and less trustworthy than an API.

**Recommendation: add a fourth source, `browser`.** The fact then records what actually read it, and
the screen can say "read from the YouTube Studio page at 07:04" rather than claiming an API it does
not have. `REPORT_SOURCES` is a one-line enum, so the Boss can reject this and P3 still lands with
three sources and the YouTube numbers marked `agent`.

Nothing in this plan assumes the answer. Task 1.2 stores the source as one of a named set, and Task
3.2 is the only place the choice shows.

---

## Decisions this plan makes

**1. A fact is immutable.** A reading is a row. A correction is a later row, never an edit. The old
model let four writers move one number, which is the fault P1 removed. Nothing in P3 updates a fact
after it is written.

**2. A fact attaches to a business function, and optionally to one work item.** Video views for the
function is a function-level fact. Views of one video is a work-item fact. The same table holds both,
with `case_id` nullable.

**3. A KPI is a row, not code.** It holds a name, the measure it reads, a window, how to combine, and
which function it belongs to. Adding a KPI writes a row. No screen and no service branches on a KPI
name.

**4. A KPI over a window answers with a value and a staleness.** Every tile says when the newest fact
behind it was read. A tile with no fact says it has never been read, and names what would fill it.

**5. A count KPI names the facts it rests on.** Spec question 6. Order to cash counts three numbers
from our own rows, and two are worthless unless the bank set `paid_on`. So a `count` KPI stores the
measure keys it depends on, and the tile marks the whole number unverified when any dependency's
newest fact has source `agent`.

**6. Dimensions are a label map, not columns.** A fact carries `dimensions` jsonb, such as
`{"variant":"B"}`, plus a nullable `sample_size`. An A/B test needs it and nothing else does yet.

---

## Constraints

- Ports: web 3200, API 4800, database 5440.
- Never run two server test shards at once. They share one Postgres. Use `HOS_DATABASE_URL` to take a
  database of your own when another agent is working.
- `git add` specific paths. Never `-A`.
- Generate a migration with `npx drizzle-kit generate --name <name>` from `packages/db`. Match the
  style of `packages/db/migrations/0001_business_functions.sql`.
- Simplified Technical English in every comment, test name and report. Read `CLAUDE.md` first.

---

## P3.1 — The fact store

### Task 1.1 — The measure

- [ ] `measures` table: `id`, `company_id`, `business_function_id`, `key` (slug), `name`, `unit`
      (`count`, `percent`, `money_cents`, `seconds`), `source` (the named set), `from_name`,
      `read_at_clock` nullable, `timezone`, `created_at`, `updated_at`.
- [ ] Unique on `(business_function_id, key)`. A function names each measure once.
- [ ] A measure is what `SolutionReport` becomes. `instantiate()` writes one row per REPORTS line.

### Task 1.2 — The fact

- [ ] `facts` table: `id`, `company_id`, `measure_id`, `business_function_id`, `case_id` nullable,
      `value` numeric, `dimensions` jsonb default `{}`, `sample_size` integer nullable,
      `source` (the named set), `read_at` timestamptz, `recorded_by_kind`, `recorded_by_id`,
      `created_at`.
- [ ] `read_at` is when the number was true. `created_at` is when we wrote it. They differ, and a
      backfill makes the difference matter.
- [ ] Index on `(measure_id, read_at desc)`. Every query is "the newest facts for this measure".
- [ ] No update path. The service exposes write and read, never patch.

### Task 1.3 — Writing a fact

- [ ] `services/facts.ts`: `record(companyId, input, actor)` and `recordWithin(tx, ...)`.
- [ ] `POST /api/v1/companies/{companyId}/facts`. An agent may write one; the capability is the
      measure's own, so pick it from `auth/capability-table.ts` and say which.
- [ ] An agent-written fact gets `source: "agent"` whatever the body says. The server decides the
      source from who wrote it, never the writer. This is the rule the old model had no way to keep.
- [ ] Test: an agent posting `source: "connector"` gets a row with `source: "agent"`.
- [ ] Test: two facts for one measure at different `read_at` both survive, and neither edits the other.

---

## P3.2 — KPIs as declared queries

### Task 2.1 — The KPI row

- [ ] `kpis` table: `id`, `company_id`, `business_function_id`, `key`, `name`, `measure_id`,
      `window_days`, `combine` (`latest`, `sum`, `average`, `ratio`), `ratio_denominator_measure_id`
      nullable, `depends_on` jsonb array of measure keys default `[]`, `target` numeric nullable,
      `position`, `created_at`, `updated_at`.
- [ ] `combine: "ratio"` needs the denominator. Refuse the row without it.
- [ ] Unique on `(business_function_id, key)`.

### Task 2.2 — Reading a KPI

- [ ] `services/kpis.ts` `evaluate(companyId, kpiId)` returns `{ value, readAt, source, verified,
      factCount }`. `readAt` is the newest fact's `read_at`. `verified` is false when any fact behind
      it, or behind any `depends_on` measure, has `source: "agent"`.
- [ ] `GET /api/v1/companies/{companyId}/business-functions/{id}/kpis` returns every KPI with its
      evaluation. One request fills a dashboard card.
- [ ] A KPI with no facts answers `{ value: null, readAt: null, factCount: 0 }` and the screen says it
      has never been read. Never zero. Zero is a number somebody could act on.
- [ ] Test each `combine` against hand-written facts, including the window boundary: a fact one second
      outside the window is excluded.
- [ ] Test: one agent-written fact inside the window makes `verified` false.

### Task 2.3 — The solution writes them

- [ ] `services/solutions.ts` `instantiate()` writes the measures from REPORTS and one KPI per
      measure, in the same transaction it already uses.
- [ ] Test: picking Run a YouTube channel leaves three measures and three KPIs, each with no facts.
- [ ] Update the P2.2 note in `2026-10-28-p2-one-function-end-to-end.md`: REPORTS is no longer
      declared-and-unwritten.

---

## P3.3 — Reading from outside

### Task 3.1 — A routine that reads

- [ ] The YouTube solution already declares a `studio-reading` routine at `0 7,19 * * *`, owned by the
      Publisher. Read `services/routines.ts` and make its run write facts.
- [ ] The routine materialises a task. The task's instruction names the measure keys to read and the
      page to read them from. The agent posts one fact per measure.
- [ ] Test: running the routine leaves a task whose instruction names all three measure keys.

### Task 3.2 — What read it

P3.1 added `browser` to `REPORT_SOURCES` and set the three YouTube reports to it. **Nothing can write
a `browser` fact.** `apps/server/src/routes/facts.ts:50` passes the literal `"agent"`, so every
YouTube fact records `agent` and every tile reads unverified forever. A declared source no code can
produce is the fault this phase exists to end: `report_key_result` took `source: "platform"` and
nothing checked that a `platform` reading came from a connection.

So `browser` has to mean something the server can check, or it has to go.

- [ ] The server grants `browser` only when it can prove the read happened in a browser. When an agent
      posts a fact, look for a live browser session for this company, owned by this agent, whose
      current origin matches the measure's source. The pieces exist: `LIVE` at
      `services/browsers.ts:86`, the `browser_sessions` rows, and `handle.currentOrigin()` at `:1564`.
- [ ] No live session, wrong origin, or no handle means the fact records `agent`. The server never
      takes the caller's word.
- [ ] A measure whose declared source is `browser` and whose newest fact says `agent` is a state the
      screen must show: the number is there and nothing proved where it came from.
- [ ] Test: an agent in a live session on the measure's origin writes a fact recording `browser`.
- [ ] Test: the same agent with no live session writes a fact recording `agent`.
- [ ] Test: a live session on a different origin writes a fact recording `agent`.
- [ ] If this check cannot be built, delete `browser` from `REPORT_SOURCES` and set the three YouTube
      reports back to `agent`. Do not leave a source nothing can write.
- [ ] A count measure needs no reader. `services/facts.ts` gains `recount(companyId, measureId)` which
      writes a fact with `source: "count"` from our own rows. Nothing in P3 calls it for YouTube; it
      exists so an SRE or order-to-cash solution can.
- [ ] Test: `recount` on a measure with no count defined is refused with a sentence, never a zero.

---

## P3.4 — The tiles

### Task 4.1 — The function card

- [ ] The business function page and the team dashboard both show KPI tiles. Follow the UX spec
      section 5.2 and 5.3 and the steady-state mock.
- [ ] Every tile shows the value, the target when there is one, and when it was read. A tile never
      shows a number without a time beside it.
- [ ] A tile with no facts says it has never been read and names what would fill it. The old
      dashboard's `unmeasured` warning is the behaviour to keep and the wording to improve.
- [ ] An unverified tile is marked. The mark says why: a person or an agent supplied the number.
- [ ] `apps/web/src/components/teams/kpi-tiles.tsx` branches on `connector` and `count` only. A
      `browser` measure renders as "Counted from YouTube Studio", which is wrong for a page somebody
      read. Add the third branch. P3.1 found this and left it.
- [ ] The endpoint is `GET /api/v1/companies/{companyId}/business-functions/{id}/kpis`, returning
      `{ items: KpiReading[] }` ordered by position then key. One item carries the KPI, `measureKey`,
      `measureName`, `unit`, `from`, and a `reading` of `{ value, readAt, source, verified,
      factCount }`. A KPI with no facts reads `{ value: null, readAt: null, source: null, verified:
      false, factCount: 0 }`. There is also `GET .../business-functions/{id}/measures`, so a screen
      can name what a function reports before any KPI has a reading.

### Task 4.2 — Never add numbers across platforms

- [ ] A team-level count counts work items. It never sums two platforms' views into one figure. The
      UX spec says this and the mock shows it. Put the rule in a comment where the summing would
      otherwise happen.
- [ ] Test: a team with two functions whose measures share a name renders two tiles, not one sum.

---

## The gate

- [ ] A company picks Run a YouTube channel.
- [ ] Three measures and three KPIs exist, with no facts, and the dashboard says each has never been
      read.
- [ ] The `studio-reading` routine runs and a reading reaches the dashboard.
- [ ] The tile shows the number and the time it was read.
- [ ] Nobody typed the number into a form. No web form writes a fact.

---

## Out of scope, and why

- **A connector API for YouTube.** The catalogue has no per-tool data. Filling it is its own job.
- **Correcting a fact.** A correction is a later row. The screen that shows two readings and explains
  the difference is P6 work.
- **Who may see which number.** Governance is out of scope until P5, and P5 does not take it either.
- **Backfill.** `read_at` is separate from `created_at` so a backfill is possible later. P3 writes no
  backfill path.
