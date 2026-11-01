# How the work is split into tasks, and what a person can see of it

Date: 2026-11-01. This replaces the conclusion of `2026-11-01-battlecards-gap-analysis.md`. That document put the
model first. The person rejected it, and this deeper look shows why: Hotsauce orchestrates the work worse, and it
also hides the work it does. Sources: battlecards run five in both products, Paperclip's Media Network (MEDA,
508 issues) and Hindsight Competitive Intel (HIN), the Hotsauce database and code, and the task pages in a browser.
SEEN means read in data, code or on screen. INFERRED means a conclusion.

## 1. The answer

Both. Hotsauce orchestrates the work badly, and it surfaces the work badly.

- **Orchestration.** One card is one task that moves through four stages. The stages do not hold. The Writer moved
  each card through the Watcher's stage and its own in one run, so the Watcher never researched two of the three
  cards. Nothing ties a card to the goal that produced it. Research, draft, review and rework stack on one thread.
- **Surfacing.** The research is not recorded at all: the Codex adapter drops every web search and page read. The
  task page shows a two-line summary of each run. The readable transcript exists, but only on the agent's run page,
  and the task links to it nowhere. The task board shows 4 of the team's 15 tasks.

## 2. Orchestration

### 2.1 How Paperclip splits the work (SEEN)

- **Every unit of work hangs under a goal.** MEDA-4 "Channel: Generated Genius AI" stays in backlog and holds the
  channel's `direction` document. The board files a request under it (MEDA-400 "4 rags-to-riches Shorts"). The
  Producer breaks that request into one issue per step for each video: Fact sheet, Script, Build, Upload.
- **Each step is its own issue,** with its own assignee, status, runs, comments and documents. The steps chain with
  `blockedBy`. 99 of 152 wakes on resolved blockers went from one step to the next.
- **Each hand-off names its inputs.** MEDA-148: "For Generated Genius AI Editor 1. Build the Short from the approved
  script MEDA-147 … the documents on MEDA-147: `script`, `packaging` …".
- **Review rounds sit on the step.** MEDA-148 carries a policy of 2 review stages, a comment required, at most 5
  rounds. The log shows Editor → Reviewer → "Changes requested" → Editor → Reviewer → "Approved". The issue waits
  for the participant's decision before it goes on. (The fields are SEEN; that the server enforces the wait is
  INFERRED.)
- **A decision gets its own issue.** MEDA-184 "Approve: McDonald's re-cut lines (MEDA-148)" blocks MEDA-148.
- **HIN does the same for battlecards:** HIN-2 "Deliver: sales battlecards" has 5 research children for the
  Researcher and one "Verify every cited claim" child for a Claim Verifier, which waits on all 5.
- **One video:** 5 issues, 40 runs, 30 comments, 6 documents. The tree alone says who did each step and on what.

### 2.2 How Hotsauce splits the work (SEEN)

- 15 tasks in `battlecards-run-five`. 2 have a parent. The three cards are roots.
- The setup task BATTLE-6 "Write the first card for each competitor" produced the cards, but it is not their parent.
- One card is one task. It moves Watched (Watcher) → Drafted (Writer) → Review (Analyst) → Published (Writer). Each
  move reassigns the same task (`apps/server/src/services/tasks.ts:993-997`).
- Card content lives in `tasks.fields`, not in documents.
- **One card:** 2 tasks, 5 runs, 10 comments, 1 document.

### 2.3 The faults

| # | Fault | Evidence | Cause |
| --- | --- | --- | --- |
| O1 | A stage owner can be skipped. | In run `01a19878` the Writer created BATTLE-11 and moved it to Watched, Drafted and Review itself. The Watcher woke after the card had left its stage. The Watcher never ran on BATTLE-9 or BATTLE-10. (SEEN) | Any team member may move a team task (`apps/server/src/routes/tasks.ts:280-283`). A move does not wait for the stage owner to finish. |
| O2 | No tree from the goal to the unit. | BATTLE-9, 10 and 11 are roots. Nothing holds the standing instructions the way MEDA-4 does. (SEEN) | The setup begin files the work task with no parent, and agents file cards at the top. |
| O3 | Every step stacks on one thread. | BATTLE-9: runs of three agents, 17 comments and 3 approval rounds on one task, one status. (SEEN) | The stage model puts research, draft, review and rework on one task. A step has no status, inputs or outputs of its own. |
| O4 | A hand-off carries one sentence. | "The battlecard is ready for Analyst review." (SEEN) | `working-a-deliverable/SKILL.md:41` asks for one note. Nothing names the input documents. |
| O5 | A child task goes to the wrong agent. | BATTLE-12, a copy rewrite, went to the Watcher. (SEEN) | No rule ties a child task to the agent whose work it is. (INFERRED) |

