# P6 — Make the catalog the entry point

Three plans. P6.1 writes the solutions. P6.2 draws the catalog. P6.3 moves the front door and clears
what is left.

Read `docs/superpowers/specs/2026-10-28-the-solution-catalog.md` first, then open
`docs/superpowers/specs/mocks/catalog.html` in a browser.

---

## What the survey found

### 1. The API is already built. P6 is mostly a screen.

P2.2 shipped all three routes, and they are live:

| Route | What it answers |
| --- | --- |
| `GET /api/v1/solutions` | every solution a person can pick, as `SolutionSummary` |
| `GET /api/v1/solutions/{key}` | one solution in full |
| `POST /api/v1/companies/{companyId}/solutions/{key}/instantiate` | picks it, in one transaction |

`apps/web/src/lib/api/solutions.ts` already holds `useSolutions` and `useSolution`, and nothing
renders either. So the catalog screen reads an endpoint that works today.

### 2. "The thirteen approved solutions" is the mock's thirteen cards

The program plan's P6 summary names thirteen and no file listed them. They are the thirteen cards in
`catalog.html`:

| Category | Solution |
| --- | --- |
| marketing | Grow organic traffic |
| marketing | Turn visitors into customers |
| marketing | Book qualified meetings |
| marketing | Run social media |
| marketing | Write and send the newsletter |
| support | Answer support tickets |
| support | Keep documentation up to date |
| finance | Process vendor invoices |
| finance | Send invoices and collect payment |
| people | Screen and schedule job applicants |
| people | Onboard new employees |
| sales | Watch competitors and keep battlecards current |
| research | Look for investment opportunities |

**Exactly one of the thirteen exists.** "Send invoices and collect payment" is `order-to-cash`, from
P4.3. Twelve are unwritten.

**And `run-a-youtube-channel` is not one of the thirteen.** It exists in code, it is the entry the
catalog spec fills in from the live company, and the mock does not show it. The mock's nearest card
is "Run social media", which is a different job.

So the catalog today would render two cards, one of which the mock never drew.

### 3. A solution has no category, and the mock filters by one

The mock's chips filter on `data-fn`: marketing, support, finance, people, sales, research.
`SolutionSummary` carries `key`, `name`, `oneLine`, `behavesLike`, `roleCount` and `routineCount`.
There is no category, so the filter has nothing to read.

### 4. The front door is a redirect with a note on it

`apps/web/src/app/[locale]/c/[slug]/page.tsx` redirects to `/overview`, and its own comment says the
catalog that replaces the Chief of Staff is not built yet. That file is the entry point P6 changes.

`services/onboarding.ts` and the wizard are gone, deleted in P1. P2.3 shipped the create-company
dialog. So the only thing missing between a new company and a running function is the catalog screen.

---

## The decision P6 has to take first

**Do solutions stay TypeScript constants, or become rows?**

P2 decision 3 said: a solution is TypeScript, not a table; authoring and storage are P6. The program
summary says P6 ships "solution authoring". Neither says what authoring means.

| Option | What it costs | What it buys |
| --- | --- | --- |
| Keep typed constants | Writing twelve files. Zod already validates them at import. | Nothing to migrate. A bad solution fails to compile. |
| A `solutions` table, seeded from the constants | A migration, a service, an editor screen, and a validator that runs at write time rather than compile time | A person authors a solution in the product |
| Both: constants ship, a table overrides | Two sources of truth for one thing | Little, until somebody needs it |

**Recommendation: keep typed constants for P6.** The gate asks a person to pick a solution, not to
write one. Nobody has asked to author a solution in the product. A table whose only writer is a seed
script is a table that earns nothing, and `exactOptionalPropertyTypes` plus Zod catch a malformed
solution before it ever runs.

So P6.1 writes twelve TypeScript files, and in-product authoring waits for somebody to need it.
**This is a recommendation and not a settled decision. The Boss decides.** Every task below is
written so the answer changes P6.1 and nothing else.

---

## Decisions this plan does make

**1. A solution declares its category.** `SolutionIdentity` gains `category`, one of the mock's six.
A screen filters on it. It is text in a named set, so a seventh category is one line.

**2. The catalog is addressable.** `/{locale}/c/{slug}/catalog`, and `?category=finance` filters.
A person sends somebody a link to one category. The detail view is `/catalog/{key}`.

