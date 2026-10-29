# P4a: Environments, the provider capability model, and two sandbox providers — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status: Complete.** All thirteen tasks are done on branch `p4a-environments` (worktree `.worktrees/p4a`), cut from `main` at `3c21b8c`. Task 1 Step 7's typecheck sweep ran against that branch point and its thirteen findings are recorded under Task 1 and were applied inline to the tasks that own them.

**What shipped.** An agent stopped being something that can only run as a child process on the operator's laptop. A company has **environments** — named places work runs — on three drivers behind one `ExecutionBackend` whose local implementation *is* `spawnWithStreams`, so the refactor that put the `process` adapter behind the seam changed no behaviour and the adapter no longer imports `node:child_process`. Every company gets a `Local` environment in its create transaction, marked default, with no field added to any form: an operator who never opens the Environments page sees no change at all. An agent carries an optional `environmentId`, settable on the agent page's "Where it runs" and nowhere else, filtered by what its harness actually declares and refused at both doors with `422 environment_unsupported_driver` when it is not. A run resolves its place, takes a lease, works, and releases it in the same `finally` as the key revoke; a provider that will not give one stops the run before the adapter is reached, with `environment_unavailable`, two retries thirty seconds apart, and one sentence naming the place and the agent. A lease is a row before it is a sandbox, and it snapshots the environment's name, provider and config at acquire time so the `environment-lease-reaper` can still tear down a sandbox whose environment has since been deleted. Two providers ship behind a capability model whose eight declarations are the only thing the operator's forms are generated from: **`kubernetes`**, the reference implementation, which needs no vendor account, and **`modal`**, with a live test against a real account skipped unless `HOS_LIVE_MODAL=1`. A credential is a vault key everywhere it is stored and a resolved value only in the provider call; `HARNESS_SECRET_KEYS` is still six keys long.

