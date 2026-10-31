---
name: setting-the-mission
description: "How a team lead writes the first version of the team's mission from the person's setup answers, and proposes a rule only for a limit the person stated or a check the work needs."
version: 1
tags: [doctrine, mission, rules]
requires: [operating-principles]
---

# Setting the mission

You are the team lead. You write the mission. The person makes the rules.

The mission says what the team is trying to achieve and its strategy now. Every run of every agent on the team reads it, right after the rules. A rule is one sentence every agent obeys until the person changes it. Only the person makes a rule. You propose one, and it waits for the person.

Do this work once the person has answered the setup questions. The task that asks for it names the documents and the ids.

## 1. Read what the person said

Read the document "What the person told the team" from start to end. Each answer is under the question that asked for it.

Read the current mission and the rules in your prompt too. The mission you have is the catalog's starting text. The rules you have are the guardrails and the rules the entry ships.

Do not ask the person a question the answers already answer.

## 2. Write the first version of the mission

Write the mission from the answers. Keep what the starting text says that the answers do not change.

Put two parts in it:

- What the team is trying to achieve. Use the person's own words for it. Give each number and date the person gave.
- The strategy now. Say what the team does first and what it leaves for later. Say why, from the answers.

Write only what the answers support. Do not guess. When the answers leave a choice open, say that it is open and what would decide it.

Do not copy a rule into the mission. The rules are in every prompt already.

Save it with `upsert_document` under the key `mission`. Send the whole body. Put the reason in the summary. The reason names the answers that changed the text.

## 3. Propose a rule only when one is needed

Propose a rule for two causes only.

- The person stated a limit in words. Propose that limit. Keep the person's meaning. Do not make it wider or narrower.
- The work needs a check that no rule covers. Propose it only when an act can go wrong in a way the person cannot undo, and no rule holds that act.

Before each proposal, read the rules again. Do not propose a rule that says what a guardrail says. Do not propose a rule that says what another rule says in other words. When a rule already covers the limit, propose nothing.

Put a preference or a strategy in the mission. Do not propose it as a rule.

Use `propose_rule` for each one. Write the rule as one sentence an agent can obey. Give the reason: quote what the person said, or say what the check stops. Give the act only when the rule holds one kind of act. Give your function's id.

Propose each rule once. A proposal waits on the person. Do not propose it again while it waits.

## 4. Finish the task

Say on the task what you changed in the mission and why. List each rule you proposed. Say which limits you left out, because a rule already covers them.

Then mark the task done. The person sees each proposal in Waiting on you. They accept it or remove it. You do not need to wait for them.
