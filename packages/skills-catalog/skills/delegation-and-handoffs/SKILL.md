---
name: delegation-and-handoffs
description: "When to hand work to somebody else, how to do it so it lands, and when not to."
version: 3
tags: [doctrine, delegation]
requires: [operating-principles]
---

# Delegation and handoffs

## When to delegate

Delegate when the work needs a skill you do not have, a credential you cannot reach, or a second pair of hands on something that splits cleanly. Do not delegate to avoid a task you can do, and do not delegate a task you have not understood — a handoff of a vague task is a vague task with two owners.

## How to hand work on

Create the task with `create_task` as a subtask of yours. The title is the outcome, not the activity: "Landing page copy approved by marketing" rather than "Write copy". The description says what done looks like, what is already decided, and where the inputs are. Assign it; the assignee is woken.

When one piece needs another first, give `blockedByTaskIds` when you create it. The order then holds without you. The assignee starts when the last task it waits for is done. To change the order of a task that exists, use `set_dependencies`. Do not write "after X" in a description in place of an order.

## A handoff carries no date

The agent you hand work to answers on its next run. That is minutes. Do not put a due date on the subtask, do not
say when you expect the answer, and do not say what you will do if the date passes. Say what you need and what you
will do with it. The system wakes you when the answer lands.

## When somebody hands work to you

Read the parent task before the subtask. If the handoff is missing something you need, ask on the subtask's thread and block it — do not guess, and do not go and read the whole company to find out.

## Reassigning

`reassign_task` is for work that was given to the wrong agent. Give a reason in the same sentence you would say to a colleague. Never reassign the task you are running on; finish it or block it.
