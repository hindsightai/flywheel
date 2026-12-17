---
title: Plans
description: Read this to understand what a business function's plan holds, what must happen before the lead writes it, and what your answer to the plan starts.
---

Each business function has one plan. The function lead writes it before the team does its first work. Until a person accepts the plan, the lead hires nobody and the function's routines do not run. The plan code is in [`apps/server/src/services/plans.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/plans.ts).

To accept a first plan step by step, follow [Your first team from the catalog](../get-started/first-team.md) or [Build a team from scratch](../get-started/build-a-team.md).

## What a plan is

A plan is a Markdown document with the key `plan`. It belongs to the function. Every write is a new revision with a reason.

The server checks each write by an agent:

- Only the function lead may write the plan. Any other agent gets "Only the team lead writes the plan. Tell the lead what should change."
- The write must give a reason.
- The body must have at least one line that is not a heading.
- The body must be at most 20,000 characters.

The lead writes the plan with the `write_plan` tool. With the tool, the lead also sends three values that wait until the plan is accepted:

| Value | What it holds |
| --- | --- |
| `name` | The function's name, in plain business words. |
| `tests` | `true` when the team tests what it tries, `false` when it does not. |
| `hires` | The agents the lead hires after acceptance. Each is a role of the team's catalog entry, or a kind of agent that `hire_agent` takes with a name. |

The lead cannot list its own role in `hires`. A write with no `hires` keeps the list from the last write. The tools are in [`packages/agent-mcp/src/catalog.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/agent-mcp/src/catalog.ts).

## The north star comes first

The server refuses `write_plan` and `request_plan_approval` while the function has no active north star. The refusal tells the lead what to do next:

| State | The lead reads |
| --- | --- |
| No proposal | "The function has no north star yet. Propose it with propose_north_star_change and wait for the boss to confirm it. Write the plan after that." |
| A proposal waits on a person | "The north star you proposed waits on the boss. Write the plan after the boss confirms it." |
| A person sent the proposal back | "The boss sent the north star back with a note. Change what the note says and propose it again with propose_north_star_change. Write the plan after the boss confirms it." |

To set the north star yourself, see [Set a team's goal, north star and measures](../how-to/goals-and-measures.md).

## Who accepts the plan

Every team starts with the rule "Ask me before the team's plan is accepted." This rule holds the plan for you. You can remove it, like any rule. See [Approvals](./approvals.md).

While a rule holds the plan:

- The lead asks with `request_plan_approval`. The request opens on the lead's plan task and appears in the inbox.
- `hire_agent` is refused. The refusal quotes the rule.
- Each new revision replaces the revision on the open request.

When no rule holds the plan, the server accepts the plan as soon as the lead writes it. The plan task records "The plan was accepted. No rule holds it."

## The request

The request is titled "Accept the plan of" and the name from the plan. You read the plan beside its task. A bar at the foot of the window holds two buttons, **Accept the plan** and **Ask for a change**.

The bar also says what acceptance starts:

- "Revision" and the number, once you decided on an earlier revision.
- "Next the team lead hires" and the names from `hires`, or "The team lead listed no agent to hire."
- "Each hire comes back to you as its own approval." when a rule holds hires. Otherwise "No rule asks you first, so each hire starts at once."

No standard rule holds hires. Each hire starts at once unless you add such a rule.

When the function has delivery steps, the request also lists each step with its destination and account. If a destination or its access changes before you answer, the server refuses the acceptance with "The delivery destination or access changed. Refresh the plan approval before accepting it."

## What acceptance does

The server does these things in one transaction:

- It sets `plan_accepted_at` and stores the accepted revision.
- It renames the function to the name in the plan, when the lead gave one.
- It renames the team too, when the team holds only this function and is called "New team", "New team" with a number, or the function's old name. The team's address follows the new name, unless a person set the address by hand. The old address still opens the team.
- It sets testing on or off from `tests`. See [Experiments and tests](./experiments.md).

When a person accepts, the server wakes the lead. The lead then hires the agents the plan lists. The function's routines run on their next schedule. Before acceptance, each routine firing is recorded as skipped. An entry with a pilot starts its routines when you approve the pilot. See [Schedule recurring work with routines](../how-to/routines.md).

The **Getting started** panel on the team's **Home** page follows the plan:

| Plan state | The panel reads |
| --- | --- |
| No plan yet, and no task open | "Getting started with {name}" |
| No plan yet | "{lead} is preparing your {name} plan." |
| Written, no request | "Your {name} plan is in draft." |
| A request is open | "Your {name} plan is ready for review." |
| Accepted | "Plan accepted. Waiting for the first planned work to begin." |

## Sending the plan back

Click **Ask for a change**, write in **What to change**, and click **Send it back**. The server wakes the lead with your note. The lead revises the plan with `write_plan` and asks again with `request_plan_approval`. The request then shows the new revision. The request keeps the revision you last decided on, so you can see what changed.

## Changing the plan after acceptance

The lead keeps revising the plan with `write_plan`. A revision after acceptance needs no approval. `request_plan_approval` is refused with "The plan was accepted on" the date, and "A revision needs no approval."

Some values stay fixed after acceptance:

- The name. A new `name` does not rename the function or the team.
- Testing. A `tests` value that differs is refused. The lead uses `change_testing`, which the rule "Ask me before the lead turns testing on or off." holds by default.

You can change the plan yourself. Open the function's page and click **Read the plan**, or open **Team settings** and choose **Plans**. The plan page shows "Accepted on" the date, or how many times the plan changed since then. **See what changed** shows the difference from the accepted revision.

Click **Change** to choose one of two ways:

- Write in **What should change in the plan** and click **Send to** the lead. Flywheel creates a task "Change the plan of" the function's name for the lead.
- Click **Edit the text yourself**. Edit **The plan**, fill in **Reason for the change (optional)**, and click **Save**.

**History** lists every revision with its reason. **Restore** brings an earlier revision back.

## Functions created through the API

The web app creates a function only through a catalog install. A function created with `POST /business-functions` and no `kickoffPath` starts with its plan accepted. A function created with a `kickoffPath` waits for a plan like a catalog install.
