<div align="center">

# Hindsight OS

**A memory-first agentic OS.**

Agents that own a business function, run it for months, and get better at it every week.

Built on [Hindsight](https://github.com/vectorize-io/hindsight), the agent memory engine.

```bash
npx @vectorize-io/hindsight-os onboard
```

</div>

---

Most agent frameworks run a task and forget it. Hindsight OS runs a **business function**: a YouTube channel, an SEO
program, a sales pipeline, a support queue. A team of agents owns the outcome. They write the plan, do the work,
read the numbers, test what they do not know, and change the plan when the numbers say so.

Memory makes that possible. Every review, every send-back, every reading and every plan change goes into Hindsight.
Before each run, the agent gets back what worked, what failed, and what you corrected last time. The tenth week
starts from what the first nine weeks taught.

You pick the function and answer a few setup questions. The team does the rest.

## A month on one channel

Here is the loop on the **Run a YouTube channel** entry. The roles, the routines, the fields and the tools below are
in the code today. The numbers are an example.

**Day 1. Setup.** You pick the entry. Hindsight OS asks one question: what is the channel about, and in what format?
Then you connect the video host. The Producer, who leads the team, starts work.

**Day 1. The plan.** The Producer writes the plan under seven fixed headings. When you accept it, the Producer hires
the rest of the team: a Researcher, an Editor, a Reviewer and a Publisher. One heading is the target, broken into
measures that multiply:

```
Views a day = videos published a day × views per video
Views per video = impressions × click-through rate × share of viewers who stay
```

Another heading is **What we do not know yet**. On a new channel, that is the list of things worth testing:
which hooks, which lengths, which topics hold viewers.

**Every day. The work.** The Researcher ranks topics by evidence. The Editor writes the script and builds the video.
The Reviewer watches every cut end to end and sends it back with timestamps when something is wrong. The Publisher
uploads at the slot.

On each video, the Editor sets four **choices**: `hook`, `topic`, `duration-seconds` and `thumbnail-style`. Those
fields are what makes a test possible.

**Twice a day. The numbers.** At 07:00 and 19:00 the Publisher reads views, watch time and engagement in YouTube
Studio. It records each number against its video with `record_reading`. The server copies the video's choices onto
the reading.

**Week 1. A test.** The plan says seven in ten videos repeat what works and three in ten test one choice. The
Producer picks one: the hook. Half of the test videos open on a question. Half open on a bold claim. Everything
else stays the same. The plan records the choice, the two values, the measure, the dates and the sample size each
side needs.

**Sunday 14:40. The weekly review.** The Producer calls `read_progress` with `choice: "hook"`. The server returns
the median of each measure for each value, with its sample size:

```
views per video, by hook        median   videos
  question                       1,840       9
  bold claim                       610       8
```

Each side has enough videos. One outlier does not change the order. The Producer calls the result.

**Week 2. The plan changes.** The Producer moves "question hooks" from **What we do not know yet** into the plan
proper. It writes the reason with the evidence. The server keeps every revision of the plan, with its reason.
The next test starts: video length.

**Week 3. Memory changes how the team works.** The result, the plan change, and every send-back from the Reviewer
are now in Hindsight. A **What works** model for the channel refreshes after each consolidation. The Editor's next
run starts with it in the brief. The Editor does not search for the lesson. It is already there.

You also teach it. When you send a script back with "too slow in the first five seconds", that goes into memory too.
Agents keep a model of what each person sends back, and why. The same correction is not needed twice.

**Week 4.** Four tests are settled. The plan has four fewer unknowns. Every change has a reason you can read, and
every reason points at the numbers.

## Why memory first

An agent that runs for months needs to remember three kinds of thing. Hindsight OS stores each kind where it belongs.

| What | Where it lives | Who writes it |
| --- | --- | --- |
| **Facts**: readings, tasks, work products, plan revisions | Postgres | The server, the same way every time |
| **Arithmetic**: medians, sample sizes, change per day | The server | Code, never an agent |
| **Experience**: what worked, what failed, what a person corrected | Hindsight | Code retains it. Hindsight consolidates it. |

The OS keeps the facts and does the arithmetic. Memory keeps the experience and the reasons.

Agents never manage memory. There is no "remember this" step for an agent to skip. The server retains each review,
each verdict, each answer you give, each published work product and each plan change. When an agent's work is sent
back, it records a look-back: what went wrong, why, and what it does next time. Before each run, the server recalls
what bears on that task and puts it in the brief.

## Agents that own outcomes

A Hindsight OS team owns a measure. It does not wait for a task from you.

- **A plan with a target.** Each function has one plan, written by the team lead under seven headings. Every write
  needs a reason. Every revision is kept.
- **Routines.** Work that repeats runs on a schedule. The YouTube team has seven, from the 07:00 Studio reading to
  the Sunday review. Each routine run is a card on the Task Board, beside the rest of the work.
- **Review before it goes out.** The agent that made a thing does not judge it. A Reviewer does, and a send-back
  names what to change.
- **You stay in charge.** Your rules say what needs your approval. Requests that need you wait in one list. The
  rest of the work does not stop for them.
- **Work products.** Each video, article or memo is a work product with typed fields, its own document and its own
  readings. You see what the team made and what each one did.

## The catalog

Each entry is a complete team: the roles, the plan, the routines, the measures and the tools it needs.

| Entry | What the team does |
| --- | --- |
| Run a YouTube channel | Produces videos from scratch. Optimizes content to grow your audience. |
| Grow organic web traffic | Build and execute an SEO strategy based on your audience. |
| Get cited by AI assistants | Research cited pages and automate outreach to content owners to mention your product. |
| Automate content marketing | Research trends and write content tailored for your audience. |
| Run your social accounts | Plans a week of posts and publishes up to three a day. You approve each post first. |
| Share what you publish on social | Turns each piece you publish into a post for every network you name. Posts one a day. |
| Publish a newsletter | Writes newsletter issues and adjusts content to drive opens and clicks. |
| Turn visitors into customers | Automate A/B testing to drive conversions and sign ups. |
| Book sales meetings | Find leads and manage cold outbound email campaigns to grow sales. |
| Automate competitive intelligence | Track competitors and produce battlecards for sales teams. |
| Answer support tickets | Help customers resolve issues faster without human involvement. |
| Keep documentation current | Track product changes to ensure docs are complete and accurate. |
| Turn orders into cash | Track customer orders, send invoices, and ensure you get paid. |
| Pay vendor bills | Track invoices and make sure vendors get paid. |
| Hire better employees | Screen resumes and automate interview scheduling. |
| Onboard new employees | Get employees set up with accounts and equipment before their start date. |
| Screen investment opportunities | Screens funding records against your rules. Writes a memo on each match. |
| Build your own | Describe your business process and key metrics. A custom plan and agent team will implement it. |

## Quick start

```bash
npx @vectorize-io/hindsight-os onboard
```

You need Node 22.19 or newer. You do not need Docker or a database.

The package is on GitHub Packages. Before the first install, add the two `~/.npmrc` lines from section 4 of
[deploy/gce/README.md](deploy/gce/README.md). The token needs `read:packages`.

The command:

1. Starts a Postgres of its own under `~/.hindsight-os/default/`.
2. Starts Hindsight. The first start downloads a few gigabytes. If Hindsight already runs on
   `http://localhost:8888`, Hindsight OS uses it.
3. Makes the keys that encrypt the tools you connect. They stay on this computer.
4. Installs a background service that starts Hindsight OS at login.
5. Opens the web app on `http://localhost:3200`.

To keep memory in Hindsight Cloud or in a Hindsight you run on another server, choose it when `onboard` asks. To change
it later, run `hindsight-os configure`.

Agents run on the coding agent you already use. Hindsight OS finds `claude` or `codex` on your `PATH` and uses its
sign-in. An API key is optional.

### Or let your assistant set it up

Open the catalog and press **Copy setup prompt**. Paste the sentence into Claude Code or Codex. The assistant reads
`http://localhost:4800/setup.md`, installs the entry you pick, asks you each setup question, and sends your answers.
You connect each tool yourself. The assistant never types a password.

### Commands

| Command | What it does |
| --- | --- |
| `onboard` | Set up this computer and open the web app. Safe to run again. |
| `start` / `stop` | Run an instance in this terminal, or stop it. |
| `service install \| uninstall \| start \| stop \| restart \| status \| logs` | The background service. |
| `doctor` | Check this computer and this instance. Gives one fix for each fault. |
| `update` | Install the newest version and restart the service. |
| `test-drive` | A throwaway instance in its own directory, with no questions. |
| `uninstall [--purge]` | Remove the service and the program. `--purge` also removes your data. |

Each command takes `--instance <id>`, so two separate installs can run on one computer.

### Use your own Postgres or your own Hindsight

Set these in `~/.hindsight-os/<instance>/.env`. With either one set, Hindsight OS does not start its own.

```bash
HOS_DATABASE_URL=postgresql://user:password@localhost:5432/hindsight_os
HOS_HINDSIGHT_URL=http://localhost:8888
```

## Where agents run

- **Harness.** Each agent runs on a coding agent CLI: Claude Code or Codex. The agent page shows which one, and
  **Test setup** checks it.
- **Environment.** Every organization starts with `Local`, this computer. Add `ssh` for a machine you own, or a
  `sandbox` from Kubernetes ([docs](docs/environments/kubernetes.md)) or Modal ([docs](docs/environments/modal.md)).
- **Secrets.** Connected tools and keys stay in the organization's vault. The server gives them to the provider. No
  agent sees the value.
- **Network.** Both servers listen on loopback only. Nothing on your network can reach them.

## Architecture

```
apps/
  server/          Hono API, the scheduler, the agent runtime, the memory service      :4800
  web/             Next.js web app                                                      :3200
packages/
  agent-mcp/       The tools agents call: record_reading, read_progress, write_plan, …
  cli/             hindsight-os onboard, configure, start, doctor, service, …
  db/              Drizzle schema and migrations
  hindsight-client/  A typed wrapper over the Hindsight client
  shared/          Zod schemas and the catalog entries
  skills-catalog/  The skills agents load: testing-a-strategy, review-protocol, …
  ui/              Shared React components
```

The OpenAPI document is at `http://localhost:4800/openapi.json`.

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

## Status

Hindsight OS is in active development. Here is what is not built yet:

- **Imports from connectors.** Today an agent reads the numbers, often in a browser. Nothing imports rows from a
  source on a schedule.
- **An experiment ledger.** A test lives in the plan and in `read_progress`. Nothing yet opens an experiment per
  action, schedules its check, or compares it with the rest of the channel over the same days.
  The design is in `docs/superpowers/specs/2026-11-03-a-function-that-learns-from-its-numbers.md`.
- **A hosted version.** Hindsight OS runs on your own computer.
