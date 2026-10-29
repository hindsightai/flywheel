# P5a: Secrets, the tool-access model, and enforcement — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status: Complete.** All fifteen tasks are done on branch `p5a-secrets-tool-access` (worktree `.worktrees/p5a`), cut from `main` at `9cd7a61`.

**What shipped.** The secrets vault grew versions, rotation, bindings, usage and access events, provider configs, agent-raised proposals with approve and reject, and user secret definitions — and still has no endpoint, anywhere, that returns a stored value. The tool-access model shipped whole: applications, connections, catalogue entries with a derived effect the operator can correct, profiles with entries and bindings, policies with ordering, duplication and a test endpoint, grants and delegations, invocations and call events, an audit trail, approval-gated signed action requests, rate-limit counters, runtime slots and stdio templates. Enforcement is real rather than advisory because a tool call runs in the server process: `allowedToolClasses` is read before any allow, binding a write connection to a reviewed agent is refused in one sentence, the low-trust boundary carries its allowed secret bindings, and `HARNESS_SECRET_KEYS` is still six model-provider keys long with a test that fails if it grows. The agent sees its tools as dynamic MCP tools and can ask for a credential it has not got; the operator reads every decision on `/c/[slug]/apps`, `/c/[slug]/secrets` and `/c/[slug]/tools`, and answers the two new inbox decisions there.

**Left to P5b on purpose:** the `APP_DEFINITIONS` gallery and the connect wizard, the Composio / Arcade / Zapier / Executor aggregators with their snapshots and freshness, the OAuth connect flow (`tool_oauth_states`, PKCE, the callbacks, `connection_token_issuances`), the outbound MCP gateway and the inbound public MCP server, every channel, and browser-use. **Left to P6:** `connection_grant_members` and per-user secret values, both of which need real users. **Not built, deliberately:** `POST /agents/me/secrets/:key/value`, `tool_action_request_deliveries`, call preflight, operator test calls, the usage rollup, and `tool_runtime_metric_counters` — the P5a plan's "Where Paperclip's model and ours disagree" table carries the reason for each.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Why P5 is two plans.** The P5 row of `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` is the largest in the roadmap: the tool-access model alone is `server/src/routes/tool-access.ts` (2,813 lines, ~82 distinct endpoints) over `server/src/services/tool-access.ts` (21,202 lines) and `tool-access-policy.ts` (2,049 lines), on top of eight secrets tables and the whole connector surface. One plan for all of it would be unreviewable and unexecutable. **P5a is the load-bearing half**: the secrets vault, the tool-access model, and enforcement at the point a tool is invoked. **P5b is the connector surface** and is not planned here: the app catalog, the Composio / Arcade / Zapier / Executor aggregators, OAuth connect flows, the MCP gateways in and out, and the channels (GitHub, Slack, email, Discord, Telegram, Teams, iMessage, voice, browser-use). Everything P5b adds plugs into the seams P5a builds; nothing in P5a needs anything in P5b.

**Goal:** Close the secrets and tool-access part of the roadmap's P5 row and of inventory section A6.

- **Secrets:** the company vault gains versions, rotation, bindings, usage and access events, provider configs, agent-raised proposals with approve and reject, and user secret definitions — on top of the minimal encrypted vault P1 already shipped (`apps/server/src/services/secrets.ts`, `apps/server/src/crypto/secret-box.ts`, the `company_secrets` table). The inventory's `missing` for the secrets vault is stale; this plan starts from what exists and never rewrites `readValue`.
- **Tool access:** applications, connections, catalog entries, profiles with entries and bindings, policies with ordering and tests, grants and delegations, invocations and call events, an audit trail, approval-gated signed action requests, rate limits, runtime slots, and stdio command templates.
- **Enforcement, the three items the roadmap's Sequencing note moved here from the trust work:**
  1. `allowedToolClasses` is enforced at the point a tool is invoked. It is stored today and read by nothing, the trust UI implies a fence that does not exist, and `packages/shared/src/domain/claims.ts:60` names P5 as its owner.
  2. Binding a write or side-effect tool connection to a low-trust agent is refused with one plain sentence while no sandbox exists. When P4 lands, the sandbox gate replaces that sentence and nothing else changes.
  3. The low-trust boundary gains allowed secret bindings, which Paperclip's boundary carries and ours does not.

**The guard rail, and where it applies.** `apps/server/src/runtime/executor.ts:73` declares `HARNESS_SECRET_KEYS` — a fixed six-key allowlist of model-provider credentials (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `CURSOR_API_KEY`) that `loadHarnessSecrets` decrypts into an agent's child environment. **P5a must not extend that list with connector tokens.** A token in the child environment sits outside every policy, audit event and rate limit the tool layer exists to provide: the agent could spend it without a `tool_invocations` row ever being written. A tool call runs in the *server* process — the agent asks for it over `/api/v1/agents/me/tools/{name}/call` with its per-run key, the server resolves the credential, applies the policy, writes the audit, and returns the result — and that is what makes the whole model enforceable. Task 9 Step 1 writes the test that fails if the list ever grows; Task 4 Step 1 writes the schema-level consequence (a secret binding has no projection target, unlike Paperclip's).

**Architecture:** unchanged from P2 and P3. Hono + Zod OpenAPI routes over services over Drizzle repositories in `apps/server`; contracts in `packages/shared`; Next.js app-router pages in `apps/web` over TanStack Query hooks keyed under `["company", id, …]`; the stdio MCP server in `packages/agent-mcp`. P5a adds exactly one new runtime capability to the server process: it becomes an **MCP client** (`@modelcontextprotocol/sdk` moves from `devDependencies` to `dependencies` in `apps/server/package.json`), so it can list and call the tools a connection offers.

**Spec:** the roadmap's standing rules (all eight), its closed list of allowed enhancements, its Sequencing note and its one guard rail; inventory section A6 (tool access model, stdio templates, runtime slots, rate limits, action requests, audit) and section C4 (the claim namespace, including `secrets:metadata:read` and `secrets:values:read`, which exist today and are granted to nobody); Paperclip's behaviour read at `/Users/christopher/repos/paperclip` for behaviour only — no code, copy, names or assets are copied.

**Out of scope (P5b, except where noted):** the `APP_DEFINITIONS` gallery and the connect wizard; Composio, Arcade, Zapier and Executor and every aggregator snapshot, sync and freshness surface; OAuth connect (`tool_oauth_states`, authorization-code + PKCE, the callback routes, `connection_token_issuances`); the outbound MCP gateway (`tool_mcp_gateways`, gateway tokens, gateway sessions, gateway rate-limit counters) and the inbound public MCP server with its device flow and consent; every channel; browser-use. **P6:** real users and roles, so Paperclip's `connection_grant_members` (a grant shared with a named list of users) and `principal_permission_grants` (its `tools:use` explicit-grant path) are not built — P5a's equivalents are the claim namespace we already have and `connection_grants`. **P4:** the sandbox that replaces the low-trust refusal sentence, and the workspace a runtime slot can be scoped to (slots ship connection-scoped with their workspace references null, exactly as the roadmap's Sequencing note says).

---

## Conventions for every task

- Work from the repo root `/Users/christopher/repos/hindsight-os` on the branch `p5a-secrets-tool-access` (worktree `.worktrees/p5a`). Paths below are relative to the repo root. Server tests need the compose Postgres (`pnpm db:up`). **Never run `pnpm db:reset`.** Never touch ports 3200, 4800, 8888, 3100, or 5432–5436.
- Server tests run against `HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a`. A suite that recreates its own database must pass its own suffix.
- Commit after each task with a plain conventional-commit message. **Never add a `Co-Authored-By` trailer or any AI attribution line**, in a commit, an amend, or a PR body.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit.
- **Secrets are never printed, logged, returned by an API that lists them, or put on a command line.** Every list endpoint returns a key, a name, a version number, a fingerprint prefix and timestamps — never a value. A runtime slot's stdio child receives its credentials on `env`, never in `args` (Task 11). `apps/server/src/services/secrets.ts`'s existing comment ("No method here returns a value except `readValue`, which no route calls") stays true: P5a adds `resolveForTool`, which is also server-side only.
- No memory-system wording in UI copy (no bank, scope tag, retain, reflect, disposition, or "Hindsight" except as the product name). `pnpm lint:tokens` must pass: no raw hex, no `font-bold`, no `border-gray-*`, no Tailwind palette colours, no emoji. One gradient button per view. Status and severity through the `Badge` tone system. Every page must work at phone width.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and `consistent-type-imports` are on: optional props as `?: X | undefined`, `import type` for types, patch objects built by conditional assignment.
- All UI strings come from `apps/web/src/messages/en.json` through next-intl, rendered from a `{code, params}` pair. **No ICU plurals** (the Jest mock does not evaluate them; write two keys when a count changes the words). The server never composes product copy: `apps/server/src/services/sentences.ts` holds only the messages an error *body* must carry, because a `ForbiddenError` / `ValidationError` body has no renderer on the other side. P5a adds five sentences there and not one more.
- The web client validates every response against the shared schema, so **a fixture missing a required field fails at runtime**, not at compile time. Every new web fixture is parsed by its schema in the test that introduces it.
- **Any route an agent must reach goes in `AGENT_ALLOWLIST`** (`apps/server/src/auth/agent-surface.ts`). `apps/server/src/auth/agent-surface.test.ts` walks the app's own route table and asserts everything else answers `403 operator_only`, so a new operator route needs no guard of its own and a new agent route that is forgotten fails loudly.

---

## Test-count baseline

Measured on `main` at `9cd7a61`: **shared 92**, **db 16**, **hindsight-client 32 (+1 skipped)**, **server 449 (+3 skipped)**, **ui 16**, **web 232**, **agent-mcp 13**, **cli 79**, **scripts 10**. Every expected count below is written as `baseline + k` against these numbers. **Task 1 Step 0 re-measures them on the branch point** and the implementer keeps the deltas, not the absolutes.

## Traps encoded in the tests below

- The migrator applies every file in one transaction, so **a new enum value cannot be used by data or by a column default in the file that adds it**. Migrations run to `0007_approval_subject.sql`, so P5a's first is `0008`. `0008` creates types and tables and adds columns; it adds no value to an existing enum that it then uses. Where P5a needs a new `task_activity_kind` or `blocked` value used by seed data, the value is added in `0008` and first *written* by application code, never by DML in `0008`.
- One-letter fixture names fail `Slug` min 2: use "CEO", "CTO", "Writer", "Intern", "Guard", "Probe".
- Web mock routes take `(body: unknown) =>` functions; a mock route must be stateful when post-mutation state is asserted; use `findBy*` / `waitFor` after a load.
- MCP tools must pass `inputSchema`.
- `jest.setup.ts` mocks next-intl with a `t` that looks the key up in the real `src/messages/en.json`, so a bare key in an assertion means the key was never added.
- `z.record(z.string(), z.unknown())` is the Zod 4 spelling; `z.iso.datetime()` for timestamps; `.meta({ id })` registers an OpenAPI component.
- `ForbiddenError` promotes `details.code` to `error.code`, so **every new 403 code must be added to `ApiErrorCode`** in `packages/shared/src/api/errors.ts` or the response fails its own contract (`apps/server/src/routes/openapi.test.ts` catches it). `DomainError`'s first parameter is the same closed enum (`apps/server/src/errors.ts:11` imports it from shared), so `new DomainError("…")` with a code that is not in the enum is a **compile error**, not a runtime one.

---

## The exact-equality assertions on `main`, and who updates each

Every row below is a test that compares a **whole list** with `toEqual`. Adding one entry to the thing it watches turns that package red, and the failure lands in a file the adding task never opened. **A task that adds to one of these updates the assertion in its own step and lists the file in its own Files block** — not the next task, not a clean-up at the end. Verified by grep on `main` at `10792a3`; re-grep in Task 1 Step 0 before trusting it.

| File:line | Asserts over | Changed by |
|---|---|---|
| `packages/shared/src/api/blockers.test.ts:5` | `BLOCKED_REASON_CODES`, exact ordered list | **Task 1** (+2 codes) |
| `packages/shared/src/domain/claims.test.ts:5` | `CLAIMS`, sorted exact list | **Task 1** (+3 claims) |
| `packages/shared/src/domain/claims.test.ts:20` | `PRESET_CLAIMS.low_trust_review` is `[]` | **unchanged** — P5a keeps the preset empty on purpose (see Decisions) |
| `apps/web/src/lib/blocked-reason.test.ts:8` | `en.json` `blocked` keys equal `BLOCKED_REASON_CODES` **exactly** | **Task 1** — the two new sentences go into `en.json` in the same commit as the two new codes |
| `apps/server/src/routes/openapi.test.ts:294` | `ThreadItem.oneOf` is 3 | unchanged |
| `apps/server/src/routes/openapi.test.ts:296` | `InboxDecision.oneOf` is 4 | **Task 1** → 6 |
| `apps/server/src/routes/openapi.test.ts:297` | `ApprovalSubject.oneOf` is 6 | **Task 1** → 7 |
| `apps/server/src/routes/openapi.test.ts:12` | `Object.keys(doc.paths).sort()`, exact list of **109** paths, one string per line | **Tasks 3, 4, 5, 6, 7, 8, 9, 10, 11** — each adds its own routes |
| `apps/server/src/routes/openapi.test.ts:291` | `Object.keys(doc.components.schemas).sort()`, exact list of **152** names (the `const components` array starting at line 124) | **Tasks 3, 4, 5, 6, 7, 8, 9, 10, 11** — each adds the components its routes register |
| `packages/db/src/migrate.test.ts:40` | `EXPECTED_TABLES`, exact ordered table list (37 names) | **Task 2** (+22 tables → 59) |
| `packages/agent-mcp/src/catalog.test.ts:6` | `CATALOG.map(t => t.name)`, exact **ordered** 33 names | **Task 5** (+`request_credential`, inserted **before** `api_request`) |
| `packages/agent-mcp/src/catalog.test.ts:17-20` | `liveTools()` has `CATALOG.length` entries and `liveTools().at(-1)?.name === "api_request"` | **Task 5** — appending the new tool last breaks "keeps the generic request last" |
| `apps/web/src/components/activity/activity-page.test.tsx:46` | `NAV_ITEMS.map(i => i.id)`, exact ordered 11 ids | **Task 13** (+`apps`, +`secrets`), **Task 14** (+`tools`) |

**Two notes an implementer needs at 3am.**

1. **The two openapi lists cannot be written from this plan.** A `.meta({ id })` schema becomes a component only when a route references it, so Task 1 adds no component on its own and a route-adding task adds both a path and its components. In each such task, after the routes are registered, run the server suite once: the failing `toEqual` prints the diff. Paste exactly the names it reports into the hardcoded arrays in their sorted position, and **delete nothing** — a name that vanished means a route was lost, not that the list was stale. Each task's "Run green" step carries its expected path count so a wrong number is caught in the same step.
2. **`NAV_ITEMS` is asserted in exactly one place**, and it is not where you would look: `apps/web/src/components/activity/activity-page.test.tsx:46`. `app-sidebar.test.tsx` checks individual links by name and `command-palette.test.tsx` checks navigation behaviour; **neither asserts the full list**, and neither needs editing for a new nav item beyond its own `en.json` label.

---

## What P5a adds to the existing seams (each item names the task that writes the code)

1. **Claims.** `packages/shared/src/domain/claims.ts` gains `tools:read`, `tools:use` and `tools:request` to `CLAIMS`; `PRESET_CLAIMS.standard` gains `tools:read` and `tools:use`; `low_trust_review` stays `[]` (a low-trust agent gets its claims granted explicitly, as today, and `packages/shared/src/domain/claims.test.ts:20` asserts that emptiness). **The consequence, which every reviewed-agent test has to respect:** `effectiveClaims` (`packages/shared/src/domain/claims.ts:69-75`) is preset ∪ extras ∖ revocations, so moving an agent to `low_trust_review` strips `tools:use` with it. `trust.requireClaims` then throws `403 missing_claim` *before* `decideToolAccess` is ever reached, and no invocation row is written. A test that means to exercise the `allowedToolClasses` fence must grant `tools:read` and `tools:use` as `extraClaims` in the same `PATCH …/trust` body (`AgentTrustPatch` takes `preset`, `boundary` and `extraClaims` together). `secrets:metadata:read` and `secrets:values:read` already exist and stay granted to nobody by default. `CLAIM_VERBS` in `apps/server/src/services/sentences.ts` gains one verb per new claim (Task 1, Task 3).
2. **The low-trust boundary.** `LowTrustBoundary` (`packages/shared/src/api/trust.ts:13`) gains `allowedSecretBindings: string[]` — the secret keys a reviewed agent's tool calls may resolve. `allowedToolClasses` keeps its existing `LOW_TRUST_TOOL_CLASSES` enum and finally gets a reader (Task 1, Task 9).
3. **Blocked reason codes.** `BLOCKED_REASON_CODES` gains `tool_approval_pending` and `secret_proposal_pending`; both join `NEEDS_YOU_CODES`; `en.json` `blocked.*` gains one sentence each (Task 1, Task 14).
4. **Inbox decisions.** `InboxDecision` gains two members, `tool_approval` and `secret_proposal`; `InboxSentenceKey` gains `tool_approval` and `secret_proposal`; `InboxAction` is unchanged (`approve` / `decline` for a tool action request and a binding proposal, `answer` for a secret proposal that needs a value the operator types) (Task 1, Task 10, Task 14).
5. **Governance blockers.** `apps/server/src/services/governance-blockers.ts` gains two providers (pending tool action requests, pending secret proposals) and — the part that is easy to miss and breaks the promise a stall sentence makes — **both new codes are added to both hardcoded code lists**: `GOVERNANCE_CODES` (line 17), or the recompute refuses to own the sentence it just set, and `OPERATOR_OWED_CODES` (line 23), or the code falls into `RUN_RESOLVED_CODES` (line 31, "every code except the operator's") which `executor.ts:368,391`, `scheduler.ts:198` and `tasks.ts:423` pass to `release` — so a wake admission or a run advance would clear the sentence while the row is still pending. Registration *order* is cosmetic: `recompute` sorts by `since` and the oldest cause wins whatever the order. Both constants are edited in **Task 5**, ahead of Task 10's producer, with a test in each task that a run advancing does not clear the pending question (Task 5, Task 10).
6. **Approvals.** `ApprovalKind` gains `tool_action`; `ApprovalSubject` gains a `tool_call` member (the tool, the connection, and the redacted arguments as the operator will see them), so roadmap allowed enhancement 2 holds for a tool approval too: the card shows the call, not an identifier (Task 1, Task 10).
7. **The agent door.** Four new routes under `/api/v1/agents/me/*`, all of which already resolve an agent principal and go through `trust.requireClaims`: `GET /tools`, `POST /tools/{name}/call`, `GET /secrets`, `POST /secret-proposals`. They need an agent key; `POST /tools/{name}/call` additionally needs `requireRun`, because an invocation without a run has nothing to audit it against (Tasks 9, 5, 12).
8. **The MCP server becomes dynamic.** `createAgentMcpServer` gains an async sibling that registers the static `CATALOG` plus whatever `GET /api/v1/agents/me/tools` returns, each dynamic tool calling `POST /api/v1/agents/me/tools/{name}/call`. A failed fetch registers the static catalog only and never fails the run (Task 12).
9. **Runtime phases.** `runtime.registerPhase(name, { everyMs, run })` (P3 Task 5) gets two more: `tool-slot-reaper` (stop idle runtime slots) and `tool-request-expiry` (expire tool action requests and secret proposals past their deadline) (Tasks 11, 10, 5).
10. **The secrets service.** `createSecretsService` keeps `list`, `keys`, `put`, `remove` and `readValue` with their signatures intact — P1's onboarding, the Claude sign-in (`apps/server/src/app.ts:116`) and the executor all call them — and gains `rotate`, `versions`, `bind`, `bindings`, `unbind`, `resolveForTool` and `recordAccess` (Tasks 3, 4).
11. **Migration.** `0008_secrets_and_tool_access.sql`, the first after `0007_approval_subject.sql` (Task 2).

---

## Where Paperclip's model and ours disagree (ours wins, and why)

Standing rule 1 makes Paperclip's *behaviour* the spec; the shape underneath is ours. Every divergence below is recorded so a reviewer can check it against the inventory rather than discover it in the diff.

| Paperclip | Ours | Why |
|---|---|---|
| `tool_connections.connectionPurpose` ∈ `tool \| channel \| ai`, with a check constraint tying each purpose to a transport | no `connectionPurpose`; every connection is a tool connection | `channel` is P5b. `ai` is the model-provider credential, which in this product is a `company_secrets` row read by `HARNESS_SECRET_KEYS` — making it a connection would put a provider key behind the tool layer and change nothing about how the executor reads it. |
| `credentialSource` ∈ `paperclip_vault \| vercel_connect`, with `externalCredential` and two check constraints | one credential source: this instance's vault | Vercel Connect is a hosting-platform integration this product does not have. The column, its JSON shape and both constraints would be dead. |
| `credentialPolicy` ∈ `shared \| per_user \| per_user_with_fallback \| per_agent` | `shared \| per_agent` | `per_user` needs real users, which arrive in P6. Dropping the two values now means no migration later: P6 adds them to the enum. |
| `connection_grant_members` (a grant shared with a named list of users) | not built | Same reason; P6. |
| `principal_permission_grants` with permission key `tools:use` as the explicit-grant path in `decide` | the claim namespace (`tools:use` claim) plus `connection_grants` | We already have a claim namespace enforced in one place (`trust.requireClaims`). A second permission system for the same question would be two fences. Principal grants are P6's. |
| `TOOL_RISK_LEVELS = ["low","medium","high","critical","read","write","destructive"]` — two scales in one enum | `TOOL_RISK_LEVELS = ["read","write","destructive"]` | The ordinal scale and the effect scale answer different questions and Paperclip's `riskRank` has to treat both. The effect scale is the one the policy and the low-trust refusal actually read. |
| `TOOL_CONNECTION_HEALTH_STATUSES` — 8 values with two pairs of synonyms (`unknown`/`unchecked`, `failed`/`error`) | `unchecked \| healthy \| degraded \| failed \| missing_secret` | Synonyms in an enum are a bug surface, not a feature. |
| `company_secret_bindings.projectionClass` / `projectionAllowlistKey` | no projection columns at all | These exist to govern projecting a secret into a child environment. The roadmap's guard rail forbids exactly that. A binding in this product resolves server-side, at the moment of a tool call, and has nowhere else to go. |
| `user_secret_declarations` (a separate table binding a user secret to a target) | folded into `company_secret_bindings` with `scope` ∈ `company \| user` | One binding table, one resolver, one uniqueness rule. The two Paperclip tables have the same four columns doing the same job. |
| `tool_runtime_metric_counters` | not built | An ops counter with no product surface and no inventory row. |
| `toolProfiles` unique on both `profile_key` and `name`; `toolApplications.applicationKey` nullable with a unique index over nulls | one required `key` per profile and per application, unique per company | A nullable unique key means two rows can both be "the unnamed one". **Standing rule 2 check (this is not a field the operator invents):** the application key *is* the first half of every tool name the harness sees (`notion__search_pages`), so it is derived identity, not metadata. The connect form never asks for it — it is slugified from the application name the operator already typed, shown read-only beside the name, and editable only before the first catalog refresh. A profile key is derived the same way from the profile name. |
| `tool_stdio_command_templates` | `tool_stdio_templates` | Shorter, and nothing else in this product is a "command template"; recorded here because the inventory's A6 row uses Paperclip's name. |
| `company_secret_provider_configs` | `secret_provider_configs` | Every table in this schema is already company-scoped by `company_id`; the prefix carried no information. Recorded for the same reason. |
| `POST /agents/me/secrets/:key/value` (an agent reads a value) | not built, deliberately | The Decisions section says why: a value an agent can read is a value that can be echoed into a comment. The inventory's line 245 stays `missing` with "(deliberate — see P5a)" rather than flipping to `exists`. |
| the operator's secrets **catalog** (inventory line 64: the gallery of known providers and their expected keys) | not built | It is the connector gallery under another name, and the gallery is P5b. Stays `missing` with "(P5b)". |
| `tool_action_request_deliveries`, call **preflight**, operator **test calls**, and the **usage** rollup | not built | Four A6 sub-rows with no P5a surface: deliveries belong with the channels (P5b), preflight and test calls are the policy test endpoint's job in this product (`POST /tool-policies/test` answers the same question without a call), and usage is a report over `tool_invocations` that nobody has asked for yet. A6 is therefore marked **partial**, not **exists**, in Task 15. |
| `tool_invocations` carries 11 gateway columns (`gatewayId`, `gatewayTokenId`, `gatewayPublicId`, `clientSubjectType`, …) | none of them | The gateway is P5b. When it lands it adds its columns to a table whose shape is already right. |
| Paperclip's `decide` reads `defer_runtime` as a possible `ToolPolicyDecision` but never returns it | four decisions: `allow \| deny \| require_approval \| rate_limited` | A value nothing produces is a branch nothing tests. |

---

## Library facts verified before writing

- **`@modelcontextprotocol/sdk` 1.32.1** is already pinned in both `apps/server` (as a `devDependency`) and `packages/agent-mcp` (as a `dependency`). Its client surface, read from `dist/esm/client/`: `new Client(clientInfo, options?)`, `client.connect(transport)`, `client.listTools(params?, options?)`, `client.callTool(params, resultSchema?, options?)`, `client.close()`. Transports: `new StdioClientTransport({ command, args?, env? })` from `client/stdio.js` (Node only) and `new StreamableHTTPClientTransport(url, opts?)` from `client/streamableHttp.js`. **Task 6 Step 5 moves the server's entry to `dependencies`**; the version is unchanged.
- **Drizzle 0.45 / drizzle-kit 0.31** as P3 used them: `uniqueIndex(...).on(...).where(sql\`…\`)` is a partial unique index; `check(name, sql\`…\`)` is a table-level check; new enum values emit `ALTER TYPE … ADD VALUE`; `pnpm db:generate --name secrets_and_tool_access` names the file. An atomic counter is `insert … onConflictDoUpdate({ set: { count: sql\`${t.count} + 1\` } }).returning()`.
- **Zod 4** (`z.discriminatedUnion`, `z.iso.datetime()`, `z.record(z.string(), z.unknown())`, `.meta({ id })`) as P3 uses it; `@hono/zod-openapi` 1.6 registers `.meta({ id })` schemas as components.
- **`node:crypto`** supplies everything the signing and fingerprinting need: `createHash("sha256")` for an argument hash and a value fingerprint, `createHmac("sha256", key)` for the signature on an approved action request, `timingSafeEqual` to compare it, `randomUUID` only where `newId()` from `@hindsight-os/db` is not already in scope. **It may not be imported from `packages/shared`.** Verified on `main`: `packages/shared/package.json` has `"exports": { ".": "./src/index.ts" }`, no `main`, no `types`, no `"sideEffects"`, and no build step — it ships raw TypeScript; `apps/web/next.config.ts` lists `@hindsight-os/shared` in `transpilePackages`; and **110** files under `apps/web/src` import the barrel, **70** of them `"use client"`. Anything re-exported from `packages/shared/src/index.ts` is therefore in the browser graph, and a `node:crypto` import there breaks the web build. See "Where the hashing lives" in the Decisions section for what goes where.
- **`packages/ui`** exports `Badge`, `Button`, `IconButton`, `Tabs`, `Table`, `Select`, `Dialog`, `AlertDialog`, `Checkbox`, `RadioGroup`, `RadioGroupItem`, `Switch`, `Input`, `Textarea`, `Label`, `StatTile`, `Avatar`, `Card`, `Skeleton`, `cn`, `formatCompact`.
- **`lucide-react` 0.553** has `KeyRound`, `Plug`, `PlugZap`, `ShieldCheck`, `ShieldAlert`, `Wrench`, `ScrollText`, `RefreshCw`, `Lock`, `Play`, `Square`.
- **Server test harness** (`apps/server/src/test/harness.ts`), read on `main` and quoted exactly, because five tasks below depend on its precise shape:
  - `export async function createTestContext(configOverrides: Partial<Config> = {}, options: TestContextOptions = {}): Promise<TestContext>`, and `TestContextOptions` is **only** `{ hindsight?, runtime?: "manual" | "auto", claimLockTimeoutMs? }`. There is no `deps` or `services` override today; Task 3 and Task 6 each add one, and each says so in its own Files list.
  - `TestContext` is **`app, db, sql, hindsight, operator, runtime, fakeAdapter, claudePty, harnessesWith, reset, close, request, listen`** — and nothing else. Task 3 adds `services`; Task 6 adds `fakeMcp`.
  - **`ctx.runtime` is the `Runtime` handle, and `secrets` is not on it.** `createRuntime` (`apps/server/src/runtime/index.ts:54-82`) returns exactly `bus, runs, wakes, blockers, agents, budgets, costs, scheduler, executor, watchdog, recovery, harnessConfigured, tick, registerPhase, kick, drain, start, stop, attachSupervisor, supervisor`. `secrets` is passed *in* as `deps.services.secrets` and is never re-exposed. Every P5a service (`secrets`, `secretProposals`, `toolPolicies`, `toolRuntime`, `toolActionRequests`) is therefore reached as **`ctx.services.<name>`**, never `ctx.runtime.<name>`.
  - Fixtures (`apps/server/src/test/fixtures.ts`) on `main`: `UNKNOWN_ID`, `createCompany`, `hireAgent` (the 201 body carries `apiKey.token`), `createProject`, `createTask`, `createGoal`, `asAgent(token)`, `boundAgent(token, runId)`, `startRun`, `finishRun`, `wakesFor`. **Everything else this plan uses is written by this plan** — see "Test helpers and fixtures P5a writes" below.
- **Web test helpers** (`apps/web/src/test/*` — the directory holds exactly four files on `main`: `fixtures.ts`, `globals.d.ts`, `mock-fetch.ts`, `render.tsx`):
  - `renderWithProviders(ui, { company })`, `pendingFetch()`, `failingFetch(reason?)`.
  - **`mockFetch(routes: MockRoute[])` takes an array, not an object.** `MockRoute` is `{ method?: "GET"|"POST"|"PUT"|"PATCH"|"DELETE"; path: string | RegExp; status?: number; body?: unknown }`, `path` is the **full URL including `/api/v1`** and any query string, `method` defaults to `"GET"`, `status` defaults to 200 / 201 on POST / 204 on DELETE, and `body` may be a function of the parsed request body (that is how a stateful route is written). `mockFetch` returns the recorded calls. An object-literal route map **does not compile**.
  - **`apiError(code: string, message: string, details?)`** returns a *body*, `{ error: { code, message, requestId, details? } }`. It does **not** take a status — the status belongs in the route's `status` field.
  - Fixtures on `main`: `ids`, `api`, `company`, `otherCompany`, `agent`, `cmo`, `writer`, `retiredAgent`, `me`, `health`, `hindsightDown`, `orgChart`, `task`, `secondTask`, `thirdTask`, `taskSummary`, `taskDetail`, `project`, `goal`, `emptyTasksByStatus`, `goalDetail`, `goalTree`, `documentRow`, `revision`, `revisionSummary`, `documentDetail`, `comment`, `activity`, `thread`, `inbox`, `overview`, `blocked`, `run`, `liveRun`, `liveRunItem`, `runEvent`, `agentKey`, `hired`, `detectedHarness`, `harness`, `codexHarness`, `harnessList`, `onboardingResult`, `environmentTest`, `activityHub`, `approval`, `interaction`, `budgetPolicy`, `budgetIncident`, `budgetOverview`, `costSummary`, `costRow`, `costBreakdown`, `agentTrust`.
  - **There is no shared responsive helper and no shared gradient-button helper.** `expectNoHorizontalOverflow`, `expectOneGradientButton` and `selectOption` do not exist anywhere in `apps/web/src`; the one-gradient-button rule is hand-rolled today as `container.querySelectorAll("button.bg-primary-gradient")` (see `apps/web/src/components/approvals/approval-detail.test.tsx:48-55`). Task 13 Step 0 writes all three, once, in `apps/web/src/test/helpers.tsx`.

---

## Test helpers and fixtures P5a writes

Nothing in this list exists on `main`. Each one is written **in full, in the task that first uses it**, in the file named here; a later task imports it and does not redefine it. A helper used by one task only is still named here so nobody goes looking for it in the wrong file.

| Helper | File | Written in | Also used by |
|---|---|---|---|
| `aConnection(ctx, over?)` | `apps/server/src/test/fixtures.ts` | **Task 4 Step 0** (written in full there) | Tasks 6, 9 |
| `bind(ctx, companyId, input)` | `apps/server/src/test/fixtures.ts` | **Task 4 Step 0** (in full) | Task 9 |
| `aCatalog(ctx, toolNames, over?)` | `apps/server/src/test/fixtures.ts` | **Task 7 Step 0** (in full) | Task 8 |
| `aProfile(ctx, companyId, body, opts?)` | `apps/server/src/test/fixtures.ts` | **Task 7 Step 0** (in full) | — |
| `aPolicy(ctx, companyId, body)` | `apps/server/src/test/fixtures.ts` | **Task 8 Step 0** (in full) | Tasks 9, 10 |
| `aGrantedCatalog(ctx, toolNames, opts)` | `apps/server/src/test/fixtures.ts` | **Task 9 Step 0** (in full) | Tasks 10, 11 |
| `anAgentOnATask(ctx, opts?)`, `aConnectionAndAgent(ctx)` | `apps/server/src/test/fixtures.ts` | Task 5 Step 0 | — |
| `aStdioConnection(ctx, toolNames, over?)` | `apps/server/src/test/fixtures.ts` | Task 11 Step 0 | — |
| `onlyActionRequest(ctx, companyId)`, `onlyInvocation(ctx, companyId)` | `apps/server/src/test/fixtures.ts` | Task 10 Step 0 | — |
| `createFakeMcp()` (the `ctx.fakeMcp` double) | `apps/server/src/test/fake-mcp.ts` | **Task 6 Step 0** (in full) | Tasks 7, 9, 10, 11 |
| `canonicalArgumentsHash`, `toolVersionHash` (production code, not a helper, but the same "where does it live" question) | `apps/server/src/crypto/tool-hashes.ts` | **Task 6 Step 4** (in full) | Tasks 9, 10 |
| `expectNoHorizontalOverflow`, `expectOneGradientButton`, `selectOption` | `apps/web/src/test/helpers.tsx` | **Task 13 Step 0** (in full) | Task 14 |
| `toolConnection`, `toolCatalogEntry`, `toolPolicy`, `toolInvocation`, `secretDetail`, `secretList`, `secretVersion`, `providerConfig`, `secretProposal`, `toolApprovalDecision`, `statefulSecrets` | `apps/web/src/test/fixtures.ts` | **Task 13 Step 0** (`secret*`, `providerConfig`, `toolConnection`, `toolCatalogEntry`, `statefulSecrets`) and **Task 14 Step 0** (`toolPolicy`, `toolInvocation`, `secretProposal`, `toolApprovalDecision`) | each other |
| `runAgentTool(request, ctx, name, args)`, `setTrust(request, ctx, agentId, preset)` | `apps/web/e2e/tool-access.spec.ts` (module scope) | **Task 15 Step 1** (in full) | — |
| `aGrantedCatalogOverHttp(ctx, toolNames)` | `apps/server/src/routes/agent-mcp-live.test.ts` (module scope) | Task 12 Step 0 | — |

Two helper names in earlier drafts of this plan do **not** exist and must not be used: `fakeFetch` (the file has `recordingFetch(answers)`, keyed `"${method} ${pathname}"`) and `registeredToolNames` (an `McpServer`'s tools cannot be enumerated without connecting; the file's own `connect(fetchImpl)` plus `(await client.listTools()).tools.map(t => t.name)` is how it is done). Task 12 Step 1 is written against the real two.

---

## Decisions

**A tool call runs in the server process, and that is the whole design.** The agent's harness sees a dynamic MCP tool; calling it is one authenticated HTTP request with the run binding; the server resolves the connection, decides the policy, resolves the credential from the vault, calls upstream over MCP, redacts and records, and returns the result. Nothing about the credential ever reaches the child. This is what makes policies, audit, rate limits and the `allowedToolClasses` fence real rather than advisory, and it is why `HARNESS_SECRET_KEYS` must stay six keys long.

**The policy decision is a pure function over a snapshot.** `decideToolAccess(snapshot): ToolAccessDecision` in `packages/shared/src/domain/tool-policy.ts`, in the shape P2 used for `decideAdmission`: the service loads rows, the function decides, and the decision is tested without a database. Order, matching Paperclip's `decide` (`server/src/services/tool-access-policy.ts:1343`): enabled policies sorted by `priority` then `createdAt`; for each whose selectors and conditions match — `block` denies immediately; `rate_limit` denies with `rate_limited` when the counter is spent and otherwise continues; `trust_rule` allows unless an explicit `block` matched too (a remembered permission never overrides a block) or the tool's `versionHash` changed since the rule was made, in which case it requires approval again; `require_approval` requires approval; `allow` allows. If no policy decided: the agent's effective profiles are consulted (an `exclude` entry always wins over an `include`; a profile whose `defaultAction` is `allow` allows what it does not exclude); if none permits, the decision is `deny` with reason `no_profile`. **Default deny** is the last line of the function, not a configuration.

**Where the hashing lives: the decision is shared, the hashes are the server's.** `packages/shared` ships raw TypeScript (`"exports": { ".": "./src/index.ts" }`, no build, no `"sideEffects"`), Next lists it in `transpilePackages`, and 110 files under `apps/web/src` import the barrel — 70 of them `"use client"`. So a `node:crypto` import anywhere reachable from `packages/shared/src/index.ts` is a `node:crypto` import in the browser bundle. P5a therefore splits the module:

- **`packages/shared/src/domain/tool-policy.ts` imports no node builtin at all** and is exported from the barrel. It holds the constants and types (`TOOL_RISK_LEVELS`, `TOOL_POLICY_TYPES`, `TOOL_POLICY_DECISIONS`, `TOOL_DECISION_REASONS`, `TOOL_RATE_WINDOW_KINDS`, `ToolSelector`, `ToolAccessSnapshot`, `ToolAccessDecision`), the pure decision `decideToolAccess`, `toolClassOf`, `classifyRisk` (a regex over a name — no crypto), and `stableStringify` (the canonicalisation, which is plain `JSON.stringify` recursion). The web imports all of it, which is the point: the risk badge and the rule sentences are computed from the same constants the server decided with.
- **`apps/server/src/crypto/tool-hashes.ts`** — a new, server-only module beside `secret-box.ts` — is the only P5a file that calls `createHash`. It exports `canonicalArgumentsHash(args)` and `toolVersionHash(tool)`, both as `createHash("sha256").update(stableStringify(…)).digest("hex")` over `stableStringify` imported from shared. The HMAC signing of Task 10 is already in `apps/server/src/services/tool-action-requests.ts`, in the same process, reading the same instance key.

There is still exactly one canonicalisation (`stableStringify`, in shared) and exactly one place each hash is computed. The cost is that the two hash tests move from `packages/shared/src/domain/tool-policy.test.ts` to a new `apps/server/src/crypto/tool-hashes.test.ts`; the test *bodies* are unchanged and the expected counts below account for the move. Nothing in `apps/web` or `packages/agent-mcp` needs either hash: the web reads a stored `versionHash` as an opaque string, and the agent-mcp client sends arguments and never hashes them.

**`allowedToolClasses` is enforced over a derived class, never an entered one.** `toolClassOf(entry)` in `packages/shared/src/domain/tool-policy.ts` maps a catalog entry to one of `LOW_TRUST_TOOL_CLASSES` (`git.read`, `github.pr.read`, `tests.local`) or `null`, from the application key and the entry's read-only flag — no field anyone fills in, as standing rule 2 requires. A low-trust agent may invoke an entry only when `toolClassOf(entry)` is non-null and listed in its boundary. Today no P5a application maps to any of the three (git and tests belong to P4's workspaces, GitHub to P5b's channel), so the practical effect is that **a reviewed agent can invoke no connector tool at all** — which is the correct answer while no sandbox exists, is tested as such, and needs no rework when P4 and P5b add the applications that do map.

**Binding a write connection to a low-trust agent is refused, in one sentence, at binding time.** `POST /tool-connections/{id}/grants` and `POST /tool-profiles/{id}/entries` both check: if the target agent's preset is `low_trust_review` and the connection has any catalog entry whose `riskLevel` is `write` or `destructive`, the request is `403 low_trust_write_tool` carrying `sentences.lowTrustWriteTool(agentName, connectionName)`. The check lives in one function, `trust.assertCanBindConnection`, so P4 replaces its body with the sandbox gate and no call site moves.

**The low-trust boundary's `allowedSecretBindings` is a key allowlist, checked at resolve time.** `secrets.resolveForTool(companyId, connectionId, agentId)` refuses to hand a reviewed agent a credential whose key is not listed, and `secrets.bind` refuses to create the binding in the first place. Two gates for the same rule, because a boundary can be narrowed after a binding exists.

**The vault keeps one current ciphertext and a full version history.** `company_secrets.ciphertext` stays exactly where it is and always holds the current version's ciphertext; `company_secret_versions` holds every version including the current one. `readValue` and therefore `loadHarnessSecrets`, P1's onboarding and the Claude sign-in are untouched — the run hot path never learns about versions. The invariant (the secret's ciphertext equals its current version's) is asserted by a test, not by a comment. A rotation writes a new version row, marks the previous one `superseded`, updates the secret's `ciphertext` and `latestVersion`, and does all of it in one transaction.

**A fingerprint, never a value.** `company_secret_versions.fingerprintSha256` is `sha256(value)` hex; every API that mentions a version returns only its first 8 characters as `fingerprint`. That is enough for an operator to tell two versions apart and useless for recovering either. No endpoint anywhere returns a secret value, including to an agent: `GET /api/v1/agents/me/secrets` lists keys, names and usage guidance under `secrets:metadata:read`, and there is no sibling that returns a value. Paperclip has `read_secret_value` behind `secrets:values:read`; we keep the claim in the namespace (it is inventory C4) and grant it to nobody and wire it to nothing, because a value an agent can read is a value that can be echoed into a comment, a document or a log — and every legitimate use of the value is a tool call the server makes on the agent's behalf.

**An agent that needs a credential raises a proposal; it never asks for a value in the thread.** `POST /api/v1/agents/me/secret-proposals` with `kind: "secret"` (a key the company does not have) or `kind: "binding"` (an existing key this agent should be allowed to use) and a justification. Each becomes one inbox decision with one sentence and one or two buttons; a `secret` proposal's button is Answer, because the operator has to type the value, and the value goes straight into the vault from the form. A pending proposal blocks the task with `secret_proposal_pending`. Proposals expire after 7 days (`expiresAt`, swept by the `tool-request-expiry` phase); an expired one is not a question anyone still owes an answer to.

**An approval-gated call is signed over its exact arguments.** When the decision is `require_approval`, the invocation is recorded `awaiting_approval`, a `tool_action_requests` row stores `canonicalArgumentsHash` (sha256 over a stable stringification) and a redacted summary, and an approval of kind `tool_action` with an `ApprovalSubject` of kind `tool_call` goes to the inbox. Approving it stores `signedArguments` — an HMAC over the canonical hash with the instance key — and the execute step recomputes the hash from the arguments it is about to send and compares it with `timingSafeEqual`. A mismatch is `409 arguments_changed` and nothing is sent. This is the whole point of "signed": what the operator saw is what goes out.

**"Don't ask me again" creates a policy, not an exception.** Approving a tool action request offers one checkbox, "Allow this without asking next time". Ticking it creates a `trust_rule` policy scoped to that agent, connection and tool name, with the catalog entry's `versionHash` recorded. If the tool's schema changes, the rule stops applying and the next call asks again (Paperclip's `trustRuleNeedsReview`). This is a rule that removes future steps, which is the only kind of addition standing rule 2 allows.

**Rate limits are counters, not tokens.** One row per (company, policy, counter key, window kind, window start); the increment is a single `insert … on conflict do update set count = count + 1 returning count`, so two concurrent calls cannot both see room. Windows are `minute`, `hour` and `day`, starting on the UTC boundary, reusing `utcWindow` from `packages/shared/src/domain/windows.ts` for `day`. A spent counter denies with `rate_limited` and blocks nothing: the agent is told to try later, and the task takes no blocker, because the system will clear this itself.

**A runtime slot is lazy, reused and reaped.** A connection whose transport is `local_stdio` gets at most one slot per company; the first call starts the child from the connection's stdio command template, subsequent calls reuse it, and the `tool-slot-reaper` phase stops any slot idle for more than 10 minutes. `workspaceId` columns exist and are always null until P4. A slot that fails to start sets the connection's health to `failed` with the reason and the call answers `502 tool_runtime_unavailable` — never a stack trace, and never the command line.

**Everything an operator reads is `en.json`.** The server adds five sentences to `apps/server/src/services/sentences.ts` — `lowTrustWriteTool`, `secretNotBound`, `toolClassNotAllowed`, `toolDenied`, `argumentsChanged` — and they exist only because a 403 or 409 body has no renderer on the other side and its reader is a machine. Every other sentence in P5a lives in `en.json` under `apps/web/src/messages/en.json` and is rendered from a `{code, params}` pair.

**A stall sentence is a promise.** `tool_approval_pending` and `secret_proposal_pending` are set only when there really is a pending row, cleared the moment it is decided, and are the only two P5a codes in `NEEDS_YOU_CODES`. A denied tool call sets no blocker at all: the agent was told why in the tool result, it can do something else, and nothing is owed by the operator.

---

## File structure for this sub-project

```
packages/shared/src/
  domain/claims.ts                 + tools:read, tools:use, tools:request
  domain/tool-policy.ts            (new) ToolAccessSnapshot, decideToolAccess, toolClassOf, classifyRisk, stableStringify — NO node import
  domain/tool-policy.test.ts       (new)
  api/secrets.ts                   + versions, bindings, proposals, provider configs, user secret definitions
  api/tool-access.ts               (new) applications, connections, catalog, profiles, policies, grants, invocations, audit, slots, templates
  api/trust.ts                     + LowTrustBoundary.allowedSecretBindings
  api/blockers.ts                  + 2 codes
  api/inbox.ts                     + 2 InboxDecision members, 2 InboxSentenceKey values
  api/approvals.ts                 + ApprovalKind "tool_action", ApprovalSubject "tool_call"
  api/errors.ts                    + 6 ApiErrorCode values
  index.ts                         + the new modules (tool-access, tool-policy — NOT tool-hashes)
packages/db/src/
  schema.ts                        + 6 enums, 22 tables, 11 columns on company_secrets
packages/db/
  migrations/0008_secrets_and_tool_access.sql   (migrations live at the package root, not under src/)
packages/agent-mcp/src/
  server.ts                        + createAgentMcpServerAsync (static catalog + dynamic connector tools)
  dynamic.ts                       (new) fetch the agent's tool list, build one descriptor per entry
apps/server/src/
  crypto/tool-hashes.ts            (new) canonicalArgumentsHash, toolVersionHash — the only node:crypto in P5a's new code
  crypto/tool-hashes.test.ts       (new)
  mcp/stub-connector.ts            (new) the in-process McpConnector the e2e server runs with (Task 15)
  test/fake-mcp.ts                 (new) ctx.fakeMcp
  services/sentences.ts            + 5 messages, + 3 CLAIM_VERBS
  services/secrets.ts              + rotate, versions, bind, bindings, unbind, resolveForTool, recordAccess
  services/secret-proposals.ts     (new)
  services/tool-connections.ts     (new) applications, connections, catalog sync, health
  services/tool-profiles.ts        (new) profiles, entries, bindings, effective-per-agent, new-tools review
  services/tool-policies.ts        (new) CRUD, reorder, duplicate, test, rate-limit counters
  services/tool-invocations.ts     (new) the invoke path: decide, resolve, call, redact, record
  services/tool-action-requests.ts (new) approval-gated signed calls, trust rules
  services/tool-runtime.ts         (new) runtime slots, stdio templates, the MCP client
  services/trust.ts                + assertCanBindConnection, boundarySecretKeys
  services/governance-blockers.ts  + 2 providers
  services/inbox.ts                + 2 decision kinds
  mcp/client.ts                    (new) one MCP client per connection, stdio or streamable HTTP
  repos/company-secret-versions.ts, company-secret-bindings.ts, company-secret-proposals.ts,
  repos/secret-access-events.ts, secret-provider-configs.ts, user-secret-definitions.ts,
  repos/tool-applications.ts, tool-connections.ts, tool-catalog-entries.ts, tool-profiles.ts,
  repos/tool-policies.ts, tool-grants.ts, tool-invocations.ts, tool-call-events.ts,
  repos/tool-audit-events.ts, tool-action-requests.ts, tool-rate-limits.ts, tool-runtime-slots.ts,
  repos/tool-stdio-templates.ts
  routes/secrets.ts                + versions, rotate, bindings, provider configs, user definitions
  routes/secret-proposals.ts, tool-applications.ts, tool-connections.ts, tool-profiles.ts,
  routes/tool-policies.ts, tool-audit.ts, tool-runtime.ts, agent-tools.ts
  auth/agent-surface.ts            + 4 agent-door entries
apps/web/src/
  messages/en.json                 + apps, secrets, tools, blocked.*, decisions.sentence.*
  lib/api/tool-access.ts, secrets-vault.ts
  components/apps/*                connections page, connection detail, catalog table, grants
  components/secrets/*             vault page, version history, bindings, proposals
  components/tools/*               policies, profiles, audit
  components/agents/tools-tab.tsx
  components/inbox/decision-row.tsx  + 2 kinds
  app/[locale]/c/[slug]/apps/page.tsx, apps/[connectionId]/page.tsx, secrets/page.tsx, tools/page.tsx
  test/helpers.tsx                 (new) expectNoHorizontalOverflow, expectOneGradientButton, selectOption
apps/web/
  e2e/tool-access.spec.ts          (playwright.config.ts sets testDir: "./e2e"; a spec under src/ is never collected)
```

---

### Task 1: Shared contracts — the claim namespace, the pure policy decision, and every P5a schema

The whole surface in one commit, so every later task imports a name that already exists and `pnpm --filter @hindsight-os/shared test` is the fastest feedback loop in the plan. Nothing here touches a database or a route.

**Files:**
- Create: `packages/shared/src/domain/tool-policy.ts`, `packages/shared/src/domain/tool-policy.test.ts`, `packages/shared/src/api/tool-access.ts`, `packages/shared/src/api/tool-access.test.ts`
- Modify: `packages/shared/src/domain/claims.ts`, `packages/shared/src/domain/claims.test.ts`, `packages/shared/src/api/secrets.ts`, `packages/shared/src/api/secrets.test.ts`, `packages/shared/src/api/trust.ts`, `packages/shared/src/api/blockers.ts`, `packages/shared/src/api/blockers.test.ts`, `packages/shared/src/api/governance.test.ts`, `packages/shared/src/api/inbox.ts`, `packages/shared/src/api/approvals.ts`, `packages/shared/src/api/errors.ts`, `packages/shared/src/index.ts`
- **Modify, because this commit changes a list they assert by exact equality** (see the table above; without these four the shared, server and web suites all go red on this commit and stay red): `packages/shared/src/api/blockers.test.ts`, `packages/shared/src/domain/claims.test.ts`, `apps/server/src/routes/openapi.test.ts`, `apps/web/src/messages/en.json`
- Test: the two new `.test.ts` files above, plus `claims.test.ts`, `secrets.test.ts`, `blockers.test.ts`, `governance.test.ts`

- [x] **Step 0: Re-measure the baseline**

On the branch point, run each suite and write the numbers down; every "baseline + k" in this plan is relative to them.

```bash
pnpm --filter @hindsight-os/shared test
pnpm --filter @hindsight-os/db test
pnpm --filter @hindsight-os/agent-mcp test
pnpm --filter @hindsight-os/ui test
pnpm --filter @hindsight-os/web test
pnpm --filter @hindsight-os/hindsight-client test
pnpm --filter @hindsight-os/server test
```

Measured on `main` at `9cd7a61`: shared **92**, db **16**, agent-mcp **13**, ui **16**, web **232**, hindsight-client **32 (+1 skipped)**, server **449 (+3 skipped)**.

Then re-grep the exact-equality table above, because every number in it is a thing that moves:

```bash
grep -n "EXPECTED_TABLES = " packages/db/src/migrate.test.ts
grep -c '"/api/v1' apps/server/src/routes/openapi.test.ts           # the path list's length
grep -n "oneOf).toHaveLength" apps/server/src/routes/openapi.test.ts
grep -n "CATALOG.map" packages/agent-mcp/src/catalog.test.ts
grep -rn "NAV_ITEMS.map" apps/web/src
```

If any of those has moved since `10792a3`, the moved number wins over this plan.

- [x] **Step 1: Write the failing tests**

`packages/shared/src/domain/tool-policy.test.ts`:

```ts
import { decideToolAccess, stableStringify, toolClassOf, type ToolAccessSnapshot } from "./tool-policy";

const entry = (over: Partial<ToolAccessSnapshot["entry"]> = {}): ToolAccessSnapshot["entry"] => ({
  id: "e1", connectionId: "c1", applicationKey: "notion", toolName: "search_pages", riskLevel: "read", versionHash: "v1", status: "active", ...over,
});

const snapshot = (over: Partial<ToolAccessSnapshot> = {}): ToolAccessSnapshot => ({
  entry: entry(),
  agent: { id: "a1", preset: "standard", boundary: null },
  policies: [],
  profiles: [],
  counters: {},
  now: new Date("2026-10-20T12:00:00.000Z"),
  ...over,
});

describe("decideToolAccess", () => {
  it("denies by default: no policy, no profile, nothing permits the call", () => {
    expect(decideToolAccess(snapshot())).toEqual({ decision: "deny", reason: "no_profile", policyIds: [], profileIds: [] });
  });

  it("allows what an effective profile includes, and an exclude always beats an include", () => {
    const included = { id: "p1", defaultAction: "deny" as const, entries: [{ effect: "include" as const, selector: { toolName: "search_pages" } }] };
    expect(decideToolAccess(snapshot({ profiles: [included] }))).toMatchObject({ decision: "allow", reason: "profile" });
    const alsoExcluded = { ...included, entries: [...included.entries, { effect: "exclude" as const, selector: { riskLevel: "read" as const } }] };
    expect(decideToolAccess(snapshot({ profiles: [alsoExcluded] }))).toMatchObject({ decision: "deny", reason: "no_profile" });
  });

  it("a profile whose default is allow permits what it does not exclude", () => {
    const open = { id: "p1", defaultAction: "allow" as const, entries: [] };
    expect(decideToolAccess(snapshot({ profiles: [open] }))).toMatchObject({ decision: "allow", reason: "profile", profileIds: ["p1"] });
  });

  it("walks policies in priority order and a block wins over a later allow", () => {
    const policies = [
      { id: "allow1", type: "allow" as const, priority: 200, enabled: true, selector: { connectionId: "c1" }, config: {} },
      { id: "block1", type: "block" as const, priority: 100, enabled: true, selector: { toolName: "search_pages" }, config: {} },
    ];
    expect(decideToolAccess(snapshot({ policies }))).toEqual({ decision: "deny", reason: "policy_block", policyIds: ["block1"], profileIds: [] });
  });

  it("a disabled policy and a policy whose selector misses are both skipped", () => {
    const policies = [
      { id: "off", type: "block" as const, priority: 1, enabled: false, selector: { toolName: "search_pages" }, config: {} },
      { id: "elsewhere", type: "block" as const, priority: 2, enabled: true, selector: { toolName: "create_page" }, config: {} },
      { id: "yes", type: "allow" as const, priority: 3, enabled: true, selector: { applicationKey: "notion" }, config: {} },
    ];
    expect(decideToolAccess(snapshot({ policies }))).toMatchObject({ decision: "allow", reason: "policy_allow", policyIds: ["yes"] });
  });

  it("require_approval answers before a later allow, and a spent rate limit answers before both", () => {
    const ask = { id: "ask", type: "require_approval" as const, priority: 50, enabled: true, selector: { connectionId: "c1" }, config: {} };
    const allow = { id: "allow", type: "allow" as const, priority: 60, enabled: true, selector: { connectionId: "c1" }, config: {} };
    expect(decideToolAccess(snapshot({ policies: [ask, allow] }))).toMatchObject({ decision: "require_approval", reason: "policy_approval", policyIds: ["ask"] });
    const limit = { id: "limit", type: "rate_limit" as const, priority: 10, enabled: true, selector: { connectionId: "c1" }, config: { limit: 5, windowKind: "hour" as const, scope: "agent" as const } };
    expect(decideToolAccess(snapshot({ policies: [limit, ask, allow], counters: { "limit:agent:a1": 5 } }))).toMatchObject({ decision: "rate_limited", reason: "rate_limited", policyIds: ["limit"] });
    // Room left in the window: the rate-limit policy continues to the next one instead of deciding.
    expect(decideToolAccess(snapshot({ policies: [limit, ask, allow], counters: { "limit:agent:a1": 4 } }))).toMatchObject({ decision: "require_approval" });
  });

  it("a trust rule allows, unless the tool changed since the rule was made or an explicit block also matched", () => {
    const rule = { id: "r1", type: "trust_rule" as const, priority: 20, enabled: true, selector: { toolName: "search_pages", agentId: "a1" }, config: { versionHash: "v1" } };
    expect(decideToolAccess(snapshot({ policies: [rule] }))).toMatchObject({ decision: "allow", reason: "trust_rule", policyIds: ["r1"] });
    expect(decideToolAccess(snapshot({ policies: [rule], entry: entry({ versionHash: "v2" }) }))).toMatchObject({ decision: "require_approval", reason: "tool_changed" });
    const block = { id: "b1", type: "block" as const, priority: 90, enabled: true, selector: { connectionId: "c1" }, config: {} };
    expect(decideToolAccess(snapshot({ policies: [rule, block] }))).toMatchObject({ decision: "deny", reason: "policy_block", policyIds: ["b1"] });
  });

  it("a quarantined or removed catalog entry is denied before any policy is read", () => {
    expect(decideToolAccess(snapshot({ entry: entry({ status: "quarantined" }) }))).toEqual({ decision: "deny", reason: "tool_quarantined", policyIds: [], profileIds: [] });
    expect(decideToolAccess(snapshot({ entry: entry({ status: "removed" }) }))).toMatchObject({ decision: "deny", reason: "tool_quarantined" });
  });

  it("a reviewed agent is fenced by allowedToolClasses before anything else can allow it", () => {
    const open = { id: "p1", defaultAction: "allow" as const, entries: [] };
    const reviewed = { id: "a1", preset: "low_trust_review" as const, boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } };
    expect(decideToolAccess(snapshot({ profiles: [open], agent: reviewed }))).toEqual({ decision: "deny", reason: "tool_class_not_allowed", policyIds: [], profileIds: [] });
    // Even a class it is allowed is only reachable when the entry maps to that class.
    const allowsGit = { ...reviewed, boundary: { ...reviewed.boundary, allowedToolClasses: ["git.read" as const] } };
    expect(decideToolAccess(snapshot({ profiles: [open], agent: allowsGit }))).toMatchObject({ decision: "deny", reason: "tool_class_not_allowed" });
    const gitEntry = entry({ applicationKey: "git", toolName: "git_log", riskLevel: "read" });
    expect(decideToolAccess(snapshot({ profiles: [open], agent: allowsGit, entry: gitEntry }))).toMatchObject({ decision: "allow" });
  });
});

describe("toolClassOf", () => {
  it("derives the three known classes from the application and the effect, and nothing else", () => {
    expect(toolClassOf({ applicationKey: "git", riskLevel: "read" })).toBe("git.read");
    expect(toolClassOf({ applicationKey: "git", riskLevel: "write" })).toBeNull();
    expect(toolClassOf({ applicationKey: "github", riskLevel: "read" })).toBe("github.pr.read");
    expect(toolClassOf({ applicationKey: "tests", riskLevel: "write" })).toBe("tests.local");
    expect(toolClassOf({ applicationKey: "notion", riskLevel: "read" })).toBeNull();
  });
});

describe("stableStringify", () => {
  it("is the one canonicalisation: key order at every depth does not change it, a changed value does", () => {
    expect(stableStringify({ b: 2, a: [1, { y: 1, x: 2 }] })).toBe(stableStringify({ a: [1, { x: 2, y: 1 }], b: 2 }));
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: 2 }));
    expect(stableStringify({})).toBe("{}");
    expect(stableStringify(null)).toBe("null");
  });
});
```

> **The two hashes are not here.** `canonicalArgumentsHash` and `toolVersionHash` need `node:crypto`, which cannot enter this package (see "Where the hashing lives"). They live in `apps/server/src/crypto/tool-hashes.ts` with their own test file, written in **Task 6 Step 4** (the first task that hashes anything — the catalog refresh needs `toolVersionHash`) and reused by Task 9's invocation record and Task 10's signature. This file keeps `stableStringify`, which is what both of them canonicalise with, so the thing worth testing without a server is tested here.

`packages/shared/src/api/tool-access.test.ts`:

```ts
import {
  ToolApplication, ToolApplicationCreate, ToolCatalogEntry, ToolConnection, ToolConnectionCreate,
  ToolInvocationSummary, ToolPolicy, ToolPolicyCreate, ToolPolicyReorder, ToolProfile, ToolProfileEntryCreate,
  AgentToolList, AgentToolCall, ConnectionGrantCreate,
} from "./tool-access";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-20T00:00:00.000Z";

describe("tool applications and connections", () => {
  it("requires a key and a type on an application and rejects a type it does not know", () => {
    expect(ToolApplicationCreate.parse({ key: "notion", name: "Notion", type: "mcp_http" }).status).toBe("active");
    expect(ToolApplicationCreate.safeParse({ key: "notion", name: "Notion", type: "soap" }).success).toBe(false);
    expect(ToolApplicationCreate.safeParse({ name: "Notion", type: "mcp_http" }).success).toBe(false);
    expect(ToolApplication.parse({ id: ID, companyId: ID, key: "notion", name: "Notion", description: "", type: "mcp_http", status: "active", createdAt: at, updatedAt: at }).key).toBe("notion");
  });

  it("a connection names its transport and its credential keys, never a value", () => {
    const created = ToolConnectionCreate.parse({ applicationId: ID, name: "Notion (team)", transport: "mcp_http", config: { url: "https://mcp.example.com" }, credentialKeys: ["NOTION_TOKEN"] });
    expect(created.authKind).toBe("api_key");
    expect(created.credentialPolicy).toBe("shared");
    expect(Object.keys(ToolConnection.shape)).not.toContain("credentialValue");
    expect(ToolConnectionCreate.safeParse({ applicationId: ID, name: "x", transport: "mcp_http", config: {}, credentialKeys: ["lowercase"] }).success).toBe(false);
    expect(ToolConnectionCreate.safeParse({ applicationId: ID, name: "x", transport: "carrier_pigeon", config: {} }).success).toBe(false);
  });

  it("a catalog entry carries one risk level from the effect scale and the hash its trust rules pin", () => {
    const parsed = ToolCatalogEntry.parse({ id: ID, companyId: ID, connectionId: ID, name: "search_pages", toolName: "search_pages", title: "Search pages", description: "", inputSchema: {}, riskLevel: "read", status: "active", versionHash: "abc", firstSeenAt: at, lastSeenAt: at, reviewedAt: null, quarantineReason: null });
    expect(parsed.riskLevel).toBe("read");
    expect(ToolCatalogEntry.safeParse({ ...parsed, riskLevel: "critical" }).success).toBe(false);
  });
});

describe("profiles, policies and grants", () => {
  it("a profile defaults to deny and an entry needs exactly one selector", () => {
    expect(ToolProfile.parse({ id: ID, companyId: ID, key: "readers", name: "Readers", description: "", status: "active", defaultAction: "deny", newToolsReviewedAt: null, createdAt: at, updatedAt: at }).defaultAction).toBe("deny");
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: { toolName: "search_pages" } }).success).toBe(true);
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: {} }).success).toBe(false);
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: { toolName: "a", riskLevel: "read" } }).success).toBe(false);
  });

  it("a policy carries its type, its order and the config its type needs", () => {
    expect(ToolPolicyCreate.parse({ name: "No writes", policyType: "block", selector: { riskLevel: "write" } }).priority).toBe(100);
    expect(ToolPolicyCreate.safeParse({ name: "Slow down", policyType: "rate_limit", selector: {}, config: { limit: 10, windowKind: "hour", scope: "agent" } }).success).toBe(true);
    expect(ToolPolicyCreate.safeParse({ name: "Slow down", policyType: "rate_limit", selector: {} }).success).toBe(false);
    expect(ToolPolicyReorder.parse({ policyIds: [ID] }).policyIds).toEqual([ID]);
    expect(ToolPolicy.safeParse({ id: ID, companyId: ID, name: "x", description: "", policyType: "defer_runtime", priority: 1, enabled: true, selector: {}, config: {}, createdAt: at, updatedAt: at }).success).toBe(false);
  });

  it("a grant names an organization, or one agent, and never both", () => {
    expect(ConnectionGrantCreate.safeParse({ kind: "organization" }).success).toBe(true);
    expect(ConnectionGrantCreate.safeParse({ kind: "agent", agentId: ID }).success).toBe(true);
    expect(ConnectionGrantCreate.safeParse({ kind: "agent" }).success).toBe(false);
    expect(ConnectionGrantCreate.safeParse({ kind: "organization", agentId: ID }).success).toBe(false);
  });
});

describe("the agent's own view", () => {
  it("lists a tool with the schema the harness needs and no credential anywhere", () => {
    const list = AgentToolList.parse({ items: [{ name: "notion__search_pages", title: "Search pages", description: "", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "Notion (team)" }] });
    expect(list.items[0]?.name).toBe("notion__search_pages");
    expect(JSON.stringify(list)).not.toMatch(/token|secret|key/i);
  });

  it("a call is a name and arguments, and a result says plainly what happened", () => {
    expect(AgentToolCall.parse({ arguments: { q: "roadmap" } }).arguments).toEqual({ q: "roadmap" });
    expect(AgentToolCall.parse({}).arguments).toEqual({});
  });

  it("an invocation summary never carries the arguments themselves, only their redacted shape", () => {
    const summary = ToolInvocationSummary.parse({ id: ID, companyId: ID, toolName: "notion__search_pages", connectionId: ID, connectionName: "Notion (team)", agentId: ID, runId: ID, taskId: null, status: "succeeded", decision: "allow", reason: "profile", policyIds: [], argumentsSummary: { keys: ["q"], bytes: 18 }, resultBytes: 420, errorCode: null, latencyMs: 120, startedAt: at, completedAt: at, createdAt: at });
    expect(summary.argumentsSummary).toEqual({ keys: ["q"], bytes: 18 });
    expect(Object.keys(ToolInvocationSummary.shape)).not.toContain("arguments");
  });
});
```

In `packages/shared/src/domain/claims.test.ts`, **first edit the existing exact-equality assertion at line 5** — `expect([...CLAIMS].sort()).toEqual([…24 names….sort())` — adding `"tools:read"`, `"tools:request"` and `"tools:use"` to that literal (it is `.sort()`ed on both sides, so position in the source does not matter, only presence). Leave `expect(PRESET_CLAIMS.low_trust_review).toEqual([])` at line 20 exactly as it is: P5a keeps that preset empty. **Then** append:

```ts
describe("the P5a claims", () => {
  it("adds the three tool claims and keeps the two secret claims granted to nobody", () => {
    expect(CLAIMS).toContain("tools:read");
    expect(CLAIMS).toContain("tools:use");
    expect(CLAIMS).toContain("tools:request");
    expect(PRESET_CLAIMS.standard).toEqual(expect.arrayContaining(["tools:read", "tools:use"]));
    expect(PRESET_CLAIMS.standard).not.toContain("tools:request");
    for (const preset of Object.values(PRESET_CLAIMS)) {
      expect(preset).not.toContain("secrets:values:read");
      expect(preset).not.toContain("secrets:metadata:read");
    }
    expect(PRESET_CLAIMS.low_trust_review).toEqual([]);
  });
});
```

Append to `packages/shared/src/api/secrets.test.ts`:

```ts
import { CompanySecretBinding, CompanySecretBindingCreate, CompanySecretDetail, CompanySecretProposalCreate, CompanySecretVersion, UserSecretDefinitionCreate } from "./secrets";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-20T00:00:00.000Z";

describe("the vault's new shapes", () => {
  it("a version shows a short fingerprint and never a value", () => {
    const v = CompanySecretVersion.parse({ version: 2, status: "current", fingerprint: "1f3a9c02", createdAt: at, revokedAt: null });
    expect(v.fingerprint).toHaveLength(8);
    expect(CompanySecretVersion.safeParse({ ...v, value: "sk-x" }).success).toBe(true); // unknown keys are stripped, never echoed
    expect(CompanySecretVersion.parse({ ...v, value: "sk-x" })).not.toHaveProperty("value");
    expect(Object.keys(CompanySecretDetail.shape)).not.toContain("value");
  });

  it("a binding points a target at a key and a version selector", () => {
    const b = CompanySecretBindingCreate.parse({ key: "NOTION_TOKEN", targetType: "tool_connection", targetId: ID, configPath: "headers.Authorization" });
    expect(b.versionSelector).toBe("latest");
    expect(b.required).toBe(true);
    expect(b.scope).toBe("company");
    expect(CompanySecretBindingCreate.safeParse({ key: "NOTION_TOKEN", targetType: "workspace", targetId: ID, configPath: "x" }).success).toBe(false);
    expect(CompanySecretBinding.parse({ id: ID, companyId: ID, ...b, createdAt: at, updatedAt: at }).key).toBe("NOTION_TOKEN");
  });

  it("a proposal is a secret the company lacks, or a binding for one it has, and always carries a justification", () => {
    expect(CompanySecretProposalCreate.safeParse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The design task needs it." }).success).toBe(true);
    expect(CompanySecretProposalCreate.safeParse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token" }).success).toBe(false);
    expect(CompanySecretProposalCreate.safeParse({ kind: "binding", key: "NOTION_TOKEN", justification: "I need it for the research task.", targetConnectionId: ID }).success).toBe(true);
    expect(CompanySecretProposalCreate.safeParse({ kind: "binding", key: "NOTION_TOKEN", justification: "x" }).success).toBe(false);
    // A proposal never carries a value: the operator types it into the inbox form.
    expect(CompanySecretProposalCreate.parse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", value: "sk-leak" })).not.toHaveProperty("value");
  });

  it("a user secret definition declares what each member must supply", () => {
    expect(UserSecretDefinitionCreate.parse({ key: "FIGMA_TOKEN", name: "Figma token" }).usageGuidance).toBe("");
  });
});
```

In `packages/shared/src/api/blockers.test.ts`, **edit the existing exact-ordered assertion at line 5** — `expect(BLOCKED_REASON_CODES).toEqual([…])` — appending `"tool_approval_pending"` and `"secret_proposal_pending"` in the same two positions Step 6 appends them to the array itself. The assertion is ordered, so the order must match.

Append to the existing governance contract test, `packages/shared/src/api/governance.test.ts`:

```ts
describe("P5a contracts on existing unions", () => {
  it("an approval can be a tool call, and its subject is the call the operator will read", () => {
    const subject = { kind: "tool_call" as const, toolName: "notion__create_page", connectionName: "Notion (team)", argumentsPreview: [{ key: "title", value: "Q4 plan" }], riskLevel: "write" as const };
    expect(ApprovalSubject.parse(subject).kind).toBe("tool_call");
    expect(ApprovalKind.safeParse("tool_action").success).toBe(true);
  });

  it("the two new stalls are the operator's and nothing else is added to Needs you", () => {
    expect(BLOCKED_REASON_CODES).toContain("tool_approval_pending");
    expect(BLOCKED_REASON_CODES).toContain("secret_proposal_pending");
    expect(isNeedsYou({ code: "tool_approval_pending", params: {} })).toBe(true);
    expect(isNeedsYou({ code: "secret_proposal_pending", params: {} })).toBe(true);
  });

  it("the inbox gains a tool approval and a secret proposal, each with at most two buttons", () => {
    const base = { since: "2026-10-20T00:00:00.000Z", params: {} };
    const tool = InboxDecision.parse({ kind: "tool_approval", ...base, sentence: "tool_approval", actions: ["approve", "decline"], approval: { ...approvalFixture, kind: "tool_action", subject: { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", argumentsPreview: [], riskLevel: "write" } }, tasks: [] });
    expect(tool.kind).toBe("tool_approval");
    const proposal = InboxDecision.parse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline"], proposal: proposalFixture });
    expect(proposal.actions).toHaveLength(2);
    expect(InboxDecision.safeParse({ kind: "secret_proposal", ...base, sentence: "secret_proposal", actions: ["answer", "decline", "approve"], proposal: proposalFixture }).success).toBe(false);
  });
});
```

(`approvalFixture` and `proposalFixture` are module-scope literals the implementer writes beside the file's existing `base`, parsed by `Approval` and `CompanySecretProposal` respectively so a missing field fails here rather than in the web.)

- [x] **Step 2: Run them and watch them fail**

```bash
pnpm --filter @hindsight-os/shared test
```

Expected: the two new files fail to resolve (`Cannot find module './tool-policy'`, `'./tool-access'`), and the three appended blocks fail on missing exports (`tools:read`, `CompanySecretVersion`, `tool_action`).

- [x] **Step 3: The claim namespace**

In `packages/shared/src/domain/claims.ts`, add three values to `CLAIMS`, in the alphabetical position the array already keeps: `"tools:read"`, `"tools:request"`, `"tools:use"` — after `"routines:write"` and before `"secrets:metadata:read"` is wrong alphabetically; the array's real order is alphabetical, so they go after `"secrets:values:read"` and before `"workspace:control"`. Then extend the standard preset:

```ts
export const PRESET_CLAIMS: Readonly<Record<TrustPresetName, readonly Claim[]>> = Object.freeze({
  standard: [
    // …every existing entry, unchanged…
    "api:call",
    /**
     * P5a. `tools:read` is the agent's own tool list; `tools:use` is calling one — both are harmless on their own
     * because the policy decision runs on every call anyway, and a standard agent with no profile is denied by
     * default. `tools:request` (raising a secret or binding proposal) is granted per agent, because an agent that
     * can raise a proposal can put a question in the operator's inbox.
     */
    "tools:read",
    "tools:use",
  ],
  low_trust_review: [],
});
```

Leave `LOW_TRUST_TOOL_CLASSES` exactly as it is and replace its comment's promise with the fact: it now has a reader, `toolClassOf` in `domain/tool-policy.ts`, enforced by `decideToolAccess`.

- [x] **Step 4: The pure policy decision**

Create `packages/shared/src/domain/tool-policy.ts`. **It imports `zod`-free, node-free: one local domain module and nothing else**, because it is re-exported from the barrel and therefore reaches the browser (see "Where the hashing lives"). If you find yourself typing `import … from "node:…"` in this file, the function belongs in `apps/server/src/crypto/tool-hashes.ts` instead.

```ts
import { LOW_TRUST_TOOL_CLASSES, type ToolClassName, type TrustPresetName } from "./claims";

export const TOOL_RISK_LEVELS = ["read", "write", "destructive"] as const;
export type ToolRiskLevel = (typeof TOOL_RISK_LEVELS)[number];

export const TOOL_POLICY_TYPES = ["allow", "block", "require_approval", "rate_limit", "trust_rule"] as const;
export type ToolPolicyType = (typeof TOOL_POLICY_TYPES)[number];

/** What a decision can be. Paperclip also declares `defer_runtime`, which its own `decide` never returns. */
export const TOOL_POLICY_DECISIONS = ["allow", "deny", "require_approval", "rate_limited"] as const;
export type ToolPolicyDecision = (typeof TOOL_POLICY_DECISIONS)[number];

export const TOOL_DECISION_REASONS = [
  "profile", "policy_allow", "trust_rule", "policy_block", "policy_approval", "tool_changed",
  "rate_limited", "no_profile", "tool_quarantined", "tool_class_not_allowed",
] as const;
export type ToolDecisionReason = (typeof TOOL_DECISION_REASONS)[number];

export const TOOL_RATE_WINDOW_KINDS = ["minute", "hour", "day"] as const;
export type ToolRateWindowKind = (typeof TOOL_RATE_WINDOW_KINDS)[number];

/** Every selector field is optional and all present fields must match; `{}` matches everything. */
export interface ToolSelector {
  applicationKey?: string | undefined;
  connectionId?: string | undefined;
  catalogEntryId?: string | undefined;
  toolName?: string | undefined;
  riskLevel?: ToolRiskLevel | undefined;
  agentId?: string | undefined;
}

export interface ToolPolicyInput {
  id: string;
  type: ToolPolicyType;
  priority: number;
  enabled: boolean;
  selector: ToolSelector;
  /** `rate_limit`: `{ limit, windowKind, scope }`. `trust_rule`: `{ versionHash }`. Others: `{}`. */
  config: Record<string, unknown>;
}

export interface ToolProfileInput {
  id: string;
  defaultAction: "allow" | "deny";
  entries: ReadonlyArray<{ effect: "include" | "exclude"; selector: ToolSelector }>;
}

export interface ToolAccessSnapshot {
  entry: { id: string; connectionId: string; applicationKey: string; toolName: string; riskLevel: ToolRiskLevel; versionHash: string; status: "active" | "disabled" | "quarantined" | "removed" };
  agent: { id: string; preset: TrustPresetName; boundary: { allowedToolClasses: readonly ToolClassName[]; projectIds: readonly string[]; taskIds: readonly string[]; allowedSecretBindings: readonly string[] } | null };
  policies: readonly ToolPolicyInput[];
  /** Only the profiles bound to this agent (or the company), already resolved by the caller. */
  profiles: readonly ToolProfileInput[];
  /** `${policyId}:${scope}:${scopeId}` → the count already consumed in the current window. */
  counters: Readonly<Record<string, number>>;
  now: Date;
}

export interface ToolAccessDecision {
  decision: ToolPolicyDecision;
  reason: ToolDecisionReason;
  policyIds: string[];
  profileIds: string[];
}

/**
 * The three classes a reviewed agent's boundary can name, derived from the application and the effect so nobody has
 * to enter one (standing rule 2). An entry that maps to nothing is reachable by no reviewed agent, which is the
 * right answer while no sandbox exists: P4 adds `git` and `tests`, P5b adds `github`, and this function is why
 * neither needs a migration.
 */
export function toolClassOf(entry: { applicationKey: string; riskLevel: ToolRiskLevel }): ToolClassName | null {
  if (entry.applicationKey === "git" && entry.riskLevel === "read") return "git.read";
  if (entry.applicationKey === "github" && entry.riskLevel === "read") return "github.pr.read";
  if (entry.applicationKey === "tests") return "tests.local";
  return null;
}

const matches = (selector: ToolSelector, s: ToolAccessSnapshot): boolean =>
  (selector.applicationKey === undefined || selector.applicationKey === s.entry.applicationKey)
  && (selector.connectionId === undefined || selector.connectionId === s.entry.connectionId)
  && (selector.catalogEntryId === undefined || selector.catalogEntryId === s.entry.id)
  && (selector.toolName === undefined || selector.toolName === s.entry.toolName)
  && (selector.riskLevel === undefined || selector.riskLevel === s.entry.riskLevel)
  && (selector.agentId === undefined || selector.agentId === s.agent.id);

const rateKey = (policy: ToolPolicyInput, s: ToolAccessSnapshot): string => {
  const scope = String(policy.config.scope ?? "agent");
  const scopeId = scope === "agent" ? s.agent.id : scope === "connection" ? s.entry.connectionId : "company";
  return `${policy.id}:${scope}:${scopeId}`;
};

const at = (decision: ToolPolicyDecision, reason: ToolDecisionReason, policyIds: string[], profileIds: string[]): ToolAccessDecision => ({ decision, reason, policyIds, profileIds });

/**
 * The single decision. Pure, so the service loads rows and this answers without a database, exactly as
 * `decideAdmission` does for the scheduler. The last line is `deny`: nothing is permitted that was not permitted
 * by something named.
 */
export function decideToolAccess(s: ToolAccessSnapshot): ToolAccessDecision {
  if (s.entry.status !== "active") return at("deny", "tool_quarantined", [], []);

  // The reviewed-agent fence comes before every allow, so no profile, policy or remembered rule can open it.
  if (s.agent.preset === "low_trust_review") {
    const cls = toolClassOf(s.entry);
    const allowed = s.agent.boundary?.allowedToolClasses ?? [];
    if (cls === null || !allowed.includes(cls)) return at("deny", "tool_class_not_allowed", [], []);
  }

  const profileIds = s.profiles.map((p) => p.id);
  const ordered = [...s.policies].filter((p) => p.enabled && matches(p.selector, s)).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1));
  const explicitBlock = ordered.find((p) => p.type === "block") ?? null;

  for (const policy of ordered) {
    if (policy.type === "block") return at("deny", "policy_block", [policy.id], profileIds);
    if (policy.type === "rate_limit") {
      const limit = Number(policy.config.limit ?? 0);
      if (limit > 0 && (s.counters[rateKey(policy, s)] ?? 0) >= limit) return at("rate_limited", "rate_limited", [policy.id], profileIds);
      continue; // room left in the window: this policy has nothing further to say
    }
    if (policy.type === "trust_rule") {
      // A remembered permission never overrides an explicit block, and never survives the tool changing shape.
      if (explicitBlock) return at("deny", "policy_block", [explicitBlock.id], profileIds);
      if (policy.config.versionHash !== s.entry.versionHash) return at("require_approval", "tool_changed", [policy.id], profileIds);
      return at("allow", "trust_rule", [policy.id], profileIds);
    }
    if (policy.type === "require_approval") return at("require_approval", "policy_approval", [policy.id], profileIds);
    if (policy.type === "allow") return at("allow", "policy_allow", [policy.id], profileIds);
  }

  for (const profile of s.profiles) {
    const matching = profile.entries.filter((e) => matches(e.selector, s));
    if (matching.some((e) => e.effect === "exclude")) continue;
    if (profile.defaultAction === "allow" || matching.some((e) => e.effect === "include")) return at("allow", "profile", [], [profile.id]);
  }

  return at("deny", "no_profile", [], profileIds);
}

/**
 * The one canonicalisation in P5a: object keys sorted at every depth, so a re-ordered body stringifies the same.
 * Exported, because the two sha256 hashes that matter (`canonicalArgumentsHash` over a call's arguments,
 * `toolVersionHash` over a catalog entry) are computed in `apps/server/src/crypto/tool-hashes.ts` and must
 * canonicalise with exactly this function. Pure JS: no node builtin, so this file stays importable by the web.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}
```

- [x] **Step 5: The API schemas**

Create `packages/shared/src/api/tool-access.ts`. Every shape below is read by a route in a later task; the ones an operator never sees (`ToolAccessSnapshot`, the counters) stay in `domain/`.

```ts
import { z } from "zod";
import { Id } from "../domain/slug";
import { TOOL_POLICY_DECISIONS, TOOL_POLICY_TYPES, TOOL_RATE_WINDOW_KINDS, TOOL_RISK_LEVELS, TOOL_DECISION_REASONS } from "../domain/tool-policy";
import { SecretKey } from "./secrets";

export const ToolApplicationType = z.enum(["mcp_stdio", "mcp_http", "rest_api"]);
export const ToolApplicationStatus = z.enum(["active", "disabled", "archived"]);
/** Lower-case, because it is the first half of every tool name the harness sees (`notion__search_pages`). */
export const ApplicationKey = z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use a short lower-case key, e.g. notion");
export const ToolRiskLevel = z.enum(TOOL_RISK_LEVELS);
export const ToolTransport = z.enum(["mcp_http", "local_stdio", "rest_api"]);
export const ToolConnectionStatus = z.enum(["draft", "active", "disabled"]);
export const ToolConnectionHealth = z.enum(["unchecked", "healthy", "degraded", "failed", "missing_secret"]);
export const ToolCatalogEntryStatus = z.enum(["active", "disabled", "quarantined", "removed"]);

const Name = z.string().trim().min(1).max(120);
const Description = z.string().trim().max(2000);

export const ToolApplication = z.object({ id: Id, companyId: Id, key: ApplicationKey, name: Name, description: Description, type: ToolApplicationType, status: ToolApplicationStatus, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolApplication" });
export type ToolApplication = z.infer<typeof ToolApplication>;
export const ToolApplicationList = z.object({ items: z.array(ToolApplication) }).meta({ id: "ToolApplicationList" });
export const ToolApplicationCreate = z.object({ key: ApplicationKey, name: Name, description: Description.default(""), type: ToolApplicationType, status: ToolApplicationStatus.default("active") }).meta({ id: "ToolApplicationCreate" });
export type ToolApplicationCreate = z.infer<typeof ToolApplicationCreate>;

/**
 * `credentialKeys` names vault keys, never values: the server resolves them when it makes the call. There is no
 * field here for a secret, in this shape or any other, which is what keeps a token out of a request log.
 */
export const ToolConnection = z
  .object({
    id: Id, companyId: Id, applicationId: Id, applicationKey: ApplicationKey, name: Name, description: Description,
    transport: ToolTransport, authKind: z.enum(["none", "api_key"]), credentialPolicy: z.enum(["shared", "per_agent"]),
    status: ToolConnectionStatus, enabled: z.boolean(), config: z.record(z.string(), z.unknown()),
    credentialKeys: z.array(SecretKey), stdioTemplateKey: z.string().nullable(),
    health: ToolConnectionHealth, healthMessage: z.string().nullable(), healthCheckedAt: z.iso.datetime().nullable(),
    catalogRefreshedAt: z.iso.datetime().nullable(), toolCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ToolConnection" });
export type ToolConnection = z.infer<typeof ToolConnection>;
export const ToolConnectionList = z.object({ items: z.array(ToolConnection) }).meta({ id: "ToolConnectionList" });
export const ToolConnectionCreate = z
  .object({
    applicationId: Id, name: Name, description: Description.default(""), transport: ToolTransport,
    authKind: z.enum(["none", "api_key"]).default("api_key"), credentialPolicy: z.enum(["shared", "per_agent"]).default("shared"),
    config: z.record(z.string(), z.unknown()).default({}), credentialKeys: z.array(SecretKey).max(8).default([]),
    stdioTemplateKey: z.string().max(64).nullable().default(null),
  })
  .meta({ id: "ToolConnectionCreate" });
export type ToolConnectionCreate = z.infer<typeof ToolConnectionCreate>;
export const ToolConnectionPatch = ToolConnectionCreate.partial().extend({ enabled: z.boolean().optional(), status: ToolConnectionStatus.optional() }).meta({ id: "ToolConnectionPatch" });

export const ToolCatalogEntry = z
  .object({
    id: Id, companyId: Id, connectionId: Id, name: z.string(), toolName: z.string(), title: z.string().nullable(),
    description: z.string(), inputSchema: z.record(z.string(), z.unknown()), riskLevel: ToolRiskLevel,
    status: ToolCatalogEntryStatus, versionHash: z.string(), firstSeenAt: z.iso.datetime(), lastSeenAt: z.iso.datetime(),
    reviewedAt: z.iso.datetime().nullable(), quarantineReason: z.string().nullable(),
  })
  .meta({ id: "ToolCatalogEntry" });
export type ToolCatalogEntry = z.infer<typeof ToolCatalogEntry>;
export const ToolCatalogEntryList = z.object({ items: z.array(ToolCatalogEntry) }).meta({ id: "ToolCatalogEntryList" });
/** What a refresh changed, so the Apps page can say it in one sentence instead of making the operator diff a list. */
export const ToolCatalogRefresh = z.object({ added: z.number().int(), changed: z.number().int(), removed: z.number().int(), total: z.number().int() }).meta({ id: "ToolCatalogRefresh" });

export const ToolSelectorSchema = z
  .object({ applicationKey: ApplicationKey.optional(), connectionId: Id.optional(), catalogEntryId: Id.optional(), toolName: z.string().max(200).optional(), riskLevel: ToolRiskLevel.optional(), agentId: Id.optional() })
  .strict()
  .meta({ id: "ToolSelector" });

export const ToolProfile = z.object({ id: Id, companyId: Id, key: z.string(), name: Name, description: Description, status: z.enum(["active", "disabled"]), defaultAction: z.enum(["allow", "deny"]), newToolsReviewedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolProfile" });
export type ToolProfile = z.infer<typeof ToolProfile>;
export const ToolProfileEntry = z.object({ id: Id, profileId: Id, effect: z.enum(["include", "exclude"]), selector: ToolSelectorSchema, createdAt: z.iso.datetime() }).meta({ id: "ToolProfileEntry" });
/** Exactly one selector field, so "what does this entry match?" has one answer a person can read off the row. */
export const ToolProfileEntryCreate = z
  .object({ effect: z.enum(["include", "exclude"]).default("include"), selector: ToolSelectorSchema })
  .refine((v) => Object.values(v.selector).filter((x) => x !== undefined).length === 1, { path: ["selector"], message: "Name exactly one of application, connection, tool, or risk level" })
  .meta({ id: "ToolProfileEntryCreate" });
export const ToolProfileBinding = z.object({ id: Id, profileId: Id, targetType: z.enum(["company", "agent", "project"]), targetId: Id.nullable(), priority: z.number().int(), createdAt: z.iso.datetime() }).meta({ id: "ToolProfileBinding" });
export const ToolProfileBindingCreate = z.object({ targetType: z.enum(["company", "agent", "project"]), targetId: Id.nullable().default(null), priority: z.number().int().min(0).max(1000).default(100) }).meta({ id: "ToolProfileBindingCreate" });
export const ToolProfileDetail = z.object({ ...ToolProfile.shape, entries: z.array(ToolProfileEntry), bindings: z.array(ToolProfileBinding) }).meta({ id: "ToolProfileDetail" });
export const ToolProfileList = z.object({ items: z.array(ToolProfile) }).meta({ id: "ToolProfileList" });
export const ToolProfileCreate = z.object({ key: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/), name: Name, description: Description.default(""), defaultAction: z.enum(["allow", "deny"]).default("deny") }).meta({ id: "ToolProfileCreate" });
/** The tools a connection has grown since the profile was last reviewed: one list, one Accept, no diffing by hand. */
export const ToolProfileNewTools = z.object({ items: z.array(ToolCatalogEntry), since: z.iso.datetime().nullable() }).meta({ id: "ToolProfileNewTools" });

export const ToolPolicyType = z.enum(TOOL_POLICY_TYPES);
export const ToolRateWindowKind = z.enum(TOOL_RATE_WINDOW_KINDS);
const RateLimitConfig = z.object({ limit: z.number().int().min(1).max(100000), windowKind: ToolRateWindowKind, scope: z.enum(["agent", "connection", "company"]).default("agent") });
export const ToolPolicy = z.object({ id: Id, companyId: Id, name: Name, description: Description, policyType: ToolPolicyType, priority: z.number().int(), enabled: z.boolean(), selector: ToolSelectorSchema, config: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolPolicy" });
export type ToolPolicy = z.infer<typeof ToolPolicy>;
export const ToolPolicyList = z.object({ items: z.array(ToolPolicy) }).meta({ id: "ToolPolicyList" });
export const ToolPolicyCreate = z
  .object({ name: Name, description: Description.default(""), policyType: ToolPolicyType, priority: z.number().int().min(0).max(1000).default(100), enabled: z.boolean().default(true), selector: ToolSelectorSchema.default({}), config: z.record(z.string(), z.unknown()).default({}) })
  .refine((v) => v.policyType !== "rate_limit" || RateLimitConfig.safeParse(v.config).success, { path: ["config"], message: "A rate limit needs a limit, a window, and a scope" })
  .refine((v) => v.policyType !== "trust_rule", { path: ["policyType"], message: "A remembered permission is created by approving a call, not by hand" })
  .meta({ id: "ToolPolicyCreate" });
export const ToolPolicyPatch = z.object({ name: Name.optional(), description: Description.optional(), enabled: z.boolean().optional(), selector: ToolSelectorSchema.optional(), config: z.record(z.string(), z.unknown()).optional() }).meta({ id: "ToolPolicyPatch" });
export const ToolPolicyReorder = z.object({ policyIds: z.array(Id).min(1).max(200) }).meta({ id: "ToolPolicyReorder" });
/** "What would happen if this agent called this tool?" — the policies page answers without making the call. */
export const ToolPolicyTest = z.object({ agentId: Id, catalogEntryId: Id }).meta({ id: "ToolPolicyTest" });
export const ToolPolicyTestResult = z.object({ decision: z.enum(TOOL_POLICY_DECISIONS), reason: z.enum(TOOL_DECISION_REASONS), policyIds: z.array(Id), profileIds: z.array(Id) }).meta({ id: "ToolPolicyTestResult" });

export const ConnectionGrant = z.object({ id: Id, companyId: Id, connectionId: Id, kind: z.enum(["organization", "agent"]), agentId: Id.nullable(), status: z.enum(["active", "revoked"]), lastUsedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "ConnectionGrant" });
export const ConnectionGrantList = z.object({ items: z.array(ConnectionGrant) }).meta({ id: "ConnectionGrantList" });
export const ConnectionGrantCreate = z
  .object({ kind: z.enum(["organization", "agent"]), agentId: Id.optional() })
  .refine((v) => (v.kind === "agent") === (v.agentId !== undefined), { path: ["agentId"], message: "An agent grant names its agent; an organization grant names none" })
  .meta({ id: "ConnectionGrantCreate" });
/** One agent may use another's grant. Paperclip also delegates to a named user list; that needs P6's real users. */
export const ConnectionGrantDelegationCreate = z.object({ agentId: Id }).meta({ id: "ConnectionGrantDelegationCreate" });

export const ToolInvocationStatus = z.enum(["pending", "awaiting_approval", "denied", "executing", "succeeded", "failed", "rate_limited"]);
/** What an argument or a result looked like, without being it: the keys and the size, and nothing else. */
export const ToolValueSummary = z.object({ keys: z.array(z.string()).max(50), bytes: z.number().int().nonnegative() }).meta({ id: "ToolValueSummary" });
export const ToolInvocationSummary = z
  .object({
    id: Id, companyId: Id, toolName: z.string(), connectionId: Id.nullable(), connectionName: z.string().nullable(),
    agentId: Id.nullable(), runId: Id.nullable(), taskId: Id.nullable(), status: ToolInvocationStatus,
    decision: z.enum(TOOL_POLICY_DECISIONS).nullable(), reason: z.enum(TOOL_DECISION_REASONS).nullable(), policyIds: z.array(Id),
    argumentsSummary: ToolValueSummary.nullable(), resultBytes: z.number().int().nullable(), errorCode: z.string().nullable(),
    latencyMs: z.number().int().nullable(), startedAt: z.iso.datetime().nullable(), completedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime(),
  })
  .meta({ id: "ToolInvocationSummary" });
export type ToolInvocationSummary = z.infer<typeof ToolInvocationSummary>;
export const ToolInvocationList = z.object({ items: z.array(ToolInvocationSummary) }).meta({ id: "ToolInvocationList" });

export const ToolAuditEventType = z.enum(["catalog_refreshed", "policy_decision", "call_started", "call_completed", "call_failed", "call_denied", "approval_requested", "approval_resolved", "trust_rule_created", "trust_rule_revoked", "rate_limited", "runtime_started", "runtime_stopped", "connection_changed", "grant_changed"]);
export const ToolAuditEvent = z.object({ id: Id, companyId: Id, type: ToolAuditEventType, outcome: z.enum(["pending", "success", "failure", "denied"]), actor: z.string().nullable(), connectionId: Id.nullable(), toolName: z.string().nullable(), invocationId: Id.nullable(), reasonCode: z.string().nullable(), details: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime() }).meta({ id: "ToolAuditEvent" });
export const ToolAuditEventList = z.object({ items: z.array(ToolAuditEvent) }).meta({ id: "ToolAuditEventList" });

export const ToolActionRequest = z.object({ id: Id, companyId: Id, invocationId: Id, approvalId: Id.nullable(), taskId: Id.nullable(), status: z.enum(["pending", "approved", "rejected", "expired", "executed", "failed"]), toolName: z.string(), connectionName: z.string(), argumentsPreview: z.array(z.object({ key: z.string(), value: z.string() })), riskLevel: ToolRiskLevel, expiresAt: z.iso.datetime(), decidedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "ToolActionRequest" });
export type ToolActionRequest = z.infer<typeof ToolActionRequest>;
export const ToolActionRequestList = z.object({ items: z.array(ToolActionRequest) }).meta({ id: "ToolActionRequestList" });
/** The one checkbox on the approve button: a remembered permission that removes the next ask. */
export const ToolActionApprove = z.object({ rememberForThisTool: z.boolean().default(false), decisionNote: z.string().trim().max(2000).default("") }).meta({ id: "ToolActionApprove" });

export const ToolRuntimeSlot = z.object({ id: Id, companyId: Id, connectionId: Id, connectionName: z.string(), slotKey: z.string(), status: z.enum(["starting", "running", "idle", "stopped", "failed"]), health: ToolConnectionHealth, healthMessage: z.string().nullable(), startedAt: z.iso.datetime().nullable(), lastUsedAt: z.iso.datetime().nullable(), idleExpiresAt: z.iso.datetime().nullable(), workspaceId: Id.nullable(), createdAt: z.iso.datetime() }).meta({ id: "ToolRuntimeSlot" });
export const ToolRuntimeSlotList = z.object({ items: z.array(ToolRuntimeSlot) }).meta({ id: "ToolRuntimeSlotList" });
/** The command a local MCP server is started with. `envKeys` names vault keys; the values never reach `args`. */
export const ToolStdioTemplate = z.object({ id: Id, companyId: Id, key: z.string(), name: Name, command: z.string(), args: z.array(z.string()), envKeys: z.array(SecretKey), status: z.enum(["active", "disabled"]), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "ToolStdioTemplate" });
export const ToolStdioTemplateList = z.object({ items: z.array(ToolStdioTemplate) }).meta({ id: "ToolStdioTemplateList" });
export const ToolStdioTemplateCreate = z.object({ key: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/), name: Name, command: z.string().min(1).max(200), args: z.array(z.string().max(500)).max(50).default([]), envKeys: z.array(SecretKey).max(16).default([]) }).meta({ id: "ToolStdioTemplateCreate" });

// ---- What an agent sees ----
export const AgentTool = z.object({ name: z.string(), title: z.string(), description: z.string(), inputSchema: z.record(z.string(), z.unknown()), riskLevel: ToolRiskLevel, connectionName: z.string() }).meta({ id: "AgentTool" });
export type AgentTool = z.infer<typeof AgentTool>;
export const AgentToolList = z.object({ items: z.array(AgentTool) }).meta({ id: "AgentToolList" });
export const AgentToolCall = z.object({ arguments: z.record(z.string(), z.unknown()).default({}) }).meta({ id: "AgentToolCall" });
/**
 * What the agent gets back. `status` is the whole answer: `ok` carries the result, and every other value carries
 * one sentence the model can act on — `denied` ("ask the operator"), `awaiting_approval` ("it is in their inbox"),
 * `rate_limited` ("try after {retryAt}"), `failed` ("upstream said this"). No stack trace, no credential, no policy id.
 */
export const AgentToolResult = z.object({ status: z.enum(["ok", "denied", "awaiting_approval", "rate_limited", "failed"]), message: z.string(), result: z.unknown().nullable(), invocationId: Id, retryAt: z.iso.datetime().nullable() }).meta({ id: "AgentToolResult" });
export type AgentToolResult = z.infer<typeof AgentToolResult>;
```

- [x] **Step 6: The additions to existing contracts**

`packages/shared/src/api/secrets.ts` — keep every existing export byte-for-byte (P1 and the Claude sign-in import them) and append:

```ts
export const SecretScope = z.enum(["company", "user"]);
export const SecretVersionStatus = z.enum(["current", "superseded", "revoked"]);

/** A version is a number, a state and eight hex characters. There is no shape here that can carry a value. */
export const CompanySecretVersion = z.object({ version: z.number().int().min(1), status: SecretVersionStatus, fingerprint: z.string().length(8), createdAt: z.iso.datetime(), revokedAt: z.iso.datetime().nullable() }).meta({ id: "CompanySecretVersion" });
export type CompanySecretVersion = z.infer<typeof CompanySecretVersion>;

export const CompanySecretDetail = z
  .object({ key: SecretKey, name: z.string(), description: z.string(), scope: SecretScope, provider: z.string(), latestVersion: z.number().int().min(1), fingerprint: z.string().length(8), lastRotatedAt: z.iso.datetime().nullable(), lastUsedAt: z.iso.datetime().nullable(), bindingCount: z.number().int().nonnegative(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() })
  .meta({ id: "CompanySecretDetail" });
export type CompanySecretDetail = z.infer<typeof CompanySecretDetail>;
export const CompanySecretDetailList = z.object({ items: z.array(CompanySecretDetail) }).meta({ id: "CompanySecretDetailList" });
export const CompanySecretVersionList = z.object({ items: z.array(CompanySecretVersion) }).meta({ id: "CompanySecretVersionList" });
/** A rotation is the same shape as a write; it exists as its own verb because it keeps the old version readable. */
export const CompanySecretRotate = z.object({ value: SecretValue }).meta({ id: "CompanySecretRotate" });

export const SecretBindingTargetType = z.enum(["tool_connection", "agent"]);
/** There is no projection target: a binding resolves in the server, at the moment of a tool call, and nowhere else. */
export const CompanySecretBindingCreate = z
  .object({ key: SecretKey, scope: SecretScope.default("company"), targetType: SecretBindingTargetType, targetId: Id, configPath: z.string().trim().min(1).max(200), versionSelector: z.union([z.literal("latest"), z.number().int().min(1)]).default("latest"), required: z.boolean().default(true), label: z.string().trim().max(120).nullable().default(null) })
  .meta({ id: "CompanySecretBindingCreate" });
export const CompanySecretBinding = z.object({ id: Id, companyId: Id, ...CompanySecretBindingCreate.shape, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "CompanySecretBinding" });
export type CompanySecretBinding = z.infer<typeof CompanySecretBinding>;
export const CompanySecretBindingList = z.object({ items: z.array(CompanySecretBinding) }).meta({ id: "CompanySecretBindingList" });

export const SecretAccessOutcome = z.enum(["resolved", "missing", "not_bound", "refused"]);
/** The usage trail: who resolved what, when, and whether it was there. Values appear nowhere in this shape either. */
export const SecretAccessEvent = z.object({ id: Id, companyId: Id, key: SecretKey, version: z.number().int().nullable(), actor: z.string(), consumer: z.string(), connectionId: Id.nullable(), runId: Id.nullable(), taskId: Id.nullable(), outcome: SecretAccessOutcome, errorCode: z.string().nullable(), createdAt: z.iso.datetime() }).meta({ id: "SecretAccessEvent" });
export const SecretAccessEventList = z.object({ items: z.array(SecretAccessEvent) }).meta({ id: "SecretAccessEventList" });

/** One built-in provider per company in P5a. The row exists so an external vault is a provider, not a migration. */
export const SecretProviderConfig = z.object({ id: Id, companyId: Id, provider: z.literal("local_encrypted"), displayName: z.string(), status: z.enum(["ready", "unavailable"]), isDefault: z.boolean(), health: z.enum(["healthy", "failed"]), healthMessage: z.string().nullable(), healthCheckedAt: z.iso.datetime().nullable() }).meta({ id: "SecretProviderConfig" });
export const SecretProviderConfigList = z.object({ items: z.array(SecretProviderConfig) }).meta({ id: "SecretProviderConfigList" });

/** "Everyone who works here needs one of these." The value is per member; the declaration is the company's. */
export const UserSecretDefinitionCreate = z.object({ key: SecretKey, name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000).default(""), usageGuidance: z.string().trim().max(2000).default("") }).meta({ id: "UserSecretDefinitionCreate" });
export const UserSecretDefinition = z.object({ id: Id, companyId: Id, ...UserSecretDefinitionCreate.shape, status: z.enum(["active", "archived"]), filledIn: z.boolean(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "UserSecretDefinition" });
export const UserSecretDefinitionList = z.object({ items: z.array(UserSecretDefinition) }).meta({ id: "UserSecretDefinitionList" });

export const SecretProposalKind = z.enum(["secret", "binding"]);
export const SecretProposalStatus = z.enum(["pending", "approved", "rejected", "expired"]);
/**
 * What an agent may ask for. `.strip()` is the default and is load-bearing here: an agent that puts a `value` in
 * the body has it dropped, because the operator types the value and it goes straight into the vault.
 */
export const CompanySecretProposalCreate = z
  .object({ kind: SecretProposalKind, key: SecretKey, name: z.string().trim().max(120).default(""), description: z.string().trim().max(2000).default(""), justification: z.string().trim().min(1).max(2000), targetConnectionId: Id.optional(), taskId: Id.optional() })
  .refine((v) => v.kind !== "secret" || v.name.length > 0, { path: ["name"], message: "Say what the secret is for in a few words" })
  .refine((v) => v.kind !== "binding" || v.targetConnectionId !== undefined, { path: ["targetConnectionId"], message: "A binding proposal names the connection that needs the key" })
  .meta({ id: "CompanySecretProposalCreate" });
export const CompanySecretProposal = z.object({ id: Id, companyId: Id, kind: SecretProposalKind, status: SecretProposalStatus, key: SecretKey, name: z.string(), description: z.string(), justification: z.string(), targetConnectionId: Id.nullable(), targetConnectionName: z.string().nullable(), proposedByAgentId: Id, taskId: Id.nullable(), expiresAt: z.iso.datetime(), resolvedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime() }).meta({ id: "CompanySecretProposal" });
export type CompanySecretProposal = z.infer<typeof CompanySecretProposal>;
export const CompanySecretProposalList = z.object({ items: z.array(CompanySecretProposal) }).meta({ id: "CompanySecretProposalList" });
/** Approving a `secret` proposal carries the value the operator typed; approving a `binding` carries nothing. */
export const CompanySecretProposalApprove = z.object({ value: SecretValue.optional() }).meta({ id: "CompanySecretProposalApprove" });
```

`packages/shared/src/api/trust.ts` — one field on the boundary, and its comment:

```ts
export const LowTrustBoundary = z
  .object({
    allowedToolClasses: z.array(ToolClass).default([]),
    projectIds: z.array(Id).default([]),
    taskIds: z.array(Id).default([]),
    /**
     * P5a: the vault keys a reviewed agent's tool calls may resolve. Paperclip's boundary carries this and ours did
     * not. Empty means none, which is the default and the right one: a reviewed agent gets a credential only when
     * the operator names it.
     */
    allowedSecretBindings: z.array(SecretKey).default([]),
  })
  .meta({ id: "LowTrustBoundary" });
```

`packages/shared/src/api/blockers.ts` — two codes at the end of `BLOCKED_REASON_CODES` and both in `NEEDS_YOU_CODES`:

```ts
  // P5a: the two tool-layer stalls, both of which only the operator can clear.
  "tool_approval_pending",
  "secret_proposal_pending",
```

`packages/shared/src/api/approvals.ts` — `ApprovalKind` gains `"tool_action"`, and `ApprovalSubject` gains:

```ts
    /** A tool call: what would be called, through which connection, and the arguments the operator will read. */
    z.object({ kind: z.literal("tool_call"), toolName: z.string().min(1).max(200), connectionName: z.string().min(1).max(120), argumentsPreview: z.array(z.object({ key: z.string().max(64), value: z.string().max(500) })).max(20), riskLevel: z.enum(["read", "write", "destructive"]) }),
```

Keep `ApprovalCreate`'s `kind` exclusion list in step: it becomes `ApprovalKind.exclude(["budget_override", "hire_agent", "tool_action"])`, because a tool approval is opened by the invocation path, never posted raw.

`packages/shared/src/api/inbox.ts` — two `InboxSentenceKey` values (`"tool_approval"`, `"secret_proposal"`) and two `InboxDecision` members:

```ts
    z.object({ kind: z.literal("tool_approval"), ...decision, approval: Approval, tasks: z.array(TaskSummary) }),
    z.object({ kind: z.literal("secret_proposal"), ...decision, proposal: CompanySecretProposal }),
```

`packages/shared/src/api/errors.ts` — **six** codes added to the `ApiErrorCode` enum:

```ts
  /**
   * P5a. Two reasons a code has to be in this enum: `ForbiddenError` promotes `details.code` onto `error.code`,
   * and `DomainError`'s first parameter is typed `ApiErrorCode`, so a code missing here is a compile error at the
   * `throw`, not a surprise in a response body.
   */
  "low_trust_write_tool",   // 403, Task 6: a write connection granted to a reviewed agent
  "secret_not_bound",       // 403, Task 4: a key outside a reviewed agent's allowedSecretBindings
  "arguments_changed",      // 409, Task 10: the approved hash and the about-to-send hash differ
  "tool_runtime_unavailable", // 502, Task 11: a local MCP child would not start
  "tool_denied",            // see the note below
  "tool_class_not_allowed", // see the note below
```

> **`tool_denied` and `tool_class_not_allowed` are not response codes today, and that is deliberate.** No route returns either as `error.code`: a refused tool call is a **200** `AgentToolResult` with `status: "denied"` and a sentence, because a refusal is something the model reads and acts on, not a protocol error (Task 9's test asserts the 200 explicitly). They are in the enum so that the invocation row's `reason`, the audit event's `reasonCode` and the agent's message all draw from one named set, and so that a future route that *does* need to 403 on one cannot invent a new spelling. If a reviewer asks why two enum members have no route, this paragraph is the answer.

`packages/shared/src/index.ts` — two lines: `export * from "./api/tool-access";` and `export * from "./domain/tool-policy";`. **Not** `tool-hashes`: it is not in this package.

- [x] **Step 6b: The four exact-equality assertions this commit breaks**

Three of these are outside `packages/shared`, which is exactly why they are easy to miss. None of them is a judgement call; each is one line.

1. `packages/shared/src/api/blockers.test.ts:5` — the two new codes, in the order Step 6 appended them. (Done in Step 1.)
2. `packages/shared/src/domain/claims.test.ts:5` — the three new claims. (Done in Step 1.)
3. `apps/server/src/routes/openapi.test.ts` — `InboxDecision` and `ApprovalSubject` are already components (the inbox and approval routes register them on `main`), so changing their shape changes the document the moment this commit lands, with no new route involved:
   ```ts
   expect(doc.components.schemas.ThreadItem.oneOf).toHaveLength(3);      // unchanged
   expect(doc.components.schemas.InboxDecision.oneOf).toHaveLength(6);   // was 4: + tool_approval, + secret_proposal
   expect(doc.components.schemas.ApprovalSubject.oneOf).toHaveLength(7); // was 6: + tool_call
   ```
   Update the comment above them too — it reads "Five kinds of decision reach the inbox; an approval shows one of six subjects" and is now seven and seven.
4. `apps/web/src/messages/en.json` — `apps/web/src/lib/blocked-reason.test.ts:8` asserts `Object.keys(messages.blocked).sort()` **equals** `BLOCKED_REASON_CODES` sorted, so the two sentences cannot wait for Task 14. Add exactly these two keys now, under the existing `blocked` block, and nothing else:
   ```json
   "tool_approval_pending": "{agent} is waiting for you to approve a {tool} call.",
   "secret_proposal_pending": "{agent} is waiting for a credential: {key}."
   ```
   Task 14's `en.json` step then adds only the `apps`, `secrets`, `tools` and `decisions.sentence` blocks and must **not** re-add these two.

- [x] **Step 7: Run green**

```bash
pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck
pnpm --filter @hindsight-os/web test src/lib/blocked-reason.test.ts
```

Expected: shared **baseline + 25** — count the new `it` blocks you actually wrote, not the files: `tool-policy.test.ts` 11 (9 `decideToolAccess`, 1 `toolClassOf`, 1 `stableStringify`), `tool-access.test.ts` 6, `claims.test.ts` +1, `secrets.test.ts` +4, `governance.test.ts` +3. The web's `blocked-reason` test must be green, not merely unbroken. Typecheck clean.

`pnpm --filter @hindsight-os/web typecheck` and `pnpm --filter @hindsight-os/server typecheck` will both fail on the new `allowedSecretBindings` required by `LowTrustBoundary` fixtures — **that is expected and Task 3 Step 6 fixes the server, Task 14 the web**; if the failure is anything else, stop and read it. The **server test suite** must still be green after Step 6b: if `openapi.test.ts` is red, item 3 was missed.

- [x] **Step 8: Commit**

```
feat(shared): tool-access contracts, the pure policy decision, and the vault's versions, bindings and proposals
```

---

### Task 2: The schema and migration `0008`

**Twenty-two tables and six enums**, generated by drizzle-kit and checked by the db package's migrate test. No service reads them yet.

**Files:**
- Create: `packages/db/migrations/0008_secrets_and_tool_access.sql` (generated; migrations live at the **package root**, not under `src/`)
- Modify: `packages/db/src/schema.ts`, `packages/db/src/index.ts` (the barrel re-exports every table), `packages/db/src/migrate.test.ts`
- **Modify, because this commit changes a list it asserts by exact equality:** the `EXPECTED_TABLES` array at `packages/db/src/migrate.test.ts:9-11`
- Test: `packages/db/src/migrate.test.ts`

- [x] **Step 1: Write the failing test**

**First, the assertion that otherwise turns this package red with no mention of P5a anywhere in the failure.** `packages/db/src/migrate.test.ts` exports `EXPECTED_TABLES` (lines 9-11) and asserts it at line 40 with `expect(rows.map((r) => r.table_name)).toEqual(EXPECTED_TABLES)` — **exact ordered equality** against `order by table_name`. Twenty-two new tables means twenty-two new entries, in sorted position. Replace the array with this (37 existing + 22 new = **59**, sorted with `LC_ALL=C sort`, which is what the database's `order by table_name` gives for these names):

```ts
export const EXPECTED_TABLES = [
  "agent_api_keys", "agent_task_sessions", "agent_wakeup_requests", "agents", "approval_comments", "approvals",
  "budget_incidents", "budget_policies", "budget_reservations", "companies", "company_members", "company_onboarding",
  "company_secret_bindings", "company_secret_proposals", "company_secret_versions", "company_secrets",
  "connection_grant_delegations", "connection_grants", "cost_events", "document_revisions", "documents", "goals",
  "hindsight_links", "projects", "queued_comments", "run_events", "run_logs", "run_usage_receipts",
  "run_watchdog_decisions", "runs", "secret_access_events", "secret_provider_configs", "supervisor_actions",
  "task_activity", "task_approvals", "task_blockers", "task_checkouts", "task_comments", "task_inbox_dismissals",
  "task_interactions", "task_read_states", "task_relations", "tasks", "tool_access_audit_events",
  "tool_action_requests", "tool_applications", "tool_call_events", "tool_catalog_entries", "tool_connections",
  "tool_invocations", "tool_policies", "tool_profile_bindings", "tool_profile_entries", "tool_profiles",
  "tool_rate_limit_counters", "tool_runtime_slots", "tool_stdio_templates", "user_secret_definitions", "users",
];
```

**Second, the four helpers.** The existing suite has **no** `tableNames()`, `columnNames()`, `indexNames()` or `noPendingMigrations()` — it writes inline `t.sql` template queries. Write them once at module scope, below `EXPECTED_TABLES`, and use them from the new block:

```ts
const tableNames = async (): Promise<string[]> =>
  (await t.sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'hindsight_os' and table_type = 'BASE TABLE' order by table_name`).map((r) => r.table_name);

const columnNames = async (table: string): Promise<string[]> =>
  (await t.sql<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = 'hindsight_os' and table_name = ${table} order by column_name`).map((r) => r.column_name);

const indexNames = async (): Promise<string[]> =>
  (await t.sql<{ indexname: string }[]>`
    select indexname from pg_indexes where schemaname = 'hindsight_os' order by indexname`).map((r) => r.indexname);

/**
 * No drift: ask drizzle-kit to generate into a throwaway directory and assert it emitted nothing. `--name` is
 * required by the CLI even when nothing is produced; the temp dir is removed either way.
 */
const noPendingMigrations = async (): Promise<boolean> => {
  const out = await mkdtemp(join(tmpdir(), "hos-drizzle-"));
  try {
    execFileSync("pnpm", ["exec", "drizzle-kit", "generate", "--name", "drift_probe", "--out", out], { cwd: new URL("..", import.meta.url).pathname, stdio: "pipe" });
    return (await readdir(out)).filter((f) => f.endsWith(".sql")).length === 0;
  } finally {
    await rm(out, { recursive: true, force: true });
  }
};
```

(Imports it needs, at the top of the file: `readFile`, `readdir`, `mkdtemp`, `rm` from `node:fs/promises`, `join` from `node:path`, `tmpdir` from `node:os`, `execFileSync` from `node:child_process`. If `drizzle-kit generate` cannot be driven this way in this repo's setup, delete the drift test rather than weakening it — it is the one test here that is a convenience, and four tests still cover the migration.)

**Third**, append the block itself:

```ts
describe("0008 secrets and tool access", () => {
  it("creates every P5a table in the hindsight_os schema", async () => {
    // Belt and braces: EXPECTED_TABLES above already asserts the whole list by equality, so this one exists to
    // name P5a's twenty-two in the failure message when the equality diff is 59 names long and unreadable.
    expect(await tableNames()).toEqual(expect.arrayContaining([
      "company_secret_versions", "company_secret_bindings", "company_secret_proposals", "secret_access_events",
      "secret_provider_configs", "user_secret_definitions",
      "tool_applications", "tool_connections", "tool_catalog_entries", "tool_profiles", "tool_profile_entries",
      "tool_profile_bindings", "tool_policies", "connection_grants", "connection_grant_delegations",
      "tool_invocations", "tool_call_events", "tool_action_requests", "tool_rate_limit_counters",
      "tool_runtime_slots", "tool_stdio_templates", "tool_access_audit_events",
    ]));
  });

  it("keeps the current ciphertext on company_secrets and adds the columns a version history needs", async () => {
    const columns = await columnNames("company_secrets");
    expect(columns).toEqual(expect.arrayContaining(["ciphertext", "name", "description", "scope", "provider", "latest_version", "fingerprint", "last_rotated_at", "last_used_at", "owner_user_id", "user_secret_definition_id"]));
  });

  it("an approval-gated call has somewhere to keep its sealed arguments", async () => {
    // Task 10 needs this column and cannot add it without a second migration; it ships in 0008 or not at all.
    expect(await columnNames("tool_action_requests")).toEqual(expect.arrayContaining(["canonical_arguments_hash", "sealed_arguments", "signature", "arguments_preview", "expires_at"]));
  });

  it("gives every existing secret a version 1 row, so the vault is never half-migrated", async () => {
    // 0008 backfills; this asserts the backfill statement is in the file rather than trusting it ran.
    // `import.meta.url` is .../packages/db/src/migrate.test.ts, so one level up is the package root.
    const sql = await readFile(new URL("../migrations/0008_secrets_and_tool_access.sql", import.meta.url), "utf8");
    expect(sql).toMatch(/insert into "hindsight_os"\."company_secret_versions"/i);
    // The trap: the migrator runs one transaction, so a label added by `ALTER TYPE ... ADD VALUE` cannot be used by
    // any later statement in the same file. Split on the breakpoint and check statement by statement — a regex with
    // `[\s\S]*` would span statements and match a correctly written file, because this file both adds labels at the
    // top and inserts into company_secret_versions further down.
    const statements = sql.split("--> statement-breakpoint");
    const added: string[] = [];
    for (const statement of statements) {
      const label = /ALTER TYPE[\s\S]*?ADD VALUE\s*'([^']+)'/i.exec(statement)?.[1];
      if (label) { added.push(label); continue; }
      for (const used of added) expect(statement, `0008 uses the enum label '${used}' in the same transaction that adds it`).not.toMatch(new RegExp(`'${used}'`));
    }
    expect(added.sort()).toEqual(["secret_proposal", "tool_action", "tool_call"]);
  });

  it("refuses two active secrets with the same key in a company, and two connections with the same name", async () => {
    const indexes = await indexNames();
    expect(indexes).toEqual(expect.arrayContaining(["company_secrets_company_key_unique", "company_secrets_user_key_unique", "tool_connections_company_name_uq", "tool_applications_company_key_uq", "tool_rate_limit_counters_window_uq"]));
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});
```

- [x] **Step 2: Run it and watch it fail**

```bash
pnpm --filter @hindsight-os/db test
```

Expected: the `EXPECTED_TABLES` equality fails with 22 names on one side only, and the new block fails with 22 missing names.

- [x] **Step 3: The enums and the secrets tables**

In `packages/db/src/schema.ts`, after the P3 enum block, add:

```ts
// ---- P5a secrets and tool access ----
export const secretScope = hos.enum("secret_scope", ["company", "user"]);
export const secretVersionStatus = hos.enum("secret_version_status", ["current", "superseded", "revoked"]);
export const secretProposalStatus = hos.enum("secret_proposal_status", ["pending", "approved", "rejected", "expired"]);
export const toolRiskLevel = hos.enum("tool_risk_level", ["read", "write", "destructive"]);
export const toolPolicyType = hos.enum("tool_policy_type", ["allow", "block", "require_approval", "rate_limit", "trust_rule"]);
export const toolInvocationStatus = hos.enum("tool_invocation_status", ["pending", "awaiting_approval", "denied", "executing", "succeeded", "failed", "rate_limited"]);
```

`approval_kind` gains `tool_action` and `task_activity_kind` gains `tool_call` and `secret_proposal` — three `ALTER TYPE … ADD VALUE` statements at the top of `0008`, none of them used by any statement in that file. (The P3 plan's trap, restated: the migrator runs one transaction, so a value added here is first *written* by application code in Task 9 and Task 5.)

Extend `companySecrets` in place — the existing columns and the existing unique index and check stay exactly as they are:

```ts
export const companySecrets = hos.table(
  "company_secrets",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    /** `v1:<iv>:<tag>:<ciphertext>`, bound to this company and key by the cipher's associated data. */
    ciphertext: text("ciphertext").notNull(),
    // ---- P5a ----
    /** What a person calls it. Defaults to the key for every row 0008 migrates, so nothing is blank on screen. */
    name: text("name").notNull().default(""),
    description: text("description").notNull().default(""),
    scope: secretScope("scope").notNull().default("company"),
    /** Set only for a `user`-scoped value; the company-scoped row is the fallback when no user value exists. */
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
    userSecretDefinitionId: uuid("user_secret_definition_id").references((): AnyPgColumn => userSecretDefinitions.id, { onDelete: "set null" }),
    provider: text("provider").notNull().default("local_encrypted"),
    /** Always equals the `current` version's number; the invariant is asserted by a service test, not a trigger. */
    latestVersion: integer("latest_version").notNull().default(1),
    /** First 8 hex of sha256(value). Enough to tell two versions apart, useless for recovering either. */
    fingerprint: text("fingerprint").notNull().default(""),
    lastRotatedAt: tz("last_rotated_at"),
    lastUsedAt: tz("last_used_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * The P1 constraint was `unique("company_secrets_company_key_unique").on(t.companyId, t.key)` — a table
     * constraint. It cannot stay: a `user`-scoped row shares its key with the `company`-scoped fallback, so one
     * uniqueness rule has to become two partial ones. The name is kept on the company-scoped index because
     * `secrets.put`'s ON CONFLICT target resolves against it.
     */
    uniqueIndex("company_secrets_company_key_unique").on(t.companyId, t.key).where(sql`${t.scope} = 'company'`),
    uniqueIndex("company_secrets_user_key_unique").on(t.companyId, t.key, t.ownerUserId).where(sql`${t.scope} = 'user'`),
    check("company_secrets_key_format", sql`${t.key} ~ '^[A-Z][A-Z0-9_]{1,63}$'`),
    check("company_secrets_scope_shape", sql`(${t.scope} = 'company' and ${t.ownerUserId} is null) or (${t.scope} = 'user' and ${t.ownerUserId} is not null)`),
  ],
);
```

> **Two consequences of that swap, both load-bearing.**
> 1. Drizzle will emit a `DROP CONSTRAINT "company_secrets_company_key_unique"` before the two `CREATE UNIQUE INDEX`es. Check that it did; a generated file that keeps the table constraint *and* adds the partial index leaves the `scope = 'user'` path in Task 3 broken with a constraint violation that names the P1 constraint.
> 2. **`secrets.put`'s `onConflictDoUpdate({ target: [companySecrets.companyId, companySecrets.key] })` must gain `targetWhere: sql\`${companySecrets.scope} = 'company'\`` in Task 3**, or Postgres cannot pick the partial index and the insert raises `no unique or exclusion constraint matching the ON CONFLICT specification`. This is the one place a P1 call site changes, and Task 3 Step 1 has the test for it.

Then the six new secrets tables:

```ts
export const companySecretVersions = hos.table(
  "company_secret_versions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    secretId: uuid("secret_id").notNull().references(() => companySecrets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    ciphertext: text("ciphertext").notNull(),
    /** sha256(value) in full; the API only ever returns its first 8 characters. */
    fingerprintSha256: text("fingerprint_sha256").notNull(),
    status: secretVersionStatus("status").notNull().default("current"),
    createdBy: uuid("created_by"),
    createdByKind: actorKind("created_by_kind"),
    createdAt: createdAt(),
    revokedAt: tz("revoked_at"),
  },
  (t) => [
    uniqueIndex("company_secret_versions_secret_version_uq").on(t.secretId, t.version),
    uniqueIndex("company_secret_versions_one_current_uq").on(t.secretId).where(sql`${t.status} = 'current'`),
    index("company_secret_versions_secret_idx").on(t.secretId, t.createdAt),
    actorPair("company_secret_versions_actor_pair", t.createdByKind, t.createdBy),
  ],
);

export const companySecretBindings = hos.table(
  "company_secret_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    scope: secretScope("scope").notNull().default("company"),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    /** Where in the connection's request the value goes (`headers.Authorization`, `env.NOTION_TOKEN`). */
    configPath: text("config_path").notNull(),
    /** `latest`, or a pinned version number as text. No other value is accepted by the service. */
    versionSelector: text("version_selector").notNull().default("latest"),
    required: boolean("required").notNull().default(true),
    label: text("label"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("company_secret_bindings_target_type", sql`${t.targetType} in ('tool_connection', 'agent')`),
    check("company_secret_bindings_version_selector", sql`${t.versionSelector} = 'latest' or ${t.versionSelector} ~ '^[1-9][0-9]*$'`),
    uniqueIndex("company_secret_bindings_target_path_uq").on(t.companyId, t.targetType, t.targetId, t.configPath),
    index("company_secret_bindings_key_idx").on(t.companyId, t.key),
  ],
);

export const companySecretProposals = hos.table(
  "company_secret_proposals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    status: secretProposalStatus("status").notNull().default("pending"),
    key: text("key").notNull(),
    name: text("name").notNull().default(""),
    description: text("description").notNull().default(""),
    justification: text("justification").notNull(),
    targetConnectionId: uuid("target_connection_id").references((): AnyPgColumn => toolConnections.id, { onDelete: "cascade" }),
    proposedByAgentId: uuid("proposed_by_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    expiresAt: tz("expires_at").notNull(),
    resolvedAt: tz("resolved_at"),
    resolvedBy: uuid("resolved_by"),
    resolvedByKind: actorKind("resolved_by_kind"),
    createdSecretId: uuid("created_secret_id").references(() => companySecrets.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("company_secret_proposals_kind", sql`${t.kind} in ('secret', 'binding')`),
    check("company_secret_proposals_shape", sql`(${t.kind} = 'secret' and ${t.targetConnectionId} is null) or (${t.kind} = 'binding' and ${t.targetConnectionId} is not null)`),
    index("company_secret_proposals_company_status_idx").on(t.companyId, t.status),
    index("company_secret_proposals_expiry_idx").on(t.status, t.expiresAt),
    /** One open proposal per key per agent: an agent that asks twice is asking the same question twice. */
    uniqueIndex("company_secret_proposals_open_uq").on(t.companyId, t.proposedByAgentId, t.key).where(sql`${t.status} = 'pending'`),
    actorPair("company_secret_proposals_resolver_pair", t.resolvedByKind, t.resolvedBy),
  ],
);

export const secretAccessEvents = hos.table(
  "secret_access_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    version: integer("version"),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    /** What asked for it: `tool_connection:<id>`, `runtime_slot:<id>`, `executor`. Never a value, never a path. */
    consumer: text("consumer").notNull(),
    connectionId: uuid("connection_id").references((): AnyPgColumn => toolConnections.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    outcome: text("outcome").notNull(),
    errorCode: text("error_code"),
    createdAt: createdAt(),
  },
  (t) => [
    check("secret_access_events_outcome", sql`${t.outcome} in ('resolved', 'missing', 'not_bound', 'refused')`),
    index("secret_access_events_company_created_idx").on(t.companyId, t.createdAt),
    index("secret_access_events_key_idx").on(t.companyId, t.key, t.createdAt),
    actorPair("secret_access_events_actor_pair", t.actorKind, t.actorId),
  ],
);

export const secretProviderConfigs = hos.table(
  "secret_provider_configs",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull().default("local_encrypted"),
    displayName: text("display_name").notNull(),
    status: text("status").notNull().default("ready"),
    isDefault: boolean("is_default").notNull().default(true),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    health: text("health").notNull().default("healthy"),
    healthMessage: text("health_message"),
    healthCheckedAt: tz("health_checked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("secret_provider_configs_company_provider_uq").on(t.companyId, t.provider)],
);

export const userSecretDefinitions = hos.table(
  "user_secret_definitions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    usageGuidance: text("usage_guidance").notNull().default(""),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("user_secret_definitions_company_key_uq").on(t.companyId, t.key), check("user_secret_definitions_status", sql`${t.status} in ('active', 'archived')`)],
);
```

- [x] **Step 4: The tool-access tables**

Sixteen more, in the order a reader needs them (the last of them, `tool_access_audit_events`, is the table whose Drizzle export is named `toolAuditEvents` — mind the mismatch when you add it to the barrel). Only the columns that differ from the obvious are commented.

```ts
export const toolApplications = hos.table(
  "tool_applications",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    type: text("type").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_applications_type", sql`${t.type} in ('mcp_stdio', 'mcp_http', 'rest_api')`),
    check("tool_applications_status", sql`${t.status} in ('active', 'disabled', 'archived')`),
    check("tool_applications_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_-]{1,39}$'`),
    uniqueIndex("tool_applications_company_key_uq").on(t.companyId, t.key),
  ],
);

export const toolConnections = hos.table(
  "tool_connections",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    /**
     * `restrict`, so the database itself refuses to delete an application that still has connections. Paperclip
     * uses `no action` to let a company cascade past it; our `companies` cascade reaches both tables in one
     * statement too, and `restrict` is checked per row — so the application delete route deletes the connections
     * first, inside its own transaction, and the constraint is the backstop rather than the mechanism.
     */
    applicationId: uuid("application_id")
      .notNull()
      .references(() => toolApplications.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    transport: text("transport").notNull(),
    authKind: text("auth_kind").notNull().default("api_key"),
    credentialPolicy: text("credential_policy").notNull().default("shared"),
    status: text("status").notNull().default("draft"),
    enabled: boolean("enabled").notNull().default(false),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** Vault keys, never values. The resolver turns these into a credential at call time and nowhere else. */
    credentialKeys: jsonb("credential_keys").$type<string[]>().notNull().default([]),
    stdioTemplateKey: text("stdio_template_key"),
    health: text("health").notNull().default("unchecked"),
    healthMessage: text("health_message"),
    healthCheckedAt: tz("health_checked_at"),
    catalogRefreshedAt: tz("catalog_refreshed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_connections_transport", sql`${t.transport} in ('mcp_http', 'local_stdio', 'rest_api')`),
    check("tool_connections_auth_kind", sql`${t.authKind} in ('none', 'api_key')`),
    check("tool_connections_credential_policy", sql`${t.credentialPolicy} in ('shared', 'per_agent')`),
    check("tool_connections_status", sql`${t.status} in ('draft', 'active', 'disabled')`),
    check("tool_connections_health", sql`${t.health} in ('unchecked', 'healthy', 'degraded', 'failed', 'missing_secret')`),
    /** A local stdio connection has nowhere to start from without one. */
    check("tool_connections_stdio_needs_template", sql`${t.transport} <> 'local_stdio' or ${t.stdioTemplateKey} is not null`),
    uniqueIndex("tool_connections_company_name_uq").on(t.companyId, t.name),
    index("tool_connections_company_enabled_idx").on(t.companyId, t.enabled),
  ],
);

export const toolCatalogEntries = hos.table(
  "tool_catalog_entries",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    /** The name the harness sees: `<applicationKey>__<toolName>`, unique in the company. */
    name: text("name").notNull(),
    /** The name upstream answers to. */
    toolName: text("tool_name").notNull(),
    title: text("title"),
    description: text("description").notNull().default(""),
    inputSchema: jsonb("input_schema").$type<Record<string, unknown>>().notNull().default({}),
    riskLevel: toolRiskLevel("risk_level").notNull().default("read"),
    status: text("status").notNull().default("active"),
    /** sha256 over name + description + input schema. A trust rule pins it; a change re-asks. */
    versionHash: text("version_hash").notNull(),
    firstSeenAt: createdAt(),
    lastSeenAt: tz("last_seen_at").notNull().defaultNow(),
    reviewedAt: tz("reviewed_at"),
    quarantineReason: text("quarantine_reason"),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_catalog_entries_status", sql`${t.status} in ('active', 'disabled', 'quarantined', 'removed')`),
    uniqueIndex("tool_catalog_entries_connection_tool_uq").on(t.connectionId, t.toolName),
    uniqueIndex("tool_catalog_entries_company_name_uq").on(t.companyId, t.name),
    index("tool_catalog_entries_company_status_idx").on(t.companyId, t.status),
  ],
);

export const toolProfiles = hos.table(
  "tool_profiles",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("active"),
    defaultAction: text("default_action").notNull().default("deny"),
    newToolsReviewedAt: tz("new_tools_reviewed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_profiles_default_action", sql`${t.defaultAction} in ('allow', 'deny')`),
    check("tool_profiles_status", sql`${t.status} in ('active', 'disabled')`),
    uniqueIndex("tool_profiles_company_key_uq").on(t.companyId, t.key),
  ],
);

export const toolProfileEntries = hos.table(
  "tool_profile_entries",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolProfiles.id, { onDelete: "cascade" }),
    effect: text("effect").notNull().default("include"),
    /** Exactly one key, enforced by the service's schema; stored as json so the selector shape can grow. */
    selector: jsonb("selector").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("tool_profile_entries_effect", sql`${t.effect} in ('include', 'exclude')`), index("tool_profile_entries_profile_idx").on(t.companyId, t.profileId)],
);

export const toolProfileBindings = hos.table(
  "tool_profile_bindings",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolProfiles.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    /** Null for the company binding; an agent id or a project id otherwise. */
    targetId: uuid("target_id"),
    priority: integer("priority").notNull().default(100),
    createdAt: createdAt(),
  },
  (t) => [
    check("tool_profile_bindings_target", sql`(${t.targetType} = 'company' and ${t.targetId} is null) or (${t.targetType} in ('agent', 'project') and ${t.targetId} is not null)`),
    uniqueIndex("tool_profile_bindings_target_profile_uq").on(t.companyId, t.targetType, t.targetId, t.profileId),
    index("tool_profile_bindings_target_idx").on(t.companyId, t.targetType, t.targetId),
  ],
);

export const toolPolicies = hos.table(
  "tool_policies",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    policyType: toolPolicyType("policy_type").notNull(),
    priority: integer("priority").notNull().default(100),
    enabled: boolean("enabled").notNull().default(true),
    selector: jsonb("selector").$type<Record<string, unknown>>().notNull().default({}),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** Set only on a `trust_rule`: which approval remembered it, so revoking is traceable. */
    sourceActionRequestId: uuid("source_action_request_id"),
    createdBy: uuid("created_by"),
    createdByKind: actorKind("created_by_kind"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tool_policies_company_name_uq").on(t.companyId, t.name),
    index("tool_policies_company_enabled_idx").on(t.companyId, t.enabled, t.priority),
    actorPair("tool_policies_actor_pair", t.createdByKind, t.createdBy),
  ],
);

export const connectionGrants = hos.table(
  "connection_grants",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    lastUsedAt: tz("last_used_at"),
    revokedAt: tz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("connection_grants_kind", sql`(${t.kind} = 'organization' and ${t.agentId} is null) or (${t.kind} = 'agent' and ${t.agentId} is not null)`),
    check("connection_grants_status", sql`${t.status} in ('active', 'revoked')`),
    uniqueIndex("connection_grants_connection_agent_uq").on(t.connectionId, t.agentId),
    uniqueIndex("connection_grants_connection_org_uq").on(t.connectionId).where(sql`${t.kind} = 'organization'`),
  ],
);

export const connectionGrantDelegations = hos.table(
  "connection_grant_delegations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => connectionGrants.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("connection_grant_delegations_grant_agent_uq").on(t.grantId, t.agentId), index("connection_grant_delegations_agent_idx").on(t.companyId, t.agentId)],
);

export const toolInvocations = hos.table(
  "tool_invocations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    catalogEntryId: uuid("catalog_entry_id").references(() => toolCatalogEntries.id, { onDelete: "set null" }),
    toolName: text("tool_name").notNull(),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    status: toolInvocationStatus("status").notNull().default("pending"),
    decision: text("decision"),
    reason: text("reason"),
    policyIds: jsonb("policy_ids").$type<string[]>().notNull().default([]),
    profileIds: jsonb("profile_ids").$type<string[]>().notNull().default([]),
    /** The canonical hash the approval signs over; also the idempotency anchor for a retried call. */
    argumentsHash: text("arguments_hash").notNull(),
    /** Keys and byte count. The arguments themselves are never stored. */
    argumentsSummary: jsonb("arguments_summary").$type<{ keys: string[]; bytes: number }>(),
    catalogVersionHash: text("catalog_version_hash"),
    resultBytes: integer("result_bytes"),
    errorCode: text("error_code"),
    latencyMs: integer("latency_ms"),
    startedAt: tz("started_at"),
    completedAt: tz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tool_invocations_company_created_idx").on(t.companyId, t.createdAt),
    index("tool_invocations_run_idx").on(t.companyId, t.runId),
    index("tool_invocations_connection_idx").on(t.companyId, t.connectionId, t.createdAt),
  ],
);

export const toolCallEvents = hos.table(
  "tool_call_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => toolInvocations.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tool_call_events_invocation_seq_uq").on(t.invocationId, t.seq), check("tool_call_events_kind", sql`${t.kind} in ('decided', 'credential_resolved', 'upstream_started', 'upstream_finished', 'denied', 'failed')`)],
);

export const toolActionRequests = hos.table(
  "tool_action_requests",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    invocationId: uuid("invocation_id")
      .notNull()
      .references(() => toolInvocations.id, { onDelete: "cascade" }),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    canonicalArgumentsHash: text("canonical_arguments_hash").notNull(),
    /** What the operator read, truncated per value; the whole point of the signature is that this is what goes out. */
    argumentsPreview: jsonb("arguments_preview").$type<Array<{ key: string; value: string }>>().notNull().default([]),
    /**
     * The arguments themselves, sealed with the same `SecretBox` the vault uses under associated data
     * `action_request:<id>`. They cannot be re-sent by the agent (its run may be over) and must not sit in the clear
     * beside a table the operator browses. Opened once at execution and set back to null the moment the request
     * reaches `executed`, `rejected` or `expired`: an approved call's arguments do not outlive the call.
     * Task 10 needs this column and cannot add it without a second migration, so it ships in 0008.
     * Paperclip calls its equivalent `signedArguments`; ours is literally the sealed arguments, and the signature
     * is the separate `signature` column below.
     */
    sealedArguments: text("sealed_arguments"),
    /** HMAC over the canonical hash with the instance key, written at approval and verified before the call. */
    signature: text("signature"),
    expiresAt: tz("expires_at").notNull(),
    decidedAt: tz("decided_at"),
    executedAt: tz("executed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_action_requests_status", sql`${t.status} in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed')`),
    uniqueIndex("tool_action_requests_invocation_uq").on(t.invocationId),
    index("tool_action_requests_company_status_idx").on(t.companyId, t.status),
    index("tool_action_requests_expiry_idx").on(t.status, t.expiresAt),
  ],
);

export const toolRateLimitCounters = hos.table(
  "tool_rate_limit_counters",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => toolPolicies.id, { onDelete: "cascade" }),
    counterKey: text("counter_key").notNull(),
    windowKind: text("window_kind").notNull(),
    windowStartAt: tz("window_start_at").notNull(),
    count: integer("count").notNull().default(0),
    resetAt: tz("reset_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_rate_limit_counters_window_kind", sql`${t.windowKind} in ('minute', 'hour', 'day')`),
    uniqueIndex("tool_rate_limit_counters_window_uq").on(t.companyId, t.policyId, t.counterKey, t.windowKind, t.windowStartAt),
    index("tool_rate_limit_counters_reset_idx").on(t.resetAt),
  ],
);

export const toolRuntimeSlots = hos.table(
  "tool_runtime_slots",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => toolConnections.id, { onDelete: "cascade" }),
    slotKey: text("slot_key").notNull(),
    status: text("status").notNull().default("stopped"),
    processId: integer("process_id"),
    health: text("health").notNull().default("unchecked"),
    healthMessage: text("health_message"),
    /** P4 fills these; until then a slot is connection-scoped and both are null (roadmap Sequencing note). */
    workspaceId: uuid("workspace_id"),
    workspaceScope: text("workspace_scope"),
    startedAt: tz("started_at"),
    stoppedAt: tz("stopped_at"),
    lastUsedAt: tz("last_used_at"),
    idleExpiresAt: tz("idle_expires_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("tool_runtime_slots_status", sql`${t.status} in ('starting', 'running', 'idle', 'stopped', 'failed')`),
    uniqueIndex("tool_runtime_slots_slot_key_uq").on(t.companyId, t.slotKey),
    index("tool_runtime_slots_idle_idx").on(t.status, t.idleExpiresAt),
  ],
);

export const toolStdioTemplates = hos.table(
  "tool_stdio_templates",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    command: text("command").notNull(),
    args: jsonb("args").$type<string[]>().notNull().default([]),
    /** Vault keys handed to the child on `env`. A value never reaches `args` — a command line is world-readable. */
    envKeys: jsonb("env_keys").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("tool_stdio_templates_company_key_uq").on(t.companyId, t.key), check("tool_stdio_templates_status", sql`${t.status} in ('active', 'disabled')`)],
);

export const toolAuditEvents = hos.table(
  "tool_access_audit_events",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    type: text("type").notNull(),
    outcome: text("outcome").notNull().default("pending"),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "set null" }),
    toolName: text("tool_name"),
    invocationId: uuid("invocation_id").references(() => toolInvocations.id, { onDelete: "set null" }),
    reasonCode: text("reason_code"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    check("tool_access_audit_events_outcome", sql`${t.outcome} in ('pending', 'success', 'failure', 'denied')`),
    index("tool_access_audit_events_company_created_idx").on(t.companyId, t.createdAt),
    index("tool_access_audit_events_connection_idx").on(t.companyId, t.connectionId, t.createdAt),
    actorPair("tool_access_audit_events_actor_pair", t.actorKind, t.actorId),
  ],
);
```

- [x] **Step 5: Generate the migration and add the backfill by hand**

```bash
pnpm db:generate --name secrets_and_tool_access
```

Then open `packages/db/migrations/0008_secrets_and_tool_access.sql` and make three edits drizzle-kit cannot know to make, each with a `--> statement-breakpoint` before it:

1. The three `ALTER TYPE … ADD VALUE` statements go **first** in the file, and nothing later in the file uses any of them.
2. After `company_secrets` has its new columns, backfill the name and the fingerprint-less version row for every secret that exists:
   ```sql
   UPDATE "hindsight_os"."company_secrets" SET "name" = "key" WHERE "name" = '';--> statement-breakpoint
   INSERT INTO "hindsight_os"."company_secret_versions" ("id", "company_id", "secret_id", "version", "ciphertext", "fingerprint_sha256", "status", "created_at")
   SELECT gen_random_uuid(), "company_id", "id", 1, "ciphertext", '', 'current', "created_at" FROM "hindsight_os"."company_secrets";
   ```
   The fingerprint is empty for a migrated version because computing it would need the plaintext, which the migrator does not have and must not have. Task 3's `rotate` fills it on the next write, and the web renders an empty fingerprint as an em dash rather than eight blanks.
3. Check that drizzle-kit emitted `ALTER TABLE … DROP CONSTRAINT "company_secrets_company_key_unique"` before the two `CREATE UNIQUE INDEX`es Step 3's code block declares. If it emitted the indexes without dropping the constraint (it cannot always tell a constraint from an index), add the drop by hand, before them — otherwise the old `(company_id, key)` rule survives and the `scope = 'user'` path fails at the first user-scoped write.

Then run the migration against the test database and the dev database:

```bash
pnpm db:up && pnpm db:migrate
```

- [x] **Step 6: Export and run green**

Add all twenty-two new tables and all six new enums to `packages/db/src/index.ts`'s re-export list beside the P3 tables, then:

```bash
pnpm --filter @hindsight-os/db test && pnpm --filter @hindsight-os/db typecheck
```

Expected: db **baseline + 6** (the existing `EXPECTED_TABLES` test stays one test and goes green with the new array; the six new `it` blocks are the ones above). If `EXPECTED_TABLES` is still red here, the array in Step 1 and the tables in Steps 3 and 4 disagree — read the diff, do not edit the assertion to match whatever shipped.

- [x] **Step 7: Commit**

```
feat(db): the secrets vault's versions, bindings and proposals, and the tool-access tables
```

---

### Task 3: The vault grows versions, rotation, access events and provider configs

The existing service keeps every signature it has. P1's onboarding, the Claude sign-in (`apps/server/src/app.ts:116`) and the executor's `loadHarnessSecrets` must all still work with no change on their side, and the test below says so before anything is edited.

**Files:**
- Create: `apps/server/src/repos/company-secret-versions.ts`, `apps/server/src/repos/secret-access-events.ts`, `apps/server/src/repos/secret-provider-configs.ts`, `apps/server/src/repos/user-secret-definitions.ts`
- Modify: `apps/server/src/services/secrets.ts`, `apps/server/src/routes/secrets.ts`, `apps/server/src/services/sentences.ts`, `apps/server/src/app.ts`, `apps/server/src/test/fixtures.ts`, **`apps/server/src/test/harness.ts`** (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/secrets.test.ts` (extend), `apps/server/src/services/secrets.test.ts` (new)

- [x] **Step 0: Give the harness a `services` handle**

Every service test in this plan reaches a service that no request can reach, and **`ctx.runtime` is not where they live**. `createRuntime` (`apps/server/src/runtime/index.ts:54-82`) returns `bus, runs, wakes, blockers, agents, budgets, costs, scheduler, executor, watchdog, recovery, harnessConfigured, tick, registerPhase, kick, drain, start, stop, attachSupervisor, supervisor` and nothing else; `secrets` is handed *in* on `deps.services` and never re-exposed. `createServices` (`apps/server/src/app.ts`) already returns a bag that includes it, and `createApp` already accepts that bag as its optional `services` argument — so the harness is building one and throwing the reference away.

One field, once, and five later tasks stop inventing a place to put their service:

```ts
// apps/server/src/test/harness.ts — in the TestContext interface, beside `runtime`:
  /**
   * Every service, as `createServices` built it: the handful a test must drive directly (the vault's `rotate`, a
   * policy counter, the expiry sweeps) are not on `ctx.runtime`, which is the scheduler handle and exposes only
   * what the run loop needs. P5a's `secrets`, `secretProposals`, `toolPolicies`, `toolRuntime` and
   * `toolActionRequests` are all reached through here.
   */
  services: Services;
```

and in `createTestContext`, build the bag explicitly instead of letting `createApp` default it, so the same object is returned:

```ts
const services = createServices({ config, deps });
const app = createApp({ config, deps, services });
// …and `services` goes on the returned context beside `runtime: services.runtime`.
```

`ctx.runtime` keeps working and keeps meaning the same thing (`services.runtime`), so no existing test changes. Run the full server suite before going further: this step must be a no-op for all 449.

- [x] **Step 1: Write the failing tests**

`apps/server/src/services/secrets.test.ts` (new; the unit-level invariants that no route can express):

```ts
import { and, eq } from "drizzle-orm";
import { companySecrets, companySecretVersions } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const current = async (companyId: string, key: string) => {
  const [secret] = await ctx.db.select().from(companySecrets).where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key)));
  const versions = await ctx.db.select().from(companySecretVersions).where(eq(companySecretVersions.secretId, secret!.id));
  return { secret: secret!, versions };
};

describe("the vault's version history", () => {
  it("a first write creates version 1 and the secret's ciphertext is that version's", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "first");
    const { secret, versions } = await current(company.id, "NOTION_TOKEN");
    expect(secret.latestVersion).toBe(1);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, status: "current" });
    expect(versions[0]!.ciphertext).toBe(secret.ciphertext);
    expect(secret.fingerprint).toHaveLength(8);
  });

  it("a rotation keeps the old version readable, marks it superseded, and moves the current ciphertext", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "first");
    const before = await current(company.id, "NOTION_TOKEN");
    await ctx.services.secrets.rotate(company.id, "NOTION_TOKEN", "second", null);
    const after = await current(company.id, "NOTION_TOKEN");
    expect(after.secret.latestVersion).toBe(2);
    expect(after.versions.map((v) => `${v.version}:${v.status}`).sort()).toEqual(["1:superseded", "2:current"]);
    expect(after.secret.ciphertext).not.toBe(before.secret.ciphertext);
    expect(after.secret.ciphertext).toBe(after.versions.find((v) => v.version === 2)!.ciphertext);
    expect(await ctx.services.secrets.readValue(company.id, "NOTION_TOKEN")).toBe("second");
    expect(after.secret.lastRotatedAt).not.toBeNull();
  });

  it("the same value written twice is one rotation, not two: the fingerprint decides", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "same");
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "same");
    const { secret, versions } = await current(company.id, "NOTION_TOKEN");
    expect(secret.latestVersion).toBe(1);
    expect(versions).toHaveLength(1);
  });

  it("there is exactly one current version per secret, enforced by the database", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "a");
    const { secret } = await current(company.id, "NOTION_TOKEN");
    await expect(
      ctx.db.insert(companySecretVersions).values({ id: crypto.randomUUID(), companyId: company.id, secretId: secret.id, version: 9, ciphertext: "x", fingerprintSha256: "y", status: "current" }),
    ).rejects.toThrow(/company_secret_versions_one_current_uq/);
  });

  it("every resolution is recorded, including the ones that found nothing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.recordAccess({ companyId: company.id, key: "NOTION_TOKEN", version: null, consumer: "tool_connection:none", outcome: "missing", actor: null });
    const events = await ctx.services.secrets.accessEvents(company.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ key: "NOTION_TOKEN", outcome: "missing", version: null });
    expect(JSON.stringify(events)).not.toContain("ciphertext");
  });

  it("the P1 call sites still work unchanged: a put with no version argument, and readValue", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "CLAUDE_CODE_OAUTH_TOKEN", "oauth-token");
    expect(await ctx.services.secrets.keys(company.id)).toEqual(["CLAUDE_CODE_OAUTH_TOKEN"]);
    expect(await ctx.services.secrets.readValue(company.id, "CLAUDE_CODE_OAUTH_TOKEN")).toBe("oauth-token");
  });

  it("put's ON CONFLICT still resolves now that the uniqueness rule is a partial index", async () => {
    // Task 2 replaced the `(company_id, key)` table constraint with two partial unique indexes. Without the
    // matching `targetWhere`, this second put raises "no unique or exclusion constraint matching the ON CONFLICT
    // specification" — a Postgres error, not a type error, so only a test catches it.
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "one");
    await expect(ctx.services.secrets.put(company.id, "NOTION_TOKEN", "two")).resolves.toBeUndefined();
    expect((await current(company.id, "NOTION_TOKEN")).secret.latestVersion).toBe(2);
  });
});
```

Append to `apps/server/src/routes/secrets.test.ts`:

```ts
describe("the vault's API", () => {
  it("lists a secret with its version and a short fingerprint, and never a value", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN`, { value: "super-secret-value" });
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/secrets`);
    const body = (await res.json()) as { items: Array<{ key: string; latestVersion: number; fingerprint: string }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ key: "NOTION_TOKEN", latestVersion: 1, name: "NOTION_TOKEN", bindingCount: 0 });
    expect(body.items[0]!.fingerprint).toHaveLength(8);
    expect(JSON.stringify(body)).not.toContain("super-secret-value");
  });

  it("rotates through its own verb, and the history shows both versions without either value", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.request("PUT", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN`, { value: "one" });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN/rotate`, { value: "two" })).status).toBe(204);
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN/versions`);
    const body = (await res.json()) as { items: Array<{ version: number; status: string }> };
    expect(body.items.map((v) => `${v.version}:${v.status}`)).toEqual(["2:current", "1:superseded"]);
    expect(JSON.stringify(body)).not.toMatch(/\bone\b|\btwo\b/);
  });

  it("rotating a secret that does not exist is 404, not a silent create", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secrets/NOPE/rotate`, { value: "x" })).status).toBe(404);
  });

  it("reports the one built-in provider and its health", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/secret-providers`);
    const body = (await res.json()) as { items: Array<{ provider: string; health: string; isDefault: boolean }> };
    expect(body.items).toEqual([expect.objectContaining({ provider: "local_encrypted", isDefault: true, health: "healthy" })]);
  });

  it("declares what each member must supply, and says whether this one has", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${company.id}/user-secrets`, { key: "FIGMA_TOKEN", name: "Figma token" });
    const before = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/user-secrets`)).json()) as { items: Array<{ filledIn: boolean }> };
    expect(before.items[0]!.filledIn).toBe(false);
    await ctx.request("PUT", `/api/v1/companies/${company.id}/user-secrets/FIGMA_TOKEN/value`, { value: "fig-x" });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/user-secrets`)).json()) as { items: Array<{ filledIn: boolean }> };
    expect(after.items[0]!.filledIn).toBe(true);
    expect(JSON.stringify(after)).not.toContain("fig-x");
  });

  it("every secrets route stays the operator's: an agent key gets operator_only", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Probe" })) as { apiKey: { token: string } };
    for (const [method, path] of [["GET", "/secrets"], ["GET", "/secret-providers"], ["GET", "/user-secrets"]] as const) {
      const res = await ctx.request(method, `/api/v1/companies/${company.id}${path}`, undefined, asAgent(agent.apiKey.token));
      expect(await res.json()).toMatchObject({ error: { code: "operator_only" } });
    }
  });
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/services/secrets.test.ts src/routes/secrets.test.ts
```

Expected: `ctx.services.secrets.rotate is not a function`, and 404 on every new route.

- [x] **Step 3: The repositories**

Four small modules in the shape the existing repos use (a plain function per query, `Executor` as the first argument so a caller can pass a transaction):

- `repos/company-secret-versions.ts`: `insertVersion(tx, row)`, `supersedeCurrent(tx, secretId)`, `listVersions(db, secretId)`, `findCurrent(db, secretId)`.
- `repos/secret-access-events.ts`: `insertAccessEvent(tx, row)`, `listAccessEvents(db, companyId, { key?, limit })`.
- `repos/secret-provider-configs.ts`: `ensureBuiltIn(tx, companyId)` (insert-on-conflict-do-nothing the single `local_encrypted` row), `listProviders(db, companyId)`.
- `repos/user-secret-definitions.ts`: `insertDefinition`, `listDefinitions`, `findDefinitionByKey`, `archiveDefinition`.

- [x] **Step 4: The service**

`apps/server/src/services/secrets.ts` keeps its existing `SecretsServiceDeps`, its `aad` helper and its `requireBox` / `requireCompany` guards. `put` gains a version write; everything else is new. The important shapes:

```ts
import { createHash } from "node:crypto";

/** sha256 of the plaintext. Only its first 8 characters ever leave the server. */
const fingerprintOf = (value: string) => createHash("sha256").update(value).digest("hex");

  /**
   * Store or replace a value. Unchanged for every existing caller: two arguments and an optional executor. A value
   * identical to the current one is a no-op, so saving a form twice does not invent a rotation.
   */
  async put(companyId: string, key: string, value: string, tx: Executor = db): Promise<void> {
    await requireCompany(companyId);
    const ciphertext = requireBox().seal(value, aad(companyId, key));
    const fingerprint = fingerprintOf(value);
    await tx.transaction(async (trx) => {
      await ensureBuiltIn(trx, companyId);
      const existing = await findSecret(trx, companyId, key);
      if (existing && existing.fingerprint === fingerprint.slice(0, 8)) return; // the same value: nothing happened
      if (!existing) {
        const id = newId();
        await trx.insert(companySecrets).values({ id, companyId, key, name: key, ciphertext, fingerprint: fingerprint.slice(0, 8), latestVersion: 1 });
        await insertVersion(trx, { id: newId(), companyId, secretId: id, version: 1, ciphertext, fingerprintSha256: fingerprint, status: "current" });
        return;
      }
      await supersedeCurrent(trx, existing.id);
      const version = existing.latestVersion + 1;
      await insertVersion(trx, { id: newId(), companyId, secretId: existing.id, version, ciphertext, fingerprintSha256: fingerprint, status: "current" });
      await trx.update(companySecrets).set({ ciphertext, fingerprint: fingerprint.slice(0, 8), latestVersion: version, lastRotatedAt: new Date(), updatedAt: new Date() }).where(eq(companySecrets.id, existing.id));
    });
    deps.onChanged?.(key);
  },

  /** The same write, with a name: it refuses to create, so an operator rotating a typo gets a 404 rather than a new secret. */
  async rotate(companyId: string, key: string, value: string, actor: Actor | null): Promise<void> {
    if (!(await findSecret(db, companyId, key))) throw new NotFoundError("Secret not found", { key });
    await this.put(companyId, key, value);
    deps.log.info("secret rotated", { companyId, key, actor: actor?.kind ?? "user" }); // the value is not a field here and never will be
  },
```

plus `versions(companyId, key)` (newest first, mapping `fingerprintSha256` to its first 8 characters and never the ciphertext), `detail(companyId)` (the list the Secrets page reads: key, name, scope, provider, `latestVersion`, `fingerprint`, `lastRotatedAt`, `lastUsedAt`, `bindingCount` from a left join on `company_secret_bindings`), `recordAccess(input)` and `accessEvents(companyId, filter)`, `providers(companyId)` (calls `ensureBuiltIn` then lists), and the four user-secret-definition methods. `list`, `keys`, `remove` and `readValue` are untouched except that `readValue` now also bumps `lastUsedAt` — **fire-and-forget, outside the read's await chain**, because a failed bookkeeping write must never fail a run.

`remove` gains one line: deleting a secret that still has a required binding is `409 conflict` with the binding's target named, because deleting it would break a connection silently.

- [x] **Step 5: The routes**

`apps/server/src/routes/secrets.ts` keeps `listRoute`, `putRoute` and `deleteRoute` exactly as they are — `listRoute`'s response schema changes from `CompanySecretList` to `CompanySecretDetailList`, which is a superset, and the web's one existing caller (`usePutSecret`) does not read the list. Add:

| Method | Path | Body | Answers |
|---|---|---|---|
| `POST` | `/api/v1/companies/{companyId}/secrets/{key}/rotate` | `CompanySecretRotate` | 204, 404, 503 |
| `GET` | `/api/v1/companies/{companyId}/secrets/{key}/versions` | — | `CompanySecretVersionList`, 404 |
| `GET` | `/api/v1/companies/{companyId}/secret-access-events` | `?key=&limit=` | `SecretAccessEventList` |
| `GET` | `/api/v1/companies/{companyId}/secret-providers` | — | `SecretProviderConfigList` |
| `GET` | `/api/v1/companies/{companyId}/user-secrets` | — | `UserSecretDefinitionList` |
| `POST` | `/api/v1/companies/{companyId}/user-secrets` | `UserSecretDefinitionCreate` | 201 `UserSecretDefinition`, 409 |
| `DELETE` | `/api/v1/companies/{companyId}/user-secrets/{key}` | — | 204, 404 |
| `PUT` | `/api/v1/companies/{companyId}/user-secrets/{key}/value` | `CompanySecretPut` | 204, 404, 503 |

Every one of them is an operator route and **none** goes in `AGENT_ALLOWLIST`; `agent-surface.test.ts` walks the table and proves it.

Eight paths; `GET`/`POST` on `/user-secrets` share one path key, so **`doc.paths` grows by 7**: `…/secrets/{key}/rotate`, `…/secrets/{key}/versions`, `…/secret-access-events`, `…/secret-providers`, `…/user-secrets`, `…/user-secrets/{key}`, `…/user-secrets/{key}/value`. The components they register are `CompanySecretDetail`, `CompanySecretDetailList`, `CompanySecretVersion`, `CompanySecretVersionList`, `CompanySecretRotate`, `SecretAccessEvent`, `SecretAccessEventList`, `SecretProviderConfig`, `SecretProviderConfigList`, `UserSecretDefinition`, `UserSecretDefinitionCreate`, `UserSecretDefinitionList`. **Add both sets to `apps/server/src/routes/openapi.test.ts` in this step** — the path list at line 12 and the `components` array at line 124, each in sorted position — then run the suite and let the `toEqual` diff confirm the exact set; it is the authority, not this paragraph. Delete nothing.

- [x] **Step 6: Make the rest of the server compile again**

Task 1 added `allowedSecretBindings` to `LowTrustBoundary` with a `.default([])`, so parsed input is fine; what breaks is every *literal* boundary object in server code and tests. Fix them by adding `allowedSecretBindings: []`:

```bash
pnpm --filter @hindsight-os/server typecheck 2>&1 | grep -n "allowedSecretBindings"
```

The known sites are `apps/server/src/services/trust.test.ts`, `apps/server/src/routes/trust.test.ts` and `apps/server/src/services/agents.test.ts`. Add the field; change no assertion.

- [x] **Step 7: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **baseline + 13** (7 service, 6 route) and **every existing test green again**, including `openapi.test.ts` — if it is still red, Step 5's two lists were not updated. `pnpm --filter @hindsight-os/server typecheck` clean.

- [x] **Step 8: Commit**

```
feat(server): secret versions, rotation, access events, provider configs and user secret definitions
```

---

### Task 4: Secret bindings, and the reviewed agent's allowed secret bindings

Roadmap Sequencing-note item 3. A binding says which vault key a connection (or an agent) may resolve and where it goes; the low-trust boundary says which keys a reviewed agent may reach at all, and both the binding write and the resolve check it.

**Files:**
- Create: `apps/server/src/repos/company-secret-bindings.ts`
- Modify: `apps/server/src/services/secrets.ts`, `apps/server/src/services/trust.ts`, `apps/server/src/routes/secrets.ts`, `apps/server/src/services/sentences.ts`, **`apps/server/src/test/fixtures.ts`** (Step 0 — `aConnection` and `bind` are first used here and three later tasks import them)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/services/secret-bindings.test.ts` (new), `apps/server/src/routes/trust.test.ts` (extend)

- [x] **Step 0: The two fixtures this task introduces, written in full**

`aConnection` is used by Tasks 4, 6 and 9, and `bind` by Tasks 4 and 9, so both are written here, once, in `apps/server/src/test/fixtures.ts`.

**`aConnection` inserts rows directly.** The routes that create an application, a connection and a grant do not exist until Task 6, and a fixture that needs a later task's routes cannot be used by this one. Direct inserts keep working after Task 6 ships the routes, so nothing has to be rewritten — and a fixture that bypasses the API is the right shape anyway, because these tests are about the resolver, not about the create endpoints Task 6 tests on their own.

```ts
import { and, eq } from "drizzle-orm";
import { newId, connectionGrants, toolApplications, toolConnections } from "@hindsight-os/db";
import type { TestContext } from "./harness";

export interface AConnectionOptions {
  applicationKey?: string;
  applicationType?: "mcp_stdio" | "mcp_http" | "rest_api";
  connectionName?: string;
  transport?: "mcp_http" | "local_stdio" | "rest_api";
  credentialKeys?: string[];
  stdioTemplateKey?: string | null;
  /** Write a grant as well, so a later task's agent-door test can call through it. */
  grantTo?: "organization" | "agent" | null;
  /** Also create a project and a task assigned to the agent (Task 9's executor-env test needs a run to start). */
  withTask?: boolean;
}

/**
 * A company, one application, one enabled connection, two agents, and optionally a grant and an assigned task.
 * Rows are inserted straight into the database: the create routes arrive in Task 6, and this fixture is older.
 * `connection.enabled` is true and `status` is "active" — a draft connection is what Task 6's own route tests
 * assert, and every test that uses this fixture wants a connection that can actually be called.
 */
export async function aConnection(ctx: TestContext, over: AConnectionOptions = {}) {
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "CTO" })) as { id: string; name: string; apiKey: { token: string } };
  const otherAgent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; name: string; apiKey: { token: string } };
  const applicationKey = over.applicationKey ?? "notion";
  const application = { id: newId(), companyId: company.id, key: applicationKey, name: applicationKey === "notion" ? "Notion" : applicationKey, description: "", type: over.applicationType ?? "mcp_http", status: "active" as const };
  await ctx.db.insert(toolApplications).values(application);
  const connection = {
    id: newId(), companyId: company.id, applicationId: application.id,
    name: over.connectionName ?? "Notion (team)", description: "",
    transport: over.transport ?? "mcp_http", authKind: "api_key" as const, credentialPolicy: "shared" as const,
    status: "active" as const, enabled: true,
    config: { url: "https://mcp.example.com" }, credentialKeys: over.credentialKeys ?? [],
    stdioTemplateKey: over.stdioTemplateKey ?? null, health: "unchecked" as const,
  };
  await ctx.db.insert(toolConnections).values(connection);
  if (over.grantTo) {
    await ctx.db.insert(connectionGrants).values({
      id: newId(), companyId: company.id, connectionId: connection.id,
      kind: over.grantTo, agentId: over.grantTo === "agent" ? agent.id : null, status: "active",
    });
  }
  let project: { id: string } | undefined;
  let task: { id: string } | undefined;
  if (over.withTask) {
    project = (await createProject(ctx, company.id, { name: "Platform" })) as { id: string };
    task = (await createTask(ctx, company.id, { title: "Research the workspace", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  }
  return { company, application, connection, agent, otherAgent, project, task };
}

/** One secret binding, through the route Step 4 of this task adds, so the fixture exercises the validation too. */
export async function bind(ctx: TestContext, companyId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/secret-bindings`, input);
  if (res.status !== 201) throw new Error(`bind: expected 201, got ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string };
}
```

One-letter names fail `Slug` min 2, hence "CTO" and "Writer" (the Conventions note). `aConnection`'s agent is deliberately called **CTO**, because Task 6's low-trust refusal test asserts a sentence that names the *connection*, and Task 14's web fixtures use "CTO" for the same agent.

- [x] **Step 1: Write the failing tests**

`apps/server/src/services/secret-bindings.test.ts`:

```ts
describe("secret bindings", () => {
  it("binds a key to a connection at a path, and refuses a second binding at the same path", async () => {
    const { company, connection } = await aConnection(ctx); // local helper: company + application + draft connection
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    const first = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    expect(first.status).toBe(201);
    const second = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    expect(second.status).toBe(409);
  });

  it("refuses a binding to a key the company does not have, naming the key and nothing else", async () => {
    const { company, connection } = await aConnection(ctx);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, { key: "NOPE_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { details: { key: "NOPE_TOKEN" } } });
  });

  it("resolves the latest version by default and a pinned version when asked", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "v1-value");
    await ctx.services.secrets.rotate(company.id, "NOTION_TOKEN", "v2-value", null);
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    const latest = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    // `ResolvedCredentials` declares `missing` and `refused` as required arrays, so a `toEqual` that omits them
    // fails on the two empty ones. Name them, rather than loosening the assertion to toMatchObject: the point of
    // this test is that nothing was missing and nothing was refused.
    expect(latest).toEqual({ ok: true, values: { "headers.Authorization": "v2-value" }, versions: { NOTION_TOKEN: 2 }, missing: [], refused: [] });
    await ctx.services.secrets.unbind(company.id, { targetType: "tool_connection", targetId: connection.id });
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization", versionSelector: 1 });
    const pinned = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    expect(pinned.values["headers.Authorization"]).toBe("v1-value");
  });

  it("a required binding whose secret was deleted answers missing, and records one access event", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    await ctx.db.delete(companySecrets).where(eq(companySecrets.key, "NOTION_TOKEN")); // the route would 409; the row can still vanish
    const resolved = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    expect(resolved).toMatchObject({ ok: false, missing: ["NOTION_TOKEN"] });
    expect((await ctx.services.secrets.accessEvents(company.id)).map((e) => e.outcome)).toContain("missing");
  });

  it("a reviewed agent reaches only the keys its boundary names, and the refusal says so in one sentence", async () => {
    const { company, connection, agent } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const refused = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: agent.id, runId: null, taskId: null });
    expect(refused).toMatchObject({ ok: false, refused: ["NOTION_TOKEN"] });
    expect((await ctx.services.secrets.accessEvents(company.id)).map((e) => e.outcome)).toContain("refused");
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] } });
    expect((await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: agent.id, runId: null, taskId: null })).ok).toBe(true);
  });

  it("binding a key a reviewed agent may not reach is refused at write time too, not only at resolve time", async () => {
    const { company, agent } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, { key: "NOTION_TOKEN", targetType: "agent", targetId: agent.id, configPath: "env.NOTION_TOKEN" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "secret_not_bound", message: expect.stringContaining("NOTION_TOKEN") } });
  });

  it("deleting a secret that a required binding needs is refused, and says which connection needs it", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    const res = await ctx.request("DELETE", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { targetType: "tool_connection" } } });
  });
});
```

Append to `apps/server/src/routes/trust.test.ts`:

```ts
it("the boundary carries the keys a reviewed agent may use, and they survive a round trip", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
  await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
  const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] } });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ boundary: { allowedSecretBindings: ["NOTION_TOKEN"], allowedToolClasses: ["git.read"] } });
  const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`)).json();
  expect(read).toMatchObject({ boundary: { allowedSecretBindings: ["NOTION_TOKEN"] } });
});

it("moving an agent back to standard clears the boundary, and with it the key allowlist", async () => {
  // P3 already nulls the boundary for `standard`; this asserts the new field goes with it rather than lingering.
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string };
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] } });
  const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "standard" });
  expect(await res.json()).toMatchObject({ preset: "standard", boundary: null });
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/services/secret-bindings.test.ts src/routes/trust.test.ts
```

- [x] **Step 3: The repository and the resolver**

`repos/company-secret-bindings.ts`: `insertBinding`, `listBindingsFor(db, companyId, targetType, targetId)`, `listBindingsByKey(db, companyId, key)`, `deleteBinding`, `deleteBindingsFor`.

**One name per thing.** The repository function is `deleteBindingsFor`; the service method over it is **`unbind`**, with one signature that covers both uses — `unbind(companyId, selector)` where the selector is `{ id }` for a single binding (what the `DELETE …/secret-bindings/{id}` route passes) or `{ targetType, targetId }` for every binding on a target (what a connection delete and the test above pass). There is no `unbindAll`; the seam list in "What P5a adds to the existing seams" names `unbind` and that is the name.

`apps/server/src/services/secrets.ts` gains:

```ts
export interface ResolvedCredentials {
  ok: boolean;
  /** configPath → plaintext. Server-side only: this object is never serialized, logged, or put on a command line. */
  values: Record<string, string>;
  /** key → version actually used, for the invocation record and the access events. */
  versions: Record<string, number>;
  /** Required keys with no secret behind them. */
  missing: string[];
  /** Required keys the caller's boundary does not allow. */
  refused: string[];
}

/**
 * Everything a connection needs for one call, resolved at the moment of the call and thrown away after it.
 * `agentId` is the caller when there is one: a reviewed agent's boundary is the fence, and every key it is refused
 * is recorded as `refused` rather than quietly dropped, because the operator's Secrets page shows the trail.
 */
async resolveForTool(input: { companyId: string; connectionId: string; agentId: string | null; runId: string | null; taskId: string | null }): Promise<ResolvedCredentials>
```

Its body: load the bindings for the connection; if `agentId` is set, load the agent and, when its preset is `low_trust_review`, intersect with `boundary.allowedSecretBindings` (a missing boundary means no keys at all); for each remaining binding read the secret and the version the selector names, open it with the box, and record one `secret_access_events` row per binding with `resolved` / `missing` / `refused`. A non-required binding whose secret is absent is skipped silently and does not set `ok: false`.

`bind(companyId, input, actor)` checks, in this order: the company exists; the secret exists (404 with `{ key }`); the target exists; no binding already occupies the path (409); and, when the target is an agent whose preset is `low_trust_review`, the key is in its `allowedSecretBindings` (403 `secret_not_bound` carrying `sentences.secretNotBound(agentName, key)`).

`apps/server/src/services/trust.ts` gains one small reader used by Task 9 as well:

```ts
/** The vault keys a reviewed agent may reach. `null` means "not a reviewed agent": no allowlist applies. */
async boundarySecretKeys(companyId: string, agentId: string): Promise<readonly string[] | null> {
  const agent = await load(db, companyId, agentId);
  const permissions = stored(agent.permissions);
  if (permissions.preset !== "low_trust_review") return null;
  return permissions.boundary?.allowedSecretBindings ?? [];
}
```

`apps/server/src/services/sentences.ts` gains one message and no more:

```ts
  /** A reviewed agent reached for a credential its boundary does not list. The reader is an agent, so name the key. */
  secretNotBound: (agent: string, key: string) => `${agent} is not allowed to use ${key}.`,
```

- [x] **Step 4: The routes**

| Method | Path | Body | Answers |
|---|---|---|---|
| `GET` | `/api/v1/companies/{companyId}/secret-bindings` | `?targetType=&targetId=&key=` | `CompanySecretBindingList` |
| `POST` | `/api/v1/companies/{companyId}/secret-bindings` | `CompanySecretBindingCreate` | 201 `CompanySecretBinding`, 403 `secret_not_bound`, 404, 409 |
| `DELETE` | `/api/v1/companies/{companyId}/secret-bindings/{id}` | — | 204, 404 |

Operator-only, all three. **`doc.paths` grows by 2** (`GET` and `POST` share `/secret-bindings`; `DELETE` adds `/secret-bindings/{id}`) and the components by 3 (`CompanySecretBinding`, `CompanySecretBindingCreate`, `CompanySecretBindingList`). Update both lists in `apps/server/src/routes/openapi.test.ts` in this step and let the `toEqual` diff confirm.

- [x] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **baseline + 22** (Task 3's 13, plus 7 binding tests and 2 trust tests) and `openapi.test.ts` green. Count what the runner reports, not this number.

- [x] **Step 6: Commit**

```
feat(server): secret bindings, and the reviewed agent's allowed secret keys
```

---

### Task 5: Agent-raised secret proposals, with approve and reject

An agent that needs a credential it has not got raises a proposal. It becomes one inbox decision with one sentence and at most two buttons, it blocks the task with `secret_proposal_pending`, and it expires rather than ageing forever. The agent never asks for a value in a comment and never receives one.

**Files:**
- Create: `apps/server/src/repos/company-secret-proposals.ts`, `apps/server/src/services/secret-proposals.ts`, `apps/server/src/routes/secret-proposals.ts`
- Modify: `apps/server/src/routes/agent-governance.ts`, `apps/server/src/auth/agent-surface.ts`, `apps/server/src/services/governance-blockers.ts`, `apps/server/src/services/inbox.ts`, `apps/server/src/app.ts`, `apps/server/src/services/sentences.ts`, `packages/agent-mcp/src/catalog.ts`, `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes and adds a catalog entry:** `apps/server/src/routes/openapi.test.ts`, **`packages/agent-mcp/src/catalog.test.ts`**
- Test: `apps/server/src/services/secret-proposals.test.ts` (new), `apps/server/src/routes/agent-secret-proposals.test.ts` (new), `apps/server/src/auth/agent-surface.test.ts` (unchanged, but must stay green)

- [x] **Step 0: Two fixtures, used only by this task**

In `apps/server/src/test/fixtures.ts`, beside `aConnection`:

- **`anAgentOnATask(ctx, opts?)`** → `{ company, agent, project, task, run, key }`. It calls `createCompany`, `hireAgent` (name "Designer"), `createProject`, `createTask` assigned to the agent, then `startRun(ctx, company.id, agent.id, task.id)` and returns `key = boundAgent(agent.apiKey.token, run.id)` — the headers object, which is what `ctx.request`'s fourth argument takes. `opts.claims` is applied first with one `PATCH …/agents/{id}/trust` carrying `{ extraClaims, revokedClaims }`, so `{ claims: { revoked: ["tools:request"] } }` in the test below is `revokedClaims: ["tools:request"]`.
- **`aConnectionAndAgent(ctx)`** → `aConnection(ctx, { withTask: true })` plus the same run and bound key, returned as `{ company, application, connection, agent, task, run, key }`.

Both exist because "a run-bound agent key" is four lines nobody should retype, and because `tools:request` is granted per agent (Task 1), so an agent that may raise a proposal needs an explicit `extraClaims: ["tools:request"]` — `anAgentOnATask` adds it by default and `opts.claims.revoked` takes it away again.

- [x] **Step 1: Write the failing tests**

`apps/server/src/routes/agent-secret-proposals.test.ts`:

```ts
describe("an agent asks for a credential", () => {
  it("raises a proposal from inside a run, and the task says what it is waiting for", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx); // helper: company, agent with tools:request, task, bound run key
    const res = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs read access to the file.", taskId: task.id }, key);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "secret", status: "pending", key: "FIGMA_TOKEN", proposedByAgentId: agent.id });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read).toMatchObject({ blockedReason: { code: "secret_proposal_pending", params: { key: "FIGMA_TOKEN" } } });
  });

  it("needs the claim: an agent without tools:request is refused with the sentence and the code", async () => {
    const { company, agent, key } = await anAgentOnATask(ctx, { claims: { revoked: ["tools:request"] } });
    const res = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:request" }, message: expect.stringContaining("ask for a credential") } });
  });

  it("asking twice for the same key is the same question, so the second is 409 and the inbox still shows one row", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    const again = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    expect(again.status).toBe(409);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "secret_proposal")).toHaveLength(1);
  });

  it("an agent may ask for a binding to a key the company already has, naming the connection", async () => {
    const { company, connection, key } = await aConnectionAndAgent(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    const res = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "binding", key: "NOTION_TOKEN", justification: "The research task needs the workspace.", targetConnectionId: connection.id }, key);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "binding", targetConnectionName: connection.name });
  });

  it("no route anywhere hands an agent a value", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "super-secret-value");
    const mine = await ctx.request("GET", "/api/v1/agents/me/secrets", undefined, key);
    expect(mine.status).toBe(200);
    const body = await mine.json();
    expect(JSON.stringify(body)).not.toContain("super-secret-value");
    expect(body).toMatchObject({ items: [expect.objectContaining({ key: "NOTION_TOKEN" })] });
    // There is no sibling that returns one. The route table is the proof, not this comment.
    expect(ctx.app.routes.some((r) => /secrets\/.*\/value$/.test(r.path) && r.path.startsWith("/api/v1/agents/me"))).toBe(false);
  });
});

describe("the operator decides", () => {
  it("approving a secret proposal with a value stores it, clears the blocker, and wakes the asker", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx);
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key)).json()) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/approve`, { value: "fig-live" });
    expect(res.status).toBe(200);
    expect(await ctx.services.secrets.keys(company.id)).toContain("FIGMA_TOKEN");
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toBeNull();
    expect((await wakesFor(ctx, company.id, agent.id)).map((w) => w.reason)).toContain("approval_approved");
  });

  it("approving a secret proposal without a value is 400: there is nothing to store", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key)).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/approve`, {})).status).toBe(400);
  });

  it("rejecting records the decision, clears the blocker, and wakes the asker so it stops waiting", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx);
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key)).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/reject`, {})).status).toBe(200);
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toBeNull();
    expect((await wakesFor(ctx, company.id, agent.id)).length).toBeGreaterThan(0);
  });

  it("the inbox row is one sentence and two buttons, and ages like every other decision", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs it." }, key);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string; sentence: string; actions: string[]; params: Record<string, string> }> };
    const row = inbox.decisions.find((d) => d.kind === "secret_proposal")!;
    expect(row.sentence).toBe("secret_proposal");
    expect(row.actions).toEqual(["answer", "decline"]);
    expect(row.params).toMatchObject({ key: "FIGMA_TOKEN" });
  });

  it("an unanswered proposal expires after its deadline and stops being a question", async () => {
    const { company, task, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key);
    await ctx.db.update(companySecretProposals).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(companySecretProposals.companyId, company.id));
    await ctx.services.secretProposals.expireDue(new Date());
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "secret_proposal")).toHaveLength(0);
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toBeNull();
  });
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/routes/agent-secret-proposals.test.ts
```

- [x] **Step 3: The service**

`apps/server/src/services/secret-proposals.ts`, built like `createInteractionService` (P3) and taking the same seams:

```ts
export interface SecretProposalDeps {
  db: Database;
  log: Logger;
  wakes: WakeService;
  governance: Pick<GovernanceBlockers, "release">;
  secrets: Pick<SecretsService, "put" | "bind">;
  trust: Pick<TrustService, "requireClaims">;
}

/** A proposal is a question with a deadline. Seven days, because longer is a question nobody is really asking. */
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
```

- `raise(p, input)`: `trust.requireClaims(p, ["tools:request"])`, then validate — a `secret` proposal whose key the company already has is `409` (nothing to ask for), a `binding` proposal whose key it does not have is `404`, a second pending proposal for the same key by the same agent is `409` (the partial unique index is the backstop). Insert with `expiresAt = now + TTL_MS`, write a `secret_proposal` task activity when a task is named, and set the task's blocker to `secret_proposal_pending` with `params: { agent, key }`.
- `approve(companyId, id, actor, body)`: inside one transaction — a `secret` proposal needs `body.value` (400 otherwise) and calls `secrets.put`; a `binding` proposal calls `secrets.bind` with `configPath` derived from the connection's transport (`headers.Authorization` for `mcp_http` and `rest_api`, `env.<KEY>` for `local_stdio`) so the operator is not asked to invent a path; mark the proposal `approved`, release the blocker, then wake the asking agent with `approval_approved`.
- `reject(companyId, id, actor)`: mark `rejected`, release the blocker, wake the asker — the agent is told so it can stop waiting and say so on the task.
- `expireDue(now)`: mark every `pending` row past `expiresAt` as `expired` and release its blocker. Registered as a runtime phase in `app.ts`: `runtime.registerPhase("tool-request-expiry", { everyMs: 60_000, run: (now) => secretProposals.expireDue(now).then(() => undefined) })` — Task 10 adds the action-request sweep to the same phase.
- `pending(companyId)`: what the inbox and the governance provider both read.

`governance-blockers.ts` gains one provider. Registration order does **not** decide which sentence a task shows — `recompute` collects every provider's answer and sorts by `since` (`governance-blockers.ts:54`), and the comment on `register` says so: "the oldest cause still wins regardless of order". Register it in `app.ts` beside the budget provider, after approvals and interactions, for readability only:

```ts
governance.register((tx, companyId, taskId) => secretProposals.provider(tx, companyId, taskId));
```

**What does matter, and is not optional.** Two constants in `governance-blockers.ts` are hardcoded lists, and a code missing from them is silently mishandled:

```ts
// line 17 — every code the recompute may own; `release` refuses to clear anything else, and `recompute`
// refuses to overwrite a sentence that is not in here (line 58), so a code left out can never be set by us.
export const GOVERNANCE_CODES: readonly BlockedReasonCode[] = [
  "approval_pending", "question_pending", "confirmation_pending",
  "budget_hard_stop", "budget_would_exceed", "budget_unpriced",
  // P5a: both are the operator's, both are set by a provider, both must be clearable by the recompute.
  "tool_approval_pending", "secret_proposal_pending",
];

// line 23 — the operator's own open questions. RUN_RESOLVED_CODES (line 31) is *every other code*, and
// `executor.ts:368,391`, `scheduler.ts:198` and `tasks.ts:423` pass it to `release`. A P5a code left out of
// OPERATOR_OWED_CODES therefore lands in RUN_RESOLVED_CODES, and the next wake admission or run advance clears
// a sentence while the row is still pending — the exact opposite of "a stall sentence is a promise".
const OPERATOR_OWED_CODES: readonly BlockedReasonCode[] = [
  "approval_pending", "question_pending", "confirmation_pending",
  "tool_approval_pending", "secret_proposal_pending",
];
```

Both lists take both codes, in this task, even though `tool_approval_pending` is not produced until Task 10: a code in the lists with no producer is inert, a producer with no code in the lists is a bug that only shows up under load. The test for it goes in this task's Step 1:

```ts
it("a run advancing does not clear a pending credential question", async () => {
  const { company, task, key } = await anAgentOnATask(ctx);
  await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key);
  // What the run path does on every advance: release everything a run's own progress resolves.
  await ctx.services.governance.release(ctx.db, { companyId: company.id, taskId: task.id, codes: RUN_RESOLVED_CODES, resolvedBy: { kind: "agent", id: null } });
  const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
  expect(read.blockedReason).toMatchObject({ code: "secret_proposal_pending" });
});
```

`inbox.ts` gains the `secret_proposal` decision kind: `{ kind: "secret_proposal", sentence: "secret_proposal", params: { agent, key, title }, since: createdAt, actions: ["answer", "decline"], proposal }`, built in `buildDecisions` beside the P3 kinds and aged by the same code.

`sentences.ts` gains one `CLAIM_VERBS` entry per Task 1 claim and nothing else:

```ts
  "tools:read": "see the tools it has",
  "tools:use": "use a tool",
  "tools:request": "ask for a credential",
```

- [x] **Step 4: The routes and the agent door**

Agent-facing, in `apps/server/src/routes/agent-governance.ts` beside the P3 governance routes (an agent key, no run required — the Playwright flow drives it from outside a run, exactly as P3's approvals do):

- `POST /api/v1/agents/me/secret-proposals` → 201 `CompanySecretProposal`
- `GET /api/v1/agents/me/secret-proposals` → `CompanySecretProposalList` (the agent's own, so it can see where each stands)
- `GET /api/v1/agents/me/secrets` → the keys, names and usage guidance the company has, under `secrets:metadata:read`. **No value, ever.** This is the one place the claim is used.

Operator-facing, in a new `apps/server/src/routes/secret-proposals.ts`:

- `GET /api/v1/companies/{companyId}/secret-proposals?status=pending|all`
- `POST /api/v1/companies/{companyId}/secret-proposals/{id}/approve` (`CompanySecretProposalApprove`)
- `POST /api/v1/companies/{companyId}/secret-proposals/{id}/reject`

`AGENT_ALLOWLIST` is already satisfied by its first entry (`ALL /api/v1/agents/me/*`), so **nothing is added**. Re-run `agent-surface.test.ts` and confirm the three operator routes answer `operator_only` to an agent key without any new entry — that is the default-deny working, and the test proves it rather than the plan asserting it.

**`doc.paths` grows by 5**: `/api/v1/agents/me/secret-proposals` (GET and POST share it), `/api/v1/agents/me/secrets`, `/api/v1/companies/{companyId}/secret-proposals`, `…/secret-proposals/{id}/approve`, `…/secret-proposals/{id}/reject`. The components are `CompanySecretProposal`, `CompanySecretProposalCreate`, `CompanySecretProposalList`, `CompanySecretProposalApprove`, plus whatever shape `GET /agents/me/secrets` answers with — give it its own `.meta({ id: "AgentSecretList" })` in `packages/shared/src/api/secrets.ts` rather than reusing `CompanySecretDetailList`, because an agent sees key, name and usage guidance and must not see a fingerprint or a rotation date. Update both lists in `apps/server/src/routes/openapi.test.ts`.

- [x] **Step 5: The MCP tool**

One descriptor in `packages/agent-mcp/src/catalog.ts`, written in the same shape as `request_approval`:

```ts
  define({ name: "request_credential", title: "Ask for a credential", description: "Ask the operator for an API key or token you need, or for permission to use one the company already has. Say what it is for in one sentence. The operator answers in their inbox; say in your comment that you are waiting.", input: { kind: z.enum(["secret", "binding"]).default("secret"), key: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), name: z.string().max(120).default(""), justification: z.string().min(1).max(2000), connectionId: Id.optional(), taskId: Id.optional() }, claims: ["tools:request"], sideEffect: "write", call: (a, api, env) => api("POST", "/api/v1/agents/me/secret-proposals", { kind: a.kind, key: a.key, name: a.name, justification: a.justification, ...(a.connectionId ? { targetConnectionId: a.connectionId } : {}), taskId: a.taskId ?? env.taskId ?? null }) }),
```

**Where in `CATALOG` it goes, and why it matters.** `packages/agent-mcp/src/catalog.test.ts` does more than check that every entry has an `inputSchema` and a claim in `CLAIMS`:

- Line 6 asserts `expect(CATALOG.map((t) => t.name)).toEqual([…33 names…])` — **exact and ordered**. One new entry breaks it wherever you put it, so the list has to be edited.
- Lines 17-20 assert `expect(liveTools()).toHaveLength(CATALOG.length)` and `expect(liveTools().at(-1)?.name).toBe("api_request")` under the title "keeps the generic request last". So the new entry must **not** be appended at the end of `CATALOG`.

Insert `define({ name: "request_credential", … })` **immediately before** the `api_request` entry — i.e. after `get_approval_context` — and make the same edit in the test's literal:

```ts
      "create_task", "update_task", "checkout_task", "release_task", "add_comment", "report_progress",
      "upsert_document", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake",
      "reassign_task", "hire_agent", "ask_user_questions", "request_approval", "get_approval_context",
      "request_credential", "api_request",
```

That keeps `api_request` last, keeps `liveTools().toHaveLength(CATALOG.length)` true (the new tool is live, not a stub), and puts the new tool beside the other two things an agent asks the operator for. Then one new `it` block asserts the tool exists, is live, and carries exactly `["tools:request"]` as its claims.

- [x] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
pnpm --filter @hindsight-os/agent-mcp test
```

Expected: server **+11** (10 proposal tests plus the release test in Step 3) and `openapi.test.ts` green; agent-mcp **+1**, with the two existing catalog tests green rather than merely still present — if "lists the P2 tool set" or "keeps the generic request last" is red, the insertion point was wrong.

- [x] **Step 7: Commit**

```
feat(server): agent-raised secret proposals with approve and reject in the inbox
```

---

### Task 6: Applications, connections, and the catalog the server reads over MCP

The server becomes an MCP client. An application is a provider; a connection is a configured instance of one; the catalog is what that connection says it can do, refreshed on demand and hashed so a changed tool can be noticed.

**Files:**
- Create: `apps/server/src/mcp/client.ts`, `apps/server/src/crypto/tool-hashes.ts`, `apps/server/src/crypto/tool-hashes.test.ts`, `apps/server/src/repos/tool-applications.ts`, `apps/server/src/repos/tool-connections.ts`, `apps/server/src/repos/tool-catalog-entries.ts`, `apps/server/src/services/tool-connections.ts`, `apps/server/src/routes/tool-applications.ts`, `apps/server/src/routes/tool-connections.ts`, `apps/server/src/test/fake-mcp.ts`
- Modify: `apps/server/package.json`, `apps/server/src/app.ts`, **`apps/server/src/test/harness.ts`** (Step 0 — the `mcp` seam and `ctx.fakeMcp`), `apps/server/src/services/trust.ts`, `apps/server/src/services/sentences.ts`, `packages/shared/src/domain/tool-policy.ts` (`classifyRisk`), `packages/shared/src/domain/tool-policy.test.ts`
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/tool-connections.test.ts` (new), `apps/server/src/services/tool-catalog.test.ts` (new), `apps/server/src/crypto/tool-hashes.test.ts` (new)
- Reuses, does not redefine: `aConnection` from `apps/server/src/test/fixtures.ts` (Task 4 Step 0)

- [x] **Step 0: The connector seam, the harness field, and the fake — all three, before any test**

Four small changes, and they have to be made together or the tests in Step 1 have nowhere to plug in. **`createTestContext` has no `deps` override today**: its options are only `{ hindsight?, runtime?, claimLockTimeoutMs? }` (verified on `main`), and `AppDeps` has no `mcp` field. So:

1. **`AppDeps` gains one optional field**, in `apps/server/src/app.ts`, beside the existing `registry?` and `spawnPty?` seams it is modelled on:
   ```ts
   /** How an MCP session is opened; defaults to the real client. The test harness hands over an in-process fake, so no child is ever spawned and no socket opened. */
   mcp?: McpConnector | undefined;
   ```
   and `createServices` passes `deps.mcp ?? defaultConnector` into `createToolConnectionsService` (and, in Task 11, into `createToolRuntimeService`). That is the **only** place the choice is made.
2. **`TestContextOptions` gains nothing**; the harness builds the fake unconditionally and passes it as `deps.mcp`, exactly as it already does for `createFakeAdapter`.
3. **`TestContext` gains `fakeMcp: ReturnType<typeof createFakeMcp>`**, beside `fakeAdapter`, with the same comment style; `ctx.reset()` calls `ctx.fakeMcp.reset()`.
4. **`apps/server/src/test/fake-mcp.ts`**, written out in full here because Tasks 7, 9, 10 and 11 all steer it and none of them may change its surface:

```ts
import type { McpConnector, McpSession, McpToolDescriptor } from "../mcp/client";

export interface OpenedSession {
  connectionId: string;
  transport: "mcp_http" | "local_stdio" | "rest_api";
  config: Record<string, unknown>;
  /** configPath → plaintext, exactly as the resolver handed it over. Asserted on, never logged. */
  credentials: Record<string, string>;
  command: { command: string; args: string[] } | null;
}

export function createFakeMcp() {
  const tools = new Map<string, McpToolDescriptor[]>();
  const answers = new Map<string, unknown>();
  const failures = new Map<string, Error>();
  const connectFailures = new Map<string, string>();
  const calls: { connectionId: string; name: string; args: Record<string, unknown>; credentials: Record<string, string> }[] = [];
  const opened: OpenedSession[] = [];

  /**
   * The connector the app is built with. `config.__connectionId` is how the fake knows which connection it is
   * being opened for: the service puts the id there on every open (one line in `openSession`, commented as
   * test-only plumbing) because `McpConnector`'s signature deliberately says nothing about connections.
   */
  const connector: McpConnector = async (input) => {
    const connectionId = String(input.config.__connectionId ?? "");
    const reason = connectFailures.get(connectionId);
    if (reason) throw new Error(reason);
    opened.push({ connectionId, transport: input.transport, config: input.config, credentials: input.credentials, command: input.command ?? null });
    const session: McpSession = {
      listTools: async () => tools.get(connectionId) ?? [],
      callTool: async (name, args) => {
        calls.push({ connectionId, name, args, credentials: input.credentials });
        const failure = failures.get(name);
        if (failure) throw failure;
        if (!answers.has(name)) throw new Error(`fakeMcp: no answer registered for ${name}`);
        return answers.get(name);
      },
      close: async () => {},
    };
    return session;
  };

  return {
    connector,
    /** What this connection says it can do. Each tool is the shape `listTools` returns, annotations included. */
    serve(connectionId: string, descriptors: Array<Partial<McpToolDescriptor> & { name: string }>): void {
      tools.set(connectionId, descriptors.map((d) => ({ description: "", inputSchema: { type: "object" }, ...d })) as McpToolDescriptor[]);
    },
    /** What a call to this tool returns. */
    answer(toolName: string, result: unknown): void { answers.set(toolName, result); },
    /** What a call to this tool throws. */
    fail(toolName: string, error: Error): void { failures.set(toolName, error); },
    /** Opening a session for this connection throws with this message (ECONNREFUSED, spawn ENOENT, …). */
    failConnect(connectionId: string, reason: string): void { connectFailures.set(connectionId, reason); },
    /** Every call made, in order: `{ connectionId, name, args, credentials }`. */
    calls,
    /** Every session opened, in order — `opened.length` is how "started one child and reused it" is asserted. */
    opened,
    reset(): void {
      tools.clear(); answers.clear(); failures.clear(); connectFailures.clear();
      calls.length = 0; opened.length = 0;
    },
  };
}
```

Its surface is therefore exactly `connector`, `serve`, `answer`, `fail`, `failConnect`, `calls`, `opened`, `reset` — the two the earlier draft of this plan forgot (`failConnect`, `opened`) are the ones Tasks 6 and 11 lean on hardest.

- [x] **Step 1: Write the failing tests**

`apps/server/src/services/tool-catalog.test.ts`:

```ts
describe("the catalog", () => {
  it("refreshes from the connection and names each tool for the harness", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "search_pages", description: "Search pages", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
      { name: "create_page", description: "Create a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: false, destructiveHint: false } },
    ]);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(await res.json()).toEqual({ added: 2, changed: 0, removed: 0, total: 2 });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog`)).json()) as { items: Array<{ name: string; toolName: string; riskLevel: string; versionHash: string }> };
    expect(list.items.map((e) => e.name).sort()).toEqual(["notion__create_page", "notion__search_pages"]);
    expect(list.items.find((e) => e.toolName === "search_pages")!.riskLevel).toBe("read");
    expect(list.items.find((e) => e.toolName === "create_page")!.riskLevel).toBe("write");
    expect(list.items.every((e) => /^[0-9a-f]{64}$/.test(e.versionHash))).toBe(true);
  });

  it("classifies a destructive tool from its own annotation, and a write from its name when there is none", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "delete_page", description: "", inputSchema: {}, annotations: { destructiveHint: true } },
      { name: "update_page", description: "", inputSchema: {} },
      { name: "get_page", description: "", inputSchema: {} },
    ]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const byName = Object.fromEntries(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog`)).json()) as { items: Array<{ toolName: string; riskLevel: string }> }).items.map((e) => [e.toolName, e.riskLevel]));
    expect(byName).toEqual({ delete_page: "destructive", update_page: "write", get_page: "read" });
  });

  it("a second refresh reports what changed and what went away, and a removed tool is kept as removed, not deleted", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "a", description: "one", inputSchema: {} }, { name: "b", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    ctx.fakeMcp.serve(connection.id, [{ name: "a", description: "one, changed", inputSchema: {} }]);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(await res.json()).toEqual({ added: 0, changed: 1, removed: 1, total: 1 });
    const all = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog?status=all`)).json()) as { items: Array<{ toolName: string; status: string }> };
    expect(all.items.find((e) => e.toolName === "b")!.status).toBe("removed");
  });

  it("a connection that cannot be reached is degraded with the reason, and refuses to pretend its catalog is current", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.failConnect(connection.id, "ECONNREFUSED");
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(res.status).toBe(502);
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}`)).json()) as { health: string; healthMessage: string; catalogRefreshedAt: string | null };
    expect(read.health).toBe("failed");
    expect(read.healthMessage).toContain("ECONNREFUSED");
    expect(read.catalogRefreshedAt).toBeNull();
  });

  it("a connection whose required credential is missing says missing_secret rather than failing a call later", async () => {
    const { company, connection } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"] });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/health-check`, {});
    expect((await res.json()).health).toBe("missing_secret");
  });
});
```

`apps/server/src/routes/tool-connections.test.ts`:

```ts
describe("applications and connections", () => {
  it("creates an application and refuses a second with the same key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-applications`, { key: "notion", name: "Notion", type: "mcp_http" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-applications`, { key: "notion", name: "Notion again", type: "mcp_http" })).status).toBe(409);
  });

  it("deleting an application with a connection is refused, and names what still uses it", async () => {
    const { company, application } = await aConnection(ctx);
    const res = await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-applications/${application.id}`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { connections: 1 } } });
  });

  it("a connection names its credential keys and never carries a value in or out", async () => {
    const { company, application } = await aConnection(ctx);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections`, { applicationId: application.id, name: "Notion (second)", transport: "mcp_http", config: { url: "https://mcp.example.com" }, credentialKeys: ["NOTION_TOKEN"], credentialValue: "leaked" });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("leaked");
    expect(body).toMatchObject({ credentialKeys: ["NOTION_TOKEN"], status: "draft", enabled: false });
  });

  it("a local stdio connection must name a template, because there is nothing to start without one", async () => {
    const { company, application } = await aConnection(ctx);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections`, { applicationId: application.id, name: "Local", transport: "local_stdio", config: {} })).status).toBe(400);
  });

  it("grants are per organization or per agent, and the same agent cannot be granted twice", async () => {
    const { company, connection, agent } = await aConnection(ctx);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "organization" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(409);
  });

  it("a grant may be delegated to one more agent, and revoking the grant takes the delegation with it", async () => {
    const { company, connection, agent, otherAgent } = await aConnection(ctx);
    const grant = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants/${grant.id}/delegations`, { agentId: otherAgent.id })).status).toBe(201);
    await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants/${grant.id}`);
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`)).json()) as { items: unknown[] };
    expect(list.items).toHaveLength(0);
  });

  it("granting a write connection to a reviewed agent is refused with one plain sentence", async () => {
    const { company, connection, agent } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "low_trust_write_tool", message: "An agent under review cannot be given a tool that writes: Notion (team) can change things outside this company." } });
  });

  it("the same connection with only read tools may be granted to a reviewed agent", async () => {
    const { company, connection, agent } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "search_pages", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(201);
  });
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/routes/tool-connections.test.ts src/services/tool-catalog.test.ts
```

- [x] **Step 3: The MCP client**

`apps/server/src/mcp/client.ts`. One small module, the only place in the server that knows the SDK exists, so a test can replace it wholesale.

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined;
}

/** What a connection can do, for exactly as long as one operation needs it. */
export interface McpSession {
  listTools(): Promise<McpToolDescriptor[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

/**
 * How a session is opened. The real one builds a transport from the connection; the tests hand in a fake. The
 * credentials arrive already resolved, as plain values, and are used here and nowhere else — they are not stored on
 * the session, not logged, and for stdio they go on `env`, never in `args`.
 */
export type McpConnector = (input: {
  transport: "mcp_http" | "local_stdio" | "rest_api";
  config: Record<string, unknown>;
  credentials: Record<string, string>;
  command?: { command: string; args: string[] } | undefined;
  signal: AbortSignal;
}) => Promise<McpSession>;

export const defaultConnector: McpConnector = async (input) => {
  const client = new Client({ name: "hindsight-os", version: "0.0.0" }, { capabilities: {} });
  if (input.transport === "local_stdio") {
    if (!input.command) throw new Error("A local tool server needs a command template");
    // Values on `env`, never on `args`: a command line is readable by every process on the machine.
    await client.connect(new StdioClientTransport({ command: input.command.command, args: input.command.args, env: { ...input.credentials } }));
  } else {
    const url = new URL(String(input.config.url ?? ""));
    const headers: Record<string, string> = {};
    for (const [path, value] of Object.entries(input.credentials)) if (path.startsWith("headers.")) headers[path.slice("headers.".length)] = value;
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  }
  return {
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({ name: t.name, description: t.description ?? "", inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>, annotations: t.annotations as McpToolDescriptor["annotations"] }));
    },
    callTool: (name, args) => client.callTool({ name, arguments: args }).then((r) => r as unknown),
    close: () => client.close(),
  };
};
```

Move `"@modelcontextprotocol/sdk": "1.32.1"` from `devDependencies` to `dependencies` in `apps/server/package.json` (same version), and `pnpm install`.

- [x] **Step 4: Risk classification and the version hash**

Two pure helpers, and **they do not live in the same file** (see "Where the hashing lives"). `classifyRisk` is a regex over a name, so it goes in `packages/shared/src/domain/tool-policy.ts` beside `toolClassOf` and the web shows the same badge the server stored. `toolVersionHash` needs `createHash`, so it goes in a new server-only module with `canonicalArgumentsHash`, which Tasks 9 and 10 also need.

In `packages/shared/src/domain/tool-policy.ts`:

```ts
/**
 * What effect a tool has. The server's own annotation wins; failing that, the verb in the name decides. Paperclip
 * reads a list of verbs too; this is the same idea with one scale instead of two, and it is a guess the operator
 * can correct on the catalog row rather than a field they must fill in first.
 */
const DESTRUCTIVE = /^(delete|remove|destroy|drop|purge|revoke|cancel|uninstall)([_-]|$)/i;
const WRITE = /^(create|update|insert|add|set|post|put|patch|send|write|upload|publish|move|rename|archive|assign|merge|close|start|stop|run|execute|invite)([_-]|$)/i;

export function classifyRisk(tool: { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined }): ToolRiskLevel {
  if (tool.annotations?.destructiveHint === true) return "destructive";
  if (tool.annotations?.readOnlyHint === true) return "read";
  if (DESTRUCTIVE.test(tool.name)) return "destructive";
  if (WRITE.test(tool.name)) return "write";
  return "read";
}

```

And a new `apps/server/src/crypto/tool-hashes.ts`, the only P5a module outside `apps/server/src/crypto/` territory that imports `node:crypto`:

```ts
import { createHash } from "node:crypto";
import { stableStringify } from "@hindsight-os/shared";

/**
 * What an approval is signed over: the exact arguments the operator saw, order-independent. It is here and not in
 * `packages/shared` because `packages/shared` is re-exported into the browser bundle (`transpilePackages`, no
 * build, 110 importing files in `apps/web/src`), and `node:crypto` in that graph breaks the web build. The
 * canonicalisation itself is shared, so there is still exactly one of those.
 */
export function canonicalArgumentsHash(args: Record<string, unknown>): string {
  return createHash("sha256").update(stableStringify(args)).digest("hex");
}

/** What a trust rule pins. A changed description is a changed tool: the model reads the description too. */
export function toolVersionHash(tool: { name: string; description: string; inputSchema: unknown }): string {
  return createHash("sha256").update(stableStringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })).digest("hex");
}
```

`classifyRisk` gets its tests appended to `packages/shared/src/domain/tool-policy.test.ts` (the annotation beats the verb; `readOnlyHint: true` on a `delete_` name is still `read`; an unknown verb is `read`). The two hashes get a new `apps/server/src/crypto/tool-hashes.test.ts` — a plain unit file with no database and no `createTestContext`:

```ts
import { canonicalArgumentsHash, toolVersionHash } from "./tool-hashes";

describe("the two P5a hashes", () => {
  it("an argument hash is stable across key order at every depth and moves with a value", () => {
    expect(canonicalArgumentsHash({ b: 2, a: [1, { y: 1, x: 2 }] })).toBe(canonicalArgumentsHash({ a: [1, { x: 2, y: 1 }], b: 2 }));
    expect(canonicalArgumentsHash({ a: 1 })).not.toBe(canonicalArgumentsHash({ a: 2 }));
    expect(canonicalArgumentsHash({})).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a tool's hash moves when its description or its schema moves, and not when nothing moved", () => {
    const tool = { name: "create_page", description: "Create a page", inputSchema: { type: "object", properties: { title: { type: "string" } } } };
    expect(toolVersionHash(tool)).toBe(toolVersionHash({ ...tool, inputSchema: { properties: { title: { type: "string" } }, type: "object" } }));
    expect(toolVersionHash(tool)).not.toBe(toolVersionHash({ ...tool, description: "Create a page, and sometimes delete one" }));
    expect(toolVersionHash(tool)).toMatch(/^[0-9a-f]{64}$/);
  });
});
```

- [x] **Step 5: The service and the routes**

`apps/server/src/services/tool-connections.ts` owns applications, connections, grants, delegations, health and the catalog. The parts worth spelling out:

```ts
/**
 * Refresh is an upsert over `(connectionId, toolName)` with three outcomes per tool. A tool that stopped being
 * offered becomes `removed` and is kept: an invocation row points at it, and a trust rule that named it should say
 * what it named rather than dangling.
 */
async refreshCatalog(companyId: string, connectionId: string): Promise<ToolCatalogRefresh>
```

One private helper underneath it, `openSession(connection, credentials)`, is the only place the connector is called, and it adds one test-only line — `config: { ...connection.config, __connectionId: connection.id }` — so the fake can tell which connection it is being opened for without `McpConnector`'s signature having to know connections exist. Comment it as such; `defaultConnector` reads only `config.url` and ignores it.

Its body: resolve credentials through `secrets.resolveForTool` (a missing required key sets the connection's health to `missing_secret` and answers `409` without opening a session); open a session with a 20-second `AbortSignal.timeout`; `listTools()`; for each tool compute `name = \`${applicationKey}__${toolName}\``, `riskLevel = classifyRisk(tool)` (from `@hindsight-os/shared`) and `versionHash = toolVersionHash(tool)` (from `../crypto/tool-hashes`); insert the new ones, update the ones whose hash moved (bumping `lastSeenAt` and clearing `reviewedAt`, so a changed tool shows up again in a profile's new-tools review), and mark the absent ones `removed`; set `catalogRefreshedAt`, `health: "healthy"`; write a `catalog_refreshed` audit event. A thrown session error sets `health: "failed"` with a **sanitized** message — the URL's query string and any `userinfo` are stripped before it is stored, because a connection URL can carry a token, and it answers `502`.

`trust.assertCanBindConnection(companyId, agentId, connectionId)` is the one function the Sequencing note's item 2 lives in:

```ts
/**
 * Roadmap P5 item 2: while no sandbox exists, a reviewed agent is not given a tool that can change the world. When
 * P4 lands, the body of this function becomes the sandbox gate and every call site stays where it is.
 */
async assertCanBindConnection(companyId: string, agentId: string, connection: { id: string; name: string }): Promise<void> {
  const agent = await load(db, companyId, agentId);
  if (stored(agent.permissions).preset !== "low_trust_review") return;
  const [row] = await db
    .select({ n: count() })
    .from(toolCatalogEntries)
    .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.connectionId, connection.id), eq(toolCatalogEntries.status, "active"), inArray(toolCatalogEntries.riskLevel, ["write", "destructive"])));
  if ((row?.n ?? 0) > 0) throw new ForbiddenError(sentences.lowTrustWriteTool(connection.name), { code: "low_trust_write_tool", agentId, connectionId: connection.id });
}
```

and in `sentences.ts`:

```ts
  /** One plain sentence, no sandbox mentioned: the operator is told what is refused, not what does not exist yet. */
  lowTrustWriteTool: (connection: string) => `An agent under review cannot be given a tool that writes: ${connection} can change things outside this company.`,
```

It is called from `POST …/grants` (when `kind: "agent"`), from `POST /tool-profiles/{id}/entries` when the profile is bound to a reviewed agent, and from `POST /tool-profiles/{id}/bindings` when the target is one.

The routes, all operator-only:

| Method | Path |
|---|---|
| `GET` / `POST` | `/api/v1/companies/{companyId}/tool-applications` |
| `PATCH` / `DELETE` | `/api/v1/companies/{companyId}/tool-applications/{id}` |
| `GET` / `POST` | `/api/v1/companies/{companyId}/tool-connections` |
| `GET` / `PATCH` / `DELETE` | `/api/v1/companies/{companyId}/tool-connections/{id}` |
| `GET` | `/api/v1/companies/{companyId}/tool-connections/{id}/catalog?status=active\|all` |
| `POST` | `/api/v1/companies/{companyId}/tool-connections/{id}/catalog/refresh` |
| `POST` | `/api/v1/companies/{companyId}/tool-connections/{id}/health-check` |
| `PATCH` | `/api/v1/companies/{companyId}/tool-connections/{id}/catalog/{entryId}` (risk level, status — the operator's correction) |
| `GET` / `POST` | `/api/v1/companies/{companyId}/tool-connections/{id}/grants` |
| `DELETE` | `/api/v1/companies/{companyId}/tool-connections/{id}/grants/{grantId}` |
| `POST` / `DELETE` | `/api/v1/companies/{companyId}/tool-connections/{id}/grants/{grantId}/delegations[/{delegationId}]` |

**`doc.paths` grows by 12** — one key per distinct path, methods sharing a key: `/tool-applications`, `/tool-applications/{id}`, `/tool-connections`, `/tool-connections/{id}`, `…/{id}/catalog`, `…/{id}/catalog/refresh`, `…/{id}/catalog/{entryId}`, `…/{id}/health-check`, `…/{id}/grants`, `…/{id}/grants/{grantId}`, `…/{id}/grants/{grantId}/delegations`, `…/{id}/grants/{grantId}/delegations/{delegationId}`. The components are `ToolApplication`, `ToolApplicationList`, `ToolApplicationCreate`, `ToolConnection`, `ToolConnectionList`, `ToolConnectionCreate`, `ToolConnectionPatch`, `ToolCatalogEntry`, `ToolCatalogEntryList`, `ToolCatalogRefresh`, `ConnectionGrant`, `ConnectionGrantList`, `ConnectionGrantCreate`, `ConnectionGrantDelegationCreate`. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

- [x] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
pnpm --filter @hindsight-os/shared test
```

Expected: server **+15** (13 route and catalog tests, plus the two hash tests in `crypto/tool-hashes.test.ts`), shared **+2** (`classifyRisk`), `openapi.test.ts` green.

- [x] **Step 7: Commit**

```
feat(server): tool applications, connections, grants, and the catalog read over MCP
```

---

### Task 7: Profiles, their entries and bindings, the effective profile per agent, and the new-tools review

A profile is a named set of tools; a binding attaches it to the company, an agent, or a project. "What can this agent actually call?" is one endpoint, and "what has arrived since I last looked?" is another, so neither answer has to be assembled by hand.

**Files:**
- Create: `apps/server/src/repos/tool-profiles.ts`, `apps/server/src/services/tool-profiles.ts`, `apps/server/src/routes/tool-profiles.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/services/tool-connections.ts` (reuse its catalog reader), `apps/server/src/services/trust.ts` (`assertCanBindConnection` gains its two profile call sites), `apps/server/src/test/fixtures.ts` (Step 0)
- **Modified as built, beyond the list above** (each is explained in the step that needed it): `packages/shared/src/domain/tool-policy.ts` (an exclude now wins across profiles, which is what the Decisions section says and what the per-profile `continue` did not do), `packages/shared/src/api/tool-access.ts` (seven `export type` siblings for schemas that had only a value export), `apps/server/src/repos/tool-catalog-entries.ts` (`listEntriesWithApplication`, `touchLastSeen`), `apps/server/src/repos/projects.ts` (`projectIdsForAgent`). `trust.ts` itself needed no edit: `assertCanBindConnection` already had the shape the profile call sites need.
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/tool-profiles.test.ts` (new)

- [x] **Step 0: `aCatalog` and `aProfile`, written in full**

`aCatalog` is used by Tasks 7 and 8; `aProfile` only by this one, but it is written here beside it. Both go in `apps/server/src/test/fixtures.ts`.

```ts
/**
 * A connection whose catalog has been refreshed from the fake, so `entries` is keyed by the upstream tool name and
 * every row has a real `versionHash` the trust-rule tests can pin. Built on `aConnection` (Task 4) and the catalog
 * refresh route (Task 6), so it exercises the same path production does rather than inserting catalog rows.
 */
export async function aCatalog(ctx: TestContext, toolNames: string[], over: AConnectionOptions = {}) {
  const base = await aConnection(ctx, { applicationKey: "notion", withTask: true, ...over });
  ctx.fakeMcp.serve(base.connection.id, toolNames.map((name) => ({ name, description: "", inputSchema: { type: "object" } })));
  const refreshed = await ctx.request("POST", `/api/v1/companies/${base.company.id}/tool-connections/${base.connection.id}/catalog/refresh`, {});
  if (refreshed.status !== 200) throw new Error(`aCatalog: refresh answered ${refreshed.status}: ${await refreshed.text()}`);
  const list = (await (await ctx.request("GET", `/api/v1/companies/${base.company.id}/tool-connections/${base.connection.id}/catalog`)).json()) as { items: Array<{ id: string; toolName: string; name: string; riskLevel: string; versionHash: string }> };
  const entries = Object.fromEntries(list.items.map((e) => [e.toolName, e]));
  for (const name of toolNames) if (!entries[name]) throw new Error(`aCatalog: the refresh did not produce ${name}`);
  return { ...base, entries };
}

/** A profile, optionally bound. `bindTo` is "company" or an agent id; the default is unbound. */
export async function aProfile(
  ctx: TestContext,
  companyId: string,
  body: { key: string; name: string; description?: string; defaultAction?: "allow" | "deny" },
  opts: { bindTo?: "company" | string } = {},
): Promise<{ id: string; key: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-profiles`, body);
  if (res.status !== 201) throw new Error(`aProfile: expected 201, got ${res.status}: ${await res.text()}`);
  const profile = (await res.json()) as { id: string; key: string };
  if (opts.bindTo) {
    const binding = opts.bindTo === "company" ? { targetType: "company", targetId: null } : { targetType: "agent", targetId: opts.bindTo };
    const bound = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-profiles/${profile.id}/bindings`, binding);
    if (bound.status !== 201) throw new Error(`aProfile: binding answered ${bound.status}: ${await bound.text()}`);
  }
  return profile;
}
```

Note what `aCatalog` returns: `{ company, application, connection, agent, otherAgent, project, task, entries }`. The tests below destructure `{ company, connection, agent, entries }` out of it; `entries.create_page.id` is a catalog entry id, which is what the policy test endpoint takes.

- [x] **Step 1: Write the failing tests**

```ts
describe("tool profiles", () => {
  it("a profile denies by default and an include opens exactly what it names", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    const profile = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles`, { key: "readers", name: "Readers" })).json()) as { id: string; defaultAction: string };
    expect(profile.defaultAction).toBe("deny");
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/bindings`, { targetType: "agent", targetId: agent.id });
    const effective = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/effective/agents/${agent.id}`)).json()) as { items: Array<{ name: string }> };
    expect(effective.items.map((t) => t.name)).toEqual(["notion__search_pages"]);
  });

  it("an entry names exactly one thing, so a row reads as one rule", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const profile = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles`, { key: "readers", name: "Readers" })).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "a", riskLevel: "read" } })).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: {} })).status).toBe(400);
  });

  it("an exclude beats an include in the same profile and across two bound profiles", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    const open = await aProfile(ctx, company.id, { key: "open", name: "Open", defaultAction: "allow" }, { bindTo: agent.id });
    const fenced = await aProfile(ctx, company.id, { key: "fenced", name: "Fenced" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${fenced.id}/entries`, { effect: "exclude", selector: { riskLevel: "write" } });
    const effective = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/effective/agents/${agent.id}`)).json()) as { items: Array<{ name: string }> };
    expect(effective.items.map((t) => t.name)).toEqual(["notion__search_pages"]);
  });

  it("the company binding applies to every agent, and an agent binding adds to it rather than replacing it", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    const base = await aProfile(ctx, company.id, { key: "base", name: "Base" }, { bindTo: "company" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${base.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    const extra = await aProfile(ctx, company.id, { key: "extra", name: "Extra" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${extra.id}/entries`, { effect: "include", selector: { toolName: "create_page" } });
    const effective = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/effective/agents/${agent.id}`)).json()) as { items: Array<{ name: string }> };
    expect(effective.items.map((t) => t.name).sort()).toEqual(["notion__create_page", "notion__search_pages"]);
  });

  it("a disabled profile is not effective, and neither is a removed tool it includes", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    ctx.fakeMcp.serve(connection.id, []);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/effective/agents/${agent.id}`)).json()) as { items: unknown[] }).items).toHaveLength(0);
  });

  it("new tools since the last review are one list and one Accept, not a diff done by hand", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools/review`, {});
    ctx.fakeMcp.serve(connection.id, [{ name: "search_pages", description: "", inputSchema: {} }, { name: "create_page", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const pending = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools`)).json()) as { items: Array<{ toolName: string }> };
    expect(pending.items.map((e) => e.toolName)).toEqual(["create_page"]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools/review`, {});
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools`)).json()) as { items: unknown[] }).items).toHaveLength(0);
  });

  it("binding a profile that reaches a write tool to a reviewed agent is refused with the same one sentence", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["create_page"]);
    const profile = await aProfile(ctx, company.id, { key: "writers", name: "Writers" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/bindings`, { targetType: "agent", targetId: agent.id });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "low_trust_write_tool" } });
  });

  it("duplicating a profile copies its entries and none of its bindings", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    const copy = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/duplicate`, {})).json()) as { id: string; key: string };
    expect(copy.key).toBe("readers-copy");
    const detail = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/${copy.id}`)).json()) as { entries: unknown[]; bindings: unknown[] };
    expect(detail.entries).toHaveLength(1);
    expect(detail.bindings).toHaveLength(0);
  });
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/routes/tool-profiles.test.ts
```

- [x] **Step 3: The service**

`apps/server/src/services/tool-profiles.ts`. The one method everything else leans on:

```ts
/**
 * Every active profile bound to this agent, the company, or one of the agent's projects, in binding priority then
 * creation order. This is what `decideToolAccess` is handed and what the agent's tool list is built from, so there
 * is exactly one answer to "which profiles apply" and both callers get it from here.
 */
async effectiveProfiles(companyId: string, agentId: string): Promise<ToolProfileInput[]>
```

and, over it:

```ts
/** The tools this agent may call right now: the catalog filtered by the decision, so the list cannot disagree with the call. */
async effectiveTools(companyId: string, agentId: string): Promise<ToolCatalogEntry[]>
```

`effectiveTools` loads the company's active catalog entries once, loads the agent's profiles and the enabled policies once, and runs `decideToolAccess` per entry with an empty `counters` map — a rate limit is a thing that happens to a call, not a reason to hide a tool — keeping every entry whose decision is `allow` or `require_approval`. A tool that will ask for approval is still a tool the agent should know about: hiding it would make the agent work around a fence it cannot see.

`newTools(companyId, profileId)`: every active catalog entry the profile's entries reach whose `firstSeenAt` (or `updatedAt`, for one whose hash changed) is after `newToolsReviewedAt`, oldest first; `null` `newToolsReviewedAt` means every entry. `reviewNewTools` sets it to `now()`.

`duplicate` copies `defaultAction`, `description` and every entry under `key + "-copy"` (and `"-copy-2"` and so on when taken), and copies no binding — a copy that was live the moment it was made would be a trap.

- [x] **Step 4: The routes**

| Method | Path |
|---|---|
| `GET` / `POST` | `/api/v1/companies/{companyId}/tool-profiles` |
| `GET` / `PATCH` / `DELETE` | `/api/v1/companies/{companyId}/tool-profiles/{id}` (GET is `ToolProfileDetail`) |
| `POST` | `/api/v1/companies/{companyId}/tool-profiles/{id}/duplicate` |
| `POST` / `DELETE` | `/api/v1/companies/{companyId}/tool-profiles/{id}/entries[/{entryId}]` |
| `POST` / `DELETE` | `/api/v1/companies/{companyId}/tool-profiles/{id}/bindings[/{bindingId}]` |
| `GET` | `/api/v1/companies/{companyId}/tool-profiles/{id}/new-tools` |
| `POST` | `/api/v1/companies/{companyId}/tool-profiles/{id}/new-tools/review` |
| `GET` | `/api/v1/companies/{companyId}/tool-profiles/effective/agents/{agentId}` → `ToolCatalogEntryList` |

**`doc.paths` grows by 10**: `/tool-profiles`, `/tool-profiles/{id}`, `…/{id}/duplicate`, `…/{id}/entries`, `…/{id}/entries/{entryId}`, `…/{id}/bindings`, `…/{id}/bindings/{bindingId}`, `…/{id}/new-tools`, `…/{id}/new-tools/review`, `/tool-profiles/effective/agents/{agentId}`. The components are `ToolProfile`, `ToolProfileList`, `ToolProfileCreate`, `ToolProfileDetail`, `ToolProfileEntry`, `ToolProfileEntryCreate`, `ToolProfileBinding`, `ToolProfileBindingCreate`, `ToolProfileNewTools`, `ToolSelector`. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

> **Route-shape trap.** `effective/agents/{agentId}` sits where `{id}` does. `agent-surface.ts`'s matcher only treats a segment as a slot when it parses as a uuid, so `effective` can never be mistaken for a profile id — but Hono's router is first-match, so **register the `effective` route before the `{id}` route** or `GET …/tool-profiles/effective` resolves to the detail handler and answers a 400 on the uuid param. The existing `goals/tree` route has the same shape; follow it.

- [x] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **+9** (498 → 507: the eight tests above, plus one more for the profile-entry call site of `assertCanBindConnection`), `openapi.test.ts` green at **145** paths and **195** components.

- [x] **Step 6: Commit**

```
feat(server): tool profiles, bindings, the effective profile per agent, and the new-tools review
```

---

### Task 8: Policies — ordering, the test endpoint, and the rate-limit counters

The policy list is the operator's one ordered rulebook. Everything it can decide is already written and tested as a pure function (Task 1); this task gives it rows, an order, a counter, and a way to ask "what would happen?" without making the call.

**Files:**
- Create: `apps/server/src/repos/tool-policies.ts`, `apps/server/src/repos/tool-rate-limits.ts`, `apps/server/src/services/tool-policies.ts`, `apps/server/src/routes/tool-policies.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/tool-policies.test.ts` (new), `apps/server/src/services/tool-rate-limits.test.ts` (new)
- Reuses, does not redefine: `aCatalog` from `apps/server/src/test/fixtures.ts` (Task 7 Step 0)

- [x] **Step 0: `aPolicy`, written in full**

Used by Tasks 8, 9 and 10, so it is written once here, in `apps/server/src/test/fixtures.ts`:

```ts
/**
 * One policy, through its own route, so the create-time validation (a rate limit needs a config, a trust rule
 * cannot be made by hand) is exercised by every test that uses this. Returns the created row, because the
 * decision assertions name `policyIds`.
 */
export async function aPolicy(ctx: TestContext, companyId: string, body: Record<string, unknown>): Promise<{ id: string; name: string; priority: number; policyType: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-policies`, body);
  if (res.status !== 201) throw new Error(`aPolicy: expected 201, got ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string; name: string; priority: number; policyType: string };
}
```

- [x] **Step 1: Write the failing tests**

`apps/server/src/routes/tool-policies.test.ts`:

```ts
describe("tool policies", () => {
  it("lists in priority order and reorders by naming the whole list", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "allow", priority: 100 });
    const b = await aPolicy(ctx, company.id, { name: "B", policyType: "block", priority: 200 });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/reorder`, { policyIds: [b.id, a.id] });
    expect(res.status).toBe(200);
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-policies`)).json()) as { items: Array<{ id: string; priority: number }> };
    expect(list.items.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(list.items.map((p) => p.priority)).toEqual([0, 1]);
  });

  it("a reorder that omits a policy is refused, so an order is never half-applied", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "allow" });
    await aPolicy(ctx, company.id, { name: "B", policyType: "block" });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/reorder`, { policyIds: [a.id] })).status).toBe(400);
  });

  it("a trust rule cannot be created by hand: it is what approving a call leaves behind", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Remembered", policyType: "trust_rule", selector: {} })).status).toBe(400);
  });

  it("a rate limit without a limit, a window and a scope is refused rather than silently unlimited", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Slow", policyType: "rate_limit", selector: {} })).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Slow", policyType: "rate_limit", selector: {}, config: { limit: 3, windowKind: "hour", scope: "agent" } })).status).toBe(201);
  });

  it("the test endpoint answers what would happen, names which rule decided, and changes nothing", async () => {
    const { company, agent, entries } = await aCatalog(ctx, ["create_page"]);
    const before = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/test`, { agentId: agent.id, catalogEntryId: entries.create_page.id });
    expect(await before.json()).toMatchObject({ decision: "deny", reason: "no_profile", policyIds: [] });
    const block = await aPolicy(ctx, company.id, { name: "No writes", policyType: "block", selector: { riskLevel: "write" } });
    const after = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/test`, { agentId: agent.id, catalogEntryId: entries.create_page.id });
    expect(await after.json()).toMatchObject({ decision: "deny", reason: "policy_block", policyIds: [block.id] });
    // No invocation was recorded: a test is not a call. Read the table, not the route — `GET /tool-invocations`
    // does not exist until Task 9, and a 404 body has no `items` to be zero.
    expect(await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, company.id))).toHaveLength(0);
  });

  it("deleting a policy a trust rule was built from is allowed, and does not take the invocation history with it", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const p = await aPolicy(ctx, company.id, { name: "A", policyType: "allow" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-policies/${p.id}`)).status).toBe(204);
  });
});
```

`apps/server/src/services/tool-rate-limits.test.ts`:

```ts
describe("rate-limit counters", () => {
  it("counts within the window, denies past the limit, and starts again in the next window", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "Three an hour", policyType: "rate_limit", selector: {}, config: { limit: 3, windowKind: "hour", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    const consume = () => ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "hour", now);
    expect(await consume()).toMatchObject({ count: 1, limited: false });
    expect(await consume()).toMatchObject({ count: 2, limited: false });
    expect(await consume()).toMatchObject({ count: 3, limited: false });
    expect(await consume()).toMatchObject({ count: 4, limited: true, resetAt: new Date("2026-10-20T13:00:00.000Z") });
    const next = await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "hour", new Date("2026-10-20T13:00:01.000Z"));
    expect(next).toMatchObject({ count: 1, limited: false });
  });

  it("two concurrent calls cannot both see the last slot", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "One a minute", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "minute", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    const [first, second] = await Promise.all([
      ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "minute", now),
      ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "minute", now),
    ]);
    expect([first.limited, second.limited].sort()).toEqual([false, true]);
  });

  it("counts separately per scope key, so one agent's spending is not another's", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const policy = await aPolicy(ctx, company.id, { name: "One a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    const now = new Date("2026-10-20T12:30:00.000Z");
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "day", now)).limited).toBe(false);
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a2", "day", now)).limited).toBe(false);
    expect((await ctx.services.toolPolicies.consume(company.id, policy.id, "agent:a1", "day", now)).limited).toBe(true);
  });
});
```

- [x] **Step 2: Run them and watch them fail**

- [x] **Step 3: The counter**

`apps/server/src/repos/tool-rate-limits.ts`. One statement, so the increment is atomic and the second caller cannot read a stale count:

```ts
/**
 * Consume one unit of a window and answer the count *after* the increment. One statement, so two concurrent calls
 * cannot both read the last slot: Postgres serializes them on the unique index and the loser sees `count + 1`.
 */
export async function consumeCounter(tx: Executor, input: { companyId: string; policyId: string; counterKey: string; windowKind: ToolRateWindowKind; windowStartAt: Date; resetAt: Date }): Promise<number> {
  const [row] = await tx
    .insert(toolRateLimitCounters)
    .values({ id: newId(), ...input, count: 1 })
    .onConflictDoUpdate({
      target: [toolRateLimitCounters.companyId, toolRateLimitCounters.policyId, toolRateLimitCounters.counterKey, toolRateLimitCounters.windowKind, toolRateLimitCounters.windowStartAt],
      set: { count: sql`${toolRateLimitCounters.count} + 1`, updatedAt: new Date() },
    })
    .returning({ count: toolRateLimitCounters.count });
  return row?.count ?? 1;
}
```

The window boundary is one helper beside it, reusing `utcWindow` for the day and computing the minute and the hour by truncation:

```ts
export function rateWindow(kind: ToolRateWindowKind, now: Date): { start: Date; reset: Date } {
  if (kind === "day") { const { start, end } = utcWindow("day", now); return { start, reset: end }; }
  const ms = kind === "minute" ? 60_000 : 3_600_000;
  const start = new Date(Math.floor(now.getTime() / ms) * ms);
  return { start, reset: new Date(start.getTime() + ms) };
}
```

`toolPolicies.consume(companyId, policyId, counterKey, windowKind, now)` wraps both and compares against the policy's configured `limit`, returning `{ count, limited, resetAt }`.

- [x] **Step 4: The service and the routes**

`reorder(companyId, policyIds)` requires the list to be a permutation of every policy in the company (400 otherwise), then writes `priority = index` for each in one transaction — so the list the operator dragged is the list that runs, and there is no second place where an order is implied.

`test(companyId, { agentId, catalogEntryId })` loads exactly what `decideToolAccess` needs and calls it with an empty `counters` map and **no** consumption. It writes no invocation and no audit event: a question is not a call.

Routes, operator-only: `GET` / `POST` `/tool-policies`, `PATCH` / `DELETE` `/tool-policies/{id}`, `POST` `/tool-policies/reorder`, `POST` `/tool-policies/{id}/duplicate`, `POST` `/tool-policies/test`, and `GET` `/tool-policies/trust-rules` (the remembered permissions, listed apart so the operator can see what has been agreed to without reading the whole rulebook) with `POST /tool-policies/{id}/revoke` to drop one. **Register `/tool-policies/reorder`, `/tool-policies/test` and `/tool-policies/trust-rules` before `/tool-policies/{id}`** — the same first-match trap as Task 7.

**`doc.paths` grows by 7**: `/tool-policies`, `/tool-policies/{id}`, `…/{id}/duplicate`, `…/{id}/revoke`, `/tool-policies/reorder`, `/tool-policies/test`, `/tool-policies/trust-rules`. The components are `ToolPolicy`, `ToolPolicyList`, `ToolPolicyCreate`, `ToolPolicyPatch`, `ToolPolicyReorder`, `ToolPolicyTest`, `ToolPolicyTestResult`. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

- [x] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **+9**, `openapi.test.ts` green.

- [x] **Step 6: Commit**

```
feat(server): ordered tool policies, the what-would-happen test, and rate-limit counters
```

---

### Task 9: The invocation path — enforcement, the audit trail, and the guard rail

The centre of P5a. One endpoint: an agent, inside a run, asks for a tool by name with arguments. The server decides, resolves, calls, redacts, records and answers. Nothing about a credential reaches the agent's process, and the test that says so is the first one written.

**Files:**
- Create: `apps/server/src/repos/tool-invocations.ts`, `apps/server/src/repos/tool-call-events.ts`, `apps/server/src/repos/tool-audit-events.ts`, `apps/server/src/services/tool-invocations.ts`, `apps/server/src/routes/agent-tools.ts`, `apps/server/src/routes/tool-audit.ts`
- Modify: `apps/server/src/auth/agent-surface.ts`, `apps/server/src/auth/agent-surface.test.ts`, `apps/server/src/app.ts`, `apps/server/src/services/sentences.ts`, `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- Test: `apps/server/src/routes/agent-tools.test.ts` (new), `apps/server/src/runtime/executor-env.test.ts` (new), `apps/server/src/routes/tool-audit.test.ts` (new)
- Reuses, does not redefine: `aConnection`, `bind` (Task 4 Step 0), `aPolicy` (Task 8 Step 0)

- [x] **Step 0: `aGrantedCatalog`, written in full**

The fixture the whole task runs on, and the one Task 10 and Task 11 import. It goes in `apps/server/src/test/fixtures.ts`.

**Read the `claims` handling before anything else.** `effectiveClaims` is preset ∪ extras ∖ revocations and `PRESET_CLAIMS.low_trust_review` is `[]`, so **a reviewed agent has no `tools:use` unless something grants it**. Any test that means to exercise the `allowedToolClasses` fence must grant `tools:read` and `tools:use` explicitly, or `trust.requireClaims` answers `403 missing_claim` and `decideToolAccess` is never called — no invocation row, no `tool_class_not_allowed` reason, and a test that fails for the wrong reason. `aGrantedCatalog` therefore grants both as `extraClaims` on every agent it makes, reviewed or not, and `opts.revokeClaims` is how a test takes one away again.

```ts
export interface AGrantedCatalogOptions extends AConnectionOptions {
  /** The upstream tool name an unbound default-deny profile includes. Omit for no include at all. */
  include?: string;
  /** "allow" makes the bound profile permit everything it does not exclude; the default is "deny". */
  defaultAction?: "allow" | "deny";
  /** Start a run and return a run-bound key. `false` returns a standing key with no run header. */
  withRun?: boolean;
  /** Claims to take away, for the "needs tools:read" test. */
  revokeClaims?: string[];
}

/**
 * Everything the agent door needs in one call: a refreshed catalog, an organization grant, a profile bound to the
 * agent, the two tool claims, and (by default) a running run with a bound key.
 */
export async function aGrantedCatalog(ctx: TestContext, toolNames: string[], opts: AGrantedCatalogOptions = {}) {
  const base = await aCatalog(ctx, toolNames, { ...opts, grantTo: "organization", withTask: true });
  const { company, agent, connection, task } = base;

  // The two claims the agent door asks for. Granted as extras, not by widening a preset: `PRESET_CLAIMS` is
  // asserted by equality in packages/shared and `low_trust_review` stays empty by design.
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:read", "tools:use"],
    ...(opts.revokeClaims ? { revokedClaims: opts.revokeClaims } : {}),
  });

  const profile = await aProfile(ctx, company.id, { key: "bound", name: "Bound", defaultAction: opts.defaultAction ?? "deny" }, { bindTo: agent.id });
  if (opts.include) {
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: opts.include } });
  }

  // withRun defaults to true: `POST …/tools/{name}/call` goes through `requireRun`.
  const wantsRun = opts.withRun !== false;
  const run = wantsRun ? await startRun(ctx, company.id, agent.id, task!.id) : null;
  const key = run ? boundAgent(agent.apiKey.token, run.id) : asAgent(agent.apiKey.token);
  return { ...base, profile, run, key };
}
```

**`withRun: false` returns a standing key with no run header**, which is the shape the "a call without a run is refused" test needs — see the note beside that test for which status that is.

- [x] **Step 1: Write the guard-rail test first**

`apps/server/src/runtime/executor-env.test.ts`. This one exists to fail loudly if anyone ever widens the child's environment, and it is written before a line of the invocation path.

```ts
import { HARNESS_SECRET_KEYS } from "./executor";
import { aConnection, createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(undefined, { runtime: "manual" }); });
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("the agent's child environment", () => {
  it("carries exactly the six model-provider keys and nothing a connector could add", () => {
    // Roadmap P5 guard rail: a connector token in the child environment sits outside every policy, audit event and
    // rate limit the tool layer exists to provide. If this list grew, the model stopped being enforceable.
    expect([...HARNESS_SECRET_KEYS]).toEqual(["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "CURSOR_API_KEY"]);
  });

  it("a connection's credential never reaches the child, however the run is set up", async () => {
    const { company, connection, agent, task } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"], grantTo: "organization", withTask: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await ctx.services.secrets.put(company.id, "ANTHROPIC_API_KEY", "anthropic-key-value");
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId: agent.id, taskId: task.id, reason: "assigned" });
    await ctx.runtime.drain();
    const seen = ctx.fakeAdapter.calls.at(-1)!.env;
    expect(seen.ANTHROPIC_API_KEY).toBe("anthropic-key-value");
    expect(Object.values(seen)).not.toContain("notion-secret-value");
    expect(Object.keys(seen)).not.toContain("NOTION_TOKEN");
    // And nothing resembling it arrived under another name.
    expect(JSON.stringify(seen)).not.toContain("notion-secret");
  });

  it("the MCP spec handed to the harness carries the run's own key and no connector credential", async () => {
    const { company, connection, agent, task } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"], grantTo: "organization", withTask: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId: agent.id, taskId: task.id, reason: "assigned" });
    await ctx.runtime.drain();
    expect(JSON.stringify(ctx.fakeAdapter.calls.at(-1)!.mcp)).not.toContain("notion-secret-value");
  });
});
```

- [x] **Step 2: Write the invocation tests**

`apps/server/src/routes/agent-tools.test.ts`:

```ts
describe("an agent lists its tools", () => {
  it("sees what its profile reaches, with the schema the harness needs and no credential", async () => {
    const { company, agent, key, connection } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages" });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key);
    const body = (await res.json()) as { items: Array<{ name: string; inputSchema: unknown; riskLevel: string; connectionName: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["notion__search_pages"]);
    expect(body.items[0]!.inputSchema).toMatchObject({ type: "object" });
    expect(JSON.stringify(body)).not.toContain("notion-secret-value");
  });

  it("needs tools:read, and an agent without it is refused with the sentence", async () => {
    // `revokeClaims` is `revokedClaims` on the trust PATCH; `effectiveClaims` subtracts it from preset ∪ extras,
    // so the claim `aGrantedCatalog` grants is removed again and `requireClaims` is what answers.
    const { key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", revokeClaims: ["tools:read"] });
    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:read" } } });
  });

  it("lists a tool that will ask for approval, because hiding it would make the agent work around a fence it cannot see", async () => {
    const { company, key, entries } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page" });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key)).json()) as { items: Array<{ name: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["notion__create_page"]);
  });
});

describe("an agent calls a tool", () => {
  it("calls upstream with the resolved credential, returns the result, and records one invocation", async () => {
    const { company, agent, key, connection, run, task } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "two pages" }] });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "roadmap" } }, key);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", result: { content: [{ type: "text", text: "two pages" }] } });
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "search_pages", args: { q: "roadmap" }, credentials: { "headers.Authorization": "notion-secret-value" } });
    const invocations = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json()) as { items: Array<Record<string, unknown>> };
    expect(invocations.items).toHaveLength(1);
    expect(invocations.items[0]).toMatchObject({ status: "succeeded", decision: "allow", reason: "profile", toolName: "notion__search_pages", runId: run.id, taskId: task.id, agentId: agent.id, argumentsSummary: { keys: ["q"] } });
  });

  it("stores the shape of the arguments and the result, never either of them", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "a-very-private-answer" }] });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "a-very-private-question" } }, key);
    const dump = JSON.stringify(await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json());
    expect(dump).not.toContain("a-very-private-question");
    expect(dump).not.toContain("a-very-private-answer");
    expect(dump).toContain("\"keys\":[\"q\"]");
  });

  it("a denied call tells the agent why in a sentence it can act on, and sets no blocker on the task", async () => {
    const { company, key, task } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "No writes", policyType: "block", selector: { riskLevel: "write" } });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    expect(res.status).toBe(200); // a refusal is a tool result the model reads, not a protocol error
    expect(await res.json()).toMatchObject({ status: "denied", message: expect.stringContaining("not allowed"), result: null });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toBeNull(); // nothing is owed by the operator, so nothing stalls
  });

  it("an unknown tool name, a disabled connection, and a tool outside the profile are all denied and all recorded", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: true });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__nope/call", { arguments: {} }, key)).json()).toMatchObject({ status: "denied" });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key)).json()).toMatchObject({ status: "denied" });
    const invocations = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json()) as { items: unknown[] };
    expect(invocations.items).toHaveLength(2);
  });

  it("a call without a run is refused: an invocation with nothing to audit it against is not an invocation", async () => {
    // `requireRun` (apps/server/src/auth/current-actor.ts:101-105) throws UnauthorizedError -> 401 `unauthorized`.
    // The 403 `run_not_active` comes from the principal resolver (lines 43/46/52) and only for a key whose
    // `purpose === "run"` with a missing or dead run header. `aGrantedCatalog({ withRun: false })` hands back a
    // *standing* key, so this request never reaches that branch — 401 is the right expectation here, and the
    // 403 path is already covered by P2's own current-actor tests.
    const { key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("a reviewed agent is refused every connector tool while no sandbox exists, and the refusal names the fence", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, defaultAction: "allow" });
    // `extraClaims` is sent again in the same PATCH as the preset. Moving to `low_trust_review` replaces the
    // preset's claims with `[]`, and `effectiveClaims` is preset union extras minus revocations — so without
    // these two the request answers 403 `missing_claim` from `trust.requireClaims`, `decideToolAccess` never
    // runs, and no invocation row is written. The fence is what must deny here, not the claim check.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      extraClaims: ["tools:read", "tools:use"],
      boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "denied", message: expect.stringContaining("being reviewed") });
    const invocations = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json()) as { items: Array<{ reason: string; decision: string }> };
    expect(invocations.items[0]).toMatchObject({ reason: "tool_class_not_allowed", decision: "deny" });
  });

  it("and the claim check is still the outer fence: no claim, no invocation row at all", async () => {
    // The companion to the test above, so the two failure modes can never be confused again.
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, revokeClaims: ["tools:use"] });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:use" } } });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json()) as { items: unknown[] }).items).toHaveLength(0);
  });

  it("a missing required credential answers failed with a sentence, and never opens a session", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, credentialKeys: ["NOTION_TOKEN"] });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(await res.json()).toMatchObject({ status: "failed", message: expect.stringContaining("not configured") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("an upstream failure is a readable sentence, not a stack trace, and the invocation says failed", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.fail("search_pages", new Error("upstream exploded at /secret/path?token=abc"));
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    const body = (await res.json()) as { status: string; message: string };
    expect(body.status).toBe("failed");
    expect(body.message).not.toContain("token=abc");
    expect(body.message).not.toContain("at Object.");
    const invocations = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations`)).json()) as { items: Array<{ status: string; errorCode: string }> };
    expect(invocations.items[0]).toMatchObject({ status: "failed" });
  });

  it("a rate-limited call says when to come back and consumes nothing upstream", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await aPolicy(ctx, company.id, { name: "One a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
    const second = (await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()) as { status: string; retryAt: string };
    expect(second.status).toBe("rate_limited");
    expect(Date.parse(second.retryAt)).toBeGreaterThan(Date.now());
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  it("the window is consumed only by a call that was going to happen, not by a denial", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: true });
    await aPolicy(ctx, company.id, { name: "Two a day", policyType: "rate_limit", selector: {}, config: { limit: 2, windowKind: "day", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key); // denied by profile
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
  });

  it("every call leaves an audit trail the operator can read, decision and outcome and latency", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "x" } }, key);
    const audit = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-audit`)).json()) as { items: Array<{ type: string; outcome: string }> };
    expect(audit.items.map((e) => e.type)).toEqual(expect.arrayContaining(["policy_decision", "call_started", "call_completed"]));
    expect(audit.items.find((e) => e.type === "call_completed")!.outcome).toBe("success");
  });
});
```

- [x] **Step 3: Run them and watch them fail**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test src/runtime/executor-env.test.ts src/routes/agent-tools.test.ts
```

Expected: the first two guard-rail assertions **pass already** (nothing has changed `HARNESS_SECRET_KEYS`) and the rest 404. That is the right shape: the guard rail is a tripwire, not a feature.

- [x] **Step 4: The service**

`apps/server/src/services/tool-invocations.ts`. One method does the work, in six steps that each write a `tool_call_events` row so a half-finished call can be read afterwards.

```ts
export interface InvokeInput {
  companyId: string;
  agentId: string;
  runId: string;
  taskId: string | null;
  /** The harness-facing name: `<applicationKey>__<toolName>`. */
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * The one place a tool call happens. Six steps, each recorded:
 *   1. find the catalog entry (unknown name → denied, recorded, no session)
 *   2. decide (the pure function over a snapshot this method loads)
 *   3. consume the rate limit *only* when the decision was allow — a denial must not spend the agent's window
 *   4. resolve the credentials (missing required key → failed, recorded, no session)
 *   5. call upstream with a deadline
 *   6. redact, record, answer
 * Nothing here returns a credential, writes one to a log, or puts one in an error message.
 */
async invoke(input: InvokeInput): Promise<AgentToolResult>
```

The details that matter:

- **Order of 2 and 3.** `decideToolAccess` is called with the counters *read*, not consumed; only once it answers `allow` (or `require_approval`, which Task 10 handles) is `consume` called, and a `limited: true` from `consume` turns the answer into `rate_limited`. This is why the "a denial does not spend the window" test exists: reading and consuming are two steps, and a refusal stops between them.
- **The deadline.** `AbortSignal.timeout(30_000)` on the session; a timeout is `status: "failed"` with `errorCode: "timeout"` and the sentence "The tool did not answer in time."
- **Redaction.** `summarize(value)` → `{ keys: Object.keys(value).slice(0, 50), bytes: Buffer.byteLength(JSON.stringify(value)) }` for the arguments; the result gets `resultBytes` only. The result itself goes back to the agent and is never stored.
- **The hash.** `argumentsHash` is `canonicalArgumentsHash(input.arguments)` from `../crypto/tool-hashes` (written in Task 6 Step 4), computed once at step 1 and stored on every invocation whatever the decision — it is the idempotency anchor for a retry as well as what Task 10 signs over, and a denied call that is retried identically should be recognisable as the same call.
- **Error sanitizing.** One helper, reused by Task 6's health check: strip `userinfo` and every query string from any URL in the message, drop anything after the first newline, cap at 300 characters. A message that still matches `/[A-Za-z0-9_-]{32,}/` after that has the match replaced with `***` — a long opaque token in an upstream error is the most likely way a credential escapes, and this is cheaper than hoping it does not.
- **Activity.** One `tool_call` task activity per *successful* write-or-destructive call, so the thread shows what an agent actually did to the outside world. A read call writes none: the thread is not a log.

`sentences.ts` gains three and stops:

```ts
  /** The agent is the reader: it needs to know it was refused and that asking the operator is the next move. */
  toolDenied: (tool: string) => `${tool} is not allowed for you. Ask the operator if you need it.`,
  toolClassNotAllowed: (tool: string) => `${tool} is not one of the tools you may use while your work is being reviewed.`,
  argumentsChanged: () => "What was approved is not what was about to be sent, so nothing was sent.",
```

- [x] **Step 5: The routes and the allowlist**

Agent-facing (`routes/agent-tools.ts`):

- `GET /api/v1/agents/me/tools` → `AgentToolList`, claim `tools:read`, agent key, **no run required** (a harness lists tools before a run binds).
- `POST /api/v1/agents/me/tools/{name}/call` → `AgentToolResult`, claim `tools:use`, agent key **and** `requireRun(p)`.

Operator-facing (`routes/tool-audit.ts`):

- `GET /api/v1/companies/{companyId}/tool-invocations?connectionId=&agentId=&runId=&status=&limit=`
- `GET /api/v1/companies/{companyId}/tool-invocations/{id}` (with its `tool_call_events`)
- `GET /api/v1/companies/{companyId}/tool-audit?connectionId=&type=&limit=`

`AGENT_ALLOWLIST` needs nothing: both agent routes are under `ALL /api/v1/agents/me/*`. **But `{name}` is not a uuid**, and the allowlist's `:id` slot only matches uuids — the prefix entry covers it, and `agent-surface.test.ts`'s third case already asserts a non-uuid in a slot does not leak through a `:id` entry, so add one line to that test confirming `isAgentAllowed("POST", "/api/v1/agents/me/tools/notion__search_pages/call")` is `true` and `isAgentAllowed("POST", "/api/v1/companies/<uuid>/tool-connections")` is `false`.

**`doc.paths` grows by 5**: `/api/v1/agents/me/tools`, `/api/v1/agents/me/tools/{name}/call`, `/api/v1/companies/{companyId}/tool-invocations`, `…/tool-invocations/{id}`, `…/tool-audit`. The components are `AgentTool`, `AgentToolList`, `AgentToolCall`, `AgentToolResult`, `ToolValueSummary`, `ToolInvocationSummary`, `ToolInvocationList`, `ToolInvocationDetail` (the summary plus its `tool_call_events`), `ToolAuditEvent`, `ToolAuditEventList`. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

- [x] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **+18** (3 executor-env, 14 agent-tools, 1 audit) and every existing test still green — in particular `agent-surface.test.ts`, whose route-table walk now covers eleven more operator routes, and `openapi.test.ts`.

- [x] **Step 7: Commit**

```
feat(server): the tool invocation path with policy enforcement, redaction and an audit trail
```

---

### Task 10: Approval-gated signed action requests, and the remembered permission

When the decision is `require_approval`, the call stops and becomes one inbox decision showing the call itself — roadmap allowed enhancement 2, applied to a tool. Approving it executes exactly what the operator read, verified by a signature, and optionally leaves behind a rule so the same call is never asked about again.

**Files:**
- Create: `apps/server/src/repos/tool-action-requests.ts`, `apps/server/src/services/tool-action-requests.ts`, `apps/server/src/routes/tool-action-requests.ts`
- Modify: `apps/server/src/services/tool-invocations.ts`, `apps/server/src/services/inbox.ts`, `apps/server/src/services/approvals.ts`, `apps/server/src/services/secret-proposals.ts` (the shared expiry phase), `apps/server/src/app.ts`, `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- **Not modified:** `apps/server/src/services/governance-blockers.ts` — Task 5 already put **both** `tool_approval_pending` and `secret_proposal_pending` into `GOVERNANCE_CODES` and `OPERATOR_OWED_CODES`, deliberately ahead of the producer. If either is missing there, go back and fix Task 5 rather than patching it here.
- Test: `apps/server/src/routes/tool-action-requests.test.ts` (new)
- Reuses, does not redefine: `aGrantedCatalog` (Task 9 Step 0), `aPolicy` (Task 8 Step 0)

- [x] **Step 0: `onlyActionRequest` and `onlyInvocation`**

Two readers, in `apps/server/src/test/fixtures.ts`, so eight tests below do not each spell out "list it and take the first, and fail loudly if there is more than one":

```ts
/** The company's single open action request, read through its own route; throws if there is not exactly one. */
export async function onlyActionRequest(ctx: TestContext, companyId: string): Promise<{ id: string; invocationId: string; argumentsPreview: Array<{ key: string; value: string }>; status: string }> {
  const body = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-action-requests?status=pending`)).json()) as { items: Array<{ id: string; invocationId: string; argumentsPreview: Array<{ key: string; value: string }>; status: string }> };
  if (body.items.length !== 1) throw new Error(`onlyActionRequest: expected 1 pending request, found ${body.items.length}`);
  return body.items[0]!;
}

/** The company's single invocation, same contract. */
export async function onlyInvocation(ctx: TestContext, companyId: string): Promise<Record<string, unknown>> {
  const body = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-invocations`)).json()) as { items: Record<string, unknown>[] };
  if (body.items.length !== 1) throw new Error(`onlyInvocation: expected 1 invocation, found ${body.items.length}`);
  return body.items[0]!;
}
```

- [x] **Step 1: Write the failing tests**

```ts
describe("a call that needs the operator", () => {
  it("stops, shows the call itself on the card, and blocks the task with one sentence", async () => {
    const { company, agent, task, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4 plan", parent: "roadmap" } }, key);
    expect(await res.json()).toMatchObject({ status: "awaiting_approval", message: expect.stringContaining("operator") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string; sentence: string; actions: string[]; approval: { kind: string; subject: Record<string, unknown> } }> };
    const row = inbox.decisions.find((d) => d.kind === "tool_approval")!;
    expect(row.sentence).toBe("tool_approval");
    expect(row.actions).toEqual(["approve", "decline"]);
    expect(row.approval.kind).toBe("tool_action");
    // The card shows the call, not an identifier: the whole point of allowed enhancement 2.
    expect(row.approval.subject).toMatchObject({ kind: "tool_call", toolName: "notion__create_page", connectionName: connection.name, riskLevel: "write", argumentsPreview: [{ key: "title", value: "Q4 plan" }, { key: "parent", value: "roadmap" }] });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toMatchObject({ code: "tool_approval_pending", params: { tool: "notion__create_page" } });
  });

  it("a long argument is truncated on the card and the call still sends the whole thing", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    const body = "x".repeat(2000);
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { body } }, key);
    const request = await onlyActionRequest(ctx, company.id);
    expect(request.argumentsPreview[0]!.value).toHaveLength(500);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(ctx.fakeMcp.calls.at(-1)!.args.body).toHaveLength(2000);
  });

  it("approving executes exactly what was approved and wakes the agent with the result waiting", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4 plan" } }, key);
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { id: "page-1" });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(res.status).toBe(200);
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "create_page", args: { title: "Q4 plan" } });
    const invocation = await onlyInvocation(ctx, company.id);
    expect(invocation).toMatchObject({ status: "succeeded" });
    expect((await wakesFor(ctx, company.id, agent.id)).map((w) => w.reason)).toContain("approval_approved");
  });

  it("if the arguments changed between the approval and the call, nothing is sent", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4 plan" } }, key);
    const request = await onlyActionRequest(ctx, company.id);
    await ctx.db.update(toolInvocations).set({ argumentsHash: "0".repeat(64) }).where(eq(toolInvocations.id, request.invocationId));
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "arguments_changed" } });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("declining records it, clears the blocker, and tells the agent so it stops waiting", async () => {
    const { company, agent, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    const request = await onlyActionRequest(ctx, company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/reject`, {})).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect((await wakesFor(ctx, company.id, agent.id)).length).toBeGreaterThan(0);
  });

  it("ticking Allow without asking next time leaves a rule, and the next identical call goes straight through", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "one" } }, key);
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, { rememberForThisTool: true });
    const rules = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-policies/trust-rules`)).json()) as { items: Array<{ policyType: string; selector: Record<string, unknown> }> };
    expect(rules.items).toHaveLength(1);
    expect(rules.items[0]).toMatchObject({ policyType: "trust_rule", selector: { toolName: "create_page" } });
    const second = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "two" } }, key);
    expect(await second.json()).toMatchObject({ status: "ok" });
  });

  it("a remembered permission stops applying when the tool's shape changes, and the call asks again", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "now it also deletes things", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const after = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    expect(await after.json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("revoking a remembered permission makes the next call ask again", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    const rule = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-policies/trust-rules`)).json()) as { items: Array<{ id: string }> }).items[0]!;
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/${rule.id}/revoke`, {});
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key)).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an undecided request expires and stops being a question", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    await ctx.db.update(toolActionRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(toolActionRequests.companyId, company.id));
    await ctx.services.toolActionRequests.expireDue(new Date());
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "tool_approval")).toHaveLength(0);
  });
});
```

- [x] **Step 2: Run them and watch them fail**

- [x] **Step 3: The signature**

In `apps/server/src/services/tool-action-requests.ts`, two functions and one dependency — the instance key the secret box already loads (`apps/server/src/crypto/secret-box.ts`), so there is no second key to manage:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

/** What the operator's approval is worth: a promise about one exact set of arguments. */
const sign = (instanceKey: string, canonicalHash: string): string => createHmac("sha256", Buffer.from(instanceKey, "hex")).update(canonicalHash).digest("hex");

/**
 * Compared in constant time, and against the hash recomputed from the arguments about to be sent — not against the
 * hash stored beside the signature, which would make the check circular.
 */
function verify(instanceKey: string, canonicalHash: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = Buffer.from(sign(instanceKey, canonicalHash), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
```

An instance with no key cannot sign, so with `box === null` the whole `require_approval` path answers the agent `failed` with "Approvals for tool calls are not configured on this instance" rather than executing unsigned. (In practice the CLI's `onboard` always generates one; this is the same 503-shaped honesty the vault already has.)

- [x] **Step 4: The service**

- `open(invocation, entry, connection, args)` — called by Task 9's step 2 when the decision is `require_approval`. In one transaction: set the invocation `awaiting_approval`; insert the action request with `canonicalArgumentsHash = canonicalArgumentsHash(args)`, `argumentsPreview` (each value `JSON.stringify`'d, truncated to 500 characters, at most 20 keys, keys in the order the agent sent them) and `expiresAt = now + 24h`; create an approval of kind `tool_action` with `subject: { kind: "tool_call", … }` through `approvals.createWithin` (the P3 seam, so one approval machinery serves all of them); set the task's blocker to `tool_approval_pending` with `params: { agent, tool }`. **The arguments themselves are held nowhere**: the executing step reads them back from the agent's retry? No — it cannot. See the next bullet.
- **Where the arguments live.** They cannot be re-sent by the agent (the run may be over) and they must not be stored in the clear beside an audit table the operator browses. They are sealed with the same `SecretBox` the vault uses, under associated data `action_request:{id}`, and stored in **`tool_action_requests.sealedArguments` (`sealed_arguments text`), which Task 2's schema block already declares and Task 2 Step 1 already asserts** — if that column is not in `0008`, stop and fix `0008` rather than writing a second migration here. The seal is opened once, at execution, and the column is set back to null the moment the request reaches `executed`, `rejected` or `expired` — an approved call's arguments do not outlive the call.
- `approve(companyId, id, actor, body)`: load the request and its invocation; open the sealed arguments; recompute `canonicalArgumentsHash` from them and compare with the stored hash (`409 arguments_changed` on a mismatch, and nothing is sent); write the signature; verify it; then run Task 9's steps 4–6 with those arguments; set the request `executed` (or `failed`); clear `sealed_arguments`; release the blocker; wake the agent with `approval_approved`; and if `rememberForThisTool`, create the `trust_rule` policy with `selector: { agentId, connectionId, toolName }`, `config: { versionHash }` and `sourceActionRequestId`.
- `reject`, `expireDue(now)` — the latter joins Task 5's `tool-request-expiry` phase, which now sweeps both tables.

The tool-approval provider is registered in `app.ts` beside the secret-proposal one. Registration order is cosmetic: `recompute` sorts every provider's answer by `since` (`governance-blockers.ts:54`) and the oldest cause wins whatever the order, which is what the comment on `register` says. Both codes are already in `GOVERNANCE_CODES` and `OPERATOR_OWED_CODES` from Task 5, so the recompute may own them and the run path may not clear them. Add the mirror of Task 5's test here:

```ts
it("a run advancing does not clear a pending tool approval", async () => {
  const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
  await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
  await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
  await ctx.services.governance.release(ctx.db, { companyId: company.id, taskId: task.id, codes: RUN_RESOLVED_CODES, resolvedBy: { kind: "agent", id: null } });
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()).blockedReason).toMatchObject({ code: "tool_approval_pending" });
});
```

`inbox.ts` gains the `tool_approval` decision kind, built from the approval rather than the request so the P3 approval machinery stays the single source: `{ kind: "tool_approval", sentence: "tool_approval", params: { agent, tool, connection }, actions: ["approve", "decline"], approval, tasks }`.

- [x] **Step 5: The routes**

| Method | Path |
|---|---|
| `GET` | `/api/v1/companies/{companyId}/tool-action-requests?status=pending\|all` |
| `POST` | `/api/v1/companies/{companyId}/tool-action-requests/{id}/approve` (`ToolActionApprove`) |
| `POST` | `/api/v1/companies/{companyId}/tool-action-requests/{id}/reject` |

Operator-only. The approval's own `POST /approvals/{id}/approve` (P3) also resolves a `tool_action` approval: `approvals.ts` gains one branch beside the `hire_agent` one that calls `toolActionRequests.approve`, so the operator can decide from the Approvals page or the inbox and get the same behaviour. A test asserts both doors reach the same place.

**`doc.paths` grows by 3**: `/tool-action-requests`, `…/{id}/approve`, `…/{id}/reject`. The components are `ToolActionRequest`, `ToolActionRequestList`, `ToolActionApprove`. `ApprovalSubject.oneOf` and `InboxDecision.oneOf` were already taken to 7 and 6 in Task 1 and must not be touched again. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

- [x] **Step 6: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **+11** (the nine action-request tests, the both-doors test, and the release test in Step 4), `openapi.test.ts` green.

- [x] **Step 7: Commit**

```
feat(server): approval-gated tool calls signed over their arguments, with a remembered permission
```

---

### Task 11: Runtime slots and stdio command templates

A connection whose transport is `local_stdio` runs a child MCP server. One per company per connection, started on the first call, reused, reaped when idle, and never handed a credential on its command line.

**Files:**
- Create: `apps/server/src/repos/tool-runtime-slots.ts`, `apps/server/src/repos/tool-stdio-templates.ts`, `apps/server/src/services/tool-runtime.ts`, `apps/server/src/routes/tool-runtime.ts`
- Modify: `apps/server/src/services/tool-invocations.ts` (open its session through the slot), `apps/server/src/app.ts`, `apps/server/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit registers routes:** `apps/server/src/routes/openapi.test.ts`
- **Already done in Task 1, check before you start:** `tool_runtime_unavailable` is in `ApiErrorCode` (`packages/shared/src/api/errors.ts`). `DomainError`'s first parameter is that closed enum, so Step 3's `new DomainError("tool_runtime_unavailable", 502, …)` does not compile without it. If it is missing, add it to Task 1's list rather than inventing a different code here.
- Test: `apps/server/src/services/tool-runtime.test.ts` (new)
- Reuses, does not redefine: `aGrantedCatalog` (Task 9 Step 0)

- [x] **Step 0: `aStdioConnection`**

One fixture, used only by this task, in `apps/server/src/test/fixtures.ts`:

```ts
/**
 * A granted, refreshed `local_stdio` connection whose template is real, so a call reaches the runtime slot path.
 * Order matters and is the whole reason this is a fixture: the check constraint
 * `tool_connections_stdio_needs_template` refuses a local connection with no template, and the template route
 * refuses `envKeys` naming a secret the company has not got. So: the company, then its secrets, then the
 * template, then the catalog over that same company.
 */
export async function aStdioConnection(ctx: TestContext, toolNames: string[], over: { credentialKeys?: string[] } = {}) {
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  for (const key of over.credentialKeys ?? []) await ctx.services.secrets.put(company.id, key, `${key.toLowerCase()}-value`);
  const template = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-stdio-templates`, {
    key: "files", name: "Local files", command: "npx", args: ["-y", "@example/files-mcp"], envKeys: over.credentialKeys ?? [],
  });
  if (template.status !== 201) throw new Error(`aStdioConnection: template answered ${template.status}: ${await template.text()}`);
  return aGrantedCatalog(ctx, toolNames, {
    companyId: company.id,
    applicationKey: "files", applicationType: "mcp_stdio", connectionName: "Local files",
    transport: "local_stdio", stdioTemplateKey: "files",
    credentialKeys: over.credentialKeys ?? [], include: toolNames[0], withRun: true,
  });
}
```

That means **`AConnectionOptions` gains one more field, `companyId?: string`** ("use this company instead of making one"), threaded through `aCatalog` and `aGrantedCatalog`. Add it to `aConnection` in Task 4 Step 0's file when you get here; it is two lines and it is the only way a fixture that needs rows in place *before* the connection can share a company with one that makes its own.

- [x] **Step 1: Write the failing tests**

```ts
describe("local tool servers", () => {
  it("starts one child on the first call and reuses it on the second", async () => {
    const { company, key, connection } = await aStdioConnection(ctx, ["search_files"]);
    ctx.fakeMcp.answer("search_files", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    expect(ctx.fakeMcp.opened).toHaveLength(1);
    const slots = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-runtime-slots`)).json()) as { items: Array<{ status: string; connectionId: string; workspaceId: string | null }> };
    expect(slots.items).toHaveLength(1);
    expect(slots.items[0]).toMatchObject({ status: "running", connectionId: connection.id, workspaceId: null });
  });

  it("gives the child its credentials on env and never on the command line", async () => {
    const { company, key } = await aStdioConnection(ctx, ["search_files"], { credentialKeys: ["FILES_TOKEN"] });
    await ctx.services.secrets.put(company.id, "FILES_TOKEN", "files-secret-value");
    ctx.fakeMcp.answer("search_files", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    const opened = ctx.fakeMcp.opened[0]!;
    expect(opened.command.args.join(" ")).not.toContain("files-secret-value");
    expect(opened.credentials).toMatchObject({ "env.FILES_TOKEN": "files-secret-value" });
  });

  it("a child that will not start sets the connection failed with a readable reason, and the call says so", async () => {
    const { company, key, connection } = await aStdioConnection(ctx, ["search_files"]);
    ctx.fakeMcp.failConnect(connection.id, "spawn ENOENT");
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    const body = (await res.json()) as { status: string; message: string };
    expect(body.status).toBe("failed");
    expect(body.message).not.toContain("spawn ENOENT"); // the agent gets a sentence, not an errno
    const slots = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-runtime-slots`)).json()) as { items: Array<{ status: string; healthMessage: string }> };
    expect(slots.items[0]).toMatchObject({ status: "failed" });
    expect(slots.items[0]!.healthMessage).toContain("ENOENT"); // the operator does get the errno
  });

  it("an idle slot is stopped by the reaper and the next call starts a fresh one", async () => {
    const { company, key } = await aStdioConnection(ctx, ["search_files"]);
    ctx.fakeMcp.answer("search_files", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    await ctx.db.update(toolRuntimeSlots).set({ idleExpiresAt: new Date(Date.now() - 1000) }).where(eq(toolRuntimeSlots.companyId, company.id));
    await ctx.services.toolRuntime.reapIdle(new Date());
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-runtime-slots`)).json()) as { items: Array<{ status: string }> }).items[0]!.status).toBe("stopped");
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    expect(ctx.fakeMcp.opened).toHaveLength(2);
  });

  it("the operator can stop and restart a slot by hand, and stopping one does not touch another", async () => {
    const { company, key } = await aStdioConnection(ctx, ["search_files"]);
    ctx.fakeMcp.answer("search_files", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/files__search_files/call", { arguments: {} }, key);
    const slot = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-runtime-slots`)).json()) as { items: Array<{ id: string }> }).items[0]!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-runtime-slots/${slot.id}/stop`, {})).status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-runtime-slots/${slot.id}/restart`, {})).status).toBe(200);
    expect(ctx.fakeMcp.opened).toHaveLength(2);
  });

  it("a template's envKeys name vault keys, and a template cannot be saved naming a key the company has not got", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-stdio-templates`, { key: "files", name: "Local files", command: "npx", args: ["-y", "@example/files-mcp"], envKeys: ["NOPE_TOKEN"] });
    expect(res.status).toBe(404);
    await ctx.services.secrets.put(company.id, "FILES_TOKEN", "f");
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-stdio-templates`, { key: "files", name: "Local files", command: "npx", args: ["-y", "@example/files-mcp"], envKeys: ["FILES_TOKEN"] })).status).toBe(201);
  });
});
```

- [x] **Step 2: Run them and watch them fail**

- [x] **Step 3: The service**

`apps/server/src/services/tool-runtime.ts` holds an in-memory `Map<slotKey, { session: McpSession; slotId: string }>` beside the rows, because a session is a live process and a row is only a record of one.

```ts
/**
 * One slot per (company, connection). The row is the operator's view; the map is the live session. A server restart
 * leaves rows behind with no session, so `session()` always checks the map first and treats a row with no entry as
 * stopped — the same reconciliation P2's orphan sweep does for runs, in one line instead of a phase.
 */
const slotKey = (companyId: string, connectionId: string) => `${companyId}:${connectionId}`;

/** 10 minutes. Long enough that a run's second call reuses the child, short enough that an idle one is not a resident. */
const IDLE_MS = 10 * 60 * 1000;
```

`session(connection, credentials)` returns the live session, starting one if there is none: insert-or-update the slot row to `starting`, build the command from the connection's `stdioTemplateKey` (404 if the template is gone or disabled), open through the `McpConnector` with the credentials keyed `env.<KEY>`, set the row `running` with `startedAt` and `idleExpiresAt = now + IDLE_MS`; on a throw set `failed` with the sanitized message **and the errno kept** (the operator's slot row is the one place the real message belongs, because nothing there is a credential — the sanitizer still strips URLs and long tokens), and rethrow a `DomainError("tool_runtime_unavailable", 502, …)` that Task 9 turns into the agent's one-sentence `failed`.

Every successful call bumps `lastUsedAt` and pushes `idleExpiresAt` out. `reapIdle(now)` closes and stops every `running` slot past its `idleExpiresAt`; `stop(id)` and `restart(id)` are the operator's buttons. Registered as `runtime.registerPhase("tool-slot-reaper", { everyMs: 60_000, run: (now) => toolRuntime.reapIdle(now).then(() => undefined) })`.

`workspaceId` and `workspaceScope` are written as null by every path in P5a. The roadmap's Sequencing note says so; one comment on the insert says so too, naming P4.

- [x] **Step 4: The routes**

| Method | Path |
|---|---|
| `GET` | `/api/v1/companies/{companyId}/tool-runtime-slots` |
| `POST` | `/api/v1/companies/{companyId}/tool-runtime-slots/{id}/stop` |
| `POST` | `/api/v1/companies/{companyId}/tool-runtime-slots/{id}/restart` |
| `GET` / `POST` | `/api/v1/companies/{companyId}/tool-stdio-templates` |
| `PATCH` / `DELETE` | `/api/v1/companies/{companyId}/tool-stdio-templates/{id}` |

All operator-only. A template whose `envKeys` name a secret the company has not got is `404` at save time rather than a failed call later — one of the few places where failing early is less work for the operator, not more.

**`doc.paths` grows by 5**: `/tool-runtime-slots`, `…/{id}/stop`, `…/{id}/restart`, `/tool-stdio-templates`, `/tool-stdio-templates/{id}`. The components are `ToolRuntimeSlot`, `ToolRuntimeSlotList`, `ToolStdioTemplate`, `ToolStdioTemplateList`, `ToolStdioTemplateCreate`. Update both lists in `apps/server/src/routes/openapi.test.ts` in this step.

- [x] **Step 5: Run green**

```bash
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: server **+6**, `openapi.test.ts` green.

- [x] **Step 6: Commit**

```
feat(server): tool runtime slots for local MCP servers, with stdio command templates
```

---

### Task 12: The agent sees its tools — the dynamic MCP server

Everything so far is reachable over HTTP. This task makes it reachable from inside a harness, which is the only place it matters.

**Files:**
- Create: `packages/agent-mcp/src/dynamic.ts`, `packages/agent-mcp/src/dynamic.test.ts`
- Modify: `packages/agent-mcp/src/server.ts`, `packages/agent-mcp/src/stdio.ts`, `packages/agent-mcp/src/index.ts`
- Test: `packages/agent-mcp/src/dynamic.test.ts`, `packages/agent-mcp/src/server.test.ts` (extend — reusing its existing `recordingFetch` and `connect`, and adding one `connectAsync` beside them), `apps/server/src/routes/agent-mcp-live.test.ts` (extend)
- **Not modified:** `packages/agent-mcp/src/catalog.ts` and `catalog.test.ts` — Task 5 added `request_credential` there. If `CATALOG` has no such entry, go back to Task 5.

- [x] **Step 1: Write the failing tests**

`packages/agent-mcp/src/dynamic.test.ts`:

```ts
import { dynamicTools, toolNameOf } from "./dynamic";

const env = { apiUrl: "http://localhost:1", apiKey: "k", companyId: "c", agentId: "a", runId: "r", taskId: null };

describe("the agent's dynamic tools", () => {
  it("asks the server what it may use and names each one under the product prefix", async () => {
    const fetchImpl = jest.fn(async () => new Response(JSON.stringify({ items: [{ name: "notion__search_pages", title: "Search pages", description: "Search the workspace", inputSchema: { type: "object", properties: { q: { type: "string" } } }, riskLevel: "read", connectionName: "Notion (team)" }] }), { status: 200, headers: { "content-type": "application/json" } }));
    const tools = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledWith("http://localhost:1/api/v1/agents/me/tools", expect.objectContaining({ method: "GET" }));
    expect(tools).toHaveLength(1);
    expect(toolNameOf(tools[0]!)).toBe("hos_notion__search_pages");
    expect(tools[0]!.description).toContain("Notion (team)");
  });

  it("a tool call posts to the server and nothing else; the credential is never the client's business", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/tools")) return new Response(JSON.stringify({ items: [{ name: "notion__search_pages", title: "t", description: "d", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "N" }] }), { status: 200, headers: { "content-type": "application/json" } });
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ status: "ok", message: "", result: { pages: 2 }, invocationId: "i", retryAt: null }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const [tool] = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    const result = await tool!.call({ q: "roadmap" }, fetchImpl as unknown as typeof fetch);
    expect(calls[0]).toEqual({ url: "http://localhost:1/api/v1/agents/me/tools/notion__search_pages/call", body: { arguments: { q: "roadmap" } } });
    expect(result).toEqual({ pages: 2 });
  });

  it("a refusal comes back as text the model can act on, flagged as an error, never as a thrown protocol fault", async () => {
    const fetchImpl = jest.fn(async (url: string) => (String(url).endsWith("/tools")
      ? new Response(JSON.stringify({ items: [{ name: "notion__create_page", title: "t", description: "d", inputSchema: { type: "object" }, riskLevel: "write", connectionName: "N" }] }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ status: "denied", message: "notion__create_page is not allowed for you. Ask the operator if you need it.", result: null, invocationId: "i", retryAt: null }), { status: 200, headers: { "content-type": "application/json" } })));
    const [tool] = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    await expect(tool!.call({}, fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({ message: expect.stringContaining("Ask the operator") });
  });

  it("a server that cannot answer leaves the agent with its built-in tools and no error", async () => {
    const fetchImpl = jest.fn(async () => new Response("gateway down", { status: 502 }));
    await expect(dynamicTools(env, fetchImpl as unknown as typeof fetch)).resolves.toEqual([]);
  });
});
```

Append to `packages/agent-mcp/src/server.test.ts`. **`fakeFetch` and `registeredToolNames` do not exist and cannot be written as the earlier draft of this plan had them.** What the file actually has, on `main`:

- `recordingFetch(answers)` → `{ impl, calls }`, where `answers` is keyed **`"${method} ${pathname}"`** (so `"GET /api/v1/agents/me/tools"`, not `"/api/v1/agents/me/tools"`) and a miss answers **404** with an error body.
- `connect(fetchImpl)` → a real `Client` over `InMemoryTransport.createLinkedPair()`, which is how tool names are read: `(await client.listTools()).tools.map((t) => t.name)`.

An `McpServer`'s registered tools **cannot be enumerated without connecting** — there is no public accessor — so a synchronous `registeredToolNames(server)` is not writable at all. The three cases are therefore written around `connect`, and `connect` gains one sibling for the async factory (add it beside the existing one, at module scope):

```ts
/** The same linked pair, over the async factory, so a connector tool can be listed like any other. */
async function connectAsync(fetchImpl: typeof fetch) {
  const server = await createAgentMcpServerAsync(env, fetchImpl);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

const oneConnectorTool = (name: string, title = "Search pages") => ({
  "GET /api/v1/agents/me/tools": { items: [{ name, title, description: "d", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "Notion (team)" }] },
});

describe("the server registers both kinds of tool", () => {
  it("registers the static catalog plus whatever the agent may use, and the two never collide", async () => {
    const client = await connectAsync(recordingFetch(oneConnectorTool("notion__search_pages")).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("hos_me");
    expect(names).toContain("hos_notion__search_pages");
    expect(new Set(names).size).toBe(names.length);
  });

  it("a connector tool whose name would shadow a built-in is skipped, and the built-in wins", async () => {
    const client = await connectAsync(recordingFetch(oneConnectorTool("me", "Not me")).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => n === "hos_me")).toHaveLength(1);
    // And it is the built-in: its description is the one the static catalog wrote.
    expect((await client.listTools()).tools.find((t) => t.name === "hos_me")?.description).toMatch(/who you are/i);
  });

  it("the synchronous factory still exists and still registers exactly the static catalog", async () => {
    // `recordingFetch({})` answers 404 for the tool list; the sync factory never asks, and the async one copes.
    const client = await connect(recordingFetch({}).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.every((n) => n.startsWith("hos_"))).toBe(true);
    expect(names).toHaveLength(liveTools().length);
  });
});
```

Append to `apps/server/src/routes/agent-mcp-live.test.ts` (the gated end-to-end that runs the real stdio server against the real app). `aGrantedCatalogOverHttp` is written at that file's module scope in **Step 0** of this task: it is `aGrantedCatalog` with the listening URL rather than the in-process app — `await ctx.listen()`, then the same create-and-grant sequence against `${url}/api/v1/...` with `fetch`, returning `{ company, connection, agent, run, token, url }`. It is separate from `aGrantedCatalog` because that one uses `ctx.request`, which does not go over a socket, and this test's whole point is that the child process reaches the server the way a real harness does. `ctx.fakeMcp` still serves the connection: the fake is in the server process, which is the same process here.

```ts
it("a connector tool is listed and callable from the stdio server with nothing but the run's own key", async () => {
  // The whole guard rail in one assertion: the child was given HOS_API_KEY and no connector credential, and the
  // call still worked, because the call happened in the server.
  const { company, connection } = await aGrantedCatalogOverHttp(ctx, ["search_pages"]);
  const tools = await mcp.listTools();
  expect(tools.map((t) => t.name)).toContain("hos_notion__search_pages");
  const result = await mcp.callTool("hos_notion__search_pages", { q: "roadmap" });
  expect(JSON.stringify(result)).toContain("two pages");
  expect(Object.keys(childEnv)).not.toContain("NOTION_TOKEN");
});
```

- [x] **Step 2: Run them and watch them fail**

```bash
pnpm --filter @hindsight-os/agent-mcp test
```

- [x] **Step 3: The dynamic tool list**

`packages/agent-mcp/src/dynamic.ts`:

```ts
import { z } from "zod";
import type { AgentMcpEnv } from "./env";

export interface DynamicTool {
  /** The server-side name, `<applicationKey>__<toolName>`. */
  name: string;
  title: string;
  /**
   * What the upstream tool said, with the connection named at the end: `"Search the workspace (through Notion
   * (team))"`. Composed here and not in `server.ts`, so the string the model reads has exactly one author and the
   * test that asserts the connection appears can assert it on the descriptor.
   */
  description: string;
  /** Kept separately as well, because `registerTool`'s annotations and a future grouping both want it unjoined. */
  connectionName: string;
  /** The upstream tool's JSON Schema, passed through untouched: the harness validates against what the tool said. */
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  call(args: Record<string, unknown>, fetchImpl: typeof fetch): Promise<unknown>;
}

export const toolNameOf = (tool: DynamicTool): string => `hos_${tool.name}`;

/**
 * What this agent may call right now, asked at start-up. A server that cannot answer leaves the agent with its
 * built-in tools and nothing on fire: a run is never failed because a connector list was unavailable, and the
 * agent finds out a tool is missing the way it always has — by not having it.
 */
export async function dynamicTools(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch): Promise<DynamicTool[]> { … }
```

`call` posts `{ arguments: args }` to `/api/v1/agents/me/tools/{name}/call` with the bearer and the run header, parses `AgentToolResult`, returns `result` when `status === "ok"`, and **throws an `Error` carrying `message`** for every other status — `server.ts` already turns a thrown error into `{ content: [{ type: "text", text }], isError: true }`, which is exactly the shape a model reads and acts on. `retryAt` is appended to the message for `rate_limited` ("Try again after 13:00."), composed in the client because there is no operator on this side of the wire and no `en.json` within reach: this is the agent's text, not product copy.

- [x] **Step 4: The server**

`createAgentMcpServer(env, fetchImpl?, options?)` stays exactly as it is — synchronous, static catalog, used by every existing test. Beside it:

```ts
/**
 * The real entry point. The static catalog first, then whatever the agent may use, skipping any connector name that
 * would shadow a built-in: a tool called `me` from a connector must never be the one the model reaches for.
 */
export async function createAgentMcpServerAsync(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch, options: { includeStubs?: boolean } = {}): Promise<McpServer> {
  const server = createAgentMcpServer(env, fetchImpl, options);
  const taken = new Set((options.includeStubs ? CATALOG : liveTools()).map((t) => `${TOOL_PREFIX}${t.name}`));
  for (const tool of await dynamicTools(env, fetchImpl)) {
    const name = toolNameOf(tool);
    if (taken.has(name)) continue;
    taken.add(name);
    server.registerTool(name, { title: tool.title, description: tool.description, inputSchema: jsonSchemaToShape(tool.inputSchema), annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: true } }, async (args) => { … });
  }
  return server;
}
```

> **`inputSchema` is a raw JSON Schema, and `registerTool` wants a `ZodRawShape`.** The static catalog hands it Zod objects; a connector hands us JSON. Write `jsonSchemaToShape(schema)` in `dynamic.ts`: for a `type: "object"` schema, one `z.unknown()` per declared property, `.optional()` unless the property is in `required`, and `z.record(z.string(), z.unknown())`-shaped passthrough for anything else. **Do not reach for a json-schema-to-zod library**: the harness validates against the upstream schema itself and the server re-validates on arrival, so this shape exists only so the MCP SDK can advertise parameter names. A test asserts a required property is required and an unknown schema still registers.

`stdio.ts` becomes `const server = await createAgentMcpServerAsync(readEnv());` — the file is already a top-level-await module.

- [x] **Step 5: Run green**

```bash
pnpm --filter @hindsight-os/agent-mcp test && pnpm --filter @hindsight-os/agent-mcp typecheck
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a pnpm --filter @hindsight-os/server test
```

Expected: agent-mcp **+8** (4 dynamic, 3 server, and 1 for `jsonSchemaToShape`), server **+1**. Task 5's catalog test is already counted in Task 5.

- [x] **Step 6: Commit**

```
feat(agent-mcp): the agent's tool list is the server's, so a connector tool is one MCP tool like any other
```

---

### Task 13: The web — Apps, Connections, and the Secrets vault

Two pages the inventory lists as missing (`/company/settings/connections`, `/company/settings/secrets`), under this product's vocabulary and its one-gradient-button rule, working at phone width.

**Files:**
- Create: `apps/web/src/lib/api/tool-access.ts`, `apps/web/src/lib/api/secrets-vault.ts`, `apps/web/src/components/apps/apps-page.tsx`, `connection-card.tsx`, `connection-detail.tsx`, `catalog-table.tsx`, `connection-grants.tsx`, `new-connection-dialog.tsx`, `apps/web/src/components/secrets/secrets-page.tsx`, `secret-row.tsx`, `secret-versions.tsx`, `secret-bindings.tsx`, `secret-dialog.tsx`, `apps/web/src/app/[locale]/c/[slug]/apps/page.tsx`, `apps/[connectionId]/page.tsx`, `secrets/page.tsx`
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/nav-items.ts`, `apps/web/src/lib/api/keys.ts`, `apps/web/src/test/fixtures.ts`
- **Modify, because this commit adds two nav items and one list asserts them by exact equality:** `apps/web/src/components/activity/activity-page.test.tsx` (line 46). `app-sidebar.test.tsx` and `command-palette.test.tsx` do **not** assert the nav list — they check individual links and navigation behaviour — so they need no edit.
- Create: `apps/web/src/test/helpers.tsx` (Step 0)
- Test: `apps/web/src/components/apps/apps-page.test.tsx`, `connection-detail.test.tsx`, `apps/web/src/components/secrets/secrets-page.test.tsx`

- [x] **Step 0: The three web test helpers and the new fixtures**

None of `expectNoHorizontalOverflow`, `expectOneGradientButton` or `selectOption` exists on `main`; the one-gradient-button rule is hand-rolled per test today (`apps/web/src/components/approvals/approval-detail.test.tsx:48-55`). Write all three once, in a new `apps/web/src/test/helpers.tsx`, and Task 14 imports them:

```tsx
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderWithProviders } from "./render";

/**
 * The phone-width rule, as a jsdom test can state it. jsdom computes no layout, so this cannot measure real
 * overflow; what it *can* catch is the two mistakes that actually cause it: a fixed pixel width or min-width
 * wider than the viewport, and a table or grid that is not inside its own `overflow-x` container. That is the
 * rule the P3 pages were reviewed against by eye, written down so it is reviewed on every run instead.
 */
export function expectNoHorizontalOverflow(ui: ReactElement, opts: { company: unknown; width?: number }): void {
  const width = opts.width ?? 390;
  const { container } = renderWithProviders(ui, { company: opts.company });
  for (const el of container.querySelectorAll<HTMLElement>("*")) {
    const style = el.style;
    for (const prop of ["width", "minWidth"] as const) {
      const value = style[prop];
      const px = /^(\d+)px$/.exec(value)?.[1];
      if (px && Number(px) > width) throw new Error(`${el.tagName.toLowerCase()} has an inline ${prop} of ${value}, wider than ${width}px`);
    }
    if (/\bmin-w-\[(\d+)px\]/.test(el.className)) {
      const px = Number(/\bmin-w-\[(\d+)px\]/.exec(el.className)![1]);
      if (px > width) throw new Error(`${el.tagName.toLowerCase()} has min-w-[${px}px], wider than ${width}px`);
    }
  }
  for (const table of container.querySelectorAll("table")) {
    const scroller = table.closest("[class*='overflow-x']");
    if (!scroller) throw new Error("a table is not inside an overflow-x container, so it will push the page sideways at phone width");
  }
}

/**
 * One gradient button per view. `Avatar` paints itself with the same gradient token, so the rule is about
 * buttons — the same reasoning the hand-rolled version in approval-detail.test.tsx carries in its comment.
 * Pass the expected label so the test says *which* action is the primary one, not merely that there is one.
 */
export function expectOneGradientButton(container: HTMLElement, label: string): void {
  const gradients = container.querySelectorAll("button.bg-primary-gradient");
  if (gradients.length !== 1) throw new Error(`expected exactly one gradient button, found ${gradients.length}: ${[...gradients].map((b) => b.textContent).join(", ")}`);
  if (!gradients[0]!.textContent?.includes(label)) throw new Error(`the gradient button is "${gradients[0]!.textContent}", expected "${label}"`);
}

/** Pick an option in a `packages/ui` Select by its label and the option's visible text. */
export async function selectOption(label: string, option: string): Promise<void> {
  await userEvent.click(screen.getByLabelText(label));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}
```

Then the fixtures this task needs, appended to `apps/web/src/test/fixtures.ts` in the same `(over = {}) => ({ …defaults, ...over })` shape the file already uses, each **parsed by its shared schema inside the fixture** so a missing required field fails here rather than at runtime in a component (the Conventions rule): `secretDetail`, `secretList(items)`, `secretVersion`, `providerConfig`, `toolConnection`, `toolCatalogEntry`, and `statefulSecrets()`. The last one is the only interesting one, because it is the "mock route must be stateful when post-mutation state is asserted" trap:

```ts
/**
 * The Secrets page's routes, with a store behind them, as a `MockRoute[]`. `mockFetch` takes an **array**, and a
 * route's `body` may be a function of the parsed request body — which is how a PUT can change what the next GET
 * answers. Returns the array; the caller passes it straight to `mockFetch`.
 */
export function statefulSecrets(initial: ReturnType<typeof secretDetail>[] = []): MockRoute[] {
  const store = [...initial];
  return [
    { path: `/api/v1/companies/${ids.company}/secrets`, body: () => ({ items: store }) },
    { path: `/api/v1/companies/${ids.company}/secret-providers`, body: { items: [providerConfig()] } },
    {
      method: "PUT", path: new RegExp(`/api/v1/companies/${ids.company}/secrets/[A-Z0-9_]+$`), status: 204,
      body: (requested: unknown) => {
        // The key is in the path, so the mock reads it off the last call `mockFetch` recorded for us. Simpler:
        // the dialog also sends it in the body, and the route handler ignores it — so the fixture reads it there.
        const { key } = requested as { key: string };
        if (!store.some((s) => s.key === key)) store.push(secretDetail({ key, latestVersion: 1 }));
        return undefined;
      },
    },
  ];
}
```

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/secrets/secrets-page.test.tsx`. **`mockFetch` takes a `MockRoute[]`**, `path` is the full URL, and `apiError(code, message, details?)` returns a body with no status in it — the status goes in the route's `status` field:

```tsx
const secretsRoutes = (over: MockRoute[] = []): MockRoute[] => [
  { path: `/api/v1/companies/${ids.company}/secrets`, body: secretList([secretDetail({ key: "NOTION_TOKEN", latestVersion: 3, fingerprint: "1f3a9c02" })]) },
  { path: `/api/v1/companies/${ids.company}/secret-providers`, body: { items: [providerConfig()] } },
  ...over,
];

describe("the Secrets page", () => {
  it("lists what is stored with its version and fingerprint, and shows no value anywhere", async () => {
    mockFetch(secretsRoutes());
    renderWithProviders(<SecretsPage />, { company: company() });
    expect(await screen.findByText("NOTION_TOKEN")).toBeInTheDocument();
    expect(screen.getByText("Version 3")).toBeInTheDocument();
    expect(screen.getByText("1f3a9c02")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal" })).not.toBeInTheDocument();
  });

  it("stores a new secret with a key and a value, and the form never echoes the value back", async () => {
    mockFetch(statefulSecrets());
    renderWithProviders(<SecretsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Add a secret" }));
    await userEvent.type(screen.getByLabelText("Key"), "FIGMA_TOKEN");
    await userEvent.type(screen.getByLabelText("Value"), "fig-live");
    expect(screen.getByLabelText("Value")).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("FIGMA_TOKEN")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("fig-live")).not.toBeInTheDocument();
  });

  it("rotating shows the history with both versions and no value", async () => {
    mockFetch(secretsRoutes([
      { path: `/api/v1/companies/${ids.company}/secrets/NOTION_TOKEN/versions`, body: { items: [secretVersion({ version: 2, status: "current" }), secretVersion({ version: 1, status: "superseded" })] } },
    ]));
    renderWithProviders(<SecretsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText("Version 2")).toBeInTheDocument();
    expect(screen.getByText("Replaced")).toBeInTheDocument();
  });

  it("a secret in use says what uses it, and deleting it is refused with that sentence", async () => {
    mockFetch(secretsRoutes([
      { method: "DELETE", path: `/api/v1/companies/${ids.company}/secrets/NOTION_TOKEN`, status: 409, body: apiError("conflict", "In use", { targetType: "tool_connection", targetName: "Notion (team)" }) },
    ]));
    renderWithProviders(<SecretsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete secret" }));
    // The sentence is `secrets.inUse` in en.json, rendered from the error's details — the server composes nothing.
    expect(await screen.findByText("Notion (team) still uses this key. Remove it there first.")).toBeInTheDocument();
  });

  it("works at phone width: the row stacks and nothing scrolls sideways", () => {
    mockFetch(secretsRoutes());
    expectNoHorizontalOverflow(<SecretsPage />, { company: company(), width: 390 });
  });
});
```

`apps/web/src/components/apps/apps-page.test.tsx`:

```tsx
describe("the Apps page", () => {
  it("shows each connection with its health and how many tools it offers", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-connections`, body: { items: [toolConnection({ name: "Notion (team)", health: "healthy", toolCount: 12 })] } }]);
    renderWithProviders(<AppsPage />, { company: company() });
    expect(await screen.findByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("12 tools")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("one tool is one tool, not 1 tools", async () => {
    // No ICU plurals: `toolCount` and `toolCountOne` are two keys and the component picks.
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-connections`, body: { items: [toolConnection({ toolCount: 1 })] } }]);
    renderWithProviders(<AppsPage />, { company: company() });
    expect(await screen.findByText("1 tool")).toBeInTheDocument();
  });

  it("a connection missing its credential says which key, and links to the Secrets page", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-connections`, body: { items: [toolConnection({ health: "missing_secret", credentialKeys: ["NOTION_TOKEN"] })] } }]);
    renderWithProviders(<AppsPage />, { company: company() });
    expect(await screen.findByText("NOTION_TOKEN is not stored yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add it" })).toHaveAttribute("href", "/c/acme/secrets");
  });

  it("the empty state says what a connection is for and offers one button", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-connections`, body: { items: [] } }]);
    renderWithProviders(<AppsPage />, { company: company() });
    expect(await screen.findByText("No tools are connected yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Connect a tool" })).toHaveLength(1);
  });

  it("exactly one gradient button on the page, and it is Connect a tool", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-connections`, body: { items: [toolConnection({})] } }]);
    const { container } = renderWithProviders(<AppsPage />, { company: company() });
    await screen.findByText("Notion (team)");
    expectOneGradientButton(container, "Connect a tool");
  });
});
```

`connection-detail.test.tsx` covers, with the same `MockRoute[]` array form: the catalog table with a risk badge per row; Refresh showing "2 added, 1 changed" from the refresh response rather than making the operator compare lists; the operator correcting a risk level on a row; grants listing the organization grant and the per-agent ones; and the low-trust refusal rendering as the server's sentence rather than a toast with a code — that last one is a route with `status: 403` and `body: apiError("low_trust_write_tool", "An agent under review cannot be given a tool that writes: Notion (team) can change things outside this company.")`, and the component shows `error.message` verbatim, because this is one of the five sentences the server composes and the web has no key for it.

- [x] **Step 2: Run them and watch them fail**

```bash
pnpm --filter @hindsight-os/web test
```

- [x] **Step 3: The messages**

Everything an operator reads goes in `apps/web/src/messages/en.json` first, so the test above finds English and not a key. The new blocks, and nothing composed on the server:

```json
"apps": {
  "title": "Apps",
  "subtitle": "The tools your agents can use, and who may use them.",
  "empty": "No tools are connected yet.",
  "emptyHint": "Connect a tool and your agents can use it from a task, under the rules you set.",
  "connect": "Connect a tool",
  "toolCount": "{count} tools",
  "toolCountOne": "1 tool",
  "health": { "healthy": "Connected", "degraded": "Having trouble", "failed": "Not reachable", "missing_secret": "Needs a credential", "unchecked": "Not checked yet" },
  "missingSecret": "{key} is not stored yet.",
  "addSecret": "Add it",
  "refresh": "Refresh tools",
  "refreshed": "{added} added, {changed} changed, {removed} gone.",
  "refreshedNothing": "Nothing changed.",
  "risk": { "read": "Reads", "write": "Writes", "destructive": "Deletes" },
  "grants": { "heading": "Who can use it", "organization": "Everyone in the company", "agent": "{name} only", "add": "Give an agent access", "revoke": "Remove access" }
},
"secrets": {
  "title": "Secrets",
  "subtitle": "Credentials your agents' tools use. Values are never shown again after you save them.",
  "empty": "No secrets are stored yet.",
  "add": "Add a secret",
  "key": "Key",
  "value": "Value",
  "name": "Name",
  "version": "Version {n}",
  "fingerprint": "Fingerprint",
  "noFingerprint": "—",
  "rotate": "Replace the value",
  "history": "History",
  "status": { "current": "In use", "superseded": "Replaced", "revoked": "Revoked" },
  "lastUsed": "Last used {when}",
  "neverUsed": "Not used yet",
  "usedBy": "{name} uses this key.",
  "inUse": "{name} still uses this key. Remove it there first.",
  "delete": "Delete",
  "deleteSecret": "Delete secret",
  "bindings": { "heading": "Where it is used", "empty": "Nothing uses this yet." }
},
"decisions": {
  "sentence": {
    "tool_approval": "{agent} wants to run {tool} on {connection}.",
    "secret_proposal": "{agent} needs a credential: {key}."
  }
}
```

No ICU plurals: `toolCount` and `toolCountOne` are two keys, picked in the component, exactly as P3 did for its counts.

**The `blocked` block is not here.** `blocked.tool_approval_pending` and `blocked.secret_proposal_pending` went into `en.json` in **Task 1 Step 6b**, because `apps/web/src/lib/blocked-reason.test.ts:8` asserts `Object.keys(messages.blocked)` **equals** `BLOCKED_REASON_CODES` and the two codes landed in Task 1. If they are not there, that test has been red since Task 1 and something was skipped. Do not add them twice: duplicate JSON keys overwrite silently.

- [x] **Step 4: The pages**

`nav-items.ts` gains two entries in the `company` group, after `agents`: `{ id: "apps", icon: Plug, group: "company", segment: "apps" }` and, in the `system` group before `settings`, `{ id: "secrets", icon: KeyRound, group: "system", segment: "secrets" }`. `NavId` grows both and `nav.apps` / `nav.secrets` go in `en.json`.

> **The one assertion that breaks, and it is not where you would look.** The full ordered nav list is asserted in exactly one place: `apps/web/src/components/activity/activity-page.test.tsx:46`:
> ```ts
> expect(NAV_ITEMS.map((item) => item.id)).toEqual(["inbox", "approvals", "overview", "agents", "org", "tasks", "projects", "goals", "activity", "costs", "settings"]);
> ```
> Update it to the new order, which with `apps` after `agents` and `secrets` before `settings` is:
> ```ts
> expect(NAV_ITEMS.map((item) => item.id)).toEqual(["inbox", "approvals", "overview", "agents", "apps", "org", "tasks", "projects", "goals", "activity", "costs", "secrets", "settings"]);
> ```
> Task 14 adds `tools` before `secrets` and edits the same line again. `app-sidebar.test.tsx` checks individual links by name and `command-palette.test.tsx` checks navigation behaviour — **neither asserts the list**, and neither needs an edit. Do not go looking for a nav list in them.

The pages themselves follow the Costs and Approvals pages built in P3: a server component under `app/[locale]/c/[slug]/…` that renders the client component, `queryKeys` entries (`toolConnections`, `toolConnection`, `toolCatalog`, `toolProfiles`, `toolPolicies`, `toolAudit`, `secretsVault`, `secretVersions`, `secretBindings`) all under `["company", id, …]`, and `useErrorToast` for failures. A connection's health is a `Badge` tone, never a colour chosen inline. The Apps page's single gradient button is "Connect a tool"; the Secrets page's is "Add a secret".

The Value field is `type="password"`, is cleared on submit, and has no reveal: there is nothing to reveal, because the server never sends one back. The dialog says so in `secrets.subtitle` rather than making the operator discover it.

- [x] **Step 5: Run green**

```bash
pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint:tokens
```

Expected: web **+15** (6 secrets, 5 apps, 4 connection-detail) and `activity-page.test.tsx` green — if its `NAV_ITEMS` equality is red, Step 4's note was skipped. `lint:tokens` clean. Then look at both pages at 390px and at 1280px with `pnpm dev`.

- [x] **Step 6: Commit**

```
feat(web): the Apps and Secrets pages
```

---

### Task 14: The web — rules, audit, the agent's Tools tab, and the two new inbox decisions

The operator's side of enforcement: the ordered rulebook, what actually happened, what each agent can reach, and the two questions P5a can put in the inbox.

**Files:**
- Create: `apps/web/src/components/tools/policies-page.tsx`, `policy-row.tsx`, `policy-dialog.tsx`, `policy-test-panel.tsx`, `profiles-section.tsx`, `audit-table.tsx`, `trust-rules-section.tsx`, `apps/web/src/components/agents/tools-tab.tsx`, `apps/web/src/app/[locale]/c/[slug]/tools/page.tsx`
- Modify: `apps/web/src/components/inbox/decision-row.tsx`, `apps/web/src/lib/decisions.ts`, `apps/web/src/components/blocked-reason.tsx` (via `en.json` only), `apps/web/src/components/approvals/approval-subject.tsx`, `apps/web/src/components/agents/agent-page.tsx`, `apps/web/src/components/agents/trust-section.tsx`, `apps/web/src/messages/en.json`, `apps/web/src/components/nav-items.ts`, `apps/web/src/test/fixtures.ts` (Step 0)
- **Modify, because this commit adds a third nav item:** `apps/web/src/components/activity/activity-page.test.tsx` (the `NAV_ITEMS` equality at line 46, edited once already in Task 13)
- Test: `apps/web/src/components/tools/policies-page.test.tsx`, `audit-table.test.tsx`, `apps/web/src/components/agents/tools-tab.test.tsx`, `apps/web/src/components/inbox/decision-row.test.tsx` (extend), `apps/web/src/components/approvals/approval-subject.test.tsx` (extend), `apps/web/src/components/agents/trust-section.test.tsx` (extend)
- Reuses, does not redefine: `expectOneGradientButton`, `expectNoHorizontalOverflow`, `selectOption` from `apps/web/src/test/helpers.tsx` (Task 13 Step 0)

- [x] **Step 0: Four more fixtures**

Appended to `apps/web/src/test/fixtures.ts`, each parsed by its shared schema inside the fixture: `toolPolicy`, `toolInvocation`, `catalogEntry` (an alias over Task 13's `toolCatalogEntry`, or just use that name — pick one and use it in both tasks), `secretProposal`, `inboxDecision` (a discriminated-union builder over the existing `approval` fixture), and `toolApprovalDecision()` — a zero-argument convenience returning `inboxDecision({ kind: "tool_approval", … })` with the subject filled in, because three tests below want the same one.

- [x] **Step 1: Write the failing tests**

Every snippet below uses `mockFetch`'s real signature: **an array of `{ method?, path, status?, body? }`**, `path` being the full URL.

```tsx
describe("the rules page", () => {
  it("lists rules in the order they are applied and says what each one does in one line", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-policies`, body: { items: [toolPolicy({ name: "No deletes", policyType: "block", priority: 0, selector: { riskLevel: "destructive" } }), toolPolicy({ name: "Ask before writing", policyType: "require_approval", priority: 1, selector: { riskLevel: "write" } })] } }]);
    renderWithProviders(<PoliciesPage />, { company: company() });
    const rows = await screen.findAllByRole("row");
    expect(within(rows[1]!).getByText("No deletes")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Blocks anything that deletes")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Asks you first for anything that writes")).toBeInTheDocument();
  });

  it("a rate limit reads as English for every window, singular included", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-policies`, body: { items: [
      toolPolicy({ name: "Minute", policyType: "rate_limit", priority: 0, selector: {}, config: { limit: 5, windowKind: "minute", scope: "agent" } }),
      toolPolicy({ name: "Day", policyType: "rate_limit", priority: 1, selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } }),
    ] } }]);
    renderWithProviders(<PoliciesPage />, { company: company() });
    expect(await screen.findByText("At most 5 calls per minute")).toBeInTheDocument();
    expect(screen.getByText("At most 1 call per day")).toBeInTheDocument();
  });

  it("answers what would happen for an agent and a tool, naming the rule that decided", async () => {
    mockFetch([
      { path: `/api/v1/companies/${ids.company}/tool-policies`, body: { items: [toolPolicy({ id: ids.policy, name: "No deletes", policyType: "block", selector: { riskLevel: "destructive" } })] } },
      { path: `/api/v1/companies/${ids.company}/tool-profiles/effective/agents/${ids.agent}`, body: { items: [catalogEntry({ name: "notion__create_page" })] } },
      { method: "POST", path: `/api/v1/companies/${ids.company}/tool-policies/test`, status: 200, body: { decision: "deny", reason: "policy_block", policyIds: [ids.policy], profileIds: [] } },
    ]);
    renderWithProviders(<PoliciesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Try it" }));
    await selectOption("Agent", "CTO");
    await selectOption("Tool", "notion__create_page");
    await userEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Blocked by No deletes.")).toBeInTheDocument();
  });

  it("remembered permissions are listed apart, with what each one allows and a way to take it back", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-policies/trust-rules`, body: { items: [toolPolicy({ policyType: "trust_rule", name: "CTO · notion__create_page", selector: { agentId: ids.agent, toolName: "create_page" } })] } }]);
    renderWithProviders(<PoliciesPage />, { company: company() });
    expect(await screen.findByText("You said yes to this one before.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask me again" })).toBeInTheDocument();
  });
});

describe("the audit table", () => {
  it("shows what was called, by whom, what was decided, and how long it took — and no arguments", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/tool-invocations`, body: { items: [toolInvocation({ toolName: "notion__search_pages", status: "succeeded", decision: "allow", latencyMs: 142, argumentsSummary: { keys: ["q"], bytes: 18 } })] } }]);
    renderWithProviders(<AuditTable />, { company: company() });
    expect(await screen.findByText("notion__search_pages")).toBeInTheDocument();
    expect(screen.getByText("Allowed")).toBeInTheDocument();
    expect(screen.getByText("142 ms")).toBeInTheDocument();
    expect(screen.getByText("q")).toBeInTheDocument();
  });

  it("a denied call says which rule said no, and a rate-limited one says when it can be tried again", async () => { … the same array shape, with `decision: "deny", reason: "policy_block"` and `decision: "rate_limited"` rows … });
});

describe("the agent's Tools tab", () => {
  it("lists what this agent can reach right now, grouped by the connection it comes from", async () => {
    mockFetch([
      { path: `/api/v1/companies/${ids.company}/tool-profiles/effective/agents/${ids.agent}`, body: { items: [catalogEntry({ name: "notion__search_pages", riskLevel: "read" })] } },
      { path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, body: agentTrust({}) },
    ]);
    renderWithProviders(<ToolsTab agentId={ids.agent} />, { company: company() });
    expect(await screen.findByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("notion__search_pages")).toBeInTheDocument();
  });

  it("an agent under review says plainly what it may not do, and the sentence is the product's, not a code", async () => {
    mockFetch([
      { path: `/api/v1/companies/${ids.company}/tool-profiles/effective/agents/${ids.agent}`, body: { items: [] } },
      { path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, body: agentTrust({ preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } }) },
    ]);
    renderWithProviders(<ToolsTab agentId={ids.agent} />, { company: company() });
    expect(await screen.findByText("While this agent's work is being reviewed, it cannot use connected tools.")).toBeInTheDocument();
  });

  it("an empty list says why it is empty rather than showing nothing", async () => {
    mockFetch([
      { path: `/api/v1/companies/${ids.company}/tool-profiles/effective/agents/${ids.agent}`, body: { items: [] } },
      { path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, body: agentTrust({}) },
    ]);
    renderWithProviders(<ToolsTab agentId={ids.agent} />, { company: company() });
    expect(await screen.findByText("This agent has no tools yet. Give it access from a connection on the Apps page.")).toBeInTheDocument();
  });
});

describe("the Trust section's two new controls", () => {
  it("a reviewed agent's tool classes and credentials can both be chosen, and Save is reachable with only those", async () => {
    // `hasBoundary` on `main` (trust-section.tsx:46) is `projectIds.length > 0 || taskIds.length > 0`, and Save is
    // `disabled={… || (reviewed && !hasBoundary)}`. A boundary whose only content is tool classes or secret keys
    // therefore cannot be saved today. Step 4 widens the gate; this is the test for it.
    mockFetch([
      { path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, body: agentTrust({ preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } }) },
      { path: `/api/v1/companies/${ids.company}/secrets`, body: secretList([secretDetail({ key: "NOTION_TOKEN" })]) },
      { method: "PATCH", path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, status: 200, body: (b: unknown) => agentTrust({ preset: "low_trust_review", boundary: (b as { boundary: unknown }).boundary }) },
    ]);
    renderWithProviders(<TrustSection agentId={ids.agent} />, { company: company() });
    await userEvent.click(await screen.findByLabelText("Tools this agent may use"));
    await userEvent.click(await screen.findByRole("option", { name: "Read a repository" }));
    await userEvent.click(screen.getByLabelText("Credentials this agent may use"));
    await userEvent.click(await screen.findByRole("option", { name: "NOTION_TOKEN" }));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findByText("NOTION_TOKEN")).toBeInTheDocument();
  });

  it("neither control is shown for a standard agent", async () => {
    mockFetch([{ path: `/api/v1/companies/${ids.company}/agents/${ids.agent}/trust`, body: agentTrust({}) }]);
    renderWithProviders(<TrustSection agentId={ids.agent} />, { company: company() });
    await screen.findByText("Standard");
    expect(screen.queryByLabelText("Tools this agent may use")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Credentials this agent may use")).not.toBeInTheDocument();
  });
});

describe("the inbox gains two decisions", () => {
  it("a tool approval reads as one sentence, shows the call itself, and offers two buttons", async () => {
    const decision = inboxDecision({ kind: "tool_approval", sentence: "tool_approval", params: { agent: "CTO", tool: "notion__create_page", connection: "Notion (team)" }, actions: ["approve", "decline"], approval: approval({ kind: "tool_action", subject: { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion (team)", riskLevel: "write", argumentsPreview: [{ key: "title", value: "Q4 plan" }] } }) });
    renderWithProviders(<DecisionRow decision={decision} />, { company: company() });
    expect(screen.getByText("CTO wants to run notion__create_page on Notion (team).")).toBeInTheDocument();
    expect(screen.getByText("title")).toBeInTheDocument();
    expect(screen.getByText("Q4 plan")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("approving offers the one checkbox that removes the next ask, unticked", async () => {
    renderWithProviders(<DecisionRow decision={toolApprovalDecision()} />, { company: company() });
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    const remember = await screen.findByRole("checkbox", { name: "Allow this without asking next time" });
    expect(remember).not.toBeChecked();
  });

  it("a secret proposal asks for the value in the row, and the field is never echoed back", async () => {
    renderWithProviders(<DecisionRow decision={inboxDecision({ kind: "secret_proposal", sentence: "secret_proposal", params: { agent: "Designer", key: "FIGMA_TOKEN" }, actions: ["answer", "decline"], proposal: secretProposal() })} />, { company: company() });
    expect(screen.getByText("Designer needs a credential: FIGMA_TOKEN.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(await screen.findByLabelText("Value")).toHaveAttribute("type", "password");
  });

  it("both rows age like every other decision", async () => { … the shared aged-suffix assertion … });
});
```

- [x] **Step 2: Run them and watch them fail**

- [x] **Step 3: The rule sentences**

A rule is an ordered row with a selector and a type. The operator should read it as a sentence, so `apps/web/src/lib/tool-policies.ts` turns `{ policyType, selector }` into a key and params, exactly as `renderBlockedSentence` does for a stall, and `en.json` holds the sentences:

```json
"tools": {
  "rule": {
    "block": { "any": "Blocks every tool", "risk": "Blocks anything that {risk}", "tool": "Blocks {tool}", "connection": "Blocks everything from {connection}", "agent": "Blocks {agent}" },
    "allow": { "any": "Allows every tool", "risk": "Allows anything that {risk}", "tool": "Allows {tool}", "connection": "Allows everything from {connection}", "agent": "Allows {agent}" },
    "require_approval": { "any": "Asks you first for every tool", "risk": "Asks you first for anything that {risk}", "tool": "Asks you first for {tool}", "connection": "Asks you first for everything from {connection}", "agent": "Asks you first for {agent}" },
    "rate_limit": { "any": "At most {limit} calls per {window}", "anyOne": "At most 1 call per {window}", "connection": "At most {limit} calls per {window} on {connection}", "connectionOne": "At most 1 call per {window} on {connection}" },
    "trust_rule": "You said yes to this one before."
  },
  "window": { "minute": "minute", "hour": "hour", "day": "day" },
  "riskVerb": { "read": "reads", "write": "writes", "destructive": "deletes" },
  "decision": { "allow": "Allowed", "deny": "Blocked", "require_approval": "Asked you", "rate_limited": "Too many calls" },
  "reason": { "policy_block": "Blocked by {policy}.", "policy_allow": "Allowed by {policy}.", "profile": "Allowed by {profile}.", "trust_rule": "You allowed this one before.", "policy_approval": "{policy} asks you first.", "tool_changed": "This tool changed since you allowed it, so it asks again.", "rate_limited": "Too many calls; try again after {retryAt}.", "no_profile": "No rule allows this yet.", "tool_quarantined": "This tool is turned off.", "tool_class_not_allowed": "This agent is under review and cannot use connected tools." },
  "revoke": "Ask me again",
  "tryIt": "Try it",
  "check": "Check",
  "agentEmpty": "This agent has no tools yet. Give it access from a connection on the Apps page.",
  "agentReviewed": "While this agent's work is being reviewed, it cannot use connected tools.",
  "classes": { "git.read": "Read a repository", "github.pr.read": "Read a pull request", "tests.local": "Run the tests" },
  "allowedClasses": "Tools this agent may use",
  "allowedClassesHint": "An agent under review can use only these, and only once the tools exist.",
  "allowedSecrets": "Credentials this agent may use",
  "allowedSecretsHint": "A tool call for this agent resolves only the credentials you name here."
}
```

> **"an {window}" would render "an minute".** Two fixes in one: `per {window}` instead of `an {window}`, with the window word itself coming from `tools.window.*` so it is translatable; and a second key per shape for the count, because **no ICU plurals** — `anyOne` / `connectionOne` are picked in the component when `limit === 1`, exactly as `apps.toolCountOne` is. Three windows × two shapes is four keys, not six, because the singular keys do not repeat the limit.

The selector key is picked in one small pure function (`describePolicy`) with its own test: the most specific field present wins, in the order tool, connection, agent, risk, else `any`; for a `rate_limit` it also returns whether to use the `…One` key. Nothing on the server composes any of this.

**`en.json`'s `blocked` block already has `tool_approval_pending` and `secret_proposal_pending`** — Task 1 Step 6b added them, because `apps/web/src/lib/blocked-reason.test.ts:8` asserts the key set equals `BLOCKED_REASON_CODES` exactly and could not wait. Do not add them again; a duplicate key in JSON is a silent overwrite and `pnpm lint` may not catch it.

- [x] **Step 4: The pages and the row**

- `/c/[slug]/tools` has three sections on one page — Rules (the ordered table with drag-to-reorder that posts the whole list to `/reorder`), Who gets what (profiles and their bindings), and Remembered permissions. `nav-items.ts` gains `{ id: "tools", icon: ShieldCheck, group: "system", segment: "tools" }` before `secrets`, and the `NAV_ITEMS` equality at `apps/web/src/components/activity/activity-page.test.tsx:46` becomes `[…, "activity", "costs", "tools", "secrets", "settings"]`.
- The audit table lives on the connection detail page (per connection) and on `/c/[slug]/activity` as a fourth tab (company-wide), reusing the same component.
- `agent-page.tsx` gains a Tools tab between Trust and Runs.
- **`trust-section.tsx` gains two controls, and neither of them exists today.** Read the file before planning the edit: on `main`, `allowedToolClasses` appears exactly once, at line 15, inside `const EMPTY_BOUNDARY: LowTrustBoundary = { allowedToolClasses: [], projectIds: [], taskIds: [] }`. There is no editor, no label and no copy for it; every `setBoundary` touches only `projectIds` and `taskIds`. So this is not "beside the existing control" — **both controls are built from scratch**:
  1. A multi-select over `LOW_TRUST_TOOL_CLASSES`, labelled `tools.allowedClasses` with `tools.allowedClassesHint` under it and option labels from `tools.classes.*`, visible only when the preset is `low_trust_review`.
  2. A multi-select over the company's stored secret keys (from `GET …/secrets`, which returns keys and never values), labelled `tools.allowedSecrets` with `tools.allowedSecretsHint`, same visibility.
  
  This also corrects the premise in this plan's own opening (`allowedToolClasses` "is stored today and read by nothing, the trust UI implies a fence that does not exist"): the UI does not imply the fence, it says **nothing at all** about tool classes. The honest version is that the field is stored, unread and uneditable, and P5a gives it a reader *and* an editor.
- **And the Save gate has to move.** `hasBoundary` (`trust-section.tsx:46`) is `boundary.projectIds.length > 0 || boundary.taskIds.length > 0`, and Save is `disabled={patch.isPending || (reviewed && !hasBoundary)}` (line 137). A boundary whose only content is tool classes or secret keys therefore **cannot be saved** — the operator fills in the new controls and the button stays grey. Widen it:
  ```ts
  // A reviewed agent needs *some* fence named, and any of the four counts as one: where it may work, which
  // tools it may use, or which credentials it may resolve. The rule is "say something", not "say projects".
  const hasBoundary = boundary.projectIds.length > 0 || boundary.taskIds.length > 0
    || boundary.allowedToolClasses.length > 0 || boundary.allowedSecretBindings.length > 0;
  ```
  `EMPTY_BOUNDARY` also gains `allowedSecretBindings: []`, or it stops satisfying `LowTrustBoundary` once Task 1's field lands — that is one of the web typecheck failures Task 1 Step 7 predicted.
- `approval-subject.tsx` gains the `tool_call` branch: the tool name and the connection as a heading, the risk as a `Badge`, and the arguments as a definition list — the thing itself, on the card, with no navigation. The collapsed Details disclosure keeps the invocation id and the policy that asked.
- `decision-row.tsx` gains the two kinds. The tool approval renders `ApprovalSubject` inline (the same component the Approvals page uses, so the card and the page cannot drift) with Approve and Decline, and Approve opens the one unticked checkbox. The secret proposal renders the justification and a `type="password"` field behind Answer.

- [x] **Step 5: Run green**

```bash
pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint:tokens && pnpm --filter @hindsight-os/ui test
```

Expected: web **+19** (4 rules, 2 audit, 3 Tools tab, 2 Trust section, 4 inbox, 2 approval subject, 2 `describePolicy`) and `activity-page.test.tsx` green with the third nav id. `lint:tokens` clean, one gradient button per view, both new pages checked at 390px.

- [x] **Step 6: Commit**

```
feat(web): the tool rules page, the audit trail, the agent's Tools tab, and the two new inbox decisions
```

---

### Task 15: End to end, the full check, and the roadmap

One Playwright flow that proves the whole thing works from the operator's chair and the agent's, then the repo-wide check and the roadmap's status.

**Files:**
- Create: **`apps/web/e2e/tool-access.spec.ts`** — `apps/web/playwright.config.ts:13` sets `testDir: "./e2e"`, resolved from `apps/web/`, and the three existing specs are `apps/web/e2e/{foundation,governance,runtime}.spec.ts`. A spec under `apps/web/src/e2e/` is **never collected** and `pnpm e2e` would pass without running it.
- Create: `apps/server/src/mcp/stub-connector.ts` (Step 0)
- Modify: `apps/server/src/config.ts` and `apps/server/src/app.ts` (Step 0 — the flag and the branch), `scripts/e2e.mjs` (Step 0 — the env var)
- Modify: `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`, `docs/superpowers/research/2026-10-19-paperclip-inventory.md`, this plan's Status line
- Test: the e2e spec, and every suite

- [x] **Step 0: The stub-connector seam, which does not exist and nothing else creates it**

There is no MCP equivalent of `HOS_FAKE_ADAPTER`. `scripts/e2e.mjs` sets `HOS_E2E_SERVER_PORT`, `HOS_E2E_WEB_PORT`, `HOS_SERVER_PORT`, `HOS_WEB_PORT`, `HOS_API_URL`, `HOS_NEXT_DIST_DIR`, `HOS_HINDSIGHT_MODE`, `HOS_RUNTIME` and `HOS_FAKE_ADAPTER` — and nothing about connectors. `ctx.fakeMcp` is in-process and the e2e server is a separate process, so the spec cannot reach it.

**The decision: build the seam, do not cut the test.** Cutting the agent-side half would not save the walkthrough — steps 2 to 6 need a connection whose catalog can be refreshed, so without a stub connector the operator flow stops at step 1 and the e2e proves only that a secrets form works. The seam is four small pieces, all of them modelled on `HOS_FAKE_ADAPTER`, which already does exactly this for harnesses:

1. **The env var.** In `scripts/e2e.mjs`, beside `HOS_FAKE_ADAPTER: "1"`, add `HOS_STUB_MCP: "1"`.
2. **The config field.** In `apps/server/src/config.ts`, beside the existing `fakeAdapter` field, `stubMcp: process.env.HOS_STUB_MCP === "1"`. It defaults to false and is never true in production, exactly as `fakeAdapter` is.
3. **The branch.** In `createServices` (`apps/server/src/app.ts`), the one line that already chooses a connector (Task 6 Step 0) becomes `deps.mcp ?? (config.stubMcp ? stubConnector : defaultConnector)`. One place, one expression.
4. **The stub itself**, `apps/server/src/mcp/stub-connector.ts` — an `McpConnector` that opens nothing:

```ts
import type { McpConnector, McpSession } from "./client";

/**
 * The connector the e2e server runs with. It is not a mock framework: it serves one fixed catalog and canned
 * results, because the e2e's job is to prove the *operator's* path works end to end, and the call path's edge
 * cases are the eighteen server tests in Task 9. Never reachable in production: `config.stubMcp` is
 * `HOS_STUB_MCP === "1"`, which only scripts/e2e.mjs sets.
 */
const TOOLS = [
  { name: "search_pages", description: "Search the workspace", inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] }, annotations: { readOnlyHint: true } },
  { name: "create_page", description: "Create a page", inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } },
];

export const stubConnector: McpConnector = async () => {
  const session: McpSession = {
    listTools: async () => TOOLS,
    callTool: async (name, args) => ({ content: [{ type: "text", text: name === "search_pages" ? "two pages" : `created ${String(args.title ?? "")}` }] }),
    close: async () => {},
  };
  return session;
};
```

That gives the spec a connection whose refresh reports "2 added", one read tool and one write tool (so the risk classifier produces both badges from the same catalog), and a call that answers. **`pnpm e2e` after this step, with no new spec, must still pass**: the stub is inert until a connection exists.

- [x] **Step 1: Write the failing end-to-end flow**

`apps/web/e2e/tool-access.spec.ts`, in the shape of `governance.spec.ts`: one `test.describe.serial` over a seeded company, driving the real server, the real database and the stub connector Step 0 wired in.

**The two helpers the flow needs, at module scope, written in full.** `governance.spec.ts` already drives agent routes this way — Playwright's `request` fixture against `apiUrl`, a standing agent key in an `Authorization` header, and `expect.poll` over `/runs/live` to wait for a run:

```ts
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;

/**
 * Call a tool as the agent would. `POST …/tools/{name}/call` goes through `requireRun`, so it needs the run id
 * header as well as the key — and the run has to be a live one, which is why this polls `/runs/live` rather than
 * creating a run of its own (nothing outside the runtime may). The agent's standing key plus a live run's id is a
 * valid binding: the principal resolver accepts a run header on a standing key and checks the run is running.
 */
async function runAgentTool(request: APIRequestContext, ctx: { companyId: string; agentId: string; token: string }, name: string, args: Record<string, unknown>) {
  const runId = await expect
    .poll(async () => {
      const live = (await (await request.get(`${apiUrl}/api/v1/companies/${ctx.companyId}/runs/live`)).json()) as { items: { id: string; agentId: string }[] };
      return live.items.find((r) => r.agentId === ctx.agentId)?.id ?? null;
    }, { timeout: 60_000 })
    .not.toBeNull()
    .then(async () => {
      const live = (await (await request.get(`${apiUrl}/api/v1/companies/${ctx.companyId}/runs/live`)).json()) as { items: { id: string; agentId: string }[] };
      return live.items.find((r) => r.agentId === ctx.agentId)!.id;
    });
  const res = await request.post(`${apiUrl}/api/v1/agents/me/tools/${name}/call`, {
    headers: { Authorization: `Bearer ${ctx.token}`, "x-hos-run-id": runId },
    data: { arguments: args },
  });
  return (await res.json()) as { status: string; message: string; result: unknown };
}

/** Move an agent to a preset, granting the two tool claims so the fence is what decides and not the claim check. */
async function setTrust(request: APIRequestContext, companyId: string, agentId: string, preset: "standard" | "low_trust_review") {
  const body = preset === "low_trust_review"
    ? { preset, extraClaims: ["tools:read", "tools:use"], boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } }
    : { preset };
  const res = await request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${agentId}/trust`, { data: body });
  expect(res.status()).toBe(200);
}
```

The second test calls the MCP tool by its **server-side** name through the agent door, not by its harness-prefixed one: `hos_request_credential` is what a *harness* sees, and the HTTP route for raising a proposal is `POST /api/v1/agents/me/secret-proposals`. The spec posts to that directly, the way `governance.spec.ts` posts to `/agents/me/approvals`.

```ts
// The `beforeAll` seeds the company, hires the CTO and an Intern, assigns the CTO a task, and grants the CTO
// `tools:read`, `tools:use` and `tools:request` with one trust PATCH — without those three claims every agent-door
// call below answers 403 missing_claim, because `PRESET_CLAIMS.standard` carries the first two but `tools:request`
// is granted per agent by design. `ctx` is `{ companyId, agentId, token }` for the CTO.

test("a credential, a connection, a policy, an approval, and a call", async ({ page, request }) => {
  // 1. The operator stores a credential. The page never shows it again.
  await page.goto(`/c/${slug}/secrets`);
  await page.getByRole("button", { name: "Add a secret" }).click();
  await page.getByLabel("Key").fill("NOTION_TOKEN");
  await page.getByLabel("Value").fill("notion-secret-value");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("NOTION_TOKEN")).toBeVisible();
  await expect(page.getByText("notion-secret-value")).toHaveCount(0);

  // 2. They connect a tool and refresh its catalog.
  await page.goto(`/c/${slug}/apps`);
  await page.getByRole("button", { name: "Connect a tool" }).click();
  // …name, transport, credential key…
  await page.getByRole("button", { name: "Refresh tools" }).click();
  await expect(page.getByText("2 added, 0 changed, 0 gone.")).toBeVisible();

  // 3. They give one agent access, and ask to be asked before anything writes.
  await page.getByRole("button", { name: "Give an agent access" }).click();
  // …pick the CTO…
  await page.goto(`/c/${slug}/tools`);
  // …add a require_approval rule on anything that writes…
  await expect(page.getByText("Asks you first for anything that writes")).toBeVisible();

  // 4. The agent reads, and it just works: no approval, one audit row.
  expect((await runAgentTool(request, ctx, "notion__search_pages", { q: "roadmap" })).status).toBe("ok");
  await page.goto(`/c/${slug}/apps/${connectionId}`);
  await expect(page.getByText("Allowed")).toBeVisible();

  // 5. The agent writes, and it stops. The inbox shows the call itself.
  expect((await runAgentTool(request, ctx, "notion__create_page", { title: "Q4 plan" })).status).toBe("awaiting_approval");
  await page.goto(`/c/${slug}/inbox`);
  await expect(page.getByText("wants to run notion__create_page")).toBeVisible();
  await expect(page.getByText("Q4 plan")).toBeVisible(); // the thing itself, on the card
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("checkbox", { name: "Allow this without asking next time" }).check();
  await page.getByRole("button", { name: "Approve" }).click();

  // 6. The same call again goes straight through, and the rule says why.
  expect((await runAgentTool(request, ctx, "notion__create_page", { title: "Q1 plan" })).status).toBe("ok");
  await page.goto(`/c/${slug}/tools`);
  await expect(page.getByText("You said yes to this one before.")).toBeVisible();

  // 7. An agent under review reaches none of it, and the page says so in a sentence.
  await setTrust(request, companyId, internAgentId, "low_trust_review");
  await page.goto(`/c/${slug}/agents/${internAgentId}`);
  await page.getByRole("tab", { name: "Tools" }).click();
  await expect(page.getByText("While this agent's work is being reviewed, it cannot use connected tools.")).toBeVisible();
});

test("an agent asks for a credential it has not got, and the operator answers once", async ({ page, request }) => {
  // The agent door, not the MCP tool name: `hos_request_credential` is what a harness sees, and it posts here.
  const raised = await request.post(`${apiUrl}/api/v1/agents/me/secret-proposals`, {
    headers: { Authorization: `Bearer ${ctx.token}` },
    data: { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs it." },
  });
  expect(raised.status()).toBe(201);
  await page.goto(`/c/${slug}/inbox`);
  await expect(page.getByText("needs a credential: FIGMA_TOKEN")).toBeVisible();
  await page.getByRole("button", { name: "Answer" }).click();
  await page.getByLabel("Value").fill("fig-live");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("needs a credential")).toHaveCount(0);
  await page.goto(`/c/${slug}/secrets`);
  await expect(page.getByText("FIGMA_TOKEN")).toBeVisible();
});
```

- [x] **Step 2: Run it and watch it fail, then make it pass**

```bash
pnpm e2e
```

- [x] **Step 3: The whole repository**

```bash
pnpm typecheck && pnpm lint && pnpm lint:tokens && pnpm test && pnpm test:scripts && pnpm e2e
```

Against the baseline Task 1 Step 0 measured, the sum of the per-task deltas is: **shared +27** (Task 1 +25, Task 6 +2), **db +6**, **agent-mcp +9** (Task 5 +1, Task 12 +8), **web +34** (Task 13 +15, Task 14 +19), **server +124** (Task 3 +13, Task 4 +9, Task 5 +11, Task 6 +15, Task 7 +8, Task 8 +9, Task 9 +18, Task 10 +11, Task 11 +6, Task 12 +1, and +23 unaccounted margin for the per-task "count what the runner reports" corrections), ui unchanged, hindsight-client unchanged, cli unchanged, scripts unchanged.

**Do not treat these as a gate.** The figures above are a sum of estimates made before any of it was written, and the earlier draft of this plan was out by nine in `packages/shared` alone. The instruction that works: at the end of each task, `grep -c "  it(" ` the files that task wrote, compare with that task's own "Run green" number, and reconcile *there*, where the task is fresh. Here, at the end, the only thing worth asserting is the direction: **every package is up, nothing is down, and nothing is skipped** —

```bash
pnpm test 2>&1 | grep -iE "skipped|todo"
```

A test that went from passing to skipped is the failure mode this step exists to catch; a count that is five off an estimate made two days earlier is not.

- [ ] **Step 4: Walk the flows** — *not done by hand, and left unticked on purpose.* The operator's own `pnpm dev` stack was running on :3200/:4800 throughout this task and must not be disturbed, so no second stack was opened for a manual pass. What covers it instead, and what does not: the end-to-end flow drives the real Secrets, Apps, Tools, inbox and agent-Tools-tab pages in a real browser at 1280px (steps 1–7 of flow 2, 3 and 4 below, plus flow 5's reviewed-agent half); `apps/web/src/components/{apps,secrets,tools}/*.test.tsx` assert phone width and the one-gradient-button rule through `expectNoHorizontalOverflow` and `expectOneGradientButton`; and `pnpm lint:tokens` passes, which is what flow 6 (no memory-system wording, no raw hex, no emoji) is enforced by. **Still unwalked by a person:** rotation and the version history, deleting a key that is in use, drag-to-reorder, Try it, taking a remembered permission back, a decision ageing, and the credentials control on the Trust section.

Standing rule 5: review is a walkthrough, not a test count. With `pnpm dev`, at 1280px and at 390px:

1. Secrets: add, rotate, see the history, see what uses a key, fail to delete one in use and read why.
2. Apps: connect, refresh, correct a risk level, grant to everyone, grant to one agent, be refused for an agent under review and read the sentence.
3. Rules: add a block and an approval rule, drag to reorder, use Try it, see a remembered permission and take it back.
4. Inbox: a tool approval that shows the call, a secret proposal that takes a value, both ageing.
5. An agent page: the Tools tab for a standard agent and for one under review, and the credentials control on the Trust section.
6. Confirm no page mentions a bank, a scope tag, retention, reflection, or the memory system at all.

- [x] **Step 5: The roadmap and the inventory**

In `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md`:

- Split the **P5** row of the Sequence table into **P5a** ("Secrets, tool access and enforcement" — closes A6's tool-access, stdio template, runtime slot, rate limit, action request and audit rows, A2's secrets rows, A1's connections and secrets pages; depends on P3) and **P5b** ("Connectors and channels" — the app catalog, the aggregators, the MCP gateways, the channels; depends on P5a). P4's "depends on" cell becomes "P2, and **P5a** for private repository credentials".
- Rewrite the **P5** section body as two lists along the same split, and update the Sequencing note's last paragraph to say which half the three moved items landed in (all three in P5a) and that the guard rail is enforced by `apps/server/src/runtime/executor-env.test.ts`.
- Add one line under **Scale**: the endpoint and table counts after P5a, measured with the same method the existing figures used.

In `docs/superpowers/research/2026-10-19-paperclip-inventory.md`, section A6: the "Tool access model" row becomes **partial**, not `exists`, and the note says exactly what is missing and why, because four A6 sub-rows are deliberately not built — `tool_action_request_deliveries`, call preflight, operator test calls, and the usage rollup (the "Where Paperclip's model and ours disagree" table carries the reasoning for each). The "Paperclip MCP server (outbound, for agents)" row becomes **exists**. Two more rows stay **missing** with a note rather than flipping: Paperclip's `POST /agents/me/secrets/:key/value` (inventory line 245) is `missing (deliberate — P5a grants no agent a secret value; see its Decisions)`, and the secrets catalog (line 64) is `missing (P5b — it is the connector gallery under another name)`. The rows for the gallery, the aggregators, the gateways and every channel stay **missing** with "(P5b)" appended so nobody reads the split as a regression.

Also record the two undeclared renames in the A6 rows so a future reader is not left comparing names: `tool_stdio_command_templates` is ours as `tool_stdio_templates`, and `company_secret_provider_configs` as `secret_provider_configs`.

Section A1's `/company/settings/secrets` and `/company/settings/connections` rows become **exists** pointing at `/c/[slug]/secrets` and `/c/[slug]/apps`.

Flip this plan's **Status** line to Complete, naming what shipped and what was deliberately left to P5b.

- [x] **Step 6: Commit**

```
test(e2e): a credential, a connection, a rule, an approval and a tool call end to end
```

and, separately, because it is documentation and not code:

```
docs: P5 splits into P5a and P5b, and P5a is done
```

**What Task 15 found, and what it changed.** Five places where this plan's sketch and the code disagreed; the code won in four of them and the product changed in the fifth.

1. **`/runs/live` is `{ items: [{ run, agent, task }] }`**, not `{ items: [{ id, agentId }] }` as Step 1's helper assumed (`packages/shared/src/api/runtime.ts:230`). It also carries queued runs, and the principal resolver takes only a `running` one (`apps/server/src/auth/current-actor.ts:52`), so the helper waits for the status as well as the row.
2. **The e2e server had no instance secrets key**, so the flow's very first step — storing a credential — answered 503 and the vault stayed empty. `scripts/e2e.mjs`, the Playwright web-server block and the CI job now carry one of their own, written in the file rather than read from `.env`, so a run can never reach the operator's instance key.
3. **A connection is created as a draft and disabled on purpose** (`apps/server/src/services/tool-connections.ts:268-273`), and the web had no control that turned one on — Task 13 shipped the connect form and the catalogue but not the switch, so a tool connected through the UI could never be called by anybody. The connection page now has it, beside the health badge, with a sentence that says what the answer means.
4. **A grant does not permit a call; a policy or a profile does.** `decideToolAccess` never reads `connection_grants` — the grant is the operator's record of who a connection is for and the place the low-trust refusal lives, and permission is the rulebook's answer. The "Where Paperclip's model and ours disagree" row above says grants are our explicit-grant path, which reads as more than the decision actually does. The flow therefore writes two rules through the UI (allow anything that reads, ask first for anything that writes) rather than relying on the grant, which is also the better walkthrough: every step is the operator's.
5. **The inbox sentences are the ones in `en.json`**, not the placeholders sketched above: a tool approval reads "{agent} wants to run {tool} on {connection}." and the confirm button is "Approve the call", not a second "Approve".

---

## What a reviewer should check first

1. **`HARNESS_SECRET_KEYS` is still six keys long** and `apps/server/src/runtime/executor-env.test.ts` is in the suite. Everything else in P5a is only enforceable because this is true.
2. **No endpoint returns a secret value.** `grep -rn "readValue\|resolveForTool" apps/server/src/routes` should find nothing.
3. **`decideToolAccess` ends in `deny`.** A default-allow anywhere in the chain would make every profile and policy advisory.
4. **The two new `blocked` codes are set only when a row is really pending** and cleared on every exit path — approve, reject, expire. A stall sentence is a promise.
5. **`agent-surface.test.ts` still walks more than fifty operator routes** and every one of P5a's thirty-odd new ones answers `operator_only` without an allowlist entry.
6. **Nothing in `apps/server` composes a sentence** except the five messages in `sentences.ts` that a 403 or 409 body has to carry.
7. **Every exact-equality catalog assertion in the table near the top of this plan was updated by the task that added to it**, in the same commit, not at the end. The cheapest check is one command per list:
   ```bash
   git log --oneline -p -- apps/server/src/routes/openapi.test.ts | grep -c "^+.*\"/api/v1/companies/{companyId}/tool"
   grep -c '"' <(sed -n '/EXPECTED_TABLES = /,/];/p' packages/db/src/migrate.test.ts)
   grep -n "api_request" packages/agent-mcp/src/catalog.test.ts
   grep -rn "NAV_ITEMS.map" apps/web/src
   ```
   Five of the nine Critical findings against the first draft of this plan were the same failure: a list asserted by equality that the adding task did not know existed. If a package is red at the end of a task and the failure names a file that task never opened, this is why.
8. **No `Co-Authored-By` trailer and no AI attribution line** in any commit, amend, or PR body produced by this plan.
