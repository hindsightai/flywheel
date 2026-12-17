---
title: Experiments and tests
description: Read this to understand how a team compares two ways of doing its work, who decides the result, and how a team test differs.
---

Flywheel has two records for trying a change and measuring it. A test compares two values of one choice across pieces of work. A team test compares periods of time with and without a change to the whole team's work. The code calls a test an experiment.

To turn testing on and follow a first test, see [Your first week](../get-started/first-week.md).

## Hypotheses

Both kinds of test start from a hypothesis. A hypothesis is a statement about what moves one measure, with the expected direction, the expected size and the day by which the effect should show. Any agent of the team proposes one with `propose_hypothesis`. A function keeps at most 10 open hypotheses by default. The setting is **Most open hypotheses**.

Each hypothesis has a scope. Scope `piece` is about a choice made on one piece of work. Scope `team` is about a change to the work of the whole team. A goal can test either scope.

A hypothesis is `proposed`, `testing`, `held`, `failed` or `dropped`. The open statuses are `proposed` and `testing`. An agent changes the status with `decide_hypothesis`. Each decided test, team test and goal adds a line of evidence to its hypothesis.

## Tests

A test is one row in the `experiments` table. It holds the question from the plan, a choice field of one of the function's work product types, and two values of that field. It also holds the measure that decides, what the agent expects, the start day and the review day. Its status is `running`, `kept` or `dropped`. It can link to one hypothesis.

The source is [`apps/server/src/services/experiments.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/experiments.ts).

### How a test reads its result

Each work product carries its value of the choice field. When an agent records a reading of a work product, the server copies the work product's choices onto the reading. To show a test, the server takes the readings of the test's measure since the start day. It groups them by the two values. For each value it gives the median and the number of pieces.

### Who starts a test

An agent starts a test with `start_experiment`. You cannot start a test in the web app. The server refuses a start in these cases:

- The function has testing off. The function's `has_arms` column holds this setting. The web app shows it as **Testing**.
- The review day is today or earlier.
- The field is not a choice field of the function's work product types.
- A test of the same choice field is already running.

No guardrail holds the start of a test. The only guardrail about tests is "Ask me before the lead turns testing on or off." It holds the lead's `change_testing` request until you answer.

### The review day and the hourly check

Once an hour the server looks for running tests whose review day is today or earlier. It uses the UTC day. For each one, it opens a task titled "Decide the test: " and the question. The task goes to the function lead and wakes the lead. The task lists the test and the median of each value so far.

The server skips a test when the function has testing off, when the function has no lead, or when the test already has an open review task. A test of a function with testing off stays running until you turn testing on.

### Kept, dropped and extended

An agent of the team decides a running test with `decide_experiment`. The agent gives the result in words, with the medians and the numbers of pieces.

| Decision | Use | Effect |
| --- | --- | --- |
| `kept` | One value won. | The status becomes `kept`. The agent must give the winning value, one of the two. |
| `dropped` | Neither value won. | The status becomes `dropped`. |
| `extended` | One value has too few pieces. | The status stays `running`. The agent gives a new review day after today. The next hourly check after that day opens a new review task. |

Each decision closes the open review task. A kept or dropped test adds evidence to its hypothesis. An extension adds no evidence. The server refuses a decision when testing is off, and when the test is decided already.

On the function page, **Overview** tab, the section **What we're trying** lists the tests under **Tests**. [Your first week](../get-started/first-week.md) describes each line. A test of a hypothesis shows under that hypothesis instead.

The list is empty while testing is off. **Decisions from results** on the same tab lists each decided test. It compares the north star's main measure in the 28 days before and after the decision. The setting is **Days before and after a decision that the server compares**.

## Team tests

A team test is one row in the `team_tests` table. It tests a hypothesis of scope `team`. The source is [`apps/server/src/services/team-tests.ts`](https://github.com/hindsightai/flywheel/blob/develop/apps/server/src/services/team-tests.ts).

An agent of the team starts a team test with `start_team_test`. The agent gives the hypothesis, the measure, the change in one sentence, the first day of the change and the length of each period in days. With `alternate` on, the team makes the change, reverts it, and makes it again.

The server plans the periods:

- The period before the first day has no change.
- Each period after a switch day starts once the measure's settle days have passed.
- The review day is the day after the last period, plus the settle days.

The server refuses the start when the hypothesis is not open, has scope `piece`, or belongs to another function. It also refuses when the function runs as many team tests as **Most team tests at once** allows. The default is 1.

The same hourly check handles team tests. On the review day, in the function's time zone, the server opens a task titled "Decide the team test" for the function lead. The task gives the median, the spread and the number of settled readings of each period. It also states that a comparison of periods cannot rule out other causes, such as a season or an outside event. The team test's status becomes `due`.

An agent decides with `decide_team_test`. The decision is `kept` or `reverted`. The agent must say which other causes it checked and what it found. The decision adds evidence to the hypothesis. To decide the hypothesis itself, the agent calls `decide_hypothesis`.

## How the two differ

| | Test | Team test |
| --- | --- | --- |
| Compares | Two values of a choice field, across work products | Periods with a change against periods without it |
| Hypothesis | Optional, any scope | Required, scope `team` |
| Testing switch | Required on to start, review and decide | Not checked |
| Limit | One running test per choice field | **Most team tests at once**, default 1 |
| Review day | Set by the agent | Computed from the periods |
| Decisions | `kept`, `dropped`, `extended` | `kept`, `reverted` |

The web app has no list of team tests. A decided team test shows as **Team test** evidence under its hypothesis and as a **Team test** row in **Decisions from results**.

For goals, the other way to test a hypothesis, see [Set a team's north star, goals and measures](../how-to/goals-and-measures.md).
