# Install, release and upgrade: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Chris installs Hindsight OS on a GCE VM with one command, runs real agents on it, and upgrades it from new
releases. This covers phases 0, 1 and 2 of `docs/superpowers/specs/2026-11-05-deploy-install-and-cloud.md`. The cloud
plan comes after the sandbox test on 2026-11-09.

**Architecture:** The VM runs the open-source install unchanged. GCP firewall rules and Caddy sit in front of it. The
CLI gains a public address, a harness step, a browser container and a safe `update`. A tag publishes a private package.

**Tech stack:** Commander, Clack and `node:test` (`packages/cli`), Hono and Vitest (`apps/server`), GitHub Actions,
GitHub Packages, GHCR, GCE, Caddy.

## Rules for every task

- Follow `CLAUDE.md`: Simplified Technical English, no em dashes, no banned words in new work.
- Commit as `git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit`. No AI trailer.
- Commit each task when its tests pass. Never push without a yes from Chris.
- Run `pnpm typecheck` and read the exit code. Never pipe it into `head`.
- The dev server runs from this checkout. Build with `HOS_NEXT_DIST_DIR=.next-verify` so `.next` stays intact. Do not
  start a second dev server.
- Never enter a password, token or API key. Chris adds them himself.

---

## Phase 0: the code is on GitHub and CI runs

### Task 0.1: Push the branch

**Needs a yes from Chris.** `origin/develop` holds the first 1,444 commits. The newest 69 exist only on this laptop.

- [ ] **Step 1:** Run `git push -u origin work-products`.
- [ ] **Step 2:** Run `git ls-remote --heads origin work-products`. Expected: the same hash as `git rev-parse work-products`.

### Task 0.2: Join the histories

`origin/main` is one commit holding `LICENSE`. It shares no ancestor with `work-products`, and the working tree has no
`LICENSE`.

- [ ] **Step 1:** Run `git merge origin/main --allow-unrelated-histories -m "chore: join the LICENSE commit from origin/main"`.
- [ ] **Step 2:** Run `git show --stat HEAD` and read it. Expected: only `LICENSE` is added.
- [ ] **Step 3:** With a yes from Chris, push and open a pull request to `main`. CI's `check` job then runs. The `install`
  and `e2e` jobs run only on a push to `main`.
- [ ] **Step 4:** Fix what `check` finds. Commit each fix on its own.

### Task 0.3: Run the install test, and test the managed copy

**Files:**
- Modify: `scripts/verify-install.mjs`
- Modify: `scripts/verify-install.test.mjs`
- Possibly modify: `packages/cli/src/managed-install.ts`, `packages/cli/src/managed-install.test.ts`

The test passes `--no-service --no-start`, then runs `start` from the npm install. It never runs from `<home>/lib/<version>`,
which is what a service runs. `installManagedCli` copies no `next`, `react` or `react-dom`.

- [ ] **Step 1:** Run the test as it stands:

```bash
HOS_NEXT_DIST_DIR=.next-verify pnpm build && HOS_NEXT_DIST_DIR=.next-verify node scripts/verify-install.mjs
```

Expected: `ok: an agent hired, a task assigned, one run completed`. Fix any failure. Remove the words "Chief of Staff"
from the comment at the top of the script.

- [ ] **Step 2:** Add a flag `--managed` to `parseArgs`. With it, the script calls `installManagedCli` through a new hidden
  command `hindsight-os install-managed`, and starts the instance through `<home>/bin/hindsight-os start --foreground`.
  Add the case to `verify-install.test.mjs`.
- [ ] **Step 3:** Run `node scripts/verify-install.mjs --managed`. Expected if the spec's concern is right: the web child
  fails on `Cannot find module 'next'`.
- [ ] **Step 4:** If it fails, copy the runtime dependencies in `installManagedCli`. Replace the embedded-Postgres loop
  with a copy of every package the managed copy needs. Add a test to `managed-install.test.ts` that asserts
  `lib/<version>/node_modules/next/package.json` exists. Resolve each package's real directory, including transitive
  ones. The simple form runs `npm install --omit=dev` in the staging directory and keeps its `node_modules`.
  `packages/cli/package.json:25` holds `workspace:*` dev dependencies, and npm refuses them with `EUNSUPPORTEDPROTOCOL`. So
  remove `devDependencies` from the staged `package.json` first. `update.ts:63` has the same fault, so fix it there too.
  Build the published package without them if that is simpler.
