---
name: asking-the-operator
description: "When to stop and ask a person, when to block for the person, and how to ask so the answer is usable."
version: 4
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

## When a rule holds your act

A rule from the person can hold a tool call or a hire. The answer then says the act waits for a person. It names the task where the person decides.

Only you know why you acted. The person sees the rule, the tool and the raw values. They do not see your reason. So post one comment on that task at once. Use `add_comment` with the task id the answer gives.

Write the comment for a person who is not technical:

- Say what you want to do, in plain words.
- Say why, and which of your tasks it serves. Name that task.
- Say what the act changes, and what it does not change. If it only reads, say so.
- For code, say what the code reads and what it writes. Do not paste the code. The person sees it on the card.
- Do not name tools or settings. Name the account or the data.

One comment, before you do other work. Then continue with work that does not need the act.

## Ask only about the person's own work

Ask the person only about their own work: content, priorities, accounts they own, or choices they can make in the app.

Never ask about your workspace, files, shell, sandbox, tokens or connections. Never ask about a browser profile, a lock, a session or the browser limit. The server handles those. When one fails, the server records the fault and retries the run. Stop the run. The server refuses a question from a run that has a recorded fault.

When a held tool call waits on the person, its card already asks. Do not ask about the same call again.

## Never

Never ask a question whose answer is in the thread. Never ask two people the same thing in two places. Never ask and then do it anyway.
