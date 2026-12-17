---
title: Add, change or remove an agent
description: Read this when a team needs another agent, when an agent should run differently, or when an agent should stop working.
---

Use this page to hire an agent into a team, change how it works, or stop it.

## Before you start

You need a team. See [Your first team from the catalog](../get-started/first-team.md) or [Build a team from scratch](../get-started/build-a-team.md).

## Open the team's Agents page

You hire, remove and choose the lead on the team's own Agents page.

1. In the left rail, open an agent under **Agents**. When the team has more agents than the rail shows, click **All agents** at the end of the list instead.
2. On the agent's page, click **Agents** in the page header.

The page lists the team's agents with the lead first.

## Hire an agent

1. On the team's Agents page, click **Hire agent**.
2. In **Role**, pick a role, such as **Researcher** or **Generalist**.
3. In **Name**, type a name, or leave it empty. The name defaults to the role's label.
4. To choose who the agent reports to, open **More** and pick a **Manager**.
5. Click **Hire agent**.

A message reads "{name} hired into {team}". The server fills the title and the charter from the role. If the team already has an active agent with that name, the server adds a number, such as "Researcher 2".

A hire you make starts as **Active** at once. Its check-ins are **Off**, so it runs only when work wakes it. To give it work, click **Assign task** on its page.

### Hires that an agent makes

A team lead hires agents itself with the `flywheel_hire_agent` tool. The new agent joins the lead's team. When a rule holds the team's plan, the lead hires nobody until a person accepts the plan.

No rule holds an agent's hire by default. To approve each hire first, add a rule:

1. Open **Team settings** and choose **Rules**.
2. Click **Add rule**.
3. Under **What the rule does**, choose **Ask me first**.
4. In **The act it holds**, choose **A hire by an agent**.
5. Click **Save**.

From then on, an agent's hire starts with the status **Waiting on you**. It takes no work. Your Inbox gets a request titled "{agent} wants to hire {name} as {title}". Open it with **Review the hire**.

- **Approve** makes the agent **Active**. Flywheel wakes it for its open tasks.
- **Decline** retires the agent. Its reports move to its manager, and Flywheel revokes its API keys.

See [Work through the inbox](inbox.md) and [Approvals](../concepts/approvals.md).

## Change an agent

Open the agent's page. The left menu has three groups: **Agent**, **Runtime** and **History**. A retired agent cannot be changed.

| What to change | Where | Control |
| --- | --- | --- |
| Manager | **Overview**, **Identity** card | **Manager** |
| How often it checks in | **Overview**, **Runtime** card | **Check-ins** |
| Charter | **Charter** | **Save charter** |
| Skills | **Skills** | **Add a skill** |
| Harness and model | **Harness** | **Save harness** |
| Tools it can use | **Tools** | One switch per service |
| Monthly budget | **Budget** | **Save budget** |
| Daily limits | **Budget**, **Daily limits** | **Save limits** |

### Charter

The charter says who the agent is and how it works, in Markdown. Edit the text and click **Save charter**. **History** lists each revision with its author and reason. Click **Restore** on a revision to bring it back.

The agent can change its own charter with the `flywheel_change_charter` tool. It must give a reason, and the reason shows in **History**.

### Check-ins

**Check-ins** sets the heartbeat timer. The choices are **Off**, **Every 5 minutes**, **Every 15 minutes**, **Every 30 minutes**, **Every hour**, **Every 4 hours** and **Once a day**. With **Off**, the agent runs only when something wakes it, such as a new task or a comment. See [How Flywheel works](../concepts/how-flywheel-works.md) for the wake reasons.

### Harness and model

1. Open **Harness**.
2. Pick a harness. Each one shows **ready**, **sign-in needed** or **not installed**.
3. Fill in its fields. In the model field, choose **CLI default**, a listed model, or **Custom model** and type a **Model ID**.
4. Click **Save harness**.
5. Click **Test setup** to run the harness's own checks. The results show under **Setup checks**.

Only a person can change the harness. An agent's API key cannot.

### Budget and daily limits

Under **Budget**, set a **Monthly limit** in dollars and click **Save budget**. Leave it empty for no limit. When the agent reaches the limit and **Pause when the limit is reached** is on under **More**, Flywheel pauses the agent.

Under **Daily limits**, set **Runs per day** and **Spending per day, in dollars**. Leave a field empty for no limit. A wake you cause, such as a comment, skips both limits. When you save, Flywheel clears the stop and wakes the agent for its open tasks that are `todo` or `in_progress`.

### Name, title and other run limits

The web app has no field for the name, the title or the other heartbeat fields. Change them with `PATCH /api/v1/companies/{companyId}/agents/{id}`, with `name`, `title` or `heartbeat` in the body. [How Flywheel works](../concepts/how-flywheel-works.md) lists the heartbeat fields. The role cannot change after the hire.

## Pause and resume an agent

The buttons sit under the agent's name.

- **Pause** stops the agent. Flywheel cancels its runs in progress and refuses its pending wakes. Each of its open tasks shows that the agent is paused. **Wake** stays disabled.
- **Resume** makes the agent **Active** again. Flywheel wakes it for each open task that is `todo` or `in_progress`.
- **Clear error** appears when a run stopped on an error, such as a lapsed sign-in. It clears the error and wakes the agent for its open tasks.

## Take an agent out of a team

1. On the team's Agents page, click **Remove** on the agent's row.
2. The row asks "Take {name} out of the team?" Click **Remove**.

The message reads "{name} is no longer on {team}. The agent keeps its job." The agent stays **Active** and keeps its tasks. If it was the team lead, the team has no lead until you click **Make lead** on another agent.

## Retire an agent

1. Open the agent's page.
2. Click **Retire agent**.
3. The dialog reads "Retired agents keep their history but cannot be edited or assigned. Direct reports move to {manager}." Click **Retire agent**.

Retiring an agent does the following:

- The status becomes **Retired**. The team's Agents page no longer lists the agent.
- Its direct reports move to its manager, or to no manager.
- Flywheel revokes all of its API keys.
- The scheduler drops every wake for the agent, so it never runs again.

Retiring does not reassign the agent's open tasks or its routines. Reassign them first. Open **Tasks** on the agent's page to see its open tasks.

### Retirements that an agent makes

A lead can retire an agent of its function with the `flywheel_retire_agent` tool. The server refuses while that agent has open tasks or routines that are on, and lists them. It also refuses to retire a lead of a team or a function. Every team starts with the rule "Ask me before an agent retires another agent", so the retirement waits in your Inbox.
