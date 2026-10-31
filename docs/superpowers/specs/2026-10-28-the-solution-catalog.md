# The solution catalog

Written 28 October 2026. Brought in line with `2026-10-31-data-strategy.md` on 31 October 2026.

A person picks one entry from this catalog and a team starts running. This file says what an entry
has to contain for that to work, and fills the first entry in with real values.

The first entry is the YouTube channel Chris Latimer runs today. Everything below was read from the live
Media Network organization in Paperclip, on localhost:3100. Nothing is invented.

Read `archive/specs/2026-10-28-what-the-product-stores.md` first.

---

## 1. The parts of a solution

Fourteen. Seven come from `what-the-product-stores.md`. MISSION and RULES replace its STOPS AT. The last
five come from reading what it actually takes to run the channel.

| Part | What it holds |
| --- | --- |
| IDENTITY | name, one sentence, who it is for |
| TRACKS | the thing the function follows, with its fields |
| PRODUCES | what leaves the organization, with its fields. Zero or more |
| BEHAVES LIKE | the seven yes or no answers |
| STEPS | the stages, their owners, and which step may follow which |
| PROMISES | timing shape, and the work in progress cap |
| REPORTS | the KPIs, and where each number comes from |
| MISSION | what the team is trying to achieve, and the strategy it starts with |
| RULES | the person's limits, one sentence each. Empty means the standard guardrails |
| **ROLES** | the agents to hire: model, job, instructions, skills, tools |
| **SKILLS** | which skills to install, and which roles get each one |
| **ROUTINES** | the recurring work: cron, owner, instruction |
| **DOCUMENTS** | the living documents the function keeps, and who writes each |
| **STARTING WORK** | what exists on day one: questions, connections, and work that can begin |

---

## 2. ROLES

The channel runs on six agents. Each one is a row with these fields.

| Field | Generated Genius AI Producer |
| --- | --- |
| name | `{{function_name}} Producer` |
| role | `pm` |
| count | 1 |
| model | `claude-opus-5-5`, effort `high` |
| reports to | the team lead |
| job, one line | Owns the channel: direction, briefs, script approval, final sign-off, analytics, identity, and the daily report |
| instructions | a 14,045 byte template. See section 2.1 |
| skills | 11 |
| tools denied | EnterWorktree, ExitWorktree, ListAgents, NotebookEdit, RemoteTrigger, ReportFindings, SendMessage, TaskStop, Workflow, ScheduleWakeup |
| extra config | the seller browser MCP config |
| heartbeat | off. Woken by assignment and by routines |
| may create agents | no |
| may create skills | yes |

The six, as the solution declares them:

| Role | Count | Model | Effort | Skills | Also denied | Job |
| --- | --- | --- | --- | --- | --- | --- |
| Producer | 1 | opus | high | 11 | | owns the channel, approves scripts, signs off builds |
| Researcher | 1 | sonnet | medium | 8 | `Agent` | ranks topics with evidence, writes fact sheets with sources |
| Editor | **2** | one opus, one sonnet | medium | 11 | | makes the video end to end: script, voices, images, animation, render |
| Reviewer | 1 | sonnet | medium | 11 | `Agent` | reviews every finished cut before it goes out |
| Publisher | 1 | sonnet | **low** | 8 | `Agent` | uploads, publishes at the slot, answers comments, reads the numbers |

Three things the real roster shows that a simpler model would miss.

**A role can have a count above one, with the model varying per instance.** Editor 1 and Editor 2
have byte-identical instructions except for their own name. One runs Opus, the other Sonnet. The
Producer alternates videos between them and the person compares the output. So a role declares a count
and a per-instance model, and the solution says why.

**Effort varies by role.** The Producer runs high, the Publisher runs low. A solution that gives
every agent the same model wastes money on the Publisher and starves the Producer.