- [ ] **Step 5:** Add `--managed` to the `install` job in `.github/workflows/ci.yml`. Commit.

### Task 0.4: Merge to main

- [ ] **Step 1:** With a yes from Chris, merge the pull request.
- [ ] **Step 2:** Read the `install` and `e2e` job results on `main`. Fix what fails.

**Phase 0 is done when:** CI passes on `main`, including `install --managed`.

---

## Phase 1: install on a GCE VM

### Task 1.1: The task link uses the web address

**Files:**
- Modify: `apps/server/src/runtime/executor.ts:54`, `:426`
- Modify: `apps/server/src/runtime/index.ts:29`
- Test: the executor or prompt test that covers `Task page:`

- [ ] **Step 1:** Write a failing test. With `publicUrl: "https://api.test"` and `webUrl: "https://web.test"`, the prompt
  holds `Task page: https://web.test/c/<slug>/tasks/<identifier>`.
- [ ] **Step 2:** Add `"webUrl"` to the two `Pick<Config, ...>` types. Change line 426:

```ts
publicUrl: task ? `${deps.config.webUrl}/c/${company.slug}/tasks/${task.identifier}` : null,
```

- [ ] **Step 3:** Run `pnpm --filter @hindsight-os/server exec vitest run src/runtime`. Commit:
  `fix(server): the task link in a prompt goes to the web app`.

### Task 1.2: Agents reach the API at their own address

**Files:**
- Modify: `apps/server/src/config.ts`
- Modify: `apps/server/src/runtime/executor.ts:54`, `:177`
- Modify: `apps/server/src/runtime/index.ts:29`
- Modify: `packages/cli/src/config.ts` (`childEnv`)
- Test: `apps/server/src/config` test, `packages/cli/src/config.test.ts`

The firewall blocks the VM's own external IP. A remote environment still needs the public address, so the default stays
`publicUrl`.

- [ ] **Step 1:** Write failing tests:
  - `loadConfig` with no `HOS_AGENT_API_URL` gives `agentApiUrl === publicUrl`.
  - `loadConfig` with `HOS_AGENT_API_URL=http://127.0.0.1:4800` gives that value.
  - `childEnv` sets `HOS_AGENT_API_URL` to `http://127.0.0.1:<server port>`.
- [ ] **Step 2:** In `config.ts`, add to the schema:

```ts
/** Where an agent's own process reaches this API. A firewall can refuse a VM's call to its own public address. */
HOS_AGENT_API_URL: z.url().optional(),
```

Add `agentApiUrl: string` to `Config`, and in the loader:

```ts
agentApiUrl: (e.HOS_AGENT_API_URL ?? e.HOS_PUBLIC_URL ?? `http://localhost:${e.HOS_SERVER_PORT}`).replace(/\/+$/, ""),
```

- [ ] **Step 3:** In `executor.ts:177`, write `HOS_API_URL: deps.config.agentApiUrl`. Add `"agentApiUrl"` to both `Pick`s.
- [ ] **Step 4:** In `childEnv`, add `HOS_AGENT_API_URL: \`http://127.0.0.1:${config.server.port}\`` to `fromConfig`.
- [ ] **Step 5:** `ssh.ts:171` and `sandbox.ts:38` pass `HOS_API_URL` to the remote run, so the loopback value reaches it.
  `executor.ts:177` builds `env` before `resolveEnvironment` at about `:192`. Set `HOS_API_URL` after that line: `publicUrl`
  for an `ssh` or sandbox environment, `agentApiUrl` for a local one. Add a test for each.
- [ ] **Step 6:** Run the server and CLI tests. Commit: `feat: an agent reaches the API at its own address`.

### Task 1.3: `onboard --public-url`

