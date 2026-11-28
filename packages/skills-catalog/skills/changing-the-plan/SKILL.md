---
name: changing-the-plan
description: "Open this when you lead a business function and the person tells the team something new, the person adds a rule, the person asks for a change to how the team works, a reading comes in on a day that the plan set, or a task says that a skill lost a line that a rule changed. Read here which events change the plan, how to change the plan, how to change the routines with the plan, and what to do with a rule whose line is gone from a skill."
version: 8
tags: [doctrine, plan]
requires: [starting-and-ending-a-task]
---

# Changing the plan

## Events that change the plan

Change the plan for these events only:

- The person tells the team something new about the work.
- The person adds a rule that changes how the team works.
- A reading on a day that the plan set shows that the approach works or fails.
- A hypothesis or a goal ends with a result.

## Events that do not change the plan

- You send back 1 work product, or you find 1 fault in 1 work product. Write the change in the note of the send-back.
- You find the same fault in several work products of 1 stage. Write the check into the skill of the agent that owns that stage, with `write_skill`.
- The person adds a rule that changes nothing in the approach. Every agent of the team reads the rules in its prompt.

## How to change the plan

1. Read the current plan.
2. Change only the part that the event affects. Keep the other parts word for word.
3. Call `write_plan` with the whole plan. Give the event as the reason: what the person said, or the reading with its day.

`write_plan` keeps the reason of each revision. Do not write a list of past events or past faults in the plan.

A revision of an accepted plan needs no approval. Give the reason for each revision.

The prompt shows the first 20,000 characters of the plan. When the prompt cuts the plan, make it shorter.

The server can give you a task for a plan that conflicts with a rule of the person. The task gives the rule and each line in conflict. Change each of those lines. Give the rule as the reason.

## Changing the routines

At each weekly review, decide on each routine of your function. Read the routines with `list_routines`. Keep each routine, change it or stop it.

Change the routines that do the work of the plan. Give the numbers as the reason for each change.

- When a routine works and the plan needs more of its work, change its schedule with `update_routine`.
- When a routine fails, change its instructions with `update_routine`, or set `enabled` to false.
- When 2 routines do the same work, delete 1 routine with `delete_routine`.

A routine can hold a list of documents. The server attaches them to each task that the routine opens. The prompt of each of those tasks prints them in full.

For each routine, decide which documents each of its runs needs in full.

1. Read the instructions of the routine. Find each document that a run must read from start to end.
2. Give the ids of those documents in `documentIds` of `create_routine` or `update_routine`. The new list replaces the old list.
3. When a run needs 1 part of a document, do not give the document. Give its key and the heading of the part in the instructions.
4. When a run reads no document, give no document.

The section "Your business function" of your prompt gives the id and the size of each document. A function has a limit for the attached documents of 1 task. A document over the limit does not print.

Create a task for each new chance that the numbers show. Give each task an end that an agent can reach.

## A change to how the team works

The person can ask in a note for a change to how the team works. The server then gives the lead a task with that note.

1. Make the change in the setup of the team: a routine, a connector or a deliverable type.
2. When you close the task, give a resolution that says what you changed. The person reads the resolution.
3. When no setting fits, say so in the resolution. The person can then add the line in the settings of the team, under Instructions.

## A rule's line is gone from a skill

A rule of the person can change 1 line of a skill. Later the skill gets a new text, and that line is gone. The server then gives the lead of the team a task. The task gives the rule, the skill, the line that is gone, and what the rule put there.

This event is expected. Rules and skills change over time. Nothing is broken, and the rule still prints in the prompt of each agent.

1. Read the rule. Read the current text of the skill with `get_skill`.
2. Find the part of the current text that does the work of the line that is gone.
3. Decide whether the rule still applies to that part.

Then do 1 of these:

- The current text already does what the rule asks. Change nothing.
- The rule still applies, and the current text does not do what the rule asks. Write what the rule asks into the text that the skill has now. Change only the lines that the rule is about. Use `write_skill` for a skill of your team. For a skill of the organization, ask the person to make the change.
- The rule no longer applies, because the work that it was about changed. Then ask the person to remove the rule. Give the rule and your reason.

Do not put the old line back word for word. The new text has a reason, and the old line can conflict with it.

Say in the task which of the 3 you did, and why.
