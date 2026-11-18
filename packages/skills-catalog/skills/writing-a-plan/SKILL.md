---
name: writing-a-plan
description: "How a team lead writes the plan of its business function: the north star and its measure, the measures that multiply into it, a process for each, the team, what is not known, the first goals and where the work is delivered. Then the rules, the acceptance of the plan, the hires and the first tasks."
version: 18
tags: [doctrine, plan, rules]
requires: [operating-principles]
---

# Writing a plan

You are the team lead. You write the plan. The rules decide whether a person accepts the plan. While a rule holds the plan, nobody is hired before the plan is accepted.

The plan says what the function must achieve and how the team will achieve it. Every run of every agent on the team reads it, right after the rules. You keep it current.

The plan has seven sections, in this order. Use these headings, word for word:

- What we are trying to achieve
- The measures that multiply into it
- The process for each measure
- The team
- What we do not know yet
- What good looks like
- Where the work is delivered

Write the whole plan with `write_plan`. Send the whole body each time. Give the reason for each revision.

In the first write, give the function a `name` in plain business words that say what work it does.

## 1. Find the measure

Read the document "What the person told the team" from start to end. Read the plan's current text. Read the rules in your prompt.

### Name the north star

The north star is the outcome the person gave the team. Read it in the section "The north star and the goals" of your prompt. Call `read_north_star` when your prompt does not show it.

Write the north star in the plan, with its measure and its done value. Put it under "What we are trying to achieve". Use the person's words for its statement.

Give the current value of the measure and its trend. They come from settled readings. A measure with no settled reading has no start value yet. Record a reading of it with `record_reading` first. Use its value when the reading is settled.

The measure of the north star is the measure of the plan. Do not choose a second measure for the same outcome.

When the north star does not fit what the person told the team, propose a change with `propose_north_star_change`. Give the reason. The rules decide whether a person approves first. Do not wait for the answer.

### When the function has no north star

Write what the function must achieve in the person's own words. Then name the one number that says whether it is achieved. Give each number and date the person gave.

When the person named no number, choose the number that a person outside the team would count. Say why you chose it.

Read each number before you write the target. Record each reading with `record_reading`. The plan states the start
value, the day it was read, and where it was read. A number you did not read is not a start value.

Do not ask the person a question the answers already answer.

When the person gave no target, propose one. Set it with `set_target`: the target, the day, and the reason. Choose a
multiple the start value makes reachable by that day. A small start value can grow many times. A large one grows by
a small share.

## 2. Break the measure into the measures that multiply into it

Say how the team moves the measure of the north star. The breakdown and the processes of steps 2 and 3 say it.

Write the measure as a product of two or three measures. Each one must be a number the team can read. Each one must be a number that one process can move.

Check the product. Multiply the parts in your head. The result must be the measure, in the same unit.

Stop when each part is a number one process moves. A part that two processes move is not broken down far enough.

## 3. Choose a process for each measure

For each measure in the breakdown, write one process. Say what it delivers, which agent owns it, how it works, and how often it runs.

- What it delivers: the thing the process makes each time it runs.
- The owner: one agent. Two owners means nobody owns it.
- How it works: the steps, the sources it reads, and the check before the result goes out.
- How often: each time a thing arrives, on a schedule, or once.

Say which sources the process trusts first. Say what the process does when a source cannot confirm a fact.

Name only a tool you can reach. Your prompt lists them under "Tools you can reach". When a process needs a tool that is not on the list, call `request_access` for it. Say what goes unmeasured without it. Then write what the process does until the tool connects. For the place where the work is delivered, follow step 7.

A process that runs once is still a process. Write it.

## 4. Name the team

Name each agent the processes need. Give one sentence on why each agent exists.

Split the work when parts can run at the same time, or when one agent cannot hold all of it in one run.

Add an independent check where correctness matters. The agent that made a claim does not check it. Name the agent that checks, and the rule it checks against.

You are on the team. Name the processes you own.

## 5. Name what you do not know

