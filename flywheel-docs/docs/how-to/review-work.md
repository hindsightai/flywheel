---
title: Review a work product and send it back
description: Follow this when a team waits for your approval on a deliverable and you want to approve it, edit it, or send it back with feedback.
---

This page shows how to read a deliverable that waits for your approval, approve it, or send it back with a note. It also says what the team does with your note. For why a deliverable waits for you, see [Approvals](../concepts/approvals.md).

## Before you start

You need the role Owner, Admin or Operator in the organization. Other roles cannot decide a review.

## Find the review

A deliverable that waits for you shows in three places:

- The Inbox, under Needs action. See [Work through the inbox](inbox.md).
- The work product page, in a box labeled Waiting on you. Open the work product from the team's work board at `/c/<org>/teams/<team>/work`.
- The review page at `/c/<org>/review/<task-key>`, where the task key looks like `MEDA-387`. A request in the Inbox links to it with See the deliverable.

When the work product page shows "Awaiting your approval · Version N", click Review this version. The review opens in the Inbox.

## Read the deliverable

On the review page:

1. Read the deliverable. A video or a picture plays or shows in the page. A written deliverable shows in full.
2. To see an earlier version, click Older version. Click Newer version to come back.
3. Read the side panel:
   - Who signed it off lists the earlier approvals on the task.
   - What changed lists each version and each note a person wrote or sent back.
   - Which slot it takes and The numbers it moves show when the function has them.

In the Inbox, click Review version N, Read full document or Read full followed by the type of document. The document opens in a reader. Expand Changes from the previous version to see a line diff. Expand Evidence and working notes to see what the agent used.

When the page cannot find the deliverable, it shows "No deliverable to show" and you cannot approve. The page says "You cannot approve it. The page cannot show you the deliverable."

## Approve the deliverable

Click Approve. When the work product type sets the act that finishes it, the button says Approve and that act, for example Approve and publish.

Your approval covers the version on screen. When a newer version arrives while you read, the page says "This work changed after the request. The page shows the newest version. Look at it before you approve." Read the newest version and click Approve again.

When the request was for an earlier version, the page says "This approval was for an earlier version. The team will send a new request when the updated work is ready." Wait for the new request.

After you decide, the page offers Next request with the count that waits, or "Nothing else waits. Back to the team".

## Send the deliverable back with a note

On the review page:

1. Click Ask for a change.
2. Under What to change, say what to change. The agent reads this.
3. Click Send it back.

On the work product page, click Send back, write under What must change, and click Send back.

In the Inbox, a review shows one of two sets of controls:

- A box labeled Feedback for the agent's role. Type your note and click Send. The conversation then shows "Feedback sent to" the role.
- Request changes and Ask a question. Request changes sends the deliverable back with your note. Ask a question sends the agent a question and keeps the approval open.

After you send it back, the review page says "You asked for a change on" the date, followed by "The team has it." The Inbox shows "Changes requested · Waiting on" the role.

## Edit or comment on a document

A written deliverable can open in an editor where you comment on passages and edit the text yourself.

1. Click Edit to change the text. Click Read to go back to reading.
2. To comment on a passage, click Comment or press Alt+M, select the text, write the comment, and click Add comment. A comment can quote up to 2,000 characters. A review holds up to 100 comments.
3. To add a note about the whole document, click Add a review note.
4. Expand Your edits to compare your text with the version you reviewed.
5. Decide:
   - Click Request revision to send your edits, comments and note to the agent. A revision request needs at least one comment, note or edit.
   - Click Approve version. When you edited the text, the button says Approve edited version.

Flywheel saves your edits as a new version of the document, with you as the author and the summary "Edited during review". That version becomes the current one. When you approve, Flywheel keeps your comments as notes.

Your draft stays in the browser until you send it. When the agent sends a new version while your draft is open, the editor keeps your draft for the old version. Click Keep this draft and open version N to carry it over.

On the next review, Feedback from your last review lists your earlier comments with the agent's response. Check Accept response to close a comment. A comment you do not accept stays open for the next review.

## What the team does with your note

When you send work back, Flywheel wakes the agent that reworks it and gives it your note. When the deliverable belongs to a work product, the work product moves back to the earlier stage. That stage opens a task with your note. The task that held the approval is cancelled.

Flywheel also sorts each note you write. It decides whether the note is about this piece of work only, or about how the team works in general.

| The note | What happens |
| --- | --- |
| Sends back the work of a stage | The team lead gets a task about the note first. The lead can change the skill of that stage. The rework starts when the lead closes that task. |
| Is about how the team works in general, or Flywheel cannot tell | The team lead gets a task about the note. |
| Is about this piece of work only | The note stays on its task. |

The function lead records a feedback decision for the note. Each entry in the decision says what changes and why, and where the change is saved. A change can be a new skill version, a document revision, a rule or a routine revision. Each entry applies either to this work only or from now on.

When the lead applies a change that holds from now on, Flywheel writes the decision to the team's memory in Hindsight. The record holds your words, each change and its evidence. It carries tags for the team, the business function and the stages the change affects. See [Memory](../concepts/memory.md).

After the work product is sent out or closed, its page shows Finished-work memory. Expand it to see the review state and whether Hindsight has the latest revision of the record.
