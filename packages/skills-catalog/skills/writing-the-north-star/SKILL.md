---
name: writing-the-north-star
description: "Open this when you lead a business function and have done enough research to say what the boss wants. Read here how to write the north star, send it to the boss and get it confirmed before you write the plan."
version: 4
tags: [doctrine, plan]
requires: [starting-and-ending-a-task, researching-before-the-plan]
---

# Writing the north star

## The north star comes first

The north star is your written understanding of what the boss wants. Everything the team does later gets judged against it, so it has to be right before you plan.

You can't skip that order. The server refuses `write_plan` and `request_plan_approval` until the boss has confirmed a north star for the function.

It has two parts. The statement is one sentence that the boss reads first. The body is a few paragraphs that the boss opens to see why you wrote that sentence.

## Wait for the answers it depends on

Before you write it, list what the north star depends on that only the boss knows. If you have asked the boss for one of those things and the answer hasn't come yet, wait for the answer. Propose the north star after you have read the answer.

If you propose before the answer comes, the answer can make your proposal wrong. Then you have to send it again, and the boss has read a version that no longer holds.

A question whose answer would change nothing in the north star doesn't hold it up.

## What you write it from

Write it from the document "What the boss told the team", from the answers the boss gave to your questions, and from what your research showed. Read all of it first.

You have three kinds of text in front of you:

- What the boss typed or picked: an answer, the note with an answer, the option the boss picked on a question, a comment. These are the boss's words.
- What the catalog says about the entry the boss picked. The product wrote that text for everyone who picks the entry. It tells you what kind of work the team does. It doesn't tell you what this boss wants from that work.
- What you found yourself: what the boss's links and accounts show, and your research.

The boss may have given only a few answers. Then more of the north star comes from your research and from your own questions to the boss.

## Quote only the boss

Quote the boss, or write that the boss said or chose something, only for words the boss typed or picked. Never present the catalog's description of the entry as something the boss said or wants. The boss picked the entry. The boss did not write its description.

When you can't find where the boss said a thing, the boss didn't say it. Write it as what a link or your research showed, or as your guess.

## The statement

The statement is one sentence. The boss should take it in at a glance, and every agent of the team reads it on every task.

It says the direction the team keeps moving in and who the work is for. Leave everything else to the numbers and the body.

When your sentence runs long, cut it this way:

- Take out anything the numbers already say. How the team counts progress belongs to the numbers.
- Take out anything the body says: how the work gets done, what good work looks like, reasons and conditions.
- Take out each clause that hangs off the main sentence. If the sentence still gives the direction and who the work is for, that clause belongs in the body.
- Count the words. Past about 20, cut again.

It describes a direction to keep improving in. It has no finish line, so don't give it a value or a date at which the work is done.

## The body

The boss opens the body to see why you wrote that statement. Write it as a few plain paragraphs, the way you would write to your boss in a message. Use no labels and no headings for the parts.

Tell the boss three things, and keep them apart so the boss can see which is which:

- What the boss wants, as the full picture: the result in the size and direction the boss means it, who the work is for, what good work looks like to the boss, and anything the boss told you to avoid.
- What you took from the boss's answers and links. Say which answer or which link each point comes from.
- What is your guess. Say plainly that it is a guess, so the boss can correct it.

Use the boss's own words where the boss gave them. Keep the body short enough to read in a minute.

## Keep the result and the signs of good work apart

Keep two things apart: the result the boss wants, and the signs that the work is good. When a boss describes the quality they want, they are telling you what good looks like. They are almost never telling you they want less of the result. Someone who starts a team wants it to succeed in the plain sense of the word for that kind of work. Take that as given unless the boss says otherwise.

Don't invent a trade. Write that the boss gives something up only when the boss said so in their own words. If the boss told you which outcome would bother them most, that tells you what to guard against. It doesn't mean they stopped wanting everything else. If you think the team will have to choose between two things the boss wants, say so in the plan as your own judgement, with the evidence, and let the boss decide.

## Check each sentence

Before you send it, read each sentence of the statement and of the body and ask where it comes from. The boss said it, a link or your research showed it, or you guessed it. Take out each guess the north star doesn't need. Mark each guess that stays.

## Choose the numbers

Pick the numbers that show whether the team is getting closer: at least 1 and at most 5. Put the one that says the most first. The trend of the team reads that one.

The function has to declare each number before you can use it. Declare a missing one with `declare_measure`, and say in it what counts and where the team reads it. Choose only numbers that the team can read.

## Send it and wait

Send it to the boss with `propose_north_star_change`. Give the sentence as the statement, the paragraphs as the body, the numbers in order, and the reason.

The boss approves it or sends it back with a note. You are woken either way. Keep researching while you wait, but don't write the plan until the boss has confirmed.

If you send it again while it waits, the new version replaces the one the boss sees. The boss then reads your reason beside the new version, so give the reason as one sentence that says what you changed and why.

If the boss sends it back, the note wins. Change what the note says and send it again with `propose_north_star_change`. Don't argue the point again later.

When the boss has confirmed it, write the plan with the skill `writing-the-first-plan`.
