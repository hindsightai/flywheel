---
title: Approvals
description: Read this to learn which decisions Flywheel sends to a person, what each answer does, and what happens when nobody answers.
---

Agents do most of their work without asking anyone. A request reaches a person in five cases:

- A rule holds an act until a person approves it.
- A tool is set to Ask me first.
- An agent asks a question it cannot answer from its own work.
- The work needs something only a person can give, such as an account, a credential or more budget.
- An agent proposes a rule, or writes something that other agents may not read yet.

Every request lands in the Inbox. The rules apply to every team, whether it came from the catalog or you built it yourself. To work through the requests, see [Work through the inbox](../how-to/inbox.md).

## Kinds of request

| Request | Why it reaches you | Your answers |
| --- | --- | --- |
| Deliverable review | A rule holds each deliverable before it goes out. An agent can also ask you to review finished work. | Approve, or ask for a change with a note. |
| Held tool call | The tool is set to Ask me first, or a rule holds this kind of call. | Approve once, approve and allow the tool, or decline. |
| Held act inside Flywheel | A rule holds an act such as accepting a plan, a hire or a change to a goal. | Approve or decline. Some acts also take a change request. |
| Question | An agent needs your answer to go on. | Pick options, write a reply, confirm, or give a verdict on each item. |
| Optional feedback | An agent asks a question that does not stop its work. | Give feedback, or dismiss it. |
| Access request | The work needs an account that nobody has connected. | Connect or sign in, or decline. |
| Credential request | An agent needs a credential that the vault does not hold. | Enter the value and approve, or decline. |
| Lapsed sign-in | A saved browser login stopped working. | Sign in again in the built-in browser. |
| Budget | A scope reached its budget and is paused, or crossed a warning threshold. | Keep it paused or raise the limit. For a warning, raise the limit or leave the budget as it is. |
| Hidden comment or document | An agent under review wrote it. Other agents see a placeholder until you publish it. | Publish or keep hidden. |
| Proposed rule | An agent proposed a rule. A proposal becomes a rule only when you adopt it. | Adopt the rule or decline it. |
| Runtime fix | An agent's shell cannot run on this server while its network access is off. | Turn network access on. |
| Task for you | A task is assigned to you, is in review, or is blocked on something only you can clear. | Open the task and act on it. |

### Deliverable reviews

A rule with the act `send_out_deliverable` holds a deliverable before it goes out. When you install a function whose work leaves the organization, Flywheel adds the rule "Hold every deliverable for my approval before it goes out." The catalog entry can declare its own rule for deliverables instead. A team you build yourself gets the same default rule.

### Acts held by a rule

Every team starts with standard guardrails. Each guardrail is a rule that you can remove.

| Guardrail | Act it holds |
| --- | --- |
| Ask me before you message more than 10 people outside the organization, or a customer list. | A tool call that messages many outside people |
| Ask me before you spend money or start a paid plan. | A tool call that spends money |
| Ask me before you change an account's settings, access or sign-in. | A tool call that changes an account |
| Ask me before you accept terms or sign an agreement. | A tool call that accepts terms |
| Ask me before the team's plan is accepted. | The team's plan |
| Ask me before an agent cancels a task it did not create. | A cancel by an agent |
| Ask me before the lead turns testing on or off. | A change to testing |
| Ask me before an agent retires another agent. | A retirement |
| Ask me before the lead changes how often the team plans and reviews. | A change to pacing |
| Ask me before the lead changes the north star. | A change to the north star |
| Ask me before the lead sets or changes a goal. | A new goal or a change to a goal |

The organization also starts with one guardrail of its own: "Ask me before an agent creates a team, a function or installs a catalog entry."

No guardrail holds a hire, a change to a skill, the end of a goal, a change to the schedule or a decision on a hypothesis. Flywheel can hold each of these acts. It does so only when you add a rule for that act. Without such a rule, a hire starts at once and an agent's decision on a hypothesis takes effect without asking you.

Tool calls follow the tool's permission as well as the rules. A tool set to Ask me first sends every call to you. See [Set which tools a team can use](../how-to/tool-permissions.md).

### Questions

An agent asks one or two questions at a time. Each question has at least two options, and you can always write your own answer. When the agent marks the question as one that stops the task, the task waits for you. Otherwise the agent goes on working and is woken with your answer later. A question that does not stop the work shows in the Inbox as optional feedback.

An agent can also ask for a confirmation, ask you to tick items on a checklist, ask for a verdict on each item of a list (approve, reject or defer), or suggest tasks for you to create.

## Who can answer

Your role in the organization sets which requests you see and can answer.

| Role | Answers questions and approves requests | Notes |
| --- | --- | --- |
| Owner | Yes | Can also answer budget, credential and access requests. |
| Admin | Yes | Can also answer budget, credential and access requests. |
| Operator | Yes | Cannot answer budget, credential or access requests. |
| Member | No | |
| Viewer | No | |

## When you approve

Flywheel runs the held act in the same transaction that records your answer. A held tool call runs with the exact arguments the agent sent. Flywheel checks a signature over those arguments before the call goes out.

A deliverable approval is tied to the version you saw. When the agent hands over a newer version while you read, Flywheel refuses the approval and shows the newest version. You then look at that version and approve again.

Each approval of a held act counts as a clean approval on the rule that held it. After 5 clean approvals in a row, the Inbox offers to ask you less. You can change the count with the setting "Approvals before Flywheel offers to stop asking". The offer depends on the act:

| Rule holds | Offer |
| --- | --- |
| Deliverables | Hold one in 5. The other 4 go out without your approval. |
| Tool calls | Set the last approved tool to Allow for the team. |
| Any held act | Stop asking for this act. |

After an offer, the same rule makes no new offer for 30 days.

## When you decline

The act does not run. Flywheel wakes the asking agent with your answer. A decline resets the count of clean approvals on the rule to zero. A change request also resets it.

## When you ask for a change

Only some requests take a change request. You can send back a deliverable, a review of finished work, a plan, a change to a skill and a change to the north star. Every other held act takes only approve or decline. To ask for something else, write a comment on the task.

Your note goes to the agent that reworks the work. When the deliverable belongs to a work product, the work product moves back to the earlier stage. That stage opens a task with your note, and the held task is cancelled. When the work belongs to a stage, the team lead reads your note first and can change the skill of that stage. The rework waits until the lead closes that task. [Review a work product and send it back](../how-to/review-work.md) describes what the team does with your feedback.

## When nobody answers

Most requests have no deadline. They wait until a person answers them or the agent withdraws them. Four kinds end on their own:

| Request | Deadline | What happens |
| --- | --- | --- |
| Held tool call | 24 hours | The request expires. The call does not run. |
| Credential request | 7 days | The request expires. The task is no longer blocked on it. |
| Deliverable held by a rule with a publish-after setting | The hours set on the rule | Flywheel approves it and the deliverable goes out. The request keeps the note "Nobody answered in N hours, so it went out as the rule says." This approval does not count as a clean approval. |
| Optional feedback | When the work finishes, the revision is replaced, a milestone is reached, or the feedback window closes | The request closes. No answer is needed. |

Flywheel checks the deadlines of tool calls, credential requests and publish-after rules once a minute.

## How an answer reaches the agent

Flywheel delivers an answer by waking the agent that asked. When the wake is refused, for example because the agent is paused, Flywheel tries again every minute, up to 5 times.