**Files:**
- Modify: `packages/cli/src/config.ts`, `packages/cli/src/config.test.ts`
- Modify: `packages/cli/src/commands/onboard.ts`, `packages/cli/src/commands/onboard.test.ts`
- Modify: `packages/cli/src/commands/start.ts`

- [ ] **Step 1:** Write failing tests:
  - `InstanceConfig` accepts an optional `publicUrl`.
  - With `publicUrl` set, `childEnv` sets `HOS_PUBLIC_URL` and `HOS_WEB_URL` to it, with no trailing slash.
  - With it unset, `HOS_WEB_URL` is `webUrl(port)` and `HOS_PUBLIC_URL` is absent, as today.
  - The instance `.env` still wins.
  - `planOnboard` refuses a `publicUrl` that is not `https://`, unless the host is loopback.
- [ ] **Step 2:** Implement. Add `.option("--public-url <url>", "the address people use to reach this instance")` to
  `onboard`. Probes keep `webUrl(port)`. The address `start` and `onboard` print is `config.publicUrl ?? webUrl(port)`.
- [ ] **Step 3:** Change "name your company" in the two `onboard` messages, and the program description in `index.ts`, to
  name an organization. The word is banned in new work and these lines change now.
- [ ] **Step 4:** Run `pnpm test:cli`. Commit: `feat(cli): onboard records a public address`.

### Task 1.4: The harness step in `onboard`

**Files:**
- Create: `packages/cli/src/harness-setup.ts`, `packages/cli/src/harness-setup.test.ts`
- Modify: `packages/cli/src/commands/onboard.ts`

- [ ] **Step 1:** Write failing tests with `fakeExec` from `test/helpers`:
  - Choosing Claude with `claude` missing, and answering yes, runs `npm install -g @anthropic-ai/claude-code`.
  - A choice that is already signed in runs no sign-in command.
  - A choice that is not signed in runs the sign-in with `stdio: "inherit"`, then checks again.
  - A failed sign-in says so and continues. The web wizard can still do it.
  - An API key choice writes `<KEY>=<value>` to the instance `.env`. The file has mode 0600 and earlier lines stay.
  - A key is never printed.
  - `--yes`, or no terminal, skips the whole step.
- [ ] **Step 2:** Implement:

```ts
export interface HarnessChoice {
  kind: string;
  label: string;
  /** How this harness signs in. A subscription runs the vendor's own command. A key is asked for and kept in .env. */
  auth: { type: "subscription"; signIn: readonly string[]; check: (exec: Exec) => Promise<boolean> } | { type: "api_key"; env: string };
  binary: string;
  install: string;
}
```

Build the list from what the adapters declare: `claude_local` (`claude auth login`), `codex_local`
(`codex login --device-auth`), and any adapter with an `apiKeyEnv` and no subscription. Confirm both sign-in commands
against the installed CLIs' `--help` before you write them.

Use `p.multiselect` and `p.password`. `Exec` captures output, so add an `execInherit` to `exec.ts` for the sign-in commands.

- [ ] **Step 3:** Call it from `runOnboard` after the secrets key, when `interactive` is true. On a server with no browser,
  `options.browser` is false and the device flow prints a URL. `planOnboard` detects the sign-in at `onboard.ts:110`, before
  this step, so `openai` stays configured for memory. Run `detectHarnessLogin` again after this step, and write
  `config.hindsight.llmProvider`. Add a test: without this, memory writes fail while health stays green.
- [ ] **Step 4:** Run `pnpm test:cli`. Commit: `feat(cli): onboard asks which harnesses to set up`.

### Task 1.5: The browser container

**Files:**
- Create: `packages/cli/src/browser-relay.ts`, `packages/cli/src/browser-relay.test.ts`
- Create: `packages/cli/src/checks/browser.ts`
- Modify: `packages/cli/src/config.ts`, `packages/cli/src/commands/start.ts`, `packages/cli/src/checks/index.ts`

Decision 6, as the spec's section 6 reads it. Follow the Docker path in `packages/cli/src/hindsight.ts:175-197`.

