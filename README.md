# Hindsight-OS

A control plane for a company of AI agents. Hindsight is the store for agent memory, task traces, and artifacts.

## Run locally

Prerequisites: Node 22.19+, pnpm 10, Docker, and `uv` (to run Hindsight from source).

```bash
pnpm install
cp .env.example .env        # edit if your ports differ
pnpm dev                    # starts Postgres (Docker, host port 5440), the API on :4800, the web app on :3200
```

## Hindsight

The server talks to Hindsight through `packages/hindsight-client`, a thin wrapper over the TypeScript client in the
sibling checkout (`@vectorize-io/hindsight-client`, linked with pnpm `link:` from `../hindsight/hindsight-clients/typescript`
relative to this repository's parent). The link is a symlink, so the client always matches the checkout. The checkout
commits the client's `generated/` layer but not its `dist/`; `pnpm dev` (and `node scripts/hindsight-client.mjs`)
builds `dist/` with tsup whenever it is missing or older than the client's sources. Regenerating the client after an
OpenAPI change in Hindsight is `npm run generate` inside that directory (it needs `prettier` on `PATH`); that is a
sub-project B step.

Clone the checkout next to this repository if you have not:

```bash
git clone git@github.com:vectorize-io/hindsight.git ../hindsight
```

If you already have a Hindsight running on `http://localhost:8888`, that is all `pnpm dev` needs: it reads the URL in
`.env` and uses it. If you have none, nothing is left for you to start: `hindsight-os start` runs `hindsight-api` from
PyPI with `uvx` on the port in the instance's `config.json`, downloading `uv` itself when the machine has none, and
supervises it with the rest of the stack.

Two fallbacks exist for machines where `uvx` cannot run: Docker (`ghcr.io/vectorize-io/hindsight:latest`), and a source
checkout for developers — set `HOS_HINDSIGHT_SOURCE_DIR` to it and the CLI runs
`uv run --project <dir> --no-sync hindsight-api`. Hindsight's entry point loads the nearest `.env` above its working
directory and lets it override the environment, so the CLI runs it from the instance directory rather than from inside
the checkout, where the checkout's own `.env` could name another database.

`HOS_HINDSIGHT_MODE` selects the client: `real` (default) provisions banks in Hindsight and answers
`502 hindsight_unavailable` while it is unreachable; `fake` simulates provisioning in memory (used by the CI
end-to-end job, handy for UI work with no Hindsight running).

The default `HOS_HINDSIGHT_SOURCE_DIR` and the client's `link:` both resolve against this repository's parent. From a
git worktree (e.g. `.worktrees/<branch>`) that parent is `.worktrees/`, so neither finds the checkout. Create
`.worktrees/hindsight` as a symlink to the checkout (`ln -s /path/to/hindsight .worktrees/hindsight`; the directory is
gitignored), which satisfies both; or set `HOS_HINDSIGHT_SOURCE_DIR` in `.env` to an absolute path into the same checkout
the link resolves to. `scripts/hindsight-client.mjs` refuses to build when the two disagree or the link dangles. Note
that `HOS_HINDSIGHT_MODE=fake` still needs the sibling checkout present and built: the server imports the client
package unconditionally.

## Web app

`apps/web` is a Next.js App Router app on `:3200`. The browser calls the API same-origin at `/api/v1/*`; `next.config.ts` rewrites that to `HOS_API_URL` (default `http://localhost:4800`, derived from `HOS_SERVER_PORT` by `pnpm dev`), so there is no CORS. `/` redirects to the last company you opened (remembered in a cookie) or to `/companies/new`. Company pages live under `/c/<slug>/`: Inbox (tasks assigned to you and tasks in review, unread until you open them, dismissable, with the unread count in the sidebar), Overview (live counts and the activity feed), Agents (hired by role; the name, title, charter, and manager are filled in) and Org chart, Tasks (list and board, filters, task pages with the thread, documents, relations, and subtasks), Projects, Goals (tree, goal pages with stage tasks grouped by status), and Settings (company name, description, and mission; documents; delete). Press ⌘K for the command palette: pages, agents, tasks (search by title or identifier), and companies. Markdown documents with revision history live on tasks, goals, agents, and the company. `/dev/design` shows every design-system primitive in the current theme; it exists in development builds only.

## Runtime

Assigning a task to an agent is all it takes: the server runs a scheduler of its own, so the agent wakes, reads the
task and its thread, works, comments back, and hands the task on. There is no second process to start and nothing to
install beyond the coding agent you already use.

**How an agent runs.** An agent runs on a *harness* — the coding agent on this machine. Hiring picks one for you: the
first CLI found on `PATH` (`claude`, then `codex`; the local install at `~/.claude/local/claude` wins over `PATH`),
falling back to a plain command when neither is there. Sign in once, in a terminal, with `claude login` (or
`codex login`); the agent uses that login, never an API key you have to paste. The agent page's Harness section shows
what was detected, lets you change it, and has a "Test setup" button that reports in sentences. The agent calls back
into Hindsight-OS over its own API key and a small tool set, which is how its comments, status changes, documents, and
subtasks arrive attributed to it.

**The sentence on a task.** When work is not moving, the task says why in one plain sentence — on the task, the board
card, the agents table, and the Inbox. "Wren Ito is paused. Resume the agent to continue." is something only you can
clear, and those group under **Needs you**. "Wren Ito is busy with another task; this one is queued behind it." is the
runtime's own business, and those group under **Waiting** — they clear themselves. You never have to read run output to
find out which it is: every cause is stored as data, and the sentence is the whole story.

**Where run output lives.** Each run is a row in the thread where it happened: who worked, for how long, what it did,
what it cost, and its comments. The raw output of the coding tool is behind a collapsed "Run output" on that row and on
the run's own page (an agent's Runs tab lists them). It is there for curiosity, never for diagnosis.

