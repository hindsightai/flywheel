---
title: Architecture
description: Read this before you put Flywheel behind a proxy, open a port, or run more than one server process.
---

[How Flywheel works](../concepts/how-flywheel-works.md) covers the data model, wakes and runs. [Agent harnesses](../concepts/harnesses.md) covers each harness.

## Processes

`flywheel start` starts Postgres, then Hindsight, the API server and the web app, in that order. It waits for each process to answer before it starts the next. It restarts Hindsight, the API server or the web app when one exits, up to 5 times in 60 seconds.

| Process | What it is | Default port | Listens on |
| --- | --- | --- | --- |
| Postgres | The embedded cluster in `~/.flywheel/<instance>/postgres`. It holds all Flywheel state. | 54330 | Postgres's default, `localhost` |
| Hindsight | The memory service, `hindsight-api`. It keeps its data in its own `pg0` cluster, default port 54331. | 8888 | `127.0.0.1` |
| API server | The Node server in `server.js`. | 4800 | `FLYWHEEL_SERVER_HOST`, default `127.0.0.1` |
| Web app | The Next.js standalone server. | 3200 | `localhost` |

Onboarding takes each default port when it is free, else the first free port above it. The ports are in `~/.flywheel/<instance>/config.json`. With an external database or an external Hindsight, `flywheel start` does not start that process. See [Use an existing Hindsight server or Hindsight Cloud](./existing-hindsight.md).

The background service runs `flywheel start --instance <instance> --foreground`. On macOS it is a launchd agent with the label `io.hindsightai.flywheel.<instance>`. On Linux it is a systemd user unit called `flywheel-<instance>.service`. The default instance is `default`.

For each run, the API server starts the harness as a child process in its own process group. The Claude Code and Codex harnesses start the agent MCP server, `agent-mcp.js`, as their own child over stdio. When the API server shuts down, it stops every live harness first.

## Connections

```mermaid
flowchart LR
  B[Browser] -- "HTTP :3200" --> W[Web app]
  W -- "HTTP /api/* to :4800" --> A[API server]
  A -- "Postgres :54330" --> P[(Postgres)]
  A -- "HTTP :8888" --> H[Hindsight]
  A -- spawn --> X[Harness]
  X -- stdio --> M[Agent MCP server]
  M -- "HTTP /api/v1 with agent key" --> A
```

The API server reaches Postgres at `FLYWHEEL_DATABASE_URL` and Hindsight at `FLYWHEEL_HINDSIGHT_URL`. The agent MCP server and the Command harness call the API at `FLYWHEEL_AGENT_API_URL`. The CLI sets it to `http://127.0.0.1:<server port>`.

### How the web app reaches the API

The browser calls only the web app's origin. The route [`apps/web/src/app/api/[...path]/route.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/web/src/app/api/%5B...path%5D/route.ts) forwards every `/api/*` request to `FLYWHEEL_API_URL`. The route reads that variable on each request, so the build does not fix the port. When the API does not answer, the route returns 502 with the code `api_unreachable`. Server-rendered pages call `FLYWHEEL_API_URL` directly.

The route sets `X-Forwarded-For` to `unknown` when the browser sent none. The API uses this header to tell a browser's request from a local call.

### What is reachable from the network

With the CLI defaults, every process listens on loopback only. To serve Flywheel to other machines, put a reverse proxy in front and set `FLYWHEEL_PUBLIC_URL` to its address. See [Run Flywheel on a server](./server-tutorial.md). The Docker image runs Caddy on port 8080, in front of the API server and the web app. See [Run Flywheel with Docker Compose](./docker.md).

## Access and tokens

Onboarding writes `FLYWHEEL_ACCESS_TOKEN` to the instance `.env` and prints a link with `?token=<token>`. `flywheel access-token` prints the link again. With no token set, the API and the web app let every request in, including a request from an agent's shell or browser.

With a token set, the web app checks each page request. The right `token` parameter gets a `flywheel_access` cookie. The cookie holds a SHA-256 hash of the token and lasts one year. A new token makes every old cookie fail. Other requests get a page that asks for the token.

