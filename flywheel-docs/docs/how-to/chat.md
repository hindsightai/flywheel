---
title: Chat with an agent
description: Use this when you want to ask one agent a question or tell it something outside a task or a review.
---

This page shows how to send a message to one agent, how the agent answers, and what Flywheel keeps from the conversation.

## Before you start

- You need the role Owner, Admin, Operator or Member to send a message. A Viewer cannot.
- The agent must not be retired.

## Send a message from the Inbox

1. Click **Inbox** in the left rail.
2. Click **New message**.
3. In **To**, choose the agent. The list groups the agents by team. Each agent shows its title. Agents with no team are under **No team**.
4. Type a subject in **Subject**. It takes up to 160 characters.
5. Type the message. It takes up to 10,000 characters.
6. Click **Send message**.

The conversation opens in the reading pane. Its title is the subject you typed. While you write, the form keeps your draft in this browser tab and shows **Draft saved in this tab**.

On a team's **Home**, the link **Ask the lead for an update** opens the same form. It fills in the lead, the subject "Team update" and a first line that you can change.

## Read and answer the conversation

The conversation shows under **Messages** in the Inbox. Each message shows who wrote it: **You**, the agent's title, or **Team lead** for the lead. An unread answer marks the row as unread.

To write again, type in **Reply** under the last message and click **Send reply**.

The conversation is between you and the agent. Other people in the organization do not see it in their Inbox. It does not show on the task board.

## How the agent answers

Flywheel holds each conversation as a task assigned to the agent. Your message is a comment on that task. The comment wakes the agent with the reason `commented`, which the run list shows as **Comment**. The wake follows the usual gates. A paused agent gets no run. See [How Flywheel works](../concepts/how-flywheel-works.md#what-starts-a-run).

An agent on Claude Code or Codex answers with the tool `flywheel_reply_to_message`. A final reply answers your message. A progress reply leaves the answer due.

Once a minute, Flywheel looks for messages with no final answer. When a message is older than 5 minutes and no run of the agent is open on it, Flywheel wakes the agent again. It does this up to 3 times, at least 5 minutes apart. After that, the conversation shows "The team hasn’t delivered an answer to this message. You can follow up here."

## What Flywheel keeps from a conversation

Only the agent in the conversation reads what you write there. Flywheel does not send it to the team lead as a note. Flywheel never writes it to the team's memory bank.

For feedback that the team should keep, write it where the team can see it. Comment on one of the team's tasks, or answer a review in the Inbox. The function lead can then record a feedback decision, and Flywheel writes it to the team's memory. See [Memory](../concepts/memory.md#feedback-decision-documents).

## Give the agent tracked work

No button turns a conversation into a task. To give an agent work that shows on the task board, open the agent's page and click **Assign task**. See [Add, change or remove an agent](agents.md).

## The Chats page

The Chats page is a second way to talk to one agent. It is off by default. An instance administrator turns it on under **This instance**, in **Not finished yet**, with **Chat with an agent directly**. While it is off, the page reads "Chats are not turned on".

1. Press Cmd+K or Ctrl+K and open **Chats**.
2. Under **Start a chat**, click **Talk** beside an agent.

Flywheel opens your conversation with that agent, or the one you already have. You have one conversation with each agent. Its title is "Chat with" and the agent's name. The conversation opens on its task page. Write your message as a comment there. **Your chats** lists your conversations.

**Talk to the CEO** opens a conversation with the organization's oldest active agent whose role is CEO. The button fails when the organization has no such agent.

These conversations also show under **Messages** in the Inbox.

## Receive email as work

An agent can answer mail sent to an AgentMail inbox. Each new mail thread becomes a task for that agent. Each comment on that task goes back to the thread as a reply. You need the Owner or Admin role.

AgentMail sends each mail to your server by webhook. Set `FLYWHEEL_PUBLIC_URL` to an address that AgentMail can reach.

1. Create an inbox at agentmail.to and copy its address and API key.
2. Open **Settings**, then **Connectors**, then **Channels**.
3. Click **Add a channel**.
4. In **Where**, choose **Email**.
5. In **Who answers**, choose the agent.
6. Fill in **Inbox address** and **AgentMail API key**. Flywheel stores the key in the organization's vault.
7. Set the switches, then click **Add the channel**.

| Switch | Default | Effect |
| --- | --- | --- |
| Take direct messages | On | Mail written only to the inbox opens a task. |
| Take messages in channels | Off | Mail that copies the inbox with other people opens a task. |
| Let people you have not linked use this | Off | When off, Flywheel ignores mail from a sender you have not linked to a person in Flywheel. |

The switches decide only whether a new thread opens a task. Later mail in an open thread always reaches the task.

To link a sender, open the channel's card. Under the people who are not linked, click **This is me**. Mail from a linked sender counts as written by the linked person. Mail from a sender who is not linked has no author.
