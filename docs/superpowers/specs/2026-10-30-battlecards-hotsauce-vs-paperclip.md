# Battlecards on Codex: Hotsauce against Paperclip

Date: 2026-10-30, 16:18 to 16:40 UTC. Written from a live run of both products in one browser, side by side.

**The job.** Three competitive battlecards for Hindsight, the open-source agent memory product by Vectorize,
against Mem0, Zep and Letta. Public sources only. No connectors. Every claim carries its URL and read date.

**What ran.**

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Where | `localhost:3200`, the dev server on this branch at commit c175960 | `localhost:3100`, an SSH tunnel to the Hostinger host |
| Organization | "Memory Battlecards", slug `memory-battlecards` | "Memory Battlecards", key `MEM` |
| Harness | Codex, the CLI's default model | Codex, "Adapter default" |
| Agents | 3, from the catalog entry `watch-competitors` | 1, "Competitive Researcher", named in the wizard |
| How the job was given | Two setup questions, answered on the work items | One paragraph in the onboarding task |

Screenshots are in `2026-10-30-battlecards-comparison/`. Each is named in the text where it applies.

## 1. The timeline

All times UTC. "Me" is the person at the keyboard.

| Time | Hotsauce | Paperclip |
| --- | --- | --- |
| 16:18 | Start. | Start. |
| 16:19 | One modal makes the organization. The catalog opens, named "Building in Memory Battlecards". | Wizard screen 1 of 4: the organization name. |
| 16:19 | "Build this team" with the default harness. This team ran on Claude Code, so I deleted the organization and rebuilt it. | Screen 2: name the first agent. |
| 16:21 | Rebuilt with Codex chosen. 4 work items wait. The Watcher's first run fails in 5 seconds: "The 'sonnet' model is not supported when using Codex with a ChatGPT account." No screen a person uses shows this. | Screen 3: "Connect a model". Codex needs a ChatGPT sign-in on the remote host, in a browser. Only Chris can do that. |
| 16:22 | Me: answer question 1 and question 2 on the work items. Toast: "Answered. The team has it." | Waiting on the sign-in. |
| 16:24 | Me: skip Slack and Notion. Toast: "Skipped. The team carries on without it." The function is `running`. "Nothing waits on you." | Sign-in done. Screen 4: "Let's get started". |
| 16:26 | The Watcher's timer run fails again, same cause. The dashboard still says "1 of 1 running" and "Nothing waits on you". | The onboarding task asks "What would you like to do?" with two radio options. |
| 16:27 | Me: open the agent page. The orange line names the fault and says "Change its setup on the agent page". I clear the model on the Watcher through the Harness form, and on the other two agents through the API. | Me: pick "I have a task in mind", paste the brief, Continue. "Working for 3 seconds" appears at once. |
| 16:28 | Me: Wake the Watcher. It runs 16 seconds and blocks: "The task needs the competitor names". Its prompt carried 0 documents. | A proposal card: "Create three Hindsight competitive battlecards", with Details, "Request changes" and "Accept task". Me: Accept. |
| 16:30 | Me: comment the names on MEMORY-1. The comment wakes the Watcher. This prompt carries 4 documents. In 46 seconds it writes the baseline, hands it over and asks for review. | MEM-2 is created and runs. The task page narrates: "Mem0's live pricing page differs from its search result". |
| 16:31 | The Analyst reviews on its timer, finds stale Mem0 prices, sends it back. The Watcher fixes it in 32 seconds. | Working, 12 tools called. |
| 16:33 | | MEM-2 done. Three documents on the task, "rev 1" each. 3 minutes 51 seconds of run time. |
| 16:34 | Me: "Run now" on the routine "Watch the competitors". It records a baseline and files no card work: "No earlier snapshot exists." | The parent task MEM-1 goes into a recovery loop: "parked without a review target", "recovery resolution rejected a stale notice", "Resumes in 45s". |
| 16:36 | Me: file a task "Write the first three battlecards" and assign it to the Writer. | Still looping. |
| 16:37 | The Writer writes three cards in 79 seconds and hands them over. Its prompt carried 0 documents, so it never saw the baseline. MEMORY-3 goes to the Analyst for review. | |
| 16:40 | Three cards exist. "Needs you" is empty. "Published this week: 0". | Three cards exist. The Artifacts page lists them. |
| 16:41 | The Analyst reviews on its timer: MEMORY-1 and MEMORY-2 accepted, MEMORY-3 returned "for incorrect Mem0 pricing and Graph Memory claims", and a new MEMORY-4 filed for the Watcher. The cards are still not in front of a person. | MEM-1 closes itself: "Completed and verified all three battlecards. Onboarding is complete; no further monitoring is needed." The loop ran 8 minutes. |