**3. A company with no business function opens on the catalog.** A company with one or more opens on
its team. The root route reads the count and sends the person to whichever is true. No wizard, no
stepper, no stored "has onboarded" flag: the data already says which state the company is in.

**4. Picking twice is refused, not duplicated.** `instantiate()` is one transaction and nothing stops
a second pick of the same solution. Two functions from one solution in one company would share a
pipeline key and a slug. P6 refuses the second pick with a sentence naming the function that exists.

**5. The thirteenth card is the YouTube channel, and the mock gains it.** `run-a-youtube-channel` is
the worked example the whole catalog spec rests on, and it is real. Fourteen cards, not thirteen.
Correct the mock rather than hide the solution.

---

## Constraints

- Ports: web 3200, API 4800, database 5440.
- Never run two server test shards at once. They share one Postgres.
- Shard 3 is every server test file outside `src/routes` and `src/services`. Derive it with
  `find src -name '*.test.ts' | grep -v '^src/routes/' | grep -v '^src/services/'`. A hand-written
  directory glob misses `src/plugins`, `src/app.test.ts`, `src/config.test.ts` and `src/log.test.ts`.
- `git add` specific paths. Never `-A`.
- Simplified Technical English in every comment, test name, UI string and report. Read `CLAUDE.md`.
- UI copy goes through next-intl in `apps/web/src/messages/en.json`.

---

## P6.1 — The solutions

### Task 1.1 — A category on a solution

- [ ] `SolutionIdentity.category`, one of `marketing`, `support`, `finance`, `people`, `sales`,
      `research`. `SolutionSummary` carries it.
- [ ] Both existing solutions declare one: `run-a-youtube-channel` is `marketing`, `order-to-cash` is
      `finance`.
- [ ] Test: `solutionSummaries()` returns a category for every entry.

### Task 1.2 — Twelve solutions

- [ ] One file per solution in `packages/shared/src/solutions/`, registered in `index.ts`.
- [ ] Each one declares all thirteen parts. `Solution`'s `superRefine` already refuses a step that
      names no role, a `reads` key that no REPORTS line declares, and more. Let it.
- [ ] **Declare only skills that exist.** 14 skills are in `packages/skills-catalog/skills/`. A slug
      neither the general catalog nor the solution's own root holds stops the pick, and P4.1 made
      that a hard failure rather than a silent skip. A solution needing a trade skill writes it under
      `packages/skills-catalog/solutions/<key>/skills/`, and a general skill names no domain.
- [ ] **Declare only `count` numbers unless a connector or a browser page can really read them.** P3
      enforces this: a `browser` measure must name its origin, and the server checks a live session
      before it grants that source. A solution that declares `connector` for a toolkit with
      `methods: []` ships a tile that reads unverified forever.
- [ ] **Do not declare a `COUNTS` entry that does not exist.** P4.3's `amount-outstanding` is the
      pattern to follow when a number cannot honestly be counted yet: declare the measure, add no
      count, and let the recount refuse with a sentence.
- [ ] Each solution's stops carry the starting settings the storage spec's section 9 reasoning gives:
      a function with no deliverable stops before it changes anything, and a function that messages a
      person outside the company stops before the first message.
- [ ] Test per solution: it parses, and picking it leaves the teams, functions, agents, routines,
      skills, measures, KPIs, stops and work items it declares.

### Task 1.3 — Picking twice

- [ ] `instantiate()` refuses a second pick of a solution this company already has, with a sentence
      naming the business function that exists. Decision 4.
- [ ] Test: the second pick is refused and writes nothing.

---

## P6.2 — The catalog screen

### Task 2.1 — The grid

- [ ] `/{locale}/c/{slug}/catalog`, reading `useSolutions`. Follow `catalog.html`: the heading, the
      category chips, and one card per solution with its name, what it optimises for, and the line
      that says the cadence, the agent count and the deliverable.
- [ ] `?category=` filters, and the chips set it. An unknown category shows every card rather than an
      empty page.
- [ ] A card names the numbers from the solution's REPORTS, because no function exists yet to have a
      reading. Say the names, show no values.

### Task 2.2 — The detail view