O1 explains most of the thin research in run five. The research stage was skipped, so the Writer wrote from its own
three quick searches. The earlier analysis blamed the model. The model may still matter, but it is not the first
cause.

### 2.4 What Hotsauce does better here (SEEN)

- A move assigns the next owner and wakes it, with the failed-review note. Paperclip's agents build blocker chains
  by hand (55 `blockers_updated` events).
- A parent wakes when its last child closes (`children_completed`, `services/tasks.ts:238-250`) with no blocker edge.
- A send-back is counted as a review result, not free text.
- A look-back follows the result, and the agent changes its charter from it.

## 3. Surfacing the work

### 3.1 What Paperclip shows (SEEN, in the browser)

On the task page, each agent reply carries an "Activity" fold. It opens into readable steps: "I recovered the original
limits …", "Searched the web, used tools, reviewed safety", "Used tools". Each step opens into its detail. The side
panel shows the parent, the subtasks, what blocks the task and what it blocks. Every step of a video is a task page
of its own.

### 3.2 What Hotsauce shows (SEEN, in the browser)

| # | Fault | Evidence | Cause |
| --- | --- | --- | --- |
| V1 | The research is not recorded. | Run `01a19878`'s session file holds 3 web searches and 10 browsing calls. `run_events` for the organization hold 206 tool calls, all `hos_*` tools, and no search or page. | The Codex adapter keeps only `agent_message`, `command_execution`, `mcp_tool_call` and `file_change` (`apps/server/src/adapters/codex-local/parse.ts:125-136`). It drops `web_search`, the browsing tool's custom calls and reasoning. |
| V2 | The task page shows a summary, not the work. | "Worked · 41s" opens into "Finished … 2 comments · 1 task update", two sentences, and "Run output": three lines of raw JSON. | `RunEntry` and `LiveRunBlock` (`apps/web/src/components/tasks/task-conversation.tsx:311`, `components/runs/live-run-block.tsx`) render the summary and the raw stream. |
| V3 | The readable transcript is hidden. | `/c/<slug>/agents/<agent>/runs/<run>` shows each step: "Read the task's context", "Listed the documents", the agent's messages. The task page links to it nowhere. It now sits under Settings › Agents. | `RunTranscript` is used on the run page, and on the task page only for the run that created the task (`task-conversation.tsx:213-227`). |
| V4 | The board hides most of the work. | The team board shows 3 cards and 1 routine. The team made 15 tasks. The baseline, the first-card task, the Mem0 price correction, the original Letta card and the refresh tasks do not appear. | The board shows deliverables and open work only. No view shows the tree of tasks behind a card. |
| V5 | Who did each stage is buried. | Only `task_activity` on the one task says which agent held which stage. | O3: the steps have no tasks of their own to show. |

## 4. What to change

Orchestration:

1. **A stage holds until its owner finishes it.** Only the stage owner, the lead or the person moves a task out of
   a stage. The owner's run must end with the move. (O1)
2. **Work hangs under its goal.** The setup work task is the parent of the units it produces. A team keeps one
   long-lived parent that holds its standing instructions, the way MEDA-4 does. (O2)
3. **A step that produces its own output is a child task.** Research, and any step another agent does on its own
   inputs, gets a child task with the inputs named by document and task. Review rounds stay on the step as stages.
   (O3, O4)
4. **A child task goes to the agent whose stage owns that work.** (O5)

Surfacing:

5. **Record the research.** The Codex adapter records `web_search` (the query and the pages), the browsing tool's
   calls and their results. The Claude adapter gets the same check. (V1)
6. **The task page shows the work.** Each run on the thread opens into the readable transcript, grouped into steps
   as Paperclip does. The raw stream stays one fold deeper. (V2, V3)
7. **The board and the task page show the tree.** A card shows its child tasks and their state. The board can show
   every task of the team, not only deliverables. (V4, V5)

Then run battlecards again through the screens, and check two things: did the Watcher research every card, and can
the person see each search and page from the card's task page.

## 5. Not checked

- The Paperclip server source. The claim that a Paperclip stage waits for its participant is read from the API
  fields only.
- Why 114 `memory-battlecards` runs are timer runs.
- The Claude adapter's parser. Only the Codex adapter was read.
- The model. Run five still used different models in the two products.
