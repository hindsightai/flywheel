# P5b, the rest: channels and gateways

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** an agent can reach a person where that person already is, and an outside assistant can reach this company's tools. P5b's own review criterion — *"connect one aggregator and one channel and have an agent use each from a task"* — passes.

**Why this plan exists:** Chris asked for all of P5b overnight. I scoped a plan to four connector tasks, ran it, and stopped. Half of P5b shipped; the half that lets an agent talk to a human did not start. This is that half.

---

## The model, which every channel shares

Taken from Paperclip's `packages/db/src/schema/chat_channels.ts`. Read it before writing any of this; it is the specification and it is local.

A **channel endpoint** is a tool connection with a purpose: a provider, a public id, the one agent it speaks as, and what it is allowed to do. Around it:

- `chat_endpoints` — provider, connection, assigned agent, bot identity, `capabilities` (threads, DMs, files, cards, actions, slash commands…), and the rules that decide who may talk to it: `allowDirectMessages`, `requireAtMention`, `allowGroupChats`, `allowUnlinkedPeople`, `concurrencyPolicy`.
- `chat_conversations` — one per thread or DM, bound to a task.
- `chat_deliveries` — what we sent out, and whether it landed.
- `chat_message_links` — the external message id ↔ our comment id, so an edit upstream is an edit here.
- `chat_identity_links` — an external person ↔ a user of this company, with a status; `chat_external_principals` is the person we have not linked yet.

**The rule that matters most, and it is a security rule:** `allowUnlinkedPeople` and `requireAtMention` decide whether a stranger in a Slack channel can make this company's agents work. A channel is an inbound door. Treat an unlinked principal as untrusted input, never as an operator.

---

## Task 1: the channel model, and Slack as its first user

**Why Slack first:** it is the channel Chris's own Paperclip instance uses, and it is the one with threads, DMs and mentions — build the model against the hardest case, not the easiest.