**Left to P4b on purpose:** the eleven remaining harness adapters, the Docker agent-runtime image family and the agent shim (which is why `claude_local` and `codex_local` declare `local` only, and the adapter matrix is inverted relative to Paperclip's), the other six sandbox providers, custom image templates and setup sessions, the login terminal, workspaces and git worktrees, and network containment — `blockNetwork`, CIDR allowlists and `NetworkPolicy` are all controls over the in-sandbox bridge, which is P4b, and a control over a boundary that does not exist is a green probe over a dead run. **Not built, deliberately:** reusable leases on either real provider (neither SDK offers a liveness check a `resume` could honour, and a declared capability a provider cannot deliver fails at the point of working rather than at the point of choosing), and the low-trust sandbox gate, which stays exactly where P5a left it because a tool call runs in the server process and the sandbox is not on the path a write takes. `apps/server/src/services/trust.test.ts` carries the regression test that says so.

**Goal.** An agent stops being something that can only run as a child process on the operator's laptop. A company gets **environments**: named places work runs. Three drivers — `local` (what happens today), `ssh` (a machine the operator already has), and `sandbox` (a provider that makes one on demand) — behind one execution seam, so an adapter asks for a command to be run and does not know or care where it lands. Two sandbox providers ship: **`kubernetes`**, the reference implementation, which needs no vendor account and is expressed by exactly the same model as a hosted service, and **`modal`**, which the operator can point at a real account and watch work. A provider declares what it supports rather than being assumed equivalent to every other provider, and the operator's surface shows only what the chosen provider can actually do.

**Why this slice and not P4.** P4 as the roadmap writes it is eleven more harness adapters, the Docker agent-runtime image family and its shim, workspaces and git worktrees, environments, and eight sandbox providers. Eight providers nobody can verify is how a phase produces work that looks done and is not. P4a is the first slice: the environment model, with exactly two providers behind it, one of which the operator has an account for. P4b is everything else.

## Deliberately out of scope

Each of these is named so a reviewer checks it against the inventory rather than discovering it missing in the diff. None of them is blocked by anything P4a does, and none of them needs P4a's schema changed to arrive.

| Not in P4a | Where it goes | Why not now |
|---|---|---|
| The other six sandbox providers (`cloudflare`, `createos`, `daytona`, `e2b`, `exe-dev`, `novita`) | P4b | Each needs a vendor account to verify. The provider registry P4a builds takes a seventh entry as a file and a row in one list. |
| The eleven remaining harness adapters (`opencode_local`, `gemini_local`, `grok_local`, `kimi_local`, `pi_local`, `cursor`, `cursor_cloud`, `hermes_local`, `hermes_gateway`, `openclaw_gateway`, the native runner) | P4b | Orthogonal to environments; the adapter contract P4a extends (`drivers`, `ctx.exec`) is what each of them will implement. |
| The Docker agent-runtime image family (`agent-runtime-{base,claude,codex,gemini,opencode,pi,hermes}`) and the agent shim | P4b | Without them, no sandbox has `claude` or `codex` on its PATH, which is exactly why `claude_local` and `codex_local` declare `local` only in P4a (see the disagreements table). |
| Workspaces, git worktrees, repositories, repository roots, runtime services, workspace operations and their logs | P4b | A lease in P4a has no workspace column at all. P4b adds one; nothing P4a writes has to move. |
| Custom image templates, image setup sessions, template capture and delete, the login terminal | P4b | The capability model P4a ships **declares** all four so the operator surface can hide them, and both P4a providers declare them `false`. The code behind a `true` arrives with the images. |
| The Daytona runner image, the untrusted-review sandbox image, compose stacks, quadlet units | P4b | Packaging, not model. |
| Outbound workspace synchronization and the in-sandbox HTTP bridge (Paperclip's two boundary surfaces) | P4b | Both are workspace mechanisms. P4a's sandbox runs a command and reads its output; nothing writes a host file from inside a sandbox and nothing inside a sandbox calls the HOS API. This is the honest reason the low-trust gate stays where it is — see Decisions. |
| Network containment: Modal's `blockNetwork` and `outboundCidrAllowlist`, and Kubernetes `NetworkPolicy` | P4b | Both are controls over a boundary that does not exist yet, and both can be set to a value that silently kills every run while the probe still answers green. See the decision "Network containment is not a checkbox we can honour in P4a". |

## Conventions for every task

- Work from the repo root `/Users/christopher/repos/hindsight-os` on the branch `p4a-environments` (worktree `.worktrees/p4a`). Paths below are relative to the repo root. Server tests need the compose Postgres (`pnpm db:up`). **Never run `pnpm db:reset`.** Never touch ports 3200, 4800, 8888, 3100, or 5432–5436.
- Server tests run against `HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a`. A suite that recreates its own database must pass its own suffix.
- Commit after each task with a plain conventional-commit message. **Never add a `Co-Authored-By` trailer or any AI attribution line**, in a commit, an amend, or a PR body.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit.
- **Secrets are never printed, logged, returned by a listing endpoint, or put on a command line.** An environment's config stores **vault keys**, never values: `GET …/environments/{id}` returns `{ tokenId: { secretKey: "MODAL_TOKEN_ID" } }` and no endpoint anywhere returns what is behind that key. A provider receives its credentials as a `credentials` map the service resolved; an ssh private key is written to a `0600` file for the life of one exec and unlinked in a `finally`. `HARNESS_SECRET_KEYS` stays six keys long and `apps/server/src/runtime/executor-env.test.ts` still proves it.
- No memory-system wording in UI copy (no bank, scope tag, retain, reflect, disposition, or "Hindsight" except as the product name). `pnpm lint:tokens` must pass: no raw hex, no `font-bold`, no `border-gray-*`, no Tailwind palette colours, no emoji. One gradient button per view. Status and severity through the `Badge` tone system. Every page must work at phone width.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and `consistent-type-imports` are on: optional props as `?: X | undefined`, `import type` for types, patch objects built by conditional assignment.
- Every operator-facing sentence lives in `apps/web/src/messages/en.json` and is rendered from a `{code, params}` pair. The server composes nothing the operator reads except the handful of `sentences.ts` strings that are 4xx bodies with no renderer on the other side.
- **One declared exemption, and its reasoning, so a reviewer checks it rather than discovering it.** A provider's **own declaration** — `displayName`, `description`, and each config field's `label`, `hint` and `placeholder` — and the strings `validateConfig` returns live in the provider module, not in `en.json`. Three reasons, and the exemption is exactly as wide as they are. (1) The convention exists so the operator never reads a sentence the *product* composed **about their situation**; a provider's field vocabulary ("Namespace", "Service account token", "Leave empty to use the key the server already has") is about the provider's own configuration and is the same category as the verbatim `providerMessage` disclosure this plan already renders unparsed. (2) It is what makes P4b's six providers a server change with no web commit: the create dialog is generated entirely from the declaration, and moving labels into `en.json` would mean six web commits for forms the web never sees. (3) It is bounded, and the bound is testable: **no provider string ever names a run, a task, an agent, a company, a time or anything the operator did** — `providers.test.ts` asserts it with a regex over every declared string. Everything else keeps the rule. In particular, **a provider string never travels through a params slot into a rendered sentence**: `environments.probe.invalidConfig` renders *"{provider} refused this configuration."* and the problems go to `providerMessage`, the same disclosure the real provider message uses. `sentences.harnessCannotUseDriver`, `environmentConfigInvalid` and `environmentLeaseUnavailable` are 4xx bodies with no renderer and are covered by the existing exemption above.
- `pnpm check` green before each commit.

## Test-count baseline

Measured on `main` at `ebdac7b`: **shared 122**, **db 22**, **hindsight-client 32 (+1 skipped)**, **server 557 (+3 skipped)**, **ui 16**, **web 268**, **agent-mcp 22**, **cli 79**, **scripts 10**. Every expected count below is written as `baseline + k` against these numbers. **Task 1 Step 0 re-measures them on the branch point** and the implementer keeps the deltas, not the absolutes.

**Re-measured on `p4a-environments` at `3c21b8c` (Task 1 Step 0): every one of the nine is unchanged.** After Task 1: shared **135**, web 268 (unchanged — `blocked-reason.test.ts` went red and back to green on its existing nine), server 557 (+3 skipped), everything else unchanged.

## Traps encoded in the tests below

- **The migrator applies every file in one transaction**, so a new enum value cannot be used by data or by a column default in the file that adds it. Migrations run to `0008_secrets_and_tool_access.sql`, so P4a's first is `0009`. P4a adds **no** Postgres enum value at all: `environments.driver`, `environments.status`, `environment_leases.status` and `environment_leases.lease_policy` are `text` with `check` constraints, exactly as the P5a tool tables do it, so `migrate.test.ts:276` (the three labels `0008` added) stays untouched and nothing in `0009` is ordering-sensitive.
- **No new task activity kind.** An environment is not a thing that happens to a task, and four suites pin exact activity sequences (`runs.test.ts:31`, `agent-tasks.test.ts:78`, `task-delete.test.ts:56`, `blockers.test.ts:59`). The lease is visible on the run and on the environment page; it writes nothing to `task_activity`.
- **The new blocked sentence must not contain `{detail}`.** `apps/web/src/lib/blocked-reason.test.ts:60` asserts the exact ordered list of the seven codes whose sentence includes `{detail}`. The provider's real message belongs on the lease row and the probe result, where the operator looks for an errno — the same split P5a made for runtime slots.
- One-letter fixture names fail `Slug` min 2: use "CEO", "CTO", "Writer", "Runner", "Probe".
- Web mock routes take `(body: unknown) =>` functions; a mock route must be stateful when post-mutation state is asserted; use `findBy*` / `waitFor` after a load.
- `jest.setup.ts` mocks next-intl with a `t` that looks the key up in the real `src/messages/en.json`, so a bare key in an assertion means the key was never added.
- `z.record(z.string(), z.unknown())` is the Zod 4 spelling; `z.iso.datetime()` for timestamps; `.meta({ id })` registers an OpenAPI component.
- `ForbiddenError` promotes `details.code` to `error.code`, and `DomainError`'s first parameter is the `ApiErrorCode` enum, so **a code missing from `packages/shared/src/api/errors.ts` is a compile error at the `throw`**, not a surprise in a body.
- `apps/server/src/auth/agent-surface.test.ts:38` sweeps the live route table and asserts `open` is `[]`. P4a adds no entry to `AGENT_ALLOWLIST`: every environment route is the operator's, and the default-deny guard closes them the moment they exist. That sweep is the test that proves it, and it needs no edit.

---

## The exact-equality assertions on `main`, and who updates each

Every row below compares a **whole list** or a **literal count** with `toEqual`/`toHaveLength`. Adding one entry to the thing it watches turns that package red, and the failure lands in a file the adding task never opened. **A task that adds to one of these updates the assertion in its own step and lists the file in its own Files block** — not the next task, not a clean-up at the end. Verified by grep on `main` at `ebdac7b`; **re-grep in Task 1 Step 0 before trusting it**, because these numbers moved between P5a and now. **Re-verified on `p4a-environments` at `3c21b8c`: every value in this table is correct as written** — 59 tables, 165 paths, 220 components, 43 blocked codes, 7 `{detail}` codes, 27 claims, 34 catalogue tools, 14 nav ids, 6 `HARNESS_SECRET_KEYS`. Task 1 has taken the two rows marked **Task 1** (blocked codes → 44, `en.json` `blocked.*` → 44).

| File:line | Asserts over | Current value | Changed by |
|---|---|---|---|
| `packages/db/src/migrate.test.ts:14-26`, asserted at `:103` | `EXPECTED_TABLES`, exact alphabetical table list | **59** | **Task 2** → 61 (`environment_leases`, `environments`, inserted alphabetically) |
| `packages/db/src/migrate.test.ts:130` | exact 7 `table.column` pairs matching `pause_reason`/`permissions`/`source_trust`/`subject` | 7 | **unchanged** — P4a adds none of those four column names |
| `packages/db/src/migrate.test.ts:276` | `["secret_proposal", "tool_action", "tool_call"]`, the labels `0008` added | 3 | **unchanged** — `0009` adds no enum label |
| `packages/shared/src/api/blockers.test.ts:5-49` | `BLOCKED_REASON_CODES`, exact ordered list | **43** | **Task 1** → 44 (`environment_unavailable`) |
| `apps/web/src/lib/blocked-reason.test.ts:8` | `en.json` `blocked.*` keys equal `BLOCKED_REASON_CODES` **exactly** | 43 | **Task 1** — the sentence goes into `en.json` in the same commit as the code |
| `apps/web/src/lib/blocked-reason.test.ts:60` | exact ordered list of codes whose sentence contains `{detail}` | **7** | **unchanged** — the new sentence must not use `{detail}` (see Traps) |
| `apps/server/src/routes/openapi.test.ts:12-178`, asserted at `:12` | `Object.keys(doc.paths).sort()`, exact list | **165 paths** | **Tasks 3, 6, 10** (+3 each → 174) |
| `apps/server/src/routes/openapi.test.ts:179-423`, asserted at `:426` | `Object.keys(doc.components.schemas).sort()`, exact list | **220 names** | **Tasks 3, 6, 10** — each adds the components its routes register |
| `apps/server/src/routes/openapi.test.ts:429` | `ThreadItem.oneOf` is 3 | 3 | unchanged |
| `apps/server/src/routes/openapi.test.ts:431` | `InboxDecision.oneOf` is 6 | 6 | unchanged — P4a raises no inbox decision |
| `apps/server/src/routes/openapi.test.ts:432` | `ApprovalSubject.oneOf` is 7 | 7 | unchanged |
| `packages/shared/src/domain/claims.test.ts:5-15` | `CLAIMS`, exact sorted set | **27** | **unchanged** — environments are operator-only; no agent reads or writes one |
| `packages/shared/src/domain/claims.test.ts:21,44` | `PRESET_CLAIMS.low_trust_review` is `[]` | `[]` | unchanged |
| `packages/agent-mcp/src/catalog.test.ts:6-11` | `CATALOG.map(t => t.name)`, exact **ordered** names | **34** | unchanged — no new MCP tool |
| `apps/server/src/routes/harnesses.test.ts:19-28` | exact `[kind, status]` pairs in registry order | **8** | unchanged |
| `apps/server/src/routes/harnesses.test.ts:30` | adapter kinds, exact | `["claude_local","codex_local","process","http","fake"]` | unchanged — P4a adds no adapter |
| `apps/server/src/routes/harnesses.test.ts:31` | the `process` adapter's config-field keys, exact | `["command","args","cwd","timeoutSec"]` | **unchanged, and this is a trap** — Task 4 rewires the process adapter to `ctx.exec` and **must not add a config field** for the environment. Where it runs is a property of the agent, not of its harness config. |
| `apps/server/src/adapters/process.test.ts:42` | the preflight check codes, exact | `["command_unresolvable","cwd_invalid"]` | **unchanged** — Task 4 adds no check to `testEnvironment` |
| `apps/server/src/services/harnesses.test.ts:46-52` | exact `[kind, status, adapter]` triples | 5 | unchanged |
| `apps/web/src/components/onboarding/step-connect.test.tsx:72` | the onboarding tile set, exact | `["codex_local","claude_local"]` | unchanged |
| `apps/web/src/components/activity/activity-page.test.tsx:46` | `NAV_ITEMS.map(i => i.id)`, exact ordered ids | **14** | **Task 11** → 15 (`environments`, inserted between `tools` and `secrets`) |
| `apps/web/src/components/agents/agents-page.test.tsx:53` | the hire dialog's radios | 12 | unchanged |
| `apps/server/src/runtime/executor-env.test.ts:22` | `HARNESS_SECRET_KEYS`, exact ordered 6 | 6 | **unchanged, and this is the guard rail** — a provider credential is resolved server-side into the provider call, never into the agent's child environment |
| `apps/server/src/runtime/retries.test.ts:6` | `RETRY_DELAYS_MS` is `[30_000, 30_000]` | 2 | unchanged — Task 10 adds a retryable failure code, not a new delay |
| `apps/server/src/runtime/runs.test.ts:31` | exact activity sequence `["created","run_started","status_changed","run_finished"]` | 4 | **unchanged** — Task 10 writes no task activity |
| `apps/server/src/runtime/executor.test.ts:52` | exact run `invocationSource` sequence | — | unchanged |
| `packages/shared/src/api/agents.test.ts:5` | `AgentHire.parse({})` equals `{ role: "general", status: "active" }` | — | **unchanged, and this is a trap** — **Task 3** adds `environmentId` to `AgentHire` and `AgentPatch` as `.optional()` with **no default**, so an absent key stays absent from the parse output. It is Task 3 and not Task 12 because Task 3's own tests hire with `{ environmentId }`, and `AgentHire` is **not** `.strict()` (verified on `main`), so an unknown key is silently stripped and the test would assert `[agent.id]` against `[]` with no error anywhere. `AgentPatch` **is** `.strict()`, so a patch with an unknown `environmentId` is a 400 rather than a silent strip — louder, but still the wrong task. |
| `packages/shared/src/api/secrets.test.ts:14` | the secret list item's keys, exact | `["key","createdAt","updatedAt"]` | unchanged — Task 3's "paste a value" path calls the existing `secrets.put`, and changes no shape |

**Two notes an implementer needs at 3am.**

1. **The two openapi lists cannot be written from this plan.** A `.meta({ id })` schema becomes a component only when a route references it, so Task 1 adds no component on its own. In each route-adding task, after the routes are registered, run the server suite once: the failing `toEqual` prints the diff. Paste exactly the names it reports into the hardcoded arrays in their sorted position, and **delete nothing** — a name that vanished means a route was lost, not that the list was stale. Each such task's "Run green" step carries its expected path count so a wrong number is caught in the same step.
2. **`NAV_ITEMS` is asserted in exactly one place**, and it is not where you would look: `apps/web/src/components/activity/activity-page.test.tsx:46`. `app-sidebar.test.tsx` checks individual links by name and `command-palette.test.tsx` checks navigation behaviour; neither asserts the full list.

---

## What P4a adds to the existing seams (each item names the task that writes the code)

1. **Blocked reason codes.** `BLOCKED_REASON_CODES` gains exactly one: `environment_unavailable`. It is **not** in `NEEDS_YOU_CODES` — the run retries, and a stall sentence that says "retries at …" is a promise the system keeps, so nothing is owed by the operator until the chain is exhausted and `retry_exhausted` (already in `NEEDS_YOU_CODES`) takes over. `BlockedReasonParams`' doc comment gains `environment` to its list of placeholders (Task 1, Task 10).
2. **Failure codes, in two places and not one.** `FailureCode` (`packages/shared/src/api/runtime.ts`) gains `environment_unavailable`, **and so does `AdapterFailureCode` (`apps/server/src/adapters/contract.ts:27`)**. The second is not optional: `failed()` at `contract.ts:97` takes `AdapterFailureCode`, which on `main` is exactly `adapter_failed | auth_required | provider_quota | transient_upstream | configuration | setup_invalid | max_turns | cancelled`, so Task 10's `failed("environment_unavailable", …)` is a compile error without it. `planRetry` treats the code as retryable alongside `provider_quota` and `transient_upstream`, and `RETRY_CAUSE` in `executor.ts` maps it to the blocked code of the same name (Task 1, Task 10).
3. **Error codes.** `ApiErrorCode` gains `environment_invalid_config` (422 from a provider's `validateConfig`), `environment_unsupported_driver` (422 when an agent is pointed at an environment its harness cannot use) and `environment_lease_unavailable` (502 when a provider will not give a lease to a probe or a run) (Task 1).
4. **The adapter contract.** `AdapterModule` gains `drivers: readonly EnvironmentDriver[]` — what this harness can run under. `AdapterExecutionContext` gains `exec: ExecutionBackend`. `claude_local`, `codex_local` and `http` declare `["local"]`; `process` and `fake` declare `["local", "ssh", "sandbox"]`. `AdapterRegistry` gains nothing (Task 4).
5. **The execution seam.** `apps/server/src/environments/backend.ts` defines `ExecutionBackend`, whose `ExecOutcome` is `SpawnResult` **field for field**, so the local backend is `spawnWithStreams` with no adaptation at all and the refactor in Task 4 is provably behaviour-preserving. `ExecRequest` is `SpawnOptions` plus one field — `timeoutMs`, which `SpawnOptions` has no counterpart for and which only a remote backend enforces — and `SpawnOptions.graceMs` gains `| undefined` so the two are assignable under `exactOptionalPropertyTypes` (Tasks 4, 5, 6).
6. **The agent.** `agents.environmentId` (nullable), surfaced as `Agent.environmentId` and settable on `AgentHire` and `AgentPatch`. Null means "wherever the company's default environment is", which for every company that exists today is the `Local` row Task 3 creates (Tasks 2, 3 — the schema and the service read; Task 12 adds only the 422 driver check and the operator's control).
7. **The company.** Every company gets exactly one `local` environment named `Local` the moment it is created, marked `isDefault`. There is no field to fill and no decision to make; an operator who never opens the Environments page sees no change in behaviour (Task 3).
8. **Runtime phases.** `runtime.registerPhase(name, { everyMs, run })` gets one more: `environment-lease-reaper`, which releases leases past `expiresAt` and retries the teardown of rows left in `pending_cleanup` (Task 10).
9. **The executor.** `createExecutor` gains an `environments` dep. Between `buildContext` and `adapter.execute` it acquires a lease and builds a backend; in the `finally` beside the key revoke it releases the lease. A failure to acquire finalizes the run with `environment_unavailable` instead of reaching the adapter at all (Task 10).
10. **Migration.** `0009_environments_and_sandboxes.sql`, the first after `0008_secrets_and_tool_access.sql` (Task 2).

---

## Where Paperclip's model and ours disagree (ours wins, and why)

Standing rule 1 makes Paperclip's *behaviour* the spec; the shape underneath is ours. Every divergence is recorded so a reviewer can check it against the inventory rather than discover it in the diff.

| Paperclip | Ours | Why |
|---|---|---|
| `environments` is **instance-level** (no `company_id`), listed under `/companies/:companyId/environments` and read by instance admins | company-scoped, like every other table in `hindsight_os` | An instance-level resource needs instance admins, which need real users, which are P6. Company-scoping now means the P6 "share this environment across companies" story is a nullable `company_id`, not a re-parenting migration. The operator sees the same page either way. |
| Sandbox providers are **plugins**, loaded into worker child processes through `@paperclipai/plugin-sdk`, declared by a `PaperclipPluginManifestV1` with `environmentDrivers[]` | first-party modules in `apps/server/src/environments/providers/`, registered in one list | The plugin system — SDK, scaffolder, lifecycle, worker manager, 13 tables — is P6. Building it to hold two first-party providers would be the tail wagging the dog. The *capability declaration* survives verbatim: our `SandboxProviderModule.capabilities` is Paperclip's `SandboxProviderCapabilities` with the same keys, so P6's plugin loader fills in the same record. |
| `EnvironmentDriver` includes a fourth value, `plugin` | three drivers: `local`, `ssh`, `sandbox` | Same reason. Paperclip's own `getEnvironmentCapabilities` reports `plugin: "unsupported"` on every adapter. A value nothing produces is a branch nothing tests. |
| A built-in `fake` sandbox provider, always present in the capability list and always `unsupported` | a `fake` provider **named in `SANDBOX_PROVIDER_KEYS`** but registered only when the registry is built with `includeFake` | Exactly the pattern `createAdapterRegistry` already uses for the fake harness, down to the key list: `DetectedHarnessKind` (`packages/shared/src/api/instance.ts:9`) contains `"fake"` and `harnesses.test.ts:30` asserts it. The key has to be in the list because the create schema, the `environments_provider_known` check constraint, `SandboxProviderModule.key`, the capabilities response and the lease response all narrow to it, and the fake is a provider in every one of those. What `includeFake` controls is whether anything answers to the key: without it, `fieldsFor` finds no module and a create is `422 environment_invalid_config`, which is the same refusal an unregistered real provider gets. A provider that is always listed and never usable is a thing the operator has to learn to ignore; a key that cannot be typed is a compile error. |
| `REMOTE_MANAGED_ADAPTERS`: the CLI harnesses (`claude_local`, `codex_local`, `cursor`, `gemini_local`, …) support `local`/`ssh`/`sandbox`; `process` and `http` support `local` only | inverted for now: `process` supports all three (and so does the test-only `fake`, which uses no backend at all); `claude_local`, `codex_local` and `http` support `local` only | Paperclip's matrix is true **because its sandbox images ship the agent CLIs**. Ours do not exist yet (P4b), so claiming `claude_local` runs in a Modal sandbox would be a capability the product does not have. `process` is the honest one: it runs a command, and a command is a command anywhere there is a shell. **P4b flips this** by shipping the image family and widening the two CLI adapters' `drivers`; the declaration is one array per adapter and no call site moves. |
| An environment config field of `format: "secret-ref"` accepts **either** a pasted value **or** an existing secret reference, and a pasted value is written to the vault on save | identical behaviour, with the stored shape pinned: a `secret-ref` field always persists as `{ "secretKey": "MODAL_TOKEN_ID" }` and never as a value | The behaviour is Paperclip's and it removes a step (no trip to the Secrets page first), which is the only kind of addition standing rule 2 allows. The *key* is derived from the provider and the field (`MODAL_TOKEN_ID`, `K8S_API_TOKEN`), never typed, so it is derived identity and not a name the operator invents. What P4a refuses is Paperclip's looser contract where a config value might be either thing at rest. |
| `environments.name` is globally unique | unique per company | Follows from company scoping. |
| `environment_leases` references `execution_workspace_id` and `heartbeat_run_id` | references `run_id`, `task_id` and `agent_id`; **no workspace column at all** | A nullable FK to a table that does not exist is not a column, it is a comment. P4b adds `execution_workspace_id` when there is something to point at. Paperclip's `on delete set null` on `environment_id` is kept exactly, and for its stated reason: a `pending_cleanup` row is the only durable teardown reference the sweep has. |
| `environment_custom_image_templates`, `environment_custom_image_setup_sessions`, `/environments/:id/custom-image-template` and its five sibling routes | not built | P4b. The capability model declares `templateCapture`, `templateDelete` and `interactiveSetup` and both P4a providers declare them `false`, so the operator surface hides them rather than offering a button that 404s. |
| The `kubernetes` provider's default backend is `sandbox-cr` (kubernetes-sigs/agent-sandbox, alpha CRD), with `batch/v1` Job as the fallback | **only** the `batch/v1` Job backend, over the Kubernetes REST API with `fetch` | The CR backend needs an alpha CRD installed in the operator's cluster and gives multi-command exec through the pod-exec websocket (SPDY, `v4.channel.k8s.io`). The Job backend is Paperclip's own documented stable path, needs nothing installed, is plain REST, and is therefore testable against a recorded transport. The cost is honest and declared: `reusableLeases: false`, and a lease's `exec` creates one Job per call. |
| The `kubernetes` provider also does per-tenant namespaces with quotas, NetworkPolicy and CiliumNetworkPolicy egress, IRSA annotations, image allowlists, per-run Secrets and a RuntimeClass | namespace, image, image pull secrets, CPU/memory, TTL and an activity deadline | The rest is cluster policy the cluster owner sets, and `SANDBOX-REQUIREMENTS.md` is explicit that the provider and the operator own isolation, not the orchestrator. Shipping half of a NetworkPolicy story would read as a boundary control and not be one. |
| The `modal` provider wraps `sandbox.exec` in a script that sources `/etc/profile`, `~/.profile`, `~/.bash_profile`, `~/.bashrc` and `~/.zprofile` before running the command | `sh -c` with no profile sourcing; `env` and `workdir` go to `SandboxExecParams` directly | `modal@0.11.1`'s `SandboxExecParams` takes `env` and `workdir`, so the wrapper exists only to repair PATH mutations that a login profile would make — and `SANDBOX-REQUIREMENTS.md`'s own firm rule is that the sandbox owner supplies a ready PATH and the runtime never sources a profile. Paperclip's wrapper contradicts Paperclip's contract. We keep the contract. |
| `modal` tags are applied with a second `setTags` call after create, because "the create RPC does not take tags directly" | tags are passed in `SandboxCreateParams.tags` | True in the SDK version Paperclip pinned; not true in `modal@0.11.1`, which has `tags` on create (verified below). One round trip fewer and no window where an untagged sandbox exists. |
| `cidrAllowlist`, and a `blockNetwork` toggle beside it | **neither field in P4a** | The rename is real (`0.11.1` calls it `outboundCidrAllowlist`; Paperclip's name no longer compiles) and it is recorded here for P4b, but P4a ships neither field. They are containment controls for a boundary that does not exist yet, and an operator who sets them gets a green probe and a dead run. See the decision below. |
| `supportsReusableLeases: true` for Modal, with `resume` restoring a sandbox by id | **`reusableLeases: false` for both P4a providers**; `resume` exists in the contract and only the fake provider implements it | `modal@0.11.1`'s `client.sandboxes.fromId(id)` is `async fromId(id) { return new Sandbox2(this.#client, id); }` — a local handle constructor with no network call and no error path (`dist/index.js:77255`). There is therefore no verified way in this SDK version to ask "is this sandbox still alive", so a `resume` built on it can never answer null, and a sandbox that hit its timeout or was terminated in the dashboard would be resumed into a dead handle that fails every later run. See the decision below. |
| `supportsReusableLeases` as a legacy flag folded into a nested `sandboxCapabilities.reusableLeases` by `resolveDeclaredSandboxCapabilities` | one field, `capabilities.reusableLeases` | There is no legacy to be compatible with. The compatibility shim is 20 lines of Paperclip answering a question we do not have. |
| Presentation intersects the declaration with "the live worker verified these methods exist" | the declaration is the only source, and a test asserts that a provider declaring `reusableLeases: true` implements `resume` | Our providers are modules in the same process, not workers behind an RPC, so "does this method exist" is a type error, not a runtime fact. The test turns it into a compile-time-adjacent guarantee. |
| `GET /environments/:id/secret-refs` | folded into `GET …/environments/{id}`, whose `config` already shows each `secret-ref` field as `{ secretKey }` | A separate endpoint to list the keys a config already shows is a round trip with no new information. |
| `POST /companies/:companyId/environments/probe-config` for an unsaved draft, with a separate "may this actor read secrets for a draft probe" check | same endpoint, same behaviour; the secret check is the existing vault authorization, unchanged | Paperclip's extra check exists because its environments are instance-level and the probe needs a company to resolve secrets in. Ours are company-scoped, so the company is the path parameter. |
| `enableManagedSandboxOnly`, an instance experimental flag that hides the `local` environment from every reader | not built | Instance settings are P6, and the flag's whole purpose is a hosted deployment this product does not have. |

---

## Library facts verified before writing

- **`modal@0.11.1`** (`npm view modal version`) is the current Node SDK. Package shape: `"main": "dist/index.js"`, `"types": "dist/index.d.ts"`, dual ESM/CJS `exports`, dependencies `cbor-x`, `long`, `nice-grpc`, `protobufjs`, `smol-toml`, `uuid`, **no `engines` field**. Read from `dist/index.d.ts`:
  - `new ModalClient(params?: ModalClientParams)` where `ModalClientParams` has `tokenId?`, `tokenSecret?`, `environment?`, `endpoint?`, `timeoutMs?`, `maxRetries?`, `logger?`. `client.close(): void`.
  - `client.apps.fromName(name, { environment?, createIfMissing? }): Promise<App>`.
  - `client.images.fromRegistry(tag, secret?): Image` (synchronous, returns `Image`, not a promise).
  - `client.sandboxes.create(app, image, params?: SandboxCreateParams): Promise<Sandbox>`.
  - **`client.sandboxes.fromId(sandboxId): Promise<Sandbox>` makes no network call.** Read from `dist/index.js:77255`: `async fromId(id) { return new Sandbox2(this.#client, id); }` — a local handle constructor, with no request and no error path. It does **not** throw `NotFoundError`, and it cannot be used to decide whether a sandbox still exists. Everything that needs that fact is out of P4a (see the `reusableLeases` decision); nothing in the plan may contain an `instanceof NotFoundError` guard around a `fromId` call, because that branch is unreachable and would read as liveness checking that is not happening.
  - `SandboxCreateParams` relevant keys: `timeoutMs`, `idleTimeoutMs`, `workdir`, `command`, `env`, `blockNetwork`, **`outboundCidrAllowlist`** (Paperclip's `cidrAllowlist` is gone), `cpu`, `memoryMiB`, `name`, **`tags`**, `verbose`. P4a passes `workdir`, `timeoutMs`, `idleTimeoutMs` and `tags` and nothing else; the two network keys are verified to exist and are deliberately not used (see the decision below).
  - `Sandbox`: `sandboxId: string`, `exec(command: string[], params?: SandboxExecParams & { mode?: "text" }): Promise<ContainerProcess<string>>`, `terminate(): Promise<void>`, `detach(): void`, `wait(): Promise<number>`, `setTags`, `getTags`, `filesystem`.
  - `SandboxExecParams`: `mode`, `stdout`, `stderr`, **`workdir`**, `timeoutMs`, **`env`**, `secrets`, `pty`.
  - `ContainerProcess<string>`: `stdin: ModalWriteStream<string>`, `stdout: ModalReadStream<string>`, `stderr: ModalReadStream<string>`, `wait(): Promise<number>`. `ModalReadStream` extends `ReadableStream` and adds `readText(): Promise<string>`.
  - Exported error classes used below: `TimeoutError` and `SandboxTimeoutError`, both read by `isModalTimeout`. `NotFoundError` is exported too and **P4a imports it nowhere**: the only place it was reached for was around `fromId`, where it is unreachable.
- **No Kubernetes client library is added.** The `kubernetes` provider speaks the Kubernetes REST API over `fetch`: `POST /apis/batch/v1/namespaces/{ns}/jobs`, `GET /apis/batch/v1/namespaces/{ns}/jobs/{name}`, `GET /api/v1/namespaces/{ns}/pods?labelSelector=job-name%3D{name}`, `GET /api/v1/namespaces/{ns}/pods/{pod}/log`, `DELETE /apis/batch/v1/namespaces/{ns}/jobs/{name}?propagationPolicy=Background`. Authentication is `Authorization: Bearer <ServiceAccount token>`; a custom CA goes to an `undici` `Agent` only when one is configured, and the default path uses global `fetch` with no agent at all. `@kubernetes/client-node@2.0.1` exists and was considered: it is rejected because the only thing it would buy is pod `exec` over a websocket, which the Job backend does not use.
- **`undici`** is already a transitive dependency of Node 24's global `fetch`; the provider imports nothing from it. A custom CA bundle is therefore **not supported in P4a** and the config field says so — an operator with a private CA sets `NODE_EXTRA_CA_CERTS`, which `CHILD_ENV_ALLOWLIST` already passes through and which the server process reads natively.
- **`node:crypto`** is used by nothing new. Provider credentials are read from the existing vault (`apps/server/src/services/secrets.ts`) and handed to the provider in memory.
- **The ssh driver shells out to the system `ssh`.** No library. `ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -i <keyfile> -p <port> <user>@<host> -- <script>`, run through the existing `spawnWithStreams`, so cancellation, process-group kill and stream ordering are the ones P2 already tests.

---

## Test helpers and fixtures P4a writes

Nothing in this list exists on `main`. Each one is written **in full, in the task that first uses it**, in the file named here; a later task imports it and does not redefine it.

| Helper | File | Written in | Also used by |
|---|---|---|---|
| `anEnvironment(ctx, companyId, over?)` | `apps/server/src/test/fixtures.ts` | **Task 3 Step 0** (in full) | Tasks 6, 10, 12 |
| `theLocalEnvironment(ctx, companyId)` | `apps/server/src/test/fixtures.ts` | **Task 3 Step 0** (in full) | Tasks 10, 12 |
| `createFakeProvider()` (the `ctx.fakeProvider` double) | `apps/server/src/test/fake-provider.ts` | **Task 6 Step 0** (in full) | Tasks 10, 12, 13 |
| `aSandboxEnvironment(ctx, companyId, over?)` | `apps/server/src/test/fixtures.ts` | **Task 6 Step 0** (in full) | Tasks 10, 12 |
| `recordedKube(answers)` | `apps/server/src/environments/providers/kubernetes.test.ts` (module scope) | Task 7 Step 0 | — |
| `fakeModal()` (the `ModalTransport` double) | `apps/server/src/environments/providers/modal.test.ts` (module scope) | Task 8 Step 0 | — |
| `anAgentInEnvironment(ctx, companyId, environmentId)` | `apps/server/src/test/fixtures.ts` | **Task 10 Step 0** (in full) | Task 12 |
| `lastRun(ctx, companyId)` | `apps/server/src/test/fixtures.ts` | **Task 10 Step 0** (in full) | — |
| `environment`, `environmentList`, `environmentCapabilities`, `environmentLease`, `probeResult`, `statefulEnvironments` | `apps/web/src/test/fixtures.ts` | **Task 11 Step 0** (in full) | Task 12 |

`expectNoHorizontalOverflow`, `expectOneGradientButton` and `selectOption` already exist in `apps/web/src/test/helpers.tsx` (P5a Task 13). Do not redefine them, and **call them with the signatures they actually have**, verified on `main`:

```ts
// helpers.tsx:13 — takes the element to RENDER (not a container), renders it itself, and must be awaited.
export async function expectNoHorizontalOverflow(ui: ReactElement, opts: { company?: Company | undefined; width?: number; settled?: string }): Promise<void>;
// helpers.tsx:40 — the label names which action is the primary one; it is not optional.
export function expectOneGradientButton(container: HTMLElement, label: string): void;
// helpers.tsx:46 — clicks the labelled trigger, then the option. This is the jsdom helper for `packages/ui`'s
// Radix `Select`; it is NOT Playwright's `selectOption`, which only drives a native <select>. See Task 13.
export async function selectOption(label: string, option: string): Promise<void>;
```

**`apps/web` runs Jest, not Vitest** (`apps/web/package.json`: `"test": "jest"`). Every web test below uses `jest.fn()`; `vi.fn()` is a `ReferenceError` there. Server, shared and db run Vitest, where `vi` is right — and where **nothing is imported from `"vitest"`**: both packages set `globals: true` and both tsconfigs include `vitest/globals`, and all 119 existing test files use the bare globals (verified on the branch point; Task 1 Step 7, finding 12). An `import { describe, expect, it } from "vitest"` compiles but is not the house style, and the blocks below that show one are wrong about this repo.

---

## Decisions

**An environment is a place, and the adapter does not know which place it is.** The whole seam is one interface, `ExecutionBackend`, whose `exec` takes exactly the arguments `spawnWithStreams` takes and returns exactly what it returns. The `local` backend *is* `spawnWithStreams`. The `ssh` backend builds a script and runs `ssh` through `spawnWithStreams`. The `sandbox` backend hands the same script to a provider. An adapter that wants to run something calls `ctx.exec.exec(...)`; it never imports `node:child_process`. This is the design, and everything else in P4a is either the record of a place or the operator's way of making one.

**Only `process` runs off-local in P4a, and that is the honest matrix.** `claude_local` and `codex_local` need their CLI on the PATH of wherever they run, and nothing in P4a puts it there — that is the agent-runtime image family, which is P4b. Declaring them sandbox-capable would be a capability the product does not have, which is the exact failure mode this slice exists to avoid. `http` executes nothing locally, so an environment would change nothing about it and offering one would read as containment while being none. The matrix lives in one place, `AdapterModule.drivers`, is reported by `GET …/environments/capabilities`, and is what the agent-page selector filters on; P4b widens two arrays. The one adapter that is not a product claim is `fake`, which declares all three because it calls the agent API in-process and never touches `ctx.exec` — see Task 4 Step 4 for why that is the honest declaration and not a convenience.

**A provider declares what it supports, and the operator never sees a button for something it cannot do.** `SandboxProviderModule.capabilities` has eight booleans — `savedProbe`, `unsavedProbe`, `runExecution`, `reusableLeases`, `interactiveSetup`, `templateCapture`, `templateDelete`, `loginTerminal` — plus `configSchema()`. `GET /api/v1/companies/{companyId}/environments/capabilities` composes the driver list, the per-adapter driver support, and one `SandboxProviderCapability` record per registered provider. Four of the eight are `false` for both P4a providers and exist so the UI hides the four P4b surfaces rather than offering them. **A declaration is a promise with a test behind it**: `providers.test.ts` asserts that every provider declaring `reusableLeases: true` implements `resume`, and that every provider declaring `runExecution: true` implements `exec`. The limit of that test is worth stating, because a review found it: it checks a method **exists**, which a `resume` that can never answer null and a `destroy` that throws on something already gone would both pass. So two things sit beside it. The declaration is only made when the code behind it can keep it — which is why both P4a providers declare `reusableLeases: false` — and `destroyOnMissing` makes the one behaviour the reaper branches on a declared value with a per-provider test against a faked transport, rather than an assumption shared by three files.

**A lease is a row first and a sandbox second — and the row carries everything the teardown needs.** The row is written `pending` before the provider is called, updated to `active` with the provider's lease id, and set `released` on a clean release. If the provider throws *after* creating something, the row is set `pending_cleanup` with whatever provider metadata the call did return, and the `environment-lease-reaper` phase retries the teardown from that row. This is Paperclip's reason for `on delete set null` on `environment_id` and it is kept verbatim: a `pending_cleanup` row is the only durable reference to a sandbox the operator is paying for, so deleting the environment must not delete it.

**And "the row survives" is not enough, which is the part Paperclip's model leaves implicit and this plan makes explicit.** A reaper needs a `ProviderContext`, and a `ProviderContext` needs the provider key, the environment's **name**, its **config** and the **credentials** resolved from that config. All four live on the environment row, and after `on delete set null` the `environment_id` is null and three of them are gone — so the reaper would hold a lease it exists to tear down and have nothing to call the provider with. The row therefore **snapshots them at acquire time**: `provider` (already planned), plus two new columns, `environment_name` and `provider_config`. The snapshot is safe to take because a stored config is already **keys and scalars only** — a `secret` field is `{"secretKey":"MODAL_TOKEN_ID"}` and never a value, enforced by `normalizeConfig` and by the create route's 422 — and a vault entry is company-scoped and outlives the environment, so the reaper re-resolves the credential from the key at teardown time exactly as `acquire` did. `ProviderContext.environmentId` becomes `string | null` for the same reason: a reaper context for a deleted environment has no id, and nothing a provider does at teardown needs one (labels and tags are set at create). The test that proves it is the one that **deletes and then reaps in the same test** — the two existing tests each did only half, and between them they hid this.

**Both P4a providers declare `reusableLeases: false`, including Modal, because this SDK version gives us no way to tell a live sandbox from a dead one.** Modal sandboxes do outlive a single command, so `reusableLeases: true` is the obviously right declaration — and it is the wrong one to make here. `resume(ctx, id)`'s contract is "returns null when the thing is gone", and the only handle the SDK offers is `client.sandboxes.fromId(id)`, which at `0.11.1` is `async fromId(id) { return new Sandbox2(this.#client, id); }`: a local constructor, no request, no error path (verified in Library facts). Built on that, `resume` can never return null, the fall-through to `acquire` is unreachable, and a sandbox that hit its `sandboxTimeoutMs` or was terminated in the dashboard is "resumed" into a dead handle whose every `exec` comes back `startFailure`, run after run, with nothing that recovers. The test that looked like it proved otherwise passed only because the fake transport has a `missing` set the real one has no equivalent of — a double proving a behaviour the thing it doubles does not have, which is the worst kind of green.

The alternatives were weighed and rejected for P4a. Racing `fromId(id).wait()` against a short timeout does distinguish the two states (a finished sandbox resolves with an exit code; a running one never does), but it is a subtle inversion no fake can prove and it costs the timeout on every happy-path resume. A tag-filtered `client.sandboxes.list(...)` would be the clean answer, but it is **not** in the facts verified against `dist/index.d.ts`, and this plan does not write code against an API it has not read.

So: `modal.capabilities.reusableLeases` is `false`, the module has **no `resume`**, `release` always terminates, and `ModalTransport` loses `findSandbox` and `detach` because nothing calls them. The `reuseLease` config field goes with them — a toggle for a capability the provider does not declare is a field that does nothing. What this costs is one sandbox start per run, which is declared in `docs/environments/modal.md` next to what it would have saved. What it keeps is the thing this slice exists for: **a provider that declares a capability it cannot deliver is worse than one that declares none**, because the second disappoints at the point of choosing and the first fails at the point of working. The capability model stays load-bearing and stays tested: the **fake** provider's `reusableLeases` is mutable, Task 10 flips it and asserts that `resume` starts and stops being called, and `providers.test.ts` still asserts `typeof provider.resume === "function"` if and only if the provider declares it. P4b, which brings the workspace that makes a reused sandbox worth having, is also where the liveness question gets answered — and Task 9's live test is where the fact needed to answer it is recorded, by proving that a released sandbox really is gone.

**Network containment is not a checkbox we can honour in P4a, so it is not a checkbox.** Modal's `blockNetwork` and `outboundCidrAllowlist` are both real and both verified, and neither ships. The reason is the one the plan already gives for refusing half a Kubernetes `NetworkPolicy` story: a control that *looks* like a boundary and is not one is worse than no control. Concretely, the two fields are validated only against each other — the plan's own test was "refuses an allowlist combined with a block" and nothing else — so an operator can set either one to a value that kills every run while the probe, which is `sh -c 'printf hos-probe'` and makes no outbound call, still answers green. Making the probe honest would mean giving it an outbound call to `config.publicUrl`, which asserts a boundary P4a has not built: **nothing inside a P4a sandbox calls the HOS API** (see Deliberately out of scope), so there is no egress requirement to state and no allowlist entry to tell the operator to add. The honest sequence is that egress controls arrive in P4b beside the in-sandbox bridge, when there is traffic to allow, a CIDR worth naming, and a probe that can fail when the allowlist is wrong. Until then the sandbox's network is the provider's default and the account owner's business, which is exactly what `SANDBOX-REQUIREMENTS.md` says isolation is.

**A failed lease is a retry, not a question.** The run finalizes with `FailureCode.environment_unavailable`, `planRetry` treats it like `transient_upstream` (two retries, 30 s apart), and the task's sentence says so: *"{environment} did not start for {agent}; the run retries at {retryAt}."* It is deliberately not in `NEEDS_YOU_CODES`: the system is still trying, and standing rule "a stall sentence is a promise" means the inbox may not ask until it has stopped. When the chain is exhausted the existing `retry_exhausted` sentence takes over and that one *is* a question. The provider's actual error — an HTTP status, an errno, a Modal message — goes on `environment_leases.failureReason` and on the probe result, which is where an operator who wants it looks, exactly as P5a put a slot's errno on the slot row and not in the agent's sentence.

**Every company has a `Local` environment and nobody had to make it.** `ensureLocalEnvironment(companyId)` runs inside company creation, in the same transaction, and is idempotent. It is marked `isDefault`. An agent with `environmentId: null` runs in the company's default environment, which for every company that exists today is that row, which is the local backend, which is `spawnWithStreams`, which is what happens now. **A company that never opens the Environments page sees no behaviour change at all**, and no field was added to any form to achieve that.

**A `secret-ref` config field is stored as a key, and the form may still take a value.** `EnvironmentConfigField` has a `kind` of `"secret"`, and the stored config value for such a field is always `{ "secretKey": "MODAL_TOKEN_ID" }`. The create form offers two things: pick a key the vault already has, or paste a value — and pasting `PUT`s it to `/companies/{id}/secrets/{key}` under a key **derived from the provider and the field**, never typed. The server refuses a `secret` field whose value is anything but `{ secretKey }` with `422 environment_invalid_config`, so a pasted value can never come to rest in `environments.config`. The resolver turns keys into values at probe time and at acquire time and nowhere else, and the resolved map is passed to the provider in memory.

**The low-trust sandbox gate stays exactly where P5a left it, and here is why.** P5a's `trust.assertCanBindConnection` refuses to bind a write or side-effect tool connection to a `low_trust_review` agent in one sentence, and the roadmap says "when P4 lands the sandbox gate replaces its body and no call site moves." **P4a is not that moment, and pretending it is would make the product less safe, not more.** The reason is structural: in this product a tool call runs **in the server process** — the agent asks over `POST /api/v1/agents/me/tools/{name}/call` and the server resolves the credential and makes the upstream call. Putting the *agent* in a Modal sandbox changes nothing about that path; the write still leaves from the server, with the server's network and the server's credential. A sandbox contains an agent's own process: its filesystem, its shell, its egress. Those are only an authority worth containing once the agent has a **workspace** to write into and a **bridge** to call back through — Paperclip's two boundary surfaces, both of which are P4b. So:

- `trust.assertCanBindConnection` keeps its body, its sentence, and its comment, with the comment's "when P4 lands" corrected to "when P4b lands" and one line saying what the gate will actually read.
- **Task 12 adds a regression test** that an agent on `low_trust_review` whose `environmentId` points at a `sandbox` environment is **still** refused a write connection, with the same sentence and the same `403 low_trust_write_tool`. Its title says **configured** and not "working", because it never probes the environment or runs anything in it — and that is the right scope, not a gap: the claim being tested is about the *path a write takes*, which the sandbox is not on whether or not it answers. A title promising a working sandbox would be a promise the test does not keep, which is the failure mode this whole slice is about. The test exists because the next person to read that comment will see environments on `main` and reach for the obvious change; the test tells them, in the only language that cannot be ignored, that the sandbox is not the thing that makes the write safe.
- The genuine progress P4a makes toward it is that the gate now has something real to read: an agent has an environment, an environment has a driver, and a driver has a provider with declared capabilities. P4b writes the condition; P4a makes the condition expressible.

**No agent can see an environment.** There is no claim, no MCP tool, and no entry in `AGENT_ALLOWLIST`. Where work runs is the operator's decision about the operator's machines and the operator's cloud account, and an agent that could read a Modal token id could put it in a comment. `agent-surface.test.ts`'s live-route sweep proves the new routes are closed without anyone adding a line.

**One page, in the product's own words.** `/c/[slug]/environments` lists environments with their driver, provider, status and last probe; the detail panel shows the config (keys, never values), the probe button, and the open leases. "Driver" is the word Paperclip uses and the word the UI uses — the alternatives ("runner", "placement") are names we would be inventing. The sentence an operator reads after a failed probe comes from `en.json` keyed by a `{code, params}` pair the server returns; the raw provider message is shown under a "What the provider said" disclosure, verbatim and unparsed, because inventing a nicer sentence for `ImagePullBackOff` would be composing on the server's behalf.

---

## File structure for this sub-project

```
packages/shared/src/
  api/environments.ts              (new) Environment, EnvironmentCreate/Patch, EnvironmentLease, probe + capability shapes
  api/environments.test.ts         (new)
  api/blockers.ts                  + environment_unavailable
  api/runtime.ts                   + FailureCode.environment_unavailable
  api/errors.ts                    + 3 ApiErrorCode values
  api/agents.ts                    + Agent.environmentId, AgentHire.environmentId, AgentPatch.environmentId
  domain/environments.ts           (new) ENVIRONMENT_DRIVERS, SANDBOX_PROVIDER_KEYS, getEnvironmentCapabilities — NO node import
  domain/environments.test.ts      (new)
  index.ts                         + the two new modules
packages/db/src/
  schema.ts                        + 2 tables, + agents.environment_id
  migrate.test.ts                  + 2 names in EXPECTED_TABLES
packages/db/
  migrations/0009_environments_and_sandboxes.sql   generated by drizzle-kit, then hand-edited
  migrations/meta/0009_snapshot.json               (new) generated with it — without this the drift probe fails
  migrations/meta/_journal.json                    + the 0009 entry — without this the migrator never applies 0009
apps/server/src/
  environments/backend.ts          (new) ExecutionBackend, ExecRequest, ExecOutcome
  environments/local.ts            (new) the local backend (spawnWithStreams)
  environments/ssh.ts              (new) the ssh backend
  environments/shell.ts            (new) shellQuote, buildRemoteScript — shared by ssh and both providers
  environments/sandbox.ts          (new) the sandbox backend (provider-backed)
  environments/contract.ts         (new) SandboxProviderModule, ProviderContext, ProviderLease
  environments/registry.ts         (new) createProviderRegistry
  environments/providers/kubernetes.ts, kubernetes.test.ts
  environments/providers/modal.ts, modal.test.ts, modal-transport.ts
  environments/providers/fake.ts
  environments/providers.test.ts   (new) the declaration-is-a-promise tests
  services/environments.ts         (new) CRUD, ensureLocal, probe, resolveConfig, acquire/release, reapLeases
  services/sentences.ts            + 3 messages
  repos/environments.ts, environment-leases.ts
  routes/environments.ts           (new)
  adapters/contract.ts             + drivers, + ctx.exec, + AdapterFailureCode.environment_unavailable
  adapters/spawn.ts                SpawnOptions.graceMs gains `| undefined` (exactOptionalPropertyTypes)
  adapters/{claude-local,codex-local,http,fake,process}  + drivers
  adapters/process.ts              through ctx.exec
  test/harness.ts                  + ctx.fakeProvider, + deps.providers wired like deps.registry
  runtime/executor.ts              + acquire/release + the new failure code
  runtime/retries.ts               + environment_unavailable retryable
  app.ts                           + the routes, the service, the phase
  test/fake-provider.ts            (new)
  routes/environments-live-modal.test.ts  (new, skipped unless HOS_LIVE_MODAL=1)
apps/web/src/
  messages/en.json                 + environments.*, blocked.environment_unavailable, nav.environments
  components/nav-items.ts          + environments
  lib/api/environments.ts          (new)
  components/environments/*        page, create dialog, config form, probe panel, leases table
  components/agents/where-it-runs.tsx
  app/[locale]/c/[slug]/environments/page.tsx
apps/web/
  e2e/environments.spec.ts         (playwright.config.ts sets testDir: "./e2e")
```

---

### Task 1: Shared contracts — drivers, providers, the capability model, and every P4a schema

Everything the server, the web app and the tests agree on, in one commit, with no node builtin anywhere near it. `packages/shared` ships raw TypeScript and is in Next's `transpilePackages`, so a `node:*` import in the barrel is a `node:*` import in the browser bundle. Nothing in this task needs one.

**Files:**
- Create: `packages/shared/src/api/environments.ts`, `packages/shared/src/api/environments.test.ts`, `packages/shared/src/domain/environments.ts`, `packages/shared/src/domain/environments.test.ts`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/api/blockers.ts`, `packages/shared/src/api/runtime.ts`, `packages/shared/src/api/errors.ts`, `apps/web/src/messages/en.json`, `apps/server/src/services/sentences.ts`, `apps/server/src/adapters/contract.ts` (the `AdapterFailureCode` half of the failure code — see Step 5)
- **Modify, because this commit adds a blocked reason code:** `packages/shared/src/api/blockers.test.ts` (the exact ordered list)
- Test: the two new `.test.ts` files above, plus `apps/web/src/lib/blocked-reason.test.ts` (runs green only once `en.json` has the sentence)

- [ ] **Step 0: Re-measure the baseline and re-grep the exact-equality table**

```bash
pnpm -r test 2>&1 | grep -E "Tests +[0-9]"
rg -n "EXPECTED_TABLES = \[" -A 14 packages/db/src/migrate.test.ts | head -20
rg -n "expect\(Object.keys\(doc.paths\).sort\(\)\)" apps/server/src/routes/openapi.test.ts
rg -n "expect\(BLOCKED_REASON_CODES\)" packages/shared/src/api/blockers.test.ts
rg -n "NAV_ITEMS.map" apps/web/src/components/activity/activity-page.test.tsx
rg -n "withDetail\).toEqual" apps/web/src/lib/blocked-reason.test.ts
```

Write the nine package counts and the five list sizes at the top of your working notes. Every "Expected" below is a delta against them. If a number differs from the plan's table, the plan's table is stale and yours is right — but check that you are on the branch point before you believe it.

- [ ] **Step 1: Write the failing tests**

`packages/shared/src/domain/environments.test.ts`:

```ts
import {
  ENVIRONMENT_DRIVERS,
  SANDBOX_PROVIDER_KEYS,
  getEnvironmentCapabilities,
  isDriverSupportedForHarness,
} from "./environments";

/** The declaration a provider makes; the server fills these in from its registry, the web reads them back. */
const kubernetes = {
  key: "kubernetes" as const,
  displayName: "Kubernetes",
  description: "Runs each command as a Job in a namespace you already have.",
  capabilities: {
    savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false,
    interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false,
  },
  configFields: [],
};
const modal = {
  ...kubernetes,
  key: "modal" as const,
  displayName: "Modal",
  description: "Starts a Modal sandbox.",
  capabilities: { ...kubernetes.capabilities, reusableLeases: true },
};

describe("environment drivers", () => {
  it("names exactly three drivers, in the order the picker shows them", () => {
    expect(ENVIRONMENT_DRIVERS).toEqual(["local", "ssh", "sandbox"]);
  });

  it("names the two providers P4a ships plus the fake, exactly as the harness kinds do", () => {
    // `fake` is a key like any other — the create schema, the check constraint, the capabilities response and the
    // lease response all narrow to this list, and the fake appears in every one of them under HOS_FAKE_ADAPTER=1.
    // `DetectedHarnessKind` does the same for harnesses and `harnesses.test.ts:30` asserts it.
    expect(SANDBOX_PROVIDER_KEYS).toEqual(["kubernetes", "modal", "fake"]);
  });

  it("a harness supports a driver only when it says so", () => {
    expect(isDriverSupportedForHarness(["local", "ssh", "sandbox"], "sandbox")).toBe(true);
    expect(isDriverSupportedForHarness(["local"], "sandbox")).toBe(false);
    expect(isDriverSupportedForHarness(["local"], "local")).toBe(true);
  });
});

describe("getEnvironmentCapabilities", () => {
  const capabilities = getEnvironmentCapabilities({
    harnesses: [
      { kind: "process", drivers: ["local", "ssh", "sandbox"] },
      { kind: "claude_local", drivers: ["local"] },
      { kind: "http", drivers: ["local"] },
    ],
    providers: [kubernetes, modal],
  });

  it("reports every driver as available at the instance level", () => {
    expect(capabilities.drivers).toEqual(["local", "ssh", "sandbox"]);
  });

  it("reports per-harness driver support, so the agent page can filter", () => {
    expect(capabilities.harnesses).toEqual([
      { kind: "process", drivers: { local: "supported", ssh: "supported", sandbox: "supported" } },
      { kind: "claude_local", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
      { kind: "http", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
    ]);
  });

  it("carries each provider's own declaration rather than assuming providers are alike", () => {
    expect(capabilities.providers.map((p) => [p.key, p.capabilities.reusableLeases])).toEqual([
      ["kubernetes", false],
      ["modal", true],
    ]);
  });

  it("answers an empty provider list without inventing one", () => {
    expect(getEnvironmentCapabilities({ harnesses: [], providers: [] }).providers).toEqual([]);
  });
});
```

`packages/shared/src/api/environments.test.ts`:

```ts
import { EnvironmentConfigValue, EnvironmentCreate, EnvironmentPatch, SecretRef } from "./environments";

describe("EnvironmentCreate", () => {
  it("a local environment needs a name and nothing else", () => {
    expect(EnvironmentCreate.parse({ name: "Laptop", driver: "local" })).toEqual({
      name: "Laptop", driver: "local", description: "", provider: null, config: {}, envVars: {},
    });
  });

  it("a sandbox environment without a provider is refused", () => {
    expect(EnvironmentCreate.safeParse({ name: "Cloud", driver: "sandbox" }).success).toBe(false);
  });

  it("a non-sandbox environment carrying a provider is refused", () => {
    expect(EnvironmentCreate.safeParse({ name: "Box", driver: "ssh", provider: "modal" }).success).toBe(false);
  });

  it("a secret reference is a key and never a value", () => {
    expect(SecretRef.parse({ secretKey: "MODAL_TOKEN_ID" })).toEqual({ secretKey: "MODAL_TOKEN_ID" });
    expect(SecretRef.safeParse({ secretKey: "" }).success).toBe(false);
    expect(SecretRef.safeParse("ak-live-abcdef").success).toBe(false);
  });

  it("a config value is a scalar, a list of strings, or a secret reference — nothing else", () => {
    expect(EnvironmentConfigValue.safeParse("node:24").success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(3_600_000).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(true).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse(["10.0.0.0/8"]).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse({ secretKey: "MODAL_TOKEN_ID" }).success).toBe(true);
    expect(EnvironmentConfigValue.safeParse({ token: "ak-live-abcdef" }).success).toBe(false);
  });

  it("a patch carries only what was sent", () => {
    expect(EnvironmentPatch.parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
  });
});
```

Add to `packages/shared/src/api/blockers.test.ts` — the existing `toEqual` at line 5 gains one entry. Put `environment_unavailable` immediately after `upstream_error`, where the runtime-cause codes live, and make the same move in `BLOCKED_REASON_CODES` itself so the two stay in step.

- [ ] **Step 2: Run them and watch them fail**

```bash
pnpm --filter @hindsight-os/shared test
```

- [ ] **Step 3: `packages/shared/src/domain/environments.ts`**

```ts
/**
 * The environment model's vocabulary, shared by the server's registry and the operator's page. No node builtin is
 * imported here and none may be: this module is re-exported from the barrel, which 110 files under apps/web import.
 */
export const ENVIRONMENT_DRIVERS = ["local", "ssh", "sandbox"] as const;
export type EnvironmentDriver = (typeof ENVIRONMENT_DRIVERS)[number];

/**
 * Every provider key the system can name. P4b appends; nothing here is ordinal.
 *
 * `fake` is in the list for the same reason `"fake"` is in `DetectedHarnessKind`: the key is a type that the create
 * schema, the `environments_provider_known` check constraint, `SandboxProviderModule.key`, the capabilities
 * response and the lease response all narrow to, and the fake provider appears in all five under
 * `HOS_FAKE_ADAPTER=1`. Being in this list is not being registered: `createProviderRegistry` adds the fake module
 * only when asked, and a create naming a key with no registered module is `422 environment_invalid_config`.
 */
export const SANDBOX_PROVIDER_KEYS = ["kubernetes", "modal", "fake"] as const;
export type SandboxProviderKey = (typeof SANDBOX_PROVIDER_KEYS)[number];

/**
 * What a provider says it can do. Four of these are false for both P4a providers and exist so the operator's page
 * hides a surface rather than offering a button that 404s:
 *  - interactiveSetup / templateCapture / templateDelete: custom images and setup sessions (P4b)
 *  - loginTerminal: signing a CLI in inside a sandbox (P4b, with the agent-runtime images)
 * `reusableLeases` is the one that changes behaviour today: false means a lease is torn down at the end of every
 * run and `resume` is never called.
 */
export interface SandboxProviderCapabilities {
  savedProbe: boolean;
  unsavedProbe: boolean;
  runExecution: boolean;
  reusableLeases: boolean;
  interactiveSetup: boolean;
  templateCapture: boolean;
  templateDelete: boolean;
  loginTerminal: boolean;
}

export type EnvironmentSupport = "supported" | "unsupported";

export interface HarnessDriverSupport {
  kind: string;
  drivers: Record<EnvironmentDriver, EnvironmentSupport>;
}

/** One field of a provider's configuration form. `kind: "secret"` stores a vault key and never a value. */
export interface EnvironmentConfigField {
  key: string;
  label: string;
  kind: "text" | "number" | "boolean" | "stringList" | "secret";
  required: boolean;
  hint?: string | undefined;
  placeholder?: string | undefined;
  /** For `kind: "secret"`: the vault key a pasted value is stored under. Derived, never typed by the operator. */
  derivedSecretKey?: string | undefined;
  default?: string | number | boolean | undefined;
}

export interface SandboxProviderDeclaration {
  key: SandboxProviderKey;
  displayName: string;
  description: string;
  capabilities: SandboxProviderCapabilities;
  configFields: EnvironmentConfigField[];
}

export interface EnvironmentCapabilities {
  drivers: readonly EnvironmentDriver[];
  harnesses: HarnessDriverSupport[];
  providers: SandboxProviderDeclaration[];
}

export function isDriverSupportedForHarness(drivers: readonly string[], driver: string): boolean {
  return drivers.includes(driver);
}

/**
 * The whole capability answer, composed from what the adapter registry and the provider registry declare. Pure:
 * the server passes in what it has, the web renders what comes back, and the same function is testable with neither.
 */
export function getEnvironmentCapabilities(input: {
  harnesses: readonly { kind: string; drivers: readonly string[] }[];
  providers: readonly SandboxProviderDeclaration[];
}): EnvironmentCapabilities {
  return {
    drivers: ENVIRONMENT_DRIVERS,
    harnesses: input.harnesses.map((h) => ({
      kind: h.kind,
      drivers: {
        local: isDriverSupportedForHarness(h.drivers, "local") ? "supported" : "unsupported",
        ssh: isDriverSupportedForHarness(h.drivers, "ssh") ? "supported" : "unsupported",
        sandbox: isDriverSupportedForHarness(h.drivers, "sandbox") ? "supported" : "unsupported",
      },
    })),
    providers: [...input.providers],
  };
}
```

- [ ] **Step 4: `packages/shared/src/api/environments.ts`**

The Zod surface. Every schema that a route returns carries `.meta({ id })`; the ones that are only request bodies do too, because `@hono/zod-openapi` registers a body schema as a component as well.

```ts
import { z } from "zod";
import { ENVIRONMENT_DRIVERS, SANDBOX_PROVIDER_KEYS } from "../domain/environments";

// The four `Schema` suffixes are not decoration: `domain/environments.ts` exports a *type* of each unsuffixed
// name and the barrel star-exports both modules, which is TS2308 even when one side is a type (Step 7, finding 1).
// Same move as `ToolRiskLevelSchema` beside `ToolRiskLevel`. The OpenAPI component ids stay unsuffixed.
export const EnvironmentDriverSchema = z.enum(ENVIRONMENT_DRIVERS);
export const SandboxProviderKeySchema = z.enum(SANDBOX_PROVIDER_KEYS);
export const EnvironmentStatus = z.enum(["active", "disabled"]);

/**
 * A credential in an environment's config, at rest. It is a vault key and only a vault key: no endpoint returns a
 * value, so there is nothing here for one to be returned in. The create form may still take a pasted value — it
 * stores it in the vault first and sends the key.
 */
export const SecretRef = z.object({ secretKey: z.string().min(1).max(200) }).strict().meta({ id: "SecretRef" });
export type SecretRef = z.infer<typeof SecretRef>;

export const EnvironmentConfigValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), SecretRef]);
export const EnvironmentConfig = z.record(z.string(), EnvironmentConfigValue);

const EnvironmentName = z.string().min(2).max(120);
const EnvironmentDescription = z.string().max(2000);
const EnvironmentVars = z.record(z.string(), z.string());

const base = {
  name: EnvironmentName,
  description: EnvironmentDescription.default(""),
  driver: EnvironmentDriverSchema,
  provider: SandboxProviderKeySchema.nullable().default(null),
  config: EnvironmentConfig.default({}),
  /** Extra environment variables every command in this environment gets. Never a credential; those are config. */
  envVars: EnvironmentVars.default({}),
};

/** A sandbox needs a provider and nothing else may carry one — the same rule the database's check constraint states. */
const providerMatchesDriver = (v: { driver: string; provider: string | null }, ctx: z.RefinementCtx): void => {
  if (v.driver === "sandbox" && v.provider === null) ctx.addIssue({ code: "custom", path: ["provider"], message: "A sandbox environment needs a provider." });
  if (v.driver !== "sandbox" && v.provider !== null) ctx.addIssue({ code: "custom", path: ["provider"], message: "Only a sandbox environment has a provider." });
};

export const EnvironmentCreate = z.object(base).superRefine(providerMatchesDriver).meta({ id: "EnvironmentCreate" });
export type EnvironmentCreate = z.infer<typeof EnvironmentCreate>;

/**
 * Every member is spelled **without** its default. `.partial()` makes a key optional but leaves a `ZodDefault`
 * underneath, so `base.description` here would turn `{ name }` into a patch that also blanks the description —
 * and would fail this task's own "a patch carries only what was sent" test (Step 7, finding 2).
 */
export const EnvironmentPatch = z
  .object({ name: EnvironmentName, description: EnvironmentDescription, status: EnvironmentStatus, config: EnvironmentConfig, envVars: EnvironmentVars, isDefault: z.boolean() })
  .partial()
  .meta({ id: "EnvironmentPatch" });
export type EnvironmentPatch = z.infer<typeof EnvironmentPatch>;

export const EnvironmentProbeResult = z
  .object({
    ok: z.boolean(),
    /** A `{code, params}` pair the web renders from en.json. The server composes no operator sentence. */
    code: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number()])),
    /** What the provider actually said, verbatim, for the "What the provider said" disclosure. Never a credential. */
    providerMessage: z.string().nullable(),
    durationMs: z.number().int().nonnegative(),
    at: z.iso.datetime(),
  })
  .meta({ id: "EnvironmentProbeResult" });
export type EnvironmentProbeResult = z.infer<typeof EnvironmentProbeResult>;

export const Environment = z
  .object({
    id: z.uuid(),
    companyId: z.uuid(),
    name: z.string(),
    description: z.string(),
    driver: EnvironmentDriverSchema,
    provider: SandboxProviderKeySchema.nullable(),
    status: EnvironmentStatus,
    isDefault: z.boolean(),
    config: EnvironmentConfig,
    envVars: z.record(z.string(), z.string()),
    lastProbe: EnvironmentProbeResult.nullable(),
    activeLeases: z.number().int().nonnegative(),
    agentCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Environment" });
export type Environment = z.infer<typeof Environment>;

export const EnvironmentList = z.object({ items: z.array(Environment) }).meta({ id: "EnvironmentList" });

/** What deleting an environment would take with it, so the confirm says a number rather than a warning. */
export const EnvironmentDeleteImpact = z
  .object({ agents: z.array(z.object({ id: z.uuid(), name: z.string() })), activeLeases: z.number().int().nonnegative(), isDefault: z.boolean() })
  .meta({ id: "EnvironmentDeleteImpact" });

export const EnvironmentProbeConfig = z
  .object({ name: z.string().max(120).optional(), driver: EnvironmentDriverSchema, provider: SandboxProviderKeySchema.nullable().default(null), config: EnvironmentConfig.default({}) })
  .superRefine(providerMatchesDriver)
  .meta({ id: "EnvironmentProbeConfig" });

export const EnvironmentLeaseStatus = z.enum(["pending", "active", "released", "failed", "pending_cleanup"]);

export const EnvironmentLease = z
  .object({
    id: z.uuid(),
    environmentId: z.uuid().nullable(),
    environmentName: z.string().nullable(),
    agentId: z.uuid().nullable(),
    taskId: z.uuid().nullable(),
    runId: z.uuid().nullable(),
    status: EnvironmentLeaseStatus,
    leasePolicy: z.enum(["ephemeral", "reusable"]),
    provider: SandboxProviderKeySchema.nullable(),
    /** The provider's own id for the thing it made: a Modal sandbox id, a Kubernetes Job name. Not a secret. */
    providerLeaseId: z.string().nullable(),
    failureReason: z.string().nullable(),
    acquiredAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    releasedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "EnvironmentLease" });
export type EnvironmentLease = z.infer<typeof EnvironmentLease>;

export const EnvironmentLeaseList = z.object({ items: z.array(EnvironmentLease) }).meta({ id: "EnvironmentLeaseList" });

const ProviderCapabilities = z
  .object({
    savedProbe: z.boolean(), unsavedProbe: z.boolean(), runExecution: z.boolean(), reusableLeases: z.boolean(),
    interactiveSetup: z.boolean(), templateCapture: z.boolean(), templateDelete: z.boolean(), loginTerminal: z.boolean(),
  })
  .meta({ id: "SandboxProviderCapabilities" });

const ConfigField = z
  .object({
    key: z.string(), label: z.string(),
    kind: z.enum(["text", "number", "boolean", "stringList", "secret"]),
    required: z.boolean(),
    hint: z.string().optional(), placeholder: z.string().optional(),
    derivedSecretKey: z.string().optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .meta({ id: "EnvironmentConfigField" });

export const SandboxProviderDeclarationSchema = z
  .object({ key: SandboxProviderKeySchema, displayName: z.string(), description: z.string(), capabilities: ProviderCapabilities, configFields: z.array(ConfigField) })
  .meta({ id: "SandboxProviderDeclaration" });

export const EnvironmentCapabilitiesSchema = z
  .object({
    drivers: z.array(EnvironmentDriverSchema),
    harnesses: z.array(z.object({ kind: z.string(), drivers: z.record(EnvironmentDriverSchema, z.enum(["supported", "unsupported"])) })),
    providers: z.array(SandboxProviderDeclarationSchema),
  })
  .meta({ id: "EnvironmentCapabilities" });
```

- [ ] **Step 5: The four existing enums, and the sentence**

1. `packages/shared/src/api/blockers.ts`: add `"environment_unavailable"` to `BLOCKED_REASON_CODES` right after `"upstream_error"`. **Do not add it to `NEEDS_YOU_CODES`** — the run retries, and the sentence says so. Extend the `BlockedReasonParams` doc comment's placeholder list with `environment`.
2. `packages/shared/src/api/runtime.ts`: add `"environment_unavailable"` to `FailureCode`, after `"transient_upstream"`.
3. **`apps/server/src/adapters/contract.ts:27`: add `"environment_unavailable"` to `AdapterFailureCode`, after `"transient_upstream"`.** This is the one line in this task that is not in `packages/shared`, and it is here rather than in Task 10 because leaving it out makes Task 10's very first edit a compile error that reads like a typo. `AdapterFailureCode` is a **different, narrower** union from the shared `FailureCode` — on `main` it is `adapter_failed | auth_required | provider_quota | transient_upstream | configuration | setup_invalid | max_turns | cancelled`, with no `deadline`, `orphaned` or `watchdog_killed`, because those three are the runtime's verdicts and never an adapter's. `failed()` at `contract.ts:97` takes this union, and Task 10 calls `failed("environment_unavailable", …)`.

   The honesty question it raises is worth answering in the comment, because "the adapter never produced this" is true: the code goes in the adapter union not because an adapter raises it but because `failed()` is the only constructor for a `FinalizeResult` and the executor uses it for a failure that happened **instead of** reaching the adapter. Write that down:

   ```ts
   /**
    * What an adapter can report, plus one the executor reports on an adapter's behalf: `environment_unavailable`
    * is raised before `adapter.execute` is ever called, when the place the run was given will not answer. It is
    * here because `failed()` is the only way to build a `FinalizeResult`, and building that literal by hand at the
    * one call site would be a second shape of the same thing.
    */
   export type AdapterFailureCode = … | "environment_unavailable";
   ```
4. `packages/shared/src/api/errors.ts`: add three codes with the comment style the file already uses.

```ts
  // P4a. `DomainError`'s first parameter is this enum, so a code missing here is a compile error at the throw.
  "environment_invalid_config",     // 422: a provider's validateConfig refused, or a secret field held a value
  "environment_unsupported_driver", // 422: an agent pointed at an environment its harness cannot run under
  "environment_lease_unavailable",  // 502: the provider would not give a lease to a probe or a run
```

5. `apps/web/src/messages/en.json`, under `blocked`:

```json
"environment_unavailable": "{environment} did not start for {agent}; the run retries at {retryAt}."
```

**No `{detail}`.** `apps/web/src/lib/blocked-reason.test.ts:60` pins the exact ordered list of codes whose sentence contains it, and the provider's real message belongs on the lease row where an operator goes looking for an errno.

6. `apps/server/src/services/sentences.ts` gains three, each of which is a 4xx body with a machine on the other end — the existing exemption in the Conventions block, not the new one:

```ts
  /** 422 from PATCH /agents/{id}: the operator picked an environment this agent's coding tool cannot run in. */
  harnessCannotUseDriver: (harness: string, driver: string) => `${harness} cannot run in a ${driver} environment yet.`,
  /** 422 from create/patch/probe-config: the provider itself said the configuration will not work. */
  environmentConfigInvalid: (provider: string, problems: string) => `${provider} cannot use this configuration: ${problems}`,
  /** 502: the provider was reachable or not, and either way there is no place for the work to run. */
  environmentLeaseUnavailable: (environment: string) => `${environment} could not give this run a place to work.`,
```

7. `packages/shared/src/index.ts` re-exports both new modules.

- [ ] **Step 6: Run green**

```bash
pnpm --filter @hindsight-os/shared test
pnpm --filter @hindsight-os/web test -- blocked-reason
pnpm check
```

Expected: shared **+13**, web unchanged (`blocked-reason.test.ts` keeps its count and goes from red to green).

- [ ] **Step 7: Typecheck every code block in this plan against the branch point, before Task 2 starts**

**This step exists because a review of this plan found ten compile-level defects in code that reads correctly, every one of them traceable to no block in this file ever having been handed to `tsc`.** A plan's code is not prose; a signature that does not exist, a union that is missing a member, a fixture option that excess-property checking rejects and an `exactOptionalPropertyTypes` mismatch all look exactly like working code on the page. Do this once, here, and the remaining twelve tasks are writing rather than debugging.

```bash
mkdir -p /tmp/p4a-typecheck
```

For each task below, in order, paste its TypeScript blocks into a scratch file beside the real module they will live in (`apps/server/src/environments/__scratch.ts`, and so on — never committed), import what they import, and run the package's own `tsc`:

```bash
pnpm --filter @hindsight-os/shared exec tsc --noEmit
pnpm --filter @hindsight-os/server exec tsc --noEmit
pnpm --filter @hindsight-os/web exec tsc --noEmit
```

A block that cannot be typechecked yet because the thing it calls does not exist (`createKubernetesProvider`, `acquireForRun`) is checked **against its declared signature in this plan**: write the signature as a `declare function` and typecheck the call sites. That is enough to catch every one of the ten, because all ten are call-site errors.

The seven questions to answer explicitly, each of which was a real defect:

1. Does every `failed(…)` and every `new DomainError(…)` name a code that is in the **right** union? There are two failure unions (`AdapterFailureCode` and `FailureCode`) and one error enum.
2. Does every fixture call match the fixture's real option type? `AGrantedCatalogOptions`, `AConnectionOptions` and `AnAgentOnATaskOptions` are all interfaces, so excess-property checking rejects an option that does not exist, and a *wrong* option is not a weaker assertion but a red package.
3. Does every helper called from a test actually exist in the file the plan names? `rg -n "export (async )?(function|const) <name>"` for each.
4. Under `exactOptionalPropertyTypes`, is every `?: X` assignable to every `?: X | undefined` it is passed to, in both directions?
5. Under `strictFunctionTypes`, is every function passed where `typeof fetch` is expected actually assignable to it? (`fetch`'s first parameter is `RequestInfo | URL`, not `string`.)
6. Does every service read through `ctx.services.<name>` use the name `app.ts` returns? The object is destructured at `app.ts:281` and the names are not always the ones a reader would guess (`keys`, not `agentKeys`).
7. Is every Zod schema a test sends a key to one that **keeps** the key? `AgentHire` is not `.strict()` and silently strips; `AgentPatch` is `.strict()` and 400s.

Fix the plan, not the code, when a block is wrong: the next twelve tasks are written from this file.

#### What the sweep found (run on `p4a-environments` at `3c21b8c`, every block above typechecked against the real modules)

Thirteen findings. Each one is corrected **in the task that owns it** as well as listed here; this list is the record, the inline edit is the instruction. Everything not listed compiled unchanged — including `describe.each` over `as const` tuples, `expect(value, message)`, `(r as { errors: string[] })` narrowing out of the `validateConfig` union, `KubeFetch` as the recorded transport, `{ ...ctx(), environmentId: null }` as a `ProviderContext`, and every fixture call against `Record<string, unknown>` option bags.

1. **Four names collided across the barrel, and TS2308 does not care that one side is a type (Task 1, fixed).** `domain/environments.ts` exports the *types* `EnvironmentDriver`, `SandboxProviderKey`, `SandboxProviderDeclaration` and `EnvironmentCapabilities`; `api/environments.ts` exported *values* of the same four names; `index.ts` star-exports both. Verified against `tsc`: `export * from "./a"; export * from "./b"` with a type `Foo` in one and a `const Foo` in the other is `TS2308`. The four Zod schemas therefore carry a `Schema` suffix — `EnvironmentDriverSchema`, `SandboxProviderKeySchema`, `SandboxProviderDeclarationSchema`, `EnvironmentCapabilitiesSchema` — which is the move this repo already made for `ToolRiskLevelSchema` beside `ToolRiskLevel` (see the comment in `api/tool-access.ts`). **The OpenAPI component ids are unchanged** (`.meta({ id: "EnvironmentCapabilities" })`), so Task 6's component list is exactly as written, and every *type* usage downstream (`import type { EnvironmentDriver }` at Task 4, `as EnvironmentCapabilities` at Tasks 6 and 11, `EnvironmentConfigField` at Tasks 3 and 6) is unchanged. Only route registration changes: use `EnvironmentCapabilitiesSchema` where a Zod value is wanted.
2. **`EnvironmentPatch` built from `base` would have failed its own test (Task 1, fixed).** `base.description` and `base.envVars` carry `.default(…)`, and `.partial()` makes a key optional **without removing the default underneath** — verified: `z.object({ name, description: z.string().default("") }).partial().parse({ name: "x" })` is `{ name: "x", description: "" }`. A rename patch would have silently blanked the description. The patch members are now spelled without defaults.
3. **`ProviderRegistry` is referenced three times and declared nowhere (Task 6).** `createProviderRegistry(options): ProviderRegistry` and `AppDeps.providers?: ProviderRegistry` both name it, and without the declaration the returned literal's `get: (key) =>` is `TS7006: Parameter 'key' implicitly has an 'any' type` (verified). Task 6 declares it in `registry.ts` beside `ProviderRegistryOptions`: `{ get(key: SandboxProviderKey): SandboxProviderModule | null; list(): SandboxProviderModule[]; declarations(): SandboxProviderDeclaration[] }`.
4. **Both test doubles lose every steering knob to a spread (Tasks 6 and 8).** `createFakeProvider()` ends `return { ...state, module, reset }` and `fakeModal()` ends `return { ...state, transport }`. The closures read `state`; the caller holds a **copy**. Verified at runtime: after `m.throwOnCreate = new Error("boom")` the create does not throw, and `m.closed` stays `0` while `state.closed` goes to `1`. Arrays survive (the reference is shared, so `acquired`/`released`/`execs` pushes do show), which is what makes this so quiet — half the assertions work. Both must return the state object itself: `return Object.assign(state, { module, reset })` / `return Object.assign(state, { transport })`. Every `ctx.fakeProvider.probeOk = …`, `.validateErrors = …`, `.failAcquire = …`, `.partialLeaseId = …`, `.capabilities.reusableLeases = …` and every `m.answer = …`, `m.throwOn* = …`, `expect(m.closed)` depends on it.
5. **Task 6 cannot register the two real providers, and two of its own assertions assume it does.** The Step 4 registry block opens with `const modules = [createKubernetesProvider(), createModalProvider()]`, but those are written in Tasks 7 and 8 — and Task 6's own "Expected" says `providers.test.ts` contributes **8**, which is one provider. In Task 6 the line is `const modules: SandboxProviderModule[] = []`, Task 7 adds `createKubernetesProvider()` and Task 8 adds `createModalProvider()` (one line each, as both tasks' Files blocks already say). Consequently, in `environments-capabilities.test.ts`: the key assertion is `expect(body.providers.map((p) => p.key)).toEqual(["fake"])`, and the second test — the one that reads `modal.configFields` for `image` and `tokenId` — **moves to Task 8**, where the provider it asserts on exists. Task 6's `environments-capabilities.test.ts` is then **3** tests and the task's total is **+18**, not +19; Task 8 becomes **+24**.
6. **`SpawnOptions.graceMs` (Task 4) — confirmed, with the error code corrected.** `exec: (r) => spawnWithStreams(r)` is `TS2379`, not TS2375, and the message is "Argument of type 'ExecRequest' is not assignable to parameter of type 'SpawnOptions' with 'exactOptionalPropertyTypes: true'". Adding `| undefined` to `graceMs` was verified to be both necessary and sufficient: with it the package typechecks clean, and `timeoutMs` being an extra field is **not** a problem, because `r` is a parameter and excess-property checking only applies to fresh object literals.
7. **`Agent.environmentId` breaks a file Task 3 does not list.** `apps/web/src/test/fixtures.ts:144` builds a complete `Agent`, so a new required (nullable) member is a compile error in `apps/web`, not in the package that changed it. Task 3's Files block gains `apps/web/src/test/fixtures.ts` (`agent()` gains `environmentId: null`). `apps/server/src/repos/agents.ts:34`'s `toAgent` is the server half and is already listed.
8. **`renderBlockedSentence` cannot be called from a server test (Task 10).** It lives in `apps/web/src/lib/blocked-reason.ts` and reads `@/messages/en.json`; nothing in `apps/server` can import it. The "the sentence is a promise" test splits: the `expect(NEEDS_YOU_CODES).not.toContain("environment_unavailable")` half stays in the server suite, and the rendering half moves to `apps/web/src/lib/blocked-reason.test.ts` as one added assertion inside its existing retry-time test — which also keeps Task 10's `pnpm --filter @hindsight-os/web test -- blocked-reason` step honest. Server for Task 10 is then **+12**, web **+0** (the assertion joins an existing `it`).
9. **The wake route is `/wakeup`, singular (Task 10).** Four of Task 10's tests `POST …/agents/{id}/wakeups`; the route is `POST /api/v1/companies/{companyId}/agents/{id}/wakeup` (`apps/server/src/routes/agents.ts:160`), it answers **202** with a `WakeupResult`, and its body is `WakeupCreate` (`reason` defaults to `"manual"`, so `{}` is enough). `executor.test.ts:172` is the pattern to copy.
10. **`behave({ sleep: true })` does not compile (Task 10).** `FakeBehaviour` (`apps/server/src/adapters/fake.ts:4`) is `{ failWith?, failMessage?, sleepMs?, silent?, markDone?, noComment?, sessionId? }` — an interface, so `sleep` is an excess property and a hard error. The cancelled-run test uses `ctx.fakeAdapter.behave({ sleepMs: 60_000 })`, and `releaseAll()` returns a promise and is **awaited** (`scheduler.test.ts:32,38` is the pattern).
11. **`anAgent(…)` does not exist in the web fixtures (Task 12).** `apps/web/src/test/fixtures.ts:144` exports `agent(overrides: Partial<Agent>)`; `anAgent` is the **server** fixture family's naming. Task 12's `where-it-runs.test.tsx` uses `agent({ harness: { kind: "claude_local", config: {} } })`.
12. **No test file in this repo imports from `"vitest"` (Tasks 1, 4, 5).** `packages/shared/vitest.config.ts` and `apps/server`'s both set `globals: true` and both tsconfigs include `vitest/globals`; all 23 shared and 96 server test files use the bare globals. The Conventions block's "`afterEach` must be imported from `vitest` like every other global" is wrong about this repo — it compiles either way, and the house style is no import. Task 1's files follow the house style.
13. **Two small ones, recorded so they are not rediscovered.** `silentLog` is exported from `apps/server/src/test/harness.ts:19` and is what Tasks 7 and 8's `ctx()` fixtures mean (importing it pulls the database harness module in; a local `const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} }` in each provider test file is cheaper and is what `app.test.ts:34` does). And Task 11's `selectOption("Token ID", "__paste__")` names a *value* where `selectOption` matches the option's **visible text** (`helpers.tsx:46` does `findByRole("option", { name: option })`) — it is `"Paste a new one"`, which is what Task 13's e2e already uses.

- [ ] **Step 8: Commit**

```
feat(shared): the environment model — drivers, provider capabilities, and the schemas behind them
```

---

### Task 2: The schema and migration `0009`

Two tables and one column. No enum label is added, so nothing in this file is ordering-sensitive and the migrator's single transaction cannot bite.

**Files:**
- Create: `packages/db/migrations/0009_environments_and_sandboxes.sql` **and `packages/db/migrations/meta/0009_snapshot.json`** — both produced by `drizzle-kit generate`, see Step 4
- Modify: `packages/db/src/schema.ts`, **`packages/db/migrations/meta/_journal.json`** (the `0009` entry, written by the generator)
- **Modify, because this commit adds tables:** `packages/db/src/migrate.test.ts` (`EXPECTED_TABLES`, 59 → 61)
- Test: `packages/db/src/migrate.test.ts`

- [ ] **Step 1: Write the failing test**

Add the two names to `EXPECTED_TABLES` **in alphabetical position** — `environment_leases` then `environments`, both after `documents` and before `goals` — and add one new assertion to the migration suite:

```ts
it("0009 gives every company exactly one local environment slot and one default slot", async () => {
  const indexes = await sql<{ indexname: string }[]>`
    select indexname from pg_indexes where schemaname = 'hindsight_os' and tablename = 'environments' order by indexname
  `;
  expect(indexes.map((r) => r.indexname)).toEqual(
    expect.arrayContaining(["environments_company_default_uq", "environments_company_local_uq", "environments_company_name_uq"]),
  );
});

it("0009 keeps a lease row when its environment is deleted, because the row is the teardown reference", async () => {
  const [column] = await sql<{ delete_rule: string }[]>`
    select rc.delete_rule
    from information_schema.referential_constraints rc
    join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
    where kcu.table_schema = 'hindsight_os' and kcu.table_name = 'environment_leases' and kcu.column_name = 'environment_id'
  `;
  expect(column?.delete_rule).toBe("SET NULL");
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/db test
```

The first failure is `EXPECTED_TABLES` reporting 59 live tables against 61 expected. That is the right failure.

- [ ] **Step 3: `packages/db/src/schema.ts`**

Place both tables after the P5a tool tables, with a `// ---- P4a environments and sandboxes ----` banner. Every status is `text` with a `check`, matching the P5a convention and avoiding an enum label in the same transaction that uses it.

```ts
/**
 * A named place work runs. Company-scoped, unlike Paperclip's instance-level `environments`, because instance
 * admins need real users (P6) and company-scoping now means P6 adds a nullable column rather than re-parenting.
 */
export const environments = hos.table(
  "environments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    driver: text("driver").notNull().default("local"),
    /** Null for `local` and `ssh`; the provider key for `sandbox`. The check below is the real rule. */
    provider: text("provider"),
    status: text("status").notNull().default("active"),
    /** Exactly one per company, enforced by a partial unique index. An agent with no environment runs here. */
    isDefault: boolean("is_default").notNull().default(false),
    /**
     * Provider configuration. A credential field is stored as `{"secretKey":"MODAL_TOKEN_ID"}` and never as a
     * value: the service refuses anything else with `environment_invalid_config`, so a pasted token cannot come
     * to rest here even if a future form forgets to store it in the vault first.
     */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    envVars: jsonb("env_vars").$type<Record<string, string>>().notNull().default({}),
    lastProbeAt: tz("last_probe_at"),
    lastProbeOk: boolean("last_probe_ok"),
    /** The `{code, params}` pair the web renders, plus the provider's verbatim message. Never a credential. */
    lastProbe: jsonb("last_probe").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("environments_driver", sql`${t.driver} in ('local', 'ssh', 'sandbox')`),
    check("environments_status", sql`${t.status} in ('active', 'disabled')`),
    /** A sandbox has a provider and nothing else may: the same rule `EnvironmentCreate.superRefine` states. */
    check("environments_provider_matches_driver", sql`(${t.driver} = 'sandbox') = (${t.provider} is not null)`),
    /** Every key in `SANDBOX_PROVIDER_KEYS`, `fake` included: the fake provider's environments are rows like any other. */
    check("environments_provider_known", sql`${t.provider} is null or ${t.provider} in ('kubernetes', 'modal', 'fake')`),
    uniqueIndex("environments_company_name_uq").on(t.companyId, t.name),
    uniqueIndex("environments_company_default_uq").on(t.companyId).where(sql`${t.isDefault}`),
    /** One `Local` per company, created with the company; a second would be two names for the same machine. */
    uniqueIndex("environments_company_local_uq").on(t.companyId).where(sql`${t.driver} = 'local'`),
    index("environments_company_driver_idx").on(t.companyId, t.driver),
  ],
);

/**
 * One row per place a run was given. `environment_id` is `set null` on delete, deliberately: a lease the provider
 * half-made is recorded `pending_cleanup`, and that row is the only durable reference the reaper has to a sandbox
 * the operator is paying for. Deleting the environment must not delete the teardown instruction.
 *
 * Which is why `provider`, `environment_name` and `provider_config` are **snapshots taken at acquire time** and not
 * joins: after `set null` there is no environment row left to join to, and a reaper that cannot build a
 * `ProviderContext` is a reaper that watches the bill it exists to stop. The snapshot is safe to take because a
 * stored config holds keys and scalars only — a credential is `{"secretKey":"…"}` and never a value — and the
 * vault entry behind the key is company-scoped, so it outlives the environment and the reaper re-resolves it.
 *
 * There is no workspace column. P4b adds one when there is a table to point at.
 */
export const environmentLeases = hos.table(
  "environment_leases",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    environmentId: uuid("environment_id").references(() => environments.id, { onDelete: "set null" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    leasePolicy: text("lease_policy").notNull().default("ephemeral"),
    /** Copied from the environment at acquire time so a deleted environment still says what to tear down. */
    provider: text("provider"),
    /** Copied with it: `ProviderContext.name`, and the only name the lease list can show once the row is gone. */
    environmentName: text("environment_name").notNull().default(""),
    /**
     * Copied with it: the environment's stored config, which is `ProviderContext.config`. Keys and scalars only —
     * a credential is `{"secretKey":"…"}`, enforced by `normalizeConfig` before anything is stored — so the reaper
     * re-resolves credentials from the vault at teardown time exactly as `acquire` did. **Never a value.**
     */
    providerConfig: jsonb("provider_config").$type<Record<string, unknown>>().notNull().default({}),
    providerLeaseId: text("provider_lease_id"),
    /** Immutable provider metadata the reaper needs: namespace, job name, app name. Never a credential. */
    providerMetadata: jsonb("provider_metadata").$type<Record<string, unknown>>().notNull().default({}),
    failureReason: text("failure_reason"),
    cleanupAttempts: integer("cleanup_attempts").notNull().default(0),
    acquiredAt: tz("acquired_at").notNull().defaultNow(),
    lastUsedAt: tz("last_used_at").notNull().defaultNow(),
    expiresAt: tz("expires_at"),
    releasedAt: tz("released_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("environment_leases_status", sql`${t.status} in ('pending', 'active', 'released', 'failed', 'pending_cleanup')`),
    check("environment_leases_policy", sql`${t.leasePolicy} in ('ephemeral', 'reusable')`),
    index("environment_leases_company_environment_status_idx").on(t.companyId, t.environmentId, t.status),
    index("environment_leases_run_idx").on(t.runId),
    index("environment_leases_company_expires_idx").on(t.companyId, t.expiresAt),
    index("environment_leases_cleanup_idx").on(t.status, t.cleanupAttempts),
  ],
);
```

And one column on `agents`, placed beside `harness` because it answers the neighbouring question:

```ts
    harness: jsonb("harness").$type<AgentHarness>(),
    /** P4a: where this agent's runs happen. Null means the company's default environment, which is `Local`. */
    environmentId: uuid("environment_id").references((): AnyPgColumn => environments.id, { onDelete: "set null" }),
```

Because `agents` is declared before `environments` in the file, the reference needs the `AnyPgColumn` form the table already uses for `reportsToAgentId`.

- [ ] **Step 4: `packages/db/migrations/0009_environments_and_sandboxes.sql` — generated, then hand-edited**

**Generate it. Do not hand-write it.** A hand-written file passes neither of the two gates this package has, and both failures are confusing rather than obvious:

- **`_journal.json`.** `migrate()` is `drizzle-orm/postgres-js/migrator`, which reads `migrations/meta/_journal.json` to decide what to apply. A `.sql` file with no journal entry is **never applied at all**, so the suite fails with "59 live tables against 61 expected" and the file that is wrong is a JSON file nobody edited.
- **`meta/0009_snapshot.json`.** `noPendingMigrations` (`packages/db/src/migrate.test.ts:59-74`) copies `migrations/meta` into a temp directory and runs `drizzle-kit generate` against `schema.ts`. With no `0009` snapshot it diffs against `0008`, emits a whole migration, and the drift probe at `:285` fails — correctly, because the committed metadata really does not describe the committed schema.
- **`--> statement-breakpoint`.** `0008` carries them, `migrate.test.ts:266` splits on them, and the generator emits them. A file without them is a file the next enum-label migration's trap test cannot read.

So:

```bash
pnpm --filter @hindsight-os/db exec drizzle-kit generate --name environments_and_sandboxes
```

Then hand-edit only the three things the generator cannot know, keeping every `--> statement-breakpoint` the generator wrote: the `set null` comment on `environment_id`, the partial-index `where` clauses if drizzle-kit renders them differently from the schema, and nothing else. Commit the `.sql`, `meta/0009_snapshot.json` and the `_journal.json` entry together — three files, one commit, or the suite is red in a way that points at the wrong one. What it should produce, modulo the generator's own formatting:

```sql
-- P4a: environments, their leases, and the agent's place to run.
-- No enum label is added here, so nothing in this file depends on a type that does not yet exist.

create table "hindsight_os"."environments" (
  "id" uuid primary key,
  "company_id" uuid not null references "hindsight_os"."companies"("id") on delete cascade,
  "name" text not null,
  "description" text not null default '',
  "driver" text not null default 'local',
  "provider" text,
  "status" text not null default 'active',
  "is_default" boolean not null default false,
  "config" jsonb not null default '{}'::jsonb,
  "env_vars" jsonb not null default '{}'::jsonb,
  "last_probe_at" timestamptz,
  "last_probe_ok" boolean,
  "last_probe" jsonb,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now(),
  constraint "environments_driver" check ("driver" in ('local', 'ssh', 'sandbox')),
  constraint "environments_status" check ("status" in ('active', 'disabled')),
  constraint "environments_provider_matches_driver" check (("driver" = 'sandbox') = ("provider" is not null)),
  constraint "environments_provider_known" check ("provider" is null or "provider" in ('kubernetes', 'modal', 'fake'))
);
--> statement-breakpoint
create unique index "environments_company_name_uq" on "hindsight_os"."environments" ("company_id", "name");
--> statement-breakpoint
create unique index "environments_company_default_uq" on "hindsight_os"."environments" ("company_id") where "is_default";
--> statement-breakpoint
create unique index "environments_company_local_uq" on "hindsight_os"."environments" ("company_id") where "driver" = 'local';
--> statement-breakpoint
create index "environments_company_driver_idx" on "hindsight_os"."environments" ("company_id", "driver");
--> statement-breakpoint
create table "hindsight_os"."environment_leases" (
  "id" uuid primary key,
  "company_id" uuid not null references "hindsight_os"."companies"("id") on delete cascade,
  -- set null, not cascade: a pending_cleanup row is the only durable teardown reference the reaper has.
  "environment_id" uuid references "hindsight_os"."environments"("id") on delete set null,
  "agent_id" uuid references "hindsight_os"."agents"("id") on delete set null,
  "task_id" uuid references "hindsight_os"."tasks"("id") on delete set null,
  "run_id" uuid references "hindsight_os"."runs"("id") on delete set null,
  "status" text not null default 'pending',
  "lease_policy" text not null default 'ephemeral',
  -- snapshots taken at acquire time, so the reaper can build a ProviderContext after the environment is gone
  "provider" text,
  "environment_name" text not null default '',
  "provider_config" jsonb not null default '{}'::jsonb,
  "provider_lease_id" text,
  "provider_metadata" jsonb not null default '{}'::jsonb,
  "failure_reason" text,
  "cleanup_attempts" integer not null default 0,
  "acquired_at" timestamptz not null default now(),
  "last_used_at" timestamptz not null default now(),
  "expires_at" timestamptz,
  "released_at" timestamptz,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now(),
  constraint "environment_leases_status" check ("status" in ('pending', 'active', 'released', 'failed', 'pending_cleanup')),
  constraint "environment_leases_policy" check ("lease_policy" in ('ephemeral', 'reusable'))
);
--> statement-breakpoint
create index "environment_leases_company_environment_status_idx" on "hindsight_os"."environment_leases" ("company_id", "environment_id", "status");
--> statement-breakpoint
create index "environment_leases_run_idx" on "hindsight_os"."environment_leases" ("run_id");
--> statement-breakpoint
create index "environment_leases_company_expires_idx" on "hindsight_os"."environment_leases" ("company_id", "expires_at");
--> statement-breakpoint
create index "environment_leases_cleanup_idx" on "hindsight_os"."environment_leases" ("status", "cleanup_attempts");
--> statement-breakpoint
alter table "hindsight_os"."agents"
  add column "environment_id" uuid references "hindsight_os"."environments"("id") on delete set null;
```

**No backfill.** Every existing company gets its `Local` row from `ensureLocalEnvironment` in Task 3, which runs on company creation and is called once at boot for companies that predate it. A migration that inserted one would have to invent a uuid per company in SQL and would duplicate the service's uniqueness rule in a second place.

- [ ] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/db test
```

Expected: db **+2** (61 tables, and the two new assertions), and the drift probe at `migrate.test.ts:70` still reports zero generated files — if it reports one, the hand-written SQL and `schema.ts` disagree and the generated diff tells you where.

- [ ] **Step 6: Commit**

```
feat(db): environments, environment leases, and the agent's environment
```

---

### Task 3: The environment service, the operator's routes, and the `Local` row nobody had to make

CRUD over environments, with `local` and `ssh` drivers only — the provider registry arrives in Task 6, and a `sandbox` create is refused until it does with `422 environment_invalid_config` naming the unknown provider. The important half of this task is that every company gets a `Local` environment without anyone choosing anything.

**Files:**
- Create: `apps/server/src/repos/environments.ts`, `apps/server/src/services/environments.ts`, `apps/server/src/routes/environments.ts`
- Modify: `apps/server/src/app.ts` (service, routes, and the boot call), `apps/server/src/services/companies.ts` (the create transaction), `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this task's own tests hire with `{ environmentId }`:** `packages/shared/src/api/agents.ts` (`Agent.environmentId`, `AgentHire.environmentId`, `AgentPatch.environmentId`), `apps/server/src/repos/agents.ts`, `apps/server/src/services/agents.ts` — see Step 3a. Task 12 keeps only the 422 driver check and the operator's control.
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- **Modify, because `Agent` gains a required (nullable) member and a *web* file builds a whole one:** `apps/web/src/test/fixtures.ts` — `agent()` at `:144` gains `environmentId: null`. The break lands in `apps/web`'s `tsc`, not in the package that changed, which is why it is listed here (Task 1 Step 7, finding 7).
- **Do not modify:** `packages/shared/src/api/agents.test.ts:5`. `environmentId` is `.optional()` with no default, so `AgentHire.parse({})` still equals `{ role: "general", status: "active" }`.
- Test: `apps/server/src/routes/environments.test.ts` (new), `apps/server/src/services/environments.test.ts` (new)

- [ ] **Step 0: Two fixtures**

In `apps/server/src/test/fixtures.ts`:

```ts
/** An environment of whatever driver the test needs; defaults to an ssh one, because `local` already exists. */
export async function anEnvironment(ctx: TestContext, companyId: string, over: Record<string, unknown> = {}) {
  return (await created(ctx, `/api/v1/companies/${companyId}/environments`, {
    name: "Build box", driver: "ssh",
    config: { host: "build.internal", user: "hos", privateKey: { secretKey: "BUILD_BOX_KEY" } },
    ...over,
  })) as { id: string; name: string; driver: string; provider: string | null; isDefault: boolean };
}

/**
 * The `Local` row company creation made. Every company has exactly one and it is the default, so a test that needs
 * "where a run goes when nobody chose" asks for this rather than making another one — `environments_company_local_uq`
 * would refuse a second anyway.
 */
export async function theLocalEnvironment(ctx: TestContext, companyId: string) {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/environments`);
  const body = (await res.json()) as { items: Array<{ id: string; driver: string; isDefault: boolean; name: string }> };
  const local = body.items.find((e) => e.driver === "local");
  if (!local) throw new Error("theLocalEnvironment: the company has no local environment; ensureLocalEnvironment did not run");
  return local;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
describe("environments", () => {
  it("a new company already has one Local environment and it is the default", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    expect(local).toMatchObject({ name: "Local", driver: "local", isDefault: true });
  });

  it("ensureLocalEnvironment is idempotent, so a boot sweep over old companies makes nothing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.environments.ensureLocal(company.id);
    await ctx.services.environments.ensureLocal(company.id);
    const items = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: unknown[] }).items;
    expect(items).toHaveLength(1);
  });

  it("creates an ssh environment and never returns a credential", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----");
    const env = await anEnvironment(ctx, company.id);
    const body = JSON.stringify(await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${env.id}`)).json());
    expect(body).toContain("BUILD_BOX_KEY");
    expect(body).not.toContain("BEGIN OPENSSH");
  });

  it("refuses a config that puts a value where a key belongs", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, {
      name: "Leaky", driver: "ssh", config: { host: "h", user: "u", privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----" },
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("environment_invalid_config");
  });

  it("refuses a secret reference to a key the company has not got", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, {
      name: "Missing", driver: "ssh", config: { host: "h", user: "u", privateKey: { secretKey: "NOPE" } },
    });
    expect(res.status).toBe(422);
  });

  it("refuses a sandbox environment while no provider of that key is registered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Cloud", driver: "sandbox", provider: "modal", config: {} });
    expect(res.status).toBe(422);
  });

  it("two environments cannot share a name, and a second local is refused by the database", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await anEnvironment(ctx, company.id, { name: "Box", config: { host: "h", user: "u" } });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Box", driver: "ssh", config: { host: "h", user: "u" } })).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Second local", driver: "local" })).status).toBe(409);
  });

  it("making one environment the default takes the flag off the other, in one transaction", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/environments/${box.id}`, { isDefault: true });
    const items = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: Array<{ id: string; isDefault: boolean }> }).items;
    expect(items.filter((e) => e.isDefault).map((e) => e.id)).toEqual([box.id]);
    expect(items.find((e) => e.id === local.id)?.isDefault).toBe(false);
  });

  it("says what deleting would take with it before it is deleted", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", environmentId: box.id })) as { id: string; name: string };
    const impact = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${box.id}/delete-impact`)).json()) as { agents: Array<{ id: string }>; isDefault: boolean };
    expect(impact.agents.map((a) => a.id)).toEqual([agent.id]);
    expect(impact.isDefault).toBe(false);
  });

  it("deleting an environment leaves its agents running in the company default rather than broken", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", environmentId: box.id })) as { id: string };
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${box.id}`)).status).toBe(204);
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()) as { environmentId: string | null };
    expect(after.environmentId).toBeNull();
  });

  it("refuses to delete the company default", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${local.id}`)).status).toBe(409);
  });

  it("an agent key cannot see an environment at all", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer" })) as { id: string };
    // `keys`, not `agentKeys`: that is the name the services object returns at `apps/server/src/app.ts:281`.
    const key = await ctx.services.keys.issueForAgent(company.id, agent.id, "test", "standing");
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/environments`, undefined, asAgent(key.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("operator_only");
  });
});
```

The last one needs no change to `AGENT_ALLOWLIST`; it passes because the default-deny guard already refuses everything not on the list. It is here as the record that the refusal is intentional, not accidental.

- [ ] **Step 2: Run them and watch them fail**

Two of the tests above fail in a way worth naming before you see it, because the first instinct is to blame the route. The delete-impact test (`expect(impact.agents.map(a => a.id)).toEqual([agent.id])`) and the fall-back-to-default test will both report an **empty** list rather than an error: `hireAgent(…, { environmentId })` sends a key that `AgentHire` does not have, and `AgentHire` is not `.strict()` (verified on `main`), so Zod strips it silently, the agent is hired into no environment, and the assertion fails with no clue where the value went. Step 3a is what makes them fail for the right reason.

- [ ] **Step 3a: The agent's environment — the schema, the repo, and the read**

This is not Task 12's. Task 12 owns the **422 driver check** and the operator's **"Where it runs"** control; the column, the schema field and the read have to be here, because two of this task's own tests hire into an environment. Three small changes:

1. `packages/shared/src/api/agents.ts`:
   - `Agent` gains `environmentId: z.uuid().nullable()`.
   - `AgentHire` and `AgentPatch` each gain `environmentId: Id.nullable().optional()` — **optional, with no default**, so `AgentHire.parse({})` is unchanged and `packages/shared/src/api/agents.test.ts:5` stays green. `AgentPatch` is `.strict()`, so this is also what lets Task 12's `PATCH …/agents/{id}` body through at all; without it the patch is a 400 and not the 422 the test wants.
2. `apps/server/src/repos/agents.ts`: select and write `environmentId` like any other nullable column. The column arrived in Task 2.
3. `apps/server/src/services/agents.ts`, on hire and on patch: when `environmentId` is present and non-null, **load the environment in the agent's company and 404 if it is not there**. That is the whole validation in this task — the driver check is Task 12's, and until it lands an agent can be pointed at an environment its harness cannot use. That is deliberate and it is safe: no run reads `agents.environmentId` until Task 10.

Built by conditional assignment, because `exactOptionalPropertyTypes` is on:

```ts
const patch: AgentPatchRow = { …,
  ...(input.environmentId !== undefined ? { environmentId: input.environmentId } : {}),
};
```

- [ ] **Step 3: The repo and the service**

`apps/server/src/repos/environments.ts` is the usual thin layer: `listEnvironments`, `findEnvironment`, `findLocalEnvironment`, `findDefaultEnvironment`, `insertEnvironment`, `updateEnvironment`, `deleteEnvironment`, `countAgentsIn`, each taking an `Executor` first so a caller can pass a transaction.

`apps/server/src/services/environments.ts`:

```ts
/**
 * The name of every company's own machine. Fixed, not configurable, and not a field on any form: a company that
 * never opens this page still has somewhere for its agents to run, and that somewhere is the behaviour that
 * shipped in P2.
 */
