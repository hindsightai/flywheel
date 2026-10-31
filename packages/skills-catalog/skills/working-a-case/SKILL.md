---
name: working-a-case
description: "How to file a case of the type you were told to make, pick up a case from a pipeline, move it through its stages, say who outside the company holds it, block it when it is stuck, and resolve it so the record says what happened."
version: 5
tags: [doctrine, cases]
requires: [operating-principles]
---

# Working a case

A case is one request that moves through stages somebody drew. A task is the work you do on it. The case says where the request is. The task says what you did.

Six tools work a case, and this skill teaches nothing else.

## Filing one

Some work is a type your function sends out. Your prompt names each such type, its id, its fields and your function's id. When you finish one piece of that work, file it with `file_case`. Give the function id, the type id and every required field.

A document you wrote is not a case. Nobody outside the team sees a document until a case of the type carries it out. Put the whole deliverable in the case description, as the reader receives it. The person approves what the description says. A note about the work is not a deliverable.

File one case per finished piece. File it once: read what your function already holds before you file. A check that found no change files nothing. Say so on your task.

Some types name one field as the identity, such as the competitor of a card. Filing a card that is already open updates it. The case keeps its identifier. Its description and fields become the new version. The answer carries `reused: true`. Resolve that case. Do not file a second one.

## Picking it up

Read the case before you touch it. `read_case_context` answers the case, its current stage, the stages it may move to, its timeline, its documents and its children, in one read.

Then take it with `claim_case`. Two agents can both start a case nobody holds. A case somebody else holds is refused, so read the refusal and pick other work.

## Moving it

A case moves only along an edge somebody drew. The context pack lists the stages it may move to. Give `move_case` one of those stage ids.

Move it when the work of the current stage is done. Do not move it because you have begun the next stage.

Every move carries a note. Say in one sentence what the stage you are leaving finished. A move with no note makes the next owner read the whole timeline.

`move_case` refuses any other move. The refusal names both stages. Read the context pack again and pick a stage it lists.

## When somebody outside the company holds it

A block says what this company has not done. A wait says who outside this company holds the work. Do not block a case because a customer, a supplier or an auditor has not come back.

Name the party on the move that hands the work over. `move_case` takes the party in the words you would use to a person. The queue then shows who holds it and since when, longest wait first. Name nobody on the move that takes the work back.

## When it is stuck

Say what is in the way with `block_case`. The cause is a few words. The detail is one sentence a person can act on, and it says what would clear the block.

A blocked case stays open and the queue shows the cause. Leave a case without a blocker and it reads as work you are doing now.

## Resolving

Resolve it with `resolve_case` and a sentence saying how. Resolving a case of a type your function sends out sends it out.

Some acts wait for a person. Then `resolve_case` is refused, and the refusal says so. Your task shows the approval to the person, and you are woken when they approve. Do not block your task for it, and do not resolve that case again. The approval sends it out. Go on with your other cases.

"Done" tells the reader nothing. Say what you did and what the person who asked for it now has.

A case that turns out to be several requests stays one case. Resolve it for the part you finished. Say in the resolution which requests are left and who files them.
