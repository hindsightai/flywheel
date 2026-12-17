---
title: Set which tools a team can use
description: Read this when you want a team to ask you before it uses a tool, or to stop it from using a tool.
---

This page shows how to set the permission of each tool, for every team, for one team, and for one agent.

## Before you start

- Connect the account first. See [Connect an account](connect-an-account.md).
- You need the Owner or Admin role to change a permission. Other roles see the settings and the line **Only an owner or an admin can change a permission.**

## The three permissions

Each tool has one permission.

| Value | Label | What happens when an agent calls the tool |
| --- | --- | --- |
| `allow` | Allow | The call runs. |
| `ask` | Ask me first | The call waits. You get a request in your Inbox. The call runs only if you approve it. |
| `off` | Off | Flywheel refuses the call. The agents do not see the tool in their tool list. |

Every tool starts at Allow. A tool asks first or is off only when a person sets it that way, or when a rule or a limit says so.

The two web tools, **Search the web** and **Read a web page**, are Allow or Off. They run inside the agent's own run, so a call cannot wait for your answer.

## Where a permission is set

A permission can be set at four levels:

1. The team's setting for the tool.
2. The team's setting for **Every other tool** on that connection.
3. The setting for the tool for every team.
4. The setting for **Every other tool** for every team.

An Off at any of the four levels wins. If no level is Off, the first level in this order that has a setting decides. If no level has a setting, the default is Allow.

When a call belongs to more than one team, Flywheel reads the setting of each team. The strictest setting decides: Off, then Ask me first, then Allow.

The agent's own **Tools** page does not set a permission. It turns a whole service on or off for that agent.

## Set a permission for every team

1. Open **Settings**. Open **Advanced**, then select **Tools**.
2. Find the **Every team** section. It starts with the **Web** group, then one group for each connection.
3. On the row of the tool, open the menu and choose **Allow**, **Ask me first** or **Off**.

The row shows where its value comes from: **Default**, **Every team** or **This team**. To remove your setting, select **Reset to default**.

If some teams have their own setting for the tool, the row says so after you save. For example: `One team keeps its own setting`, followed by the team and its value. Off for every team is the exception. It turns the tool off for every team, whatever the team settings say.

## Set a permission for one team

1. Open the team. Open its settings, then select **Tools**.
2. If the team has more than one business function, choose one in **Business function**. Each business function has its own settings.
3. In the **Services** list on the left, select a service. The right side lists its actions.
4. On the row of an action, select **Allow**, **Ask me first** or **Off**.

A message at the bottom of the page confirms the change and gives the business function. Select **Undo** to put back the value you replaced.

Each row shows where its value comes from. **Organization default** means the team follows the setting for every team, or the default. **This team** means the team has its own setting. To go back to the organization's value, select **Reset to organization default**.

A tool that is Off for every team shows **Off · Locked by organization** and no buttons. Select **View setting** to open the setting on the organization's Tools page.

Use the controls above the list to find an action:

- **Search actions and services** filters by the service name or the action name.
- **Team overrides only** shows only the actions that have a setting of this team.

The summary above the list shows the number of actions, the number of risky actions that run without asking, and the number of settings changed for this team. Select **Show them** to open the first service with a risky action.

The last groups on the page are **Web** and **Flywheel**. The **Flywheel** group lists things the team does inside Flywheel. Each one is Allow or Ask me first, and a rule backs it. See [Approvals](../concepts/approvals.md).

## Use the Every other tool row

Each Composio connection has a row named **Every other tool**. Its tool name is `*`. It sets the permission for every action on the connection that has no setting of its own. That includes actions that no agent has called yet.

Composio actions appear on the page only after an agent calls them, or after someone gives them a setting. So **Every other tool** decides the actions you cannot see yet. See [Connect an account](connect-an-account.md).

On a team's page, the row offers a fourth choice, **Each tool's default**. It removes the team's `*` setting, so each action falls back to its own setting or default.

Other connections show the **Every other tool** row only if a `*` setting exists for that connection, for example from an older rule. You can reset that row to remove it.

## Read the effect labels

On a team's Tools page, some actions carry a label: **Can delete**, **Can spend** or **Can publish**. The page groups these actions first, under **Can delete, spend or publish**. The **Services** list shows `{count} risky` on a service whose risky actions run without asking, by default or by this team's setting.

Flywheel decides the label from the tool, in this order:

1. The tool's MCP annotation `destructiveHint: true` gives **Can delete**.
2. A catalog entry with no annotations and a stored `destructive` risk gives **Can delete**.
3. Otherwise the first word of the tool name decides. For a Composio action, Flywheel reads the first word after the service name.

| Label | First words |
| --- | --- |
| Can delete | delete, remove, destroy, drop, purge, revoke, cancel, uninstall |
| Can spend | buy, purchase, pay, charge, subscribe, order, checkout, upgrade |
| Can publish | publish, post, tweet, share, broadcast, upload, release |

A label does not change the permission. To make every risky action of a service ask first, select **Set # risky actions to Ask me first** at the top of the service. It writes Ask me first as this team's setting for each of those actions.

## Turn a service off for one agent

1. Open the agent and select **Tools**.
2. In the list on the left, turn off the switch beside the service.

The agent cannot use the service while the switch is off. The switch covers every account of that service on the connection. The team's permissions apply again when you turn it back on.

The right side lists each action the agent can call, its permission, and the reason. Select the reason to open the page where the permission is set.

An agent whose work is under review cannot use connected tools. Its page says so and links to **View trust settings**.

## What Ask me first does at run time

When an agent calls a tool set to Ask me first:

1. Flywheel holds the call. Nothing goes to the service.
2. Flywheel puts a request in your Inbox. The request shows the tool and the arguments of the call.
3. Flywheel tells the agent that the call waits for you. The agent wakes when you decide.
4. If you approve, the call runs exactly as you approved it. If you decline, the call is not made.

If you change the tool to Allow, or reset it, Flywheel checks each call that waits on the connection again. A call that no setting or rule holds anymore runs. To answer requests, see [Work through the inbox](inbox.md).

A tool that is Off refuses the call at once. Flywheel records the refusal with the reason `You turned this tool off.`

## Limits and the call log

The organization's Tools page has more sections under **Every team**:

- **Limits** holds rate limits, blocks, and limits for one agent or one effect. Select **Add a limit** to add one. The first limit that matches a call decides it.
- **Try it** shows what the settings would decide for one agent and one tool. Nothing is called.
- **What happened** lists every call that was attempted, newest first, refused calls included.
