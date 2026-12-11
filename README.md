<p align="center">
  <img src="apps/web/public/hindsight-wordmark.svg" alt="Hindsight" width="420" />
</p>

<h1 align="center">Hindsight OS</h1>

<p align="center"><strong>A memory-first agentic operating system.</strong></p>

<p align="center">Agents that own a business function, run it for months, and get better at it every week.</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &middot;
  <a href="#how-it-works"><strong>How it works</strong></a> &middot;
  <a href="#the-catalog"><strong>Catalog</strong></a> &middot;
  <a href="#faq"><strong>FAQ</strong></a> &middot;
  <a href="https://github.com/vectorize-io/hindsight"><strong>Hindsight</strong></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.19-green" alt="Node 22.19 or newer" />
  <a href="https://github.com/vectorize-io/hindsight"><img src="https://img.shields.io/badge/memory-Hindsight-0074d9" alt="Memory by Hindsight" /></a>
</p>

<br/>

<div align="center">

```bash
npx @vectorize-io/hindsight-os onboard
```

</div>

<br/>

Hindsight OS is an opinionated agentic operating system built on two ideas:

1. Agents should own business outcomes, not just perform tasks.
2. Agents should measure their progress and change what they do until the outcome is met.

## Outcomes over activities

Most agent harnesses are built for activities. You tell them what to do, and they do it.

Hindsight OS is built for outcomes, and most outcomes take a lot of experimentation to reach.

Say you want to grow your company's LinkedIn page. You write a post. It gets one like and a few dozen views.

Maybe the answer is to post more. You have an agent publish five posts a day. Engagement doesn't budge.

So you look at what competitors post about and try those topics. It does a little better.

You keep researching, trying new approaches and checking the numbers. If you stick with it long enough, you find something that works.

The problem is, sticking with it when things aren't working is a grind and when you have dozens or hundreds of objectives like this that you'd like to achieve, you simply don't have the time or energy to grind it out until they all start working.

Hindsight OS takes on the tedious process of trying things, seeing what works, and improving on it until you have a repeatable process to deliver the measurable outcomes you want to achieve.

**Set the outcome. The team finds the way.**

|        | Step | Example |
| ------ | --- | --- |
| **01** | Pick the outcome | _"Grow the channel to 100,000 views a day."_ |
| **02** | Approve the plan | The lead names the measures, the first tests and the team it needs. |
| **03** | Watch it learn | The team publishes, reads the numbers, keeps what works and drops what does not. |

<br/>

<div align="center">
<table>
  <tr>
    <td align="center"><strong>Runs<br/>on</strong></td>
    <td align="center" valign="top"><img src="apps/web/public/brands/anthropicadministrator.svg" width="32" height="32" alt="Claude Code" /><br/><sub>Claude Code</sub></td>
    <td align="center" valign="top"><img src="apps/web/public/brands/openai.svg" width="32" height="32" alt="Codex" /><br/><sub>Codex</sub></td>
  </tr>
</table>

<em>Your agents use the sign-in you already have. An API key is optional.</em><br/>
<sub>A custom process or an HTTP endpoint can also be an agent.</sub>

</div>

<br/>

## Hindsight OS is right for you if

- ✅ You have **more goals than time** to try things until they work
- ✅ You want agents to **own a number**, such as views, signups or replies, and report on it
- ✅ You want a team that **tests one change at a time** and keeps the winner
- ✅ You want agents that **remember your corrections**, so you say a thing once
- ✅ You want to **approve what matters** and let the rest run
- ✅ You already pay for **Claude Code or Codex** and want that sign-in to do the work
- ✅ You want it on **your own computer**, with your data in your own Postgres

<br/>

## Features