export const LOCAL_ENVIRONMENT_NAME = "Local";

/**
 * Idempotent, and safe to call inside the company-create transaction. The partial unique index
 * `environments_company_local_uq` is the real guarantee; this is the path that never trips it.
 */
async function ensureLocal(companyId: string, tx: Executor = db): Promise<EnvironmentRow> {
  const existing = await findLocalEnvironment(tx, companyId);
  if (existing) return existing;
  return insertEnvironment(tx, { id: newId(), companyId, name: LOCAL_ENVIRONMENT_NAME, driver: "local", provider: null, isDefault: true, config: {}, envVars: {} });
}
```

`resolveConfig(companyId, driver, provider, config)` is the gate the two refusal tests exercise, and it is the only place a credential is looked at:

```ts
/**
 * Validate a config against the field list for its driver or provider, and prove every secret reference names a
 * key the vault actually has. Returns the normalized config to store — which, for a `secret` field, is always
 * `{ secretKey }` and never a value. A string where a secret field belongs is `environment_invalid_config`: it is
 * almost certainly a pasted token, and storing it would put a credential in a row that a listing endpoint returns.
 */
async function normalizeConfig(companyId: string, fields: EnvironmentConfigField[], config: Record<string, unknown>): Promise<Record<string, unknown>>;
```

Its rules, in order, each with its own test above: an unknown key is dropped (a provider that removed a field must not make an old environment unloadable); a missing `required` field is an error naming the field's `label`; a `secret` field whose value is not `{ secretKey: string }` is an error; a `secret` field whose key is not in `await secrets.keys(companyId)` is an error; a `number`/`boolean`/`stringList` field of the wrong shape is an error. All errors are collected and thrown once as `new DomainError("environment_invalid_config", 422, sentences.environmentConfigInvalid(label, problems.join(" ")))`.

`fieldsFor(driver, provider)` returns the ssh field list (below) for `ssh`, `[]` for `local`, and the registry's provider fields for `sandbox` — throwing `environment_invalid_config` when no provider of that key is registered, which is what makes the sandbox test above a 422 in this task and a 201 in Task 6.

The ssh field list, in `apps/server/src/environments/ssh.ts` (the backend file, so the fields and the code that reads them cannot drift):

```ts
export const SSH_CONFIG_FIELDS: EnvironmentConfigField[] = [
  { key: "host", label: "Host", kind: "text", required: true, placeholder: "build.internal" },
  { key: "user", label: "User", kind: "text", required: true },
  { key: "port", label: "Port", kind: "number", required: false, default: 22 },
  { key: "privateKey", label: "Private key", kind: "secret", required: false, derivedSecretKey: "SSH_PRIVATE_KEY", hint: "Leave empty to use the agent forwarding or key the server already has." },
  { key: "remoteCwd", label: "Working directory", kind: "text", required: false, hint: "Where commands run. Defaults to the login directory." },
];
```

`setDefault(companyId, id)` clears the flag and sets it in one transaction, because `environments_company_default_uq` would refuse the intermediate state otherwise.

`remove(companyId, id)` refuses the default with `409`, and otherwise relies on `agents.environment_id`'s `on delete set null` so the agents fall back to the company default rather than ending up pointing at nothing.

- [ ] **Step 4: Wire company creation and boot**

In the company-create transaction (`apps/server/src/services/companies.ts`), after the company row and before the transaction closes:

```ts
await environments.ensureLocal(company.id, tx);
```

And in `apps/server/src/app.ts`, once at start-up, for the companies that predate this migration:

```ts
// Every company needs somewhere for its agents to run. New ones get it in their create transaction; this is the
// one-off for the companies that existed before P4a, and it is idempotent, so it costs one query per company.
await environments.ensureLocalForAllCompanies();
```

- [ ] **Step 5: The routes**

| Method | Path |
|---|---|
| `GET` | `/api/v1/companies/{companyId}/environments` |
| `POST` | `/api/v1/companies/{companyId}/environments` |
| `GET` | `/api/v1/companies/{companyId}/environments/{id}` |
| `PATCH` | `/api/v1/companies/{companyId}/environments/{id}` |
| `DELETE` | `/api/v1/companies/{companyId}/environments/{id}` |
| `GET` | `/api/v1/companies/{companyId}/environments/{id}/delete-impact` |

All operator-only, all absent from `AGENT_ALLOWLIST`.

**`doc.paths` grows by 3**: `/environments`, `/environments/{id}`, `/environments/{id}/delete-impact`. The components are `Environment`, `EnvironmentList`, `EnvironmentCreate`, `EnvironmentPatch`, `EnvironmentDeleteImpact`, `EnvironmentProbeResult` (nested in `Environment`) and `SecretRef`. Run the suite, paste exactly what the diff prints into both arrays in `openapi.test.ts`, delete nothing.

- [ ] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+12**, `openapi.test.ts` green at **168 paths**.

- [ ] **Step 7: Commit**

```
feat(server): environments, with a Local one every company already has
```

---

### Task 4: The execution seam — `ExecutionBackend`, the local backend, and `process` through it

A refactor with no behaviour change, done first and alone so that when the ssh and sandbox backends arrive in Tasks 5 and 6 there is nothing to argue about. `ExecOutcome` is `SpawnResult` field for field, so the local backend is `spawnWithStreams` with a wrapper and no adaptation.

**Files:**
- Create: `apps/server/src/environments/backend.ts`, `apps/server/src/environments/local.ts`, `apps/server/src/environments/shell.ts`, `apps/server/src/environments/shell.test.ts`
- Modify: `apps/server/src/adapters/contract.ts` (`drivers`, `ctx.exec`), **`apps/server/src/adapters/spawn.ts` (one character — see Step 3)**, `apps/server/src/adapters/process.ts`, `apps/server/src/adapters/{claude-local/index,codex-local/index,http,fake}.ts` (one line each), `apps/server/src/adapters/test-support.ts`, `apps/server/src/runtime/executor.ts` (pass a local backend for now)
- **Do not modify:** `apps/server/src/routes/harnesses.test.ts:31` and `apps/server/src/adapters/process.test.ts:42`. The process adapter gains no config field and no preflight check. Where it runs is a property of the agent, not of its harness config; if you find yourself adding `environment` to `getConfigSchema()`, stop — that is the field Task 12 puts on the agent page instead.
- Test: `apps/server/src/environments/local.test.ts` (new), `apps/server/src/environments/shell.test.ts` (new), and `apps/server/src/adapters/process.test.ts` (existing, must stay green unchanged)

- [ ] **Step 1: Write the failing tests**

`apps/server/src/environments/shell.test.ts` — the quoting the ssh and sandbox backends both depend on:

```ts
import { buildRemoteScript, shellQuote } from "./shell";

