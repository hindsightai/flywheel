# A run reads its skill from a file

Task A1 of `docs/superpowers/plans/2026-11-24-skills-routines-and-stage-tasks.md`. Run on 2026-11-24 with Claude Code
2.1.314 and codex-cli 0.166.0, on the Boss's machine.

## The skill

One file, `<dir>/_skills/run-1/counting-words/SKILL.md`, outside the cwd of the run. Its frontmatter has `name` and
`description`. Its body tells the agent to end the answer with the words "counted with counting-words". An answer
with those words shows that the agent read the file.

The prompt: "Your skills: counting-words: Use when a task asks for a word count of a text. Read <path> before you do
that work. Task: count the words in 'one two three'."

## Claude Code

Each run used the arguments that `buildClaudeArgs` (`apps/server/src/adapters/claude-local/args.ts`) gives an agent
without code access. They are: `-p --output-format stream-json --verbose --permission-mode acceptEdits --allowedTools
mcp__flywheel[,<rule>] --setting-sources project`.

| `--allowedTools` rule | Read call | Denied | Answer |
| --- | --- | --- | --- |
| none | 1 | yes | "Word count: 3", no "counted with counting-words" |
| `Read(/<abs dir>/**)`, which gives `//` before the path | 1 | no | "3 counted with counting-words" |
| `Read(<abs dir>/**)`, one `/` | 1 | yes | "3 words", and the agent said the read was denied |

- With the `//` rule, a Read of a file outside the directory was denied. The answer did not contain the file's text.
- A `--resume` of the session of the `//` run, with a second task, read the file again and answered "4 counted with
  counting-words".
- A first try ran with the user's own settings, not `--setting-sources project`. The agent then read the file with
  Bash `cat`, because the user's settings allow Bash. The adapter's arguments do not allow Bash without code access.

## Codex

The run used the arguments of the Codex adapter (`apps/server/src/adapters/codex-local/args.ts`): `exec --json
--skip-git-repo-check --ignore-user-config -C <empty dir> -c approval_policy="never" -s workspace-write -`.

- The agent read the file with `cat` and answered "3 counted with counting-words".
- The sandbox limits writes only. A Codex agent can read any file on the machine. No rule scopes its reads to the
  skills directory.
- A first try without `--ignore-user-config` failed. The user's own config names a model that a ChatGPT account
  cannot use.

## Result

Both harnesses read a skill from a file outside the cwd. Claude Code needs the rule `Read(//<abs dir>/**)`. Codex
needs no rule.

## Task A7: one Editor run on a copy of the 2026-11-23 database

Run on 2026-11-24 on branch `plan/skills-routines-stage-tasks-a` at `2912dd70`.

### Setup

- A new database `flywheel_a7`, made from `flywheel_replay_live` as a template. Nothing in `flywheel_replay_live` or on the VM
  changed.
- In `flywheel_a7`, every active agent except the video Editor was set to `paused`, 12 agents. So the scheduler started no
  other run.
- The server ran with `FLYWHEEL_HINDSIGHT_MODE=fake`, `FLYWHEEL_DECIDE_MODE=fake`, its own `FLYWHEEL_INSTANCE_DIR` and port 4870.
- The person created MYORGA-995 through the API with no assignee. A direct update in `flywheel_a7` gave it to the video
  Editor, on Short 7, at the Build stage. Then the person woke the Editor on it.
- The task asked the Editor to name the skill for each Build step, read each skill's file, and quote one line.

### Result

Run `01a21005-8127-715f-a370-96e1f06e00e1`, `claude_local`, Opus, 13 turns, 58 s, 0.74 USD on the subscription.

- The executor wrote 14 SKILL.md files to `_skills/<runId>/`, 104,260 characters in all.
- The run prompt was 50,429 characters. Its skills section was 7,140 characters: 14 list lines and no
  `### Skill:` heading. The absolute paths are most of those characters.
- The Editor read 4 SKILL.md files with Read: motion-design, visual-review, youtube-channel-playbook and
  script-craft. It also read 2 other files of those skills: `youtube-channel-playbook/references/role-editor.md` and
  `motion-design/review-and-checks.md`. Before Part A, no run got the other files of a skill.
- The run's `contextTokens` was 68,673. The 4 earlier fresh Editor runs on 2026-11-23 had 97,978 to 218,442. Those
  runs had other tasks, so this is a rough comparison only.
- After the run, the `_skills/<runId>/` directory was gone.
- The run ended with MYORGA-995 `blocked`. The server refused done, because the task is on Short 7 and no video was
  handed over. That comes from the test setup.

### Not shown in the Editor run

- Amendments. The copy has 51 `skill_amendments` rows with status `active`. All 51 belong to 11 rules whose current
  row is `dropped`. So no amendment reaches any run in this copy, and no file had an amendment note.
- The Read rule of Task A5. The video Editor has code access, so it has Read on every file without the rule.

## Task A7, second part: two Producer runs on `flywheel_a7`

Run on 2026-11-24 at `e8420a32`. The two Producer runs test what the Editor run did not.

### Setup

- In `flywheel_a7`, two dropped rules were set to `active` again:
  - `01a203f2-5523-7209-abcb-12e22453c043`, "Production team members must adhere strictly to the provided script",
    limited to the Build stage.
  - `01a203ec-e233-7625-9920-da843d244226`, "Always use the latest version of ElevenLabs technology", with no stage.
