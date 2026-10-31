# Delegation, audit and routines: Hotsauce against Paperclip

Date: 2026-10-31, 03:00 to 03:45 UTC. Written from a walk of both products in one browser, and from their APIs.

**The question.** When an agent hands work to other agents, can a person see who asked for what, why, in what
order, and what each run did? Can they prove it later? And how does each product run work on a clock?

**What I walked.**

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` | `localhost:3100`, SSH tunnel to the Hostinger host |
| Organization | "My organization" (YouTube team): 5 agents, 70 tasks, 7 routines, two days old | "Media Network" (`MEDA`): 25 agents, 488 tasks, 28 routines, two weeks old |
| Delegation in the data | 68 child tasks under 2 parents. MYORGA-11 has 67. | 195 child tasks under 36 parents. MEDA-145 has 28. |

The Paperclip organization is older and larger. Where a difference comes from that, I say so.

## 1. Delegation: one agent hands work to others

### What Paperclip shows

- **A reporting tree.** Network Director at the top, a Producer or Lead per channel, then each channel's
  workers. The Agents page has a list view and an org chart view. At the default zoom the chart's cards are too
  small to read.
- **Who may delegate.** Each agent has Permissions / Trust: "Can create new agents", "Can create/import skills",
  "Can assign tasks". Delegation is a permission a person grants, per agent.
- **The parent shows its plan and its children.** MEDA-145 "Daily shorts start" holds the Producer's dispatch
  plan: each video's stage tasks, which editor takes which task in what order, and what moves. The side panel's
  Tasks tab shows "25 of 29 complete", a progress bar, the "Next action", and every child with its status.
- **The child shows where it came from.** MEDA-147 "Script: McDonald's coffee lawsuit" shows:
  - Parent MEDA-145.
  - Blocked by MEDA-146, the fact sheet. The script cannot start until the fact sheet is done. The order is
    data, not prose.
  - Reviewers: the Producer. Approvers, Monitor and Watchdog are fields too.
  - "Originating: Board via Generated Genius AI Producer". The chain of authority is one line.
  - Created, started and completed times.
- **The run that made the child is on the child.** An "Activity" row on MEDA-147 expands to "5m 10s · 14 tools ·
  27.0k tokens" and replays the Producer's run step by step: "Briefs are written. Now I'm creating the issues in
  order (fact sheet, script, build, upload)…".
- **Every task records its origin.** In the data: `originKind` (292 manual, 196 `routine_execution`),
  `originRunId`, `createdByAgentId`, `requestDepth`, `executionPolicy`, `reviewPolicy`.

### What Hotsauce shows

- **No tree of agents.** The agents list groups by team (Task 3.2) with a "reports to" line. There is no chart.
- **Delegation is not a permission a person sets.** A catalog entry denies the `Agent` tool to workers. A person
  cannot see or change who may hand out work.
- **The parent lists its children, flat.** MYORGA-11's Subtasks tab lists 67 children. Titles are cut off
  ("Editor states what it can …"). It shows no progress, no next action and no assignee. The banner reads "Waiting
  for 1 subtasks to finish", a grammar fault.
- **The child shows less.** MYORGA-12 shows Parent MYORGA-11 and "Producer created this task" in the thread. It
  has no order ("No relations"), no reviewer field, no chain of authority, and no link to the run that created it.
  The Producer's review is a comment: "Accepted. I move this task to done."
- **What the delegation was for.** Many of MYORGA-11's 67 children are agents questioning each other: "Editor
  states what it can produce from a script", "Publisher confirms whether…". Hotsauce's Producer used delegation to
  discover what its own team can do.

### The difference

| Question a person asks | Hotsauce | Paperclip |
| --- | --- | --- |
| Who may hand out work? | Not visible. Set in the catalog entry's denied tools. | Per agent, a switch: "Can assign tasks". |
| Who asked for this task, on whose authority? | "Producer created this task" in the thread | "Board via Generated Genius AI Producer" |
| In what order must the children run? | Not recorded | Blocked by, as data |
| How far along is the parent? | A count: "Subtasks 67" | "25 of 29 complete", a bar, the next action |
| Who reviews the child's work? | A comment, if the parent writes one | A Reviewers field |
| What did the delegating agent do to make this task? | Open the Producer's runs and search | Expand the Activity row on the child |

## 2. Audit: proving what happened

### Paperclip

- **Audit page, five tabs:** Activity, Runs, Costs, Budgets, Timeline.
- **Agent Actions.** Filters for agent, responsible user, action, entity and date range. "Export CSV". Each row
  names the agent, the action in words ("changed status from in progress to done on MEDA-488"), the entity as a
  link, "on behalf of Board", "View run", and the event key (`issue.updated`).
- **Work Timeline.** One row per agent, one mark per run, colored Delegated, Automation or Cancelled. Totals:
  321 runs, 13 agents, 1d 1h run time, 252M tokens. Hovering a mark shows the task, the time range, the duration,
  the result and "kicked off by". Clicking opens the task.
- **Run page.** The agent's run list, each with an Assignment or Automation badge and a one-line summary. The run
  itself:
  - The model and "On behalf of Board".
  - The exact start and end time, and the tokens.
  - "Tasks Touched".
  - The workspace log and the invocation.
  - The transcript, as "Nice" or "Raw".
  - "Run with provider trace" and "Re-run with provider trace".
- **Change history.** Agents have "Revisions" (configuration revisions; empty for this agent). Routines have a
  version history (section 3).

### Hotsauce

- **Audit page, eight tabs:** Activity, Runs, Costs, Budgets, Timeline, Agent actions, Learnings, Watch.
- **Agent actions.** Filters "Everything / Allowed / Refused" and "Download CSV". Each row: time, agent, the raw
  request (`POST /agents/me/tasks/{id}/reassign`), the task when there is one, and allowed or the refusal code
  (`validation_failed`). Hotsauce records refusals. I did not find refusals in Paperclip's log.
- **Timeline.** A flat feed of "Run · run completed · Producer" every 5 minutes, the check-ins. No link to a task,
  no totals, no view per agent. A note box at the top writes to the organization's feed.
- **Run page.** Readable or raw transcript, tokens, a header and one summary (Task 8.3). No "tasks touched", no
  "on behalf of", no trace re-run.
- **Change history.** Routines have a History tab with "Put this back". Agents have none I found.

### The difference

| Question a person asks | Hotsauce | Paperclip |
| --- | --- | --- |
| What did this agent do, in words? | A raw HTTP path | A sentence with the task linked |
| On whose behalf? | Not shown | "on behalf of Board" on every row |
| Which run did that? | Not linked | "View run" on every row |
| What did the agent try and was refused? | Yes: Refused filter with the code | Not found |
| What ran when, across the team? | A feed of identical rows | A swimlane per agent, delegated against automatic |
| What did one run touch? | Find it in the transcript | "Tasks Touched" |
| Export for a reviewer | CSV | CSV, filtered by agent, user, action, entity and dates |

## 3. Routines

### Paperclip

- **The list.** "Recurring work definitions that materialize into auditable execution tasks." 28 routines in
  folders, with Sort and Group. Each row: project, owner, the last run's time and result, "Run now", an On switch.
- **The routine page.** Tabs: Overview, Triggers, Variables, Delivery, Secrets, Runs, Activity, plus History, Edit
  and Run now.
  - Overview: state, "1 active schedule" with the cron and time zone, next run, last run, default agent, the
    instructions, and recent runs. Each run is a task (MEDA-477, MEDA-455…).
  - Triggers: "Every day at 07:15, America/Chicago", several triggers allowed.
  - Variables: detected from `{{placeholders}}` in the title and instructions.
  - Delivery: what happens on overlap (coalesce, always queue, skip if active), on missed windows (skip, or catch
    up with a cap), and "Skip when there's been no activity since the last run". Then a preview of the next 5
    fires with what the policy will do to each: "would be skipped (if the previous run is still active)".
  - History: revisions with who saved them and why ("board · Created schedule trigger"), "Compare with current",
    "Restore this revision", and the structured fields of each revision.
  - Runs: every run as a task, searchable and filterable.
  - Activity: "Routine started · Schedule · Task created" per day.

### Hotsauce

- **The list.** Not in the rail; I reached `/routines` by URL. Each row: switch, owner, last result ("Made a task
  1d" or "Never run"), "Next · 1d" with no time of day, Run now. Five of the seven routines say "Never run" after
  two days.
- **The routine page.** State, triggers, next run, last run; tabs Overview, Triggers, Runs, History.
  - Overview: the task title with `{date}`, `{time}`, `{name}` filled in, the instructions, and one policy, "Skip
    while the last one is still open".
  - Triggers: "Every day at 08:15 (America/Chicago)", then an "Every 24 hours" box, "Add a clock", "Test it" and
    "Add an address". The words "clock" and "address" do not say what they add.
  - Runs: one run, "Made a task · By hand · Oct 29, 9:05 PM · MYORGA-11".
  - History: one revision with "Put this back".
- **It does not fire.** "Daily start" shows "Next run Oct 29, 2026, 9:02 PM, Scheduled", a day in the past. The
  API shows the trigger's `nextDueAt` as `2026-10-30T03:02:16Z`, which is not 08:15 Chicago (13:15 UTC), and
  `lastFiredAt: null`. The function is `running`. The routine has not run on its clock for 25 hours. This is a
  defect, not a missing feature.
- **The subtitle repeats itself:** "From Run a YouTube channel. It runs for Run a YouTube channel."

### The difference

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Fires on schedule | No: the daily start is 25 hours late and its next run is in the past | Yes: a run every day, each a task |
| Policy on overlap | One switch: skip while open | Coalesce, always queue, or skip |
| Policy on missed windows | None | Skip, or catch up with a cap |
| Sleep when nothing changed | No | Yes |
| Preview of what will happen | No | Next 5 fires with the policy's outcome |
| Variables | `{date}`, `{time}`, `{name}` only | Any `{{placeholder}}`, detected |
| Version history | Revisions with "Put this back" | Revisions with author, reason, compare and restore |
| Where a person finds it | Not in the rail | In the rail |

## 4. Where Hotsauce is ahead

- **Refusals are on the record.** Agent actions has a Refused filter with the code.
- **The business layer.** Teams, functions, deliverables, a publish stop with an approval, and "who approves what".
  Paperclip's governance is per task (Reviewers, Approvers) and per agent (Permissions).
- **Skips say why.** When it works, a skipped routine run is recorded with a sentence, such as "The last one it
  made (MYORGA-11) is still open." Paperclip shows the policy, not the reason per skip in what I saw.
- **The readable transcript** folds each tool call into one line and is easier to scan than Paperclip's "Nice"
  view.

## 5. Recommendations

In order of what a person needs to trust a team that delegates.

1. **Fix the routine clock.** A schedule trigger's next due time is wrong and never fires. Find why `nextDueAt` is
  `03:02Z` for an 08:15 Chicago cron, and why the scheduler did not fire or skip it. Show the next run in the
  routine's time zone, and never show a time in the past as "Scheduled".
2. **Record the chain of authority on each task.** Store and show the origin: the person, the routine or the agent
  that made it, and through whom ("You via Producer"). Link the run that created the task, and show that run's
  steps on the child.
3. **Make order data.** When a parent creates children, let it set "blocked by" between them, and show it. The
  Producer's plan already names the order in prose.
4. **Show the parent's progress.** Done out of total, the next action, and each child's assignee and status.
5. **Write audit rows as sentences.** "Producer reassigned MYORGA-79 to the Editor", not `POST
  /agents/me/tasks/{id}/reassign`. Add "on behalf of", a "View run" link, and filters for agent, action and date.
  Keep the Refused filter.
6. **Replace the Timeline feed** with one row per agent and one mark per run, delegated against automatic, with
  totals. Drop the per-check-in rows, or fold them.
7. **Make delegation a visible permission.** Show "Can assign tasks" on the agent page, set from the catalog
  entry, changeable by the person.
8. **Give routines a delivery policy and a preview:** overlap, missed windows, sleep when nothing changed, and the
  next 5 fires. Put Routines in the rail. Rename "Add a clock" and "Add an address" to say what they add.
9. **Add "Tasks touched" and "on behalf of" to the run page.**

## 6. What this walk did not cover

- I did not create a delegation in either product. I read existing data only.
- Paperclip's MEDA is two weeks older and five times larger than Hotsauce's YouTube organization. Volume
  differences come from that.
- I did not check whether Paperclip records refused agent actions anywhere. Its Agent Actions filter has an
  "Action" list I did not open.
- I did not find why the Hotsauce trigger's next due time is wrong. Section 5, item 1, names where to look.
- Paperclip's approval of a plan with one checkbox per hire is in `2026-10-30-paperclip-vs-hotsauce-one-job.md`
  section 7. I did not see it again here.

## 7. Walked again, 2026-10-31, after the plan

I walked "My organization" again at 14:20 to 14:35 UTC, at f643c47, against the pass criteria of Task 9.2.

| Criterion | Result |
| --- | --- |
| "Daily start" fired at 08:15 Chicago | Pass. It fired at 13:15:18 UTC and skipped, because its last task MYORGA-11 is still open. The next time is 2026-11-01 14:15 UTC, still 08:15 Chicago after the clock change. |
| A child task shows its origin, its order and its creating run | Pass after a fix. MYORGA-30 shows "Waits for MYORGA-24" and a "How" fold. It showed no origin. |
| An agent action reads as a sentence with "View run" | Pass. For example, "Producer commented on MYORGA-85, on behalf of the Daily report routine", with "View run". |
| The timeline shows one row per agent | Pass. Producer 67, Publisher 67, Researcher 66. |

**The fault found and fixed.** A check-in run works on no task. 1,280 of 1,280 check-in runs in the dev
database have no task. The origin walk followed the creating run to its task, found none, and answered no origin.
MYORGA-30 was made in a check-in. Commit f643c47 makes the walk follow the parent when the run has no task.
MYORGA-30 now reads "Daily start routine via Producer".

**Still wrong.**

- Check-ins fill the record. My organization made 483 runs today, nearly all check-ins every 5 minutes. The
  timeline reads the newest 200 runs, so it covers less than half of one day.
- An agent action "on behalf of the clock" links to no task. For example, "Researcher blocked a task".
- No agent has made a child task since the delegation skill learned "waits for" (2a9dacd). The only
  "Waits for" relations in the dev database are older, so I could not see an agent set one.