describe("shellQuote", () => {
  it("survives a single quote, a space, a newline and a dollar", () => {
    expect(shellQuote("it's a $PATH\nwith spaces")).toBe(`'it'"'"'s a $PATH\nwith spaces'`);
  });
});

describe("buildRemoteScript", () => {
  it("cds, sets env, and execs the command with its arguments quoted", () => {
    expect(buildRemoteScript({ command: "node", args: ["-e", "console.log(1)"], cwd: "/w", env: { A: "b c" } })).toBe(
      `cd '/w' && exec env A='b c' 'node' '-e' 'console.log(1)'`,
    );
  });

  it("carries stdin in the script as a quoted here-document, because no backend has a path to stage into", () => {
    // Task 8's modal test and Task 7's kubernetes one both assert the prompt is in the argv. There is no staging
    // step anywhere in P4a: a provider gets one call with one script, and `ProviderExecRequest` has no file API.
    const script = buildRemoteScript({ command: "cat", args: [], stdin: "the prompt" });
    expect(script).toContain("the prompt");
    // Quoted delimiter: the shell must not expand $PATH or a backtick inside an agent's prompt.
    expect(script).toMatch(/<< *'HOS_STDIN_[A-Z0-9]+'/);
    expect(script).toMatch(/\nHOS_STDIN_[A-Z0-9]+\n?$/);
  });

  it("picks a delimiter the payload does not contain, so a prompt about here-documents still runs", () => {
    const script = buildRemoteScript({ command: "cat", args: [], stdin: "HOS_STDIN_A\nHOS_STDIN_AB\n" });
    const delimiter = /<< *'(HOS_STDIN_[A-Z0-9]+)'/.exec(script)![1]!;
    expect(script.split(`\n${delimiter}\n`)).toHaveLength(2); // the terminator appears exactly once
  });

  it("creates the working directory when the caller owns it, and does not when the caller does not", () => {
    // Kubernetes starts a fresh container per command and `/workspace` is not in `node:24`; ssh and modal run
    // somewhere the operator or the SDK already arranged, and `mkdir -p` there would be us making a decision.
    expect(buildRemoteScript({ command: "x", args: [], cwd: "/workspace", ensureCwd: true })).toBe(`mkdir -p '/workspace' && cd '/workspace' && exec 'x'`);
    expect(buildRemoteScript({ command: "x", args: [], cwd: "/workspace" })).toBe(`cd '/workspace' && exec 'x'`);
  });

  it("refuses an environment variable name a shell would not accept, rather than emitting it", () => {
    expect(() => buildRemoteScript({ command: "x", args: [], env: { "A-B": "1" } })).toThrow(/A-B/);
  });

  it("sources no profile, because the sandbox contract says the owner supplies a ready PATH", () => {
    expect(buildRemoteScript({ command: "x", args: [] })).not.toMatch(/profile|bashrc|nvm/);
  });
});
```

`buildRemoteScript`'s input is therefore:

```ts
export interface RemoteScript {
  command: string;
  args: string[];
  cwd?: string | undefined;
  env?: Record<string, string> | undefined;
  /** Carried in the script as a quoted here-document. There is no staging path anywhere in P4a. */
  stdin?: string | undefined;
  /** `mkdir -p` the cwd first. Kubernetes passes true (a fresh container per command); ssh and modal do not. */
  ensureCwd?: boolean | undefined;
}
```

The ssh backend does **not** use `stdin`: it has a real pipe and passes the string through `SpawnOptions.stdin`, which is what its own test asserts. The here-document is for the two providers, whose `ProviderExecRequest` is one call with one script and no second channel.

`apps/server/src/environments/local.test.ts`:

```ts
describe("the local backend", () => {
  it("runs a command, streams both pipes in order, and reports the exit code", async () => {
    const backend = createLocalBackend();
    const out: string[] = [];
    const r = await backend.exec({
      command: process.execPath, args: ["-e", "process.stdout.write('a'); process.stderr.write('b'); process.exit(3)"],
      stdin: null, cwd: process.cwd(), env: { PATH: process.env.PATH ?? "" }, signal: new AbortController().signal,
      onStdout: async (c) => void out.push(`out:${c}`), onStderr: async (c) => void out.push(`err:${c}`), onSpawn: async () => {},
    });
    expect(r).toMatchObject({ exitCode: 3, aborted: false, spawnError: null });
    expect(out.sort()).toEqual(["err:b", "out:a"]);
  });

  it("is kind `local` and chooses no working directory of its own", () => {
    expect(createLocalBackend()).toMatchObject({ kind: "local", cwd: null });
  });

  it("reports a missing binary as a spawn error and not a throw", async () => {
    const r = await createLocalBackend().exec({ command: "/nope/not/here", args: [], stdin: null, cwd: process.cwd(), env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    expect(r.spawnError).toContain("ENOENT");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `apps/server/src/environments/backend.ts`**

```ts
import type { EnvironmentDriver } from "@hindsight-os/shared";

/**
 * One command, run somewhere. The result is `SpawnResult` **field for field**, and the request is `SpawnOptions`
 * plus exactly one field (`timeoutMs`), which is what makes the local backend a wrapper rather than a translation
 * — and what makes this refactor provably behaviour preserving. An adapter that wants to run something calls this;
 * it never imports node:child_process.
 *
 * Two things had to be true for `exec: (r) => spawnWithStreams(r)` to compile, and both are done in this task:
 * `SpawnOptions.graceMs` is `?: number` on `main` with no `| undefined`, so under `exactOptionalPropertyTypes` the
 * assignment is **TS2379** (verified; the plan first said TS2375) — `spawn.ts` gains the `| undefined`
 * (`abortSignalName` already has it), which was checked to be both necessary and sufficient. `timeoutMs`
 * has no counterpart in `SpawnOptions`, so the local backend drops it, which is honest because the local backend
 * has no way to enforce a ceiling the caller's AbortSignal is not already enforcing.
 */
export interface ExecRequest {
  command: string;
  args: string[];
  stdin: string | null;
  /** The directory the command runs in. A backend with its own `cwd` ignores a local path it cannot reach. */
  cwd: string;
  env: Record<string, string>;
  signal: AbortSignal;
  graceMs?: number | undefined;
  abortSignalName?: NodeJS.Signals | undefined;
  /** A hard ceiling the backend enforces itself; the local backend leaves it to the caller's AbortSignal. */
  timeoutMs?: number | undefined;
  onStdout(chunk: string): Promise<void>;
  onStderr(chunk: string): Promise<void>;
  onSpawn(pid: number): Promise<void>;
}

export interface ExecOutcome {
  exitCode: number | null;
  signal: string | null;
  aborted: boolean;
  timedOut: boolean;
  /** A failure to start at all. Never a throw: a backend that cannot run the command says so in a field. */
  spawnError: string | null;
}

export interface ExecutionBackend {
  readonly kind: EnvironmentDriver;
  /**
   * The directory commands run in when the backend decides, or null when the caller's `cwd` is authoritative.
   * `local` is null (the adapter's configured cwd wins). A remote backend returns a remote path, and an adapter
   * must not try to resolve a local path against it.
   */
  readonly cwd: string | null;
  exec(request: ExecRequest): Promise<ExecOutcome>;
}
```

`apps/server/src/environments/local.ts` is nine lines: `createLocalBackend(): ExecutionBackend` returning `{ kind: "local", cwd: null, exec: (r) => spawnWithStreams(r) }`, with a comment saying the signature match is deliberate and that changing `SpawnOptions` means changing `ExecRequest` in the same commit.

`apps/server/src/environments/shell.ts` holds `shellQuote` and `buildRemoteScript`, used by `ssh.ts` and both providers. It sources no profile, by the firm rule in Paperclip's own `SANDBOX-REQUIREMENTS.md`: the sandbox owner supplies a ready PATH, and the runtime never writes or reads a profile file.

- [ ] **Step 4: The adapter contract**

`AdapterExecutionContext` gains one field, documented where the others are:

```ts
  /** Where this run's commands go. The `local` backend is a process on this machine; the others are not. */
  exec: ExecutionBackend;
```

`AdapterModule` gains one:

```ts
  /**
   * The drivers this harness can run under. `claude_local` and `codex_local` are `["local"]` until the
   * agent-runtime images put their CLI on a sandbox's PATH (P4b); `http` is `["local"]` because an environment is
   * a claim about where work is contained and an http harness's work is never here in the first place, so
   * offering it a sandbox would read as containment and be none; `process` runs anywhere there is a shell.
   */
  drivers: readonly EnvironmentDriver[];
```

**Three** adapters get `drivers: ["local"]`: `claude_local`, `codex_local` and `http`. **Two** get `drivers: ["local", "ssh", "sandbox"]`: `process`, and `fake`.

The fake is the one that needs its reason written down, because `http` gets the opposite answer for a reason that looks like it should apply here too. The difference is who is being told something. `http` is a harness an operator can choose from the hire dialog, and a driver list is a promise to that operator about where their agent's work lands; `fake` is registered only under `HOS_FAKE_ADAPTER=1` and no operator ever picks it. What it does is call the agent API in-process over HTTP — it **never touches `ctx.exec` at all** — so no driver changes its behaviour by a single byte, and declaring all three is simply true. It is also load-bearing: the test harness's `defaultHarness` is `() => ({ kind: "fake", config: {} })` whenever `config.fakeAdapter` is on, which it is by default (`apps/server/src/test/harness.ts:175`, `:121`). With `drivers: ["local"]` the fake harness refuses every ssh and sandbox environment, and **every lease test in Task 10 throws `environment_unsupported_driver` before it reaches the provider** — six tests failing on a declaration that was never about them. Pinning `process` instead is not the fix either: `process` really does spawn, so Task 10's `ctx.fakeAdapter.calls[0]` has nothing in it.

Write the comment on the fake adapter itself:

```ts
  /** Every driver: this adapter calls the agent API in-process and never uses `ctx.exec`, so where it "runs" is
   *  not a fact about it. It is registered only under HOS_FAKE_ADAPTER=1, so no operator is being promised
   *  anything; what this does is let the lease seam be tested end to end without a real CLI. */
  drivers: ["local", "ssh", "sandbox"],
```

- [ ] **Step 5: `process` through the seam**

Three changes, and no fourth:

1. `spawnWithStreams(...)` becomes `ctx.exec.exec(...)`, with `env: childEnvironment(ctx.env)` **only when `ctx.exec.kind === "local"`** — the allowlist exists to decide what a child of *this* process inherits, and a remote shell inherits nothing of ours. A remote backend gets `ctx.env` plus the environment's own `envVars`, which the backend itself merges.
2. `resolveOnPath(command)` runs **only when `ctx.exec.kind === "local"`**. On a remote backend the command is passed through unresolved: the remote PATH is the remote owner's business, and `command -v` on this machine says nothing about theirs. A missing remote binary comes back as a non-zero exit with the shell's own message on stderr, which is already the adapter's `adapter_failed` path.
3. `cwd` is `ctx.exec.cwd ?? (configured cwd) ?? process.cwd()`.

`testEnvironment` is untouched and stays local-only: it is the operator's preflight on the agent page, it checks a binary on this machine, and `process.test.ts:42` pins its two check codes exactly.

- [ ] **Step 6: The executor passes one**

`executor.ts` builds `createLocalBackend()` and passes it as `ctx.exec`. Task 10 replaces that line with the acquired environment's backend; nothing else in the executor moves.

- [ ] **Step 7: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+9** (one `shellQuote`, five `buildRemoteScript`, three `local`) and **every existing adapter test green with no edit** — in particular `process.test.ts`, `claude-local/execute.test.ts`, `codex-local/execute.test.ts` and `harnesses.test.ts`. If one of them needed changing, the seam is not behaviour-preserving and the change is in the wrong place.

- [ ] **Step 8: Commit**

```
refactor(server): adapters run commands through an execution backend instead of spawning directly
```

---

### Task 5: The ssh driver

The second backend, and the one that proves the seam is a seam: no adapter changes, no provider exists yet, and a `process` agent on an ssh environment runs its command on another machine.

**Files:**
- Create: `apps/server/src/environments/ssh.test.ts`
- Modify: `apps/server/src/environments/ssh.ts` (it holds only `SSH_CONFIG_FIELDS` after Task 3), `apps/server/src/services/environments.ts` (`backendFor`)
- Test: `apps/server/src/environments/ssh.test.ts`

- [ ] **Step 1: Write the failing tests**

The backend is tested through an injected spawner, so nothing in CI tries to reach a host:

```ts
const spy = () => {
  const calls: SpawnOptions[] = [];
  return { calls, spawn: async (o: SpawnOptions) => { calls.push(o); await o.onStdout("ok"); return { exitCode: 0, signal: null, aborted: false, timedOut: false, spawnError: null }; } };
};

describe("the ssh backend", () => {
  it("runs the command through ssh with batch mode and a connect timeout", async () => {
    const s = spy();
    const backend = createSshBackend({ config: { host: "build.internal", user: "hos", port: 2222 }, credentials: {}, spawn: s.spawn });
    await backend.exec({ command: "node", args: ["-v"], stdin: null, cwd: "/w", env: { A: "1" }, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    const call = s.calls[0]!;
    expect(call.command).toBe("ssh");
    expect(call.args).toEqual([
      "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10",
      "-p", "2222", "hos@build.internal", "--", `cd '/w' && exec env A='1' 'node' '-v'`,
    ]);
  });

  it("writes a private key to a 0600 file, keeps it off the command line, and unlinks it afterwards", async () => {
    const s = spy();
    const backend = createSshBackend({ config: { host: "h", user: "u", privateKey: { secretKey: "SSH_PRIVATE_KEY" } }, credentials: { SSH_PRIVATE_KEY: "-----BEGIN OPENSSH PRIVATE KEY-----\n" }, spawn: s.spawn });
    await backend.exec({ command: "true", args: [], stdin: null, cwd: "/w", env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {} });
    const call = s.calls[0]!;
    const i = call.args.indexOf("-i");
    expect(i).toBeGreaterThan(-1);
    const keyPath = call.args[i + 1]!;
    expect(call.args.join(" ")).not.toContain("BEGIN OPENSSH");
    await expect(stat(keyPath)).rejects.toThrow(); // unlinked in the finally, not left in the temp directory
  });

  it("passes stdin through ssh's own stdin rather than staging a remote file", async () => {
    const s = spy();
    await createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn: s.spawn }).exec({
      command: "cat", args: [], stdin: "the prompt", cwd: "/w", env: {}, signal: new AbortController().signal, onStdout: async () => {}, onStderr: async () => {}, onSpawn: async () => {},
    });
    expect(s.calls[0]!.stdin).toBe("the prompt");
  });

  it("uses the environment's remoteCwd when the caller has no remote path of its own", () => {
    expect(createSshBackend({ config: { host: "h", user: "u", remoteCwd: "/srv/work" }, credentials: {}, spawn: spy().spawn }).cwd).toBe("/srv/work");
  });

  it("is kind `ssh`", () => {
    expect(createSshBackend({ config: { host: "h", user: "u" }, credentials: {}, spawn: spy().spawn }).kind).toBe("ssh");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `createSshBackend`**

```ts
/**
 * A machine the operator already has. `ssh` itself is the transport, run through the same `spawnWithStreams` the
 * local backend uses, so cancellation, the process-group kill and stream ordering are the behaviours P2 already
 * tests rather than a second implementation of them.
 *
 * `BatchMode=yes` means ssh never prompts: a host that wants a passphrase fails fast with a readable stderr
 * instead of hanging a run until the watchdog kills it. `StrictHostKeyChecking=accept-new` trusts a host the
 * first time and refuses it afterwards if the key changes, which is the behaviour an operator expects from a
 * machine they just set up and the only one that does not require them to pre-seed a known_hosts file.
 */
export function createSshBackend(input: { config: Record<string, unknown>; credentials: Record<string, string>; envVars?: Record<string, string>; spawn?: typeof spawnWithStreams }): ExecutionBackend;
```

The private key path: when `config.privateKey` names a key and `credentials` has its value, `exec` writes it with `writeFile(path, value, { mode: 0o600 })` into `mkdtemp(join(tmpdir(), "hos-ssh-"))`, passes `-i path`, and `rm`s the directory in a `finally`. The value is never an argument and never logged. When no key is configured, no `-i` is passed and ssh uses whatever the server process already has — an agent, or a key in the operator's `~/.ssh`.

`cwd` is `config.remoteCwd ?? null`; a null means the caller's `cwd` is used verbatim, which for a remote host is almost always wrong — hence the field, and hence the hint on it.

- [ ] **Step 4: `backendFor` in the environment service**

```ts
/**
 * The one place a stored environment becomes something that can run a command. Everything above it deals in rows;
 * everything below it deals in processes. Task 6 adds the third arm.
 */
async function backendFor(environment: EnvironmentRow): Promise<ExecutionBackend> {
  if (environment.driver === "local") return createLocalBackend();
  const credentials = await resolveCredentials(environment);
  if (environment.driver === "ssh") return createSshBackend({ config: environment.config, credentials, envVars: environment.envVars });
  throw new DomainError("environment_lease_unavailable", 502, sentences.environmentLeaseUnavailable(environment.name));
}
```

`resolveCredentials(environment)` walks the config for `{ secretKey }` values and reads each through `secrets.readValue`. A key the vault no longer has throws `environment_invalid_config` naming the key — never the value, which it does not have either.

- [ ] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+5**.

- [ ] **Step 6: Commit**

```
feat(server): the ssh driver runs a command on a machine the operator already has
```

---

### Task 6: The provider contract, the registry, the fake provider, and probing

The third backend arm and the capability endpoint. No real provider yet — this task ships the shape and a fake that fills it, so Tasks 7 and 8 are each one file plus a test and nothing structural.

**Files:**
- Create: `apps/server/src/environments/contract.ts`, `apps/server/src/environments/registry.ts`, `apps/server/src/environments/sandbox.ts`, `apps/server/src/environments/providers/fake.ts`, `apps/server/src/environments/providers.test.ts`, `apps/server/src/test/fake-provider.ts`
- Modify: `apps/server/src/services/environments.ts` (`fieldsFor`, `backendFor`, `probe`, `probeConfig`), `apps/server/src/routes/environments.ts`, `apps/server/src/app.ts` (**`AppDeps.providers`** and the `createServices` default — Step 4), `apps/server/src/config.ts` (one flag), `apps/server/src/test/harness.ts` (`ctx.fakeProvider`, and `providers` in `deps`), `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/environments-capabilities.test.ts` (new), `apps/server/src/routes/environments-probe.test.ts` (new), `apps/server/src/environments/providers.test.ts` (new)

- [ ] **Step 0: The fake provider and one fixture**

`apps/server/src/test/fake-provider.ts`:

```ts
/**
 * The provider every sandbox environment is opened through in tests. Nothing is created anywhere: `acquire`
 * returns an id this object made up, `exec` answers whatever `answer()` was told, and `released`/`destroyed`
 * record what the service did so a test can assert the lifecycle rather than the implementation.
 *
 * `capabilities` is mutable so one test can ask what a provider with `reusableLeases: false` does without a
 * second fake, which is the whole point of a declared capability model.
 */
export function createFakeProvider() {
  const state = {
    capabilities: { savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false, interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false },
    acquired: [] as Array<{ companyId: string; environmentId: string | null; runId: string | null; credentials: Record<string, string> }>,
    released: [] as string[],
    resumed: [] as string[],
    destroyed: [] as string[],
    /**
     * The context each `destroy` was called with. The reaper's whole job is to tear down leases whose environment
     * may already be deleted, so "what did it have to call the provider with" is the assertion that matters, and
     * `destroyed` (ids only) cannot make it.
     */
    destroyedWith: [] as Array<{ name: string; config: Record<string, unknown>; credentials: Record<string, string>; environmentId: string | null }>,
    execs: [] as Array<{ leaseId: string; command: string; args: string[]; env: Record<string, string>; cwd: string }>,
    probeOk: true,
    probeMessage: "fake sandbox answered",
    /** Non-empty makes `validateConfig` refuse with exactly these strings, for the invalidConfig probe sentence. */
    validateErrors: [] as string[],
    failAcquire: null as string | null,
    /** Set with `failAcquire` to model a provider that made something and then threw: the pending_cleanup path. */
    partialLeaseId: null as string | null,
    answer: { exitCode: 0, stdout: "", stderr: "" },
  };
  // `module` is the SandboxProviderModule the registry registers; the object above is the test's handle on it.
  // `resume` is present unconditionally and the module's `capabilities.reusableLeases` is read from `state`, so a
  // test can flip the capability and watch the service stop calling it — which is the capability model's own test.
  // `Object.assign(state, …)`, never `{ ...state, … }`: the module's closures read `state`, and a spread hands the
  // caller a copy, so `ctx.fakeProvider.probeOk = false` / `.validateErrors = [...]` / `.failAcquire = …` /
  // `.capabilities.reusableLeases = …` would steer nothing. Arrays survive a spread (shared reference), which is
  // exactly what makes the bug quiet — half the assertions keep working. See Task 1 Step 7, finding 4.
  return Object.assign(state, { module: /* built from state */ ({} as SandboxProviderModule), reset(): void {} });
}
```

The fake's `configFields` are two: `token` (`kind: "secret"`, required, `derivedSecretKey: "FAKE_TOKEN"`) and `reuseLease` (`kind: "boolean"`, not required). The second exists because `normalizeConfig` drops unknown keys, so without a declared field Task 10's two reusable-lease tests would set `reuseLease: true`, have it silently removed, and assert against a policy that was never applied — and those two tests are the only proof in P4a that the capability declaration actually drives behaviour, since both real providers declare `reusableLeases: false`.

`apps/server/src/test/harness.ts` gains `fakeProvider: ReturnType<typeof createFakeProvider>`, built in `createTestContext`, **passed into `createProviderRegistry({ includeFake: true, fake: fakeProvider.module })` and from there into `deps.providers`** (Step 4), and cleared by `reset()`, exactly as `fakeMcp` is. Without the injection the handle is a handle on nothing: the app would build its own fake and every `ctx.fakeProvider.*` assertion below would read an untouched array.

And in `apps/server/src/test/fixtures.ts`:

```ts
/** A sandbox environment on the fake provider, with its one credential already in the vault. */
export async function aSandboxEnvironment(ctx: TestContext, companyId: string, over: Record<string, unknown> = {}) {
  await ctx.services.secrets.put(companyId, "FAKE_TOKEN", "fake-token-value");
  return (await created(ctx, `/api/v1/companies/${companyId}/environments`, {
    name: "Cloud", driver: "sandbox", provider: "fake", config: { token: { secretKey: "FAKE_TOKEN" } }, ...over,
  })) as { id: string; name: string; provider: string };
}
```

- [ ] **Step 1: Write the failing tests**

`providers.test.ts` — the declaration-is-a-promise tests, which run over **every registered provider** so Tasks 7 and 8 inherit them:

```ts
import { createProviderRegistry } from "./registry";

const providers = createProviderRegistry({ includeFake: true }).list();

describe.each(providers.map((p) => [p.key, p] as const))("%s declares what it implements", (_key, provider) => {
  it("implements probe when it declares a probe", () => {
    if (provider.capabilities.savedProbe || provider.capabilities.unsavedProbe) expect(typeof provider.probe).toBe("function");
  });

  it("implements acquire, release, destroy and exec when it declares run execution", () => {
    if (!provider.capabilities.runExecution) return;
    for (const m of ["acquire", "release", "destroy", "exec"] as const) expect(typeof provider[m]).toBe("function");
  });

  it("implements resume if and only if it declares reusable leases", () => {
    expect(typeof provider.resume === "function").toBe(provider.capabilities.reusableLeases);
  });

  it("declares nothing P4a has no code for", () => {
    expect([provider.capabilities.interactiveSetup, provider.capabilities.templateCapture, provider.capabilities.templateDelete, provider.capabilities.loginTerminal]).toEqual([false, false, false, false]);
  });

  it("names every secret field with a derived key, so the operator never invents one", () => {
    for (const field of provider.configFields.filter((f) => f.kind === "secret")) {
      expect(field.derivedSecretKey, `${provider.key}.${field.key}`).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it("validateConfig is pure: it reads no network and refuses an empty config with a sentence per problem", () => {
    const result = provider.validateConfig({});
    if (result.ok) return; // a provider with no required field is allowed
    expect(result.errors.length).toBeGreaterThan(0);
    for (const e of result.errors) expect(e).not.toMatch(/undefined|\[object/);
  });

  /**
   * The bound on the Conventions block's one declared exemption. A provider's strings live in the provider and
   * not in `en.json`, which is what makes P4b's six providers a server change — and the price of that is that
   * they may only ever talk about the provider's own configuration. The moment one of them says "run", "task",
   * "agent" or "retries at", it is a sentence about the operator's situation and belongs in `en.json` like
   * everything else. This is the test that notices.
   */
  it("says nothing about a run, a task, an agent or a time — the exemption is for field vocabulary only", () => {
    const strings = [provider.displayName, provider.description, ...provider.configFields.flatMap((f) => [f.label, f.hint ?? "", f.placeholder ?? ""])];
    const errors = provider.validateConfig({});
    if (!errors.ok) strings.push(...errors.errors);
    for (const s of strings) expect(s, `${provider.key}: "${s}"`).not.toMatch(/\b(run|runs|task|tasks|agent|agents|company|retry|retries|minute|hour|yesterday)\b/i);
  });

  it("documents what destroy does with something already gone, rather than leaving the reaper to find out", () => {
    // The reaper calls `destroy` on every row it exists for, and whether a provider resolves or throws on a thing
    // that is already gone decides whether that row ends `released` or spends five attempts ending `failed`. The
    // behaviour differs honestly per provider, so what is asserted here is that each one says which — and the
    // provider's own test file, where the transport is a fake and no call leaves the machine, proves it.
    expect(provider.destroyOnMissing).toMatch(/^(resolves|throws)$/);
  });
});
```

`destroyOnMissing: "resolves" | "throws"` is one declared field on `SandboxProviderModule`, next to `capabilities`, and it is not decoration: the reaper reads it to decide whether a throw means "retry this" or "this is as done as it gets", and `kubernetes.test.ts`, `modal.test.ts` and the fake each assert their own value against their own fake transport. **These tests do not live in `providers.test.ts`**, which is parameterised over the live registry and must never make a call: a `destroy` against a real `createKubernetesProvider()` with an empty config would reach `fetch`, and against a real `createModalProvider()` would open a gRPC client with empty credentials and could hang CI.

`environments-capabilities.test.ts`:

```ts
it("reports the drivers, the per-harness matrix and each provider's own declaration", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const body = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/capabilities`)).json()) as EnvironmentCapabilities;
  expect(body.drivers).toEqual(["local", "ssh", "sandbox"]);
  expect(body.harnesses.find((h) => h.kind === "process")?.drivers).toEqual({ local: "supported", ssh: "supported", sandbox: "supported" });
  expect(body.harnesses.find((h) => h.kind === "claude_local")?.drivers).toEqual({ local: "supported", ssh: "unsupported", sandbox: "unsupported" });
  // Only the fake is registered in this task; Tasks 7 and 8 each add a provider and extend this list in their own
  // step, exactly as they extend `createProviderRegistry`. See Task 1 Step 7, finding 5.
  expect(body.providers.map((p) => p.key)).toEqual(["fake"]);
});

it("no config field anywhere declares a default that is a credential", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const body = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/capabilities`)).json()) as EnvironmentCapabilities;
  for (const p of body.providers) for (const f of p.configFields) if (f.kind === "secret") expect(f.default).toBeUndefined();
});
```

`environments-probe.test.ts`:

```ts
it("probes a saved environment and stores the result on the row", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await aSandboxEnvironment(ctx, company.id);
  const probe = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${env.id}/probe`, {})).json()) as EnvironmentProbeResult;
  expect(probe).toMatchObject({ ok: true, code: "environments.probe.ok" });
  const saved = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${env.id}`)).json()) as { lastProbe: EnvironmentProbeResult | null };
  expect(saved.lastProbe?.ok).toBe(true);
});

it("a failed probe carries the provider's own words for the disclosure, and a renderable code for the sentence", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await aSandboxEnvironment(ctx, company.id);
  ctx.fakeProvider.probeOk = false;
  ctx.fakeProvider.probeMessage = "ImagePullBackOff: manifest for node:24 not found";
  const probe = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${env.id}/probe`, {})).json()) as EnvironmentProbeResult;
  expect(probe).toMatchObject({ ok: false, code: "environments.probe.failed" });
  expect(probe.providerMessage).toContain("ImagePullBackOff");
});

it("probes an unsaved draft, so the create form can say yes before anything is stored", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  await ctx.services.secrets.put(company.id, "FAKE_TOKEN", "v");
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments/probe-config`, { driver: "sandbox", provider: "fake", config: { token: { secretKey: "FAKE_TOKEN" } } });
  expect(res.status).toBe(200);
  expect(((await res.json()) as EnvironmentProbeResult).ok).toBe(true);
  expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: unknown[] }).items).toHaveLength(1); // only Local; the draft was not stored
});

