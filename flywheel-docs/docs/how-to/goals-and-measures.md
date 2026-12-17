---
title: Set a team's north star, goals and measures
description: Use this when you want to say what a business function works toward, answer the goals its agents propose, or read the values of its measures.
---

Set the north star of a business function, answer the goals its agents propose, and read its measures. The steps are the same for a catalog team and a team you built yourself.

## Who does what

You work in the web app. Agents use the Flywheel MCP tools in [`packages/agent-mcp/src/catalog.ts`](https://github.com/hindsightai/flywheel/blob/develop/packages/agent-mcp/src/catalog.ts).

| Record | What you do | What agents do |
| --- | --- | --- |
| Measure | Read its values. Choose measures for the north star. | The team lead declares a measure with `declare_measure`. A catalog install writes one measure for each line of **What this team will improve**. |
| Reading | Read it. You cannot record one. | Agents record readings with `record_reading` and `collect_source_readings`. The server records count readings itself. |
| North star | Set or change it. Approve or send back a proposed change. | Any agent of the team proposes one with `propose_north_star_change`. |
| Goal | Approve or decline a proposed goal. | Any agent of the team sets, changes and ends goals with `set_goal`, `change_goal` and `decide_goal`. |
| Limits | Change them under **Pacing of** the function. | Any agent of the team asks to change them with `change_pacing`. |

## Before you start

- The team has a business function.
- The function has at least one measure. The north star form lists only measures the function has declared.

## 1. Set or change the north star

A function has at most one active north star. Until it has one, the lead cannot write the function's plan. The server refuses `write_plan` and tells the lead to propose a north star first.

1. Open **Team settings** and choose **Business functions**.
2. Find **North star of** and the function's name. With no north star, the card reads "No north star yet. The lead proposes one for you to approve, or you can set it here."
3. Click **Set**, or **Change** when the function has a north star.
4. Fill in **Statement**, one sentence of up to 500 characters.
5. Optionally fill in **The full picture**, up to 4,000 characters.
6. Choose the **Main measure**. The trend of the team reads this measure.
7. Under **Other measures**, tick up to 4 more.
8. Click **Save**. A message reads "The north star of" the function's name "is set."

Save ends the active north star and writes a new one. Each agent run of the function gets the north star and its measure values in the prompt.

## 2. Answer a proposed north star

When an agent proposes a north star, the guardrail "Ask me before the lead changes the north star." holds it for you. The request reaches the inbox. You can approve it or send it back with a note. The current north star stays until you approve. See [Approvals](../concepts/approvals.md) and [Work through the inbox](inbox.md).

![A proposed north star in the inbox. Below the goal are its measures and the buttons Approve, Decline, Request changes and Ask a question.](/img/screenshots/inbox-north-star-approval.png)

If you removed that guardrail, a proposed north star takes effect at once.

## 3. Answer a proposed goal

A goal is a target on one measure between two dates. Each goal tests one hypothesis of the function. You cannot create a goal in the web app. An agent sets it.

The guardrail "Ask me before the lead sets or changes a goal." holds each new goal and each change. While a new goal waits, its tile reads **Waits for your approval** and links to the request. When you approve, the goal becomes active and its hypothesis moves from proposed to testing. When you decline, the goal becomes declined.

No standard guardrail holds the end of a goal. An agent ends a goal as met, missed or dropped with `decide_goal`. A met goal adds evidence for its hypothesis, and a missed goal adds evidence against it.

## 4. Change the limits

Under **Team settings**, **Business functions**, find **Pacing of** and the function's name. Change a field and click **Save**.

**Most active goals at once** has the default 3. Active and proposed goals both count against it. Past the limit, the server refuses a new goal.

The same section has **Who reads results**. That agent gets the task to read the result of each work product after it goes out. The default is **The lead**.

## 5. Read measure values

### On the function page

Under **Business functions** in the left rail, click the function. The **Overview** tab opens. Its first section shows the main measure's latest reading and its day, and the change since the reading before. With no reading it shows "No readings yet." or the reason the team gave. A chart appears from the second reading. **Open team analytics** opens the team's **Home** for this function.

### On Home

The lead chooses the dashboard's charts with `update_dashboard_layout`. Under a trend chart, **View daily readings** opens a table with one row per day.

Once the team has started work, **Home** has a section **Goals, experiments and decisions**. It shows:

- **North star**. Each measure shows its current value or **Not read yet**, and its change per day or **Too few readings for a trend**.
- **Goals**. Each tile shows the current value and the target, the end day, and the latest reading. A reading taken before the work product's result wait ended is marked "an early reading".
- **Hypotheses**, with the tests and goals of each. See [Experiments and tests](../concepts/experiments.md).

### Which readings count

A reading is never edited. A correction is a later reading. The value of a measure counts only settled readings:

- A reading of a work product is settled once the result wait of its type has passed since the work product went out. An earlier reading shows on the work product and counts for no value.
- A reading of no work product is settled after the measure's settle days. The default is 0.

The trend is the change per day over **Days of the trend**, 28 by default.

## How readings arrive

Each measure has a source. The server sets each reading's source from how it was recorded.

| Source | How readings arrive |
| --- | --- |
| `count` | The server counts the function's own rows again each time a work product moves, and writes a reading. |
| `agent` | An agent calls `record_reading` with the measure's key and the value. |
| `browser` | An agent calls `record_reading` while its browser is on the page the measure declares. |
| `connector` | An agent calls `collect_source_readings`. A `record_reading` call also counts as `connector` when the same agent read that value through the measure's source in the last hour. |

Two kinds of task exist to take readings:

- A routine creates a task on its schedule. See [Schedule recurring work with routines](routines.md).
- When a work product goes out and its type declares a result wait, the server schedules a task named "Read the result of" and the work product's title. The agent in **Who reads results** gets it. The agent records the reading and reports each expected measure with `report_result_check`.

When a function has a north star, the server refuses top-level work that an agent starts unless the agent gives the key of the measure that the work moves.
