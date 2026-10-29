# P6b implementation plan — skills, plugins, routines, pipelines, auth, and every remaining surface

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** this plan is executed task-by-task, in the written order. Steps use `- [ ]` so progress is
> trackable across sessions. Nothing here may be reordered for convenience: the order is a dependency order, and the
> first workstream changes a seam every later one reads.

**Goal:** close every remaining row of `docs/superpowers/research/2026-10-19-paperclip-inventory.md` that P6b owns, so
Hindsight-OS has real users and roles, skills, plugins, routines, cases and pipelines, decisions, and the remaining
operator surfaces — at Paperclip's behaviour, under Hindsight's names, with no copied code, copy, assets or names.

**Architecture:** unchanged. Hono + `@hono/zod-openapi` on the server, Zod 4 contracts in `@hindsight-os/shared` as
the single source of truth, Drizzle on postgres.js in `@hindsight-os/db`, Next.js App Router + next-intl + TanStack
Query in `apps/web`. Every new resource follows the existing shape: schema → migration → repo → service → route →
shared contract → web hook → page → tests at each layer.

**Tech stack additions (deliberately few):**
- `node:crypto` `scrypt` for password hashing. No new auth dependency, no better-auth. Reason in Decisions.
- `node:child_process` + the system `git` for skill sources. No git library.
- No new runtime dependency for plugins: the host loads ESM modules the operator installed.

---

## Sizing, stated honestly before the work starts

P6b is ~95 new tables on top of our 77, ~290 endpoints, and ~35 pages. It is larger than P5a, P5b and P6a combined.
I am going to work it straight through in the order below and I will not stop at a convenient midpoint. But the
quality bar this repository holds — a biting test for every property, every fix verified by breaking it — does not
compress, so the honest statement is: **the order below is chosen so that whatever is finished is whole.** Each
workstream ends on a green gate and a commit. If morning arrives at workstream 11, workstreams 1–10 are shipped
features and not scaffolding, and the roadmap will say exactly where the line fell. I will not report a partial
workstream as done.

---

## Cross-cutting rules (these bind every task below)

1. **The exact-equality catalogues are the drift defence, and they grow with every migration.**
   - `EXPECTED_TABLES` in `packages/db/src/migrate.test.ts` — currently 77 entries; every new table is added here in
     the same commit that adds it.
   - The OpenAPI **paths** list *and* the **component-name** list in `apps/server/src/routes/openapi.test.ts`, both
     sorted. Every new route lands in both.
   - The message-code ↔ `apps/web/messages/en.json` equality tests. The server composes no operator-facing prose: it
     returns a code plus params and the web renders it.
2. **A test that passes with the fix removed is not evidence.** Every behavioural claim in this plan is verified by
   deleting the implementation line, watching the named test fail, and restoring from a byte-identical backup copy —
   **never `git checkout`**, which has already destroyed uncommitted work once in this project.
3. **CHECK constraints are rewritten, not appended.** Four of the five cross-branch defects in P5b were a constraint
   that lost values because two changes each rewrote the whole `CHECK (... IN (...))`. Every migration that touches
   `member_role`, `invite_type`, or any new union **asserts the full value set afterwards** in `migrate.test.ts`.
4. **Migration ordering.** The migrator applies journal entries whose `when` exceeds the newest already applied, not
   journal order. After every batch of generated migrations run `node scripts/restamp-migrations.mjs` and re-run
   `scripts/restamp-migrations.test.mjs`. Migrations in this plan start at **0026**.
5. **Never `pnpm db:reset`.** Never kill a process I did not start. Never commit `.env`. Port 8888 only.
6. **Shared-database hazard.** Suites run under an isolated `HOS_DATABASE_URL` base name; never mutate the tree while
   a suite is running.
7. **Every commit is authored by Chris Latimer `<chris.latimer@vectorize.io>` with no AI attribution of any kind.**
8. **Hindsight stays invisible.** No bank id, scope tag, or the word "Hindsight" in product copy.
9. **Only enhancements that remove a step.** A new required field, a new manual trigger, or a new naming decision is a
   regression and does not ship.

---

## Decisions taken before starting (so they are not re-litigated at 3am)

**D1 — Auth is hand-rolled on our own stack, not better-auth.** Paperclip uses better-auth with its own four tables
and its own migration ownership. Adopting it would put a second migration authority next to Drizzle and fight the
`EXPECTED_TABLES` equality catalogue that is this project's main drift defence. Parity is behavioural: sessions,
sign-in, sign-out, invites, roles. We implement those in our idiom — `scrypt` from `node:crypto` (N=2^15, r=8, p=1,
32-byte salt, timing-safe compare), an opaque 256-bit session token stored as a SHA-256 digest, an httpOnly,
SameSite=Lax, Secure-when-not-localhost cookie. No password is ever logged, returned, or placed on a command line.

**D2 — Local mode survives.** `CurrentUserResolver` in `apps/server/src/auth/current-user.ts` is already the seam
(8 files, 20 call sites). It gains a session-reading implementation. When the instance has not been claimed, the
local operator resolver still answers, so `pnpm dev` keeps working with no login and install-to-first-result stays
one command. The first sign-in claims the instance and from then on the session resolver is authoritative.

**D3 — Agent chat is a task, not a new entity.** Paperclip models a direct chat as an issue carrying
`conversationAgentId`, `conversationUserId`, `conversationState`, gated on an experimental instance setting. We do the
same with three columns on `tasks` and one flag, rather than a parallel message store that would need its own
thread, attachments and read state.

**D4 — Plugins load from a directory the operator controls, and their UI is served under a strict CSP.** A plugin is
an ESM package with a manifest. The host never evaluates a string. Plugin UI is served from `/_plugins/:id/ui/*`
with `default-src 'self'`, no inline script, and a per-plugin path prefix. Plugin database access is namespaced; a
plugin cannot read another plugin's rows or any core table.

**D5 — The decision model is optional and degrades to nothing.** `decision-models` picks an LLM for decision
summarisation. With no model configured every endpoint still answers and the summary field is absent. No surface
requires a model to function.

**D6 — Shipped first-party skills are written fresh under Hindsight names.** Paperclip ships nine. We ship an
equivalent set authored from the behaviour, never from its text.

**D7 — Authority is role-shaped *and* resource-shaped, because Paperclip's is both.** The open question at the end of
`docs/superpowers/research/2026-10-21-who-may-do-what.md` — role or resource — is answered by the specification
rather than by preference: Paperclip carries `member_role` (role-shaped), `principal_permission_grants` (capability
grants that add to a role) and `resource_memberships` (per-project, per-agent, per-document). All three are in this
plan: the first two in W1, the third in W3.

