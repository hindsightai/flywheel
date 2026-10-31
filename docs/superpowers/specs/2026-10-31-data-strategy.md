# Data strategy: five things, and where each one lives

Date: 2026-10-31. A proposal. It decides nothing until the person says yes to section 7.

## 1. The goal

Hotsauce is an agentic operating system. Agents run real business functions. They get better on their own as they
work, from their own results and from what a person tells them. Memory drives that.

The test: a person picks the YouTube channel entry, spends 15 minutes on setup, and comes back a month later to
100,000 views a day, after steady growth. In that month the agents choose what to try, measure it, and keep what
works. They also do work nobody asked for. In Paperclip's Media Network, the agents redid the channel art and
started to answer comments, with no request and no question.

A person must also be able to start from nothing. Then the team's purpose forms from the tasks the person gives
and the instructions the person writes.

## 2. The five things

A person needs five things to understand a team. Every piece of data belongs to one of them.

| Thing | What it is | Who changes it | Today |
| --- | --- | --- | --- |
| **Mission** | What the team is trying to achieve, and its current strategy. | The agents. They rewrite it from the person's instructions and from what works. | Missing. |
| **Rules** | The person's limits. An agent obeys a rule until the person changes it. | Only the person. | Split across charter text, stops and tool policies. |
| **Agents** | Who does the work. Each agent has a charter: how it does its part. | The agent rewrites its own charter. | A person edits the charter by hand. Agents cannot. |
| **Tasks** | Every piece of work, and every time a person must act. | Agents and the person. | Split across cases, tasks and six kinds of request. |
| **Memory** | What happened, and what the team learned from it. | Hindsight, from what code records. | Comments and supervisor findings only. |

The numbers (views, comments, watch time) stay as measures, as today. Memory links each number to the choices that
led to it.

### 2.1 Mission

- **From a catalog entry,** the mission starts as the entry's text. For the YouTube channel: grow views, and the
  strategy the entry ships.
- **From nothing,** the mission starts empty. The agents write the first version from the person's first tasks and
  instructions.
- **The agents rewrite it** when the person says something new, and when the numbers show that a strategy works or
  fails. They need no approval.
- **Every change is a revision** with its reason and its evidence. The person sees the history and can restore an
  earlier version.
- **The mission permits initiative.** An agent that sees a way to move the mission creates the task and does it. The
  channel art makeover is a task an agent creates for itself.

### 2.2 Rules

A rule is one sentence from the person, for example "Never publish a video until I review and approve it."

- Only the person writes, changes or deletes a rule. An agent can suggest one.
- Every rule is in the prompt of every run, before the mission. A rule wins over the mission.
- When a rule names an act the server controls, the server enforces it. Today the server controls two acts: sending
  out a deliverable, and calling an outside tool. "Never publish until I approve" then holds every video in code.
  This replaces the separate stops screen.
- A rule the server cannot enforce, such as "never call a competitor insecure", is in the prompt, and every review
  checks it.
- A catalog entry ships suggested rules. The person keeps or removes each one during setup.

Rules are the only limits on initiative. With no rule against it, an agent may act.

### 2.3 Agents and their charters

The charter stays. What changes is who owns it.

- The catalog entry writes the first charter. From nothing, the first agent writes its own.
- The agent rewrites its charter when it learns a better way to do its part, for example "Read the pricing page
  again on the day you write the card."
- Every change is a revision with its evidence. The person can restore one.
- The person's limits go into rules, never into a charter. So an agent's rewrite cannot remove a limit.
- Agents can add an agent when the mission needs one. A rule can forbid that.

### 2.4 Tasks

One object for all work. Cases merge into tasks.

- **A deliverable is a task whose result goes out.** The type, the fields and the published version, which a case
  holds today, move onto the task.
- **One card is one task.** When the Writer starts three cards, it creates three tasks under its own. Child tasks
  already exist.
- **A person must act: the task waits on the person.** It carries one request, *approve* or *answer*. One list shows
  them: Waiting on a person. This replaces the six kinds of request (approvals, `in_review`, case asks, agent
  questions, confirmations, decision cards).
- **A routine creates tasks,** as today.

What run four shows today: CASE-5 and MEMORY-1 are the same work, shown twice. So are CASE-6 and MEMORY-2. The three
cards that wait on the person are approvals, on the waiting list, and they open on a third page. With one object,
each of these is one task on one page.

### 2.5 Memory

Memory is how the team learns. Code records each event once, with a stable id, so a retry never duplicates it:

- what the person says: comments, instructions, approvals, send-backs with the note, answers;
- what the agents did: each published deliverable, each mission and charter change with its reason;
- what happened after: the numbers for each deliverable (views, comments, watch time), wins and losses;
- what the agents conclude: a short look-back from the agent when a task closes after a send-back, a failed review
  or a bad number.

It never records status, secrets, raw tool output or whole prompts.