Three variables an operator may want (all optional, all documented in `.env.example`):

```bash
HOS_RUNTIME=on              # `off` serves the API with no scheduler: nothing wakes and nothing runs
HOS_RUNTIME_TICK_MS=30000   # how often due work is picked up (minimum 10000); assignments kick a tick at once anyway
HOS_FAKE_ADAPTER=0          # `1` adds a fake harness that echoes the task back as a comment (CI and the e2e flow)
```

`HOS_PUBLIC_URL` (what agents are told to call back on) and `HOS_RUN_LOG_MAX_BYTES` (the cap on stored run output)
exist for unusual setups and default sensibly.

## Database

Control-plane tables live in Postgres schema `hindsight_os`, defined with Drizzle in `packages/db/src/schema.ts` and applied from the SQL migrations committed under `packages/db/migrations`.

```bash
pnpm db:up                  # start Postgres (compose, host port 5440)
pnpm db:migrate             # apply pending migrations and seed the local operator user; pnpm dev does this on every start
pnpm db:seed                # seed only
pnpm db:generate --name x   # after editing packages/db/src/schema.ts: write migration packages/db/migrations/000N_x.sql
pnpm db:reset               # destroy the compose volume and start over; run pnpm db:migrate afterwards
```

Server and `packages/db` tests use a separate `hindsight_os_test` database derived from `HOS_DATABASE_URL`. It is created on first run, migrated once per test file, and truncated between tests, so the development database is never touched.

## Checks

```bash
pnpm check                  # typecheck, lint, token lint, unit tests, script tests
```

Two tests need a live Hindsight and are skipped otherwise: the client contract test and the server's live route test.
Run them with the URL in the shell (the `.env` value is not read by vitest):

```bash
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/hindsight-client test
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/server test hindsight-live
```

One more is skipped unless you ask for it: the live harness test, which hires an agent on `claude_local`, assigns it a
task, and waits for the real CLI to comment back. It needs `claude` installed and signed in (it spends a few cents):

```bash
HOS_LIVE_CLAUDE=1 pnpm --filter @hindsight-os/server exec vitest run src/routes/claude-live.test.ts
```

## End to end

```bash
pnpm e2e:install            # once: downloads Chromium for Playwright
pnpm e2e                    # the spec §11 flow against a private server on :4810 and web app on :3210
HOS_HINDSIGHT_MODE=fake pnpm e2e   # the same flow with provisioning simulated (what CI runs)
```

Two specs run: the P0 flow (company, agents, project, task, thread, documents, inbox) and the runtime flow (assign a
task to an agent, watch its run and comment arrive, then pause the agent and read the sentence it leaves on the task
and in the Inbox). The private server runs with `HOS_RUNTIME=on` and `HOS_FAKE_ADAPTER=1`, so agents run on the fake
harness — it calls the agent API over HTTP exactly as a real one does, and no `claude` or `codex` on the machine is
ever spawned.

`pnpm e2e` needs Postgres (compose) and, in the default `real` mode, a reachable Hindsight at `HOS_HINDSIGHT_URL`.
It migrates the development database, creates a company named `E2E <stamp>`, and deletes it (bank included) at the
end. A running `pnpm dev` is never touched. Traces and screenshots of a failed run land in `apps/web/test-results/`.

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
