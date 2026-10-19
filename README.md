# Hindsight-OS

A control plane for a company of AI agents. Hindsight is the store for agent memory, task traces, and artifacts.

## Run locally

Prerequisites: Node 22.19+, pnpm 10, Docker, and `uv` (to run Hindsight from source).

```bash
pnpm install
cp .env.example .env        # edit if your ports differ
pnpm dev                    # starts Postgres (Docker, host port 5440), the API on :4800, the web app on :3200
```

Hindsight runs separately from the sibling checkout:

```bash
pnpm hindsight:dev          # uses HOS_HINDSIGHT_SOURCE_DIR, default ../hindsight/hindsight-api-slim
```

The default `HOS_HINDSIGHT_SOURCE_DIR` is relative to the repo root. If you're running from a git worktree (e.g. `.worktrees/<branch>`), that relative path won't resolve — set `HOS_HINDSIGHT_SOURCE_DIR` in `.env` to an absolute path to the sibling checkout instead.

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

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
