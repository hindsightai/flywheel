# Connectors an agent can actually use — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every service in the 1,557-connector catalogue can be connected, carries its real logo in both themes, and its tools are callable by an agent from a task.

**Architecture:** an aggregator account *is* a tool connection, not a thing beside one. Connecting a service writes a `tool_connections` row, refreshes its catalogue, and the P5a machinery that already exists — entries, risk levels, profiles, policies, grants, invocations, audit — carries it the rest of the way to an agent.

**Tech stack:** as the repo. No new dependencies except what Task 2 needs to write files.

---

## Why this plan exists, and what it corrects

Chris walked the product and found that none of the catalogue works. He is right, and the cause is one decision of mine:

> *"An aggregator account is deliberately not a `tool_connections` row. A connection is one reachable service; an aggregator is the thing that offers services."*

That reasoning is tidy and it is wrong, because **a tool connection is the only object an agent can use.** `GET /agents/me/tools` reads catalogue entries, which belong to connections. An account that is not a connection is an account whose tools no agent will ever see. Measured on the running instance: Composio connected with 11 tools, Arcade with 8, and `GET /tool-connections` returns **zero**. Nineteen tools nobody can call.

Paperclip never had this split. `completeOAuth` there updates the **tool connection**, then calls `checkConnectionHealth` and `refreshCatalog(id, actor, { enableAllByDefault: true })` (`server/src/services/tool-access.ts:14590`). One object.

**The standing instruction this plan is written under:** Paperclip is the specification. Every question of the form "how should this behave" is answered by reading `/Users/christopher/repos/paperclip` and the instance on `localhost:3100`, never by asking Chris and never from memory. Three separate failures last night — the REST-vs-MCP mistake, the missing `Arcade-User-ID`, and the "we need an API key" conclusion — were each already answered in that repository or in our own `docs/superpowers/research/2026-10-19-paperclip-inventory.md`.

---

## File structure

- `apps/server/src/services/aggregators.ts` — gains connection ownership; loses nothing.
- `apps/server/src/services/connector-connect.ts` *(new)* — connecting one catalogue entry, by whichever route it offers.
- `apps/server/src/services/connectors.ts` — gains per-company connected state from real connections.
- `scripts/fetch-connector-logos.mjs` *(new)* — the one-time fetch of 1,557 brand marks.
- `apps/web/public/brands/` *(new)* — what that fetch writes.
- `apps/web/src/lib/connector-brand.ts` — gains the manifest; keeps the contrast floor for the fallback.
- `apps/web/src/components/connectors/connector-logo.tsx` — renders an asset when there is one.
- `apps/web/src/components/connectors/connector-browse.tsx` — gains Connect.

---

## Task 1: an aggregator account is a tool connection

**Files:** `apps/server/src/services/aggregators.ts`, `apps/server/src/services/aggregators.test.ts`

- [x] **Step 1: the failing test.** After `connect` and after `completeOAuth`, a `tool_connections` row exists for that company with `transport: "mcp_http"`, the account's URL, `enabled: true`, and its catalogue refreshed so `toolCount` matches what the handshake listed. Assert `GET /tool-connections` is non-empty, because that is the surface Chris read.
- [x] **Step 2: run it, watch it fail** — today it returns zero rows.
- [x] **Step 3: implement.** On a successful probe, upsert the application (`key: "composio" | "arcade"`) and the connection, then call the existing `toolConnections.refreshCatalog`. Credentials bind the way P5a already binds them: `credentialKeys` for the key path, and for OAuth a binding at `oauth.access_token` so the resolver, not this service, puts it in a header.
- [x] **Step 4: the agent's own view.** A test that `GET /agents/me/tools` for a granted agent lists a Composio tool by name. This is the assertion that would have caught the whole gap.
- [x] **Step 5: delete the comment that caused this**, and replace it with what is true: an aggregator is a connection whose catalogue happens to be large.
- [x] **Step 6: commit.**