**D8 — P6b ships parity, not the separation-of-duties layer.** Scenarios 3, 8 and 9 of `who-may-do-what.md`
(self-approval refusal, the person-through-agent intersection, per-person non-repudiation) are *beyond* Paperclip:
in Paperclip any human may approve. Two of the three would also add a step, which this project's standing rule
forbids. What W1 does deliver is the thing those scenarios are blocked on — a real acting user on every request and
on every audit row, so the answer to "which person caused this" stops being "the one operator". The layer itself is
written up at the end of W15 as the first item of a successor phase, with the acceptance criteria already in that
document.

---

## Workstream order and why

```
W1  auth and identity            ← every later workstream reads the actor
W2  instance                     ← needs instance admins
W3  inbox, announcements, badges ← needs users and instance settings
W4  labels, attachments, folders, assets
W5  activity hub and timeline
W6  artifacts and board chat
W7  per-agent chat               ← needs W2's experimental flag and W4's attachments
W8  status cards and summary slots
W9  decisions, queues, triage, retention, models, training
W10 routines
W11 cases and pipelines          ← reads W10's automation and W9's decisions
W12 skills                       ← reads W1's roles for policy
W13 plugins                      ← the largest, and depends on W2, W4, W5
W14 company export and import    ← must come last: it serialises everything above
W15 review and close
```

---

# W1 — Auth and identity  ✅ **Done 2026-10-22**

**Tables (11 new, 1 widened, 1 extended).** Migration `0027_real_users.sql` (0026 is the empty snapshot catch-up that repaired the merge metadata).

| Table | Purpose | Key columns |
|---|---|---|
| `user_credentials` | password per user | `user_id` PK, `password_hash`, `password_updated_at` |
| `sessions` | opaque session tokens | `id`, `user_id`, `token_digest` unique, `expires_at`, `created_ip`, `user_agent`, `revoked_at` |
| `verifications` | email / invite verification artefacts | `id`, `identifier`, `value_digest`, `expires_at`, `consumed_at` |
| `invites` | `company_join` and `bootstrap_ceo` | `id`, `company_id` nullable, `type`, `email`, `role`, `token_digest`, `expires_at`, `accepted_at`, `accepted_by_user_id`, `revoked_at`, `created_by_user_id` |
| `join_requests` | human / agent / both | `id`, `company_id`, `kind`, `requested_by_user_id`, `note`, `status`, `decided_at`, `decided_by_user_id` |
| `instance_user_roles` | instance admins | `user_id`, `role` (`instance_admin`), PK both |
| `principal_permission_grants` | per-member capability grants | `id`, `company_id`, `user_id`, `capability`, `granted_by_user_id`, `granted_at` |
| `board_api_keys` | operator-scoped API keys | `id`, `user_id`, `company_id` nullable, `name`, `key_digest`, `last_four`, `last_used_at`, `revoked_at` |
| `cli_auth_challenges` | device login | `id`, `code`, `user_code`, `status`, `user_id` nullable, `expires_at`, `approved_at`, `token_digest` |
| `user_company_preferences` | last company, defaults | `user_id`, `company_id`, `preferences` jsonb |
| `user_sidebar_preferences` | per-company sidebar state | `user_id`, `company_id`, `preferences` jsonb |

**Widened:** `member_role` gains `operator` and `viewer` → `owner | admin | operator | viewer | member`. The
migration **rewrites the whole constraint** and `migrate.test.ts` asserts all five values are accepted and a sixth
is rejected.

**Extended:** `users` gains `slug` (unique per instance, for `/u/:slug`), `email` becomes unique and not-null for
real users, plus `title`, `bio`, `timezone`, `archived_at`, `last_seen_at`. The seeded local operator keeps working:
its row gets a generated slug in the migration.

**Endpoints (34).** New `apps/server/src/routes/auth.ts` and `apps/server/src/routes/access.ts`.

```
POST   /api/v1/auth/sign-in                      POST   /api/v1/auth/sign-out
GET    /api/v1/auth/session                      POST   /api/v1/auth/password
GET    /api/v1/me/profile                        PATCH  /api/v1/me/profile
POST   /api/v1/bootstrap/claim
GET    /api/v1/companies/{companyId}/members     PATCH  /api/v1/companies/{companyId}/members/{userId}
POST   /api/v1/companies/{companyId}/members/{userId}/archive
PATCH  /api/v1/companies/{companyId}/members/{userId}/grants
GET    /api/v1/companies/{companyId}/user-directory
POST   /api/v1/companies/{companyId}/invites     GET    /api/v1/companies/{companyId}/invites
GET    /api/v1/invites/{token}                   POST   /api/v1/invites/{token}/accept
POST   /api/v1/invites/{inviteId}/revoke
GET    /api/v1/companies/{companyId}/join-requests
POST   /api/v1/companies/{companyId}/join-requests/{requestId}/approve
POST   /api/v1/companies/{companyId}/join-requests/{requestId}/reject
GET    /api/v1/board-api-keys                    POST   /api/v1/board-api-keys
DELETE /api/v1/board-api-keys/{keyId}
GET    /api/v1/board-claim/{token}               POST   /api/v1/board-claim/{token}/claim
POST   /api/v1/cli-auth/challenges               GET    /api/v1/cli-auth/challenges/{id}
POST   /api/v1/cli-auth/challenges/{id}/approve  POST   /api/v1/cli-auth/challenges/{id}/cancel
GET    /api/v1/cli-auth/me                       POST   /api/v1/cli-auth/revoke-current
GET    /api/v1/admin/users                       POST   /api/v1/admin/users/{userId}/promote
POST   /api/v1/admin/users/{userId}/demote
GET    /api/v1/admin/users/{userId}/company-access
PUT    /api/v1/admin/users/{userId}/company-access
GET    /api/v1/companies/{companyId}/users/{userSlug}/profile
```

**Authorisation.** One module, `apps/server/src/auth/capabilities.ts`, holding the capability matrix from
`docs/superpowers/research/2026-10-21-who-may-do-what.md`: role → capability set, plus per-user grants that add (never remove).
Every route declares its capability; a single middleware enforces it. The matrix is a frozen object and the test
asserts it exactly, so a silently widened role fails the suite.

**Web pages (9).** `/auth` (sign-in), `/auth/claim` (first-run instance claim), `/c/[slug]/settings/members`,
`/c/[slug]/settings/invites`, `/c/[slug]/settings/access`, `/c/[slug]/inbox/requests`, `/cli-auth`,
`/board-claim/[token]`, `/u/[userSlug]`. Plus `/c/[slug]/settings/profile`.

**The enhancement that removes a step:** accepting an invite signs the user in and lands them on the company's first
actionable task, not on a login screen.