Count of my own actions after the job was given, before the first card existed:

| | Hotsauce | Paperclip |
| --- | --- | --- |
| Actions the product asked for | 2 answers, 2 skips | 1 radio, 1 accept |
| Recovery actions the product did not ask for | 7: 3 model fixes, 1 wake, 1 comment, 1 routine run, 1 hand-filed task | 0 |
| Time from the brief to three cards | 16 minutes | 6 minutes |

## 2. The user experience

### Getting started

Paperclip's wizard is four full-screen steps with one question each, a progress dot row, a mascot that wakes
up at the end, and the model connection tested before the agent exists. It took longer than Hotsauce's modal,
and the Codex step needed a terminal command on the remote host. The reward is that nothing after it fails
for a setup reason.

Hotsauce's modal is faster: one name, one slug, one click. The catalog detail page is the stronger screen of
the two products. It shows the roles, the three numbers with a sentence each, both harnesses with their
sign-in state and version, and the setup cost: "2 questions to answer and 2 accounts to connect"
(`hotsauce-catalog-detail.jpg`). Then it fails on what it showed. The team is built with each role's model
name, `sonnet`, kept under Codex. The harness picker knows the models Codex has. The build does not use that
knowledge.

### Giving the job

Paperclip takes a paragraph. The agent reads it, writes a one-paragraph proposal, and asks for one click.
The proposal is readable and correct. The Details fold shows the exact child task it will create and says
"No hiring is proposed". A person who has never used the product knows what will happen next.

Hotsauce takes the job as answers to questions the catalog entry wrote in advance. The questions are good
and the answer box is clear. The friction is after the answer. The answers go to a document the person
never sees named on a screen. The agent reads them only when its run is tied to the work item. Of the five
Watcher runs, two carried the documents and three carried none.

### The screens while the team works

Hotsauce's team dashboard (`hotsauce-team-dashboard-after-setup.jpg`) says "Nothing waits on you", "1 of 1
running" and "0 published". All three were true while the Watcher had failed twice. The person has to open
Agents, pick the Watcher, and read an orange line to learn the team is stuck. The Home overview
(`hotsauce-overview.jpg`) is closer to Paperclip's dashboard and does show "3 in review", but it never says
the review is between two agents and needs nothing from the person.

Paperclip's task page is the product. It narrates in sentences: "Working for 49 seconds, called 7 tools",
"Searched the web, reviewed safety", then the finding in prose. A Live badge sits on the task row, the sidebar
item and the dashboard. A stop button is in the composer. The person reads one page and knows the state.

### Polish

Paperclip is consistent: one dark theme, one type scale, one card shape, the same status chips everywhere, a
properties rail that folds, and a Tasks tab that nests the child under the parent. The copy is short.
Two faults: the stderr block on the run page shows a red config warning that is not an error, and the parent
task's recovery messages read as internal jargon ("recovery resolution rejected a stale notice").

Hotsauce is close in polish on the catalog and the work item screens. It is uneven elsewhere:

- The Codex model list says "Older generation workhorse model" for every option, including the default.
- The team dashboard's function card carries a "Slack" chip after Slack was skipped.
- The Home overview draws four agent cards for three agents; one says "Checked in" with no task.
- The Watcher's status line reads "the CLI's default model" in monospace next to its name.
- The team rail truncates the team name and the function name to the same prefix.
- Three different screens answer "what is my team doing": the team dashboard, the Home overview and the agent
  page. They disagree on what matters.

## 3. Functionality and execution

### Does the work happen on its own

Paperclip: yes, after one accept. One agent, one child task, three documents, done. The parent task then
entered a recovery loop for 8 minutes, wrote four paragraphs about itself, and closed itself at 16:41 with
"Onboarding is complete". It produced no harm and no output.

