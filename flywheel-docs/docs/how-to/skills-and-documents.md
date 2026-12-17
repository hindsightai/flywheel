---
title: Give agents skills and documents
description: Read this when an agent needs a written method it follows on every run, or reference text for a piece of work.
---

Use this page to install a skill, give it to agents, pull skills from a Git repository, and put documents where an agent reads them.

A skill is a method: a folder with a `SKILL.md` file and optional other files. An agent reads its skills on every run. A document is reference text that belongs to a task, an agent or a business function.

## Open the Skills page

Press Cmd+K (Ctrl+K on Windows and Linux) and choose **Skills**. The page has three sections in its left menu: **Installed**, **Discover** and **Sources**.

**Installed** shows one card per skill. Skills of a team sit under the team's name. Skills of the whole organization sit under **Organization skills**. Each card shows how many agents have the skill, such as "Given to 3 agents".

You also reach a skill from two other places. On an agent's page, open **Skills**. In **Team settings**, choose **Skills**. Each skill name links to the skill studio.

## Install a skill

1. On the Skills page, open **Discover**. It lists the skills Flywheel ships and the skills of each source.
2. Click **Read it first** to see the `SKILL.md` of a skill.
3. Click **Install**.

The skill becomes an organization skill. It is given to nobody yet. If its front matter lists other skills under `requires`, Flywheel installs those too.

In an organization with no skills, **Installed** offers **Install the shipped set**. It installs every shipped skill.

When a newer version of an installed skill exists, its card shows **Update available**. Click **Update** to install it.

## Write a skill

1. On the Skills page, click **New skill**.
2. In the message "Skill created.", click **Open in the studio**.
3. Under **Files**, select `SKILL.md` and click **Edit**.
4. Write the instructions. Type a line in **What changed**.
5. Click **Save a version**.

`SKILL.md` starts with front matter. These fields are in [`packages/skills-catalog/src/frontmatter.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/skills-catalog/src/frontmatter.ts).

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | Yes | The slug. Lower-case words joined by dashes, 2 to 64 characters. |
| `description` | Yes | When to use the skill. The agent sees it on every run. |
| `version` | No | Such as `1`, `1.2` or `1.2.3`. |
| `tags` | No | Up to 20 labels. |
| `requires` | No | Slugs of other skills this one needs. The agent reads them first. |
| `always` | No | On an organization skill, `true` gives the skill to every agent and prints its body in every prompt. |

Click **Add a file** to add another file to the skill. **Versions** lists each saved version. Click **Put this back** to restore one as a new version.

## Give a skill to agents

Use either place:

- On the agent's page, open **Skills** and pick a skill from **Add a skill**. Click the remove button on a row to take a skill away.
- In the skill studio, tick the agents under **Given to** and click **Save**.

A skill of a team goes only to agents of that team. Flywheel refuses any other agent.

The agent's **Skills** section has up to three lists:

- **Given to {name}**: the skills you gave the agent.
- **Read too, because a skill above needs it**: skills from `requires`.
- **Every agent reads these**: built-in skills, and organization skills with `always: true`.

Agents get skills in two more ways:

- When a lead hires an agent for a role of the team's catalog entry, the agent gets the skills of that role.
- A routine and a work product stage can each name skills. A run of their task reads those skills too. See [Schedule recurring work with routines](routines.md).

To stop every agent from reading a skill, turn off the switch on its card under **Installed**. A built-in skill has no switch.

## Add a skill source

A source is a Git repository of skills.

1. On the Skills page, open **Sources** and click **Add a repository**.
2. Fill in **Name** and **Repository**. The repository URL starts with `https://` or `ssh://`, or has the form `git@host:path`.
3. Set **Branch**. The default is `main`.
4. In **Folder inside it**, give the folder that holds the skills. Leave it empty for the top of the repository.
5. For a private repository, type the name of a vault secret in **Credential, by vault key**.
6. Click **Add it**.
7. On the source's row, click **Refresh**.

Refresh makes a shallow clone of the branch. Each folder that holds a `SKILL.md` is one skill. The row then shows the time and the number of skills, or the error from Git. The skills appear under **Discover** with the source's name.

**Remove** deletes the source. Skills you installed from it stay.

## How an agent receives its skills at run time

Before each run, the server collects the agent's skills. An agent reads the skills of its own team and the organization skills. When a team skill and an organization skill have the same slug, the team skill wins. Skills that are off are left out.

What the agent gets depends on the harness:

| Harness | What the agent gets |
| --- | --- |
| Claude Code, Codex | Each skill as files under the instance directory, in `workspaces/<organization id>/_skills/<run id>/<slug>/`. The prompt's Skills section has one line per skill with its description and the path of its `SKILL.md`. The server deletes the files when the run ends. |
| Command, Webhook | The full body of each `SKILL.md` in the prompt's Skills section. |

A Claude Code or Codex agent whose harness denies the `Read` tool also gets full bodies.

A skill with `always: true` prints its body in every prompt, whatever the harness. These bodies share a limit of 20,000 characters.

When a run resumes an earlier session, the prompt does not repeat a skill that has not changed.

Agents can change the skills of their own team with `flywheel_write_skill`. Each agent with the skill reads the new version on its next run. **Team settings**, **Skills** shows who made the last change and why. To approve each change first, add a rule with the act **A change to a skill by an agent**. See [Approvals](../concepts/approvals.md).

## Give agents documents

### Documents of a business function

A function's documents are reference text for all of its work. A catalog install writes the entry's documents. It also writes "What the boss told the team", which holds your answers from the install form. Agents add more function documents with `flywheel_upsert_document`. The web app has no screen that creates a function document.

In the prompt of each task of the function, each function document is one line. The line gives the title, key, ID, size and the day of the last change. The agent reads the text with `flywheel_get_document`. "What the boss told the team" is the exception. Its full text prints in every task's prompt.

### Attach documents to a task

To point an agent at certain documents for one task:

1. When you create the task, choose an agent in **Assignee**.
2. Open **More**. Under **Documents**, tick the documents.
3. Click **Create task**.

The list shows the documents of the task's business function. With no business function on the task, it shows the documents of the assignee's team's function.

On an open task, open the **Documents** panel and click **Attach documents**. A task holds at most 20 attached documents. The prompt lists each one as a line that says who attached it.

### Documents of a task

In the task's **Documents** panel, click **New document**. Give a **Title** and a **Body**, then click **Create document**. A task's own documents print in full in the prompt of every run on that task.

### Documents of an agent

On an agent's page, open **Documents** and click **New document**. These documents do not appear in the prompt. The agent finds them with `flywheel_list_documents`.
