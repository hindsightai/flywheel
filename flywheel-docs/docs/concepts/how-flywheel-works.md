---
title: How Flywheel works
description: Read this before you change a team's setup or debug why an agent did or did not run.
---

This page covers the records Flywheel keeps, what starts an agent run, what the agent gets when it runs, and how its work comes back to the server.

## The data model

The API server keeps all state in Postgres, in the `flywheel` schema. The tables are in [`packages/db/src/schema.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/db/src/schema.ts). These are the records a reader needs.

| Record | Table | What it holds |
| --- | --- | --- |
| Organization | `companies` | The top level. Every other row belongs to one organization. It has a slug and a task key of 2 to 6 capital letters. |
| Team | `teams` | A group of agents with one lead agent and one Hindsight memory bank. |
| Business function | `business_functions` | One line of work that a team runs. It belongs to one team. A catalog install creates one. The API can also create one. |
| Agent | `agents` | A worker. It has a name, a role, a title, a charter, a harness and a status. |
| Team lead | `teams.lead_agent_id` | The agent that leads the team. |
| Function lead | `business_functions.lead_agent_id` | The agent that writes the function's plan and hires its roles. In a new team it is also the team lead. |
| Routine | `routines`, `routine_triggers` | Instructions plus one or more triggers. Each firing creates a task for the routine's agent. |
| Task | `tasks` | One piece of work with a status and an assignee. The assignee is an agent or a person. |
| Work product type | `deliverable_types` | A kind of thing the function makes or tracks, with its fields and its stages. |
| Work product | `work_products` | One instance of a type, such as one article or one ticket. It carries the stage. Tasks work on it. |
| Measure | `measures` | A number the function tracks, with a unit and a source. |
| Fact | `facts` | One reading of a measure. A fact is never edited. A correction is a later fact. |
| KPI | `kpis` | A target over one measure, combined over a window of days. |
| North star | `north_stars` | The one outcome a function works toward. A function has at most one active north star. |
| Hypothesis | `hypotheses` | A statement about what moves a measure, with the expected effect. |
| Goal | `goals` | A target on a measure between two dates. Each goal tests one hypothesis. |
| Test | `experiments` | A comparison of two values of one choice, read against one measure on a review day. The web app shows these under Tests. |
| Team test | `team_tests` | A comparison of periods with a change against periods without it. |
| Rule | `rules` | One sentence from a person that every agent follows until the person changes it. |

### Agents

An agent's `status` is `active`, `paused`, `retired` or `pending_approval`. When an agent hires another agent, the new agent starts as `pending_approval`. Nothing runs for it until a person approves the hire.

The `harness` column says which adapter runs the agent and with what settings. The `heartbeat` column holds the agent's run limits. The defaults are in [`packages/shared/src/api/runtime.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/shared/src/api/runtime.ts).

| Heartbeat field | Default | Effect |
| --- | --- | --- |
| `intervalSec` | `0` | Seconds between timer wakes. `0` turns the timer off. |
| `wakeOnDemand` | `true` | When `false`, the server refuses every wake except the timer. |
| `maxConcurrentRuns` | `5` | Runs this agent can have at once. |
| `maxDailyRuns` | `null` | Runs per day. `null` means no cap. |
| `maxDailyCostCents` | `null` | Spend per day in cents. `null` means no cap. |
| `skipTimerWhenNoActionableWork` | `true` | A timer wake with no task does nothing when the agent has no task it can act on. |

### Business functions and plans

A function's lead writes a plan. The function's agents hire nobody until a person accepts the plan. The server stores the time of acceptance in `plan_accepted_at`. A function created through the API with no `kickoffPath` starts accepted. See [Plans](plans.md).

A function also stores switches that decide what the web app shows. One example is `has_arms`. It turns testing on for the function. When it is off, no test starts, no test review opens and no test is decided.

### Tasks and work products

A task's status is one of `triage`, `backlog`, `scheduled`, `todo`, `in_progress`, `in_review`, `blocked`, `done` and `cancelled`. Its identifier is the issuing key and a number, such as `ACME-12`.

A work product moves through the stages of its type. A task carries only its own status. So one work product can pass through several stages, with one task for each step. A work product's `source` is `agent`, `person`, `routine` or `external`.

## What starts a run

An agent runs only when the server admits a wake for it. A wake is a row in `agent_wakeup_requests`. It holds the agent, an optional task, a reason and a status.

### Wake reasons

The reason is one value of the `wake_reason` enum. The run list in the web app shows each reason in its Trigger column. This table gives the reasons with a confirmed source in the server code.