Hotsauce: no. Four things stopped it, and each needed me:

1. **The model name.** Every role in `watch-competitors` names `sonnet`. Under Codex the run fails at setup.
   The agent page says what to do. Nothing else does. There is no retry, so the function sits "running" with
   nobody running.
2. **The wake without a task.** The agent page's Wake button starts a run with no task. That run gets no
   function documents, so the Watcher cannot find the answers and blocks. The run from a comment on the task
   carries them.
3. **Day one has no cards.** The catalog entry watches for changes and writes a card per change. On day one
   there is no earlier snapshot, so the routine files nothing. The person who built a team to get battlecards
   gets a baseline document and no card. The entry has no "write the first card for each competitor" step.
4. **A hand-filed task has no team context.** The task I filed for the Writer is not linked to a work item or
   a routine, so `functionOfTask` returns null and the prompt carries no documents. The Writer said so in its
   first comment and wrote from the web instead. Its Mem0 card carries the stale prices the Analyst had
   already corrected on the baseline.

### Observability

| Question a person asks | Hotsauce | Paperclip |
| --- | --- | --- |
| Is anything running right now? | Home overview: "0 running". Agent page: "Running" with "The run left no summary". The team dashboard does not say. | "Live" badge on the task row, the sidebar and the dashboard. "Working for N seconds, called N tools" on the task. |
| Is anything stuck? | Only on the agent page, as an orange sentence. The team dashboard said nothing during two failures. | Inbox has a Blocked tab. The task page shows a "Resumes in 45s" banner with a "Check now" button. |
| What did the agent just do? | Task thread: one comment per step, in plain sentences. Good. | Task thread: narrative sentences plus a fold per tool group ("Used tools, searched the web"). Good. |
| How much did it cost? | "$0.00" on every run and on the overview. The run page shows tokens in, out and cached. | "$0.00" and "344.4k tokens" on the Costs tab, with a ledger. The run page shows tokens and a cost column. |
| Can I read the raw run? | Yes. "Readable" and "Raw" toggle on the transcript page (`hotsauce-run-transcript.jpg`). The readable view folds each tool call into one line. | Yes. "Nice" and "Raw" toggle, 123 lines, with a workspace log link and the invocation details (`paperclip-run-detail.jpg`). |
| Who touched what? | Audit page. The agent's Runs tab lists trigger, duration, comments and cost per run. | Audit page with Activity, Runs, Costs, Budgets and Timeline tabs. The run page lists "Tasks touched". |

The noise is different in kind. Hotsauce's noise is absence: screens that stay calm while the team is stuck.
Paperclip's noise is presence: the parent task writes a paragraph every minute about its own recovery, and
the stderr block shouts in red about a timeout that is not set.

Drill-down is equal. Both reach a per-tool transcript in two clicks from the task. Hotsauce's readable
transcript is easier to scan. Paperclip's run page carries more facts in one place: tokens, cost, duration,
tasks touched, the working directory and the session.

Glanceability goes to Paperclip. One task row with a Live badge and one sentence of narrative answers "is it
working" without a click. Hotsauce needs the agent page.

## 4. The output

### What each made

| | Hotsauce, per card | Paperclip, per card |
| --- | --- | --- |
| Length | 2,800 to 3,300 characters | about 4,500 characters |
| Cited URLs | 14 to 18 | 12 to 16 |
| Sections | Who they are, Where they are strong, Where Hindsight wins, Traps and objections, Pricing posture, Card record | Who they are and why buyers shortlist them, Strengths, Where Hindsight can win, Suggested opener, Seller traps and objections (a table), Pricing and commercial qualification, Discovery and proof plan |
| Form | One claim per line, each followed by "Source:" and "Read:" on their own lines | Prose with the citation inline after each claim |
| Hedging | None | A header paragraph: "Win means a proposed fit to validate, not demonstrated superiority" |

Paperclip's card reads like an analyst wrote it. The objections table pairs a buyer's sentence with the
seller's answer. The pricing section quotes both products' prices and warns: "Do not quote cached $19
Starter/$249 Pro plans: search results conflicted with the live Mem0 page on this read date."

