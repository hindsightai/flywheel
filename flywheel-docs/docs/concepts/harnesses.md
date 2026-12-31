---
title: Agent harnesses
description: Read this when you choose what an agent runs on, or when a run fails at sign-in or costs more than you expected.
---

A harness is the program that runs an agent's turn. Each agent has one harness and one configuration for it. Flywheel has four harnesses: Claude Code, Codex, Command and Webhook. The adapters are in [`apps/server/src/adapters/`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/adapters).

[How Flywheel works](./how-flywheel-works.md) covers how the server starts a harness, the environment variables of a run, and the flags Flywheel passes to each CLI. This page covers how the harnesses differ.

## The four harnesses

| | Claude Code | Codex | Command | Webhook |
| --- | --- | --- | --- | --- |
| Kind | `claude_local` | `codex_local` | `process` | `http` |
| What it runs | The `claude` CLI on this machine | `codex exec` on this machine | A program you choose | A `POST` or `PUT` to a URL you run |
| Sign-in | Claude subscription or Anthropic API key | ChatGPT subscription or OpenAI API key | None | Headers you set |
| Flywheel MCP tools | Yes | Yes | No | No |
| Skills | Files on disk | Files on disk | Full text in the prompt | Full text in the prompt |
| Resumes a session | Yes | Yes | No | No |
| Sandbox | Flywheel sets none | `workspace-write` by default | Flywheel sets none | Runs on your server |

[Give agents skills and documents](../how-to/skills-and-documents.md) explains how each harness receives skills.

Claude Code and Codex keep a session for each agent and task. The next run on the task resumes it when the working directory is the same. A resumed session gets only what changed, plus the charter when it changed. When the CLI no longer has the session, the adapter starts one fresh session.

## Claude Code

Flywheel runs `~/.claude/local/claude` when that file exists, else `claude` from `PATH`. It checks the sign-in with `claude auth status --json`, which sends no turn to the model. Onboarding signs in to a subscription with `claude auth login --claudeai`.

Claude Code gets an API key in this order:

1. An organization secret `CLAUDE_CODE_OAUTH_TOKEN` removes any API key, so the subscription pays.
2. `FLYWHEEL_CLAUDE_API_KEY` in the server's environment is passed as `ANTHROPIC_API_KEY`. Onboarding saves it when you choose an Anthropic API key. Turn off **Use ANTHROPIC_API_KEY from the server's environment** on an agent to stop it for that agent.
3. Otherwise a run removes `ANTHROPIC_API_KEY` from the server's own environment, so the subscription sign-in pays. To bill that key instead, turn on **Use ANTHROPIC_API_KEY from the server's environment**.

An organization secret called `ANTHROPIC_API_KEY` reaches every run. See [Store and use secrets](../how-to/secrets.md).

| Field on the **Harness** tab | Default | Effect |
| --- | --- | --- |
| Model | **CLI default** | `fable`, `opus`, `sonnet`, `haiku`, or any model ID. A new hire gets `opus` unless a person or the catalog role picks another. |
| Permissions | Accept edits (default) | Also **Bypass all permission checks** or **Plan only**. No prompt is shown. A tool that would ask is denied. |
| Can change code | Off | On adds `Bash`, `Read`, `Edit`, `Write`, `Glob` and `Grep`. Off denies `Bash`. |
| Effort | Empty | `low`, `medium`, `high`, `xhigh` or `max`. |
| Max turns per run | `0` | `0` uses the CLI's default. |
| Max spend per run (USD) | `0` | Passed as `--max-budget-usd` when above 0. |

With **Can change code** on, the agent's shell can reach anything the server's user can reach.

## Codex

Flywheel runs `codex` from `PATH`. It checks the sign-in with `codex login status`, which sends no turn to the model. Onboarding signs in to a subscription with `codex login --device-auth`. That flow prints a code and an address, so it works on a server with no browser.

For an API key, Flywheel passes `CODEX_API_KEY` to Codex. It takes the value from the organization secret `OPENAI_API_KEY`, else the organization secret `CODEX_API_KEY`, else `CODEX_API_KEY` in the server's environment. It never uses the server's own `OPENAI_API_KEY`, because that key can belong to Embedded Hindsight. Without a key, Codex uses its saved login.

Each run passes `--ignore-user-config`. Codex keeps your sign-in and ignores the model, MCP servers and hooks in `~/.codex/config.toml`.

Flywheel asks the installed Codex CLI for the models it advertises for the selected sign-in. A saved list shows when it was checked. On a fresh install, built-in suggestions are available while the check runs. A new hire gets `gpt-6-astra`. A catalog role that asks for a Claude model, such as `opus`, also gets `gpt-6-astra` on Codex.

