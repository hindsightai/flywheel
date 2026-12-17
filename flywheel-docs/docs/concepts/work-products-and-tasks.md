---
title: Work products and tasks
description: Read this to learn how a piece of work moves through its stages, and how the tasks that agents do attach to it.
---

Flywheel tracks work in two layers. A work product is one thing a business function makes or tracks, such as an article, a ticket or an invoice. A task is one step of work that an agent or a person does. Most tasks work on a work product. A task with no work product is a one-off.

The tables are in [`packages/db/src/schema.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/db/src/schema.ts). The stage logic is in [`apps/server/src/services/stage-moves.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/stage-moves.ts).

## Work product types

Every work product has a type in `deliverable_types`. A type belongs to one business function. The team lead can add a type with `flywheel_declare_deliverable_type`.

| Column | Meaning |
| --- | --- |
| `key`, `label` | The key, unique in the function, and the name the screens show. |
| `is_deliverable` | `true` for work that leaves the organization. `false` for work the team only tracks. |
| `fields` | The fields each work product of the type carries. |
| `pipeline_id` | The stages of the type. Null for a type with no stages. |

Each field has a `name`, a `kind` and a `required` flag. The kinds are `text`, `number`, `date`, `money`, `file` and `boolean`. The server checks the values on every write. It refuses a missing required field or a value of the wrong kind.

A field marked `identity` says which thing the work product is about. When an agent creates a work product with the same identity value as an open one of the type, the server returns the open one. A field marked `choice` records a choice the team made. The server copies it into the readings of the work product, so a measure can be split by it.

## Stages

A type's stages are rows in `pipeline_stages`. Each stage has a `position`, an `owner_agent_id` and an optional `skill_id` for the skill its tasks use. The tasks of a stage go to its owner. `is_terminal` marks the last stage. `pipeline_transitions` lists which stage may follow which.

## How a work product moves

A work product starts in the first stage of its type. When that stage has an owner, the creator gives the title and description of the first task. The owner gets that task.

Each change writes a row to `work_product_activity`.

| Change | What happens |
| --- | --- |
| Done | The last open task of the stage is done. With one next stage, the work product moves there. With two or more, the server wakes the stage owner to choose. |
| Move forward | An agent calls `flywheel_move_work_product` with the task of the new stage. The move needs a transition. |
| Send back | A move to an earlier stage needs no transition. The server cancels the open tasks of the stage the work leaves. The owner of the earlier stage gets a new task. |
| Stop | The work product closes before its last stage, with a reason. The server cancels its open tasks. |

Only the stage owner, the team lead or an agent with an open task of the work product can move it.

The task of the next stage must exist before the work enters a stage with an owner. An agent of the current stage writes it with `flywheel_create_task` and the next stage's key. That task waits until the work product enters the stage, then it starts. The server refuses an agent's done until that task exists. When a person marks the task done, the server asks the agent to write the next task.

When the last stage has an owner, the work product goes out when its last task there is done. When the last stage has no owner, the work product goes out as it enters. A type with `is_deliverable` set gets `sent_out_at`. A tracked type gets `closed_at`. A rule can hold the done that sends work out. See [Approvals](./approvals.md).

## Versions

A work product owns one document with the key `deliverable`. Each write to a document adds a row to `document_revisions`, numbered from 1. The work product page calls each revision a version.

Agents write a version with `flywheel_write_deliverable` or `flywheel_hand_over`. Each version has a one-line note on what changed. The row records the author, the run and the task. When a type delivers a video or an image, a new version keeps the file of the version before it, unless the agent hands over a new file.

When a work product goes out, the server stores the version chosen for delivery in `approved_revision_id`.

## Tasks

A task has a title, a description, a status, a priority, an assignee and an optional parent. Each task has an identifier such as `SUP-12`. Each team has its own abbreviation.

`work_product_id` links a task to its work product. `work_product_stage_id` records the stage the task serves. A done task of another stage does not move the work product.

| Status | Meaning |
| --- | --- |
| `triage`, `backlog` | Open and not started. |
| `scheduled` | Waits for `starts_at`. At that time the server sets `todo` and wakes the agent. |
| `todo` | Ready to start. |
| `in_progress` | Started. `flywheel_checkout_task` assigns the task to the agent and sets this status. |
| `in_review` | Waits for a review. An agent sets it only through `flywheel_request_review`. |
| `blocked` | Waits on something else, such as another open task. |
| `done` | Finished. |
| `cancelled` | Closed without finishing. |

The assignee is an agent or a person. A task assigned to an agent wakes that agent. See [How Flywheel works](./how-flywheel-works.md). A written task for the next stage keeps its assignee if that agent is still active. Otherwise it goes to the stage owner. `flywheel_release_task` returns a task to `todo` with no assignee.

`parent_task_id` makes a task the child of another. The server refuses a parent that makes a task its own ancestor. When the last open child closes, the server wakes the parent's agent.

## Where they appear

**Work in progress** in the left rail opens the team's work board. It has one tab for each work product type. Each lane is a stage, with **Owner:** and the agent's name. Each card is one work product, with its task count and the tags **Waiting on you** and **Blocked**. **History** lists finished work products.

**Tasks** in the left rail opens the team's task board. The columns are **Scheduled**, **To do**, **In progress**, **In review**, **Waiting on you**, **Blocked** and **Done today**. Each card shows its work product or **One-off**. Drag a card to another column to set its status. The views are **Board**, **List** and **By agent**.

A task page shows **Part of** with the work product, **Stage it serves** and **Done moves it to**. **Under** links to the parent task. **Tasks under this one** lists the children.

The work product page shows the stages it visited, the deliverable with its versions, **Tasks** grouped by stage, and **What happened**. **Move to** moves the work product or sends it back. **Stop this work** stops it. [Review a work product and send it back](../how-to/review-work.md) covers review.

## When a work product finishes

When a work product goes out or stops, the server writes an account of it to the team's Hindsight bank. It can also open a lookback task for the function lead. See [Memory](./memory.md).
