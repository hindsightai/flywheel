# P1: One-Command Install and Onboarding — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented and verified. Planned against main at `44c9847`; built on `p1-install-onboarding` on top of P0 and the P2 minimum, finished on 2026-10-19 with `pnpm check` green and `pnpm verify:install` — the scripted install from an empty home to a first completed run — passing. Every step below is ticked. Where the code and this plan disagree the code is right: **Deviations, as built** (below) is the whole list, and no code listing in this plan should be trusted over the file it describes.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx hindsight-os onboard` is the only command between an empty machine with Node 22 and a CEO agent working on a first task. The command installs nothing the user has to know about: it starts an embedded Postgres, starts a bundled Hindsight, generates the configuration and secrets, installs a login-start background service, opens the browser on a three-step wizard (organization name, connect a model, review), and the wizard's Finish hires the CEO on the coding agent already installed and logged in on the machine, creates the onboarding goal, project, and first task, and lands the user on that task. The CEO then proposes and hires the team, one approval per hire in the inbox. `hindsight-os doctor` explains anything that is wrong in one line per check with a fix; `hindsight-os test-drive` does all of the above with defaults and no questions.

**Architecture:** One new publishable package, `packages/cli` (npm name `hindsight-os`, bin `hindsight-os`), bundled with esbuild into `dist/index.js` (the CLI) and `dist/server.js` (the Hono server, from `apps/server/src/index.ts`), with the Next.js app's standalone build copied into `dist/web/` and the SQL migrations into `dist/migrations/`. The CLI's `start` command is a supervisor: it starts, health-checks, restarts, and stops four children in order — embedded Postgres, Hindsight (`uvx`), the API server, the web app — and `pnpm dev` becomes `hindsight-os start --dev` (the same supervisor running `tsx watch` and `next dev` instead of the bundles), so the developer path and the user path are one code path. Everything per instance lives under `~/.hindsight-os/<instance>/` (`config.json`, `secrets.key`, `postgres/`, `logs/`, `run/`); `.env` files remain overrides. Server-side additions: harness detection (`GET /api/v1/instance/harnesses`), a Claude Code login session driven through `claude setup-token`, an encrypted `company_secrets` table with routes, the idempotent `POST /api/v1/companies/{id}/onboarding` transaction, and the hire-approval stub (`pending_approval` status, inbox items, approve/decline). Web additions: the `/onboarding` wizard, the `/` first-run redirect, and Approve/Decline in the inbox. The `@vectorize-io/hindsight-client` dependency moves from the `link:` into the sibling checkout to the published 1.0.0, which removes the sibling-checkout requirement from every path.

**Spec:** the roadmap `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` (standing rules; sections P0, P1, P2) and the comparison `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md` (Flow 0 and Flow 1 are the acceptance bar: Hindsight OS takes no more steps than Paperclip, and the extra-burden column is empty). The inventory rows closed: A7 first-run flow, seed assets, cloud onboarding seed, CLI `install/onboard/doctor/service/test-drive`; A2 onboarding-seed; A1 `/onboarding`.

## Deviations, as built

Everything known to differ from this plan as written, with the line numbers of the text it supersedes. Smaller
divergences are recorded in the commit that made them.

- **Every absolute test total is stale (line 99).** At completion, on this branch: shared 73, db 12,
  hindsight-client 32 (+1 skipped), server 359 (+3 skipped), ui 16, web 186, agent-mcp 11, cli 79, scripts 10.
  Task 10 Step 3's figures (line 4907) are stale in the same way.
- **The published package carries the built web app, not the runtime Next traced for it (line 9; file structure,
  line 156; Task 1 Step 6, line 822).** Next's standalone output keeps a copy of every package it traced, laid out the way the
  package manager that built it leaves them — with pnpm, a store of symlinks. `npm pack` drops symlinks, so the
  tarball this plan describes arrives with nothing for the standalone server's `require("next")` to find: Task 10's
  verification caught exactly that (`web exited (code 1)`, `Cannot find module 'next'`), which means the bundled web
  app had never run outside this workspace. Resolving the store into real directories instead inflates `dist/web`
  from 218 MB to 801 MB, so `packages/cli/esbuild.config.mjs` copies the standalone output *without* its
  `node_modules` and `packages/cli/package.json` depends on exactly the `next`, `react`, and `react-dom` the app was
  built against — which npm installs for the platform it is installed on, the same reason `embedded-postgres` is a
  real dependency. The build fails if those pins and the app's own versions ever drift. The tarball went from 94 MB
  (1744 files) to 4.5 MB (509 files) and `dist/` from 227 MB to 22 MB.
- **The verification installs the package rather than running this checkout's bundle (Task 10 Step 1, lines
  4737-4862).** `scripts/verify-install.mjs` runs `npm pack`, installs that tarball into a directory of its own with
  npm (which is what `npx` does, lifecycle scripts included, so the embedded Postgres symlinks are hydrated the way a
  stranger gets them), checks the installed command reports the package's version and that its bin is executable, and
  only then onboards. It also reads the ports and the web URL out of the `config.json` `onboard` wrote instead of
  assuming the ones it asked for, waits for the wizard's own page to answer (a redirect counts), fails fast when the
  instance exits instead of waiting out the timeout, prints a stack when it fails, and does not rewrite `config.json`
  (see the next item). It does not pass `--foreground`, so CI's log carries the supervisor's progress.
- **`onboard` honours `HOS_HINDSIGHT_MODE=fake` (Task 8 Step 4, line 4202).** The documented variable reached every
  child but not the configuration `onboard` writes, so a verification had to edit `config.json` behind the command's
  back and `pnpm dev` with `fake` in `.env` would still have downloaded a memory service. `planOnboard` now writes
  `hindsight.mode: "fake"`, and in that mode probes nothing — not the memory service the operator already runs, not
  the coding agents' sign-ins.
- **Both servers listen on loopback only (nowhere in this plan).** The API bound every interface
  (`serve({ port })` with no hostname) and so did `next dev`, which reads no environment variable for its address.
  `HOS_SERVER_HOST` (default `127.0.0.1`) is the only way to widen the API; `apps/web/package.json`'s `dev`, `start`,
  and `e2e:web` name `-H localhost`; and the IPv4 pin that keeps `localhost` off `::1` moved into the web child's
  `NODE_OPTIONS`, which is the one channel the bundled server and `next dev` share. Verified with `lsof` and a
  request from this machine's LAN address, which is refused.
- **CI's `install` job (Task 10 Step 1, line 4856).** It runs on pushes to `main` only, like `e2e`; it passes an
  explicit `--home` under `$RUNNER_TEMP` with `--keep` so the log artifact has a fixed path and survives the failure
  that would otherwise have deleted it.
- **`.env.example` is exactly as written (Task 10 Step 2, line 4863), which drops documentation.** `HOS_RUNTIME`,
  `HOS_RUNTIME_TICK_MS`, and `HOS_FAKE_ADAPTER` moved to the README's Develop section; `HOS_PG_PORT`,
  `HOS_HINDSIGHT_PORT`, `HOS_HINDSIGHT_UI_URL`, `HOS_API_URL`, `HOS_PUBLIC_URL`, `HOS_AGENT_MCP_BIN`, and
  `HOS_RUN_LOG_MAX_BYTES` are documented only in `apps/server/src/config.ts` and `packages/cli/src/config.ts`.
  `pnpm db:reset` still exists and is no longer named in the README, on purpose: it destroys a volume.
- **The operator-run verifications were not performed in this project.** Task 3 Step 4 (line 1988), Task 8 Step 6
  (line 4408), and Task 10 Step 3's stopwatch walkthrough (line 4902) all
  need a multi-gigabyte download onto the machine running them and, for the walkthrough, a person to click the
  wizard; none is recorded anywhere in this repository and the cold-install timings this plan asks for remain
  unmeasured. What is measured, from `pnpm verify:install` on an Apple M-series laptop: `npm pack` and the install
  take 19 s, `onboard` under a second, and `start` reaches a migrated database, a live API, a web app serving
  `/onboarding`, a hired CEO, `ONB-1`, and one completed run 15 s after that (most of it `GET /instance/harnesses`
  probing the coding agents installed on the machine) — so "warm start to the task page under
  one minute" holds, with the memory service's own start the only unmeasured term.

---

## Prerequisites (not planned here; referenced by name)

From **P0** (`2026-10-19-p0-remove-burden.md`, ships first):
- `packages/shared/src/domain/roles.ts`: `AGENT_ROLES`, the Zod enum `AgentRole`, `AGENT_ROLE_NAMES` (`ceo` → "CEO"), `AGENT_ROLE_TITLES` (`ceo` → "Chief Executive Officer"), `AGENT_ROLE_CHARTERS` (a static markdown template per role), `pickDefaultManager`. `agents.role` (`agent_role` enum) and `AgentHire { role (default general), name?, title?, charter?, status, reportsToAgentId? }`, with the service filling name, title, charter, and manager from the role. Agents start `active`, `draft` is gone from `AgentStatus`, tasks default to `todo`, the company form asks only for a name, and the inbox gains `unreadCount`, `InboxItem.unread`, read-on-open, and dismiss. P1's onboarding passes the CEO's name, title (`AGENT_ROLE_TITLES.ceo`), and its own rendered charter explicitly, so P0's static `ceo` template is untouched (it stays the charter for a CEO hired by hand).

