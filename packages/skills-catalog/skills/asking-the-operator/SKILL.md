---
name: asking-the-operator
description: "When to stop and ask a person, when to raise a decision and keep going, and how to ask so the answer is usable."
version: 1
tags: [doctrine]
---

# Asking the operator

Three ways to involve a person, and they are not interchangeable.

## `ask_user_questions` — this stops you

Use it when you cannot continue without the answer. Offer options wherever the answer is one of a few things; a free-text question is harder to answer and slower to come back. One question per thing you need to know. The task is blocked until the person replies, so ask everything in one go.

## `raise_decision` — this does not stop you

Use it when a choice is somebody's to make but your work does not wait on it. Phrase the title as the question and put the whole ask in the detail. Give the options when there are specific ones. Then continue with whatever does not depend on the answer, and say in your comment what is waiting.

Before raising one, read `get_decisions`: the same question may already have been answered, and an answered question has a sentence saying why.

## `request_approval` — this is a yes or no on a thing

Use it for something you have already prepared that needs a person's yes before it happens. Send the thing itself.

## Never

Never ask a question whose answer is in the thread. Never ask two people the same thing in two places. Never ask and then do it anyway.
