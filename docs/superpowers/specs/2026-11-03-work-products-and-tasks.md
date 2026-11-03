# Work products and tasks

Date: 2026-11-03. Branch: `work-products`. Mock: `2026-11-03-work-products-mock.html` in this folder.
Approved by Chris on 2026-11-03. The local database may be reset. No data migration is needed.

## 1. The problem

Today a task does two jobs. A task with a deliverable type *is* the article, so it carries a stage
(`tasks.stage_id`) and a status. The board shows the stage as the lane and the status as a dot, and the two
disagree. The person sees an "in progress" card in the Published lane.

## 2. The model

| | Work product | Task |
| --- | --- | --- |
| What it is | What the team delivers or works: an article, an A/B test, a ticket, an incident | One step that one agent or one person does |
| States | The stages of its type, for example Term picked → Outline → Draft → Review → Published | todo, in_progress, in_review, blocked, done, in every team |
| Belongs to | One business function and one type | 0 or 1 work product. With none, it is a one-off task |
| Shown on | Work board, work product page, Published work | Task Board, task list, task page |

### Rules

1. **A type has the stages.** Each `deliverable_types` row points at one pipeline. The pipeline holds the
   stages and the transitions. At install, the entry's `steps` become the stages of its work product type:
   the first PRODUCES type, else the TRACKS type.
2. **A work product is in one stage.** `work_products.stage_id` is the only stage. Tasks have no stage.
3. **Entering a stage opens a task.** The task goes to the stage owner. Its title is
   `<stage name>: <work product title>`. A stage with no owner opens no task. The lead or an agent can add more
   tasks to the work product.
4. **A done task can move the work product.** When a task of the work product is done, and no other task of
   that work product is open, and the current stage has exactly one forward transition, the work product moves
   to that stage. With two or more forward transitions, the stage owner moves it.
5. **A send-back moves it back.** A move to an earlier stage needs no transition. It opens a new task for the
   owner of that stage, with the note as the reason.
6. **The last stage means it is out.** A stage with no forward transition is terminal. Entering it sets
   `sent_out_at` for a PRODUCES type and `closed_at` for a TRACKS type. The `first_published` milestone fires
   on the first `sent_out_at`.
7. **The hold sits on the last task.** The `send_out_deliverable` rule holds the done of a task whose done
   would move a PRODUCES work product into its terminal stage. The person approves or sends back. The approval
   marks the task done, and rule 4 moves the work product out. The card waits in its current stage with
   "Waiting on you". There is no Sign-off stage.
8. **Where a work product comes from.** An agent or the person creates it (`create_work_product`), or a
   routine does. `created_by_task_id` names the task that created it. `source` is `agent`, `person`,
   `routine` or `external`, with `external_ref` for an outside id such as an alert.
9. **What hangs on a work product.** Artifacts (`hand_over`), facts (`record_reading`) and documents can name a
   work product. The work product page shows them.
10. **History.** `work_product_activity` records created, stage moved, sent back, sent out, closed and field
    changes, with the actor and the task.

## 3. What goes away

- `tasks.stage_id`, `tasks.entered_stage_at`, `tasks.deliverable_type_id`.
- `POST /tasks/{id}/move` and the `move_task` tool. `move_work_product` replaces them.
- The step-child machinery: `isStepChild`, `childEntersReview`, `childSentBack`, `assertChildDecision`,
  `assertFinishingStage`, `reopenToDraftingWithin`. Rules 3 to 7 replace them.
- "Published" as "a done task of a PRODUCES type". Published is now "a work product with `sent_out_at`".

## 4. Screens

As in the mock.

- **Team rail:** Dashboard, Work, Task Board, Published work (only with a gallery), then the functions.
- **Work:** one tab for each work product type in the team. Lanes are the type's stages. A card shows the
  title, one line from its fields, tasks done of tasks so far, the agent working on it now, and the flags
  Waiting on you and Blocked. A terminal-stage card shows its newest facts.
- **Task Board:** columns To do, In progress, In review, Waiting on you, Blocked, Done today. Views: Board,
  List, By agent. Each card names its work product or says "One-off". A task has a **status**, never a stage.
  Both review columns hold `in_review` tasks. "Waiting on you" holds those with an open request to a person
  (a pending `task_interactions` row for a person, or a person as assignee). "In review" holds the rest, which
  wait on an agent.
- **Work product page:** stage bar, Now box, the latest handed-over artifact, tasks grouped by the stage
  they served, "What happened", and a properties panel with the type's fields.
- **Task page:** a "Part of" card names the work product, its stage, and what done does to it.
- **Waiting on you:** each item names the work product first, then its type and stage.
- **Team dashboard:** "What we are working on" has one strip for each type: a box for each stage with its
  count.
- **Published work:** work products of PRODUCES types with `sent_out_at`, newest first.

## 5. Out of scope on this branch

Swimlanes on the Task Board. Timed guards. A type-specific middle block beyond the artifact preview and
the newest facts. Editing a type's stages from the Work page (the existing "Change the stages" page stays).