| Reason | Trigger label | What enqueues it |
| --- | --- | --- |
| `assigned` | Assigned | A task is created with an agent as assignee, or a task enters a stage with an assigned agent. A routine firing creates a task, so it ends here. |
| `commented` | Comment | A comment on a task wakes its agent assignee. |
| `question_answered` | Answered | A person answers a question or request that an agent asked. |
| `scheduled_start` | Planned start | A scheduled task reaches its start time. |
| `timer` | Check-in | The agent's heartbeat interval elapsed. |
| `retry` | Retry | A failed run reached its retry time. |
| `continuation` | Follow-up | A run on a task finished with no progress. |
| `supervision` | Page to the lead | The supervisor job found stalled work and paged the team lead. |
| `mentioned` | Mention | A mention. The server records this wake and drops it. |

The full enum is in [`packages/db/src/schema.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/db/src/schema.ts). The labels are under `runs.trigger` in [`apps/web/src/messages/en.json`](https://github.com/hindsightai/flywheel/blob/develop/apps/web/src/messages/en.json).

### Enqueue

The wake service in [`apps/server/src/services/wakes.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/wakes.ts) decides what to do with a new wake. It checks these cases in this order.

| Case | Wake status |
| --- | --- |
| The agent is paused, has an error, or has no working harness. | `refused` |
| The agent already runs on the same task. When that run ends, the server merges all deferred wakes for the task into one pending wake. | `deferred` |
| A pending wake for the same agent and task exists. The server merges the new wake into it. | `coalesced` |
| Any other case. | `pending` |

Each wake has an idempotency key built from the reason, agent, task and cause. A second wake with the same key is a duplicate and adds nothing.

### Admission

The scheduler in [`apps/server/src/runtime/scheduler.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/runtime/scheduler.ts) ticks every 30 seconds. `FLYWHEEL_RUNTIME_TICK_MS` sets the interval, with a minimum of 10 seconds. A new wake also starts a tick at once. `FLYWHEEL_RUNTIME=off` serves the API with no scheduler, so nothing runs.

On each tick the scheduler fires due timers, promotes due retries and claims due wakes. It checks each claimed wake against the gates in [`apps/server/src/runtime/admission.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/runtime/admission.ts), in order:

- The agent is retired, paused, waiting for hire approval, or has an error.
- The task is done, cancelled, not started yet, or assigned to someone else.
- Another run is open on the task, another agent has checked the task out, or the task has open blockers.
- The agent reached `maxDailyRuns` or `maxDailyCostCents`.
- A budget policy refuses the run.
- The agent has `maxConcurrentRuns` runs open already.

Wakes that a person caused skip the daily caps. These are `commented`, `mentioned`, `question_answered` and `manual`. Budget policies still apply to them.

When every gate passes, the scheduler creates a `runs` row with status `queued` and holds a budget reservation. Then it starts the run outside the claim transaction.

### Routines

A routine trigger is `schedule` or `public`. A schedule trigger holds an interval in minutes, or a cron expression with a time zone. A public trigger has a URL and a secret that an outside system can call.

The server checks due routine triggers on each scheduler tick. A firing writes one row to `routine_runs` with the outcome `materialised`, `skipped` or `refused`. A firing is skipped in these cases:

- The routine is off.
- The routine's function is still setting up, or its plan is not accepted.
- The routine belongs to a catalog function and has no agent.
- The overlap policy blocks it. The default policy, `skip`, allows one open task from the routine at a time.
- `skip_when_quiet` is on and no task of the function changed since the routine's last task.

A firing that is not skipped creates a task with the routine's instructions and assigns it to the routine's agent. That assignment enqueues an `assigned` wake.

### Scheduled jobs that create work

Some server jobs create a task for an agent and start it with an `assigned` wake:

- Once an hour, for each test whose review day has come, the server opens a task titled "Decide the test: " and the test's question. The function lead gets it. Functions with testing off are skipped.
- When a work product finishes and lookbacks are on for its function, the server opens a task titled "Look back on " and the work product's title for the function lead. See [Memory](./memory.md).

## How the server starts the harness

The executor in [`apps/server/src/runtime/executor.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/runtime/executor.ts) runs each admitted run. It looks up the adapter for the agent's harness kind. The adapters are in [`apps/server/src/adapters/`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/adapters).

| Kind | Label | What it runs |
| --- | --- | --- |
| `claude_local` | Claude Code | The `claude` CLI on this machine, with your existing login. |
| `codex_local` | Codex | The `codex exec` CLI on this machine. |
| `process` | Command | A command you choose. The task goes to its standard input. |
| `http` | Webhook | An HTTP request to a URL you run. |

### What the executor prepares

Before the executor calls the adapter, it prepares the run:

- A new agent API key for the run. The executor revokes the key when the run ends.
- The prompt and the system prompt. The system prompt is "You are {name}, {title} at {organization}." followed by the agent's charter.
- The environment variables for the child process.
- A working directory for the task and a shared directory for the organization.
- An earlier session of the same agent on the same task, when one exists, so the harness can resume it.

The environment variables are:

| Variable | Value |
| --- | --- |
| `FLYWHEEL_API_URL` | The URL of the agent API. |
| `FLYWHEEL_API_KEY` | The per-run key. |
| `FLYWHEEL_COMPANY_ID` | The organization ID. |
| `FLYWHEEL_AGENT_ID` | The agent ID. |
| `FLYWHEEL_AGENT_CLAIMS` | The agent's permissions, comma-separated. |
| `FLYWHEEL_RUN_ID` | The run ID. |
| `FLYWHEEL_TASK_ID` | The task ID. Set only when the run has a task. |
| `FLYWHEEL_WAKE_REASON` | The wake reason. |
| `FLYWHEEL_WAKE_COMMENT_ID` | The comment that woke the agent. Set only when a comment did. |

The organization's provider credentials go into the same environment first, so they cannot replace these values.

The executor passes all of this to the adapter as an `AdapterExecutionContext`. The type is in [`apps/server/src/adapters/contract.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/adapters/contract.ts).

