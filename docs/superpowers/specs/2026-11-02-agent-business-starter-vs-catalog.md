# The agent-business-starter against our catalog entries

Date: 2026-11-02. An analysis. It changes no plan.

This document compares two things:

- The Paperclip company template that a coworker built and the person used for YouTube in Paperclip. It is at
  `/Users/christopher/repos/agent-business-starter`. It works well.
- How Hotsauce sets up a catalog entry, with `packages/shared/src/solutions/run-a-youtube-channel.ts` as the
  example.

## 1. The result in short

Our YouTube entry copies the starter's shape:

- The same five roles: Producer, Researcher, Editor, Reviewer and Publisher.
- The same routine names: daily start, daily report, topic backlog and studio reading.
- The same skill names: operating-principles, review-protocol, delegation-and-handoffs, memory-protocol,
  script-craft, motion-design and visual-review.

It does not copy the content. The agents in the starter read about ten times more text than ours. The starter
also gives its agents about 46,000 lines of video tools. We give ours none.

## 2. What the starter is

The starter is a Paperclip company called "Media Network". It is a network of YouTube channels. It has a CEO (the
Network Director) and one team of six agents per channel:

- Producer (Opus, high effort): owns the channel and reports to the CEO.
- Researcher (Sonnet, medium).
- Editor 1 (Opus, medium) and Editor 2 (Sonnet, medium): they take turns, so the owner can compare the two
  models on YouTube.
- Reviewer (Sonnet, medium).
- Publisher (Sonnet, low).

How it is built and loaded:

- `companies/build_templates.py` holds the definitions. `companies/template_model.py` writes the package:
  `COMPANY.md`, one `AGENTS.md` per agent, the skills, one routine per task, and `.paperclip.yaml`.
- The build fails on an unknown role, skill or agent, a reporting cycle, a second lead, a bad cron, or a memory
  page that no bank defines.
- `deploy/import_company.py` loads the whole company into Paperclip, with every routine paused.
- `deploy/sync_agents.py` applies template changes to a company that already runs.

## 3. Side by side

| | Starter (Paperclip) | Our YouTube entry |
| --- | --- | --- |
| Team at the start | All 13 agents at import. | Only the lead. The lead hires the rest after the person accepts the plan. |
| Instructions per agent | 170 to 220 lines in each `AGENTS.md`, 2,229 lines in total. Each one is a set of procedures: the daily start, the day plan, which comment wakes which agent, and a "Never" list. | A charter of one paragraph per role, and a draft plan. |
| Skills | About 3,000 lines. The channel playbook has 801 lines, motion-design 1,107, script-craft 334 and delegation-and-handoffs 342. | About 450 lines. The YouTube channel playbook has 39 lines, motion-design 52, script-craft 48 and delegation-and-handoffs 53. |
| Kind of skill text | Lessons from real runs. A rule names the video that failed, the issue (for example MEDAA-97), the owner's decision with its date, or the competitor to copy. | General rules in Simplified Technical English. No example, and no lesson from a run. |
| Tools | `media-network-tools`, about 46,000 lines: the video engine, `qc`, `plan-day`, `media-db`, `clip`, `export` and `project-backup`. Also `tools/`: `ledger`, `heavy`, `tts`, `imagegen`, `recap` and `paperclip-upload`. The editors fix and push the tools repo themselves. | No video tools. The agents make each video with general tools. |
| Outside automation | `deploy/review-wake` runs every 2 minutes. It wakes a reviewer whose wake Paperclip lost, moves a queued build to an idle editor, approves a board preview that nobody answered in time, and approves hires the owner asked for. A Telegram bridge carries the board's questions. | Our server handles wakes, reviews and requests itself. It needs no outside watcher. |
| Memory | One bank per channel and one for the company. Each bank has a retain mission of about 17 KB and knowledge pages built from fixed queries. Each role reads a named list of pages and saves notes titled `Decision:`, `Result:` and `Lesson:`. | One bank per organization, with a `fn:<slug>` tag per function and an observation strategy from the entry. `memory-protocol` has 39 lines. |
| Accounts | Agents create accounts and sign in themselves, with a KeePassXC vault and an SMS inbox for codes. The owner gives only payout details. | The person connects each account in a setup task. |
| Pace and budget | The CEO sets each channel's pace and budget in the `targets` document, from progress toward the YouTube Partner Program against cost. | The entry declares a promise. The measures read numbers from YouTube Studio. |
| Tests | One change at a time, assigned by coin flip, read at day 7 and day 28. At most 2 experiments run at once. The two editors on two models are a standing test. | The `testing-a-strategy` skill and the measure readings. |
| Who decides | The board decides headcount. Board feedback is input that an agent weighs against the numbers. Each document change carries a `Why:` line. | The person accepts the plan. Rules and guardrails hold the output. |

