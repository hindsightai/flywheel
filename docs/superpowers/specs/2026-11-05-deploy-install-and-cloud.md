# From this laptop to a VM, then to the cloud: design

Date: 2026-11-05. Status: for review by Chris Latimer.

## 1. The goal

- **By 2026-11-09:** Hindsight OS runs on a GCE VM. Chris installs it with one command, runs real agents on it, and
  upgrades it from new releases while he keeps building on his laptop. The install is the one an open-source user gets.
- **By 2026-11-15:** Hindsight OS runs on the `hindsight-dev` cloud environment for internal use. It shares sign-in,
  organizations and user IDs with Hindsight Cloud. Teams run SEO, AI recommendations, outreach, content and SRE work.

## 2. Decisions

| # | Question | Decision | Who decided |
| --- | --- | --- | --- |
| 1 | Where do pre-launch releases go? | A private package in GitHub Packages. | Chris, 2026-11-05 |
| 2 | How is the VM protected? | A GCP firewall allows only Chris's IP. A DNS name on a spare domain points at the VM. | Chris, 2026-11-05 |
| 3 | What pays for models? | Claude and Codex use subscriptions. Other harnesses, such as OpenCode and DeepSeek, use API keys. | Chris, 2026-11-05 |
| 4 | What does billing mean on 2026-11-15? | Not decided. See section 8. | Open |
| 5 | Which UI does the cloud use? | This web app, with sign-in federated with Hindsight Cloud. | Chris, 2026-11-05 |
| 6 | Which browser runs where? | Open. Chris wants the cloud to work as local does. Section 6 is a proposal until that talk ends. | Open |
| 7 | How much security on 2026-11-15? | Add more as the work goes on. Section 7.3 names the first three items. | Chris, 2026-11-05 |
| 8 | Where does the work merge? | `develop`. | Chris, 2026-11-05 |

## 3. What the code holds today

Read on 2026-11-05. Three lines correct what I told Chris earlier that day: the address setting, the drain and backup
routes, and the state of `origin/main`.

- **CI does not run on `develop`.** `ci.yml` runs on a push to `main` and on pull requests. `origin/main` is one commit, a
  `LICENSE`, with no common ancestor. So the `install` and `e2e` jobs have not run on this work. The remote
  `vectorize-io/hindsight-os` resolves to `vectorize-io/hotsauce`, with visibility INTERNAL.
- **The address can be set today.** `childEnv` puts the instance `.env` over `config.json`, so `.env` can set
  `HOS_PUBLIC_URL` and `HOS_WEB_URL`. The web app stays bound to `localhost`, which suits a proxy on the same VM.
- **Agents reach the API through the public address.** `executor.ts:177` sets `HOS_API_URL` from `publicUrl`. The
  firewall in decision 2 blocks the VM's own external IP, so agents on the VM would fail.
- **The server already has drain and lifecycle routes.** `/api/v1/instance/task-drain` and `/api/v1/instance/lifecycle`
  exist. `hindsight-os update` calls neither. It restarts the service, and `recovery.ts` then fails each running run as
  `orphaned`.
- **The backup route cannot work on the embedded database.** `/api/v1/instance/database-backups` runs `pg_dump`. The
  `embedded-postgres` package ships only `initdb`, `pg_ctl` and `postgres`.
- **The managed copy may not start the web app.** `installManagedCli` copies `dist`, `package.json` and the
  `embedded-postgres` packages. The web bundle needs `next`, `react` and `react-dom` at run time, and nothing copies
  them. `verify-install.mjs` passes `--no-service`, so no test runs this path. Task 0.3 of the plan tests it.
- **The CLI asks nothing about harnesses.** `onboard` has one prompt, about the background service. The web wizard
  handles sign-in.
- **Claude sign-in is per organization.** `claude-login.ts` stores `CLAUDE_CODE_OAUTH_TOKEN` per organization. Codex
  sign-in is `$CODEX_HOME` on the host, for the whole machine.
- **OpenCode has no adapter.** `harnesses.ts` only detects it. The adapter registry holds `claude_local`, `codex_local`,
  `process`, `http` and `fake`. No code supports DeepSeek as a harness.
- **The browser has four launchers.** They are `local`, `relay`, `ssh` and `sandbox`. Browser Use Cloud is a separate
  provider. The `full` relay image streams the whole display, so a person can watch and take over.
- **Cloud slots are empty.** The five slots and their loader exist. No cloud implementation exists, in this repository
  or in `hindsight-deployment`.
- **No image exists for the server or the web app.** `docker/browser/Dockerfile` is the only Dockerfile.

## 4. The VM (phases 0 to 2)

The implementation plan is `docs/superpowers/plans/2026-11-05-install-release-upgrade.md`.

