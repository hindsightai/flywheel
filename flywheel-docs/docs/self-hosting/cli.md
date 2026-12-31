---
title: CLI reference
description: Look up a flywheel command, its flags and their defaults, or the files and environment variables the CLI reads.
---

The npm package `@hindsightai/flywheel` installs the `flywheel` command. The source is in [`packages/cli/src`](https://github.com/hindsightai/flywheel/blob/develop/packages/cli/src).

## Running the CLI

Run any command through npx:

```sh
npx @hindsightai/flywheel <command>
```

When onboarding installs the background service, it also writes a launcher at `~/.flywheel/bin/flywheel`. That launcher runs the installed version. Nothing adds `~/.flywheel/bin` to `PATH`.

## Global options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `-i, --instance <id>` | string | `default`, or `FLYWHEEL_INSTANCE` | The instance to act on. Lowercase letters, digits and dashes, at most 40 characters. |
| `-V, --version` | flag | | Print the version. |
| `-h, --help` | flag | | Print help for the command. |

## Files

| Path | Contents |
| --- | --- |
| `~/.flywheel` | The home. `FLYWHEEL_HOME` changes it. |
| `~/.flywheel/<instance>/config.json` | The instance configuration |
| `~/.flywheel/<instance>/.env` | `KEY=value` lines that the server and its children read, mode 0600 |
| `~/.flywheel/<instance>/secrets.key` | The key that encrypts stored secrets, mode 0600 |
| `~/.flywheel/<instance>/postgres` | Embedded Postgres data |
| `~/.flywheel/<instance>/logs` | `supervisor.log`, `server.log`, `web.log`, `memory.log`, `postgres.log` |
| `~/.flywheel/<instance>/upgrade-backups` | Backups that `update` takes, with the secrets key. The last 3 stay. |
| `~/.flywheel/<instance>/browsers` | Chrome for Testing, when the CLI downloaded it |
| `~/.flywheel/lib/<version>` | Installed versions. The last 3 stay. |
| `~/.flywheel/lib/manifest.json` | The active version and the version before it |
| `~/.flywheel/bin` | The `flywheel` launcher, and `uv` when the CLI downloaded it |

### config.json fields

| Field | Default | Description |
| --- | --- | --- |
| `server.port` | `4800` | API server port |
| `web.port` | `3200` | Web app port |
| `publicUrl` | none | The address people use when a proxy serves the instance |
| `database.mode` | `embedded` | `embedded` with `port` (default `54330`), or `external` with `url` |
| `hindsight.mode` | `managed` | `managed` (Embedded Hindsight), `external` with `url`, or `fake` |
| `hindsight.port` | `8888` | Embedded Hindsight port |
| `hindsight.pg0Port` | `54331` | Port of the memory service's own database |
| `hindsight.llmProvider` | `openai` | The memory model provider |
| `hindsight.llmModel` | none | The memory model. With no value, Hindsight uses its own default. |
| `hindsight.llmBaseUrl` | none | The Ollama address, for the `ollama` provider |
| `release.channel` | none | The npm dist-tag that `update` follows: `latest` or `next`. With no value, `update` follows `next` when the installed version has `-next.` in it, else `latest`. |
| `browser.image` | none | The browser container image that `browser start` runs |

Onboarding picks the first free port at or above each default, up to 100 ports higher.

## Environment variables

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `FLYWHEEL_HOME` | every command | `~/.flywheel` | The home directory. A leading `~/` is expanded. |
| `FLYWHEEL_INSTANCE` | every command | `default` | The instance, when `--instance` is not given |
| `FLYWHEEL_SERVER_PORT` | `onboard` | `4800` | The preferred API port |
| `FLYWHEEL_WEB_PORT` | `onboard` | `3200` | The preferred web port |
| `FLYWHEEL_PG_PORT` | `onboard` | `54330` | The preferred embedded Postgres port |
| `FLYWHEEL_DATABASE_URL` | `onboard` | none | Use this external Postgres instead of embedded Postgres |
| `FLYWHEEL_HINDSIGHT_URL` | `onboard`, `start` | none | Use the Hindsight at this address. At `start` it overrides `config.json`. |
| `FLYWHEEL_HINDSIGHT_PORT` | `onboard` | `8888` | The preferred Embedded Hindsight port |
| `FLYWHEEL_HINDSIGHT_MODE` | `onboard` | none | `fake` simulates the memory service in memory |
| `FLYWHEEL_HINDSIGHT_API_KEY` | `configure`, `doctor` | none | API key of Hindsight Cloud or of an external Hindsight |
| `HINDSIGHT_API_LLM_API_KEY` | `configure`, `doctor`, the memory service | none | API key of the Embedded Hindsight model |
| `FLYWHEEL_ACCESS_TOKEN` | `doctor`, the server, the web app | none | The token the web app asks for |
| `FLYWHEEL_CHROMIUM_PATH` | `browser install`, `onboard`, `update` | none | The browser binary agents use |
| `FLYWHEEL_CHROMIUM_NO_SANDBOX` | `doctor`, the server | none | `1` starts Chrome with `--no-sandbox` |
| `FLYWHEEL_BROWSER_RELAY_URL` | `browser install`, `onboard`, `doctor` | none | A browser relay to use instead of a local browser |
| `FLYWHEEL_LOG_LEVEL` | `start` | none | Passed to Embedded Hindsight as `HINDSIGHT_API_LOG_LEVEL` |

The CLI starts the server, the web app and the memory service with one environment. A variable in the shell wins over the same variable in `.env`. A variable in `.env` wins over `config.json`.

## Setup commands

### onboard

```
flywheel onboard [options]
```

Sets up this computer. It writes `config.json`, generates the secrets key, sets up coding agents and a browser, installs the background service, and starts the instance. In a terminal it asks questions. See [Install and onboard on your own computer](../get-started/install.md). When `config.json` exists, `onboard` keeps it. When the instance already runs, `onboard` prints its address and stops.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `-y, --yes` | flag | `false` | Accept every default without asking. |
| `--no-service` | flag | service on | Do not install the background service. |
| `--no-browser` | flag | browser on | Do not open the browser. |
| `--media` | flag | `false` | Also install the standalone media toolkit on this host. |
| `--no-media` | flag | | Leave software installation to installed catalog packages. |
| `--no-start` | flag | start on | Configure only. Do not start. |
| `--dev` | flag | `false` | Developer mode. Runs workspace sources with hot reload and installs no service. Uses instance `dev`. |
| `--public-url <url>` | URL | none | The address people use when a proxy serves the instance. It must use `https://` unless the host is `localhost`, `127.0.0.1` or `[::1]`. |

### configure

```
flywheel configure [options]
```

Changes the memory service of this instance. It writes `config.json` and the API key in `.env`. It checks the key with the provider before it writes. It does not restart the instance. Without `--memory` and in a terminal, it asks the same questions as `onboard`. Without a terminal, `--memory` is required. The memory data of the old memory service stays there. The CLI does not copy it.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--memory <kind>` | `embedded`, `cloud`, `external` | none | The memory service |
| `--memory-url <url>` | URL | none | The address of your Hindsight. Required with `--memory external`. |
| `--memory-api-key <key>` | string | `FLYWHEEL_HINDSIGHT_API_KEY`, or `HINDSIGHT_API_LLM_API_KEY` for `embedded` | The API key. Your shell history keeps a key given here. |
| `--memory-llm-provider <provider>` | `anthropic`, `openai`, `gemini`, `ollama` | none | The Embedded Hindsight model provider |
| `--memory-llm-model <model>` | string | The Hindsight default for the provider. On December 16, 2026: `claude-haiku-5-5`, `gpt-6-luna` or `gemini-3.8-flash`. See [Models](https://hindsight.ai/oss/developer/models#llm). Ollama has no default. | The Embedded Hindsight model |
| `--memory-llm-base-url <url>` | URL | `http://127.0.0.1:11434` | The Ollama address |

### access-token

```
flywheel access-token [options]
```

Prints the link with the access token. If the instance has no token, it makes one. Onboarding makes one for every new instance. The token goes in `.env` as `FLYWHEEL_ACCESS_TOKEN`. Restart the instance after a change.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--new` | flag | `false` | Replace the token. Links with the old token stop working. |
| `--off` | flag | `false` | Stop asking for a token. Then any program on this computer can use Flywheel as you, including an agent's shell or browser. |

### test-drive

```
flywheel test-drive [options]
```

Sets up a separate instance in its own directory, with an organization and one agent, and opens it. It runs `onboard` with every default and no service. It keeps running until you press Ctrl-C. Remove it afterwards with `FLYWHEEL_HOME=<dir> flywheel uninstall --purge --yes`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `-d, --data-dir <path>` | path | a new temporary directory | The directory to create or reuse |
| `--company-name <name>` | string | `Test Company` | The organization name |
| `--harness <kind>` | `claude_local`, `codex_local` | the coding agent that is signed in | The coding agent for the agent |
| `--no-browser` | flag | browser on | Do not open the browser. |

## Run commands

### start

```
flywheel start [options]
```

Starts the instance. When a background service is installed, `start` starts the service. Otherwise it runs the instance in this terminal until you stop it. `start` fails when the instance already runs.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--dev` | flag | `false` | Run the API and web app from the workspace with hot reload. |
| `--foreground` | flag | `false` | Quiet mode for service managers. The background service uses it. |

### stop

```
flywheel stop
```

Stops the background service when one is installed and running. Also stops a copy that `start` runs in a terminal. No options.

### restart

```
flywheel restart
```

Stops the instance and starts it again. It uses the background service when one is installed. Otherwise it starts the instance in this terminal. No options.

### service

```
flywheel service <subcommand>
```

Controls the background service. On macOS it is the launchd agent `io.hindsightai.flywheel.<instance>` in `~/Library/LaunchAgents`. On Linux it is the systemd user unit `flywheel-<instance>.service` in `~/.config/systemd/user`. The CLI uses systemd only when `systemctl --user show-environment` succeeds. Other platforms have no service, and each `service` subcommand fails.

| Subcommand | Options | Description |
| --- | --- | --- |
| `service install` | `--enable-linger` (flag, default `false`): on Linux, keep the service running when you are not logged in | Install the service and start it |
| `service uninstall` | none | Stop the service and remove it. The data stays. |
| `service start` | none | Start the service now |
| `service stop` | none | Stop the service now |
| `service restart` | none | Restart the service now |
| `service status` | `--json` (flag, default `false`): print the raw status | Whether the service is installed and running, and whether the web app and API answer |
| `service logs` | `-f, --follow` (flag, default `false`): keep printing new lines. `-n, --lines <count>` (number, default `50`): lines to start with | Print `supervisor.log` |

### browser

```
flywheel browser <subcommand>
```

| Subcommand | Description |
| --- | --- |
| `browser install` | Find the browser agents use, or download Chrome for Testing and the libraries it needs. Exits 1 when agents still have no browser that runs. |
| `browser start` | Download this release's browser image and start it in Docker on `127.0.0.1:9222`. Writes `FLYWHEEL_BROWSER_RELAY_URL` and `FLYWHEEL_BROWSER_RELAY_TOKEN` in `.env`. |

Both subcommands need `config.json`. Run `flywheel service restart` afterwards so the server reads the change.

### media

```
flywheel media <subcommand>
```

| Subcommand | Options | Description |
| --- | --- | --- |
| `media install` | none | Install the media tools that are missing. Exits 1 when a part is still missing. |
| `media check` | `--root <directory>`, `--toolkit <directory>` | Print each missing part of the instance media environment. Exits 1 when a part is missing. |
| `media provision-locked <cache> <python> <node>` | `--root <directory>`, `--toolkit <directory>` | Install the verified package environment inside this instance |

## Maintenance commands

### doctor

```
flywheel doctor [names...] [options]
```

Checks this computer and this instance, and prints a fix for each problem. Exits 1 when a check fails. See [Troubleshoot, update and roll back](troubleshoot-update-rollback.md) for the list of checks.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `[names...]` | check IDs | all except `media-tools` | The checks to run |
| `--only <names>` | comma-separated check IDs | all except `media-tools` | The checks to run |
| `--json` | flag | `false` | Print the results as JSON. |

Check IDs: `node`, `config`, `secrets`, `access`, `postgres`, `hindsight`, `harnesses`, `browser`, `media`, `media-tools`, `service`, `ports`. `media-tools` runs only when you give its name.

### harness

```sh
flywheel harness status [--company <uuid>]
flywheel harness update <codex|claude>
flywheel harness refresh [codex|claude]
```

Use `status` to see each worker’s installed harness version and update instructions. Use `update` on a local installation to run its verified installer and refresh model choices. Use `refresh` to request an immediate check. Workers automatically check during a Flywheel upgrade and after a change to an installed harness.

### update

```
flywheel update [options]
```

Installs the newest version on the release channel. It waits for running work, backs up the data, and restarts on the new version. When the new version does not become healthy, it restores the backup and starts the old version.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--check` | flag | `false` | Only say whether there is a new version. |
| `--channel <channel>` | `latest`, `next` | `release.channel` in `config.json`, else the channel of the installed version | Follow this channel from now on. |
| `-y, --yes` | flag | `false` | Do not ask before the update. |
| `--media` | flag | `false` | Also install the standalone media toolkit on this host. |
| `--no-media` | flag | | Leave software installation to installed catalog packages. |
| `--no-wait` | flag | wait on | Stop without waiting for running work. |
| `--wait-minutes <minutes>` | positive integer | `30` | How long to wait for running work |
| `--skip-backup` | flag | `false` | Take no backup. Required with an external database. |

### rollback

```
flywheel rollback [options]
```

Goes back to the version before the last update, and restores the backup that update took. Work done since the update is lost unless you use `--keep-data`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `-y, --yes` | flag | `false` | Do not ask before the rollback. |
| `--no-wait` | flag | wait on | Stop without waiting for running work. |
| `--wait-minutes <minutes>` | positive integer | `30` | How long to wait for running work |
| `--keep-database` | flag | `false` | Go back although an external database keeps its current schema. |
| `--keep-data` | flag | `false` | Go back and keep the data written since the update, when the previous version can read it. |

### uninstall

```
flywheel uninstall [options]
```

Removes the background service, `~/.flywheel/bin` and `~/.flywheel/lib`. The instance directory stays unless you give `--purge`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--purge` | flag | `false` | Also delete the instance directory and the memory service's data. |
| `-y, --yes` | flag | `false` | Do not ask before deleting data. |

`uninstall --purge` leaves `~/.cache/uv` and `~/.cache/huggingface` in place.

## Repair commands

These commands work on the database of the instance. Each one prints JSON.

### catalog

```
flywheel catalog preview <release> [options]
flywheel catalog apply <release> --digest <digest> --request-key <key> [options]
```

Previews or installs a catalog package through the running API server.

| Option | Applies to | Type | Description |
| --- | --- | --- | --- |
| `--organization <id>` | both | ID | The organization |
| `--team <id>` | both | ID | Attach to an existing team. |
| `--choice <pairs...>` | both | `key=value` | Implementation choices |
| `--component <pairs...>` | both | `key=true` or `key=false` | Optional components |
| `--target <pairs...>` | both | `key=value` | Execution targets |
| `--digest <digest>` | `apply`, required | string | The digest from the reviewed preview |
| `--request-key <key>` | `apply`, required | string | A unique key for this installation. Reuse it on retry. |
| `--name <name>` | `apply` | string | The name of a new team. Do not combine with `--team`. |
| `--want <goal>` | `apply` | string | What the team should do |
| `--answer <pairs...>` | `apply` | `key=value` | Answers to the package setup questions |
| `--instructions <text>` | `apply` | string | More team instructions |

### work-model

```
flywheel work-model <mode> --organization <uuid> [--digest <digest>]
```

Inventories, rehearses, applies or verifies the conversion of work history. `<mode>` is `inventory`, `dry-run`, `apply` or `verify`. `--instance` is required. In `verify` mode it exits 1 when products still need conversion.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--organization <uuid>` | ID, required | | The organization |
| `--digest <digest>` | string | none | The reviewed inventory digest, for `apply` |

### work-memory

```
flywheel work-memory --organization <id> [options]
```

Inspects the accounts of finished work, or repairs a batch. `--instance` is required.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--organization <id>` | ID, required | | The organization |
| `--function <id>` | ID | none | The business function |
| `--work <id>` | ID | none | One work product |
| `--from <date>` | `YYYY-MM-DD` | none | Include closures from this UTC date. |
| `--until <date>` | `YYYY-MM-DD` | none | Exclude closures from this UTC date. |
| `--after <id>` | ID | none | Resume after this work product. |
| `--limit <count>` | 1 to 100 | `25` | Maximum records |
| `--apply` | flag | | Refresh the accounts of the batch. Needs `--function` or `--work`. |
| `--reviews` | flag | | Also queue missing lookbacks. Needs `--apply`. |

### work-outcomes

```
flywheel work-outcomes --organization <id> [options]
```

Audits historical delivery approvals, published work, counts and lookbacks.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `--organization <id>` | ID, required | | The organization |
| `--function <id>` | ID | none | The business function |
| `--work <id>` | ID | none | One work product |
| `--apply` | flag | | Record corrections and recompute counts and lookbacks. |
| `--verify` | flag | | Exit 1 when corrections are pending. Do not combine with `--apply`. |

### review-handoffs

```
flywheel review-handoffs <subcommand> [options]
```

Inspects and recovers one inbox decision. Without `--apply`, each subcommand only checks.

| Subcommand | Required options | Other options | Description |
| --- | --- | --- | --- |
| `withdraw-obsolete` | `--organization <id>`, `--obsolete-attempt <id>`, `--retained-attempt <id>`, `--owner-message <id>` | `--apply`: withdraw the obsolete request | Check an obsolete direction request and the separate active review before withdrawing the request |
| `retry-blocked` | `--organization <id>`, `--thread <id>`, `--attempt <id>`, `--owner-message <id>`, `--block <id>` | `--apply`: resume the checked assignment | Check or resume a review assignment that ran out of retries. `--block` is the `blockId` from the `review_handoff_exhausted` supervisor action. |

## Hidden commands and options

`flywheel --help` does not list these.

| Command or option | Description |
| --- | --- |
| `flywheel install-managed` | Install the running version as the managed copy in `~/.flywheel/lib` |
| `update --from-tarball <path>` | Install this package tarball and ask no registry. |
| `update --restart-command <command>`, `rollback --restart-command <command>` | On a machine with no service manager, start Flywheel with this shell command. The command must return once Flywheel runs in the background. |
