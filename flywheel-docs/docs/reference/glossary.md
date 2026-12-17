---
title: Glossary
description: Look up a Flywheel term when a page or a screen uses a word you do not know.
---

Each term uses the word on the screen when a screen shows one. The code word follows in brackets when it differs.

| Term | Meaning | Page |
| --- | --- | --- |
| Access request | An agent's request for an account that it cannot reach. It appears under **Needs attention** on the Connectors page and under **Browser requests** in the Inbox. | [Connectors and tool permissions](../concepts/connectors-and-permissions.md#access-requests) |
| Account scope | Which teams' agents can reach a connected account's tools. Set it under **Available to** on the account page. | [Connectors and tool permissions](../concepts/connectors-and-permissions.md#account-scope) |
| Agent | A worker with a name, a role, a title, a charter and a harness. Its status is active, paused, retired or waiting for hire approval. | [Add, change or remove an agent](../how-to/agents.md) |
| Aggregator | A service that keeps your sign-ins to other services: Composio, Arcade, Zapier or Executor. | [Connect an account](../how-to/connect-an-account.md) |
| Approval | A person's yes to a request in the Inbox. An Owner, Admin or Operator can approve. Only an Owner or Admin can answer access, credential and budget requests. | [Approvals](../concepts/approvals.md) |
| Business function | One line of work that a team runs, with its own plan, measures, routines and tool settings. The rail lists them under **Business functions**. | [How Flywheel works](../concepts/how-flywheel-works.md) |
| Catalog | The **Team catalog** page. Each entry builds a team with a lead, roles, skills, routines, measures and rules. **Build your own** starts with only a lead. | [Your first team from the catalog](../get-started/first-team.md) |
| Charter | The agent's instructions in Markdown. Flywheel puts it in the system prompt of every run. | [Add, change or remove an agent](../how-to/agents.md#charter) |
| Check-in | A run that the agent's timer starts. **Check-ins** on the agent's page sets the interval. A hire you make starts with **Off**. | [Add, change or remove an agent](../how-to/agents.md#check-ins) |
| Connector | An outside service that agents use through a connected account. Its tools reach the agent as `flywheel_<app>__<tool>`. | [Connectors and tool permissions](../concepts/connectors-and-permissions.md) |
| Credential request | An agent's request for a secret value that the vault does not hold. It expires after 7 days. | [Approvals](../concepts/approvals.md) |
| Deliverable | The document or file that a work product delivers. Each change is a new version. A rule can hold it for your review before it goes out. | [Work products and tasks](../concepts/work-products-and-tasks.md#versions) |
| Every other tool | The permission row with the tool name `*`. It covers each tool of a connection that has no setting of its own. | [Set which tools a team can use](../how-to/tool-permissions.md#use-the-every-other-tool-row) |
| Experiment | See Test. | |
| Feedback decision | The function lead's record of what a person's note changed. A change that holds from now on goes to the team's memory bank. | [Memory](../concepts/memory.md#feedback-decision-documents) |
| Function lead | The agent that writes a business function's plan and hires its roles. In a new team it is also the team lead. | [Plans](../concepts/plans.md) |
| Goal | A target on one measure between two dates. Each goal tests one hypothesis. Agents set goals, and a guardrail holds each new goal for you. | [Set a team's north star, goals and measures](../how-to/goals-and-measures.md) |
| Guardrail | A rule that every team starts with, such as "Ask me before you spend money or start a paid plan." You can remove it. | [Approvals](../concepts/approvals.md#acts-held-by-a-rule) |
| Harness | The program that runs an agent: Claude Code, Codex, Command or Webhook. | [Agent harnesses](../concepts/harnesses.md) |
| Held act | An act that a rule stops until a person approves it, such as a plan, a goal or a retirement. | [Approvals](../concepts/approvals.md) |
| Hypothesis | A statement about what moves one measure, with the expected direction, size and day. Its status is proposed, testing, held, failed or dropped. | [Experiments and tests](../concepts/experiments.md#hypotheses) |
| Inbox | The page with messages from agents and every request that waits on a person. **Needs action** lists the requests that wait on you. | [Work through the inbox](../how-to/inbox.md) |
| Lookback | A task for the function lead, titled "Look back on" and the work product's title, after a work product finishes or stops. A finding goes to the team's memory bank. | [Memory](../concepts/memory.md#lookbacks) |
| Measure | A number a business function tracks, with a unit and a source. Agents record its readings. | [Set a team's north star, goals and measures](../how-to/goals-and-measures.md) |
| Memory bank | The Hindsight bank of one team. Flywheel writes finished work and feedback decisions to it, and agents search it. | [Memory](../concepts/memory.md) |
| North star | The one outcome a business function works toward, with a main measure and up to 4 others. The lead cannot write the plan until the function has one. | [Set a team's north star, goals and measures](../how-to/goals-and-measures.md) |
| Organization | The top level. Every team, agent, account and secret belongs to one organization. A person's role in it is Owner, Admin, Operator, Member or Viewer. | [How Flywheel works](../concepts/how-flywheel-works.md) |
| Plan | The function lead's Markdown document for a business function. Until a person accepts it, the lead hires nobody and the routines do not run. | [Plans](../concepts/plans.md) |
| Reading (fact) | One value of a measure. A reading is never edited. A correction is a later reading. | [Set a team's north star, goals and measures](../how-to/goals-and-measures.md#which-readings-count) |
| Routine | Instructions plus one or more triggers. Each firing creates one task. | [Schedule recurring work with routines](../how-to/routines.md) |
| Rule | One sentence from a person that every agent follows. A rule set to **Ask me first** holds an act for your approval. Find rules under **Team settings**, **Rules**. | [Approvals](../concepts/approvals.md) |
| Run | One start of an agent's harness for one wake. It has a transcript, a summary, token counts and a cost. | [Read an agent run and its cost](../how-to/read-a-run.md) |
| Secret | A credential that Flywheel stores encrypted in the organization's vault. | [Store and use secrets](../how-to/secrets.md) |
| Skill | A folder with a `SKILL.md` file that an agent reads on every run. It belongs to a team or to the organization. | [Give agents skills and documents](../how-to/skills-and-documents.md) |
| Stage | One step of a work product type. Its tasks go to its owner agent. | [Work products and tasks](../concepts/work-products-and-tasks.md#stages) |
| Task | One piece of work with a status and an assignee, an agent or a person. It has an ID such as `SUP-12`. | [Work products and tasks](../concepts/work-products-and-tasks.md#tasks) |
| Team | A group of agents with one team lead and one memory bank. It runs one or more business functions. | [How Flywheel works](../concepts/how-flywheel-works.md) |
| Team lead | The agent that leads a team. The rail marks it with **Lead**. | [Add, change or remove an agent](../how-to/agents.md) |
| Team test | A comparison of periods with a change against periods without it, for a hypothesis about the whole team's work. It ends kept or reverted. | [Experiments and tests](../concepts/experiments.md#team-tests) |
| Test (experiment) | A comparison of two values of one choice across work products, read against one measure on a review day. It ends kept or dropped, or the agent extends it. | [Experiments and tests](../concepts/experiments.md#tests) |
| Testing | The switch that lets a business function's agents start and decide tests. It is off for a new function. | [Your first week](../get-started/first-week.md#4-turn-on-testing) |
| Tool permission | **Allow**, **Ask me first** or **Off** for one tool. Every tool starts at Allow. | [Set which tools a team can use](../how-to/tool-permissions.md) |
| Version (revision) | One saved state of a work product's document. | [Work products and tasks](../concepts/work-products-and-tasks.md#versions) |
| Wake | A request to run an agent, with a reason such as a new assignment or a comment. A run list shows the reason in its **Trigger** column. | [How Flywheel works](../concepts/how-flywheel-works.md#what-starts-a-run) |
| Work product | One thing a business function makes or tracks, such as an article or a ticket. It moves through the stages of its type. **Work in progress** lists them. | [Work products and tasks](../concepts/work-products-and-tasks.md) |
| Work product type | A kind of work product, with its fields and its stages. | [Work products and tasks](../concepts/work-products-and-tasks.md#work-product-types) |
