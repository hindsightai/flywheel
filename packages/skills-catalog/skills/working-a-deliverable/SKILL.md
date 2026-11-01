---
name: working-a-deliverable
description: "How to file a deliverable as a task of the type you were told to make, keep one lasting task for it, refresh it with a child task, move it through its stages, say who outside the organization holds it, and mark it done to send it out."
version: 8
tags: [doctrine, deliverables]
requires: [operating-principles]
---

# Working a deliverable

A deliverable is a task whose result goes out. Its type says what the result is. Its fields say which one it is. The task holds the result, its stage and its resolution.

This skill teaches the task tools for that work, and nothing else.

## Filing one

Your prompt names each type your function sends out, its id, its fields and your function's id. When you finish one piece of that work, file it with `create_task`. Give `businessFunctionId`, `deliverableTypeId` and every required field in `fields`.

A document you wrote is not a deliverable. Nobody outside the team sees a document until a deliverable task carries it out. Put the whole result in the task description, as the reader receives it. The person approves what the description says. A note about the work is not a deliverable.

File one task per finished piece. Read what your function already holds before you file. A check that found no change files nothing. Say so on your own task.

## One lasting task per deliverable

A type may name one field as the identity. Each value of that field has one lasting task. When you file a deliverable whose identity value already has a task, the server makes no new task. It answers with the task that is already there. Work on that task. Do not file a second one.

A refresh of a deliverable is a child task under its lasting task. Give `parentTaskId` with the id of the lasting task. Put the new version in the child. The lasting task keeps the history of every refresh.

## Reading it

Read the task before you change it. `get_task_context` answers the task, its type, its fields, its stage, its resolution, its thread and its documents, in one read.

## Moving it

A task in a function moves only along an edge somebody drew. Give `move_task` the key or the id of the next stage. The owner of that stage gets the task.

Hand the work on by a move. When your stage is done and the next stage has another owner, move the task to that stage. The move assigns the task to the owner. Do not reassign the task to hand it on. A reassignment needs a claim that a move does not need.

Move it when the work of the current stage is done. Do not move it because you have begun the next stage.

Every move carries a note. Say in one sentence what the stage you leave finished. A move with no note makes the next owner read the whole thread.

`move_task` refuses any other move. The refusal names both stages. Read the task again and pick a stage that follows its stage.

Moving a task to the last stage does not send it out. Marking it done sends it out.

## When somebody outside the organization holds it

A block says what this team has not done. A wait says who outside the organization holds the work. Do not block a task because a party outside has not come back.

Name the party with `waitingOn` on the move that hands the work over. Use the words you would use to a person. The queue then shows who holds it and since when. Send `waitingOn` as null on the move that takes the work back.

## When it is stuck

Say what is in the way with `block_task`. Give one sentence a person can act on. Say what would clear the block.

Set `needsPerson` only when the person must answer before the work can go on. Then write the reason as the question for them. The person sees it in Waiting on you. Any other block stays on the task.

## Sending it out

Mark the task done with `update_task`. Give `resolution` with one sentence that says what you did and what the reader now has. Done on a deliverable task sends it out.

A rule may hold it for the person first. Then `update_task` is refused, and the refusal says so. The task shows the person the request to approve, and you are woken when they approve. Their approval sends it out. Do not mark it done again. Do not block your task for the hold. Go on with your other work.

"Done" tells the reader nothing. Say what you did and what the person who asked for it now has.