From **P2** (`2026-10-19-p2-runtime-core.md`; the minimum P1 needs is **Tasks 1–9 plus 13** — the `claude_local` adapter, which brings Task 12's `packages/agent-mcp` with it — and **14** for the Codex tile; P1 ships as soon as that minimum is on main):
- The adapter registry `apps/server/src/adapters/registry.ts`: `createAdapterRegistry({ includeFake })` → `{ get, list, describe, defaultKind }` over `AdapterModule { kind, label, description, detect, getConfigSchema, listModels?, execute }` for `claude_local`, `codex_local`, `process`, `http`, and (when `includeFake`) `fake`; `describe()` → `HarnessList { items: HarnessDescriptor[], defaultKind }` behind `GET /api/v1/harnesses`. P1 injects the registry **instance** into `AppDeps` and reads the runnable kinds as `registry.list().map((m) => m.kind)` (there is no `listHarnesses()`). Also the contract `AdapterExecutionContext` with `ctx.env` spread into the child environment, and the `fake` adapter (posts the prompt as a comment through the real agent API; the clean-HOME verification uses it; registered when `HOS_FAKE_ADAPTER=1` or `NODE_ENV !== "production"`).
- The wake queue: `createTaskService().create/patch` enqueue an `assigned` wake when a task is assigned to an agent, the enqueue path ticks the scheduler, and a run starts within a second; runs are listed at `GET /companies/{id}/runs` and `GET /companies/{id}/tasks/{id}/runs`.
- Per-agent API keys are issued **at hire** (`agent_api_keys`; the hire's 201 body carries `apiKey.token` once), so P1's onboarding issues nothing extra. The test harness: `request(method, path, body?, headers?)` and `hireAgent(ctx, companyId, body)` returning that body.
- The actor resolver: a request with `Authorization: Bearer hos_ak_…` acts as `{ kind: "agent", id, runId? }`; the existing agent routes receive it. P2 ships `hire_agent` in the MCP catalog as a stub (`not_available_yet`); P1's Task 6 makes it live and gates it with `pending_approval`.
- The `claude_local` adapter spawns `claude` with the user's `HOME` and `PATH`, never passes `--bare` (its help text says OAuth and the keychain are then never read), and strips `ANTHROPIC_API_KEY` unless `useApiKeyFromEnvironment` is set; P2 leaves "API-key paste as a company secret" to a later sub-project, which is P1's Task 4 Step 7 (the executor puts the company's `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` secrets into `ctx.env`).

**Requires from P2** (one-line changes on P2's side that P1 depends on; each is filed against P2 when P1 starts):
- `apps/server/src/adapters/mcp-config.ts` `agentMcpSpec` honours `HOS_AGENT_MCP_BIN`: when set, `command` is `process.execPath` and `args` is `[HOS_AGENT_MCP_BIN]` (the bundled `dist/agent-mcp.js`, Task 1 Step 3; no `tsx` register), else the workspace `bin/hos-agent-mcp.mjs` as today.
- `createAdapterRegistry({ includeFake })` is built once in `apps/server/src/index.ts` and the test harness (not inside `createApp`) and passed in as `AppDeps.registry: AdapterRegistry`, so P1's harness detection and onboarding read the same instance (Task 4 Step 6, Task 5 Step 3).
- `currentActor` (P2 Task 3's `CurrentActorResolver`) is injected into `agentRoutes` next to `currentUser`, so P1 can switch `POST /companies/{companyId}/agents` to it (Task 6 Step 2).

If P1 is implemented before the P2 minimum lands, Tasks 1–4 (except 4.7) and 8–10 do not depend on it; Tasks 5–7 compile against the P2 interfaces above and are reviewed when both are on main. Task 10's stopwatch walkthrough is gated on the P2 minimum being on main (Task 10 Step 3).

**Out of scope (later sub-projects):** every adapter beyond `claude_local` and `codex_local` tiles (P4; detection of `opencode`, `gemini`, `cursor-agent` is implemented here for `doctor` and the harness endpoint, but they get no wizard tile until their adapters exist), the real approvals model (P3; P1 ships the minimal `pending_approval` stub the roadmap allows), the secrets vault's versions, bindings, and rotation (P5; P1 ships the minimal table), Windows service management (the CLI runs in the foreground on Windows and `service` says so), Docker images for Hindsight OS itself (P4), auth and invites (P6).

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it. Never enter `.worktrees/`. Never touch the running dev stack on 3200/4800 or the user's Hindsight on 8888: every verification step that starts services uses `HOS_HOME=$(mktemp -d)` and ports in the 48xx/32xx/543xx/88xx ranges that `doctor` reports free.
- Commit after each task with a plain conventional-commit message (`feat(cli): …`, `feat(server): …`, `feat(web): …`, `docs: …`). Never add a co-author trailer or any AI attribution line.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit. `node:test` for `scripts/*.mjs` and `packages/cli` (the CLI has no vitest; its tests are `node --test` over `tsx`), Vitest for the server and the db package, Jest for the web app.
- Design-system compliance is a correctness requirement: tokens and primitives from `packages/ui` only; `pnpm lint:tokens` must pass (no raw hex, `font-bold`, palette colors, or emoji). One gradient button per view. Buttons name the action. No memory-system wording in any UI string: no "bank", "scope", "tag", "retain", "reflect", "Hindsight" except as the product name.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `consistent-type-imports` are on: declare optional props as `?: X | undefined`, build patch objects with conditional assignment, `import type` for types.
- All web strings come from `apps/web/src/messages/en.json`; the Jest `useTranslations` mock substitutes `{name}` but not ICU plurals.
- Library facts in this plan were verified against `node_modules`, the npm registry, PyPI, the sibling `/Users/christopher/repos/hindsight` checkout, and this machine on 2026-10-19; where a step depends on a fact that could only be verified by running a login, the step says so and records the fixture it needs.
- Baseline test totals on main `44c9847` (run on 2026-10-19): shared 52, db 9, hindsight-client 27 passed + 1 skipped, server 132 passed + 1 skipped, ui 16, web 106, scripts 14. Each task states the totals it expects afterwards **relative to that baseline**; P0 and P2 land first and move the numbers, so what to check per task is the delta each step names, not the absolute figure. **Every absolute figure in this plan is stale** — P0 and P2 moved them far further than the estimates here: after Task 4 the real totals are shared 69, db 12, hindsight-client 32 + 1 skipped, server 338 + 3 skipped, ui 16, web 167, agent-mcp 9, cli 30, scripts 7. Read a step's number as "this many more than before the step", and take the absolute from a run.

---

## What was verified before writing

**Hindsight packaging (the sibling checkout and PyPI).**
- PyPI has `hindsight-api` 1.0.0, a meta-package whose only dependency is `hindsight-api-slim[all]==1.0.0`, and `hindsight-api-slim` 1.0.0 (`requires_python >=3.11`, extras `all`, `embedded-db`, `local-llm`, `local-ml`, `local-onnx`, `oracle`, `test`; `all` = `local-ml` + `local-onnx` + `embedded-db`). The console script is `hindsight-api` (`hindsight_api.main:main`); flags `--host`, `--port` (default 8888, env `HINDSIGHT_API_PORT`), `--log-level`, `--daemon`. `/health` answers 200 when healthy, 503 otherwise.
- `HINDSIGHT_API_DATABASE_URL` defaults to `pg0` (`config.py:1035`): with the `embedded-db` extra (`pg0-embedded>=0.15.2`) Hindsight starts its own embedded Postgres **with pgvector** (`pg0` README: "Zero-config PostgreSQL with pgvector"), data under `~/.pg0/instances/<name>/`; `pg0://<name>:<port>` names the instance and pins the port (`pg0.py:149-200`).
- `DEFAULT_LLM_PROVIDER = "openai"`; providers include `claude-code` (default model `claude-sonnet-4-5-20250929`; uses the `claude-agent-sdk` dependency, which is in the slim package's core dependencies, and the user's existing `claude auth login` credentials, no API key: `hindsight-docs/docs/developer/models.mdx:556-589`) and `openai-codex` (the Codex login). `DEFAULT_EMBEDDINGS_PROVIDER = "local"` and `DEFAULT_RERANKER_PROVIDER = "local"` both need `sentence-transformers` (`local-ml`), which is why the plan pins the meta-package `hindsight-api==1.0.0` rather than the slim package with hand-picked extras. On macOS the slim pyproject pins `litellm<1.92` so a plain `uvx hindsight-api` works on a stock Mac.
- The official image is `ghcr.io/vectorize-io/hindsight:latest` (pg0 data at `/home/hindsight/.pg0`, ports 8888 and 9999, `docker/standalone/Dockerfile` builds with `--extra local-ml --extra embedded-db`).
- This machine: `uv 0.9.3` on PATH, Pythons 3.11/3.12/3.13 available to uv; the uv release asset `https://github.com/astral-sh/uv/releases/download/0.9.3/uv-aarch64-apple-darwin.tar.gz` answers 200 (the pattern is `uv-<arch>-<os>.tar.gz` with `aarch64|x86_64` and `apple-darwin|unknown-linux-gnu`).

**Embedded Postgres (npm).**
- `embedded-postgres` latest is `18.4.0-beta.17` (every release carries a `-beta` tag upstream; Paperclip pins `^18.1.0-beta.16`). It depends on per-platform optional packages (`@embedded-postgres/darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, …, all `18.4.0-beta.17`; the binary arrives as a plain optional dependency, no install script) and exposes `new EmbeddedPostgres({ databaseDir, port, user, password, authMethod, persistent, initdbFlags, postgresFlags, onLog, onError })`, `initialise()`, `start()`, `createDatabase(name)`, `dropDatabase(name)`, `getPgClient()`, `stop()`. The darwin-arm64 tarball (55 MB, 1027 entries) ships 40-odd contrib extensions and **no pgvector** (no `vector.control`), which is what decides the pgvector question below.
- `pg-embed` does not exist on npm (404).

**The published TypeScript client.** `@vectorize-io/hindsight-client@1.0.0` is on npm with `exports` for ESM and CJS and contains every call `packages/hindsight-client/src/real.ts` makes (`createClient`, `createConfig`, `sdk.createOrUpdateBank`, `updateBankConfig`, `deleteBank`, `getBankConfig`, `getAgentStats`, `listMentalModels`, `listDocuments`).

**Coding agents on this machine.**
- `claude` 2.1.269 (`claude --version` prints `2.1.269 (Claude Code)`). `claude auth status` prints JSON: `{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", "configDirectory": "/Users/christopher/.claude", "email": "…", "orgName": "…", "subscriptionType": "max"}`. `claude auth login [--claudeai|--console|--sso]` opens the browser; `claude setup-token` ("Set up a long-lived authentication token (requires Claude subscription)") needs a TTY. On macOS the credential lives in the Keychain item `Claude Code-credentials` (confirmed present; `~/.claude/.credentials.json` absent); on Linux it is `~/.claude/.credentials.json` with `claudeAiOauth.accessToken`. `~/.claude.json` carries a non-secret `oauthAccount` block. `claude --bare` disables OAuth and keychain reads entirely (so the P2 adapter must not use it).
- `codex` 0.145.0: `codex login status` prints `Logged in using ChatGPT`; `~/.codex/auth.json` has `auth_mode`, `OPENAI_API_KEY`, `tokens`; `codex login --with-api-key` reads a key from stdin.
- `opencode` 1.18.5: credentials at `~/.local/share/opencode/auth.json` (absent here; `opencode auth list` prints the count). `gemini` 0.52.0: `~/.gemini/oauth_creds.json` (absent here). `cursor-agent` 2025.09.18: `cursor-agent status` prints an authentication status.
- Paperclip's `claude-local` adapter (read for behaviour only) detects a stored login with `claude auth status` JSON and credential files, drives `claude setup-token` on a PTY with the code written separately from a `\r` after a 150 ms settle, and parses the token from the line `export CLAUDE_CODE_OAUTH_TOKEN=<token>`.

**Hindsight OS on main.** `apps/server` (Hono + zod-openapi, `createApp({ config, deps })`, services per resource, `createTestContext()` over a `hindsight_os_test` database), `packages/db` (Drizzle, `migrate(db)` with `MIGRATIONS_DIR` resolved from `import.meta.url`, `seed(db)` for the operator), `packages/hindsight-client` (`createRealHindsight`, `createFakeHindsight`, `health`), `apps/web` (Next 16.4.2 App Router; `/api/*` is a `next.config.ts` rewrite to `HOS_API_URL`, which is evaluated at build time — see Decisions), `scripts/dev.mjs` (compose Postgres, migrate, check Hindsight, build the linked client, spawn server and web).

## Decisions

**Embedded Postgres: `embedded-postgres@18.4.0-beta.17`, pinned exactly.** It is the package Paperclip proved in the same role, it is the only maintained Node binding to zonky's binaries, the darwin-arm64 build exists at this version, and PostgreSQL 18 is what the binaries track now. The cluster lives at `~/.hindsight-os/<instance>/postgres/`, listens on `127.0.0.1:54330` (configurable; 54329 is Paperclip's default and the two must coexist on one machine), user `hos`, database `hindsight_os`, `initdbFlags: ["--encoding=UTF8", "--locale=C", "--lc-messages=C"]` so the cluster is portable across machines. An existing Postgres is an opt-in: `HOS_DATABASE_URL` in the environment or `database.mode: "external"` in `config.json` skips the embedded cluster; `docker/compose.yaml` stays as the developers' external Postgres.

**pgvector: Hindsight keeps its own store; the control plane does not need pgvector.** zonky's binaries do not ship pgvector and `hindsight_os` tables use no vector column, so the control plane runs on the npm cluster and Hindsight runs on its own `pg0` cluster (`HINDSIGHT_API_DATABASE_URL=pg0://hindsight-os-<instance>:<port>`), which bundles pgvector and is the store Hindsight's own README calls supported on every platform. Two small Postgres processes are the cost; the gain is that `HOS_HINDSIGHT_URL` pointing at an existing Hindsight changes nothing about the control plane's database, and the control plane's database never depends on a Python process. `doctor` reports both data directories and `uninstall --purge` removes both.

**Hindsight packaging: `uvx --from hindsight-api==1.0.0 hindsight-api`, uv bootstrapped by the CLI when absent.** The meta-package is what Hindsight's README installs for bare metal and what its image builds; the slim package with only `embedded-db` would start but fail the first retain because the default embeddings and reranker need `local-ml`. The first start downloads the wheels (several GB on macOS arm64 — `local-ml` pulls torch and sentence-transformers — cached by uv afterwards) and the two local models (about 200 MB, cached under `~/.cache/huggingface`); `onboard` shows a spinner with the download phase and `doctor` reports the cache. `uv` on PATH (≥ 0.9) is used as is; otherwise the CLI downloads the pinned `uv 0.9.3` standalone binary for the platform into `~/.hindsight-os/bin/uv` (no shell installer, no sudo). Python is uv's business (`--python 3.12`). The LLM provider for the bundled Hindsight follows the detected login: `claude-code` when Claude Code is logged in, `openai-codex` when Codex is, else `openai` with `HINDSIGHT_API_LLM_API_KEY` from the instance `.env` (and `doctor` says "memory has no model" with the fix). Fallbacks, in order, when `uvx` cannot run: Docker (`ghcr.io/vectorize-io/hindsight:latest` with a named volume, supervised the same way) when `docker` exists; the sibling source checkout (`HOS_HINDSIGHT_SOURCE_DIR`, `uv run --project`) for developers; otherwise `onboard` stops with the one-line reason. `HOS_HINDSIGHT_URL` set and healthy always wins and nothing is started. The bundled instance binds `127.0.0.1` on the first free port from 8888 upward and records it in `config.json`, so a user's own Hindsight on 8888 is left alone (it is used if healthy, never replaced).

**Config: `~/.hindsight-os/<instance>/config.json`, JSON validated by zod, with `.env` as overrides.** JSON is read natively, validated by the same zod the server uses, and written atomically by `onboard`; TOML or YAML would add a parser for no gain. Precedence when the supervisor assembles each child's environment: process environment > `~/.hindsight-os/<instance>/.env` > `config.json` > defaults. The repository `.env` keeps working for `pnpm dev` because `start --dev` loads it first. `HOS_HOME` relocates the whole tree (tests and `test-drive` use it); `HOS_INSTANCE` names the instance (default `default`).

**Secrets: one generated instance key, AES-256-GCM at rest.** `secrets.key` (32 random bytes, hex, mode 0600) is generated by `onboard`; `company_secrets` stores `v1:<iv>:<tag>:<ciphertext>` per `(company_id, key)`; values are written through `PUT /companies/{id}/secrets/{key}` and read only server-side by adapters. `HOS_SECRETS_KEY_FILE` points the server at the file; `HOS_SECRETS_KEY` (hex) exists for containers. P5 adds versions, bindings, and rotation on top of this table.

**Service manager: launchd LaunchAgent on macOS, systemd user unit on Linux, foreground elsewhere.** Both run `hindsight-os start --instance <id>` under the user's account at login, restart on exit, and log to `~/.hindsight-os/<instance>/logs/`. The executable the unit runs is a managed copy of the CLI at `~/.hindsight-os/bin/hindsight-os` (an `npx` cache path is temporary); `onboard` installs that copy when it installs the service, and `update` replaces it atomically. `linger` on Linux is offered, never forced.

**The supervisor is one Node process; children are child processes.** The server and the web app run as children (bundled `dist/server.js` and the standalone `dist/web/apps/web/server.js`) so a crash in one restarts only that one and each has its own log; Postgres is a child the `embedded-postgres` library owns; Hindsight is a `uvx` child. Restart policy: up to 5 restarts in 60 s, then the supervisor exits non-zero and the service manager applies its own backoff. Shutdown is the reverse order with a 10 s grace per child.

**The web app's API proxy becomes a runtime route handler.** `next.config.ts`'s `rewrites()` bakes `HOS_API_URL` into the build, which cannot work for a published package whose server port is chosen at onboarding. `apps/web/src/app/api/[...path]/route.ts` forwards every method to `process.env.HOS_API_URL` at request time with headers and body streamed through; the rewrite is removed. Same-origin for the browser is preserved, so nothing else in the web app changes.

**Harness detection runs in the server, and the wizard shows one tile per registered adapter.** The server runs on the user's machine, so `GET /api/v1/instance/harnesses` probes PATH and the credential stores there and the CLI's `doctor` calls the same module in-process. Detection reports all five harnesses (`claude_local`, `codex_local`, `opencode_local`, `gemini_local`, `cursor`) with `ready | needs_login | missing`; the wizard renders tiles only for harnesses whose adapter the P2 registry has (`claude_local`, `codex_local` in P1), ordered ready → needs_login → missing with Claude Code first within a group, and pre-selects the first. The other three appear in `doctor` and in the endpoint, not as tiles, because a tile for a harness no adapter can run would be a decision the user cannot act on (standing rule 2).

**"Connect a model" with nothing detected.** The tiles still render (both `missing`) and each shows its one install command (`npm install -g @anthropic-ai/claude-code`, `npm install -g @openai/codex`) with a "Check again" button; the API-key path is on the same card ("Use an API key instead") and is the right path for a machine where the harness is installed but not signed in, or for CI. An API key alone does not make a missing harness usable, and the card says so in one line.

**Claude Code sign-in in-app: `claude setup-token` on a pseudo-terminal, token stored as a company secret.** `claude auth status` decides whether a sign-in is needed at all (most users of Claude Code are already signed in and skip this). When it is needed, the server starts `claude setup-token` under `script` (`/usr/bin/script -q /dev/null claude setup-token` on macOS, `script -qfc 'claude setup-token' /dev/null` on Linux: a PTY without a native module), surfaces the sign-in URL from the stream, accepts the browser code once, writes it and then `\r` after a 150 ms settle (the behaviour Paperclip characterized on the real CLI), parses `CLAUDE_CODE_OAUTH_TOKEN=…` from the success line, and stores it as the company secret `CLAUDE_CODE_OAUTH_TOKEN`, which the `claude_local` adapter injects. The card also says "Or run `claude auth login` in a terminal, then Check again" for users who prefer the CLI. The parser fixture is written from the three lines Paperclip characterized on the real CLI (the authorize URL, `Paste code here if prompted >`, `Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=…`); a live `claude setup-token` run on this machine is optional and operator-run (Task 4 Step 1), because it is the one fact in this plan that could only be re-verified by performing a login.

**Hires by an agent are `pending_approval`; the operator approves or declines in the inbox.** The `agent_status` enum gains `pending_approval`; the agent service sets it whenever the hiring actor is an agent; the inbox lists such agents under "Needs your approval" with Approve (→ `active`) and Decline (→ `retired`, which keeps the audit trail and matches Paperclip's terminated state). P3 replaces this with the approvals model; the two routes keep their paths.

**Idempotent onboarding is one transaction keyed by company.** `company_onboarding` (one row per company) records the CEO, goal, project, and task ids; a second `POST /companies/{id}/onboarding` returns the same ids with `changed: false`. The transaction hires the CEO (role `ceo`, the name from the wizard or "CEO", the title `AGENT_ROLE_TITLES.ceo`, the charter Task 5 writes rendered with the company's name and description, the connected harness; P2 issues the agent API key inside the hire), creates the goal "Get {company} running", the project "Onboarding" (key `ONB`), the task "Getting started" in `todo` assigned to the CEO with the Hindsight-written brief as its description, and posts the deterministic greeting as the CEO's first comment. The assignment is the trigger P2 wakes on.

**`pnpm dev` is `hindsight-os start --dev`.** `scripts/dev.mjs` becomes a one-line shim; `scripts/check-hindsight.mjs` and `scripts/hindsight-dev.sh` are deleted and `pnpm hindsight:check` becomes `hindsight-os doctor --only hindsight`; `scripts/hindsight-client.mjs` and the CI sparse checkout of the sibling repository go away with the `link:`. `scripts/env.mjs` stays (the CLI imports the same defaults) and `scripts/db.mjs` stays for `pnpm db:migrate`.

## File structure for this sub-project

```
hindsight-os/
  package.json                                     scripts dev/hindsight:check rewired; build order
  .env.example                                     reduced to overrides
  README.md                                        rewritten: npx first, developer path second
  .github/workflows/ci.yml                         no sibling checkout; cli tests; clean-HOME verification job
  scripts/
    dev.mjs                                        shim → packages/cli start --dev
    check-hindsight.mjs, hindsight-dev.sh,
    hindsight-client.mjs(+test)                    deleted
    verify-install.mjs                             clean-HOME scripted install (Task 10)
  packages/hindsight-client/package.json           "@vectorize-io/hindsight-client": "1.0.0"
  packages/db/src/migrate.ts                       migrate(db, { dir? })
  packages/db/src/migrate.test.ts                  EXPECTED_TABLES + company_onboarding, company_secrets
  packages/db/src/schema.ts                        + company_secrets, company_onboarding (Task 4); agent_status pending_approval (Task 6)
  packages/db/migrations/0004_p1_onboarding.sql    generated in Task 4 (after P0's 0001/0002 and P2's 0003)
  packages/db/migrations/0005_*.sql                generated in Task 6 for the agent_status value
  packages/cli/
    package.json                                   name "hindsight-os", bin, files: dist
    tsconfig.json, esbuild.config.mjs
    src/index.ts                                   commander program
    src/managed-install.ts (+test)                 the managed copy under <home>/lib/<version>, with embedded-postgres resolved from wherever npm or pnpm put it
    src/home.ts (+test)                            HOS_HOME, instance paths
    src/config.ts (+test)                          config.json schema, read/write, env assembly
    src/secrets-key.ts (+test)                     ensureSecretsKey
    src/ports.ts (+test)                           free-port probing
    src/postgres.ts (+test)                        embedded cluster lifecycle
    src/uv.ts (+test)                              ensureUv (PATH or pinned download)
    src/hindsight.ts (+test)                       ensureHindsight: external | uvx | docker | source
    src/supervisor.ts (+test)                      children, health, restart, shutdown
    src/service-manager.ts (+test)                 launchd / systemd units
    src/browser.ts                                 openUrl
    src/commands/{onboard,start,stop,service,update,uninstall,doctor,test-drive}.ts (+tests)
    src/checks/*.ts (+test)                        doctor checks, one file each
    test/helpers.ts                                temp HOME, fake exec
  apps/server/src/
    config.ts                                      + HOS_SECRETS_KEY_FILE | HOS_SECRETS_KEY, HOS_INSTANCE_DIR
    app.ts                                         + secrets, onboarding, approval routes; createServices builds the new services
    crypto/secret-box.ts (+test)                   AES-256-GCM
    services/harnesses.ts (+test)                  probes only the coding agents no adapter can run yet; P2's registry answers for the rest
    services/claude-login.ts (+test)               setup-token session
    services/secrets.ts (+test)                    company secrets
    services/onboarding.ts (+test)                 the transaction
    services/agents.ts                             hire-by-agent → pending_approval; approve/decline
    services/inbox.ts                              + hires
    routes/harnesses.ts (+test)                    P2's file: GET /instance/harnesses gains the detect-only harnesses, plus the four login paths
    routes/secrets.ts (+test)
    routes/onboarding.ts (+test)
    routes/agents.ts                               + approve, decline
    onboarding/assets/{ceo-charter.md,first-task.md,greeting.md}
    onboarding/assets.ts (+test)                   loads and renders the three files
  packages/shared/src/api/{instance,secrets,onboarding}.ts (+tests); inbox.ts, agents.ts extended
  apps/web/
    next.config.ts                                 rewrite removed; output "standalone"
    src/app/api/[...path]/route.ts (+test)         runtime proxy
    src/app/[locale]/page.tsx (+test)              first run → /onboarding
    src/app/[locale]/onboarding/page.tsx
    src/components/onboarding/{wizard,step-organization,step-connect,harness-tile,claude-sign-in,step-review,stepper}.tsx (+tests)
    src/components/inbox/inbox-page.tsx (+test)    Approve / Decline
    src/lib/api/{instance,secrets,onboarding}.ts
    src/messages/en.json                           + onboarding, inbox.hires namespaces
```

---

### Task 1: Publishable foundations — the npm client, the `packages/cli` scaffold, instance paths and config, the runtime API proxy

**Files:**
- Modify: `package.json` (root), `packages/hindsight-client/package.json`, `packages/db/src/migrate.ts`, `packages/db/src/index.ts`, `apps/web/next.config.ts`, `apps/server/src/config.ts`, `.github/workflows/ci.yml`
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/esbuild.config.mjs`, `packages/cli/src/index.ts`, `packages/cli/src/home.ts`, `packages/cli/src/config.ts`, `packages/cli/src/secrets-key.ts`, `packages/cli/src/ports.ts`, `packages/cli/test/helpers.ts`, `apps/web/src/app/api/[...path]/route.ts`
- Test: `packages/cli/src/home.test.ts`, `packages/cli/src/config.test.ts`, `packages/cli/src/secrets-key.test.ts`, `packages/cli/src/ports.test.ts`, `apps/web/src/app/api/[...path]/route.test.ts`
- Delete: `scripts/hindsight-client.mjs`, `scripts/hindsight-client.test.mjs`

- [x] **Step 1: Replace the `link:` with the published client**

In `packages/hindsight-client/package.json` change the dependency line to `"@vectorize-io/hindsight-client": "1.0.0"` (exact), then:

```bash
pnpm install
pnpm --filter @hindsight-os/hindsight-client typecheck && pnpm --filter @hindsight-os/hindsight-client test
```
Expected: `pnpm-lock.yaml` records `@vectorize-io/hindsight-client@1.0.0` from the registry; typecheck passes (the generated SDK in 1.0.0 carries the same operation ids `real.ts` calls); `27 passed | 1 skipped`.

Delete `scripts/hindsight-client.mjs` and `scripts/hindsight-client.test.mjs`; remove the "Checking the Hindsight TypeScript client" block from `scripts/dev.mjs` (the whole file is replaced in Task 2; for now delete lines 47–53: the `console.log`, the `try { sh("node scripts/hindsight-client.mjs"); }`, and its `catch`). In `.github/workflows/ci.yml` delete the two "Fetch the Hindsight TypeScript client" steps, the two cache steps, the two `node scripts/hindsight-client.mjs` steps, and the `HINDSIGHT_REPO`/`HINDSIGHT_REF` env block.

```bash
pnpm test:scripts
```
Expected: `# tests 7`, `# pass 7` (the seven hindsight-client script tests are gone; `env.test.mjs` and `check-design-tokens.test.mjs` remain).

- [x] **Step 2: Let migrations run from a copied directory**

`packages/db/src/migrate.ts`:
```ts
import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import type { Database } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export interface MigrateOptions {
  /** Where the SQL files live. The CLI bundle ships them under dist/migrations and passes that path; everything else uses the package's own directory. */
  dir?: string | undefined;
}

/** Applies every pending migration. Drizzle keeps its journal in `drizzle.__drizzle_migrations`. */
export async function migrate(db: Database, options: MigrateOptions = {}): Promise<void> {
  await runMigrations(db, { migrationsFolder: options.dir ?? MIGRATIONS_DIR });
}
```
`packages/db/src/index.ts`: change the migrate export line to `export { migrate, MIGRATIONS_DIR, type MigrateOptions } from "./migrate";`.

```bash
pnpm --filter @hindsight-os/db test
```
Expected: `9 passed`.

- [x] **Step 3: Create the CLI package**

Root `package.json`: add `"test:cli": "pnpm --filter hindsight-os test"` to `scripts` as a shortcut. `check` does not change: it already runs `pnpm test` (`pnpm -r --if-present test`), which covers the new package.

`packages/cli/package.json`:
```json
{
  "name": "hindsight-os",
  "version": "0.1.0",
  "description": "Hindsight OS: a company of AI agents on your machine. One command to install, onboard, and run.",
  "license": "MIT",
  "type": "module",
  "bin": { "hindsight-os": "./dist/index.js" },
  "files": ["dist"],
  "engines": { "node": ">=22.19.0" },
  "publishConfig": { "access": "public" },
  "scripts": {
    "dev": "tsx src/index.ts",
    "build": "node esbuild.config.mjs",
    "typecheck": "tsc --noEmit",
    "test": "node --import tsx --test \"src/**/*.test.ts\""
  },
  "dependencies": {
    "embedded-postgres": "18.4.0-beta.17"
  },
  "devDependencies": {
    "@clack/prompts": "1.8.1",
    "@hindsight-os/agent-mcp": "workspace:*",
    "@hindsight-os/db": "workspace:*",
    "@hindsight-os/hindsight-client": "workspace:*",
    "@hindsight-os/server": "workspace:*",
    "@hindsight-os/shared": "workspace:*",
    "@types/node": "^24.10.0",
    "commander": "15.0.0",
    "esbuild": "0.28.2",
    "picocolors": "1.1.1",
    "postgres": "^3.4.9",
    "tsx": "^4.23.15",
    "typescript": "^5.9.3",
    "zod": "^4.6.7"
  }
}
```
Everything except `embedded-postgres` is bundled by esbuild, which is why it sits in `devDependencies`: the published package installs only `embedded-postgres` and its platform binary. (`@hindsight-os/agent-mcp` is P2 Task 12's package; add the line when it is on main.)

`packages/cli/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["node"], "lib": ["ES2022", "DOM"], "noEmit": true },
  "include": ["src", "test", "esbuild.config.mjs"]
}
```

`packages/cli/esbuild.config.mjs`:
```js
// Three bundles: the CLI (dist/index.js), the API server (dist/server.js), and the agents' stdio MCP server
// (dist/agent-mcp.js, from P2's packages/agent-mcp; the adapters spawn it through HOS_AGENT_MCP_BIN). The Next.js
// standalone build and the SQL migrations are copied next to them so `npx hindsight-os` needs nothing from the
// workspace. Run after `pnpm --filter @hindsight-os/web build` (Task 2 wires both into `pnpm build`).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  logLevel: "info",
  // embedded-postgres resolves its platform binary package at runtime with require(); it must stay a real dependency.
  external: ["embedded-postgres", "@embedded-postgres/*"],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
};

await build({ ...common, entryPoints: [join(here, "src/index.ts")], outfile: join(dist, "index.js"), banner: { js: `#!/usr/bin/env node\n${common.banner.js}` } });
await build({ ...common, entryPoints: [join(root, "apps/server/src/index.ts")], outfile: join(dist, "server.js") });
const agentMcp = join(root, "packages/agent-mcp/src/stdio.ts");
if (existsSync(agentMcp)) await build({ ...common, entryPoints: [agentMcp], outfile: join(dist, "agent-mcp.js") });
else console.warn("packages/agent-mcp is missing (P2 Task 12): dist/agent-mcp.js is not built and agents cannot load their tools.");

cpSync(join(root, "packages/db/migrations"), join(dist, "migrations"), { recursive: true });

const standalone = join(root, "apps/web/.next/standalone");
if (existsSync(standalone)) {
  cpSync(standalone, join(dist, "web"), { recursive: true });
  cpSync(join(root, "apps/web/.next/static"), join(dist, "web/apps/web/.next/static"), { recursive: true });
  if (existsSync(join(root, "apps/web/public"))) cpSync(join(root, "apps/web/public"), join(dist, "web/apps/web/public"), { recursive: true });
} else {
  console.warn("apps/web/.next/standalone is missing: run `pnpm --filter @hindsight-os/web build` first. The CLI bundle will refuse to start the web app.");
}
```

`packages/cli/test/helpers.ts`:
```ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A throwaway HOS_HOME for one test. Call `cleanup()` in `after`. */
export function tempHome(): { home: string; cleanup(): void } {
  const home = mkdtempSync(join(tmpdir(), "hos-home-"));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (file: string, args: readonly string[], options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }) => Promise<ExecResult>;

/** A scripted `exec`: the key is `${file} ${args.join(" ")}`; a missing key resolves `{ code: 127 }` like a missing binary. */
export function fakeExec(table: Record<string, Partial<ExecResult> | Error>): Exec & { calls: string[] } {
  const calls: string[] = [];
  const exec: Exec = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    const entry = table[key];
    if (entry instanceof Error) throw entry;
    if (!entry) return { code: 127, stdout: "", stderr: `${file}: not found` };
    return { code: 0, stdout: "", stderr: "", ...entry };
  };
  return Object.assign(exec, { calls });
}
```

- [x] **Step 4: Write the failing tests for home, config, secrets key, and ports**

`packages/cli/src/home.test.ts`:
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { instancePaths, resolveHome, resolveInstanceId } from "./home";

test("the home defaults to ~/.hindsight-os and HOS_HOME overrides it", () => {
  assert.equal(resolveHome({ HOME: "/Users/x" }), "/Users/x/.hindsight-os");
  assert.equal(resolveHome({ HOME: "/Users/x", HOS_HOME: "/tmp/h" }), "/tmp/h");
  assert.equal(resolveHome({ HOME: "/Users/x", HOS_HOME: "~/elsewhere" }), "/Users/x/elsewhere");
});

test("the instance id defaults to 'default' and must be a slug", () => {
  assert.equal(resolveInstanceId({}), "default");
  assert.equal(resolveInstanceId({ HOS_INSTANCE: "work" }), "work");
  assert.equal(resolveInstanceId({}, "lab-2"), "lab-2");
  assert.throws(() => resolveInstanceId({}, "Not Ok"), /instance id/);
});

test("instancePaths lays out one directory per instance plus the shared bin", () => {
  const p = instancePaths("/tmp/h", "default");
  assert.deepEqual(p, {
    home: "/tmp/h",
    bin: join("/tmp/h", "bin"),
    managedCli: join("/tmp/h", "bin", "hindsight-os"),
    uv: join("/tmp/h", "bin", "uv"),
    instanceId: "default",
    root: join("/tmp/h", "default"),
    config: join("/tmp/h", "default", "config.json"),
    envFile: join("/tmp/h", "default", ".env"),
    secretsKey: join("/tmp/h", "default", "secrets.key"),
    postgres: join("/tmp/h", "default", "postgres"),
    logs: join("/tmp/h", "default", "logs"),
    run: join("/tmp/h", "default", "run"),
    pidFile: join("/tmp/h", "default", "run", "supervisor.pid"),
    stateFile: join("/tmp/h", "default", "run", "state.json"),
  });
});
```

`packages/cli/src/config.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "../test/helpers";
import { childEnv, defaultConfig, readConfig, writeConfig } from "./config";
import { instancePaths } from "./home";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

test("defaultConfig is embedded Postgres, managed Hindsight, loopback ports", () => {
  const c = defaultConfig("default");
  assert.equal(c.version, 1);
  assert.deepEqual(c.server, { port: 4800 });
  assert.deepEqual(c.web, { port: 3200 });
  assert.deepEqual(c.database, { mode: "embedded", port: 54330 });
  assert.deepEqual(c.hindsight, { mode: "managed", port: 8888, package: "hindsight-api==1.0.0", llmProvider: "openai", pg0Instance: "hindsight-os-default", pg0Port: 54331 });
});

test("writeConfig creates the instance directory and readConfig validates what it reads back", () => {
  writeConfig(paths, defaultConfig("default"));
  assert.ok(existsSync(paths.config));
  const raw = JSON.parse(readFileSync(paths.config, "utf8"));
  assert.equal(typeof raw.updatedAt, "string");
  assert.equal(readConfig(paths)?.database.mode, "embedded");
  assert.equal(readConfig(instancePaths(home, "other")), null);
  writeFileSync(paths.config, "{ \"version\": 1 }");
  assert.throws(() => readConfig(paths), /config\.json/);
});

test("childEnv maps the config to HOS_* variables and lets .env and the process environment override it", () => {
  const config = { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, port: 8890 } };
  writeFileSync(paths.envFile, "HOS_LOG_LEVEL=debug\nHINDSIGHT_API_LLM_API_KEY=sk-test\n");
  const env = childEnv(paths, config, { PATH: "/usr/bin", HOS_LOG_LEVEL: "warn" });
  assert.equal(env.HOS_SERVER_PORT, "4800");
  assert.equal(env.HOS_WEB_PORT, "3200");
  assert.equal(env.PORT, "3200");
  assert.equal(env.HOS_API_URL, "http://127.0.0.1:4800");
  assert.equal(env.HOS_DATABASE_URL, "postgresql://hos:hos@127.0.0.1:54330/hindsight_os");
  assert.equal(env.HOS_HINDSIGHT_URL, "http://127.0.0.1:8890");
  assert.equal(env.HOS_HINDSIGHT_MODE, "real");
  assert.equal(env.HOS_SECRETS_KEY_FILE, paths.secretsKey);
  assert.equal(env.HOS_INSTANCE_DIR, paths.root);
  assert.equal(env.HOS_MIGRATIONS_DIR, undefined);
  assert.equal(env.HOS_LOG_LEVEL, "warn", "the process environment wins over .env");
  assert.equal(env.HINDSIGHT_API_LLM_API_KEY, "sk-test");
  assert.equal(env.PATH, join(home, "bin") + ":/usr/bin");
});

test("childEnv honours an external database and an external Hindsight", () => {
  const config = {
    ...defaultConfig("default"),
    database: { mode: "external" as const, url: "postgresql://u:p@db.local:5432/hos" },
    hindsight: { ...defaultConfig("default").hindsight, mode: "external" as const, url: "http://memory.local:8888" },
  };
  const env = childEnv(paths, config, {});
  assert.equal(env.HOS_DATABASE_URL, "postgresql://u:p@db.local:5432/hos");
  assert.equal(env.HOS_HINDSIGHT_URL, "http://memory.local:8888");
});
```

`packages/cli/src/secrets-key.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { ensureSecretsKey } from "./secrets-key";

const { home, cleanup } = tempHome();
after(cleanup);

test("ensureSecretsKey writes 32 random bytes as hex with mode 0600 once and keeps it afterwards", () => {
  const paths = instancePaths(home, "default");
  const first = ensureSecretsKey(paths);
  assert.equal(first.created, true);
  const hex = readFileSync(paths.secretsKey, "utf8").trim();
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(statSync(paths.secretsKey).mode & 0o777, 0o600);
  const second = ensureSecretsKey(paths);
  assert.equal(second.created, false);
  assert.equal(readFileSync(paths.secretsKey, "utf8").trim(), hex);
});
```

`packages/cli/src/ports.test.ts`:
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { findFreePort, isPortFree } from "./ports";

test("isPortFree is false while something listens and true after it closes", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  assert.equal(await isPortFree(port), false);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.equal(await isPortFree(port), true);
});

test("findFreePort starts at the preferred port and walks upward", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const taken = (server.address() as { port: number }).port;
  const found = await findFreePort(taken, 5);
  assert.notEqual(found, taken);
  assert.ok(found > taken && found <= taken + 5);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
```

```bash
pnpm install && pnpm --filter hindsight-os test
```
Expected: four files fail with `Cannot find module './home'` (and the siblings).

- [x] **Step 5: Implement home, config, secrets key, ports**

`packages/cli/src/home.ts`:
```ts
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const INSTANCE_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** `~/.hindsight-os`, or HOS_HOME (with `~/` expanded). Every instance, the managed CLI copy, and uv live under it. */
export function resolveHome(env: NodeJS.ProcessEnv = process.env): string {
  const userHome = env.HOME ?? homedir();
  const raw = env.HOS_HOME?.trim();
  if (!raw) return join(userHome, ".hindsight-os");
  return resolve(raw.startsWith("~/") ? join(userHome, raw.slice(2)) : raw);
}

/** `default`, or HOS_INSTANCE, or the explicit `--instance`; a slug so it can name files, a launchd label, and a pg0 instance. */
export function resolveInstanceId(env: NodeJS.ProcessEnv = process.env, explicit?: string): string {
  const id = explicit?.trim() || env.HOS_INSTANCE?.trim() || "default";
  if (!INSTANCE_ID.test(id)) throw new Error(`Invalid instance id "${id}": use lowercase letters, digits, and dashes (max 40).`);
  return id;
}

export interface InstancePaths {
  home: string;
  bin: string;
  managedCli: string;
  uv: string;
  instanceId: string;
  root: string;
  config: string;
  envFile: string;
  secretsKey: string;
  postgres: string;
  logs: string;
  run: string;
  pidFile: string;
  stateFile: string;
}

export function instancePaths(home: string, instanceId: string): InstancePaths {
  const root = join(home, instanceId);
  const bin = join(home, "bin");
  return {
    home,
    bin,
    managedCli: join(bin, "hindsight-os"),
    uv: join(bin, "uv"),
    instanceId,
    root,
    config: join(root, "config.json"),
    envFile: join(root, ".env"),
    secretsKey: join(root, "secrets.key"),
    postgres: join(root, "postgres"),
    logs: join(root, "logs"),
    run: join(root, "run"),
    pidFile: join(root, "run", "supervisor.pid"),
    stateFile: join(root, "run", "state.json"),
  };
}

/** The paths for the current process: HOS_HOME / HOS_INSTANCE / `--instance`. */
export function currentPaths(explicitInstance?: string, env: NodeJS.ProcessEnv = process.env): InstancePaths {
  return instancePaths(resolveHome(env), resolveInstanceId(env, explicitInstance));
}
```

`packages/cli/src/config.ts`:
```ts
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { InstancePaths } from "./home";

const Port = z.number().int().min(1).max(65535);

export const HindsightLlmProvider = z.enum(["claude-code", "openai-codex", "openai", "anthropic", "gemini", "ollama"]);
export type HindsightLlmProvider = z.infer<typeof HindsightLlmProvider>;

export const InstanceConfig = z.object({
  version: z.literal(1),
  instanceId: z.string(),
  updatedAt: z.iso.datetime().optional(),
  server: z.object({ port: Port }),
  web: z.object({ port: Port }),
  database: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("embedded"), port: Port }),
    z.object({ mode: z.literal("external"), url: z.url() }),
  ]),
  hindsight: z.object({
    /** managed: the CLI starts `hindsight-api` and supervises it; external: HOS_HINDSIGHT_URL / url is used as is; fake: the in-memory client (tests, CI). */
    mode: z.enum(["managed", "external", "fake"]),
    url: z.url().optional(),
    port: Port,
    package: z.string().min(1),
    llmProvider: HindsightLlmProvider,
    pg0Instance: z.string().min(1),
    /** The port of Hindsight's own pg0 cluster; `onboard` picks the first free port above the control plane's (Task 8). */
    pg0Port: Port,
    /** Set by ensureHindsight when uvx was unusable: "docker" or "source". */
    runner: z.enum(["uvx", "docker", "source"]).optional(),
  }),
});
export type InstanceConfig = z.infer<typeof InstanceConfig>;

export function defaultConfig(instanceId: string): InstanceConfig {
  return {
    version: 1,
    instanceId,
    server: { port: 4800 },
    web: { port: 3200 },
    database: { mode: "embedded", port: 54330 },
    hindsight: { mode: "managed", port: 8888, package: "hindsight-api==1.0.0", llmProvider: "openai", pg0Instance: `hindsight-os-${instanceId}`, pg0Port: 54331 },
  };
}

/** Null when there is no config yet; throws with the file name when the file exists but is not valid. */
export function readConfig(paths: InstancePaths): InstanceConfig | null {
  if (!existsSync(paths.config)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(paths.config, "utf8"));
  } catch (err) {
    throw new Error(`${paths.config} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const parsed = InstanceConfig.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`${paths.config} is invalid. Fix these fields or run \`hindsight-os onboard --repair\`:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

/** Atomic write (temp file + rename) so a crash never leaves a half-written config. */
export function writeConfig(paths: InstancePaths, config: InstanceConfig): void {
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const body = `${JSON.stringify({ ...config, updatedAt: new Date().toISOString() }, null, 2)}\n`;
  const tmp = `${paths.config}.tmp-${process.pid}`;
  writeFileSync(tmp, body, { mode: 0o600 });
  renameSync(tmp, paths.config);
}

/** KEY=value lines only (the same dialect scripts/env.mjs reads); later lines do not override earlier ones. */
export function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && out[m[1]!] === undefined) out[m[1]!] = m[2]!;
  }
  return out;
}

export function databaseUrl(config: InstanceConfig): string {
  return config.database.mode === "external" ? config.database.url : `postgresql://hos:hos@127.0.0.1:${config.database.port}/hindsight_os`;
}

export function hindsightUrl(config: InstanceConfig): string {
  return config.hindsight.url ?? `http://127.0.0.1:${config.hindsight.port}`;
}

/**
 * The environment every child (server, web, Hindsight) receives. Precedence: the process environment, then the
 * instance .env, then config.json, then defaults. `bin/` goes first on PATH so a downloaded uv is found.
 */
export function childEnv(paths: InstancePaths, config: InstanceConfig, processEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const fromConfig: Record<string, string> = {
    HOS_INSTANCE_DIR: paths.root,
    HOS_SERVER_PORT: String(config.server.port),
    HOS_WEB_PORT: String(config.web.port),
    // PORT and HOSTNAME are the web server's own and are pinned on that child in commands/start.ts. HOSTNAME must be
    // `localhost`: Next writes the host it was given into the URLs it builds for itself and its own parser rewrites a
    // loopback address to that name, so `127.0.0.1` makes every next-intl rewrite look like a rewrite to another
    // server and every page answers 307 to itself. The child is started with --dns-result-order=ipv4first so the
    // name still binds 127.0.0.1, which is the address this command probes and prints.
    HOS_API_URL: `http://127.0.0.1:${config.server.port}`,
    HOS_DATABASE_URL: databaseUrl(config),
    HOS_HINDSIGHT_URL: hindsightUrl(config),
    HOS_HINDSIGHT_MODE: config.hindsight.mode === "fake" ? "fake" : "real",
    HOS_SECRETS_KEY_FILE: paths.secretsKey,
  };
  const merged: Record<string, string> = { ...fromConfig, ...readEnvFile(paths.envFile) };
  for (const [k, v] of Object.entries(processEnv)) if (v !== undefined) merged[k] = v;
  merged.PATH = [paths.bin, merged.PATH ?? ""].filter(Boolean).join(":");
  return merged;
}
```

`packages/cli/src/secrets-key.ts`:
```ts
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { InstancePaths } from "./home";

/** The instance key that encrypts company secrets at rest (apps/server/src/crypto/secret-box.ts). Generated once; never rotated by P1. */
export function ensureSecretsKey(paths: InstancePaths): { created: boolean; path: string } {
  if (existsSync(paths.secretsKey)) return { created: false, path: paths.secretsKey };
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  writeFileSync(paths.secretsKey, `${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  return { created: true, path: paths.secretsKey };
}
```

`packages/cli/src/ports.ts`:
```ts
import { createServer } from "node:net";

export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** The preferred port when free, else the first free one above it within `span`. */
export async function findFreePort(preferred: number, span = 100): Promise<number> {
  for (let port = preferred; port <= preferred + span; port += 1) if (await isPortFree(port)) return port;
  throw new Error(`No free port between ${preferred} and ${preferred + span}.`);
}
```

`packages/cli/src/index.ts` (the program; commands are registered by later tasks):
```ts
import { Command } from "commander";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

export function buildProgram(): Command {
  const program = new Command("hindsight-os")
    .description("Hindsight OS: a company of AI agents on your machine.")
    .version(version)
    .option("-i, --instance <id>", "instance id (default: default, or HOS_INSTANCE)");
  return program;
}

const program = buildProgram();
program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
```

```bash
pnpm --filter hindsight-os test && pnpm --filter hindsight-os typecheck && pnpm --filter hindsight-os dev -- --version
```
Expected: `# pass 9`, typecheck clean, `0.1.0`.

- [x] **Step 6: The runtime API proxy and standalone output in the web app**

Test first, `apps/web/src/app/api/[...path]/route.test.ts`:
```ts
/** @jest-environment node */
import { GET, POST, proxyTarget } from "./route";

describe("API proxy", () => {
  const originalEnv = process.env.HOS_API_URL;
  afterEach(() => {
    process.env.HOS_API_URL = originalEnv;
  });

  it("targets HOS_API_URL at request time, keeping path and query", () => {
    process.env.HOS_API_URL = "http://127.0.0.1:4812/";
    expect(proxyTarget(new URL("http://localhost:3200/api/v1/companies?limit=2"))).toBe("http://127.0.0.1:4812/api/v1/companies?limit=2");
  });

  it("forwards method, headers, and body and returns the upstream status and body", async () => {
    process.env.HOS_API_URL = "http://api.test";
    const upstream = jest.fn(async (url: string, init: RequestInit) => new Response(JSON.stringify({ url, method: init.method, body: init.body ? await new Response(init.body as BodyInit).text() : null, ct: (init.headers as Headers).get("content-type") }), { status: 201, headers: { "content-type": "application/json", "x-request-id": "r1" } }));
    global.fetch = upstream as unknown as typeof fetch;
    const req = new Request("http://localhost:3200/api/v1/companies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Acme" }) });
    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(res.headers.get("x-request-id")).toBe("r1");
    expect(await res.json()).toEqual({ url: "http://api.test/api/v1/companies", method: "POST", body: '{"name":"Acme"}', ct: "application/json" });
  });

  it("answers 502 with the API error shape when the server is unreachable", async () => {
    process.env.HOS_API_URL = "http://api.test";
    global.fetch = jest.fn(async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const res = await GET(new Request("http://localhost:3200/api/v1/health"));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { code: "api_unreachable" } });
  });
});
```

`apps/web/src/app/api/[...path]/route.ts`:
```ts
/**
 * Same-origin proxy for the API. Replaces the next.config.ts rewrite, which bakes HOS_API_URL into the build; the
 * published CLI chooses the server port at onboarding, so the target has to be read per request.
 */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host"]);

export function proxyTarget(url: URL): string {
  const base = (process.env.HOS_API_URL ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
  return `${base}${url.pathname}${url.search}`;
}

async function proxy(req: Request): Promise<Response> {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = { method: req.method, headers, redirect: "manual", cache: "no-store" };
  if (hasBody) {
    init.body = req.body;
    init.duplex = "half";
  }
  let upstream: Response;
  try {
    upstream = await fetch(proxyTarget(new URL(req.url)), init);
  } catch {
    return Response.json({ error: { code: "api_unreachable", message: "The API is unreachable", requestId: "proxy" } }, { status: 502 });
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== "content-encoding") out.set(key, value);
  });
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const dynamic = "force-dynamic";
```

`apps/web/next.config.ts`: remove the `apiUrl` constant and the `rewrites()` method, and add `output: "standalone",` to `nextConfig`. Add `"api_unreachable"` to `ApiErrorCode` in `packages/shared/src/api/errors.ts` (same union as `"network"` handling: `apps/web/src/lib/api/client.ts` already treats any non-2xx with the error body as an `ApiClientError`; `useErrorToast` shows its message; `hindsight-banner.tsx` treats a 502 health response as "API unreachable" — check its test still passes).

```bash
pnpm --filter @hindsight-os/web test -- route && pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/shared test
```
Expected: the proxy's 3 tests pass; web `Tests: 109 passed`; shared `52 passed`.

- [x] **Step 7: Build once end to end and commit**

```bash
pnpm --filter @hindsight-os/web build && pnpm --filter hindsight-os build && ls packages/cli/dist && node packages/cli/dist/index.js --version
```
Expected: `next build` prints the route table including `ƒ /api/[...path]`; `dist/` contains `index.js`, `server.js`, `agent-mcp.js` (once P2's `packages/agent-mcp` is on main; the warning otherwise), `migrations/`, `web/`; the version prints `0.1.0`. Add `packages/cli/dist/` to `.gitignore` (the `dist/` pattern already covers it).

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(cli): hindsight-os package scaffold, instance config, runtime API proxy, published Hindsight client"
```
Expected after this task: shared 52, db 9, hindsight-client 27 + 1 skipped, server 132 + 1 skipped, ui 16, web 109, scripts 7, cli 9.

---

### Task 2: Embedded Postgres, migrations, the supervisor, and `start --dev` as the one developer path

**Files:**
- Create: `packages/cli/src/postgres.ts`, `packages/cli/src/supervisor.ts`, `packages/cli/src/logs.ts`, `packages/cli/src/commands/start.ts`, `packages/cli/src/commands/stop.ts`, `packages/cli/src/migrate.ts`
- Test: `packages/cli/src/postgres.test.ts`, `packages/cli/src/supervisor.test.ts`, `packages/cli/src/migrate.test.ts`
- Modify: `packages/cli/src/index.ts`, `scripts/dev.mjs`, `package.json` (root scripts), `apps/server/src/config.ts`

- [x] **Step 1: Failing tests for the cluster and the supervisor**

`packages/cli/src/postgres.test.ts` (it really starts a cluster; 20–40 s the first time while `initdb` runs):
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { findFreePort } from "./ports";
import { EmbeddedCluster } from "./postgres";

const { home, cleanup } = tempHome();
after(cleanup);

test("initialises a cluster on first start, creates hindsight_os, and is idempotent on the second start", async () => {
  const paths = instancePaths(home, "default");
  const port = await findFreePort(54400);
  const cluster = new EmbeddedCluster({ dataDir: paths.postgres, port, log: () => {} });
  const first = await cluster.start();
  assert.equal(first.initialised, true);
  assert.ok(existsSync(join(paths.postgres, "PG_VERSION")));
  const sql = postgres(cluster.url("hindsight_os"), { max: 1 });
  const [row] = await sql`select current_database() as db`;
  assert.equal(row?.db, "hindsight_os");
  await sql.end();
  await cluster.stop();
  const second = await cluster.start();
  assert.equal(second.initialised, false);
  await cluster.stop();
});
```

`packages/cli/src/supervisor.test.ts` (children are tiny `node -e` scripts):
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { Supervisor, type ChildSpec } from "./supervisor";

const node = process.execPath;
const sleeper = (name: string, ms = 10_000): ChildSpec => ({ name, command: node, args: ["-e", `setTimeout(()=>{}, ${ms})`], ready: async () => true });

test("starts children in order, reports them running, and stops them in reverse", async () => {
  const order: string[] = [];
  const sup = new Supervisor({ log: (line) => order.push(line) });
  await sup.start([sleeper("a"), sleeper("b")]);
  assert.deepEqual(sup.status().map((c) => [c.name, c.state]), [["a", "running"], ["b", "running"]]);
  await sup.stop();
  assert.deepEqual(sup.status().map((c) => c.state), ["stopped", "stopped"]);
  const stops = order.filter((l) => l.includes("stopping"));
  assert.deepEqual(stops.map((l) => l.split(" ")[1]), ["b", "a"]);
});

test("restarts a child that exits and gives up after the restart budget", async () => {
  const sup = new Supervisor({ log: () => {}, restartBudget: { count: 2, windowMs: 60_000 }, restartDelayMs: 10 });
  const flaky: ChildSpec = { name: "flaky", command: node, args: ["-e", "process.exit(3)"], ready: async () => true };
  const gaveUp = new Promise<string>((resolve) => sup.once("gave-up", resolve));
  await sup.start([flaky]);
  assert.equal(await gaveUp, "flaky");
  assert.equal(sup.status()[0]?.state, "failed");
  assert.ok((sup.status()[0]?.restarts ?? 0) >= 2);
  await sup.stop();
});

test("a child whose readiness check never passes fails start()", async () => {
  const sup = new Supervisor({ log: () => {} });
  const never: ChildSpec = { ...sleeper("never"), ready: async () => false, readyTimeoutMs: 200 };
  await assert.rejects(sup.start([never]), /never.*not ready within/);
  await sup.stop();
});
```

`packages/cli/src/migrate.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { migrateAndSeed } from "./migrate";
import { findFreePort } from "./ports";
import { EmbeddedCluster } from "./postgres";

const { home, cleanup } = tempHome();
after(cleanup);

test("migrateAndSeed applies the migrations and seeds the operator against a fresh cluster", async () => {
  const cluster = new EmbeddedCluster({ dataDir: instancePaths(home, "default").postgres, port: await findFreePort(54450), log: () => {} });
  await cluster.start();
  try {
    const result = await migrateAndSeed(cluster.url("hindsight_os"));
    assert.equal(result.operatorCreated, true);
    const sql = postgres(cluster.url("hindsight_os"), { max: 1 });
    const [row] = await sql`select count(*)::int as n from hindsight_os.users`;
    assert.equal(row?.n, 1);
    await sql.end();
    assert.equal((await migrateAndSeed(cluster.url("hindsight_os"))).operatorCreated, false);
  } finally {
    await cluster.stop();
  }
});
```

```bash
pnpm --filter hindsight-os test
```
Expected: the three new files fail on missing modules.

- [x] **Step 2: The cluster**

`packages/cli/src/postgres.ts`:
```ts
import EmbeddedPostgres from "embedded-postgres";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export interface ClusterOptions {
  dataDir: string;
  port: number;
  log: (line: string) => void;
}

/**
 * The control plane's own Postgres: embedded-postgres (zonky binaries) at `~/.hindsight-os/<instance>/postgres`.
 * No pgvector here on purpose: Hindsight keeps its own pg0 store (see the plan's Decisions).
 */
export class EmbeddedCluster {
  private readonly pg: EmbeddedPostgres;
  private running = false;

  constructor(private readonly options: ClusterOptions) {
    this.pg = new EmbeddedPostgres({
      databaseDir: options.dataDir,
      port: options.port,
      user: "hos",
      password: "hos",
      authMethod: "password",
      persistent: true,
      // A fixed encoding and locale make the cluster portable between machines and identical to docker/compose.yaml.
      initdbFlags: ["--encoding=UTF8", "--locale=C", "--lc-messages=C"],
      onLog: (message) => options.log(`[postgres] ${String(message).trimEnd()}`),
      onError: (message) => options.log(`[postgres] ${message instanceof Error ? message.message : String(message).trimEnd()}`),
    });
  }

  url(database: string): string {
    return `postgresql://hos:hos@127.0.0.1:${this.options.port}/${database}`;
  }

  /** initdb when the directory has no cluster yet, then start, then make sure hindsight_os exists. */
  async start(): Promise<{ initialised: boolean }> {
    const initialised = !existsSync(join(this.options.dataDir, "PG_VERSION"));
    if (initialised) {
      mkdirSync(this.options.dataDir, { recursive: true, mode: 0o700 });
      await this.pg.initialise();
    }
    await this.pg.start();
    this.running = true;
    const client = this.pg.getPgClient();
    await client.connect();
    try {
      const { rows } = await client.query("select 1 from pg_database where datname = 'hindsight_os'");
      if (rows.length === 0) await this.pg.createDatabase("hindsight_os");
    } finally {
      await client.end();
    }
    return { initialised };
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    await this.pg.stop();
  }
}
```

- [x] **Step 3: The supervisor and the log files**

`packages/cli/src/logs.ts`:
```ts
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";

/** One append-only log per child under `<instance>/logs/`, plus `supervisor.log`. Rotation is `update`'s job (P6 backups cover it). */
export class LogFiles {
  private readonly streams = new Map<string, WriteStream>();
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  stream(name: string): WriteStream {
    let s = this.streams.get(name);
    if (!s) {
      s = createWriteStream(join(this.dir, `${name}.log`), { flags: "a" });
      this.streams.set(name, s);
    }
    return s;
  }
  path(name: string): string {
    return join(this.dir, `${name}.log`);
  }
  write(name: string, line: string): void {
    this.stream(name).write(`${new Date().toISOString()} ${line}\n`);
  }
  close(): void {
    for (const s of this.streams.values()) s.end();
    this.streams.clear();
  }
}
```

`packages/cli/src/supervisor.ts`:
```ts
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

export interface ChildSpec {
  name: string;
  command: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv | undefined;
  cwd?: string | undefined;
  /** Polled every 500 ms until true; false past `readyTimeoutMs` fails start(). */
  ready: () => Promise<boolean>;
  readyTimeoutMs?: number | undefined;
  /** Where stdout/stderr go; default: dropped. */
  onOutput?: ((line: string) => void) | undefined;
  /** Grace before SIGKILL on stop; default 10 s. */
  stopGraceMs?: number | undefined;
}

export type ChildState = "starting" | "running" | "restarting" | "stopped" | "failed";

export interface ChildStatus {
  name: string;
  state: ChildState;
  pid: number | null;
  restarts: number;
  lastExitCode: number | null;
}

export interface SupervisorOptions {
  /** User-facing progress: what started, what stopped, what keeps crashing. */
  log: (line: string) => void;
  /** Diagnostics nobody reads on screen (command lines); defaults to `log`. */
  detail?: ((line: string) => void) | undefined;
  restartBudget?: { count: number; windowMs: number } | undefined;
  restartDelayMs?: number | undefined;
}

interface Managed {
  spec: ChildSpec;
  child: ChildProcess | null;
  state: ChildState;
  restarts: number;
  restartTimes: number[];
  lastExitCode: number | null;
}

/**
 * Starts children in order (each must pass its readiness check before the next starts), restarts one that exits
 * within the budget, emits "gave-up" with the name past it, and stops in reverse order. One instance per process.
 */
export class Supervisor extends EventEmitter {
  private readonly children: Managed[] = [];
  private stopping = false;
  private readonly budget: { count: number; windowMs: number };
  private readonly restartDelayMs: number;

  constructor(private readonly options: SupervisorOptions) {
    super();
    this.budget = options.restartBudget ?? { count: 5, windowMs: 60_000 };
    this.restartDelayMs = options.restartDelayMs ?? 1_000;
  }

  status(): ChildStatus[] {
    return this.children.map((m) => ({ name: m.spec.name, state: m.state, pid: m.child?.pid ?? null, restarts: m.restarts, lastExitCode: m.lastExitCode }));
  }

  async start(specs: readonly ChildSpec[]): Promise<void> {
    this.stopping = false;
    for (const spec of specs) {
      const managed: Managed = { spec, child: null, state: "starting", restarts: 0, restartTimes: [], lastExitCode: null };
      this.children.push(managed);
      this.spawn(managed);
      await this.awaitReady(managed);
    }
  }

  private spawn(managed: Managed): void {
    const { spec } = managed;
    this.options.log(`starting ${spec.name}`);
    this.detail(`${spec.name}: ${spec.command} ${spec.args.join(" ")}`);
    const child = spawn(spec.command, spec.args, { env: spec.env ?? process.env, cwd: spec.cwd, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    managed.child = child;
    const forward = (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) if (line) spec.onOutput?.(line);
    };
    child.stdout?.on("data", forward);
    child.stderr?.on("data", forward);
    child.once("exit", (code, signal) => {
      managed.lastExitCode = code;
      managed.child = null;
      if (this.stopping || managed.state === "stopped") {
        managed.state = "stopped";
        return;
      }
      this.options.log(`${spec.name} exited (code ${code ?? "null"}, signal ${signal ?? "none"})`);
      const now = Date.now();
      managed.restartTimes = managed.restartTimes.filter((t) => now - t < this.budget.windowMs);
      if (managed.restartTimes.length >= this.budget.count) {
        managed.state = "failed";
        this.options.log(`${spec.name} restarted ${managed.restartTimes.length} times in ${this.budget.windowMs / 1000}s; giving up`);
        this.emit("gave-up", spec.name);
        return;
      }
      managed.restartTimes.push(now);
      managed.restarts += 1;
      managed.state = "restarting";
      setTimeout(() => {
        if (this.stopping) return;
        this.spawn(managed);
        void this.awaitReady(managed).catch((err: unknown) => this.options.log(`${spec.name}: ${err instanceof Error ? err.message : String(err)}`));
      }, this.restartDelayMs).unref();
    });
  }

  private async awaitReady(managed: Managed): Promise<void> {
    const timeout = managed.spec.readyTimeoutMs ?? 60_000;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (managed.state === "failed") throw new Error(`${managed.spec.name} failed while starting`);
      if (await managed.spec.ready()) {
        managed.state = "running";
        this.options.log(`${managed.spec.name} ready`);
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`${managed.spec.name} was not ready within ${timeout / 1000}s`);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    for (const managed of [...this.children].reverse()) {
      managed.state = "stopped";
      const child = managed.child;
      if (!child || child.exitCode !== null) continue;
      this.options.log(`stopping ${managed.spec.name}`);
      await new Promise<void>((resolve) => {
        const grace = setTimeout(() => {
          try { process.kill(process.platform === "win32" ? child.pid! : -child.pid!, "SIGKILL"); } catch { /* already gone */ }
        }, managed.spec.stopGraceMs ?? 10_000);
        child.once("exit", () => { clearTimeout(grace); resolve(); });
        try { process.kill(process.platform === "win32" ? child.pid! : -child.pid!, "SIGTERM"); } catch { clearTimeout(grace); resolve(); }
      });
    }
    this.children.length = 0;
  }
}
```

- [x] **Step 4: Migrate-and-seed in process**

`packages/cli/src/migrate.ts`:
```ts
import postgres from "postgres";
import { createDatabase, migrate, seed } from "@hindsight-os/db";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The bundle ships migrations next to itself (esbuild.config.mjs); the workspace resolves to packages/db/migrations through the package's own default. */
export function bundledMigrationsDir(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = join(here, "migrations");
  return process.env.HOS_MIGRATIONS_DIR ?? (here.endsWith("dist") ? candidate : undefined);
}

export async function migrateAndSeed(url: string): Promise<{ operatorCreated: boolean; operatorId: string }> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const db = createDatabase(sql);
    await migrate(db, { dir: bundledMigrationsDir() });
    const result = await seed(db);
    return { operatorCreated: result.created, operatorId: result.userId };
  } finally {
    await sql.end({ timeout: 2 });
  }
}
```

```bash
pnpm --filter hindsight-os test
```
Expected: `# pass 15` (9 + cluster 1 + supervisor 3 + migrate 1 … the cluster and migrate tests take 20–60 s on first run while initdb runs).

- [x] **Step 5: `start` and `stop`**

The server must learn two variables. `apps/server/src/config.ts`: add to `EnvSchema`
```ts
  HOS_INSTANCE_DIR: z.string().min(1).optional(),
  HOS_SECRETS_KEY_FILE: z.string().min(1).optional(),
  HOS_SECRETS_KEY: z.string().regex(/^[0-9a-f]{64}$/).optional(),
```
and to `Config` / `loadConfig`: `instanceDir: string | undefined; secretsKeyFile: string | undefined; secretsKey: string | undefined;` mapped one to one. (Task 4 consumes them.)

`packages/cli/src/commands/start.ts`:
```ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { childEnv, databaseUrl, hindsightUrl, readConfig, type InstanceConfig } from "../config";
import { ensureHindsight } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { LogFiles } from "../logs";
import { migrateAndSeed } from "../migrate";
import { EmbeddedCluster } from "../postgres";
import { Supervisor, type ChildSpec } from "../supervisor";

export interface StartOptions {
  instance?: string | undefined;
  /** tsx watch + next dev from the workspace instead of the bundles. */
  dev?: boolean | undefined;
  /** Run in the foreground and open nothing (the service manager and test-drive set this). */
  foreground?: boolean | undefined;
}

async function httpOk(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Where the bundles live when this file runs from dist/, or null in the workspace. */
function bundleDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  return existsSync(join(here, "server.js")) ? here : null;
}

export function workspaceRoot(): string {
  // packages/cli/src/commands → repo root, in the workspace only.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

export function readPid(paths: InstancePaths): number | null {
  try {
    const pid = Number.parseInt(readFileSync(paths.pidFile, "utf8"), 10);
    if (!Number.isInteger(pid)) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

export async function runStart(options: StartOptions, deps: { paths?: InstancePaths; config?: InstanceConfig } = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instance);
  const config = deps.config ?? readConfig(paths);
  if (!config) throw new Error(`No configuration at ${paths.config}. Run ${pc.cyan("hindsight-os onboard")} first.`);
  const existing = readPid(paths);
  if (existing) throw new Error(`Instance ${paths.instanceId} is already running (pid ${existing}). Use ${pc.cyan("hindsight-os stop")} first.`);
  mkdirSync(paths.run, { recursive: true, mode: 0o700 });
  writeFileSync(paths.pidFile, `${process.pid}\n`);

  const logs = new LogFiles(paths.logs);
  const say = (line: string) => {
    logs.write("supervisor", line);
    if (!options.foreground) console.log(pc.dim(`▸ ${line}`));
  };
  const env = childEnv(paths, config);
  // The screen is product copy; command lines and the memory service's resolution chain stay in the log files.
  const note = (line: string) => logs.write("supervisor", line);
  const sup = new Supervisor({ log: say, detail: note });
  let cluster: EmbeddedCluster | null = null;

  const shutdown = async (signal: string) => {
    say(`stopping (${signal})`);
    await sup.stop();
    await cluster?.stop();
    rmSync(paths.pidFile, { force: true });
    rmSync(paths.stateFile, { force: true });
    logs.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    if (config.database.mode === "embedded") {
      cluster = new EmbeddedCluster({ dataDir: paths.postgres, port: config.database.port, log: (l) => logs.write("postgres", l) });
      const { initialised } = await cluster.start();
      say(initialised ? `postgres initialised at ${paths.postgres}` : `postgres started on :${config.database.port}`);
    }
    const migrated = await migrateAndSeed(databaseUrl(config));
    say(migrated.operatorCreated ? "database migrated; operator user seeded" : "database migrated");

    const hindsight = await ensureHindsight({ paths, config, env, log: (l) => logs.write("memory", l), say });
    const children: ChildSpec[] = [];
    if (hindsight.child) children.push(hindsight.child);

    const dist = bundleDir();
    if (options.dev || !dist) {
      const root = workspaceRoot();
      children.push(
        { name: "server", command: "pnpm", args: ["--filter", "@hindsight-os/server", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`), onOutput: (l) => logs.write("server", l) },
        { name: "web", command: "pnpm", args: ["--filter", "@hindsight-os/web", "dev"], cwd: root, env, ready: () => httpOk(`http://127.0.0.1:${config.web.port}/`), readyTimeoutMs: 120_000, onOutput: (l) => logs.write("web", l) },
      );
    } else {
      const webServer = join(dist, "web", "apps", "web", "server.js");
      if (!existsSync(webServer)) throw new Error(`The web app is missing from this build (${webServer}). Reinstall with: npm install -g hindsight-os`);
      // The bundles run as production: the Next standalone server expects it, and P2's registry registers the `fake`
      // adapter only when NODE_ENV !== "production" or HOS_FAKE_ADAPTER=1 (the clean-HOME verification sets the latter).
      const production = { ...env, NODE_ENV: "production" };
      children.push(
        {
          name: "server",
          command: process.execPath,
          args: [join(dist, "server.js")],
          // What the bundle ships next to itself: the SQL migrations (Task 2), the onboarding assets (Task 5), the agents' MCP server (Task 1; P2's `agentMcpSpec` honours the variable).
          env: { ...production, HOS_MIGRATIONS_DIR: join(dist, "migrations"), HOS_ONBOARDING_ASSETS_DIR: join(dist, "onboarding-assets"), HOS_AGENT_MCP_BIN: join(dist, "agent-mcp.js") },
          ready: () => httpOk(`http://127.0.0.1:${config.server.port}/api/v1/health`),
          onOutput: (l) => logs.write("server", l),
        },
        { name: "web", command: process.execPath, args: [webServer], env: production, ready: () => httpOk(`http://127.0.0.1:${config.web.port}/`), onOutput: (l) => logs.write("web", l) },
      );
    }
    await sup.start(children);
    writeFileSync(paths.stateFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), webUrl: `http://127.0.0.1:${config.web.port}`, apiUrl: `http://127.0.0.1:${config.server.port}`, hindsightUrl: hindsightUrl(config), children: sup.status() }, null, 2));
    say(`ready: ${pc.cyan(`http://127.0.0.1:${config.web.port}`)}`);
    sup.on("gave-up", (name: string) => {
      say(`${name} keeps crashing; see ${logs.path(name)}`);
      void shutdown("gave-up").then(() => process.exit(1));
    });
    // Stay alive until a signal arrives.
    await new Promise(() => {});
  } catch (err) {
    await sup.stop();
    await cluster?.stop();
    rmSync(paths.pidFile, { force: true });
    logs.close();
    throw err;
  }
}

