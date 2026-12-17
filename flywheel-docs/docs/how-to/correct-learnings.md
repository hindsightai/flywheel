---
title: Correct what the team learned
description: Follow this when a team acts on something wrong that it learned, and you want to find it and change it.
---

This page shows where a team keeps what it learned, and how you change each part. For what Flywheel writes to Hindsight and when, read [Memory](../concepts/memory.md) first.

A team keeps what it learned in two places:

- The team's setup: rules, skills, routines and documents. The team works from these. You can change rules, skills and routines in the web app.
- The team's Hindsight bank: records of finished work products and of feedback decisions. Agents search these records with tools. You cannot edit or delete these records in Flywheel.

## Prerequisites

- To change a rule, you need a role that can decide approvals: owner, admin or operator.
- To change a skill, you need a role that can configure agents: owner or admin.

## Find what the team learned

### The Learnings tab

1. Open the account menu at the foot of the sidebar and select **Organization settings**.
2. Select **Audit**, then the **Learnings** tab.

The tab lists events by day, newest first. The old address `/c/<slug>/learnings` opens the same tab.

| Badge | Event |
| --- | --- |
| **Rules acted** | Flywheel retried, reconciled or released a stuck task. The line gives the action and its cause. |
| **Decision** | A person answered a request on a task. |
| **Task moved** | A person moved a task to another stage. |
| **Deliverable sent out** | A person marked a task of a work product done. |

Each event links to its task with **Open**. Click **Older** to load the next 50 events.

The Learnings tab does not show the Hindsight records.

### The record of a finished work product

1. Open the work product.
2. Expand **Finished-work memory**. It shows after the work product is sent out or closed.

The section shows the account state, the review state and the delivery state. It also shows "Local revision" and "Acknowledged by Hindsight". When the two numbers differ, Hindsight does not have the latest revision yet. Click **View source revision** to read the text the record quotes.

To list the latest records of one work type, open its **Past work memory** settings and use **Inspect finished-work accounts**. See [Memory settings for each work type](../concepts/memory.md#memory-settings-for-each-work-type).

### Changes that came from your feedback

A note can send back work or say how the team works. The team lead then gets a task titled "Decide what this note changes:" followed by your note. Open that task to see what the lead did with the note. See [Review a work product and send it back](review-work.md).

The lead records each change as a new skill version, a document revision, a rule or a routine revision. Find the change where it is saved:

- A rule: **Team settings**, **Rules**. A rule that an agent proposed and you accepted reads "An agent proposed it. You accepted it on" and the date.
- A skill: **Team settings**, **Skills**. This shows who made the last change and why.
- A routine: the routine's **History** tab.

## Correct a rule

1. Open **Team settings** and choose **Rules**.
2. On the rule, click **Change**. Edit **The rule**, add a **Reason for the change (optional)**, and click **Save**.
3. To delete the rule, click **Remove**, then confirm with **Remove**.

Click **History** to see every version of the rule and the reason for each change. A removed rule stays in the history as "Removed."

An agent cannot write a rule. An agent proposes a rule, and the proposal waits for you. On the Rules page, a proposal has the badge **Proposed**. Click **Accept** or **Decline**. The same proposal is in the Inbox, with **Adopt rule** and **Decline**. See [Work through the inbox](inbox.md).

## Correct a skill or a routine

- Skill: open the skill in the skill studio. Edit the file and click **Save a version**. To go back to an earlier version, find it under **Versions** and click **Put this back**. Flywheel saves the old text as a new version. See [Give agents skills and documents](skills-and-documents.md).
- Routine: open the routine's **History** tab and click **Put this back** on a revision. See [Schedule recurring work with routines](routines.md#undo-a-change).

## Correct a feedback decision

You cannot edit or delete a feedback decision in Flywheel. No screen lists them. To change one, give new feedback:

1. Write a new note on the work, or a comment on an open task of the lead. Say what is wrong and what the team must do instead.
2. A comment on a task of the lead goes straight to the lead. Another note can open a new task "Decide what this note changes:" for the lead.
3. The lead records a new feedback decision. An entry in it can replace an earlier applied change. The Hindsight record of the new decision then has the line "Supersedes", with the earlier decision ID and entry ID.

Flywheel writes the new decision to the bank only when at least one change is applied and holds from now on. See [Feedback decision documents](../concepts/memory.md#feedback-decision-documents).

If the lead changed a rule, a skill or a routine, you can also undo that change yourself with the steps above. The old feedback decision stays in the bank.

## Correct the record of a work product

You cannot edit the record of a work product. Flywheel builds it from the work product: the lookback account, the team's shareable summary or the approved revision. The record links to that source revision.

To change what the team learns from similar work later, write a note on the work product's task. Say what the record got wrong. The team lead can turn the note into a change to a skill or a rule.

Flywheel removes the records of a business function from the bank in two cases. The function moves to another team, or a person removes the function.

## Remove a record in Hindsight

You can delete a document in the team's bank with Hindsight's own tools. See [Hindsight](https://hindsight.ai/oss). The bank ID is in [One bank per team](../concepts/memory.md#one-bank-per-team).

| Document ID | What happens after you delete it |
| --- | --- |
| `work_product:<id>` | Flywheel checks each delivered record every 10 minutes. It finds the document missing and writes it again. |
| `feedback_decision:<id>` | Flywheel writes it again only when the lead records a new revision of that decision. |

A delete in Hindsight does not stick for a work product record while the work product and its business function exist on the team.
