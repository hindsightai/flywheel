# P4b, browser slice: the browser in production — a dedicated VM, Docker, and Kubernetes sandboxes

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status: built 2026-10-23 on `p4b/browsers`, merged to `develop`.** Seven tasks, each a commit, each reviewed before the next started and the review's must-fix findings folded into the following commit (the sweep's starting grace, attached handles that detach rather than kill, attach by target id, a reaped lease reaching the session row, attach failures and the pool's names made replica-safe, billing from the running flip, a proxy URL that must parse, the relay's frame backpressure). Verified in Docker: the bare image starts a sandboxed Chromium under the shipped seccomp profile and answers DevTools through the relay; the full image streams frames of a real window and replays input. Not run here: the gated live Kubernetes test (`HOS_LIVE_KUBERNETES=1`), which needs a cluster the API can reach pod IPs in, so Task 5's "traffic leaves only through the gateway" acceptance is a manifest and a test, not an observation. The seven tasks below were planned 2026-10-22 after browsers parts 1 to 3 shipped; the detailed breakdown that follows them was written from the code on 2026-10-23 before the first commit. This is the browser section of P4b; the rest of P4b (the remaining harness adapters, the Docker agent-runtime image family, the other six sandbox providers, workspaces) is in the roadmap row and gets its own plan when it starts.

**Why this is its own slice.** Chris: the browser cannot be limited to running on his laptop. A real production environment will have a dedicated VM for the control plane and sandboxes on Kubernetes, and the cloud will manage a large number of users. The target use cases are people and small businesses managing social media and building a YouTube channel with agents, in the cloud and in a production open-source deployment (today: one VM with every agent on it, as his Paperclip setup is). Everything below must hold in all three shapes.

**What already holds.** The person's path never touches the browser's host: frames come from the API as server-sent events, clicks and keys go back to the API, the API relays over the DevTools protocol. The agent's path is the same: tools execute in the API and reach the browser over that protocol. Saved logins live in the vault and are injected at launch, so they are already independent of where the browser runs. The one piece tied to the machine is the launcher: `services/browser-local.ts` takes a `launch` function that answers a DevTools socket address and a kill handle, and today that function spawns Chromium locally (`services/chromium.ts`).

## Goal

A browser is something an environment provides, like a shell. Where it runs is the environment's business; the control plane needs a DevTools endpoint and nothing else. Browser sessions are leases. Any API replica can serve any browser. A company's browsers egress from the company's own address. Browser minutes are on the ledger.

## Tasks

### Task 1: the launcher per environment kind

- `BrowserLauncher` becomes a capability a provider declares (`browser: true`) in the P4a provider capability model, next to the eight it has. `local` and `ssh` drivers and the `kubernetes` and `docker` sandbox providers declare it; `modal` and the rest declare `false` until verified.
- `local`: what exists.
- `ssh`: Chromium on the remote host, started over the existing SSH execution backend, its ephemeral debugging port forwarded over the same connection. Same host code, the socket address is the tunnel's.
- `docker` and `kubernetes`: a `hindsight-browser` image (Chromium, a tiny relay that exposes the DevTools socket behind a per-session token, no shell) run as a sidecar in the agent's pod or as a pod from a browser pool deployment. The launcher asks the provider for one and gets a cluster-internal `wss://` address plus the token; `kill` deletes the pod or returns it to the pool. Nothing is exposed outside the cluster.
- Acceptance: `routes/browsers-local.test.ts` runs unchanged against a fake Kubernetes launcher; a live test against the kind cluster P4a's provider tests use starts a browser pod, navigates, screencasts and deletes it.

### Task 2: browser sessions are leases

- A browser session takes an environment lease the way a run does (`acquire` at start, `release` in the same `finally` as close). The lease snapshots provider and config so the `environment-lease-reaper` tears down a browser pod whose environment has since been deleted, with the same five-try, then-failed-row behaviour.
- Acceptance: a killed API process leaves a lease the reaper closes; the environment page shows a failed browser lease with the provider's sentence.

### Task 3: endpoint on the row, not in memory

- The session handle (socket address, token, screencast subscribers) lives in the API process today. Store the endpoint and token encrypted in the vault (`BROWSER_SESSION_<ID>_ENDPOINT`) at launch; any replica reconnects on demand to serve a stream, a tool call or an input batch; the in-memory map becomes a cache.
- Acceptance: two app instances over one database; a browser started through one is driven and watched through the other.

### Task 4: the pool and the caps