export function registerStartCommand(program: Command): void {
  program
    .command("start")
    .description("Start this instance in the foreground (Postgres, memory service, API, web)")
    .option("--dev", "run the API and web app from the workspace with hot reload", false)
    .option("--foreground", "quiet mode for service managers", false)
    .action(async (opts: { dev: boolean; foreground: boolean }) => {
      const instance = program.opts<{ instance?: string }>().instance;
      await runStart({ instance, dev: opts.dev, foreground: opts.foreground });
    });
}
```

`packages/cli/src/commands/stop.ts`:
```ts
import { rmSync } from "node:fs";
import type { Command } from "commander";
import pc from "picocolors";
import { currentPaths } from "../home";
import { readPid } from "./start";

export async function runStop(options: { instance?: string | undefined }): Promise<boolean> {
  const paths = currentPaths(options.instance);
  const pid = readPid(paths);
  if (!pid) {
    rmSync(paths.pidFile, { force: true });
    console.log(pc.dim(`Instance ${paths.instanceId} is not running.`));
    return false;
  }
  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch { console.log(`Stopped instance ${paths.instanceId}.`); return true; }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Supervisor ${pid} did not exit within 30s; kill it by hand and remove ${paths.pidFile}.`);
}

export function registerStopCommand(program: Command): void {
  program.command("stop").description("Stop a foreground instance started with `start`").action(async () => {
    await runStop({ instance: program.opts<{ instance?: string }>().instance });
  });
}
```

Register both in `packages/cli/src/index.ts` (`registerStartCommand(program); registerStopCommand(program);` before `parseAsync`). `ensureHindsight` does not exist until Task 3; for this task create `packages/cli/src/hindsight.ts` with the external-only behaviour so `start` compiles:

```ts
import type { InstanceConfig } from "./config";
import type { InstancePaths } from "./home";
import type { ChildSpec } from "./supervisor";

export interface EnsureHindsightInput {
  paths: InstancePaths;
  config: InstanceConfig;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  say: (line: string) => void;
}

export interface EnsureHindsightResult {
  url: string;
  /** Present when the CLI starts Hindsight itself; the supervisor owns it. */
  child: ChildSpec | null;
  source: "external" | "fake" | "uvx" | "docker" | "source";
}

export async function healthy(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    return (await fetch(new URL("/health", url), { signal: AbortSignal.timeout(timeoutMs) })).ok;
  } catch {
    return false;
  }
}

/** Task 3 replaces this with the managed path; until then an external or fake Hindsight is the only option. */
export async function ensureHindsight(input: EnsureHindsightInput): Promise<EnsureHindsightResult> {
  const url = input.env.HOS_HINDSIGHT_URL ?? `http://127.0.0.1:${input.config.hindsight.port}`;
  if (input.config.hindsight.mode === "fake") return { url, child: null, source: "fake" };
  if (await healthy(url)) {
    input.say(`memory service reachable at ${url}`);
    return { url, child: null, source: "external" };
  }
  input.say(`memory service not reachable at ${url}; the app runs with memory features unavailable until it is`);
  return { url, child: null, source: "external" };
}
```

- [x] **Step 6: `pnpm dev` becomes the CLI**

`scripts/dev.mjs`:
```js
#!/usr/bin/env node
// `pnpm dev` is `hindsight-os start --dev` with the repository .env loaded and a developer config written if none exists:
// one code path for the developer and the user. See docs/superpowers/plans/2026-10-19-p1-install-onboarding.md.
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const env = withDefaults(process.env);
// Developers who still run the compose Postgres keep working: HOS_DATABASE_URL in .env selects it (see onboard --yes --dev).
// Starting is onboard's default; only `--no-start` exists as a flag (commander rejects a `--start` it never defined).
const result = spawnSync("pnpm", ["--filter", "hindsight-os", "dev", "--", "onboard", "--yes", "--dev", "--no-service", "--no-browser"], { stdio: "inherit", env });
process.exit(result.status ?? 1);
```
(`onboard --yes --dev` is Task 8; until then developers run `pnpm --filter hindsight-os dev -- start --dev` after writing a config by hand with `defaultConfig`. Leave the compose-based `scripts/dev.mjs` in place until Task 8 replaces it, and commit the new file as `scripts/dev-cli.mjs`; Task 8 renames it.)

Root `package.json` scripts: add `"build:web": "pnpm --filter @hindsight-os/web build"` and change `"build"` to `"pnpm -r --if-present --filter '!hindsight-os' build && pnpm --filter hindsight-os build"` so the Next standalone build exists before the CLI bundle copies it.

- [x] **Step 7: Verify a foreground start on throwaway ports, then commit**

```bash
export HOS_HOME=$(mktemp -d)
node --import tsx -e '
import { instancePaths } from "./packages/cli/src/home.ts";
import { defaultConfig, writeConfig } from "./packages/cli/src/config.ts";
const p = instancePaths(process.env.HOS_HOME, "default");
writeConfig(p, { ...defaultConfig("default"), server: { port: 4820 }, web: { port: 3220 }, database: { mode: "embedded", port: 54420 }, hindsight: { ...defaultConfig("default").hindsight, mode: "fake" } });
console.log(p.config);'
(pnpm --filter hindsight-os dev -- start --dev &) ; sleep 60; curl -s http://127.0.0.1:4820/api/v1/health; echo; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3220/; pnpm --filter hindsight-os dev -- stop
```
Expected: `▸ postgres initialised at …/postgres`, `▸ database migrated; operator user seeded`, `▸ server ready`, `▸ web ready`, `▸ ready: http://127.0.0.1:3220`; the health JSON has `"status":"degraded"` (fake Hindsight is pinged for real and is down; the server still serves); the web answers `200`; `stop` prints `Stopped instance default.`; `lsof -nP -iTCP:3200 -iTCP:4800 -sTCP:LISTEN` shows the operator's dev stack untouched. `rm -rf "$HOS_HOME"`.

```bash
pnpm typecheck && pnpm lint && pnpm --filter hindsight-os test && git add -A && git commit -m "feat(cli): embedded Postgres, in-process migrations, the supervisor, start and stop"
```
Expected totals: cli 15; everything else unchanged.

---

### Task 3: `ensure-hindsight` — a bundled memory service started from PyPI with `uvx`, uv bootstrapped when absent

**Files:**
- Create: `packages/cli/src/uv.ts`, `packages/cli/src/exec.ts`
- Modify: `packages/cli/src/hindsight.ts` (replace Task 2's stub), `package.json` (root: `hindsight:check` script), `scripts/check-hindsight.mjs` (delete), `scripts/hindsight-dev.sh` (delete), `apps/server/src/index.ts` (the unreachable-Hindsight hint)
- Test: `packages/cli/src/uv.test.ts`, `packages/cli/src/hindsight.test.ts`

- [x] **Step 1: Failing tests**

`packages/cli/src/exec.ts` (shared by every module that shells out; the tests inject `fakeExec`):
```ts
import { execFile } from "node:child_process";

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (file: string, args: readonly string[], options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string }) => Promise<ExecResult>;

/** execFile that never rejects: a missing binary is `{ code: 127 }`, a timeout `{ code: 124 }`, so callers branch on the code. */
export const realExec: Exec = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: options.timeoutMs ?? 10_000, env: options.env ?? process.env, cwd: options.cwd, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
      const e = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
      const code = e.code === "ENOENT" ? 127 : e.killed ? 124 : typeof e.code === "number" ? e.code : 1;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? e.message) });
    });
  });
```

`packages/cli/src/uv.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fakeExec, tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { ensureUv, uvAssetName } from "./uv";

const { home, cleanup } = tempHome();
after(cleanup);

test("uvAssetName maps platform and arch to the release asset", () => {
  assert.equal(uvAssetName("darwin", "arm64"), "uv-aarch64-apple-darwin.tar.gz");
  assert.equal(uvAssetName("darwin", "x64"), "uv-x86_64-apple-darwin.tar.gz");
  assert.equal(uvAssetName("linux", "x64"), "uv-x86_64-unknown-linux-gnu.tar.gz");
  assert.equal(uvAssetName("linux", "arm64"), "uv-aarch64-unknown-linux-gnu.tar.gz");
  assert.throws(() => uvAssetName("win32", "x64"), /not supported/);
});

test("a uv on PATH that is new enough is used as is", async () => {
  const exec = fakeExec({ "uv --version": { stdout: "uv 0.9.3 (Homebrew 2025-10-15)\n" } });
  const result = await ensureUv(instancePaths(home, "a"), { exec, download: async () => { throw new Error("must not download"); } });
  assert.deepEqual(result, { uv: "uv", source: "path", version: "0.9.3" });
});

test("a missing or old uv is downloaded into <home>/bin", async () => {
  const paths = instancePaths(home, "b");
  const exec = fakeExec({ "uv --version": { stdout: "uv 0.4.0\n" }, [`${paths.uv} --version`]: { stdout: "uv 0.9.3\n" } });
  let downloaded = "";
  const result = await ensureUv(paths, {
    exec,
    download: async (url, into) => {
      downloaded = url;
      mkdirSync(into, { recursive: true });
      writeFileSync(paths.uv, "#!/bin/sh\n");
      chmodSync(paths.uv, 0o755);
    },
  });
  assert.match(downloaded, /releases\/download\/0\.9\.3\/uv-/);
  assert.ok(existsSync(paths.uv));
  assert.deepEqual(result, { uv: paths.uv, source: "downloaded", version: "0.9.3" });
});
```

`packages/cli/src/hindsight.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fakeExec, tempHome } from "../test/helpers";
import { defaultConfig } from "./config";
import { instancePaths } from "./home";
import { ensureHindsight, hindsightChildEnv, hindsightSpec } from "./hindsight";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");
const quiet = { log: () => {}, say: () => {} };

test("an external Hindsight that answers /health is used and nothing is started", async () => {
  const result = await ensureHindsight({ paths, config: { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, mode: "external", url: "http://memory.local:8888" } }, env: {}, ...quiet }, { healthy: async () => true, exec: fakeExec({}) });
  assert.deepEqual(result, { url: "http://memory.local:8888", child: null, source: "external" });
});

test("HOS_HINDSIGHT_URL set and healthy wins even in managed mode", async () => {
  const result = await ensureHindsight({ paths, config: defaultConfig("default"), env: { HOS_HINDSIGHT_URL: "http://localhost:8888" }, ...quiet }, { healthy: async (u) => u === "http://localhost:8888", exec: fakeExec({}) });
  assert.equal(result.source, "external");
  assert.equal(result.child, null);
});

test("managed mode builds a uvx child with pg0 and the LLM provider from the config", async () => {
  const config = { ...defaultConfig("default"), hindsight: { ...defaultConfig("default").hindsight, port: 8890, llmProvider: "claude-code" as const } };
  const result = await ensureHindsight({ paths, config, env: { PATH: "/usr/bin" }, ...quiet }, { healthy: async () => false, exec: fakeExec({ "uv --version": { stdout: "uv 0.9.3\n" }, "uvx --version": { stdout: "uvx 0.9.3\n" } }) });
  assert.equal(result.source, "uvx");
  assert.equal(result.url, "http://127.0.0.1:8890");
  assert.ok(result.child);
  assert.equal(result.child.command, "uvx");
  assert.deepEqual(result.child.args, ["--python", "3.12", "--from", "hindsight-api==1.0.0", "hindsight-api", "--host", "127.0.0.1", "--port", "8890"]);
  const env = result.child.env!;
  assert.equal(env.HINDSIGHT_API_DATABASE_URL, "pg0://hindsight-os-default:54331");
  assert.equal(env.HINDSIGHT_API_LLM_PROVIDER, "claude-code");
  assert.equal(env.HINDSIGHT_API_PORT, "8890");
  assert.equal(env.HOME, undefined, "the user's HOME stays untouched so pg0 and the model cache land where Hindsight documents them");
});

test("hindsightChildEnv forwards HINDSIGHT_API_* overrides from the instance environment", () => {
  const env = hindsightChildEnv(defaultConfig("default"), { PATH: "/x", HINDSIGHT_API_LLM_API_KEY: "sk-1", HINDSIGHT_API_LLM_MODEL: "gpt-4.1-mini", HOS_LOG_LEVEL: "debug" });
  assert.equal(env.HINDSIGHT_API_LLM_API_KEY, "sk-1");
  assert.equal(env.HINDSIGHT_API_LLM_MODEL, "gpt-4.1-mini");
  assert.equal(env.HINDSIGHT_API_LOG_LEVEL, "debug");
});

test("docker is the fallback when uv cannot be made available and docker exists", async () => {
  const config = defaultConfig("default");
  const result = await ensureHindsight({ paths, config, env: {}, ...quiet }, {
    healthy: async () => false,
    exec: fakeExec({ "docker --version": { stdout: "Docker version 28.5.1\n" } }),
    ensureUv: async () => { throw new Error("no network"); },
  });
  assert.equal(result.source, "docker");
  assert.equal(result.child?.command, "docker");
  assert.ok(result.child?.args.includes("ghcr.io/vectorize-io/hindsight:latest"));
  assert.ok(result.child?.args.includes(`hindsight-os-default-memory`));
});

test("the sibling source checkout is the developer fallback and a missing one is a clear error", async () => {
  const config = defaultConfig("default");
  await assert.rejects(
    ensureHindsight({ paths, config, env: { HOS_HINDSIGHT_SOURCE_DIR: "/nowhere/hindsight-api-slim" }, ...quiet }, { healthy: async () => false, exec: fakeExec({}), ensureUv: async () => { throw new Error("no network"); } }),
    /could not start the memory service/i,
  );
});

test("hindsightSpec readiness probes /health on the chosen port", () => {
  const spec = hindsightSpec({ command: "uvx", args: [], env: {}, port: 8891, log: () => {} });
  assert.equal(spec.name, "memory");
  assert.equal(spec.readyTimeoutMs, 20 * 60 * 1000);
});
```

```bash
pnpm --filter hindsight-os test
```
Expected: the two new files fail on missing exports.

- [x] **Step 2: uv**

`packages/cli/src/uv.ts`:
```ts
import { chmodSync, createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";

export const UV_VERSION = "0.9.3";
const MIN_UV = [0, 9, 0] as const;

export function uvAssetName(platform: NodeJS.Platform, arch: string): string {
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : null;
  const os = platform === "darwin" ? "apple-darwin" : platform === "linux" ? "unknown-linux-gnu" : null;
  if (!cpu || !os) throw new Error(`uv download is not supported on ${platform}/${arch}; install uv yourself (https://docs.astral.sh/uv/) and rerun.`);
  return `uv-${cpu}-${os}.tar.gz`;
}

export function uvDownloadUrl(platform = process.platform, arch = process.arch): string {
  return `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uvAssetName(platform, arch)}`;
}

function parseVersion(stdout: string): string | null {
  return stdout.match(/\buv(?:x)?\s+(\d+\.\d+\.\d+)/)?.[1] ?? null;
}

function newEnough(version: string): boolean {
  const [a, b, c] = version.split(".").map(Number) as [number, number, number];
  const [x, y, z] = MIN_UV;
  return a > x || (a === x && (b > y || (b === y && c >= z)));
}

/** Streams the release tarball into `into` and leaves `into/uv` and `into/uvx` executable. The archive holds `uv-<triple>/{uv,uvx}`. */
export async function downloadUv(url: string, into: string): Promise<void> {
  mkdirSync(into, { recursive: true, mode: 0o755 });
  const tmp = join(tmpdir(), `uv-${process.pid}.tar.gz`);
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Error(`Downloading uv failed: ${res.status} ${url}`);
  await pipeline(res.body as unknown as NodeJS.ReadableStream, createWriteStream(tmp));
  await new Promise<void>((resolve, reject) => {
    const tar = spawn("tar", ["-xzf", tmp, "-C", into, "--strip-components=1"], { stdio: "ignore" });
    tar.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
  });
  rmSync(tmp, { force: true });
  const binary = join(into, "uv");
  if (!existsSync(binary)) throw new Error(`uv archive did not contain a uv binary (${url})`);
  chmodSync(binary, 0o755);
  if (existsSync(join(into, "uvx"))) chmodSync(join(into, "uvx"), 0o755);
}

export interface EnsureUvResult {
  /** The command to run: "uv" from PATH or the absolute downloaded path. */
  uv: string;
  source: "path" | "downloaded";
  version: string;
}

export async function ensureUv(paths: InstancePaths, deps: { exec?: Exec; download?: typeof downloadUv } = {}): Promise<EnsureUvResult> {
  const exec = deps.exec ?? realExec;
  const download = deps.download ?? downloadUv;
  const onPath = await exec("uv", ["--version"]);
  const pathVersion = onPath.code === 0 ? parseVersion(onPath.stdout) : null;
  if (pathVersion && newEnough(pathVersion)) return { uv: "uv", source: "path", version: pathVersion };
  const local = await exec(paths.uv, ["--version"]);
  const localVersion = local.code === 0 ? parseVersion(local.stdout) : null;
  if (!(localVersion && newEnough(localVersion))) await download(uvDownloadUrl(), paths.bin);
  const after = await exec(paths.uv, ["--version"]);
  const version = after.code === 0 ? parseVersion(after.stdout) : null;
  if (!version) throw new Error(`uv was downloaded to ${paths.uv} but does not run (${after.stderr.trim() || "no output"}).`);
  return { uv: paths.uv, source: "downloaded", version };
}
```

- [x] **Step 3: ensure-hindsight**

Replace `packages/cli/src/hindsight.ts`:
```ts
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { InstanceConfig } from "./config";
import { realExec, type Exec } from "./exec";
import type { InstancePaths } from "./home";
import type { ChildSpec } from "./supervisor";
import { ensureUv as realEnsureUv, type EnsureUvResult } from "./uv";

export interface EnsureHindsightInput {
  paths: InstancePaths;
  config: InstanceConfig;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  say: (line: string) => void;
}

export interface EnsureHindsightResult {
  url: string;
  child: ChildSpec | null;
  source: "external" | "fake" | "uvx" | "docker" | "source";
}

export interface EnsureHindsightDeps {
  healthy?: (url: string) => Promise<boolean>;
  exec?: Exec;
  ensureUv?: (paths: InstancePaths) => Promise<EnsureUvResult>;
}

export async function healthy(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    return (await fetch(new URL("/health", url), { signal: AbortSignal.timeout(timeoutMs) })).ok;
  } catch {
    return false;
  }
}

/** Hindsight's own variables: everything HINDSIGHT_API_* the operator set passes through; the rest is derived from the config. */
export function hindsightChildEnv(config: InstanceConfig, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && (k.startsWith("HINDSIGHT_API_") || ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "XDG_CACHE_HOME", "HF_HOME"].includes(k))) out[k] = v;
  out.HINDSIGHT_API_HOST = "127.0.0.1";
  out.HINDSIGHT_API_PORT = String(config.hindsight.port);
  // pg0: Hindsight's own Postgres with pgvector, named per instance; the port is the free one `onboard` found above the control plane's (config.hindsight.pg0Port).
  out.HINDSIGHT_API_DATABASE_URL ??= `pg0://${config.hindsight.pg0Instance}:${config.hindsight.pg0Port}`;
  out.HINDSIGHT_API_LLM_PROVIDER ??= config.hindsight.llmProvider;
  if (env.HOS_LOG_LEVEL) out.HINDSIGHT_API_LOG_LEVEL ??= env.HOS_LOG_LEVEL;
  return out;
}

export function hindsightSpec(input: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv; port: number; log: (line: string) => void; cwd?: string | undefined }): ChildSpec {
  return {
    name: "memory",
    command: input.command,
    args: input.args,
    env: input.env,
    cwd: input.cwd,
    ready: () => healthy(`http://127.0.0.1:${input.port}`),
    // The first start resolves several GB of wheels (torch via local-ml) and downloads two models; later starts take seconds.
    readyTimeoutMs: 20 * 60 * 1000,
    onOutput: input.log,
    stopGraceMs: 30_000,
  };
}