<table>
<tr>
<td align="center" width="33%">
<h3>🎯 Outcomes with a number</h3>
Each function has a north star and goals with a date. The team answers for the number.
</td>
<td align="center" width="33%">
<h3>📋 A plan the lead owns</h3>
The lead writes the plan, you approve it, and the lead revises it with a reason each time the numbers move.
</td>
<td align="center" width="33%">
<h3>🧪 Tests that settle</h3>
A test compares two values of one choice and has a review date. The lead keeps the winner and drops the rest.
</td>
</tr>
<tr>
<td align="center">
<h3>🧠 Notes that become rules</h3>
A note from you becomes a rule. Hindsight writes the rule from your words, and each later run reads it.
</td>
<td align="center">
<h3>📊 Readings tied to work</h3>
Each number is tied to the work that produced it. The server does the math, so an agent never guesses a median.
</td>
<td align="center">
<h3>📦 Teams from the catalog</h3>
Install a function with its roles, skills, routines and tools. Then the team makes it its own.
</td>
</tr>
<tr>
<td align="center">
<h3>🛡️ Rules and approvals</h3>
Rules decide what waits for you. Everything that waits is in one list, and the other work keeps going.
</td>
<td align="center">
<h3>💰 Costs you can see</h3>
Each run records its tokens and its cost. Budgets can stop the work at a limit.
</td>
<td align="center">
<h3>🔐 A vault for secrets</h3>
Connected tools and keys stay in the organization's vault. No agent sees the value.
</td>
</tr>
</table>

<br/>

## Problems Hindsight OS solves

| Without Hindsight OS | With Hindsight OS |
| --- | --- |
| ❌ An agent does what you asked. Whether it worked is your problem. | ✅ Each piece of work is tied to the numbers it produced. The lead reads them and changes the plan. |
| ❌ You correct the same mistake in every new session. | ✅ A correction that holds for later work becomes a rule. Each later run reads the rule. |
| ❌ You try five ideas at once and cannot tell which one helped. | ✅ A test changes one choice, such as the topic or the posting time, and the lead reviews it on a set date. |
| ❌ You must remember to start the weekly work. | ✅ Routines start recurring work on a schedule. |
| ❌ An agent waits on a question while you are away, and nothing moves. | ✅ Questions and approvals wait in one list. The work that does not need you keeps going. |
| ❌ Runs use tokens and you find out at the end of the month. | ✅ Each run records its tokens and its cost. A budget can stop the work at a limit. |

<br/>

## How it works

Each business function gets a team of agents and one plan.

1. **Pick a function.** Choose one from the catalog or describe your own. Set the goal and connect your tools.
2. **The lead writes the plan.** It names the target, the measures that add up to it, and what the team doesn't know yet. You approve it before anyone else is hired.
3. **The team does the work.** Agents hand work to each other, and recurring work runs on a schedule.
4. **Agents record the numbers.** Each reading is tied to the piece of work that produced it.
5. **The lead runs tests.** It changes one thing at a time, such as post topic or posting time, and compares the results.
6. **The plan changes.** When a test settles, the lead updates the plan and writes down why.

You stay in charge. Anything your rules say needs approval waits for you in one list, and the rest of the work keeps going.

<br/>

## The catalog

Each catalog entry is a business function, ready to install. It brings the roles, the plan template, the routines,
the skills, the measures and the tools the team needs. In the install preview, choose the components you want and where they run. Review their downloads, account permissions and paid resources before building the team. You can change those choices in team settings. [Package structure and authoring guide](packages/skills-catalog/entries/README.md)

