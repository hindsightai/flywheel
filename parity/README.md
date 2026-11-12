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
| `text/host/env.txt` | The env of the newest run of each adapter type. |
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

## The commands

| Command | What it does |
|---|---|
| `pnpm parity:snapshot` | Pulls the live setup into the local snapshot. |
| `pnpm parity:test` | Validates the ledger and runs the check of each `shipped` row. |
| `pnpm parity:coverage` | Fails on a line of the media network that no row and no `uncited.yaml` entry covers. Task A3 builds it. |
| `pnpm parity:drift` | Takes a new snapshot and fails on a live change that no row cites. Task A4 builds it. |

## Before you report a part of the plan done

Run `pnpm parity:drift`, `pnpm parity:test` and `pnpm parity:coverage`. Report the exit code of each one.