- Per-company concurrency cap on open browsers (default 2 for the open-source build, a plan setting in the cloud), refused with a sentence naming the cap. In Kubernetes, a browser pool deployment with warm pods so a start takes a second, not twenty.
- Acceptance: the cap is enforced at `browser_start` and at Sign in; the pool size is a provider config field generated from the capability model like every other.

### Task 5: egress per company

- A company-level egress setting (a proxy URL in the vault) applied to every self-hosted browser of that company unless a saved login carries its own. In Kubernetes, a `NetworkPolicy` on browser pods that allows only the egress gateway; the in-process URL guard stays as a second layer.
- Acceptance: a browser's traffic in the kind cluster leaves only through the gateway; a saved login with its own proxy overrides the company's.

### Task 6: money and the clock

- Self-hosted browser minutes are booked to the cost ledger (`provider: self_hosted_browser`, a per-minute price the operator sets; zero by default in the open-source build) so the cloud can bill and the operator can see. The idle close, presence and Keep open behave exactly as now.
- The scheduled saved-login check (part 3 left it manual): a daily job on a pool browser per login the company has allowed, writing `needs_sign_in` into the attention feed before a task fails on it.

### Task 7: the full-Chrome-UI image (cloud only)

- An image variant with a virtual display, relayed through the API the way the stream is. A per-connection setting chooses "page view" (default) or "full browser". Not for the bare install. (Planned as a web VNC; shipped as frames and input over the relay's own HTTP, see D8.)

## Not in this slice

Importing a saved login into a hosted (Browser Use) browser; reading cookies out of a person's own desktop browser (never); a separate stdio MCP server for the self-hosted browser.

---

## The detailed breakdown (2026-10-23)

Read from the code before the first commit. Everything a task names exists or is created by that task; nothing is
left to be discovered mid-task.

### What the code is today

- `services/chromium.ts`: `findChromium` and `createChromiumLauncher(binary): ChromiumLauncher`, where a launcher is `(options: { userDataDir, width, height, proxyServer? }) => Promise<{ wsUrl, pid, kill() }>`.
- `services/browser-local.ts`: `createLocalBrowserHost({ log, launch, connect, dataDir })` keeps sessions in a `Map`; `open(id, { profileId?, width, height, identity? })` launches, attaches over CDP (`Target.createTarget`, enables, emulation, identity import), and returns the `LocalBrowserSession`; `get(id)` answers only this process's map.
- `services/browsers.ts`: `provider: "self_hosted"` rows in `browser_sessions`; `startLocal` opens through `deps.local`; `sweep` closes rows whose handle is gone; identity check and sign-in open throwaway sessions (`check-<id>`, `device-<id>`); saved logins live in the vault under `BROWSER_IDENTITY_<hex>_STATE|PROXY`.
- `environments/contract.ts`: `SandboxProviderModule` with eight capabilities (`savedProbe`, `unsavedProbe`, `runExecution`, `reusableLeases`, `interactiveSetup`, `templateCapture`, `templateDelete`, `loginTerminal`); `acquire`/`release`/`destroy`/`exec`/`probe`; `ProviderContext` built from a lease row alone.
- `services/environments.ts`: `acquireForRun` writes the lease row first then calls the provider; `releaseForRun`; `reapLeases` (expired, orphaned by a finished run, `pending_cleanup` up to `MAX_CLEANUP_ATTEMPTS = 5`); `resolveEnvironment(companyId, agentId)`; `backendFor(environment)`.
- `environments/providers/kubernetes.ts`: REST over `KubeFetch`, one `batch/v1` Job per command; `destroy` deletes the Job and resolves on 404; config fields `apiServerUrl`, `namespace`, `token` (vault), `image`, `imagePullSecrets`, `cpu`, `memory`, `startupBudgetSeconds`, `serviceAccountName`.
- `environments/ssh.ts`: `createSshBackend({ config, credentials, envVars, spawn })` runs `ssh -o BatchMode=yes …` through `spawnWithStreams`; the key goes to a `mkdtemp` file for the life of one command.
- Shared: `SANDBOX_PROVIDER_KEYS = ["kubernetes","modal","fake"]`; `BROWSER_PROVIDERS = ["browser_use_cloud","self_hosted"]`; `CompanySettings = { disposition }`; `BrowserSettings` per connection `{ allowedProfileIds, maxCostUsd }`.
- Tests: `routes/browsers-local.test.ts` builds the app with `browserLocal: createLocalBrowserHost({ launch: fake, connect: fake })`; `environments/providers/kubernetes.test.ts` runs the provider over a recording `fetchImpl`; `services/chromium-live.test.ts` under `HOS_LIVE_CHROMIUM=1`.
- Docker 28.5 is on the development machine; `docker/compose.yaml` runs only Postgres. There is no `docker` sandbox provider; "docker" in Task 1 means the browser image, run by Kubernetes or by compose beside the control plane.

### Decisions

- **D1, one relay protocol, three placements.** A `hindsight-browser` image carries Chromium and a relay (`docker/browser/relay.mjs`, Node, no shell in the final image) that answers `POST /sessions {width,height,proxyServer?}` → `{ id, wsUrl, token }`, `DELETE /sessions/:id`, `GET /healthz`, all but `/healthz` behind `Authorization: Bearer <relay token>` (the health route is open because Docker's HEALTHCHECK and a Kubernetes probe carry no header, and it reveals only a count); the DevTools socket is reachable only through the relay at `wsUrl` with the per-session token as the last path segment, never a query string, because proxies and ingresses log query strings. The image keeps `sh` for its entrypoint; it serves no shell and runs as a non-root user. The same relay is what a Kubernetes pod runs and what a compose service beside the control plane runs. The control plane never needs Chromium installed when a relay is configured.
- **D1a, the sandbox stays on.** Debian's Chromium sandboxes through a user namespace, and Docker's default seccomp profile refuses `clone(CLONE_NEWUSER)`, so under plain `docker run` a session fails to start with "Failed to move to new namespace". The image ships `docker/browser/seccomp.json`, Docker's own profile with `clone`, `clone3`, `setns` and `unshare` allowed, and the compose service applies it with `security_opt`; verified 2026-10-23 by starting a session and reading `Browser.getVersion` through the relay under that profile. `--no-sandbox` is an explicit opt-in (`HOS_CHROMIUM_NO_SANDBOX=1`) and nothing shipped sets it. Kubernetes pods are unconfined by default and need neither.
- **D2, a browser runs where the agent's environment runs.** `browsers.startLocal` resolves the agent's environment (`environments.resolveEnvironment`) and asks `environments.browserLauncherFor(environment)` for a launcher: `local` → Chromium on this host, or the relay at `HOS_BROWSER_RELAY_URL` when set; `ssh` → Chromium on the remote host over the SSH backend with its port tunnelled; `sandbox` → the provider's `launchBrowser` when it declares `browser: true`, else a sentence that names the environment. The person's sign-in and the identity check use the company's default environment.
- **D3, a browser session is a lease.** `environment_leases` gains `browser_session_id` (nullable, `on delete set null`); `acquireForBrowser` writes the row before launching; `releaseForBrowser` in the same `finally` as close; `listOrphanedLeases` also returns active leases whose browser session is closed; the reaper's `destroy` reaches the provider with `metadata.kind = "browser"` so Kubernetes deletes a pod rather than a Job.
- **D4, the endpoint is on the row.** `browser_sessions` gains `endpoint_ref` (the vault key `BROWSER_SESSION_<hex>_ENDPOINT`, whose value is JSON `{ wsUrl, token?, relayUrl?, launcher }`). `createLocalBrowserHost.open` is split into `launch` and `attach`; `attach` is what a replica with no handle calls after reading the vault. Only relay and pod endpoints are replica-portable; a loopback Chromium is not, and neither is an SSH tunnel (its near end is this process), and the row says so (`portable: false`, with `launcher` naming which). The endpoint also carries the `targetId` of the page `open` made, because Chromium starts with an about:blank tab beside it and a replica must attach to the page everybody is looking at rather than the first one it finds.
- **D5, caps and pool.** `CompanySettings.browsers = { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "none" | "proxy" } }` with the proxy URL in the vault under `BROWSER_EGRESS_PROXY`. The cap is enforced in `startLocal` and in `signIn` with one sentence. Kubernetes gains `browserImage`, `browserPoolSize` (default 0, at most 20) config fields; a pool is `browserPoolSize` warm pods per environment labelled `hindsight-os/browser-pool=free` (the prefix every other label uses) that a launch claims by merge-patching the label to `claimed`, falling back to creating one; a claimed pod is never returned. Pool pods take their relay token from one Secret per pool, `hindsight-browser-pool-<environmentId>`, which `ensureBrowserPool` makes on the `browser-pools` phase (every 60 s) and a claim reads back through the API, so any replica can drive a pooled browser; the Service Account needs `get` and `create` on secrets, and rotation is deleting the Secret and the pool.
- **D6, egress.** The company proxy is applied at launch unless the identity carries its own. A `NetworkPolicy` manifest for browser pods ships under `deploy/kubernetes/browser-networkpolicy.yaml`; the provider does not create it, like the namespace. The URL guard stays.
- **D7, money and the clock.** Cost provider `self_hosted_browser`; `sweep` books whole minutes since `billedThroughAt` per open self-hosted session at the company's price, idempotency key `browser:<session>:<minute index>`; nothing is booked at price zero. A `browser-identity-checks` phase runs hourly and checks each identity on an allowed connection whose `last_checked_at` is older than a day, on the company's default environment, writing `needs_sign_in` where it finds it.
- **D8, the full browser view is a second target of the same image, and no VNC.** `docker/browser/Dockerfile` has two targets: `bare` (what every install pulls, unchanged) and `full`, which adds Xvfb, openbox, xdotool and ffmpeg and sets `HOS_BROWSER_MODE=full`. In full mode the entrypoint starts the display and the window manager and the relay launches Chromium with a real window at the display's origin instead of `--headless`; one session at a time, because one display is one window. Two routes on the relay, behind its bearer token like the rest: `GET /sessions/:id/desktop/frames` streams the display as `multipart/x-mixed-replace` JPEG parts from one ffmpeg per watcher (x11grab at 5 fps), dropping frames a watcher is not reading rather than queueing them, and `POST /sessions/:id/desktop/input` replays the API's own `BrowserInputEvent` batches with xdotool, each event checked for shape before anything runs. The API relays frames into the existing SSE stream route and input into the existing input route (`services/browser-desktop.ts`), one relay stream per session shared by every tab watching it, so the tab draws either view through the same two endpoints; `POST /sessions` answers `mode`, the launcher marks the endpoint `desktop`, and `BrowserSettings.view = "page" | "full"` per connection chooses, with the page view served and the list saying so where the browser does not run in the full image. No VNC client, no WebSocket server, nothing new in the browser. Verified in Docker on 2026-10-23 by building the full image, starting a session under the seccomp profile, reading two frames of a real window and replaying an input batch. The bare install never pulls the full target.

### Tasks, in order, each a commit on `p4b/browsers`

1. **The launcher contract and the relay.** `services/browser-launcher.ts`: `BrowserLauncher = { kind: "local"|"relay"|"ssh"|"sandbox"; launch(options): Promise<{ wsUrl, token?, kill(): Promise<void>, lease?: ProviderLease }>; reattach?(endpoint) }` (the `reattach`, `portable` and `attach` shapes Task 4 uses are declared here so the contract is written once; `routes/browsers-local.test.ts` changes only in how its fake is shaped); `createRelayLauncher({ url, token, fetchImpl })`; `createLocalChromiumLauncher` wraps today's. `docker/browser/{Dockerfile,relay.mjs,entrypoint.sh}` and `scripts/build-browser-image.sh`. Tests: `services/browser-relay.test.ts` over a fake fetch; `docker/browser/relay.test.mjs` runs the relay in-process against a fake Chromium spawn.
2. **The capability and the environment's launcher.** `SandboxProviderCapabilities.browser`; `SandboxProviderModule.launchBrowser?(ctx, input)` and `destroy` handling `metadata.kind === "browser"`; `environments.browserLauncherFor(environment)`; the SSH launcher (`environments/ssh-browser.ts`: `ssh -L 127.0.0.1:0:127.0.0.1:<port> … 'chromium --headless --remote-debugging-port=<port> …'`, the port read from stderr, kill on close); Kubernetes `launchBrowser` (pod from the pool or created, relay session over the cluster address, pod deleted on kill). Tests over the fake spawn and the recording fetch; `routes/browsers-local.test.ts` unchanged and green.
3. **Leases.** Migration `0049_browser_leases.sql`; `acquireForBrowser`/`releaseForBrowser`; the orphan rule; the reaper branch. Tests in `services/environment-leases.test.ts`.
4. **The endpoint on the row.** Migration adds `browser_sessions.endpoint_ref`, `launcher`, `billed_through_at`; the vault write at launch; `attach`; `browsers.handleFor(session)` that reads the vault when the map has nothing. Test: two services over one database, one starts, the other streams.
5. **Caps, settings and the pool.** `CompanySettings.browsers`; the settings page section; the cap sentences; Kubernetes pool fields and claim. Tests at the route and the provider.
6. **Egress and money.** Vault proxy, identity override, cost booking, the hourly identity check, the NetworkPolicy manifest. Tests over fakes; a gated live test `HOS_LIVE_KUBERNETES=1` with `HOS_LIVE_KUBECONFIG` that starts a browser pod, navigates, screencasts and deletes it (written, not run here).
7. **Full UI.** The image mode, the desktop relay route, the view setting and the tab's second view.

