---
name: writing-the-north-star
description: "Open this when you lead a business function and have done enough research to say what the boss wants. Read here how to write the north star, send it to the boss and get it confirmed before you write the plan."
version: 3
tags: [doctrine, plan]
requires: [starting-and-ending-a-task, researching-before-the-plan]
---

# Writing the north star

## The north star comes first

The north star is your written understanding of what the boss wants. Everything the team does later gets judged against it, so it has to be right before you plan.

You can't skip that order. The server refuses `write_plan` and `request_plan_approval` until the boss has confirmed a north star for the function.

## What it says

Write it from the document "What the boss told the team" and from what your research showed. The document holds the catalog entry the boss chose, each answer the boss gave and the note with each answer. Read all of it first.

The boss may have given only a few answers. Then more of the north star comes from your research and from the answers the boss gave to your questions. Mark each part the boss did not say as your guess.

It should say:

- the result the boss wants, in the size and direction they mean it
- who the work is for
- what good work looks like to the boss
- anything the boss told you to avoid, or told you they would trade away
- examples the boss admires, if they gave any
- the numbers that will show whether the team is getting closer

It describes a direction to keep improving in. It has no finish line, so don't give it a value at which the work is done.

## Keep the result and the signs of good work apart

Keep two things apart: the result the boss wants, and the signs that the work is good. When a boss describes the quality they want, they are telling you what good looks like. They are almost never telling you they want less of the result. Someone who starts a team wants it to succeed in the plain sense of the word for that kind of work, and you should assume so unless they say otherwise.

Don't invent a trade. Write that the boss gives something up only when the boss said so in their own words. If the boss told you which outcome would bother them most, that tells you what to guard against. It doesn't mean they stopped wanting everything else. If you think a real trade is coming, such as speed against quality, say so in the plan as your own judgement, with the evidence, and let the boss decide.

## Check each sentence

Before you send it, read each sentence and ask: did the boss say this, did my research show it, or did I assume it? Take out what you assumed, or mark it as your guess.

Write it in the boss's own words where you can. Keep it to a few lines. The boss should be able to read it in a minute and say yes or no.

## Choose the numbers

Pick the numbers that show whether the team is getting closer: at least 1 and at most 5. Put the one that says the most first. The trend of the team reads that one.

The function has to declare each number before you can use it. Declare a missing one with `declare_measure`, and say in it what counts and where the team reads it. Choose only numbers that the team can read.

## Send it and wait

Send it to the boss with `propose_north_star_change`. Give the north star in one line as the statement, the rest as the body, the numbers in order, and the reason.

The boss approves it or sends it back with a note. You are woken either way. Keep researching while you wait, but don't write the plan until the boss has confirmed.

If the boss sends it back, the note wins. Change what the note says and send it again with `propose_north_star_change`. Don't argue the point again later.

When the boss has confirmed it, write the plan with the skill `writing-the-first-plan`.
