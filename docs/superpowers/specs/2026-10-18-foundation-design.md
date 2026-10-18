# Hindsight-OS Foundation: Design

**Status:** Approved in brainstorming on 2026-10-18. Sub-project A of the Hindsight-OS decomposition.

## 1. Product context

Hindsight-OS is a control plane for a company of AI agents: an operator defines a company, hires agents into an org chart, plans work as goals, projects, and tasks, and assigns that work to agents or people. Hindsight (the memory engine, https://github.com/vectorize-io/hindsight) is the underlying store for agent memory, task traces, and artifacts. The control plane keeps its own small relational schema for everything that is not knowledge-shaped.

The product is a clean-room build. Paperclip (https://github.com/paperclipai/paperclip) is used as inspiration for the capability set only. No Paperclip code, copy, assets, names, or file layout are carried over. Hindsight-OS uses its own vocabulary: **Company, Agent, Task** (plus Goal, Project, Comment).

Hindsight-OS runs local-first: one operator on one machine, pointed at a Hindsight instance (local source checkout today, Hindsight Cloud later). The north star is that a newcomer can run the whole thing with one command. The foundation scripts every step so that collapse is mechanical later.

## 2. Decomposition and this sub-project's scope

The full product is built as independent sub-projects, each with its own spec, plan, and implementation:

| Id | Sub-project | Depends on |
|---|---|---|
| A | **Foundation** (this spec): product shell, design system, org and work model, Hindsight bank provisioning | none |
| B | Hindsight primitives for traces, memory, and artifacts (likely includes changes inside Hindsight) | A |
| C | Heartbeat runtime: wake queue, admission gates, run dispatch, watchdog, first adapter (Claude Agent SDK) | A, B |
| D | Governance: approvals, budgets, trust policy | A, C |
| E | Memory, trace, and artifact browsers over Hindsight | B |

### Acceptance for the foundation

When the foundation is done, a person can:

1. Run the local stack with the documented commands (Postgres via compose, Hindsight from the sibling checkout, server and web via pnpm).
2. Create a company.
3. Hire agents with a title and charter, set reporting lines, and view the org chart. The company has one Hindsight bank provisioned at creation; each agent has a memory scope (its tags) shown on its page, and the company settings page shows live bank stats from Hindsight.
4. Define goals and projects, create tasks with identifiers like `OPS-12`, set status, priority, assignee (agent or person), parent, and relations.
5. Comment on tasks in a thread and see an activity history.
6. See an inbox of work that needs them.
7. Use the app in light and dark mode.

Nothing runs an agent yet. There are no heartbeats, runs, approvals, or budgets.

### Suggested implementation phases

The foundation is one spec because its pieces are internally dependent, but it is large. The implementation plan should phase it with a checkpoint after each:

1. Monorepo scaffold, tooling, compose, config validation, health endpoint, design tokens and primitives in `packages/ui`.
2. Shared schemas, Drizzle schema and migrations, seed, server routes for companies, agents, org chart.
3. Goals, projects, tasks, relations, comments, activity, inbox, overview routes.
4. Web shell, create-company flow, agents and org chart pages.
5. Tasks, projects, goals, inbox, overview, settings pages.
6. Hindsight provisioning, memory card, health banner, end-to-end flow.

## 3. Architecture

```
┌───────────────────────────────────────────────────────────┐
│ apps/web  (Next.js 16, App Router)                         │
│ Hindsight design system · TanStack Query · typed API client│
└───────────────┬───────────────────────────────────────────┘
                │ HTTP, OpenAPI-described, Zod schemas from packages/shared
┌───────────────▼───────────────────────────────────────────┐
│ apps/server  (Hono on Node 24)                             │
│ routes → services → repositories (Drizzle)                 │
│ hindsight-client wrapper (provision bank, stats, health)   │
└───────┬───────────────────────────────┬───────────────────┘
        │ Postgres, schema hindsight_os │ HTTP /v1/{tenant}/banks/...
┌───────▼───────────┐          ┌────────▼──────────────────┐
│ Postgres 16       │          │ Hindsight API (FastAPI)    │
│ + pgvector        │◀─────────│ sibling checkout, same     │
│ db hindsight_os   │          │ Postgres, db hindsight     │
└───────────────────┘          └───────────────────────────┘
```

Decisions already made:

- **Hard fork in spirit, clean room in practice.** No upstream tracking; Hindsight-OS has its own identifiers everywhere (`hindsight-os`, `HOS_*` env prefix, `@hindsight-os/*` package scope).
- **Monorepo with a separate server.** The web app never touches the database. The server is the only process that owns the `hindsight_os` schema, so the heartbeat runtime (sub-project C) has a home from day one.
- **REST with OpenAPI.** Zod schemas in `packages/shared` are the single source of truth for entities and request/response shapes. The server mounts them with `@hono/zod-openapi` and serves `/openapi.json`. The web client is typed from the same schemas. Agents, the CLI, and runtime callbacks will use the same HTTP API later.
- **Own Postgres schema beside Hindsight.** Control-plane state lives in a database named `hindsight_os` on the same local Postgres that Hindsight uses. Memory, traces, and artifacts go to Hindsight through its API only.
- **Hindsight from source.** During development Hindsight runs from `/Users/christopher/repos/hindsight/hindsight-api-slim` via `uv`, so engine changes made for Hindsight-OS are immediately testable. The path is configuration, not a hard dependency.
- **One Hindsight bank per company; tags isolate and share.** Hindsight recall is per bank and has no cross-bank query, but it has multi-tag retain, `tag_groups` recall filters, per-scope consolidation (`observation_scopes`), and tag-scoped directives. Agents therefore share one company bank and are isolated by scope tags the OS stamps on every write and enforces on every read. There are no per-agent banks. See §7a.

## 4. Repository layout

```
hindsight-os/
  apps/
    web/                  Next.js 16 App Router, Tailwind v4, shadcn, next-intl,
                          TanStack Query v5, lucide-react, sonner
    server/               Hono API, Drizzle, config validation, health, OpenAPI
  packages/
    shared/               Zod schemas, API types, enums, vocabulary constants
    db/                   Drizzle schema + migrations (imported only by apps/server)
    ui/                   Hindsight design system: tokens CSS, primitives, shell parts
    hindsight-client/     Thin typed wrapper over @vectorize-io/hindsight-client
  docker/
    compose.yaml          Postgres 16 + pgvector with databases hindsight and hindsight_os
  docs/
    superpowers/specs/    this and later specs
    superpowers/plans/    implementation plans
  scripts/                dev orchestration (start, migrate, seed, check-hindsight)
  .env.example
  package.json            pnpm workspaces, Node >= 24
  pnpm-workspace.yaml
  tsconfig.base.json      strict
```

Tooling:

- pnpm 9 workspaces, Node 24, TypeScript strict across all packages.
- ESLint flat config lifted from hindsight-cloud-ui (typescript-eslint recommended, react, react-hooks) plus a design-token lint (see §10).
- Vitest for `apps/server`, `packages/shared`, `packages/db`, and `packages/hindsight-client`. Jest 29 + ts-jest + Testing Library for `apps/web` and `packages/ui`, matching hindsight-cloud-ui so component tests look the same across Hindsight products. Playwright for one end-to-end flow.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` run across the workspace.

## 5. Data model

Schema `hindsight_os` in Postgres, managed by Drizzle migrations. UUID v7 primary keys generated by the server. All timestamps are `timestamptz`. Every table except `users` carries `company_id` and every query is scoped by it.

### Actor pattern

Several columns reference "an agent or a person". They use two columns, `<name>_kind` (`agent` | `user`) and `<name>_id`, with a check constraint that both are set or both are null. There is no foreign key across the two tables; the service layer validates existence on write. Columns using this pattern: `goals.owner`, `projects.lead`, `tasks.assignee`, `tasks.created_by`, `task_comments.author`, `task_activity.actor`.

### Tables

**users**
- `id`, `display_name`, `email` (nullable), `avatar_seed`, `created_at`
- Local mode seeds exactly one operator user at first boot. There is no login; every request runs as that user. This keeps authorship real and makes a future authenticated mode a swap of the "current user" resolver, not a schema change.

**companies**
- `id`, `slug` (unique, immutable after creation), `name`, `description`, `mission` (markdown; becomes the bank's reflect mission), `settings` jsonb (currently: bank disposition `skepticism`, `literalism`, `empathy`, each 1–5), `task_key` (2–6 uppercase letters, immutable; see identifier allocation under tasks), `next_task_number` (int, default 1), `hindsight_bank_id` (text, nullable until provisioned), `created_at`, `updated_at`

**company_members**
- `company_id`, `user_id`, `role` (`owner` | `admin` | `member`), `created_at`; primary key (`company_id`, `user_id`)

**agents**
- `id`, `company_id`, `slug` (unique per company, immutable), `name`, `title`, `charter` (markdown: persona and standing instructions, injected into the agent's prompt by the runtime in sub-project C), `status` (`draft` | `active` | `paused` | `retired`), `reports_to_agent_id` (nullable self-reference), `harness` jsonb (nullable; reserved for sub-project C: `{ kind, config }`), `avatar_seed`, `created_at`, `updated_at`
- Rules: `reports_to` must be an agent in the same company; writes that would create a cycle are rejected with 409. Retiring an agent re-parents its direct reports to its own manager (or to no manager) in the same transaction.
- Agents have no Hindsight bank and no stored disposition. Their memory scope is derived (see §7a) and never persisted: `agent:<slug>` plus `team:<manager-slug>` for every ancestor in the org chart.

**goals**
- `id`, `company_id`, `title`, `description` (markdown), `status` (`active` | `achieved` | `abandoned`), `parent_goal_id` (nullable, cycle-checked), `owner_kind`, `owner_id`, `target_date` (date, nullable), `created_at`, `updated_at`

**projects**
- `id`, `company_id`, `key` (2–6 uppercase letters, unique per company, immutable, and must differ from `companies.task_key`; 409 otherwise), `name`, `summary` (markdown), `status` (`planned` | `active` | `completed` | `cancelled`), `goal_id` (nullable), `lead_kind`, `lead_id`, `start_date`, `target_date`, `next_task_number` (int, default 1), `created_at`, `updated_at`

**tasks**
- `id`, `company_id`, `project_id` (nullable), `identifier` (text, unique per company, e.g. `OPS-12`), `title`, `description` (markdown), `status` (`triage` | `backlog` | `todo` | `in_progress` | `in_review` | `done` | `cancelled`), `priority` (0 none, 1 urgent, 2 high, 3 medium, 4 low), `assignee_kind`, `assignee_id`, `parent_task_id` (nullable, same company, cycle-checked), `goal_id` (nullable), `due_date` (nullable), `created_by_kind`, `created_by_id`, `completed_at` (nullable), `created_at`, `updated_at`
- Identifier allocation: `SELECT ... FOR UPDATE` on the project row, read and increment `next_task_number`, in the same transaction as the insert. Tasks without a project use `companies.task_key` and `companies.next_task_number` the same way. `task_key` is derived once at company creation: take the letters of the slug (drop digits and hyphens), uppercase, truncate to 6; if fewer than 2 letters remain, use `HOS`. The create-company form shows the derived key and lets the operator override it. Because project keys must differ from the company key, the two counters can never produce the same identifier.
- A task cannot be its own parent or descendant. Parent and child must share a company. Moving a task to another project keeps its identifier.

**task_relations**
- `id`, `company_id`, `task_id`, `related_task_id`, `kind` (`blocks` | `relates_to` | `duplicates`), `created_at`; unique on (`task_id`, `related_task_id`, `kind`); a task cannot relate to itself. `blocks` is directional (task blocks related). `relates_to` and `duplicates` are stored once, normalized so `task_id < related_task_id`.

**task_comments**
- `id`, `company_id`, `task_id`, `author_kind`, `author_id`, `body` (markdown), `created_at`, `updated_at`, `edited_at` (nullable)

**task_activity**
- `id`, `company_id`, `task_id`, `actor_kind`, `actor_id`, `kind` (`created` | `status_changed` | `assigned` | `priority_changed` | `relation_added` | `relation_removed` | `parent_changed` | `project_changed` | `commented`), `data` jsonb (before/after values or the comment id), `created_at`
- Append-only. Written by the task service in the same transaction as the change. The thread view merges comments and activity by time and suppresses `commented` rows, since the comment itself is rendered; `commented` rows exist so the overview activity feed can show comments without a second query.

**hindsight_links**
- `id`, `company_id`, `entity_kind` (`company` | `agent` | `task` | `comment` | `project` | `goal`), `entity_id`, `bank_id` (text), `hindsight_kind` (`document` | `memory` | `operation` | `attachment` | `mental_model`), `hindsight_id` (text), `created_at`; unique on (`entity_kind`, `entity_id`, `hindsight_kind`, `hindsight_id`)
- Empty in the foundation. It is the seam sub-project B writes into when it retains comments, traces, and artifacts, so that work needs no schema change to start. `bank_id` is redundant with `companies.hindsight_bank_id` today and is kept so links can later point at banks other than the company bank (for example a shared cross-company bank) without a migration.

### Deliberate simplifications

- Task statuses are a fixed set, not per-project workflows.
- One assignee per task.
- No attachments, labels, or custom fields.
- No soft delete; deleting a task cascades comments, activity, relations, and links. Deleting a company cascades everything in it and deletes its Hindsight bank only when the operator confirms that explicitly in the delete dialog.

## 6. API

Base path `/api/v1`. JSON only. The current user is resolved by the server (local operator in this phase). Every company-scoped route is under `/companies/{companyId}`.

| Resource | Routes |
|---|---|
| Health | `GET /api/v1/health` → `{ status, postgres: { ok, latencyMs }, hindsight: { ok, url, latencyMs, error? } }`. Used by the web shell's 30-second poll and by the dev start script. |
| Me | `GET /me` → current user plus memberships |
| Companies | `GET /companies`, `POST /companies`, `GET /companies/{id}`, `GET /companies/by-slug/{slug}` (the web app resolves its `[slug]` route segment with this), `PATCH /companies/{id}`, `DELETE /companies/{id}?deleteBank=true\|false` |
| Agents | `GET .../agents`, `POST .../agents` (hire), `GET .../agents/{id}`, `PATCH .../agents/{id}`, `POST .../agents/{id}/retire`, `GET .../agents/{id}/memory` (the agent's scope tags and its tag-filtered document count from Hindsight, see §7), `GET .../org-chart` (tree) |
| Memory | `GET .../memory` → company bank stats and mental-model count from Hindsight (see §7), plus the bank id and a Hindsight control-plane link when configured |
| Goals | list, create, get, patch, plus `GET .../goals/tree` |
| Projects | list, create, get, patch |
| Tasks | `GET .../tasks` with filters (`status[]`, `assignee`, `projectId`, `goalId`, `parentTaskId`, `q`, cursor pagination), create, get (includes relations, parent, children summary), patch, `GET .../tasks/{id}/thread` (comments and activity merged, ascending), `POST .../tasks/{id}/comments`, `PATCH .../comments/{id}`, `DELETE .../comments/{id}`, `POST .../tasks/{id}/relations`, `DELETE .../relations/{id}` |
| Inbox | `GET .../inbox` → tasks assigned to the current user that are not done or cancelled, plus tasks in `in_review` regardless of assignee, each tagged with a reason |
| Overview | `GET .../overview` → counts (agents by status, tasks by status, awaiting-you) and the 20 most recent activity rows |
| OpenAPI | `GET /openapi.json` |

Error shape, always: `{ error: { code, message, details? } }`. Codes: `validation_failed` (400, `details.fields[]`), `not_found` (404), `conflict` (409, e.g. org-chart cycle, duplicate project key, duplicate slug), `hindsight_unavailable` (502, `details.operation`, `details.bankId`), `internal` (500).

Validation is Zod at the route boundary; the same schemas type the web client.

## 7. Hindsight integration

- Server config: `HOS_HINDSIGHT_URL` (default `http://localhost:8888`), `HOS_HINDSIGHT_API_KEY` (optional for local), `HOS_HINDSIGHT_UI_URL` (optional, enables the "open in Hindsight" link). There is no tenant variable: the Hindsight API and client address every route under `/v1/default/...`, and Cloud tenancy is carried by the API key.
- **Bank fields.** Hindsight's bank `background` is a deprecated alias; the current configuration surface is `GET/PATCH .../banks/{bankId}/config` with `reflect_mission` (text) and `disposition_skepticism`, `disposition_literalism`, `disposition_empathy` (each 1–5). Hindsight-OS maps the company mission to `reflect_mission` and the company's disposition setting to the three trait fields. The `/background` and `/profile` endpoints answer 410 and must not be used.
- `packages/hindsight-client` exposes exactly: `ensureBank({ bankId, reflectMission, disposition })`, `getBankConfig(bankId)` (used by tests to verify a resync), `getBankStats(bankId)`, `countMentalModels(bankId)`, `countDocuments(bankId, tags)`, `deleteBank(bankId)`, `health()`. It maps transport and HTTP failures to a `HindsightError { operation, bankId?, status?, cause }`.
  - `ensureBank` is `createBank(bankId, { reflectMission })` followed by `updateBankConfig(bankId, { dispositionSkepticism, dispositionLiteralism, dispositionEmpathy })`. Hindsight's create-bank route is a PUT with create-or-update semantics, so no existence probe is needed and the pair is idempotent.
  - `countMentalModels` calls `listMentalModels` with `limit: 1` and `detail: "metadata"` and reads `total`.
  - `countDocuments` calls the documents list endpoint with query `tags`, `tags_match: "all_strict"`, and `limit: 1`, and reads `total` from `ListDocumentsResponse`. `HindsightClient.listDocuments` exposes only `limit` and `offset`, so this goes through the generated `sdk.listDocuments`, whose query type carries `tags` and `tags_match` because the server declares them. Hindsight has no tag-scoped stats endpoint; this is the interim per-agent figure (see §7a, Hindsight gaps).
  - The `HindsightClient` class covers bank, config, document, and mental-model calls. Bank stats and health are not methods on that class; they come from the package's exported `sdk` namespace (`sdk.getAgentStats` for `/v1/default/banks/{bankId}/stats`, `sdk.healthEndpointHealthGet` for `/health`). Hindsight's `/health` answers 503 when its database is down; `health()` maps that, and any transport error, to `ok: false` with the reason.
- **Client version.** The published npm package is 1.0.0 while the sibling checkout at `/Users/christopher/repos/hindsight/hindsight-clients/typescript` is 0.9.2. Because the server runs from the sibling source, `packages/hindsight-client` depends on the sibling client with a pnpm `link:` dependency (`link:../../../hindsight/hindsight-clients/typescript`), which symlinks rather than snapshots, so client and server always match the checkout. The dependency resolves to the client's `dist/`, and the checkout contains only `src/index.ts`; the `generated/` layer is produced by `npm run generate` from the static file `hindsight-docs/static/openapi.json` in the sibling repo (not from a running server), so `pnpm dev` runs generate and build in the sibling client when `dist/` is missing and needs only the repo on disk. Engine changes made in sub-project B must regenerate that static OpenAPI file before the client sees them. Switching to the npm package is a one-line change once a published version matches the running server.
- **One bank per company.** Bank id `hos-{companySlug}`, fixed at creation and stored on `companies.hindsight_bank_id`. Company creation provisions it with `reflectMission` = the company mission and `disposition` = the company setting. The request order is: ensure bank, then insert the row in a transaction. If the insert fails after the bank was created, the bank is left in place; the next attempt with the same slug is idempotent. If Hindsight is unreachable, the request fails with `hindsight_unavailable` and the UI explains that the company was not created.
- Editing the company mission or disposition calls `ensureBank` again to resync. Hiring, editing, or retiring an agent makes no Hindsight call; an agent's scope is derived from the org chart (§7a).
- `GET .../memory` (company) makes two Hindsight calls, `getBankStats` and `countMentalModels`, and returns `{ bankId, memories: total_nodes, documents: total_documents, observations: total_observations, mentalModels, lastMemoryWriteAt: last_memory_write_at, lastConsolidatedAt: last_consolidated_at, pendingOperations, failedOperations, hindsightUrl? }`.
- `GET .../agents/{id}/memory` returns `{ bankId, hindsightUrl?, scope: { readTags: string[], writeTargets: string[], defaultWriteTag: string }, documents }` where `documents` is `countDocuments(bankId, [agent:<slug>])`, `readTags` and `writeTargets` follow §7a, and `defaultWriteTag` is `agent:<slug>`. The agent memory card reads only this response. In the foundation the count is zero, since nothing is retained yet; the card exists so the scope is visible and the Hindsight link is exercised.
- The web shell polls `GET /api/v1/health` every 30 seconds and shows a dismissible banner when Hindsight is unreachable.
- Not in scope: retaining comments, tasks, runs, or files into the bank; recall; reflect; directives. Those belong to sub-project B and write through `hindsight_links` using the tag scheme below.

## 7a. Memory model (governs sub-project B; the foundation implements only scope derivation and bank provisioning)

### Scope tags

Every row written to the company bank carries tags the OS stamps. Agents never choose scope tags; they reach Hindsight only through OS-provided tools.

| Tag | Set by | Meaning |
|---|---|---|
| `agent:<slug>` | OS, on every write made during an agent's run | The writing agent. Private scope. |
| `team:<manager-slug>` | OS, derived from the org chart | A team is an agent with direct reports plus its whole subtree. An agent carries one `team:` tag per ancestor, so a writer under the content lead under the CMO writes with `team:content-lead` and `team:cmo`. |
| `company` | OS | Visible to every agent. Operator direction defaults here. |
| `task:<identifier>`, `run:<id>`, `artifact:<id>` | OS | Provenance. Every write during a run carries task and run; `document_id` is the run id. |
| `kind:<direction\|feedback\|outcome\|trace\|learning>` | OS, from the tool used | What the row is. |

An agent's **read scope** is `agent:self ∪ team:self (when the agent has direct reports) ∪ team:<each ancestor> ∪ company`, sent as a Hindsight `tag_groups` filter (OR of `any_strict` leaves) on every recall and reflect. Its **permitted write targets** are the same set; the **default write scope** is `agent:self`, and a tool argument selects one of the other targets when the content is meant to be shared. A manager therefore reads everything its reports share to the team (they write `team:<manager>`, which is the manager's `team:self`), so delegation flows down and reporting flows up without copying.

Consolidation forms observations per `agent:`, per `team:`, and for `company`. `observation_scopes` is a per-retain setting, not bank config, and its `per_tag` mode would also scope by `task:`, `run:`, and `kind:` tags, so the OS passes the explicit list-of-tag-lists form on every retain, for example `[["agent:writer-1"], ["team:content-lead"], ["team:cmo"], ["company"]]`. A team-level observation such as "the ICP dislikes jargon" emerges from several agents' feedback facts without anyone copying memories.

### Lens 1: user direction and feedback

- Direction ("write about X", "our ICP is Y") is retained as world facts with `kind:direction`, scoped to `company` or a team.
- Hard rules ("don't use language like Z") are Hindsight directives tagged to the scope. Hindsight injects matching directives into every reflect in that scope, so a rule cascades to every agent on the team, including agents hired later.
- Feedback on an artifact ("didn't like this because X") is an experience fact with `kind:feedback`, tagged with the artifact, task, and authoring agent, scoped to the team. Consolidation turns repeated feedback into observations.

### Lens 2: KPIs and reinforcing loops

- Metric definitions and measurements are relational and belong to the OS schema, attached to artifacts and tasks. Hindsight is not a metrics store. The tables are designed in sub-project B.
- Each measurement is also retained as an outcome fact with `kind:outcome` ("Article B: high engagement, zero sales, wrong audience"), scoped to the team and tagged to the artifact and task.
- Mental models are the living KPI pages ("What content converts") with a source query and scheduled refresh.
- The loop closes with a scheduled retrospective run: after outcomes land, the team lead reflects over its team scope ("why did B miss?") and records a learning (`kind:learning`, team scope) or proposes a directive. Proposed directives pass through the OS approval gate (sub-project D) before Hindsight stores them. Outcome → observation → retrospective → approved directive → every agent in scope is the cascade.

### Traceability

Everything an agent did on a task is one tag-filtered query (`agent:x` and `task:y`) over documents, facts, and attachments, joined to the OS's `task_activity` and `hindsight_links`. Run transcripts are stored as Hindsight attachments on the run document. Hindsight's own `audit_log` and `llm_requests` tables cover the engine's side.

### Hindsight gaps this model exposes

Candidates for engine work in sub-project B, in priority order:

1. Tag-scoped bank stats (per-agent counts); today stats are bank-wide.
2. A caller-supplied correlation id on retain and recall, surfaced in `audit_log` and `llm_requests`, so a run id links to Hindsight operations without relying on `metadata`.
3. Per-tag webhook filters, so the OS can react when consolidation of one team scope completes.
4. Principal-scoped governance in the OSS core. Hindsight Cloud already has per-principal, per-tag read and write grants that match this model, but it is cloud-only and feature-flagged. Until then the OS enforces scope, which holds as long as agents reach Hindsight only through OS tools.
5. Tag parameters on the Hindsight agent SDK tools, which currently take none.

## 8. UI

### Shell

- **Slim header (44px)**: Hindsight-OS logo mark, company switcher pill, command palette trigger (⌘K; opens a cmdk palette for navigation and task search), theme toggle, account avatar. Hindsight-OS and Hindsight Cloud share this chrome pattern.
- **Collapsible sidebar** (`w-64` expanded, `w-16` icon-only; preference remembered per viewer): Inbox (with count), Overview, then a COMPANY section: Agents, Org chart, Tasks, Projects, Goals, then Settings at the bottom. Active item uses the brand gradient per the design spec.
- **Context pane**: detail pages render a right-hand pane (`w-80`) for properties and related items. Task: status, priority, assignee, project, goal, parent, due date, relations. Agent: title, status, manager, direct reports, memory scope card (read and write tags, tag-filtered document count, link to the bank). Collapses below `lg`.
- **Theme**: light and dark, class-based `.dark` on `<html>`, initialized before paint by an inline script, toggled in the header, remembered in local storage. Default follows the OS preference.

### Routes (`apps/web/src/app/[locale]/`)

| Route | Content |
|---|---|
| `/` | Redirect to the last company, or to `/companies/new` on first run |
| `/companies/new` | Create company form (name, slug auto-derived and editable, description) |
| `/c/[slug]/inbox` | Inbox list with reason chips, grouped by reason |
| `/c/[slug]/overview` | Stat tiles (agents, open tasks, awaiting you), recent activity list |
| `/c/[slug]/agents` | Agent table (name, title, status, manager, open tasks) with Hire agent dialog |
| `/c/[slug]/agents/[agentId]` | Profile header, charter editor, tasks tab, context pane with reports and memory scope card |
| `/c/[slug]/org` | Org chart as a vertical tree; click opens the agent; manager can be changed from the agent page |
| `/c/[slug]/tasks` | List and board views (toggle), filters (status, assignee, project, goal, search), New task dialog |
| `/c/[slug]/tasks/[identifier]` | Title, description editor, thread (comments and activity), comment composer, context pane |
| `/c/[slug]/projects`, `/projects/[projectId]` | Project table; project page lists its tasks and goal |
| `/c/[slug]/goals`, `/goals/[goalId]` | Goal tree; goal page lists projects and tasks |
| `/c/[slug]/settings` | Company name, description, and mission; disposition sliders; Memory card with live bank stats, bank id, Hindsight connection status; delete company |

### Design system (`packages/ui`)

Ported from hindsight-cloud-ui, which is the ratified implementation of the Hindsight Make Kit (`/Users/christopher/repos/hindsight-deployment/hindsight/hindsight-cloud-ui/DESIGN.md`):

- `tokens.css`: the complete `:root` and `.dark` token blocks and `@theme inline` mapping, including `--primary-gradient`, `--hs-*` semantic tokens, chart palette, chip tokens, shadows, tracking. Inter and JetBrains Mono via `next/font/google` in the web layout.
- Primitives: `button` (five variants including `gradient`), `card`, `badge` (three-layer rule), `input`, `textarea`, `label`, `select`, `dialog`, `alert-dialog`, `dropdown-menu`, `popover`, `tooltip`, `tabs`, `table` (border-separate), `skeleton`, `switch`, `slider`, `command`, `sheet`, `checkbox`, `radio-group`, `avatar` (gradient circle with initials), `stat-tile`, `announcement-banner`, `icon-button` (28×28).
- Most primitives are copied from hindsight-cloud-ui. Four are implemented to the Kit values rather than copied, because DESIGN.md records that cloud-ui has not yet aligned them: `badge` (three-layer rule: 10% background, 20% border, full-color text), `icon-button` (always 28×28, `rounded-xl`), `app-header` (true 44px shell with logo, leading, and trailing slots), and `avatar` (cloud-ui renders an inline gradient div). `stat-tile` and `announcement-banner` do not exist in cloud-ui and are built from the Kit spec.
- Shell parts: `app-header`, `app-sidebar`, `context-pane`, `page-header`, `empty-state`.
- Rules enforced by lint (see §10): no raw hex in components, no `font-bold`, no `border-gray-*`, no emoji in UI, no decorative gradients.

### Copy

One name per concept across the UI: Company, Agent, Task, Project, Goal, Comment, Inbox. Buttons name the action ("Hire agent", "Create task", "Retire agent"). Empty states say what to do first. All strings go through next-intl with an `en` catalog; no second locale is shipped in the foundation.

## 9. Setup and developer experience

- Prerequisites: Node 24, pnpm 9, Docker, uv (for Hindsight from source).
- `pnpm install`
- `pnpm dev`:
  1. `docker compose -f docker/compose.yaml up -d` (Postgres 16 with pgvector, creates databases `hindsight` and `hindsight_os` from an init script).
  2. Runs Drizzle migrations against `hindsight_os` and seeds the local operator user if absent.
  3. Checks Hindsight at `HOS_HINDSIGHT_URL`; if unreachable, prints the exact command to start it from the sibling checkout and continues (the app runs with the Hindsight banner showing).
  4. Starts `apps/server` on `HOS_SERVER_PORT` (default 4800) and `apps/web` on 3100.
- `pnpm hindsight:dev` runs Hindsight from `HOS_HINDSIGHT_SOURCE_DIR` (default `../hindsight/hindsight-api-slim`) via `uv run hindsight-api --port 8888` pointed at the compose Postgres.
- `.env.example` lists every `HOS_*` variable with a comment. The server validates config with Zod at boot and exits with a readable list of what is missing or malformed.
- `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:reset` wrap Drizzle.

## 10. Error handling and quality gates

- Server: central error middleware maps `ZodError` → 400, `NotFoundError` → 404, `ConflictError` → 409, `HindsightError` → 502, anything else → 500 with a logged stack and a request id in the response. No stack traces in responses.
- Web: a global error boundary styled with the design system; route-level `loading.tsx` using `Skeleton`; mutations show `sonner` toasts on failure with the server message; Hindsight outages show the banner.
- Lint gates run in CI and pre-commit: ESLint, TypeScript, and a token-lint script over `apps/web` and `packages/ui` that fails on raw hex colors outside `tokens.css` and the chart palette, `font-bold`, `border-gray-*`, Tailwind palette colors in components, and emoji literals in TSX.

## 11. Testing

- **packages/shared**: schema round-trip and refinement tests (slug rules, project key rules, actor pair constraint).
- **apps/server**: Vitest against the compose Postgres, each test file in its own schema created from migrations and dropped after. Coverage: every route's happy path and error codes; org-chart cycle rejection and retire re-parenting; scope-tag derivation for nested teams; identifier allocation under concurrent inserts; task parent cycle rejection; relation normalization; inbox reasons; company creation provisioning with the Hindsight wrapper mocked, including the unreachable path. One contract test hits a live Hindsight when `HOS_HINDSIGHT_URL` is set and is skipped otherwise.
- **packages/ui and apps/web**: Jest + Testing Library for primitives (variants, both themes render tokens), the shell (sidebar collapse, header switcher), and each page's loading, empty, and populated states with the API client mocked.
- **End to end** (Playwright, run against `pnpm dev` with a live Hindsight): create company → settings memory card shows live bank stats → hire two agents with a reporting line → org chart shows the tree → the report's memory scope card lists `agent:` and `team:` tags → create project and task → comment → task thread shows comment and activity.
- CI runs typecheck, lint, token-lint, unit and server tests on every push; the Playwright flow runs on main.

## 12. Out of scope for the foundation

Heartbeats, runs, adapters, approvals, budgets, costs, retaining anything into Hindsight, recall or reflect, directives, metrics and measurements tables, attachments, labels, custom workflows, multi-user auth, cloud tenancy, CLI, single-command installer, mobile layout beyond the sidebar collapsing.

## 13. Decisions log

| Date | Decision | Rationale |
|---|---|---|
| 2026-10-18 | Clean-room rewrite, not a Paperclip fork | No Paperclip history or branding; Hindsight becomes the store for memory, traces, and artifacts |
| 2026-10-18 | Vocabulary Company / Agent / Task | Plain business vocabulary matching how users describe an agent company |
| 2026-10-18 | Next.js web + separate TypeScript server, monorepo | Runtime needs a long-running process; UI stack matches hindsight-cloud-ui so the design system ports directly |
| 2026-10-18 | REST + OpenAPI with shared Zod schemas | Agents, CLI, and callbacks need plain HTTP; matches Hindsight's own client approach |
| 2026-10-18 | Own Postgres schema beside Hindsight | Keeps Hindsight changes focused on memory, trace, and artifact primitives |
| 2026-10-18 | Hindsight from sibling source checkout in dev | Engine changes for Hindsight-OS are expected and must be testable immediately |
| 2026-10-18 | Shell: slim header + collapsible sidebar + inbox + context pane, light and dark | Follows the Hindsight design spec; header shared with Hindsight Cloud |
| 2026-10-18 | One bank per company; agents isolated and shared through OS-stamped scope tags | Hindsight has no cross-bank recall, and tags, `tag_groups`, per-scope consolidation, and tag-scoped directives give isolation, sharing, and cascading feedback inside one bank. Supersedes the earlier bank-per-agent idea. |
| 2026-10-18 | Agent charter lives in the OS prompt, not bank config | Reflect mission and disposition are per bank; with one bank per company they hold the company mission and disposition |
| 2026-10-18 | Use Hindsight bank config (`reflect_mission`, disposition traits), not `background` | `background` is a deprecated alias; the `/background` and `/profile` endpoints answer 410 |
| 2026-10-18 | Hindsight TypeScript client linked from the sibling checkout | Published npm (1.0.0) and running source (0.9.2) differ; client must match the server being run |
| 2026-10-18 | Foundation stops before heartbeats | Every later sub-project needs the org and work model and the shell first |
