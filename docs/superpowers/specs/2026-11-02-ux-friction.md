# UX friction: what annoys the person

Started 2026-11-02. The person adds to this list as they use the product. Each item says what the person saw and what
is wrong. Fix items from this list. Do not close an item until the person sees the fix on screen.

## 1. The task board shows nearly everything as blocked

- The person said: "The task board is stupid about its states. I see everything in 'build built' and everything
  blocked except one."
- Screen: Plan From A Brief 2, Task Board, By agent (image 14). "10 tasks are open." Filter "Blocked 9".
  - Battlecard writer: 3 drafts, all Blocked.
  - Evidence checker: 3 verifications, all Blocked.
  - Team lead: 3 "Prepare … for approval", all Blocked.
  - Nobody: "Build your own", the standing task.
- What is wrong:
  - The lead files the whole chain for each card at once. Each later step waits on an earlier step, so the board
    calls it Blocked. A task that waits for its turn is not blocked. Blocked must mean that something needs action.
  - The person cannot see which work is running now.
  - The filters disagree: "Deliverables 0" and "Work products 10".
  - The standing task sits under "Nobody".

### 1a. Seen again at 04:02 UTC, By lane (image 19)

- "7 tasks are open. Blocked 5." Three tasks left the board a minute earlier.
- What the database says for Plan From A Brief 2 at 04:02:51 UTC:

| Task | Status | Reason | What is true |
| --- | --- | --- | --- |
| PLANFR-4, 5, 6, the three drafts | `done` at 04:00:39 | | Finished. They left the board. |
| PLANFR-7, verify Mem0 | `in_progress` | | The checker works on it now. |
| PLANFR-8, 9, verify Zep and Letta | `todo` | `slot_full` | They wait for the checker, which runs one task at a time. |
| PLANFR-10, 11, 12, prepare for approval | `blocked` | `dependency` | They wait for the checks to finish. |

- Causes in the code, `apps/web/src/components/teams/board-lanes.ts`:
  - `isBlocked` is true when the status is `blocked` or when any reason is set. `slot_full` is a reason, so a task
    that waits for a busy agent shows "Blocked". A `dependency` wait also shows "Blocked".
  - The lanes are Being made, Waiting on you, Being changed, Published. They follow a deliverable through its life.
    Every task that is not a deliverable goes into "Being made", whatever its state.
  - A finished task that is not a deliverable has no lane. "Published" holds only deliverables. So the drafts
    disappeared when they finished.
  - Nothing on the card says that an agent works on it now.
- I chose these lanes on 2026-10-30, commit eadf744d. I did not check them against a run where a lead files the whole
  chain at once.

### 1b. All the work hangs under "Write the plan" (image 20, All tasks)

- The person asked: "Why are all these things subtasks of 'Write the plan'?"
- PLANFR-4 to PLANFR-12, the drafts, checks and approvals, are children of PLANFR-3 "Write the plan".
- Cause: `parentOfUnit` in `apps/server/src/services/agent-api.ts:137`, from Part 8 Task 8.3 (commit d6fe215a,
  2026-11-01). When an agent names no parent, the new task hangs under the task its run works. The lead filed the
  work in its "Write the plan" run after the person accepted the plan, so all of it went under the plan task.
- Paperclip's lead filed the work under "Deliver: sales battlecards" (HIN-2), a task for the result. The plan sat on
  the onboarding task.
- The standing task of the function is PLANFR-1, named "Build your own", the catalog entry's name. See item 3.

### 1c. A task called "Build your own" (image 21)

- The person asked: "Why is there a task called 'Build your own'?"
- It is PLANFR-1, the function's standing task. The install makes it in `apps/server/src/services/solutions.ts:706`
  (Part 8, Task 8.3, 2026-11-01). It takes the function's name, which is the catalog entry's name.
- What it is for: it is the parent of each deliverable that the team files with no parent. Its document "Standing
  instructions" holds what the person asks of every deliverable.
- What is wrong:
  - It is a container. Nobody works it. It sits in the backlog with no assignee, and the board shows it as a task.
  - In this run it holds nothing. The work went under "Write the plan" (item 1b).
  - What the person asks of every deliverable belongs with the function: the plan or the rules. It does not belong in
    a document on a task.

## 2. The left nav does not list the agents

- The person wants the agents in the left nav, with a sign for each agent that works now.
- A click on an agent opens what the agent works on now.

## 3. Team names

- The person said: the name of the outcome is not the name of the team. The name of the business function is not the
  name of the catalog entry.
- Screen: Plan From A Brief 2, team menu (image 15). The team is "Build your own". Its only business function is also
  "Build your own". Both take the catalog entry's name.
