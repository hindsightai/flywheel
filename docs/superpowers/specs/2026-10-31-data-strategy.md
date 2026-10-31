# Data strategy: where each kind of data lives

Date: 2026-10-31. A proposal. It decides nothing until the person says yes to the decisions in section 7.

It answers four questions:

1. What belongs in an instruction file (AGENTS.md, or the charter today)?
2. What belongs in tasks? And why does the product have cases, tasks and reviews?
3. What belongs in Hindsight?
4. In Hindsight, what is a raw document, what is a mental model, and what is a knowledge page?

Sources: branch `team-runs-on-day-one` at 02d5616, the `memory-battlecards` organization from run four, the
Hindsight documentation, and `/Users/christopher/repos/agent-business-starter`.

## 1. The rule: the writer and the way it changes decide the home

| Home | Holds | Who writes it | How it changes | How an agent reads it |
| --- | --- | --- | --- | --- |
| Instruction file | What a person decided the agent must do. | A person. An agent may propose a change. | Only by a person's act. Every change is a revision. | In full, in the prompt, on every run. |
| Settings rows | Rules the server enforces: stops, commitments, budgets, tool policies. | A person, or the catalog entry at install. | By a person, on a settings screen. | The server applies them. The agent does not need to read them. |
| Work records (Postgres) | What is happening now: work items, assignments, who must act, numbers. | Agents and people, through the API. | All the time. | Through tools, and the current item in the prompt. |
| Hindsight | What happened and what the team learned from it. | Code, at fixed events. | It grows. A correction replaces a fact. Nobody edits it. | Pages and mental models in the prompt, and recall for the task in hand. |

Three tests place a piece of data:

- **Must an agent obey it, every time, from today?** Instruction file, or a settings row if the server can enforce it.
- **Is it the state of one piece of work?** Work records.
- **Is it something that happened, or a lesson from many things that happened?** Hindsight.

One piece of data has one home. A rule must never live only in memory, because a model can summarize it away. A
lesson must never go into the instruction file without a person's yes.

## 2. The instruction file

### 2.1 What goes in it

Two levels, both versioned:

- **The team file.** One per business function. It holds the person's rules for the team's work. Every role of the
  function reads it.
- **The role file.** One per agent. It holds the job, the steps, and the rules for that role only.

The product's shared rules (`HOW_YOU_WORK` in `apps/server/src/runtime/prompt.ts:190`) stay in code. A person cannot
remove them.

Examples from the battlecards team:

| Data | Level |
| --- | --- |
| "We are Hindsight, the open-source agent memory product by Vectorize." | Team file |
| "Track Mem0, Zep and Letta." | Team file |
| "Only claims a seller can source on a public page, with the URL and the date." | Team file |
| "Never call a competitor insecure or unreliable." | Team file |
| "Post each published card to Notion too." | Team file |
| "You rewrite only what the change made wrong." | Writer's role file |
| "Every claim carries the page it came from." | Writer's role file |
| "Read the Review fixes page before you write." | Not needed. Code puts the page in the prompt (section 5.4). |

### 2.2 What does not go in it

- A rule the server can enforce. "I approve every card" is the publish stop, a settings row. The text may say that
  the stop exists. The stop does the holding.
- A lesson. "Mem0 cards keep failing review on the pricing line" goes to Hindsight.
- A fact about the world. "Zep moved to usage pricing on 2026-10-20" goes to Hindsight.
- Status. "CASE-10 waits on approval" is a work record.
- Secrets.

### 2.3 How the setup answers get there

Today the setup work items hold the person's rules as a resolution sentence. CASE-1 holds who to track. CASE-2 holds
what a seller may say. The prompt does not carry them. It links only the work item of the current task
(`prompt.ts:252`). So the Writer sees CASE-2 only if it reads that work item with a tool.

The fix: a setup answer writes into the team file, as a revision whose author is the person. The work item records
that the answer was given and links to the revision.

This also closes decision D1. Every charter installed in the database still holds the literal text
`{{team_name}}`: all three agents in `memory-battlecards` and all five in `my-organization`. The catalog declares
variables (for example `packages/shared/src/solutions/process-vendor-invoices.ts:36`) and nothing fills them. If the
setup answers fill the team file, the role files can say "the team file names the competitors" and need no
variables.

### 2.4 How a person changes it

- On a screen, as today at `/c/{slug}/agents/{id}/charter`, but with revisions, a diff and a restore.
- In words. The person tells an agent "from now on, post each card to Notion". The agent proposes a revision. The
  person accepts it on a card in Waiting on a person. The agent never writes the file without that yes.
- From memory. A knowledge page shows a lesson. The person clicks "Make this a rule". The lesson becomes a proposed
  revision of the team file.

## 3. Work records: work items, tasks and reviews

### 3.1 What the code has today

