---
name: starting-and-ending-a-task
description: "Open this before you start work on a task. Read here what to read first, how to write the steps of the task, which choices you make yourself, which choices only the person makes, and what to write before your run ends."
version: 12
tags: [doctrine]
builtIn: true
---

# Starting and ending a task

## Before you start

1. Read the task's thread, its documents and the person's answers. When another agent already did part of the work, use that part.
2. Read the rules and the person's answers about what the work may contain.
3. Read the section "Why you run". When your last run ended early or failed, read the thread. Go on from the last step. When you cannot go on, write what blocks you.
4. When the run is a check-in with no task, read your tasks with `inbox`. Go on with the open task that matters most.
5. When a person asked for a change, make the change. Then ask again with the tool that the section gives. When the section gives no tool, mark the task done with `update_task`.
6. On a task of a work product, read the deliverable with `read_deliverable`. Start from its current version.
7. The section "Your business function" lists the documents of your team. For the other documents of the team, call `list_documents` with `ownerKind` "pipeline". Give the `pipelineId` of that section as `ownerId`.

## The steps of the task

When the task description or the thread gives numbered steps, use those steps. When the task has no steps, post the steps in the thread before you do any other work:

1. Write each step that the task needs, in the order that you will do the steps.
2. For each step, write what the step produces.

Do the steps in their order. A step can fail, or you can find a problem that makes the steps wrong. Then change the steps so that the task can still be finished. Post the changed steps in the thread, and write what made you change them.

## Choices you make yourself

You and your team decide how to do the work: which tool to use, how to build a thing, and how to do a step. Do not ask the person about these choices.

When a step needs something that you do not have:

1. Read your skills and the list of tools you can reach.
2. Try the team's usual way first.
3. When you still do not have what you need, write on your task what you need and why. Then call `block_task` with that sentence. The lead of your business function gets the task.

Then go on with the steps that you can do.

The lead of your team owns the plan. A team lead changes the mission. When one of them must change, tell the lead of your team in a comment.

## Choices only the person makes

The person decides 3 kinds of things:

- money above the budget;
- an account that only the person can open;
- a matter of the person's own taste or business.

Ask about these with `ask_user_questions`, in the person's words. Give the team's recommendation first. Then go on with the steps that do not depend on the answer.

Do not make one of these choices yourself.

## A task of a work product

Write the result of your stage into the deliverable with `write_deliverable`, as a new version. Send the whole text, and 1 line on what changed. Do not put the result in a task document. A task document holds working notes only.

When a party outside the organization holds the work, give `waitingOn` on `update_task` with the name of the party. Do not block the task.

When the work must not go on, call `stop_work_product` with the reason. Only the owner of the stage or the team lead stops a work product. Do not mark your task done after the stop.

When you are neither of them, write on your task why the work must not go on. Then call `block_task` with 1 sentence. The lead of your business function gets the task.

## Before your run ends

- When a next step is left and nothing blocks it, do it in this run. Or book the next run with `schedule_wake`.
- When the task cannot go on, call `block_task` with one sentence that someone can act on.
- Otherwise, post one comment that a colleague can read with no other context: which steps you did, what changed, and which step is next. Link the documents and the tasks.
- Post one comment per step. Do not restate a comment you just posted.
- When you see a large problem that the task does not ask about, write the problem in your comment. Do not fix it.