- What is wrong: the team and the function must have names from the work. Here the work is battlecards for sellers.

## 4. The menu is still wrong

- The person said: "The menu is still annoying and not right."
- Seen in image 15:
  - The team menu says "Waiting on a person". The top menu says "Waiting on you". Two words for one thing.
  - "Business functions" repeats the team name and adds nothing.
- The person has not yet said what the right menu is. Ask before a redesign.

## 5. Published deliverables do not show, and do not render

- Screen: Plan From A Brief, Published work (image 16), and the review page of the Letta card (image 17).
- What is wrong:
  - The card preview shows raw Markdown: "# Hindsight against Letta", "**Scope:**".
  - The preview cuts off after four lines. Most of the grey box is empty.
  - The review page shows the same cut-off preview. The person cannot read the full card on it.
  - The note under the cards, "Each card says which platform reported its numbers. Numbers from two platforms are
    never added.", belongs to another kind of work. It has nothing to do with battlecards.
  - The person said the published deliverables of Plan From A Brief are not visible. Find where they fail to show.

## 6. The review page of a deliverable

- The person asked: "What is this view?" (image 18, the review page of the Letta card).
- What is wrong:
  - "Who signed it off" shows the request title, "Send out the hindsight battlecard: PLANFR-18". It does not name the
    person.
  - "What changed" shows the agents' internal comments in full. They carry task IDs, raw `localhost:4800` links and
    instructions to other agents. None of it is for the person.
  - "Which slot it takes: It promises nothing yet." and "The numbers it moves: The function reports no number yet."
    mean nothing to the person.
  - The card itself, the thing the person came to read, is the cut-off preview on the left.

## 7. The agents spend their runs on bookkeeping

- The person said: "Our agents are sitting there doing nothing while Paperclip does the work we asked for."
- Measured in Plan From A Brief, from `run_events`, 2026-11-02:
  - 32 runs made 943 tool calls.
  - 108 calls (11%) were web research: the work the person asked for.
  - 547 calls (58%) read the platform: 227 `get_document`, 209 `get_task_context`, 52 `list_documents`, 38
    `list_tasks`.
  - 288 calls (31%) wrote to the platform: progress, documents, task updates, comments, readings, new tasks.
  - The agents read the plan 33 times, the person's answers 18 times and the Zep card 25 times. Every run starts with
    no context and reads them again.
  - Start-up is 5 to 7 s per run. Each run reads about 1 million input tokens, most from cache.
- Paperclip's run five: one agent, one run, 6 web searches, all three cards in 156 s.
- Causes:
  - Each card passes through about 8 runs and 3 agents. Each run reads the whole context again.
  - The prompt does not carry the plan, the person's answers or the inputs of the task, so the agent fetches them.
  - Each agent runs one task at a time (`maxConcurrentRuns: 1`). Work waited 33 to 52 minutes for a busy agent.
  - Timer runs with no task hold the agent's only slot: 18 to 22 minutes per org.

### 7a. What Paperclip did, measured (HIN, 2026-10-26)

Read from Paperclip's API (`/api/companies/{id}/heartbeat-runs`, agents) and its run logs on the host.

| | Paperclip HIN | Hotsauce, Plan From A Brief |
| --- | --- | --- |
| Model | Claude Code, `claude-opus-5` | Codex, `gpt-6-astra` |
| Total time | 58 min (20:58 to 21:56), including about 4 min lost to a server restart | 55 min |
| Runs | 18, of which 7 failed in the restart and ran again | 32 |
| Runs at the same time for one agent | 5. The Researcher ran HIN-3 to HIN-7 together. `maxConcurrentRuns: 20` | 1. `maxConcurrentRuns: 1` |
| Timer runs | None. `heartbeat.enabled: false` on every agent | 6 runs, 22 min of the lead's time |
| Tool calls | 527 | 943 |
| Web research | 282 (54%) | 108 (11%) |
| Calls to the product's own API | 103 (20%) | 835 (89%), reads and writes |
| A research run | 28 to 41 web calls, 5 or 6 API calls | 14 to 39 calls, mostly reads of the platform |
| Checking | One Verifier run for all claims of all cards: 24 min, 149 calls | A chain per card: lead check, checker, correction, both checks again |
| Writing the cards | The lead, one run, 12 min | One writer run per card, then corrections |
| Session on the same task | Resumed. The lead's HIN-2 run at 21:44 resumed the session of 21:12 | 30 sessions in 32 runs |

### 7b. What goes into the prompt, read in the source