it("an unsaved probe never accepts a pasted value in place of a key", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments/probe-config`, { driver: "sandbox", provider: "fake", config: { token: "ak-live-pasted" } });
  expect(res.status).toBe(422);
});

it("probing the local environment answers without touching a provider", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const local = await theLocalEnvironment(ctx, company.id);
  expect(((await (await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${local.id}/probe`, {})).json()) as EnvironmentProbeResult).ok).toBe(true);
  expect(ctx.fakeProvider.acquired).toHaveLength(0);
});

it("a sandbox backend runs a command through its provider and tears the lease down after a probe", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await aSandboxEnvironment(ctx, company.id);
  await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${env.id}/probe`, {});
  expect(ctx.fakeProvider.execs.map((e) => e.command)).toEqual(["sh"]);
  expect(ctx.fakeProvider.destroyed).toHaveLength(1); // a probe's lease is never left behind
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `apps/server/src/environments/contract.ts`**

```ts
/**
 * What the service hands a provider for one call. `credentials` is already resolved from the vault — a provider
 * never sees a key, never reads `process.env`, and never puts a value on a command line. `config` is the stored
 * config with its `{ secretKey }` values still in place, because a provider sometimes needs to know *which* key
 * was used (for a log line that names the key and not the value).
 *
 * Every field here is available **from the lease row alone**, which is the property the reaper depends on: a
 * `pending_cleanup` lease outlives its environment by design (`on delete set null`), so a context built by
 * joining to `environments` would be unbuildable for exactly the rows the reaper exists for. `acquire` snapshots
 * `name` and `config` onto the lease, the reaper re-resolves `credentials` from the snapshot's keys, and
 * `environmentId` is nullable because after the delete there is no id and nothing a teardown does needs one —
 * labels and tags are written at create time, not at destroy time.
 */
export interface ProviderContext {
  companyId: string;
  /** Null for a reaper context whose environment has been deleted. Nothing in `release`/`destroy` reads it. */
  environmentId: string | null;
  name: string;
  config: Record<string, unknown>;
  credentials: Record<string, string>;
  log: Logger;
}

/** What `acquire` and `resume` return, and what the lease row stores. Nothing here is a credential. */
export interface ProviderLease {
  providerLeaseId: string;
  metadata: Record<string, unknown>;
  /** When the provider will reclaim this itself, if it will. The reaper uses it; nothing depends on it. */
  expiresAt: Date | null;
  /** Where commands run. Becomes the backend's `cwd`. */
  remoteCwd: string;
}

export interface ProviderExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The provider could not run anything at all. The backend turns this into `spawnError`, never a throw. */
  startFailure: string | null;
}

export interface ProviderProbe {
  ok: boolean;
  /** Verbatim, for the "What the provider said" disclosure. The provider composes no operator sentence. */
  message: string;
}

export interface SandboxProviderModule {
  key: SandboxProviderKey;
  displayName: string;
  description: string;
  capabilities: SandboxProviderCapabilities;
  configFields: EnvironmentConfigField[];
  /**
   * What `destroy` does when the thing is already gone, declared because the reaper branches on it and because
   * the honest answer is not the same for every provider. `"resolves"`: the provider can tell (Kubernetes gets a
   * 404) and the reaper marks the row `released` on the first attempt. `"throws"`: the provider cannot tell a
   * missing sandbox from a failed call (Modal), so it does not guess and the reaper retries to `cleanupAttempts`.
   * Not in the eight `capabilities` booleans: those are about what the operator can be offered, this is about
   * how a teardown failure is read.
   */
  destroyOnMissing: "resolves" | "throws";
  /** Pure, synchronous, offline. Called on create, on patch and before every probe. */
  validateConfig(config: Record<string, unknown>): { ok: true } | { ok: false; errors: string[] };
  probe(ctx: ProviderContext): Promise<ProviderProbe>;
  acquire(ctx: ProviderContext, input: { runId: string | null; leasePolicy: "ephemeral" | "reusable" }): Promise<ProviderLease>;
  /**
   * Present if and only if `capabilities.reusableLeases`, and it must be able to **answer null** — not merely be
   * callable. In P4a only the fake provider implements it: neither real provider can prove a sandbox is still
   * alive with the APIs it has, and a `resume` that cannot return null hands every later run a dead handle.
   * See the `reusableLeases` decision.
   */
  resume?(ctx: ProviderContext, providerLeaseId: string): Promise<ProviderLease | null>;
  /** End of a run. A reusable lease is detached; an ephemeral one is destroyed. */
  release(ctx: ProviderContext, lease: { providerLeaseId: string; metadata: Record<string, unknown>; leasePolicy: "ephemeral" | "reusable" }): Promise<void>;
  /**
   * Unconditional teardown, used by the reaper and by a probe. **Idempotent**: calling it twice must never make
   * things worse. Whether it *resolves* on something already gone is the provider's own honest answer and is
   * documented per provider, because it is not the same answer twice: Kubernetes returns a 404 and resolves;
   * Modal gives no documented way to tell "already terminated" from "the call failed", so it throws rather than
   * guess, and `cleanupAttempts` is the backstop — five cheap calls, then a `failed` row carrying the provider's
   * own words where the operator can read them. A provider that swallowed an error it could not classify would
   * be reporting a sandbox as torn down while it was still billing.
   */
  destroy(ctx: ProviderContext, lease: { providerLeaseId: string; metadata: Record<string, unknown> }): Promise<void>;
  exec(ctx: ProviderContext, lease: { providerLeaseId: string; metadata: Record<string, unknown> }, request: ProviderExecRequest): Promise<ProviderExecResult>;
}
```

`ProviderExecRequest` is `{ command, args, stdin, cwd, env, timeoutMs, signal }` — no stream callbacks. **A provider returns buffered output**, and `sandbox.ts` replays it through the backend's `onStdout`/`onStderr` once the call settles. This is a real limitation, stated here so nobody looks for streaming and concludes it was forgotten: Modal's `ContainerProcess` streams, a Kubernetes Job's log does not, and an adapter that needs incremental output (`claude_local`, `codex_local`) is `local`-only in P4a anyway. P4b, which makes those adapters sandbox-capable, is also where streaming exec belongs.

- [ ] **Step 4: The registry and the sandbox backend**

```ts
/**
 * Static, like `createAdapterRegistry`, down to the injection seam: `fake` lets the caller hand in **its own**
 * fake module, which is the only way a test can assert on what the provider was asked to do. The adapter registry
 * has had exactly this since P2 (`RegistryOptions.fake?: AdapterModule` at `apps/server/src/adapters/registry.ts:18`,
 * passed by `apps/server/src/test/harness.ts:156`), and without it `ctx.fakeProvider.acquired` / `.released` /
 * `.destroyed` / `.resumed` / `.failAcquire` / `.probeOk` / `.capabilities` are a handle on an object the server
 * never sees. P4b appends to `modules`.
 */
export interface ProviderRegistryOptions {
  includeFake: boolean;
  /** The test harness passes its own instance so a suite can steer it, exactly as it does for the fake harness. */
  fake?: SandboxProviderModule | undefined;
}

/** Declared here, not assumed: without it `get: (key) =>` is TS7006 (Task 1 Step 7, finding 3). */
export interface ProviderRegistry {
  get(key: SandboxProviderKey): SandboxProviderModule | null;
  list(): SandboxProviderModule[];
  declarations(): SandboxProviderDeclaration[];
}

export function createProviderRegistry(options: ProviderRegistryOptions): ProviderRegistry {
  // Empty in Task 6: `createKubernetesProvider` is written in Task 7 and `createModalProvider` in Task 8, and each
  // of those tasks adds its own line here — which is also what makes `providers.test.ts` contribute 8 per
  // registered provider (8 in Task 6, 16 after Task 7, 24 after Task 8). See Task 1 Step 7, finding 5.
  const modules: SandboxProviderModule[] = [];
  if (options.includeFake) modules.push(options.fake ?? createFakeProviderModule());
  return { get: (key) => modules.find((m) => m.key === key) ?? null, list: () => [...modules], declarations: () => modules.map(toDeclaration) };
}
```

`includeFake` follows `config.fakeAdapter` — the same `HOS_FAKE_ADAPTER=1` the fake harness uses, because the Playwright flow needs both and a second flag would be a second thing to remember. Add one line to the `HOS_FAKE_ADAPTER` doc comment in `config.ts` saying so.

**And the registry has to be injectable, not just its fake.** `AppDeps` (`apps/server/src/app.ts:97`) gains one optional field beside the one it already has for adapters, and `createServices` defaults it the same way:

```ts
  /** Built once by index.ts (the harness builds its own with the steerable fake); defaults to a registry with the fake outside production. */
  registry?: AdapterRegistry | undefined;
  /** Same shape, same reason, for sandbox providers. */
  providers?: ProviderRegistry | undefined;
```

```ts
  const providers = deps.providers ?? createProviderRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production" });
```

and in `apps/server/src/test/harness.ts`, beside `const registry = createAdapterRegistry({ includeFake: true, fake: fakeAdapter, detect: false })`:

```ts
  const fakeProvider = createFakeProvider();
  const providers = createProviderRegistry({ includeFake: true, fake: fakeProvider.module });