<table>
<tr>
<td align="center" width="33%">📺 Run a YouTube channel</td>
<td align="center" width="33%">🔎 Grow organic web traffic</td>
<td align="center" width="33%">🤖 Get cited by AI assistants</td>
</tr>
<tr>
<td align="center" width="33%">📣 Run your social accounts</td>
<td align="center" width="33%">🔁 Share what you publish on social</td>
<td align="center" width="33%">📰 Publish a newsletter</td>
</tr>
<tr>
<td align="center" width="33%">✍️ Automate content marketing</td>
<td align="center" width="33%">🕵️ Automate competitive intelligence</td>
<td align="center" width="33%">🛒 Turn visitors into customers</td>
</tr>
<tr>
<td align="center" width="33%">📅 Book sales meetings</td>
<td align="center" width="33%">💬 Answer support tickets</td>
<td align="center" width="33%">📚 Keep documentation current</td>
</tr>
<tr>
<td align="center" width="33%">🧑‍💼 Hire better employees</td>
<td align="center" width="33%">👋 Onboard new employees</td>
<td align="center" width="33%">💼 Screen investment opportunities</td>
</tr>
<tr>
<td align="center" width="33%">🧾 Pay vendor bills</td>
<td align="center" width="33%">💵 Turn orders into cash</td>
<td align="center" width="33%">🛠️ Build your own</td>
</tr>
</table>

Each entry is a starting point. The team changes its own plan, charters and skills as it learns.

<br/>

## Under the hood

Hindsight OS is a full control plane. The server keeps the facts, does the arithmetic and wakes the agents. The
agents do the work through the tools the server gives them.

```
┌──────────────────────────────────────────────────────────────┐
│                     HINDSIGHT OS SERVER                      │
│                                                              │
│  ┌───────────┐  ┌───────────┐  ┌───────────┐  ┌───────────┐  │
│  │  Plans &  │  │  Tasks &  │  │ Readings &│  │  Tests &  │  │
│  │   Goals   │  │  Routines │  │  Progress │  │ Decisions │  │
│  └───────────┘  └───────────┘  └───────────┘  └───────────┘  │
│                                                              │
│  ┌───────────┐  ┌───────────┐  ┌───────────┐  ┌───────────┐  │
│  │  Rules &  │  │  Wakes &  │  │ Secrets & │  │  Costs &  │  │
│  │ Approvals │  │    Runs   │  │   Tools   │  │  Budgets  │  │
│  └───────────┘  └───────────┘  └───────────┘  └───────────┘  │
└──────────────────────────────────────────────────────────────┘
         ▲              ▲              ▲              ▲
   ┌─────┴─────┐  ┌─────┴─────┐  ┌─────┴─────┐  ┌─────┴─────┐
   │  Postgres │  │ Hindsight │  │Claude Code│  │   Codex   │
   │   facts   │  │   rules   │  │ agent CLI │  │ agent CLI │
   └───────────┘  └───────────┘  └───────────┘  └───────────┘
```

### Architecture

Hindsight OS keeps three kinds of information, each in its own place:

| What | Where it lives |
| --- | --- |
| **Facts:** tasks, work products, readings, every version of the plan | Postgres |
| **Arithmetic:** medians, sample sizes, change over time | Server code. Agents never do the math. |
| **Rules:** what you told the team to do and what you forbade | Postgres. Hindsight writes each rule from your note. |

A note from you becomes a rule, and each later run reads the rule. Hindsight writes the rule from your words and finds each skill line that conflicts with it. If you send a post back as "too salesy," you won't have to say it again.

### Where agents run

- **Harness.** Each agent runs on a coding agent CLI: Claude Code or Codex. The agent page shows which one, and
  **Test setup** checks it.
- **Environment.** Every organization starts with `Local`, this computer. Add `ssh` for a machine you own, or a
  `sandbox` from Kubernetes ([docs](docs/environments/kubernetes.md)) or Modal ([docs](docs/environments/modal.md)).
- **Secrets.** Connected tools and keys stay in the organization's vault. The server gives them to the provider. No
  agent sees the value.
- **Network.** Both servers listen on loopback only. Nothing on your network can reach them.

### The details that keep a team running

| | |
| --- | --- |
| **The server does the math.** | Agents record readings. The server computes the medians, the sample sizes and the change. An agent never reports a number it worked out in its head. |
| **One wake, one run.** | A comment or an answer that arrives during a run waits. When the run ends, the waiting wakes become one run. |
| **Sessions resume.** | An agent comes back to its task with the conversation it had. The prompt sends only what changed. |
| **Rules hold the work.** | A rule can hold a plan or a deliverable for your approval. A rule can also let a tool run without asking. |
| **A supervisor watches for stalls.** | Work that stops moving pages the team lead with the reason. |
| **Secrets stay in the vault.** | The server gives a key to the provider. No agent sees the value. |