## Task 2: the real logos, in both themes

**Files:** `scripts/fetch-connector-logos.mjs`, `apps/web/public/brands/`, `apps/web/src/lib/connector-brand.ts`, `connector-logo.tsx`, `connector-brand.test.ts`

The catalogue already records where every mark lives (`branding.remoteLogo`): `logos.composio.dev/api/<slug>` for 1,521 and `design-system.arcade.dev/icons/<slug>.svg` for 101. They are recorded and not rendered, because 1,557 images fetched from two origins at browse time is a reading list handed to those origins and a page that loads at the speed of the slowest of them.

- [x] **Step 1:** a script that fetches each `remoteLogo` once, writes it under `apps/web/public/brands/<identity>.<ext>`, and rewrites `branding.logo` to that path. Skip what is already on disk so a re-run is cheap. Record failures; do not fail the run for one 404.
- [x] **Step 2: the dark-mode problem, measured not guessed.** Many brand marks are near-black and vanish on our dark page. For each asset decide a treatment and store it in the manifest: `none` where the mark has contrast on both grounds, `plate` where it needs a light plate behind it in dark mode. Decide it by sampling the asset's own pixels, not by hand.
- [x] **Step 3:** `ConnectorLogo` renders the asset when there is one, inside the same tile and size as today, applying the treatment; it falls back to the existing monogram when there is not. The contrast-floor machinery stays — it is what the fallback is built on.
- [x] **Step 4:** tests. Every manifest entry resolves to a file that exists. A near-black mark gets a plate. A connector with no asset still renders initials.
- [x] **Step 5: look at it**, in both themes, on the running instance.
- [x] **Step 6: commit.**

## Task 3: Connect, from a catalogue card

**Files:** `apps/server/src/services/connector-connect.ts`, `apps/server/src/routes/connectors.ts`, `apps/web/src/components/connectors/connector-browse.tsx`

Most of the catalogue is reached *through* an aggregator rather than directly, so "Connect" on a Composio-backed card is not a new connection — it is authorizing that toolkit inside Composio, which is what `COMPOSIO_MANAGE_CONNECTIONS` is for. Read `server/src/services/composio-app-setup.ts` and `remote-mcp-pending.ts` before writing this: the authorization URL arrives inside a tool result, as an elicitation or an `authorization_url` field, and Paperclip has already solved reading it out.

- [x] **Step 1:** read those two files and write down the result shapes as a comment before any code.
- [x] **Step 2: failing test** — connecting a Composio-backed connector calls `COMPOSIO_MANAGE_CONNECTIONS` for that toolkit and returns either `connected` or an `authorization_url`.
- [x] **Step 3: implement**, including Arcade's equivalent.
- [x] **Step 4:** the card gains Connect, and a connected one says so.
- [x] **Step 5:** per-app status on the card, from the aggregator's own account list.
- [x] **Step 6: commit.**

## Task 4: the walk

- [x] Open the running instance. Search the catalogue, connect one service through Composio, grant it to an agent, and have that agent call one of its tools from a task. Screenshot each step.
- [x] Anything that does not work is a defect in this plan, not a note for later.

**What the walk found, and what it cost.** Connecting a service worked, and an agent still saw nothing. Three
objects had to line up and only two did: a connection existed and a grant existed, but `decideToolAccess` denies
with `no_profile` when a company's rulebook is empty, and a fresh company has no profile. So the page's own
sentence — *connect an aggregator once and every tool it exposes becomes available to your agents* — was false
by one missing row. The first connection a company makes now seeds one allow-all profile bound at company level.
Nothing about the decision engine changed: deny-by-default, the reviewed-agent fence, the policies and the grants
all still run. Verified on the running instance: Growth Lead went from 0 tools to 19.

---

## What "done" means

Not "the code is written". Done is: Chris opens Connectors, sees real logos in whichever theme he is in, searches for a service, connects it, and an agent uses it in a task — without being asked for anything that Paperclip would not have asked him for.