- [ ] **Step 1:** Write failing tests:
  - With Docker available, the child spec runs `docker run --rm --name hos-browser-<instance>` with
    `-p 127.0.0.1:<port>:9222`, a named volume on `/data`, `HOS_BROWSER_MODE=full`, and the seccomp file from the bundle.
  - `HOS_RELAY_TOKEN` passes by environment and never appears on the command line.
  - `childEnv` sets `HOS_BROWSER_RELAY_URL` and `HOS_BROWSER_RELAY_TOKEN`.
  - The token comes from `<instance>/browser-relay-token`, with mode 0600, created once.
  - With no Docker, no child starts, no variable is set, and `doctor` warns with the fix.
  - `start` runs `docker pull` first, outside the supervisor's 60 second ready limit (`supervisor.ts:129`).
  - A failed pull or a relay that never answers logs the failure, and `start` continues. Today a missed ready limit throws
    through `start.ts:163`, so the relay child must not join that path.
  - `HOS_BROWSER_RELAY=off` starts no relay. The install test sets it.
- [ ] **Step 2:** Implement. Add to `InstanceConfig`:

```ts
browser: z.object({ port: Port, image: z.string().min(1) }).optional(),
```

An existing config with no `browser` field gets the default on read. The default image is
`ghcr.io/vectorize-io/hindsight-browser:<VERSION>-full`.

- [ ] **Step 3:** Copy `docker/browser/seccomp.json` into `dist` in `esbuild.config.mjs`. Add the child to `start.ts`.
- [ ] **Step 4:** Run `pnpm test:cli`. Build the image with `scripts/build-browser-image.sh full`, start an instance, and
  open a browser session from a task. Read the result. Commit: `feat(cli): the browser runs in the same image everywhere`.

### Task 1.6: The VM scripts

**Files:**
- Create: `deploy/gce/create-vm.sh`, `deploy/gce/allow-my-ip.sh`, `deploy/gce/Caddyfile`, `deploy/gce/README.md`
- Test: `shellcheck` on both scripts

- [ ] **Step 1:** Write `create-vm.sh`. It takes `PROJECT`, `ZONE`, `NAME` and `MY_IP` from the environment, and stops if one
  is missing. It creates, in order: a static IP, a firewall rule, and the VM.

```bash
gcloud compute addresses create "$NAME-ip" --project "$PROJECT" --region "${ZONE%-*}"
gcloud compute firewall-rules create "$NAME-allow-me" --project "$PROJECT" \
  --allow tcp:22,tcp:443 --source-ranges "$MY_IP/32" --target-tags "$NAME"
gcloud compute instances create "$NAME" --project "$PROJECT" --zone "$ZONE" \
  --machine-type e2-standard-8 --boot-disk-size 200GB --boot-disk-type pd-balanced \
  --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
  --address "$NAME-ip" --tags "$NAME"
```

Check the `default` network's existing rules first, and print any that allow `0.0.0.0/0` on port 22. They would make the
IP limit meaningless. Do not change them. Ask Chris.

The script prints the IP and the DNS record to add. Set a daily snapshot schedule on the disk.

- [ ] **Step 2:** Write `allow-my-ip.sh`. It runs `gcloud compute firewall-rules update "$NAME-allow-me" --source-ranges`
  with the IP from `curl -4 -fsS https://ifconfig.me`. The rule is a `/32`, so an IPv6 answer would break it.
- [ ] **Step 3:** Write the `Caddyfile`. The API takes sockets, and the web app's proxy cannot carry one, so API paths go
  straight to the API:

```caddyfile
{$HOS_HOST} {
	tls {
		dns {$HOS_DNS_PROVIDER} {$HOS_DNS_TOKEN}
	}
	@api path /api/* /.well-known/* /setup /setup.md /mcp*
	reverse_proxy @api 127.0.0.1:4800
	reverse_proxy 127.0.0.1:3200
}
```

Confirm the socket and MCP paths from `apps/server/src/app.ts` before you keep this list. Caddy's DNS validation needs a
build with the provider's module: `xcaddy build --with github.com/caddy-dns/<provider>`.

