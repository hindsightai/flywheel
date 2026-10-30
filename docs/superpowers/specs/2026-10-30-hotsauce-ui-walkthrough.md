# Hotsauce UI walkthrough: bugs and presentation

Date: 2026-10-30, 23:00 to 23:20 UTC. Branch `team-runs-on-day-one` at 87cad4c, dev server `localhost:3200`,
window 1440 × 757.

**What I walked.** Every screen in the rail, and the screens they open, in two organizations:

- "Memory Battlecards" (`memory-battlecards`): one team from `watch-competitors`, 14 work items, 3 published cards.
- "My organization" (`my-organization`): one team from `run-a-youtube-channel`, open questions, nothing published.

I compared each screen with the mock `docs/superpowers/specs/mocks/steady-state.html`. I changed no code.

Each finding gives the screen, what I saw, and why it matters. "Bug" means the screen does the wrong thing or
says something false. "Presentation" means the screen is correct but hard to read or use.

## 1. The five problems that hurt most

1. **Agent names fill every screen and cannot be told apart.** Each agent is called "Watch competitors and keep
   battlecards current Analyst", "… Watcher", "… Writer". Every list, card and column truncates to "Watch
   competitors and keep bat…". On the overview's agent strip and the board's "Group by agent" view, the three
   agents look identical. The mock names agents by their role and shows the team once.
2. **The screens disagree about what waits on the person.** The same moment: "Needs you 4", "Waiting on a
   person 4", the Task Board chip "Waiting on you 0", the overview "Pending approvals 3", and the Inbox
   "Decisions 3, Approvals" with an empty Approvals tab. The three items I had already sent back still show as
   waiting on me, with "Approve and publish" buttons.
3. **Numbers contradict each other on one card.** The function card says "Battlecards published", a dash and "Never
   counted" directly above "3 published". The business function page shows "PUBLISHED 0" in the stage strip
   while Published work shows 3.
4. **Agent text is shown raw where a person reads.** A blocked agent's whole paragraph becomes the card title,
   with backticks and identifiers: "`channel-registry` revision 9 reads `Subject: Not set`". One card is
   about 20 lines tall. A routine's summary shows flattened Markdown: "The record shows: - 0 published cards. -
   0 cards unchecked".
5. **Links and routes are broken in the agent thread.** "CASE-7" in an agent comment links to `/tasks/CASE-7`,
   which says "Task not found". The run list row looks clickable and is not; only the small "Completed" badge
   opens the run.

## 2. Bugs

### Navigation and routes

| # | Screen | What I saw | Why it matters |
| --- | --- | --- | --- |
| B1 | `/` | Opens the last-used organization even after it was deleted: "Organization not found". | The first screen of the product is an error. |
| B2 | Organization not found | "Create an organization" links to `/auth`, the sign-in page (`components/company-context.tsx:55`). | The only button on the page goes to the wrong place. |
| B3 | Task thread | `CASE-n` in a comment links to `/tasks/CASE-n`, which answers "Task not found". | Every work item an agent names is a dead link. |
| B4 | Agent → Runs | Hovering a row highlights it, and clicking it does nothing. Only the "Completed" badge is a link. | The table looks clickable and is not. |
| B5 | Agents | The rail has no Agents entry. I reached `/agents` only by typing the URL. | A person cannot find the agents they hired. |
| B6 | Catalog | The rail disappears, and the catalog does not mark the entry this organization already runs. | The person can build the same team twice without a warning. |

### State and counts

