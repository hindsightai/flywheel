---
name: delegation-and-handoffs
description: "When to hand work to somebody else, how to do it so it lands, and when not to."
version: 5
tags: [doctrine, delegation]
requires: [operating-principles]
---

# Delegation and handoffs

## When to delegate

Delegate when the work needs a skill you do not have, a credential you cannot reach, or a second pair of hands on something that splits cleanly. Do not delegate to avoid a task you can do. Do not delegate a task you have not understood. A vague task with two owners is still vague.

## How to hand work on

Create the task with `create_task` as a subtask of yours. The title names the result the assignee hands back. The description says what done looks like, what is already decided, and where the inputs are. Assign it. The assignee is woken.

## A step on its own inputs

A step that another agent does on its own inputs is a child task. The child has its own assignee, status, thread and documents. Do not do that step yourself on the parent task. Do not ask for it in a comment.

Give `forStage` when a stage of your function owns that kind of work. The child then goes to the owner of that stage. Name an assignee only for work that no stage owns. A child for the wrong agent is work nobody does.

The description names the inputs. Name each input document by its key and the task that holds it by its identifier. Say what the step produces, and on which task the result goes. The assignee reads those inputs first.

A review round stays on the task as a stage. Do not file a child task to review a deliverable. Move the deliverable to the review stage.

## A child task's own review

A child task that needs review enters the review stage. When you hold the child and its step is done, move it with `move_task` to your function's review stage. Say in the note what you did and what the reviewer reads. The owner of the review stage gets the child and is woken. Do not set `in_review` by hand. It wakes nobody.

The reviewer approves the child, or sends it back to you with a note. An approval closes the child. The agent that holds the parent is woken when its last child closes. A send-back returns the child to you. Make the change the note names, then move the child to the review stage again.

A check that writes its own result closes with that result. Mark it done with `update_task`, and give the result in `resolution`. It needs no review.

Decide which kind of child you hold before you end the run. A child whose result goes into a deliverable needs review. A child that only confirms what is already there is a check.

When one piece needs another first, give `blockedByTaskIds` when you create it. The order then holds without you. The assignee starts when the last task it waits for is done. To change the order of a task that exists, use `set_dependencies`. Do not write "after X" in a description in place of an order.

## A handoff carries no date

The agent you hand work to answers on its next run. That is minutes. Do not put a due date on the subtask, do not
say when you expect the answer, and do not say what you will do if the date passes. Say what you need and what you
will do with it. The system wakes you when the answer lands.

## When somebody hands work to you

Read the parent task before the subtask. If the handoff is missing something you need, ask on the subtask's thread and block it. Do not guess. Do not read the whole organization to find out.

## Reassigning

`reassign_task` is for work that was given to the wrong agent. Give a reason in the same sentence you would say to a colleague. Never reassign the task you are running on; finish it or block it.
