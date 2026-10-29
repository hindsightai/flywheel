# P2: one function, end to end. Implementation plan.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Boss picks one solution, answers two questions, connects YouTube in the built-in browser, and
approves a real video that publishes to the Media Network channel.

**Architecture:** Six plans. P2.1 is the schema and blocks everything. P2.2 to P2.5 are server work that can run
in parallel once P2.1 lands. P2.6 is the web and needs P2.2 and P2.4.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl.

**Specs:** `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md`,
`2026-10-28-what-the-product-stores.md` (**section 12 holds the six schema decisions**),
`2026-10-28-the-solution-catalog.md`, and the three mocks in `specs/mocks/`.

**Program:** `docs/superpowers/plans/2026-10-28-p12-program.md`, phase P2.

**Migrations are squashed.** `packages/db/migrations/0000_baseline.sql` is the only one. Edit `schema.ts` and run
`npx drizzle-kit generate --name <name>` from `packages/db`. The next file is `0001`.

---

## What the survey changed

Three findings moved this plan before it was written. Each is verified in the code.

### 1. A work item is a case, not a task and not a new table

`cases` at `schema.ts:3876` already carries what a work item needs, and `tasks` does not.

| A work item needs | `cases` has it | `tasks` has it |
| --- | --- | --- |
| Its own fields | `fields` jsonb, `:3887` | no jsonb anywhere |
| A declared field list, validated on write | `pipelines.intakeForm`, `:3779` | no |
| Stages the function names | `pipelineStages`, `:3818`, with an owner per stage | a fixed eight-value enum |
| Legal moves only | `pipelineTransitions`, `:3840` | no |
| A type | the pipeline | no `kind` column |
| Separation from the agent's work | `caseTaskLinks`, `:3963`, roles `work` and `output` | it **is** the agent's work |

Decision 5 in the spec says a type declares fields as name and kind pairs, validated on write. `pipelines.intakeForm`
is that mechanism, shipped and already validating.

**So a work item is a `cases` row, and a `tasks` row stays what it is: the unit of agent work about it.** P2 adds
the business function link and the seven traits. P4 then costs almost nothing, because the case work type is the
same table.

### 2. Most of the connect work item is already built

`apps/server/src/services/access-requests.ts:192` `signIn()` is the feature. Its own comment says so: *"'Sign in
once': a browser, open at the account's own sign-in page, for the Boss to sign in on. This is the whole answer to
'connect my YouTube'."* It even handles the YouTube trap, that a Studio login is made at `accounts.google.com`,
by unioning the origins at `:215-221`.

The chain works end to end on the server: `request_access` → `access_requests` row → `POST .../sign-in` → browser
opens at the check URL → person signs in on the canvas → Save login → state sealed into the vault →
`noteSignedIn` closes the ask → the agent calls `browser_start {identityId}`.

**Five gaps, all in the wiring:**

1. `useSignInForAccessRequest` exists at `apps/web/src/lib/api/access-requests.ts:38` and **nothing imports it**.
   The inbox renders a link to the connector marketplace instead (`decision-row.tsx:255-257`), which has no
   YouTube card, so the operator lands on a search page that cannot answer the ask.
2. The inbox emits only `["allow_web"|"connect", "decline"]` (`services/inbox.ts:195`). There is no `sign_in`.
3. `access_requests` has no `identity_id`, so a second visit re-derives the identity by origin overlap.
4. Nothing watches the session, so the handoff depends on the person pressing Save login.
5. Hosted browsers refuse `saveLogin` (`browsers.ts:1556`). Self-hosted only.

**And YouTube cannot be connected any other way.** Both `catalogue.json` entries carry `methods: []`, so a direct
connect throws. The only alternatives are Composio and Arcade. The mock already makes the browser the recommended
path; the data says it is the only path.

### 3. Deliverable storage is two small fixes, not a build

`MAX_DELIVERABLE_BYTES` is already 250 MB (`attachments.ts:45`) and the deliverable content types already include
`video/mp4` (`:46`). `hand_over` from an agent already works today.

What blocks the web and the review screen:

- `routes/attachments.ts:75` hardcodes `MAX_ASSET_BYTES` and never passes `as: "deliverable"`, so an 18 MB mp4 is
  refused with a 400 on the **content type**, not the size.
- `GET /api/v1/assets/{assetId}/content` sets no `Accept-Ranges` and supports no Range requests
  (`routes/attachments.ts:89-97`), so a `<video>` element cannot seek.
