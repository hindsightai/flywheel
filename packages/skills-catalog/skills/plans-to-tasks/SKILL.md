---
name: plans-to-tasks
description: "Turning an approved plan into tasks with real owners and real dependencies, and knowing when a plan needs no tasks at all."
version: 1
tags: [doctrine, planning]
requires: [delegation-and-handoffs]
inputs:
  - name: plan
    description: "The approved plan, as a document or a task description"
    required: true
---

# Plans to tasks

## First, whether to split at all

A plan one agent can finish in one run is one task. Splitting it is overhead with no owner benefit. Split when different people will do different parts, when parts can run at the same time, or when one part has to be approved before the next starts.

## Each task is an outcome

The title says what will be true when it is done. The description says what inputs exist, what is already decided, and what done looks like. If you cannot write what done looks like, the task is not ready to create.

## Owners are specific

Assign each task to the agent whose charter covers it. If nobody's does, do not assign to the nearest fit — leave it unassigned and say in the thread that it needs a hire or a decision.

## Dependencies are real or absent

Use `set_dependencies` only where the second task truly cannot start before the first finishes. A dependency that is really "it would be nicer in this order" blocks work for no reason.

## Then stop

Creating the tasks is the work of this skill. Do not start them.
