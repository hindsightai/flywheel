---
name: asking-the-person-to-answer-or-approve
description: "Open this when you cannot go on without an answer or a decision from the person, or before you do an act that a rule in your Rules section tells you to ask about first. Read here which tool to call and what to read before you ask."
version: 7
tags: [doctrine]
builtIn: true
---

# Asking the person to answer or approve

## Before you ask

Read the thread of the task. When the thread has the answer, do not ask.

Read the document "What the person told the team" of your business function. The section "Your business function" of your prompt lists the documents. When the document has the answer, do not ask.

## Which tool to call

| What you need from the person | Tool |
| --- | --- |
| A choice from a few options | `ask_user_questions` |
| An answer in the person's own words, before the task can go on | `block_task` with `needsPerson` set to true |
| A yes or no on work that you already prepared | `request_approval`, with the work itself |

A comment does not reach the person. Ask with 1 of these tools.

Put all your questions into one `ask_user_questions` call.

## A rule that says "Ask me before"

Before you do an act that a rule in your Rules section tells you to ask about, call `request_approval`. Send what you will do: the text, the change, or the tool call with its values. Do the act only after the person approves.

The server stops some of these acts itself. When the server stops your call, the server tells you what to do next. Do that.

## Do not

- Do not ask the same question in 2 places, or ask 2 people the same question.
- Do not go ahead with what you asked about before the person answers.
- Do not ask again for what the person answered. Read the section "What the person answered" of your prompt, and act on the answer.