- Both upload and content hold the whole file in one Buffer. 18 MB of heap per request.

---

## Decisions this plan makes

1. **A work item is a `cases` row.** See above. `cases` gains `businessFunctionId` and the seven traits;
   `pipelines` gains `businessFunctionId`. No new work item table.
2. **A team is a new table.** Nothing groups agents today except `agents.reportsToAgentId`. An agent gains
   `teamId`.
3. **A solution is TypeScript, not a table.** P2 ships one solution as a typed constant with a Zod schema.
   Authoring and storage are P6. Instantiation reads the constant.
4. **Creating a company comes back**, as a dialog rather than a wizard. P1 deleted the only path and P2's gate
   needs a company. It takes a name and makes the company. No harness step, no agents.
5. **One approver, and it is the signed-in person.** Governance is out of scope. `approvals:decide` already
   requires a user.
6. **Publishing is an effect on the approval.** `approvals` gains `effect` jsonb and `decide()` gains a dispatch,
   modelled on `taskInteractions.resolve`'s `onAccept` hook (`services/interactions.ts:108`), which is the only
   decision-materialises-a-thing callback in the repo.

---

## Constraints

- `git add` specific paths. Never `git add -A`.
- Dev ports: web 3200, API 4800, database 5440.
- **Never run two server test shards at once.** They share one database and the failures are contention, not code.
- Run `apps/server` in three shards: `src/routes`, `src/services`, then the rest.
- Clear `apps/web/.next/types` before any web typecheck. Next's generated route types go stale.

---

## P2.1 — The schema

Blocks every other plan. One agent, serial.

### Task 1.1 — Teams

- [ ] `teams` table: `id`, `companyId`, `name`, `slug`, `leadAgentId` (FK agents, set null), `createdAt`,
      `updatedAt`. Unique on `(companyId, slug)`.
- [ ] `agents.teamId` uuid, FK teams set null, nullable, indexed.
- [ ] Zod `Team`, `TeamCreate`, `TeamPatch` in `packages/shared/src/api/teams.ts`.
- [ ] Service, repo and routes: list, create, get, patch. Capability `agents:hire` for write.

### Task 1.2 — Business functions

- [ ] `business_functions` table: `id`, `companyId`, `teamId` (FK teams cascade, **not null**, one team owns a
      function per decision 1), `name`, `slug`, `solutionKey` (text, which solution it came from), `status`
      (`setting_up | running | paused`), `pipelineId` (FK pipelines, set null, its stages), the seven trait
      booleans, `createdAt`, `updatedAt`.
- [ ] Traits, exactly these names: `reviewableOutput`, `owedToAPerson`, `hasStages`, `waitsOutside`, `hasWindow`,
      `hasArms`, `manyInstances`.
- [ ] `pipelines.businessFunctionId` uuid, FK set null, nullable.
- [ ] `cases.businessFunctionId` uuid, FK set null, nullable, indexed with `companyId`.
- [ ] Zod types and a service with list, get, create and patch.

### Task 1.3 — Deliverable types and work item kinds

- [ ] `deliverable_types` table: `id`, `companyId`, `businessFunctionId` (cascade), `key` (`short_video`),
      `label`, `fields` jsonb (the name and kind pairs from decision 5), `completedBy` (text, `publish`),
      `maxBytes` bigint (**per type, per decision 3**), `isDeliverable` boolean, `createdAt`.
- [ ] Field kinds: `text`, `number`, `date`, `money`, `file`, `boolean`.
- [ ] `cases.deliverableTypeId` uuid, FK set null, nullable. A case whose type is a deliverable type is a
      deliverable; everything else the function makes is a work product.
- [ ] Validate `cases.fields` against the type's field list on write, the way `pipelines.intakeForm` already
      validates. A missing required field is a 400.

### Task 1.4 — Commitments

- [ ] `commitments` table, **one table with a `kind` column** per decision 2: `id`, `companyId`,
      `businessFunctionId` (cascade, unique), `kind` (`clock_slot | rate | response_window`), `times` jsonb,
      `timezone`, `count` integer, `periodMinutes` integer, `withinMinutes` integer, `wipCap` integer,
      `createdAt`, `updatedAt`. Unused columns are null.
