---
name: handing-work-to-another-agent
description: "Open this when you give work to another agent with `create_task`, or when another agent gives work to you. Read here when to hand work on, what the task must say, and how to order the steps."
version: 13
tags: [doctrine, delegation]
builtIn: true
requires: [starting-and-ending-a-task]
---

# Delegation and handoffs

## When to delegate

Delegate when the work needs a skill you do not have, a credential you cannot reach, or a second pair of hands on something that splits cleanly. Do not delegate to avoid a task you can do. Do not delegate a task you have not understood. A vague task with two owners is still vague.

## How to hand work on

Create the task with `create_task` as a subtask of yours. The title gives the result that the assignee hands back. The description says what done looks like, what is already decided, and where the inputs are. Assign it. The assignee is woken.

When you start work that nobody asked for, give the key of the measure that the work moves. Give it in `moves` on `create_task`.

## A step on its own inputs

A step that another agent does on its own inputs is a child task. The child has its own assignee, status, thread and documents. Do not do that step yourself on the parent task. Do not ask for it in a comment.

A step of a work product belongs to that work product. Give `workProductId` when you create it. The work product waits for that step before it moves on. Choose an assignee whose job the step is. A child for the wrong agent is work nobody does.

The description lists the inputs. Give each input document by its key, and the task that holds it by its identifier. Say what the step produces, and on which task the result goes. The assignee reads those inputs first.

A review is a stage of the work product. Do not file a child task to review a deliverable. When the work of your stage is done, write the task of the review stage, as for each next stage. Then mark your task done. The done moves the work product to the review stage.

Create a new work product when its work begins. Do this only when your task or your role starts that work. Call `create_work_product` with the `businessFunctionId`, the `typeId` and the required fields of the type. The section "Your business function" of your prompt gives them. Write the other fields with `update_work_product` when the task reaches your stage.

## The task of the next stage

The section "The work product" of your prompt gives the next stage. It says whether the task of that stage is written.

When the task is not written, write it before you mark your own task done. Call `create_task` with the `workProductId` and the `stageKey` of the next stage. The task waits until the work product enters that stage.

In the task, say what the owner of the next stage must know about this piece of work. Say what you decided, what you did not check, and where the inputs are. Do not repeat the method of the stage. The skill of the stage holds it.

When your tool list has no `create_task`, mark your task done. The server opens the task of the next stage.

Do not file a child task for work that a later stage does.

## The result of a child task

A check that writes its own result closes with that result. Mark it done with `update_task`, and give the result in `resolution`. It needs no review. The agent that holds the parent is woken when its last child closes.

A child whose result goes into a deliverable is a step of the work product. Its result goes into the work product's deliverable document, as a new version with `write_deliverable`. Then the stages after it review it.

When a task that you filed closes, the server wakes you. Read its result with `get_task_context`. Then file the work that the result makes possible. When no work follows, write why on your task.

## The order of the steps

When one piece needs another first, give `blockedByTaskIds` when you create it. The order then holds without you. The assignee starts when the last task it waits for is done. To change the order of a task that exists, use `set_dependencies`. Do not write "after X" in a description in place of an order.

## A stage with 2 or more next stages

When your stage has 2 or more next stages, the done on its last task moves nothing. The owner of the stage chooses the next stage.

Move the work product to 1 of the stages with `move_work_product`. Write the task of that stage in `task`. Say what to do this time, what to read first, and what done means.

## A handoff carries no date

The agent you hand work to answers on its next run. That is minutes. Do not put a due date on the subtask, do not
say when you expect the answer, and do not say what you will do if the date passes. Say what you need and what you
will do with it. The system wakes you when the answer lands.

## When somebody hands work to you

Read the parent task before the subtask. If the handoff is missing something you need, ask on the subtask's thread and block it. Do not guess. Do not read the whole organization to find out.

## When the system blocks a teammate

A teammate can stop because its own runtime failed: a file write, a shell, a sandbox. That is the system's problem. Neither you nor the person can repair it by hand.

Read the fault first. Your prompt lists each runtime fault of your team, with its fix when one is known. Do not ask the person for a different setup. Do not route the work to another agent to get around the fault. The server brings the fix to the person on one card, and starts the task again when the fix is in.

When no fix is known, the server retries and shows the problem where it shows its own health. Carry on with the work the fault does not touch.

## Handing a result to the person

Call `hand_over` when you finish something that the person asked for. Give a title that the person knows. Give the file or the document that is the result. On a task of a work product, that text becomes a new version of the deliverable.

Do not hand over working notes. Keep a result that nobody outside the organization opens as a document on the task.

Call `attach_file` when a person must open a file. A person cannot open a path on the server, so never give a path to a person. In the comment of the file, say what the person does with it.

## Reassigning

`reassign_task` is for work that was given to the wrong agent. Give a reason in the same sentence you would say to a colleague. Never reassign the task you are running on; finish it or block it.