Hotsauce's card is a list. Every claim is sourced, which is the format the catalog entry asks for. It is
terse enough to read on a call. It has one error that matters: the pricing section quotes Hobby, Starter at
$19 and Pro at $249. The Analyst had caught those same stale prices on the baseline six minutes earlier and
the Watcher had removed them. The Writer never saw the baseline, so the correction was lost. At 16:41 the
Analyst caught it a second time and sent MEMORY-3 back. The review works. The plumbing before it does not.

Verdict on the output: Paperclip's cards are better. They are more complete, they say what they do not
know, and they caught the stale prices. Hotsauce's cards are faster to read and faster to make, and one of
them is wrong on the point a seller is most likely to repeat.

### Where the output is

Paperclip: on the task page as three document cards, in a side panel on click, on the parent task as
copies, and on the Artifacts page as a gallery with a text preview and a count per task
(`paperclip-task-done-with-card.jpg`). Four routes, all one click.

Hotsauce: on the task page behind the documents icon in the top right (`hotsauce-task-documents-panel.jpg`).
The panel is good once open: tabs per card, revision, author, Edit, History. Nothing leads a person to the
icon. "Published work" says "Nothing is published yet. A deliverable appears here after you approve it", and
there is no approval to give. "Needs you" is empty. The three cards are handed over as artifacts, and no
screen in the team's area lists artifacts.

## 5. Who did a better job

| Area | Winner | Why |
| --- | --- | --- |
| Getting an organization | Hotsauce | One modal. Paperclip's four screens and a terminal sign-in. |
| Knowing what you are about to get | Hotsauce | The catalog detail page says the roles, the numbers, the cost of setup and the harness state. Paperclip says "Competitive Researcher is ready to work". |
| Knowing what will happen next | Paperclip | The proposal card with Details. Hotsauce has one button. |
| Setup that works | Paperclip | The model is tested in the wizard. Hotsauce built a team that could not run. |
| Work that happens on its own | Paperclip | Zero interventions against seven. |
| Seeing that work is happening | Paperclip | Live badges and narrative on the task. |
| Seeing that work is stuck | Paperclip | Hotsauce's team screens stayed calm through two failures. |
| Reading a run | Even | Both have readable and raw views two clicks away. |
| Reading the team's state at a glance | Paperclip | One task list with nesting and Live. |
| Output quality | Paperclip | Complete, hedged, and it caught the stale prices. |
| Output speed | Hotsauce | 79 seconds for three cards against 3 minutes 51 seconds. |
| Finding the output | Paperclip | Four routes against one hidden icon. |
| Visual polish | Paperclip | Consistent everywhere. Hotsauce is consistent on three screens. |

## 6. Where Paperclip is better, and the mechanism

Each of these is a design choice, and each is one we can make without taking anything from a power user.

1. **The task page is the whole product.** Brief, proposal, approval, progress, documents and the run all live
   on one scrolling page. A person never has to know where a thing lives. Hotsauce spreads the same facts over
   the work item, the task, the agent page, the run page and the function page.
2. **The agent proposes before it acts, in one card.** The card costs one click and buys trust and a correct
   job description. Hotsauce's catalog entry is the proposal, which is better when the entry fits and worse
   when it does not. Here it did not: the entry had no first-card step.
3. **Setup is tested before the agent exists.** The wizard's third screen fails on the spot if the model is
   not connected. Hotsauce lets a person build a team on a model the harness cannot run and tells nobody.
4. **State is one word, in one place, repeated everywhere.** "Live" on the row, the sidebar and the dashboard.
   "Done" on the row and the properties rail. Hotsauce has "Running", "In progress", "setting up", "Stopped",
   "Blocked" and "Checked in" across its screens.
5. **Progress is narrated, and the narration is the agent's own words.** Hotsauce has the same comments on
   the task thread. It does not surface the newest one anywhere else.
6. **The run page is a fact sheet.** Status, trace, model, tokens, cost, duration, tasks touched, workspace,
   invocation, transcript. Hotsauce's run page leads with the summary and the transcript, which is the better
   first read, and then stops.
