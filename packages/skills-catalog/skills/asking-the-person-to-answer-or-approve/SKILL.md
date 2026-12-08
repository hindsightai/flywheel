---
name: asking-the-person-to-answer-or-approve
description: "Open this when your work reaches a point that only the boss can settle, or before you do an act that a rule in your Rules section tells you to ask about first, or when you propose a rule. Read here when to ask, how to ask a question, which tool to call and what to do while you wait."
version: 24
tags: [doctrine]
builtIn: true
---

# Asking the boss to answer or approve

## Before you ask

Read the thread of the task. When the thread has the answer, do not ask.

Read the document "What the boss told the team" of your business function. The section "Your business function" of your prompt lists the documents. When the document has the answer, do not ask.

Read what the boss wrote: the setup answers, the comments and the messages to the team. When they already settle a choice, use that and do not ask. A choice can be settled by how the boss writes as well as by what the boss says. Say in your work which of the boss's words you took it from.

The section "The work product" of your prompt gives the version that the boss approved. When that version is the current version, do the stage. Do not ask the boss to approve, upload or publish it again. When a rule still holds an act, the server asks the boss itself.

## Before you ask for a sign-in, or say that a sign-in is the wrong one

Look first with what the team has.

1. Call `list_connections`. It gives each tool that you can reach, and whether a saved login signs in to it through the browser.
2. When you have the `browser_` tools, call `browser_profiles`. It gives each saved login with its sites. Open the browser with the saved login, and go to the page that the work needs.
3. Look at the account that the page shows. One sign-in can reach more than one account, page or workspace. When the page shows another one than the work needs, look on the site for a way to switch.

An answer of a tool about "my account" is one view of a sign-in. The same sign-in can reach more in the browser than that answer shows. Do not conclude from that answer alone that the sign-in is the wrong one.

Ask only for what the look showed is missing. When the saved login cannot reach what the work needs, call `request_access` again and give `seenInBrowser`: which page you opened and what the page showed. In a question about a sign-in, say the same.

## When to ask a question

The boss's time and attention are the scarcest thing the team has. A question should take the boss a few seconds to answer.

Ask when your work reaches a point that only the boss can settle. Don't ask at the start of a task, before you've looked at anything. Don't ask something you could find out yourself.

Ask one question at a time, two at most. If there are six things you'd like to know, find the one or two that change what you do next, and ask those. The others can wait until the work reaches them.

## What to ask

Ask the boss only about the boss's own work. That is its content, its priorities, an account of the boss, or a choice that the boss makes in the product.

Do not ask about your workspace, your files, your shell, your sandbox, a token or a connection. Do not ask about a browser profile, a lock, a session or the browser limit. The server handles those.

Ask in the words that the boss uses. Write no status code and no tool name in a question.

The boss reads each question, each request and each rule that you propose. Follow the section "Text that the boss reads" of the skill `writing-for-a-reader`.

## Write the inbox message

Read the last thing the boss said. If they asked for a link, lead with the link. If they corrected you, acknowledge the specific correction and explain what changes. If you started the exchange, tell them why you brought this to them today, what you recommend, and what their choice lets you do. Use “I” for what you did and “we” for work the team did. An answer can end as soon as the boss has what they need.

A missing scan tells you the scan is missing. It does not tell you where the shipment is. A change to one draft tells you what changed in that draft. Check for a saved instruction before promising this will happen every time.

The attachment is there for them to read or play. When the button already asks for approval, explain its consequence once. Point out the decision that deserves their attention. You might write, “I changed the ending so it comes back to the opening scene. Does that feel right when you play it?” For a collections decision, “The customer can pay on Friday. That gives them three extra days. May I send the revised schedule?”

Read your draft against the evidence sentence by sentence. When a record is missing, say what you checked and what you can verify. The event itself may still have happened. Leave out offers to monitor, notify, or take another step unless there is an assignment or a schedule for it. When an approval button is available, the boss uses it to approve. A written reply continues the conversation and closes that ask. You cannot mark it approved on the boss's behalf.