- [ ] **Step 4:** Write `README.md` in this order:
  1. Create the VM and add the DNS record.
  2. Install Node 22.19 or later in the user's home, with `nvm` or a tarball. Install Docker, and add the user to the `docker` group.
  3. Run `sudo loginctl enable-linger "$USER"`. `onboard` does not do it, so the service would stop at ssh logout.
  4. Build Caddy and install it with a systemd unit, so it returns after a reboot.
  5. Add to `~/.npmrc`: `@vectorize-io:registry=https://npm.pkg.github.com` and the read token. Run `docker login ghcr.io`.
  6. Run `npx @vectorize-io/hindsight-os onboard --public-url https://<host> --no-browser`.
  7. Add `~/.hindsight-os/bin` to `PATH`, because `npx` leaves no command there.

  Say what the firewall blocks, from the spec's section 4.3.
- [ ] **Step 5:** Run `shellcheck deploy/gce/*.sh`. Commit: `feat(deploy): scripts for one VM behind a firewall`.

### Task 1.7: The walk

**Needs from Chris:** the GCP project, domain, DNS provider and token, and his IP. Creating a VM costs money, so confirm
the machine type with him first.

Until Phase 2 publishes a package, install from a tarball: `npm pack` on the laptop, `gcloud compute scp`, then
`npm install -g ./<file>.tgz`. The browser image is not published yet either. Copy `docker/browser` to the VM, and build
it there with `HOS_BROWSER_IMAGE_FULL=ghcr.io/vectorize-io/hindsight-browser:<version>-full scripts/build-browser-image.sh full`.

- [ ] **Step 1:** Run `create-vm.sh`. Add the DNS record. Start Caddy.
- [ ] **Step 2:** From another IP, such as a phone off Wi-Fi, confirm that port 443 does not answer.
- [ ] **Step 3:** Run `onboard`. Chris signs in to Claude himself in the VM's terminal.
- [ ] **Step 4:** Open the web app. Choose the SEO catalog entry. Act as the Boss until nothing waits on him.
- [ ] **Step 5:** Connect one tool through OAuth, to prove the callback. Open one browser session and take it over.
- [ ] **Step 6:** Reboot the VM. Confirm the service returns and the agents continue.
- [ ] **Step 7:** Write each fault in a new file, `docs/superpowers/specs/2026-11-08-vm-walk.md`. Fix or report each one.

**Phase 1 is done when:** a clean VM reaches a finished agent run from one command, and it survives a reboot.

---

## Phase 2: releases and upgrades

### Task 2.1: The package name

**Files:**
- Modify: `packages/cli/package.json`, `packages/cli/src/commands/update.ts`, `packages/cli/src/commands/start.ts`
- Modify: root `package.json` (the `pnpm --filter hindsight-os` scripts), `scripts/verify-install.mjs`, `README.md`
- Test: `packages/cli/src/commands/lifecycle.test.ts`

- [ ] **Step 1:** Write a failing test: `latestVersion` calls `npm view @vectorize-io/hindsight-os dist-tags.latest`.
- [ ] **Step 2:** Set `"name": "@vectorize-io/hindsight-os"`. Keep `"bin": { "hindsight-os": ... }`. Set:

```json
"publishConfig": { "registry": "https://npm.pkg.github.com" },
"repository": { "type": "git", "url": "https://github.com/vectorize-io/hotsauce.git", "directory": "packages/cli" }
```

The `repository` field links the package to the repository, so the workflow's token can publish it.

Read the name from `package.json` in `version.ts`, as `VERSION` already does, and export `PACKAGE_NAME`. Use it in every
`npm` call in `update.ts` and in the message at `start.ts`.

- [ ] **Step 3:** Update the root scripts and `verify-install.mjs`. `npm pack` names the tarball differently under a scope.
- [ ] **Step 4:** Run `pnpm test:cli` and `pnpm test:scripts`. Commit: `chore(cli): the package has a scope for GitHub Packages`.

### Task 2.2: The release workflow

**Files:**
- Create: `.github/workflows/release.yml`, `scripts/release.mjs`, `scripts/release.test.mjs`

