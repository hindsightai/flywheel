---
title: Configuration reference
description: Look up an environment variable or a config.json field of the API server, the web app or the CLI, with its default and effect.
---

This page lists the processes Flywheel runs, their default ports, and every setting they read. The source is [`apps/server/src/config.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/config.ts), the web app in [`apps/web`](https://github.com/hindsightai/flywheel/blob/develop/apps/web), and the CLI in [`packages/cli/src`](https://github.com/hindsightai/flywheel/blob/develop/packages/cli/src).

## Processes and ports

`flywheel start` runs a supervisor. The supervisor starts the other processes and writes one log file for each in `~/.flywheel/<instance>/logs/`.

| Process | Default port | Log |
| --- | --- | --- |
| Supervisor (`flywheel start`) | none | `supervisor.log` |
| Web app (Next.js) | `3200`, on `localhost` | `web.log` |
| API server | `4800`, on `127.0.0.1` | `server.log` |
| Embedded Postgres | `54330`. User `flywheel`, password `flywheel`, database `flywheel`. | `postgres.log` |
| Embedded Hindsight (memory service) | `8888`, on `127.0.0.1` | `memory.log` |
| Embedded Hindsight's own Postgres (pg0) | `54331` | |
| Browser relay (`flywheel browser start`) | `9222`, on `127.0.0.1` | |

`flywheel onboard` takes the first free port at or above each default, up to 100 ports higher, and writes it to `config.json`. With an external database or an external Hindsight, the CLI does not start that process.

The container image adds Caddy on port `8080`. Caddy sends `/api/*`, `/.well-known/*`, `/setup`, `/setup.md`, `/mcp*` and `/healthz` to the API server. It sends every other path to the web app.

## Where settings come from

The CLI starts the API server, the web app and the memory service with one environment. A variable in the shell wins over the same variable in `~/.flywheel/<instance>/.env`. A variable in `.env` wins over `config.json`. Write `.env` as plain `KEY=value` lines, with no quotes and no `export`.

The API server reads its environment once, at start. Restart the instance after you change a variable. An empty value counts as unset. The server does not start when a value is invalid, and it prints each variable to fix.

## API server

### Addresses and ports

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_SERVER_PORT` | `4800` | The port the API listens on. |
| `FLYWHEEL_SERVER_HOST` | `127.0.0.1` | The address the API listens on. A container that publishes the port needs `0.0.0.0`. |
| `FLYWHEEL_PUBLIC_URL` | `http://localhost:<FLYWHEEL_SERVER_PORT>` | The public address of the API. The server builds callback addresses for OAuth sign-ins, MCP and routines from it. |
| `FLYWHEEL_AGENT_API_URL` | `FLYWHEEL_PUBLIC_URL` | The address agents on this host use to reach the API. The CLI sets it to `http://127.0.0.1:<port>`. |
| `FLYWHEEL_WEB_URL` | `http://localhost:<FLYWHEEL_WEB_PORT>` | The address of the web app. The server sends a browser back here after an OAuth sign-in, and uses it in links. |
| `FLYWHEEL_WEB_PORT` | `3200` | The web app port, used for the default of `FLYWHEEL_WEB_URL`. |

### Database and files

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_DATABASE_URL` | none. Required. | The Postgres connection string. |
| `FLYWHEEL_INSTANCE_DIR` | none | The instance directory. The server keeps attachments in `assets/`, agent files in `workspaces/`, browser profiles in `browsers/` and database dumps in `backups/` below it. The CLI sets it to `~/.flywheel/<instance>`. |
| `FLYWHEEL_SHARED_ASSET_DIR` | none | A directory for new attachments, in place of `assets/` in the instance directory. |
| `FLYWHEEL_RUN_LOG_MAX_BYTES` | `8388608` (8 MiB). Minimum `1024`. | The most output a run keeps. Past it, the log keeps a truncation marker. |
| `FLYWHEEL_MIGRATIONS_DIR` | the workspace migrations | The directory of SQL migrations. The CLI and the container image set it to the `migrations` directory of the package. |

### Secrets and access

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_SECRETS_KEY` | none | The key that encrypts stored secrets, as 64 hex characters. It wins over `FLYWHEEL_SECRETS_KEY_FILE`. Use it where there is no writable instance directory. |
| `FLYWHEEL_SECRETS_KEY_FILE` | none | The path of the key file. The CLI sets it to `~/.flywheel/<instance>/secrets.key`. |
| `FLYWHEEL_ACCESS_TOKEN` | none | A token of at least 32 characters. With a value, a browser gets in only with this token. The web app reads it too. |

Without a key, the server answers 503 to a request that stores a secret. See [Data and privacy](../concepts/data-and-privacy.md).

### Memory

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_HINDSIGHT_URL` | `http://localhost:8888` | The address of the Hindsight memory service. |
| `FLYWHEEL_HINDSIGHT_API_KEY` | none | The API key of Hindsight Cloud or of your Hindsight server. |
| `FLYWHEEL_HINDSIGHT_MODE` | `real` | `fake` simulates memory banks in memory. No bank is created in Hindsight. |

### Work and process roles

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_PROCESS_ROLE` | `all` | `all` runs everything in one process. `api`, `worker`, `scheduler` and `migrate` split the work over several processes. Only `all` and `migrate` apply database migrations. The other roles refuse to start while migrations are pending. |
| `FLYWHEEL_RUNTIME` | `on` | `off` serves the API without the scheduler. Agents do not wake. |
| `FLYWHEEL_RUNTIME_TICK_MS` | `30000`. Minimum `10000`. | How often the scheduler checks for work, in milliseconds. |
| `FLYWHEEL_WORKER_LEASE_MS` | `30000`. Minimum `5000`. | The lease a worker holds on a run, in milliseconds. |
| `FLYWHEEL_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. The CLI also passes it to Embedded Hindsight as `HINDSIGHT_API_LOG_LEVEL`. |
| `FLYWHEEL_METRIC_READER` | none | `legacy` reads measures with the earlier reader. Set it on every server role. |

### Browser

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_CHROMIUM_PATH` | none | The Chromium binary for agents. The server looks here first. |
| `FLYWHEEL_CHROMIUM_NO_SANDBOX` | `0` | `1` starts the local Chromium with `--no-sandbox`. `flywheel browser install` sets it when Chrome cannot use its sandbox. |
| `FLYWHEEL_BROWSER_RELAY_URL` | none | A browser relay to start sessions through. With a relay, the host needs no Chromium. |
| `FLYWHEEL_BROWSER_RELAY_TOKEN` | none | The relay's bearer token. Required with `FLYWHEEL_BROWSER_RELAY_URL`. |

### Decision model

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_DECIDE_URL` | `https://inference.hindsight.vectorize.io` | Where the decision model `hs-decide-1-flash` runs. |
| `FLYWHEEL_DECIDE_API_KEY` | the Hindsight Cloud key, when memory runs on Hindsight Cloud and the URL is the hosted one | The key of the decision model. With no key, Flywheel does not call the hosted model. |
| `FLYWHEEL_DECIDE_THRESHOLDS` | `apps/server/src/services/decide-thresholds.json` | A JSON file of decision thresholds. |

### Outbound addresses

These variables allow outbound calls to more destinations. Each origin must match exactly.

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS` | none | Comma-separated origins of internal custom MCP servers. These origins may use HTTP and private addresses. |
| `FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS` | none | Comma-separated internal origins that agent secret bindings may read from. |
| `FLYWHEEL_PACKAGE_DOWNLOAD_ORIGINS` | none | Comma-separated HTTPS origins that catalog packages may download from, besides Hugging Face and GitHub. |
| `FLYWHEEL_PACKAGE_ALLOW_IMAGE_PULL` | none | `1` lets a catalog package pull a Docker image on this host. |

### Set by the CLI

The CLI sets these. Do not set them yourself.

| Variable | Value |
| --- | --- |
| `FLYWHEEL_VERSION` | The version of the package that runs. Without it, the server reports `development`. |
| `FLYWHEEL_RELEASE_FILE` | `~/.flywheel/<instance>/release.json`, which the daily release check writes. |
| `FLYWHEEL_RELEASE_NOTES_FILE` | The `package.json` of the running package. It holds the release notes. |
| `FLYWHEEL_AGENT_MCP_BIN` | The built agent MCP server, `agent-mcp.js` in the package. |
| `NODE_ENV` | `production` for the built package. |

### Extension slots

The server has five slots. Each slot has an open-source default. `FLYWHEEL_<SLOT>_EXTENSION` replaces the default with your own code. The value is `<module>#<export>`. A path that starts with `./` or `../` is read from the working directory. Any other module name is resolved as Node resolves it. The export is an object, a class, or a function that returns the object. The server does not start when a slot cannot load.

| Variable | Slot | Methods the export must have | Default |
| --- | --- | --- | --- |
| `FLYWHEEL_IDENTITY_EXTENSION` | Who is calling | `identify` | Every request runs as the one seeded person. |
| `FLYWHEEL_TENANCY_EXTENSION` | Which organizations a person sees, with which role | `organizations`, `role`, `mayCreate` | Every organization, as owner. Anyone may create one. |
| `FLYWHEEL_USAGE_EXTENSION` | Whether a run may start, and what it cost | `beforeRun`, `afterRun` | Every run may start. |
| `FLYWHEEL_MEMORY_EXTENSION` | Which Hindsight server, key and bank a team uses | `forOrganization` | `FLYWHEEL_HINDSIGHT_URL`, `FLYWHEEL_HINDSIGHT_API_KEY`, and one bank for each team. |
| `FLYWHEEL_HTTP_EXTENSION` | Extra routes under `/api/v1/ext/` | `handle` | No routes. |

Every other `FLYWHEEL_<SLOT>_<KEY>` variable goes to that slot's export as configuration. The server removes the prefix and lowercases the key. For example, a variable `FLYWHEEL_USAGE_<KEY>` reaches the usage slot as the key in lowercase.

## Web app

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_API_URL` | `http://127.0.0.1:4800` | The API server. The web app sends each browser call for `/api` to this address. The CLI sets it. |
| `FLYWHEEL_ACCESS_TOKEN` | none | With a value, the web app asks a browser for this token. |
| `PORT` | `3200` | The web app port. The CLI sets it to `web.port` from `config.json`. |
| `HOSTNAME` | | The address the web app listens on. The CLI sets it to `localhost`. |

The CLI also adds `--dns-result-order=ipv4first` to `NODE_OPTIONS`, so the web app listens on `127.0.0.1`.

## Agent runs

The server sets these variables for each agent run. The agent MCP server reads them. You do not set them.

| Variable | Value |
| --- | --- |
| `FLYWHEEL_API_URL` | `FLYWHEEL_AGENT_API_URL` of the server |
| `FLYWHEEL_API_KEY` | The agent's API key for this run |
| `FLYWHEEL_COMPANY_ID` | The organization ID |
| `FLYWHEEL_AGENT_ID` | The agent ID |
| `FLYWHEEL_AGENT_CLAIMS` | The agent's permissions, comma-separated. The MCP server offers only the tools they allow. |
| `FLYWHEEL_RUN_ID` | The run ID |
| `FLYWHEEL_TASK_ID` | The task ID, when the run has a task |
| `FLYWHEEL_WAKE_REASON` | Why the agent woke |
| `FLYWHEEL_WAKE_COMMENT_ID` | The comment that woke the agent, when a comment did |

## Embedded Hindsight

The CLI passes every `HINDSIGHT_API_*` variable from the environment to Embedded Hindsight. It also passes the sign-in of the configured model provider. No other variable reaches the memory service. A value you set wins over `config.json`.

| Variable | Default | Effect |
| --- | --- | --- |
| `HINDSIGHT_API_LLM_PROVIDER` | `hindsight.llmProvider` | The memory model provider. |
| `HINDSIGHT_API_LLM_MODEL` | `hindsight.llmModel` | The memory model. |
| `HINDSIGHT_API_LLM_API_KEY` | none | The memory model's API key. Ollama needs none. |
| `HINDSIGHT_API_LLM_BASE_URL` | `hindsight.llmBaseUrl` | The Ollama address. |
| `HINDSIGHT_API_DATABASE_URL` | `pg0://<pg0Instance>:<pg0Port>` | The memory service's database. |

The CLI always sets `HINDSIGHT_API_HOST` to `127.0.0.1` and `HINDSIGHT_API_PORT` to `hindsight.port`. The [Hindsight documentation](https://hindsight.ai/oss/developer/models#llm) lists its other variables.

## CLI

[CLI reference](cli.md#environment-variables) describes the variables the CLI reads: `FLYWHEEL_HOME`, `FLYWHEEL_INSTANCE`, the preferred ports for `onboard`, `FLYWHEEL_DATABASE_URL`, `FLYWHEEL_HINDSIGHT_URL`, `FLYWHEEL_HINDSIGHT_PORT`, `FLYWHEEL_HINDSIGHT_MODE`, `FLYWHEEL_HINDSIGHT_API_KEY`, `HINDSIGHT_API_LLM_API_KEY`, `FLYWHEEL_ACCESS_TOKEN`, the browser variables and `FLYWHEEL_LOG_LEVEL`.

The CLI also reads these:

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_PG_PORT` | `54330` | The preferred embedded Postgres port at `onboard`. |
| `FLYWHEEL_BUNDLED_MEMORY` | none | The path of a `hindsight-api` executable. The CLI runs it in place of downloading the memory service. The full container image sets it. |
| `FLYWHEEL_HINDSIGHT_SOURCE_DIR` | none | For developers. Runs the memory service from a Hindsight source checkout with `uv`. |

## config.json fields

`flywheel onboard` writes `~/.flywheel/<instance>/config.json`. [CLI reference](cli.md#configjson-fields) describes each field. When it starts the instance, the CLI turns these fields into variables.

| Field | Default | Sets |
| --- | --- | --- |
| `server.port` | `4800` | `FLYWHEEL_SERVER_PORT`, `FLYWHEEL_AGENT_API_URL`, `FLYWHEEL_API_URL` |
| `web.port` | `3200` | `FLYWHEEL_WEB_PORT`, `FLYWHEEL_WEB_URL` when there is no `publicUrl`, and `PORT` for the web app |
| `publicUrl` | none | `FLYWHEEL_PUBLIC_URL` and `FLYWHEEL_WEB_URL` |
| `database.mode`, `database.port`, `database.url` | `embedded`, `54330` | `FLYWHEEL_DATABASE_URL`. Embedded: `postgresql://flywheel:flywheel@127.0.0.1:<port>/flywheel`. |
| `hindsight.mode` | `managed` | `FLYWHEEL_HINDSIGHT_MODE`: `fake` for `fake`, else `real` |
| `hindsight.port` | `8888` | `FLYWHEEL_HINDSIGHT_URL` for `managed`, and `HINDSIGHT_API_PORT` |
| `hindsight.url` | none | `FLYWHEEL_HINDSIGHT_URL` for `external` |
| `hindsight.pg0Instance` | `flywheel-<instance>` | `HINDSIGHT_API_DATABASE_URL` |
| `hindsight.pg0Port` | `54331` | `HINDSIGHT_API_DATABASE_URL` |
| `hindsight.llmProvider` | `openai` | `HINDSIGHT_API_LLM_PROVIDER` |
| `hindsight.llmModel` | none | `HINDSIGHT_API_LLM_MODEL` |
| `hindsight.llmBaseUrl` | none | `HINDSIGHT_API_LLM_BASE_URL` |

The CLI also sets `FLYWHEEL_INSTANCE_DIR` and `FLYWHEEL_SECRETS_KEY_FILE` from the instance directory.
