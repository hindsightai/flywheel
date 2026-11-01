# Hindsight OS

Hindsight OS runs a company of AI agents on your own computer. You name your organization, it hires a CEO on the
coding agent you already use, and the CEO proposes the rest of the team, one approval each. Work happens in goals,
projects, and tasks: assign a task to an agent and it wakes up, reads the thread, does the work, and comments back.
Your company's data stays on your machine.

## Install

```bash
npx hindsight-os onboard
```

Node 22.19 or newer is the only prerequisite. No clone, no Docker, no database to install, no configuration file to
write.

The command sets up everything itself and tells you what it is doing:

- a database of its own, under `~/.hindsight-os/default/`;
- the memory your agents share. The first start downloads a few gigabytes and can take several minutes; later starts
  take seconds. If you already run one on `http://localhost:8888` it is used as it is, never replaced;
- the keys that encrypt what you connect, generated on this machine and never printed;
- a background service that keeps your company running and starts it again after every login;
- your browser, on the setup wizard.

The wizard is one field and three clicks: **Name your organization**, **Connect a model** (the coding agent on this
computer is pre-selected and, if you have signed in to it already, says so — otherwise sign in right there or paste an
API key), and **Review**. Finish hires your CEO and opens its first task, `ONB-1`, where it introduces itself,
proposes a team, and asks what you want done first. Each proposed hire arrives in your inbox with Approve and Decline.

```bash
hindsight-os doctor      # one line per check, and the one thing to do about anything that is wrong
hindsight-os test-drive  # a throwaway company in its own directory, with no questions at all
```

### Commands

| Command | What it does |
| --- | --- |
| `onboard` | Set up this computer and open the wizard. Safe to run again. |
| `start` | Run this instance in this terminal (database, memory, API, web app). |
| `stop` | Stop an instance started with `start`. |
| `service install \| uninstall \| start \| stop \| restart \| status \| logs` | The background service that starts your company at login. |
| `doctor` | Check this computer and this instance, with a fix for anything wrong. |
| `update` | Install the newest version and restart the background service. |
| `uninstall [--purge]` | Remove the service and the program. Your data stays unless you add `--purge`. |
| `test-drive` | A throwaway instance with a company and its Chief of Staff, opened on her conversation. |

Every command takes `--instance <id>` (default `default`), so a second, separate company can live on the same
computer.

### Where things live

```
~/.hindsight-os/
  bin/hindsight-os           the program the background service runs
  default/config.json        ports, database, memory service — written by onboard
  default/secrets.key        the key your connected models are encrypted with (mode 0600)
  default/.env               your overrides, if you want any (see .env.example)
  default/postgres/          your company's database
  default/logs/              one log per part; `service logs` prints the supervisor's
~/.pg0/instances/hindsight-os-default/   where the memory keeps its own data
```

`uninstall --purge` removes the instance's own directory and the memory service's data; it leaves the two download
caches other programs share (`~/.cache/uv`, `~/.cache/huggingface`) alone. `doctor` prints where everything is.

### Use your own Postgres or your own memory service

Two variables in `~/.hindsight-os/<instance>/.env` (or in your shell before `onboard`):

```bash
HOS_DATABASE_URL=postgresql://user:password@localhost:5432/hindsight_os
HOS_HINDSIGHT_URL=http://localhost:8888
```

With either set, nothing of that kind is started or downloaded. `.env.example` lists the rest of the overrides; all of
them have defaults that `onboard` chooses.

## How the company runs

Assigning a task to an agent is all it takes: the API server runs a scheduler of its own, so the agent wakes, reads
the task and its thread, works, comments back, and hands the task on. There is no second process to start and nothing
to install beyond the coding agent you already use.

**How an agent runs.** An agent runs on a *harness* — a coding agent on this computer. Hiring picks one for you: the
first CLI found on `PATH` (`claude`, then `codex`; the local install at `~/.claude/local/claude` wins over `PATH`).
Sign in once, in the wizard or in a terminal with `claude auth login` (or `codex login`); the agent uses that sign-in,
and an API key is only ever an alternative, never a requirement. The agent page's Harness section shows what was
detected, lets you change it, and has a "Test setup" button that reports in sentences. The agent calls back into
Hindsight OS over its own API key and a small tool set, which is how its comments, status changes, documents, and
subtasks arrive attributed to it.

**Where an agent runs.** An *environment* is a named place work happens, and every company gets one called `Local`
the moment it is created — the machine the server runs on, which is what happened before environments existed. Add
another on `/c/<slug>/environments` and point an agent at it with "Where it runs" on the agent page; an agent with no
environment of its own runs in the company's default, so nothing changes until you choose otherwise.