- [ ] `commitment_slots` table for the record of a `clock_slot` that passed: `id`, `companyId`,
      `businessFunctionId`, `slotAt`, `status` (`filled | skipped`), `caseId` nullable, `reason` text,
      `createdAt`. A skipped slot is written with its reason and never made up.

### Task 1.5 — The approval effect

- [ ] `approvals.effect` jsonb, nullable. Shape `{ kind: "publish_deliverable", caseId }` for now.
- [ ] `approvals.effectState` text, nullable: `pending | done | failed`. `approvals.effectError` text, nullable.
      Publishing can fail after the row says approved; `tool_action` already solves this by settling with
      `failed` (`tool-action-requests.ts:240`) and a `generic` approval has no analogue.

### Task 1.6 — Generate and verify

- [ ] `cd packages/db && npx drizzle-kit generate --name business_functions`.
- [ ] `pnpm db:reset`, then `packages/db` tests pass.
- [ ] `pnpm -w typecheck` passes.

---

## P2.2 — Solution instantiation

Needs P2.1.

**Recover the proven pattern first.** `git show 72f7462^:apps/server/src/services/org-proposals.ts` hired a whole
team on one transaction: it took `lockCompany` before the loop, minted project keys under it with a per-loop
mutable `taken` set so two hires that suggest the same letters get `WH` and `WHA`, called `hireWithin` per hire,
then opened a project and a first task each. Its test file was 597 lines. Read it before writing anything.

Also read `git show 5366910^:packages/shared/src/domain/teams.ts` for the declarative role shape: `key`, `title`,
`lead`, `charter`, `ownsHint`, `tools`, `firstDeliverable`, and `composeHireCharter()`. `HOW_YOU_WORK`, which it
composed with, still exists at `packages/shared/src/domain/roles.ts:105`.

### Task 2.1 — The solution schema

- [ ] `packages/shared/src/api/solutions.ts`: a Zod `Solution` with the thirteen parts from
      `the-solution-catalog.md` section 1. `identity`, `tracks`, `produces`, `behavesLike` (a preset name per
      decision 4), `steps`, `promises`, `reports`, `stopsAt`, `roles`, `skills`, `routines`, `documents`,
      `startingWork`.
- [ ] `PRESETS` maps a preset name to the seven booleans. `artifact`, `case`, `incident`, `experiment`.

### Task 2.2 — The YouTube solution

- [ ] `packages/shared/src/solutions/run-a-youtube-channel.ts`, the real values from
      `the-solution-catalog.md` section 7. Six roles, their models and effort, eleven skills split as the catalog
      says, eight routines with their cron, four documents, four connector slots, two questions.
- [ ] A test that the constant parses against the schema.

### Task 2.3 — Instantiation

- [ ] `services/solutions.ts` `instantiate(companyId, solutionKey, actor)`, **one transaction**:
      team, business function with its traits expanded from the preset, the pipeline and its stages and
      transitions, the deliverable types, the commitment, N agents through `hireWithin`, the routines through
      `routines.createWithin`, the documents, and one work item per line of STARTING WORK.
- [ ] `POST /api/v1/companies/{companyId}/solutions/{key}/instantiate`. Capability `agents:hire`.
- [ ] Test: picking the solution leaves one team, one function, six agents, eight routines and six work items
      owed to a person, and nothing else.

#### What 2.3 declares and does not write

`instantiate()` reads the whole solution and writes rows for most of it. One part still has no table, so the
solution declares it and nothing stores it:

| Part | Why nothing is written | Phase that writes it |
| --- | --- | --- |
| TOOLS DENIED | A denial needs a row the tool call path reads before it calls. | P5 |

P5.1 wrote STOPS AT. `instantiate()` now writes one `stops` row per STOPS AT line, in the same transaction:
the act key, the act, the setting the solution starts it at, and where it may loosen to. A solution that
declares no stop gets a starting default from spec section 9. The publish act path reads the row before it
acts, and an agent that acts past an `every_one` stop gets a 409 and an approval a person decides.

P3.1 and P3.2 wrote REPORTS. `instantiate()` now writes one `measures` row per REPORTS line and one
`kpis` row per measure, in the same transaction. No facts: a number reaches a tile when something reads
it. The three YouTube numbers carry `source: "browser"`, because both YouTube entries in
`packages/shared/src/connectors/catalogue.json` carry `methods: []` and no connector can read a view
count.