From these, Hindsight builds what the team learned, as mental models. A mental model is a stored answer to a
question, refreshed as new evidence arrives, with every earlier version kept. The person can read every one of
them. Examples:

- one per team: "What works": which videos got more comments and watched longer, and what they had in common;
- one per thing the team works on: "What we know about Mem0", or one per video series;
- one per person: "What this person sends back, and why".

Code puts the team's models into the prompt of every run. The run also recalls the history of the task in hand, as
today.

A person does not edit memory. A person corrects it with a comment, which becomes a correction that replaces the
wrong fact.

## 3. The learning loop

1. Agents work toward the mission.
2. Code records the work, the person's input, and the numbers that follow.
3. Hindsight refreshes "What works".
4. The agents change the mission's strategy, their charters and the routines. Each change is a revision with its
   reason.
5. The numbers show whether the change helped. If they get worse, the agents roll the change back.

No person is needed in steps 1 to 5. The person enters with instructions, approvals, send-backs and rules.

### 3.1 Testing strategies

An agent that is not sure which choice is better tests both. The test is a task with two arms, for example two
thumbnail styles for one week each. The result goes to memory as evidence for "What works", and the winner goes
into the mission's strategy.

### 3.2 Proof

The team page answers "Is this team getting better?". For the YouTube channel: views a day, comments per video,
watch time, and the changes the agents made, on one timeline. A person who comes back after a month sees the climb
and the choices that caused it.

## 4. What this removes

| Today | Becomes |
| --- | --- |
| Cases and tasks | Tasks |
| Approvals, `in_review`, case asks, agent questions, confirmations, decision cards | A task waiting on a person, with *approve* or *answer* |
| The stops screen, and "ask first" tool policies | Rules |
| Charter text that only a person can edit | A charter the agent rewrites, with revisions |
| Setup answers kept in a case resolution, which the prompt does not read | Rules, and the first version of the mission |
| `{{team_name}}` left unfilled in all 8 installed charters (open decision D1) | The mission names the team. Charters need no variables. |

### 4.1 Why cases and tasks were split

**In Paperclip.** Issues were the only object for work. Two later additions brought the case:

- Pipelines, 2026-06-26 (`43b005b70`, #7903): items that move through stages, with review gates and blockers.
- Cases, 2026-07-09 (`5c85ae64a`, #9198), experimental, behind the `enableCases` flag. Its stated problem: content
  work "can span many execution issues", so the final artifact is hard to find after the thread moves on. It names
  the other option, to keep artifacts in issues and documents, and says that "keeps the data model smaller".

**In Hotsauce.** Commit `a4af4af` (2026-10-22) copied cases and pipelines from Paperclip, as one table where
Paperclip has two. The P2 plan (2026-10-28, archived) then made the case the work item. Its reason: the `cases`
table already had fields, a field list checked on write, named stages and legal moves, and the `tasks` table had
none of them. So the reason was the columns that existed that week. No product need asked for two objects.

**What run four shows.** The long-lived artifact, Paperclip's reason, is not used either. CASE-7 and CASE-10 are both
"Battlecard: Mem0". Each refresh made a new case.

**So:** give tasks the fields, a type and stages, and delete cases. A long-lived artifact is then a parent task, and
each refresh is a child task under it.

## 5. The largest pieces of work to get there

The design has one object, the task. Today's code still has two, so the code must change:

- **Cases into tasks.** 85 source files and 53 test files name cases today. Ten tables point at a case, among them
  `facts.case_id` and `commitment_slots`. Pipelines, stages, case events, blockers, labels and attachments hang on
  cases. Six agent tools work on cases: `file_case`, `claim_case`, `move_case`, `block_case`, `resolve_case` and
  `read_case_context`. Each must move to tasks. The existing data is thrown away, so nothing is copied.
- **Rules the server enforces** need a way to match a sentence to a controlled act. A rule could pick the act from a
  list when the person writes it.
- **Initiative costs money.** The budgets that exist today still apply. Agents need no further limit unless the
  person writes a rule.

## 6. Start from nothing

There is no catalog entry for this today. Section 1 of `2026-10-28-the-ux-we-are-building.md` marks it deferred.
With the five things, it needs no special design:

- One agent, an empty mission, no rules, an empty memory.
- The person gives a task or an instruction.
- The agent does it, writes the first mission, and creates more agents when the mission needs them.

## 7. Decisions for the person

1. The five things in section 2, and no other words on the screens.
2. The agents own the mission and their charters, with revisions the person can restore.
3. Rules belong only to the person, and the server enforces them where it can. Rules replace stops.
4. Cases merge into tasks. The six kinds of request merge into a task waiting on a person.
5. Memory records the events in section 2.5. Hindsight builds "What works" and the other mental models, and code
   puts them into every prompt.
6. Start from nothing becomes an option in the catalog.

## 8. What this note did not do

- I did not check whether the Hindsight client in `packages` supports mental models. The server code calls none.
- I did not size the merge of cases into tasks.
- I did not check what YouTube numbers the connector can read today.
- I changed no code.
