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

If you already have a Hindsight running on `http://localhost:8888`, that is all `pnpm dev` needs: it checks the URL in `.env` and uses it. Only if you have none, run one from the checkout against the compose Postgres:

```bash
pnpm hindsight:dev          # uv run --project $HOS_HINDSIGHT_SOURCE_DIR hindsight-api --port $HOS_HINDSIGHT_PORT
```

`HOS_HINDSIGHT_SOURCE_DIR` defaults to `../hindsight/hindsight-api-slim` relative to the repo root and must point into
the same checkout the client is linked from. The script runs from
this repository's root on purpose: Hindsight's entry point loads the nearest `.env` above its working directory and
lets it override the environment, so running inside the checkout would pick up the checkout's own `.env`.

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

## End to end

```bash
pnpm e2e:install            # once: downloads Chromium for Playwright
pnpm e2e                    # the spec §11 flow against a private server on :4810 and web app on :3210
HOS_HINDSIGHT_MODE=fake pnpm e2e   # the same flow with provisioning simulated (what CI runs)
```

`pnpm e2e` needs Postgres (compose) and, in the default `real` mode, a reachable Hindsight at `HOS_HINDSIGHT_URL`.
It migrates the development database, creates a company named `E2E <stamp>`, and deletes it (bank included) at the
end. A running `pnpm dev` is never touched. Traces and screenshots of a failed run land in `apps/web/test-results/`.

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