| # | Screen | What I saw | Why it matters |
| --- | --- | --- | --- |
| B7 | Dashboard, Waiting, review page | A work item I sent back ("Ask for a change") still shows in Waiting for you, with "Approve and publish". The review page gives no sign the request went. | The person thinks the click failed and does it again. |
| B8 | Task Board | Chip "Waiting on you 0" while the rail says 4. | Two counts for one question. |
| B9 | Overview | "Pending approvals 3, Waiting for your decision." All three were sent back. | The count includes items that wait on an agent. |
| B10 | Function card, function page | Each KPI says "Never counted. It counts battlecard rows." beside "3 published". The stage strip says "PUBLISHED 0". | The page contradicts itself. |
| B11 | Function page, tiles | Connections list Slack and Notion with no sign they were skipped. Every published tile carries a "Slack" chip. | The screen claims a connection that does not exist. |
| B12 | Agent page | "Check-ins: Off", and the runs table lists "Check-in" runs every 5 minutes. | The control does not describe what happens. |
| B13 | Agent page | Status "Active" while the agent is blocked on MEMORY-7. "Latest run 2m ago" beside "Last run 3m ago". | The status hides the stop; the two times disagree. |
| B14 | Weekly review routine | Its summary says "0 published cards" after 3 were published. | The routine reports stale numbers as fact. |
| B15 | Task thread | A comment with no author shows as "Someone" ("Setup is done…"). | The person cannot tell who wrote it. The text is from the system. |
| B16 | Task thread | A BEGINS task's instruction shows as written by "Chris Latimer". The person never wrote it. | The product puts words in the person's mouth. |
| B17 | Settings → Who approves what | "Changes asked: 3" counts my three send-backs of baselines that were filed by mistake. | A wrong filing by an agent sets back the person's trust record. |

### Search and console

| # | Screen | What I saw | Why it matters |
| --- | --- | --- | --- |
| B18 | Search (⌘K) | "Mem0" and "Zep" find tasks only. The Battlecard work items, the baselines, documents and agents do not appear. | The cards the team made cannot be found. |
| B19 | Search (⌘K) | Opening it logs 7 React errors: "Encountered two children with the same key, `settings`". The dev overlay shows "4 Issues". | A rendering bug in the command palette. |

## 3. Presentation

### Layout

| # | Screen | What I saw | Change |
| --- | --- | --- | --- |
| P1 | Published tiles, dashboard, function page | Card text runs past the right edge of the tile. On the function page the tile is narrower, and the heading is cut to "Zep battleca". | Clip and fade inside the tile. Give the gallery a fixed tile width. |
| P2 | Dashboard, Waiting | One question card sits alone in a row, and the deliverable cards start on the next row. Most of the first row is empty. | One grid for every item, or one row per kind with a label. |
| P3 | Waiting card for a blocked agent | About 20 lines of raw agent text make the card three times taller than its neighbours. | Show one sentence and a link to the task. |
| P4 | Task Board | The fifth column, PUBLISHED, is cut off at 1440 px with no scroll sign. | Fit the columns or show the overflow. |
| P5 | Task list | The DONE column is collapsed to a vertical label even when it holds 6 tasks. | Collapse only empty columns. |
| P6 | Task Board | Every card sits in NOT STARTED. Work items filed by agents have no stage, so the four other columns are always empty. | Place stageless items by status, or hide the stage columns. |
| P7 | Function page | The stage strip has a fifth, grey, empty box. | Remove the filler. |
| P8 | Settings | Two sidebars (the rail and the settings menu) take 485 px. The settings menu repeats "Back to Memory Battlecards". | One menu. |
| P9 | Settings | A "No documents yet / New document" panel sits at the bottom of the organization settings. | Remove it from settings. |
| P10 | Run transcript | No sticky header like every other page. The summary appears twice, at the top and the bottom. Token counts have no separators: "41274 in · 253952 cached". | Same header as other pages; one summary; format numbers. |

### Words on the screen