```

with `providers` added to `deps`, `fakeProvider` added to `TestContext` beside `fakeAdapter` and `fakeMcp`, and `fakeProvider.reset()` called from `ctx.reset()` where `fakeMcp.reset()` already is.

`apps/server/src/environments/sandbox.ts` turns a provider plus a lease into an `ExecutionBackend`: `kind: "sandbox"`, `cwd: lease.remoteCwd`, and an `exec` that builds the script with `buildRemoteScript`, calls `provider.exec`, replays `stdout`/`stderr` through the callbacks in that order, and maps `startFailure` to `spawnError`. `onSpawn` is called with `-1`: there is no local pid, and a backend that invented one would be lying to the watchdog.

- [ ] **Step 5: Probing, saved and unsaved**

`probe(companyId, id)` and `probeConfig(companyId, draft)` share one function. For `local` it answers `{ ok: true, code: "environments.probe.ok" }` without touching anything. For `ssh` it runs `printf hos-probe` through the backend. For `sandbox` it calls `provider.validateConfig`, then `provider.probe`, and — because a probe that only checks credentials proves nothing about whether work can run — **acquires a lease, execs `sh -c 'printf hos-probe'`, and destroys the lease in a `finally`**. A probe never leaves a lease behind; the test above asserts the `destroy`.

The result is `{ ok, code, params, providerMessage, durationMs, at }` and is written to `environments.lastProbe`, `lastProbeOk` and `lastProbeAt`. `code` is one of `environments.probe.ok`, `environments.probe.failed`, `environments.probe.invalidConfig` — three keys in `en.json`, rendered by the web, composed by nobody.

**`params` carries only machine values** — a provider's `displayName`, a count, a duration, a timestamp — and never a provider string. When `validateConfig` refuses, its `errors` go into `providerMessage` and the rendered sentence is *"{provider} refused this configuration."*, full stop; the problems appear under the same "What the provider said" disclosure the real provider message uses. This is the line the Conventions block's declared exemption stops at: a provider may own the words on its own form, and it may not have its words spliced into a sentence the product renders, because then the exemption has quietly swallowed the rule. Add one test:

```ts
it("a config the provider refuses renders our sentence and puts the provider's words behind the disclosure", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await aSandboxEnvironment(ctx, company.id);
  // `validateErrors` is a steering knob on the fake, like `probeOk`: a stored config can stop validating when a
  // provider tightens a rule, which is exactly when this sentence is read.
  ctx.fakeProvider.validateErrors = ["The token does not look like one of ours."];
  const probe = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/environments/${env.id}/probe`, {})).json()) as EnvironmentProbeResult;
  expect(probe).toMatchObject({ ok: false, code: "environments.probe.invalidConfig" });
  expect(Object.keys(probe.params)).toEqual(["provider"]);
  expect(probe.providerMessage).toContain("does not look like one of ours");
});
```

- [ ] **Step 6: The routes**

| Method | Path |
|---|---|
| `GET` | `/api/v1/companies/{companyId}/environments/capabilities` |
| `POST` | `/api/v1/companies/{companyId}/environments/{id}/probe` |
| `POST` | `/api/v1/companies/{companyId}/environments/probe-config` |

`/environments/capabilities` and `/environments/probe-config` are static segments under the same prefix as `/environments/{id}`; register them **before** the `{id}` routes so Hono matches the literal first, and add one test that `GET …/environments/capabilities` is not read as an environment id.

**`doc.paths` grows by 3.** New components: `EnvironmentCapabilities`, `SandboxProviderCapabilities`, `SandboxProviderDeclaration`, `EnvironmentConfigField`, `EnvironmentProbeConfig`. Paste what the diff prints.

- [ ] **Step 7: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+18**, `openapi.test.ts` green at **171 paths**. The breakdown, so a wrong number says which file: `providers.test.ts` **8** (it is parameterised over the registry and only the fake is registered in this task), `environments-capabilities.test.ts` **3** (the two above plus the one asserting `…/environments/capabilities` is not matched as an `{id}`), `environments-probe.test.ts` **7** (six above plus the `invalidConfig` params test). Tasks 7 and 8 each add **8** more to `providers.test.ts` for free, and Task 8 brings the provider-declaration test that moved out of `environments-capabilities.test.ts`; their "Expected" lines account for it.

- [ ] **Step 8: Commit**

```
feat(server): the sandbox provider contract, its registry, and probing a place before you use it
```

---

### Task 7: The `kubernetes` provider, the reference implementation

The provider that needs no vendor account: an operator with any cluster — kind, k3s, EKS, a shared dev cluster — can create a Service Account, paste its token, and probe green. It is expressed by exactly the same `SandboxProviderModule` as the hosted one, which is the point of having it.

**Files:**
- Create: `apps/server/src/environments/providers/kubernetes.ts`, `apps/server/src/environments/providers/kubernetes.test.ts`, `docs/environments/kubernetes.md`
- Modify: `apps/server/src/environments/registry.ts` (one line: `modules.push(createKubernetesProvider())`), `apps/server/src/routes/environments-capabilities.test.ts` (its key assertion becomes `["fake", "kubernetes"]`)
- Test: `apps/server/src/environments/providers/kubernetes.test.ts`, and `providers.test.ts` from Task 6 picks it up with no edit

- [ ] **Step 0: `recordedKube(answers)`**

Module-scope in the test file. The provider takes a `fetch`-shaped transport, so every test is a recorded conversation and nothing reaches a cluster:

```ts
/**
 * A recorded Kubernetes API. Keyed `"${method} ${pathname}"`, values answered in order so a test can script
 * "the Job is not finished, then it is". An unrecorded request throws with its key, which is the failure you
 * want: it names the call the provider made that the test did not expect.
 */
function recordedKube(answers: Record<string, Array<{ status?: number; body?: unknown; text?: string }>>) {
  const calls: Array<{ method: string; url: string; body: unknown; headers: Record<string, string> }> = [];
  const fetchImpl: KubeFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const key = `${method} ${new URL(url).pathname}`;
    // Header keys are compared lowercase: the provider writes `authorization`, and a test that asserted
    // `headers.Authorization` would pass or fail on a capital letter rather than on behaviour.
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null, headers });
    const queue = answers[key];
    if (!queue || queue.length === 0) throw new Error(`recordedKube: no answer for ${key}`);
    const next = queue.length === 1 ? queue[0]! : queue.shift()!;
    return new Response(next.text ?? JSON.stringify(next.body ?? {}), { status: next.status ?? 200, headers: { "content-type": next.text ? "text/plain" : "application/json" } });
  };
  return { calls, fetchImpl };
}
```

`KubeFetch` is declared on the provider, not borrowed from the global:

```ts
/**
 * The shape of the one transport this provider uses. **Not `typeof fetch`**: `fetch`'s first parameter is
 * `RequestInfo | URL`, so under `strictFunctionTypes` a `(url: string, init?: RequestInit) => …` is not
 * assignable to it (parameters are contravariant) and `{ fetchImpl: k.fetchImpl }` is TS2322. Narrowing the dep
 * instead of widening the test is the right direction: the provider only ever calls it with a string it built.
 */
export type KubeFetch = (url: string, init?: RequestInit) => Promise<Response>;
```

```ts
const ctx = (over: Record<string, unknown> = {}) => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Cluster",
  config: { apiServerUrl: "https://k8s.test", namespace: "hos", image: "node:24", token: { secretKey: "K8S_API_TOKEN" }, ...over },
  credentials: { K8S_API_TOKEN: "sa-token-value" },
  log: silentLog,
});
```

- [ ] **Step 1: Write the failing tests**

```ts
describe("the kubernetes provider", () => {
  it("declares a Job backend: run execution, no reusable leases, and none of the P4b surfaces", () => {
    expect(createKubernetesProvider().capabilities).toEqual({
      savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false,
      interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false,
    });
  });

  it("refuses a config with no API server, no namespace, no image and no token, one sentence each", () => {
    const r = createKubernetesProvider().validateConfig({});
    expect(r.ok).toBe(false);
    expect((r as { errors: string[] }).errors).toHaveLength(4);
  });

  it("refuses an apiServerUrl that is not https, because a Service Account token on plain http is a leak", () => {
    const r = createKubernetesProvider().validateConfig({ apiServerUrl: "http://k8s.test", namespace: "hos", image: "node:24", token: { secretKey: "K8S_API_TOKEN" } });
    expect(r.ok).toBe(false);
  });

  it("acquires a lease without calling the cluster, because a Job backend has nothing to hold open", async () => {
    const k = recordedKube({});
    const lease = await createKubernetesProvider({ fetchImpl: k.fetchImpl }).acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(k.calls).toHaveLength(0);
    expect(lease.providerLeaseId).toMatch(/^hos-/);
    expect(lease.remoteCwd).toBe("/workspace");
  });

  it("makes the working directory it promised, because `node:24` has no /workspace", async () => {
    // `remoteCwd: "/workspace"` is a promise to the backend, and the default image does not keep it: without
    // this, the very first command is `cd '/workspace'`, the shell answers `can't cd to /workspace`, and every
    // run in a freshly configured cluster fails with a message about a directory nobody chose. Belt and braces:
    // `workingDir` on the container (which the kubelet creates) and `mkdir -p` in the script (which does not
    // depend on that being true of every runtime).
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<{ workingDir: string; args: string[] }> } } } }).spec.template.spec.containers[0]!;
    expect(container.workingDir).toBe("/workspace");
    expect(container.args[0]).toMatch(/^mkdir -p '\/workspace' && cd '\/workspace' && exec /);
  });

  it("runs a command as a Job, waits for it, reads the pod log, and deletes the Job", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "hos-abc" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/hos-abc": [
        { body: { status: {} } },
        { body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } },
      ],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [{ metadata: { name: "hos-abc-9xk2" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/hos/pods/hos-abc-9xk2/log": [{ text: "hello\n" }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/hos-abc": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "echo", args: ["hello"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r).toMatchObject({ exitCode: 0, stdout: "hello\n", timedOut: false, startFailure: null });
    // POST the Job, then per poll: the Job, then the pod (the pod read is what makes step 4's early bail-out
    // possible; a pod that is Pending-and-waiting ends the call, a Succeeded one does not). Then the log, then
    // the delete. The pod answer is a one-element queue, so `recordedKube` replays it for both polls.
    expect(k.calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/").at(-1)}`)).toEqual([
      "POST jobs", "GET hos-abc", "GET pods", "GET hos-abc", "GET pods", "GET log", "DELETE hos-abc",
    ]);
  });

  it("puts the Service Account token in the Authorization header and never in a manifest or an argument", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    await provider.probe(ctx()).catch(() => undefined);
    const post = k.calls.find((c) => c.method === "POST")!;
    expect(post.headers.authorization).toBe("Bearer sa-token-value");
    expect(JSON.stringify(post.body)).not.toContain("sa-token-value");
  });

  it("passes the command through sh -c with its environment, and never on the Job's own command line", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: { SECRET_ISH: "v" }, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const container = (k.calls[0]!.body as { spec: { template: { spec: { containers: Array<{ command: string[]; args: string[]; env: Array<{ name: string; value: string }> }> } } } }).spec.template.spec.containers[0]!;
    expect(container.command).toEqual(["sh", "-c"]);
    expect(container.args[0]).toContain(`exec env SECRET_ISH='v' 'node' '-v'`);
    expect(container.env).toEqual([]); // the script carries it, so nothing lands in the Job spec where kubectl describe would print it
  });

  it("gives the deadline a startup budget, because it is measured from Job start and not from container start", async () => {
    // `activeDeadlineSeconds` runs from when the Job starts, so it covers scheduling, scale-up and the image
    // pull. Setting it to ceil(timeoutMs/1000) reports a 60 s command behind a 90 s pull as a timeout, and the
    // command never ran. The budget is declared (`startupBudgetSeconds`, default 120) rather than guessed.
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    const spec = (k.calls[0]!.body as { spec: { ttlSecondsAfterFinished: number; activeDeadlineSeconds: number; backoffLimit: number } }).spec;
    expect(spec).toMatchObject({ ttlSecondsAfterFinished: 900, backoffLimit: 0 });
    expect(spec.activeDeadlineSeconds).toBe(121); // ceil(timeoutMs / 1000) + startupBudgetSeconds
  });

  it("an image that will not pull is a start failure in the cluster's own words, not a timeout", async () => {
    // This is the exemplar message the probe panel and `docs/environments/kubernetes.md` both show. Without the
    // poll reading the pod's waiting reason it is unreachable: `backoffLimit: 0` means an ImagePullBackOff pod
    // never terminates and never fails the Job, so the only exit is DeadlineExceeded — minutes later, with the
    // pods already garbage-collected, an empty pod list and no log. A provider whose own documentation shows a
    // message it cannot produce is the defect this slice exists to catch.
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/hos/pods": [
        { body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", containerStatuses: [{ state: { waiting: { reason: "ImagePullBackOff", message: "manifest for node:24 not found" } } }] } }] } },
      ],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.timedOut).toBe(false);
    expect(r.startFailure).toContain("ImagePullBackOff");
    expect(r.startFailure).toContain("manifest for node:24 not found");
  });

  it("a pod nothing will schedule says so too, rather than waiting out the deadline", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { active: 1 } } }],
      "GET /api/v1/namespaces/hos/pods": [
        { body: { items: [{ metadata: { name: "j-1" }, status: { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/3 nodes are available: insufficient cpu" }] } }] } },
      ],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("insufficient cpu");
  });

  it("labels every Job with the company and the environment, so an operator can find what we made", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: "33333333-3333-7333-8333-333333333333", leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal }).catch(() => undefined);
    expect((k.calls[0]!.body as { metadata: { labels: Record<string, string> } }).metadata.labels).toMatchObject({
      "hindsight-os/company": "11111111-1111-7111-8111-111111111111",
      "hindsight-os/environment": "22222222-2222-7222-8222-222222222222",
    });
  });

  it("a 401 from the cluster is a start failure with a readable reason and no token in it", async () => {
    const k = recordedKube({ "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 401, body: { message: "Unauthorized" } }] });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(r.startFailure).toContain("401");
    expect(r.startFailure).not.toContain("sa-token-value");
  });

  it("a Job that runs past its deadline comes back timedOut rather than hanging the run", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "j" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/j": [{ body: { status: { failed: 1, conditions: [{ type: "Failed", status: "True", reason: "DeadlineExceeded" }] } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [] } }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/j": [{ body: {} }],
    });
    const provider = createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(await provider.exec(ctx(), lease, { command: "sleep", args: ["99"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 1000, signal: new AbortController().signal })).toMatchObject({ timedOut: true, exitCode: null });
  });

  it("probe runs one Job and says what the cluster said", async () => {
    const k = recordedKube({
      "POST /apis/batch/v1/namespaces/hos/jobs": [{ status: 201, body: { metadata: { name: "p" } } }],
      "GET /apis/batch/v1/namespaces/hos/jobs/p": [{ body: { status: { succeeded: 1, conditions: [{ type: "Complete", status: "True" }] } } }],
      "GET /api/v1/namespaces/hos/pods": [{ body: { items: [{ metadata: { name: "p-1" }, status: { phase: "Succeeded", containerStatuses: [{ state: { terminated: { exitCode: 0 } } }] } }] } }],
      "GET /api/v1/namespaces/hos/pods/p-1/log": [{ text: "hos-probe" }],
      "DELETE /apis/batch/v1/namespaces/hos/jobs/p": [{ body: {} }],
    });
    expect(await createKubernetesProvider({ fetchImpl: k.fetchImpl, pollMs: 0 }).probe(ctx())).toMatchObject({ ok: true });
  });

  it("destroy deletes the Job and treats a 404 as done, which is what it declares", async () => {
    // `declaration is a promise` applied to teardown: the reaper calls this on every row it exists for, and a
    // destroy that threw on a Job the TTL already collected would spend five attempts and end `failed`.
    expect(createKubernetesProvider().destroyOnMissing).toBe("resolves");
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/hos/jobs/gone": [{ status: 404, body: { message: "not found" } }] });
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(ctx(), { providerLeaseId: "lease", metadata: { jobName: "gone", namespace: "hos" } })).resolves.toBeUndefined();
  });

  it("destroy still works for a lease whose environment has been deleted, because it reads only the lease", async () => {
    // The reaper's context has `environmentId: null` and a config snapshotted at acquire time. Nothing in a
    // teardown needs the id — labels are written at create — and this is the test that keeps it that way.
    const k = recordedKube({ "DELETE /apis/batch/v1/namespaces/hos/jobs/orphan": [{ body: {} }] });
    const reaped = { ...ctx(), environmentId: null };
    await expect(createKubernetesProvider({ fetchImpl: k.fetchImpl }).destroy(reaped, { providerLeaseId: "lease", metadata: { jobName: "orphan", namespace: "hos" } })).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `createKubernetesProvider`**

```ts
/**
 * Kubernetes, over the REST API, with one `batch/v1` Job per command.
 *
 * Paperclip's default backend is the `kubernetes-sigs/agent-sandbox` CRD, which gives a long-lived pod and
 * multi-command exec over the pod-exec websocket. That needs an alpha CRD installed in the operator's cluster and
 * a SPDY/`v4.channel.k8s.io` implementation here. This provider is Paperclip's own documented stable fallback:
 * plain REST, nothing to install, and therefore something an operator can verify against whatever cluster they
 * already have. The cost is declared rather than hidden — `reusableLeases: false`, and a lease is a logical
 * handle, not a running pod.
 *
 * No Kubernetes client library is used. The five calls below are the whole surface, and a library would buy us
 * only the websocket exec this backend does not do.
 */
export function createKubernetesProvider(deps: { fetchImpl?: KubeFetch | undefined; pollMs?: number | undefined } = {}): SandboxProviderModule;
```

Config fields:

| key | kind | required | notes |
|---|---|---|---|
| `apiServerUrl` | text | yes | `https://` only; `validateConfig` refuses `http://` because a Service Account token on plain http is a leak |
| `namespace` | text | yes | must already exist and the token must be able to create Jobs in it; the provider creates no namespace |
| `token` | secret | yes | `derivedSecretKey: "K8S_API_TOKEN"` |
| `image` | text | yes | default `node:24`; the `SANDBOX-REQUIREMENTS.md` contract is the operator's — `node`, `sh` and `tar` on PATH |
| `imagePullSecrets` | stringList | no | names of secrets that already exist in the namespace |
| `cpu` / `memory` | text | no | Kubernetes quantity strings, defaults `500m` / `1Gi` |
| `jobTtlSeconds` | number | no | default 900 |
| `startupBudgetSeconds` | number | no | default 120; added to the command's own timeout to make `activeDeadlineSeconds`, because that clock starts at Job start and therefore includes scheduling, scale-up and the image pull |
| `serviceAccountName` | text | no | the pod's identity, if the namespace wants one |

`exec` is the whole provider:

1. Build the script with `buildRemoteScript({ ...request, ensureCwd: true })` and a Job manifest whose container is `command: ["sh","-c"], args: [script], workingDir: request.cwd`. **Nothing goes in the container's `env`**: `kubectl describe pod` prints that, and a run's environment carries its own HOS API key. The script carries it instead, via `exec env K=V`, which lands in the pod's process table and nowhere durable. `ensureCwd` and `workingDir` are both set deliberately: the default image is `node:24`, which has no `/workspace`, and `remoteCwd` is a promise the provider made to the backend.
2. `stdin` is carried in the script as a quoted here-document when it is non-null, for the same reason — and because `ProviderExecRequest` is one call with one script and there is no staging path anywhere in P4a.
3. `POST /apis/batch/v1/namespaces/{ns}/jobs`. A non-2xx is `startFailure: "Kubernetes answered ${status}: ${sanitize(body.message)}"` and the call is over.
4. Poll `GET …/jobs/{name}` every `pollMs` (default 1000, 0 in tests) until `succeeded`, `failed`, or the caller's `signal` aborts. **On every poll, also read the pod** (step 5's list call) and bail out early with a `startFailure` when it says the work will never begin: `state.waiting.reason` in `{ImagePullBackOff, ErrImagePull, InvalidImageName, CreateContainerConfigError, CreateContainerError}`, or a `PodScheduled` condition that is `False`. The message is `"${reason}: ${sanitize(message)}"`, verbatim from the cluster.

   This step is not an optimisation, it is the only way the failure is ever reported truthfully. With `backoffLimit: 0` a pod stuck in `ImagePullBackOff` never terminates and never fails the Job, so without it the single exit is `DeadlineExceeded` — minutes later, after `activeDeadlineSeconds`, by which point Kubernetes has collected the pods and the provider has an empty pod list, no log, and nothing to say but "it timed out". A wrong image name would be reported as a slow command, run after run.
5. `GET /api/v1/namespaces/{ns}/pods?labelSelector=job-name%3D{name}` for the pod, its `containerStatuses[0].state.terminated.exitCode` for the exit code, and `GET …/pods/{pod}/log` for the output.
6. `reason: "DeadlineExceeded"` on the Job is `timedOut: true` — and by step 4 it now means what it says, because every "it never started" case has already left with a `startFailure`.
7. **Everything the Job printed comes back on `stdout`.** A pod log merges the two streams and nothing can separate them afterwards; `stderr` is always `""`. `docs/environments/kubernetes.md` repeats this in its own words, because an operator reading that file is the person who will otherwise file a bug about empty stderr.
8. `DELETE …/jobs/{name}?propagationPolicy=Background` in a `finally`. The TTL is the backstop for the delete that did not happen.

`sanitize(message)` strips anything that looks like a bearer token or a URL with credentials before the message is stored or returned. The token value is never in a message because it is never in a body — but a cluster that echoes a header would be the one exception, and the test above is what catches it.

- [ ] **Step 4: `docs/environments/kubernetes.md`**

Three screens, written for an operator who has a cluster and has never seen this product's internals: the Service Account, Role and RoleBinding YAML to apply (create/get/delete on `jobs`, get/list on `pods`, get on `pods/log`, in one namespace and no more), how to get the token (`kubectl create token hos --duration=8760h`), what the image must have on its PATH (`sh`, `mkdir`, and whatever the command itself needs — the provider creates its working directory, so the image need not ship one), **that stdout and stderr come back merged on `stdout` because a pod log merges them and nothing can separate them afterwards**, and what this provider does **not** do — no namespace creation, no NetworkPolicy, no egress control, no persistent workspace. The last paragraph is the important one and it is the honest version of `SANDBOX-REQUIREMENTS.md`'s provider isolation assumption: isolating the sandbox from the cluster and the host is the cluster owner's job, and nothing here verifies it.

- [ ] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+25** (17 here, 8 from `providers.test.ts` picking up a second provider).

- [ ] **Step 6: Commit**

```
feat(server): the kubernetes sandbox provider, one Job per command over the REST API
```

---

### Task 8: The `modal` provider, over a transport the tests can fake

The hosted one, and the one the operator has an account for. **This task is executable with no Modal account**: everything is written against a `ModalTransport` interface, the real implementation of which is twenty lines wrapping the SDK, and every test in this task uses a fake. Task 9 is the one that needs an account, and it is skipped by default.

**Files:**
- Create: `apps/server/src/environments/providers/modal.ts`, `apps/server/src/environments/providers/modal-transport.ts`, `apps/server/src/environments/providers/modal.test.ts`, `docs/environments/modal.md`
- Modify: `apps/server/src/environments/registry.ts` (one line), `apps/server/package.json` (`"modal": "0.11.1"` in `dependencies`), `pnpm-lock.yaml`
- Test: `apps/server/src/environments/providers/modal.test.ts`, and `providers.test.ts` picks it up with no edit

- [ ] **Step 0: `fakeModal()`**

Module-scope in the test file. It implements `ModalTransport` and records everything:

```ts
/**
 * Every Modal call the provider can make, recorded. No gRPC, no account, no network. The shape is the transport's,
 * not the SDK's, which is the point: the SDK appears in exactly one file (`modal-transport.ts`) and that file has
 * one test, the live one in Task 9.
 */
function fakeModal() {
  const state = {
    created: [] as Array<{ appName: string; image: string; params: Record<string, unknown> }>,
    terminated: [] as string[],
    execs: [] as Array<{ sandboxId: string; argv: string[]; params: Record<string, unknown> }>,
    answer: { exitCode: 0, stdout: "", stderr: "" } as { exitCode: number; stdout: string; stderr: string },
    throwOnCreate: null as Error | null,
    throwOnExec: null as Error | null,
    /** What `terminate` throws, for the destroy path. Real Modal gives no "already gone" signal we can read. */
    throwOnTerminate: null as Error | null,
    closed: 0,
  };
  const transport: ModalTransport = {
    async open() {
      return {
        async createSandbox(appName, image, params) {
          if (state.throwOnCreate) throw state.throwOnCreate;
          state.created.push({ appName, image, params });
          return { sandboxId: `sb-${state.created.length}` };
        },
        async exec(sandboxId, argv, params) {
          if (state.throwOnExec) throw state.throwOnExec;
          state.execs.push({ sandboxId, argv, params });
          return state.answer;
        },
        async terminate(id) {
          if (state.throwOnTerminate) throw state.throwOnTerminate;
          state.terminated.push(id);
        },
        close() { state.closed += 1; },
      };
    },
  };
  // `Object.assign`, never a spread: the transport's closures read `state`, and a spread hands the test a copy, so
  // `m.answer = …`, `m.throwOnCreate = …`, `m.throwOnTerminate = …` and `expect(m.closed)` would all be about an
  // object nothing writes to. The arrays work either way, which is what hides it. Task 1 Step 7, finding 4.
  return Object.assign(state, { transport });
}
```

**There is no `missing` set here, and that absence is the point.** The first draft of this plan had one, and a `findSandbox` that consulted it, and two tests that passed because of it — a fake answering a question the real transport has no way to ask. `client.sandboxes.fromId(id)` at `modal@0.11.1` makes no network call (Library facts), so nothing in the real path can distinguish a live sandbox from a terminated one, and a double that can is a double that proves the opposite of the truth. `findSandbox` and `detach` are gone from the transport with `resume`; `terminate` either works or throws, which is exactly what the SDK gives us.

- [ ] **Step 1: Write the failing tests**

```ts
const ctx = (over: Record<string, unknown> = {}) => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Modal",
  config: { appName: "hindsight-os", image: "node:24", tokenId: { secretKey: "MODAL_TOKEN_ID" }, tokenSecret: { secretKey: "MODAL_TOKEN_SECRET" }, ...over },
  credentials: { MODAL_TOKEN_ID: "ak-id", MODAL_TOKEN_SECRET: "as-secret" },
  log: silentLog,
});

describe("the modal provider", () => {
  it("declares no reusable leases, because this SDK cannot tell a live sandbox from a dead one", () => {
    // A Modal sandbox really does outlive one command, so `true` is the tempting declaration. The only handle
    // the SDK offers is `fromId`, which at 0.11.1 is a local constructor with no request and no error path, so
    // `resume` could never return null and a timed-out sandbox would be resumed into a dead handle that fails
    // every later run. A capability declared and not delivered is worse than one not declared. See Decisions.
    expect(createModalProvider().capabilities).toMatchObject({ runExecution: true, reusableLeases: false, savedProbe: true, unsavedProbe: true });
    expect(createModalProvider().resume).toBeUndefined();
  });

  it("requires both halves of the token pair or neither, and says which is missing", () => {
    const only = createModalProvider().validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "MODAL_TOKEN_ID" } });
    expect(only.ok).toBe(false);
    expect((only as { errors: string[] }).errors.join(" ")).toContain("token secret");
  });

  it("refuses a sandbox timeout that is not a positive multiple of 1000 ms under 24 hours", () => {
    const p = createModalProvider();
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 1500 }).ok).toBe(false);
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 90_000_000 }).ok).toBe(false);
    expect(p.validateConfig({ appName: "a", image: "node:24", tokenId: { secretKey: "A" }, tokenSecret: { secretKey: "B" }, sandboxTimeoutMs: 3_600_000 }).ok).toBe(true);
  });

  it("offers no network-containment field at all, so no operator can green-probe their way into a dead run", () => {
    // `blockNetwork` and `outboundCidrAllowlist` both exist in the SDK and neither ships in P4a: they are
    // controls over a boundary P4a has not built, the probe makes no outbound call and so cannot fail when they
    // are wrong, and the cost of a wrong one is every run. P4b, with the bridge. See Decisions.
    expect(createModalProvider().configFields.map((f) => f.key)).not.toEqual(expect.arrayContaining(["blockNetwork", "outboundCidrAllowlist", "cidrAllowlist"]));
  });

  it("creates a sandbox with tags on the create call, not a second round trip", async () => {
    const m = fakeModal();
    const lease = await createModalProvider({ transport: m.transport }).acquire(ctx(), { runId: "33333333-3333-7333-8333-333333333333", leasePolicy: "ephemeral" });
    expect(lease.providerLeaseId).toBe("sb-1");
    expect(m.created[0]!.params.tags).toMatchObject({
      "hindsight-os-company": "11111111-1111-7111-8111-111111111111",
      "hindsight-os-environment": "22222222-2222-7222-8222-222222222222",
      "hindsight-os-run": "33333333-3333-7333-8333-333333333333",
    });
  });

  it("sends only the create parameters P4a decided on, and nothing it did not decide", async () => {
    const m = fakeModal();
    await createModalProvider({ transport: m.transport }).acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    expect(Object.keys(m.created[0]!.params).sort()).toEqual(["tags", "timeoutMs", "workdir"]);
  });

  it("execs through sh -c with workdir and env on the exec params, and sources no login profile", async () => {
    const m = fakeModal();
    m.answer = { exitCode: 0, stdout: "v24.0.0\n", stderr: "" };
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: { A: "1" }, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r).toMatchObject({ exitCode: 0, stdout: "v24.0.0\n", startFailure: null });
    const call = m.execs[0]!;
    expect(call.argv[0]).toBe("sh");
    expect(call.argv[1]).toBe("-c");
    expect(call.argv[2]).not.toMatch(/profile|bashrc|nvm/);
    expect(call.params).toMatchObject({ workdir: "/workspace", env: { A: "1" }, timeoutMs: 60_000 });
  });

  it("rounds a caller timeout up to the second, because Modal takes whole seconds", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/w", env: {}, timeoutMs: 1500, signal: new AbortController().signal });
    expect(m.execs[0]!.params.timeoutMs).toBe(2000);
  });

  it("carries stdin in the script as a here-document rather than racing a stream writer", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.exec(ctx(), lease, { command: "cat", args: [], stdin: "the prompt", cwd: "/w", env: {}, timeoutMs: 1000, signal: new AbortController().signal });
    expect(m.execs[0]!.argv[2]).toContain("the prompt");
    expect(m.execs[0]!.argv[2]).toMatch(/<< *'HOS_STDIN_/); // quoted delimiter: a prompt with $ or ` is not expanded
  });

  it("every release terminates, because there is no reusable lease to detach for", async () => {
    const m = fakeModal();
    const provider = createModalProvider({ transport: m.transport });
    await provider.release(ctx(), { providerLeaseId: "sb-1", metadata: {}, leasePolicy: "ephemeral" });
    // The service never asks for `reusable` from a provider declaring `reusableLeases: false`, and the provider
    // does not branch on it either: one behaviour, and the bill ends when the run does.
    await provider.release(ctx(), { providerLeaseId: "sb-2", metadata: {}, leasePolicy: "reusable" });
    expect(m.terminated).toEqual(["sb-1", "sb-2"]);
  });

  it("destroy declares that it throws on something already gone, and does, so the reaper retries", async () => {
    // Modal gives no documented way to tell "already terminated" from "the call failed". A provider that
    // swallowed the difference would mark a lease `released` while the sandbox was still billing, so this one
    // does not guess: it throws, `cleanupAttempts` retries five times, and the row ends `failed` with Modal's
    // own words on it where the operator reads them. Kubernetes answers `"resolves"` because it gets a 404.
    expect(createModalProvider().destroyOnMissing).toBe("throws");
    const m = fakeModal();
    m.throwOnTerminate = new Error("sandbox sb-gone is not running");
    await expect(createModalProvider({ transport: m.transport }).destroy(ctx(), { providerLeaseId: "sb-gone", metadata: {} })).rejects.toThrow(/not running/);
  });

  it("destroy works for a lease whose environment has been deleted, because it reads only the lease", async () => {
    const m = fakeModal();
    await expect(createModalProvider({ transport: m.transport }).destroy({ ...ctx(), environmentId: null }, { providerLeaseId: "sb-orphan", metadata: {} })).resolves.toBeUndefined();
    expect(m.terminated).toEqual(["sb-orphan"]);
  });

  it("a create that throws is a start failure with Modal's words and neither half of the token in it", async () => {
    const m = fakeModal();
    m.throwOnCreate = new Error("invalid credentials for token ak-id");
    const r = await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(r.ok).toBe(false);
    expect(r.message).toContain("invalid credentials");
    expect(r.message).not.toContain("as-secret");
  });

  it("closes the transport after every call, so a probe leaves no grpc connection behind", async () => {
    const m = fakeModal();
    await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(m.closed).toBe(1);
  });

  it("a probe terminates the sandbox it made, even when the exec inside it failed", async () => {
    const m = fakeModal();
    m.throwOnExec = new Error("boom");
    await createModalProvider({ transport: m.transport }).probe(ctx());
    expect(m.terminated).toEqual(["sb-1"]);
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `modal-transport.ts` — the only file that imports the SDK**

```ts
/**
 * Everything the provider needs from Modal, and nothing else. The SDK appears here and in no other file, which is
 * what lets the provider be fully tested with no account: `modal.test.ts` passes a fake of this interface, and
 * this file's only test is the live one (Task 9), skipped unless HOS_LIVE_MODAL=1.
 */
export interface ModalSession {
  createSandbox(appName: string, image: string, params: Record<string, unknown>): Promise<{ sandboxId: string }>;
  exec(sandboxId: string, argv: string[], params: Record<string, unknown>): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  /** Throws if Modal refuses. There is no "is it still there" to ask first — see `fromId` in Library facts. */
  terminate(sandboxId: string): Promise<void>;
  close(): void;
}

/**
 * Deliberately **not** here: `findSandbox` and `detach`. Both existed only to serve `resume`, and `resume` is
 * gone with `reusableLeases: false` — but the deeper reason is that `findSandbox` could not have been written
 * honestly: `client.sandboxes.fromId(id)` constructs a local handle and makes no request, so it cannot answer
 * "does this still exist". An interface method with no truthful implementation is a lie with a type signature.
 */

export interface ModalTransport {
  open(input: { tokenId: string; tokenSecret: string; environment: string | null }): Promise<ModalSession>;
}
```

The real one, verified against `modal@0.11.1`'s `dist/index.d.ts` (see Library facts):

```ts
export function createModalTransport(): ModalTransport {
  return {
    async open({ tokenId, tokenSecret, environment }) {
      const { ModalClient } = await import("modal");
      const client = new ModalClient({ tokenId, tokenSecret, ...(environment ? { environment } : {}) });
      return {
        async createSandbox(appName, image, params) {
          const app = await client.apps.fromName(appName, { createIfMissing: true, ...(environment ? { environment } : {}) });
          const sandbox = await client.sandboxes.create(app, client.images.fromRegistry(image), params as never);
          return { sandboxId: sandbox.sandboxId };
        },
        async exec(sandboxId, argv, params) {
          const sandbox = await client.sandboxes.fromId(sandboxId);
          const proc = await sandbox.exec(argv, { stdout: "pipe", stderr: "pipe", ...params } as never);
          // `readText()` on both pipes and `wait()` in one Promise.all: reading one stream to the end before
          // starting the other deadlocks a process that fills the pipe it is not being read from.
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.readText(), proc.stderr.readText(), proc.wait()]);
          return { exitCode, stdout, stderr };
        },
        async terminate(sandboxId) {
          // No `instanceof NotFoundError` guard, and no try/catch at all. `fromId` is a local constructor that
          // never throws (Library facts), so the guard the first draft had was dead code around the one call
          // that matters, and it read as "we handle a missing sandbox" while handling nothing. Whatever
          // `terminate()` throws goes to the caller, which is `destroy`, which declares `destroyOnMissing:
          // "throws"` and lets the reaper retry. Task 9's live test is where we learn what it actually says.
          await (await client.sandboxes.fromId(sandboxId)).terminate();
        },
        close() { client.close(); },
      };
    },
  };
}