### 4.1 What runs on the VM

The open-source install, unchanged: the CLI, embedded Postgres, the bundled memory service, and a systemd user service.
Three things are specific to this VM and live in `deploy/gce/`:

- A firewall rule that allows ports 22 and 443 from one IP.
- Caddy on port 443, which proxies to the two loopback ports.
- Scripts that create the VM, the static IP and the firewall rule.

The VM also needs Node 22.19 or later in the user's home, Docker, and `loginctl enable-linger`. Without linger, the
systemd user service stops at ssh logout and does not return after a reboot.

### 4.2 The address

- `onboard --public-url https://<host>` records the public address. `childEnv` then sets `HOS_PUBLIC_URL` and
  `HOS_WEB_URL` from it.
- A new setting, `HOS_AGENT_API_URL`, tells agents where the API is. The CLI sets it to the loopback API address.
  `publicUrl` remains the default, so a remote environment keeps working.
- The `Task page:` line in the prompt uses `webUrl`. Today it uses the API address.

### 4.3 What the firewall costs

- **TLS:** Let's Encrypt cannot reach a VM behind this firewall, so HTTP validation fails. Caddy uses DNS validation.
  That needs an API token for the domain's DNS provider.
- **Inbound calls:** nothing uses them today. On 2026-11-05 the dev database holds 0 chat endpoints, 0 plugins, 0 gateways
  and 7 routine triggers, all `schedule`. A chat channel, a plugin webhook, a routine webhook or the public MCP address
  added later accepts calls only from Chris's IP. OAuth callbacks work, because Chris's own browser makes them.
- **Sign-in check:** the `IDENTITY` default checks nothing. The firewall is the only control on this VM. The firewall
  must never open more widely until the shared access key from the 2026-11-01 spec exists.
- **A changed home IP locks Chris out.** `deploy/gce/allow-my-ip.sh` updates the rule through `gcloud`.

### 4.4 Harness choice in the CLI

`onboard` gets one step. It lists the adapters that exist:

- **Claude or Codex subscription:** install the CLI if it is missing, after a yes. Then run that CLI's own sign-in in
  the terminal, and check it with `detectHarnessLogin`.
- **API key:** ask for the key with a hidden prompt, and write it to the instance `.env` with mode 0600.

`--yes` skips the step. The harness list comes from the adapters, so OpenCode appears when its adapter lands.

### 4.5 Releases

- The package becomes `@vectorize-io/hindsight-os`. The command stays `hindsight-os`. GitHub Packages requires a scope
  that matches the owner.
- A tag `vX.Y.Z` or `vX.Y.Z-next.N` runs `.github/workflows/release.yml`. It runs the checks and the install test,
  publishes the package, and pushes `ghcr.io/vectorize-io/hindsight-browser`.
- Dist-tags: `next` for builds Chris tests on the VM, `latest` for stable ones.
- The install command: `npx @vectorize-io/hindsight-os onboard`. The VM needs a read token and the line
  `@vectorize-io:registry=https://npm.pkg.github.com` in `~/.npmrc`.
- After the install, the command is `~/.hindsight-os/bin/hindsight-os`. `npx` leaves nothing on `PATH`.
- At launch, the same package also publishes as `hindsight-os` on public npm. `hindsight-os` is unclaimed on 2026-11-05.

### 4.6 Upgrades

`hindsight-os update` does these steps in this order:

1. Download and install the new version into a staging directory. A failure here changes nothing.
2. Start the drain, then wait until no run is `running` or `queued`. The default limit is 30 minutes. `--no-wait` skips
   the wait.
3. Stop the service, then wait until `postmaster.pid` is gone from both data directories.
4. Copy the control plane's data directory and the memory service's data directory to
   `<instance>/backups/<old version>-<time>/`.
5. Point the shim at the new version and start the service. The server runs its migrations on start.
6. Check `/api/v1/health` and the web app. On failure, restore the backup, point the shim back, start the old version,
   end the drain and report the failure. The restored data holds the drain, so this step must end it.
7. End the drain.

The wait cannot read `quiet`. `quiet` needs `queuedWakes` to be 0, and a drain keeps wakes waiting. `runningRuns` alone is
also too narrow, because boot recovery fails `queued` runs as well. The lifecycle route gains a count of `queued` runs.

`hindsight-os rollback` runs step 6's restore on request. The CLI keeps the 3 newest versions and the 3 newest backups.
A rollback loses all data written after the backup.

A database in `external` mode has no copy step. `update` refuses it until `--skip-backup` says the operator has a backup.

### 4.7 Memory on a local install

Chris's rule, 2026-11-05: a person on a local install uses embedded Hindsight. They never install a Hindsight deployment.