`run-a-youtube-channel.ts:13` declares eight skills for every role and `:16` three more for the three
roles that make or judge a video. Eleven names. Five are in
`packages/skills-catalog/skills/`: `operating-principles`, `review-protocol`,
`delegation-and-handoffs`, `channel-playbook` and `working-a-case`. Six are not:
`memory-protocol`, `accounts-and-vault`, `metrics-and-ledger`, `motion-design`, `script-craft` and
`visual-review`. P4 writes them.

One of the five that resolves is the wrong skill. `channel-playbook` in the catalog teaches Slack,
Discord, Teams and email. The solution means the YouTube packaging skill, which the catalog spec now
calls `youtube-channel-playbook`. Rename the string in `run-a-youtube-channel.ts:13` so the Producer
does not get a chat skill, and so the name is free for P4 to write against.

---

## P2.3 — The setup queue, and a company to put it in

Needs P2.1. Parallel with P2.2 until the last task.

### Task 3.1 — The two verbs

- [ ] `cases.asks` jsonb, nullable: `{ verb: "decide", options: [{key, label, detail}] }` or
      `{ verb: "do", instruction, confirmLabel }`.
- [ ] `POST /api/v1/companies/{companyId}/cases/{id}/answer` taking a chosen option key, or a confirmation.
- [ ] Answering clears `owedToAPerson` on that work item and runs whatever the answer unblocks.

### Task 3.2 — Waiting on a person

- [ ] `GET /api/v1/companies/{companyId}/waiting` returns every case with `owedToAPerson`, grouped by business
      function, with its approval chain.
- [ ] Note: this replaces a computed union. `services/inbox.ts:80` `buildDecisions` computes the same idea from
      seven sources today. P2 does not delete the inbox; the two coexist until P5.

### Task 3.3 — Creating a company

- [ ] A dialog in the web app: a name, a slug derived from it, and the create. No harness step and no agents.
- [ ] Repoint `command-palette.tsx:152` and `sidebar-company.tsx:59`, which currently send "Create company" to
      `/auth`.
- [ ] `createCompany` and `useCreateCompany` already exist at `apps/web/src/lib/api/companies.ts:17` and `:42`.

---

## P2.4 — Deliverable storage

Needs P2.1. Parallel with P2.2 and P2.3. Small, and the review screen depends on it.

### Task 4.1 — Let a video through the web route

- [ ] `routes/attachments.ts:75`: take an `as` parameter and pass it to `attachments.upload`, so a deliverable
      gets `MAX_DELIVERABLE_BYTES` and `DELIVERABLE_CONTENT_TYPES`.
- [ ] Enforce the deliverable type's own `maxBytes` above that, per decision 3.
- [ ] Test: an 18 MB `video/mp4` uploads as a deliverable and is refused as an asset.

### Task 4.2 — Make it playable

- [ ] `GET /api/v1/assets/{assetId}/content`: set `Accept-Ranges: bytes`, parse a `Range` header, answer 206 with
      `Content-Range`. A `<video>` element cannot seek without it.
- [ ] Stream rather than buffering. Both `upload` (`attachments.ts:156`) and `content` (`:180`) hold the whole
      file in one Buffer today.
- [ ] Test: a Range request returns 206 and the right bytes.

---

## P2.5 — The connect work item

Needs P2.1. Parallel. Mostly wiring, per the survey.

### Task 5.1 — Close the five gaps

- [ ] `access_requests.identityId` uuid, FK browser_identities set null, nullable. `signIn()` already returns the
      id at `access-requests.ts:249` and writes it nowhere.
- [ ] `services/inbox.ts:195`: add a `sign_in` action kind.
- [ ] Wire `useSignInForAccessRequest` (`lib/api/access-requests.ts:38`, currently imported by nothing) into
      `decision-row.tsx:255`, replacing the marketplace link. Route to `tasks/{identifier}?tab=browser` the way
      `browser-identities-section.tsx:39` already does.

### Task 5.2 — The connect work item

- [ ] A connector slot in a solution becomes a work item with `verb: "do"`, whose instruction opens the built-in
      browser at the provider's sign-in page.
- [ ] The screen leads with the browser and states that we never see the password. Below it, the alternatives from
      `catalogue.json`, **each saying what it cannot do**.
- [ ] **Known gap:** `catalogue.json` holds no per-tool capability data, so "the Arcade connector cannot read
      comments" has no source. Render only what the data supports and raise the gap rather than inventing it.