7. **Output has a gallery.** Artifacts with previews, per task, with type filters. Hotsauce has the gallery
   endpoint and renders it nowhere in the team's area.

## 7. Where Hotsauce is better

- The catalog detail page. Roles, numbers with a sentence each, harness detection with sign-in state and
  version, the count of questions and accounts before you commit.
- Organization creation. One modal, instant.
- The readable transcript. One line per tool, the agent's sentences in full.
- Review between agents. The Analyst caught stale prices and sent the work back with exact corrections, in 24
  seconds, with no person involved. Paperclip's single agent reviewed itself.
- The stage pipeline on the board and the function page. Paperclip has no equivalent; its work is tasks.
- Routines with "Run now" and a next-run time on one page.

## 8. Recommendations

In priority order. Each names the screen, the change, and why it does not cost a power user anything.

### Make the team's own screens tell the truth

1. **The team dashboard shows a stopped agent.** When any agent on the team has a failed run with no retry,
   the dashboard's banner names the agent, quotes the failure sentence and links to the fix. Today the sentence
   exists only on the agent page. The power user loses nothing; the agent page stays.
2. **"Functions running" counts agents that can run.** "1 of 1 running" was false for five minutes. Count a
   function as running only when its agents' last runs did not fail at setup.
3. **"In review" says who reviews.** "3 in review" should read "3 in review by the Analyst" when the reviewer
   is an agent, so the person knows it is not theirs.

### Build a team that can run

4. **Map role models to the chosen harness at build time.** The detail page knows the harness and its model
   list. When a role names a model the harness does not have, the build substitutes the harness default and
   says so on the detail page before the click. Keep the per-agent Harness form for people who want to pick.
5. **Retry a setup failure once the setup changes.** After a person saves the Harness form, start the run
   that failed. Today they must also find and press Wake.
6. **A wake from the agent page carries the agent's open task.** The Wake button started a run with no task
   and no documents. Wake the newest open task the agent holds, and say which one on the button.

### Make the answers reach every run

7. **Every run on a team agent gets the team's documents.** The prompt loads documents only when the task is
   linked to a work item or a routine. A hand-filed task assigned to a team agent should fall back to the
   agent's team's pipeline. This is one query in `functionOfTask`.
8. **Name the answers document on the work item page.** After an answer, the toast could say "Answered. It is
   in What the person told the team" with a link, so the person learns where their words went.

### Give the catalog entry a day one

9. **Every "keep X current" entry has a "make the first X" step.** `watch-competitors` should raise one
   Drafted work item per competitor after the baseline, so the Writer and the Analyst run the pipeline on
   day one and the person sees cards in the Published stage within the hour.
10. **The detail page says what arrives when.** "First output within" is already in the entry. Show it on the
    detail page and on the team dashboard while nothing has been published.

### Put the output where the person looks

11. **The team dashboard and the function page list handed-over artifacts.** The gallery endpoint exists.
    Render the newest five on the dashboard with a "See all" and the type filters Paperclip has.
12. **"Published work" explains its own emptiness.** When artifacts exist but none is a deliverable, say "3
    documents are handed over and not yet published. Open them." with a link, instead of "Nothing is
    published yet".
13. **The task page shows its documents inline.** The documents icon is invisible. Render the document cards
    in the thread at the point the agent handed them over, as Paperclip does, and keep the panel for editing.

### Polish to Paperclip's level

14. **One status vocabulary.** Running, Waiting on you, Blocked, In review, Done. Audit every chip, lane,
    banner and sentence against the list. The reviewer's item 3 in the last code review is the same fault.
15. **One "is it alive" signal.** A Live dot on the team row in the rail, on the task row, and on the agent
    card, driven by the same query. The `RunningSignal` component exists.
16. **Fix the model list copy.** Codex's three models each read "Older generation". Show the harness's own
    description or none.
17. **The function card's platform chip reflects connections.** Drop "Slack" when Slack was skipped, or label
    it "Slack, not connected".
18. **One agent card per agent on the Home overview.** Today a timer run with no task draws a fourth card that
    says "Checked in".

### What not to change

- The catalog detail page. It is the best screen in either product.
- The two-question setup. The questions are right. The plumbing behind them is what fails.
- Agent-to-agent review. It caught a real error.
- The readable transcript.

