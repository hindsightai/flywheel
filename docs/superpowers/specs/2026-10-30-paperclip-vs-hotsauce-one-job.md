# Paperclip against Hotsauce: one job, both products

Date: 2026-10-30. Written from a live walk of both products.

**The job.** A new organization that makes competitive battlecards for agent memory against Hindsight. No
connectors. A researcher that crawls the web.

**What ran.** Paperclip at `localhost:3100` over the SSH tunnel, server `2026.1012.0`. Organization
"Battlecard Lab" (`BAT`), driven to an approved plan. On Hotsauce, "Battlecard Lab" (`battlecard-lab`),
driven until it stopped. The output figures come from the earlier Paperclip run of 2026-10-26, org `HIN`.

The 2026-10-26 comparison in the archive was written when Hotsauce still had the Chief of Staff. This is the
current state. The plan that acts on it is `docs/superpowers/plans/2026-10-30-the-experience-in-the-mocks.md`.

## 1. Creating the organization

| | Paperclip | Hotsauce |
| --- | --- | --- |
| Steps | 4 screens | 1 modal |
| Time | 15 s, then "Failed to fetch" | instant |
| Outcome | Created anyway. The error was wrong. | Created. Landed in the catalog. |

Hotsauce wins on speed. It loses on what happens next: the catalog has no rail, no switcher, no way back, and
the name "Battlecard Lab" appears nowhere. The switcher says `COMPANIES`, the rail says `ORGANIZATION`, the
catalog says `AUTOMATION CATALOG`, the tab says `Solution catalog`, the breadcrumb says `SOLUTIONS`.

## 2. Finding the right thing to build

Hotsauce: a fixed catalog of 14. Searching `competitive` returns "Nothing matches that." with no recovery.
Searching `competitor` finds it. The search is a substring match on name and one line.

Paperclip: the agent interviews you. Four questions, then five deliverable shapes generated from the
answers. It cannot miss, because it is not a list.

## 3. The solution detail page

`watch-competitors` is worse than the YouTube page:

- "What this team will improve" renders three bare metric names. Only `run-a-youtube-channel` has the `does`
  sentences. The other 14 entries have none.
- No "The operating system" section. The solution declares no strategies, so the block is absent.
- The page never names the organization it builds into.
- "4 things need you during setup" does not say what they are.

## 4. The Hotsauce defect list

### Blocking

**D1. The answer a person gives never reaches the agent.** The answer to "Who do we compete with" was
"Track Hindsight, Mem0, Zep, Letta". The Watcher then blocked with: "The task names no competitors. I need
the Boss to name the competitors." The answer is stored as `cases.resolution`. The agent's task description
is the solution's static template text. Nothing joins them. The prompt builder loads documents owned by the
task only, never the function's, and never reads a resolution.

**D2. Every `do` answer is prefixed with the button label.** Stored resolution: `Save the answer. Track
Hindsight...`. `answerOf` in `apps/server/src/services/pipelines.ts:145` uses `confirmLabel` as the lead.

**D3. A connection cannot be skipped.** The solution wants Slack and Notion. The connect screen offers one
control: sign in. The function stays `setting_up` for ever.

**D4. An agent's question to the person is invisible.** The YouTube Producer raised a `questions`
interaction titled "The channel registry is empty. 5 answers start the pipeline." It sits in
`task_interactions` as `pending`. "Needs you" reads work items with an `asks` and shows 0. The Watcher's
`agent_blocked` blocker is invisible the same way.

### Copy and naming

