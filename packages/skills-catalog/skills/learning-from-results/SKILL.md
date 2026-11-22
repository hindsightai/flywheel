---
name: learning-from-results
description: "How a team reads the result of each piece of its work, finds what explains a number far from the median, and changes its skills, routines or plan from what it finds, with the hypothesis, goal or test behind each change."
version: 3
tags: [doctrine, numbers, memory]
requires: [operating-principles, memory-protocol, metrics-and-ledger]
---

# Learning from results

Each piece of work your team sends out gets a number. This skill teaches how the team learns from those numbers.

Follow it in each results review. Follow it before each change to how the team works.

## 1. Read a piece after its number settles

A number moves for some days after a piece goes out. The number of a piece read too early depends on its age.

Your function's routine says how many days a piece needs to settle. Read only the pieces that settled since the last review.

Find the pieces with `list_work_products`. Each one gives its newest readings. Read all the readings of one piece with `get_work_product`.

A settled piece with no reading has no result yet. Read its number and record it with `record_reading`. Give the piece's work product.

## 2. Pick the pieces far from the median

Read the team's numbers with `read_progress`. Find the median of each number over the settled pieces.

Look at how much the number moves from piece to piece. That spread is the noise of your function.

Pick the pieces far above the median and the pieces far below it. Far means far compared with that spread.

Leave the pieces near the median. A piece near the median teaches nothing.

## 3. Take one piece apart

Open the piece itself with `read_deliverable`. A summary leaves out the parts that explain the number.

Name each part of the piece. Name the choices on its work product.

Find the point in the piece where a number changed, when your numbers show one. Say what the piece does at that point.

Compare the piece with a piece on the other side of the median. Name the parts that differ.

## 4. Record a look-back on each piece

Call `record_lookback` with the piece's `workProductId`. Give `measureKey` for the number you explain.

Give `parts`: the parts that explain the number, and the point where it changed. Give `nextTime`: what the team does next time.

The server adds the readings with their dates and the team's median. It tags the memory with the side of the median.

Record one look-back for each piece you took apart. Record it also when the cause is unclear. Say then what you checked.

## 5. Judge whether the finding is real

A finding is real when the difference is larger than the noise. Compare the difference with how much the number moves from piece to piece.

Ask this question: does the same part explain the result of more than one piece? A part that appears on one piece only can be chance.

Ask a second question: is there a different cause? A piece can differ in its time, its subject or its age. Rule each one out.

You judge. No rule sets how many pieces a finding needs. Write in the reason why you judge the finding real.

Cite the pieces and the figures in the reason. Give the median, the readings and the dates.

When you judge the finding is noise, change nothing. Say so in the review. The look-backs keep the finding for the next review.

## 6. Search the memory before you change

Search the team's memory with `recall` before you change a skill, a routine or the plan.

Search for the thing you will change. Search for the earlier results of the same part. Give the tag `kind:result` or `kind:experiment` to narrow the search.

When the team already tried the change and it lost, do not make it again. When a test of it is still open, wait for the test.

## 7. Change the smallest thing that holds the finding

Change one thing for each finding. Then the next result tells you which change caused it.

Change a skill when the method is wrong. Use `write_skill`. Change the step of the method that the finding is about.

Change a routine when the timing or the order is wrong. Use `update_routine`.

Change the plan when the strategy is wrong. Use `write_plan`.

When one fault comes back, change the skill step or the routine that let the fault through. Say which line you changed.

Give the reason with each change. Cite the look-backs, the pieces and the figures.

Link each change to the hypothesis, the goal or the test it comes from. `write_skill`, `update_routine`, `write_plan` and `hire_agent` each take `hypothesisId`, `goalId` and `experimentId`. Give the id of each one that is a reason for the change.

The person sees each linked change under "Decisions from results". The change of the north star's measure after it shows there too.

When no hypothesis states the belief behind a change, propose one with `propose_hypothesis` first. Then link the change to it.

Leave the ids out only when no hypothesis, goal or test is a reason for the change.

## 8. Test the change

When your function tests, start a test of the change with `start_experiment`. Follow the testing-a-strategy skill.

When your function does not test, compare the next settled pieces with the median before the change.

Read the result of the test before you change the same thing again. Two changes to one thing at once hide the cause of the result.