What holds today: `hindsight-os` already runs memory itself. It downloads `uv` and runs `hindsight-api` through `uvx`, with
an embedded `pg0` database. The person installs nothing else. There are two faults:

- **It is heavy.** Measured on the VM on 2026-11-05: the uv cache is 6.7 GB, because `hindsight-api` pulls `torch`. The first
  start can take many minutes. `hindsight-api-slim[embedded-db,local-onnx]` is 1.3 GB and installed in 38 seconds. That
  figure leaves out the model downloads.
- **A person with no model could not reach the web app.** With no model, memory exits at once. The supervisor waited for it,
  and the first organization needs its bank. Fixed on 2026-11-05: memory runs with `HINDSIGHT_API_LLM_PROVIDER=none` until a
  sign-in arrives, then restarts with the model.

The slim build is the proposal for the default, and three things need an answer first:

- The ONNX embeddings need a model file. The Hindsight docs show a manual export step, so this needs a download with no
  manual step. That may be a change in the Hindsight repository.
- `onnx` is not in the reranker provider list in the docs. `flashrank` is, and I have not tested it.
- Recall quality must be compared with the full build before the default changes. A person who has memories under one
  embedding model cannot simply move to another.

## 5. Sign-in, organizations and IDs (phase 3)

### 5.1 How Inference does it, and what we do

Inference is the same Next.js app as the cloud UI, on a sibling subdomain, with the same `NEXTAUTH_SECRET`. It shares
the session through a cookie scoped to `.dev.hindsight.vectorize.io` (`session-cookie.ts`). An Inference user is a cloud
organization underneath.

Hindsight OS is a separate app, so it uses the cloud's other path. It becomes a first-party client of "Sign in with
Hindsight" (`cloud_mcp_oauth_server.py`, `HINDSIGHT_API_FIRST_PARTY_OAUTH_CLIENTS`). The reasons:

- A person with a cloud session signs in silently, as on Inference.
- This app holds no copy of the cloud's `NEXTAUTH_SECRET`, and does not depend on NextAuth's token format.
- The cloud's sign-up, terms, MFA and SSO apply with no work here.

The host is `os.dev.hindsight.vectorize.io`. This host name is a proposal.

### 5.2 Shared IDs

| Hindsight OS | Hindsight Cloud |
| --- | --- |
| `users.external_id` | `zitadel_user_id`, the OIDC `sub` |
| Organization key | Cloud `org_id` |
| Roles | `organization_members` roles: owner, admin, member |
| Memory | The organization's own cloud key and banks, through the `MEMORY` slot |

A first-party client's token carries identity only, so it has no organization. `TENANCY` must read memberships
separately. The cloud has no public API for this. `/ext` routes need a system key, and Inference reads the control
database directly. The first version reads through `/ext` with a system key. Members and billing screens link to the
cloud UI.

### 5.3 Where the code lives

As Inference does: `hindsight-deployment` adds a TypeScript package with the slot implementations. Its image is built
`FROM` the Hindsight OS image, with `HOS_<SLOT>_EXTENSION` set. A new Helm release deploys it to `hindsight-dev`.

## 6. Browsers (phase 4)

Decision 6 reads: browser support is built into the Hindsight Cloud service, and cloud and local installs use the same
one. **This is my reading of Chris's two answers. He has not confirmed that local installs call the cloud service.**

- **The service:** Hindsight Cloud runs the `hindsight-browser` `full` image in pods, one set per organization, with
  per-organization profile volumes. The existing Kubernetes provider and network policy are the start.
- **Cloud organizations:** the server starts browsers through the service.
- **Local installs and VMs:** the server starts browsers through the same service, over TLS, with the organization's cloud
  key. A local install then needs no Docker for the browser. It needs a cloud account for browser work.
- **The page:** the same watch and take-over view everywhere, because every session answers `mode: "full"`.

New work this needs:

- A public, authenticated address for starting a browser. Today the relay has one bearer token and sits beside the server.
- A way for a local install to get a cloud key. The browser settings page asks for it.
- A session limit per organization, and a meter. The meter feeds section 8.

Until the service exists, the VM runs the same image through the existing compose profile, with `HOS_BROWSER_RELAY_URL`
set by hand. The CLI gets no browser code for this. The `local` launcher and the Browser Use Cloud code stay, and neither is
removed in this work.

## 7. Harnesses in the cloud (phase 4)

### 7.1 The sandbox test, 2026-11-09

The sandbox backend has two limits for real harness runs:

- `sandbox.ts` replays output after a command ends, so live task pages do not stream.
- The Kubernetes provider starts a fresh container for each Job, so `--resume` loses its session files.