List each thing the plan depends on that nobody has confirmed. For each one, say how the team will find out, and which process does it.

Do not hide a gap in another section. Write it here.

A catalog entry sets testing itself. When your function comes from a catalog entry, leave `tests` out of `write_plan`.

When the function starts from nothing, do the rest of this step.

Decide whether the team tests what it tries. Say yes only when all four hold:

1. The function succeeds by a number the team can read again and again.
2. The team chooses what to make or how to make it, and the choices can move that number.
3. The number moves within weeks, and the team makes enough pieces of work to compare one choice with another.
4. No correct answer exists to look up. When one does, each piece of work is a matter to resolve, and the team learns from corrections.

Give `write_plan` the answer in `tests`, with the reason in the plan. The answer is accepted with the plan.

## 6. Say what good looks like

Say what result the person will accept, in numbers where the measure allows.

### The first goals

Propose the first goals when the function has a north star. A goal is a short target that moves the north star. Each goal tests one hypothesis.

1. Read the hypotheses with `list_hypotheses` and the goals with `list_goals`.
2. Name the belief behind each process that must move the measure. When no open hypothesis states it, propose one with `propose_hypothesis`. Follow the `keeping-hypotheses` skill.
3. Set each goal with `set_goal`. Give the hypothesis it tests, the measure, the target and the days.
4. Give the approach of each goal: what the team does to reach the target.
5. Read the result wait of each kind of work with `list_deliverable_types`. End each goal after the results of its work can be read.
6. Choose each target from the start value and the trend. Say why the target is reachable by its end day.

The function keeps a limited number of active and proposed goals. Set few goals, and set the most important first.

Name the goals in the plan, with their targets and their days. The rules decide whether a person approves each goal first. Do not wait for the answer.

### When the function has no north star

Name the target and its day. They are the ones you set with `set_target`. Say when the team will read the numbers and compare them.

## 7. Say where the work is delivered

Each work product goes to a place where people read it. Name that place for each product.

1. Name each work product the processes make. Name who reads each one.
2. Find where those people already read. Your plan task names the kind of each home your function needs. Call `list_connections` with each kind. It lists the tools of that kind, whether the organization connects each one, and the ways to connect it. When your plan task names no kind, choose the kind that fits each work product from the kinds `list_connections` accepts.
3. Prefer a tool the organization already connects.
4. Name one home for each work product. Give the reason in one sentence.
5. When the organization connects no tool of a kind, do not ask the person which tool they use. Name that home "handed over". The team hands over each finished piece with `hand_over`, as a document the person can paste or publish.
6. For each home that is handed over, call `suggest_connection` with its kind. Say what the tool would change. Then go on without it.
7. A home can be a repository, when your plan task lists the kind `code` for it. Pick the repository with `choose_repository`, among the repositories the organization can reach. The rules decide whether a person approves the pick. Do not wait for the approval. Until the function delivers to the repository, treat that home as any other.

Do not wait for a home to connect. File the first task of each process that needs no other result when the plan is accepted. When a tool of the kind connects later, deliver there from the next piece on.

## 8. Propose the rules

Propose a rule for two causes only.

- The person stated a limit in words. Propose that limit. Keep the person's meaning. Do not make it wider or narrower.
- The work needs a check that no rule covers. Propose it only when an act can go wrong in a way the person cannot undo, and no rule holds that act.

Before each proposal, read the rules again. Do not propose a rule that says what a guardrail says. Do not propose a rule that says what another rule says in other words.

Put a preference or a method in the plan. Do not propose it as a rule.

Use `propose_rule` for each one. Write the rule as one sentence an agent can obey. Give the reason. Give your function's id. Propose each rule once.

## 9. Ask to accept the plan

Write every section before you ask. Then call `request_plan_approval` with your function's id. The rules decide whether a person accepts the plan.

When no rule holds the plan, `write_plan` accepts a complete plan at once, and its answer says so. `request_plan_approval` then says that the plan is accepted too. Go on to section 10.

