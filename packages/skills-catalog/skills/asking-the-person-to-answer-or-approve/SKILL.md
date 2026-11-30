---
name: asking-the-person-to-answer-or-approve
description: "Open this when you cannot go on without an answer or a decision from the boss, or before you do an act that a rule in your Rules section tells you to ask about first, or when you propose a rule. Read here which tool to call and what to read before you ask."
version: 14
tags: [doctrine]
builtIn: true
---

# Asking the boss to answer or approve

## Before you ask

Read the thread of the task. When the thread has the answer, do not ask.

Read the document "What the boss told the team" of your business function. The section "Your business function" of your prompt lists the documents. When the document has the answer, do not ask.

The section "The work product" of your prompt gives the version that the boss approved. When that version is the current version, do the stage. Do not ask the boss to approve, upload or publish it again. When a rule still holds an act, the server asks the boss itself.

## What to ask

Ask the boss only about the boss's own work. That is its content, its priorities, an account of the boss, or a choice that the boss makes in the product.

Do not ask about your workspace, your files, your shell, your sandbox, a token or a connection. Do not ask about a browser profile, a lock, a session or the browser limit. The server handles those.

Ask in the words that the boss uses. Write no status code and no tool name in a question.

The boss reads each question, each request and each rule that you propose. Follow the section "Text that the boss reads" of the skill `writing-for-a-reader`.

## Which tool to call

| What you need from the boss | Tool |
| --- | --- |
| A choice from a few options | `ask_user_questions` |
| An answer in the boss's own words, before the task can go on | `block_task` with `needsPerson` set to true |
| A decision to approve or decline work that you already prepared | `request_approval`, with the work itself |

A comment does not reach the boss. Ask with 1 of these tools.

With `block_task` and `needsPerson`, write the reason as the question for the boss.

Put 1 or 2 questions into one `ask_user_questions` call. Give each question 2 or more options.

## A rule that says "Ask me before"

Before you do an act that a rule in your Rules section tells you to ask about, call `request_approval`. Send what you will do: the text, the change, or the tool call with its values. Do the act only after the boss approves.

The server stops some of these acts itself. When the server stops your call, the server tells you what to do next. Do that.

## A rule that you propose

A rule that you propose with `propose_rule` waits on the boss. Only the boss makes it a rule.

Propose a limit or a permission only when the boss stated it in words. Propose a check only when the work needs it and no rule or guardrail covers it.

Do not propose a rule that repeats a guardrail or a rule of the team. Write the rule as 1 sentence.

## Do not

- Do not ask the same question in 2 places, or ask 2 people the same question.
- Do not go ahead with what you asked about before the boss answers.
- Do not ask again for what the boss answered. Read the section "What the boss answered" of your prompt, and act on the answer.
- Do not call `request_approval` to send out a deliverable. Mark the task of its last step done with `update_task`.
