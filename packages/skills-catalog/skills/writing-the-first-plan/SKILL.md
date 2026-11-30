---
name: writing-the-first-plan
description: "Open this when you lead a business function and work on its \"Write the plan\" task. Read here who reads the plan, which 2 parts the plan has, which records to create in place of plan text, and what to create when the plan is accepted."
version: 11
tags: [doctrine, plan]
requires: [starting-and-ending-a-task]
---

# Writing the first plan

## Research first, then the north star, then the plan

Do the research that the skill `researching-before-the-plan` teaches before you write anything.

Then write the north star with the skill `writing-the-north-star`, and send it to the boss. The server refuses the plan until the boss has confirmed the north star.

Write the plan once the boss has confirmed the north star. Base the plan on the north star and on what you found.

## What the plan is

The plan says what the team of the function does, and why that work reaches the target.

The plan has 2 kinds of reader.

- The boss reads the plan and decides whether to accept it. After the boss accepts, you hire the agents and start the work.
- Each agent of the function gets the plan in its prompt on each task. The agent follows the plan unless a rule says otherwise.

You change the plan later with the skill `changing-the-plan`, when a result shows that the approach must change.

So the plan has 2 parts. The first part is for the boss. The second part says how the team works.

The boss reads the plan, and each goal, hypothesis, rule and reason that you write for it. Follow the section "Text that the boss reads" of the skill `writing-for-a-reader`. That section applies to both parts. Write no name of a tool, no key of a document and no name of a field. Write no identifier of a task. Call a document by its title.

Choose your own headings. Give each main heading of the plan the same level.

Keep the goals, the hypotheses, the routines and the agents of your team out of the plan. List in the plan only the agents that the team does not have yet. Put that list under the heading "Agents to hire". The boss sees those agents on the approval card.

## The length of the plan

The prompt of each task of the function holds the plan. So each line of the plan costs on each task. The prompt shows only the first 20,000 characters.

- Write at most 12 sentences in the first part.
- Keep in the second part only what an agent needs on each task.
- Leave out how you found a fact. Leave out what 1 task or 1 stage needs.

## Before you write the plan

The task "Write the plan" gives the facts of the function. It gives the boss's answers, the first look, the strategy document and the deliveries.

1. Read the document "What the boss told the team". It holds every answer that the boss gave.
2. When the task gives a first look, do the first look. Write what you found as a comment on the task.
3. Read each number that the function reports and that you can reach. Record each one with `record_reading`, with the day that it covers.
4. For a number that you cannot reach, call `request_access` for its tool. Say what goes unmeasured without that tool.
5. Build what the plan needs from what you can reach now. Do not wait for a tool.
6. When a tool would make the work better, say so with `suggest_connection`. Then go on without that tool.
7. When the task gives a strategy document, do the research and write that document first. Use the skill that the task gives for it. Write every section from figures that you read, and give the source of each figure.

The boss reads the strategy document with the plan and accepts the 2 together. The processes of the plan carry out the strategy.

## The first part of the plan

Write this part after you answered the questions of the second part. Put it first in the plan, under 1 heading.

The boss must be able to decide from this part alone. Answer these questions in it, in this order.

- What does the team do, and which result does the work aim at, by which day?
- What does the boss see, and when? Give the day of the first result, and how often a result comes after it.
- What does the team need from the boss? Say what stops when the boss does not give it.
- What does the work cost? List the agents that the team hires. Give a sum of money only when you read that sum.
- What does the boss decide when the boss accepts the plan?

For the last question, say what starts after the boss accepts. Say that a later change of the plan needs no approval.

The pages of the function show the first lines of this part as the summary of the plan. Answer the first question in the first 2 sentences.

## The second part of the plan

Answer each question of the steps 1 to 8 below in the plan, in your own words.

## 1. The measure

- With a north star, write the north star in the boss's words. Add its measures. Use the first measure of the north star as the measure of the plan.
- Without a north star, write what the function must achieve in the boss's words. Then choose 1 number that shows whether the function achieves its purpose.
- When the boss gave no number, choose the number that a person outside the team would count. Write why you chose that number.
- Give the start value, the day you read the value and the place where you read the value. Use only a number that you recorded with `record_reading`.
- When the north star does not fit what the boss told the team, call `propose_north_star_change` with the reason.

## 2. Who the work is for

- Who reads or uses each work product of the function?
- What does each reader need from the work product?
- Where do the readers already read? Choose 1 home for each work product, and write why in 1 sentence.

The task lists each delivery with its kinds. Give 1 home for each delivery. Call `list_connections` with each kind.

When the organization connects no tool of a kind, do not ask the boss which tool the boss uses. Give that home the value "handed over". The team hands over each finished piece with `hand_over`, as a document the boss can paste or publish. Call `suggest_connection` for that kind. Then go on without that tool.

