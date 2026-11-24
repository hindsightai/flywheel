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