- [ ] Saving the login closes the work item.

#### Gaps 4 and 5 stay open on purpose

P2.5 closed gaps 1, 2 and 3. The other two are not wiring, and closing them would make the product
worse or needs a build of its own.

**Gap 4, nothing watches the session.** A watcher would have to guess that a login succeeded from the
page the browser sits on. A wrong guess closes a connect work item for an account that is not
connected, and the function then fails later with no sign of why. The person pressing Save login is
one click and it is certain. Leave it.

**Gap 5, hosted browsers refuse `saveLogin`.** `services/browsers.ts:1555` answers "A hosted
browser's logins are kept by the provider as profiles". That is correct, and the next line calls
`requireLocal()` anyway. Connecting through a hosted provider means reading and writing that
provider's profiles, which is its own build. The product runs on one machine today, so nothing is
blocked.

Both decisions are reversible. Neither blocks the P2 gate.

---

## P2.6 — The web

Needs P2.2 and P2.4.

### Task 6.1 — The rail

- [ ] `components/nav-items.ts` is a flat array with a three-value group enum. The spec needs teams, then business
      functions under each. **The data shape changes, not just the entries.**
- [ ] Follow the rail in the UX spec section 4 and the mock. One font size, one indent, business functions flat
      under a plain label, no nested rails, no collapsible group of their own.

### Task 6.2 — The team dashboard

- [ ] Three team-level counts that count work items, never adding numbers from different platforms.
- [ ] A cause bar when something is wrong.
- [ ] Waiting for you, mixed across functions and deliverable kinds.
- [ ] One card per business function, **each with its own KPIs, deliverable type and approver**. This is the heart
      of the screen.

### Task 6.3 — The business function page

- [ ] Per the UX spec section 5.3. Work products appear as a count behind one link, never beside a deliverable.

### Task 6.4 — Waiting on a person, and review

- [ ] The queue, filtered by person then by function, each item showing its approval chain.
- [ ] The review screen: **the deliverable is the object on the screen**. A video plays. Beside it, what it is,
      who signed it off, what changed, which slot it takes, and the metric it moves. The ticket link is small and
      at the bottom.
- [ ] Approve and ask for a change.
- [ ] **Reuse what is already built.** `useArtifacts` and `useArtifact` (`lib/api/artifacts.ts:14`, `:29`) have
      zero callers and the four server routes are live. The gallery service already groups by task and returns
      both the flat list and the grouping. Re-point it at a business function.

### Task 6.5 — Published work

- [ ] The gallery, deliverables only, with a platform chip per card.
- [ ] Absent from the rail entirely when the function declares no deliverable type.

---

## The gate

- [ ] The Boss creates a company.
- [ ] He picks Run a YouTube channel.
- [ ] A team, a business function, six agents, eight routines and six work items exist.
- [ ] He answers "what should this channel be about".
- [ ] He connects YouTube in the built-in browser and saves the login.
- [ ] An agent produces a video.
- [ ] He watches it in the review screen and approves it.
- [ ] It publishes to the Media Network channel.

---

## Out of scope, and why

- **Measured numbers.** The dashboard tiles say which connection would fill them. P3 fills them.
- **A second work type.** P4.
- **Who approves what.** P5. One person owns the company and approves everything.
- **The catalog screen.** P6. P2 instantiates one solution from a constant.
- **A solution changing its field list under a running function.** Spec section 12, decision 5.

## Three spec claims the code contradicts

All three are fixed in the specs. Done 2026-10-28.

1. `the-solution-catalog.md` said no skill like `channel-playbook` exists. One does, at
   `packages/skills-catalog/skills/channel-playbook/SKILL.md`, and it teaches Slack, Discord, Teams
   and email. The solution's skill is now `youtube-channel-playbook` in the spec. The code still says
   `channel-playbook`; Task 2.3's note above carries that edit.
2. `the-ux-we-are-building.md` stated the Arcade YouTube connector cannot read comments. Both YouTube
   entries in `packages/shared/src/connectors/catalogue.json` carry `methods: []`, so no file says
   which tools a source exposes. Section 5.7 now states the requirement and says the data is missing.
3. `narrowing-the-objective` still ships and teaches an agent to ask the Boss about an objective,
   which no longer exists. `the-code-we-have.md` section 5 now records it under "What P1 left
   behind", with the catalog test that has to change with it. P4 deletes it.
