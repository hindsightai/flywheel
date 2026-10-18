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

## Checks

```bash
pnpm check                  # typecheck, lint, token lint, unit tests, script tests
```

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