- [ ] **Step 1:** port the model above as a migration + schema + shared types. Only the tables the slice needs: endpoints, conversations, deliveries, message links, identity links, external principals. `EXPECTED_TABLES` in `packages/db/src/migrate.test.ts` is asserted by exact equality.
- [ ] **Step 2: failing test** — an agent posting to a task with a Slack endpoint produces a delivery row addressed to the right conversation.
- [ ] **Step 3:** Slack OAuth install (Paperclip's `routes/chat-channels.ts` + `slack-app-manifest.ts`), storing the bot token in the vault, never in config.
- [ ] **Step 4:** inbound — a Slack event becomes a comment on a task, and a new thread becomes a task. An unlinked person is refused unless `allowUnlinkedPeople`; a message without an @mention is ignored when `requireAtMention`. Both refusals are tested.
- [ ] **Step 5:** outbound — an agent's comment reaches the thread, and `chat_message_links` records the pair.
- [ ] **Step 6:** the Connectors page lists the channel and says which agent speaks on it.
- [ ] **Step 7:** every test proved by breaking the code and watching it fail. Gate, commit.

## Task 2: GitHub

- [ ] App setup and registration, repositories, identity link (Paperclip: `routes/chat-channels.ts`, `packages/shared/src/github-connectors.ts`, `github-app-setup.ts`).
- [ ] PR review ingestion: a review comment becomes a task comment, and an agent's reply goes back as a review comment.
- [ ] Webhook signature verified before anything is read. A webhook is an inbound door from the open internet.
- [ ] Gate, commit.

## Task 3: email, through AgentMail

- [ ] Inbound webhook → a task; a reply on the task → a send. Paperclip: `routes/email.ts`, `packages/db/src/schema/email.ts`.
- [ ] A per-task address, so a reply lands on the right thread without anyone quoting an id.
- [ ] Gate, commit.

## Task 4: the outbound MCP gateway

Independent of the channels; it is the tool layer, not a person.

- [ ] `tool_mcp_gateways` with tokens and sessions, `GET/POST /mcp/gateways/:publicId`, the tool list and call paths, audit, rate limits (A6's MCP gateway row).
- [ ] An outside assistant with a gateway token can list and call exactly what the company's policies allow it — the same `decideToolAccess` the agent path uses, not a second rulebook.
- [ ] Gate, commit.

---

## Merging branches that each added a migration

**Run `node scripts/restamp-migrations.mjs` after the merge, before `pnpm db:migrate`.** This is not tidiness; a
migration goes permanently unapplied without it, and nothing fails loudly.

Drizzle's migrator does not apply migrations in journal order. It walks the array once and applies every entry
whose `when` is greater than the newest `when` already in the database — so an entry with a *smaller* `when` than
one applied before it is skipped for good. `when` is the moment of generation, which tracks the numbering only
while one branch generates at a time.

Found on 2026-10-21 with four agents generating in parallel: `0019_email_channels` was stamped 37 seconds *after*
`0022_which_apps_are_authorized` on another branch. Merging the two would have applied 0019, moved the watermark
past 0022, and left `connector_app_snapshots` and `connector_app_syncs` permanently uncreated — with a journal
that looks correct, a `drizzle-kit` that is happy, and `EXPECTED_TABLES` failing somewhere unrelated much later.

The script reports what is out of order and `--write` fixes it, moving only the entries that need moving.

## What merging four parallel branches actually broke

Four agents each built a provider on the shared channel model, each from the same base, each with a green gate.
Merging them produced **three defects that no branch had and no merge conflict showed**, because in all three
cases the two branches never touched the same line. Written down because the shapes recur.

**1. A `CHECK … IN (…)` rewritten wholesale by two branches.** 0019 set `chat_endpoints_provider` to
`('slack','email')`; 0020 set it to `('slack','discord','telegram','teams')`. Both applied, in order, and the
second silently removed the first's provider. Every line of the email install was correct and it failed on a
check constraint. Migration 0024 states the union once, and `migrate.test.ts` now asserts that every value
`schema.ts` can store is one the live database accepts — the assertion that would have caught it, named per
value so a failure says which one went missing.

**2. Two doors claiming one path.** The generalised inbound route is `/api/v1/chat/:provider/events/:publicId`
and email's own door has the same shape, so the first one mounted answered both. Refusing inside the handler
makes it worse, not better: Hono does not try the next match once a handler has answered, so email webhooks got
a 401 from the wrong door. Each door now names the providers it serves *in its path pattern*, and a last-resort
route mounted after all of them keeps an unserved provider answering exactly what an unknown endpoint answers.

**3. A publisher that found another provider's conversation.** `publishComment` took the task's oldest active
conversation without filtering by provider, so a mail thread yielded `ADAPTERS["email"]` — `undefined` — and the
catch then marked *the email channel* as the one whose credential was refused. The email publisher that ran next
saw a channel no longer active and said nothing: the comment went nowhere and blamed the mailbox. Each publisher
now joins `chat_endpoints` and restricts to its own providers, which is also what lets one task be on two
channels at once.

**The pattern in all three:** a shared list, a shared path, or a shared query that each branch widened correctly
from its own base. Conflict detection is textual and these were not textual collisions. The defence is an
assertion keyed on the shared thing — the constraint test above is one — rather than more careful reading.

## Standing rules for every task here

- **Paperclip is the specification.** `/Users/christopher/repos/paperclip`, and the running instance on `localhost:3100`. Every "how should this behave" is answered by reading it. Never copy its code, prose, names or assets — this is a clean-room reimplementation.
- Read `docs/superpowers/research/2026-10-19-paperclip-inventory.md` section A6 first. Three failures on 2026-10-20 were each already answered there.
- A test that passes with the fix removed is not evidence. Break it, watch it fail, restore it, and say so.
- Read the gate's own exit code (`echo $?`), never a summary.
- Secrets are never printed, logged, returned by a listing endpoint, or put on a command line.
- No AI attribution on commits. Author is Chris Latimer.