| Object | Table | What it is | Where a person sees it |
| --- | --- | --- | --- |
| Case | `cases` | A piece of work the team owes. It has a type, fields, a stage, a status and a resolution. KPIs and commitments count it (`facts.case_id`, `commitment_slots`). | `/cases`, the team page, `/review/{caseId}` |
| Task | `tasks` | One assignment to one agent or person. It has the thread, the runs, the checkout, the wakes and the status `todo` to `done`. | `/tasks`, `/tasks/{id}` |
| Link | `case_task_links` | Which tasks work on which case, as `work` or `output`. | A line on each page |

"Review" is not one object. A person can be asked to act in six ways:

| Way | Store | Made by |
| --- | --- | --- |
| A stop holds a deliverable | `approvals` | `resolve_case` on a stopped type |
| An agent asks for approval | `approvals` | `request_approval` |
| A task waits for review | `tasks.status = in_review` | `request_review` |
| A work item asks to decide or do | `cases.asks` | Setup, and the catalog entry |
| An agent asks questions | `task_interactions` | `ask_user_questions` and confirmations |
| A decision card | `decisions` | `/decisions`, which now redirects to `/waiting` |

Six screens show these: `/waiting`, `/approvals`, `/review/{caseId}`, `/review-queue`, `/inbox`, and a task page.

### 3.2 What run four shows

The `memory-battlecards` organization has 12 cases and 8 tasks:

- CASE-5 and MEMORY-1 have the same title. CASE-6 and MEMORY-2 have the same title. Each pair is one piece of work
  shown twice.
- CASE-1 to CASE-4 are setup questions. They have no task.
- CASE-7 to CASE-12 are battlecards. They have no task of their own. The Writer made CASE-7, 8 and 9 inside
  MEMORY-2.
- MEMORY-3 to MEMORY-8 are tasks with no case: a weekly review and five Watcher checks.
- The three cards waiting on the person are `approvals` rows. They appear in `/waiting`, but the battlecard opens at
  `/review/{caseId}`.

A person cannot tell from the screens which list is the real one.

### 3.3 Why two records are right, and why the person needs to see one

The case and the task do different jobs:

- **The case is what the team owes.** A battlecard exists for as long as the competitor exists. It has versions. It
  counts toward the numbers.
- **The task is how the work is run.** Runs, checkouts, wakes, comments and blocks all hang on a task.

The two do not match one to one. MEMORY-2 wrote three cards. A card can need two assignments: the Writer writes it
and the Analyst checks it.

The proposal:

1. **The person sees one noun: the work item.** The case is the work item. Section 4 of
   `2026-10-28-the-ux-we-are-building.md` already says the Task Board shows every work item.
2. **A task is an assignment inside a work item.** The work item page lists "who worked on this", with each
   assignment's thread and runs. The agent's page lists its assignments. No top-level list of tasks shows by
   default.
3. **Every task belongs to a work item.** A task made with none gets one. A routine's check becomes a work item of
   that routine, as a work product. A conversation with one agent stays a task.
4. **No mirror.** A work item with one assignment shows one title and one thread.
5. **A review is a state of a work item.** One record kind says "a person must act", with two verbs: *approve*
   (stops, `request_approval`, `request_review`) and *answer* (asks, questions, decisions). One list shows them:
   Waiting on a person. One page opens each: the work item, with the action at the top.

### 3.4 What else stays in Postgres

- Numbers: `measures`, `facts` and `kpis`. Hindsight must never be the source of a number on a screen.
- The current version of each deliverable, in the case fields and documents.
- Runs, logs, costs and audit rows.

## 4. Hindsight: what goes in

Hindsight holds what happened and what the team learned. It answers "what do we know about Mem0?" and "what does
the person send back?". It never holds the current state of a work item, and it is never the only home of a rule.

Today Hotsauce retains two things (`apps/server/src/services/memory.ts`):

- A person's comments, verdicts and reactions on a task, as `kind:feedback`, with no document id.
- The supervisor's findings, as `kind:supervisor`.

Agents have no memory tool. The prompt gets about 1,500 tokens of recall, matched on the task's title.

## 5. Inside Hindsight: documents, mental models and knowledge pages

### 5.1 What each one is

- **A document** is raw content that code retains. Hindsight extracts facts from it. A stable document id makes a
  retry replace the document and never duplicate it.
- **An observation** is a lesson that Hindsight forms by itself from many facts. The bank's observations mission
  steers it.
- **A mental model** is a stored answer to one question. It has a source query, tags, a token limit and a refresh
  trigger. Hindsight keeps every earlier version (`hindsight-docs/references/developer/api/mental-models.md:476`).
- **A knowledge page** is a mental model placed in the bank's folder tree. The old repository's provisioning code
  reads a page's limit and trigger from "the backing mental model"
  (`agent-business-starter/memory/provision_banks.py:375`).

So a mental model and a knowledge page use the same engine. The choice depends on the reader and the count:

| | Mental model | Knowledge page |
| --- | --- | --- |
| How many | Many, one per thing | Few, declared per function |
| Made by | Code, when a new thing appears | The catalog entry, at install |
| Read by | Code, into the prompt of a task about that thing | A person on the team page, and code into every run of the team |
| Example | "What we know about Mem0" | "Review fixes" |

