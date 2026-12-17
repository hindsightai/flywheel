---
title: Build a team from scratch
description: Follow this when no catalog entry fits your work, to build a team from one sentence and get it to its first piece of work.
---

In this tutorial you build a team with the catalog entry **Build your own**. This entry has no questions, no tools to connect and no roles except the lead. You say what the team should do. The lead proposes a north star, writes the plan and hires the agents.

Before you start, finish [Install and onboard on your own computer](install.md). Flywheel must be running, and a coding agent must be signed in on the computer.

## 1. Open the catalog

Open Flywheel in your browser. At the top of the left rail, open the team menu and choose **Add a team**. In an organization with no team yet, **Add a team** is a row in the rail.

You see the **Team catalog** page.

## 2. Open Build your own

In the left column, choose **Build your own**. Click the card **Build your own**.

The entry page opens. The right column lists three steps under **How the team works**: **Describe the work**, **Shape the plan** and **Work with your lead**. Under **Who does the work**, it shows one agent, **Team lead**.

## 3. Fill in the form

The left column, **Build your team**, has these fields:

- **Team name** is set to **New team**. Leave it. When the plan gives a name, the team takes that name after you accept the plan. When the organization already has teams, keep **New team** in the **Team** field above it.
- **What do you want this team to do?** is required. Write one sentence about the work and what a good result is.
- **Instructions for the team lead** is optional. Write priorities or limits here.
- **Runs on** shows the coding agent and the model. Click **Change** to pick another harness, or one model for the whole team. Every agent that the lead hires later runs on the lead's harness.

Until you write in **What do you want this team to do?**, the page reads "Say what you want the team to do, and it can start." and **Build this team** stays disabled.

## 4. Build the team

Click **Build this team**. The button reads **Building the team** while the server works.

A message confirms the build. Its second line reads "First, the Team lead writes the team's plan." The browser opens the team's **Home** page.

The install creates these records in one transaction:

| What | After install |
| --- | --- |
| Team | **New team**. |
| Agents | The lead only, **Team lead**. |
| Business function | One function, **New team**. It appears in the rail under **Business functions**. |
| Skills | The lead's skills for research, the north star, the plan, hypotheses and the schedule. |
| Routines | **Plan the schedule**, owned by the lead, every day at 07:00 in your browser's time zone. |
| Measures | None. The lead declares them. |
| Rules | The standard rules every team starts with. |
| Documents | "What the boss told the team". Your sentence is under the heading "What the boss wants". |
| Inbox | A message from the lead. |

The function starts with no plan. Its routines record a skipped run until you accept the plan.

## 5. Read the lead's message

Click **Inbox**. The lead's message, "Getting started with New team", says the lead starts on a plan.

## 6. Approve the north star

The lead must have a north star before it writes the plan. The north star is the one outcome the team works toward, with the measures that show it.

The lead researches, then proposes a north star. The standard rule "Ask me before the lead changes the north star." holds the proposal for you. A request "Set the north star:" and the function name reaches **Needs action** in the inbox.

Open the request. Read the north star and its measures.

- To accept, click **Approve**.
- To change it, click **Ask for a change**, write in **What to change**, and click **Send it back**. The lead proposes again.

[Set a team's goal, north star and measures](../how-to/goals-and-measures.md) shows how to set or change the north star yourself.

## 7. Accept the plan

The lead writes the plan from your sentence and the north star. The standard rule "Ask me before the team's plan is accepted." holds the plan for you.

Click **Home**. When the plan is ready, the **Getting started** panel reads "Your New team plan is ready for review." Click **Read the plan**.

- To accept, click **Accept the plan**.
- To change it, click **Ask for a change**, write in **What to change**, and click **Send it back**. The lead revises the plan and asks again.

When you accept, the function takes the name the lead gave in the plan, if it gave one. A team that holds only this function and is still called **New team** takes the same name. The panel reads "Plan accepted. Waiting for the first planned work to begin."

## 8. See the first work

After the plan is accepted, the lead hires each agent the plan lists. With no rule that holds hires, each hire starts at once. The new agents appear in the rail under **Agents**.

The lead's charter tells it to create the first task of each kind of work next. Click **Tasks** in the rail. Each task has an ID such as `OPS-12`, an assignee and a status. An agent starts work on a task when the task is assigned to it.

**Plan the schedule** now runs each day at 07:00. The charter also tells the lead to add a routine for work that repeats, and to declare the measures the team needs.

The team now does its first piece of work. Continue with [Your first week: review work and run an experiment](first-week.md).

## Change the team later

- To change an agent, its harness or its model, see [Add, change or remove an agent](../how-to/agents.md).
- To change the north star, goals or measures, see [Set a team's goal, north star and measures](../how-to/goals-and-measures.md).
- To add skills or documents, see [Give agents skills and documents](../how-to/skills-and-documents.md).
- To add or change recurring work, see [Schedule recurring work with routines](../how-to/routines.md).
- To decide which tools the team can use, see [Set which tools a team can use](../how-to/tool-permissions.md).
- To add a rule, open **Team settings** and choose **Rules**. See [Approvals](../concepts/approvals.md).