**Skills are not uniform.** The Producer, both Editors and the Reviewer get 11 skills. The Researcher
and the Publisher get 8. The three they do not get are `motion-design`, `script-craft` and
`visual-review`, because neither writes or judges a video.

### 2.1 Instructions are a template with holes

The live Producer file opens:

> You are the Generated Genius AI Producer of the Media Network. You own the channel Generated Genius
> AI (@generatedgeniusai), which explains how things work (engineering, nature, and history), mostly
> as Shorts, with long-form explainers.

A pick fills two variables, from the names the person gives at install:

| Variable | This organization's value |
| --- | --- |
| `{{function_name}}` | Generated Genius AI |
| `{{team_name}}` | Media Network |

A pick cannot fill anything else. Only the person can give the rest, after the pick:

| Value | This organization's value | Setup question |
| --- | --- | --- |
| handle | @generatedgeniusai | Which channel, under which handle? |
| subject, format | how things work: engineering, nature, history. Mostly Shorts, with long-form explainers | What is the channel about, and in what format? |
| goal | YouTube monetization, then profit | What do you want the channel to reach? |
| team lead title | Network Director | None yet. Task 2.1 of the plan adds one. |

Each answer lands in the function's document "What the person told the team". The lead agent then writes the
mission, and the mission names each answer. A charter points at the mission, for example "The mission names the
channel's handle and subject." No charter holds a variable for these values.

The file also carries a block the catalog must not: a section titled "This server (board,
2026-10-17)" with ssh commands, a Hostinger server, and `/home/paperclip/` paths. That is an
override an organization adds. It is no part of a solution.

So instructions come in two layers. The solution ships the template. The organization adds overrides. The
agent reads both, and the override wins where they disagree, which is what the live file already says
in its own first line.

---

## 3. SKILLS

Eleven skills, installed per role. P4.1 wrote the six that were missing, so every row below exists.

| Skill | Where it lives | Producer | Researcher | Editors | Reviewer | Publisher |
| --- | --- | --- | --- | --- | --- | --- |
| operating-principles | catalog | yes | yes | yes | yes | yes |
| review-protocol | catalog | yes | yes | yes | yes | yes |
| delegation-and-handoffs | catalog | yes | yes | yes | yes | yes |
| memory-protocol | catalog | yes | yes | yes | yes | yes |
| accounts-and-vault | catalog | yes | yes | yes | yes | yes |
| metrics-and-ledger | catalog | yes | yes | yes | yes | yes |
| working-a-case | catalog | yes | yes | yes | yes | yes |
| youtube-channel-playbook | solution | yes | yes | yes | yes | yes |
| motion-design | solution | yes | | yes | yes | |
| script-craft | solution | yes | | yes | yes | |
| visual-review | solution | yes | | yes | yes | |

Seven live in the general catalog, at `packages/skills-catalog/skills/`. Every organization gets those, and
every one of them teaches a method and names no trade.

Four live with the solution, at
`packages/skills-catalog/solutions/run-a-youtube-channel/skills/`. These four teach a trade and name
it, which `CLAUDE.md` forbids in a general skill. They are read only when somebody picks this
solution. `instantiate()` resolves a declared slug in the general catalog first and then here, and a
slug neither holds fails the pick.

`youtube-channel-playbook` carries four reference files: what the channel registry records, what a
channel decides about its own style, how a video is packaged, and the stages one video moves through.
The solution declares five stages: fact sheet, script, build, review and scheduled. An earlier draft
of this section said four.

The catalog ships 14 skills today. One is already called `channel-playbook`, at
`packages/skills-catalog/skills/channel-playbook/SKILL.md`, and it teaches how to behave in Slack,
Discord, Teams and email. The solution's skill is a different thing, so it takes a different name.

---

## 4. ROUTINES

Eight, seven of them running. Cron plus timezone, which Hindsight already stores.

