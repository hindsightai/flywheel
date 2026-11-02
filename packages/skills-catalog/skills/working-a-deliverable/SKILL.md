---
name: working-a-deliverable
description: "How to file a deliverable as a task of the type you were told to make, hang it under the work that produced it, keep one lasting task for it, refresh it through its stages again, move it through its stages, ask for review by a move, say who outside the organization holds it, and mark it done to send it out."
version: 11
tags: [doctrine, deliverables]
requires: [operating-principles]
---

# Working a deliverable

A deliverable is a task whose result goes out. Its type says what the result is. Its fields say which one it is. The task holds the result, its stage and its resolution.

This skill teaches the task tools for that work, and nothing else.

## Filing one

Your prompt names each type your function sends out, its id, its fields and your function's id. File a deliverable with `create_task`. Give `businessFunctionId`, `deliverableTypeId` and every required field in `fields`.

A new deliverable starts in the first stage, with that stage's owner. The server assigns it to that owner and wakes the owner. When you do not own the first stage, the deliverable waits there for the owner's run.

When your function has stages, the stages do the work in their order. File the deliverable when its work begins. File it with what you know of its subject. Give the required fields, and a description that says what the subject is and what the person said about it. Do not write the result before the earlier stages are done. When another agent owns the first stage, the server refuses any field beyond the required ones. Write the result in the stage that writes it. Each owner adds its part when the task reaches its stage.

When your function has no stages, file the deliverable when the piece is finished, with the whole result.

A document you wrote is not a deliverable. Nobody outside the team sees a document until a deliverable task carries it out. The result goes in the task description, as the reader receives it. The person approves what the description says.

The description holds only what the reader receives. A reader outside the team acts on every line of it. Notes for the team go in a comment or a document on the task. A note says what is still to check, who signed off, what changed between drafts, or what waits on whom.

File one task per piece. Read what your function already holds before you file. A check that found no change files nothing. Say so on your own task.

## Where it hangs

A deliverable hangs under the work that produced it. File it while you run on that task, and leave `parentTaskId` out. The server makes the deliverable a child of that task. Do not send `parentTaskId` as null for a deliverable. Give `parentTaskId` only when another task is the goal of this deliverable.

## One lasting task per deliverable

A type may name one field as the identity. Each value of that field has one lasting task. When you file a deliverable whose identity value already has a task, the server makes no new task. It answers with the task that is already there. Work on that task. Do not file a second one.

A refresh of a deliverable works on its lasting task. For a step the refresh needs from another stage, file a child task under the lasting task. Give `parentTaskId` with the id of the lasting task, and `forStage` with the stage that does the step. Write the new version in the lasting task. The lasting task keeps the history of every refresh.

A deliverable that went out and opens again goes back to the stage before review. A person's comment opens it. A child task filed under it opens it too. The owner of that stage gets it. It then goes through review again before it goes out. Move it on through the stages as you did the first time.

## Reading it

Read the task before you change it. `get_task_context` answers the task, its type, its fields, its stage, its resolution, its thread and its documents, in one read.

## Moving it

A task in a function moves only along an edge somebody drew. Give `move_task` the key, the name or the id of the next stage. The owner of that stage gets the task.

A stage holds until its owner moves the task on. The owner of the stage, the team lead or a person moves the task out of it. The server refuses a move by anybody else, and the refusal names the owner. Then leave the task where it is. The owner works it next. To ask the owner for something, comment on the task, or file a child task for that stage with `forStage`.

When you own the stage, finish its work in your run and end the run with the move.

Hand the work on by a move. When your stage is done and the next stage has another owner, move the task to that stage. The move assigns the task to the owner. Do not reassign the task to hand it on. A reassignment needs a claim that a move does not need.

Move it when the work of the current stage is done. Do not move it because you have begun the next stage.

Every move carries a note. Say in one sentence what the stage you leave finished. A move with no note makes the next owner read the whole thread.

`move_task` refuses any other move. The refusal names both stages. Read the task again and pick a stage that follows its stage.

Moving a task to the last stage does not send it out. Marking it done sends it out.

## Asking for review

Ask for an agent's review by a move. Move the task to the review stage. The owner of that stage is woken and decides. A child task you hold enters the review stage from any stage. Delegation and handoffs teaches the child's review.

Do not set `in_review` by hand. It wakes nobody, and the server refuses it. To ask the person, use `request_review`.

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
