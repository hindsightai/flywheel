# The Boss, the Chief of Staff, and the game — design spec

**Status: draft for alignment, 2026-10-23.** Written after an end-to-end walk of company creation on the dev stack (company "Summit Trail Films", wizard → first task → two CEO questions → three hires reviewed → first real task). The prototype that goes with this spec is a throwaway HTML page, not product code. Nothing here is built.

## Why

The product today drops a new person into the machinery: a wizard that asks only for a name, then a task page whose first card is an instruction block written to the CEO, then a wait with no signal, then two multiple-choice questions recovering what the person already knew, then three approval cards whose headline is a role template and whose actual reasoning is folded under "Details", then agents whose charters never receive the mission the CEO argued for. The supervisor, the one thing meant to watch over all of this, is a settings page that says "This company has no supervisor".

The fix is a frame, not a set of screens. The person is **the Boss**. Their single counterpart is **the Chief of Staff**, an agent that introduces itself, runs an orientation, proposes the first team and what it will own, hires against an agreed objective, watches the company, and reports back in one voice. The task board, inbox, agents and audit pages remain as the back office you can walk into; the Chief of Staff is the front door. The whole thing should feel like a business game where the numbers are real.

## The cast

- **The Boss** is the person. Always the boss, whatever their level. Everything addressed to them is written for a phone.
- **The Chief of Staff** is the top agent. It replaces today's two top agents: the onboarding CEO (which asks what the company is for and proposes a team) and the supervisor (which watches for stalls and acts within limits). One agent, one role `chief_of_staff`, hired by the wizard, running on the harness the wizard detected. Its tools are the union of today's CEO tools and supervision tools. It never does line work itself: it hires, briefs, watches, reports, and asks.
- **Teams** are groups of agents hired from a template or by the Chief of Staff, each with a lead. A team owns one or more key results.
- **Agents** are what they are today, with one change: a charter is built from the template role plus the team's objective plus the mission the Chief of Staff wrote when it hired them. No agent starts from a bare role template again.

## The orientation

The wizard shrinks to two screens: the company name, and the harness. Finish opens the Chief of Staff conversation, which is the company's home until the first team is working. The script, with the Boss's replies as quick-reply chips plus a free-text box at every turn:

1. **Hello.** The first words are always exactly: "Hi, Boss. I'm your chief of staff. You can call me Chief." Then: "I'm excited to get started and learn about the company and the objectives you want to achieve." She calls the person Boss, always; there is no step that asks what to call them. (One line of what happens next, every turn.)
2. **Tell me about the company.** One open question: "What is the company, and what would make the next six months a success?" Three hint chips (a YouTube channel, my profile on LinkedIn, inbound leads for my business) fill the box with an example answer the Boss can edit; the box is always free text. The answer becomes the company description. No other company metadata is asked for. The "I've done this before" chip lives here and skips the Manager scope limits (see Levels).
3. **Here's the number.** The Chief of Staff drafts the objective and up to three key results from the answer, and shows them as an editable board (see OKRs): the objective has no digits, every key result has a digit, and every key result's owner reads "the team you approve" because nobody owns a number yet. The Boss edits inline, halves the targets with one button, or says "that's right". Nothing about the team is shown or asked for before this is agreed. The order is the point: you align on the objective and key results, and then you figure out the team you need to deliver them.
4. **Here's the team to deliver it.** Only after the OKR is agreed does the Chief of Staff recognise which template the objective fits (Video Production, Social Media, or a custom team; see Templates) and put one proposal board on the desk: the roles, each with a mission that names the key result it owns and the target, the lead, and the budget. The owner slots on the OKR board fill in as the proposal lands. Approve them all, bench one and she re-plans, or decline with a reason she remembers. One approval, not one per hire.
5. **Charters go out.** Each hire's charter is their mission from the proposal plus the agreed key result, not a template paragraph. The Boss reads the same words on the proposal and in the agent's charter.
6. **Go.** "Approved. I'm briefing the team now. The first thing you'll see is the Channel Analyst's niche map, in about an hour. I'll check in here when there's something worth your time, and I'll send a scoreboard every Monday." The conversation stays as the home; the scoreboard card appears above it once the team is live.

Timing rule: every wait has a sentence and an estimate. "Reading your answer, about a minute" is better than a dot in the sidebar.

## Templates

A template is a team, its roles with charters written for that domain, and a starter OKR shape. Three ship. The Boss never picks a template; the Chief of Staff recognises which one the agreed objective fits and proposes that team, adapting the role missions to the agreed key results. The roles are media and marketing roles, not a software org chart.

**Video Production Team** — Lead: Showrunner. Roles: Channel Analyst (studies what is winning in the niche and adjacent niches, which formats travel, where the gaps are; owns the topic pipeline), Writer (hooks, scripts, structure for retention), Thumbnail & Title Lead (packaging: thumbnails and titles tested against what the niche actually clicks), Editor/Producer (cuts, captions, publishing cadence). Starter objective: *Become the channel [niche] viewers come back to.* Key results: subscribers 0 → N by date; average view duration ≥ X% of video length; one published video per week for 12 weeks.

**Social Media Team** — Lead: Head of Audience. Roles: Voice & Positioning Writer, Platform Analyst (what the audience is responding to on each platform), Community Manager (replies, DMs, follow-ups within a day), Scheduler/Publisher. Starter objective: *Be the person people in [field] recognise and recommend.* Key results: followers on the primary platform A → B by date; weekly inbound conversations (DMs, replies, intros) ≥ N; posts per week ≥ 5 for 8 weeks.

