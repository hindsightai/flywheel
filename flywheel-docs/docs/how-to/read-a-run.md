---
title: Read an agent run and its cost
description: Use this when you need to see what an agent did in a run, why the run started, and what it cost.
---

This page shows how to open one agent run, read what the agent did, and find what runs cost across the organization.

## Prerequisites

- An agent that has run at least once.

## Open a run

A run has its own page at `/c/<organization slug>/agents/<agent ID>/runs/<run ID>`. You can reach it in three ways.

From a task:

1. Open the task. Each run of the task is one line in the thread. A completed run reads Worked, with its duration and cost.
2. Select the line. The run opens in the thread, with its summary and transcript.
3. Select Open the full run.

![The page of one run. It shows the task the run touched, the token counts and cost, the agent's summary and the steps of the run.](/img/screenshots/agent-run.png)

From an agent:

1. In the sidebar, open the team. Select the agent under Agents.
2. In the agent's left menu, select Runs under History.
3. Select a row. The table has the columns Status, Trigger, Started, Duration, Comments and Cost.

From the whole organization:

1. Open the account menu at the foot of the sidebar and select Organization settings.
2. Select Audit, then the Runs tab.
3. Filter with Agent and Status if you need to. Select a row.

## Read what the agent did

The run page has these parts, from top to bottom.

The header shows Agents, the agent's name and the task identifier. A run with no task shows Check-in in place of the identifier. The header also has the run controls:

- Cancel run shows while the run is queued, running or waiting to retry.
- Retry now shows when the run failed or waits to retry.

The line "On behalf of" says who the run acted for. The value is You, a person's name, the clock, the routine's name, or the catalog entry's name.

Tasks touched lists every task the run touched or created, with its status. Select an identifier to open the task.

The transcript header shows the status, the token line and the cost. The token line reads "{input} in · {output} out · {cached} cached". Under it is the summary that the agent wrote at the end of the run.

To read the transcript, choose a view:

- Readable shows the agent's messages and its tool calls. Calls in a row form one step. Select a step to see each call's Tool, Input and Result. A failed call is marked failed. Web searches show the pages the agent read. Other lines from the harness collapse into "{count} system lines".
- Raw shows Run output. This is the coding tool's own output, exactly as it was written. Select Load earlier output to read further back.

When the run failed, the Why it failed box gives the reason in one sentence. The harness's own error message follows in a smaller font.

When a running agent shows no activity for 5 minutes or more, the page asks what to do. Select Keep waiting 30 min, This is fine, or Stop it. Stop it ends the run, and the server retries it.

## Find why the run started

Each run starts from one wake. The Trigger column of a run list gives the wake reason. Use the agent's Runs list or the Runs tab in Audit.

| Trigger | Wake reason | Cause |
| --- | --- | --- |
| Assigned | `assigned` | The task was created for the agent or assigned to it. A routine firing also gives this trigger. |
| Comment | `commented` | Someone commented on the task. |
| Answered | `question_answered` | A person answered the agent's question or request. |
| Planned start | `scheduled_start` | A scheduled task reached its start time. |
| Check-in | `timer` | The agent's heartbeat interval elapsed. |
| Follow-up | `continuation` | The last run on the task made no progress. |
| Retry | `retry` | A failed run reached its retry time. |
| Woken | `manual` | A person woke the agent, resumed it, cleared its error or changed its limits. |
| Page to the lead | `supervision` | The server paged the team lead about stalled work. |

The full list of triggers is under `runs.trigger` in [`apps/web/src/messages/en.json`](https://github.com/hindsightai/flywheel/blob/develop/apps/web/src/messages/en.json). [How Flywheel works](../concepts/how-flywheel-works.md#what-starts-a-run) explains how the server admits a wake.

## Find the cost of one run

The run page shows the cost after the token line. The task thread shows the same cost on the run's line. The amount comes from the cost ledger, which books one entry for each finished run.

In a run list, the Cost column shows only when at least one run in the list was not paid by a subscription. A run paid by a subscription shows a dash in that column.

To see what a whole task cost, open the task. The Cost row in the task's side panel adds up the task and its subtasks. It reads Not priced when Flywheel had no price for the usage. It reads Included in your plan when a subscription paid for the runs.

## Find costs across the organization

1. Open the account menu at the foot of the sidebar and select Organization settings.
2. Select Audit, then the Costs tab. The address `/c/<organization slug>/costs` opens the same tab.
3. Read the three tiles: Spent this month, Runs this month and Tokens this month. The month starts on the first day of the calendar month in UTC.
4. Under Group by, choose Agent, Model, Provider or Person. The table shows Name, Runs, Tokens, Share and Cost for each group.

The page marks usage it could not count as money:

- "Some usage could not be priced." means Flywheel has no price for at least one model.
- In a row, Not priced means the group has no priced usage. Some of this could not be priced means part of it has none.
- Included in your plan marks runs that a subscription paid for. Their cost is 0.
- Not attributed is the row for usage that has no value in the chosen group.

For today's numbers, select the Activity tab in Audit. The address `/c/<organization slug>/activity` opens Audit too. The tiles show Runs today, Failed today and Spent today. Select Spent today to open the Costs tab. Recent runs lists the latest runs, and View all opens the Runs tab.

## Find every action an agent took

1. In Audit, select the Agent actions tab.
2. Filter with Agent, From and To.
3. Each row shows the action, Allowed or Refused, and who the agent acted for. Select View run to open the run that made the call.
4. Select Download CSV to save the rows.

The list holds the writes agents made through the Flywheel API, including the ones the server refused. Reads are not listed.