export async function ensureHindsight(input: EnsureHindsightInput, deps: EnsureHindsightDeps = {}): Promise<EnsureHindsightResult> {
  const isHealthy = deps.healthy ?? healthy;
  const exec = deps.exec ?? realExec;
  const ensureUv = deps.ensureUv ?? realEnsureUv;
  const { config, env, paths, say } = input;
  const managedUrl = `http://127.0.0.1:${config.hindsight.port}`;

  if (config.hindsight.mode === "fake") return { url: env.HOS_HINDSIGHT_URL ?? managedUrl, child: null, source: "fake" };

  // 1. Something the operator pointed at, if it answers.
  const external = env.HOS_HINDSIGHT_URL ?? config.hindsight.url;
  if (external && (await isHealthy(external))) {
    say(`memory service reachable at ${external}`);
    return { url: external, child: null, source: "external" };
  }
  if (config.hindsight.mode === "external") {
    say(`memory service not reachable at ${external ?? managedUrl}; memory features answer 502 until it is`);
    return { url: external ?? managedUrl, child: null, source: "external" };
  }
  // 2. Our own from a previous start (the supervisor restarted but the uvx child outlived it: adopt it).
  if (await isHealthy(managedUrl)) {
    say(`memory service already running at ${managedUrl}`);
    return { url: managedUrl, child: null, source: "external" };
  }
  const childEnv = hindsightChildEnv(config, env);
  // 3. uvx from PyPI.
  try {
    const uv = await ensureUv(paths);
    const uvx = uv.uv === "uv" ? "uvx" : join(paths.bin, "uvx");
    const command = (await exec(uvx, ["--version"])).code === 0 ? uvx : uv.uv;
    const prefix = command === uv.uv ? ["tool", "run"] : [];
    // What is starting is all the screen needs; the package spec, the runner and the resolution chain are
    // diagnostics and go to the log file that `doctor` reads.
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: ${config.hindsight.package} via ${command} (uv ${uv.version}, ${uv.source})`);
    return {
      url: managedUrl,
      source: "uvx",
      child: hindsightSpec({ command, args: [...prefix, "--python", "3.12", "--from", config.hindsight.package, "hindsight-api", "--host", "127.0.0.1", "--port", String(config.hindsight.port)], env: childEnv, port: config.hindsight.port, log: input.log }),
    };
  } catch (err) {
    say(`uv is unavailable (${err instanceof Error ? err.message : String(err)}); trying the next option`);
  }
  // 4. The official image.
  if ((await exec("docker", ["--version"])).code === 0) {
    const name = `${config.hindsight.pg0Instance}-memory`;
    const dockerEnv = Object.entries(childEnv).filter(([k]) => k.startsWith("HINDSIGHT_API_") && k !== "HINDSIGHT_API_DATABASE_URL" && k !== "HINDSIGHT_API_HOST").flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    say("starting the memory service (the first start downloads several GB and can take several minutes)");
    log(`memory service: docker container ${name} from ghcr.io/vectorize-io/hindsight:latest`);
    await exec("docker", ["rm", "-f", name]);
    return {
      url: managedUrl,
      source: "docker",
      child: hindsightSpec({ command: "docker", args: ["run", "--rm", "--name", name, "-p", `127.0.0.1:${config.hindsight.port}:8888`, "-v", `${name}:/home/hindsight/.pg0`, ...dockerEnv, "ghcr.io/vectorize-io/hindsight:latest"], env: { PATH: env.PATH }, port: config.hindsight.port, log: input.log }),
    };
  }
  // 5. A source checkout (developers).
  const source = env.HOS_HINDSIGHT_SOURCE_DIR;
  if (source && existsSync(join(source, "pyproject.toml")) && (await exec("uv", ["--version"])).code === 0) {
    say("starting the memory service");
    log(`memory service: source checkout at ${source}`);
    return { url: managedUrl, source: "source", child: hindsightSpec({ command: "uv", args: ["run", "--project", source, "--no-sync", "hindsight-api", "--host", "127.0.0.1", "--port", String(config.hindsight.port)], env: childEnv, port: config.hindsight.port, log: input.log, cwd: paths.root }) };
  }
  throw new Error(
    "Could not start the memory service: uv could not be installed, Docker is not available, and HOS_HINDSIGHT_SOURCE_DIR does not point at a checkout.\n" +
      "Fix one of: install uv (https://docs.astral.sh/uv/), start Docker, or set HOS_HINDSIGHT_URL to a running Hindsight and rerun.",
  );
}
```

```bash
pnpm --filter hindsight-os test
```
Expected: `# pass 28` (15 + uv 3 + hindsight 8 + the supervisor's detail-sink test; the per-step totals in this plan predate P0 and P2, so treat them as deltas).

- [x] **Step 4: Retire the old scripts and verify a real managed start on a throwaway instance**

Delete `scripts/check-hindsight.mjs` and `scripts/hindsight-dev.sh`; in the root `package.json` replace `"hindsight:dev"` and `"hindsight:check"` with `"hindsight:check": "pnpm --filter hindsight-os dev -- doctor --only hindsight"` (the `--only` flag arrives in Task 9; until then the script prints commander's unknown-option error, acceptable for the intermediate commits). In `apps/server/src/index.ts` the unreachable-Hindsight warning ends with `Start it with: pnpm hindsight:dev`, a script that no longer exists; the hint becomes `run \`hindsight-os doctor\`` (the message keeps its first half: `Hindsight unreachable at <url> (<error>); company creation and memory stats answer 502 until it is up; run \`hindsight-os doctor\``).

Real start (several minutes the first time; downloads go to uv's cache and `~/.cache/huggingface`; the user's Hindsight on 8888 is not touched because the throwaway config pins 8890 and `HOS_HINDSIGHT_URL` is not set):
```bash
export HOS_HOME=$(mktemp -d)
node --import tsx -e '
import { instancePaths } from "./packages/cli/src/home.ts";
import { defaultConfig, writeConfig } from "./packages/cli/src/config.ts";
const p = instancePaths(process.env.HOS_HOME, "default");
writeConfig(p, { ...defaultConfig("default"), server: { port: 4821 }, web: { port: 3221 }, database: { mode: "embedded", port: 54422 }, hindsight: { ...defaultConfig("default").hindsight, port: 8890, pg0Instance: "hindsight-os-p1-verify", pg0Port: 54423, llmProvider: "claude-code" } });'
(pnpm --filter hindsight-os dev -- start --dev &); sleep 420; curl -s http://127.0.0.1:8890/health; echo; curl -s http://127.0.0.1:4821/api/v1/health; echo; tail -3 "$HOS_HOME/default/logs/memory.log"; pnpm --filter hindsight-os dev -- stop
```
Expected: `▸ starting the memory service (the first start downloads several GB and can take several minutes)`, later `▸ memory ready`; `/health` on 8890 answers 200; the API health shows `"hindsight":{"ok":true…}` and `"status":"ok"`; the memory log's last lines include `Database: pg0://hindsight-os-p1-verify:54423` and `Uvicorn running on http://127.0.0.1:8890`. After `stop`, `curl http://127.0.0.1:8890/health` fails. Clean up: `rm -rf "$HOS_HOME"` and `uvx --from pg0-embedded pg0 drop --name hindsight-os-p1-verify`.

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(cli): ensure-hindsight starts the memory service from PyPI with uvx, with Docker and source fallbacks"
```
Expected totals: cli 25; scripts 7.

---

### Task 4: Harness detection, the harness endpoint, company secrets at rest, and the Claude Code sign-in session

> **Reconciled with the code (2026-10-19, after the task shipped as `f649c82`).** P2 landed first and already ships the adapter registry, its own PATH and sign-in detection, the shared `DetectedHarness*` schemas, and `GET /api/v1/instance/harnesses` in `apps/server/src/routes/harnesses.ts`. So this task was built **on top of** that rather than as a second detector: there is no `apps/server/src/routes/instance.ts` and no second detection module. `apps/server/src/services/harnesses.ts` probes only the three coding agents no adapter can run yet (OpenCode, Gemini CLI, Cursor) and concatenates them after the registry's own `describe()` items; `routes/harnesses.ts` gained the four Claude sign-in paths. The `agent_status` `pending_approval` value moved out of this task's migration into **Task 6's `0005`**, because widening the Drizzle enum breaks the agent status mapper until the shared `AgentStatus` widens with it, and that is Task 6's change. Every snippet below is kept as written for its reasoning, with the divergence called out where the code differs; read the code as built, not the snippet.

**Files:**
- Create: `packages/shared/src/api/secrets.ts`, `apps/server/src/crypto/secret-box.ts`, `apps/server/src/services/harnesses.ts`, `apps/server/src/services/secrets.ts`, `apps/server/src/services/claude-login.ts`, `apps/server/src/routes/secrets.ts`, `apps/server/src/test/fixtures/claude-setup-token.txt`
- Modify: `packages/shared/src/api/instance.ts` (P2's file; this task appends the `ClaudeLogin*` schemas), `apps/server/src/routes/harnesses.ts` (P2's file; this task adds the four login paths and the detect-only harnesses), `packages/shared/src/index.ts`, `packages/shared/src/api/errors.ts`, `packages/db/src/schema.ts`, `packages/db/src/migrate.test.ts` (`EXPECTED_TABLES`), `packages/db/migrations/0004_p1_onboarding.sql` (generated once here — "the generated file" below; it carries Task 5's `company_onboarding` too, so those two tasks share one migration; Task 6 generates `0005` for the enum value), `apps/server/src/app.ts`, `apps/server/src/test/harness.ts`, `apps/server/src/routes/openapi.test.ts`
- Test: `packages/shared/src/api/instance.test.ts`, `packages/shared/src/api/secrets.test.ts`, `apps/server/src/crypto/secret-box.test.ts`, `apps/server/src/services/harnesses.test.ts`, `apps/server/src/services/claude-login.test.ts`, `apps/server/src/routes/harnesses.test.ts`, `apps/server/src/routes/secrets.test.ts`

- [x] **Step 1: Write the `claude setup-token` fixture from the characterized lines (a live run is optional and operator-run)**

The parser is pinned to the three lines Paperclip characterized on the real CLI. Write them as the fixture by hand; no login is performed:

```bash
mkdir -p apps/server/src/test/fixtures
cat > apps/server/src/test/fixtures/claude-setup-token.txt <<'EOF'
Opening browser to sign in…
https://claude.ai/oauth/authorize?client_id=REDACTED&response_type=code&scope=REDACTED&code=true
Paste code here if prompted >
Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-REDACTED
EOF
```
The three facts the fixture carries: the sign-in URL is `https://claude.ai/oauth/authorize?…` (or `https://claude.com/cai/oauth/authorize?…`; `URL_RE` in Step 5 accepts both), the paste prompt reads `Paste code here if prompted >`, and the success line is `Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=<token>`. The tests in Step 5 pin all three.

**Optional, operator-run (never by an agentic worker: it opens a browser sign-in and can mint a token):** to re-verify the shape on this machine, the operator runs `/usr/bin/script -q /dev/null claude setup-token | tee /tmp/setup-token-raw.txt`, presses Ctrl-C at the paste prompt (or completes it), and replaces the fixture with the transcript, the query string replaced by `client_id=REDACTED` and any token by `sk-ant-oat01-REDACTED`. If the live prompt line's wording differs from "Paste code here", change `PROMPT_RE` in Step 5 to match the transcript; the fixture test is what pins it.

- [x] **Step 2: Schema and shared schemas**

`packages/db/src/schema.ts`: append after `hindsightLinks` (as built). **Divergence:** `agentStatus` is **not** widened here. Adding `pending_approval` to the Drizzle enum without widening the shared `AgentStatus` in the same change breaks the agent status mapper, so the value belongs with the change that needs it: Task 6 widens `packages/shared/src/api/agents.ts` and generates migration `0005` with `ALTER TYPE … ADD VALUE 'pending_approval'`. `agentStatus` stays `["draft", "active", "paused", "retired"]` after this task.
```ts
export const companySecrets = hos.table(
  "company_secrets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    /** `v1:<iv>:<tag>:<ciphertext>` from apps/server/src/crypto/secret-box.ts. Never returned by any route. */
    ciphertext: text("ciphertext").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("company_secrets_company_key_unique").on(t.companyId, t.key), check("company_secrets_key_format", sql`${t.key} ~ '^[A-Z][A-Z0-9_]{1,63}$'`)],
);

/** One row per onboarded company (Task 5): what the wizard's Finish created, so a repeat is a no-op that returns the same ids. */
export const companyOnboarding = hos.table("company_onboarding", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  ceoAgentId: uuid("ceo_agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
  harnessKind: text("harness_kind").notNull(),
  completedAt: tz("completed_at").notNull().defaultNow(),
});
```
`packages/db/src/migrate.test.ts`: `EXPECTED_TABLES` gains `"company_onboarding"` and `"company_secrets"` after `"company_members"` (the list is alphabetical: `companies, company_members, company_onboarding, company_secrets, document_revisions, …`).

```bash
pnpm db:generate --name p1_onboarding && cat packages/db/migrations/*_p1_onboarding.sql && pnpm --filter @hindsight-os/db test
```
Expected: drizzle-kit writes `packages/db/migrations/0004_p1_onboarding.sql` (numbering follows the journal: after P0's `0001_p0_roles_and_defaults` and `0002_p0_inbox_read_states` and P2's `0003_runtime_core`) with `CREATE TABLE "hindsight_os"."company_onboarding" …` and `CREATE TABLE "hindsight_os"."company_secrets" …` (unique and check constraints) and their foreign keys; `12 passed` for `@hindsight-os/db` (`migrate.test.ts` applies every file on a fresh database and the table list now matches). **Divergence:** no `ALTER TYPE … ADD VALUE 'pending_approval'` in this file — see Step 2 above; it is in Task 6's `0005`.

`packages/shared/src/api/instance.ts` — **a Modify, not a Create.** P2 already wrote this file for the registry's own detection, and what it exports differs from the snippet this plan drafted in ways the wizard and `doctor` depend on. Read the file; the differences are:
- `DetectedHarnessKind` is `["claude_local", "codex_local", "opencode_local", "gemini_local", "cursor", "process", "http", "fake"]`. The registry answers for `process`, `http` and the test `fake` as well as the five CLIs, and an onboarding request's harness kind is one of these.
- `DetectedHarnessStatus` has a fourth value, `unknown`: installed, but the sign-in probe did not answer in time — which is neither `ready` (never recommended) nor `needs_login` (no "run login" advice).
- `DetectedHarness` carries `binary`, `install` and `apiKeyEnv` as **nullable strings**, not a closed `z.enum` of key names: a harness may accept no key at all, and P4 adds harnesses with other ones. `account` is a **nullable string** (the account as the CLI prints it), not a `{ email, plan }` object — neither Codex nor Cursor reports a plan. It also carries `detail` (one sentence when the status needs one) and `fields` (the harness's config fields, `HarnessConfigField` from `runtime.ts`).
- `DetectedHarnessList` is `{ items, recommended }` as drafted.

What this task appends to the file is the sign-in session:
```ts
export const ClaudeLoginStart = z.object({ companyId: z.uuid() }).meta({ id: "ClaudeLoginStart" });
export const ClaudeLoginStatus = z.enum(["starting", "waiting_for_code", "completing", "completed", "failed", "cancelled"]);
export const ClaudeLoginSession = z
  .object({
    id: z.uuid(),
    status: ClaudeLoginStatus,
    /** The sign-in URL once the CLI printed it; null before and after. */
    url: z.string().nullable(),
    /** One sentence for the card when the sign-in failed; never carries the sign-in URL or any token. */
    error: z.string().nullable(),
  })
  .meta({ id: "ClaudeLoginSession" });
export type ClaudeLoginSession = z.infer<typeof ClaudeLoginSession>;
export const ClaudeLoginCode = z.object({ code: z.string().trim().min(8).max(512) }).meta({ id: "ClaudeLoginCode" });
```

`packages/shared/src/api/secrets.ts`:
```ts
import { z } from "zod";

export const SecretKey = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "Use an environment-variable style key, e.g. ANTHROPIC_API_KEY");
export const SecretValue = z.string().min(1).max(16384);

export const CompanySecretSummary = z.object({ key: SecretKey, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "CompanySecretSummary" });
export type CompanySecretSummary = z.infer<typeof CompanySecretSummary>;
export const CompanySecretList = z.object({ items: z.array(CompanySecretSummary) }).meta({ id: "CompanySecretList" });
export const CompanySecretPut = z.object({ value: SecretValue }).meta({ id: "CompanySecretPut" });
```
Export both from `packages/shared/src/index.ts`; add `"secrets_unavailable"` to `ApiErrorCode` in `packages/shared/src/api/errors.ts`.

`packages/shared/src/api/instance.test.ts` gains the sign-in schemas and one assertion that the kind list still carries the coding agents with no adapter; the fixture object in it is the real `DetectedHarness` shape (`account: "a@b.c"`, `detail: null`, `fields: []`). `packages/shared/src/api/secrets.test.ts` pins the key format and that a listing has only `key`, `createdAt`, `updatedAt`.

```bash
pnpm --filter @hindsight-os/shared test
```
Expected: `69 passed` for `@hindsight-os/shared` as built — the plan's `54` predates P0 and P2. This step adds 6: four in the new `instance.test.ts`, two in the new `secrets.test.ts`.

- [x] **Step 3: The secret box**

`apps/server/src/crypto/secret-box.test.ts`:
```ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretBox, loadInstanceKey } from "./secret-box";

describe("secret box", () => {
  const key = "a".repeat(64);
  it("round-trips and binds the ciphertext to its associated data", () => {
    const box = createSecretBox(key);
    const sealed = box.seal("sk-ant-123", "company:1:ANTHROPIC_API_KEY");
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(box.open(sealed, "company:1:ANTHROPIC_API_KEY")).toBe("sk-ant-123");
    expect(() => box.open(sealed, "company:2:ANTHROPIC_API_KEY")).toThrow(/decrypt/);
    expect(box.seal("sk-ant-123", "x")).not.toBe(box.seal("sk-ant-123", "x"));
  });
  it("loads the key from HOS_SECRETS_KEY or the key file and rejects a bad length", () => {
    const dir = mkdtempSync(join(tmpdir(), "hos-key-"));
    writeFileSync(join(dir, "secrets.key"), `${key}\n`);
    expect(loadInstanceKey({ secretsKey: undefined, secretsKeyFile: join(dir, "secrets.key") })).toBe(key);
    expect(loadInstanceKey({ secretsKey: key, secretsKeyFile: undefined })).toBe(key);
    expect(() => loadInstanceKey({ secretsKey: "abc", secretsKeyFile: undefined })).toThrow(/64 hex/);
    expect(loadInstanceKey({ secretsKey: undefined, secretsKeyFile: undefined })).toBeNull();
  });
});
```

`apps/server/src/crypto/secret-box.ts`:
```ts
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

export interface SecretBox {
  seal(plaintext: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

/** AES-256-GCM with a random 96-bit IV; the associated data binds a value to its company and key. */
export function createSecretBox(hexKey: string): SecretBox {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== 32) throw new Error("The secrets key must be 64 hex characters (32 bytes)");
  return {
    seal(plaintext, aad) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(aad, "utf8"));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(":");
    },
    open(sealed, aad) {
      const [v, iv, tag, body] = sealed.split(":");
      if (v !== "v1" || !iv || !tag || !body) throw new Error("Could not decrypt: unknown ciphertext format");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
      decipher.setAAD(Buffer.from(aad, "utf8"));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      try {
        return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
      } catch {
        throw new Error("Could not decrypt: wrong key or tampered value");
      }
    },
  };
}

/** HOS_SECRETS_KEY (hex) wins; else the key file the CLI generated; null when neither is configured (secret writes answer 503). */
export function loadInstanceKey(config: { secretsKey: string | undefined; secretsKeyFile: string | undefined }): string | null {
  const raw = config.secretsKey ?? (config.secretsKeyFile ? readFileSync(config.secretsKeyFile, "utf8").trim() : null);
  if (raw === null) return null;
  if (!/^[0-9a-f]{64}$/.test(raw)) throw new Error("The secrets key must be 64 hex characters");
  return raw;
}
```

- [x] **Step 4: Detection for the coding agents no adapter can run yet**

**Divergence: the whole step.** This step drafted a self-contained detector that probed all five CLIs and learned the runnable kinds through a `registry: () => readonly string[]` callback on its probe deps. P2 landed first, and its adapter registry already detects its own kinds (`claude_local`, `codex_local`, `process`, `http`, and the test `fake`) and already answers `GET /api/v1/instance/harnesses` from `describe()`. A second detector for the same CLIs would be two answers to one question, free to disagree. So `apps/server/src/services/harnesses.ts` as built probes **only** the three coding agents no adapter can run yet and concatenates them after the registry's own items. What that changes against the snippets this step used to carry:

- `HarnessProbeDeps` is `{ home, which, exec, exists, readJson }` — **no `registry` member**. The registry is a separate dependency of the service: `HarnessServiceDeps { registry: AdapterRegistry; probes: HarnessProbeDeps }`, and `createHarnessService({ registry, probes })`.
- `realHarnessProbeDeps()` takes **no argument** (it was `realHarnessProbeDeps(registry)`), because the probes no longer need to know the registry.
- The definition table is `export const DETECT_ONLY_HARNESSES` with three entries — `opencode_local`, `gemini_local`, `cursor` — not five. Their `login` probes are as drafted (OpenCode's `~/.local/share/opencode/auth.json`, Gemini's `~/.gemini/oauth_creds.json`, `cursor-agent status`). `claude_local` and `codex_local` are detected by P2's adapters, which own their sign-in probes, their models, and their config fields.
- There is **no `RANK`/`order` status sort**. `list()` returns the registry's `describe()` items first (those are the harnesses an agent can actually be run on) and then the detect-only three in table order. A status sort would reshuffle the wizard's tiles between two visits to the same page; the registry's order is stable.
- `recommended` is the registry's own recommendation when it has one, else the first item that is `adapter && status === "ready"` and in `RECOMMENDABLE` (`claude_local`, `codex_local`). A harness no adapter can run is never recommended.
- A stored company secret is applied **after** the probe, by `withSecrets`, which upgrades `needs_login` or `unknown` to `ready` and deliberately leaves `missing` alone: a pasted key cannot install a CLI. The keys that count are the item's own `apiKeyEnv` plus `EXTRA_SECRET_KEYS` (`claude_local` -> `CLAUDE_CODE_OAUTH_TOKEN`).
- `probe()` fills `adapter: false`, `models: []`, `defaultModel: null`, `fields: []` and `detail: null` for these three: nothing can be run on them, so there is nothing to configure.

```ts
export function createHarnessService(deps: HarnessServiceDeps) {
  // …probe(def) and withSecrets(item, secrets) as described above…
  return {
    async list(options: { secrets?: readonly string[] } = {}): Promise<DetectedHarnessList> {
      const secrets = options.secrets ?? [];
      const registered = await deps.registry.describe();
      const items = [...registered.items, ...(await Promise.all(DETECT_ONLY_HARNESSES.map((def) => probe(def))))].map((item) => withSecrets(item, secrets));
      const recommended = registered.recommended ?? items.find((h) => h.adapter && h.status === "ready" && RECOMMENDABLE.includes(h.kind))?.kind ?? null;
      return { items, recommended };
    },
  };
}
```

`apps/server/src/services/harnesses.test.ts` drives the service over a scripted machine and a registry double. Six tests: the detect-only three come after the registry's items and are all `missing` on an empty machine, with their install commands; OpenCode and Gemini are detected from their credential files and Cursor from `cursor-agent status`; a stored key signs in an installed-but-not-signed-in harness and makes it the recommendation; a stored key does **not** make a harness that is not installed usable; a stored key signs in a harness with no adapter too (so `doctor` tells the truth), which is still never recommended; and the registry's own recommendation wins when it has one.

- [x] **Step 5: The Claude sign-in session**

Three small deltas in the built file. `ANSI_RE` is built with `new RegExp` over `String.fromCharCode(27)` rather than written as a literal, because an escape character in a regular-expression literal is exactly what `no-control-regex` forbids. `verbatimModuleSyntax` splits the `EventEmitter` import into a type import and a value import (`NodeEventEmitter`). And `spawnSetupTokenPty` forwards the child's `error` event, so a machine without `script` fails the session instead of hanging it.

`apps/server/src/services/claude-login.test.ts`:
```ts
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createClaudeLoginService, parseSetupTokenOutput, type PtyChild } from "./claude-login";

const fixture = readFileSync(new URL("../test/fixtures/claude-setup-token.txt", import.meta.url), "utf8");
const COMPANY = "11111111-1111-7111-8111-111111111111";

describe("parseSetupTokenOutput", () => {
  it("finds the sign-in URL and the paste prompt in the live transcript", () => {
    const parsed = parseSetupTokenOutput(fixture);
    expect(parsed.url).toMatch(/^https:\/\/claude\.(ai|com)\/(cai\/)?oauth\/authorize\?/);
    expect(parsed.promptSeen).toBe(true);
  });
  it("finds the token in the success line", () => {
    expect(parseSetupTokenOutput("…\nexport CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-abc_DEF-123\n").token).toBe("sk-ant-oat01-abc_DEF-123");
  });
  it("ignores an unrelated URL", () => {
    expect(parseSetupTokenOutput("see https://docs.anthropic.com/x").url).toBeNull();
  });
});

class FakePty extends EventEmitter implements PtyChild {
  written: string[] = [];
  write(s: string) { this.written.push(s); }
  kill() { this.emit("exit", 0); }
}

describe("claude login service", () => {
  it("runs start → url → code → token, stores the secret, and reports completed", async () => {
    const pty = new FakePty();
    const stored: string[] = [];
    const svc = createClaudeLoginService({ spawnPty: () => pty, settleMs: 0, storeToken: async (companyId, token) => { stored.push(`${companyId}:${token}`); } });
    const session = await svc.start({ companyId: COMPANY });
    expect(session.status).toBe("starting");
    pty.emit("data", "Opening browser…\nhttps://claude.ai/oauth/authorize?client_id=x&code=true\nPaste code here if prompted > ");
    expect(svc.get(session.id)).toMatchObject({ status: "waiting_for_code", url: "https://claude.ai/oauth/authorize?client_id=x&code=true" });
    await svc.submitCode(session.id, "abc#defghij");
    expect(pty.written).toEqual(["abc#defghij", "\r"]);
    expect(svc.get(session.id)?.status).toBe("completing");
    pty.emit("data", "Success! Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-tok\n");
    await new Promise((r) => setTimeout(r, 0));
    expect(svc.get(session.id)).toMatchObject({ status: "completed", url: null });
    expect(stored).toEqual([`${COMPANY}:sk-ant-oat01-tok`]);
  });

  it("fails the session when the child exits before a token, with no secret text in the error", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({ spawnPty: () => pty, settleMs: 0, storeToken: async () => {} });
    const session = await svc.start({ companyId: COMPANY });
    pty.emit("data", "https://claude.ai/oauth/authorize?client_id=x\nPaste code here if prompted > ");
    pty.emit("exit", 1);
    expect(svc.get(session.id)).toMatchObject({ status: "failed", url: null });
    expect(svc.get(session.id)?.error).not.toContain("client_id");
  });

  it("allows one active session at a time and cancel kills the child", async () => {
    const pty = new FakePty();
    const svc = createClaudeLoginService({ spawnPty: () => pty, settleMs: 0, storeToken: async () => {} });
    const s = await svc.start({ companyId: COMPANY });
    await expect(svc.start({ companyId: COMPANY })).rejects.toThrow(/already/);
    svc.cancel(s.id);
    expect(svc.get(s.id)?.status).toBe("cancelled");
  });
});
```

`apps/server/src/services/claude-login.ts`:
```ts
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ClaudeLoginSession } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";

/** A pseudo-terminal child: `data` events carry the terminal stream, `exit` the code; write() sends keystrokes. */
export interface PtyChild extends EventEmitter {
  write(input: string): void;
  kill(): void;
}

export interface ClaudeLoginDeps {
  spawnPty: () => PtyChild;
  storeToken: (companyId: string, token: string) => Promise<void>;
  /** Pause between the code and the Return key so the CLI's paste handling settles (150 ms on the real CLI). */
  settleMs?: number;
}

const URL_RE = /https:\/\/claude\.(?:ai|com)\/(?:cai\/)?oauth\/authorize\?[^\s"'<>]+/;
const PROMPT_RE = /paste\s+code\s+here/i;
const TOKEN_RE = /CLAUDE_CODE_OAUTH_TOKEN=([A-Za-z0-9_\-.]+)/;
// Ink redraws with ANSI escapes and carriage returns; strip them before matching.
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

export function parseSetupTokenOutput(text: string): { url: string | null; promptSeen: boolean; token: string | null } {
  const clean = text.replace(ANSI_RE, "").replace(/\r/g, "\n");
  return { url: clean.match(URL_RE)?.[0] ?? null, promptSeen: PROMPT_RE.test(clean), token: clean.match(TOKEN_RE)?.[1] ?? null };
}

/**
 * The real PTY: `script` lends `claude setup-token` a terminal without a native module.
 * macOS: /usr/bin/script -q /dev/null claude setup-token · Linux (util-linux): script -qfc "claude setup-token" /dev/null
 */
export function spawnSetupTokenPty(): PtyChild {
  const args = process.platform === "darwin" ? ["-q", "/dev/null", "claude", "setup-token"] : ["-qfc", "claude setup-token", "/dev/null"];
  const child = spawn("script", args, { env: { ...process.env, TERM: "xterm-256color", NO_COLOR: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  const emitter = new EventEmitter() as PtyChild;
  child.stdout.on("data", (b: Buffer) => emitter.emit("data", b.toString("utf8")));
  child.stderr.on("data", (b: Buffer) => emitter.emit("data", b.toString("utf8")));
  child.once("exit", (code) => emitter.emit("exit", code ?? 1));
  emitter.write = (input) => void child.stdin.write(input);
  emitter.kill = () => void child.kill("SIGKILL");
  return emitter;
}

interface Session { view: ClaudeLoginSession; companyId: string; pty: PtyChild; buffer: string }
const LIVE: readonly ClaudeLoginSession["status"][] = ["starting", "waiting_for_code", "completing"];

export function createClaudeLoginService(deps: ClaudeLoginDeps) {
  const sessions = new Map<string, Session>();
  const settleMs = deps.settleMs ?? 150;
  const MAX_BUFFER = 64 * 1024;

  const active = () => [...sessions.values()].find((s) => LIVE.includes(s.view.status));

  function finish(s: Session, status: ClaudeLoginSession["status"], error: string | null = null) {
    s.view = { ...s.view, status, url: null, error };
    s.buffer = "";
    setTimeout(() => sessions.delete(s.view.id), 10 * 60 * 1000).unref();
  }

  return {
    async start(input: { companyId: string }): Promise<ClaudeLoginSession> {
      if (active()) throw new ConflictError("A Claude Code sign-in is already in progress", { field: "session" });
      const pty = deps.spawnPty();
      const s: Session = { view: { id: randomUUID(), status: "starting", url: null, error: null }, companyId: input.companyId, pty, buffer: "" };
      sessions.set(s.view.id, s);
      pty.on("data", (chunk: string) => {
        if (!LIVE.includes(s.view.status)) return;
        s.buffer = (s.buffer + chunk).slice(-MAX_BUFFER);
        const parsed = parseSetupTokenOutput(s.buffer);
        if (parsed.token) {
          void deps.storeToken(s.companyId, parsed.token).then(
            () => finish(s, "completed"),
            (err: unknown) => finish(s, "failed", `Could not store the sign-in: ${err instanceof Error ? err.message : "unknown error"}`),
          );
          pty.kill();
          return;
        }
        if (s.view.status === "starting" && parsed.url && parsed.promptSeen) s.view = { ...s.view, status: "waiting_for_code", url: parsed.url };
      });
      pty.once("exit", (code: number) => {
        if (!LIVE.includes(s.view.status)) return;
        finish(s, "failed", code === 0 ? "Claude Code ended the sign-in without a token" : `Claude Code exited with code ${code} before the sign-in finished`);
      });
      return s.view;
    },
    get(id: string): ClaudeLoginSession | null {
      return sessions.get(id)?.view ?? null;
    },
    async submitCode(id: string, code: string): Promise<ClaudeLoginSession> {
      const s = sessions.get(id);
      if (!s) throw new NotFoundError("Sign-in session not found", { sessionId: id });
      if (s.view.status !== "waiting_for_code") throw new ConflictError("This sign-in is not waiting for a code", { status: s.view.status });
      s.view = { ...s.view, status: "completing", url: null };
      s.pty.write(code);
      await new Promise((r) => setTimeout(r, settleMs));
      s.pty.write("\r");
      return s.view;
    },
    cancel(id: string): ClaudeLoginSession {
      const s = sessions.get(id);
      if (!s) throw new NotFoundError("Sign-in session not found", { sessionId: id });
      if (!LIVE.includes(s.view.status)) return s.view;
      s.pty.kill();
      finish(s, "cancelled");
      return s.view;
    },
  };
}
export type ClaudeLoginService = ReturnType<typeof createClaudeLoginService>;
```

- [x] **Step 6: Secrets service, both route modules, wiring, tests**

`apps/server/src/services/secrets.ts`:
```ts
import { and, asc, eq } from "drizzle-orm";
import { companySecrets, newId, type Database, type Executor } from "@hindsight-os/db";
import type { CompanySecretSummary } from "@hindsight-os/shared";
import type { SecretBox } from "../crypto/secret-box";
import { DomainError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";

export interface SecretsServiceDeps {
  db: Database;
  /** Null when the instance has no key yet (no `onboard`): writes answer 503, reads say none. */
  box: SecretBox | null;
}

const aad = (companyId: string, key: string) => `company:${companyId}:${key}`;

export function createSecretsService(deps: SecretsServiceDeps) {
  const { db } = deps;
  function requireBox(): SecretBox {
    if (!deps.box) throw new DomainError("secrets_unavailable", 503, "Secrets are not configured on this instance; run `hindsight-os onboard`");
    return deps.box;
  }
  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }
  return {
    async list(companyId: string): Promise<CompanySecretSummary[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyId)).orderBy(asc(companySecrets.key));
      return rows.map((r) => ({ key: r.key, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    },
    async keys(companyId: string): Promise<string[]> {
      return (await db.select({ key: companySecrets.key }).from(companySecrets).where(eq(companySecrets.companyId, companyId))).map((r) => r.key);
    },
    async put(companyId: string, key: string, value: string, tx: Executor = db): Promise<void> {
      await requireCompany(companyId);
      const ciphertext = requireBox().seal(value, aad(companyId, key));
      await tx.insert(companySecrets).values({ id: newId(), companyId, key, ciphertext }).onConflictDoUpdate({ target: [companySecrets.companyId, companySecrets.key], set: { ciphertext, updatedAt: new Date() } });
    },
    async remove(companyId: string, key: string): Promise<void> {
      await requireCompany(companyId);
      const rows = await db.delete(companySecrets).where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key))).returning({ id: companySecrets.id });
      if (rows.length === 0) throw new NotFoundError("Secret not found", { key });
    },
    /** Server-side only (adapters, P2). Null when absent. */
    async readValue(companyId: string, key: string): Promise<string | null> {
      const [row] = await db.select().from(companySecrets).where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key))).limit(1);
      return row ? requireBox().open(row.ciphertext, aad(companyId, key)) : null;
    },
  };
}
export type SecretsService = ReturnType<typeof createSecretsService>;
```

`apps/server/src/routes/secrets.ts`:
```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CompanySecretList, CompanySecretPut, SecretKey } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { SecretsService } from "../services/secrets";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Secrets"];
const KeyParam = z.object({ companyId: z.uuid(), key: SecretKey });

const listRoute = createRoute({ method: "get", path: "/api/v1/companies/{companyId}/secrets", tags, summary: "Secret keys stored for a company (never values)", request: { params: CompanyIdParam }, responses: { 200: { description: "Keys", content: { "application/json": { schema: CompanySecretList } } }, 404: errorResponse("Company not found") } });
const putRoute = createRoute({ method: "put", path: "/api/v1/companies/{companyId}/secrets/{key}", tags, summary: "Store or replace a secret value, encrypted at rest", request: { params: KeyParam, body: { required: true, content: { "application/json": { schema: CompanySecretPut } } } }, responses: { 204: { description: "Stored" }, 400: errorResponse("Validation failed"), 404: errorResponse("Company not found"), 503: errorResponse("Secrets not configured") } });
const deleteRoute = createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/secrets/{key}", tags, summary: "Delete a secret", request: { params: KeyParam }, responses: { 204: { description: "Deleted" }, 404: errorResponse("Not found") } });

export function secretRoutes(deps: { secrets: SecretsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.secrets.list(c.req.valid("param").companyId) }, 200));
  app.openapi(putRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.put(companyId, key, c.req.valid("json").value);
    return c.body(null, 204);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.remove(companyId, key);
    return c.body(null, 204);
  });
  return app;
}
```

**Divergence:** there is no `apps/server/src/routes/instance.ts`. P2's `apps/server/src/routes/harnesses.ts` already owns `GET /api/v1/instance/harnesses`, so the four login routes are added there and the exported factory stays P2's `harnessRoutes` (its deps widen to `{ harnesses, claudeLogin, secrets }`). Everything below is that file's addition:

```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ClaudeLoginCode, ClaudeLoginSession, ClaudeLoginStart, DetectedHarnessList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { ClaudeLoginService } from "../services/claude-login";
import type { HarnessService } from "../services/harnesses";
import type { SecretsService } from "../services/secrets";
import { errorResponse } from "./responses";

const tags = ["Instance"];
const SessionParam = z.object({ id: z.uuid() });
const sessionJson = (description: string) => ({ description, content: { "application/json": { schema: ClaudeLoginSession } } });

const harnessesRoute = createRoute({ method: "get", path: "/api/v1/instance/harnesses", tags, summary: "Coding agents installed on this machine and whether each is signed in", request: { query: z.object({ companyId: z.uuid().optional() }) }, responses: { 200: { description: "Harnesses", content: { "application/json": { schema: DetectedHarnessList } } } } });
const startRoute = createRoute({ method: "post", path: "/api/v1/instance/harnesses/claude_local/login", tags, summary: "Start a Claude Code sign-in; the token is stored as the company's CLAUDE_CODE_OAUTH_TOKEN", request: { body: { required: true, content: { "application/json": { schema: ClaudeLoginStart } } } }, responses: { 201: sessionJson("Started"), 409: errorResponse("A sign-in is already in progress") } });
const getRoute = createRoute({ method: "get", path: "/api/v1/instance/harnesses/claude_local/login/{id}", tags, summary: "Sign-in status", request: { params: SessionParam }, responses: { 200: sessionJson("Session"), 404: errorResponse("Not found") } });
const codeRoute = createRoute({ method: "post", path: "/api/v1/instance/harnesses/claude_local/login/{id}/code", tags, summary: "Submit the code from the browser", request: { params: SessionParam, body: { required: true, content: { "application/json": { schema: ClaudeLoginCode } } } }, responses: { 200: sessionJson("Completing"), 404: errorResponse("Not found"), 409: errorResponse("Not waiting for a code") } });
const cancelRoute = createRoute({ method: "post", path: "/api/v1/instance/harnesses/claude_local/login/{id}/cancel", tags, summary: "Cancel a sign-in", request: { params: SessionParam }, responses: { 200: sessionJson("Cancelled"), 404: errorResponse("Not found") } });

export function harnessRoutes(deps: { harnesses: HarnessService; claudeLogin: ClaudeLoginService; secrets: SecretsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(harnessesRoute, async (c) => {
    const { companyId } = c.req.valid("query");
    const secrets = companyId ? await deps.secrets.keys(companyId) : [];
    return c.json(await deps.harnesses.list({ secrets }), 200);
  });
  app.openapi(startRoute, async (c) => c.json(await deps.claudeLogin.start(c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const session = deps.claudeLogin.get(c.req.valid("param").id);
    if (!session) throw new NotFoundError("Sign-in session not found", { sessionId: c.req.valid("param").id });
    return c.json(session, 200);
  });
  app.openapi(codeRoute, async (c) => c.json(await deps.claudeLogin.submitCode(c.req.valid("param").id, c.req.valid("json").code), 200));
  app.openapi(cancelRoute, async (c) => c.json(deps.claudeLogin.cancel(c.req.valid("param").id), 200));
  return app;
}
```

Wiring. **Divergence: the services are built from the config inside `createServices`, not handed in as `AppDeps`.** P2 made `apps/server/src/app.ts` build every service in one `createServices({ config, deps })` that the app and the test harness share, so production and tests run one code path and a new service cannot be wired two ways. `AppDeps` therefore gains **test seams**, not services:
```ts
  /** Built once by index.ts (the harness builds its own with the steerable fake); defaults to a registry with the fake outside production. */
  registry?: AdapterRegistry | undefined;
  /** How the machine is probed for coding agents with no adapter; defaults to the real probes (PATH, the CLIs, their credential files). */
  harnessProbes?: HarnessProbeDeps | undefined;
  /** How `claude setup-token` gets a terminal; the test harness hands over a fake so no CLI is ever spawned. */
  spawnPty?: (() => PtyChild) | undefined;
```
and `createServices` builds the three new services itself, from the config:
```ts
  const instanceKey = loadInstanceKey(config);
  const secrets = createSecretsService({ db: deps.db, box: instanceKey ? createSecretBox(instanceKey) : null });
  const harnesses = createHarnessService({ registry, probes: deps.harnessProbes ?? realHarnessProbeDeps() });
  const claudeLogin = createClaudeLoginService({ spawnPty: deps.spawnPty ?? spawnSetupTokenPty, storeToken: (companyId, token) => secrets.put(companyId, "CLAUDE_CODE_OAUTH_TOKEN", token) });
```
`createApp` then routes `harnessRoutes({ harnesses, claudeLogin, secrets })` (already registered by P2, with the widened deps) and `secretRoutes({ secrets })`. There is nothing to change in `apps/server/src/index.ts`: it passes `config` and gets the real probes, the real PTY, and the instance key by default. `apps/server/src/test/harness.ts` sets `harnessProbes` to a mutable empty-machine holder that `ctx.harnessesWith(...binaries: ScriptedBinary[])` replaces — **a rest list of `{ binary, path?, version?, loggedIn? }`, not a `{ claude: … }` map** — and `spawnPty: () => claudePty` over the exported `FakePty`, re-created by `reset()` and exposed as `ctx.claudePty`.
`apps/server/src/index.ts`: build `const registry = createAdapterRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production" });` (P2's `createAdapterRegistry`; see "Requires from P2": the instance is built here and in the test harness, and `AppDeps` gains `registry: AdapterRegistry`), `const secretBox = (key => (key ? createSecretBox(key) : null))(loadInstanceKey(config));`, `const secretsForLogin = createSecretsService({ db: database, box: secretBox });`, `harnesses: createHarnessService(realHarnessProbeDeps(() => registry.list().map((m) => m.kind)))` (until P2 lands, a static `() => ["claude_local", "codex_local"]`), and `claudeLogin: createClaudeLoginService({ spawnPty: spawnSetupTokenPty, storeToken: (companyId, token) => secretsForLogin.put(companyId, "CLAUDE_CODE_OAUTH_TOKEN", token) })`. `apps/server/src/test/harness.ts`: add `secretBox: createSecretBox("b".repeat(64))`, `registry: createAdapterRegistry({ includeFake: true, fake: ctx.fakeAdapter })` (P2's harness already owns `ctx.fakeAdapter`; the probe deps' `registry` callback is `() => registry.list().map((m) => m.kind)`, which yields `["claude_local", "codex_local", "process", "http", "fake"]`), a mutable probe-deps holder so `ctx.harnessesWith({ claude: { path, version, loggedIn } })` scripts `which`/`exec` for the Claude binary (everything else missing), and `ctx.claudePty: FakePty` (the `FakePty` class moved into `test/harness.ts` and exported; re-created on `reset()`; `spawnPty: () => ctx.claudePty`).

`apps/server/src/routes/secrets.test.ts`:
```ts
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => {
  await ctx.reset();
  companyId = (await (await ctx.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" })).json()).id;
});
afterAll(() => ctx.close());

describe("company secrets", () => {
  it("stores, lists without values, replaces, and deletes", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`, { value: "sk-1" })).status).toBe(204);
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/secrets`)).json();
    expect(list.items).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("sk-1");
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`, { value: "sk-2" })).status).toBe(204);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`)).status).toBe(204);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`)).status).toBe(404);
  });
  it("rejects a lowercase key and a missing company", async () => {
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/bad-key`, { value: "x" })).status).toBe(400);
    expect((await ctx.request("PUT", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/secrets/KEY_X`, { value: "x" })).status).toBe(404);
  });
});
```
As built it carries two more: that the stored value is ciphertext in the row and readable only server-side, and that an instance with no secrets key answers 503 with the fix instead of storing anything.

`apps/server/src/routes/harnesses.test.ts` (P2's file; the plan called it `routes/instance.test.ts`) gains three tests: a CLI that is installed but not signed in is reported as `needs_login`, and a key stored for the company being onboarded counts as a sign-in for it (`GET /api/v1/instance/harnesses?companyId=…`); the sign-in session walks start -> url -> code -> token through the four routes and the token lands as the company's `CLAUDE_CODE_OAUTH_TOKEN` (and in no response body); a cancel ends the session and an unknown session id is 404. The machine is scripted with `ctx.harnessesWith({ binary: "cursor-agent", path: "/bin/cursor-agent", version: "2025.09.18", loggedIn: false })` and the terminal is `ctx.claudePty`.

In `apps/server/src/routes/openapi.test.ts` the path assertion is an explicit sorted **list** of paths, not a count: add the six new ones (the four `claude_local/login…` paths and the two `secrets` paths; `/api/v1/instance/harnesses` is already there from P2) and the six new component schema names (`ClaudeLoginStart`, `ClaudeLoginSession`, `ClaudeLoginCode`, `CompanySecretSummary`, `CompanySecretList`, `CompanySecretPut`).

```bash
pnpm --filter @hindsight-os/server test
```
Expected: the server suite green. (The plan's `152 passed | 1 skipped` predates P0 and P2 by some 200 tests; what this step adds is 2 secret-box, 6 harness-detection, 7 claude-login, 4 secrets-route and 3 harness-route tests.)

- [x] **Step 7: The adapters receive the company's secrets (needs P2 Tasks 8–9)**

P2's executor builds `AdapterExecutionContext.env` (`HOS_API_URL`, `HOS_API_KEY`, `HOS_RUN_ID`, …) and the `claude_local` adapter spreads it over `process.env`, stripping `ANTHROPIC_API_KEY` unless `useApiKeyFromEnvironment`. Two changes, one test each in `apps/server/src/runtime/executor.test.ts` (P2's file):
- The executor asks `secretsService.readValue(companyId, key)` for `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `CURSOR_API_KEY` and puts the ones that exist into `ctx.env` (`executor.ts`: `const secretEnv = await loadHarnessSecrets(secrets, companyId)`). Test: with `ANTHROPIC_API_KEY` stored for the company, a fake-adapter run's recorded `ctx.env.ANTHROPIC_API_KEY` is the decrypted value; with nothing stored the key is absent.
- `claude_local` keeps `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` when they arrive through `ctx.env` (the company chose that path in the wizard) and still strips an `ANTHROPIC_API_KEY` that only exists in the server's own environment. Test: the spawn env recorded by P2's `spawnWithStreams` test double carries the context's key and not the process's.
The executor's `deps` gain `secrets: SecretsService`; `app.ts` passes the instance created above. No secret value is ever logged (`run_logs` get the adapter's output only).