**Tasks**

- [x] W1.1 Schema + migration 0026; restamp; `EXPECTED_TABLES` grows to 88; constraint test asserts all five roles.
- [x] W1.2 `packages/shared/src/api/auth.ts` Zod contracts; message codes added to `en.json` with equality test.
- [x] W1.3 `apps/server/src/auth/passwords.ts` (scrypt) + test: same password verifies, wrong fails, digest never
      equals input, hashing twice yields different stored values.
- [x] W1.4 `apps/server/src/auth/sessions.ts` — mint, read, revoke, expire. Test: a revoked token resolves to nobody;
      an expired one resolves to nobody; the raw token is never stored (assert the column holds a digest).
- [x] W1.5 `sessionResolver` added beside `localOperatorResolver`; the resolver chooses by whether the instance is
      claimed. Test: unclaimed → local operator; claimed + no cookie → 401; claimed + cookie → that user.
- [x] W1.6 `capabilities.ts` + middleware + the frozen-matrix test.
- [x] W1.7 `routes/auth.ts` (sign-in/out/session/password/profile) + route tests.
- [x] W1.8 `routes/access.ts` part 1 — members, directory, grants, archive.
- [x] W1.9 `routes/access.ts` part 2 — invites (create, list, landing, accept, revoke) incl. `bootstrap_ceo`.
- [x] W1.10 `routes/access.ts` part 3 — join requests.
- [x] W1.11 `routes/access.ts` part 4 — board API keys, board claim.
- [x] W1.12 `routes/access.ts` part 5 — CLI device login challenges.
- [x] W1.13 `routes/admin.ts` — instance admins, user list, company access.
- [x] W1.14 Web: sign-in, claim, member/invite/access/profile pages, join-request queue, `/u/[slug]`, CLI auth,
      board claim. Each with a Jest test that bites.
- [x] W1.15 **Toast eligibility, finally true.** `live-toasts.tsx` currently cannot answer "is this mine" because
      there is one operator. Implement the server-side participation rule (creator, human assignee, comment author,
      explicit `[Name](user://ID)` mention) in `apps/server/src/services/task-participation.ts`, surface it on the
      event, and make the toast obey it. Remove the deferral comment and the roadmap note.
- [x] W1.16 Full gate; commit `feat(auth): real users, sessions, roles, invites and keys`.

---

# W2 — Instance  ✅ **Done 2026-10-22**

**Tables (2).** Migration `0028_instance.sql`: `instance_settings` (singleton: `general` jsonb, `experimental` jsonb,
`default_environment_id`, `claimed_at`), `instance_database_backups` (`id`, `path`, `size_bytes`, `status`,
`started_at`, `finished_at`, `error_code`).

**Endpoints (14).** `GET|PATCH /instance/settings`, `.../general`, `.../experimental`;
`GET|POST|DELETE /instance/task-drain`; `GET /instance/lifecycle`; `POST /instance/lifecycle/unarchive-primary`;
`POST /instance/database-backups`; `GET /instance/database-backups`; `GET /instance/stacks`.

**Behaviour that matters:** task drain stops new runs being admitted and says so in the standing signal; lifecycle
reports what is draining and what is still in flight. `experimental.enableAgentChat` is the flag W7 reads.

**Pages (2):** `/instance/settings` (general) and `/instance/settings/experimental`, both instance-admin only.

- [x] W2.1 Schema + migration 0027 + catalogue.
- [x] W2.2 Settings service with a typed `general`/`experimental` shape and a defaults-merge test.
- [x] W2.3 Task drain wired into the admission gate; test: with drain on, a wake is deferred and the reason sentence
      says the instance is draining.
- [x] W2.4 Database backups (pg_dump via the configured URL, written under the instance data dir, never to the repo;
      the URL never appears on a command line — passed by environment).
- [x] W2.5 Cloud stacks listing (read-only).
- [x] W2.6 Pages + tests. Gate. Commit.

---

# W3 — Inbox views, announcements, attention, badges, policies  ✅ **Done 2026-10-22**

**Tables (5).** Migration `0029_inbox_and_announcements.sql`: `task_inbox_archives`, `user_inbox_agent_policies`,
`announcements`, `announcement_publications`, `announcement_dismissals`, `resource_memberships`.

**Endpoints (16).** Inbox views `mine|recent|unread|blocked|all` as a `view` parameter on the existing inbox route
plus archive/unarchive, `GET/POST/DELETE inbox-dismissals`, `GET/PUT users/{id}/inbox-agent-policy` (me and other),
`GET /companies/{id}/attention`, `GET /companies/{id}/sidebar-badges`, announcements current/image/animation/dismiss,
`GET/PUT resource-memberships/me/...` for projects, agents and documents.

**Pages:** the inbox gains the five tabs (the blocked tab already has its pill and age from P6a), announcements render
as a dismissible banner, the sidebar reads real badge counts rather than one.

- [x] W3.1 Schema + migration 0029 (`task_inbox_archives`, `user_inbox_agent_policies`, `announcements`,
      `announcement_dismissals`, `resource_memberships`) + catalogue at 95 tables.
- [x] W3.2 The five views as one filtered list, with `blocked` sorted longest-stopped first.
- [x] W3.3 Archive and un-archive, kept distinct from dismissal; un-dismiss on request.
- [x] W3.4 `sidebar-badges` — all six counts in one request, `inbox` computed the way the inbox page computes it.
- [x] W3.5 The attention feed, the inbox agent policy, announcements, resource memberships.
- [x] W3.6 Inbox tabs in the URL, the announcements banner, the sidebar reading real counts. Gate; commit.

---

# W4 — Labels, attachments, folders, assets  ✅ **Done 2026-10-22**

**Tables (6).** Migration `0030_labels_attachments_folders.sql`: `labels`, `task_labels`, `task_attachments`,
`folders`, `folder_items`, `assets`.

**Endpoints (17).** labels list/create/delete and attach/detach; task attachments list/create/content/delete;
folders list/create/ensure-mine/patch/move-items/move/delete; assets image upload, company logo, content fetch.

**Rules:** uploads are size- and type-limited; content is served with `Content-Disposition: attachment` and a
non-executable content type; an asset id is a UUID and never a user-supplied path. A filename from a client never
reaches the filesystem unsanitised — one test for traversal.

- [x] W4.1 Schema + migration 0030 (`labels`, `task_labels`, `assets`, `task_attachments`, `folders`,
      `folder_items`) + catalogue at 101 tables.
