---
title: Data and privacy
description: Read this before you connect accounts or choose model providers, to know what Flywheel stores on your machine and what it sends out.
---

Flywheel runs on your own computer. It keeps its data in a Postgres database and in an instance directory. Data leaves the machine only when Flywheel calls a service you set up: the agent's model provider, the memory service and its model, a connected account, or the decision model. The CLI also checks npm once a day for a new release.

## Summary

| Data | Where Flywheel stores it | What leaves the machine |
| --- | --- | --- |
| Organizations, teams, agents, tasks, comments, documents, runs, costs, rules, approvals | Postgres | The parts an agent's prompt needs go to the harness's model provider during a run. |
| Secrets: connector credentials, API keys, OAuth tokens | Postgres, encrypted with AES-256-GCM | Each credential goes only to the service it belongs to, when a tool call needs it. |
| The secrets key | `secrets.key` in the instance directory, or an environment variable | Nothing. |
| Team memory | The Hindsight memory service | Nothing with Embedded Hindsight, except the calls to its memory model. All of it with Hindsight Cloud. |
| Tool call arguments | Not stored. Flywheel stores the argument names and the size. | The arguments go to the connected service. |
| File attachments | `assets/` in the instance directory | Nothing, unless an agent sends a file to a service. |
| Usage telemetry | None | Flywheel has no telemetry or analytics client. |

## Files on disk

The CLI keeps each instance in `~/.flywheel/<instance>`. The default instance is `default`. Set `FLYWHEEL_HOME` to move the parent directory. Set `FLYWHEEL_INSTANCE` or pass `--instance` to pick another instance.

| Path | Contents |
| --- | --- |
| `config.json` | Ports, database mode, memory mode and the memory model. Written with mode `0600`. |
| `.env` | Values that override `config.json`. It can hold `FLYWHEEL_HINDSIGHT_API_KEY` and `HINDSIGHT_API_LLM_API_KEY` in plain text. Written with mode `0600`. |
| `secrets.key` | The key that encrypts secrets in Postgres. Written with mode `0600`. |
| `postgres/` | The embedded Postgres data directory. |
| `assets/` | Files that people and agents attach. `FLYWHEEL_SHARED_ASSET_DIR` moves new files to another directory. |
| `logs/` | Logs of the processes that the CLI starts. |
| `run/` | The supervisor's process ID and state. |

The CLI creates the instance directory with mode `0700`.

## Postgres

Flywheel keeps all its records in one Postgres database, in the schema `flywheel`. By default the CLI runs an embedded Postgres on `127.0.0.1:54330`, with its data in `postgres/`. You can point Flywheel at your own Postgres instead with `FLYWHEEL_DATABASE_URL` or the external database mode.

The database holds:

- The organization, its teams, business functions, agents and their charters.
- Tasks, comments, documents and their revisions, work products, measures and facts.
- Runs, run events and run logs. Each run keeps up to 8 MiB of output. `FLYWHEEL_RUN_LOG_MAX_BYTES` changes the cap.
- Cost events and budgets.
- Rules, approvals, Inbox requests and their messages.
- Connections, their tool lists, the tool permissions and the records of tool calls.
- Secrets, encrypted.
- The audit tables described below.

Agent API keys are stored as a SHA-256 hash. Flywheel shows the key once, when it issues the key.

The API server listens on `127.0.0.1:4800` by default. Nothing on the network reaches it unless you change `FLYWHEEL_SERVER_HOST`. If you set `FLYWHEEL_ACCESS_TOKEN`, a browser gets in only with that token.

## How secrets are encrypted

Flywheel encrypts each secret with AES-256-GCM before it writes the secret to Postgres. Each value gets a random 96-bit IV. The stored value holds a version tag, the IV, the authentication tag and the ciphertext.

The associated data binds each value to its organization and its key name. A value copied to another row does not decrypt.

The key is 32 bytes, written as 64 hex characters. The server reads it in this order:

1. `FLYWHEEL_SECRETS_KEY`, the key itself. Use it in a container that has no writable instance directory.
2. `FLYWHEEL_SECRETS_KEY_FILE`, a path to the key file. The CLI sets it to `secrets.key` in the instance directory.

`flywheel onboard` creates the key file once, from 32 random bytes. If neither value is set, the server cannot store a secret and answers 503. The `doctor` command fails its check if another account on the computer can read the key file.

Flywheel also uses this key to seal the arguments of a tool call that waits for your approval. The sealed arguments stay in Postgres until you decide.

Keep a copy of the key with your database backup. Without the key, Flywheel cannot decrypt the stored secrets.