- The Producer `01a1f1bc-85d8-75d0-9d28-e97ed270cbb1` was set to `active`. It has no code access, and its role does
  not deny Read. So it reads a skill file only by the rule of Task A5.
- Each task asked the Producer to read operating-principles and script-craft, and to quote each line marked as
  amended.

### Result

| Task | Stage | Amendments in the two files | Lines the Producer quoted | Read denied |
| --- | --- | --- | --- | --- |
| MYORGA-996 | Build, on Short 7 | 6: 4 of the Build rule, 2 of the ElevenLabs rule | the same 6 | 0 |
| MYORGA-997 | none | 2: the ElevenLabs rule only | the same 2 | 0 |

- At Build, the run's 19 skill files held 20 amendment notes in 8 skills.
- Both runs read the files with Read under the rule `Read(//<skills directory>/**)`. No read was denied.
- Both runs marked their task done.
- Each run deleted its `_skills/<runId>/` directory at the end.

So the amendments reach the files, the stage limit holds, and an agent without code access reads its skills.

## Task B6: a routine gives a skill to its task's run

Run on 2026-11-24 on branch `plan/skills-routines-stage-tasks-b`, on `flywheel_a7`.

### Setup

- In `flywheel_a7`, every routine was turned off and every agent except the Producer was paused.
- The migration id sequence of the copy was at 1 with 113 rows, so migration 0113 failed with a duplicate key. The
  sequence was set to 113 in `flywheel_a7` only. The VM was not checked.
- A new routine of the Producer, "Check the routine skills", named the skill `content-strategy`. That is an
  organization skill the Producer does not have. The routine asked the Producer to read the skill's file and report
  its first heading and one line.

### Result

Run `01a2105e-7c04-7533-919e-ce07741761c4` on MYORGA-998.

- The skills section of the run prompt had 20 lines: the Producer's 19 skills and `content-strategy`.
- The Producer read `content-strategy/SKILL.md` with Read. No read was denied.
- It reported the heading "# Content strategy" and a line that is in the skill's SKILL.md.
- It marked MYORGA-998 done.
- After the run, `_skills/` held no directory.

## Task C6: Plan the schedule as a routine, on a copy of the 2026-11-23 database

Run on 2026-11-24 on branch `plan/skills-routines-stage-tasks-c`, with `FLYWHEEL_FAKE_ADAPTER=1`. No paid run was made.

- `flywheel_c6` is a copy of `flywheel_replay_live`. The migration id sequence of the copy was set to 113 first, as for `flywheel_a7`.
- On start, the server applied 0113 and 0114 and logged "kept routines created", 3 of 3 functions.
- Each function got one routine "Plan the schedule", assigned to its lead, with the skill `planning-the-schedule`, next
  due at 07:00 in the function's timezone. None fired at start.

| Function | Lead | Next due (UTC) |
| --- | --- | --- |
| Search content for vectorize.io | Editor | 2026-11-25 13:00 |
| YouTube channel | Producer | 2026-11-25 14:00 |
| Hindsight blog | Team lead | 2026-11-25 07:00 |

- A run of the video routine from the API made MYORGA-995 for the Producer, with the 5 numbered steps as its
  description. Its fake run completed.
- `planReasonsOf` on a second copy, `flywheel_c6b` (migrated, no server start), gave no reason for any function on
  2026-11-24. The video goal has 4 scheduled tasks from 2026-11-24, so it has work in its window. The old daily check
  gave a reason on 2026-11-20 (MYORGA-566). The read cannot replay that day, because it reads the data of today.

## Task E6: the agent that finishes a stage writes the next stage's task

Run on 2026-11-25 on branch `plan/skills-routines-stage-tasks-e`, with `FLYWHEEL_FAKE_ADAPTER=1`. No paid run was made.

### Setup

- `flywheel_e6` is a copy of `flywheel_replay_live`, with the migration id sequence set to 113. The server applied 0113 to 0115.
- In `flywheel_e6`, Short 5 was put back in Script, and MYORGA-681 (the Producer's script review) was set to
  `in_progress`. Every agent except the Producer and the Editor was paused, and every routine was turned off.
- The agent API accepts a write only from a running run. So a `running` run row was added for the Producer on
  MYORGA-681, and later one for the Editor on MYORGA-989. Each agent got a test key on the copy.

### Result

| Step | Result |
| --- | --- |
| The Producer calls `create_task` with stageKey `build` and the text of its comment of 20:00:42 UTC | MYORGA-989: `backlog`, marked, for the Editor, no parent, no wake |
| The same call again | 409 "The task of Build is written: MYORGA-989. Change it with update_task." |
| The Producer marks MYORGA-681 done | Short 5 moves to Build. No second Build task. MYORGA-989 is `todo`, the mark is clear, and the Editor's `assigned` wake is admitted and its run starts |
| The Editor writes the Upload task | MYORGA-991: `backlog`, marked |
| The Editor moves Short 5 back to Script with a note | MYORGA-991 is cancelled: "The work went to Script. This task is no longer needed." Script opens MYORGA-992 |

- The Build stage has no skill in this pipeline, so MYORGA-989 has no skill, the same as MYORGA-685.
- MYORGA-989 got the approval sentence as a comment, because the card of Script was accepted in the copy.
- MYORGA-989 stays open after the move back. That is the rule of today: an agent that moves the work keeps its own task
  and marks it done after the move. A person's change request would cancel it.