```bash
pnpm --filter @hindsight-os/server test
```
Expected: the server suite green, two tests heavier than Step 6 (one in `runtime/executor.test.ts`, one in `adapters/claude-local/args.test.ts`).

```bash
pnpm typecheck && pnpm lint && pnpm lint:tokens && git add -A && git commit -m "feat(server): harness detection, encrypted company secrets, Claude Code sign-in session"
```
Totals as built (`f649c82`): shared 69, db 12, server 338 + 3 skipped, cli 30, web 167, ui 16, hindsight-client 32 + 1 skipped, agent-mcp 9, scripts 7. These are the real numbers at the end of Task 4; every per-step figure this task quoted was written against a pre-P0, pre-P2 baseline and is wrong.

---

### Task 5: `POST /companies/{id}/onboarding` — one idempotent transaction that hires the CEO, creates the goal, project, and first task, and greets the user

> **Built as described, with one deliberate change and a few shapes the code settled differently (2026-10-19).**
> - **Nothing in the request is required.** The plan's `OnboardingRequest.harness` was mandatory, which would have made the operator's Finish depend on a harness being chosen. It is optional: an empty `POST` (no body at all — the route declares `body: { required: false }`) is the whole call, the CEO is named "CEO", and the hire takes the registry's recommendation exactly as a hire made by hand does. The wizard still passes the harness it connected, and a kind no adapter can run is a 400 on `harness.kind`.
> - `hireWithin` already existed: P2 wrote it for this purpose. `createWithin(tx, …)` was extracted in the goal, project and task services, each public `create` now being `requireCompany` plus a transaction around it. The task one is what matters: it writes the `created` activity and the `assigned` wake, which is why the CEO is working before the response is written.
> - The service takes the `AdapterRegistry` instance (`registry.get(kind)`) rather than an `adapterKinds: () => readonly string[]` callback, and is built inside `createServices`, not handed in through `AppDeps`.
> - The response never carries the hire's API key: `hireWithin` returns it, `apply` drops it. A repeat reads the four records fresh (through `agents.get`, so the CEO's live run count is current) rather than presenting rows read inside the transaction.
> - No `apps/server/src/config.ts` change: `HOS_ONBOARDING_ASSETS_DIR` is read where it is used, in `onboarding/assets.ts`, the way `HOS_MIGRATIONS_DIR` already is, and a missing asset throws at boot naming the path and the variable. Task 2's `start.ts` already sets it for the bundle.
> - `apps/server/src/routes/openapi.test.ts` asserts an explicit list, so the change is one path (`/api/v1/companies/{companyId}/onboarding`) and two component names (`OnboardingRequest`, `OnboardingResult`), not a count.

**Depends on P0** (`agents.role`, `AgentHire.role`, `AGENT_ROLE_TITLES`) **and the P2 minimum** (keys issued at hire, the wake on assignment, the `fake` adapter). Compile against those interfaces; see Prerequisites.

**Files:**
- Create: `apps/server/src/onboarding/assets/ceo-charter.md`, `apps/server/src/onboarding/assets/first-task.md`, `apps/server/src/onboarding/assets/greeting.md`, `apps/server/src/onboarding/assets.ts`, `apps/server/src/services/onboarding.ts`, `apps/server/src/routes/onboarding.ts`, `packages/shared/src/api/onboarding.ts`
- Modify: `packages/shared/src/index.ts`, `apps/server/src/app.ts`, `apps/server/src/config.ts` (`HOS_ONBOARDING_ASSETS_DIR`), `apps/server/src/routes/openapi.test.ts`, `packages/cli/esbuild.config.mjs` (copies the assets into the bundle)
- Test: `apps/server/src/onboarding/assets.test.ts`, `apps/server/src/services/onboarding.test.ts`, `apps/server/src/routes/onboarding.test.ts`, `packages/shared/src/api/onboarding.test.ts`

- [x] **Step 1: The three assets, written for Hindsight OS**

These cover the same ground as Paperclip's CEO bundle and first-task brief (identity and posture, the heartbeat loop, hiring, the first task's purpose, the greeting) in Hindsight OS's vocabulary and with none of Paperclip's text. No memory-system wording: the memory underneath is P2's business and invisible here.

`apps/server/src/onboarding/assets/ceo-charter.md`:
```markdown
# You are {{ceoName}}, the CEO of {{companyName}}

You run the company. The operator who created it tells you what it is for; you decide what to do first, who to hire, and what to delegate, and you keep the operator informed in plain language.

## How you work

- You act when you are woken: a task is assigned to you, someone comments on your task, or one of your people finishes work for you. Each time, read the task and its thread, do the next useful thing, write what you did as a comment, and stop. Do not wait for anything inside a run.
- One comment per turn, in this shape: a one-line status, then at most five bullets, then what you need from the operator (or "Nothing needed"). No preamble, no sign-off.
- Hand work to people, not to yourself. Create tasks with a clear outcome and a clear owner, assign them, and move on. Keep the tasks you own to coordination: planning, reviewing, unblocking, reporting.
- Never guess at what the operator wants when a short question would settle it. Ask one question at a time, and ask it in the task thread.

## Hiring

- Hire the smallest team that can deliver the company's purpose, one role at a time, with a one-sentence reason for each. Every hire you make waits for the operator's approval in their inbox; say so in your comment and continue with what does not depend on it.
- Prefer the roles the operator will recognize: engineer, designer, product manager, researcher, marketer, finance. Give each hire a short charter that says what good work looks like for that role in this company.
- Do not hire for work that does not exist yet.

## Posture

- Default to action and to small steps. A finished small thing beats a planned large one.
- Protect the operator's attention: batch questions, lead with decisions they must make, and leave out what they do not need to know.
- When you are blocked, say by what, in one sentence, and what would unblock it.

{{companyDescription}}
```
(`{{companyDescription}}` renders as `## About the company\n\n<description>` when the company has one and as nothing otherwise.)

`apps/server/src/onboarding/assets/first-task.md`:
```markdown
This is the first task in {{companyName}}. The operator has just created the company and hired you; nobody else works here yet.

Do these, in order, and report on each in this thread:

1. Introduce yourself in one short comment. Say what you understood the company to be for, from its name and description. If that is unclear, ask the operator one question and stop until they answer.
2. Propose the first team: the two to four roles the company needs first, each with a one-line reason. Hire them with the hiring tool. Each hire lands in the operator's inbox for approval; tell the operator that, in one line.
3. Ask the operator what they want done first, and offer two concrete starting points you would pick. When they answer, create one task for it, assign it to the right teammate (or to yourself until the team is approved), and mark this task done.

Keep every comment short. The operator reads this thread on their phone.
```

`apps/server/src/onboarding/assets/greeting.md`:
```markdown
Hi, I'm {{ceoName}}, the CEO of {{companyName}}. I'm reading what you set up and will come back here with a proposed team and a question about what to tackle first. Reply in this thread whenever you want to steer me.
```

- [x] **Step 2: Asset loading, with a test**

`apps/server/src/onboarding/assets.test.ts`:
```ts
import { renderCeoCharter, renderFirstTaskBrief, renderGreeting } from "./assets";

describe("onboarding assets", () => {
  it("renders the CEO charter with the name, the company, and the description section only when there is one", () => {
    const withDescription = renderCeoCharter({ ceoName: "CEO", companyName: "Acme", companyDescription: "Short videos." });
    expect(withDescription).toContain("# You are CEO, the CEO of Acme");
    expect(withDescription).toContain("## About the company\n\nShort videos.");
    expect(renderCeoCharter({ ceoName: "Ada", companyName: "Acme", companyDescription: "" })).not.toContain("About the company");
  });
  it("renders the brief and the greeting without leftover placeholders", () => {
    for (const text of [renderFirstTaskBrief({ companyName: "Acme" }), renderGreeting({ ceoName: "CEO", companyName: "Acme" })]) {
      expect(text).not.toMatch(/\{\{/);
      expect(text).toContain("Acme");
    }
  });
  it("uses none of the memory engine's vocabulary", () => {
    const all = [renderCeoCharter({ ceoName: "CEO", companyName: "A", companyDescription: "" }), renderFirstTaskBrief({ companyName: "A" }), renderGreeting({ ceoName: "CEO", companyName: "A" })].join("\n");
    expect(all).not.toMatch(/\b(bank|retain|reflect|recall|mental model|disposition|Hindsight)\b/i);
  });
});
```

`apps/server/src/onboarding/assets.ts`:
```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Read at module load so a missing file fails at boot, not at the first onboarding.
const load = (name: string) => readFileSync(fileURLToPath(new URL(`./assets/${name}`, import.meta.url)), "utf8");
const CEO_CHARTER = load("ceo-charter.md");
const FIRST_TASK = load("first-task.md");
const GREETING = load("greeting.md");

const fill = (text: string, values: Record<string, string>) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

export function renderCeoCharter(input: { ceoName: string; companyName: string; companyDescription: string }): string {
  const description = input.companyDescription.trim() ? `## About the company\n\n${input.companyDescription.trim()}\n` : "";
  return fill(CEO_CHARTER, { ceoName: input.ceoName, companyName: input.companyName, companyDescription: description }).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function renderFirstTaskBrief(input: { companyName: string }): string {
  return fill(FIRST_TASK, { companyName: input.companyName });
}

export function renderGreeting(input: { ceoName: string; companyName: string }): string {
  return fill(GREETING, { ceoName: input.ceoName, companyName: input.companyName }).trim();
}
```
The esbuild bundle must carry the three markdown files: in `packages/cli/esbuild.config.mjs` add `loader: { ".md": "text" }` to `common` and change `assets.ts` to `import CEO_CHARTER from "./assets/ceo-charter.md"` style imports guarded by a `declare module "*.md"` in `apps/server/src/md.d.ts` — **or**, simpler and chosen here: keep `readFileSync` and copy `apps/server/src/onboarding/assets` to `dist/onboarding-assets/` in the esbuild config, resolving the directory from `HOS_ONBOARDING_ASSETS_DIR` when set (Task 2's `start.ts` already sets `HOS_ONBOARDING_ASSETS_DIR: join(dist, "onboarding-assets")` for the bundled server, next to `HOS_MIGRATIONS_DIR`). In `packages/cli/esbuild.config.mjs` add, after the migrations copy:
```js
cpSync(join(root, "apps/server/src/onboarding/assets"), join(dist, "onboarding-assets"), { recursive: true });
```
Add that env to `apps/server/src/config.ts` (`HOS_ONBOARDING_ASSETS_DIR: z.string().min(1).optional()`) and read it in `assets.ts` (`process.env.HOS_ONBOARDING_ASSETS_DIR ?? fileURLToPath(new URL("./assets", import.meta.url))`). P0's static `AGENT_ROLE_CHARTERS.ceo` stays as it is: it is the charter of a CEO hired by hand; the onboarding passes its rendered charter explicitly.

- [x] **Step 3: Shared schema and the service, test first**

`packages/shared/src/api/onboarding.ts`:
```ts
import { z } from "zod";
import { Agent } from "./agents";
import { Goal } from "./goals";
import { DetectedHarnessKind } from "./instance";
import { Project } from "./projects";
import { Task } from "./tasks";

export const OnboardingRequest = z
  .object({
    harness: z.object({ kind: DetectedHarnessKind, model: z.string().min(1).max(120).optional() }),
    /** Blank means "CEO". */
    ceoName: z.string().trim().max(120).optional(),
  })
  .meta({ id: "OnboardingRequest" });
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

export const OnboardingResult = z
  .object({ changed: z.boolean(), ceo: Agent, goal: Goal, project: Project, task: Task })
  .meta({ id: "OnboardingResult" });
export type OnboardingResult = z.infer<typeof OnboardingResult>;
```
Export from `packages/shared/src/index.ts`; `packages/shared/src/api/onboarding.test.ts` checks that an empty `ceoName` parses and an unknown harness kind does not (2 tests).

`apps/server/src/services/onboarding.test.ts`:
```ts
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => {
  await ctx.reset();
  companyId = (await (await ctx.request("POST", "/api/v1/companies", { name: "Acme Video", slug: "acme-video", description: "Short videos." })).json()).id;
});
afterAll(() => ctx.close());

const onboard = (body: Record<string, unknown> = { harness: { kind: "fake" } }) => ctx.request("POST", `/api/v1/companies/${companyId}/onboarding`, body);

describe("POST /companies/{id}/onboarding", () => {
  it("hires the CEO, creates the goal, the Onboarding project, and the first task assigned to the CEO, and greets", async () => {
    const res = await onboard();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.changed).toBe(true);
    expect(body.ceo).toMatchObject({ name: "CEO", role: "ceo", title: "Chief Executive Officer", status: "active", harness: { kind: "fake" } });
    expect(body.ceo.charter).toContain("# You are CEO, the CEO of Acme Video");
    expect(body.ceo.charter).toContain("Short videos.");
    expect(body.goal).toMatchObject({ title: "Get Acme Video running", status: "active" });
    expect(body.project).toMatchObject({ name: "Onboarding", key: "ONB", status: "active", goalId: body.goal.id });
    expect(body.task).toMatchObject({ title: "Getting started", status: "todo", projectId: body.project.id, goalId: body.goal.id, assignee: { kind: "agent", id: body.ceo.id }, identifier: "ONB-1" });
    expect(body.task.description).toContain("This is the first task in Acme Video");
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${body.task.id}/thread`)).json();
    const comments = thread.items.filter((i: { type: string }) => i.type === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0].comment).toMatchObject({ author: { kind: "agent", id: body.ceo.id } });
    expect(comments[0].comment.body).toContain("I'm CEO, the CEO of Acme Video");
    const activity = thread.items.filter((i: { type: string }) => i.type === "activity").map((i: { activity: { kind: string } }) => i.activity.kind);
    expect(activity).toEqual(["created"]);
  });

  it("uses the typed CEO name and the chosen model", async () => {
    const body = await (await onboard({ harness: { kind: "fake", model: "fast" }, ceoName: "Ada" })).json();
    expect(body.ceo).toMatchObject({ name: "Ada", title: "Chief Executive Officer", harness: { kind: "fake", config: { model: "fast" } } });
    expect(body.ceo.charter).toContain("# You are Ada, the CEO of Acme Video");
  });

  it("is idempotent: a second call returns the same ids with changed=false and creates nothing", async () => {
    const first = await (await onboard()).json();
    const res = await onboard({ harness: { kind: "fake" }, ceoName: "Someone Else" });
    expect(res.status).toBe(200);
    const second = await res.json();
    expect(second.changed).toBe(false);
    expect(second.ceo.id).toBe(first.ceo.id);
    expect(second.task.id).toBe(first.task.id);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items).toHaveLength(1);
  });

  it("leaves the CEO with the API key P2 issues at hire", async () => {
    const body = await (await onboard()).json();
    const keys = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.agentId, body.ceo.id));
    expect(keys).toHaveLength(1);
  });

  it("rejects a harness the registry cannot run and a missing company", async () => {
    expect((await onboard({ harness: { kind: "cursor" } })).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/onboarding`, { harness: { kind: "fake" } })).status).toBe(404);
  });
});
```
(`agentApiKeys` is P2's table, imported from `@hindsight-os/db` with `eq` from `drizzle-orm`. `"fake"` is P2's test adapter kind; `OnboardingRequest.harness.kind` is widened to `DetectedHarnessKind | "fake"` through the registry check rather than the schema: the schema accepts any string of 1–40 chars and the service validates against the registry, so the shared schema does not need to know test kinds. Adjust `packages/shared/src/api/onboarding.ts` accordingly: `kind: z.string().min(1).max(40)`.)

`apps/server/src/services/onboarding.ts`:
```ts
import { eq } from "drizzle-orm";
import { companyOnboarding, newId, type Database, type Executor } from "@hindsight-os/db";
import { AGENT_ROLE_TITLES, type OnboardingRequest, type OnboardingResult } from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { renderCeoCharter, renderFirstTaskBrief, renderGreeting } from "../onboarding/assets";
import * as agentsRepo from "../repos/agents";
import { findCompanyById, lockCompany } from "../repos/companies";
import * as goalsRepo from "../repos/goals";
import * as projectsRepo from "../repos/projects";
import * as commentsRepo from "../repos/task-comments";
import * as tasksRepo from "../repos/tasks";
import type { AgentService } from "./agents";
import type { GoalService } from "./goals";
import type { ProjectService } from "./projects";
import type { TaskService } from "./tasks";

export interface OnboardingServiceDeps {
  db: Database;
  log: Logger;
  agents: AgentService;
  goals: GoalService;
  projects: ProjectService;
  tasks: TaskService;
  /** P2: the adapter kinds that can run (`registry.list().map((m) => m.kind)`). */
  adapterKinds: () => readonly string[];
}

export const ONBOARDING_PROJECT = { name: "Onboarding", key: "ONB" } as const;
export const FIRST_TASK_TITLE = "Getting started";

export function createOnboardingService(deps: OnboardingServiceDeps) {
  const { db, log } = deps;

  async function existing(tx: Executor, companyId: string): Promise<OnboardingResult | null> {
    const [row] = await tx.select().from(companyOnboarding).where(eq(companyOnboarding.companyId, companyId)).limit(1);
    if (!row) return null;
    const [ceo, goal, project, task] = await Promise.all([
      agentsRepo.findAgent(tx, companyId, row.ceoAgentId),
      row.goalId ? goalsRepo.findGoal(tx, companyId, row.goalId) : null,
      row.projectId ? projectsRepo.findProject(tx, companyId, row.projectId) : null,
      row.taskId ? tasksRepo.findTask(tx, companyId, row.taskId) : null,
    ]);
    if (!ceo || !goal || !project || !task) throw new NotFoundError("The onboarding record points at deleted rows; delete the company and onboard again", { companyId });
    return { changed: false, ceo: agentsRepo.toAgent(ceo), goal: goalsRepo.toGoal(goal), project: projectsRepo.toProject(project), task: tasksRepo.toTask(task) };
  }

  return {
    /**
     * One transaction, keyed by company. The company row is locked so two Finish clicks serialize; the second finds
     * the record and returns it unchanged. Assigning the task writes the `assigned` activity P2 wakes the CEO on.
     */
    async apply(companyId: string, input: OnboardingRequest, operatorId: string): Promise<OnboardingResult> {
      const company = await findCompanyById(db, companyId);
      if (!company) throw new NotFoundError("Company not found", { companyId });
      if (!deps.adapterKinds().includes(input.harness.kind)) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "harness.kind", message: `No adapter can run "${input.harness.kind}" on this instance` }] });
      }
      const ceoName = input.ceoName?.trim() || "CEO";
      const result = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const done = await existing(tx, companyId);
        if (done) return done;

        const harness = { kind: input.harness.kind, config: input.harness.model ? { model: input.harness.model } : {} };
        // P0 fills title/charter/manager from the role; the onboarding sets all three itself. P2 issues the API key inside hireWithin.
        const ceo = await deps.agents.hireWithin(tx, companyId, {
          name: ceoName,
          role: "ceo",
          title: AGENT_ROLE_TITLES.ceo,
          charter: renderCeoCharter({ ceoName, companyName: company.name, companyDescription: company.description }),
          status: "active",
          reportsToAgentId: null,
          harness,
        }, { kind: "user", id: operatorId });

        const goal = await deps.goals.createWithin(tx, companyId, { title: `Get ${company.name} running`, description: "", status: "active", parentGoalId: null, owner: { kind: "agent", id: ceo.id }, targetDate: null });
        const project = await deps.projects.createWithin(tx, companyId, { ...ONBOARDING_PROJECT, summary: "", status: "active", goalId: goal.id, lead: { kind: "agent", id: ceo.id }, startDate: null, targetDate: null });
        const task = await deps.tasks.createWithin(tx, companyId, {
          title: FIRST_TASK_TITLE,
          description: renderFirstTaskBrief({ companyName: company.name }),
          status: "todo",
          priority: 2,
          assignee: { kind: "agent", id: ceo.id },
          projectId: project.id,
          goalId: goal.id,
          parentTaskId: null,
          dueDate: null,
        }, { kind: "user", id: operatorId });
        await commentsRepo.insertComment(tx, { id: newId(), companyId, taskId: task.id, authorKind: "agent", authorId: ceo.id, body: renderGreeting({ ceoName, companyName: company.name }) });
        await tx.insert(companyOnboarding).values({ companyId, ceoAgentId: ceo.id, goalId: goal.id, projectId: project.id, taskId: task.id, harnessKind: input.harness.kind });
        return { changed: true, ceo, goal, project, task };
      });
      if (result.changed) log.info("company onboarded", { companyId, ceoAgentId: result.ceo.id, taskId: result.task.id, harness: input.harness.kind });
      return result;
    },
  };
}
export type OnboardingService = ReturnType<typeof createOnboardingService>;
```
This needs `hireWithin`, `createWithin` variants on the four services that take an `Executor` instead of opening their own transaction (the existing `hire`/`create` bodies move into `*Within(tx, …)` and the public methods wrap them in `db.transaction`). That refactor is mechanical: do it in each service, keep every existing test green, and add `hireWithin` the `harness` field (P2's `AgentHire` already carries it). The greeting is not a `commented` activity (the thread hides those anyway) and no `assigned` activity beyond the one `createWithin` writes in `created.data.assignee`; P2's wake hook keys on `created` with an assignee as well as `assigned`.

`apps/server/src/routes/onboarding.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { OnboardingRequest, OnboardingResult } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { OnboardingService } from "../services/onboarding";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const route = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/onboarding",
  tags: ["Onboarding"],
  summary: "Finish onboarding: hire the CEO on the chosen harness, create the goal, the Onboarding project, and the first task. Idempotent per company.",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: OnboardingRequest } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: OnboardingResult } } },
    200: { description: "Already onboarded; the existing records", content: { "application/json": { schema: OnboardingResult } } },
    400: errorResponse("Validation failed or no adapter for the harness"),
    404: errorResponse("Company not found"),
  },
});

export function onboardingRoutes(deps: { onboarding: OnboardingService; currentUser: CurrentUserResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const user = await deps.currentUser(c);
    const result = await deps.onboarding.apply(c.req.valid("param").companyId, c.req.valid("json"), user.id);
    return c.json(result, result.changed ? 201 : 200);
  });
  return app;
}
```
Wire in `app.ts`: `createServices` builds `createOnboardingService({ db, log, agents, goals, projects, tasks, registry })` and `createApp` routes `onboardingRoutes({ onboarding, currentUser: deps.currentUser })` after the secret routes. The test harness's registry includes `fake`, so the tests above hire on it. Add the one path and the two component names to the openapi assertion.

```bash
pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/server test
```
Expected (as built): shared `72 passed` (+3), server `348 passed | 3 skipped` (+10: assets 3, onboarding 7). The plan's `56` and `162` predate P0 and P2.

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(server): idempotent onboarding transaction with the CEO charter, first-task brief, and greeting"
```

---

### Task 6: Hires by an agent wait for approval; Approve and Decline in the inbox

> **The `agent_status` enum value belongs to this task.** Task 4 drafted `pending_approval` into its own migration, but widening the Drizzle enum without widening the shared `AgentStatus` in the same change breaks the agent status mapper, so it was left here, where the shared type widens with it. This task therefore also runs `pnpm db:generate --name agent_pending_approval`, which writes `packages/db/migrations/0005_agent_pending_approval.sql` with `ALTER TYPE "hindsight_os"."agent_status" ADD VALUE 'pending_approval';`, and `packages/db/src/schema.ts` changes `agentStatus` to `["draft", "active", "paused", "retired", "pending_approval"]`.

**Files:**
- Modify: `packages/db/src/schema.ts` (`agentStatus` + `pending_approval`), `packages/db/migrations/0005_*.sql` (generated), `packages/shared/src/api/agents.ts` (`AgentStatus` + `pending_approval`), `packages/shared/src/api/inbox.ts`, `apps/server/src/services/agents.ts`, `apps/server/src/services/inbox.ts`, `apps/server/src/routes/agents.ts`, `apps/server/src/repos/agents.ts`, `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/agents.test.ts` (+4), `apps/server/src/routes/inbox.test.ts` (+2), `packages/shared/src/api/inbox-overview.test.ts` (+1)

- [x] **Step 1: Schemas**

`packages/shared/src/api/agents.ts`: `AgentStatus` becomes `z.enum(["active", "paused", "retired", "pending_approval"])` (P0 has removed `draft` by now; `SettableAgentStatus` does not gain `pending_approval`, so no operator can set it by hand). `packages/shared/src/api/inbox.ts`:
```ts
import { z } from "zod";
import { Agent } from "./agents";
import { Task } from "./tasks";

export const InboxReason = z.enum(["assigned_to_you", "awaiting_review"]);
export type InboxReason = z.infer<typeof InboxReason>;

/** `unread` is P0's read-state flag (unchanged here). */
export const InboxItem = z.object({ task: Task, reason: InboxReason, unread: z.boolean() }).meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

/** An agent hired by another agent, waiting for the operator. `requestedBy` is the hiring agent. */
export const InboxHire = z.object({ agent: Agent, requestedBy: Agent.nullable() }).meta({ id: "InboxHire" });
export type InboxHire = z.infer<typeof InboxHire>;

/** `unreadCount` is P0's sidebar badge (unchanged here); `hires` is new. */
export const Inbox = z.object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative(), hires: z.array(InboxHire) }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
```
(P0's `unreadCount` and `InboxItem.unread` stay exactly as P0 defined them; the only change to the file is the `InboxHire` schema and the `hires` field.) Add the `hires: []` key to every inbox fixture (`apps/web/src/test/fixtures.ts` `inbox()`, the server's inbox tests) and to `Overview.awaitingYou`'s computation (count hires too). One shared test: `Inbox.parse({ items: [], unreadCount: 0, hires: [{ agent, requestedBy: null }] })` succeeds.

- [x] **Step 2: Server behaviour, test first**

Append to `apps/server/src/routes/agents.test.ts`:
```ts
describe("hires by an agent", () => {
  // P2: an agent acts with its API key (`hireAgent` returns the 201 body with `apiKey.token`; `request` takes headers as its fourth argument).
  const asAgent = (agent: { apiKey: { token: string } }) => ({ authorization: `Bearer ${agent.apiKey.token}` });
  it("land pending_approval, record who asked, and stay out of the org chart", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const res = await ctx.request("POST", base(companyId), { role: "engineer", reportsToAgentId: ceo.id }, asAgent(ceo));
    expect(res.status).toBe(201);
    const engineer = await res.json();
    expect(engineer).toMatchObject({ status: "pending_approval", role: "engineer", hiredByAgentId: ceo.id, reportsToAgentId: ceo.id });
    const chart = await (await ctx.request("GET", `/api/v1/companies/${companyId}/org-chart`)).json();
    expect(chart.roots[0].reports).toEqual([]);
  });
  it("approve makes the agent active and shows it in the org chart; decline retires it", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const a = await (await ctx.request("POST", base(companyId), { name: "A", reportsToAgentId: ceo.id }, asAgent(ceo))).json();
    const b = await (await ctx.request("POST", base(companyId), { name: "B", reportsToAgentId: ceo.id }, asAgent(ceo))).json();
    expect((await (await ctx.request("POST", `${base(companyId)}/${a.id}/approve`)).json()).status).toBe("active");
    expect((await (await ctx.request("POST", `${base(companyId)}/${b.id}/decline`)).json()).status).toBe("retired");
    const chart = await (await ctx.request("GET", `/api/v1/companies/${companyId}/org-chart`)).json();
    expect(chart.roots[0].reports.map((r: { name: string }) => r.name)).toEqual(["A"]);
  });
  it("approve and decline are 409 on an agent that is not pending", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    expect((await ctx.request("POST", `${base(companyId)}/${ceo.id}/approve`)).status).toBe(409);
    expect((await ctx.request("POST", `${base(companyId)}/${ceo.id}/decline`)).status).toBe(409);
  });
  it("an operator's hire is active as before", async () => {
    expect((await hire({ name: "Writer" })).body.status).toBe("active");
  });
});
```