- [ ] **Step 1:** Write `scripts/release.mjs <major|minor|patch|next>`, with a failing test first for the version logic:
  - `0.1.0` with `next` gives `0.2.0-next.0`.
  - `0.2.0-next.0` with `next` gives `0.2.0-next.1`.
  - `0.2.0-next.1` with `minor` gives `0.2.0`.

  It refuses a dirty tree, sets the version in `packages/cli/package.json`, commits, and tags `v<version>`. It does not push.
  It prints the push command for Chris to approve.

- [ ] **Step 2:** Write `release.yml`, on `push: tags: ['v*']`, with `permissions: { contents: read, packages: write }`:
  1. Check out, install, and run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`. `pnpm test` needs the Postgres
     service and `HOS_DATABASE_URL` from `ci.yml:19-31`, so copy both.
  2. Run `node scripts/verify-install.mjs --managed` with `HOS_BROWSER_RELAY=off`. The image does not exist until step 4.
  3. Run `actions/setup-node` with `registry-url: https://npm.pkg.github.com`, or `NODE_AUTH_TOKEN` is not read. Publish from
     `packages/cli`, with `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`. The tag is `next` if the version holds
     `-next.`, else `latest`. Use `npm publish`. `pnpm publish` also works, but the install test uses `npm pack`, so keep one
     tool.
  4. Build and push `ghcr.io/vectorize-io/hindsight-browser:<version>` and `:<version>-full` for `linux/amd64` and
     `linux/arm64`.

- [ ] **Step 3:** With a yes from Chris, push tag `v0.2.0-next.0`. Read the run. Confirm the package with
  `npm view @vectorize-io/hindsight-os versions`. Record the tarball size in the commit message.
- [ ] **Step 4:** Commit: `feat: a tag publishes the package and the browser image`.

### Task 2.3: Channels and version order

**Files:**
- Modify: `packages/cli/src/config.ts`, `packages/cli/src/commands/update.ts`, `packages/cli/src/commands/lifecycle.test.ts`

- [ ] **Step 1:** Write failing tests:
  - `update --channel next` reads `dist-tags.next`, and records the channel in `config.json`.
  - A later `update` with no flag uses the recorded channel.
  - `update` refuses a version lower than the current one, and names `rollback`.
  - `0.2.0-next.1` is lower than `0.2.0`, and `0.2.0-next.9` is lower than `0.2.0-next.10`.
- [ ] **Step 2:** Implement a small `compareVersions(a, b)` in `packages/cli/src/version.ts`. Add `release: { channel }` as
  an optional field of `InstanceConfig`, with default `latest`.
- [ ] **Step 3:** Run `pnpm test:cli`. Commit: `feat(cli): update follows a channel and never goes backwards`.

### Task 2.4: A safe `update`, and `rollback`

**Files:**
- Create: `packages/cli/src/instance-backup.ts`, `packages/cli/src/instance-backup.test.ts`
- Create: `packages/cli/src/commands/rollback.ts`
- Modify: `packages/cli/src/commands/update.ts`, `packages/cli/src/managed-install.ts`, `packages/cli/src/index.ts`
- Test: `packages/cli/src/commands/lifecycle.test.ts`

`update` now does the steps in the spec's section 4.6.

- [ ] **Step 1:** The memory service keeps its data in `~/.pg0/instances/<config.hindsight.pg0Instance>`. Confirm this on the
  VM. The directory is outside the instance root. In the server's lifecycle route (`services/instance.ts:133`), add
  `queuedRuns`, the count of runs with status `queued`, to `InstanceLifecycle`. Add its test.
- [ ] **Step 2:** Write failing tests for `instance-backup.ts`, with a temporary home:
  - `takeBackup` copies `paths.postgres`, the memory data directory and `config.json` into
    `<root>/backups/<version>-<time>/`, and writes a `manifest.json` with the version.
  - It writes to a `.partial` name and renames at the end, so a crash leaves no backup that looks whole.
  - `restoreBackup` puts each directory back, and a failure partway leaves the current data in place.
  - It keeps the 3 newest backups and deletes older ones.