| # | Screen | What I saw | Change |
| --- | --- | --- | --- |
| P11 | Rail and page titles | One page is "Home" in the rail, "OVERVIEW" in the header and "Dashboard" in the tab. | One name. |
| P12 | Everywhere | One thing has four names: "work item" (board), "case" (URL, "All cases" button, `CASE-7`), "deliverable" (gallery), and "task" (thread links). | One word for a work item, in copy and in identifiers. |
| P13 | Function page breadcrumb | "BUSINESS FUNCTION › Watch competitors… › Watch competitors…": the name twice. | Team, then function. |
| P14 | Dashboard | "Nothing goes out until you answer. A slot that passes is never made up." and "This row counts work items. Each function reads its own numbers from its own platform, so no two platforms are added here." | Say what to do. Drop the explanation of the data model. |
| P15 | Waiting | "One person approves everything today. Named approvers are later work." | A note to the developer, shown to the person. Remove it. |
| P16 | Function page | "What it promises: 1 every 168 hours." | "One card a week." |
| P17 | Who approves what | "Every one", "Loosens to A sample." (capital A mid-sentence), "Approved with no change: 0 in a row." The page never names who approves. | Name the person, and say "You approve each card". |
| P18 | Waiting, YouTube | Agent text says "The Boss writes that field." | The person is not "the Boss". The word likely reaches the agent from its prompt or skills (inferred). |
| P19 | Settings | A "Mission" field, "What the organization is working toward". | A removed concept. Remove the field. |
| P20 | Connectors | "Browse the catalogue" next to "catalog" everywhere else. The page lists aggregators (Composio, Arcade, Zapier, Executor) and never names the Slack and Notion the team asked for. | One spelling. Show what the team needs first. |
| P21 | Board | "Group by agent" keeps its label in both states. | Label the state, or use a two-option switch. |
| P22 | Overview | "25 more runs this week" above the agent strip; "asked for follow-up · included in your plan" on activity rows. | Plain words, or remove them. |
| P23 | Agents list | "Product manager · Analyst", "Generalist · Writer": two roles per agent. | One role. |
| P24 | Task properties | The Parent box placeholder "IDENTIFIER, E.…" is cut off. The Labels box shows the word "Label". The Due date shows "mm/dd/yyyy". A setup task is "Urgent". | Placeholders that fit; no arbitrary priority. |

### Noise

| # | Screen | What I saw | Change |
| --- | --- | --- | --- |
| P25 | Overview | Three charts for one day draw one solid block each. "Success rate" is a full green rectangle. | Hide a chart with fewer than 3 points. |
| P26 | Overview, Audit | Recent activity is ten rows of "… Writer commented" with the full agent name each time. | Group by task; show what was said. |
| P27 | Task thread | Agents post two near-identical comments in a row ("I attached…" then "The task now contains…"). "The runtime could not continue" lines appear between them. | Fold runtime lines; agents post one comment per step. |
| P28 | Audit, runs | Cost "$0.00" on one page and "–" on another, for a subscription plan where cost is always zero. | Hide cost on a subscription plan. |
| P29 | Questions form | Four questions stacked, each with its own large "Something else" box, no numbers and no dividers. One question is a paragraph about "HTTP 401" and `browser_profiles`. | Number the questions; one at a time, or collapsed "Something else"; plain words. |
| P30 | Settings | Browser limits, price per browser minute, and an egress proxy sit on the main organization settings page. The proxy placeholder `http://user:pass@host:port` looks like a value. | Move to an advanced page. |
| P31 | Task header | Four icon-only buttons with no labels. | Label them or add tooltips. |

## 3a. The Task Board, in Memory Battlecards

Walked at 23:30 UTC: `/c/memory-battlecards/teams/watch-competitors-and-keep-battlecards-current-team/board`.
At that moment the team had 3 published cards, 2 duplicate cards waiting for approval, 3 sent-back baselines,
and 3 tasks in progress or blocked.

**What the board shows.** "6 work items are open". One column, NOT STARTED, holds all 6. WATCHED, DRAFTED,
REVIEW and PUBLISHED say "Empty." Below, "Routine work today" holds one card.

