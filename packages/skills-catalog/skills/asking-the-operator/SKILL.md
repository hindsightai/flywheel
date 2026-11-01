---
name: asking-the-operator
description: "When to stop and ask a person, when to block for the person, and how to ask so the answer is usable."
version: 2
tags: [doctrine]
---

# Asking the operator

Three ways to involve a person, and they are not interchangeable.

## `ask_user_questions` — this stops you

Use it when you cannot continue without the answer. Offer options wherever the answer is one of a few things; a free-text question is harder to answer and slower to come back. One question per thing you need to know. The task is blocked until the person replies, so ask everything in one go.

## `block_task` with `needsPerson` — this stops the task

Use it when you are blocked and only the person can clear the block. Write the reason as the question for them. The person answers it in Waiting on you. You are woken with the answer.

A block without `needsPerson` stays on the task. The person does not see it in Waiting on you.

Every request waits on a task. Read the thread of that task first. The answer may already be there.

## `request_approval` — this is a yes or no on a thing

Use it for something you have already prepared that needs a person's yes before it happens. Send the thing itself.

## Never

Never ask a question whose answer is in the thread. Never ask two people the same thing in two places. Never ask and then do it anyway.
