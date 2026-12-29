---
title: Install and onboard on your own computer
description: Follow this when you want Flywheel running on your own computer for the first time.
---

In this tutorial you install Flywheel with one command, answer the onboarding questions, and open the web app in your browser. Flywheel runs as a background service that starts at login.

## Before you start

You need:

- Node.js 22.19.0 or newer. Check with `node --version`.
- macOS, or Linux with a systemd user session. On other systems onboarding cannot install the background service, and Flywheel runs in your terminal. On Windows, read [Windows](#windows) first.
- A way to pay for a coding agent. Agents run on Claude Code or Codex. You can sign in with a Claude or ChatGPT subscription, or use an Anthropic or OpenAI API key.
- An API key from Anthropic, OpenAI or Gemini for the memory model. You can use an Ollama server instead, which needs no key.
- Several GB of free disk space. The memory service downloads several GB on its first start.

## Windows

Flywheel runs natively on Windows 11. Onboarding cannot install a background service there, so Flywheel runs in the terminal you start it from.

- Run onboarding from a terminal that is not running as administrator. The embedded Postgres refuses to start under an administrator account.
- The web app cannot sign you in to Claude Code on Windows. Run `claude auth login` in a terminal, then click **Check again** in the web app.

To run Flywheel in a container instead, install Docker Engine in a WSL 2 distro with the Ubuntu steps in [Docker's documentation](https://docs.docker.com/engine/install/ubuntu/), then follow [Run Flywheel with Docker](../self-hosting/docker.md). WSL shuts a distro down 15 seconds after its last terminal closes, and the container stops with it. To keep the distro running, create `.wslconfig` in `%UserProfile%` with these lines:

```ini
[general]
instanceIdleTimeout=-1
```

WSL reads the file when it restarts. Close every WSL terminal, wait about 8 seconds, then start the distro again. Microsoft documents the setting in [Advanced settings configuration in WSL](https://learn.microsoft.com/en-us/windows/wsl/wsl-config#general-wsl-settings). Turning on systemd in the distro does not keep it running.

## 1. Run onboarding

Run this in a terminal:

```sh
npx @hindsightai/flywheel onboard
```

You see the Flywheel banner and a line like this:

```
home /Users/you/.flywheel · instance default
```

Flywheel keeps everything for this install under `~/.flywheel/default`.

## 2. Choose where memory is kept

Onboarding asks: "Where should Flywheel keep memory?"

| Option | What it means |
| --- | --- |
| Embedded Hindsight | Flywheel runs the Hindsight memory service on this computer. This is the default. |
| Hindsight Cloud | Flywheel uses Hindsight Cloud. It asks for an API key from ui.hindsight.vectorize.io. |
| External self-hosted Hindsight | Flywheel uses a Hindsight you run on another server. It asks for the address and an optional API key. |

Choose Embedded Hindsight for this tutorial.

If a Hindsight already answers on `http://127.0.0.1:8888`, onboarding uses that one. It never replaces it.

## 3. Choose the memory model

Onboarding asks: "Which model should Embedded Hindsight use to learn from runs?" The options are Anthropic, OpenAI, Gemini and Ollama.

For Anthropic, OpenAI or Gemini, onboarding asks for the API key and then the model name. The default model name is the Hindsight default for that provider. On December 16, 2026, the Hindsight defaults are:

| Provider | Default model |
| --- | --- |
| Anthropic | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| Gemini | `gemini-3.8-flash` |

For the current defaults, see [Models](https://hindsight.ai/oss/developer/models#llm) in the Hindsight docs.

For Ollama, onboarding asks for the address of Ollama. The default is `http://127.0.0.1:11434`. Then you pick a model from the list that Ollama returns.

Onboarding asks the provider for its model list. If the provider refuses the key or does not list the model, onboarding prints the reason and asks again.

The memory service is the only program that reads this key. Onboarding saves it as `HINDSIGHT_API_LLM_API_KEY` in `~/.flywheel/default/.env`.

After this step you see lines like these:

```
database: embedded Postgres on :54330
memory: Embedded Hindsight, on this computer at :8888
Embedded Hindsight reads each run with gpt-6-luna from OpenAI.
Generated the secrets key at /Users/you/.flywheel/default/secrets.key
```

## 4. Keep the access token link

Onboarding makes an access token and prints "Made an access token. Open Flywheel with this link:" and the link. Open that link once in each browser. The browser then keeps a cookie, and the address no longer needs the token.

Flywheel asks for the token on an install that only you use too. Agents run commands and open web pages on this computer. Without a token, a web page with instructions for an agent can make it call Flywheel as you.

To show the link again, run `flywheel access-token`. `flywheel start` also prints it.

## 5. Set up a coding agent

Onboarding asks: "Which harnesses should agents use? You can add more later." Select one or more:

- Claude Code, with a Claude subscription
- Claude Code, with an Anthropic API key
- Codex, with a ChatGPT subscription
- Codex, with an OpenAI API key

If the coding agent is not installed, onboarding offers to run `npm install -g @anthropic-ai/claude-code` or `npm install -g @openai/codex`.

For a subscription, onboarding runs the vendor's sign-in in your terminal. That is `claude auth login --claudeai` for Claude Code and `codex login --device-auth` for Codex. For an API key, onboarding saves `FLYWHEEL_CLAUDE_API_KEY` for Claude Code or `CODEX_API_KEY` for Codex in `~/.flywheel/default/.env`. These names keep the harness key apart from a key that Embedded Hindsight uses.

You see "Claude Code is signed in." or "Codex is signed in." when the sign-in worked. If a step fails, onboarding says so and continues. You can sign in from the web app later.

## 6. Let onboarding set up a browser

Agents need a browser. Onboarding looks for Chrome or Chromium on this computer. If it finds none, it downloads Chrome for Testing into `~/.flywheel/default/browsers`.

You see "Agents use the browser at" and the path of the browser it found. If onboarding downloaded Chrome for Testing, you see "Downloaded Chrome for Testing to" and the path.

On Linux, onboarding may ask for your password through `sudo` to install the libraries Chrome needs.

## 7. Answer the image question

If no image backend is ready, onboarding asks: "Will your agents make images? For example pictures for blog posts, social posts or YouTube videos."

| Option | What happens |
| --- | --- |
| Yes, with a Gemini API key | Onboarding asks for the key and saves it as `GEMINI_API_KEY` in `~/.flywheel/default/.env`. |
| Yes, with Codex and a ChatGPT subscription | Onboarding runs the Codex sign-in. |
| No, not now | Agents make no images. Run onboarding again later to change this. |

Onboarding skips this question when `GEMINI_API_KEY` is already set or Codex is already signed in.

## 8. Start Flywheel in the background

Onboarding asks: "Start Flywheel at login and keep it running in the background?" Choose Yes. Yes is the default.

Onboarding then:

1. Copies the CLI to `~/.flywheel/lib/<version>` and writes a launcher at `~/.flywheel/bin/flywheel`.
2. Installs the background service. On macOS this is the launchd agent `io.hindsightai.flywheel.default`. On Linux it is the systemd user unit `flywheel-default.service`.
3. Starts the service. The service starts embedded Postgres, the memory service, the API server and the web app.
4. Waits up to 20 minutes for the web app to answer.

You see:

```
Running in the background from now on, and after every login (io.hindsightai.flywheel.default).
```

The first start takes several minutes while the memory service downloads. Later starts take seconds.

## 9. Open the web app

When the web app answers, onboarding opens it in your browser and prints:

```
Open http://localhost:3200/?token=<token> to name your organization.
```

The address has `?token=` and the access token at the end.

The web app is at `http://localhost:3200`. If port 3200 was busy, onboarding picked the next free port and printed that address instead.

## What onboarding wrote

| Path | Contents |
| --- | --- |
| `~/.flywheel/default/config.json` | Ports, database, memory service and release channel |
| `~/.flywheel/default/.env` | API keys and the access token, one `KEY=value` per line, mode 0600 |
| `~/.flywheel/default/secrets.key` | The key that encrypts the organization's stored secrets, mode 0600 |
| `~/.flywheel/default/postgres` | The embedded Postgres data |
| `~/.flywheel/default/logs` | `supervisor.log`, `server.log`, `web.log`, `memory.log`, `postgres.log` |
| `~/.pg0/instances/flywheel-default` | The memory service's own database, when the memory service runs through `uvx` |

Running onboarding again keeps `config.json` as it is. To start over, remove the file and run onboarding again.

## Next

Name your organization in the web app, then create your first team. Continue with [Your first team from the catalog](first-team.md).