| Field on the **Harness** tab | Default | Effect |
| --- | --- | --- |
| Model | **CLI default** | A listed model or any model ID. |
| Sandbox | `workspace-write` | Also `read-only` or `danger-full-access`. |
| Let this agent's shell reach the network | On | Applies to `workspace-write` only. |
| Bypass approvals and the sandbox | Off | Runs with no sandbox. Use it only inside an environment that is sandboxed another way. |
| Reasoning effort | Empty | `low`, `medium` or `high`. `gpt-6-astra` runs at `medium` when this is empty. |

Approvals are always off. Under `workspace-write`, Codex writes to the task's directory and to the organization's shared directory.

## Checking for harness updates

Each worker checks installed harness releases and model choices when it starts a new Flywheel version or detects a harness version change. This includes upgrades made directly with the harness’s installer. Checks run in the background and use metadata only. Active configurations are also checked about once a day.

For a supported local installation, run `flywheel harness update codex` or `flywheel harness update claude`. The CLI verifies the installer, applies the update, and requests a model refresh. Image deployments use their deployment-specific instructions.

Run `flywheel harness status` for installed versions and installer-specific update instructions. Add `--company <uuid>` for that organization’s model discovery status. To request an immediate check, run `flywheel harness refresh`, optionally followed by `codex` or `claude`.

For a recognized host install, **View update instructions** shows how to upgrade that CLI. For a Flywheel image with release metadata, it identifies the image to deploy. During a rolling deployment, each worker reports its installed version. Older images and custom installations can show an unknown update status.

The model picker labels built-in suggestions and dated results from earlier checks. If a saved model disappears from the list, the agent keeps its selection until you choose a replacement. After switching accounts, Flywheel checks the model choices again.

## Command

Command runs a program with the prompt on standard input. The last 2,000 characters of its standard output become the run's summary. An exit code other than 0 fails the run.

The program gets the run's `FLYWHEEL_*` variables and no MCP server. It calls the agent API at `FLYWHEEL_API_URL` with `FLYWHEEL_API_KEY` to change tasks or write comments.

The fields are **Command** (required, a binary on `PATH` or an absolute path), **Arguments**, **Working directory** and **Time limit (seconds)**. The time limit defaults to `0`, which means no limit.

## Webhook

Webhook sends one HTTP request per run. The JSON body holds `runId`, `companyId`, `agentId`, `taskId`, `prompt`, `systemPrompt` and `api`. The `api` object holds the agent API URL, the per-run key and the header name `x-flywheel-run-id`. Your service calls the agent API with that key.

The reply can be empty. A JSON reply may hold `summary`, `usage` (`inputTokens`, `outputTokens`, `cachedInputTokens`), `costCents` as a whole number, and `result`. Any other shape fails the run.

| Reply status | Result |
| --- | --- |
| 2xx | The run completes. |
| 429 | The run retries after `Retry-After` seconds, or after 60 seconds. |
| 5xx | The run fails as an upstream error. |
| Other | The run fails. |

The fields are **URL** (required), **Method** (`POST` or `PUT`, default `POST`), **Headers (JSON)** and **Time limit (seconds)**, default `600`. **Test setup** sends a `HEAD` request to the URL.

## How cost is counted

Flywheel books one cost event per run. The rules are in [`packages/shared/src/pricing/price.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/shared/src/pricing/price.ts).

| Harness and sign-in | Cost status | Cost |
| --- | --- | --- |
| Claude Code, subscription | `included` | 0 |
| Claude Code, API key | `reported` | The cost the CLI reports |
| Codex, ChatGPT subscription | `included` | 0 |
| Codex, API key | `unpriced` | 0. Flywheel has no OpenAI rates. |
| Command | No cost event | |
| Webhook, reply with `costCents` | `reported` | That value |
| Webhook, reply with `usage` only | `unpriced` | 0 |

Codex asks `codex login status` before each run. When that check takes more than 2 seconds, the run is booked as `unpriced`. A Codex run on an API key costs money but adds 0 to a budget. See [Read an agent run and its cost](../how-to/read-a-run.md).

## Choosing a harness

Onboarding asks which harnesses agents should use. When you build a team, **Runs on** shows the harness and model. Every agent the lead hires runs on the lead's harness. To change one agent, see [Add, change or remove an agent](../how-to/agents.md).

When nobody picks a harness, Flywheel picks Claude Code if it is signed in, then Codex. When neither is signed in, a new agent gets Command with no command. Flywheel refuses its wakes until you set one.

The **Harness** picker marks each harness **ready**, **sign-in needed** or **not installed**. A sign-in check that takes more than 15 seconds also shows **not installed**, with "Installed, but the sign-in check did not answer within 15 s." For Claude Code and Codex, **Test setup** sends one real turn to the model, so it uses your quota.

- Pick Claude Code or Codex for agents that use Flywheel's tools, skills and memory.
- Pick Claude Code when an agent must change code. Only Claude Code has **Can change code**.
- Pick Codex when you want a sandbox around the agent's shell.
- Pick Command or Webhook to run an agent you built yourself. Your program does the work through the agent API.
