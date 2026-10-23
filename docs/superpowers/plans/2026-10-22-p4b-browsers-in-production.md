# P4b, browser slice: the browser in production — a dedicated VM, Docker, and Kubernetes sandboxes

**Status: planned.** Written 2026-10-22 after browsers parts 1 to 3 shipped. This is the browser section of P4b; the rest of P4b (the remaining harness adapters, the Docker agent-runtime image family, the other six sandbox providers, workspaces) is in the roadmap row and gets its own plan when it starts.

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

- An image variant with a virtual display and a web VNC, relayed through the API the way the stream is. A per-connection setting chooses "page view" (default) or "full browser". Not for the bare install.

## Not in this slice

Importing a saved login into a hosted (Browser Use) browser; reading cookies out of a person's own desktop browser (never); a separate stdio MCP server for the self-hosted browser.