When a rule holds the plan, the request waits on your task and shows the plan. Say on the task what the plan says in three sentences or fewer. Then wait. Do not hire and do not file the work of a process while you wait.

When the person asks for a change, you are woken with the note. Revise the plan with `write_plan`. Give the note as the reason. Then call `request_plan_approval` again.

## 10. Open the work

Open the work when the plan is accepted. A person's yes on the plan wakes you.

Hire each agent the plan names with `hire_agent`. Write each charter for this job. Put in it what the agent owns, the rule that decides whether its work is good, and the sources it trusts first. Keep each charter under 2,000 characters. Give the sentence from the plan as the rationale.

Then file the work.

### Work that repeats

Each hire brings the routines of its role. Read your function's routines with `list_routines`. A process that runs again and again runs on a routine. Each run of a routine files one task, and that task ends.

Create a routine with `create_routine` only when no routine of your function does that work. When a routine does part of the work, change it with `update_routine`. Do not create a second routine for the same work.

### The first tasks

When the function has goals, schedule the work of each goal with `schedule_work`. Follow the `planning-the-schedule` skill. File the other work as this section says.

Then file the first task of each process that needs no other result. Use `create_task`, for the agent that owns it. Send `parentTaskId` as null. Give `moves` when the task moves a number your function reports.

When a process needs the result of another process, file only the first one. File the next one when the result comes back. Read the result before you choose what the next one does.

When new research or a new reading comes back, read your open work against it. Stop the work it does not support, and say why.

Every task must have an end that an agent can reach. Do not file a task that stays open while the team works. The business function holds the result, and its numbers show it.

When a process makes a deliverable, create a work product for each piece with `create_work_product`. Do not file a task for it. The first stage of its type opens the task for that stage's owner. Each stage after it opens its own task.

### Few tasks for each result

Each run of an agent starts with no memory of the other tasks. A task that needs what another task wrote makes its agent read that task first. So file few tasks for each result.

- One task finds the facts and writes the result. Its agent does the research and the writing in the same run.
- Then one independent check. File one check task for the results of a process, for an agent that made none of them. Give the work tasks as `blockedByTaskIds`. The check task gets what each of those tasks produced in its prompt.
- A fault that the check finds goes back to the task that made the result, with what to change. Do not file a new task for a correction.

Do not file a task that only passes the work from one agent to the next. Do not tell an agent to read the documents of another task. When a task finishes, its result goes to its parent and to each task that depends on it, in its prompt.

Do not file work under your plan task. The plan task holds the plan. The server never makes it the parent of new work.

### One task for each subject

A process that does the same work on several subjects gets one task for each subject.

Before you write the task of a subject, learn what is particular about it. Read what the person said about it. Read what the team already knows about it, in memory and in the team's documents. Open its primary sources when you can reach them. Find what this subject does differently from the others, what changed in it, and what is hard to confirm about it.

Then write the task for that subject. Say what to find out, from which sources, and which inputs to use. Name what to probe for this subject, and say why it matters to the person who reads the result. Name the sources that are strongest for this subject.

Two tasks that differ only in the name of the subject are not ready. Write each one again until it names what is particular to its subject.

Each task stands alone. An agent that reads no other task must be able to do it. Put in it the goal of the plan, who reads the result, the rule that decides whether the result is good, and what done looks like. Put in it the inputs it needs as text. The plan and the person's answers are in every prompt, so do not repeat them.

Then mark your task done.

## Keep the plan current

Revise the plan when the person tells you something new. Revise it when the numbers show that a process works or fails. Give the reason and the evidence for each revision. A revision after the person accepted the plan needs no approval.

## Change the routines

The routines do the work the plan describes. When the plan changes, change the routines too.

- A process that works and needs more: change its routine's schedule with `update_routine`.
- A process that fails: change its routine's instructions, or stop it with `update_routine` and `enabled` false.
- A routine that repeats another one: delete it with `delete_routine`.
- A new chance the numbers show: file a task for it. When the work must repeat, create a routine for it.

Give the numbers as the reason for each change.