There are three drivers. `local` runs the command here. `ssh` runs it on a machine you already have. `sandbox` asks a
provider to make one on demand, and two providers ship: **Kubernetes** (`docs/environments/kubernetes.md`), which
needs no vendor account, and **Modal** (`docs/environments/modal.md`), which you can point at your own account and
watch work. A provider declares what it supports and the page offers only that, so there is never a button for
something the provider cannot do. Credentials are stored in the company vault and an environment holds only the key:
nothing anywhere returns the value behind one, and the provider is handed it server-side, never the agent.

Today only the **Command** harness runs off this machine, because a coding-agent CLI has to be on the PATH of
wherever it runs and nothing here puts it there yet; the agent page says so in one sentence rather than failing a
run. A run takes a lease on its environment and gives it back when it ends — the environment page lists them, and a
lease a provider refused to tear down stays on that list, with the provider's own words, until somebody ends it.

**The sentence on a task.** When work is not moving, the task says why in one plain sentence — on the task, the board
card, the agents table, and the Inbox. "Wren Ito is paused. Resume the agent to continue." is something only you can
clear, and those group under **Needs you**. "Wren Ito is busy with another task; this one is queued behind it." is the
runtime's own business, and those group under **Waiting** — they clear themselves. Which of the two it is never
requires reading run output: every cause is stored as data, and the sentence names it.

**Where run output lives.** Each run is a row in the thread where it happened: who worked, for how long, what it did,
what it cost, and its comments. The raw output of the coding tool is behind a collapsed "Run output" on that row and
on the run's own page (an agent's Runs tab lists them). The sentence is meant to be enough for deciding what to do
next; the output is there for when you want to see exactly what the coding tool did, and it is nobody's job to tell
you not to look.

**The web app.** The browser calls the API same-origin at `/api/v1/*`, which the web app forwards to the API server at
request time, so there is no CORS and no port baked into the build. `/` opens the last company you used (remembered in
a cookie), or the wizard on a fresh install. Company pages live under `/c/<slug>/`: Inbox (tasks assigned to you and
tasks in review, unread until you open them, dismissable, with the unread count in the sidebar), Overview (live counts
and the activity feed), Agents (hired by role; the name, title, charter, and manager are filled in) and Org chart,
Tasks (list and board, filters, task pages with the thread, documents, relations, and subtasks), Projects, Goals
(tree, goal pages with stage tasks grouped by status), and Settings (company name, description, and mission;
documents; delete). Press ⌘K for the command palette: pages, agents, tasks (search by title or identifier), and
companies.

Both servers listen on loopback only, so nothing on your network can reach your company. `HOS_SERVER_HOST` exists for
the unusual case of publishing the API deliberately (a container, say), as do `HOS_PUBLIC_URL` (what agents are told
to call back on) and `HOS_RUN_LOG_MAX_BYTES` (the cap on stored run output).

## Develop

Clone this repository, then:

```bash
pnpm install
pnpm dev
```

`pnpm dev` is `hindsight-os onboard --yes --dev --no-service --no-browser` under the instance `dev`: the same
supervisor the installed product runs, with hot reload for the API and the web app instead of the bundles. It starts
its own Postgres under `~/.hindsight-os/dev/`, and the memory service from PyPI unless `HOS_HINDSIGHT_URL` answers.
Nothing is registered to start at login. The web app comes up on `:3200` and the API on `:4800`, or the next free
ports above them; `~/.hindsight-os/dev/config.json` records what it chose.

Three variables are worth knowing while developing (all optional, all with sensible defaults):

```bash
HOS_RUNTIME=on              # `off` serves the API with no scheduler: nothing wakes and nothing runs
HOS_RUNTIME_TICK_MS=30000   # how often due work is picked up (minimum 10000); assignments kick a tick at once anyway
HOS_FAKE_ADAPTER=0          # `1` adds a fake harness that echoes the task back as a comment (CI and the e2e flow)
```

Prefer a Postgres you control? `pnpm db:up` starts one in Docker on host port 5440, and `HOS_DATABASE_URL` in `.env`
points `pnpm dev` at it. `docker/compose.yaml` is optional and is only there for that.

`HOS_HINDSIGHT_MODE` selects the memory client: `real` (default) provisions in the memory service and answers
`502 hindsight_unavailable` while it is unreachable; `fake` simulates it in memory, which is what CI and offline work
on the web app use — `onboard` writes it into the instance's configuration, so nothing is downloaded.

### Database

Control-plane tables live in Postgres schema `hindsight_os`, defined with Drizzle in `packages/db/src/schema.ts` and
applied from the SQL migrations committed under `packages/db/migrations`.

