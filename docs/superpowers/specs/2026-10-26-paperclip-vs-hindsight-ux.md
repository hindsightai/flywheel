# Paperclip against Hindsight OS, side by side

One job given to both products on 2026-10-26: competitive battlecards and competitive analysis for Hindsight
Agent Memory. A new organization in each, driven through the UI, with the same model behind it.

- Paperclip: `localhost:3100`, organization "Hindsight Competitive Intel", key `HIN`.
- Hindsight OS: `localhost:3200`, company "Hindsight Competitive Intel".

Notes are written as they happen. Where one product is better the entry says so plainly, including where that
is Paperclip.

## Onboarding

Paperclip: four steps. Name the organization, name your first agent, connect a model, ready.
Hindsight: three steps. Name the organization, choose what the Chief of Staff runs on, (third step pending).

**Paperclip is better at the words.** Step three is "Connect a model", under it "Paperclip works with your
subscription or API keys", and the two cards are brand marks reading Claude and OpenAI with "Subscription"
beneath and "Use API key instead" as a link. A person who has never heard of this product knows what is being
asked.
Hindsight asks "What should your Chief of Staff run on?" and explains "Your Chief of Staff runs on a coding
agent already installed on this computer." That is a sentence about our architecture, not about his work.

**Hindsight is better at the facts.** Its two cards carry a green "Signed in" and the detected version,
`2.1.269 (Claude Code)` and `codex-cli 0.145.0`, before you choose anything. Paperclip shows brand cards and
only tests after you pick, which is a good moment ("Testing connection...") but later than it needed to be.
The best version of this screen is Paperclip's language over Hindsight's detection.

**Hindsight is better at the escape hatches.** "You can change the name later in Settings" under the name
field, and "← Back to Tidewater Foraging" at the top, which lets a person who opened this by mistake leave.
Paperclip offers neither; its first step is a dead end unless you finish or close the tab.

**Paperclip is better at making it feel alive.** The first agent is drawn as a mascot. It is grey and asleep
with z's while it has no model, it takes the name you type live under it, and on a successful connection it
wakes up in colour: "Let's get started... Competitive Analyst is ready to work!" The product's state is in the
character. Hindsight's Chief is a static illustration that never changes.

**They differ on who the first agent is, and this is a real fork.** Paperclip asks you to name your first
agent and suggests "e.g. Chief of staff". Hindsight gives you a Chief of Staff already named and hires her for
you. Hindsight's is less work and starts you with a manager; Paperclip's gives you one agent that is yours and
leaves the shape of the team open.

**Terminology, and Hindsight is inconsistent.** The Hindsight wizard says "What is your organization called?"
and "Organization name", while the switcher that opened it says "COMPANIES" and "Create company", and the
page title is "Set up your company". Paperclip says organization throughout. A product should have one word
for one thing.

## Landing after onboarding

Paperclip drops you into a real task, `HIN-1 "Paperclip onboarding"`, with the agent greeting you by name and
a question rendered as a form inside the conversation: two radio options, "Interview me and propose a plan and
an agent team to execute it" with a sentence explaining what that involves, or "I have a task in mind", then
Cancel and Continue. Answering writes the answer back into the thread as your own bubble, and the run starts.

This is a strong pattern. The first thing the product does is ask you what you want in a way you cannot get
wrong, with the consequences of each choice written under it.

## Live feedback during a run

Paperclip, on the task:
- The title grows a spinner and a blue "Live" badge.
- A line reads "Working for 2 seconds" with, under it, `run phase: create_runtime (0ms)`.
- The send button becomes a stop button, so the run can be interrupted from where you are watching it.
- "Live" propagates to the sidebar: "Dashboard • 1 live" and the recent task entry gets its own "1 live".
- A toast confirms "Answers submitted".

Hindsight shows "Working for 16s" and a list of what the agent did (Read a document, Wrote a document, Asked
for a review), which is better content, and a "Cancel run" link. It does not show the run phase and its live
state does not reach the sidebar in the same way.

## The sidebar

Paperclip carries a "RECENT TASKS" section at the foot of the nav, with live badges on entries. It is the way
back to what you were just looking at, and Hindsight has nothing equivalent: every return trip starts from
Tasks and a filter.

Paperclip's nav: New Task, Search, Dashboard, Inbox | WORK: Tasks, Projects, Routines, Artifacts | ORG:
Agents, Skills, Connectors, Audit.
Hindsight's nav: New task, Search, Chief, Dashboard, Inbox | WORK: Objectives, Tasks, Projects, Routines,
Artifacts | COMPANY: Agents, Skills, Connectors, Browser, Audit.