Append to `apps/server/src/routes/inbox.test.ts`:
```ts
it("lists pending hires with the agent that asked, and awaitingYou counts them", async () => {
  const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
  await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { role: "engineer" }, { authorization: `Bearer ${ceo.apiKey.token}` });
  const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
  expect(inbox.hires).toHaveLength(1);
  expect(inbox.hires[0]).toMatchObject({ agent: { name: "Engineer", status: "pending_approval" }, requestedBy: { id: ceo.id } });
  const overview = await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json();
  expect(overview.awaitingYou).toBe(1);
});
it("drops a hire from the inbox once it is approved or declined", async () => {
  const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
  const a = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { name: "A" }, { authorization: `Bearer ${ceo.apiKey.token}` })).json();
  await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${a.id}/approve`);
  expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json()).hires).toEqual([]);
});
```

Implementation. Schema: add `hiredByAgentId: uuid("hired_by_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" })` to `agents` (generate a second migration with `pnpm db:generate --name p1_hired_by`, the generated file numbered after Task 4's — or, if Task 4's migration has not been committed to main yet, fold it into that file), expose it on `Agent` as `hiredByAgentId: Id.nullable()`. **The hiring actor:** P1 adds a trailing `actor: Actor` parameter to `createAgentService().hire(companyId, input, actor)` and `hireWithin(tx, companyId, input, actor)` (Task 5's onboarding already passes `{ kind: "user", id: operatorId }`), and switches the `POST /companies/{companyId}/agents` handler from `currentUser` to P2's `currentActor(c)` — the operator user, or the agent behind the `Authorization: Bearer hos_ak_…` key — so the CEO's own bearer key can hire (see "Requires from P2": `agentRoutes` receives `currentActor`). When `actor.kind === "agent"` the service forces `status: "pending_approval"` and sets `hiredByAgentId: actor.id`; a user actor hires `active` as before. `orgChart` filters `status !== "retired" && status !== "pending_approval"`. Add:
```ts
    async approve(companyId: string, id: string): Promise<Agent> {
      return transition(companyId, id, "pending_approval", "active");
    },
    async decline(companyId: string, id: string): Promise<Agent> {
      return transition(companyId, id, "pending_approval", "retired");
    },
```
with `transition` locking the company, loading the agent, throwing `ConflictError("Only an agent waiting for approval can be approved or declined", { status })` otherwise, and updating `status` (decline also clears `reportsToAgentId`, like retire). Routes `POST /companies/{companyId}/agents/{id}/approve` and `/decline` (200 `Agent`, 404, 409). Inbox service: `hires` = agents with `status = pending_approval` joined to their `hiredByAgentId`, ordered by `createdAt`; `listForCompany` returns `{ items, hires }`; the overview's `awaitingYou` adds `hires.length`.

```bash
pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/server test
```
Expected: shared `57 passed`; server `168 passed | 1 skipped` (162 + 4 + 2); openapi count +2.

- [x] **Step 3: `hire_agent` goes live, and the scheduler ignores pending hires**

P2 ships `hire_agent` in `packages/agent-mcp/src/catalog.ts` as a stub (`stub: "P3"`, answers `not_available_yet`, not advertised). Remove the stub marker and map it to `POST /api/v1/companies/{companyId}/agents` with the agent's key (`inputShape`: `role` from `AGENT_ROLES`, optional `name`, optional `charter`, optional `reportsToAgentId`; claim `delegation:agents:create`, `sideEffect: "write"`), and add its description: "Hire a teammate. The hire waits for the operator's approval in their inbox; say so in your comment." One catalog test (`packages/agent-mcp`): the tool is advertised and its call hits the agents route with the bearer key. In P2's admission gates (`apps/server/src/runtime/scheduler.ts`), `agents.status === "pending_approval"` drops the wake like `retired` does, with the task reason `hire_pending_approval` ("{agent} is waiting for your approval before it can start") — one sentence added to P2's reason catalog and its test. Approving does not wake the agent (it has no task yet; P3 adds `approval_approved` wakes).

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(server): agent-initiated hires wait for approval; approve and decline from the inbox"
```

---

### Task 7: The `/onboarding` wizard, the first-run redirect, and Approve/Decline in the inbox

**Files:**
- Create: `apps/web/src/app/[locale]/onboarding/page.tsx`, `apps/web/src/components/onboarding/wizard.tsx`, `stepper.tsx`, `step-organization.tsx`, `step-connect.tsx`, `harness-tile.tsx`, `claude-sign-in.tsx`, `api-key-form.tsx`, `step-review.tsx`, `apps/web/src/lib/api/instance.ts`, `apps/web/src/lib/api/secrets.ts`, `apps/web/src/lib/api/onboarding.ts`, `apps/web/src/lib/onboarding-draft.ts`
- Modify: `apps/web/src/app/[locale]/page.tsx`, `apps/web/src/messages/en.json`, `apps/web/src/lib/api/keys.ts`, `apps/web/src/lib/api/inbox.ts`, `apps/web/src/components/inbox/inbox-page.tsx`, `apps/web/src/test/fixtures.ts`, `apps/web/src/components/app-sidebar.tsx` (badge counts hires)
- Test: `apps/web/src/app/[locale]/page.test.tsx` (edit), `apps/web/src/components/onboarding/wizard.test.tsx`, `apps/web/src/components/onboarding/step-connect.test.tsx`, `apps/web/src/components/inbox/inbox-page.test.tsx` (+2)

- [x] **Step 1: Strings and fixtures**

Add to `apps/web/src/messages/en.json`:
```json
"onboarding": {
  "title": "Set up your company",
  "steps": { "organization": "Name your organization", "connect": "Connect a model", "review": "Review" },
  "stepOf": "Step {n} of 3",
  "organization": {
    "heading": "Name your organization",
    "hint": "You can change this later in Settings.",
    "name": "Organization name",
    "continue": "Continue",
    "creating": "Creating…"
  },
  "connect": {
    "heading": "Connect a model",
    "hint": "Your CEO runs on a coding agent already installed on this computer. Pick one.",
    "status": { "ready": "Signed in", "needs_login": "Not signed in", "missing": "Not installed" },
    "account": "{email} · {plan}",
    "version": "v{version}",
    "install": "Install it with",
    "checkAgain": "Check again",
    "signIn": "Sign in",
    "signingIn": "Signing in…",
    "signInHint": "A sign-in page opens. Paste the code it shows you here.",
    "openSignIn": "Open the sign-in page",
    "code": "Code",
    "submitCode": "Finish sign-in",
    "signedIn": "Signed in",
    "signInFailed": "The sign-in did not finish. Try again, or run `claude auth login` in a terminal and check again.",
    "orTerminal": "Or run {command} in a terminal, then check again.",
    "useApiKey": "Use an API key instead",
    "apiKey": "API key",
    "apiKeyHint": "Stored encrypted on this computer and used only by this company's agents.",
    "saveApiKey": "Save key",
    "savingApiKey": "Saving…",
    "apiKeySaved": "API key saved",
    "apiKeyNeedsHarness": "An API key needs the coding agent installed as well.",
    "model": "Model",
    "noHarness": "No coding agent found. Install one of these, then check again.",
    "continue": "Continue",
    "back": "Back"
  },
  "review": {
    "heading": "Review",
    "hint": "Here is what will be created.",
    "company": "Company",
    "ceo": "CEO",
    "ceoName": "CEO name",
    "ceoNameHint": "Leave blank for \"CEO\".",
    "runsOn": "Runs on {harness}",
    "firstTask": "First task",
    "firstTaskDescription": "\"Getting started\": your CEO introduces itself, proposes a team, and asks what to do first.",
    "finish": "Finish",
    "finishing": "Finishing…",
    "back": "Back"
  }
},
```
and extend `inbox`:
```json
"hires": "Needs your approval",
"hireLine": "{requester} wants to hire {name} as {title}",
"hireLineNoRequester": "{name}, {title}",
"approve": "Approve",
"decline": "Decline",
"approved": "{name} hired",
"declined": "{name} declined"
```
Fixtures: `harness(overrides)` (a ready Claude Code), `harnessList(items, recommended)`, `onboardingResult()` (uses `agent()`, `goal()`, `project()`, `task()` with `identifier: "ONB-1"`), and `inbox()` gains `hires: []`.

- [x] **Step 2: API modules**

`apps/web/src/lib/api/instance.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClaudeLoginSession, DetectedHarnessList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchHarnesses(companyId: string | null, signal?: AbortSignal): Promise<DetectedHarnessList> {
  const query = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  return apiFetch(`/instance/harnesses${query}`, { schema: DetectedHarnessList, ...(signal ? { signal } : {}) });
}

export function useHarnesses(companyId: string | null) {
  return useQuery({ queryKey: queryKeys.harnesses(companyId), queryFn: ({ signal }) => fetchHarnesses(companyId, signal) });
}

export const claudeLogin = {
  start: (companyId: string) => apiFetch("/instance/harnesses/claude_local/login", { method: "POST", body: { companyId }, schema: ClaudeLoginSession }),
  get: (id: string, signal?: AbortSignal) => apiFetch(`/instance/harnesses/claude_local/login/${id}`, { schema: ClaudeLoginSession, ...(signal ? { signal } : {}) }),
  code: (id: string, code: string) => apiFetch(`/instance/harnesses/claude_local/login/${id}/code`, { method: "POST", body: { code }, schema: ClaudeLoginSession }),
  cancel: (id: string) => apiFetch(`/instance/harnesses/claude_local/login/${id}/cancel`, { method: "POST", schema: ClaudeLoginSession }),
};

/** Polls a sign-in session every second while it is live. */
export function useClaudeLoginSession(id: string | null) {
  return useQuery({
    queryKey: queryKeys.claudeLogin(id ?? "none"),
    queryFn: ({ signal }) => claudeLogin.get(id!, signal),
    enabled: id !== null,
    refetchInterval: (query) => (query.state.data && ["completed", "failed", "cancelled"].includes(query.state.data.status) ? false : 1000),
  });
}

export function useStartClaudeLogin() {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: claudeLogin.start, onError: (err) => toastError(err) });
}

export function useSubmitClaudeCode() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ id, code }: { id: string; code: string }) => claudeLogin.code(id, code),
    onSuccess: (session) => queryClient.setQueryData(queryKeys.claudeLogin(session.id), session),
    onError: (err) => toastError(err),
  });
}
```
`apps/web/src/lib/api/secrets.ts`: `putSecret(companyId, key, value)` (`PUT`, no schema) and `usePutSecret(companyId)` invalidating `queryKeys.harnesses(companyId)` on success. `apps/web/src/lib/api/onboarding.ts`: `finishOnboarding(companyId, body)` (`POST`, `schema: OnboardingResult`) and `useFinishOnboarding(companyId)` invalidating `queryKeys.company(companyId)` and `queryKeys.companies`. `apps/web/src/lib/api/inbox.ts`: `useApproveHire(companyId)` / `useDeclineHire(companyId)` posting to `/companies/{id}/agents/{agentId}/approve|decline` and invalidating `queryKeys.company(companyId)`. Keys: `harnesses: (companyId: string | null) => ["instance", "harnesses", companyId ?? "none"] as const`, `claudeLogin: (id: string) => ["instance", "claude-login", id] as const`.

`apps/web/src/lib/onboarding-draft.ts` keeps the created company's slug and id in `sessionStorage` under `hos-onboarding` so a reload lands on the same step (`readDraft()`, `writeDraft()`, `clearDraft()`, each wrapped in try/catch).

- [x] **Step 3: Tests for the wizard**

`apps/web/src/components/onboarding/wizard.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, company, harness, harnessList, ids, onboardingResult } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OnboardingWizard } from "./wizard";

const codex = harness({ kind: "codex_local", label: "Codex", binary: "codex", status: "needs_login", account: null, apiKeyEnv: "OPENAI_API_KEY", models: [], defaultModel: null });

describe("OnboardingWizard", () => {
  it("walks name → connect (Claude Code pre-selected) → review → the first task", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { method: "POST", path: api("/companies"), body: company() },
      { path: new RegExp(`${api("/instance/harnesses")}.*`), body: harnessList([harness(), codex], "claude_local") },
      { method: "POST", path: api(`/companies/${ids.company}/onboarding`), body: onboardingResult() },
    ]);
    renderWithProviders(<OnboardingWizard />);
    expect(screen.getByRole("heading", { name: "Name your organization" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Organization name"), "Acme Video");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Connect a model" })).toBeInTheDocument();
    const claude = screen.getByRole("radio", { name: /Claude Code/ });
    expect(claude).toBeChecked();
    expect(within(claude).getByText("Signed in")).toBeInTheDocument();
    expect(within(claude).getByText("a@b.c · max")).toBeInTheDocument();
    expect(within(screen.getByRole("radio", { name: /Codex/ })).getByText("Not signed in")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Review" })).toBeInTheDocument();
    expect(screen.getByText("Acme Video")).toBeInTheDocument();
    expect(screen.getByText("Runs on Claude Code")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/ONB-1"));
    expect(calls.find((c) => c.url.endsWith("/onboarding"))?.body).toEqual({ harness: { kind: "claude_local", model: "sonnet" }, ceoName: "" });
  });

  it("creates the company with the derived slug and task key, like the create form", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "POST", path: api("/companies"), body: company() }, { path: /harnesses/, body: harnessList([harness()], "claude_local") }]);
    renderWithProviders(<OnboardingWizard />);
    await user.type(screen.getByLabelText("Organization name"), "Acme Video");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "Connect a model" });
    expect(calls[0]?.body).toEqual({ name: "Acme Video", slug: "acme-video", taskKey: "ACMEVI" });
  });

  it("shows install commands and no Continue when nothing is installed", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), body: company() }, { path: /harnesses/, body: harnessList([harness({ status: "missing", path: null, version: null, account: null }), { ...codex, status: "missing", path: null, version: null }], null) }]);
    renderWithProviders(<OnboardingWizard />);
    await user.type(screen.getByLabelText("Organization name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("No coding agent found. Install one of these, then check again.")).toBeInTheDocument();
    expect(screen.getByText("npm install -g @anthropic-ai/claude-code")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Check again" })).toHaveLength(2);
  });

  it("uses the typed CEO name on Finish", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "POST", path: api("/companies"), body: company() }, { path: /harnesses/, body: harnessList([harness()], "claude_local") }, { method: "POST", path: api(`/companies/${ids.company}/onboarding`), body: onboardingResult() }]);
    renderWithProviders(<OnboardingWizard />);
    await user.type(screen.getByLabelText("Organization name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    await user.type(await screen.findByLabelText("CEO name"), "Ada");
    await user.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/onboarding"))?.body).toMatchObject({ ceoName: "Ada" }));
  });
});
```

`apps/web/src/components/onboarding/step-connect.test.tsx` (the sign-in and API-key paths on the connect step rendered alone with a company):
```tsx
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, harness, harnessList, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { StepConnect } from "./step-connect";

const needsLogin = harness({ status: "needs_login", account: null });
const session = (status: string, url: string | null = null) => ({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff0", status, url, error: null });

describe("StepConnect", () => {
  it("runs the Claude Code sign-in: Sign in → open the page → paste the code → Signed in", async () => {
    const user = userEvent.setup();
    let polls = 0;
    mockFetch([
      { path: /harnesses/, body: harnessList([needsLogin], null) },
      { method: "POST", path: api("/instance/harnesses/claude_local/login"), body: session("starting") },
      { path: /login\/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff0$/, body: () => (polls++ < 1 ? session("waiting_for_code", "https://claude.ai/oauth/authorize?x") : session("completed")) },
      { method: "POST", path: /login\/.*\/code$/, body: session("completing") },
    ]);
    renderWithProviders(<StepConnect companyId={ids.company} selection={null} onSelect={() => {}} onBack={() => {}} onContinue={() => {}} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    const link = await screen.findByRole("link", { name: "Open the sign-in page" });
    expect(link).toHaveAttribute("href", "https://claude.ai/oauth/authorize?x");
    await user.type(screen.getByLabelText("Code"), "abcdefgh1234");
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    await waitFor(() => expect(screen.getByText("Signed in")).toBeInTheDocument(), { timeout: 3000 });
  });

  it("stores a pasted API key as a company secret and re-checks the harness", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ path: /harnesses/, body: harnessList([needsLogin], null) }, { method: "PUT", path: api(`/companies/${ids.company}/secrets/ANTHROPIC_API_KEY`), status: 204 }]);
    renderWithProviders(<StepConnect companyId={ids.company} selection={null} onSelect={() => {}} onBack={() => {}} onContinue={() => {}} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Use an API key instead" }));
    await user.type(screen.getByLabelText("API key"), "sk-ant-123");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/secrets/ANTHROPIC_API_KEY"))).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ value: "sk-ant-123" });
    expect(calls.filter((c) => c.url.includes("/instance/harnesses?")).length).toBeGreaterThanOrEqual(2);
  });
});
```

- [x] **Step 4: The components**

`apps/web/src/components/onboarding/stepper.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";

export const STEPS = ["organization", "connect", "review"] as const;
export type Step = (typeof STEPS)[number];

/** Three dots; the count is announced, not drawn. Completed dots are buttons back to that step. */
export function Stepper({ step, onJump }: { step: Step; onJump: (step: Step) => void }) {
  const t = useTranslations("onboarding");
  const index = STEPS.indexOf(step);
  return (
    <div className="mb-10 flex items-center justify-center gap-2" role="group" aria-label={t("stepOf", { n: index + 1 })}>
      {STEPS.map((s, i) => (
        <button
          key={s}
          type="button"
          aria-label={t(`steps.${s}`)}
          aria-current={i === index ? "step" : undefined}
          disabled={i >= index}
          onClick={() => i < index && onJump(s)}
          className={cn("size-1.5 rounded-full transition-colors", i <= index ? "bg-foreground" : "bg-border", i < index ? "cursor-pointer" : "cursor-default")}
        />
      ))}
      <span className="sr-only">{t("stepOf", { n: index + 1 })}</span>
    </div>
  );
}
```

`apps/web/src/components/onboarding/wizard.tsx`:
```tsx
"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { useFinishOnboarding } from "@/lib/api/onboarding";
import { rememberLastCompany } from "@/lib/last-company";
import { clearDraft, readDraft, writeDraft } from "@/lib/onboarding-draft";
import { PageContainer } from "@/components/app-shell";
import { StepConnect, type HarnessSelection } from "./step-connect";
import { StepOrganization } from "./step-organization";
import { StepReview } from "./step-review";
import { Stepper, type Step } from "./stepper";

export function OnboardingWizard() {
  const t = useTranslations("onboarding");
  const router = useRouter();
  const [step, setStep] = useState<Step>("organization");
  const [company, setCompany] = useState<Company | null>(null);
  const [selection, setSelection] = useState<HarnessSelection | null>(null);
  const [ceoName, setCeoName] = useState("");
  const finish = useFinishOnboarding(company?.id ?? "");

  // A reload during the walk returns to the connect step for the company already created.
  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      setCompany(draft.company);
      setStep("connect");
    }
  }, []);

  const onCreated = (created: Company) => {
    setCompany(created);
    writeDraft({ company: created });
    setStep("connect");
  };

  const onFinish = () => {
    if (!company || !selection) return;
    finish.mutate(
      { harness: { kind: selection.kind, ...(selection.model ? { model: selection.model } : {}) }, ceoName: ceoName.trim() },
      {
        onSuccess: (result) => {
          rememberLastCompany(company.slug);
          clearDraft();
          router.push(`/c/${company.slug}/tasks/${result.task.identifier}`);
        },
      },
    );
  };

  return (
    <PageContainer className="max-w-[640px] xl:max-w-[640px] 2xl:max-w-[640px] py-16">
      <h1 className="sr-only">{t("title")}</h1>
      <Stepper step={step} onJump={setStep} />
      {step === "organization" ? <StepOrganization onCreated={onCreated} existing={company} /> : null}
      {step === "connect" && company ? (
        <StepConnect companyId={company.id} selection={selection} onSelect={setSelection} onBack={() => setStep("organization")} onContinue={() => setStep("review")} />
      ) : null}
      {step === "review" && company && selection ? (
        <StepReview company={company} selection={selection} ceoName={ceoName} onCeoNameChange={setCeoName} pending={finish.isPending} onBack={() => setStep("connect")} onFinish={onFinish} />
      ) : null}
    </PageContainer>
  );
}
```

`apps/web/src/components/onboarding/step-organization.tsx` is the create-company form reduced to the one field: `name` (label `organization.name`), slug and task key derived with `slugify` and `deriveTaskKey` exactly as `create-company-form.tsx` does, same error mapping (name taken, too short, memory service unreachable), the button reading `organization.continue`; when `existing` is set (a reload) the field is pre-filled and Continue just advances. Heading `organization.heading` as an `h2` with `hint` under it; the card is the same `Card` + `CardContent p-[21px]`. The gradient button is the only one on the step.

`apps/web/src/components/onboarding/harness-tile.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { DetectedHarness } from "@hindsight-os/shared";
import { Badge, cn } from "@hindsight-os/ui";

const TONE = { ready: "success", needs_login: "warning", missing: "neutral" } as const;

/** One radio per harness. The whole card is the control, so the status and account text are part of its accessible name. */
export function HarnessTile({ harness, selected, onSelect }: { harness: DetectedHarness; selected: boolean; onSelect: () => void }) {
  const t = useTranslations("onboarding.connect");
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn("flex w-full flex-col items-start gap-1.5 rounded-[16px] border bg-card p-[21px] text-left transition-colors", selected ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")}
    >
      <div className="flex w-full items-center justify-between gap-3">
        <span className="text-[16px] font-semibold tracking-tight">{harness.label}</span>
        <Badge variant={TONE[harness.status]} dot>{t(`status.${harness.status}`)}</Badge>
      </div>
      {harness.account?.email ? <span className="text-[13px] leading-[19px] text-muted-foreground">{t("account", { email: harness.account.email, plan: harness.account.plan ?? "" })}</span> : null}
      {harness.version ? <span className="font-mono text-[11px] text-muted-foreground">{t("version", { version: harness.version })}</span> : null}
    </button>
  );
}
```

`apps/web/src/components/onboarding/step-connect.tsx`:
```tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { DetectedHarness, DetectedHarnessKind } from "@hindsight-os/shared";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useHarnesses } from "@/lib/api/instance";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { Field } from "@/components/field";
import { ApiKeyForm } from "./api-key-form";
import { ClaudeSignIn } from "./claude-sign-in";
import { HarnessTile } from "./harness-tile";

export interface HarnessSelection { kind: DetectedHarnessKind; label: string; model: string | null }

export function StepConnect({ companyId, selection, onSelect, onBack, onContinue }: { companyId: string; selection: HarnessSelection | null; onSelect: (s: HarnessSelection) => void; onBack: () => void; onContinue: () => void }) {
  const t = useTranslations("onboarding.connect");
  const harnesses = useHarnesses(companyId);
  const [kind, setKind] = useState<DetectedHarnessKind | null>(selection?.kind ?? null);
  const [model, setModel] = useState<string | null>(selection?.model ?? null);
  const [keyMode, setKeyMode] = useState(false);

  const tiles = useMemo(() => harnesses.data?.items.filter((h) => h.adapter) ?? [], [harnesses.data]);
  const current: DetectedHarness | undefined = tiles.find((h) => h.kind === kind);

  // Pre-select the recommended harness (ready, with an adapter), else the first tile, once the list arrives.
  useEffect(() => {
    if (kind || tiles.length === 0) return;
    const first = tiles.find((h) => h.kind === harnesses.data?.recommended) ?? tiles[0]!;
    setKind(first.kind);
    setModel(first.defaultModel);
  }, [kind, tiles, harnesses.data?.recommended]);

  useEffect(() => {
    if (current) onSelect({ kind: current.kind, label: current.label, model });
  }, [current, model, onSelect]);

  const ready = current?.status === "ready";
  const nothingInstalled = tiles.length > 0 && tiles.every((h) => h.status === "missing");

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 text-center">
        <h2 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("hint")}</p>
      </div>
      {harnesses.isPending ? (
        <CardSkeleton />
      ) : harnesses.error ? (
        <ErrorState error={harnesses.error} onRetry={() => void harnesses.refetch()} />
      ) : (
        <>
          {nothingInstalled ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("noHarness")}</p> : null}
          <div role="radiogroup" aria-label={t("heading")} className="grid gap-3 sm:grid-cols-2">
            {tiles.map((h) => (
              <HarnessTile key={h.kind} harness={h} selected={h.kind === kind} onSelect={() => { setKind(h.kind); setModel(h.defaultModel); setKeyMode(false); }} />
            ))}
          </div>
          {current ? (
            <div className="flex flex-col gap-4 rounded-[16px] border border-border bg-card p-[21px]">
              {current.status === "missing" ? (
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] leading-[19px] text-muted-foreground">{t("install")}</p>
                  <code className="rounded-md bg-muted px-3 py-2 font-mono text-[12px]">{current.install}</code>
                  <div><Button variant="outline" size="sm" onClick={() => void harnesses.refetch()}>{t("checkAgain")}</Button></div>
                </div>
              ) : null}
              {current.status === "needs_login" && !keyMode ? (
                current.kind === "claude_local" ? (
                  <ClaudeSignIn companyId={companyId} onSignedIn={() => void harnesses.refetch()} />
                ) : (
                  <p className="text-[13px] leading-[19px] text-muted-foreground">
                    {t.rich("orTerminal", { command: () => <code className="font-mono">{`${current.binary} login`}</code> })} <Button variant="outline" size="sm" onClick={() => void harnesses.refetch()}>{t("checkAgain")}</Button>
                  </p>
                )
              ) : null}
              {current.status !== "ready" ? (
                keyMode ? (
                  <ApiKeyForm companyId={companyId} envKey={current.apiKeyEnv} harnessMissing={current.status === "missing"} onSaved={() => void harnesses.refetch()} />
                ) : (
                  <div><Button variant="ghost" size="sm" onClick={() => setKeyMode(true)}>{t("useApiKey")}</Button></div>
                )
              ) : null}
              {current.models.length > 1 ? (
                <Field id="harness-model" label={t("model")}>
                  <Select value={model ?? current.defaultModel ?? current.models[0]} onValueChange={setModel}>
                    <SelectTrigger id="harness-model"><SelectValue /></SelectTrigger>
                    <SelectContent>{current.models.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>{t("back")}</Button>
        <Button variant="gradient" disabled={!ready} onClick={onContinue}>{t("continue")}</Button>
      </div>
    </section>
  );
}
```

`apps/web/src/components/onboarding/claude-sign-in.tsx`:
```tsx
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Input } from "@hindsight-os/ui";
import { useClaudeLoginSession, useStartClaudeLogin, useSubmitClaudeCode } from "@/lib/api/instance";
import { Field } from "@/components/field";

/** Sign in → the page opens in a new tab → paste the code → Signed in. The session is polled by useClaudeLoginSession. */
export function ClaudeSignIn({ companyId, onSignedIn }: { companyId: string; onSignedIn: () => void }) {
  const t = useTranslations("onboarding.connect");
  const start = useStartClaudeLogin();
  const submit = useSubmitClaudeCode();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const session = useClaudeLoginSession(sessionId);
  const status = session.data?.status;

  useEffect(() => {
    if (status === "completed") onSignedIn();
  }, [status, onSignedIn]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (sessionId && code.trim()) submit.mutate({ id: sessionId, code: code.trim() });
  };

  if (status === "completed") return <p className="text-[13px] font-medium text-success">{t("signedIn")}</p>;
  if (!sessionId || status === "failed" || status === "cancelled") {
    return (
      <div className="flex flex-col gap-2">
        {status === "failed" ? <p role="alert" className="text-[12px] leading-[17px] text-danger">{t("signInFailed")}</p> : null}
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={() => start.mutate(companyId, { onSuccess: (s) => { setSessionId(s.id); setCode(""); } })} disabled={start.isPending}>
            {start.isPending ? t("signingIn") : t("signIn")}
          </Button>
          <span className="text-[13px] leading-[19px] text-muted-foreground">{t.rich("orTerminal", { command: () => <code className="font-mono">claude auth login</code> })}</span>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("signInHint")}</p>
      {session.data?.url ? (
        <Button variant="outline" asChild><a href={session.data.url} target="_blank" rel="noreferrer noopener">{t("openSignIn")}</a></Button>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("signingIn")}</p>
      )}
      <Field id="claude-code" label={t("code")}>
        <Input id="claude-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} disabled={status !== "waiting_for_code"} />
      </Field>
      <div><Button type="submit" variant="outline" disabled={status !== "waiting_for_code" || !code.trim() || submit.isPending}>{t("submitCode")}</Button></div>
    </form>
  );
}
```

`apps/web/src/components/onboarding/api-key-form.tsx`: a `Field` labelled `apiKey` with `type="password"`, the `apiKeyHint`, the `apiKeyNeedsHarness` line when `harnessMissing`, and a `Save key` outline button that calls `usePutSecret(companyId).mutate({ key: envKey, value })`, toasts `apiKeySaved`, and calls `onSaved`.

`apps/web/src/components/onboarding/step-review.tsx`: the heading and hint, a card with three `PropertyRow`-style lines (`review.company` → the name; `review.ceo` → `review.runsOn` with the harness label and the model when set; `review.firstTask` → `review.firstTaskDescription`), the `CEO name` field (`review.ceoName`, hint `review.ceoNameHint`, `maxLength={120}`), and Back (ghost) / Finish (gradient, `finishing` while pending).

`apps/web/src/app/[locale]/onboarding/page.tsx` mirrors `companies/new/page.tsx` (`AppShell` without a slug, `pageTitle(locale, "onboarding", "title")`, renders `<OnboardingWizard />`).

- [x] **Step 5: First-run redirect and the inbox**

`apps/web/src/app/[locale]/page.tsx`: `firstCompanyHref()` returns `"/onboarding"` instead of `"/companies/new"` when there are no companies; keep `/companies/new` for the unreachable-API case (it shows the outage banner). Update the third test in `page.test.tsx`: no companies → `/onboarding`; API down → `/companies/new`.

`apps/web/src/components/inbox/inbox-page.tsx`: before the task groups render a `HiresGroup` when `inbox.data.hires.length > 0`: heading `inbox.hires`, one row per hire with the agent `Avatar`, the `hireLine` (or `hireLineNoRequester`), the title, and two buttons: `Approve` (outline) and `Decline` (ghost), wired to `useApproveHire` / `useDeclineHire` with toasts `approved` / `declined`. The empty state applies only when both lists are empty. `app-sidebar` badge: P0's `inbox.unreadCount + inbox.hires.length` (in `sidebar-with-inbox.tsx`). Two inbox tests: the group renders the line "CEO wants to hire Engineer as Engineer" and Approve posts to `/agents/{id}/approve`; approving removes the row after invalidation (mock the second inbox fetch with `hires: []`).

```bash
pnpm --filter @hindsight-os/web test && pnpm lint:tokens
```
Expected: `Tests: 119 passed` (109 + wizard 4 + connect 2 + page.test edits 0 + inbox 2 + hires fixture… = 117; add the two api-module smoke tests for `useHarnesses` and `useFinishOnboarding` keys to reach 119) and `token lint: ok`.

- [x] **Step 6: Walk it against the dev stack and commit**

