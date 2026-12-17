---
title: Work through the inbox
description: Follow this when requests from your teams wait in the Inbox and you want to answer them, or get them in Slack.
---

This page shows how to find the requests that wait on you, answer each kind, and get new inbox messages as Slack direct messages. For why each request reaches you, see [Approvals](../concepts/approvals.md).

## Before you start

You need the role Owner, Admin or Operator in the organization. A Member or a Viewer can read conversations but cannot answer requests. Only an Owner or an Admin can answer access requests, credential requests and budget requests.

## Open the inbox

1. In the sidebar, click Inbox. The badge on it shows how many messages are unread or need action.
2. The list is on the left and the reading pane is on the right. Rows that need action come first. Each of them carries the label Needs action.
3. Click a row to open it in the reading pane.

Older links still work. `/c/<org>/approvals`, `/c/<org>/waiting` and `/c/<org>/decisions` open the Inbox. A team's `waiting` page opens the Inbox filtered to that team.

## Filter the list

The tabs above the list filter it. Each tab sets the `view` parameter in the URL.

| Tab | `view` | Shows |
| --- | --- | --- |
| All | `all` | Every conversation and request. |
| Needs action | `required` | Requests that wait on you. The tab shows the count. |
| Messages | `messages` | Your direct conversations with agents. |
| Optional feedback | `feedback` | Questions that do not stop the work. |
| Browser requests | `browser` | Requests to connect an account or sign in through a browser. |
| Resolved | `resolved` | Requests that are closed, with their outcome. |

To see one team, choose it in the team menu at the right of the tabs. Choose All teams to see every team. The choice sets the `team` parameter in the URL.

When Needs action is empty, the list says "Your teams have everything they need."

## Answer a question

1. Open the row. The reading pane shows the agent's message and any files the agent attached.
2. Select an option for each question. Some questions let you select more than one option.
3. Click Answer.
4. To give your own answer, click Write a reply, type the answer, and click Send reply.

![A question from the Support lead in the inbox. It has three options for the first-reply window, with the buttons Answer and Write a reply.](/img/screenshots/inbox-question.png)

For a confirmation, a checklist or a list of items, the request shows its own controls. A list of items asks for a verdict on each item: Approve, Reject or Defer. Some verdicts require a reason. Click Submit verdicts when each item has a verdict.

Flywheel wakes the agent with your answer. When the request closes, it shows under Resolved.

### Optional feedback

A question in Optional feedback does not stop the work. The request says "The team can keep working while you consider this."

1. Type your answer under Optional feedback.
2. Click Give feedback. To close the request without an answer, click Dismiss.

Your answer goes to the agent as a comment on its task. The request closes by itself when the work finishes, the revision is replaced, a milestone is reached, or the feedback window closes. After that it shows "Feedback window closed" or the other reason.

## Approve or decline a held request

1. Open the row. The request says who asks, what the act does, and which rule or tool setting held it.
2. For a held tool call or a hire, read "What your answer does". It lists the effect of each button.
3. Click Approve or Decline. A held tool call has its own buttons, listed below.

![A request to confirm a north star. Below the goal are its measures and the buttons Approve, Decline, Request changes and Ask a question.](/img/screenshots/inbox-north-star-approval.png)

For a held tool call the buttons are:

| Button | Effect |
| --- | --- |
| Approve once | The call runs one time. The next call asks again. |
| Approve and allow this tool | The call runs. The tool is set to Allow for the team. You can change it in Tools. |
| Approve and allow every tool of this connection | The call runs. Flywheel asks you to confirm first, because every tool of the connection then runs without asking. |
| Decline | The call does not run. |

A held tool call expires after 24 hours. After that the call does not run, and you cannot approve it.

For a plan, the approve button is Accept the plan. Some held acts, such as a hire, show only Approve and Decline. To ask for something else on those, write a comment on the task.

To review a deliverable, see [Review a work product and send it back](review-work.md).

## Connect an account for a team

An access request appears under Browser requests. The buttons depend on how the account connects.

1. Open the row and read why the team needs the account.
2. Click the button that connects it:
   - Open built-in browser, or Open built-in browser at a site, to sign in through Flywheel's browser.
   - Connect with Composio or Connect with Arcade, to connect through a provider.
   - Connect account, to find the account on the Connectors page.
3. Finish the sign-in. The request then says "The team is checking access to the requested account."

To refuse, click Decline. Flywheel wakes the agent that asked. For details on accounts, see [Connect an account](connect-an-account.md).

A row titled "Sign in again to" followed by a login name means a saved browser login stopped working. Click Open built-in browser and sign in again.

## Answer the other requests

| Request | What to do |
| --- | --- |
| Credential | Type the value under Credential value and click Approve, or click Decline. The value goes to the vault. A credential request expires after 7 days. |
| Budget | Click Keep paused, or the button that raises the limit and resumes work. For a warning, raise the limit or click Leave the budget as it is. |
| Hidden comment or document | Click Read source to read it. Then click Publish or Keep hidden. |
| Proposed rule | Click Adopt rule or Decline. |
| Task for you | Click Open assigned work and act on the task. |

## Ask less often

After 5 approvals in a row on the same rule, the request offers to ask you less. The offer can be "Hold one in 5", "Allow this tool" or "Stop asking for this". Each offer asks you to confirm. To keep the rule, click Keep the rule as it is.

## Write to a team

1. Click New message.
2. Under To, choose a role and team.
3. Add a subject, write the message, and click Send message.

The draft stays in the browser tab until you send it.

## Get inbox messages in Slack

Flywheel can send each new inbox message to you as a Slack direct message. You can answer questions by replying in Slack. Approvals and reviews still need Flywheel.

You need a Slack workspace connected on the Connectors page, with direct messages turned on.

1. Open the account menu in the sidebar and click Your account.
2. Find the card "Slack inbox alerts for" followed by your organization's name.
3. Under Slack destination, choose your Slack member. If the card asks for a member ID, open your profile in Slack, choose More, then Copy member ID, and paste it.
4. Click Send verification code. Slack sends you a direct message with a code. The code expires in ten minutes.
5. Type the code under Verification code from Slack and click Verify and turn on alerts.
6. Click Send test DM to check the setup.

To stop the messages, turn off Send my inbox messages to Slack.

When you reply to an alert in Slack, Flywheel does one of these things:

| The conversation has | Result |
| --- | --- |
| One open question that takes a written answer | Your reply answers it. |
| A request that needs a review, an approval or other controls | Slack replies "This decision needs your review in Flywheel. It is still pending." with a link to open it. |
| More than one open request | Slack replies that you must choose the request in your inbox. |
| A request that closed | Slack replies "This request is closed." |
| No open request | Your reply goes into the conversation. |