**Something else** — when the agreed objective fits neither team, the Chief of Staff drafts roles against the agreed key results, using the same shape, and marks the proposal "custom" so the Boss knows it was invented, not pulled from a template.

Every template role carries: a title, a one-paragraph charter in the domain's words, the key result it typically owns, and the tools it needs (browser, a platform connection). Templates live in the repository as data, versioned, so new ones can be added without code.

## OKRs

The shape is small and enforced by the form, not by advice:

- **Objective**: one sentence, qualitative, no digits allowed. A number typed into it triggers "That reads like a key result. Move it down?" with a one-click move.
- **Key result**: metric · current → target · by date · owner (an agent or a team). At most three per objective. Not saveable without a number and a date. The owner is what makes it a number an agent manages to.
- Progress is a value with a timestamp and a source (an agent's report, a connected platform, the Boss by hand). A key result's row shows current, target, a slope since last week, and whether it is on track, at risk, or off track.

The Chief of Staff proposes; the Boss corrects. Nobody has to author an OKR from a blank field, which is what makes the "that's not a good objective" argument rare. Templates carry well-formed examples so people learn by editing.

## Proposals

Anything the Chief of Staff wants that needs the Boss is a **proposal card**, one card per decision, with the reasoning as the headline and the detail folded:

- *Org proposal*: team name, lead, each role with mission and the key result it feeds, monthly budget. Approve all; or expand and remove a role, rename, edit a mission; or decline with a one-line reason the Chief of Staff receives.
- *OKR proposal*: the editable objective and key results.
- *Finding*: "The Writer has been stuck on WRITE-4 for two days waiting on a brief nobody wrote. I can hand it to the Showrunner or wait. Your call." Two buttons.
- *Promotion*: see Levels.

Declines always carry a reason. The reason goes back to the Chief of Staff as a comment, and nothing is created for a declined hire (today a declined hire leaves a retired agent).

## The Chief of Staff's surfaces

- **Home**: the conversation, with the current scoreboard card pinned above it once a team exists. This is where the company opens.
- **Dashboard card**: "Your Chief of Staff" with what it is watching (open proposals, stalls it is tracking), what it found this week, what it did on its own within the limits the Boss set, and a "Talk to me" button that goes home.
- **Inbox**: its proposals and findings appear in its own voice, as cards, never as "approval_requested on ONB-1".
- **Weekly review**: every Monday a message home and a card in the inbox: each key result with current, target, slope; the one thing the Boss should decide this week; what the Chief of Staff did on its own.
- **Settings → Chief of Staff**: what it may do alone (today's supervisor limits), its voice (see below), its budget.

## Levels

Promotion measures outcomes plus scope. It never measures spend or team count alone.

- **Manager**: one team, one objective, a small monthly budget. Everyone starts here, which keeps first companies simple. "I've done this before" in orientation unlocks Director scope immediately.
- **Director**: unlocked when one key result is hit *and* a second team exists that shares the objective or owns a key result the first depends on. Unlocks per-team budgets and cross-team key results.
- **VP**: unlocked when two objectives have each hit a key result and three or more teams run. Unlocks delegated budgets and quarterly objectives.
- Later levels are deferred until the first three prove out.

The promotion is a moment the Chief of Staff narrates as a review: "Boss, the channel passed 2,000 subscribers in week nine, and you're running marketing and development now. You've been promoted to Director. Here's what that unlocks." The level shows as a badge beside the Boss's name and nowhere else; it gates scope, not features a Director would miss.

## Voice

"Hey Boss" is a setting. Three voices ship: *Game* (Boss, excited, short), *Plain* (You, direct, short), *Formal*. The default is Game for a new company and the setting is on the Chief of Staff's page. Every string the Chief of Staff says is template-driven so the voice is one switch.

## What changes in the model

- Role `chief_of_staff` added; `supervisor` folded into it; the onboarding CEO is no longer created. Companies that already have a supervisor or a CEO keep them; the migration adds nothing to them.
- `teams` (id, company, name, lead agent, template key, budget); agents gain `team_id`.
- `goals` gain `key_results` (id, goal, metric, current, target, unit, due date, owner agent or team, progress history with source).
- `templates` as repository data (not a table): roles, charters, starter OKR, tools.
- `company_levels` (company, level, promoted_at, reason) and a `level` on the company for the badge.
- Hires carry a `mission` that is written into the charter; the approval kind `hire` becomes `org_proposal` with many roles.

## What stays

The task system, runs, the inbox mechanics, approvals and decisions, budgets, environments, browsers, skills, connectors. They become the back office; nothing is removed.

## Open questions for the Boss

1. Does the Chief of Staff replace the CEO entirely, or does a company at Director level hire a CEO under the Chief of Staff? (Spec assumes: replaces.)
2. Resolved by the Boss: the OKR is agreed before any team is shown (step 3), and the team is derived from it (step 4). Templates are the Chief of Staff's library, not a menu.
3. What is the Manager budget by default, in dollars per month? (Spec leaves it to the cloud plan; open source defaults to no limit with the Chief of Staff reporting spend.)
4. Is the weekly review on Monday fixed, or a setting? (Spec assumes: setting, default Monday 8 am in the Boss's timezone.)

## Order of work, once agreed

1. The Chief of Staff role and its home conversation surface, with today's supervisor tools and the CEO's onboarding tools under one agent.
2. Templates as data, the orientation script, and the org proposal card replacing per-hire approvals; missions written into charters.
3. Key results on goals, owners, progress, the scoreboard card and the weekly review.
4. Levels: Manager and Director only, with the promotion moment.
5. Voice setting and the dashboard card.