Hindsight adds Chief, Objectives and Browser. Objectives is the larger idea and Paperclip has no answer to it:
there is no goal, no key result and no scoreboard anywhere in Paperclip's navigation.

## Artifacts, which is where the Boss says Paperclip wins

**Paperclip groups by task; Hindsight lists artifacts flat.** A Paperclip card is a task, with the number of
artifacts in the corner ("3"), the content of the newest one as the body of the card, the task identifier and
title at its foot, and "3 artifacts · Updated Oct 26, 2026". Clicking it opens that task's stack: three cards,
"Short facts: carnegie-first-shares", "Packaging", "Script", each with its content and its author and time.
A breadcrumb and "← All stacks" get you back.
The unit is the output of a piece of work. Hindsight's unit is one artifact, which is the right unit only when
a task makes one thing.

**Paperclip reads a document beside the work that made it.** Opening an artifact does not navigate away: the
task conversation stays on the left and the document opens in a panel on the right, as formatted prose with a
heading, "Revision 1 · Updated 10/26/2026, 2:52:57 PM" and a comment count. The right panel is tabbed
(Properties, Tasks, Script, Artifacts, +) and can be expanded full width. Hindsight opens a document by
navigating to the task with a query parameter and shows it in a dialog.

**Paperclip links task references inside prose.** `MEDA-410`, `MEDA-400` and `MEDA-395` are links where they
appear in a document's text. This is exactly the complaint the Boss made about Hindsight: "references to
issues aren't linked so the site navigation is completely broken."

**Paperclip's artifact card says what the file is.** `short-facts-carnegie-first-shares.md`, "Markdown ·
revision 1", the author and the time, and a "Read document" button. Hindsight shows a title, a kind badge and
a relative time.

## Intake: how each product turns a vague ask into a scoped job

Both were given the same words. The difference is in the instrument, not the intelligence.

**Paperclip asks in a form. Hindsight asks in prose, and this is the sharpest UX gap I have found.**

Paperclip posted a four question card, paginated "1 of 4" with arrows, Cancel and Next, and on the last
question the button changed to "Submit answers". The questions themselves were good: what the organization
does and the 3-5 competitors that matter; what the first piece of intel should be; constraints, timing and
which sources are allowed; and what "done" looks like, for whom, in what format, to support what decision.
Question two was a five option radio with a sentence under each: "Sales battlecards — Per-competitor objection
handling, strengths/weaknesses, win themes", "Pricing & packaging teardown — How competitors price, tier, and
discount vs. you", and an "Other" at the bottom. The vague ask became a menu with the consequences written
underneath.

Hindsight's Chief did the same intellectual work and then handed it over as text. She restated the ask, which
is right and her charter asks for it, then wrote four options as indented lines:
"public material only…", "your own deals…", "hands-on tests…", "I go and find out…". Not one is clickable.
The Boss has to read a menu and then retype his choice in his own words into a one line box.

That is the gap. Hindsight's Chief reasons as well and offers a better fourth option than Paperclip's list
contains. It then makes the Boss do the typing. A choice an agent has already enumerated should be a control.

Hindsight does have the machinery for this: `InteractionCard` renders a structured question with options on a
task. The Chief's conversation does not use it.

**Paperclip states the contract before it starts.** "I posted a four-question card above. Your answers will
drive a plan document - goal, scope, steps, and the agent team to execute it - which I'll put up for your
approval before anything is hired or started." The Boss knows what he is buying with his answers.
Hindsight's Chief says "One question before I scope it", which is smaller and does not promise an approval.

**Hindsight shows the whole arc; Paperclip shows one step.** Hindsight's conversation is topped by a five
stage stepper, "1 Objective, 2 Research, 3 Key results, 4 Team, 5 Go", with "1 of 5" at the right. A person
knows where this is going and how much is left. Paperclip gives no map at all: you answer a question and find
out what happens next by watching. This is Hindsight's clearest win so far.

**The starter chips are off-brand.** Hindsight offers "Use LinkedIn to advance my career" and "Create a
YouTube channel to make money" as the two examples under the first question. For anyone evaluating this as a
business tool they read as a consumer app. The repository's own rules already say these two are examples for
the Boss and not the shape of the product; the product should say so too, or pick examples a buyer recognises.

## The approval, which is the best thing in either product

