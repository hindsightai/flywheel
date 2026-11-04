---
name: testing-a-strategy
description: "How a team tests two values of one choice of its deliverables, compares the medians from read_progress, and writes the result into the plan."
version: 3
tags: [doctrine, numbers, plan]
requires: [operating-principles, metrics-and-ledger]
---

# Testing a strategy

Test a choice when you do not know which value gets the better number. Do not guess. Run both values and compare them.

The team lead runs the test and writes the result. The agent that makes a deliverable sets its choices. The agent that reads the numbers records them.

## 1. Pick one choice and two values

Pick one choice field of your deliverable type. The server copies the choice fields onto each reading. A field that is not a choice gives no median. Pick two values of it.

Pick the number the test must move. Use a number your function reports.

Decide how many deliverables each side needs before the test starts. Read the daily points from `read_progress` first. When the number changes a lot from one deliverable to the next, each side needs more deliverables.

Write the test into the plan under "What we do not know yet". Name the choice, the two values, the number, the first day, the last day and the count each side needs. Give the reason.

## 2. Run the two values for an equal time

Give each value the same length of time. Run one value first and the other next, or change value on each deliverable. Do not give one value the better days.

Keep everything else the same. Do not change the other choices. Do not change the times the work goes out. Do not change the amount of work. Do not change another part of the plan while the test runs. If something else must change, stop the test. Start it again after the change.

## 3. Set the value on each deliverable

Set the choice field on the work product before it goes out, with `update_work_product`. The server copies the choices onto each reading. A deliverable with no value in the field does not count.

## 4. Record a reading per deliverable

Record each reading with `record_reading`. Give the deliverable's work product.

Read each deliverable at the same age. A number grows after the deliverable goes out. A comparison of an old deliverable with a new one compares their age, and not the choice.

## 5. Compare the medians and the sample sizes

Call `read_progress` with your function's id and the name of the choice. Give the first day of the test and the last day of its readings.

Each number gives one median per value and its sample size. The sample size is the count of deliverables behind that median. The server counts the newest reading of each deliverable once.

The server gives a median and a count. It gives no other statistic. Do not calculate one and report it as the server's.

## 6. Call the result only when each side has enough

The test is open while either side has fewer deliverables than the count you decided in step 1.

A median over few readings moves when one reading changes. Ask this question: if the best deliverable on the higher side had gone out on the other side, would the order of the medians change? If it would, the result is not settled. Run the test longer.

Call it a tie when the two medians are close and the sample sizes are large. A tie is a result. Keep the value that costs less work.

When the sample sizes of the two sides are far apart, say so with the result.

## 7. Write the result into the plan

The team lead revises the plan with `write_plan`.

- Remove the test from "What we do not know yet".
- Put the value that won into "The process for each measure", under the process that sets the choice. Remove the value that lost.
- Write the next test under "What we do not know yet", when there is one.

Give the reason. The reason names the choice, the two values, the two medians, the two sample sizes and the dates.

When you are not the lead, write the medians and the sample sizes on the test's task. Tell the lead.

Read the number again after the change. If it gets worse, write the earlier value back into the plan. Give that reason.

## 8. Propose a rule only when the person must decide

The result of a test goes into the plan. It is a method. Do not propose it as a rule.

Propose a rule only when the value that won needs an act that only the person can allow. Use `propose_rule`. Give the medians and the sample sizes as the reason.
