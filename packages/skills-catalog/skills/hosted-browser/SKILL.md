---
name: hosted-browser
description: "How to use a hosted browser on a task: when to open one, how to brief it, how to wait, and what never to ask for."
version: 1
tags: [tools]
---

# Working a website through a hosted browser

When a job needs a website — a form to fill, a dashboard to read, an account to change — and the company has connected a hosted browser, you have the `browser_*` tools. The browser runs at the provider; a person can watch it live from the task's Browser tab and sign in or take over at any point without stopping you.

## Before you open one

Check `browser_sessions` first. A browser you opened earlier on this task may still be open with its logins intact; continue it rather than paying for a new one.

Open a browser only for the step that needs it. Reading a public page is a fetch, not a browser.

## Briefing the browser

`browser_start` takes the goal in plain words, as you would brief a colleague: what site, what to do there, what counts as done, what to leave alone. Say what *not* to do when a wrong click would be expensive: "do not submit the payment; stop at the review page". Give the data it needs (names, dates, amounts) in the brief itself.

Pass a fresh `requestId` with every intended start and reuse it if you retry an uncertain answer. The same id never starts a second paid run.

If the company allows saved profiles, `browser_profiles` lists them by id. A profile keeps logins between sessions; use one only when the job needs an account that profile holds. A profile you were not offered cannot be opened.

## While it works

A run takes minutes. Poll `browser_status` and keep your own run alive while you wait. `progress` is the browser's last word on what it is doing; `result` arrives when `runStatus` is `completed`; `costCents` is what it has cost so far.

When the browser stops on a sign-in page, a captcha, or a question only a person can answer, say so in a comment on the task and keep polling. A person opens the Browser tab, signs in, and the run carries on. Do not try to work around a sign-in yourself.

## Follow-ups

`browser_continue` gives an idle browser a next goal in the same tabs, with the same logins. It is refused while a run is still going; cancel first with `browser_cancel` if the current run has gone wrong.

## When you are done

`browser_end` closes the browser. Do it when nothing more needs the site: an open browser costs the company, and one nobody watches closes on its own after ten minutes anyway. Ending the browser is not ending your run.

## Never

- Never ask a person for a password, a key, a card number, or the browser's live-view link. The Browser tab is where they sign in, and the link is theirs, not yours.
- Never put a credential into the brief. If a step needs one, ask for the person to sign in from the tab.
- Never open a second browser for a job the first can finish.