Paperclip turned four answers into a plan and an approval, together, in the place the conversation was already
happening. This is the single piece of UX Hindsight should take wholesale.

The right panel opened a document, "Plan — Sales battlecards for Hindsight Agent Memory", `Revision 1 ·
updated Oct 26, 3:03 PM`, `0 comments`, with Goal and Scope sections. The Goal repeated my own constraint back
at me in bold: "a battlecard that is wrong in a call is worse than no battlecard. So every competitor claim
carries the URL it came from and the date it was read, and anything we cannot verify on the public web is
printed on the card as unverified rather than guessed."

Beside it, in the thread, an approval card headed "Accept the battlecard plan?" with the instruction "Check
what you want in scope, then accept. Unchecking both hires means I run it solo." and a `plan` chip that opens
the document. Then seven checkboxes, each with a sentence under it:

- Battlecard: in-house build on a vector DB — Pinecone, Weaviate, and the DIY path generally.
- Battlecard: Mem0 / Zep / LangChain / LlamaIndex memory modules
- Battlecard: native agent memory — Cursor memories/rules, Claude Code project memory.
- Hire a Competitive Researcher — Sourced research per competitor, URL + read date on every claim.
- Hire a Claim Verifier — Independently re-opens each source and checks the claim against it.

And a footer: "7 selected · at least 1", "Request changes", "Accept — start on the checked scope".

Five things that make this good, every one of which Hindsight could adopt without changing its model:

1. **The approval is where the asking happened.** It is in the conversation, not in a separate inbox the Boss
   has to remember to visit. Hindsight routes a team proposal to the Inbox as its own object.
2. **Scope is itemised and editable.** The Boss approves line by line and can drop one competitor without
   rejecting the plan. Hindsight's approval is the whole proposal or nothing.
3. **Hires sit in the same list as the work.** Hiring is not a separate ceremony; it is two of the seven
   lines, and unchecking them is a supported choice.
4. **It names the consequence of the other choice.** "Unchecking both hires means I run it solo." The Boss is
   told what happens if he says no, not only what happens if he says yes.
5. **The button says what it does.** "Accept — start on the checked scope", not "Approve". With a live count,
   "7 selected · at least 1", so the rule is visible before the click, and "Request changes" as the real
   alternative rather than a reject.

The plan document opening beside the approval is the other half: the summary is checkable, the reasoning is
readable, and neither covers the other.

## Findings with provenance, which is Hindsight's best surface

Hindsight's Chief page carries a panel headed "WHAT I FOUND", with a count, and each row is a statement, an
underlined **Source** link, **read Oct 26, 2026**, and a short line saying what it is about. Four rows arrived
within two minutes of the objective being set.

One of them: "Public 2026 round-ups of agent memory products name Mem0, Zep and Letta as the main platform
alternatives. One round-up reports Mem0 at about 48,000 GitHub stars, Zep leading a LongMemEval score at 63.8
percent against Mem0 at 49.0 percent, Mem0 paid plans to 249 USD per month, and Zep credit pricing from 25 USD
per month. The team must re-read each number at its own source before it goes on a card."

It also found a competitor nobody named: Unblocked, with its funding and a sentence on why it competes for the
same job.

I have not found an equivalent anywhere in Paperclip. Its research lands as prose inside a document or a
comment. Hindsight has a first-class place for a fact, with where it came from and when it was read, and that
is what makes a key result's basis a real object rather than a word on a chip. For competitive work, where
every number on a card has to survive being questioned in a call, this is the difference between a product
you can sell from and one you cannot.

Two faults on the same panel. The Boss's own instructions were recorded as findings, "The Boss set three rules
for the work on task HINDSI-1", which is durable and auditable but reads oddly next to researched facts: an
instruction is not a finding. And nothing on the panel distinguishes a fact read from the world from a fact
the Boss asserted, which is the same distinction the key result basis chips already make.

## Two live indicators that disagree

The Chief page's "WHAT IS HAPPENING NOW" panel said "Nothing is running on this just now" while the sidebar
read "1 running" and, a moment later, "CHIEF IS SPEAKING...". Three indicators, two of them contradicting.
The panel means "nothing is running on these two tasks"; the sidebar means "one run is going in this company".
Both are true and the pair reads as a bug.

## Where the work starts, and who decides

Paperclip stops and asks. Four questions, then a plan document and an itemised approval, and nothing is hired
or started until the Boss presses "Accept — start on the checked scope".

Hindsight starts. The Chief says "That's your objective, Boss. Let's get started. I've opened the project and
I'm on the first task now", and the work is under way inside a minute. The team still comes to the Boss as an
approval later, but the first project and the first task do not.

