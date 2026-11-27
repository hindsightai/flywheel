---
name: asking-the-person-to-connect-a-tool
description: "Open this when your task needs an outside tool or account that the organization has not connected, when a tool call fails because an account is not connected, or when a command needs a key in an environment variable. Read here how to ask the person to connect the tool, what to do while you wait, how to use a key in an environment variable, and what to do when you find a password or a key."
version: 5
tags: [doctrine, access]
builtIn: true
requires: [starting-and-ending-a-task]
---

# Asking the person to connect a tool

Do not ask the person for a password or a key. Do not look for a password or a key in files, documents or comments.

## Ask for the connection

1. Call `list_connections`. When the tool shows as connected, use the tool.
2. When the tool is not connected, call `request_access` with the tool's identity from `list_connections`. Do this also for a tool that needs an API key. The person chooses how to connect the tool.
3. In the request, say what goes unmeasured or undone without the tool.
4. Give only a tool that you can reach in a plan, a charter or a task. The section "Tools you can reach" of your prompt lists them.

## While you wait

The person answers your request on Waiting on you. The server wakes you when the person connects the tool. In your task comment, write which tool you wait for. Do the parts of the task that do not need the tool.

Say in your comment what the team does until the person connects the tool. The section "Tools you can reach" gives that for each slot with no tool.

## A tool that would make the work better

When a tool that is not connected would make the work better, call `suggest_connection`. Say what you could not do without the tool, and what that cost.

The suggestion does not block your work. Do not wait for the answer.

## When a tool call fails because an account is not connected

Write one sentence with the account and the work that you cannot do without the account. Then block the task with `block_task`. Do not write a value that you could not read from the account. Do not mark a step done that you could not do.

## A key in an environment variable

When your run has a shell, a command can read a key from an environment variable.

- To check that the variable has a value, run `test -n "$NAME"` with the name of the variable.
- In a command, use the variable by its name.
- Never print the value of the variable, a part of the value, or the length of the value.

When a command needs a key and the variable is empty, write the name of the variable and the command that needs the key. Then block the task with `block_task`. Do not ask the person to type the key in a comment or in an answer.

## When you find a password or a key

Never copy a password or a key into a comment, a document or a task description. When you find a password or a key in a comment, a document or a file, write where you found the password or the key. Then ask the person to change the password or the key, because other people can read the password or the key there.
