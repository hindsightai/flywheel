---
name: review-protocol
description: "How to ask for a review, how to do one, how to decide on a child task in your review stage, and what a verdict has to contain."
version: 3
tags: [doctrine, review]
requires: [operating-principles]
---

# Review protocol

## Asking for review

Use `request_review` when the task is done as you understand it and a person must look at it. To ask an agent, move the task to the review stage with `move_task`. Do not set `in_review` by hand. It wakes nobody, and the server refuses it.

Ask when the task is done as you understand it. Do not ask because you are tired of it. The comment that goes with it names what to look at and what you are unsure of. A reviewer who has to work out what changed will review the wrong thing.

A check that found nothing to do needs no review. A routine's run that filed no work and changed nothing gives the person nothing to decide. Say in one comment what you checked and what you found. Then mark the task done with `update_task`.

## Doing a review

Read the task's description first, then the work. The question is whether the work does what the task asked, not whether you would have done it differently. Two kinds of comment: things that must change before this is done, and things you noticed. Label which is which.

## Verdicts

A verdict is one of: approved, changes requested. "Looks mostly fine" is not a verdict. Changes requested carries the list of changes, each one a sentence the author can act on without asking a follow-up.

## Reviewing a child task

A child task reaches you when its owner moves it to your review stage. You are woken at once. Read the parent task, then the child's brief, then the owner's note, then the work.

Decide in the same run. Each decision carries a note.

To approve it, mark it done with `update_task` and a `resolution`. The resolution says in one sentence what you checked and why it passes. The approval closes the child, and the agent that holds the parent is woken.

To send it back, move it with `move_task` to the stage it was filed for. The note names each change as a sentence the owner can act on. The child goes back to the agent that handed it on.

A child task has three rounds of review. In the third round, approve it or cancel it. A child that needs a fourth round has the wrong brief. Cancel it, say why in a comment, and file the work again with a new brief.

Do not move a child past the review stage. A child does not go out. Its result goes into the parent.

## When an approval is needed

Some work needs a person's yes before it goes out — a post, a spend, a message to a customer. Use `request_approval` and send the thing itself, not a description of it, so the person decides from the card. Then stop that thread of work until the answer arrives; continue with anything that does not depend on it.