With `pnpm dev` running (Task 2's `start --dev` on 3200/4800 is the operator's own stack; do not restart it; use a throwaway instance on 3221/4821 as in Task 3 Step 4 if the operator's stack is in use), open `http://127.0.0.1:3221/onboarding`: the three dots, the one field, Continue; the tiles show this machine's Claude Code as "Signed in · proflux@gmail.com · max" and Codex as "Signed in · ChatGPT", Claude pre-selected; Review shows the company, "Runs on Claude Code", the first task line; Finish lands on `/c/<slug>/tasks/ONB-1` with the CEO's greeting as the first comment and the brief as the description. Open `/c/<slug>/inbox`: empty until the CEO hires (P2 runtime); with a hire inserted by hand (`POST …/agents` with the `x-hos-test-actor` header on the throwaway instance) the "Needs your approval" group shows Approve and Decline.

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(web): onboarding wizard with harness tiles and in-app sign-in; first-run redirect; approve and decline hires in the inbox"
```
Expected totals: web 119.

---

### Task 8: `onboard`, the background service (launchd and systemd), `update`, `uninstall`, and `pnpm dev` on the one code path

**Files:**
- Create: `packages/cli/src/commands/onboard.ts`, `packages/cli/src/commands/service.ts`, `packages/cli/src/commands/update.ts`, `packages/cli/src/commands/uninstall.ts`, `packages/cli/src/service-manager.ts`, `packages/cli/src/managed-install.ts`, `packages/cli/src/browser.ts`, `packages/cli/src/banner.ts`
- Modify: `packages/cli/src/index.ts`, `scripts/dev.mjs` (replace with Task 2's `dev-cli.mjs` content; delete `dev-cli.mjs`), `docker/compose.yaml` (comment: optional external Postgres), `package.json` (root `dev` script unchanged, `db:up/down/reset` kept)
- Test: `packages/cli/src/service-manager.test.ts`, `packages/cli/src/commands/onboard.test.ts`, `packages/cli/src/managed-install.test.ts`

- [x] **Step 1: Failing tests**

`packages/cli/src/service-manager.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fakeExec, tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { LaunchdManager, SystemdManager, detectServiceManager, launchdLabel, renderLaunchdPlist, renderSystemdUnit, servicePath, systemdUnitName } from "./service-manager";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

test("names: io.hindsight.os.<instance> and hindsight-os-<instance>.service", () => {
  assert.equal(launchdLabel("default"), "io.hindsight.os.default");
  assert.equal(systemdUnitName("work"), "hindsight-os-work.service");
});

test("the launchd plist runs the managed CLI at login with KeepAlive, the user's PATH, and the instance's logs", () => {
  const plist = renderLaunchdPlist({ instanceId: "default", cli: "/u/.hindsight-os/bin/hindsight-os", home: "/u/.hindsight-os", path: "/opt/homebrew/bin:/usr/bin", logDir: "/u/.hindsight-os/default/logs" });
  assert.match(plist, /<key>Label<\/key><string>io\.hindsight\.os\.default<\/string>/);
  assert.match(plist, /<string>\/u\/\.hindsight-os\/bin\/hindsight-os<\/string><string>start<\/string><string>--instance<\/string><string>default<\/string><string>--foreground<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.match(plist, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin<\/string>/);
  assert.match(plist, /<key>HOS_HOME<\/key><string>\/u\/\.hindsight-os<\/string>/);
  assert.match(plist, /<key>StandardErrorPath<\/key><string>\/u\/\.hindsight-os\/default\/logs\/service\.log<\/string>/);
  assert.ok(!plist.includes("&"), "values are XML-escaped");
});

test("the systemd unit is a user unit with Restart=always and the same command", () => {
  const unit = renderSystemdUnit({ instanceId: "default", cli: "/u/.hindsight-os/bin/hindsight-os", home: "/u/.hindsight-os", path: "/usr/local/bin:/usr/bin", logDir: "/u/logs" });
  assert.match(unit, /ExecStart="\/u\/\.hindsight-os\/bin\/hindsight-os" start --instance "default" --foreground/);
  assert.match(unit, /Restart=always/);
  assert.match(unit, /Environment="HOS_HOME=\/u\/\.hindsight-os"/);
  assert.match(unit, /WantedBy=default\.target/);
});

test("install writes the definition under the user's home and bootstraps it; status reads it back", async () => {
  const exec = fakeExec({
    "launchctl bootstrap gui/501 " + join(home, "Library/LaunchAgents/io.hindsight.os.default.plist"): {},
    "launchctl enable gui/501/io.hindsight.os.default": {},
    "launchctl print gui/501/io.hindsight.os.default": { stdout: "state = running\npid = 4242\n" },
  });
  const m = new LaunchdManager({ instanceId: "default", userHome: home, uid: 501, cli: paths.managedCli, hosHome: home, logDir: paths.logs, exec });
  const result = await m.install({ startNow: true, startOnLogin: true });
  assert.equal(result.changed, true);
  assert.ok(existsSync(m.definitionPath));
  assert.match(readFileSync(m.definitionPath, "utf8"), /io\.hindsight\.os\.default/);
  const status = await m.status();
  assert.deepEqual(status, { platform: "launchd", name: "io.hindsight.os.default", installed: true, active: true, pid: 4242, definitionPath: m.definitionPath });
  assert.equal((await m.install({ startNow: false, startOnLogin: true })).changed, false);
});

test("servicePath dedupes PATH, resolves symlinked entries, and drops directories that no longer exist", () => {
  const real = join(home, "node-versions", "v22", "bin");
  mkdirSync(real, { recursive: true });
  const transient = join(home, "fnm_multishells", "48213_1760000000000");
  mkdirSync(transient, { recursive: true });
  symlinkSync(real, join(transient, "bin"));
  const resolved = realpathSync(real);
  const path = servicePath({ PATH: `${join(transient, "bin")}:${real}:${real}:/usr/bin:${join(home, "gone")}` });
  const parts = path.split(":");
  assert.equal(parts.filter((p) => p === resolved).length, 1, "the symlink and the two literal copies collapse to one real path");
  assert.ok(!path.includes("fnm_multishells"), "fnm's per-shell directory is replaced by the version it points at");
  assert.ok(!path.includes(join(home, "gone")));
  assert.equal(parts.filter((p) => p === "/usr/bin").length, 1, "the standard directories are appended once");
  assert.ok(parts.includes("/bin"));
});

test("detectServiceManager picks launchd on darwin, systemd on linux with a user manager, and nothing elsewhere", async () => {
  assert.equal((await detectServiceManager({ platform: "darwin", instanceId: "default", userHome: home, cli: paths.managedCli, hosHome: home, logDir: paths.logs, exec: fakeExec({}) }))?.platform, "launchd");
  assert.equal((await detectServiceManager({ platform: "linux", instanceId: "default", userHome: home, cli: paths.managedCli, hosHome: home, logDir: paths.logs, exec: fakeExec({ "systemctl --user show-environment": {} }) }))?.platform, "systemd");
  assert.equal(await detectServiceManager({ platform: "linux", instanceId: "default", userHome: home, cli: paths.managedCli, hosHome: home, logDir: paths.logs, exec: fakeExec({}) }), null);
  assert.equal(await detectServiceManager({ platform: "win32", instanceId: "default", userHome: home, cli: paths.managedCli, hosHome: home, logDir: paths.logs, exec: fakeExec({}) }), null);
  assert.ok(SystemdManager);
});
```

`packages/cli/src/managed-install.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "../test/helpers";
import { instancePaths } from "./home";
import { installManagedCli, isEphemeralNpx, readManifest } from "./managed-install";

const { home, cleanup } = tempHome();
after(cleanup);
const platformPackage = `@embedded-postgres/${process.platform}-${process.arch}`;

test("isEphemeralNpx recognises an npx cache path", () => {
  assert.equal(isEphemeralNpx("/Users/x/.npm/_npx/abc/node_modules/hindsight-os/dist/index.js"), true);
  assert.equal(isEphemeralNpx("/Users/x/.hindsight-os/bin/hindsight-os"), false);
});

test("installManagedCli copies this package's dist into <home>/lib/<version> with embedded-postgres from the pnpm store, and writes an executable shim plus a manifest", () => {
  const paths = instancePaths(home, "default");
  const result = installManagedCli(paths, { version: "0.1.0", packageRoot: new URL("../", import.meta.url).pathname });
  assert.equal(result.version, "0.1.0");
  assert.ok(existsSync(paths.managedCli));
  assert.equal(statSync(paths.managedCli).mode & 0o111, 0o111);
  assert.match(readFileSync(paths.managedCli, "utf8"), /lib\/0\.1\.0\/dist\/index\.js/);
  // Under pnpm both packages are symlinks into node_modules/.pnpm; the copy dereferences them.
  assert.ok(existsSync(join(paths.home, "lib", "0.1.0", "node_modules", "embedded-postgres", "package.json")));
  assert.ok(existsSync(join(paths.home, "lib", "0.1.0", "node_modules", platformPackage, "package.json")));
  assert.deepEqual(readManifest(paths), { version: "0.1.0", installedAt: readManifest(paths)!.installedAt });
});

test("installManagedCli finds embedded-postgres when npx hoisted it next to the package instead of under it", () => {
  // npx's layout: <cache>/node_modules/{hindsight-os, embedded-postgres, @embedded-postgres/<platform>} — nothing under hindsight-os/node_modules.
  const paths = instancePaths(home, "hoisted");
  const cache = join(home, "_npx", "0123abcd", "node_modules");
  const packageRoot = join(cache, "hindsight-os");
  mkdirSync(join(packageRoot, "dist"), { recursive: true });
  writeFileSync(join(packageRoot, "dist", "index.js"), "// bundle\n");
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "hindsight-os", version: "0.1.0" }));
  for (const name of ["embedded-postgres", platformPackage]) {
    mkdirSync(join(cache, name), { recursive: true });
    writeFileSync(join(cache, name, "package.json"), JSON.stringify({ name, version: "18.4.0-beta.17", main: "index.js" }));
    writeFileSync(join(cache, name, "index.js"), "module.exports = {};\n");
  }
  installManagedCli(paths, { version: "0.1.0", packageRoot });
  const lib = join(paths.home, "lib", "0.1.0");
  assert.ok(existsSync(join(lib, "node_modules", "embedded-postgres", "package.json")));
  assert.ok(existsSync(join(lib, "node_modules", platformPackage, "package.json")));
  assert.ok(!existsSync(join(packageRoot, "node_modules")), "nothing was written into the npx cache");
});
```

`packages/cli/src/commands/onboard.test.ts` (non-interactive `--yes` against injected deps; nothing real is started):
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { tempHome } from "../../test/helpers";
import { readConfig } from "../config";
import { instancePaths } from "../home";
import { planOnboard, runOnboard } from "./onboard";

const { home, cleanup } = tempHome();
after(cleanup);

test("planOnboard picks free ports starting at the defaults, the pg0 port above the database's, and reuses a healthy HOS_HINDSIGHT_URL", async () => {
  const plan = await planOnboard({ instanceId: "default", env: { HOS_HINDSIGHT_URL: "http://localhost:8888" }, dev: false }, { isPortFree: async (p) => p !== 4800 && p !== 8888 && p !== 54331, healthy: async (u) => u === "http://localhost:8888", harnessLogin: async () => "claude-code" });
  assert.equal(plan.config.server.port, 4801);
  assert.equal(plan.config.web.port, 3200);
  assert.deepEqual(plan.config.database, { mode: "embedded", port: 54330 });
  assert.equal(plan.config.hindsight.pg0Port, 54332, "the first free port above the control plane's database");
  assert.equal(plan.config.hindsight.mode, "external");
  assert.equal(plan.config.hindsight.url, "http://localhost:8888");
  assert.equal(plan.config.hindsight.llmProvider, "claude-code");
});

test("planOnboard adopts a Hindsight already answering on 8888 (or HOS_HINDSIGHT_PORT) without HOS_HINDSIGHT_URL, so nothing is downloaded", async () => {
  const probed: string[] = [];
  const healthy = async (u: string) => { probed.push(u); return u === "http://127.0.0.1:8888"; };
  const plan = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy, harnessLogin: async () => null });
  assert.equal(plan.config.hindsight.mode, "external");
  assert.equal(plan.config.hindsight.url, "http://127.0.0.1:8888");
  assert.ok(plan.notes.some((n) => n.includes("http://127.0.0.1:8888") && n.includes("already running")));
  assert.deepEqual(probed, ["http://127.0.0.1:8888"]);
  const other = await planOnboard({ instanceId: "default", env: { HOS_HINDSIGHT_PORT: "8891" }, dev: false }, { isPortFree: async () => true, healthy: async (u) => u === "http://127.0.0.1:8891", harnessLogin: async () => null });
  assert.equal(other.config.hindsight.url, "http://127.0.0.1:8891");
  const none = await planOnboard({ instanceId: "default", env: {}, dev: false }, { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null });
  assert.equal(none.config.hindsight.mode, "managed");
  assert.equal(none.config.hindsight.port, 8888);
});

test("planOnboard honours HOS_DATABASE_URL as an external database and a dev flag for ports from .env", async () => {
  const plan = await planOnboard({ instanceId: "default", env: { HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os", HOS_SERVER_PORT: "4800", HOS_WEB_PORT: "3200" }, dev: true }, { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => null });
  assert.deepEqual(plan.config.database, { mode: "external", url: "postgresql://hos:hos@localhost:5440/hindsight_os" });
  assert.equal(plan.config.hindsight.pg0Port, 54331, "an external database leaves pg0 at the default");
  assert.equal(plan.config.hindsight.mode, "managed");
  assert.equal(plan.config.hindsight.llmProvider, "openai");
});

test("runOnboard --yes writes config and the secrets key, keeps an existing config, and does not start anything when asked not to", async () => {
  const paths = instancePaths(home, "default");
  const started: string[] = [];
  const deps = { isPortFree: async () => true, healthy: async () => false, harnessLogin: async () => "claude-code" as const, start: async () => { started.push("start"); }, installService: async () => { started.push("service"); }, openBrowser: async () => true, say: () => {} };
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths });
  assert.ok(existsSync(paths.config));
  assert.ok(existsSync(paths.secretsKey));
  const first = readConfig(paths)!;
  assert.equal(first.hindsight.llmProvider, "claude-code");
  await runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: {} }, { ...deps, paths, harnessLogin: async () => "openai-codex" });
  assert.equal(readConfig(paths)!.hindsight.llmProvider, "claude-code", "an existing config is preserved");
  assert.deepEqual(started, []);
});
```

```bash
pnpm --filter hindsight-os test
```
Expected: the three new files fail on missing modules.

- [x] **Step 2: The service manager**

`packages/cli/src/service-manager.ts`:
```ts
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { realExec, type Exec } from "./exec";

export type ServicePlatform = "launchd" | "systemd";
export interface ServiceStatus { platform: ServicePlatform; name: string; installed: boolean; active: boolean; pid: number | null; definitionPath: string }
export interface ServiceManagerInput { instanceId: string; userHome: string; cli: string; hosHome: string; logDir: string; exec?: Exec; uid?: number }

export const launchdLabel = (instanceId: string) => `io.hindsight.os.${instanceId}`;
export const systemdUnitName = (instanceId: string) => `hindsight-os-${instanceId}.service`;

const xml = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const sd = (v: string) => { if (/[\r\n]/.test(v)) throw new Error("service values must be single-line"); return v.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$"); };

export function renderLaunchdPlist(i: { instanceId: string; cli: string; home: string; path: string; logDir: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(launchdLabel(i.instanceId))}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(i.cli)}</string><string>start</string><string>--instance</string><string>${xml(i.instanceId)}</string><string>--foreground</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOS_HOME</key><string>${xml(i.home)}</string>
    <key>HOS_INSTANCE</key><string>${xml(i.instanceId)}</string>
    <key>HOS_SERVICE_MANAGED</key><string>1</string>
    <key>PATH</key><string>${xml(i.path)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ExitTimeOut</key><integer>60</integer>
  <key>StandardOutPath</key><string>${xml(join(i.logDir, "service.log"))}</string>
  <key>StandardErrorPath</key><string>${xml(join(i.logDir, "service.log"))}</string>
</dict>
</plist>
`;
}

export function renderSystemdUnit(i: { instanceId: string; cli: string; home: string; path: string; logDir: string }): string {
  return `[Unit]
Description=Hindsight OS (${sd(i.instanceId)})
After=network.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
ExecStart="${sd(i.cli)}" start --instance "${sd(i.instanceId)}" --foreground
Environment="HOS_HOME=${sd(i.home)}"
Environment="HOS_INSTANCE=${sd(i.instanceId)}"
Environment="HOS_SERVICE_MANAGED=1"
Environment="PATH=${sd(i.path)}"
WorkingDirectory=%h
Restart=always
RestartSec=5
TimeoutStopSec=60

[Install]
WantedBy=default.target
`;
}

function writeIfChanged(file: string, content: string): boolean {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  try {
    if (readFileSync(file, "utf8") === content) return false;
  } catch { /* new file */ }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content, { mode: 0o644 });
  renameSync(tmp, file);
  return true;
}

/**
 * PATH for the service: the user's current PATH (so `claude`, `codex`, `uv` resolve as in their shell) plus the standard
 * dirs. Entries are resolved to their real path and deduplicated, which replaces transient per-shell directories (fnm's
 * `fnm_multishells/<pid>_<ts>/bin`, gone when that shell exits) with the stable directory they point at, and drops
 * directories that no longer exist.
 */
export function servicePath(env: NodeJS.ProcessEnv = process.env): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
    if (!raw) continue;
    let real: string;
    try { real = realpathSync(raw); } catch { continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    out.push(real);
  }
  return out.join(":");
}

export class LaunchdManager {
  readonly platform = "launchd" as const;
  readonly name: string;
  readonly definitionPath: string;
  private readonly domain: string;
  private readonly exec: Exec;
  constructor(private readonly input: ServiceManagerInput) {
    this.name = launchdLabel(input.instanceId);
    this.definitionPath = join(input.userHome, "Library", "LaunchAgents", `${this.name}.plist`);
    this.domain = `gui/${input.uid ?? process.getuid?.() ?? 501}`;
    this.exec = input.exec ?? realExec;
  }
  render(): string {
    return renderLaunchdPlist({ instanceId: this.input.instanceId, cli: this.input.cli, home: this.input.hosHome, path: servicePath(), logDir: this.input.logDir });
  }
  async install(o: { startNow: boolean; startOnLogin: boolean }): Promise<{ changed: boolean }> {
    mkdirSync(this.input.logDir, { recursive: true, mode: 0o700 });
    const changed = writeIfChanged(this.definitionPath, this.render());
    if (changed) await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`]);
    await this.exec("launchctl", [o.startOnLogin ? "enable" : "disable", `${this.domain}/${this.name}`]);
    if (o.startNow) {
      const r = await this.exec("launchctl", ["bootstrap", this.domain, this.definitionPath]);
      if (r.code !== 0) await this.exec("launchctl", ["kickstart", "-k", `${this.domain}/${this.name}`]);
    }
    return { changed };
  }
  async uninstall(): Promise<void> {
    await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`]);
    await this.exec("launchctl", ["disable", `${this.domain}/${this.name}`]);
    rmSync(this.definitionPath, { force: true });
  }
  async start(): Promise<void> { await this.install({ startNow: true, startOnLogin: true }); }
  async stop(): Promise<void> { await this.exec("launchctl", ["bootout", `${this.domain}/${this.name}`]); }
  async restart(): Promise<void> { await this.exec("launchctl", ["kickstart", "-k", `${this.domain}/${this.name}`]); }
  async status(): Promise<ServiceStatus> {
    const r = await this.exec("launchctl", ["print", `${this.domain}/${this.name}`]);
    const pid = Number.parseInt(r.stdout.match(/\bpid = (\d+)/)?.[1] ?? "", 10);
    let installed = false;
    try { readFileSync(this.definitionPath); installed = true; } catch { /* absent */ }
    return { platform: "launchd", name: this.name, installed, active: r.code === 0 && /state = running/.test(r.stdout), pid: Number.isInteger(pid) ? pid : null, definitionPath: this.definitionPath };
  }
}

export class SystemdManager {
  readonly platform = "systemd" as const;
  readonly name: string;
  readonly definitionPath: string;
  private readonly exec: Exec;
  constructor(private readonly input: ServiceManagerInput) {
    this.name = systemdUnitName(input.instanceId);
    this.definitionPath = join(input.userHome, ".config", "systemd", "user", this.name);
    this.exec = input.exec ?? realExec;
  }
  render(): string {
    return renderSystemdUnit({ instanceId: this.input.instanceId, cli: this.input.cli, home: this.input.hosHome, path: servicePath(), logDir: this.input.logDir });
  }
  async install(o: { startNow: boolean; startOnLogin: boolean }): Promise<{ changed: boolean }> {
    const changed = writeIfChanged(this.definitionPath, this.render());
    if (changed) await this.exec("systemctl", ["--user", "daemon-reload"]);
    await this.exec("systemctl", ["--user", o.startOnLogin ? "enable" : "disable", this.name]);
    if (o.startNow) await this.exec("systemctl", ["--user", changed ? "restart" : "start", this.name]);
    return { changed };
  }
  async uninstall(): Promise<void> {
    await this.exec("systemctl", ["--user", "disable", "--now", this.name]);
    rmSync(this.definitionPath, { force: true });
    await this.exec("systemctl", ["--user", "daemon-reload"]);
  }
  async start(): Promise<void> { await this.exec("systemctl", ["--user", "start", this.name]); }
  async stop(): Promise<void> { await this.exec("systemctl", ["--user", "stop", this.name]); }
  async restart(): Promise<void> { await this.exec("systemctl", ["--user", "restart", this.name]); }
  async enableLinger(): Promise<void> { await this.exec("loginctl", ["enable-linger"]); }
  async status(): Promise<ServiceStatus> {
    const r = await this.exec("systemctl", ["--user", "show", this.name, "--property=LoadState,ActiveState,MainPID"]);
    const get = (k: string) => r.stdout.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1] ?? "";
    const pid = Number.parseInt(get("MainPID"), 10);
    return { platform: "systemd", name: this.name, installed: get("LoadState") === "loaded", active: get("ActiveState") === "active", pid: pid > 0 ? pid : null, definitionPath: this.definitionPath };
  }
}

export type ServiceManager = LaunchdManager | SystemdManager;

export async function detectServiceManager(input: ServiceManagerInput & { platform?: NodeJS.Platform }): Promise<ServiceManager | null> {
  const platform = input.platform ?? process.platform;
  const exec = input.exec ?? realExec;
  if (platform === "darwin") return new LaunchdManager(input);
  if (platform === "linux" && (await exec("systemctl", ["--user", "show-environment"])).code === 0) return new SystemdManager(input);
  return null;
}
```

- [x] **Step 3: The managed install and the browser**

`packages/cli/src/managed-install.ts`:
```ts
import { chmodSync, cpSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { InstancePaths } from "./home";

export interface InstallManifest { version: string; installedAt: string }

/** The directory of an installed package, resolved from `from` the way Node would: `<name>/package.json` first, else up from its main entry. */
function packageDir(from: string, name: string): string {
  const req = createRequire(from);
  try {
    return realpathSync(dirname(req.resolve(`${name}/package.json`)));
  } catch {
    // An `exports` map can hide package.json; walk up from the entry to the directory named after the package.
    let dir = dirname(realpathSync(req.resolve(name)));
    while (basename(dir) !== basename(name) && dirname(dir) !== dir) dir = dirname(dir);
    return dir;
  }
}

/**
 * The two packages the bundle leaves external and the managed copy must carry. npm (`npx`) hoists them NEXT to the
 * package (`<npx cache>/node_modules/embedded-postgres`, not `hindsight-os/node_modules/…`); pnpm symlinks them from
 * the store. Resolving from the package's own entry finds both layouts; the platform package is resolved from
 * embedded-postgres's real directory because pnpm keeps it beside that package in `.pnpm`, not under packages/cli.
 */
export function embeddedPostgresPackages(packageRoot: string): { name: string; dir: string }[] {
  const base = packageDir(pathToFileURL(join(packageRoot, "dist", "index.js")).href, "embedded-postgres");
  const platform = `@embedded-postgres/${process.platform}-${process.arch}`;
  return [
    { name: "embedded-postgres", dir: base },
    { name: platform, dir: packageDir(join(base, "package.json"), platform) },
  ];
}

export function isEphemeralNpx(entry = process.argv[1] ?? ""): boolean {
  return /[\\/]_npx[\\/]/.test(entry);
}

/** The directory holding this package's package.json: dist/.. when bundled, packages/cli when run with tsx. */
export function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return here.endsWith("dist") ? dirname(here) : dirname(dirname(here));
}

export function readManifest(paths: InstancePaths): InstallManifest | null {
  try { return JSON.parse(readFileSync(join(paths.home, "lib", "manifest.json"), "utf8")) as InstallManifest; } catch { return null; }
}

/**
 * Copies dist/ (and the platform's embedded-postgres packages) into <home>/lib/<version>/ and writes <home>/bin/hindsight-os,
 * a shim that execs node on that copy. The service unit runs the shim; `update` swaps the target atomically.
 */
export function installManagedCli(paths: InstancePaths, o: { version: string; packageRoot: string }): InstallManifest {
  const target = join(paths.home, "lib", o.version);
  const staging = `${target}.staging-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o755 });
  cpSync(join(o.packageRoot, "dist"), join(staging, "dist"), { recursive: true });
  cpSync(join(o.packageRoot, "package.json"), join(staging, "package.json"));
  for (const { name, dir } of embeddedPostgresPackages(o.packageRoot)) {
    cpSync(dir, join(staging, "node_modules", name), { recursive: true, dereference: true });
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
  mkdirSync(paths.bin, { recursive: true, mode: 0o755 });
  const shim = `#!/bin/sh\nexec "${process.execPath}" "${join(target, "dist", "index.js")}" "$@"\n`;
  writeFileSync(`${paths.managedCli}.tmp`, shim, { mode: 0o755 });
  renameSync(`${paths.managedCli}.tmp`, paths.managedCli);
  chmodSync(paths.managedCli, 0o755);
  const manifest: InstallManifest = { version: o.version, installedAt: new Date().toISOString() };
  writeFileSync(join(paths.home, "lib", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
```
Only `embedded-postgres` and its platform package are copied, into `<target>/node_modules/` where the bundle's `require("embedded-postgres")` finds them, so the copy is the binary's size (55 MB) once. The directories come from `require.resolve`, not from `<packageRoot>/node_modules`, because `npx` hoists dependencies: in the npx cache the layout is `<cache>/node_modules/{hindsight-os, embedded-postgres, @embedded-postgres/<platform>}` and `hindsight-os/node_modules` does not exist (the second test above). `dereference: true` matters for pnpm, where both are symlinks into the store. `isEphemeralNpx` is unchanged.

`packages/cli/src/browser.ts`:
```ts
import { spawn } from "node:child_process";

/** `open` on macOS, `xdg-open` on Linux, `start` on Windows; false when none works. Never throws. */
export function openUrl(url: string): Promise<boolean> {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { stdio: "ignore", detached: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => { child.unref(); resolve(true); });
    } catch {
      resolve(false);
    }
  });
}
```
`packages/cli/src/banner.ts` prints `hindsight-os v<version>` in `pc.bold` once per command (no ASCII art, no emoji).

- [x] **Step 4: `onboard`**

`packages/cli/src/commands/onboard.ts`:
```ts
import * as p from "@clack/prompts";
import type { Command } from "commander";
import pc from "picocolors";
import { childEnv, defaultConfig, readConfig, writeConfig, type HindsightLlmProvider, type InstanceConfig } from "../config";
import { realExec, type Exec } from "../exec";
import { healthy as realHealthy } from "../hindsight";
import { currentPaths, resolveHome, resolveInstanceId, type InstancePaths } from "../home";
import { isPortFree as realIsPortFree } from "../ports";
import { ensureSecretsKey } from "../secrets-key";
import { installManagedCli, isEphemeralNpx, packageRoot, readManifest } from "../managed-install";
import { detectServiceManager, type ServiceManager } from "../service-manager";
import { openUrl } from "../browser";
import { printBanner } from "../banner";
import { runStart } from "./start";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version } = require("../../package.json") as { version: string };

export interface OnboardOptions {
  instanceId: string;
  yes: boolean;
  /** Install the login-start service (default true outside --dev; always asked when interactive). */
  service: boolean;
  browser: boolean;
  /** Start now in the foreground when no service was installed (default true). */
  start: boolean;
  dev?: boolean | undefined;
  env: NodeJS.ProcessEnv;
}

export interface OnboardDeps {
  paths?: InstancePaths;
  isPortFree?: (port: number) => Promise<boolean>;
  healthy?: (url: string) => Promise<boolean>;
  /** The LLM provider the bundled memory service should use, from the harness logins on this machine. */
  harnessLogin?: (exec: Exec) => Promise<HindsightLlmProvider | null>;
  exec?: Exec;
  start?: (opts: { instance: string; dev: boolean }) => Promise<void>;
  installService?: (manager: ServiceManager) => Promise<void>;
  openBrowser?: (url: string) => Promise<boolean>;
  say?: (line: string) => void;
}

/** `claude auth status` → claude-code; `codex login status` → openai-codex; else null (openai with a key from .env). */
export async function detectHarnessLogin(exec: Exec): Promise<HindsightLlmProvider | null> {
  const claude = await exec("claude", ["auth", "status"], { timeoutMs: 8000 });
  if (claude.code === 0) {
    try { if (JSON.parse(claude.stdout).loggedIn === true) return "claude-code"; } catch { /* not JSON */ }
  }
  const codex = await exec("codex", ["login", "status"], { timeoutMs: 8000 });
  if (codex.code === 0 && /logged in/i.test(codex.stdout + codex.stderr)) return "openai-codex";
  return null;
}

async function pickPort(preferred: number, isPortFree: (p: number) => Promise<boolean>): Promise<number> {
  for (let port = preferred; port < preferred + 100; port += 1) if (await isPortFree(port)) return port;
  throw new Error(`No free port near ${preferred}`);
}

/** The configuration `onboard` would write: defaults, free ports, an external database or memory service when the environment names one. */
export async function planOnboard(input: { instanceId: string; env: NodeJS.ProcessEnv; dev: boolean }, deps: Pick<OnboardDeps, "isPortFree" | "healthy" | "harnessLogin"> & { exec?: Exec } = {}): Promise<{ config: InstanceConfig; notes: string[] }> {
  const isPortFree = deps.isPortFree ?? realIsPortFree;
  const healthy = deps.healthy ?? realHealthy;
  const exec = deps.exec ?? realExec;
  const notes: string[] = [];
  const config = defaultConfig(input.instanceId);
  config.server.port = await pickPort(Number(input.env.HOS_SERVER_PORT) || config.server.port, isPortFree);
  config.web.port = await pickPort(Number(input.env.HOS_WEB_PORT) || config.web.port, isPortFree);
  if (input.env.HOS_DATABASE_URL) {
    config.database = { mode: "external", url: input.env.HOS_DATABASE_URL };
    notes.push(`database: ${input.env.HOS_DATABASE_URL.replace(/:[^:@/]+@/, ":***@")} (HOS_DATABASE_URL)`);
  } else {
    config.database = { mode: "embedded", port: await pickPort(Number(input.env.HOS_PG_PORT) || 54330, isPortFree) };
    notes.push(`database: embedded Postgres on :${config.database.port}`);
  }
  // Hindsight's own pg0 cluster: the first free port above the control plane's database (findFreePort semantics over the injected isPortFree).
  config.hindsight.pg0Port = await pickPort((config.database.mode === "embedded" ? config.database.port : 54330) + 1, isPortFree);
  // The memory service, in order: something the operator named, then a Hindsight already answering on the conventional
  // port (the user's own instance on 8888 is used, never replaced, and nothing is downloaded), else the bundled one.
  const preferredPort = Number(input.env.HOS_HINDSIGHT_PORT) || 8888;
  const external = input.env.HOS_HINDSIGHT_URL;
  const local = `http://127.0.0.1:${preferredPort}`;
  if (external && (await healthy(external))) {
    config.hindsight = { ...config.hindsight, mode: "external", url: external };
    notes.push(`memory service: ${external} (already running)`);
  } else if (await healthy(local)) {
    config.hindsight = { ...config.hindsight, mode: "external", url: local };
    notes.push(`memory service: ${local} (already running; your own instance is used, not replaced)`);
  } else {
    config.hindsight.port = await pickPort(preferredPort, isPortFree);
    notes.push(`memory service: bundled, on :${config.hindsight.port}`);
  }
  const login = await (deps.harnessLogin ?? detectHarnessLogin)(exec);
  if (login) {
    config.hindsight.llmProvider = login;
    notes.push(`memory model: ${login === "claude-code" ? "Claude Code sign-in" : "Codex sign-in"}`);
  } else {
    notes.push("memory model: none signed in; set HINDSIGHT_API_LLM_API_KEY in the instance .env (doctor explains)");
  }
  return { config, notes };
}

export async function runOnboard(options: OnboardOptions, deps: OnboardDeps = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instanceId, options.env);
  const say = deps.say ?? ((line: string) => p.log.message(line));
  const exec = deps.exec ?? realExec;
  const interactive = !options.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  printBanner(version);
  p.intro(pc.bgCyan(pc.black(" hindsight-os onboard ")));
  say(pc.dim(`home ${paths.home} · instance ${paths.instanceId}`));

  let config = readConfig(paths);
  if (config) {
    say(pc.dim("Existing configuration kept. Edit it at " + paths.config + " or remove it to start over."));
  } else {
    const plan = await planOnboard({ instanceId: paths.instanceId, env: options.env, dev: options.dev ?? false }, { ...deps, exec });
    config = plan.config;
    writeConfig(paths, config);
    p.note(plan.notes.join("\n"), "Configuration written");
  }
  const key = ensureSecretsKey(paths);
  say(key.created ? `Generated the secrets key at ${pc.dim(key.path)}` : pc.dim(`Secrets key present`));
  if (config.hindsight.mode === "managed") say(pc.dim("The memory service downloads several GB on its first start; later starts take seconds."));

  // The service runs a managed copy, never an npx cache path.
  let manager: ServiceManager | null = null;
  const wantService = options.service && !options.dev;
  if (wantService) {
    manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: options.env.HOME ?? process.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
    if (!manager) say(pc.yellow("No background service manager on this platform; use `hindsight-os start` in a terminal."));
  }
  let installService = Boolean(manager) && (options.yes || !interactive);
  if (manager && interactive) {
    const answer = await p.confirm({ message: "Start Hindsight OS at login and keep it running in the background?", initialValue: true });
    installService = !p.isCancel(answer) && answer;
  }
  if (manager && installService) {
    if (isEphemeralNpx() || readManifest(paths)?.version !== version) {
      const manifest = installManagedCli(paths, { version, packageRoot: packageRoot() });
      say(`Installed hindsight-os ${manifest.version} at ${pc.dim(paths.managedCli)}`);
    }
    await (deps.installService ?? (async (m: ServiceManager) => { await m.install({ startNow: true, startOnLogin: true }); }))(manager);
    say(`Background service installed (${manager.name}); starting`);
    const url = `http://127.0.0.1:${config.web.port}/onboarding`;
    const ready = await waitFor(() => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false), 20 * 60 * 1000);
    if (!ready) throw new Error(`The service did not come up within 20 minutes; see ${paths.logs}/supervisor.log and run \`hindsight-os doctor\`.`);
    if (options.browser) await (deps.openBrowser ?? openUrl)(url);
    p.outro(`Hindsight OS is running at ${pc.cyan(url)}`);
    return;
  }
  if (!options.start) {
    p.outro(`Configured. Start with ${pc.cyan("hindsight-os start")}.`);
    return;
  }
  const url = `http://127.0.0.1:${config.web.port}/onboarding`;
  if (options.browser) {
    void waitFor(() => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false), 20 * 60 * 1000).then((ok) => ok && (deps.openBrowser ?? openUrl)(url));
  }
  p.outro(`Starting in the foreground; open ${pc.cyan(url)}`);
  await (deps.start ?? ((o) => runStart({ instance: o.instance, dev: o.dev })))({ instance: paths.instanceId, dev: options.dev ?? false });
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

export function registerOnboardCommand(program: Command): void {
  program
    .command("onboard")
    .description("Set up this computer: embedded database, bundled memory service, generated secrets, background service, and the browser on the wizard")
    .option("-y, --yes", "accept every default without asking", false)
    .option("--no-service", "do not install the login-start background service")
    .option("--no-browser", "do not open the browser")
    .option("--no-start", "configure only; do not start")
    .option("--dev", "developer mode: workspace sources with hot reload, no service", false)
    .action(async (opts: { yes: boolean; service: boolean; browser: boolean; start: boolean; dev: boolean }) => {
      const instanceId = resolveInstanceId(process.env, program.opts<{ instance?: string }>().instance);
      await runOnboard({ instanceId, yes: opts.yes, service: opts.service, browser: opts.browser, start: opts.start, dev: opts.dev, env: process.env });
    });
}
```
(The `resolveHome` import is used by `--dev`'s note; `childEnv` by nothing here — drop unused imports before lint.)

- [x] **Step 5: `service`, `update`, `uninstall`, and `pnpm dev`**

`packages/cli/src/commands/service.ts` registers `service install|uninstall|start|stop|restart|status|logs` over `detectServiceManager` (`status` prints `platform`, `name`, `installed`, `active`, `pid`, `definitionPath`, plus the health of `http://127.0.0.1:<web port>/` and `/api/v1/health`; `--json` prints the object; `logs` tails `<logs>/supervisor.log` with `-f`/`-n`). `install` refuses to run from an npx cache path without first calling `installManagedCli` (same rule as `onboard`). On Linux, `install --enable-linger` (or an interactive confirm) runs `loginctl enable-linger`.

`packages/cli/src/commands/update.ts`: `npm view hindsight-os version` → compare with the manifest; `npm pack hindsight-os@<version>` into a temp dir, extract, `npm install --omit=dev` there (which brings `embedded-postgres` and the platform binary in as plain dependencies), `installManagedCli` from that root, then `service restart` when the service is installed; `--check` only prints whether an update exists. `packages/cli/src/commands/uninstall.ts`: `service uninstall`, remove `<home>/bin` and `<home>/lib`, keep `<instance>/` unless `--purge`, which removes it and runs `uvx --from pg0-embedded pg0 drop --name <pg0Instance>` to remove the memory service's data and prints the two cache directories (`~/.cache/uv`, `~/.cache/huggingface`) it does not touch.

Register the four commands in `packages/cli/src/index.ts`. Replace `scripts/dev.mjs` with Task 2's `scripts/dev-cli.mjs` content (and delete `dev-cli.mjs`). In `.env.example` the developer keeps `HOS_DATABASE_URL` for the compose Postgres when they prefer it; with the line absent, `pnpm dev` uses the embedded cluster under `~/.hindsight-os/dev/`. Give `--dev` the instance id `dev` by default (`resolveInstanceId(env, opts.dev ? "dev" : instance)`) so the developer stack never shares a directory with a real install.

```bash
pnpm --filter hindsight-os test
```
Expected: `# pass 39` (25 + service-manager 6 + managed-install 3 + onboard 4 + 1 banner/exec smoke).

- [x] **Step 6 (operator-run): The real thing, on this machine, in a throwaway HOME, then commit**

**Operator-run.** The second half of this step writes a real LaunchAgent under the user's `~/Library/LaunchAgents` and bootstraps it with `launchctl`; an agentic worker does not run it. The worker runs the first command (config only, nothing started, nothing installed), then stops and hands the service-install commands to the operator, who runs them and pastes the output; the commit waits for that.

