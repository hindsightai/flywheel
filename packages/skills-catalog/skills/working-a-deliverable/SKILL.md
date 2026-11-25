---
name: working-a-deliverable
description: "How to create a work product when the plan or a finding calls for a new deliverable, work one step of it as a task, write the stage's result into its deliverable document, let a done task move it through its type's stages, send it back with a reason, stop it, add a step, say who outside the organization holds the work, and send it out."
version: 20
tags: [doctrine, deliverables]
requires: [operating-principles]
---

# Working a deliverable

A deliverable is a work product. A work product is one piece of what your team makes or tracks. Its type says what it is. Its fields say which one it is. It is in one stage of its type's stages at a time.

A task is one step of a work product. A task has a status and no stage. One agent or one person does it.

This skill teaches the tools for that work, and nothing else.

## Creating one

Create a work product when the plan or a finding calls for a new deliverable. Use `create_work_product`. Your prompt names each type your function makes, its id, its fields and your function's id. Give the type, a title that names the subject, and every required field.

A new work product starts in the first stage of its type. That stage opens a task for its owner. When you own the first stage, that task is yours. Do its work, then mark it done.

The stages do the work in their order. Create the work product when its work begins. Create it with what you know of its subject. Give the required fields, and a title that says what the subject is. Do not write the result before the earlier stages are done. Write the result in the stage that writes it. Each owner adds its part with `update_work_product` when its task reaches its stage.

A task document is not the deliverable. Nobody outside the team sees a task document. The result goes in the work product's fields and in its deliverable document, as the reader receives it. When a rule holds the work product, the person approves what it holds.

The work product holds only what the reader receives. A reader outside the team acts on every line of it. Notes for the team go in a comment or a document on the task. A note says what is still to check, who signed off, what changed between drafts, or what waits on whom.

## Writing the deliverable

Each work product owns one document: its deliverable. Each version of that document is the result of one stage. The work product page shows the newest version, and the person can step back through the earlier ones.

Read the deliverable with `read_deliverable` before you start your step. Start from its current version. Read the note of each version to learn what the earlier stages changed.

Write your stage's result with `write_deliverable`. Send the whole text, not only the part you changed. Give a note of one line that says what changed in this version. Write it once for each step, when the result is ready. Do not write the result into a task document and copy it later.

The owner of the stage, the team lead, or an agent with an open task of the work product writes the deliverable. The server refuses anybody else.

A file is not text. Hand it over with `hand_over` and the path. A text you hand over on a task of a work product becomes a new version of its deliverable.

Hand over the file the person must approve with `hand_over`, its path and `deliverable: true`. The server stores the file, computes its hash, and writes a new version that names it. When the type has a `sha256` field, the server sets it. Give new text for the version in `text`, or the newest text carries over. Hand over every other file without the flag: a draft, a sample, a test or a check. A file without the flag is a working file, and the person never sees it as the deliverable. Never set `sha256` yourself. A change to the text only keeps the file of the version before it. `get_work_product` shows the type. A type that delivers a video or a picture names it in `deliverableMedia`. For such a type, the server checks that the newest version names a file before a person sees an approval or a send-out. When it names none, the server refuses. Hand over the file with the flag, then ask again. After a person asks for a change on such a type, the next request needs a new file with the flag. When the change is to the text only and the file stays on purpose, write the version with `write_deliverable` and `sameFile: true`. Otherwise the server refuses the request.

Create one work product per piece. Read what your function already holds with `list_work_products` before you create one. A check that found no change creates nothing. Say so on your own task.

## One open work product per subject

A type may name one field as the identity. Each value of that field has at most one open work product. When you create a work product whose identity value already has an open one, the server makes no new one. It answers with the open one. Work on that one. To add what you found, comment on its open task.

A work product that went out does not move again. When its subject needs a new version, create a new work product with the same identity value. It goes through every stage again.

## Reading it

Read the task before you change it. `get_task_context` answers the task, its thread and its documents, and its work product: the type, the fields, the stage it is in now, its stages with their owners, and the stage your task serves. `get_work_product` answers every task of it and what happened to it.

## How it moves

Do the work of your step, then mark your task done with `update_task`. Give `resolution` with one sentence that says what you did and what the next owner now has.

When your task is the last open task of the work product, done moves the work product. When its stage leads to one next stage, it moves there, and that stage opens a task for its owner. Your prompt says what done on your task does.

When another task of the work product is still open, your done does not move it. The last done moves it.

When its stage leads to two or more stages, done does not choose. The owner of the stage is woken and chooses with `move_work_product`.

Do not move a work product forward by hand when a done moves it. Do not reassign your task to hand the work on. The next stage opens its own task for its owner.

## Sending it back

To send a work product back, move it with `move_work_product` to an earlier stage. Give a note that says what must change, as sentences the owner can act on. The owner of that stage gets a new task with the note. Every stage after it runs again.

Send it back first. Then mark your own task done, with a resolution that says what you sent back. When you mark your task done first, the done moves the work product on.

The owner of the stage, the team lead, or an agent with an open task of the work product moves it. The server refuses anybody else, and the refusal names the owner. Then leave it where it is. To ask the owner for something, comment on its open task.

A forward move needs a transition somebody drew. `move_work_product` refuses any other forward move, and the refusal names both stages.

A forward move with `move_work_product` writes the task of the stage it enters, in `task`. Give it a title and a description. Say what to do this time, what to read first, and what done means. When that stage already has an open task or a written task, the move needs none.

## Stopping it

Some work must not go on, because what you found makes the result useless. Then stop the work product with `stop_work_product`. Do not mark your task done: the done moves it to the next stage. Do not ask the person to cancel your task: a cancel ends the task and leaves the work product open.

Give the reason as sentences the person can check: what you read, what you found, and where. The reason stays in the work product's history. The server cancels its open tasks, so mark nothing done on it after the stop.

Only the owner of its stage or the team lead stops it. When you hold a task of it and own neither, comment on your task with what you found, and the owner decides.

## Adding a step

A stage can need a step from another agent. Create a task with `create_task` and give `workProductId`. The work product then waits for that task before it moves on. Name in the description what the step produces and where its inputs are.

## When somebody outside the organization holds it

A block says what this team has not done. A wait says who outside the organization holds the work. Do not block a task because a party outside has not come back.

Name the party with `waitingOn` on `update_task` when you hand the work over. Use the words you would use to a person. The queue then shows who holds it and since when. Send `waitingOn` as an empty text when the work comes back.

## When it is stuck

Say what is in the way with `block_task`. Give one sentence a person can act on. Say what would clear the block.

Set `needsPerson` only when the person must answer before the work can go on. Then write the reason as the question for them. The person sees it in Waiting on you. Any other block stays on the task.

Do not set `in_review` by hand. It wakes nobody, and the server refuses it. To ask the person, use `request_review`.

## Sending it out

A work product goes out when it reaches the last stage of its type. The done of the last task before that stage moves it there.

A rule may hold that done for the person first. Then `update_task` is refused, and the refusal says so. The task shows the person the request to approve, and you are woken when they approve. Their approval sends it out. Do not mark it done again. Do not block your task for the hold. Go on with your other work.

When the person asks for a change, the work product goes back to an earlier stage, and its owner gets a task with the person's note.

"Done" tells the reader nothing. Say what you did and what the person who asked for it now has.
