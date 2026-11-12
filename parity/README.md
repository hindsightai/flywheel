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