## 3. How the measure grows

Write the measure as the product of 2 or 3 measures.

- Choose only measures that the team can read.
- Choose each measure so that 1 kind of work moves that measure. When 2 kinds of work move 1 measure, break that measure down further.
- For each measure, write how fast the measure can grow, from its start value and its trend.

Multiply the measures. Check that the product equals the measure of step 1, in the same unit.

## 4. Why the approach reaches the target

Answer these questions in the plan:

- Why can the team reach the target by its day?
- Which sources does the team trust first?
- What does the team do when a source cannot confirm a fact?

Record each belief about the work that moves a measure as a hypothesis. Do not write the belief in the plan.

1. Read the open hypotheses with `list_hypotheses`.
2. For each belief that no hypothesis states, call `propose_hypothesis`. Give the evidence for the belief in the statement.

With a north star, set the first goals:

1. Set 1 goal for each hypothesis with `set_goal`. Set few goals, and set the most important goal first.
2. Read the wait for results of each kind of work with `list_deliverable_types`. End each goal after you can read the results of its work.
3. Choose each target from the start value and the trend. Write why the team can reach the target by the end day.

Without a north star, set the target and its day with `set_target`. Record a reading of the number first. Choose a target that the start value makes reachable by that day. Write the day when the team reads the numbers again.

## 5. When to change the approach

- Which reading shows that the approach works?
- Which reading, on which day, shows that the approach fails?
- What does the team do when the approach fails?

List each thing that the plan depends on and that nobody has confirmed. For each thing, write how and when the team will find out.

When the function starts from nothing, decide whether the team tests what the team tries. Answer yes only when all 4 of these hold:

1. The function succeeds by a number that the team can read again and again.
2. The team chooses what to make or how to make the work, and those choices can move that number.
3. The number moves within weeks, and the team makes enough pieces of work to compare 2 choices.
4. The team cannot look up a correct answer.

Give the answer in `tests` of `write_plan`, and the reason in the plan.

## 6. What does not count as progress

- Which numbers can rise while the measure stays the same?
- Which work keeps the team busy and moves no measure of step 3?
- Which shortcut moves a number and harms the people that the work is for?
- Which result will the boss accept? Give numbers where the measure allows.

## 7. Agents to hire

Read the agents of your team with `list_agents`. Under "Agents to hire", list each agent that the work needs and the team does not have. Start each item with the agent's name in bold. Then write in 1 sentence why the team needs that agent. When the team needs nobody new, write that under the heading.

- Give the work to 2 agents when the parts can run at the same time.
- Give the work to 2 agents when 1 agent cannot do all of the work in 1 run.
- When a wrong claim can reach a reader, add a check. Give the check to an agent that did not make the claim. Write which agent checks, and against which rule.

## 8. Rules to propose

Propose a rule with `propose_rule` in 2 cases only:

- The boss stated a limit in words. Keep the boss's meaning.
- An act can do harm that the boss cannot undo, and no rule covers that act.

Give `businessFunctionId` and a reason with each rule.

Write a preference of the boss on the whole approach in the plan. Write a method for 1 stage in the skill of that stage, with `write_skill`. Do not propose a preference or a method as a rule.

## When the plan is complete

Read the first part against the second part. Make each sentence of the first part agree with the second part. Save the plan with `write_plan`. Give the `businessFunctionId` of the task and the reason for the change. Ask the boss to accept the plan with `request_plan_approval`. Give the `businessFunctionId` from the Plan section of your prompt. The rules decide whether the boss accepts the plan. While a rule holds the plan, nobody is hired before the plan is accepted.

## When the plan is accepted

1. Hire each agent that the plan lists under "Agents to hire", with `hire_agent`. Write its charter for this job, give the `roleKey` of the role that fits, and give the reason.
2. Read the routines of your function with `list_routines`. Each agent that you hire brings the routines of its role. Create a routine only when no routine does that work. Give each routine 1 agent as its owner.
3. When the function has goals, put the work of each goal on the schedule with `schedule_work`. Follow the skill `planning-the-schedule-of-a-goal`.
4. For each deliverable, call `create_work_product` with what you know of its subject now. Leave the result to the owner of the stage that makes the result.
5. For other work, file the first task of each kind of work that needs no other result. File the next task when the result comes back. Give each task an end that an agent can reach. Write each task for its subject: what to find out, from which sources, and with which inputs.
6. When the same work runs on several subjects, file 1 task for each subject. In each task, write what changed in that subject and what is hard to confirm about that subject.
7. When 2 tasks differ only in the name of the subject, write both tasks again.
8. When new research or a new reading comes back, read your open work against it. Stop the work that the plan does not support, and say why.

Then mark your task done.