| # | What I saw | Why it matters |
| --- | --- | --- |
| T1 | Every work item sits in NOT STARTED. The work items the agents file have no stage, so nothing ever moves to WATCHED, DRAFTED or REVIEW. | Four of five columns are always empty. The board shows no progress at all. |
| T2 | PUBLISHED is always empty. The board lists open work items only, and a published card is resolved. The 3 published cards appear nowhere on the board. | A column that can never hold anything. |
| T3 | "Zep battlecard, 2026-10-30" (CASE-14) waits on my approval, as its review page says. The board shows it as NOT STARTED, "Nobody has it", and the chip "Waiting on you 0". The rail says "Waiting on a person 5". | The board hides the one thing the person must do. |
| T4 | The chip "Blocked 0" while the Writer is blocked on MEMORY-7. The board counts work items, and the blocked task is not one. | The board says nothing is stuck while work is stuck. |
| T5 | It is called "Task Board", and it shows no tasks. MEMORY-7, MEMORY-9 and MEMORY-10, the work in progress, appear only on the separate Tasks page. | The name promises one thing and the screen shows another. |
| T6 | "Deliverables 5" counts the 3 baselines and 2 duplicate cards. None of the 5 is a card to publish. | The filter counts what the agents filed, not what is real. |
| T7 | "Write the first card for each competitor" (CASE-6) stays in NOT STARTED. Its task, MEMORY-2, was done 40 minutes earlier. Nothing resolves the work item when its task finishes. | Finished work reads as not started. |
| T8 | Two cards open two different pages. A deliverable opens the review page. CASE-6 opens the work item page with the task thread, and buttons "All cases" and "Put it back". The subtitle says "A card opens the work item." | The same click does two things; "Put it back" does not say what it puts back. |
| T9 | The page title stays "6 work items are open" under every filter. | The header does not follow the filter. |
| T10 | "Group by agent" gives three columns titled "WATCH COMPETITORS AND KE…", and a fourth, "NOBODY", that holds 5 of 6 items. The button keeps the same label in both states. | The grouping tells the person nothing. |
| T11 | The fifth column is cut off at 1440 px. Scrolling sideways slides the first column under the edge of the rail, with no margin. The horizontal scroll bar sits below the last card, far from the column headers. | Hard to see the whole board. |
| T12 | Card titles carry the date ("Mem0 battlecard, 2026-10-30") and no competitor-level grouping. Two Zep cards and two Mem0 cards can sit side by side with no sign they are versions of one card. | The board invites duplicates. |
| T13 | "Routine work today" shows the Weekly review as "Done" with text that ends "The task is in review." The text says "0 published cards" after 3 were published, and shows list dashes inline: "The record shows: - 0 published cards. - 0 cards…". | The routine card is wrong twice and hard to read. |
| T14 | Most cards say "Nobody has it". The agents worked on all of them. | The card names no one when someone did the work. |

**What the board should do.** Show every piece of work the team holds, with a stage that moves.

- One card per competitor's battlecard. Its versions sit inside it.
- Columns that follow the card: being checked, being written, with the Analyst, waiting on you, published.
- A card waiting on the person sits in "Waiting on you" and carries the approve button.
- A blocked task shows on the card of the work it blocks.
- Routine runs fold into the cards they touch.

## 4. Against the mock

The mock (`steady-state.html`) is a dark theme. The product is light. I take that as a choice, not a fault.

| The mock has | The product has |
| --- | --- |
| A short agent name per role, and the team named once | The full function name in front of every agent |
| Stat tiles with one line of meaning each ("12 wait on you. 1 waits on the DevRel Lead.") | A large number and a generic subtitle |
| Waiting cards with a media preview, a title and one line | Cards that grow with raw agent text |
| Function cards with a platform chip only where the platform is real | A "Slack" chip on a function that skipped Slack |
| "Who approves what" naming the person and the order | A setting called "Every one" and no name |
| Counts that agree in the rail, the header and the tiles | Five different counts for one queue |

## 5. Recommended order

1. **Short agent names.** Name agents by role inside a team, and show the team once. This one change fixes P23,
   most of the truncation, and the "Group by agent" view.
2. **One queue, one count.** Count what waits on the person in one place, and leave out sent-back items (B7,
   B8, B9). Remove the old Inbox from reachable routes or make it the queue.
3. **Fix the dead links and the misleading badges** (B1 to B5, B11, B15, B16).
4. **Render agent text as Markdown and cap it on cards** (P3, B14, item 4 of section 1).
5. **Make the counts agree** (B10, B12, B13).
6. **Clean the copy** (P11 to P24), then the layout (P1 to P10).

## 6. What this walk did not cover

- Screen widths other than 1440 px, and the dark theme.
- The Paperclip-style live run view, because no run was active when I passed the task pages.
- People, Secrets, Environments, Tools, Export, Import, Plugins, Supervisor and the two Instance pages. I saw
  their menu entries only.
- The routes still in the codebase but off the rail: `/approvals` (redirects), `/decisions`, `/costs`,
  `/projects`, `/routines`, `/skills`, `/pipelines`, `/learnings`, `/chats`, `/browser`.
- I did not fix any finding.