- [x] W4.2 Labels: create, list, delete, and set a task's as a whole set; colours from the design system.
- [x] W4.3 Uploads: a content-type allowlist, a size cap, a random object key, and a download-only response.
- [x] W4.4 Attachments on a task, with one asset per attachment.
- [x] W4.5 Folders: nested, cycle-checked, system folders protected, items moved in and out.
- [x] W4.6 Web: labels under the task title, a Files tab. Gate; commit.

---

# W5 — Activity hub and timeline  ✅ **Done 2026-10-22**

**Tables (2).** `agent_action_audit` and `company_notes` (`id`, `company_id`, `agent_id`, `action`, `claim`, `entity_type`, `entity_id`,
`result`, `details`, `created_at`). Migrations `0031_agent_action_audit.sql` and `0032_company_notes.sql`.

**Endpoints (7).** `GET /companies/{id}/activity`, `POST /companies/{id}/activity`,
`GET /companies/{id}/audit/agent-actions`, `.../agent-actions.csv`, `GET /tasks/{id}/activity`,
`GET /tasks/{id}/runs`, `GET /runs/{runId}/tasks`.

**Pages (5).** `/c/[slug]/activity` becomes a hub with tabs `runs | costs | budgets | timeline` — costs and budgets
already exist as pages and move under the hub without losing their routes; `timeline` is the cross-entity feed.

**CSV rule:** the export is streamed, quotes every field, and prefixes a leading `=`, `+`, `-` or `@` with `'` so a
spreadsheet never executes a cell. One test per injection character.

- [x] W5.1 `agent_action_audit` (migration 0031) and `company_notes` (0032); catalogue at 103 tables.
- [x] W5.2 The auditor as one middleware on the agent surface, writes only, outcome included.
- [x] W5.3 The agent-action listing, the refusals filter, and the CSV with every cell defused.
- [x] W5.4 The cross-entity timeline, paged by timestamp, with the operator's own notes in it.
- [x] W5.5 The hub's tabs — runs, timeline, agent actions — with costs and budgets keeping their own URLs.

---

# W6 — Artifacts  ✅ **Done 2026-10-22** (board chat moved into W7)

**Tables (1), not three.** `artifacts`. Migration `0033_artifacts.sql`.

**The scope changed once the specification was read properly, and this is the change.** Paperclip's board
chat spawns the `claude` CLI with a board skill and persists the conversation to a standing "Board
Operations" issue. That is not a new subsystem — it is *exactly* W7's agent conversation (a task carrying
`conversationAgentId`/`conversationUserId`, gated on an experimental flag) pointed at the company's CEO. So
`board_chat_sessions` and `board_chat_messages` would have been a second message store beside the task
thread, with its own read state, attachments and streaming to keep in step. Board chat ships as part of W7
instead, and W6 is the artifact gallery, which had nothing.

**Endpoints (4).** `GET|POST /companies/{id}/artifacts`, `GET|DELETE /companies/{id}/artifacts/{id}`.

**Pages (1).** `/c/[slug]/artifacts` — a card gallery with kind filters, search and a grouping toggle, in the
sidebar beside the work that produced it.

- [x] W6.1 `artifacts` with three sources and exactly one set, stated by two check constraints.
- [x] W6.2 The gallery: flat and grouped in one response, kind filters, search over title, task and text.
- [x] W6.3 Provenance from the caller, never the body — asserted against the contract's own shape.
- [x] W6.4 The page, with `View run` on every artifact that has one. Gate; commit.

---

# W7 — Per-agent chat and board chat  ✅ **Done 2026-10-22**

**Columns (3) on `tasks`:** `conversation_agent_id`, `conversation_user_id`, `conversation_state`.
Migration `0034_agent_chat.sql`. No new tables — see D3.

**Endpoints (4).** `GET /companies/{id}/chats`, `GET /companies/{id}/chats/{agentRef}`,
`POST /companies/{id}/chats/{agentRef}` (resolves or opens the one chat; GET never creates).

**Gate:** 404 when `experimental.enableAgentChat` is off. Test asserts the flag actually gates it.

**Pages (2).** `/c/[slug]/chats` and `/c/[slug]/chats/[agentRef]`.

- [x] W7.1 Three columns on `tasks` plus a unique index (migration 0034); no new tables, per D3.
- [x] W7.2 Open/find/list, gated on the experimental flag, with a read that never creates.
- [x] W7.3 Board chat as the same thing with the company's CEO — no code of its own, which is the point.
- [x] W7.4 The chats page, and two flaky-looking gate failures tracked to their real causes (below).

---

# W8 — Status cards and summary slots  ✅ **Done 2026-10-22**

**Tables (4).** `status_cards`, `status_card_updates`, `summary_slots`, `summary_slot_revisions`.
Migration `0035_status_cards.sql`.

**Endpoints (16).** The twelve status-card operations (list/create/get/patch/delete, updates, summary revisions,
recompile, refresh, dry-run, put query, put summary) and the four summary-slot operations (get, revisions, generate,
put) scoped by `scopeKind` and `slotKey`.

**Pages (1).** `/c/[slug]/status`.

A card with no model configured still renders its query result; only the written summary is absent (D5).

- [x] W8.1 Four tables (migration 0035): `status_cards`, `status_card_updates`, `summary_slots`,
      `summary_slot_revisions`. Catalogue at 108 tables.
- [x] W8.2 The card: a structured query, a fingerprint, and what joined, changed or left.
- [x] W8.3 Summary slots by scope and key, with every revision kept.
- [x] W8.4 The page, and the rule from D5 made visible: no model means no prose, not a broken card.

---

# W9 — Decisions, queues, triage, retention, models, training ✅ Done 2026-10-22