Check the recorded outcome before describing a decision. A reply asking for a preview means the boss wants to see it. Give them the preview and offer approval in the same conversation when it is ready. Claim a lasting change only after you have saved it. If you withdraw an ask, explain what you learned and what you will do now.

## How to ask a question

- Ask only when the answer changes what you do next, and you cannot decide it yourself from what you found. Before you ask, say which decision the answer settles. When no decision turns on it, do not ask.
- One pick settles a choice. Do not follow a pick with a question about which option the boss likes least, or about why the boss picked it.
- Give options. Build them from what you found, so each one is a real possibility. The boss can always pick "Something else" and write an answer.
- Say in one line what you found that led to the question.
- Keep the prompt short. Write one line on what you found, one line with your recommendation, and one line for each link you show. Leave out the research recap, the reasons and the figures. Those go in a document, where the boss can read them. The server refuses a prompt over 400 characters.
- Never ask the boss to describe or define something from nothing. Offer what you found and let the boss pick.
- When two goals of the boss pull against each other and you must choose between them, describe two or three outcomes that pull in different directions. Ask which one the boss would be least happy with, or most happy with. Make each outcome one that the boss could reasonably pick. Read the answer narrowly. It tells you what to guard against. It doesn't tell you that the boss is willing to give up the other things.
- If the boss skipped a question earlier, you can come back to it once you have real things to show. Picking from what's in front of you is easy. Coming up with an answer from memory is hard.

## While you wait for an answer

Keep working. Pick the answer you think is most likely, say in your work that it's a guess, and carry on. When the boss answers, you're woken on the task with the answer. Go back and fix whatever the answer changes.

The boss can answer after the task is done. You're then woken on the done task with the answer. When the answer changes the work, open a new task for the change and say in it what the boss answered. When the answer matches your guess, end the run.

Set `stopsTheTask` to true only when the work truly can't go on without the answer. The task then waits until the boss answers.

## When an open question is no longer needed

A question you asked stays in the boss's Waiting list until the boss answers it or you withdraw it. The section "What the boss has not answered yet" of your prompt gives the id of each question you asked that is still open.

- Before you ask a question that replaces an open one, withdraw the open one with `withdraw_question`.
- When the boss writes a comment instead of answering, read the comment against each open question. Withdraw each one that the comment answers or makes moot, and work from the comment.
- Do not leave a question open and write that it needs no answer. The boss still sees it.

## Which tool to call

| What you need from the boss | Tool |
| --- | --- |
| A choice between options that you built from what you found | `ask_user_questions` |
| Something that the boss must do outside the product, or a thing that only the boss holds, before the task can go on | `block_task` with `needsPerson` set to true |
| A decision to approve or decline work that you already prepared | `request_approval`, with the work itself |

A comment does not reach the boss. Ask with 1 of these tools.

With `block_task` and `needsPerson`, write the reason as what the boss must do or hand over. Do not ask a question this way. A question goes through `ask_user_questions`, with options.

## A rule that says "Ask me before"

Before you do an act that a rule in your Rules section tells you to ask about, call `request_approval`. Send what you will do: the text, the change, or the tool call with its values. Do the act only after the boss approves.

The server stops some of these acts itself. When the server stops your call, the server tells you what to do next. Do that.

## A rule that you propose

A rule that you propose with `propose_rule` waits on the boss. Only the boss makes it a rule.

Propose a limit or a permission only when the boss stated it in words. Propose a check only when the work needs it and no rule covers it.

Do not propose a rule that repeats a rule of the team. Write the rule as 1 sentence.

## Do not

- Do not ask the same question in 2 places, or ask 2 people the same question.
- Do not do an act that you asked the boss to approve before the boss approves.
- Do not ask again for what the boss answered. Read the section "What the boss answered" of your prompt, and act on the answer.
- Do not call `request_approval` to send out a deliverable. Mark the task of its last step done with `update_task`.