| Routine | Cron | Owner | What it does |
| --- | --- | --- | --- |
| Daily shorts start | `15 8 * * *` | Producer | runs `plan-day`, posts the plan, starts today's videos at the cadence and the cap |
| Daily report | `40 6 * * *` | Producer | reads Studio and the pipeline, posts the report |
| Weekly direction | `40 14 * * 0` | Producer | scores the week, updates the mission, plans next week 70% exploit 30% explore |
| Topic backlog | `0 5 * * 1,3,5` | Researcher | writes the ranked topic list with demand evidence |
| Channel scouting | `20 11 * * 1,4` | Researcher | records what is winning on six comparable channels |
| Studio reading | `0 7,19 * * *` | Publisher | reads the lifetime numbers and records them |
| Comment replies | `10 17 * * *` | Publisher | answers new comments in the channel voice |
| Weekly explainer | `45 7 * * *` | Producer | paused |

All in `America/Chicago`.

**No routine belongs to an Editor or the Reviewer.** Their work arrives as tasks from the Producer.
A solution declares routines only for the roles that start work.

---

## 5. MISSION, RULES AND DOCUMENTS

### 5.1 MISSION

An entry declares `mission`, a template with four headings: "What we are trying to achieve", "Our strategy now",
"What we are testing" and "What we learned". Install writes it as the function document with key `mission`. On the
live channel, the `direction` document held this. It was 43,059 bytes.

The agents rewrite the mission as they learn, with no approval. Each change is a revision with its reason. The
person can restore an earlier revision.

The Reviewer's instructions say the `direction` document **overrides the style skill wherever they
disagree**. So the mission a function writes outranks the skill the catalog shipped. That is how a
team's own way of working survives.

### 5.2 RULES

An entry declares `rules`, in place of `stopsAt`. Each rule is one sentence, in the words the person would use. It
may name an act the server can hold, and a setting such as a sample size. An entry that declares no rules starts with the
standard guardrails of `2026-10-31-data-strategy.md`, section 2.2.

The YouTube entry declares one rule: "Hold every video for my approval before it goes out." It names the act of
sending out a deliverable. The old stops "Change the strategy" and "Reply to a comment" are gone. The mission
belongs to the agents. With no rule against it, an agent may reply to a comment.

Only the person changes a rule. After setup, the lead agent proposes more rules, and the person accepts, changes or
drops each one.

### 5.3 DOCUMENTS

The function keeps three more living documents. They hold the record.

| Document | Who writes it | What it holds |
| --- | --- | --- |
| `release-record` | Publisher only | one line per publish, and a `Skipped slots` list at the top with reasons |
| `channel-changes` | Publisher only | one line per change to the channel page or a published video |
| `targets` | team lead only | the registry: cadence, slot times, bank cap, status, budget |

A solution declares the documents, who may write each, and a starting template for each. It does not
declare their contents, which the function writes as it runs.

---

## 6. STARTING WORK

Day one. Three kinds.

**Questions for the person.** Each becomes a task with a request to answer. The answer lands in "What the person
told the team", and the mission names it.

- Which channel, under which handle? Blocks everything.
- What is the channel about, and in what format?
- What do you want the channel to reach?

**Connections.** Each becomes a task with a request to answer.

- YouTube, required, for upload, schedule and comments
- YouTube Studio, required, for the three numbers
- a video build tool, required, pick one of five
- a file store, required, to hold the finished video
- verify a phone number on YouTube, which no agent can do

**Work that starts with no answer.** This is the part I had wrong. The live organization shows one:
the Producer can read the organization's existing connections before the tool question is asked, so the
question offers what the organization already pays for first. Nothing about that needs the person.

So a solution declares starting work in three buckets, and the third may be empty.

When the last answer is in, the lead agent writes the first mission. It then opens a task that asks the person to
accept, change or drop each rule it proposes.

---

## 7. The entry, assembled