## 9. Screenshots

| File | What it shows |
| --- | --- |
| `hotsauce-catalog-detail.jpg` | The detail page with roles, numbers and both harnesses. |
| `hotsauce-team-dashboard-after-setup.jpg` | "Nothing waits on you", "1 of 1 running", while the Watcher had failed twice. |
| `hotsauce-needs-you-empty.jpg` | The queue at the end: three cards exist, nothing shown. |
| `hotsauce-overview.jpg` | The Home overview with four agent cards for three agents. |
| `hotsauce-writer-task.jpg` | MEMORY-3 with the Writer's comments. |
| `hotsauce-task-documents-panel.jpg` | The three cards behind the documents icon. |
| `hotsauce-run-transcript.jpg` | The readable transcript of the routine run. |
| `paperclip-dashboard.jpg` | Agent cards, four counters, three charts. |
| `paperclip-tasks-list.jpg` | The child task nested under the parent. |
| `paperclip-task-done-with-card.jpg` | MEM-2 done, three document cards, the Mem0 card open in the panel. |
| `paperclip-run-detail.jpg` | The run fact sheet: tokens, duration, tasks touched, stderr. |
| `paperclip-costs.jpg` | The Costs tab with the token ledger. |

## 10. What this run did not do

- I did not run the Paperclip "Interview me" path. The 2026-10-30 one-job walk covers it.
- I did not wait for the Writer's second draft of MEMORY-3 after the Analyst sent it back at 16:41. The
  Hotsauce cards in this report are the first draft.
- I fixed three Hotsauce agents' models by hand, two of them through the API. A person would do all three
  through the Harness form, at about one minute each.
- I did not measure cost. Both products reported $0.00 on a ChatGPT subscription.
- The two organizations are still in place: `memory-battlecards` on the dev server and `MEM` on the
  Paperclip host. Delete them when the screenshots are no longer needed.
- Paperclip's Codex sign-in needed a device code that only Chris could enter. That step is a one-time cost
  per Paperclip instance, not per organization.

## 11. The run, again

On 2026-10-30, after the plan `2026-10-30-a-team-that-runs-on-day-one.md` landed on branch
`team-runs-on-day-one`. Hotsauce only, on the dev server. Organization `day-one-battlecards`. Codex chosen on
the detail page. The same two answers as section 1: Mem0, Zep and Letta, public sources only.

### The timeline

All times UTC.

| Time | What happened | Run |
| --- | --- | --- |
| 19:10 | Before the click, the detail page says "Under Codex every role runs gpt-5.6-terra" and "The first one lands the same day." | |
| 19:10:35 | Build. All three agents get `gpt-5.6-terra`. Four work items wait. The Watcher and the Writer run, read 4 documents each, and block: no competitor is named yet. No run fails. | Watcher `01a18e38-9662-757e-8033-add794918eca`, Writer `01a18e38-96b3-75a9-bc24-084b8ad6f5e8` |
| 19:12:07 | Me: the second answer. Nothing runs for 56 seconds, because Slack and Notion are still owed. | |
| 19:14:16 | Me: skip Notion, then Slack. The function starts. In the same second the Watcher and the Writer run again, with no comment from me. Each prompt carries 4 documents. | Watcher `01a18e3b-f334-71a4-b2ca-d2e171435d90`, Writer `01a18e3b-f2f0-742a-94c4-cf315175aa3d` |
| 19:15:50 | The Writer hands over three cards: Mem0, Zep and Letta. Every claim carries its page and the read date. The team dashboard lists them under "Handed over". The task thread shows each card where it was handed over. | |
| 19:20:50 | The Analyst runs on its timer and sends both tasks back. It cannot review a hand-over with no task document, because the cards sit on the pipeline. Its prompt carried 0 documents. | Analyst `01a18e41-f932-707e-84cb-f5017e0b63eb` |
| 19:22 | The Watcher and the Writer copy their work into task documents, unprompted. | Watcher `01a18e42-3ea7-734b-9d01-5c62e6bb3a0a`, Writer `01a18e42-3ef5-711a-8f3b-7e96b2414304` |
| 19:26:49 | The Analyst approves the baseline and the three cards. It files DAYONE-3 for the Watcher and DAYONE-4 for the Writer. | Analyst `01a18e46-84cb-771b-8ae0-e094d767b31f` |
| 19:27:23 | Me: Wake on the Watcher's page. The wake carries DAYONE-3 and waits for the current run. Its prompt carries 9 documents. | Watcher `01a18e48-19de-7473-890c-c7907f0fa653` |
| 19:28 | Me: pause the Writer. The Wake button goes grey. The team dashboard names nobody. | |

