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
mcp__hindsight_os[,<rule>] --setting-sources project`.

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

- A new database `hos_a7`, made from `hos_replay_live` as a template. Nothing in `hos_replay_live` or on the VM
  changed.
- In `hos_a7`, every active agent except the video Editor was set to `paused`, 12 agents. So the scheduler started no
  other run.
- The server ran with `HOS_HINDSIGHT_MODE=fake`, `HOS_DECIDE_MODE=fake`, its own `HOS_INSTANCE_DIR` and port 4870.
- The person created MYORGA-995 through the API with no assignee. A direct update in `hos_a7` gave it to the video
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

### Not shown

- Amendments. The copy has 51 `skill_amendments` rows with status `active`. All 51 belong to 11 rules whose current
  row is `dropped`. So no amendment reaches any run in this copy, and no file had an amendment note.
- The Read rule of Task A5. The video Editor has code access, so it has Read on every file without the rule.