```
SOLUTION   Run a YouTube channel

IDENTITY
  name          Run a YouTube channel
  one line      Publishes short videos on a schedule and reports how they performed
  variables     function_name, team_name

TRACKS        short_video       title, duration_seconds, resolution, file, sha256, hook, slot
PRODUCES      short_video       completed by: publish to YouTube
BEHAVES LIKE  artifact          reviewable_output, has_stages, owed_to_a_person

STEPS         fact sheet -> script -> build -> review -> scheduled
              Researcher    Producer  Editor   Reviewer  Publisher

PROMISES      clock_slot        08:00, 11:00, 14:00, 18:00 America/Chicago
              cap               8

REPORTS       video views               YouTube Studio connector, daily 07:00
              average percent watched   YouTube Studio connector, daily 07:00
              engaged views             YouTube Studio connector, daily 07:00

MISSION       What we are trying to achieve    grow views, for the channel the setup answers name
              Our strategy now                 the strategy the entry ships
              What we are testing              empty at install
              What we learned                  empty at install

RULES         Hold every video for my approval before it goes out
                act: send out a deliverable

ROLES         Producer    1  opus    high    11 skills
              Researcher  1  sonnet  medium   8 skills
              Editor      2  opus and sonnet, medium, 11 skills
              Reviewer    1  sonnet  medium  11 skills
              Publisher   1  sonnet  low      8 skills

SKILLS        8 shared, plus motion-design, script-craft, visual-review for the four who make
              or judge a video

ROUTINES      8, seven running. Producer 3, Researcher 2, Publisher 2, one paused

DOCUMENTS     release-record   Publisher
              channel-changes  Publisher
              targets          team lead

STARTING WORK
  ask         Which channel, under which handle?
              What is the channel about, and in what format?
              What do you want the channel to reach?
  connect     YouTube, YouTube Studio, a video builder, a file store
  do          verify a phone number on YouTube
  begin       read the organization's existing connections, to answer the tool question better
```

---

## 8. What is reusable, and what is this organization's

A solution is the reusable half. Four things in the live setup are not. An organization supplies them.

1. **The server block.** "This server (board, 2026-10-17)", with ssh tunnels, Hostinger, 2 CPUs,
   `/home/paperclip/` paths, and a line saying there is no vault on this machine.
2. **The handle and the subject.** @generatedgeniusai, business history Shorts. Setup questions ask for them,
   and the mission names them.
3. **The tool paths.** `~/business-tools`, `$VIDEO_ENGINE`, `plan-day`, `media-db`, `qc`. These are a
   separate repository cloned on the runner, and they are what the Editors actually drive.
4. **Board decisions taken since launch.** "Schedule on approval (board, 2026-10-19)" overrides
   several earlier lines in the same file. In Hotsauce a limit like this is a rule.

Point 3 is the one to watch. The Editor instructions are mostly about a video engine that lives
outside the product. A solution that ships those instructions without the tools produces an agent
that cannot work. **A solution has to declare the tools a role needs, and setup has to include a task
to get them.**

---

## 9. What is not decided

1. ~~**How does a solution ship instructions?**~~ Decided. A template with two holes, `function_name` and
   `team_name`, which the pick fills. Every other value comes from a setup question, and the mission names it.
   See section 2.1. Part 2 of `plans/2026-10-31-teams-that-learn.md` builds it, and closes decision D1.
2. **Where do organization overrides live?** The live file has them pasted into the bottom of the agent
   instructions. A separate document the agent also reads would survive a solution update.
3. **How does a solution update reach a running function?** The channel has been running 11 days and
   its instructions already carry three dated board overrides. A solution that changes later has to
   reach the function without discarding what the function learned.
4. **Does the catalog ship the tools a role needs?** The video engine is a separate repository. The
   Editors cannot work without it.
5. ~~**Who writes the domain skills?**~~ Decided in P4.1. `youtube-channel-playbook`,
   `motion-design`, `script-craft` and `visual-review` ship with the solution, under
   `packages/skills-catalog/solutions/run-a-youtube-channel/skills/`. See section 3.