### 5.2 Documents to retain

Each one is retained by code at a fixed event, with a `kind:` tag, the function's tag, and an entity label where
there is one.

| Event | Document id | Tags | Today |
| --- | --- | --- | --- |
| A person comments on work | `comment:<comment id>` | `kind:feedback` | Retained, with no id |
| A person approves or sends back at a stop, with the note | `stop:<work item>:r<round>` | `kind:verdict` | Not retained |
| An agent reviewer passes or fails a deliverable, with the reasons | `review:<work item>:r<round>` | `kind:review` | Not retained as its own kind |
| A deliverable goes out | `deliverable:<work item>:v<version>` | `kind:published`, `competitor:mem0` | Not retained |
| An agent reads an outside source | `source:<url>:<date>` | `kind:source`, `competitor:mem0` | Not retained |
| A run fails and the supervisor finds the fix | `finding:<finding id>` | `kind:supervisor` | Retained, with no id |
| A result arrives for a deliverable (views, a win, a loss) | `result:<work item>:<measure>:<date>` | `kind:result` | Not retained |
| A person corrects memory | `correction:<id>` | `kind:correction` | No path |

Never retain: status, greetings, restated instructions, the rules in the instruction file, raw tool output, whole
prompts, or secrets. Turn on `memory_defense` redaction. These lists go into the retain mission of each catalog
entry.

### 5.3 Mental models to build

One per thing that recurs and that a task is about:

- **Per entity.** One per competitor, built from `kind:source`, `kind:published` and `kind:review` with that
  competitor's label. The Writer's prompt for a Mem0 card gets "What we know about Mem0". The same pattern gives
  one per customer in order-to-cash, and one per video series on a channel.
- **Per person.** "How this person decides", built from `kind:verdict` across the organization. The stops screen
  can read it when it offers to loosen a stop.

Code creates the model when the entity first appears, and retires it when the entity goes.

### 5.4 Knowledge pages to build

Two to four per function, declared in the catalog entry, shown on the team page. For battlecards:

- **Review fixes**: what reviewers and the person send back, and how often. From `kind:review` and `kind:verdict`.
- **What a seller may say, in practice**: which claims passed and which were cut. From `kind:verdict` and
  `kind:published`. The rule stays in the team file. The page shows how the team applies it.
- **What sellers ask about**: from the seller channel, once a connector feeds it.

Every function gets one more page from the catalog: **Results**, built from `kind:result`.

Code puts the team's pages into the prompt of every run of the team. The agent does not have to remember to read
them. Each page refreshes after consolidation, so a new verdict reaches the next run within minutes.

A person cannot edit a page. A person who sees a wrong line leaves a correction, which becomes a
`kind:correction` document. A person who sees a lesson that must always hold clicks "Make this a rule" (section
2.4).

### 5.5 Recall stays, for the task in hand

The per-run recall stays, filtered to the task's work item and entity. It brings back what was said on this card
before. Pages and mental models carry the rest.

## 6. The whole flow, for one battlecard

1. The person answers CASE-2. The answer becomes revision 2 of the team file.
2. The Watcher reads Mem0's pricing page. Code retains `source:<url>:2026-10-31`.
3. The Writer gets an assignment on CASE-10. Its prompt holds the team file, its role file, the two team pages, the
   Mem0 mental model, and recall for CASE-10.
4. The Analyst fails the card on the pricing line. Code retains `review:CASE-10:r1`.
5. The Writer fixes it. The stop holds it. The person sends it back with a note. Code retains
   `stop:CASE-10:r1`.
6. Consolidation runs. "Review fixes" now says the pricing line fails most often, with two counts.
7. The person approves the second round. Code retains `stop:CASE-10:r2` and `deliverable:CASE-10:v2`.
8. The person sees the pricing lesson on the team page and clicks "Make this a rule". The Writer's role file gets a
   proposed revision. The person accepts it.

## 7. Decisions for the person

1. **One noun.** The person sees work items. Tasks become assignments inside them, with no default top-level list.
2. **One kind of "a person must act".** The six ways in section 3.1 become one record with two verbs, shown in one
   list.
3. **Two instruction levels, versioned.** A team file per function and a role file per agent. Agents propose, a
   person accepts. Setup answers write the team file, which closes D1.
4. **The retain table in section 5.2,** with stable document ids, in each catalog entry's bank settings.
5. **Mental models per entity, knowledge pages per function,** put into the prompt by code.

Suggested order of work: 3, then 4, then 5, then 1 and 2. Decision 3 fixes a live fault (the unfilled
`{{team_name}}`). Decisions 1 and 2 change the most screens.

## 8. What this note did not do

- I did not check whether the Hindsight client in `packages` supports mental models or knowledge pages. The
  server's code has no call to either.
- I did not count which screens each decision changes.
- I did not check how the six "person must act" records differ in the fields they need. Decision 2 needs that
  first.
- I changed no code.
