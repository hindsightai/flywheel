---
title: Memory
description: Read this to learn what Flywheel stores in Hindsight, when it stores it, and how agents search it.
---

Flywheel stores long-term memory in [Hindsight](https://hindsight.ai/oss). This page covers how Flywheel uses Hindsight. For Hindsight itself, read the [Hindsight documentation](https://hindsight.ai/oss).

## One bank per team

Each team has its own Hindsight bank. The organization has no bank of its own. The team row stores the bank ID in `teams.hindsight_bank_id`.

The default bank ID has the form `hos2-<organization slug>-<team slug>-<suffix>`. The suffix is 8 characters from a hash of the team ID. The code is in [`apps/server/src/slots/defaults.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/slots/defaults.ts).

The server creates the bank when it creates the team, before it writes the team row. If Hindsight does not answer, the API returns an error and the team is not created. A team that has no bank gets one the first time the server needs it.

The server sets two bank properties. The code is in [`apps/server/src/services/team-banks.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/team-banks.ts).

| Bank property | Value |
| --- | --- |
| Reflect mission | The purpose of each plan of the team's business functions, joined. |
| Disposition | The organization's disposition setting: skepticism, literalism and empathy. Each is 1 to 5, with a default of 3. |

The server reads the purpose of a plan from three places, in order:

- The text under the heading "What we are trying to achieve".
- The statement of the function's active north star.
- The first paragraph of the plan.

The server writes the mission again when a plan changes or a function is added to the team. It writes the disposition to every team bank when the organization's disposition changes.

When a person removes a team, the server deletes the team's bank before it deletes the rows. When a person deletes the organization, the server deletes the banks only if the person confirms it.

## What Flywheel writes

Flywheel writes two kinds of documents to a team's bank. Each document has a fixed ID, so a new version replaces the old one.

| Document ID | Tags | Written for |
| --- | --- | --- |
| `work_product:<id>` | `kind:work_product`, `team:<id>`, `business_function:<id>`, `work_product_type:<key>`, `outcome:<outcome>` | One work product. |
| `feedback_decision:<id>` | `kind:feedback_decision`, `team:<id>`, `business_function:<id>`, and `stage:<id>` for each stage the decision changed | One decision about a person's feedback. |

A `work_product` document that carries a lookback finding also has the tag `kind:lookback` and a `stage:<id>` tag for each stage the finding names.

### Work product documents

When a work product finishes or stops, the server writes a short account of it. The account has three parts:

- The problem: the work product's title, or the type's label.
- The details: the account the lead saved in the lookback, the team's shareable summary, or the approved revision. The server uses the first one that exists. With none, it uses the type's label.
- The observed outcome: what happened and on which date, with the stop reason, the evidence and the measure readings when they exist.

The document also links to its source revision in Flywheel. When a lookback found something, the document ends with a "Lookback" section that holds the report.

The work type's memory settings can add more accounts. See [Memory settings for each work type](#memory-settings-for-each-work-type).

The code is in [`apps/server/src/services/work-product-memory.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/work-product-memory.ts) and [`work-product-memory-delivery.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/work-product-memory-delivery.ts).

### Feedback decision documents

A person's note or review comment can change how a team works. The function lead records what changed with the `flywheel_record_feedback_decision` tool. Only the function lead can use this tool, and only on a task assigned to it. Each change has an explanation, the actor that decided it, a reason and the evidence.

The agent who received an Inbox message answers it. A specialist can pass a lasting instruction to the team lead. A correction to one item stays with that item. The recipient alone does not determine whether the team can learn from a message.

Flywheel keeps the complete decision history locally. It indexes only applied, ongoing changes with accessible evidence in the responsible team's bank. Each indexed change includes the decision maker, rationale and evidence. Replacing an instruction removes it from the searchable decision while preserving other current changes. The team can use its updated working method while delivery is pending.

A lookback can cite a decision about the work and record what happened after the change. When reading similar work, treat those findings as historical evidence. Follow the current method if the team has since changed direction.

The code is in [`apps/server/src/services/feedback-decision-delivery.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/feedback-decision-delivery.ts).

### Delivery

The server first writes each document to a Postgres table. A background job sends the pending documents to Hindsight every 30 seconds, 10 at a time. After a failure, the job tries again 60 seconds later. When a team bank does not exist yet, the work product document waits in Postgres until the bank exists.

For work product documents, the job also checks every 10 minutes that Hindsight holds the current revision. When the server withdraws a work product's record, the job removes the document from the bank. This happens when the business function moves to another team or when a person removes the business function.

### Lookbacks

When a work product finishes or stops, the server can open a lookback task for the function lead. The task title is "Look back on " followed by the work product's title. Lookbacks are on for each business function unless a person turns them off.

The lead works the task with three tools:

- `flywheel_reflect_on_lookbacks` asks the team's bank what the function tried before and what happened.
- `flywheel_read_lookback_source` opens one source that the task brief lists.
- `flywheel_complete_lookback` saves the review as `finding` or `no_finding`.

A `finding` is added to the work product's document in the bank.

## How agents read memory

Agents read the bank through tools on the Flywheel MCP server. The tools are in [`packages/agent-mcp/src/catalog.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/agent-mcp/src/catalog.ts). Every search is limited to the agent's assigned business function and its team.

| Tool | What it does |
| --- | --- |
| `flywheel_find_similar_work` | Searches past work products by a description. Returns up to 5 matches, each with its source. A work type and outcomes narrow the search. |
| `flywheel_read_similar_work` | Opens the shareable summary and the source revision of one match. |
| `flywheel_get_work_memory_context` | Reads the memory settings and the current revision for a work product on the agent's assignment. |
| `flywheel_write_work_memory_source` | Saves a separate document about the work that everyone on the team may see. |
| `flywheel_record_work_summary` | Saves a short account that quotes the work product's shareable source revision. |
| `flywheel_get_feedback_context` | Lists feedback sources, saved revisions and stage IDs. |
| `flywheel_record_feedback_decision` | Records the changes a piece of feedback caused. |
| `flywheel_read_feedback_decision` | Reads one decision revision and, with an entry ID, its evidence. |
| `flywheel_reflect_on_feedback_decisions` | Asks the bank about earlier feedback decisions for the function. |
| `flywheel_reflect_on_lookbacks` | Asks the bank about earlier lookbacks. Only during an assigned lookback. |

`flywheel_find_similar_work` calls Hindsight recall with the tags `kind:work_product`, `team:<id>` and `business_function:<id>`. It leaves out the work product the agent works on now. It also checks each match against Postgres. A match whose revision in Hindsight differs from the revision in Postgres is left out.

The result has a state:

| State | Meaning |
| --- | --- |
| `matches` | The search found matches. |
| `no_match` | The search found nothing. |
| `incomplete_coverage` | Some documents are not in the bank yet, or a match was out of date. |
| `provider_unavailable` | Hindsight did not answer. |
| `disabled` | The function has no work type that matches the search. |

An agent on a reviewed assignment cannot use the work memory tools. The API refuses with "Reviewed assignments cannot access team-wide work memory." The routes are in [`apps/server/src/routes/agent-similar-work.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/routes/agent-similar-work.ts).

## Memory settings for each work type

Each work type of a business function has its own memory settings. To open them, open the business function from the team in the sidebar. Select the How it runs tab, open Tools and memory settings, then open Past work memory.

Every finished work product gets a record in the team's memory. The settings choose what else goes in.

| Setting | Values |
| --- | --- |
| Save to team memory | Off, All eligible work products, or Lead-nominated exceptions. |
| Include stopped work | Also save work that stopped before its last stage. |
| Approval key for commissioned work (optional) | The approval that makes a commissioned work product eligible before it finishes. |
| When {stage} is complete | One row for each final stage. Each row has an Outcome key and Required evidence. |

The Required evidence values include Shareable source revision, Accepted final-stage observation and Bank confirmation. An outcome key of `paid` requires Bank confirmation.

With All eligible work products, an agent can save an account of any eligible work product with `flywheel_record_work_summary`. The account must quote the work product's source revision. With Lead-nominated exceptions, only the function lead can nominate a work product, and the lead must give a reason.

The section also shows the number of eligible and pending records. Inspect finished-work accounts lists the latest accounts, with the local revision and the revision Hindsight acknowledged. Use catalog suggestion fills the form from the catalog entry, when the function has one. Transfer settings downloads or loads the settings as a file.

A mode other than Off needs the team's bank. If the server cannot reach the bank, Save settings fails with "Team bank unavailable."

The code is in [`apps/server/src/services/work-memory-settings.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/work-memory-settings.ts).

## Where Hindsight runs

You choose the memory service when you run `flywheel onboard`. To change it later, run `flywheel configure --memory <kind>`. See the [CLI reference](../self-hosting/cli.md).

| Option | `--memory` | Address | Notes |
| --- | --- | --- | --- |
| Embedded Hindsight | `embedded` | `http://127.0.0.1:8888`, or the next free port | Runs on this computer with its own Postgres. You choose its model provider: Anthropic, OpenAI, Gemini or Ollama. |
| Hindsight Cloud | `cloud` | `https://api.hindsight.vectorize.io` | Needs an API key from ui.hindsight.vectorize.io. |
| External self-hosted Hindsight | `external` | Your address, in `--memory-url` | A Hindsight you run on another server. The API key is optional. |

`onboard` checks for an existing Hindsight before it starts a new one. If `FLYWHEEL_HINDSIGHT_URL` is set and that server answers, `onboard` uses it. If a Hindsight already answers on port 8888, `onboard` uses it and does not replace it.

The API server reads these variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLYWHEEL_HINDSIGHT_URL` | `http://localhost:8888` | The Hindsight address. |
| `FLYWHEEL_HINDSIGHT_API_KEY` | none | The Hindsight API key. |
| `FLYWHEEL_HINDSIGHT_MODE` | `real` | `fake` replaces Hindsight with an in-process stand-in. |

### Fake mode for tests

With `FLYWHEEL_HINDSIGHT_MODE=fake`, the API server makes no calls to Hindsight. Every organization uses one in-memory stand-in. The banks and documents are lost when the server stops. `onboard` skips the memory step in this mode. Use it for CI and for work on the web app without a memory service.