The web app never shows a stored secret again. Only the first 8 characters of a secret's SHA-256 fingerprint leave the server.

## What the harness sends to its model provider

An agent runs on a harness. The harness decides where the agent's prompt goes.

| Harness | What it does | Where the prompt goes |
| --- | --- | --- |
| Claude Code | Runs the `claude` CLI on this machine with your existing login. | The provider of your Claude Code login. |
| Codex | Runs the `codex` CLI on this machine with your existing login. | The provider of your Codex login. |
| Command | Runs a command you choose. The task goes to its standard input. | Wherever that command sends it. |
| Webhook | Sends the task to a URL you run. | That URL. |

For each run, Flywheel builds a prompt and gives it to the harness. The agent's charter is the system prompt. The prompt can hold:

- The team's rules and the reason for the run.
- The task, its comments and its related tasks.
- The work product, its stage and the plan.
- The team's skills and the tools the agent can use.
- The documents attached to the task.

The CLI then sends the conversation to its provider. That includes the results of each tool the agent calls during the run. Flywheel turns off Claude Code's auto memory for runs.

## What goes to Hindsight

Hindsight is the memory service. Flywheel gives each team its own memory bank.

Flywheel writes two kinds of documents to a team's bank:

- A summary of a finished work product: the problem, the details, the observed outcome, and the related readings.
- A feedback decision of yours that applies to future work.

Agents read from the bank through Flywheel's API during a run. What they read becomes part of the prompt.

Where the bank lives depends on the memory mode you chose at `flywheel onboard` or `flywheel configure`.

| Mode | Where the memory is | What leaves the machine |
| --- | --- | --- |
| Embedded Hindsight | A Hindsight process that the CLI starts on `127.0.0.1:8888` by default. It has its own Postgres, on port 54331 by default. | The memory service sends text to its memory model to process it. The provider is Anthropic, OpenAI, Gemini or Ollama. With Ollama, the model runs at the address you give, `http://127.0.0.1:11434` by default. |
| Hindsight Cloud | `https://api.hindsight.vectorize.io`, reached with `FLYWHEEL_HINDSIGHT_API_KEY`. | Every document Flywheel writes, and every search an agent makes. |

The memory model's key is `HINDSIGHT_API_LLM_API_KEY` in `.env`. Only the memory service reads it. A harness login never becomes the memory model.

## The decision model

Flywheel can sort a note you write with a small hosted model, `hs-decide-1-flash`, at `https://inference.hindsight.vectorize.io`. Flywheel calls it only in these cases:

- You set `FLYWHEEL_DECIDE_API_KEY`.
- Memory runs on Hindsight Cloud. Flywheel then uses the Hindsight Cloud key.
- You set `FLYWHEEL_DECIDE_URL` to a model you run.

With no key and the hosted address, Flywheel does not call it. The harness answers instead.

A call sends the team name, the kind of work, the task title, the Inbox subject, and the text of your note.

## What connectors send

When an agent calls a tool, Flywheel sends the call to the connected service. For a built-in connection, the call goes to the vendor's MCP server. For a Composio or Arcade connection, the call goes to the aggregator, and the aggregator calls the service.

Flywheel reads the credential from the vault and adds it to the call. The agent never receives the credential.

For each call, Flywheel stores the names of the arguments and their size in bytes. It does not store the arguments. For a Composio call, it also stores up to 20 action names that the call runs, so the Tools page can list them.

Connecting an account sends data too. A sign-in sends you to the vendor's page. A Composio or Arcade check opens a session with the aggregator and counts its tools.

## The release check

Once a day, the CLI runs `npm view @hindsightai/flywheel@<channel> version` against the npm registry. The channel is `latest` unless you chose `next`. The check never downloads a release.

## Telemetry

The Flywheel code contains no telemetry, analytics or crash-reporting client.

## The audit log

Flywheel keeps three audit tables in Postgres.

| Table | What it records | Where you see it |
| --- | --- | --- |
| `tool_access_audit_events` | Each tool call: allowed, refused, held for approval or rate limited. Each permission change, with the old and the new value. | **What happened** on **Settings** > **Tools**, and the **Activity** tab of an account. |
| `agent_action_audit` | Each action an agent takes through Flywheel's API, allowed or refused, such as creating a task. | **Agent actions** on the **Audit** page. **Download CSV** exports it. |
| `secret_access_events` | Each time something asks for a secret: the key, who asked, which connection or run, and the outcome. It never holds the value. | The web app does not show it. |

Refused actions stay in the log. They show what an agent tried to do and could not.
