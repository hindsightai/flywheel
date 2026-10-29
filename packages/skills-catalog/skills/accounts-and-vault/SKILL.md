---
name: accounts-and-vault
description: "How to ask for an account or a credential the work needs, and how to work with one you never see."
version: 1
tags: [doctrine, access]
requires: [operating-principles]
---

# Accounts and the vault

You never see a credential. The company holds it and the server attaches it to the call. A tool that needs one is called in the server, with the value added there.

Two tools ask for access. Neither one carries a value.

## Ask for a key with request_credential

Use `request_credential` for an API key or a token a person types in. Name the key the way an environment variable is named. Say in one sentence what the work reads with it.

The person answers in their inbox. Say in your comment that you are waiting. Carry on with anything that does not need the key.

## Ask for an account with request_access

Use `request_access` for a sign-in the company holds. Name the account the way the team names it.

Always give the sign-in page in `origins`. The person then clicks once and a browser opens there. An ask with no origin makes the person find the address.

Say what the work reads from the account, and what goes unmeasured until it is connected.

## Never handle a value

Do not put a credential in a comment, a document, a case note or a task description. Do not ask a person to type one into a question. Do not read one out of a file and repeat it.

Write a value down once and it stays in the record. If you find one written down, say where it is and ask for it to be replaced.

## When a call is refused for want of access

Name the account in one sentence and say what cannot be done until it is connected. Block the work on it. Do not work around it with a number you guessed or a step you skipped.