Neither is simply right. Hindsight reaches real findings faster, and it had four sourced facts on the board
while Paperclip was still drafting its plan. Paperclip spends nothing until the Boss has seen the scope and
can strike a line from it.
What Hindsight is missing is not the pause, it is the artefact: Paperclip's plan document gives the Boss one
page to read and argue with. Hindsight's equivalent is a conversation he has to reconstruct by scrolling.

## The objective tree, which is Hindsight's biggest advantage

Two minutes after the objective was set, Hindsight had turned the Boss's paragraph into four sub-objectives
and nine measurable numbers, and put them on a page headed "1 of 9 numbers at target", with "9 never measured"
and "9 with no owner" beside it.

- We know which alternatives buyers really put against Hindsight: alternatives confirmed from public sources
  0 to 7; independent sources read per alternative 0 to 3.
- Each alternative has one page a person can hold in a call: one-page battlecards delivered 0 to exactly 7;
  pages per battlecard 0 to **stay under 1**; claims on cards with a source and a read date 0% to 100%.
- The analysis behind the cards says where Hindsight wins and loses: analysis document delivered 0 to exactly
  1; alternatives covered 0 to 7.
- The gaps are named on the card, never guessed: unverifiable claims marked on the card 0% to 100%; gap list
  of claims needing your deal data 0 to exactly 1.

Three of those are my own constraints turned into numbers somebody can be held to. "Every claim carries the
source and the read date" became a percentage. "Say so instead of guessing" became a percentage. "One page a
person can hold in a call" became a ceiling, and the product models a ceiling properly: "stay under 1" rather
than a target of 1 to be exceeded.

Paperclip has no answer to this. It has no goals, no key results and no scoreboard anywhere in its navigation,
and its plan document, good as it is, is prose. A person can argue with prose but cannot be measured against
it. This is the reason to choose Hindsight over Paperclip, and it is currently buried behind a nav item the
Boss has called useless.

Faults on the same page, which are the ones to fix before showing this to anyone:
- Every row carries two amber chips, "Not measured" and "No owner", nine times each. Eighteen warnings on a
  board that is two minutes old is noise, not signal; at this age "never measured" is the expected state.
- Five "Draft" badges, one per objective, saying the same thing the page header could say once.
- The rows still do not explain themselves and still do not open, which is defect 109.

## Where each product's "contract with the Boss" lives

Paperclip writes a plan document: Goal, Scope, a numbered list of five battlecards, and the Boss's own hard
constraint quoted back in bold. One page, readable, arguable, versioned at Revision 1, with a comment count.
Hindsight writes an objective tree: four sub-objectives and nine numbers with directions and targets.

Paperclip's is better to read. Hindsight's is better to run a company against. Neither product has both, and
the obvious product is the one that has: the tree as the contract, with a one page plan document generated
from it that the Boss can read and comment on before anything starts.

## Approving a deliverable

Paperclip asks the exact question. On a task in review: "Publish "Carnegie Gave Away Libraries. His Workers
Faced Rifles." at Wed, 2026-10-28, 08:00 CT?" with a Details expander, and two buttons, "Changes" and
"Approve". The agent's comment above it reads "Board preview opened for the Wed 2026-10-28 08:00 CT forecast
slot. File sha c98b1df3... checked and matches the signed-off cut. Waiting for the board; no upload until it
answers."

That is the shape to copy: the irreversible act named in full, with its time, its checksum and its evidence
directly above, and "Changes" offered as a first class alternative to approving.

Hindsight's equivalent is an approval object in the Inbox, read away from the work that produced it.

## The task rail, item by item

Paperclip: Status, Assignee, **Model**, Project, Labels | Parent, Blocked by, Blocking, Subtasks |
**Reviewers, Approvers, Monitor, Watchdog** | Originating, Started, Created.
Hindsight: Status, Assignee, Priority, Project, **Objective**, Due date, Labels | Parent, Relations, Blocks,
Blocked by | Monitor, **Cost** | Created by, Created, Updated.

- Paperclip lets the Boss choose the **model for one task**, and names four distinct governance roles on every
  task: who reviews, who approves, what monitors, what watchdogs. Hindsight has a monitor and nothing else.
- Hindsight carries the **Objective** on the task, which is the link from a piece of work to the number it
  serves, and Paperclip has no such field because it has no objectives. It also shows **Cost** per task.
