---
title: Your first team from the catalog
description: Follow this after you install Flywheel, to build one team from the catalog and get it to its first piece of work.
---

In this tutorial you build a support team from the catalog entry Answer support tickets. You then connect its accounts and accept its first plan. Every catalog entry follows the same steps. The questions, the tools and the roles differ from entry to entry.

Before you start, finish [Install and onboard on your own computer](install.md). Flywheel must be running, and a coding agent must be signed in on the computer.

## 1. Open the catalog

Open Flywheel in your browser. At the top of the left rail, open the team menu and choose **Add a team**. In an organization with no team yet, **Add a team** is a row in the rail.

You see the **Team catalog** page. The left column lists **All teams**, **Featured**, then one row for each category, such as **Sales** and **Support**. Each card shows the logos of the tools the team works in, the entry's name, one line about the work, and the first measure the team reports.

![The Team catalog page. The left column lists the categories. Each card shows tool logos, the entry name, one line about the work and the first measure.](/img/screenshots/team-catalog.png)

## 2. Open the entry

Type `support` in **Search teams**, or choose **Support** in the left column. Click **Answer support tickets**.

The entry page opens. The left column is **Build your team**, the form you fill in. The right column describes the team:

- **How the team works** lists the steps of the work.
- **Who does the work** shows the lead, **Support lead**, marked **Team lead · Starts with the team**. Open **Roles the Support lead can hire** to see the other roles, **Responder** and **Triager**.
- **What this team will improve** lists the measures the team reports.
- **Tools to connect** lists each kind of tool the team uses.

![The entry page for Answer support tickets. The left column describes the team. The right column is the Build your team form.](/img/screenshots/catalog-entry.png)

## 3. Read the install preview

Before you build, read what the install will need.

Open **Tools to connect**. The first line says how many tools you can connect later. For this entry it reads "2 tools you can connect later. The team starts without them." Each kind of tool has one row:

- **Help desk** is marked **Needed for part of the work**.
- **Email** is marked **Optional**. Its row says what it unlocks and what the team does until you connect it.

Each row lists the tools of that kind, such as Intercom and Zendesk for a help desk, and the ways to connect each one. The page has no Connect button. You connect accounts after the team exists, in step 7.

In the left column, **Installation options** appears when the entry ships as a package. The server checks the package against this computer and lists:

- the options you can choose, if the package has any
- one "Connect" line for each account the team uses
- any problem that blocks the install

When the package downloads software, requests access, or uses a paid service, open **Downloads and access**. It lists each download as the target and its size in bytes, each access scope as **Access requested · scope**, and each paid service as **Uses paid resources · service**.

**Build this team** stays disabled while the preview loads, and while it shows a problem that blocks the install.

## 4. Fill in the form

The form in **Build your team** has these fields:

- **Team name** is set to **Support team**. Change it if you want. When the organization already has teams, a **Team** field above it offers **New team** or **Add to** an existing team.
- **Task abbreviation** takes 2 to 6 letters. Each task identifier of the team starts with it. Leave it blank and Flywheel assigns a free one.
- **Your help docs** is the one question this entry asks. It is marked **Optional**. Paste the link to your help docs. The lead reads it before it plans.
- **Instructions for the team lead** is optional. Write priorities or limits here.
- **Runs on** shows the coding agent and the model the team uses. Click **Change** to pick another harness or one model for the whole team.

Below the form the page reads "Nothing to set up. The team starts when you build it." An entry with a task that must happen first lists it here instead. The entry **Build your own** also asks **What do you want this team to do?**, and the button waits for your answer.

## 5. Build the team

Click **Build this team**. The button reads **Building the team** while the server works.

A message confirms the build. Its first line gives the team name and the task abbreviation, such as "Support team (ABC) is built." Its second line reads "First, the Support lead writes the team's plan." The browser opens the team's **Home** page. If you added the entry to an existing team, the browser opens the lead's message in the inbox instead.

![The team's Home page after the build. A message says the team is built. The Getting started panel says that the Support lead is preparing the plan.](/img/screenshots/team-home-getting-started.png)

The install runs as one transaction. Either everything below exists, or nothing does.

| What | After install |
| --- | --- |
| Team | The new team, or the team you chose. |
| Agents | The lead only. The lead hires the other roles after you accept the plan. |
| Business function | One function, **Customer support**. It appears in the rail under **Business functions**. |
| Skills | Every skill the entry lists, installed on the team. The lead gets its skills now. Each other role gets its skills when the lead hires it. |
| Routines | One per repeating job. A routine of a role nobody holds yet shows **Nobody owns it**. No routine runs before you accept the plan. A run before then is recorded as skipped. |
| Measures | One per line of **What this team will improve**. None has a reading yet. |
| Rules | The standard rules every team starts with, then the entry's own rules. One standard rule reads "Ask me before the team's plan is accepted." |
| Documents | The entry's documents, and a document called "What the boss told the team" that holds your answers. |
| Inbox items | One setup item for each tool to connect, and a message from the lead. |

## 6. Find the team's pages

The left rail shows the team you are in. Each row opens one page.

| Rail row | Page |
| --- | --- |
| **Home** | The team's dashboard. While the team gets started it shows the **Getting started** panel. |
| **Inbox** | Messages and everything that waits on you, across teams. |
| **Work in progress** | The work products the team has in flight. |
| **Tasks** | The team's task board. |
| **Published work** | The work the team sent out. The row appears only when the team's work leaves the organization. |
| A name under **Business functions** | The function's page, with its plan, measures and tests. |
| A name under **Agents** | One agent's page. The lead carries a **Lead** badge. |
| **Team settings** | Sections **General**, **Business functions**, **Rules**, **Plans**, **Routines**, **Skills**, **Tools**, **Spend** and **Delete**. |

Open **Team settings** and choose **Routines** to see the routines the install wrote. Choose **Skills** to see the skills.

## 7. Read the lead's message and connect accounts

Click **Inbox**. The lead's message, "Getting started with Support team", introduces the lead and says it starts on a plan. The inbox also holds one setup item for each tool to connect: **Connect help desk** and **Connect email**.

Open **Connect help desk**. The item lists the help desk tools and the ways to connect each one. Connect your account by the steps in [Connect an account](../how-to/connect-an-account.md).

![The inbox with the Connect help desk item open. The item has a Connect Intercom button, Connection options and Skip this connection.](/img/screenshots/inbox-connect-account.png)

No tool holds the start. The team does the work that needs no account first. An optional item has **Skip this connection** if you do not use that kind of tool.

## 8. Accept the plan

Click **Home**. The **Getting started** panel reads "Support lead is preparing your Customer support plan." **Working on** links to the task the lead has open.

When the plan is ready, the panel reads "Your Customer support plan is ready for review."

![The Getting started panel when the plan is ready for review, with the links Read the plan and Review.](/img/screenshots/team-home-plan-ready.png)

Click **Read the plan**. The plan opens beside its task. A bar at the foot of the window shows "Accept the plan of" and the function name, and the roles the lead will hire.

![The plan open beside its task. A bar at the foot of the window has the buttons Ask for a change and Accept the plan.](/img/screenshots/plan-review.png)

- To accept, click **Accept the plan**.
- To change it, click **Ask for a change**, write in **What to change**, and click **Send it back**. The lead revises the plan and asks again.

After you accept, the lead hires the roles the plan lists. With no rule that holds hires, each hire starts at once. The routines start on their schedules, and the panel reads "Plan accepted. Waiting for the first planned work to begin."

The team now does its first piece of work. Continue with [Your first week: review work and run an experiment](first-week.md).
