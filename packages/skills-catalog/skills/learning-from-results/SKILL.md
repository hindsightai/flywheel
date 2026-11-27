---
name: learning-from-results
description: "Open this when your team reviews the results of the deliverables it sent out, or before it changes how it works. Read here how to read the result of each deliverable, how to find what explains a number far from the median, and how to change the skills, routines or plan from what you find, with the hypothesis, goal or test behind each change."
version: 11
tags: [doctrine, numbers, memory]
builtIn: true
requires: [starting-and-ending-a-task, memory-protocol, metrics-and-ledger]
---

# Learning from results

Each deliverable your team sends out gets a number. This skill teaches how the team learns from those numbers.

Follow it in each results review. Follow it before each change to how the team works.

## 1. Read a deliverable after its number settles

A number moves for some days after a deliverable goes out. The number of a deliverable read too early depends on its age.

Your function's routine says how many days a deliverable needs to settle. Read only the deliverables that settled since the last review.

Find the deliverables with `list_work_products`. Each one gives its newest readings. Read all the readings of one deliverable with `get_work_product`.

A settled deliverable with no reading has no result yet. Read its number and record it with `record_reading`. Give the deliverable's work product.

The server compares each reading with the same number of other deliverables of the type at the same age. The memory of the reading gives the baseline, the count of deliverables and the middle half. Use that comparison. Do not work out a median of your own for one deliverable.

When the server gives you a task that starts with "Read the result of", do this.

Record one reading for each measure, with the `workProductId`. Read each number of the function that applies to this work product. Record each one with `record_reading`. Give the `workProductId` of the task and `readAt`, the time the number was true.

When the function declares no number yet, record the numbers its plan names.

When a reading is above or below the middle half, record a look-back with `record_lookback` and the `workProductId`.

## 2. Pick the deliverables far from the median

Read the team's numbers with `read_progress`. Find the median of each number over the settled deliverables.

Look at how much the number moves from deliverable to deliverable. That spread is the noise of your function.

Pick the deliverables far above the median and the deliverables far below it. Far means far compared with that spread.

Leave the deliverables near the median. A deliverable near the median teaches nothing.

## 3. Take one deliverable apart

Open the deliverable itself with `read_deliverable`. A summary leaves out the parts that explain the number.

Name each part of the deliverable. Name the choices on its work product.

Find the point in the deliverable where a number changed, when your numbers show one. Say what the deliverable does at that point.

Compare the deliverable with a deliverable on the other side of the median. Name the parts that differ.

## 4. Record a look-back on each deliverable

Call `record_lookback` with the deliverable's `workProductId`. Give `measureKey` for the number you explain.

Give `parts`: the parts that explain the number, and the point where it changed. Give `nextTime`: what the team does next time.

The server adds the readings with their dates and the team's median. It tags the memory with the side of the median.

Record one look-back for each deliverable you took apart. Record it also when the cause is unclear. Say then what you checked.

When the server wakes you to look back on 1 deliverable, do this.

Answer three questions about your own work. Read the thread first.

1. What went wrong?
2. Why did it go wrong?
3. What will you do differently next time?

Call `record_lookback` with `whatWentWrong`, `why` and `nextTime`. Give the facts: what the person or the reviewer asked for, and what you did.

Is the lesson a better way to do your part? Then change your charter too, and put the reason in the summary.

Another agent or the server can stop or refuse the work. Their words are not the person's words. Do not record them as a rule from the person.

When the work stopped, do not change the task. When somebody refused to send the work out, record the look-back first. Then do what the thread of the task asks. When the work is done and it went out, do not change the task.

A reflection task gives the trace of your runs on 1 work product. Write at most three items. Each item is one of these two.

- One tool, the mistake you made with it, and what to do in its place.
- One thing to do differently the next time you do this kind of work.

An item about speed only is allowed.

Use `record_reflection` only on a reflection task. Put correctness first. Write an item only when the trace or the person's words support it. Then close the task with `update_task`.

## 5. Judge whether the finding is real

A finding is real when the difference is larger than the noise. Compare the difference with how much the number moves from deliverable to deliverable.

Ask this question: does the same part explain the result of more than one deliverable? A part that appears on one deliverable only can be chance.

Ask a second question: is there a different cause? A deliverable can differ in its time, its subject or its age. Rule each one out.

A finding from readings is a hypothesis until it has 5 deliverables on each side.

You judge. Write in the reason why you judge the finding real.

Cite the deliverables and the figures in the reason. Give the median, the readings and the dates.

When you judge the finding is noise, change nothing. Say so in the review. The look-backs keep the finding for the next review.

## 6. Search the memory before you change

Search the team's memory with `recall` before you change a skill, a routine or the plan.

Search for the thing you will change. Search for the earlier results of the same part. Give the tag `kind:result` or `kind:experiment` to narrow the search.

When the team already tried the change and it lost, do not make it again. When a test of it is still open, wait for the test.

## 7. Change the smallest thing that holds the finding

Your charter is yours. When you learn a better way to do your part, change it and give the reason.

To change it, call `upsert_document` with `ownerKind` "agent", key "charter" and title "Charter". Send the whole new body. Put the reason in the summary.

When the prompt cuts your charter, shorten it.

Change one thing for each finding. Then the next result tells you which change caused it.

Change a skill when the method is wrong. Use `write_skill`. Change the step of the method that the finding is about.

Read `list_skills` before you write a skill. Change the skill that holds the method before you add a new skill.

Read the current version with `get_skill` before you write a new one.

Change a routine when the timing or the order is wrong. Use `update_routine`.

Change the plan when the strategy is wrong. Use `write_plan`.

When one fault comes back, change the skill step or the routine that let the fault through. Say which line you changed.

Give the reason with each change. Cite the look-backs, the deliverables and the figures.

Link each change to the hypothesis, the goal or the test it comes from. `write_skill`, `update_routine`, `write_plan` and `hire_agent` each take `hypothesisId`, `goalId` and `experimentId`. Give the id of each one that is a reason for the change.

The person sees each linked change under "Decisions from results". The change of the north star's measure after it shows there too.

When no hypothesis states the belief behind a change, propose one with `propose_hypothesis` first. Then link the change to it.

Leave the ids out only when no hypothesis, goal or test is a reason for the change.

## 8. Test the change

When your function tests, start a test of the change with `start_experiment`. Give half the new work each value. Leave everything else the same. Follow the testing-two-values-of-a-choice skill.

When your function does not test, compare the next settled deliverables with the median before the change.

Read the result of the test before you change the same thing again. Two changes to one thing at once hide the cause of the result.