- [ ] **Step 3:** Write failing tests for `runUpdate`, with `fakeExec` and a fake API. They assert order:
  - A download failure touches nothing: no drain, no stop.
  - The drain starts before the stop. The wait ends when `runningRuns` and `queuedRuns` are both 0.
  - The stop gets a 90 second `timeoutMs`, and reads the exit code. Today `service-manager.ts:207` has the 10 second default
    from `exec.ts:16` and ignores the result. The memory service alone can take 30 seconds.
  - After the stop, the update waits until `postmaster.pid` is gone from both data directories. If the `pg0` cluster still
    runs, the update stops it with its own `pg_ctl`. If either still runs at the limit, the update aborts with no copy.
  - The wait stops at the limit and aborts the update, ends the drain, and names the running count.
  - `--no-wait` skips the wait.
  - The backup comes after the stop and before the shim changes.
  - A failed health check restores the backup, points the shim back, starts the service, ends the drain, and reports failure.
    The restored row holds `drainingSince` (`instance.ts:121`), so a missed call leaves the old version admitting no work.
  - A healthy start ends the drain.
  - A database in `external` mode refuses without `--skip-backup`.
- [ ] **Step 4:** Implement. Split `installManagedCli` so the copy and the shim swap are two functions, because the download
  now comes before the drain and the swap after the backup. Prune to 3 versions after a good start, and never prune the
  current or previous one.

Read the API port from `config.json` and call the loopback address. Drain and lifecycle need no key under the `IDENTITY`
default. If the service is not running, skip the drain and the wait.

The drain row persists in the database. `rollback` must also end it, or the old version starts with no work admitted.

- [ ] **Step 5:** Write `rollback.ts`: the newest backup with a matching version in `lib/`, with a prompt that names the time
  of the backup and says newer data is lost. `--yes` skips the prompt.
- [ ] **Step 6:** Run `pnpm test:cli`. Commit: `feat(cli): update drains, backs up and restores on failure`.

### Task 2.5: Test the upgrade end to end

**Files:**
- Modify: `scripts/verify-install.mjs`, `scripts/verify-install.test.mjs`, `packages/cli/src/commands/update.ts`

- [ ] **Step 1:** Add a hidden option `update --from-tarball <path>`, so the test needs no registry. With no service,
  `update.ts:72` only prints a message and starts nothing, and a CI runner may have no user systemd. Add the same stop, swap,
  start and check path for a foreground instance: `update --restart-command <cmd>`, hidden, run by the test script.
- [ ] **Step 2:** Add `--upgrade` to `verify-install.mjs`. It builds a second tarball with a higher version and one new
  empty migration, installs the first, creates an organization, a task and a run, then:
  - Updates. Asserts the new version runs, the migration applied, and the organization, task and run remain.
  - Updates to a third tarball whose server exits at start. Asserts the rollback: the old version runs and the data remains.
- [ ] **Step 3:** Add `--upgrade` to the `install` job in `ci.yml`. Commit: `test: an upgrade keeps data, and a bad one rolls back`.

### Task 2.6: The walk on the VM

- [ ] **Step 1:** On the VM, replace the tarball install with the package from Task 2.2. Run
  `npx @vectorize-io/hindsight-os@next update --channel next`. Keep the data.
- [ ] **Step 2:** Start real agents on the VM. Confirm a run is active.
- [ ] **Step 3:** From the laptop, make a small visible change, and run `scripts/release.mjs next`. With a yes, push the tag.
- [ ] **Step 4:** On the VM, run `hindsight-os update --channel next`. Confirm it waits for the run, then upgrades. Read the
  task page: the run finished and did not fail as `orphaned`.
- [ ] **Step 5:** Run `hindsight-os rollback`. Confirm the old version and the data. Run `update` again.
- [ ] **Step 6:** Add faults to `2026-11-08-vm-walk.md`. Fix or report each one.

**Phase 2 is done when:** a VM with real agents upgrades from a tag, no run is lost, and rollback works.

---

## What this plan leaves out

- The shared access key. The firewall replaces it on this VM, and the spec says when it returns.
- The OpenCode adapter and DeepSeek. They land with phase 4, and the harness step lists them when they exist.
- Everything cloud. The next plan covers phases 3 to 5.