**D5. Connector labels produce ungrammatical UI, systemically.** "Connect Where sellers read". "Open Where
sellers read and sign in". The body text shows `https://slack.com/signin`. Labels in the catalog: `Where
sellers read`, `A document store` (x2), `Your accounting system` (x2), `Your hiring system`, `Your CRM` (x2),
`A company data source`, `Your sending tool`, `Your site`, `Your documentation site`, `Your accounts`, `A file
store`, `The invoice inbox`. Only YouTube's was fixed, to `Google`.

**D6.** "Nobody has sent this for approval." on every setup card.
**D7.** The required answer box says "(optional)" and the button is enabled when empty.
**D8.** No confirmation after answering.

### Layout and structure

**D9.** The work item page uses one third of the screen.
**D10.** Setup items appear in both "Waiting on a person" and the Task Board's NO STAGE column.
**D11.** Task Board cards say "Nobody has it" when an agent has the linked task.
**D12.** The board's last column is cut off at 1440px with no scroll affordance.
**D13.** The waiting card is not clickable. Only the title text is a link.
**D14.** Rail truncation: "Watch competitors and kee…" and "Watch competitors an…" two rows apart.
**D15.** The URL says `/cases/` and the tab says "Cases".

## 5. What Hotsauce does better

- Harness detection with sign-in state and version before you choose.
- Organization creation is instant.
- You see the team, the numbers and the agent count before you commit.
- The Task Board has stage columns, filters and routine runs.
- `begins` work runs within seconds of the build.

## 6. The output

Paperclip `HIN`, 2026-10-26, 20:57 to 21:56, 59 minutes:

| | |
| --- | --- |
| Agents | 3: Competitive Analyst, Competitive Researcher, Claim Verifier |
| Tasks | 8. Six done, one in review, one left blocked |
| Documents | 14, all revision 1 |
| Battlecards | 5, 1,239 to 1,567 words, 8 to 17 cited URLs each |
| Analysis | 60,769 characters, 112 URLs across 22 domains, 105 sourced claims |
| Verification | 105 claims re-opened independently: 94 supported, 10 partial, 1 unsupported |

Every card: who you are up against, their strongest ground, where we win, traps, objections labelled
`INFERRED`, pricing posture, close with this. Every claim carries the URL and the read date. One flaw: the plan
promised one page and the cards run three to four.

Hotsauce produced no output. The function is `setting_up`.

## 7. The moment that decides it

Paperclip's agent wrote a plan whose first line is "Status: proposed, awaiting your confirmation. Nothing has
been hired or created." Then, unprompted: "`hindsight.ai`, the domain you gave, 302-redirects to an Atom.com
domain-for-sale listing (checked 2026-10-30). It is not the competitor's site. The product matching your
description is Hindsight, open-source agent memory published by Vectorize, Inc." It cited the announcement
with a read date and said which pages it had not opened yet. Then an approval card with one checkbox per
phase and one per hire.

Hotsauce's equivalent is one button, "Build this team", which creates 3 agents, 7 routines, a pipeline, 4
work items and a team at once. No plan. No approval.

## 8. Assessment

Paperclip leads on: live feedback (Live badges, "Working for 2 minutes, called 13 tools", the URL being
fetched, a stop button), messaging the agent from the task, question cards with Skip and Next and the answers
echoed back, plan before action with per-hire approval, artifacts attached to the task with revisions, a banner
that says why nothing is running, a tested model connection, and a goal it can adapt to.

Hotsauce has most of that machinery already: SSE run streams, `LiveRunBlock`, `task_interactions`,
`hos_ask_user_questions`, task comments that wake the agent, `RunningSignal`. None of it is on the screens a
person uses: the work item, the queue, the team dashboard, the board.

The two defects to fix first are D1 and D4. They are one bug seen from both ends: there is no channel between
the person and the team. Paperclip's whole product is that channel.

## 9. The walk, again

Date: 2026-10-30, 15:02 to 15:12 UTC, on the dev server at `localhost:3200`. Organization "Walk 1030",
slug `walk-1030`, id `01a18d52-0e89-73ec-862c-220f4b55630d`, deleted at the end. Solution `watch-competitors`.
Team `watch-competitors-and-keep-battlecards-current-team`, three agents on Claude Code, model sonnet.

| Step | What the plan asks | What I saw |
| --- | --- | --- |
| 1 | The catalog names the organization and offers the way back | "Building in Walk 1030" top left, "Back to Walk 1030" top right. See the first defect below. |
| 2 | Search `competitive` finds the card | One card: "Watch competitors and keep battlecards current". |
| 3 | Four work items wait; two agents are on it within a minute | Four cards at 15:03:50. The Watcher's first run started at 15:03:50, 1 second after the build. See the second defect below. |
| 4 | The toast says so; the answers document holds both | "Answered. The team has it." after each. The document "What the person told the team" holds both answers under their questions, stamped 15:04 and 15:05 UTC. |
| 5 | Decline Slack and Notion; the function runs; nothing waits | "Skip it" on each. The function is `running`. The queue and the dashboard say "Nothing waits on you". |
| 6 | The Watcher's prompt names the function and carries the answers | The prompt-built event for run `01a18d59-0cd2-7740-9321-468d8424c0ec` counts 4 documents and 1 comment. The run read the names from the thread and the document, read the three competitors' pages, and wrote three cards. It did not ask who the competitors are. |
| 7 | An agent's question is in Needs you within one poll; the answer is given on the task | The Watcher's first run (`01a18d56-abb8-70c4-9247-b3d76f97d91f`) blocked at 15:04:25 asking for the list. The card was in Needs you on the next screen. I answered as a comment on WALK-1. The second run started from that comment at 15:06:25. |
| 8 | The board shows every card with its agent's face | One card in Not started, with the Watcher's mark and name. |

### Defects the walk found, fixed on the branch

- A new organization landed in Battlecard Lab's catalog. The organization home sent the person to the bare
  `/catalog` route, and that route lands in the install's first organization. Fixed in b855790: the home names
  the organization's slug.
- "Build this team" built the team into Battlecard Lab. The pick called `POST /solutions/{key}/start`, which
  names no organization. Fixed in 2e9cfa8: the pick calls the organization's own instantiate route, and the
  button waits until the organization in the path is known. The stray team
  `watch-competitors-and-keep-battlecards-current-2-team` is still in Battlecard Lab. There is no route that
  deletes a team.
- The Watcher could not write the "Competitor list" document. The prompt says the team's documents are owned
  by the pipeline, and the `upsert_document` tool refused the kind `pipeline`. Fixed in c6358a1: the tool
  accepts `pipeline` with the pipeline id the prompt names.

### What I saw and did not change

- The Watcher's first run starts 1 second after the build, before the person has answered anything. It blocks
  at once and asks for the list. The second run, after the answer, does the work. Section 7 of the UX spec
  owns whether the first run should wait for the answers.
- The two questions are `Do` items. The answer box says "Anything the team should know (optional)" and the
  button is live with nothing typed. The card above it says the Watcher has nothing to read until the answer
  is here.
- The Watcher moved WALK-1 to review and then to done. The work item stayed in Not started. No agent moved it
  to Watched.
- The function card on the dashboard carries a "Slack" chip after Slack was declined. The chip is the
  solution's platform, not a connection.
- The Watcher reports that the three competitors have no public customer page. That is a fact about the
  competitors, not about the product.
