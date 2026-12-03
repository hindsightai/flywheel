# Centralized inbox

The boss should be able to open Inbox and see everything a team needs from them, understand why, and act. In the interview, finding an item under Waiting on You still left the person searching inside a task for the actual question. Success means a boss using Inbox for the first time can answer a question, review a decision, and find and resume a browser sign-in directly from Inbox.

## Approaches

We considered a request list with a work pane and a list of expandable rows. We chose the work pane. Expandable rows make short answers quick, but opening a document or browser displaces the rest of the queue. On desktop the list stays visible as the person selects and answers requests. On mobile the request uses the screen and Back restores the list position.

## What goes where

| View | Contents and actions |
| --- | --- |
| Needs action | Each outstanding obligation for the boss counts once, including assigned work, required questions, approvals, and browser handoffs. Opening an item leaves it pending. |
| Optional feedback and suggestions | The team can continue. Show what it is doing, what can still change, and how to give feedback or dismiss. These items do not increase the inbox badge. |
| Inbox | Conversations with agents, including introductions, replies, and relevant updates. Routine activity stays in the activity feed. |
| Resolved | The outcome, who acted when applicable, and when it happened. Distinguish answered, approved, declined, dismissed, and feedback window closed. |

The organization inbox spans teams. A team entry point can open a filtered view of the same items. A task, team screen, toast, or browser shortcut points to the same request. Answering from any entry point updates them all. Keep the underlying task and its history. A second genuinely distinct decision on that task gets its own item. If an agent expects an answer, it issues a structured request, even when the surrounding discussion lives in comments.

## An introduction from the team lead

On a successful catalog start, immediately deliver one message from the team lead to the boss. Show the introduction on the confirmation screen with **Reply to team lead**, which opens that same thread in Inbox. Use the actual team name and intended first work. For example:

> Hi boss, I’m your team lead for Studio YouTube. I’m going to start working on a plan for your YouTube channel.
>
> I’ll message you here when I need your feedback. In the meantime, you can reply to me here if you have any questions.

A successful start produces the introduction even before the first agent run. A refresh or retry preserves the same message. If setup requires action, put that request alongside the introduction. Only the outstanding action counts toward Needs action.

## Conversations in the inbox

Agents have roles and belong to teams. Identify them throughout the product by role and team, for example **Team lead · Studio YouTube**. Never assign or invent a personal name for an agent. Use the same identity in sender and recipient fields, reply prompts, request histories, and browser handoffs.

The list shows the sender, subject, latest message preview, and unread state. Selecting a conversation opens its messages in order and a reply composer addressed to the agent. The boss can also compose a new message. Deliver each sent message to the addressed agent with the thread context. Its reply returns to that thread, appears as unread, and remains available after navigating away. Show the difference between a sent message and a failed send; preserve the draft for retry. Unread replies and required actions have independent counts.

A thread can contain a question, approval, or browser handoff alongside ordinary messages. The boss can ask a clarifying question before deciding. Discussing a request leaves its decision pending until the boss acts. Resolving or dismissing an individual request leaves the conversation available for replies. Different topics can have different subjects with the same agent.

## What the boss sees

The row names the action or feedback topic, team or requester, and age. The pane shows the question or decision first, the evidence needed to decide, and controls labeled with their effects. Source details are available on demand. Write for the person making the decision. Show the intended recipient and content for an external send, the proposed scope for a permission, and the actual version for a plan or deliverable.

A required question says what is waiting and what answering will unblock. An optional invitation leads with the agent’s current course and the specific opportunity to influence it. For example, “I’m drafting the pilot for first-time team leads. If another audience would be more useful, tell me before recording and I can adjust the examples.” Label the item **Optional feedback** and show a deadline only when one exists. No acknowledgement is needed to continue work.

Give feedback routes the response to the responsible team with its work context. Dismiss closes the invitation immediately. It does not signal approval or change the work. An unanswered invitation closes automatically when feedback can no longer affect the named work, such as when recording starts, the reviewed version is superseded, the work ends, or a real deadline passes. Tie each invitation to an observable closing condition when it is issued. A new feedback opportunity requires a new invitation. If the window closes while the person is typing, keep their words visible and explain that the team has moved on. Never report late feedback as delivered. Required items have no generic Dismiss action; withdrawal or completion of the underlying obligation clears them.

## Input coverage

- Task questions, confirmations, checklists, item verdicts and suggested tasks retain their existing answer choices and validation. Support required onboarding inputs and optional setup suggestions.
- Plans, documents, hires, outgoing work, tool calls, staffing, skills, scheduling, goals and other governed changes show the proposal, scope, and supported decisions. Preserve version checks and approval rules. For rich review, show the artifact or open a focused review with a return to the same inbox item.
- Proposed rules and offers to stop asking show precisely which future actions would be covered. Distinguish one-time authorization from a lasting rule change.
- Account connections, credentials, and reauthentication open the appropriate connection flow from the request. Credential values go directly through the secure form and are never copied into inbox history.
- For browser sign-in, open the specific built-in session attached to the request. A discoverable browser requests control filters the existing queue. Leaving the browser preserves the pending item with Resume browser. Complete the item when the connection flow confirms success and the browser is handed back. On failure, show the recovery action on that same item.
- Budget incidents and held content expose their existing decisions, including keeping a scope paused or content hidden. A warning that requires no decision appears as an informational inbox message.
- Assigned work and human-fixable blockers identify the exact action owed. Automatic retries, missed routines and run failures alone do not create obligations. If a task and a request describe the same obligation, count once.
- People can still initiate work, edit settings, or volunteer feedback from the relevant screen. Create a request when someone owes a response. Starting a team from the catalog also creates the kickoff update described above.

## Constraints and decisions left to the builder

Use the existing waiting, inbox, attention, and domain records as the inventory. Reconcile the sidebar count, redirects and notification targets. Preserve organization access, existing decision permissions, protected information, and browser session identity. Recheck the underlying request on submission so stale tabs, retries, or concurrent actions cannot apply a decision twice. Show the recorded outcome if somebody already acted.

The builder may choose storage, indexing, migration mechanics, reuse of form components, and notification transport. Proposed defaults for design review are oldest outstanding first, an organization-scoped inbox for the boss, and closed optional invitations available in history with their closure reason. Existing required requests must be visible at rollout. For older optional asks, derive validity from the source work before displaying them. This design covers the product inbox; delivery by email or push is outside this change.

Additional proposed defaults for review:

- Route named requests to the recipient. For an organization-wide required decision, show it to each authorized recipient. One decision resolves it for all of them. For optional feedback, dismissal or one successful reply closes the invitation for that person. Other eligible recipients can respond until the shared opportunity ends.
- Informational inbox messages include a relevant deliverable becoming available, the outcome of work the person requested, or a material warning affecting that work. A decision already visible in Resolved does not also generate a separate message merely because another authorized recipient answered it.