The proposed design runs the whole harness in one pod for each run lease, with a per-agent persistent volume for session
files. The server reads output from the pod's log stream. The test is one real Claude run on `hindsight-dev`, with live
output and one resume. The result decides the cloud plan.

### 7.2 Credentials

- **Claude:** the per-organization token already exists. The server image needs the `claude` CLI for `setup-token`.
- **Codex:** this needs new work. Each organization needs its own `$CODEX_HOME/auth.json` in the vault. The file is
  written into the pod, and is saved back after each run if the sign-in rotated it. I have not tested this.
- **Other harnesses:** an API key per organization, as today.
- **OpenCode:** one new adapter. DeepSeek runs as an OpenCode provider with a DeepSeek key, so no second adapter is
  needed. I have not tested this against the OpenCode CLI.

**Open risk:** I have not checked whether the Claude and Codex terms allow subscriptions on shared infrastructure. For
internal use with Vectorize's own accounts this is a small risk. It must be answered before outside customers use the
cloud. Rate limits also apply: many agents on one subscription share one limit.

### 7.3 Security

Chris's rule: add security as the work goes on. These three must hold on 2026-11-15, because this is the first time more
than one organization shares a server:

- The `local` and `ssh` environments cannot be used in the cloud. Every organization gets a `Local` environment today, so
  an agent would otherwise run on the API host with the server's secrets.
- Harness detection does not read sign-ins on the host.
- Every route refuses a person from another organization. A test walks all routes, because the default slot has never
  refused anyone.

These come after 2026-11-15, in this order:

1. Agent pods under gVisor, with no service account token, default-deny ingress and an egress allow list.
2. No agent pod reaches the cloud metadata server, the control database or another organization's pod.
3. A per-organization secrets key. `HOS_SECRETS_KEY` is one key for all of them today.
4. A hostile agent test for each point above.
5. Third-party plugins stay off in the cloud until then.

**The risk until then:** every user is a Vectorize employee, and an agent with a shell in a pod may reach things in the
cluster. Do not give outside users access before items 1 and 2 hold.

## 8. Billing (decision 4 is open)

The `USAGE` slot exists and is called before and after each run. Until Chris decides:

- `cost_events` keep recording cost locally, as today.
- No cloud usage records are written and no credits are debited.

The decision must come by 2026-11-11 to be in the 2026-11-15 build. The options:

- Write usage records with a Hindsight OS `operation_type`, and show them. No charge.
- Also pre-check credits, which needs a price for each kind of run.
- Subscriptions complicate this: a subscription run has no per-token cost. `restate-subscription-spend.mjs` and the "runs
  included in your plan" text show that the code already treats them differently.

## 9. Catalog check (phase 5)

| Work Chris named | Entry |
| --- | --- |
| SEO | `automate-seo-strategy` |
| AI recommendations | `get-recommended-in-ai-tools` |
| Outreach | `book-qualified-meetings` |
| Content | `publish-long-form-content`, `distribute-content-on-social`, `write-and-send-the-newsletter` |
| SRE | None. `start-from-nothing` can start it. A new entry is a proposal for after 2026-11-15. |

## 10. Schedule

Both weekends are working days in this schedule.

| Dates | Phase | Done when |
| --- | --- | --- |
| Nov 5-6 | 0. The code is on GitHub and CI runs | CI passes on `main` |
| Nov 6-8 | 1. Install on a GCE VM | A clean VM reaches a finished agent run from one command |
| Nov 8-9 | 2. Releases and upgrades | A VM with real agents upgrades and keeps its data and runs |
| Nov 9 | Sandbox test | Output streams live and a session resumes |
| Nov 9-12 | 3. Cloud identity | Two users in two organizations cannot see each other's data |
| Nov 10-14 | 4. Harness, browser, first security items | A cloud agent runs in a pod and takes over a browser, and section 7.3's three items hold |
| Nov 13-15 | 5. Real teams | Each team finishes setup and its first work product |

If time runs short, cut in this order: teams beyond SEO and content, Codex in the cloud, OpenCode. Do not cut section
7.3's three items.

## 11. What I need from Chris

- Confirmation that local installs call the cloud browser service. See section 6.
- The GCP project for the VM.
- The domain, its DNS provider, and an API token for that provider that he adds to the VM himself.
- His IP address, or a yes for the script to look it up.
- A GitHub token with `write:packages`, if the release workflow's own token cannot publish. I will not enter tokens.
- Billing by 2026-11-11.

## 12. What I did not check

- I did not run the install test or the Kubernetes live test.
- I read the federated login design and `session-cookie.ts`. I did not read the OIDC server code in full.
- I did not check that `hindsight-dev` has room for agent pods, or gVisor node pools.
- I did not measure the package size against GitHub Packages limits.
- I did not read the Codex token rotation behaviour.
