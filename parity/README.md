# Parity with the live media network

The plan `docs/superpowers/plans/2026-11-12-media-parity.md` uses this directory.

## The snapshot

`pnpm parity:snapshot` copies the live setup into `docs/superpowers/parity/snapshot/`.

- The snapshot is local. It holds the private instructions of the live agents. It never goes into git.
  `docs/superpowers/` is in `.gitignore`.
- The script only reads. It sends GET requests to the live API and runs read commands over SSH.
- `redact()` runs on every file. A secret value reads `<secret>`. The name of the secret stays.
- The script never copies `.credentials.json`, `auth.json`, `stack.env` or a browser profile.
- The script exits 1 when the server has an organization that the previous `manifest.json` does not list. Read that
  organization, then run `node scripts/parity/snapshot.mjs --accept-new-organizations`.

Open the API tunnel first:

```sh
ssh -i ~/.ssh/id_ed25519_hostinger -o BatchMode=yes -f -N -L 3100:127.0.0.1:3100 paperclip@2.24.213.198
```

The layout:

| Path | What it holds |
|---|---|
| `text/agents/<agentId>.md` | The `AGENTS.md` of each agent, for every organization. Other bundle files go in `text/agents/<agentId>/`. |
| `text/skills/<slug>/` | The skills of the media network. Other organizations go in `text/skills/orgs/<id>/`. |
| `text/tools/agent-business-tools/` | All of `~/agent-business/tools`, with symlinks followed. |
| `text/tools/business-tools/` | The text files of `~/business-tools`. No `.git`, `node_modules`, venvs or media. |
| `text/host/` | Browser, review-wake, Claude, Codex and systemd files, and the output of read commands. |
| `text/host/packages.txt` | The Python packages of `~/qc-venv` and `~/venv-video`, and the video engine `package.json`. |
| `text/host/assets.txt` | The size and path of each file in `~/sfx-library`, `~/qc-models` and each font. |
| `text/host/env.txt` | The env of the newest run of each media network agent. Per-run values read `<per-run>`. |
| `text/starter/` | The `deploy/` and `plugins/` files of the starter repo, for services the live host does not run. |
| `api/<name>.<prefix>.json` | The GET answer for each organization, with one key per line. |
| `manifest.json` | The path, sha256 and words of each file, the organizations, the date and the skipped routes. |

The script sets its paths from `PARITY_SSH_HOST`, `PARITY_SSH_KEY`, `PARITY_API`, `PARITY_STARTER` and `PARITY_OUT`.

## The ledger

`ledger.yaml` has one row for each rule, method, routine, tool and harness setting of the live setup. A row names its
source text, its home in the product and its check. `uncited.yaml` lists the source ranges that no row cites.

A row:

```yaml
- id: craft.script-turn
  area: craft            # craft | youtube | linkedin | technical | director | harness | tools
  kind: method           # method | rule | routine | tool | harness | channel
  source: text/skills/script-craft/SKILL.md
  heading: "The turn"    # the source section, found by heading
  hash: 3f9a…            # sha256 of the cited text, whitespace normalized
  lines: 100-108         # a hint only; the hash finds the text
  numbers: []            # each threshold, as it appears in the source
  target: packages/skills-catalog/trades/video/writing-a-video-script/SKILL.md
  targetHeading: "The turn"
  check: scripts/parity/checks/craft.test.mjs
  status: open           # open | shipped | onboarding | dropped
  reason: ""
  wholeFile: false       # true covers each line of a .json data file; hash and lines still cite 12 lines or fewer
```

`pnpm parity:test` fails on each of these:

- An id repeats, or `area`, `kind` or `status` is not in its list.
- The `source` is not in `manifest.json`.
- The cited range is longer than 12 lines. A whole heading section with 12 lines of text or fewer can be cited.
- No text in the source has the row's `hash`.
- A `shipped` row has no `target`, or its `targetHeading` is not a heading in the file.
- A number of a `shipped` row is not in the target section, matched on word boundaries.
- A `shipped` row's check does not exist, holds no test whose name contains the row id, or fails when run.
- A `channel` row has status `shipped`.
- A `dropped` or `onboarding` row has no `reason`, or a `dropped` row has no `approvedBy`.