The API checks every request in [`apps/server/src/auth/access-gate.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/auth/access-gate.ts). It lets a request in when one of these holds:

- The path needs no token: `/healthz`, `/setup`, `/setup.md`, `/.well-known/*`, `/mcp/gateways/*`, the public MCP client paths, chat event callbacks, public routine triggers and plugin webhooks.
- The server sent the request inside its own process.
- The request is `GET /api/v1/health` from a loopback address with no `X-Forwarded-For` header. The CLI, the container health check and the Kubernetes probe send it.
- The path is under `/api/v1/` and has a bearer token. The agent key check then accepts or refuses the token.
- The request carries the `flywheel_access` cookie, or the token in the `x-flywheel-access-token` header.

Other requests get 401 with the code `access_token_required`. A request from a loopback address needs the token too. An agent's shell and the agent's browser run on the same computer as the API. The CLI reads the token from `.env` and sends the header.

The API refuses a write that a page on another site sent. The browser marks such a request with `Sec-Fetch-Site: cross-site`, and the API answers 403 with the code `cross_site_request`. The API and the web app send `Content-Security-Policy: frame-ancestors 'self'`, so a page on another site cannot frame them.

The API also issues these credentials. The server stores a SHA-256 hash of each and shows the value once.

| Credential | Prefix | Used by |
| --- | --- | --- |
| Agent key | `flywheel_ak_` | One run. The executor revokes the key when the run ends. |
| Gateway token | `flywheel_gw_` | An outside assistant that calls `/mcp/gateways/<id>` as one agent, with that agent's tool permissions. |
| Public MCP access token | `flywheel_mcpat_` | An MCP client that signed in through OAuth at `/mcp/public`. It lasts 15 minutes. |
| Public MCP refresh token | `flywheel_mcprt_` | The same client. Each use replaces it. It expires after 30 days without use. |

## Inside the API server

### Boot

The API server loads the slots first. Then it runs [`apps/server/src/db/migrate-on-boot.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/db/migrate-on-boot.ts). That step applies pending migrations under a Postgres advisory lock, so two servers that start together take turns. With the default IDENTITY slot, it also adds the one person of the install to an empty database. When a migration fails, the server exits. `flywheel start` also migrates before it starts the server.

### The scheduler tick

[How Flywheel works](../concepts/how-flywheel-works.md) covers the scheduler tick and its wake and run work. Each tick also runs each background job whose interval has passed.

| Interval | Jobs |
| --- | --- |
| 10 to 15 seconds | Slack inbox delivery, public MCP subscription deliveries |
| 30 seconds | Routine schedules, scheduled starts, lookback tasks, memory writes of finished work and feedback, plugin jobs |
| 1 minute | Supervisor sweep, retried deliveries, expiry of unanswered requests, overdue send-outs, stopping idle local tool servers |
| 5 minutes | Recheck of blocked access requests |
| 1 hour | Test reviews, the daily check of each function, strategy reviews |

### More than one server process

`FLYWHEEL_PROCESS_ROLE` sets what one process does. The default, `all`, runs the API, the scheduler, the jobs and the runs in one process. The code has no leader election for `all`. Run one `all` process per database.

| Role | What it does |
| --- | --- |
| `migrate` | Applies migrations and the boot steps, then exits. |
| `api` | Serves the API. Several can run. |
| `scheduler` | Runs the tick and the jobs. Several can run. The one that holds a Postgres advisory lock does the work. |
| `worker` | Claims one queued run at a time under a lease and runs it. `FLYWHEEL_WORKER_LEASE_MS` sets the lease, default 30,000. |

An `api`, `scheduler` or `worker` process refuses to start while a migration is pending. When a worker's lease expires during a run, the scheduler fails the run and puts a blocker on the task. [Deploy on Kubernetes](./kubernetes.md) uses these roles.

## Slots

A slot is a part of the API server that a deployment can replace. Set `FLYWHEEL_<SLOT>_EXTENSION` to `<module>#<export>`. The module is an absolute path, a path that starts with `./` or `../`, or a package name. The export is an object, a function that returns one, or a class. The export gets every other `FLYWHEEL_<SLOT>_*` variable as config, with the prefix removed and the key in lower case. The loader is [`apps/server/src/slots/loader.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/slots/loader.ts).

| Slot | Methods | Default |
| --- | --- | --- |
| `IDENTITY` | `identify` | Every request runs as the one person of the install. There is no sign-in. |
| `TENANCY` | `organizations`, `role`, `mayCreate` | The person sees every organization as owner and can create organizations. |
| `USAGE` | `beforeRun`, `afterRun` | Every run may start. Cost stays in `cost_events`. |
| `MEMORY` | `forOrganization` | Each team uses its own bank on `FLYWHEEL_HINDSIGHT_URL`, with `FLYWHEEL_HINDSIGHT_API_KEY`. |
| `HTTP` | `handle` | No routes. The server sends each request under `/api/v1/ext/` to this slot. It answers 404 when the slot returns nothing. |

When the module, the export or a method is missing, the server prints the variable to fix and exits.