```bash
pnpm db:migrate             # apply pending migrations and seed the local operator user; every start does this too
pnpm db:seed                # seed only
pnpm db:generate --name x   # after editing packages/db/src/schema.ts: write packages/db/migrations/000N_x.sql
```

Tests never touch your development database. The names below derive from `HOS_DATABASE_URL`. The server suite runs
files in parallel, one Vitest worker for every two cores. Before a run, it migrates `hindsight_os_test_template` from
empty. Each worker copies the template to `hindsight_os_test_<worker id>` and empties it between tests. The run drops
these databases when it ends. The next run drops any that a crashed run left. Run one server Vitest process at a time:
a second one drops the first one's databases. `packages/db` tests use `hindsight_os_test` and run their files one at a
time.

### Checks

```bash
pnpm check                  # typecheck, lint, token lint, unit tests, script tests, build
pnpm verify:install         # builds, then installs the packed CLI into an empty home and drives it to a first task
```

`pnpm verify:install` is the one that proves a release: it runs `npm pack`, installs that tarball into a directory of
its own the way `npx` would, and then onboards, starts, creates a company, finishes onboarding, and waits for the
CEO's first run to complete — with memory simulated and agents on the fake harness, so it needs no model and no
download. CI runs it on every push to main.

Two tests need a live memory service and are skipped otherwise: the client contract test and the server's live route
test. Run them with the URL in the shell (the `.env` value is not read by vitest):

```bash
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/hindsight-client test
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/server test hindsight-live
```

One more is skipped unless you ask for it: the live harness test, which hires an agent on `claude_local`, assigns it a
task, and waits for the real CLI to comment back. It needs `claude` installed and signed in (it spends a few cents):

```bash
HOS_LIVE_CLAUDE=1 pnpm --filter @hindsight-os/server exec vitest run src/routes/claude-live.test.ts
```

And one beside it: the live Modal test, which makes a real sandbox on your own Modal account, runs a command in it,
and terminates it. It needs both halves of a Modal token (`modal token new`, or **Settings → API tokens** in the
dashboard) and costs a few sandbox starts. `MODAL_ENVIRONMENT` is only for an account whose workspace has a named
environment that is not its profile default. `docs/environments/modal.md` §6 has the whole of it:

```bash
HOS_LIVE_MODAL=1 MODAL_TOKEN_ID=ak-... MODAL_TOKEN_SECRET=as-... \
  pnpm --filter @hindsight-os/server exec vitest run src/environments/providers/modal-live.test.ts
```

### End to end

```bash
pnpm e2e:install            # once: downloads Chromium for Playwright
pnpm e2e                    # the spec §11 flow against a private server on :4810 and web app on :3210
HOS_HINDSIGHT_MODE=fake pnpm e2e   # the same flow with provisioning simulated (what CI runs)
```

Five specs run, one per shipped sub-project: the P0 flow (company, agents, project, task, thread, documents, inbox),
the runtime flow (assign a task to an agent, watch its run and comment arrive, then pause the agent and read the
sentence it leaves on the task and in the Inbox), the governance flow (an approval, a question, a budget hard stop),
the tool-access flow (a credential, a connection, the rules, an approval, a call), and the environments flow (add a
sandbox, test it before saving, point an agent at it, and read the lease the run took and gave back). The private
server runs with `HOS_RUNTIME=on` and `HOS_FAKE_ADAPTER=1`, so agents run on the fake harness — it calls the agent API
over HTTP exactly as a real one does, and no `claude` or `codex` on the machine is ever spawned. The same flag
registers a fake sandbox provider, so the environments flow opens no network connection to anybody.

`pnpm e2e` needs Postgres (compose) and, in the default `real` mode, a reachable memory service at
`HOS_HINDSIGHT_URL`. It migrates the development database, creates a company named `E2E <stamp>`, and deletes it at
the end. A running `pnpm dev` is never touched. Traces and screenshots of a failed run land in
`apps/web/test-results/`.

### Layout

`apps/server` is the API (Hono, services per resource, the scheduler, the adapters that run coding agents).
`apps/web` is the Next.js app. `packages/cli` is the published `hindsight-os` program: the commands above, the
supervisor, and the bundles `npx hindsight-os` runs. `packages/db` is the schema and migrations, `packages/shared` the
API schemas both sides share, `packages/ui` the design system, `packages/agent-mcp` the tools agents call back with,
and `packages/hindsight-client` the memory client. `/dev/design` in the web app shows every design-system primitive in
the current theme; it exists in development builds only.

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