| | Section 1 | This run |
| --- | --- | --- |
| Recovery actions the product did not ask for | 7 | 0 |
| From the last setup answer to three cards | 16 minutes from the brief | 1 minute 34 seconds |
| From the last setup answer to an approved review | not reached | 12 minutes 33 seconds |

### The seven checks in Task 7.1

1. Pass. The line names `gpt-5.6-terra` before the click, and the hires run it.
2. Pass. Four work items, no failed run, no line on any agent page.
3. Fail as written. The agents start at the last skip, not at the second answer. A function starts only
   when nothing is owed, and the two accounts were still owed. The plan's step order expects too much.
4. Pass. Skipping takes two clicks per account: "Carry on without it", then "Skip it".
5. Pass after one fix. The cards existed in 1 minute 34 seconds, and the review ended in 12 minutes 33
   seconds. A card's link first opened an empty panel, because the document belongs to the pipeline. Commit
   `9263ea2` fixed it during the run.
6. Pass. The wake carried the open task, and the prompt counted 9 documents.
7. Fail. A paused agent is not a stop in Task 2.1's rule, so the dashboard names nobody. The tile says
   "None paused", because it counts paused functions. The Wake button is grey on a paused agent, so the step
   cannot be done as written.

### What the run found

- Fixed during the run: the dashboard called three idle agents "stopped". It counted "checked in and found
  nothing to do" as a stop. Commit `b515dda` counts only a blocker a person must clear.
- Fixed during the run: a hand-over link to a pipeline document opened an empty panel. Commit `9263ea2`.
- Open: a timer run carries no task, so the Analyst's prompt carried 0 documents. It could not see the cards
  it was asked to review. The agents worked around it by copying the cards onto their tasks.
- Open: the Watcher's question "Competitors for DAYONE-1" still waits for the person after DAYONE-1 is done.
  The answers made it stale. Nothing closes it.
- Open: the Writer asked "Name the Analyst sign-off" on DAYONE-4 before it would publish. The Analyst had
  already approved the cards in the thread.
- Open: the entry's question text still says "what this company never says".

### What the first write-up of this run missed

The first write-up called the run a pass. It was not. At 20:51 UTC Published work held nothing.

- The Writer was still paused from check 7. So DAYONE-4, the publish task, never ran.
- Nobody answered "Name the Analyst sign-off" through the product. Only the person can.
- The cards were documents. Published work lists resolved work items of a declared type, here Battlecard.
  No agent tool filed one, so the `publish` stop never asked anybody. Fixed in eb5d221 with `file_case`.
- The stop's approvals reached no screen. The waiting queue read only work items with an ask. Fixed in
  bd35258.

What the person did in the browser on 2026-10-30:

1. 20:52 UTC: answered the sign-off question on DAYONE-4 and resumed the Writer.
2. 20:53 UTC: answered the stale question on DAYONE-1.
3. 21:05 UTC: filed DAYONE-7 for the Writer. The Writer filed CASE-7, CASE-8 and CASE-9 as Battlecards and
   resolved each. Each resolve opened one approval.
4. After bd35258: the dashboard showed 3 waiting. The person approved each card on its review page.

Published work then showed 3 battlecards.

Still open:

- A comment on a done task wakes nobody. The comment on DAYONE-4 at 21:00 UTC started no run.
- The review page and the Published work tile show "Nothing is attached yet". A Battlecard is text, and both
  screens show only a media file.
- Each published tile carries a "Slack" chip. The person skipped Slack, and nothing was posted there.
- The old Inbox at `/inbox?view=approvals` listed the approvals all along. No link in the rail reaches it.
- Two Writer runs failed as `orphaned` at 20:59 UTC. The dev server restarted when source files changed.