- [ ] `/catalog/{key}`, reading `useSolution`. What it will hire, what it will install, what it needs
      connected, and what it will do on day one. These are ROLES, SKILLS, the connector slots and
      STARTING WORK, which the solution already declares.
- [ ] It states what the function will stop at, from STOPS AT, and that the person can loosen a stop
      later once the record supports it. P5 built that, so the screen can promise it honestly.
- [ ] Picking it calls the instantiate route and goes to the new function's setup queue.
- [ ] Test: the detail view of a solution with no deliverable type offers no gallery and no review,
      because P4.2's traits decide that.

### Task 2.3 — What a person reads before picking

- [ ] A card and the detail view must not claim a connector limit the data cannot support. 44 of the
      1,622 entries in `connectors/catalogue.json` carry a non-empty `methods` array. Counted 28
      October 2026. State a limit for those 44 and nothing for the rest.
- [ ] Three parts of the connect screen have no data behind them, recorded in the UX spec section 5.7.
      Do not render a part that has no field.

---

## P6.3 — The entry point, and what is left

### Task 3.1 — The front door

- [ ] `c/[slug]/page.tsx` reads the company's business function count. None sends the person to the
      catalog; one or more sends them to their team. Delete the redirect and its note.
- [ ] Test: a company with no function lands on the catalog; a company with one lands on its team.

### Task 3.2 — The gate, walked

- [ ] A new company signs in, sees the catalog, picks one solution, and reaches a setup queue with
      nobody explaining anything. Walk it in a browser and say what a person actually sees.
- [ ] The P2 gate too, end to end, now that every phase is in: pick, answer the setup work items,
      connect YouTube in the built-in browser, and approve a video that publishes.

### Task 3.3 — The carry-over list

Every item below was found and recorded by an earlier phase. P6 is the last phase, so each one is
either done here or stated plainly as post-program work.

- [ ] **Six of eight stored stops are read by nothing.** An act key exists only where a solution's
      STOPS AT line matches code that runs. `send-the-invoice` names an act nothing performs. Writing
      twelve solutions makes this worse before it makes it better: decide whether P6 only declares
      stops it can fire, or declares them all and says which are inert.
- [ ] **A task comment is the one agent write that reaches outside the company with no stop.**
      `chat-channels.ts publishComment` sends it to Slack, Discord, Telegram, email or GitHub, and a
      task carries no business function, so there is no act key. The storage spec's own default says
      a function that talks to a customer stops before the first message.
- [ ] **The approval screens show neither `effect_state` nor `effect_error`.** A person reads a failed
      publish on the work item and never on the approval. P5.2 left this.
- [ ] **`measureSource` is optional on `KpiReading` and the server always sends it.** P3.3 could not
      make it required because it was fenced out of `apps/web`. One line in two files.
- [ ] **`the-code-we-have.md` is a survey of a past state.** It still says the catalog ships 12
      skills and still names `narrowing-the-objective`, which P4.1 deleted. Either date it as a
      survey or bring it current.
- [ ] **STARTING WORK raises one work item where the spec says one per deal.** Nothing in a solution
      raises a work item per row. P4.3 put the instruction in the Collector's charter instead.
- [ ] **`recount` has no route.** Two `COUNTS` entries exist and nothing outside a test calls either.
- [ ] **Start from blank.** The Boss said on 2026-10-28 to add it later. Confirm it stays out.

---

## The gate

- [ ] A new company signs in and sees the catalog. Nobody explains anything.
- [ ] The chips filter. A link to `?category=finance` opens filtered.
- [ ] Picking one solution reaches a setup queue.
- [ ] Picking the same solution twice is refused with a sentence.
- [ ] Every card on the screen is a solution that instantiates. No card is a drawing.
- [ ] `grep -rn "chief\|onboarding\|workstream" apps/web/src apps/server/src` finds no live code path.

---

## Out of scope, and why

- **In-product solution authoring.** Recommended above and not settled. Nobody has asked to write a
  solution in the product, and the gate does not need it.
- **Start from blank.** Deferred by the Boss on 2026-10-28.
- **Governance.** Out of scope since 2026-10-28, and P5 did not take it either. One signed-in person
  approves everything.
- **The incident and experiment presets.** The program plan keeps them unbuilt until a solution needs
  one. If one of the twelve needs `incident`, that solution is the one that proves the preset, and
  the screens read traits already.