## 4. Why the starter works

### 4.1 The skills hold earned knowledge

The starter's `script-craft` says that a Short is one chain of cause and effect, and that a list loses the viewer
who missed the first item. It names the issue where that happened. It says to set the subject up for a viewer who
never searched for it, and it gives the order: what the thing is, its story, why it matters, then how it works. It
names a competitor whose Shorts do this.

Our `script-craft` gives the same kind of advice as general rules: one idea per line, open with the thing itself,
cut what the picture already says. It has no reason that comes from a real video.

Most of the quality is in those details.

### 4.2 Craft writing is not technical writing

The starter's `script-craft` says narration is creative writing, and the rules for reports, documents and UI copy
do not apply to it. Questions, contrast, fragments and repeated key words are tools there.

Our solution skills are written in Simplified Technical English, because `CLAUDE.md` asks for it in every skill. For
narration, that voice works against the result. The skill that teaches a craft should be written in the voice of
that craft.

### 4.3 Deterministic tools do the hard parts

An editor in the starter calls the video engine and `qc`. It does not invent a render pipeline on each run.
`plan-day` computes the slots and which editor takes which video. The producer only decides. `media-db` keeps the
numbers of each video.

Our agents have none of these tools. Each video depends on what the model can build in one run.

### 4.4 The procedures name exact mechanics

The starter's instructions say, for example, to put what the Publisher needs in the issue description before the
build is marked done, because the change of status wakes the Publisher. Much of this text works around faults in
Paperclip that our server does not have. The method still applies to us: an agent works better when its
instructions name the exact step and the reason for it.

### 4.5 Memory is kept apart per channel

The starter makes one bank per channel, because its memory reads take no tag filter. Only a separate bank keeps one
channel's lessons out of another's.

We keep functions apart with tags in one bank. Nobody has yet checked that every memory read in Hotsauce filters
on the `fn:` tag. If one read does not, two YouTube functions in one organization would mix their lessons.

## 5. Where our design is ahead

- **Install:** a person picks an entry in the catalog. The starter needs a Linux server, Docker stacks, Portainer,
  a vault, two browsers per business and the Claude and Codex sign-ins.
- **Wakes and reviews:** our server owns them. The starter repairs Paperclip's lost wakes with a cron job every 2
  minutes.
- **Generality:** our model serves 18 kinds of work. The starter serves one kind of business, tuned by hand over
  many runs.
- **The plan:** the person accepts the plan, and the measures are read as numbers.

## 6. What this means for the test of 100,000 views a day

Our structure is close to the starter's. The gap is in content and tools. Three gaps matter most:

1. **The craft skills.** The channel playbook, script craft and motion design hold most of what makes a video work.
   Ours are about one tenth of the length and hold no lesson from a run.
2. **The video engine and `qc`.** Without them, each video is built from nothing.
3. **Memory per role.** The starter names the notes each role saves (`Decision:`, `Result:`, `Lesson:`) and the
   pages each role reads before it starts. Ours does not.

`CLAUDE.md` says a general skill gives no example and names no domain. That rule is right for the general skills.
The skills that ship with one entry, under `packages/skills-catalog/solutions/<key>/skills/`, can be as specific
as the starter's. Today they are still written as general rules.

## 7. Files read

- Starter: `README.md`, `companies/README.md`, `companies/media-network/COMPANY.md`,
  `companies/media-network/agents/example-explainers-producer/AGENTS.md`,
  `companies/media-network/skills/channel-playbook/channels.md`, `companies/media-network/skills/script-craft/SKILL.md`,
  `companies/media-network/projects/production/tasks/example-explainers-daily-report/`,
  `companies/media-network/documents/company-plan/targets.md`,
  `memory/banks/biz-media-network-example-explainers.json`, `deploy/review-wake/README.md`.
- Hotsauce: `packages/shared/src/solutions/run-a-youtube-channel.ts`, `packages/skills-catalog/skills/`,
  `packages/skills-catalog/solutions/run-a-youtube-channel/skills/`.
- Line counts come from `wc -l` on both repositories on 2026-11-02.
