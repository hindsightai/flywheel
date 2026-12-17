---
title: Change a team's settings
description: Use this when you want to rename a team, change its lead, rules or pacing, pause a function, or delete the team.
---

The settings work the same for a team from the catalog and a team you built yourself.

## Before you start

You need the Owner or Admin role for every change on this page. An Operator can also change rules.

## Open the settings

1. Open the team in the left rail.
2. Click **Team settings**. The page opens on **General**.
3. Choose a section in the menu on the left: **General**, **Business functions**, **Rules**, **Plans**, **Routines**, **Skills**, **Tools**, **Spend** or **Delete**.

Four parts have their own page:

- **Routines**: see [Schedule recurring work with routines](routines.md).
- **Skills**: see [Give agents skills and documents](skills-and-documents.md).
- **Tools**: see [Set which tools a team can use](tool-permissions.md).
- **North star of** a function, under **Business functions**: see [Set a team's goal, north star and measures](goals-and-measures.md).

## General

To rename the team, change **Team name** and click **Rename the team**.

To change the team's address:

1. Change **Team address**. Use lowercase letters, digits and single hyphens, from 2 to 64 characters. A hyphen cannot start or end it.
2. Click **Change the address**. The browser moves to the new address.

Links to the old address keep working. The server refuses an address that another team has now or had before. An agent cannot change the address.

To change the lead, who writes the plan and hands out the work:

1. Choose an agent in **Lead**. The list holds the team's agents that are not retired.
2. Click **Make lead** to confirm.

To hire or retire agents, see [Add, change or remove an agent](agents.md).

## Business functions

The section lists each function with its status: **Setting up**, **Running** or **Paused**.

### Pause a function

A paused function starts no new work. Work in progress stops at its next step.

1. Click **Pause** beside the function. The button does not show while the function is **Setting up**.
2. Click **Pause** again to confirm.

To start it again, click **Start again**.

### Turn testing on or off

Turn the **Testing** switch beside the function. See [Your first week](../get-started/first-week.md#4-turn-on-testing) and [Experiments and tests](../concepts/experiments.md).

### Change the pacing

Pacing sets the limits and time spans that the team plans and reviews with. Each function has its own pacing.

1. Find **Pacing of** and the function's name.
2. In **Who reads results**, choose the agent that reads the result of each work product after it goes out. The default is **The lead**.
3. Change any field. Each field shows its default.
4. Click **Save**.

| Field | Default |
| --- | --- |
| Most active goals at once | 3 |
| Approvals before Flywheel offers to stop asking | 5 |
| Most open hypotheses | 10 |
| Most team tests at once | 1 |
| Days the team plans ahead | 14 |
| Most planned tasks in one day | 1 |
| Most result checks named in one plan task | 20 |
| Days in the window of a measure | 7 |
| Days of the trend | 28 |
| Times a week the lead reviews the strategy | 2 |
| Days before and after a decision that the server compares | 28 |
| Most characters of the north star and the goals in a prompt | 6,000 |

A value saved for the function wins over the organization's value. The organization's value wins over the default. The lead can ask to change the pacing. The guardrail "Ask me before the lead changes how often the team plans and reviews." holds that request for you.

## Rules

A rule is one sentence that the team follows until you change it. Each agent run gets the rules that apply to the agent. A rule wins over the plan. For the acts that Flywheel holds and the guardrails every team starts with, see [Approvals](../concepts/approvals.md).

The section shows each function's rules, then the rules every team starts with. A rule has one of two badges:

- **Flywheel stops it until you approve**: Flywheel holds the act until you answer.
- **The agents check this**: the agents follow it, and each review checks that they did.

An agent can propose a rule. It shows at the top with the badge **Proposed**. Click **Accept** or **Decline**.

Organization rules show at the foot. Click **Change in organization settings** to change them.

### Add a rule

1. Click **Add rule**.
2. Under **What the rule does**, choose **Ask me first** or **Guidance**.
3. For **Ask me first**, choose an act in **The act it holds**. Flywheel writes the sentence. You can edit it.
4. For **Guidance**, write the sentence in **The rule**.
5. If the team has two or more functions, choose one in **Business function**.
6. Click **Save**.

A rule cannot let the team use a tool without asking. Set the tool to Allow on the Tools page.

### Change or remove a rule

To change a rule:

1. Click **Change** on the rule.
2. Change what the rule does, the sentence, the **Stage**, the **Role** or the **Check**. The check is a yes or no question that a review answers.
3. Optionally give a reason.
4. Click **Save**.

To remove a rule, click **Remove**, then **Remove** again to confirm. The requests that the rule held go ahead. You can remove any rule, including a standard guardrail.

When you add, change or remove a rule of a function, the lead gets a task to check the team's setup against it. **Changes people asked for** lists these tasks and what the lead changed.

### Stop asking for an act

On a rule that holds an act, click **Stop asking for this**. Flywheel shows how many waiting requests go ahead. Click **Stop asking** to confirm.

After you approve a held act several times in a row with no change, the rule offers to ask less. The pacing field **Approvals before Flywheel offers to stop asking** sets the number, 5 by default. **Not now** declines the offer. Flywheel offers again after 30 days.

## Plans

The section shows the plan of each function: its summary, whether you accepted it, and its last revision. Click **Read the plan** to open it. See [Plans](../concepts/plans.md).

## Spend

**Spent this month** shows what the team's agents cost this month, in total and for each agent. A team has no limit of its own. Click an agent to set its limit on its Budget page.

## Delete the team

You cannot undo a delete. An agent cannot delete a team.

1. Choose **Delete** and click **Delete this team**.
2. Read the list of what goes.
3. Type the team's name.
4. Click **Delete** and the team's name.

Flywheel first stops all work and waits up to 30 seconds for running runs to end. Then it deletes the team's Hindsight memory bank, with every document in it. Then it deletes every business function of the team, with its routines, measures, rules, work products, tests, goals, hypotheses and stage documents. The open tasks are cancelled, and the agents retire. Closed tasks and the run history stay. A tool that only this team could use becomes available to the whole organization.

If a run does not end in 30 seconds, the delete stops with "A run of this work is still stopping. Delete again in a minute." If the memory bank cannot be deleted, no rows go. In both cases the team stays, with its work stopped. Delete again to finish.