### The Claude Code adapter

The Claude Code adapter runs `claude -p --output-format stream-json --verbose` and sends the prompt on standard input. It adds these flags:

- `--append-system-prompt` with the system prompt, on a new session.
- `--resume` with the stored session ID, when the session can be resumed.
- `--mcp-config` with a path to a file that holds the Flywheel MCP server, and `--strict-mcp-config`. The file has mode `0600`, so the API key stays off the command line.
- `--allowedTools` with the Flywheel MCP server and the tools the agent may use.
- `--disallowedTools` with `Bash` when the agent has no code access, and each web tool the team turned off.
- `--setting-sources project`, so your own Claude Code plugins and hooks do not load in agent runs.

The default permission mode is `acceptEdits`.

### The Codex adapter

The Codex adapter runs `codex exec --json --skip-git-repo-check --ignore-user-config` with `approval_policy="never"`. It adds the Flywheel MCP server with `-c mcp_servers.flywheel...` overrides. The API key reaches the MCP server through the environment. The default sandbox is `workspace-write`.

## The Flywheel MCP server

The agent reaches Flywheel through an MCP server named `flywheel`. The code is in [`packages/agent-mcp/`](https://github.com/hindsightai/flywheel/blob/develop/packages/agent-mcp). The harness starts it as a stdio process. It reads the `FLYWHEEL_*` variables and calls the agent API with the per-run key.

Each tool name starts with `flywheel_`, such as `flywheel_get_task` or `flywheel_create_work_product`. In Claude Code the full name is `mcp__flywheel__flywheel_get_task`. The tool list is in [`packages/agent-mcp/src/catalog.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/agent-mcp/src/catalog.ts). It covers tasks, comments, documents, work products, approvals, questions to a person, hiring, memory and access requests.

The server offers only the tools whose permissions are in `FLYWHEEL_AGENT_CLAIMS`. After the built-in tools, it asks the API for the connector tools the agent may use. It adds each one as `flywheel_<application>__<tool>`. A connector tool never replaces a built-in tool with the same name.

A tool that fails returns its error as text, so the agent can read it.

## How results come back

The agent's work reaches Postgres in two ways.

The first is tool calls. Each Flywheel tool is an HTTP call to the agent API. The API writes the change at once, whether it is a comment, a task update, a document or a work product. The API records each write call in `agent_action_audit`, including the calls it refuses. Reads are not recorded.

The second is the harness output. The adapter reads the harness's output stream while the run is live:

- Each message, tool call and tool result becomes a row in `run_events`. The event kinds are `assistant`, `tool_use`, `tool_result`, `system`, `usage` and `adapter`.
- The raw output goes to `run_logs`. `FLYWHEEL_RUN_LOG_MAX_BYTES` caps it, with a default of 8,388,608 bytes.

When the harness exits, the executor finishes the run. It writes these values:

- The run status: `completed`, `failed`, `cancelled` or `scheduled_retry`.
- The summary, the token usage and the reported cost. For Claude Code the summary is the CLI's final result text.
- The outcome, from what the run changed: `advanced`, `completed`, `needs_followup`, `blocked`, `no_progress` or `failed`.

In the same transaction as the run status, the cost service books one row in `cost_events` with the key `run:<run id>`. It books no row when the adapter reported neither usage nor a cost.

A `no_progress` outcome on a task enqueues a `continuation` wake. After two continuations, the agent posts a comment that asks a person for guidance, and the server marks the task as stranded.

The cost event has one of four statuses:

| Status | Meaning |
| --- | --- |
| `included` | The harness ran on a subscription. The cost is 0. |
| `reported` | The harness reported the cost. |
| `estimated` | Flywheel priced the tokens from its rate card. |
| `unpriced` | Flywheel has no price for the model. The cost is 0. |

To see these records in the web app, read [Read an agent run and its cost](../how-to/read-a-run.md).

## Memory

Each team has its own Hindsight bank. Flywheel writes finished work and feedback decisions to it. Agents search it with Flywheel MCP tools. See [Memory](./memory.md).