**Tables (7, not Paperclip's 12).** `decisions`, `decision_queues`, `decision_queue_items`, `decision_triage`,
`decision_training_examples` (migration `0036_decisions.sql`), `decision_retention`, `decision_model_settings`
(migration `0037_decision_retention_and_model.sql`).

Five of Paperclip's twelve are deliberately absent, and each for a reason rather than for time:

- `decision_bundles` — **a bundle is an act, not an object.** Paperclip builds a bundle, then answers it. Ticking
  several cards and pressing one button is the same outcome with one step instead of two, and the server refuses
  the set unless every member offers the chosen answer. An allowed enhancement: it removes a step.
- `decision_archive_proposals` — **computed, like the inbox's decisions.** A stored proposal is a second copy of
  what the decisions table already holds, and it is wrong the moment somebody answers one more question.
- `decision_triage_events` — the per-person row carries the current triage; a log of every snooze is machinery
  for a report nothing in the product asks for.
- `decision_effect_executions`, `decision_invocations` — the bookkeeping of Paperclip's own LLM pipeline, which
  D5 keeps out. `decision_target_tasks` likewise: a decision names one task, and multi-target is pipeline state.

**Endpoints (27 paths, 35 operations).** decisions list/create/stats/get/decide/dismiss/cancel/archive/revive,
bundle-decide, triage, prior-answer; queues list/create/patch/delete, items list/add/remove, reseed; retention
get/patch, proposal, archive; model get/put/availability/test/history; examples list/create/get/patch/delete,
preview, export.jsonl. Plus the agent's own door: `POST` and `GET /api/v1/agents/me/decisions`.

**Pages (2).** `/c/[slug]/decisions` and `/c/[slug]/decisions/queues/[key]`, plus a `decisions` sidebar entry
beside Approvals — the computed decisions and the durable ones, in the two places they belong.

**Decision card parity (the gap A7 names explicitly): closed, on both cards.** The question as the title, the ask
in full, a `Details` fold, a dismiss ×, and two buttons that take the gate's own verbs with the gate named in a
monospace chip. Our gate is the queue a decision arrived into, and its verbs are the decision's own options; with
no options it is a yes or a no, and the record still says which. The same fold and × are now on the inbox row,
where the ask is the raiser's own unabridged text and the × is shown only where there is a task to dismiss.

- [x] W9.1 Five tables and migration 0036; two more and 0037 for retention and the summary harness.
- [x] W9.2 Contracts, including `Decision.queueKeys` — the card's chip and verbs come from the queue.
- [x] W9.3 The service: raise, decide, bundle-decide, dismiss/cancel, archive/revive, per-person triage.
- [x] W9.4 Queues by key, with a two-field seed rule that adds and never removes.
- [x] W9.5 Retention: a policy with defaults before anybody sets one, a proposal, and an apply.
- [x] W9.6 The summary harness (D5): nothing chosen is the default and everything still answers.
- [x] W9.7 What was learned: an example on every answer, the prior answer to the same question, and the export.
- [x] W9.8 Both pages, the card, and A7's gap closed on the inbox row too.
- [x] W9.9 The agent's own door: `POST`/`GET /api/v1/agents/me/decisions`, plus `raise_decision` and
      `get_decisions` in the MCP catalog. Without it `raisedByKind: "agent"` and the "raised by an agent" seed
      rule would have been dead columns — and an agent reaching a choice it cannot make is the case the table
      exists for. The claim is `governance:approvals:request`, the same one as asking for an approval: "ask the
      operator to decide" and "ask the operator to approve" are one permission, and splitting them would be a
      second switch on the trust page that nobody asked for. A reviewed agent's boundary is checked exactly as
      an approval's task is, and an agent reads back only the questions it raised.
- [x] 19 server properties and 18 web properties verified by breaking them; gate; commit.

**One contract change worth naming:** a decision with no options now takes `yes` or `no` and refuses `null`. A
decided decision whose record cannot say what was decided is the one thing this table exists to prevent.

---

# W10 — Routines ✅ Done 2026-10-22

**Tables (6).** `routines`, `routine_revisions`, `routine_triggers`, `routine_runs`, plus `document_annotations`
and `document_annotation_comments`. Migration `0038_routines.sql`.

Two of Paperclip's six are absent and two general ones took their place:

- `routine_documents` — **a routine owns documents like anything else.** `document_owner_kind` gained `routine`,
  which is one enum value against a whole table, and a routine's docs then get revisions, restore and the rest
  for free. The annotation tables are written against *documents* for the same reason: a thread on a routine's
  description is the same object as a thread on a task's brief, and building it for one owner would have been
  the wrong place for it.
- `routine_webhook_test_receipts` — **a test fire is a run.** It writes a `routine_runs` row with
  `trigger: "test"` and materialises nothing, so "did my webhook arrive" is answered by the same list that
  answers "did it run this morning" rather than by a second table nobody thinks to look in.

**Endpoints (16 paths).** routines list/create/get/patch/delete; revisions list and restore; runs (per routine
and per company); triggers create/patch/delete/rotate-secret/test; run now; document annotations list/create/
get/comment/patch/delete; and the public fire endpoint `POST /routine-triggers/public/{publicId}/fire`.

**The schedule engine is the load-bearing part, and it has no dependency.** Five-field cron plus intervals,
evaluated in a named timezone against the platform's own IANA database: "every weekday at 09:00" means nine in
the morning where the company is, and the two mornings a year a zone moves are both answered deliberately — a
skipped local hour fires when the clock resumes rather than not at all, and a repeated one fires once. Eleven
properties, each verified by breaking it. The sweep rides the existing runtime tick as a 30-second phase, claims
each trigger by advancing `next_due_at` before firing, advances from the time that *was* due rather than from
when the sweep ran, and walks past every time a disabled routine missed instead of firing a week of catch-up.

**The public endpoint is the security-sensitive one, and it is unauthenticated by design.** Five properties, one
test each, each verified by removing the line that implements it: the secret is compared with `timingSafeEqual`
over hex digests; the body is capped at 16 KiB before it is read; an unknown address, a wrong secret and a
disabled trigger return byte-identical refusals, so it is no use as an enumeration tool; every fire is counted
per address and a refused flood cannot hold its own window open; and rotating is a single UPDATE, so the previous
secret is dead at once with no grace period. The secret is refused in a query string — a URL is written to every
access log it passes through — and taken only in a header. The path joins `isSelfAuthenticatingPath`, because a
caller presenting its secret as a bearer token would otherwise be read as an agent key and refused at the wrong
door.

**Pages (3).** `/c/[slug]/routines`, `/c/[slug]/routines/[id]/[section]` (overview, triggers, runs, history) and
`/c/[slug]/routines/runs`, plus a `routines` sidebar entry beside Tasks — in a live company this is how most
work starts, so it sits beside the work it produces.

**And the filter that makes the task list readable.** `tasks.routine_run_id` stamps the firing that produced a
task; the list takes `hideRoutineRuns` and `routineRunsOnly`, and the filter bar carries the control. A1 records
`Hide routine runs` as a control Paperclip needs because routine output otherwise fills the list; without the
stamp it is impossible, and without the filter the list is unusable in exactly the company that uses routines
most.

- [x] W10.1 Four routine tables, two annotation tables, two widened enums, and migration 0038.
- [x] W10.2 The schedule engine: cron, intervals, timezones, and the two mornings a year a clock moves.
- [x] W10.3 The service: materialise a task through the task service's own create, skip while one is open,
      and write a run for every firing including the ones that produce nothing.
- [x] W10.4 Triggers, the sweep as a runtime phase, and Run now.
- [x] W10.5 The public door and its five properties.
- [x] W10.6 Document annotations, written against documents rather than against routines.
- [x] W10.7 Three pages, the sidebar entry, and `Hide routine runs` on the task list.
- [x] 23 service and route properties, 11 schedule properties, 7 annotation properties and 11 web properties
      verified by breaking them; gate; commit.

---

# W11 — Cases and pipelines ✅ Done 2026-10-22

**Tables (10, not Paperclip's 16).** `pipelines`, `pipeline_stages`, `pipeline_transitions`,
`pipeline_automation_executions`, `cases`, `case_events`, `case_blockers`, `case_task_links`, `case_labels`,
`case_attachments`. Migration `0039_cases_and_pipelines.sql`, plus `next_case_number` on `pipelines` and on
`companies` so a case has a human address allocated the way a task's is.

Six of Paperclip's sixteen are absent, and the reason is one decision taken twice:

- **`cases` and `pipeline_cases` are one table.** Paperclip has the same object twice — with and without a
  pipeline — each with its own parallel documents, events, blockers and task links. That is eight tables for
  one idea. A nullable `pipeline_id` says the same thing, and means a case can be put into a pipeline later
  without being copied into a different table first.
- **`pipeline_documents`, `pipeline_case_documents` and `case_documents` are `documents`.** Two more
  `document_owner_kind` values, and a pipeline's and a case's documents get revisions, restore and the
  annotation threads W10 built, with nothing to keep in step.

**Endpoints (34 paths).** Pipelines: list, create, get, patch, delete, health, attention, stages add/patch/
remove, transitions put, cases create and batch. Cases: list, create, get, patch, delete, claim, release,
transition, suggest-transition, resolve, reopen, events, notes, blockers list/add/clear, labels put, task link
and unlink, tree, rollup, context-pack, automation list/retry/rerun. Plus the review queue and the
company-wide attention list.

**The invariant, defended.** A case moves only along an edge in `pipeline_transitions`, and the refusal names
the stages: `Triage does not lead to Done`, not `no transition 4f3c… → 91ab…`. The whole graph is replaced in
one write, with every edge checked against that pipeline's own stages before anything is written — a graph
half-applied is a pipeline routing work into a dead end. The web shows the graph as a grid of checkboxes, and
the case page offers only the stages the graph allows, because a button that produced a refusal is a button
that should not have been there.

**Automation is the one thing this product can do honestly.** A stage can create a task, assigned to the
stage's owner, through the task service's own transactional create — the same path a routine's task takes.
Every attempt is recorded, including "this stage runs nothing", and a failure does not undo the move: the case
*has* moved, and pretending otherwise would leave the stage and the timeline disagreeing. Only a failure is
retryable, because a skip did the right thing and a run already made the task.

**Pages (5).** `/c/[slug]/cases`, `/c/[slug]/cases/[id]`, `/c/[slug]/pipelines`,
`/c/[slug]/pipelines/[id]/settings` and `/c/[slug]/review-queue`, plus `cases` and `pipelines` sidebar entries
beside the work they produce.

- [x] W11.1 Ten tables, two widened enums, two case counters, migration 0039.
- [x] W11.2 Contracts, including the stage automation union and the one-level case tree.
- [x] W11.3 Pipelines: stages, the transition graph as one write, health and the attention list.
- [x] W11.4 Cases: intake against the pipeline's form, identifiers from a counter, the claim as one
      conditional UPDATE, and the transition invariant.
- [x] W11.5 The timeline, blockers, labels, task links, children, rollup and the context pack.
- [x] W11.6 Stage automation, its attempt record, and retry/rerun.
- [x] W11.7 Five pages and the review queue.
- [x] 30 service and route properties and 20 web properties verified by breaking them; gate; commit.

**Deliberately not built, and why.** `resolve-suggestion` and `acknowledge-drift` are Paperclip's LLM pipeline
answering its own questions (D5). Document *locks* and per-document memberships are a documents feature rather
than a case one and are recorded in the inventory as the remaining gap there. `open-conversation` on a case is
W7's chat pointed at a different owner; the case page links the tasks doing the work, which is where the
conversation already happens.

---

# W12 — Skills ✅ Done 2026-10-22

**Tables (10).** `skills`, `skill_versions`, `skill_files`, `agent_skills`, `skill_stars`, `skill_comments`,
`skill_sources`, `skill_test_inputs`, `skill_test_runs`, `skill_policies`. Migration `0040_skills.sql`. Paperclip's
`company_skill_test_run_templates` and `company_skill_repository_snapshots` are absent: a template is a saved
input, which is already a table, and a snapshot is the checkout on disk, which the source row records by commit.

**Package.** `packages/skills-catalog`: the frontmatter contract (Zod, and the validator is the spec — every
refusal names its field), a small YAML reader for exactly the frontmatter a skill needs and nothing more, the
catalog builder, and **nine first-party skills written fresh under Hindsight names** (D6): `operating-principles`,
`delegation-and-handoffs`, `review-protocol`, `channel-playbook`, `plans-to-tasks`, `asking-the-operator`, `hiring`,
`suggesting-improvements`, `working-a-case`. A test asserts none of them names the product they were modelled on
or the memory system.

**The join that makes a skill a skill.** `agent_skills` is the "Given to 25 agents" line, and the executor reads
the running agent's enabled skills — requirements first, no repeats — into the prompt under a heading that calls
them instructions, above the task. Verified through the real executor: give an agent a skill, wake it on a task,
and the fake harness's recorded prompt carries `### Skill: review-protocol` with `operating-principles` before it.

**Git-backed sources.** A source holds a remote URL, a branch, a subpath, and a credential **by vault key**. The
remote is refused unless `https://`, `ssh://` or `git@host:path` — `file:`, bare paths and `ext::` are the ways a
form becomes a way to read the disk. `git` is run with an argument array behind `--`, never a string; the credential
is read from the vault at refresh and reaches git through a 0700 askpass helper in a private temp dir removed in
`finally`, so it is on no command line, in no environment git logs, and in no row. A test against the real `git`
proves the arguments and the environment are clean and the helper is gone.

**Endpoints (29 paths).** skills list/create/get/write/patch/delete, rename, fork + precheck, versions files +
reset, install-update, agents put, audit, star/unstar, comments; catalog discover/preview/install/install-catalog;
sources CRUD/refresh/branches; test inputs CRUD; test runs create/get/cancel/delete; policy get/put/delete/evaluate;
and the agent's own skills list.

**Pages (3 + the Discover tab).** `/c/[slug]/skills` (Installed, sorted by most agents), `/c/[slug]/skills/discover`,
`/c/[slug]/skills/sources`, `/c/[slug]/skills/studio/[skillId]`, plus a `skills` sidebar entry beside Agents.
Paperclip's `/teams/catalog` is the Discover tab: one catalog, with the shipped set and every source's offerings
in it, each marked installed or behind.

- [x] W12.1 Ten tables, migration 0040, `folder_kind` gains `skills`.
- [x] W12.2 Frontmatter contract, one test per failing field.
- [x] W12.3 Catalog builder and the nine shipped skills.
- [x] W12.4 Sources: validated remotes, argument arrays, the askpass credential path, and a failed refresh
      recorded as a sentence.
- [x] W12.5 Skills CRUD, versions, rename, reset, fork, install, install-catalog, install-update, audit.
- [x] W12.6 Stars and comments.
- [x] W12.7 Test inputs and test runs — a test run is a real task on the agent through the real executor.
- [x] W12.8 Policy: origins and an allowlist, gating both giving and installing.
- [x] W12.9 The prompt join.
- [x] W12.10 Three pages and the Discover tab.
- [x] 23 service properties, 8 git properties, 14 web properties verified by breaking them; gate; commit.

**Deliberately not built, and why.** Skill *categories* beyond tags: a tag list on the frontmatter is the same
thing with no second taxonomy to keep in step. Test run *templates*: a saved input is one. The `teams-catalog`
surface as a separate page: it is the Discover tab.

# W13 — Plugins ✅ Done 2026-10-22

The largest single workstream, and a product inside the product.

**Tables (11, not 13).** `plugins`, `plugin_config`, `plugin_company_settings`, `plugin_state`, `plugin_migrations`,
`plugin_job_runs`, `plugin_job_schedules`, `plugin_logs`, `plugin_webhook_deliveries`, `plugin_managed_resources`,
`plugin_lifecycle_acknowledgments`. Migration `0041_plugins.sql`. `plugin_entities` and `plugin_database_namespaces`
were not needed: the namespace is derived from the id (`plugin_<slug>_<sha256:8>`, fixed for life) and lives on the
`plugins` row; a plugin's own rows live in its own schema and the host never models them. `plugin_jobs` became
`plugin_job_schedules`, because the job definitions are the manifest's and only the next-due time is state.

**Packages (3 new):**
- `packages/plugin-sdk` — the typed contract a plugin implements: manifest, lifecycle hooks
  (`install`, `enable`, `disable`, `upgrade`, `uninstall`), config schema, jobs, webhooks, tools, UI contributions,
  the bridge, and the namespaced database handle.
- `packages/create-hindsight-plugin` — the scaffolder. One command produces a plugin that builds, installs, enables
  and shows a page.
- `packages/plugin-examples` — two working examples that are also the integration tests.

**Host:** `apps/server/src/plugins/` — loader, registry, lifecycle runner, job scheduler, log sink, webhook router,
bridge (data, action, SSE stream), managed resources, namespaced migrations.

**Isolation rules, each with a biting test:**
1. A plugin's database handle can only reach its own namespace; a query naming a core table is refused.
2. A plugin's UI is served under `/_plugins/{id}/ui/*` with `default-src 'self'` and no inline script; a path outside
   the plugin's directory is refused (traversal test).
3. A failing lifecycle hook disables the plugin and records the error; it never takes the server down.
4. A plugin's config values that are marked secret are stored as vault keys and never returned by any listing.
5. A webhook delivery is recorded with its status and never retried into a loop.

**Endpoints (33 over 30 paths, plus the static door).** `routes/plugins.ts`: 20 instance-admin routes under
`/api/v1/plugins` (gated by `requireInstanceAdmin`), 12 company routes under `/api/v1/companies/{id}/plugins`
(gated by the capability table: enable/disable/config/run are `company:configure`, the bridge is `company:read`), and the
public webhook door `POST /api/v1/plugin-webhooks/{pluginKey}/{endpointKey}` (self-authenticating, 1 MiB cap). The
static door `GET /_plugins/{pluginKey}/ui/*` is `plugins/ui.ts`.

**How it is built.** A plugin is a directory with a `manifest.json` (validated by `@hindsight-os/plugin-sdk`'s
`parseManifest`, refused by field) and a worker module the host forks as its own process, speaking JSON-RPC 2.0
over stdio with the worker's stdout as the wire (`console` is rewired to a `log` notification). The SDK runs under
Node's own type stripping, so a plugin needs no build step and the two examples are plain `.mjs`. Every
worker→host method is gated on a capability the manifest declared, once, in `plugins/worker.ts`. Config marked
`secret` is written to the company's vault under `PLUGIN_<VENDOR>_<NAME>_<FIELD>` and the row keeps only that key.
Plugin tools are a `transport: "plugin"` tool connection whose session is the manifest's tool list and whose calls
are `tool.execute` on the worker, so they go through the same profile and policy as every connector's tools.

**Isolation rules, each verified by breaking the line and watching the test fail** (`scratchpad/break-w13.mjs`,
eight properties; `break-w13-web.mjs`, four): rule 1 in `database.test.ts` and through a worker in
`plugins.test.ts` ("rule 1 through the worker"), rule 2 in `ui.test.ts` and "serves the page", rule 3 twice (a hook
that throws; a worker that `process.exit`s), rule 4 ("a webhook is recorded once…" and the instance-scope refusal),
rule 5 ("a delivery the handler fails is `failed` once and never tried again").

**Deliberately not built.** Local folders for plugins (W4's folders are a company's; a plugin's files stay in its
directory). `tab` and `widget` UI contributions are declared, validated and listed but not yet mounted on entity
pages — only `page` contributions render, in a frame on the API origin. `host.call` offers four methods
(`tasks.list`, `tasks.create`, `agents.list`, `cases.list`); `http:fetch` is declared for the manifest's reader but
the worker process has the network regardless, so it is informational. A plugin's page talks to the host only
through the bridge; there is no postMessage channel to the shell.

- [x] W13.1 SDK package + contract tests (manifest: one test per failing field; worker: a PassThrough host).
- [x] W13.2 schema + migration 0041 + catalogue.
- [x] W13.3 loader, registry, install/upgrade/enable/disable/delete with lifecycle acknowledgments.
- [x] W13.4 config + config test + secret-valued config.
- [x] W13.5 namespaced database + migrations + the isolation test.
- [x] W13.6 jobs, job runs, Run now, and the scheduler as a runtime phase (`plugin-jobs`, 30 s).
- [x] W13.7 logs (capped per plugin by the sweep) + health + dashboard.
- [x] W13.8 webhooks + deliveries, no retry column by design.
- [x] W13.9 bridge: data, action, SSE stream.
- [x] W13.10 tools + execute through the existing tool-access policy.
- [x] W13.11 managed resources (local folders: not built, see above).
- [x] W13.12 UI contributions + static serving + CSP + traversal test.
- [x] W13.13 scaffolder + two examples, installed and enabled in an integration test (14 tests).
- [x] W13.14 the four pages (20 web tests); gate; commit.

---

# W14 — Company export and import ✅ Done 2026-10-22

**Tables (2).** `company_exports`, `company_import_jobs`. Migration `0042_portability.sql` (0039 in the plan; three
workstreams landed between).

**Endpoints (8).** `POST /companies/{id}/exports/preview`, `POST /companies/{id}/exports`,
`GET /companies/{id}/exports/{exportId}`, `GET /companies/{id}/export/fidelity`,
`POST /companies/{id}/imports/preview`, `POST /companies/{id}/imports/apply`,
`GET /companies/import-jobs/{jobId}`, `GET /exports/{exportId}/content`.

**Why it is last:** the bundle must serialise every entity the previous thirteen workstreams added. The **fidelity
report** is the honest part of this feature — it names what the bundle cannot carry (secret values, session tokens,
API keys, plugin runtime state, cloned skill-source working trees) rather than silently dropping them.

**The rule that must hold, with a biting test:** no exported bundle contains a secret value, a password hash, a
session token digest, or an API key digest. One test per class, asserting absence by scanning the serialised bundle.

**Pages (2).** `/c/[slug]/settings/export`, `/c/[slug]/settings/import`.

**How it is built.** `packages/shared/src/api/portability.ts` is the bundle (`hindsight-company-bundle/1`), a
zod schema with everything under slugs and keys rather than ids: company, labels, agents (harness config with
every credential-looking key removed and listed under `envInputs` by name), skills with files, goals, projects,
tasks with comments and labels, routines with triggers (a public trigger travels as its kind; the new company
mints its own address and secret), pipelines with stages and the transition graph, documents. The export reads
through the services that own each entity (`services/portability.ts`), stores the bundle whole with its fidelity
report in `company_exports`, and serves it as a file. The import is preview-first: the plan names every collision
(`rename` numbers a slug, letters a project key, `skip` leaves it out), every agent not coming, every secret the
target lacks; the apply creates in dependency order through the same services, with the importing person as the
actor, records the job, and on failure marks it `failed` with what landed. Imported agents arrive paused and
routines off unless `pauseAutomations: false`.

**The table map.** `services/portability-map.ts` classifies every table as exported, derived, runtime, secret or
instance, and `portability-map.test.ts` asserts its keys equal `EXPECTED_TABLES` (now exported from
`@hindsight-os/db`), so a table added later fails until somebody decides whether it travels.

**Endpoints (10, not 8).** `GET …/export/fidelity`, `POST …/exports/preview`, `POST …/exports`, `GET …/exports`,
`GET …/exports/{exportId}`, `GET …/exports/{exportId}/content`, `POST …/imports/preview`, `POST …/imports/apply`,
`GET …/import-jobs`, `GET …/import-jobs/{jobId}` — all under the company, so the capability gate covers them
(writes are `company:configure`); the plan's two unscoped paths were not built.

**Verified by breaking** (`scratchpad/break-w14.mjs`, eight properties): credential keys stripped from harness
config, the fidelity warnings, collision renaming, pause-on-arrival, the transition graph, parent relinking, the
failed-job record, and the map's exactness. The four secret-absence tests (value, password hash, session token
and digest, agent API key and digest) scan the serialised bundle for what the instance actually holds.

**Deliberately not built.** Chunked uploads (a bundle is one JSON document; the page reads the file client-side),
a GitHub source, `replace` as a collision strategy, and attachments in the bundle (text only; counted as staying).

- [x] W14.1 the bundle schema, versioned, with an exact-equality test over the entity list.
- [x] W14.2 export + fidelity; W14.3 import preview + apply (13 server tests); W14.4 two pages (5 web tests); gate; commit.

---

# W15 — Review and close ✅ Done 2026-10-22

- [x] W15.1 Every row of the inventory re-walked from the code (`openapi.test.ts` lists 425 paths, `apps/web/src/app`
      has 60 pages). 13 rows still read `missing`, each named: P4b (workspaces, images, shim, containment, quadlets),
      the deferred channels (voice, iMessage, browser-use, first-party MCP servers), two P7 surfaces (`/learnings`,
      the task monitor sentence) and evals. 17 read `partial` and say exactly what is partial.
- [x] W15.2 The flows are the suites: every workstream's route tests drive the product the way the flows read
      (install → claim → hire → work → review), and the full server suite (1444 tests, three shards), the web suite
      (618) and the package suites passed on the closing tree.
- [x] W15.3 Roadmap updated: P6b shipped, each line struck with its workstream, what was left out named.
- [x] W15.4 The gate ran as its parts on the closing tree against the isolated `hos_w9` database: `pnpm typecheck`,
      `pnpm lint`, `pnpm lint:tokens`, every package's vitest, the web jest suite, `pnpm test:scripts`, `pnpm build`,
      and the server vitest in three shards — not `pnpm check` as one command, because the server suite run whole is
      killed for memory on this machine (recorded at W11). Nothing was skipped.
- [x] W15.5 Dev database migrated once from `develop`: 26 → 43 migrations, 154 tables; its 2 companies, 5 agents,
      4 tasks and 9 runs are all still there.
- [x] W15.6 Merged to `develop`.

---

## Totals this plan commits to

| | Count |
|---|---|
| New tables | planned 95 (77 → 172); landed 77 (77 → 154) — fewer because several planned tables became columns, derived rows or a manifest's business (see each workstream's notes) |
| Migrations | planned 0026 – 0039; landed 0026 – 0042 |
| New endpoints | planned ~290; the closing OpenAPI document lists 425 paths in all |
| New web pages | planned ~35; the closing app has 60 pages in all |
| New workspace packages | 4 landed (`skills-catalog`, `plugin-sdk`, `create-hindsight-plugin`, `plugin-examples`); the catalog data lives inside `skills-catalog` |

## What I will report in the morning

**Chris's call, 2026-10-21: do not stop at a workstream boundary — keep going into the next one.** So the rule is:

- Every *completed* workstream is merged to `develop`, green, and whole.
- The one in flight at morning stays on its own branch, `p6b/w<N>-<name>`, never on `develop`, so the tree Chris
  opens is always buildable and the dev database is never left half-migrated. Its migration is generated but is the
  last journal entry, and `pnpm db:migrate` against the dev database is only ever run from `develop`.
- The report names, per workstream: shipped / in flight / not started — never "partly done" as a status for
  something merged. For each shipped one, the commit, the test counts, and the properties verified by breaking
  them. For the one in flight, exactly which task of that workstream is finished, which is open, and what the next
  command is.

**Confirmed before starting:** auth is hand-rolled (D1), not better-auth.