/** The two SDK errors that mean "the command ran out of time" rather than "the call failed". */
export async function isModalTimeout(error: unknown): Promise<boolean> {
  const { SandboxTimeoutError, TimeoutError } = await import("modal");
  return error instanceof TimeoutError || error instanceof SandboxTimeoutError;
}
```

The `await import("modal")` is deliberate: the SDK pulls `nice-grpc` and `protobufjs`, and a server with no Modal environment should not pay for loading them at boot.

- [ ] **Step 4: `createModalProvider`**

Config fields, each one Paperclip has and each one with a reason to exist:

| key | kind | required | default | notes |
|---|---|---|---|---|
| `appName` | text | yes | `hindsight-os` | the parent App; created on first acquire via `createIfMissing` |
| `image` | text | yes | `node:24` | `images.fromRegistry`; the default satisfies the runtime contract (`node`, `sh`, `tar`) |
| `tokenId` | secret | yes | — | `derivedSecretKey: "MODAL_TOKEN_ID"` |
| `tokenSecret` | secret | yes | — | `derivedSecretKey: "MODAL_TOKEN_SECRET"` |
| `environment` | text | no | — | Modal environment name; empty uses the profile default |
| `workdir` | text | no | `/workspace` | becomes the lease's `remoteCwd` |
| `sandboxTimeoutMs` | number | no | 3 600 000 | positive multiple of 1000, ≤ 86 400 000 |
| `idleTimeoutMs` | number | no | — | positive multiple of 1000 |
| `execTimeoutMs` | number | no | 300 000 | used when the caller gives none |

**Three fields Paperclip has and this table does not**, each removed for a reason the plan can defend rather than left out by accident:

- `blockNetwork` and `outboundCidrAllowlist` — containment over a boundary P4a has not built, invisible to the probe, and able to kill every run while the page stays green. See the decision; they arrive in P4b with the bridge.
- `reuseLease` — a toggle for `reusableLeases`, which this provider declares `false`. A control for a capability the module does not have is a field that does nothing and reads as though it does.

`acquire` opens a session, creates the sandbox with `{ workdir, timeoutMs, idleTimeoutMs?, tags }`, and closes the session; the lease is `{ providerLeaseId: sandboxId, remoteCwd: workdir, expiresAt: now + sandboxTimeoutMs, metadata: { appName, image } }`. **No credential is in `metadata`** — the lease row is returned by a listing endpoint.

`exec` builds the script with `buildRemoteScript` (a quoted here-document for `stdin`, and **no** `ensureCwd`: Modal honours `workdir` on `SandboxExecParams`, which Kubernetes has no equivalent of), opens a session, calls `exec(sandboxId, ["sh","-c",script], { workdir, env, timeoutMs: ceilToSecond(timeoutMs ?? execTimeoutMs) })`, and closes. `isModalTimeout(error)` becomes `{ timedOut: true, exitCode: null }`; anything else becomes `startFailure: sanitize(message)`.

`release` terminates, whatever `leasePolicy` says, and `destroy` is the same call. There is no `resume` and no `detach`: see the `reusableLeases` decision, and `docs/environments/modal.md` says in the operator's own terms what that costs (one sandbox start per run, and no sandbox left running between them — which is also one fewer thing to be billed for).

`sanitize` is the same one the kubernetes provider uses, and it additionally replaces every credential value the context holds with `***` before a message is stored or returned — which is what the "neither half of the token" test asserts.

- [ ] **Step 5: `docs/environments/modal.md`**

What an operator does in the morning, in order: create a Modal token (`modal token new`, or the dashboard's **Settings → API tokens**), copy the token id and secret, open **Environments → New → Sandbox → Modal**, paste both into the two credential fields (the page stores them as `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` in the vault and never shows them again), press **Probe**, and read the sentence. Then: what the default image does and does not have; **that every run starts its own sandbox and terminates it at the end**, because this SDK version gives the product no way to check whether a kept sandbox is still alive and resuming a dead one would fail every run afterwards — the cost is one start per run and the benefit is that nothing is left billing between them, and P4b revisits it with the workspace that makes a kept sandbox worth having; that the sandbox's network is Modal's default and this page offers no egress control, which is P4b's with the in-sandbox bridge; and that nothing in P4a runs a coding CLI in a sandbox yet — a `process` agent can, and the CLI harnesses arrive with the agent-runtime images.

- [ ] **Step 6: Run green**

```bash
pnpm install
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
```

Expected: server **+24** (15 here, 8 from `providers.test.ts` picking up a third provider, and 1 moved from Task 6 — see below).

**One test moves here from Task 6**, because it asserts on a provider that does not exist until this task (Task 1 Step 7, finding 5). Add it to `environments-capabilities.test.ts`, and extend that file's key assertion to `["fake", "kubernetes", "modal"]` at the same time (Task 7 extends it to `["fake", "kubernetes"]`):

```ts
it("a provider's config fields reach the operator with their labels and hints, so the form is the provider's", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const body = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/capabilities`)).json()) as EnvironmentCapabilities;
  const modal = body.providers.find((p) => p.key === "modal")!;
  expect(modal.configFields.map((f) => f.key)).toContain("image");
  expect(modal.configFields.find((f) => f.key === "tokenId")).toMatchObject({ kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_ID" });
});
```

- [ ] **Step 7: Commit**

```
feat(server): the modal sandbox provider, behind a transport the tests can fake
```

---

### Task 9: The live Modal test — the one task that needs an account, isolated and skipped by default

**This is the only task in P4a that cannot run without credentials, and it is deliberately the smallest one.** Everything before it is green on a machine with no Modal account, no cluster and no network. This task adds one file that is skipped unless an environment variable is set, exactly the way `apps/server/src/routes/claude-live.test.ts` is skipped unless `HOS_LIVE_CLAUDE=1`.

**Files:**
- Create: `apps/server/src/environments/providers/modal-live.test.ts`
- Modify: `docs/environments/modal.md` (the "verify it yourself" section), `README.md` (one line in the test table, beside the existing `HOS_LIVE_CLAUDE` row)
- Test: the new file, skipped

#### What the operator must do in the morning

Three things, in this order, and nothing else:

1. **Get a token.** `npx modal token new` writes one to `~/.modal.toml`, or **Settings → API tokens → New token** in the Modal dashboard. Two values: a token id beginning `ak-` and a token secret beginning `as-`.
2. **Export them and run the one suite.**

   ```bash
   export HOS_LIVE_MODAL=1
   export MODAL_TOKEN_ID=ak-...
   export MODAL_TOKEN_SECRET=as-...
   # optional, if the account uses a named environment other than the profile default:
   # export MODAL_ENVIRONMENT=main
   HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a \
     pnpm --filter @hindsight-os/server test -- modal-live
   ```

   Four tests run against a real account in roughly 60–90 seconds, and the only thing left behind is a Modal App named `hindsight-os-live-test`, which costs nothing when it has no running sandbox.
3. **Then do it through the product**, which is the actual review: open **Environments → New → Sandbox → Modal**, paste the same two values, press **Probe**, and read the green sentence. That path is Task 11's and the e2e in Task 13 covers it against the fake provider; this step is the operator confirming the real one behaves the same.

Without `HOS_LIVE_MODAL=1` the suite prints one line and skips, so CI, a fresh clone, and every other task in this plan stay green with no account at all.

- [ ] **Step 1: Write the file**

```ts
// `afterEach` is imported, not global: this package's vitest config does not set `globals: true`, and the
// `afterEach` below is the only thing standing between a failed run and a sandbox that keeps billing.
import { afterEach, describe, expect, it } from "vitest";
import { silentLog } from "../../test/harness";
import { createModalTransport } from "./modal-transport";
import { createModalProvider } from "./modal";

/**
 * The real Modal, over the real SDK. Skipped unless HOS_LIVE_MODAL=1 and both halves of a token are exported,
 * the same shape as `apps/server/src/routes/claude-live.test.ts`. Nothing in CI sets these.
 *
 * This is the only test in P4a that costs money. Each sandbox it makes has a 120 s ceiling and is terminated in
 * an `afterEach` whether the test passed or not, so a failing run cannot leave one burning.
 */
const tokenId = process.env.MODAL_TOKEN_ID ?? "";
const tokenSecret = process.env.MODAL_TOKEN_SECRET ?? "";
const enabled = process.env.HOS_LIVE_MODAL === "1" && tokenId !== "" && tokenSecret !== "";
if (!enabled) console.log("modal-live.test.ts: set HOS_LIVE_MODAL=1 with MODAL_TOKEN_ID and MODAL_TOKEN_SECRET to run the live Modal provider test");

const APP = "hindsight-os-live-test";

const ctx = (over: Record<string, unknown> = {}) => ({
  companyId: "11111111-1111-7111-8111-111111111111",
  environmentId: "22222222-2222-7222-8222-222222222222",
  name: "Modal (live)",
  config: {
    appName: APP, image: "node:24",
    tokenId: { secretKey: "MODAL_TOKEN_ID" }, tokenSecret: { secretKey: "MODAL_TOKEN_SECRET" },
    workdir: "/workspace", sandboxTimeoutMs: 120_000, execTimeoutMs: 60_000,
    ...(process.env.MODAL_ENVIRONMENT ? { environment: process.env.MODAL_ENVIRONMENT } : {}),
    ...over,
  },
  credentials: { MODAL_TOKEN_ID: tokenId, MODAL_TOKEN_SECRET: tokenSecret },
  log: silentLog,
});

describe.skipIf(!enabled)("modal provider against a real account", () => {
  const provider = createModalProvider({ transport: createModalTransport() });
  const leases: string[] = [];

  afterEach(async () => {
    // Terminate everything this file made, pass or fail. A leaked sandbox is a bill.
    for (const id of leases.splice(0)) await provider.destroy(ctx(), { providerLeaseId: id, metadata: {} }).catch(() => undefined);
  });

  it("probes green and says so in the provider's own words", { timeout: 120_000 }, async () => {
    const probe = await provider.probe(ctx());
    expect(probe.ok, probe.message).toBe(true);
  });

  it("acquires a sandbox, runs node, and gets the version back on stdout", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    leases.push(lease.providerLeaseId);
    expect(lease.providerLeaseId).toMatch(/^sb-/);
    const r = await provider.exec(ctx(), lease, { command: "node", args: ["-v"], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 60_000, signal: new AbortController().signal });
    expect(r.startFailure).toBeNull();
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toMatch(/^v\d+\./);
  });

  it("carries the run's environment into the command and keeps stdin and stderr apart", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    leases.push(lease.providerLeaseId);
    const r = await provider.exec(ctx(), lease, {
      command: "sh", args: ["-c", 'printf "%s" "$HOS_PROBE"; printf oops 1>&2; cat'],
      stdin: "piped", cwd: "/workspace", env: { HOS_PROBE: "carried" }, timeoutMs: 60_000, signal: new AbortController().signal,
    });
    expect(r.stdout).toBe("carriedpiped");
    expect(r.stderr).toBe("oops");
  });

  /**
   * The test that earns `reusableLeases: false`, and the one that gives P4b the fact it needs to change it.
   *
   * There is no `resume` to check, deliberately: `fromId` makes no network call, so nothing in the fake suite
   * can prove a sandbox is gone and nothing in the real one could be checked against it. What *can* be proved
   * against a real account is that `release` actually releases — a command against a released sandbox must come
   * back as a start failure and not as a quiet success. If it ever comes back as a success, release is a no-op
   * and every "ephemeral" lease is a sandbox still running, which is a bill. And whatever Modal says when it
   * refuses is the sentence P4b will classify to tell "already gone" from "the call failed", so it is asserted
   * non-empty and printed.
   */
  it("a released sandbox is really released: a command against it is a start failure, not a silent success", { timeout: 120_000 }, async () => {
    const lease = await provider.acquire(ctx(), { runId: null, leasePolicy: "ephemeral" });
    await provider.release(ctx(), { providerLeaseId: lease.providerLeaseId, metadata: {}, leasePolicy: "ephemeral" });
    const r = await provider.exec(ctx(), lease, { command: "true", args: [], stdin: null, cwd: "/workspace", env: {}, timeoutMs: 30_000, signal: new AbortController().signal });
    expect(r.startFailure, "a terminated sandbox answered a command, so `release` released nothing").not.toBeNull();
    expect(r.startFailure).not.toBe("");
    console.log(`modal says this about a released sandbox: ${r.startFailure}`);
  });
});
```

- [ ] **Step 2: Run it both ways**

```bash
# Without credentials: the file prints its line and contributes nothing.
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test -- modal-live
```

Expected: server **+0 (+4 skipped)**, and the baseline's `(+3 skipped)` becomes `(+7 skipped)`. **The implementer stops here** unless the operator has supplied credentials; the second half of this step is the operator's, from the three numbered instructions above.

- [ ] **Step 3: The two documentation lines**

`docs/environments/modal.md` gains a **Verify it yourself** section carrying the three steps verbatim, and `README.md`'s live-test table gains one row beside `HOS_LIVE_CLAUDE`:

| Variable | What it unlocks |
|---|---|
| `HOS_LIVE_MODAL=1` with `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` | `modal-live.test.ts`: the Modal sandbox provider against a real account |

- [ ] **Step 4: Commit**

```
test(server): a live Modal test, skipped unless an account is supplied
```

---

### Task 10: Leases, the executor, and the one sentence a failed place gets

The task that makes an environment do something. A run acquires a lease before the adapter is called, releases it after, and a failure to acquire never reaches the adapter at all.

**Files:**
- Create: `apps/server/src/repos/environment-leases.ts`
- Modify: `apps/server/src/services/environments.ts` (`acquireForRun`, `releaseForRun`, `reapLeases`), `apps/server/src/runtime/executor.ts`, `apps/server/src/runtime/retries.ts`, `apps/server/src/routes/environments.ts`, `apps/server/src/app.ts` (the dep and the phase), `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- **Do not modify:** `apps/server/src/runtime/runs.test.ts:31`, `apps/server/src/runtime/executor.test.ts:52`, `apps/server/src/runtime/retries.test.ts:6`. No task activity is written, no run source changes, no retry delay is added.
- Test: `apps/server/src/services/environment-leases.test.ts` (new), `apps/server/src/runtime/executor-environment.test.ts` (new)

- [ ] **Step 0: `anAgentInEnvironment` and `lastRun`**

Both in `apps/server/src/test/fixtures.ts`, written in full because neither exists on `main` — `fixtures.ts` has `startRun`, `finishRun` and `wakesFor`, and nothing that reads back the run a tick just made.

```ts
/** An agent on the fake harness, pointed at an environment, ready to be woken by a tick. */
export async function anAgentInEnvironment(ctx: TestContext, companyId: string, environmentId: string | null) {
  return (await hireAgent(ctx, companyId, { role: "engineer", name: "Runner", ...(environmentId ? { environmentId } : {}) })) as { id: string; name: string };
}

/**
 * The most recent run in a company, however it was started. Every test below drives the runtime with
 * `tick()`/`drain()` rather than `startRun`, so there is no id to hold on to and the run has to be read back.
 * `GET /api/v1/companies/{companyId}/runs` is already "Runs, newest first" (`apps/server/src/routes/runs.ts:17`) and
 * `RunListQuery.limit` is a coerced integer, so one query is the whole helper. It throws rather than returning
 * undefined: a test asserting on `run.status` of `undefined` fails three lines later with a message about a
 * property of undefined, which is the wrong message. `Run` is the shared API shape, so `failureCode` is
 * `FailureCode | null` and `status` is `RunStatus` — both of which the assertions below rely on.
 */
export async function lastRun(ctx: TestContext, companyId: string): Promise<Run> {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/runs?limit=1`);
  if (res.status !== 200) throw new Error(`lastRun: GET /runs answered ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { items: Run[]; nextCursor: string | null };
  const run = body.items[0];
  if (!run) throw new Error(`lastRun: company ${companyId} has no runs; did the tick drain?`);
  return run;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
describe("a run's place to work", () => {
  it("a run in the local environment acquires a lease, releases it, and runs exactly as before", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, null);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const leases = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${local.id}/leases`)).json()) as { items: Array<{ status: string; runId: string | null }> };
    expect(leases.items).toHaveLength(1);
    expect(leases.items[0]).toMatchObject({ status: "released" });
    expect(leases.items[0]!.runId).not.toBeNull();
  });

  it("a run in a sandbox environment acquires through the provider and releases through it too", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(ctx.fakeProvider.acquired).toHaveLength(1);
    expect(ctx.fakeProvider.released).toHaveLength(1);
  });

  it("the provider is given the credential and the run never is", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(ctx.fakeProvider.acquired[0]!.credentials).toMatchObject({ FAKE_TOKEN: "fake-token-value" });
    expect(JSON.stringify(ctx.fakeAdapter.calls[0]!.env)).not.toContain("fake-token-value");
  });

  it("a provider that will not give a lease stops the run before the adapter is reached, with a retry and a sentence", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string; identifier: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    ctx.fakeProvider.failAcquire = "the provider said no";
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    const run = await lastRun(ctx, company.id); // typed `Run`; no cast, so a wrong field name is a compile error
    expect(run).toMatchObject({ status: "scheduled_retry", failureCode: "environment_unavailable" });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as { blockedReason: { code: string; params: Record<string, string> } | null };
    expect(after.blockedReason).toMatchObject({ code: "environment_unavailable" });
    expect(after.blockedReason!.params).toMatchObject({ environment: "Cloud", agent: "Runner" });
  });

  /**
   * The next four call `acquireForRun` directly, and every one of them passes an **agent in the sandbox
   * environment**. Passing `agentId: null` would resolve to the company's default, which is the `Local` row
   * company creation made (`isDefault: true`) and which `aSandboxEnvironment` never takes the flag from — so the
   * test would take a local lease, call no provider, and assert against a row that was never written. It fails,
   * but it fails three assertions later and reads like the service is broken.
   */
  const inTheSandbox = async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    return { company, env, agent };
  };

  it("a half-made lease is recorded pending_cleanup with what the provider did return", async () => {
    const { company, agent } = await inTheSandbox();
    ctx.fakeProvider.failAcquire = "exploded after creating sb-9";
    ctx.fakeProvider.partialLeaseId = "sb-9";
    await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: null }).catch(() => undefined);
    const rows = await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.companyId, company.id));
    expect(rows[0]).toMatchObject({ status: "pending_cleanup", providerLeaseId: "sb-9" });
  });

  it("the reaper tears a pending_cleanup lease down and marks it released", async () => {
    const { company, agent } = await inTheSandbox();
    ctx.fakeProvider.failAcquire = "exploded after creating sb-9";
    ctx.fakeProvider.partialLeaseId = "sb-9";
    await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: null }).catch(() => undefined);
    ctx.fakeProvider.failAcquire = null;
    await ctx.services.environments.reapLeases(new Date());
    expect(ctx.fakeProvider.destroyed).toEqual(["sb-9"]);
    const rows = await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.companyId, company.id));
    expect(rows[0]!.status).toBe("released");
  });

  it("a pending_cleanup lease survives its environment being deleted, because the row is the teardown reference", async () => {
    const { company, env, agent } = await inTheSandbox();
    ctx.fakeProvider.failAcquire = "exploded after creating sb-9";
    ctx.fakeProvider.partialLeaseId = "sb-9";
    await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: null }).catch(() => undefined);
    await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${env.id}`);
    const rows = await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.companyId, company.id));
    expect(rows[0]).toMatchObject({ status: "pending_cleanup", environmentId: null, provider: "fake", providerLeaseId: "sb-9" });
  });

  /**
   * **The test the two above were hiding between them.** One reaps without deleting; one deletes without
   * reaping; neither does both, and the thing that is broken is only broken when both happen. A `pending_cleanup`
   * row is kept precisely so a deleted environment's sandbox can still be torn down — and a teardown needs a
   * `ProviderContext`, which needs the environment's name, config and credentials, all of which are on the row
   * that was just set to null. Without the acquire-time snapshot the reaper holds the one row it exists for and
   * has nothing to call the provider with, for as long as the operator keeps paying.
   */
  it("reaps a pending_cleanup lease whose environment has been deleted, which is the only reason the row is kept", async () => {
    const { company, env, agent } = await inTheSandbox();
    ctx.fakeProvider.failAcquire = "exploded after creating sb-9";
    ctx.fakeProvider.partialLeaseId = "sb-9";
    await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: null }).catch(() => undefined);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${env.id}`)).status).toBe(204);

    ctx.fakeProvider.failAcquire = null;
    await ctx.services.environments.reapLeases(new Date());

    expect(ctx.fakeProvider.destroyed).toEqual(["sb-9"]);
    // And it was given a usable context: the name and config from the snapshot, the credential re-resolved from
    // the vault (which is company-scoped and outlived the environment), and no environment id, because there
    // is none and nothing a teardown does needs one.
    expect(ctx.fakeProvider.destroyedWith[0]).toMatchObject({
      name: "Cloud",
      environmentId: null,
      config: { token: { secretKey: "FAKE_TOKEN" } },
      credentials: { FAKE_TOKEN: "fake-token-value" },
    });
    const rows = await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.companyId, company.id));
    expect(rows[0]!.status).toBe("released");
  });

  // The fake provider declares a `reuseLease` boolean config field, so `normalizeConfig` keeps the key below
  // rather than dropping it as unknown — the two tests that follow are the capability model's own test, and
  // they are the only place in P4a where `reusable` is ever reached, because both real providers declare false.
  it("an ephemeral provider gets release, a reusable one gets resume on the next run", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeProvider.capabilities.reusableLeases = true;
    const env = await aSandboxEnvironment(ctx, company.id, { config: { token: { secretKey: "FAKE_TOKEN" }, reuseLease: true } });
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    for (const _ of [1, 2]) {
      await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }
    expect(ctx.fakeProvider.acquired).toHaveLength(1);
    expect(ctx.fakeProvider.resumed).toHaveLength(1);
  });

  it("a provider that does not declare reusable leases is never asked to resume, whatever the config says", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeProvider.capabilities.reusableLeases = false;
    const env = await aSandboxEnvironment(ctx, company.id, { config: { token: { secretKey: "FAKE_TOKEN" }, reuseLease: true } });
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    for (const _ of [1, 2]) {
      await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }
    expect(ctx.fakeProvider.resumed).toHaveLength(0);
    expect(ctx.fakeProvider.acquired).toHaveLength(2);
  });

  // `renderBlockedSentence` lives in `apps/web/src/lib/blocked-reason.ts` and reads `@/messages/en.json`; nothing
  // in `apps/server` can import it (Task 1 Step 7, finding 8). The server half asserts the promise; the rendering
  // half is one added assertion inside the existing retry-time test in `apps/web/src/lib/blocked-reason.test.ts`:
  //   expect(renderBlockedSentence({ code: "environment_unavailable", params: { agent: "Runner", environment: "Cloud", retryAt: "2026-10-19T16:04:56.361Z" }, since: at })).toContain("retries at Oct 19");
  // which keeps this task's `pnpm --filter @hindsight-os/web test -- blocked-reason` step honest and adds no `it`.
  it("the sentence is a promise: environment_unavailable is not in the inbox while the run still retries", () => {
    expect(NEEDS_YOU_CODES).not.toContain("environment_unavailable");
  });

  it("an exhausted chain hands over to retry_exhausted, which is a question", async () => {
    expect(planRetry({ failureCode: "environment_unavailable", attempt: 3, retryNotBefore: null, finishedAt: new Date(), producedOutput: false })).toMatchObject({ retry: false, reason: "exhausted" });
  });

  it("a cancelled run still releases its lease", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    // `sleepMs`, not `sleep`: `FakeBehaviour` is an interface, so an invented key is a hard excess-property error
    // (Task 1 Step 7, finding 10). `scheduler.test.ts:32,38` is the pattern, `releaseAll()` included.
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await ctx.runtime.tick();
    const run = await lastRun(ctx, company.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/runs/${run.id}/cancel`, {});
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    expect(ctx.fakeProvider.released).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: `acquireForRun`, `releaseForRun`, `reapLeases`**

```ts
/**
 * Which row this run happens in. The agent's environment, else the company's default, else — for a company that
 * somehow has neither — the local one, created on the spot. **This never refuses**: it is one read, it is called
 * before the try in the executor so the sentence can name the place even when the acquire fails, and every
 * reason a run cannot have a place (disabled, wrong driver, a provider that will not answer) lives in
 * `acquireForRun` below. A run is never refused for want of a place; only for a place that will not answer.
 */
async function resolveEnvironment(companyId: string, agentId: string | null): Promise<EnvironmentRow>;

/**
 * Writes the row first, then calls the provider. The order is the whole design: if the provider throws after
 * making something, the row is already there to record what to tear down, and the reaper has an instruction
 * rather than a bill nobody can see.
 */
async function acquireForRun(input: { companyId: string; agentId: string | null; taskId: string | null; runId: string | null; environment?: EnvironmentRow | undefined }): Promise<{ environment: EnvironmentRow; lease: LeaseRow; backend: ExecutionBackend }>;
```

Its shape:

1. `input.environment ?? (await resolveEnvironment(…))` — the executor has already resolved it to name it in the sentence, and resolving twice would be two reads and two chances to disagree. A `disabled` environment is refused here (`environment_lease_unavailable`): disabling is the operator saying stop.
2. **The harness check.** If the agent's harness does not declare the environment's driver, throw `environment_unsupported_driver` (422 as an API error, `environment_unavailable` as a run failure). The agent page refuses this at the point of choosing, so reaching it means the harness changed after the environment was picked — which is exactly when a defensive check earns its place.
3. Insert the lease row `pending`, carrying `companyId`, `environmentId`, `agentId`, `taskId`, `runId`, `leasePolicy`, **and the acquire-time snapshot**: `provider`, `environmentName` and `providerConfig`, all copied from the environment row. The snapshot is what lets the reaper build a `ProviderContext` after `on delete set null` has taken the environment away — see the decision; without it the `pending_cleanup` rows the schema goes out of its way to keep are rows nothing can act on. `providerConfig` is the stored config, which holds `{secretKey}` references and scalars and never a value, so nothing secret is being copied.
4. `leasePolicy` is `reusable` only when the registered provider declares `reusableLeases` **and** the environment's config asks for it. In P4a both real providers declare `false`, so in practice only the fake takes this branch — which is the point of a declared capability: the behaviour is driven by the declaration and is tested by flipping it.
5. `local` and `ssh`: no provider call. Set the row `active` with a null `providerLeaseId` and build the backend.
6. `sandbox`: resolve credentials, and if the policy is `reusable`, look for this environment's newest `active` reusable lease and `provider.resume` it; a null answer falls through to `acquire`. On success set `active` with the provider lease id, metadata and `expiresAt`. On a throw, set the row `pending_cleanup` when the error carries a partial lease id and `failed` when it does not, record `failureReason`, and rethrow a `DomainError("environment_lease_unavailable", 502, …)`.

`releaseForRun(lease)` calls `provider.release` for a sandbox lease, sets `released`/`releasedAt`, and never throws: a release failure sets `pending_cleanup` and leaves the reaper to it, because a failed teardown must not turn a completed run into a failed one.

`reapLeases(now)` is the phase, and it builds its context **from the lease row alone**:

```ts
/**
 * The row is the instruction. Nothing here joins to `environments`: the rows this exists for are exactly the
 * ones whose environment may already be gone, so a join would return null for every one of them and the sweep
 * would be a no-op that looks healthy. `environmentName` and `providerConfig` were snapshotted at acquire;
 * credentials are re-resolved from the snapshot's keys, which still exist because the vault is company-scoped.
 */
function reaperContext(lease: LeaseRow, credentials: Record<string, string>): ProviderContext {
  return { companyId: lease.companyId, environmentId: lease.environmentId, name: lease.environmentName, config: lease.providerConfig, credentials, log };
}
```

Every `active` lease past `expiresAt` is released, and every `pending_cleanup` row with `cleanupAttempts < 5` gets `provider.destroy` and is marked `released` on success or has its attempt count bumped on failure. A row that exhausts its five attempts is set `failed` with the provider's last message on `failureReason`, which is what the environment page's lease table shows; it is never silently dropped, because a sandbox nobody is tracking is a bill nobody can see. A key the vault no longer has is the same case: the attempt fails, the reason says which key, and the operator can read it. Registered as:

```ts
runtime.registerPhase("environment-lease-reaper", { everyMs: 60_000, run: (now) => environments.reapLeases(now).then(() => undefined) });
```

- [ ] **Step 4: The executor, and the one signature change this plan asks for**

**Read this step before writing it.** The obvious shape does not work, and it fails silently: the sentence renders `"{environment} did not start for Runner"` with `{environment}` empty, which is the one thing the whole blocked-reason mechanism exists to prevent. `placement` is a local of `execute()`; the params are built in `settle()` (`apps/server/src/runtime/executor.ts:347`), which is reached through `finalize(runId, result, producedOutput, aborted)` and has no access to it. And on the only path that produces this code, `placement` is `null` **by construction** — the acquire is what failed.

So the environment is resolved **before** the try, and its name is threaded to `settle` as a fifth `finalize` parameter.

First, split the service's resolve from its acquire, which is a better shape anyway: *which row* is a read that cannot fail for a provider reason, and *can it serve* is everything that can.

```ts
/** Which row. One query, no provider, no refusal — a `disabled` environment resolves here and is refused below. */
async function resolveEnvironment(companyId: string, agentId: string | null): Promise<EnvironmentRow>;
```

Then, in `execute`, beside `let producedOutput = false`:

```ts
// Resolved before the acquire, so the sentence can name the place even when the acquire is what failed.
// `resolveEnvironment` reads one row; every reason a run cannot have a place lives in `acquireForRun`.
const environment = await deps.environments.resolveEnvironment(run.companyId, agent.id);
let placement: Placement | null = null;
```

and in place of Task 4's `createLocalBackend()`:

```ts
try {
  placement = await deps.environments.acquireForRun({ companyId: run.companyId, agentId: agent.id, taskId: run.taskId, runId, environment });
} catch (err) {
  await finalize(runId, failed("environment_unavailable", err instanceof Error ? err.message : String(err)), producedOutput, false, environment.name);
  return;
}
```

`adapter.execute({ …, exec: placement.backend })`.

The other two `finalize` call sites pass `environment.name` too — the success path and the `catch (err)` — so the name is there whatever the failure turns out to be. The signature change, which is small and is the only one P4a makes to this file:

```ts
async function finalize(runId: string, result: FinalizeResult, producedOutput: boolean, aborted: boolean, environmentName: string | null = null): Promise<void>
async function settle(run: RunRow, agent: AgentRow, task: TaskRow | null, failureCode: FailureCode | null, outcome: RunOutcome, base: …, producedOutput: boolean, result: FinalizeResult, environmentName: string | null): Promise<void>
```

Defaulting to `null` keeps every existing call site compiling unchanged; it is passed explicitly from the three in `execute`.

In the `finally`, beside the key revoke:

```ts
if (placement) await deps.environments.releaseForRun(placement.lease).catch(() => undefined);
```

In `settle`, one map entry and one param, in the **retry** branch (`executor.ts:347`) — not the exhausted branch at `:354`, whose sentence is `retry_exhausted` and takes no environment:

```ts
const RETRY_CAUSE: Partial<Record<string, BlockedReasonCode>> = { …, environment_unavailable: "environment_unavailable" };
```

```ts
params: { agent: agent.name, ...(environmentName ? { environment: environmentName } : {}), ...detailParam(result.failureMessage), retryAt: plan.at.toISOString(), attempt: run.attempt, max: MAX_ATTEMPTS },
```

Conditional assignment because `exactOptionalPropertyTypes` is on, and because an absent key is better than an empty one: `blockedFallback` in `en.json` owns the words for a missing param, and `""` would render a sentence that begins with a space.

`retries.ts` adds `environment_unavailable` to the retryable set beside `transient_upstream`.

The params test at the top of this task is the one that catches all of this, and it asserts the rendered value and not merely the key:

```ts
expect(after.blockedReason!.params).toMatchObject({ environment: "Cloud", agent: "Runner" });
```

**Nothing is written to `task_activity`.** Four suites pin exact activity sequences and an environment is not a thing that happens to a task.

- [ ] **Step 5: The lease routes**

| Method | Path |
|---|---|
| `GET` | `/api/v1/companies/{companyId}/environments/{id}/leases` |
| `GET` | `/api/v1/companies/{companyId}/environment-leases/{id}` |
| `POST` | `/api/v1/companies/{companyId}/environment-leases/{id}/release` |

The `release` button is the operator's "stop paying for that": it calls `provider.destroy` and marks the row released, and it works on a `pending_cleanup` row too.

**`doc.paths` grows by 3.** New components: `EnvironmentLease`, `EnvironmentLeaseList`.

- [ ] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
pnpm --filter @hindsight-os/web test -- blocked-reason
```

Expected: server **+12** (the rendering assertion moved into an existing web `it`), `openapi.test.ts` green at **174 paths**, and `runs.test.ts`, `executor.test.ts`, `scheduler.test.ts` and `retries.test.ts` all green with no edit.

- [ ] **Step 7: Commit**

```
feat(server): a run takes a lease on its environment, and a place that will not answer gets one sentence
```

---

### Task 11: The web — the Environments page

One page, one nav item, one create dialog whose form comes from the provider rather than from us.

**Files:**
- Create: `apps/web/src/lib/api/environments.ts`, `apps/web/src/components/environments/environments-page.tsx`, `environment-create-dialog.tsx`, `environment-config-form.tsx`, `environment-detail.tsx`, `environment-leases-table.tsx`, `apps/web/src/app/[locale]/c/[slug]/environments/page.tsx`
- Modify: `apps/web/src/components/nav-items.ts`, `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit adds a nav item:** `apps/web/src/components/activity/activity-page.test.tsx` (the exact ordered `NAV_ITEMS` list, 14 → 15)
- Test: `apps/web/src/components/environments/environments-page.test.tsx` (new), `environment-config-form.test.tsx` (new)

- [ ] **Step 0: The web fixtures**

In `apps/web/src/test/fixtures.ts`, written in full here and imported by Task 12:

```ts
export const environment = (over: Partial<Environment> = {}): Environment => ({
  id: "e1111111-1111-7111-8111-111111111111", companyId: COMPANY_ID, name: "Local", description: "",
  driver: "local", provider: null, status: "active", isDefault: true, config: {}, envVars: {},
  lastProbe: null, activeLeases: 0, agentCount: 0,
  createdAt: "2026-10-20T08:00:00.000Z", updatedAt: "2026-10-20T08:00:00.000Z", ...over,
});

export const environmentCapabilities = (): EnvironmentCapabilities => ({
  drivers: ["local", "ssh", "sandbox"],
  harnesses: [
    { kind: "process", drivers: { local: "supported", ssh: "supported", sandbox: "supported" } },
    { kind: "claude_local", drivers: { local: "supported", ssh: "unsupported", sandbox: "unsupported" } },
  ],
  providers: [
    { key: "kubernetes", displayName: "Kubernetes", description: "Runs each command as a Job.", capabilities: { savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false, interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false }, configFields: [
      { key: "apiServerUrl", label: "API server", kind: "text", required: true }, { key: "namespace", label: "Namespace", kind: "text", required: true },
      { key: "token", label: "Service account token", kind: "secret", required: true, derivedSecretKey: "K8S_API_TOKEN" },
      { key: "image", label: "Image", kind: "text", required: true, default: "node:24" },
    ] },
    // `reusableLeases: false` and no `reuseLease` field: this fixture mirrors what `createModalProvider()`
    // actually declares in P4a, and a fixture that declared more would make the page's tests pass for a page
    // the server can never feed. See the `reusableLeases` decision.
    { key: "modal", displayName: "Modal", description: "Starts a Modal sandbox.", capabilities: { savedProbe: true, unsavedProbe: true, runExecution: true, reusableLeases: false, interactiveSetup: false, templateCapture: false, templateDelete: false, loginTerminal: false }, configFields: [
      { key: "appName", label: "App", kind: "text", required: true, default: "hindsight-os" },
      { key: "image", label: "Image", kind: "text", required: true, default: "node:24" },
      { key: "tokenId", label: "Token ID", kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_ID" },
      { key: "tokenSecret", label: "Token secret", kind: "secret", required: true, derivedSecretKey: "MODAL_TOKEN_SECRET" },
    ] },
  ],
});

export const probeResult = (over: Partial<EnvironmentProbeResult> = {}): EnvironmentProbeResult => ({
  ok: true, code: "environments.probe.ok", params: {}, providerMessage: null, durationMs: 1200, at: "2026-10-20T08:05:00.000Z", ...over,
});

export const environmentLease = (over: Partial<EnvironmentLease> = {}): EnvironmentLease => ({
  id: "l1111111-1111-7111-8111-111111111111", environmentId: "e1111111-1111-7111-8111-111111111111", environmentName: "Cloud",
  agentId: null, taskId: null, runId: null, status: "active", leasePolicy: "ephemeral", provider: "modal",
  providerLeaseId: "sb-1", failureReason: null, acquiredAt: "2026-10-20T08:00:00.000Z", lastUsedAt: "2026-10-20T08:00:00.000Z",
  expiresAt: null, releasedAt: null, ...over,
});

/** A mock route set that remembers what was created, so a test can assert the list after the dialog closes. */
export const statefulEnvironments = (initial: Environment[]) => { /* … */ };
```

- [ ] **Step 1: Write the failing tests**

`environment-config-form.test.tsx` — the form is the provider's, and this is where the "no field the operator invents" rule is enforced in pixels:

```ts
it("renders one control per declared field, labelled by the provider, and nothing it did not declare", async () => {
  render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
  for (const label of ["App", "Image", "Token ID", "Token secret"]) expect(screen.getByLabelText(label)).toBeInTheDocument();
  expect(screen.getAllByRole("textbox").length + screen.getAllByRole("combobox").length).toBe(modalFields.length);
});

it("prefills a default so the common case is one click", () => {
  render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
  expect(screen.getByLabelText("Image")).toHaveValue("node:24");
});

it("a credential field offers the keys the vault already has, and `Paste a new one` as the last option", async () => {
  render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={["MODAL_TOKEN_ID"]} />);
  await selectOption("Token ID", "MODAL_TOKEN_ID");
  expect(screen.getByLabelText("Token ID")).toHaveValue("MODAL_TOKEN_ID");
});

it("pasting a value never puts it in the config the form emits", async () => {
  const onChange = jest.fn(); // apps/web runs Jest; `vi` does not exist here
  render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={onChange} secretKeys={[]} />);
  await selectOption("Token ID", "__paste__");
  await userEvent.type(screen.getByLabelText("New value for Token ID"), "ak-live-secret");
  // The form emits the derived key plus the pending value in a separate bag the dialog stores first.
  expect(JSON.stringify(onChange.mock.calls.at(-1)![0])).not.toContain("ak-live-secret");
  expect(onChange.mock.calls.at(-1)![0]).toMatchObject({ tokenId: { secretKey: "MODAL_TOKEN_ID" } });
});

it("never asks the operator to name a key", () => {
  render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
  expect(screen.queryByLabelText(/key name/i)).not.toBeInTheDocument();
});

it("shows the provider's hint and nothing we wrote", () => {
  render(<EnvironmentConfigForm fields={[{ key: "x", label: "X", kind: "text", required: false, hint: "The provider's own words." }]} value={{}} onChange={noop} secretKeys={[]} />);
  expect(screen.getByText("The provider's own words.")).toBeInTheDocument();
});
```

`environments-page.test.tsx`:

```ts
it("lists the environments with their driver, provider and last probe", async () => { /* … */ });

it("marks the default and says what it means, so an agent with no environment is explained", async () => {
  render(<EnvironmentsPage />);
  expect(await screen.findByText("Default — agents with no environment of their own run here")).toBeInTheDocument();
});

it("the create dialog offers a provider only after Sandbox is chosen", async () => { /* … */ });

it("neither P4a provider offers a reuse control, because neither declares reusable leases", async () => {
  // The page reads the declaration and renders nothing else. Both providers declare `reusableLeases: false` in
  // P4a — Kubernetes because a Job backend holds nothing open, Modal because the SDK offers no liveness check —
  // so there is no field, no toggle, and nothing for an operator to turn on that would not work.
  for (const provider of ["Kubernetes", "Modal"]) {
    await openCreate("sandbox", provider);
    expect(screen.queryByLabelText(/keep the sandbox between runs/i)).not.toBeInTheDocument();
  }
});

it("the four P4b surfaces are never offered, because every provider declares them false", async () => {
  await openCreate("sandbox", "Modal");
  for (const text of [/capture.*image/i, /setup session/i, /open a terminal/i, /delete.*template/i]) expect(screen.queryByText(text)).not.toBeInTheDocument();
});

it("Test connection probes the draft before anything is saved and shows the sentence", async () => {
  // POST /environments/probe-config is mocked; the dialog shows the green sentence and the Create button enables.
});

it("a failed probe shows the sentence and the provider's words behind a disclosure, not in the sentence", async () => {
  mockProbe(probeResult({ ok: false, code: "environments.probe.failed", providerMessage: "ImagePullBackOff: manifest for node:24 not found" }));
  await clickTest();
  expect(await screen.findByText("Modal could not start a sandbox with this configuration.")).toBeInTheDocument();
  expect(screen.queryByText(/ImagePullBackOff/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "What the provider said" }));
  expect(await screen.findByText(/ImagePullBackOff/)).toBeInTheDocument();
});

it("deleting says what it would take with it before it asks", async () => { /* the delete-impact fixture, then the confirm */ });

it("the leases table shows what is open and offers to end one", async () => { /* … */ });

it("no credential value is anywhere on the page", async () => {
  render(<EnvironmentsPage />);
  await screen.findByText("Cloud");
  expect(document.body.textContent).not.toContain("ak-live");
  expect(document.body.textContent).toContain("MODAL_TOKEN_ID");
});

it("has exactly one gradient button, and it is the one that creates", async () => {
  const { container } = render(<EnvironmentsPage />);
  await screen.findByText("Local");
  // The label is not optional: it says *which* action is primary, which is the thing being asserted.
  expectOneGradientButton(container, "Add environment");
});

it("does not scroll sideways at phone width", async () => {
  // This helper takes the element to RENDER, not a container — it renders it itself — and it is async.
  // Passing a container is a type error; forgetting the await is a test that passes while asserting nothing.
  await expectNoHorizontalOverflow(<EnvironmentsPage />, { settled: "Local" });
});
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: The nav item**

`apps/web/src/components/nav-items.ts`: `NavId` gains `"environments"`, and the list gains `{ id: "environments", icon: Server, group: "system", segment: "environments" }` **between `tools` and `secrets`** — the system group, beside the other two things that are about how the company's work is wired rather than about the work. `Server` is already available from `lucide-react`.

Then update `apps/web/src/components/activity/activity-page.test.tsx:46` to the 15-item list in that order. Nothing else asserts the full list.

- [ ] **Step 4: `en.json`**

Under a new `environments` key: the page title and empty state, the driver labels (`Local`, `SSH`, `Sandbox`), the default badge sentence, the create dialog's steps, the three probe sentences, the delete confirmation with its counts, and the lease table's columns and statuses. The three probe codes the server returns:

```json
"probe": {
  "ok": "{environment} answered in {durationMs} ms.",
  "failed": "{provider} could not start a sandbox with this configuration.",
  "invalidConfig": "{provider} refused this configuration."
}
```

**`invalidConfig` takes no `{problems}`**, and that is the line the Conventions block's declared exemption stops at. A provider owns the words on its own form; it does not get its words spliced into a sentence the product renders, because the moment it does, the exemption has swallowed the rule and "every operator-facing sentence lives in `en.json`" means nothing. The problems arrive on `providerMessage` and render under the same **What the provider said** disclosure as a real provider error — one place an operator learns to look for the provider's voice, and one voice everywhere else.

The empty state is one sentence and one button, and it says what the operator already has rather than what they lack: *"Your agents run on this machine. Add an environment to run them somewhere else."*

- [ ] **Step 5: The page**

Three regions, and the phone layout stacks them: the list (name, driver and provider as `Badge` tones, the default badge, active lease count, last probe as a tone plus a relative time), the detail panel for the selected row (config as a read-only key/value list where a credential renders as its key in a `Badge`, a **Probe** button, and the leases table), and the create dialog.

The create dialog is three steps on one screen, not a wizard: pick a driver; if `sandbox`, pick a provider from `capabilities.providers`; then `EnvironmentConfigForm` renders that provider's `configFields` and nothing else. **The form is generated entirely from the declaration** — there is no per-provider React in this codebase, which is what makes P4b's six providers a server change and not a web change. The one gradient button is **Create**; **Test connection** is a secondary.

A credential field is a `Select` over the vault's existing keys plus a final "Paste a new one" option; choosing it reveals a password input. On submit the dialog `PUT`s each pasted value to `/companies/{id}/secrets/{derivedSecretKey}` **before** posting the environment, and the environment body carries only `{ secretKey }`. The test above asserts that the config the form emits never contains the value.

- [ ] **Step 6: Run green**

```bash
pnpm --filter @hindsight-os/web test
pnpm lint:tokens
```

Expected: web **+18** — `environment-config-form.test.tsx` **6**, `environments-page.test.tsx` **12** (the gradient-button and phone-width rules are two tests, because the two helpers have different shapes and one of them renders for itself).

- [ ] **Step 7: Commit**

```
feat(web): the Environments page, with each provider's own form
```

---

### Task 12: The web — "Where it runs" on the agent page, and the guard that keeps the low-trust refusal honest

The second half of the operator's surface, and the one test that stops the next person from quietly weakening P5a's gate.

**Files:**
- Create: `apps/web/src/components/agents/where-it-runs.tsx`, `apps/web/src/components/agents/where-it-runs.test.tsx`
- Modify: `apps/server/src/services/agents.ts` (**the 422 driver check, and nothing else**), `apps/web/src/components/agents/agent-detail.tsx`, `apps/web/src/messages/en.json`, `apps/server/src/services/trust.ts` (**the comment only**)
- **Already done, in Task 3:** `packages/shared/src/api/agents.ts` (`Agent.environmentId`, `AgentHire.environmentId`, `AgentPatch.environmentId`), `apps/server/src/repos/agents.ts`, and the agent service's load-and-404. Task 3's own delete-impact test hires with `{ environmentId }`, and `AgentHire` is not `.strict()`, so leaving the schema until here means Zod strips the key and that test asserts `[agent.id]` against `[]` with no error anywhere. What is left here is the driver check and the operator's control.
- **Do not modify:** `packages/shared/src/api/agents.test.ts:5`. `environmentId` is `.optional()` with no default, so `AgentHire.parse({})` still equals `{ role: "general", status: "active" }`.
- **Do not modify:** `trust.assertCanBindConnection`'s body or `sentences.lowTrustWriteTool`. See Decisions.
- Test: `apps/web/src/components/agents/where-it-runs.test.tsx` (new), `apps/server/src/routes/agents-environment.test.ts` (new), `apps/server/src/services/trust.test.ts` (one added test)

- [ ] **Step 1: Write the failing tests**

Server, `agents-environment.test.ts`:

```ts
it("an agent can be hired into an environment and moved to another", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", harness: { kind: "process", config: { command: "true" } } })) as { id: string };
  expect((await (await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { environmentId: env.id })).json()).environmentId).toBe(env.id);
  expect((await (await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { environmentId: null })).json()).environmentId).toBeNull();
});

it("refuses an environment the agent's coding tool cannot run in, and says which", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", harness: { kind: "claude_local", config: {} } })) as { id: string };
  const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { environmentId: env.id });
  expect(res.status).toBe(422);
  expect((await res.json()).error.code).toBe("environment_unsupported_driver");
});

it("refuses an environment belonging to another company", async () => {
  const a = (await createCompany(ctx, { name: "A", slug: "a" })) as { id: string };
  const b = (await createCompany(ctx, { name: "B", slug: "b" })) as { id: string };
  const env = await anEnvironment(ctx, b.id, { config: { host: "h", user: "u" } });
  const agent = (await hireAgent(ctx, a.id, { role: "engineer" })) as { id: string };
  expect((await ctx.request("PATCH", `/api/v1/companies/${a.id}/agents/${agent.id}`, { environmentId: env.id })).status).toBe(404);
});
```

Server, added to `trust.test.ts` — **the guard**:

```ts
/**
 * P5a refuses to bind a write connection to a reviewed agent, with one sentence, because nothing contains the
 * write. P4a adds sandboxes, and the obvious-looking next move is to let a sandboxed agent through. It is wrong:
 * a tool call runs in the server process, so the write leaves from the server with the server's network and the
 * server's credential, and the agent's sandbox is not on that path at all. The containment that would make this
 * safe is the workspace and the in-sandbox bridge, which are P4b.
 *
 * This test exists so that change fails loudly rather than reading as an improvement.
 *
 * It says "configured", not "working": nothing below probes the environment or runs anything in it. The point
 * being made is about the *path a write takes*, which the sandbox is not on whether or not it answers — and a
 * title claiming a working sandbox would be a claim the test does not check.
 *
 * The shape is copied from `apps/server/src/routes/tool-connections.test.ts:62-75`, which is the one that
 * works, with only the environment added. It is NOT built on `aGrantedCatalog`: `AGrantedCatalogOptions`
 * (`fixtures.ts:215`) extends `AConnectionOptions` and has neither an `effect` nor a `grant` option, so both
 * are excess properties and the call does not compile — and there is no way to force an entry's effect anyway,
 * because `trust.assertCanBindConnection` reads the catalog entry's **derived** `riskLevel` (`trust.ts:139`),
 * which comes from the tool the connector served. Serving a tool named like a write is the whole mechanism.
 */
it("a reviewed agent configured to run in a sandbox is still refused a write connection", async () => {
  const { company, connection, agent } = await aConnection(ctx, { applicationKey: "notion" });
  // The derived risk level comes from the served catalog, so the tool has to look like a write.
  ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "", inputSchema: {} }]);
  await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});

  // The only line P4a adds to the P5a shape: this agent now has a sandbox to run in.
  const env = await aSandboxEnvironment(ctx, company.id);
  expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { harness: { kind: "process", config: { command: "true" } } })).status).toBe(200);
  expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}`, { environmentId: env.id })).status).toBe(200);

  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    preset: "low_trust_review",
    boundary: { projectIds: [], taskIds: [], allowedToolClasses: [], allowedSecretBindings: [] },
  });

  // `{ kind: "agent", agentId }` is the grant body the route takes; `{ agentId }` alone is a 400, not a 403.
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id });
  expect(res.status).toBe(403);
  expect((await res.json()).error.code).toBe("low_trust_write_tool");
});
```

Web, `where-it-runs.test.tsx`:

```ts
it("offers the environments this agent's coding tool can actually use, and says why the others are not there", async () => {
  // `agent(…)` from `apps/web/src/test/fixtures.ts:144`; there is no `anAgent` in the web fixtures — that is the
  // server family's naming (Task 1 Step 7, finding 11).
  render(<WhereItRuns agent={agent({ harness: { kind: "claude_local", config: {} } })} />);
  await userEvent.click(await screen.findByLabelText("Where it runs"));
  expect(screen.getByRole("option", { name: /Local/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /Cloud/ })).not.toBeInTheDocument();
  expect(screen.getByText("Claude Code runs on this machine for now.")).toBeInTheDocument();
});

it("a process agent is offered every environment", async () => { /* … */ });

it("the default option names the company default rather than saying `none`", async () => {
  render(<WhereItRuns agent={agent()} />);
  expect(await screen.findByText("Company default (Local)")).toBeInTheDocument();
});

it("shows the environment's last probe beside the choice, so a broken place is visible before a run fails", async () => { /* … */ });

it("does not scroll sideways at phone width and adds no gradient button", async () => { /* … */ });
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: The driver check**

The schema and the load-and-404 landed in Task 3 Step 3a. What this task adds is one condition, in the same place: after the environment is loaded, read the agent's harness kind and throw `new DomainError("environment_unsupported_driver", 422, sentences.harnessCannotUseDriver(adapter.label, environment.driver))` when `adapter.drivers` does not include `environment.driver`. The adapter's `label` — "Claude Code", "Command" — is what the operator recognises; the `kind` is ours.

Two notes an implementer needs. The check runs on **hire and on patch**, because an agent can be hired straight into an environment. And it reads `AdapterModule.drivers` from the registry rather than a copy, so the matrix has one home and P4b widens an array rather than finding a second list.

- [ ] **Step 4: `WhereItRuns`**

A labelled `Select` in the agent detail's configuration area, directly under the harness picker because it answers the next question. Its options are the company's `active` environments filtered by `capabilities.harnesses[kind].drivers[driver] === "supported"`, plus a first option **"Company default (Local)"** naming the actual default row — never "None", which would read as "nowhere".

When an environment is filtered out, one sentence under the control says why, from `en.json` keyed by the harness: `"{harness} runs on this machine for now."` The sentence is true, has no blame in it, and will be deleted in P4b when it stops being true.

Beside the current choice, the environment's last probe renders as a `Badge` tone and a relative time, with "Never checked" when there is none. An operator moving an agent to a cloud nobody has probed sees that before the first run does.

- [ ] **Step 5: The comment in `trust.ts`**

The body does not change. The doc comment's second paragraph becomes:

```ts
    /**
     * Roadmap P5 item 2: while nothing contains a write, a reviewed agent is not given a tool that can make one.
     *
     * P4a added environments and sandboxes and this gate did not move, deliberately. A tool call runs in the
     * server process — the agent asks over the API and the server resolves the credential and calls upstream —
     * so a sandbox around the agent is not on the path the write takes. What would make this safe is the
     * workspace and the in-sandbox HTTP bridge, which are P4b: at that point the condition becomes "the agent's
     * environment is a sandbox *and* its side effects go through the bridge", and every call site still stays
     * where it is. `apps/server/src/services/trust.test.ts` has a test that a reviewed agent configured to
     * run in a sandbox is still refused, so this reasoning fails loudly rather than being quietly reversed.
     */
```

- [ ] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm --filter @hindsight-os/server test
pnpm --filter @hindsight-os/shared test
pnpm --filter @hindsight-os/web test
pnpm lint:tokens
```

Expected: server **+4**, web **+5**, shared unchanged.

- [ ] **Step 7: Commit**

```
feat(web): an agent says where it runs, and a reviewed agent in a sandbox is still refused a write tool
```

---

### Task 13: End to end, the full check, the inventory and the roadmap

One Playwright flow that is the review, then the documents that say what is done and what is not.

**Files:**
- Create: `apps/web/e2e/environments.spec.ts`
- Modify: `docs/superpowers/research/2026-10-19-paperclip-inventory.md` (A5 and the A2/A8 lines environments touch), `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md` (the sandbox-failure stuck-work row), `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` (the P4 row splits), `README.md`, this file's Status line
- Test: the spec, plus the whole gate

- [ ] **Step 1: `apps/web/e2e/environments.spec.ts`**

The flow is the operator's morning, with the fake provider standing in for Modal so it runs on CI. `playwright.config.ts` sets `testDir: "./e2e"`; a spec under `src/` is never collected. The server under test runs with `HOS_FAKE_ADAPTER=1`, which registers both the fake harness and the fake provider.

**Three things about this file that the four existing specs already decided, and that a draft gets wrong:**

1. **`page.getByLabel(…).selectOption(…)` does not work here.** Playwright's `selectOption` drives a native `<select>`, and every picker in this product is `packages/ui`'s `Select`, which is `@radix-ui/react-select` — a button with `role="combobox"` and a listbox. The pattern in `foundation.spec.ts:35` and `runtime.spec.ts:63` is `await page.getByRole("combobox", { name }).click()` then `await page.getByRole("option", { name }).click()`, and it is the one to copy.
2. **There is no shared e2e helper module.** `foundation`, `governance`, `runtime` and `tool-access` each define their own setup at the top of the file. `seedCompany`, `hireProcessAgent`, `createTask`, `assign` and `wake` are written inline here, the same way, or lifted from `runtime.spec.ts` which already has most of them.
3. **The provider cannot be broken from the test.** Playwright drives a **separate server process**, so `ctx.fakeProvider` is unreachable and there is no endpoint that would make it reachable. The first draft of this spec called a `breakFakeProvider(request)` that cannot be written — and the fix is not to write the endpoint. A route whose only purpose is to make a provider fail is a product surface that exists for a test, guarded by a flag someone will one day set in the wrong place, and the thing it would prove is already proven three times over in cheaper places: `executor-environment.test.ts` asserts the `environment_unavailable` code, the retry, and `params: { environment: "Cloud", agent: "Runner" }` against a real executor; `blocked-reason.test.ts` asserts the sentence renders from those params; and `environments-page.test.tsx` asserts the provider's own words appear only behind the disclosure. **This spec covers the happy path and the credential rule**, which are the two things only a browser against a real server can prove, and says so in a comment rather than leaving a reader to wonder why the stall is missing.

```ts
/**
 * One sitting: the operator opens Environments, sees the Local one they never made, adds a sandbox, tests it
 * before saving, saves it, points an agent at it, runs a task there, and reads the lease.
 *
 * What is deliberately not here: breaking the provider. That needs a switch inside the server process, and the
 * only way to reach one from Playwright would be an endpoint that exists to make the product fail. The stall
 * sentence is proven in `apps/server/src/runtime/executor-environment.test.ts` (the code, the retry and the
 * params), `apps/web/src/lib/blocked-reason.test.ts` (the rendering) and
 * `apps/web/src/components/environments/environments-page.test.tsx` (the disclosure).
 */
const pick = async (page: Page, label: string, option: string | RegExp) => {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
};

test("an operator adds a sandbox, runs a task in it, and never sees the token again", async ({ page, request }) => {
  const { slug, companyId } = await seedCompany(request);

  await page.goto(`/en/c/${slug}/environments`);
  await expect(page.getByText("Local")).toBeVisible();
  await expect(page.getByText("Default — agents with no environment of their own run here")).toBeVisible();

  await page.getByRole("button", { name: "Add environment" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Cloud");
  await pick(page, "Driver", "Sandbox");
  await pick(page, "Provider", "Fake");
  await pick(page, "Token", "Paste a new one");
  await page.getByLabel("New value for Token").fill("paste-me-once");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByText(/answered in/)).toBeVisible();
  await page.getByRole("button", { name: "Create" }).click();

  // The value was stored once and is never shown again — not here, and not on the Secrets page.
  await expect(page.getByText("FAKE_TOKEN")).toBeVisible();
  await expect(page.getByText("paste-me-once")).toHaveCount(0);
  await page.goto(`/en/c/${slug}/secrets`);
  await expect(page.getByText("paste-me-once")).toHaveCount(0);

  // Point an agent at it and give it work.
  const agent = await hireProcessAgent(request, companyId);
  await page.goto(`/en/c/${slug}/agents/${agent.slug}`);
  await pick(page, "Where it runs", "Cloud");
  await expect(page.getByText("Saved")).toBeVisible();

  const task = await createTask(request, companyId, "Count to one");
  await assign(request, companyId, task.id, agent.id);
  await page.goto(`/en/c/${slug}/tasks/${task.identifier}`);
  await expect(page.getByText("Run finished")).toBeVisible({ timeout: 30_000 });

  // The lease is on the environment page, and it is closed.
  await page.goto(`/en/c/${slug}/environments`);
  await page.getByText("Cloud").click();
  await expect(page.getByRole("row", { name: /Released/ })).toBeVisible();
});

test("the environments page works at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // … no horizontal scroll, the list stacks, the dialog fits.
});
```

- [ ] **Step 2: The full gate**

```bash
pnpm db:up
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p4a pnpm check
pnpm --filter @hindsight-os/web exec playwright test environments
```

Expected totals, as deltas on the Task 1 Step 0 baseline:

| Package | Delta | From |
|---|---|---|
| shared | **+13** | Task 1 |
| db | **+2** | Task 2 |
| server | **+109 (+4 skipped)** | 12 + 9 + 5 + 18 + 25 + 24 + 12 + 4 across Tasks 3, 4, 5, 6, 7, 8, 10, 12, and Task 9's four skipped (so the baseline's `(+3 skipped)` becomes `(+7 skipped)`). The per-task numbers moved slightly against the first draft: Task 1 Step 7 moved one capabilities test from Task 6 to Task 8 and one rendering assertion from Task 10 into an existing web `it`. |
| web | **+23** | Tasks 11 (+18), 12 (+5) |
| ui, cli, scripts, agent-mcp, hindsight-client | **0** | nothing in P4a touches them |

If server is short, the likely culprit is `providers.test.ts`: it is parameterised over the registry, so it contributes **8** per registered provider and the fake counts — 8 in Task 6, 16 after Task 7, 24 after Task 8.

**These are arithmetic from the per-task counts above, not a measurement.** The instruction in the Test-count baseline stands and overrides this table: Task 1 Step 0 measures the real numbers and the implementer keeps the deltas. A count that comes out one or two different because a test was split or an `it.each` expanded is a count, not a defect; a count that comes out ten different is a task that did not do what it said.

- [ ] **Step 3: The inventory**

In `docs/superpowers/research/2026-10-19-paperclip-inventory.md`, section **A5**, four rows change and the rest keep their status with a reason:

| Row | New status |
|---|---|
| Environment drivers `local`, `ssh`, `sandbox` | **exists** — with the note that the adapter matrix is inverted relative to Paperclip's until the agent-runtime images land (P4b) |
| Provider capability model | **exists** — eight declared capabilities, four of which are `false` for both providers because their surfaces are P4b, and a fifth (`reusableLeases`) `false` for both because neither SDK gives us a liveness check we can honour |
| Environments API + leases | **partial** — environments and leases exist; custom images and setup sessions are P4b |
| Sandbox providers (8) | **partial** — `kubernetes` and `modal`; the other six are P4b, named individually so nobody reads "partial" as "nearly all". Both are ephemeral-lease only, and neither offers an egress control — both stated here so "exists" is not read as "complete" |
| Sandbox network containment (`blockNetwork`, CIDR allowlists, NetworkPolicy) | **missing (P4b)** — deliberately, not by oversight: these are controls over the in-sandbox bridge, which is P4b, and P4a's probe cannot fail when one is set wrong |

Everything else in A5 stays `missing`, each with `(P4b)` appended: the agent-runtime image family, the agent shim, the untrusted-review image, the Daytona runner, the quadlet units, and the whole workspaces row. In **A8**, the environments/workspaces cluster line gains `environments` and `environment_leases` as the two that exist, and the authoritative table count becomes **61**.

- [ ] **Step 4: The comparison document**

In `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md`, the stuck-work table's **sandbox failure** row moves from uncovered to covered, with the sentence quoted as it renders and the note that the provider's own message is one click away on the environment. The **workspace conflict** row stays uncovered and gains `(P4b)`.

- [ ] **Step 5: The roadmap**

In `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`:

1. The **P4** sequence row splits into **P4a** (done, pointing at this file) and **P4b** (the eleven adapters, the image family and shim, workspaces and worktrees, the six remaining providers, custom images).
2. The **Sequencing note**'s last paragraph, which says the two stuck-work rows for workspace conflicts and sandbox failure stay uncovered, is corrected: sandbox failure is covered by P4a, workspace conflicts remain P4b's.
3. The paragraph that says "when P4 lands the sandbox gate replaces its body and no call site moves" is corrected to **P4b**, with one sentence of the reason from this plan's Decisions — that a tool call runs in the server process, so the containment that matters is the workspace and the bridge, not the sandbox around the agent.
4. The **Scale** line gains an "After P4a" measurement: **174 OpenAPI paths**, **61 tables**, **26 pages**, 4 adapters, 34 agent tools, **2 sandbox providers**, 0 connectable apps.

- [ ] **Step 6: `README.md`**

One new section under the existing runtime notes: what an environment is in two sentences, the three drivers, the two providers, links to `docs/environments/kubernetes.md` and `docs/environments/modal.md`, and the live-test row from Task 9 Step 3 if it is not already in.

- [ ] **Step 7: This file's Status line**

Replace the first line with **Status: Complete**, a paragraph of what shipped in the voice of the P5a plan's opener, and the branch and commit it merged at.

- [ ] **Step 8: Commit**

```
docs: P4a ships environments with kubernetes and modal, and P4 splits into P4a and P4b
```

---

## What a reviewer should check first

1. **Run a task in a sandbox.** `HOS_FAKE_ADAPTER=1`, add a `fake` sandbox environment, point a `process` agent at it, assign it a task. If the run completes and the lease shows `Released`, the seam works. For the failure half, read `apps/server/src/runtime/executor-environment.test.ts`'s "a provider that will not give a lease" test rather than trying to break the provider by hand: it asserts the sentence's `{code, params}` against a real executor, and the only way to break a provider from outside the server process would be an endpoint that exists to make the product fail. One sentence, naming the environment and the agent, promising a retry, with no stack trace and no code. That is allowed enhancement 1 holding for a new stall cause.
2. **Check the credential never lands anywhere.** Create a Modal environment by pasting a token. Then: `GET /environments/{id}` shows `MODAL_TOKEN_ID` and not the value; the Secrets page shows the key and a fingerprint; `environments.config` in the database holds `{"secretKey":"MODAL_TOKEN_ID"}`; `HARNESS_SECRET_KEYS` is still six; and `apps/server/src/runtime/executor-env.test.ts` still passes. Four places, one rule.
3. **Check that nothing was added to a form.** Hire an agent: the dialog is the twelve roles, unchanged. Create a task: title and description, unchanged. Create a company: name, unchanged — and the company now has an environment nobody chose. The only new control anywhere is "Where it runs" on the agent page, and its default option names the company default rather than asking.
4. **Check the capability model is load-bearing and not decorative.** Flip `reusableLeases` on the fake provider and watch `resume` start and stop being called, with no other change. Open the create dialog on Kubernetes and confirm there is no reuse control, no image capture, no setup session, no terminal — because the declaration says so and the page reads the declaration.
5. **Check the low-trust gate.** `apps/server/src/services/trust.test.ts` has a test that a reviewed agent configured to run in a sandbox is still refused a write connection. Read it, read the comment above `assertCanBindConnection`, and decide whether the reasoning holds. If it does not, that is a finding about P4b's design, not a line to delete.
6. **Check every declared capability against the code that would deliver it.** This is the check that caught the worst defect in the first draft of this plan, so it is worth doing by hand rather than trusting the test. For each of the eight booleans on each provider, find the method it promises and read it to the end: does `resume` have a path that returns null, or only a path that returns a handle? Does `destroy` resolve on something gone, or does it only *say* it does? In P4a the honest answers are that **both real providers declare `reusableLeases: false`** — Modal because `fromId` makes no network call and so nothing can tell a live sandbox from a dead one, Kubernetes because a Job backend holds nothing open — and that `destroyOnMissing` is `"resolves"` for Kubernetes and `"throws"` for Modal. A provider that declares a capability it cannot deliver is worse than one that declares none: the second disappoints at the point of choosing, the first fails at the point of working, run after run.
7. **Check what is honestly missing.** `claude_local` in a sandbox does not work and the UI says so in one sentence rather than failing a run. There are two providers, not eight, and neither keeps a sandbox between runs. There is no workspace, and therefore no egress control: `blockNetwork` and CIDR allowlists are not offered, because nothing in a P4a sandbox calls back to the HOS API and a control over a boundary that does not exist is a green probe over a dead run. The A5 inventory rows say `partial` with the six provider names spelled out. A reviewer who finds a claim of "done" that this list does not support has found the defect this slice exists to prevent.