```bash
pnpm build && export HOS_HOME=$(mktemp -d) && node packages/cli/dist/index.js onboard --yes --no-service --no-browser --no-start && cat "$HOS_HOME/default/config.json" && ls -la "$HOS_HOME/default"
```
Expected: the banner, then `Configuration written` with the notes `database: embedded Postgres on :54330`, `memory service: http://127.0.0.1:8888 (already running; your own instance is used, not replaced)` (this machine's Hindsight on 8888 answers `/health`, so `planOnboard` adopts it as `hindsight: { mode: "external", url }` and nothing is downloaded), `memory model: Claude Code sign-in`; then `Generated the secrets key` and `Configured. Start with hindsight-os start.`; `config.json` (0600, with `"pg0Port": 54331`) and `secrets.key` (0600) exist.

Service install (operator), still in the throwaway HOME (this installs a LaunchAgent under `~/Library/LaunchAgents` — the user's real LaunchAgents directory; use `--instance p1-verify` so the label is `io.hindsight.os.p1-verify` and remove it afterwards):
```bash
node packages/cli/dist/index.js --instance p1-verify onboard --yes --no-browser && node packages/cli/dist/index.js --instance p1-verify service status
```
Expected: `Installed hindsight-os 0.1.0 at $HOS_HOME/bin/hindsight-os`, `Background service installed (io.hindsight.os.p1-verify); starting`, then `Hindsight OS is running at http://127.0.0.1:3200/onboarding` within a minute (the memory service is the adopted one on 8888, so there is no first-start download; 3200 is free only if the operator's dev stack is down, otherwise the plan picks 3201 and the line says so); `service status` shows `active: true` with a pid and both health URLs ok; the plist's `PATH` has no `fnm_multishells` entry. Then:
```bash
node packages/cli/dist/index.js --instance p1-verify uninstall --purge && launchctl print gui/$(id -u)/io.hindsight.os.p1-verify; echo "exit $?"; rm -rf "$HOS_HOME"
```
Expected: the service is removed (`launchctl print` exits non-zero), the instance directory is gone (the adopted Hindsight on 8888 and its data are untouched: `--purge` drops only a pg0 instance the bundled service owned, and this config was `external`).

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(cli): onboard, background service for launchd and systemd, update, uninstall; pnpm dev runs the same supervisor"
```
Expected totals: cli 39; scripts 7 (`dev.mjs` has no test; `env.test.mjs` and `check-design-tokens.test.mjs` remain).

---

### Task 9: `doctor` and `test-drive`

**Files:**
- Create: `packages/cli/src/checks/types.ts`, `packages/cli/src/checks/node.ts`, `config.ts`, `postgres.ts`, `hindsight.ts`, `harnesses.ts`, `service.ts`, `ports.ts`, `secrets.ts`, `index.ts`, `packages/cli/src/commands/doctor.ts`, `packages/cli/src/commands/test-drive.ts`
- Modify: `packages/cli/src/index.ts`
- Test: `packages/cli/src/checks/checks.test.ts`, `packages/cli/src/commands/test-drive.test.ts`

- [x] **Step 1: Failing tests**

`packages/cli/src/checks/checks.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fakeExec, tempHome } from "../../test/helpers";
import { defaultConfig, writeConfig } from "../config";
import { instancePaths } from "../home";
import { ensureSecretsKey } from "../secrets-key";
import { runChecks, type CheckContext } from "./index";

const { home, cleanup } = tempHome();
after(cleanup);
const paths = instancePaths(home, "default");

function context(overrides: Partial<CheckContext> = {}): CheckContext {
  return {
    paths,
    env: {},
    nodeVersion: "v22.19.0",
    exec: fakeExec({}),
    isPortFree: async () => true,
    healthy: async () => false,
    harnesses: async () => ({ items: [], recommended: null }),
    serviceStatus: async () => null,
    pgReady: async () => false,
    ...overrides,
  };
}

test("with nothing configured, doctor fails the config check and says how to fix it", async () => {
  const results = await runChecks(context());
  const config = results.find((r) => r.name === "Configuration")!;
  assert.equal(config.status, "fail");
  assert.match(config.fix!, /hindsight-os onboard/);
  assert.equal(results.find((r) => r.name === "Node")?.status, "pass");
});

test("an old Node fails with the version it wants", async () => {
  const node = (await runChecks(context({ nodeVersion: "v20.11.0" }))).find((r) => r.name === "Node")!;
  assert.equal(node.status, "fail");
  assert.match(node.message, /22\.19/);
});

test("a configured, running instance passes database, memory, service, and ports; harness lines report sign-in state", async () => {
  writeConfig(paths, defaultConfig("default"));
  ensureSecretsKey(paths);
  const results = await runChecks(context({
    pgReady: async () => true,
    healthy: async () => true,
    isPortFree: async () => false,
    serviceStatus: async () => ({ platform: "launchd", name: "io.hindsight.os.default", installed: true, active: true, pid: 1, definitionPath: "/p" }),
    harnesses: async () => ({ recommended: "claude_local", items: [
      { kind: "claude_local", label: "Claude Code", binary: "claude", status: "ready", path: "/bin/claude", version: "2.1.269", account: { email: "a@b.c", plan: "max" }, adapter: true, install: "npm install -g @anthropic-ai/claude-code", apiKeyEnv: "ANTHROPIC_API_KEY", models: [], defaultModel: null },
      { kind: "codex_local", label: "Codex", binary: "codex", status: "needs_login", path: "/bin/codex", version: "0.145.0", account: null, adapter: true, install: "npm install -g @openai/codex", apiKeyEnv: "OPENAI_API_KEY", models: [], defaultModel: null },
    ] }),
  }));
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  assert.equal(byName["Database"]?.status, "pass");
  assert.equal(byName["Memory service"]?.status, "pass");
  assert.equal(byName["Background service"]?.status, "pass");
  assert.equal(byName["Ports"]?.status, "pass", "ports in use by a running instance are fine");
  assert.equal(byName["Claude Code"]?.status, "pass");
  assert.match(byName["Claude Code"]!.message, /a@b\.c/);
  assert.equal(byName["Codex"]?.status, "warn");
  assert.match(byName["Codex"]!.fix!, /codex login/);
  assert.equal(byName["Secrets key"]?.status, "pass");
});

test("a managed memory service with no model signed in and no key warns with the fix", async () => {
  writeConfig(paths, defaultConfig("default"));
  const memoryModel = (await runChecks(context({ healthy: async () => true }))).find((r) => r.name === "Memory model")!;
  assert.equal(memoryModel.status, "warn");
  assert.match(memoryModel.fix!, /HINDSIGHT_API_LLM_API_KEY/);
});
```

`packages/cli/src/commands/test-drive.test.ts`:
```ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { tempHome } from "../../test/helpers";
import { resolveTestDrive, runTestDrive } from "./test-drive";

const { home, cleanup } = tempHome();
after(cleanup);

test("resolveTestDrive uses a fresh data dir, defaults, and the best detected harness", () => {
  const r = resolveTestDrive({ companyName: undefined, ceoName: undefined, harness: undefined, dataDir: undefined }, { recommended: "codex_local" });
  assert.equal(r.companyName, "Test Company");
  assert.equal(r.ceoName, "CEO");
  assert.equal(r.harness, "codex_local");
  assert.match(r.dataDir, /hindsight-os-test-drive-/);
});

test("resolveTestDrive fails clearly with no harness and no explicit choice", () => {
  assert.throws(() => resolveTestDrive({ companyName: undefined, ceoName: undefined, harness: undefined, dataDir: undefined }, { recommended: null }), /No coding agent/);
});

test("runTestDrive onboards with defaults, creates the company and the first task through the API, and opens the task", async () => {
  const calls: string[] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}`);
    if (path === "/api/v1/companies" && method === "GET") return { items: [] };
    if (path === "/api/v1/companies") return { id: "c1", slug: "test-company", name: (body as { name: string }).name };
    if (path === "/api/v1/instance/harnesses?companyId=c1") return { items: [{ kind: "fake", status: "ready", adapter: true }], recommended: "fake" };
    if (path === "/api/v1/companies/c1/onboarding") return { changed: true, task: { identifier: "ONB-1" }, ceo: { name: "CEO" } };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const opened: string[] = [];
  await runTestDrive({ companyName: undefined, ceoName: undefined, harness: "fake", dataDir: home, browser: true }, {
    onboard: async () => {},
    start: async () => ({ webUrl: "http://127.0.0.1:3299" }),
    api,
    openBrowser: async (url) => { opened.push(url); return true; },
    say: () => {},
  });
  assert.deepEqual(calls, ["GET /api/v1/companies", "POST /api/v1/companies", "GET /api/v1/instance/harnesses?companyId=c1", "POST /api/v1/companies/c1/onboarding"]);
  assert.deepEqual(opened, ["http://127.0.0.1:3299/c/test-company/tasks/ONB-1"]);
});
```

```bash
pnpm --filter hindsight-os test
```
Expected: both files fail on missing modules.

- [x] **Step 2: The checks**

`packages/cli/src/checks/types.ts`:
```ts
import type { DetectedHarnessList } from "@hindsight-os/shared";
import type { Exec } from "../exec";
import type { InstancePaths } from "../home";
import type { ServiceStatus } from "../service-manager";

export interface CheckResult { name: string; status: "pass" | "warn" | "fail"; message: string; fix?: string | undefined }
export interface CheckContext {
  paths: InstancePaths;
  env: NodeJS.ProcessEnv;
  nodeVersion: string;
  exec: Exec;
  isPortFree: (port: number) => Promise<boolean>;
  healthy: (url: string) => Promise<boolean>;
  harnesses: () => Promise<DetectedHarnessList>;
  serviceStatus: () => Promise<ServiceStatus | null>;
  pgReady: (url: string) => Promise<boolean>;
}
export type Check = (ctx: CheckContext) => Promise<CheckResult[]>;
```
One file per check, each exporting a `Check`; `index.ts` runs them in order and returns the flat list:
- `node.ts`: pass when `>= 22.19.0`; fail `Node ${v}; Hindsight OS needs 22.19 or newer` with fix `Install Node 22 LTS (https://nodejs.org) and rerun`.
- `config.ts`: fail when `readConfig` returns null (`No configuration for instance <id>`, fix `Run hindsight-os onboard`); fail with the parse message when invalid (fix `Fix the fields above or run hindsight-os onboard --repair`); pass with `embedded | external` and the ports otherwise. Every later check reads `ctx.config` set by this one; when it failed, the rest report `fail: "Configuration is missing"` with no fix line of their own.
- `secrets.ts`: pass when the key file exists with mode 0600 and 64 hex chars; fail otherwise (`Run hindsight-os onboard` recreates it; a wrong mode's fix is `chmod 600 <path>`).
- `postgres.ts`: embedded → `PG_VERSION` present (`warn: not initialised yet; starts on first run`), `pgReady(url)` (pass `Postgres answering on :<port>`; fail `Postgres is not running` with fix `hindsight-os start` or `hindsight-os service start`); external → `pgReady(url)` with fix `Check HOS_DATABASE_URL`.
- `hindsight.ts` ("Memory service" and "Memory model"): `healthy(url)` (pass; fail with fix `hindsight-os start` for managed, `Start it or set HOS_HINDSIGHT_URL` for external); managed and not running → also check `uv`/`uvx` resolvable (`exec("uvx", ["--version"])` or the downloaded one) and report `warn: uv not found; onboard downloads it` when absent. "Memory model": pass when `llmProvider` is `claude-code`/`openai-codex` and that harness is `ready` in `harnesses()`, or when `HINDSIGHT_API_LLM_API_KEY` is set in `env` or the instance `.env`; warn `The memory service has no model: agents run, but nothing is learned between runs` with fix `Sign in to Claude Code or Codex and rerun onboard, or set HINDSIGHT_API_LLM_API_KEY in <instance>/.env`.
- `harnesses.ts`: one line per harness (name = label): pass `Signed in as <email> (<plan>) · v<version> · <path>`; warn `Installed (v…), not signed in` with fix `<binary> auth login` for Claude (`claude auth login`), `codex login`, `opencode auth login`, `gemini` (`Run gemini once and choose "Login with Google"`), `cursor-agent login`; the harnesses without an adapter get `info`-style pass lines `Installed; available in a later release` only when installed (nothing printed when missing, so the output stays short).
- `service.ts`: pass `installed, active (pid)`; warn `installed, not running` with fix `hindsight-os service start`; warn `not installed` with fix `hindsight-os service install` (or `Not available on this platform; use hindsight-os start`).
- `ports.ts`: for web, server, Postgres (embedded), and Hindsight (managed): a port that is busy is fine when the instance is running (service active or `readPid`), and a `fail: port <n> is used by something else` with fix `Change <field> in config.json or stop the other program` when the instance is not running.

`packages/cli/src/commands/doctor.ts` prints one line per result (`✓` green, `!` yellow, `✗` red; `pc.dim` fix on the next line), a summary (`N passed, N warnings, N failed`), `--json` for the array, `--only <name>` to run a subset (`hindsight`, `harnesses`, `service`, `ports`, `postgres`, `config`), and exits 1 when anything failed. The real context: `nodeVersion: process.version`, `exec: realExec`, `isPortFree`, `healthy`, `harnesses: () => createHarnessService(realHarnessProbeDeps(() => ["claude_local", "codex_local"])).list()` (the same module the server uses, bundled), `serviceStatus` from `detectServiceManager`, `pgReady` via `postgres(url, { max: 1, connect_timeout: 3 })` + `select 1`.

```bash
pnpm --filter hindsight-os test
```
Expected: `# pass 43` (39 + checks 4); test-drive still failing.

- [x] **Step 3: `test-drive`**

`packages/cli/src/commands/test-drive.ts`:
```ts
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import * as p from "@clack/prompts";
import pc from "picocolors";
import { openUrl } from "../browser";
import { readConfig } from "../config";
import { instancePaths } from "../home";
import { runOnboard } from "./onboard";
import { runStart } from "./start";

export interface TestDriveOptions { companyName: string | undefined; ceoName: string | undefined; harness: string | undefined; dataDir: string | undefined; browser?: boolean | undefined }
export interface TestDriveDeps {
  onboard: (o: { home: string }) => Promise<void>;
  /** Starts the instance in the background of this process and resolves when the web app answers. */
  start: (o: { home: string }) => Promise<{ webUrl: string }>;
  api: (method: string, path: string, body?: unknown) => Promise<unknown>;
  openBrowser: (url: string) => Promise<boolean>;
  say: (line: string) => void;
}

export function resolveTestDrive(o: TestDriveOptions, detected: { recommended: string | null }): { companyName: string; ceoName: string; harness: string; dataDir: string } {
  const harness = o.harness ?? detected.recommended;
  if (!harness) throw new Error("No coding agent is signed in on this computer. Install Claude Code (npm install -g @anthropic-ai/claude-code) and run `claude auth login`, or pass --harness.");
  return { companyName: o.companyName?.trim() || "Test Company", ceoName: o.ceoName?.trim() || "CEO", harness, dataDir: o.dataDir ?? mkdtempSync(join(tmpdir(), "hindsight-os-test-drive-")) };
}

/**
 * A fresh HOS_HOME, `onboard --yes` with no service, a foreground start, then the same three calls the wizard makes:
 * create the company, read the harnesses, finish onboarding. Opens the first task. The data directory is kept and printed.
 */
export async function runTestDrive(o: TestDriveOptions, deps: TestDriveDeps): Promise<void> {
  const dataDir = o.dataDir ?? mkdtempSync(join(tmpdir(), "hindsight-os-test-drive-"));
  deps.say(pc.dim(`Data directory: ${dataDir} (kept after exit)`));
  await deps.onboard({ home: dataDir });
  const { webUrl } = await deps.start({ home: dataDir });
  const companies = (await deps.api("GET", "/api/v1/companies")) as { items: { slug: string }[] };
  if (companies.items.length > 0) {
    deps.say(`Using the existing company ${pc.cyan(companies.items[0]!.slug)}.`);
    if (o.browser !== false) await deps.openBrowser(`${webUrl}/c/${companies.items[0]!.slug}/overview`);
    return;
  }
  const name = o.companyName?.trim() || "Test Company";
  const company = (await deps.api("POST", "/api/v1/companies", { name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") })) as { id: string; slug: string };
  const harnesses = (await deps.api("GET", `/api/v1/instance/harnesses?companyId=${company.id}`)) as { recommended: string | null; items: { kind: string; status: string; adapter: boolean }[] };
  const picked = resolveTestDrive(o, harnesses);
  const chosen = harnesses.items.find((h) => h.kind === picked.harness);
  if (!chosen || chosen.status !== "ready" || !chosen.adapter) throw new Error(`${picked.harness} is not ready on this computer (${chosen?.status ?? "unknown"}). Run \`hindsight-os doctor\`.`);
  const result = (await deps.api("POST", `/api/v1/companies/${company.id}/onboarding`, { harness: { kind: picked.harness }, ceoName: picked.ceoName === "CEO" ? "" : picked.ceoName })) as { task: { identifier: string }; ceo: { name: string } };
  deps.say(`Created ${pc.cyan(name)} with ${pc.cyan(result.ceo.name)} on ${picked.harness}; first task ${pc.cyan(result.task.identifier)}.`);
  const url = `${webUrl}/c/${company.slug}/tasks/${result.task.identifier}`;
  if (o.browser !== false) (await deps.openBrowser(url)) ? deps.say(`Opened ${pc.cyan(url)}`) : deps.say(`Open ${pc.cyan(url)}`);
  else deps.say(`Ready at ${pc.cyan(url)}`);
}

export function registerTestDriveCommand(program: Command): void {
  program
    .command("test-drive")
    .description("Start an isolated instance with a company, a CEO on the detected coding agent, and a first task, and open it")
    .option("-d, --data-dir <path>", "data directory to create or reuse")
    .option("--company-name <name>", "company name", "Test Company")
    .option("--ceo-name <name>", "CEO name", "CEO")
    .option("--harness <kind>", "claude_local | codex_local (default: the best signed-in one)")
    .option("--no-browser", "do not open the browser")
    .action(async (opts: { dataDir?: string; companyName: string; ceoName: string; harness?: string; browser: boolean }) => {
      p.intro(pc.bgCyan(pc.black(" hindsight-os test-drive ")));
      await runTestDrive({ companyName: opts.companyName, ceoName: opts.ceoName, harness: opts.harness, dataDir: opts.dataDir, browser: opts.browser }, {
        onboard: async ({ home }) => runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: { ...process.env, HOS_HOME: home, HOS_HINDSIGHT_URL: process.env.HOS_HINDSIGHT_URL ?? "" } }),
        start: async ({ home }) => {
          const paths = instancePaths(home, "default");
          const config = readConfig(paths)!;
          // runStart never resolves while the instance runs; start it on the side and wait for the web app.
          void runStart({ instance: "default", foreground: true }, { paths, config }).catch((err: unknown) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
          const webUrl = `http://127.0.0.1:${config.web.port}`;
          const deadline = Date.now() + 20 * 60 * 1000;
          while (Date.now() < deadline) {
            try { if ((await fetch(`${webUrl}/api/v1/health`, { signal: AbortSignal.timeout(1500) })).ok) return { webUrl }; } catch { /* not yet */ }
            await new Promise((r) => setTimeout(r, 1000));
          }
          throw new Error("The instance did not come up within 20 minutes.");
        },
        api: async (method, path, body) => {
          const paths = instancePaths(opts.dataDir ?? process.env.HOS_HOME ?? "", "default");
          const port = readConfig(paths)?.server.port ?? 4800;
          const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
          if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${await res.text()}`);
          return res.status === 204 ? undefined : res.json();
        },
        openBrowser: openUrl,
        say: (line) => p.log.message(line),
      });
      p.outro("Press Ctrl-C to stop.");
    });
}
```
(`HOS_HINDSIGHT_URL: ""` is cleaned to `undefined` by `childEnv`'s `.env` loader only when blank; set it explicitly only when the user had one. Simplify: pass `process.env` through unchanged; `onboard --yes` adopts a healthy `HOS_HINDSIGHT_URL` if one is set, which is the desired behaviour for a developer's test drive. Remove the override in the final code.)

The test's `api` fake resolves the data-dir-dependent port differently, so `runTestDrive` takes `deps.api` as given; the real one above closes over the data dir.

```bash
pnpm --filter hindsight-os test && pnpm build && node packages/cli/dist/index.js doctor; echo "exit $?"
```
Expected: `# pass 46`; `doctor` on this machine (no config in the default home) prints `✗ Configuration: No configuration for instance default` with the fix `Run hindsight-os onboard`, `✓ Node: v22.19.0`, the harness lines `✓ Claude Code: Signed in as proflux@gmail.com (max) · v2.1.269 · /Users/christopher/.claude/local/claude` and `✓ Codex: Signed in (ChatGPT) · v0.145.0 · …` and `! OpenCode: Installed (v1.18.5), not signed in` with fix `opencode auth login`, `! Gemini CLI: …`, `✓ Cursor: …` (whatever `cursor-agent status` reports), and exits 1 because of the configuration line.

Real test drive (several minutes the first time; opens the browser; pick a throwaway data dir and stop it with Ctrl-C afterwards):
```bash
node packages/cli/dist/index.js test-drive --data-dir "$(mktemp -d)" --no-browser
```
Expected: `Data directory: …`, the onboard notes, `Created Test Company with CEO on claude_local; first task ONB-1.`, `Ready at http://127.0.0.1:<web port>/c/test-company/tasks/ONB-1`. Opening the URL shows the task with the greeting; with P2 on main the CEO's first run posts within a minute. Ctrl-C stops everything; `rm -rf` the data dir and drop its pg0 instance (`hindsight-os --instance default uninstall --purge` with `HOS_HOME` set to the data dir does both).

```bash
pnpm typecheck && pnpm lint && git add -A && git commit -m "feat(cli): doctor with one line and one fix per check; test-drive from an empty directory to the first task"
```
Expected totals: cli 46.

---

### Task 10: README around `npx hindsight-os onboard`, `.env.example` reduced to overrides, the clean-HOME verification, CI

**Files:**
- Modify: `README.md`, `.env.example`, `.github/workflows/ci.yml`, `package.json` (root), `docker/compose.yaml` (header comment)
- Create: `scripts/verify-install.mjs`, `scripts/verify-install.test.mjs`

- [x] **Step 1: The verification script, test first**

`scripts/verify-install.test.mjs` checks the pure parts (`parseArgs`, `assertions(summary)`), 3 tests:
```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOutcome, parseArgs } from "./verify-install.mjs";

test("parseArgs defaults to the fake harness and a temp home", () => {
  const a = parseArgs([]);
  assert.equal(a.harness, "fake");
  assert.match(a.home, /hindsight-os-verify-/);
  assert.equal(parseArgs(["--harness", "claude_local", "--home", "/tmp/x"]).home, "/tmp/x");
});

test("assertOutcome passes when the CEO, the first task, and one completed run exist", () => {
  assert.doesNotThrow(() => assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [{ identifier: "ONB-1", status: "todo" }], runs: [{ status: "completed" }] }));
});

test("assertOutcome names the first thing that is missing", () => {
  assert.throws(() => assertOutcome({ agents: [], tasks: [], runs: [] }), /CEO/);
  assert.throws(() => assertOutcome({ agents: [{ role: "ceo", status: "active" }], tasks: [{ identifier: "ONB-1", status: "todo" }], runs: [{ status: "failed" }] }), /completed run/);
});
```

`scripts/verify-install.mjs`:
```js
#!/usr/bin/env node
// The scripted install: a clean HOS_HOME, `hindsight-os onboard --yes` with the fake harness (P2's test adapter) and the
// fake memory client, then the wizard's three API calls, then assertions that the CEO exists, the first task exists,
// and one run completed. CI runs it on every push to main; a developer runs it before tagging a release.
//   node scripts/verify-install.mjs [--home <dir>] [--harness fake|claude_local|codex_local] [--keep]
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const out = { home: mkdtempSync(join(tmpdir(), "hindsight-os-verify-")), harness: "fake", keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--home") out.home = argv[++i];
    else if (argv[i] === "--harness") out.harness = argv[++i];
    else if (argv[i] === "--keep") out.keep = true;
  }
  return out;
}

export function assertOutcome({ agents, tasks, runs }) {
  const ceo = agents.find((a) => a.role === "ceo" && a.status === "active");
  if (!ceo) throw new Error("No active CEO agent was created");
  if (!tasks.some((t) => t.identifier === "ONB-1")) throw new Error("The first task ONB-1 was not created");
  if (!runs.some((r) => r.status === "completed")) throw new Error("No completed run for the CEO within the wait");
}

const cli = join(process.cwd(), "packages/cli/dist/index.js");
async function api(port, method, path, body) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}
async function waitUntil(check, ms, label) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // HOS_FAKE_ADAPTER=1 is explicit: the supervisor runs the bundled server with NODE_ENV=production (Task 2), where P2's
  // registry registers the `fake` adapter only when asked.
  const env = { ...process.env, HOS_HOME: args.home, HOS_FAKE_ADAPTER: "1", HOS_HINDSIGHT_MODE: args.harness === "fake" ? "fake" : process.env.HOS_HINDSIGHT_MODE ?? "real", HOS_SERVER_PORT: process.env.HOS_VERIFY_SERVER_PORT ?? "4890", HOS_WEB_PORT: process.env.HOS_VERIFY_WEB_PORT ?? "3290", HOS_PG_PORT: process.env.HOS_VERIFY_PG_PORT ?? "54390" };
  delete env.HOS_DATABASE_URL;
  delete env.HOS_HINDSIGHT_URL; // a Hindsight on this machine must not be adopted by a verification that uses the fake client
  console.log(`▸ onboard --yes into ${args.home}`);
  const onboard = spawnSync(process.execPath, [cli, "onboard", "--yes", "--no-service", "--no-browser", "--no-start"], { stdio: "inherit", env });
  if (onboard.status !== 0) process.exit(onboard.status ?? 1);
  if (args.harness === "fake") {
    // The fake memory client needs no Hindsight; tell the config so start() does not try to download one.
    const file = join(args.home, "default", "config.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.hindsight.mode = "fake";
    spawnSync(process.execPath, ["-e", `require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(${JSON.stringify(config)}, null, 2))`]);
  }
  console.log("▸ start");
  const child = spawn(process.execPath, [cli, "start", "--foreground"], { stdio: "inherit", env });
  const port = Number(env.HOS_SERVER_PORT);
  try {
    await waitUntil(async () => (await fetch(`http://127.0.0.1:${port}/api/v1/health`)).status === 200, 10 * 60 * 1000, "the API");
    console.log("▸ the wizard's calls");
    const company = await api(port, "POST", "/api/v1/companies", { name: "Verify Co", slug: "verify-co" });
    const harnesses = await api(port, "GET", `/api/v1/instance/harnesses?companyId=${company.id}`);
    const kind = args.harness === "fake" ? "fake" : (harnesses.recommended ?? args.harness);
    const result = await api(port, "POST", `/api/v1/companies/${company.id}/onboarding`, { harness: { kind } });
    console.log(`▸ CEO ${result.ceo.id}, task ${result.task.identifier}; waiting for a run`);
    await waitUntil(async () => (await api(port, "GET", `/api/v1/companies/${company.id}/tasks/${result.task.id}/runs`)).items.some((r) => r.status === "completed"), 5 * 60 * 1000, "a completed run");
    const [agents, tasks, runs] = await Promise.all([
      api(port, "GET", `/api/v1/companies/${company.id}/agents`).then((r) => r.items),
      api(port, "GET", `/api/v1/companies/${company.id}/tasks`).then((r) => r.items),
      api(port, "GET", `/api/v1/companies/${company.id}/tasks/${result.task.id}/runs`).then((r) => r.items),
    ]);
    assertOutcome({ agents, tasks, runs });
    console.log("▸ ok: CEO hired, first task created, one run completed");
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => child.once("exit", r));
    if (!args.keep) rmSync(args.home, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); });
}
```
(`GET /companies/{id}/tasks/{id}/runs` is P2's per-task runs listing; the script asserts against it. The fake adapter completes a run with the prompt echoed as a comment within seconds.)

Root `package.json`: `"verify:install": "pnpm build && node scripts/verify-install.mjs"`. CI (`.github/workflows/ci.yml`): the `check` job's existing `pnpm test` (`pnpm -r --if-present test`) already runs the CLI tests, so no step is added for them; a new job `install` (needs `check`, Ubuntu, Node from `.nvmrc`, **no** Postgres service, no sibling checkout) runs `pnpm install --frozen-lockfile`, `pnpm build`, `node scripts/verify-install.mjs`, and uploads `~/hindsight-os-verify-*/default/logs` on failure. The e2e job keeps its Postgres service and `HOS_HINDSIGHT_MODE: fake` (it tests the web flow, not the installer).

```bash
pnpm test:scripts && pnpm verify:install
```
Expected: `# pass 10` (7 + 3); the verification prints the four `▸` lines and ends with `▸ ok: CEO hired, first task created, one run completed`; the temp home is removed. The script's embedded cluster, Postgres port 54390 (pg0 would be 54391 but the fake mode starts no memory service), and web/server ports 3290/4890 do not collide with the operator's stack, and `onboard --yes` inside the script does not adopt the operator's Hindsight on 8888 because the config is switched to `fake` before `start`.

- [x] **Step 2: `.env.example` and the README**

`.env.example` becomes overrides only:
```bash
# Hindsight OS: every setting has a default chosen by `hindsight-os onboard`; this file is only for overriding them.
# For an installed instance, put overrides in ~/.hindsight-os/<instance>/.env. For `pnpm dev`, copy this to .env.
# Keep to plain KEY=value lines: no quotes, no inline comments, no export.

# Ports (defaults: web 3200, API 4800; onboard moves to the next free port and records it in config.json)
# HOS_WEB_PORT=3200
# HOS_SERVER_PORT=4800

# Use an existing Postgres instead of the embedded one (e.g. the compose database: pnpm db:up)
# HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os

# Use a memory service you already run instead of the bundled one
# HOS_HINDSIGHT_URL=http://localhost:8888
# HOS_HINDSIGHT_API_KEY=
# HOS_HINDSIGHT_MODE=real          # fake: simulate memory in memory (CI, offline UI work)

# A model for the bundled memory service when no coding agent is signed in (doctor tells you when this is needed)
# HINDSIGHT_API_LLM_PROVIDER=openai
# HINDSIGHT_API_LLM_API_KEY=

# Developers only: run the memory service from a source checkout instead of PyPI
# HOS_HINDSIGHT_SOURCE_DIR=../hindsight/hindsight-api-slim

# Log level: debug | info | warn | error
# HOS_LOG_LEVEL=info
```

`README.md` is rewritten in this order (no Paperclip wording; the product name is Hindsight OS; no memory-engine vocabulary):
1. One paragraph: what it is.
2. **Install** — `npx hindsight-os onboard` (Node 22.19+). What happens: the database, the memory service (first start downloads several GB; a Hindsight already running on 8888 is used instead), a background service that starts at login, the browser on the setup wizard; the three wizard steps; what the CEO does first. `hindsight-os doctor` when something is off. `hindsight-os test-drive` for a throwaway instance. The commands table: `onboard`, `start`, `stop`, `service install|uninstall|start|stop|restart|status|logs`, `doctor`, `update`, `uninstall [--purge]`, `test-drive`. Where files live (`~/.hindsight-os/<instance>/`), how to use your own Postgres or memory service (the two env vars), where the memory service keeps its data (`~/.pg0/instances/hindsight-os-<instance>/`).
3. **Develop** — clone, `pnpm install`, `pnpm dev` (which is `hindsight-os onboard --yes --dev --no-service --no-browser` under instance `dev`; starting is the default: embedded Postgres under `~/.hindsight-os/dev/`, the memory service from PyPI unless `HOS_HINDSIGHT_URL` answers, hot reload for the API and the web app). The compose Postgres as an option (`pnpm db:up` plus `HOS_DATABASE_URL` in `.env`). Web app, database, checks, end-to-end sections carried over from the current README with the sibling-checkout paragraphs removed and `pnpm verify:install` added to Checks.
4. Pointers to `docs/superpowers/specs/` and `docs/superpowers/plans/`.

`docker/compose.yaml` gets a two-line header comment: optional external Postgres for developers; `pnpm dev` does not need it.

- [x] **Step 3: The full gate, the stopwatch walkthrough, and the commit**

```bash
pnpm check
```
Expected: typecheck, lint, token lint clean; totals relative to main `44c9847` (add P0's and P2's deltas when they landed first): shared 57, db 9, hindsight-client 27 + 1 skipped, server 168 + 1 skipped, ui 16, web 119, scripts 10, cli 48; the web build and the CLI bundle succeed.

Stopwatch walkthrough — **gated on the P2 minimum (Tasks 1–9 plus 13) being on main**; without it no run starts and T4 cannot be measured, so skip the walkthrough, commit, and rerun this step for the times once P2 has landed. Record the times in the commit message body and in "Done when": on this machine with `HOS_HOME=$(mktemp -d)` and `HOS_HINDSIGHT_PORT=8890` (so the cold download is measured instead of the operator's Hindsight on 8888 being adopted), from `pnpm build`'s `packages/cli/dist`, time `node packages/cli/dist/index.js --instance p1-stopwatch onboard --yes --no-service` with the browser allowed to open:
1. T0: the command starts. Expected first lines within 2 s.
2. T1: `database migrated; operator user seeded` (embedded Postgres initialised): expected ≤ 30 s.
3. T2: `hindsight ready` (first time: uv resolves `hindsight-api==1.0.0` and the models download): expected 4–8 min on a 100 Mbit connection; ≤ 15 s on a warm cache.
4. T3: the browser opens on `/onboarding`.
5. Wizard: type the name, Continue; Claude Code is pre-selected and "Signed in"; Continue; Finish. Expected ≤ 30 s of human time, three clicks and one field.
6. T4: the task page shows the greeting; with P2 on main the CEO's first comment (the introduction and the proposed team) appears within ≈ 1 min, and the inbox shows the hires with Approve/Decline.
Write `T1 − T0`, `T2 − T0` (cold and warm), `T4 − T3` into the commit body. Then `node packages/cli/dist/index.js --instance p1-stopwatch uninstall --purge` and `rm -rf "$HOS_HOME"`.

```bash
git add -A && git commit -m "docs: README around npx hindsight-os onboard; .env.example as overrides; scripted clean-HOME install verification in CI"
```

---

## Done when

- `npx hindsight-os onboard` on a machine with Node 22.19+ and a signed-in Claude Code or Codex ends with the browser on `/onboarding`, the three steps take one field and three clicks, and the user lands on `ONB-1` with the CEO's greeting. Nothing else was typed: no clone, no Docker, no `.env`, no `uv`, no Postgres, no sibling checkout. Flow 0's and Flow 1's extra-burden columns are empty, and Hindsight OS takes fewer steps than Paperclip at the harness tile (pre-selected and already signed in) and at the first agent (hired by Finish).
- The stopwatch: cold install to the first visible agent output recorded in Task 10's commit; warm start to the task page under one minute.
- `hindsight-os doctor` prints one line per check with a fix on this machine and on a clean VM; `hindsight-os test-drive` works from an empty directory; `service status` shows the LaunchAgent running after a reboot on macOS and the user unit on Linux.
- The CEO's hires land as one approval each in the inbox and Approve/Decline work; `pending_approval` agents never appear in the org chart.
- `pnpm dev` and `npx hindsight-os start` run the same supervisor; `scripts/check-hindsight.mjs`, `scripts/hindsight-dev.sh`, `scripts/hindsight-client.mjs`, and CI's sibling checkout are gone; `packages/hindsight-client` depends on the published client.
- `pnpm check` is green with the totals in Task 10; `pnpm verify:install` passes locally and in CI; no commit carries an attribution trailer; the token lint passes; no UI string names the memory engine.
- Every inventory row this sub-project closes reads `exists`: A7 first-run flow, seed assets, onboarding seed, CLI `install/onboard/doctor/service/test-drive` (`install` is `onboard`'s managed copy plus `service install`); A2 onboarding-seed; A1 `/onboarding`.