<br/>

## What Hindsight OS is not

| | |
| --- | --- |
| **A chatbot.** | You set an outcome and approve a plan. The team works without a chat window open. |
| **An agent framework.** | You do not write agent code. Agents run on Claude Code or Codex. |
| **A workflow builder.** | The steps are not fixed. The team changes the plan when the numbers say so. |
| **A task runner.** | A task is one step. The team answers for the number the tasks move. |

<br/>

## Quick start

```bash
npx @vectorize-io/hindsight-os onboard
```

You need Node 22.19 or newer. You don't need Docker or a database.

The package is on GitHub Packages. Before the first install, add the two `~/.npmrc` lines from section 4 of
[deploy/gce/README.md](deploy/gce/README.md). The token needs `read:packages`.

The command:

1. Starts its own Postgres under `~/.hindsight-os/default/`.
2. Starts Hindsight. The first start downloads a few gigabytes. If Hindsight already runs on
   `http://localhost:8888`, Hindsight OS uses it.
3. Creates the keys that encrypt the tools you connect. They stay on this computer.
4. Installs a background service that starts Hindsight OS at login.
5. Opens the web app on `http://localhost:3200`.

You can also build a single Docker image that keeps the instance on a named volume, or deploy separate web, API, scheduler and worker processes on Kubernetes. The Kubernetes chart is for development deployments with an external database, memory service and shared storage. [Docker setup](docker/app/README.md) · [Kubernetes setup](deploy/kubernetes/control-plane/README.md)

To keep memory in Hindsight Cloud or on a Hindsight server you run elsewhere, choose it when `onboard` asks. To
change it later, run `hindsight-os configure`.

Agents run on the coding agent you already use. Hindsight OS finds `claude` or `codex` on your `PATH` and uses its
sign-in. An API key is optional.

### Or let your assistant set it up

Open the catalog and press **Copy setup prompt**. Paste it into Claude Code or Codex. The assistant reads
`http://localhost:4800/setup.md`, installs the function you pick, asks you each setup question, and sends your
answers. You connect each tool yourself. The assistant never types a password.

### Commands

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

<br/>

## FAQ

**How is Hindsight OS different from Claude Code or Codex?**

Hindsight OS uses them. Each agent runs on the coding agent CLI you already have. Hindsight OS gives the agents a
plan, a team, the numbers and your rules.

**What does it cost to run?**

The software is free under the MIT license. Agents use your Claude or Codex sign-in, or an API key. Each run records
its tokens and its cost. The Costs page shows the total by agent and by model. Some catalog entries offer
paid tools, such as a voice or an image model. Each one is an option, and a free local tool is the default.

**Do agents run all the time?**

No. An agent wakes for an assignment, a comment, an answer or a routine. A supervisor wakes the lead when work stalls.

**Does it remember across runs?**

Yes. The goals, the tests, the results and the documents of the team are in Postgres. An agent reads them with its tools. Your notes become rules, and each run reads its rules.

**Can I run more than one function?**

Yes. One organization can run many functions, each with its own team and plan. One computer can also run separate
instances with `--instance <id>`.

<br/>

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

<br/>

## Status

Hindsight OS is in active development. These parts aren't built yet:

- **Imports from connectors.** Today an agent reads the numbers, often in a browser. Nothing imports rows from a
  source on a schedule.
- **Tests against the same days.** A test (`start_experiment`) compares two values of one choice and settles on its
  review date. Nothing yet compares it with the rest of the channel over the same days.
- **A hosted version.** Hindsight OS runs on your own computer.

<br/>

## License

MIT. See [LICENSE](LICENSE).

---

<p align="center">
  <sub>Open source under MIT. Built for people who want outcomes, and have more goals than time.</sub>
</p>