- Paperclip's "Originating: BO Board via Generated Genius AI Producer" says who ultimately asked for the work
  and through whom. Hindsight shows "Created by" alone.

## Two dashboards, same company, same age

Side by side on companies minutes old, running the same job.

Paperclip leads with **who is busy**: four agent cards across the top, each naming the competitor it is on,
then Agents Enabled 3, Tasks In Progress 7, Month Spend $0.00, Pending Approvals 0, then three charts.

Hindsight leads with **whether we are winning**: "WHERE THE COMPANY STANDS, 1 of 9 numbers at target", all
nine numbers listed with their values in English, "0 of 7", "0, need exactly 7", "0, under 1", "0% of 100%",
then the agent cards below it.

Hindsight's order is right for a Boss. Paperclip's answers a question he can only ask once he already trusts
the numbers.

Two things Paperclip's dashboard does better anyway. Its agent cards name the task **and the competitor**, so
four cards read as four parallel workstreams rather than four busy agents. And "3 more active/recent runs" is
a link, so the strip is a window onto a longer list rather than a truncation.

One thing Paperclip gets wrong that Hindsight has now fixed: its three charts read "Last 14 days" on a company
ten minutes old, one bar hard against the right edge and thirteen days of white space. That is defect 71,
fixed in Hindsight this morning, still live in Paperclip.

Paperclip also reads "Month Spend $0.00 · Unlimited budget" while running seven agents. Hindsight showed
`$3.99` on the same work, because its Claude runs report cost. Neither product prices a Codex run, which is
Hindsight defect 101.

## What each product should take from the other

### Hindsight should take, in this order

1. **The itemised approval.** Paperclip's "Accept — start on the checked scope" with a checkbox per scope item
   and per hire, a live "7 selected · at least 1", a stated consequence for unchecking, and "Request changes"
   as a first class alternative. Hindsight's team proposal has better content, a mission per hire tied to a
   key result, and worse controls: Approve or Decline, nothing in between, in the Inbox rather than in the
   conversation where the Boss was talking.
2. **A question with options is a control, not a paragraph.** Twice in ten minutes the Chief enumerated
   choices in prose and left the Boss to retype his answer into a one line box. `InteractionCard` already
   renders a structured question with options on a task; the Chief's conversation does not use it.
3. **Read the deliverable beside the work that made it.** Paperclip opens a document in a tabbed right panel
   with the conversation still on the left, carrying a revision line and a comment count. Hindsight navigates
   away to a dialog.
4. **Link every identifier wherever it appears**, including inside a document's prose and inside the Chief's
   own sentences. She wrote "the tree is on your desk" and gave no way to open it.
5. **Group artifacts by the work that produced them**, with a count and the newest content as the card, and a
   stack that opens. Hindsight's flat list is right only when a task makes one thing.
6. **A "recent" list in the sidebar.** Paperclip's survives navigation and carries live badges; it is the way
   back to what you were looking at a minute ago.
7. **Say the model, not the harness.** Paperclip's agents page reads `claude-opus-5-5`, `gpt-6.1-sol`. It also
   lets the Boss set the model per task.
8. **Name the irreversible act in full before doing it.** "Publish X at Wed 2026-10-28 08:00 CT?" beats a
   generic approval, and "Changes" beside "Approve" beats a reject.

### Paperclip should take from Hindsight

1. **Objectives and key results.** Paperclip has no goal, no number and no scoreboard. Hindsight turned one
   paragraph into nine measurable numbers, three of them the Boss's own constraints made countable, and models
   a ceiling properly. This is the thing Paperclip cannot answer.
2. **Findings with provenance.** Every fact with its source link and the date it was read, on its own surface.
   For competitive work this is the difference between a card you can defend in a call and one you cannot.
3. **Why the work is stopped, on the card.** Hindsight's board cards read "Waiting on TIDEWA-87" and "stopped
   57m". Paperclip's read identifier, title, assignee.
4. **A confirmation step in onboarding** that lists what you chose and says what the last button will do.
5. **Detection before choice**: "Signed in" and the installed version on the model cards, before you pick.
6. **Cost per task**, and a budget that means something.

### What neither has, and the product that would win

The plan document and the objective tree are the same promise written twice. Paperclip's is readable and
unmeasurable; Hindsight's is measurable and unreadable. The product that wins generates the one page plan
**from** the tree, puts it in front of the Boss as an itemised approval before anything is hired, and then
tracks the same lines as numbers. One object, two views: argue with it as prose, run the company against it
as a scoreboard.