Paperclip: the build installed on the host, `paperclipai` 2026.1012.0. The files are
`@paperclipai/server/dist/services/heartbeat.js` (`buildPaperclipTaskMarkdown`, `buildPaperclipWakePayload`) and
`@paperclipai/adapter-utils/dist/server-utils.js` (`selectPaperclipPromptSections`, `renderPaperclipWakePrompt`).

- The prompt of every run carries a task brief: the identifier and title, the full description, the body of the
  task's plan document, the parents up to 6 levels, and the comments that woke the agent.
- The wake part adds why the agent woke, the summaries of the direct child tasks, a continuation summary of the
  task, the open blockers and any plan review.
- On the same task, the adapter resumes the Claude session (`--resume`). A resumed run gets a short brief without
  the description.
- Paperclip puts no other task's documents in the prompt. HIN's lead wrote each task to stand alone: "this task is
  self-contained — do not rely on reading other tasks".

Hotsauce, `apps/server/src/runtime/prompt.ts`:

- The prompt carries the plan in full (up to 20,000 characters; the plan was about 8,000), the task, the documents of
  this task with their bodies, the thread, the parent's title and the titles of subtasks.
- The executor resumes the session for the same agent on the same task (`executor.ts:198`).
- The prompt carries nothing from the tasks this task depends on, and no summary of what the child tasks produced.

What the agents fetched in Plan From A Brief, from `run_events`:

| Call | Target | Calls |
| --- | --- | --- |
| `get_document` | A document on another task | 172 |
| `get_document` | The plan or the person's answers | 51 |
| `get_document` | A document on the run's own task | 1 |
| `get_task_context` | Another task | 155 |
| `get_task_context` | A timer run with no task | 51 |
| `get_task_context` | The run's own task | 3 |

- Both products put the task's own context in the prompt. Our agents almost never fetch their own task.
- The difference is the work design. The lead split each card into a chain of tasks: research, draft, check,
  correct and approve. Each task needs what another task wrote, so the agent fetches it. The lead's task texts say so,
  for example "Read `evidence-letta` on PLANFR-13 and `battlecard-letta` on PLANFR-14".
- Paperclip's lead wrote 5 research tasks that stand alone, one check task and one task for the cards. Results reached
  the parent as child summaries in the wake payload.
- Our agents also read the plan or the answers 51 times, though the plan is in the prompt.

Paperclip's run five, 7 min 56 s, used one agent with no plan and no team. It is not the comparison for a planned team.

## 8. The team dashboard is a dump of everything

- The person asked: "Who needs to see this set of information, and why?" Screen: Plan From A Brief 2, team
  dashboard (image 22). The page is about ten screens tall.
- What it shows, top to bottom:
  1. Three tiles: Published this week 2, Waiting on you 0, Functions running 1 of 1.
  2. An empty "Waiting on you" box that says the same as the tile.
  3. The business function card: one cut-off line of the plan, the deliverable, who approves, and four measure tiles
     that say "Never read".
  4. Published work: two cards with long Markdown text.
  5. "Is the team getting better?": a chart with a flat line, then 25 rows of events. Most rows are "Team lead changed
     the plan. Revision 2" to "Revision 9", rules accepted, and numbers declared.
  6. "What the team learned": six memory documents printed in full, each with "Correct this". "What works", "What we
     know about Letta", "Mem0", "Zep", "What Chris Latimer sends back, and why".
- What is wrong:
  - Nothing says what the agents do now. The person cannot see who works on what.
  - The page repeats itself: "Waiting on you" appears as a tile and as a box.
  - Internal records fill most of the page: plan revisions, declared numbers, memory documents. The person did not
    ask for them on a dashboard.
  - The measures say "Never read", and the chart is flat. They take space and say nothing.
- The rule, from the person on 2026-11-02: the dashboard is for useful information. Memory documents ("What the
  team learned") and records of internal changes do not belong on it.
- The model is the steady-state mock, not Paperclip. In the mock, the dashboard surfaces what the person cares about:
  - Each number has one sentence that says what it means, for example "The four functions held 12 slots. Nine passed
    with nothing in them."
  - One alert names the problem and its cause, and links to the fix.
  - What waits on the person, as a short row per item with the oldest marked.
  - Each business function with its own numbers from its own platform, its deliverable and its approver.
  - Published work with its results.
- Take off the dashboard:
  - "What the team learned". It stays on the function page.
  - The event list under the chart: plan revisions, rules accepted, numbers declared.
  - The empty "Waiting on you" box that repeats the tile.
  - Measures that say "Never read". Show the measure when it has a reading.
- I removed "What the team learned" from the dashboard of `mocks/steady-state.html` on 2026-11-02. The mock had it.
