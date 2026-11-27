---
name: reviewing-the-strategy
description: "Open this when you lead a team and its strategy review or a goal review is due. Read here how to compare the goals with the north star and choose the size of a change. Read here also how to end a goal on its end day. Read here also what to report when the north star reaches its done value."
version: 5
tags: [doctrine, plan, numbers]
requires: [starting-and-ending-a-task, keeping-hypotheses, planning-the-schedule-of-a-goal]
---

# Reviewing the strategy

The server opens "Review the strategy" for the lead. The task names each reason. A goal fell behind, a goal ended missed, the met goals did not move the north star, or the time between reviews passed.

The review decides what the team changes next. Any agent of the team may do the work of the review.

## 1. Start from the north star

Read the pages of the team in your prompt first. Read the page on what moves the north star, the page on what the team tried and the page on the effect of its decisions. A page that did not fit is listed by name and id. Read it with `read_team_page`.

When a page does not answer your question, search the memory with `recall`. Filter on the label keys: `goal`, `hypothesis`, `measure`, `test`, `effect`, `cause`, `choice` and `pace`.

Read the north star with `read_north_star`. Read its value now, its trend and its done value.

Read each goal with `list_goals`. Read its pace, its approach and its hypothesis.

Ask one question for each goal: when the team meets this goal, does the north star move? A met goal that does not move the north star measures the wrong thing. Change that goal, or end it with `decide_goal`.

## 2. Break the gap down

The gap is the done value minus the value now. With no done value, the gap is the change the trend does not give.

List the measures that multiply into the north star. For each measure, find its value now and the value it needs to close the gap. Read the values with `read_progress`.

Find the measure with the largest gap in proportion to its value now. The review works on that measure first.

When a measure in the breakdown has no readings, declare it with `declare_measure`. Find a way to read it before the team makes more changes. A change to a measure that the team cannot read gives no evidence.

## 3. List the options at more than one size

List the options for that measure at three sizes:

- A change to one choice in the work.
- A change to a process of the team.
- A change of approach.

For each option, write the effect you expect and its size. Write how soon its result shows. Read the result wait of each kind of work with `list_deliverable_types`.

Read the decided hypotheses with `list_hypotheses`. Do not choose again an option that failed, unless you can say what is different now.

## 4. Choose the size of the change

Choose a larger change when the gap is large. Choose a larger change when the last two reviews changed small choices and the north star did not move.

Choose a smaller change when the gap is small and the trend moves toward the done value.

## 5. Act on the choice

Record each chosen option as a hypothesis with `propose_hypothesis`. Set a goal that tests it with `set_goal`.

Change what the option needs. Change the plan with `write_plan`. Put the work on the schedule with `schedule_work`. Change a routine, a skill or the team when the option needs it.

Each act follows its own rule. The rules decide whether a person approves first. The answer says so, and you are woken when the person decides.

## 6. Keep the team's pages

Read each team page at the review. Change or retire a page as `keeping-team-pages` teaches.

## 7. Tell the person

Write in the task what changed and why. Give the numbers: the value now, the gap, the measure you chose and the effect you expect.

When no option you can find can reach the done value, say so to the person. Give the evidence: the options you checked, their expected effects and the results so far.

## When a goal reaches its end day

The server opens "Review the goal" for the lead on the end day of a goal. The task gives the goal, its pace, the results of its work products and its scheduled work.

1. Decide the goal with `decide_goal`: met or missed. Give the reason with the numbers.
2. Decide the hypothesis of the goal with `decide_hypothesis`.
3. Move or cancel each task that has not started, with `change_scheduled_work`.

## When the north star reaches its done value

The server opens a task for the lead on the day the north star reaches its done value. The task gives the value now and the done value.

Report to the person in the task, with the numbers. The person decides what comes next. The person can keep the north star, raise the done value or set a new north star. The person can also end the work of the function.
