---
name: review-protocol
description: "How to ask for a review, how to do one, and what a verdict has to contain."
version: 2
tags: [doctrine, review]
requires: [operating-principles]
---

# Review protocol

## Asking for review

Use `request_review` when the task is done as you understand it, not when you are tired of it. The comment that goes with it names what to look at and what you are unsure of. A reviewer who has to work out what changed will review the wrong thing.

A check that found nothing to do needs no review. A routine's run that filed no work and changed nothing gives the person nothing to decide. Say in one comment what you checked and what you found. Then mark the task done with `update_task`.

## Doing a review

Read the task's description first, then the work. The question is whether the work does what the task asked, not whether you would have done it differently. Two kinds of comment: things that must change before this is done, and things you noticed. Label which is which.

## Verdicts

A verdict is one of: approved, changes requested. "Looks mostly fine" is not a verdict. Changes requested carries the list of changes, each one a sentence the author can act on without asking a follow-up.

## When an approval is needed

Some work needs a person's yes before it goes out — a post, a spend, a message to a customer. Use `request_approval` and send the thing itself, not a description of it, so the person decides from the card. Then stop that thread of work until the answer arrives; continue with anything that does not depend on it.
