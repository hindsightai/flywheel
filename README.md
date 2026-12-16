![Hindsight](apps/web/public/hindsight-wordmark.svg)

# Hindsight OS

**A memory-first agentic operating system.**

Build teams of long-running AI agents that own measurable outcomes, learn from their results, and improve how they work over time.

**Set the outcome you want and let your agents figure out how to deliver it.**

![MIT License](https://img.shields.io/badge/license-MIT-blue) ![Node 22.19 or newer](https://img.shields.io/badge/node-%3E%3D22.19-green) ![Memory by Hindsight](https://img.shields.io/badge/memory-Hindsight-0074d9)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Catalog](#the-catalog) · [Architecture](#under-the-hood) · [FAQ](#faq) · [Hindsight](https://github.com/vectorize-io/hindsight)



| Runs on | ![Claude Code](apps/web/public/brands/anthropicadministrator.svg) Claude Code | ![Codex](apps/web/public/brands/openai.svg) Codex |
| --- | --- | --- |

Use the sign-in you already have, subject to your provider's usage limits. An API key is optional. Custom processes and HTTP endpoints can also be agents.

## Quick start

Requires Node 22.19 or newer. No separate Docker or database installation is required for the local setup.

Run the published package with npm:

```bash
npx @vectorize-io/hindsight-os onboard
```

On supported platforms, new local installs use [pg0](https://github.com/hindsightai/pg0) for the Hindsight OS database. The first start downloads the pg0 binary. Onboarding starts Postgres and Hindsight, creates encryption keys, installs a background service that starts at login, and opens the web app at [localhost:3200](http://localhost:3200). The first Hindsight startup downloads a few gigabytes. An existing Hindsight instance at `http://localhost:8888` can be reused.

Hindsight OS detects `claude` or `codex` on your `PATH`. You can also choose Hindsight Cloud or your own Hindsight server during onboarding.

Prefer a disposable instance? After installing, run `hindsight-os test-drive` to create a separate instance without setup questions. To remove the installed program and service, run `hindsight-os uninstall` (add `--purge` to remove your data too).

[Docker setup](docker/app/README.md) · [Kubernetes development deployment](deploy/kubernetes/control-plane/README.md)

## Outcomes over activities

Most agent harnesses are built for activities. You tell an agent what to do, and it does it. Whether the work actually moves you toward your goal is up to you.

Imagine you want to grow your company's LinkedIn reach. Publishing more posts might help. Or it might not. You try new topics, compare results, change your approach, and repeat. The hard part is sticking with that process across dozens of goals.

With Hindsight OS, you give a team a measurable goal instead of managing every task yourself. The team creates a plan, does the work, records results, and tests new approaches. Its lead uses those results to revise the plan. Hindsight carries your feedback forward as rules for future runs.

You approve what matters. The team handles the iteration.

## How it works

Each business function gets a team of agents and one evolving plan.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/feedback-loop.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/images/feedback-loop-light.svg">
  <img src=".github/images/feedback-loop-light.svg" width="510" alt="The team sets a goal, plans and executes, measures results, runs experiments, remembers what it learns, and adapts the plan.">
</picture>

1. **Set a goal.** Choose a business function, define its target and connect its tools.
2. **Approve the plan.** The lead proposes measures, initial experiments and the team it needs. You approve the plan before the team is assembled.
3. **Let the team work.** Agents collaborate on tasks and recurring routines.
4. **Measure results.** Agents record metrics tied to the work that produced them. The server calculates performance statistics.
5. **Experiment.** The lead tests one change at a time, compares results and reviews the experiment on a set date.
6. **Learn and adapt.** The lead updates the plan and records why. Your corrections become persistent rules for later runs.

The cycle continues as work is scheduled and results become available, subject to your approvals and budgets. Not every experiment succeeds, and reaching a target is not guaranteed.

## Features

| Capability | What it does |
| --- | --- |
| **Measurable goals** | Give each function a north star, dated targets and performance measures. |
| **Adaptive planning** | The lead owns a versioned plan and revises it as results come in. |
| **Autonomous experimentation** | Compare two values of one choice and review the results on a defined date. |
| **Persistent memory** | Hindsight turns your feedback into rules that subsequent runs read. |
| **Performance tracking** | Tie readings to work products. The server computes medians, sample sizes and changes. |
| **Ready-made teams** | Install roles, skills, routines, measures and tools from the catalog. |
| **Human oversight** | Approval rules hold sensitive work while other work continues. |
| **Cost controls** | Track tokens and costs per run and stop work at budget limits. |
| **Secrets management** | Keep connected tool credentials in the organization's vault. |

## The catalog

Start with a complete business function instead of assembling agents from scratch. Each package includes roles, a plan template, routines, skills, measures and tools.

| Function | Example outcome |
| --- | --- |
| Grow organic web traffic | Increase organic traffic |
| Get cited by AI assistants | Increase visibility in AI answers |
| Run your social accounts | Grow reach and engagement |
| Book sales meetings | Increase qualified meetings |

More available functions:

| Content and growth | Operations | Other functions |
| --- | --- | --- |
| Run a YouTube channel | Answer support tickets | Automate competitive intelligence |
| Share what you publish on social | Keep documentation current | Screen investment opportunities |
| Publish a newsletter | Hire better employees | Turn visitors into customers |
| Automate content marketing | Onboard new employees | Build your own |
| | Pay vendor bills | |
| | Turn orders into cash | |

Review the components, execution environments, downloads, account permissions and paid resources in the install preview. Change your choices later in team settings.

Each package is a starting point. The team can change its plan, charters and skills as it learns.

**Build your own team:** define a new function or author a reusable package. See the [package structure and authoring guide](packages/skills-catalog/entries/README.md).

## Memory that changes how agents work

If you send a post back as "too salesy," that feedback should matter beyond the current conversation.

Hindsight turns your note into a rule, identifies conflicting skill instructions, and makes the rule available to subsequent runs. The team's goals, plans, work products, experiments and results are retained in Postgres.

This gives agents persistent context for future decisions rather than forcing you to repeat the same instructions every session.

## Under the hood

Hindsight OS is a control plane for long-running agent teams. The server maintains state, calculates metrics and schedules work. Agents execute through the tools the server provides.

```mermaid
flowchart TB
    UI[Web app] --> OS[Hindsight OS server]
    OS --> P[(Postgres: goals, plans, tasks, metrics, rules)]
    OS --> M[Hindsight memory]
    OS --> C[Claude Code]
    OS --> X[Codex]
    OS --> E[Custom process or HTTP endpoint]
```

- **Deterministic metrics:** the server calculates medians, sample sizes and changes rather than relying on model arithmetic.
- **Event-driven execution:** assignments, comments, answers and scheduled routines wake agents. Events arriving during a run are grouped for the next run.
- **Resumable sessions:** agents return to their tasks with prior conversation context and receive what changed.
- **Supervision:** a supervisor alerts the lead when work stalls.
- **Execution environments:** run locally, over SSH, or in [Kubernetes](docs/environments/kubernetes.md) or [Modal](docs/environments/modal.md) sandboxes.
- **Local-first:** the default servers bind to loopback. Connected tools, model providers and optional remote memory services may receive data needed for their operation.

## Setup and configuration

### Let your assistant configure a team

Open the catalog and select **Copy setup prompt**. Paste it into Claude Code or Codex. The assistant reads `http://localhost:4800/setup.md`, installs your selected function and guides you through setup. You connect accounts yourself.

### CLI commands

| Command | What it does |
| --- | --- |
| `onboard` | Set up this computer and open the web app. Safe to run again. |
| `configure` | Change the memory service of this instance. |
| `start` / `stop` | Run an instance in this terminal, or stop it. |
| `service install \| uninstall \| start \| stop \| restart \| status \| logs` | The background service. |
| `doctor` | Check this computer and this instance. Gives one fix for each fault. |
| `update` | Install the newest version and restart the service. |
| `rollback` | Go back to the version before the last update, with the data backup that update took. |
| `access-token` | Make the web app ask for a token, and show the link to share. |
| `test-drive` | A throwaway instance in its own directory, with no questions. |
| `uninstall [--purge]` | Remove the service and the program. `--purge` also removes your data. |

Each command takes `--instance <id>`, so two separate installs can run on one computer.

### Use your own Postgres or your own Hindsight

Set these in `~/.hindsight-os/<instance>/.env`. With either one set, Hindsight OS doesn't start its own.

```bash
HOS_DATABASE_URL=postgresql://user:password@localhost:5432/hindsight_os
HOS_HINDSIGHT_URL=http://localhost:8888
```

## FAQ

**How is Hindsight OS different from Claude Code or Codex?**

Hindsight OS uses them. Each agent runs on the coding agent CLI you already have. Hindsight OS gives the agents a
plan, a team, the numbers and your rules.

**What does it cost to run?**

The software is free under the MIT license. Agents use your Claude or Codex sign-in, or an API key, subject to provider terms and usage limits. Each run records
its tokens and its cost. The Costs page shows the total by agent and by model. Some catalog entries offer
paid tools, such as a voice or an image model. Each one is an option, and a free local tool is the default.

**Do agents run all the time?**

No. An agent wakes for an assignment, a comment, an answer or a routine. A supervisor wakes the lead when work stalls.

**Does it remember across runs?**

Yes. The goals, the tests, the results and the documents of the team are in Postgres. An agent reads them with its tools. Your notes become rules, and each run reads its rules.

**Can I run more than one function?**

Yes. One organization can run many functions, each with its own team and plan. One computer can also run separate
instances with `--instance <id>`.

## Develop

```bash
pnpm install
pnpm dev
```

`pnpm dev` runs the same supervisor as the installed product, with hot reload, under the instance `dev`. The web app
is on `:3200` and the API on `:4800`, or the next free ports. `~/.hindsight-os/dev/config.json` records the ports.

```bash
pnpm typecheck   # read the exit code. It prints nothing when it fails.
pnpm test
pnpm lint:words
pnpm check       # every check, then the build
```

`docs/superpowers/README.md` lists the live plan and specs. Read it before you change behavior.

### Repository layout

```
apps/
  server/            Hono API, the scheduler, the agent runtime                        :4800
  web/               Next.js web app                                                    :3200
packages/
  agent-mcp/         The tools agents call: record_reading, read_progress, write_plan, …
  cli/               hindsight-os onboard, configure, start, doctor, service, …
  db/                Drizzle schema and migrations
  hindsight-client/  A typed wrapper over the Hindsight client
  shared/            Zod schemas, package compiler and browser catalog projections
  skills-catalog/    Versioned catalog packages, shared methods and the package reader
  ui/                Shared React components
```

The OpenAPI document is at `http://localhost:4800/openapi.json`.

## Contributing

Contributions to the runtime, web app, documentation and catalog packages are welcome. Read the [live plan and specs](docs/superpowers/README.md) before changing behavior, and the [package authoring guide](packages/skills-catalog/entries/README.md) when building a team package.

## Status

Hindsight OS is in active development. These parts aren't built yet:

- **Imports from connectors.** Today an agent reads the numbers, often in a browser. Nothing imports rows from a
source on a schedule.
- **Tests against the same days.** A test (`start_experiment`) compares two values of one choice and settles on its
review date. Nothing yet compares it with the rest of the channel over the same days.
- **A hosted version.** Hindsight OS runs on your own computer.

## License

MIT. See [LICENSE](LICENSE).
