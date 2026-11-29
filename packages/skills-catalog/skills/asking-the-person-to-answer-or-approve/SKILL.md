---
name: asking-the-person-to-answer-or-approve
description: "Open this when you cannot go on without an answer or a decision from the person, or before you do an act that a rule in your Rules section tells you to ask about first, or when you propose a rule. Read here which tool to call and what to read before you ask."
version: 12
tags: [doctrine]
builtIn: true
---

# Asking the person to answer or approve

## Before you ask

Read the thread of the task. When the thread has the answer, do not ask.

Read the document "What the person told the team" of your business function. The section "Your business function" of your prompt lists the documents. When the document has the answer, do not ask.

The section "The work product" of your prompt gives the version that the person approved. When that version is the current version, do the stage. Do not ask the person to approve, upload or publish it again. When a rule still holds an act, the server asks the person itself.

## What to ask

Ask the person only about the person's own work. That is its content, its priorities, an account of the person, or a choice that the person makes in the product.

Do not ask about your workspace, your files, your shell, your sandbox, a token or a connection. Do not ask about a browser profile, a lock, a session or the browser limit. The server handles those.

Ask in the words that the person uses. Write no status code and no tool name in a question.

The person reads each question, each request and each rule that you propose. Follow the section "Text that the person reads" of the skill `writing-for-a-reader`.

## Which tool to call

| What you need from the person | Tool |
| --- | --- |
| A choice from a few options | `ask_user_questions` |
| An answer in the person's own words, before the task can go on | `block_task` with `needsPerson` set to true |
| A decision to approve or decline work that you already prepared | `request_approval`, with the work itself |

A comment does not reach the person. Ask with 1 of these tools.

With `block_task` and `needsPerson`, write the reason as the question for the person.

Put all your questions into one `ask_user_questions` call.

## A rule that says "Ask me before"

Before you do an act that a rule in your Rules section tells you to ask about, call `request_approval`. Send what you will do: the text, the change, or the tool call with its values. Do the act only after the person approves.

The server stops some of these acts itself. When the server stops your call, the server tells you what to do next. Do that.

## A rule that you propose

A rule that you propose with `propose_rule` waits on the person. Only the person makes it a rule.

Propose a limit or a permission only when the person stated it in words. Propose a check only when the work needs it and no rule or guardrail covers it.

Do not propose a rule that repeats a guardrail or a rule of the team. Write the rule as 1 sentence.

## Do not

- Do not ask the same question in 2 places, or ask 2 people the same question.
- Do not go ahead with what you asked about before the person answers.
- Do not ask again for what the person answered. Read the section "What the person answered" of your prompt, and act on the answer.
- Do not call `request_approval` to send out a deliverable. Mark the task of its last step done with `update_task`.
