# Resume state

Updated at each handoff so a usage limit or a dead session costs one task, not a night.
A fresh session reads this file plus the named plan and continues without reconstructing anything.

## Now

- **Phase:** **P10b, OKRs that hold, is merged to `develop`** (2026-10-24; plan `docs/superpowers/plans/2026-10-24-p10b-okrs-that-hold.md`, status built, with Walk findings; spec `docs/superpowers/specs/2026-10-24-okrs-that-hold-design.md`). Objectives are a tree now: the Chief finds out what the objective takes before a number goes down, records findings and named assumptions, drafts a tree whose key results each rest on one of those or on the Boss's own words, asks for the accounts the numbers are read from, and on approval every hire gets a project named after the number it owns. **Migration `0054_okrs_that_hold` is applied to the dev database; the next migration number is `0055`.** Nothing is pushed.
  - **The walk company is `alpine-pass-media` and it is NOT on the dev database.** It lives in `hindsight_os_p10b` on the compose Postgres (5440), because the operator's dev stack serves the main checkout and its scheduler would have run the walk with `develop`'s code. Every agent in it is paused. Drop it with `psql "postgresql://hos:hos@localhost:5440/postgres" -c 'DROP DATABASE hindsight_os_p10b'` when it is no longer wanted.
  - **The dev stack restarted itself onto the merged code and was verified there.** It is supervised, so the merge landing in the main checkout brought it back on P10b within seconds (the API's pid changed and `/agents/me/okr-drafts` is now a 404 while `/agents/me/okr-tree` answers). The post-merge check the operator asks for was then done on it against the migrated dev database: company `post-merge-check` created through the wizard, Chief hired on the real Claude Code harness, her first run completed exit 0 for 25 cents, orientation at `details`. Her agent is paused; delete the company when it is no longer wanted.
  - **Budget a walk of this shape at $12–15, not $3–4.** The real walk cost $13.02 over 17 runs: the Chief 8 runs for $5.48, four hires 9 runs for $7.54. The plan's 22-cents-a-run estimate was about three times too low, and the hires' first tasks cost eight times what was predicted for them.
- **Earlier phase line:** **P10a and its corrections (cost guards; onboarding as a process, the Chief view as a conversation) are merged to `develop`** (2026-10-24). The three walk companies on the dev stack, `peak-trail-media`, `ridge-line-films` and `summit-pass-studio`, have every agent paused on purpose; resume only knowingly (Peak Trail Media cost $72 in a day before the guards). The earlier line follows.
- **Earlier phase line:** **P10a, the Chief of Staff and the orientation, is merged to `develop`** (2026-10-24; plan `docs/superpowers/plans/2026-10-23-p10a-chief-of-staff-orientation.md`, status built; spec `docs/superpowers/specs/2026-10-23-chief-of-staff-and-the-game-design.md`). Migration `0053_chief_of_staff` is applied to the dev database and the first-run walk was done ("Peak Trail Media", see the plan's Walk findings). Next migration number is `0054`. Next up: **P10b** (progress on key results, the scoreboard, teams, the Chief creating the first week's tasks on approval), then P10c (levels) and P10d (voice, dashboard card, settings rename); the rest of P4b and P8 remain after those.
- **Earlier phase line, kept for its notes:** **P4b's browser slice is merged to `develop`** (plan `docs/superpowers/plans/2026-10-22-p4b-browsers-in-production.md`, status built): launchers per environment, the `hindsight-browser` image and relay, sessions as leases, the endpoint in the vault for any replica, caps and a Kubernetes pool, egress and minutes on the ledger, the full browser view. P0–P3, P5a, P4a, P6a, P7, P9 (with P9b/P9c) and the P4b browser slice are shipped. **The rest of P4b is next** (the remaining harness adapters, the Docker agent-runtime image family, the other six sandbox providers, workspaces); P7's live drill (`HOS_LIVE_SUPERVISOR=1`) and the live Kubernetes browser test (`HOS_LIVE_KUBERNETES=1`) have not been run. The seeded demo company for judging pages with data is `node scripts/seed-demo-company.mjs` (Demo Studio, `demo-studio`). **Since P10a the seed starts with a Chief and walks the orientation to `running`; it refuses the pre-P10a `demo-studio` (it has a CEO) — the P10a-shaped one on the dev stack is `demo-studio-p10a`; delete the old one when it is no longer wanted.**
- **Earlier phase state, kept for its migration and database notes:** P4a merged to `main` at `376d135`, a no-fast-forward merge of fifteen commits with no conflicts.
- **Plan:** `docs/superpowers/plans/2026-10-20-p4a-environments-and-sandboxes.md` (Status: Complete; all thirteen tasks done).
- **Branch / worktree:** `p4a-environments` in `.worktrees/p4a` is merged and can be removed. Create a fresh worktree for the next phase.
- **Next migration number:** `0010`. P4a's `0009` is applied to the test databases **and to the operator's development database** — it is purely additive (two tables, one nullable column on agents, constraints and indexes; nothing dropped), so applying it destroyed nothing. The development database now has **61** tables.
- **The dev stack is live on the merged code** at `http://localhost:3200` and the API at `http://127.0.0.1:4800`, verified after the merge: the served OpenAPI document reports 174 paths, 219 operations and 234 components, ten of those paths environments; `/c/media-company/environments` answers 200 and renders the `Local` row, the Default marker and Add environment.
- **`ensureLocalEnvironment` worked on real data.** The operator's only company, `media-company`, acquired its `Local` environment (driver `local`, default, no provider) on first boot of the merged server. Nobody created it by hand.
- **Test databases on the compose Postgres (host port 5440):** `hindsight_os` is the operator's development database; `hindsight_os_p4a` and `hindsight_os_p5a` are phase test databases; `hindsight_os_p4a_e2e` and `hindsight_os_p5a_e2e` are end-to-end databases. Drop an e2e one with `psql "postgresql://hos:hos@localhost:5440/postgres" -c 'DROP DATABASE <name>'`; `pnpm e2e` recreates nothing, so pass the URL again next time.
- **End-to-end:** `HOS_DATABASE_URL=…/hindsight_os_p4a_e2e HOS_HINDSIGHT_MODE=fake pnpm e2e` — **7** tests, all passing (5 pre-existing plus P4a's 2). Fake Hindsight on purpose, so a run never writes to the memory service on :8888. Note `scripts/e2e.mjs` hardcodes `HOS_NEXT_DIST_DIR=.next-e2e`, so the e2e build cannot be moved.

### Four defects found by walking the product, 2026-10-20, all fixed on `walkthrough-fixes`

The operator walked the merged product by hand for the first time and hit four things in a row. None was found by a
test, and three of the four were invisible to the test suite by construction. Their shape is worth keeping: in every
one, something refused the work, wrote the refusal somewhere only a developer would look, and left a dead control on
screen with no sentence.

1. **An agent inherited the operator's own `~/.codex/config.toml`.** The first run of a new company died on "The
   'gpt-5.5' model is not supported when using Codex with a ChatGPT account". Nothing in Hindsight OS had chosen that
   model; line 1 of the operator's personal config had. The Claude adapter had passed `--strict-mcp-config` since a
   trial run caught it loading personal MCP servers; Codex had no equivalent, so the same leak was open and wider —
   that file also carried personal MCP servers and hook trust state. `codex exec` 0.145 answers this exactly:
   `--ignore-user-config` skips `$CODEX_HOME/config.toml` while auth still uses `CODEX_HOME`, so the sign-in survives.
   The probe takes the flag too, because a probe that read the config while a run ignored it would answer a different
   question than the one being asked. Verified against the real CLI and the operator's own account.
2. **The CLI printed an address the web app refuses to work on.** `next dev` serves its own development resources only
   to the origin it was started with, and the CLI starts it on `localhost` while printing `127.0.0.1`. The document
   answered 200 and every script on it answered 403, so nothing hydrated: the onboarding form took the name the
   operator typed and the Continue button never enabled, with no message anywhere on screen. Fixed at both ends —
   `allowedDevOrigins` in `apps/web/next.config.ts` names both spellings, and one `webUrl` helper beside
   `WEB_HOSTNAME` is now the only place an operator-facing address is built (onboard, start, test-drive). The test
   asserts against the constant, not a literal, so the two cannot drift again.
3. **`pnpm dev` on a running instance printed its whole setup narrative, promised it was starting, then threw.** The
   already-running check lived at the end, inside `runStart`, so the package manager wrapped the throw in two more
   lines about recursive exec and lifecycle exit codes, none of which said the thing was simply already running.
   `onboard` now answers it first, with one sentence naming where the instance is, and starts nothing. `start` keeps
   its error, because it was asked to start something and refused, but now names the address too.
4. **A setup refusal told the operator to change a setting on a page where every field was empty.** Their CEO had been
   hired minutes earlier and had chosen nothing. A refusal against an agent with no harness settings now gets its own
   code, `setup_invalid_default`, and its own sentence saying the value came from the coding tool's own defaults. A
   second code rather than a parameter, because the sentence renderer substitutes placeholders and does not choose
   between clauses. It stays in `NEEDS_YOU_CODES` and promises no retry.

**The fifth thing was not a flake. It was the worst bug found all day.** `governance.spec.ts` failed once under load
because a task still said `question_pending` after the operator had answered. Investigating it found a real race, now
fixed on `governance-race`.

The sentence on a task is a read-modify-write: ask every governance provider what is still open, decide, write the
answer. Nothing held the task while that happened. A recompute asks the providers and is told a question is pending;
the operator answers and their transaction clears the sentence and commits; the recompute then writes
`question_pending` back. **The interaction is answered and the task asks for an answer forever**, because the only
thing that clears such a sentence is the answer the operator already gave. A stall sentence is a promise, and that one
is a lie with no expiry.

Three things worth carrying forward from it.

1. **The window is between the provider read and the write, and nowhere else.** The write is an UPDATE and takes the
   row lock by itself, so two writers that both reach it already serialize. That is why it is rare — six full
   end-to-end runs did not reproduce it — and it is the trap in testing it. The first version of the regression tests
   held a transaction open *after* the write, proved nothing, and passed just as happily with the fix removed. The
   committed tests hold a registered test provider instead, which is where the real delay lives, and both were
   confirmed to fail with the lock taken back out.
2. **`FOR UPDATE` outside a transaction is not a lock.** `blockAgent` passed `executor ?? db` straight into `block`,
   so on the executor's path the new lock did nothing at all. Both agent writers now open a transaction when they
   have none; every other caller already passes null or a real one.
3. **A suite that holds a lock needs a database of its own.** Suites share one and `reset()` truncates every table,
   which waits for an exclusive lock. The new tests hold locks on purpose, and the first full run after adding them
   failed in `onboarding.test.ts` — an unrelated file, timing out, for no reason visible in it. `createTestContext`
   now takes `databaseSuffix` and the race suite uses it.

**And the suite's long-standing flake was the same kind of bug, not test noise.** `routes/harnesses.test.ts` failing
roughly one gate run in three had been diagnosed and left. Reading the token out of the terminal kicked off the vault
write and killed the terminal on the next line without awaiting either; the exit handler then wrote "Claude Code
ended the sign-in without a token" over a sign-in whose token was already on its way to the vault. **On a slow write
the operator is told a sign-in failed that actually worked.** The session now records that it is capturing, so the
exit it asked for is expected and the store alone decides the outcome; the test waits for the outcome instead of
twenty milliseconds. Two unit tests hold the write open, both confirmed to fail with the fix removed.

**The lesson for P4b and anything after it.** Three of these four were in the first ninety seconds of a new user's
path, and the one subsystem built to catch exactly this — the stall sentence — worked correctly on the one of them it
covered. It classified the provider's 400 as a setup refusal, kept the human sentence, dropped the JSON envelope, and
stopped instead of retrying something no retry fixes. The other three were outside anything that writes a sentence:
a CLI error, a package-manager wrapper, and a page that could not hydrate. **The sentence machinery only covers
stalls the runtime knows about. Nothing yet covers a refusal that happens before a run exists.**

### Found at the P4a merge: two dev-stack server watchers were fighting over port 4800

Worth knowing because it will happen again and it looks like a product bug when it is not. Two `pnpm --filter @hindsight-os/server dev` watcher trees were alive at once: the supervisor's own, and an orphan from the previous day whose parent had become `init`. Each `tsx watch` reacts to the same file change, so when the merge rewrote `apps/server/src/services/trust.ts` both spawned a child, both raced for `127.0.0.1:4800`, and both children died — one on `EADDRINUSE`, the other with it. The API was then down with two idle watchers and nothing listening, which reads exactly like a crash in the merged code and is not one.

Diagnosis without killing anything: `lsof -nP -iTCP:4800` showed no socket in any state while the log's last line was `EADDRINUSE`, which is the signature. The fix was to `touch apps/server/src/index.ts` so the watchers respawned against a free port; the orphan lost the race, died of its own unhandled error, and the supervisor's watcher has held 4800 since. **No process was killed.** If this recurs, look for a watcher whose parent process id is 1 before suspecting the code.

### For the operator, in the morning

Run the live Modal check with your own account. Nothing beyond the two token halves is needed; a workspace environment variable matters only if your workspace has a named environment that is not its profile default.

```bash
export HOS_LIVE_MODAL=1
export MODAL_TOKEN_ID=ak-...
export MODAL_TOKEN_SECRET=as-...
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a \
  pnpm --filter @hindsight-os/server test modal-live
```

Expect four passing tests in roughly 60 to 90 seconds, plus two printed lines recording what Modal actually says when a sandbox is terminated twice. It leaves behind only an app named `hindsight-os-live-test`, which costs nothing while no sandbox runs. Note the trap: adding a bare `--` before the filter makes the runner hang.

### Known and not fixed: a task gets more expensive every time it runs

Measured on a real company, five runs on one onboarding task:

| Run | Input tokens | Cached input |
| --- | --- | --- |
| 1 | 17,853 | 133,888 |
| 2 | 24,541 | 256,896 |
| 3 | 28,643 | 362,880 |
| 4 | 31,571 | 440,192 |
| 5 | 33,591 | 521,728 |

Every run on a task resumes the same coding-tool session (`agent_task_sessions` holds one row per agent and task,
and the adapter passes `resume <id>`), so each run replays the whole conversation. The cost of the next run is a
function of everything that has happened on the task so far, and it only goes up. On a subscription account that
shows up as `429 Too Many Requests` long before it shows up as money.

Resuming is deliberate and Paperclip does the same — the agent remembering what it already did is the point. What is
missing is any ceiling: nothing compacts the session, starts a fresh one when it grows past a threshold, or tells
the operator that a task has become expensive to continue. **A long-lived task is currently unbounded.**

The wake folding fixed alongside this note removes the multiplier, not the growth: three approvals in two seconds
used to produce three runs of 363k, 440k and 522k cached tokens, and now produce one. The growth itself is still
there and should be designed, not patched — it belongs with P8's retention work, which is already about not paying
for more context than the work needs.

### Carry forward into P4b

These were learned while building P4a and still bear on the next phase. The provider and lease notes are the ones P4b will trip over.

- Task 1's Step 7 typechecked every code block in the plan against the branch point and found **thirteen** defects, each corrected in the task that owns it under "What the sweep found". Trust the plan's code more than usual from here, but still verify names against the worktree.
- Four Zod schemas gained a `Schema` suffix, because the unsuffixed names collide with the domain types in a star re-export (TS2308), the same move the repo already made for `ToolRiskLevelSchema`. OpenAPI component ids are unchanged, so Task 6's component list stands; only Zod-value call sites change.
- Two test doubles lost every steering knob to a spread: a `return { ...state }` hands the caller a copy while the closures read the original, so setting a flag on the returned object did nothing while arrays kept working, which is what made it quiet. Both are now `Object.assign(state, {...})`. Watch for that shape elsewhere.
- Task 6 now registers no real provider; Tasks 7 and 8 each append one. Counts shifted: Task 6 +18, Task 8 +24, Task 10 +12, server total +109.
- Migration `0009` was generated by the tooling with its snapshot and journal entry, and adds no enum label: every status is text with a check constraint, so nothing in it is ordering-sensitive. Confirmed at source that the migrator wraps the whole pending set in one transaction.
- The agent row gained its environment column in Task 2, which broke a complete-row literal in the server's agent service test; that is fixed. The web fixture's equivalent break belongs to Task 3, which owns the shared `Agent` type, and is still outstanding.
- The OpenAPI lists after Task 10: **174** paths and **234** components.
- **Pre-existing flake, diagnosed but not fixed, roughly one run in three:** `routes/harnesses.test.ts` "walks start to url to code to token". `services/claude-login.ts:88` fires the vault write without awaiting it and then kills the terminal on the next line; the exit handler runs first and marks the session failed while the write is still pending, so the result depends on whether the write settles inside the test's 20 ms wait. It is nobody's step in this plan. Do not let a later task be blamed for it; fix it deliberately or leave it.
- The execution backend seam: a backend provides a `kind`, a `cwd` that is null when the caller's is authoritative, and an `exec` that **never throws** (a failure to start is a spawn error in the outcome). The request type is the spawn options plus one extra field that only a remote backend enforces. `makeContext` in the adapter test support defaults the backend to local, which is why the whole refactor touched no existing test.
- The remote script builder quotes a here-document delimiter and re-draws it while the payload contains it, so an agent's prompt cannot close the document early, and the delimiter is quoted so nothing inside expands. Environment variable names are validated and refused by name, since a name cannot be quoted.
- A private key reaches the ssh client as a file written with owner-only permissions into a temporary directory, removed in a finally; only its path is ever an argument. A test reads the file at the moment the client would run, asserting both its mode and that it is gone afterwards.
- The ssh client inherits its own small variable list, deliberately not the adapter child allowlist: that one carries provider API keys the client has no business with, and lacks the agent-forwarding socket the field hint promises. The remote command's environment is written into the script as explicit assignments, so nothing of the server's crosses by inheritance.
- A host that refuses a connection is not dressed up: the client exits non-zero with its own message in the run log, and the environment's refusal sentence is reserved for a driver with no backend at all.
- The declaration tests do real work rather than checking a method exists: every capability this slice has no code for must be declared false, every secret field must carry a derived vault key and no default, `validateConfig` is actually called and its errors inspected, and every string a provider declares is matched against a word list so the "a provider owns its own vocabulary" exemption cannot swallow the rule that operator sentences live in the message catalogue.
- The fake provider is hardened against the spread bug in two further places the plan did not anticipate: its capabilities are a getter reading live state, and `resume` is assigned onto the module rather than spread in, because spreading would have evaluated the getter once and frozen the declaration a later task flips.
- `backendFor` returns a backend plus a `release`, so the executor gets one `finally` and no branch on the driver; local and ssh release is a no-op.
- A sandbox probe acquires, executes and destroys in a finally, so it proves work can run rather than that a credential parses.
- **Flagged by Task 7, not a defect of it:** a probe for any provider that declares run execution runs the provider's own check **and then** the service's acquire-exec-destroy, so a Kubernetes probe starts two jobs and pulls the image twice. The shape belongs to Task 6's service seam; worth settling before P4b adds more providers.
- Kubernetes provider notes: the job name is chosen at acquire but the name used is whatever the API returns, so two concurrent executions on one lease would collide. Nothing in P4a does that, since the backend awaits and reusable leases are declared false. The deadline carries a declared startup budget on top of the command's own, because the cluster's clock starts before the container does.
- Modal declares reusable leases **false** and has no resume method, because the client's lookup by identifier is a local handle constructor with no network call, re-verified in the installed package. A resume built on it could never report a vanished sandbox, so a dead one would be resumed and fail every later command with no recovery. Do not add a liveness check without first verifying a call that actually asks the question.
- The Modal fake deliberately cannot express a missing sandbox, because the real client cannot ask that question. A double more capable than the thing it doubles produces green tests that mean nothing.
- A live Modal pass is **not** evidence that the configuration to credentials to transport plumbing works, because the client reads those two variables from the environment itself and the operator exports them to run the file. The fake-transport test is what proves the plumbing; the live file proves the calls the provider makes are the calls Modal accepts.
- **Two shared test-infrastructure bugs were fixed in Task 10, both pre-existing.** The fake adapter's call list was never cleared between tests, so a whole file accumulated and any assertion on the first call was reading the suite's first run, not its own. And the fake adapter registered its sleep releaser only after a run had already started, so a suite's release could land before the releaser existed; it is now registered synchronously at entry. No test file was edited for either.
- A lease that cannot be cleaned up ends `failed` after five attempts, keeping the provider's verbatim last message and its identifier, so the operator can see what is still out there. Only a resolved destroy ever marks a row released.
- A credential field on the environment form is a picker over the vault's existing keys with a "paste a new one" option; a pasted value leaves by a separate channel and is stored under the provider's derived key **before** the environment is created, so a value can never reach the stored configuration and the operator never names a key.
- ~~Flagged by Task 11 for Task 13: the end-to-end step picks the provider by the name "Fake".~~ Resolved; the fake provider's display name is "Fake sandbox" and Playwright matches an accessible name as a whole string. The lesson stands for any new provider's spec.
- **The low-trust guard test is deliberately a test that something stays refused**, in `services/trust.test.ts`: "a reviewed agent configured to run in a sandbox is still refused a write connection". Its failure message says a sandbox is not on the path a tool write takes and that the refusal must survive this phase. It was green the moment it was written; that is the point. Do not "fix" it by relaxing the refusal.
- A harness that cannot use a chosen environment is refused at the point of choosing, at both the hire and the patch door, and also when a harness change would strand an agent in an environment its new harness cannot use. The web filters on the same matrix, so the refusal is a backstop rather than the operator's first hint.
- Nothing in this repo imports from `"vitest"`: both packages set `globals: true` with `vitest/globals` in tsconfig, and all 119 test files use bare globals.

## After any merge that touches a migration

Run `pnpm db:migrate` against the development database and then create a company through the wizard and watch
its first run finish, before reporting. The automated gate cannot catch a running server ahead of its database:
every test database is migrated before its suite starts. On 2026-10-23 the P7 and P4b migrations had merged while
the dev API ran, the dev server restarts on code changes without the CLI's migrate step, and a new company's first
task failed three times with `environment_unavailable` until the operator found it. The server now migrates at
boot under an advisory lock (`apps/server/src/db/migrate-on-boot.ts`), so the schema cannot fall behind the code
again; the by-hand first-run walk stays, because it is the check that finds what the gate cannot.

## Order of work

1. ~~Write the P5a plan, review it, execute it task by task.~~ Done.
2. ~~Merge P5a to `main`, run the gate, restart the dev stack.~~ Done.
3. ~~Write and review the P4a plan, then execute it task by task.~~ Done; thirteen tasks.
4. ~~Merge P4a to `main`, run the gate, bring the dev stack up on it.~~ Done at `376d135`.
5. **Keep walking the flows by hand.** Started 2026-10-20 and it paid for itself immediately: four defects in the first ninety seconds of a new user's path, none of which a test had caught (see above). What has now been walked is onboarding, hiring a CEO on Codex, and a first run. Still unwalked: everything on P5a's Task 15 Step 4, and all seven items of P4a's "What a reviewer should check first" — in particular the by-hand check that `environments.config` holds only a secret key, the Kubernetes create dialog having no reuse control, and each of the eight declared capability booleans against the code that would deliver it.
6. Run the live Modal check with the operator's own account (the command is above). Until it runs, the `modal` provider is verified only against a faked transport.
7. **P6a, live feedback** — newly split out of P6 and small. The operator cannot tell from any page but the Overview that work is moving, and answering a question gives no sign the answer landed. Found by walking the product; the handoff after an answer is the piece to do first.
8. ~~P9, the operator UI — the shell, the vocabulary, the dashboard, tasks, agents, inbox, the audit hub and the long tail, measured against Paperclip page by page.~~ Done on `develop`; what stayed open is in the plan's gap tables (the search page, the audit filter row and CSV export, the pannable org chart).
9. ~~P4b, the browser slice: a browser runs where the agent's environment runs.~~ Done on `develop`.
10. The rest of P4b (adapters, runtime images, the six providers, workspaces), then P8.
11. ~~P10a, the Chief of Staff and the orientation.~~ Done on `develop` 2026-10-24.
12. P10b: progress on key results, the scoreboard card and HUD meters, `teams`, the Chief delegating the first week's work on approval; then P10c levels, P10d voice and dashboard card. The three open walk findings in the P10a plan go first.

## Shipped

P0, P1, P2, P3, P5a and **P4a** are merged to `main`.

P4a is the fifteen commits from `4b02e48` to `2c198f7`, merged as `376d135` with no conflicts. Every commit is authored by Chris Latimer alone; the tree carries no co-author or AI attribution trailer, checked across all sixteen.

The gate on merged `main` after the P4a merge, all green on the first run with no flake: server 678 (+7 skipped), web 291, shared 135, db 24, hindsight-client 32 (+1 skipped), ui 16, agent-mcp 22, cli 79, scripts 10, plus 7 Playwright tests. That is 1,277 passing. OpenAPI: **174** paths, **219** operations, **234** components, measured from the document the running server serves rather than from the source. **61** tables. 26 pages, 4 harness adapters, 34 agent tools, 2 sandbox providers, 0 connectable apps.

P4a added no agent tool and no agent-reachable route: the agent surface is unchanged at 17 allowlisted entries.

(For comparison, after the P5a merge: server 557 (+3 skipped), web 268, shared 122, db 22, ui 16, agent-mcp 22, cli 79, scripts 10, plus 5 Playwright tests; 165 paths, 207 operations, 220 components; 59 tables.)

### What P4a deliberately did not build

Recorded in the inventory and roadmap rather than merely intended, so "partial" cannot read as "nearly all": the six remaining sandbox providers, named individually (`cloudflare`, `createos`, `daytona`, `e2b`, `exe-dev`, `novita`); the eleven remaining harness adapters; the Docker agent-runtime image family and the agent shim, and therefore remote `claude_local` and `codex_local`, which still declare the `local` driver only; workspaces and git worktrees; custom image templates and setup sessions; the login terminal; reusable leases on either real provider; and sandbox network containment.

**The low-trust sandbox gate moved from P4 to P4b, and the roadmap now says why.** A tool call runs in the server process, so the write leaves from the server with the server's credential and the agent's sandbox is never on that path. The containment that would matter is the workspace and the bridge, which are P4b. `services/trust.test.ts` carries the regression: "a reviewed agent configured to run in a sandbox is still refused a write connection".

## Standing constraints for every session

- The eight standing rules in `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` govern everything, and go into every subagent brief.
- Never run `pnpm db:reset`. Never kill a process you did not start: the dev stack is on 3200 and 4800, the operator's memory service on 8888. Never use ports 3100 or 5432–5436.
- Commits are authored by Chris Latimer alone, with no co-author or AI attribution trailer of any kind.
- Capture an initiative when a plan is approved and before code is written; recapture when scope moves.

## Decided by the operator, 2026-10-20

- **Review every plan before executing it.** The review pass on P3 caught four critical defects and is not optional.
- **When a plan step is wrong and nobody is awake, decide and flag it.** Make the call a careful colleague would make, implement it, and record the divergence in the report. Never stall the night waiting for an answer.
- **Overnight scope:** finish P5a and merge it. If that completes with time left, do the sandbox slice of P4 for **Modal** and **Kubernetes** only, so it can be tested in the morning. The operator has a Modal account. The other six providers stay unbuilt.

## Open questions for the operator

- A Hindsight dev API token was printed to the terminal earlier in the session and needs rotating.
- Composio and Arcade credentials are needed for P5b's aggregator work, entered through the product's own settings page rather than pasted into a session.