The validator runs a `.mjs` check with `node --test --test-name-pattern=<id>`. It runs a `.ts` check with vitest or
jest, from the package of the file. At least one test must run, and none can fail.

In CI the snapshot is absent. Then `parity:test` skips the source and hash checks and prints a note.

To get the hash of a range, run `node scripts/parity/ledger.mjs hash <source> <a-b>`.

## Coverage

`pnpm parity:coverage` reads the snapshot of the media network only. That is the organization with the prefix `MEDA`.
The scope is the instructions of its agents, `text/skills/` without `orgs/`, `text/tools/`, `text/host/`,
`text/starter/` and `api/*.MEDA.json`. The script applies three rules.

1. **Text files.** A row or an `uncited.yaml` entry covers each line that holds text. A row covers the lines that its
   hash finds. The hash also covers the same lines in every other file of the scope, so one row covers each copy.
   A line of only brackets, braces, commas and colons is not counted, the same as a blank line. The text files are
   `.md`, `.txt`, `.yml`, `.yaml`, `.json`, `.toml`, `.service`, `.lock`, `.sql` and `.conf`. A file whose name ends
   in `.example`, a `Dockerfile`, a `Dockerfile.<name>`, a file with no extension and a `.cjs` file in `text/host/`
   are also text files. The script does not count `.css`, `.svg` or other types. It prints them as "not counted".
   A row with `wholeFile: true` covers each line of its `source`. The source must be a `.json` data file. Its path
   holds `/fixtures/`, or it is named `index.json`, or it has more than 500 lines. On any other file the row is an
   error.
2. **Code files.** Each entry point needs a row of kind `tool` whose `source` is the file. An entry point is an
   argparse subcommand, a `__main__` block, a `.command()` call, a file in `bin/`, a `#!` file, or a `package.json`
   `bin` or `scripts` entry. When a file has more than one, the row's `id`, `heading` or `note` names it. A
   module-level constant that a README of the tool names is a threshold. It needs a row with its value in `numbers`.
   Two code files with the same sha256 in `manifest.json` are byte copies. A row on one copy counts for each copy.
   The script counts no other code lines.
3. **API files.** The unit is a key path, with array indexes removed. A row or an `uncited.yaml` entry covers it when
   its range holds a line with that key. In `api/documents.MEDA.json` the unit is the document key without its topic
   or revision suffix. A row of that file names the unit in its `id` or `note`.

An `uncited.yaml` entry:

```yaml
- source: text/skills/script-craft/SKILL.md
  lines: 1-3
  reason: front-matter   # heading | blank | front-matter | issue-number | secret-name | identity
```

An entry spans 5 lines or fewer. The script checks that its reason fits each line. A `heading` line starts with `#`,
or its letters are all capitals and it has 3 letters or more, such as `PREAMBLE`. A `blank` line is empty or holds
only brackets, braces, commas and colons. A `front-matter` line is in the leading `---` block. A `secret-name` line
holds `<secret>`. An `issue-number` line holds an identifier such as `MEDA-123`. The reason `identity` is valid only
in `api/` files, `text/host/` files and `.lock` files, for the hash pins.

The script prints the gaps of each file, up to 20, and the count of the rest. It exits 1 on any gap or bad entry.
`--ledger` and `--uncited` can each be given more than once. `--snapshot` sets the snapshot folder. `--json` prints
the result as JSON. Without the snapshot, the script prints a note and exits 0.

## The commands

| Command | What it does |
|---|---|
| `pnpm parity:snapshot` | Pulls the live setup into the local snapshot. |
| `pnpm parity:test` | Validates the ledger and runs the check of each `shipped` row. |
| `pnpm parity:coverage` | Fails on a line, key path, entry point or threshold of the media network that no row and no `uncited.yaml` entry covers. |
| `pnpm parity:drift` | Takes a new snapshot and fails on a live change that no row cites. Task A4 builds it. |

## Before you report a part of the plan done

Run `pnpm parity:drift`, `pnpm parity:test` and `pnpm parity:coverage`. Report the exit code of each one.
