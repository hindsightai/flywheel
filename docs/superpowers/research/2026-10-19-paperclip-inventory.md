# Paperclip → Hindsight-OS feature inventory and gap map

Source of truth for the parity plan. Produced 2026-10-19 by reading the Paperclip source at `/Users/christopher/repos/paperclip` (pnpm monorepo: `server/`, `ui/`, `cli/`, `packages/*`, `skills/`, `docker/`, `integrations/`, `evals/`, `tools/`) and Hindsight-OS main at `f3abaed`/`f5d4b8f` (`apps/server`, `apps/web`, `packages/{db,shared,ui,hindsight-client}`). Paperclip file paths are cited relative to its repo root.

Shapes differ structurally: Paperclip UI is a Vite + React-Router SPA (`ui/src/App.tsx`, ~155 page modules in `ui/src/pages/`); Hindsight-OS is a Next.js app-router shell (`apps/web/src/app/[locale]/c/[slug]/**`). Paperclip server is Express routers (`server/src/routes/*.ts`, ~90 files, ~810 distinct endpoints); Hindsight-OS is Hono + zod-openapi (`apps/server/src/routes/*.ts`, 9 files, 48 endpoints). Paperclip DB: 290 tables across `packages/db/src/schema/*.ts`; Hindsight-OS: 12 tables in `packages/db/src/schema.ts` (schema `hindsight_os`).

Status key: **exists** / **partial** / **missing**. HOS = Hindsight-OS.

## A1. Web UI routes and pages

| Paperclip route (`ui/src/App.tsx`) | What it does | HOS status |
|---|---|---|
| `/dashboard`, `/dashboard/live` (`pages/Dashboard.tsx`, `DashboardLive.tsx`) | Company home: attention, live runs, stats | partial: `/c/[slug]/overview` has counts + inbox slice, no live runs |
| `/timeline` (`pages/Timeline.tsx`) | Cross-entity chronological feed | missing |
| `/onboarding` (`lib/onboarding-route.ts`) | First-run wizard | partial: `/companies/new` creates a company only |
| `/companies` (`pages/Companies.tsx`) | Multi-company list/switch | exists: `company-switcher.tsx`, `GET /api/v1/companies` |
| `/company/settings` (+ ~20 subroutes) | Company settings hub | partial: single `/c/[slug]/settings` |
| `/company/settings/connections` (`CompanyConnections.tsx`) | Per-company tool/app connections | exists (P5a): `/c/[slug]/apps` and `/c/[slug]/apps/[connectionId]` — connect, refresh the catalogue, correct an effect, turn the connection on, grant it |
| `/company/settings/secrets` (`Secrets.tsx`) | Company secret vault UI | exists (P5a): `/c/[slug]/secrets` — store, replace, version history, fingerprint, what uses a key. No value is ever shown again |
| `/company/settings/members`, `/invites`, `/access` | Members, roles, invites | missing |
| `/company/export`, `/company/import` | Company portability | missing |
| `/company/settings/instance/{profile,environments,access,experimental,plugins,adapters}` | Instance-level settings | missing. HOS has no instance-level settings at all (they need instance admins, which need real users, which are P6) — but the one page under here that P4a does ship is **environments**, company-scoped at `/c/[slug]/environments`: the list with each place's driver, provider, status and last probe, the detail panel with the configuration as vault keys, the probe button and the open leases |
| `/apps`, `/apps/connect`, `/apps/gateways/*`, `/apps/advanced/*` (`features/connections/**`) | App store, OAuth connect, MCP gateways, tool profiles/audit | partial (P5a): the rules, profiles, remembered permissions and audit are `/c/[slug]/tools`; the app store, the connect wizard and the gateway pages are P5b |
| `/skills/sources`, `/skills/studio/*` | Skill repos + authoring/test IDE | missing |
| `/plugins/:pluginId`, `/:pluginRoutePath/*` | Plugin-contributed pages | missing |
| `/org` (`OrgChart.tsx`, `Org.tsx`) | Org chart | exists: `/c/[slug]/org`, `GET /companies/{id}/org-chart` |
| `/agents`, `/agents/:id[/:tab][/runs/:runId]`, `/agents/new` | Roster, hire wizard, agent detail with runs/instructions/tools/skills tabs | partial: roster/hire/edit/retire only; no runs, tools, instructions, skills tabs |
| `/chats`, `/chats/:agentRef` | Direct chat with an agent | missing |
| `/projects`, `/projects/:id/{overview,issues,workspaces,configuration,budget}` | Projects + per-project budget/workspaces | partial: list/detail only |
| `/issues`, `/issues/:id`, `/search` | Task board + detail + full-text search | exists: `/c/[slug]/tasks`, `tasks/[identifier]`; search via `command-palette.tsx` |
| `/goals`, `/goals/:goalId` | Goals + detail | exists |
| `/inbox/{mine,recent,unread,blocked,all}`, `/inbox/requests` | Inbox views + join-request queue | partial: one inbox page, no filters, no join requests |
| `/approvals/{pending,all}`, `/approvals/:id` | Approval queue + detail | missing |
| `/activity`, `/activity/{runs,costs,budgets,timeline}` | Audit hub | partial: per-task thread only |
| `/costs` | Spend breakdowns | missing |
| `/artifacts`, `/board-chat` | Board-room chat + artifacts | missing |
| `/decisions`, `/decisions/queues/:key` | Decision inbox/queues | missing |
| `/routines`, `/routines/:id/:section` | Scheduled/triggered agent routines | missing |
| `/cases`, `/pipelines/*`, `/review-queue`, `/status`, `/learnings` | Pipeline/case management, status cards | missing |
| `/workspaces`, `/execution-workspaces/:id/{services,configuration,runtime-logs,issues,routines}` | Execution workspace detail | missing |
| `/auth`, `/cli-auth`, `/board-claim/:token`, `/u/:userSlug` | Auth, CLI device login, user profiles | missing |
| `/mcp-connect`, `/apps/assistant-connection` | Connect external assistants over MCP | missing |
| `/design-guide` | Design system reference | exists: `/dev/design` |
| Theming / dark mode | Light/dark | exists |
| i18n (`ui/src/i18n/locales`) | Localization | exists |

## A2. API resources and operations

| Paperclip resource (file) | Operations | HOS status |
|---|---|---|
| Companies `routes/companies.ts` | list/create/get/patch/delete, archive, branding, stats, timeline, artifacts, export + fidelity, import preview/apply, import jobs | partial: list/create/get/by-slug/patch/delete |
| Agents `routes/agents.ts` | CRUD, hire (`POST /companies/:id/agent-hires`), approve, pause/resume/terminate, clear-error, lifecycle retry, wakeup, `heartbeat/invoke`, runtime-state + reset-session, identity, config revisions + rollback, instructions bundle (get/patch/put/delete/diff/history/candidates/restore), permissions patch, per-agent API keys, skills, task sessions, org + `org.svg`/`org.png`, live runs, provider traces, Claude OAuth login + setup-token login sessions, adapter model detection | partial: list/create/get/patch/retire + memory. No runs, keys, instructions, permissions, lifecycle, adapters |
| Issues/Tasks `routes/issues.ts` (19.6k lines) | create/get/list/count/patch/delete, children, title, labels, search + extract, comments (CRUD, queued, steer/interrupt/order), documents (CRUD, revisions, restore, lock/unlock, annotations/threads), attachments, approvals link/unlink, work products + review doc, read state, inbox-archive, access grants, privacy constraints, interactions (ask/respond/accept/reject/skip/withdraw/cancel/verdicts), checkout/release/force-release, watchdog get/put/delete, monitor check-now, scheduled-retry retry-now, recovery actions, heartbeat-context, runner-goal + actions, diagnostics (blockers/wakes/subtree), plan decompositions, external objects, feedback votes/traces, low-trust promotions, stalled-review decision | partial: list/create/get/by-identifier/patch/delete, relations, thread, comments. Everything run-, lock-, approval-, interaction-, checkout-, watchdog-, diagnostics-related is missing |
| Projects `routes/projects.ts` | CRUD, access members, repositories, workspaces CRUD, workspace runtime commands/services | partial: list/create/get/patch |
| Goals `routes/goals.ts` | list/create/get/patch/delete | exists (HOS adds tree + by-slug) |
| Comments / Activity `routes/activity.ts` | company activity feed + create, per-issue activity, per-issue runs, run→issues, agent-action audit + CSV export | partial: per-task merged thread only |
| Documents (in issues/cases/pipelines/routines routes) | keyed docs per owner, revisions, restore, locks, annotation threads/comments, memberships | partial: CRUD + revisions; no locks, annotations, memberships |
| Approvals `routes/approvals.ts` | list/create/get, approve/reject/resubmit, comments, linked issues | missing |
| Budgets/Costs `routes/costs.ts` | cost events, finance events, summary, by agent/model/provider/project/user/biller, quota windows, subscriptions, budgets overview, budget patch per company and per agent, data quality, accounting invoices/adjustments/repair/retry/import/health/inspect | missing |
| Runs/Heartbeats (`routes/agents.ts`, `issues-checkout-wakeup.ts`) | `GET /companies/:id/heartbeat-runs`, `/live-runs`, `/heartbeat-runs/:runId` + `/events` + `/log` + `/provider-trace` + `/workspace-operations`, cancel, watchdog-decisions, `/instance/scheduler-heartbeats` | missing |
| Adapters `routes/adapters.ts` | list/get/patch/delete, install/reinstall/reload, `config-schema`, `ui-parser.js`, per-instance override | missing |
| Plugins `routes/plugins.ts` | list/install/upgrade/enable/disable/delete, config, dashboard, health, logs, jobs + runs, actions, bridge (data/action/SSE), webhooks, tools + execute, UI contributions, local folders | missing |
| Skills (`company-skills.ts`, `company-skill-policy.ts`, `teams-catalog.ts`) | company skills CRUD, versions, files, comments, stars, test inputs/runs/templates, fork precheck, update status, categories; skill sources (git) CRUD/refresh/discover/preview/adopt/branches; global catalog; skill policy; team catalog install | missing |
| Keys/Secrets (`secrets.ts`, `access.ts`) | company secrets CRUD + rotate + usage + access events + catalog; secret provider configs + health + default; agent-raised secret proposals approve/reject; user secret definitions + coverage + per-user values; `agents/me/secrets`; board API keys; agent API keys | partial (P5a): CRUD, rotate, versions, bindings, usage, access events, provider configs + health + default, proposals with approve/reject, user secret definitions, `GET /agents/me/secrets`, agent API keys all exist. Three stay out on purpose — the **catalog** (the gallery of known providers and their expected keys) is the connector gallery under another name and is **P5b**; **per-user values** need real users and are **P6**; `POST /agents/me/secrets/:key/value` is **deliberately not built** (a value an agent can read is a value it can echo into a comment — see the P5a plan's Decisions). Board API keys are P6 |
| Webhooks | chat webhooks (per provider, agentmail), voice webhooks, routine public triggers, plugin webhooks, OAuth callbacks (tools, Slack) | missing |
| Dashboards (`dashboard.ts`, `attention.ts`, `sidebar-badges.ts`, `summary-slots.ts`, `status-cards.ts`) | company dashboard, attention feed, sidebar badge counts, AI summary slots + revisions, status cards | partial: `routes/overview.ts` only |
| Onboarding `routes/onboarding-seed.ts` | `POST /companies/:id/onboarding-seed` (idempotent, revisioned, creates goal + agent + first issue in one txn) | missing |
| Auth (`auth.ts`, `access.ts`, `auth/better-auth.ts`) | sessions, profile, bootstrap claim, invites (get/revoke/landing/logo/onboarding/skills), join requests, members, user directory, admin users + company access, board-claim, CLI auth challenges, instance roles | partial: `routes/me.ts` returns a seeded local operator; no sessions, invites, roles, API keys |
| Instance (`instance-settings.ts`, `instance-database-backups.ts`, `cloud.ts`, `health.ts`, `liveness.ts`) | settings general/experimental, lifecycle, task drain, DB backups, cloud stacks, health/liveness | partial: health only |
| Environments `routes/environments.ts` | instance-scoped list/create/get/patch/delete, probe (saved and unsaved), capabilities, leases + release, custom image templates + setup sessions, login terminal | partial (P4a): company-scoped list/create/get/patch/delete, delete-impact, probe, probe-config (the unsaved probe), capabilities, leases + release. Custom images, setup sessions and the login terminal are P4b, and the capability model declares all three `false` so the page never offers them |
| Other Paperclip resources with no HOS counterpart | `cases`, `pipelines`, `routines`, `execution-workspaces`, `task-workspaces`, `decisions`, `decision-queues`, `decision-models`, `decision-training`, `chat-channels`, `email`, `voice-sessions`, `slack-tools`, `grok-bot`, `browser-use`, `tool-gateway`, `public-mcp`, `project-tools`, `connection-intents`, `ai-connections`, `fast-responses`, `folders`, `assets`, `agent-avatars`, `agent-commentary`, `announcements`, `customer-success`, `smoke-lab`, `dot-runner`, `managed-agent-profiles`, `remote-agent-profiles`, `built-in-agents`, `issue-tree-control`, `file-resources`, `resource-memberships`, `inbox-dismissals`, `inbox-agent-policy`, `user-profiles`, `org-chart-svg`, `llms`, `openapi` | missing (HOS serves OpenAPI via `OpenAPIHono`) |

## A3. Runtime: heartbeats, runs, adapters, delegation, approvals, budgets, trust

| Paperclip mechanism | Where | HOS |
|---|---|---|
| Heartbeat scheduler: per-agent `runtimeConfig.heartbeat` policy `enabled`, `intervalSec`, `wakeOnDemand`, `maxConcurrentRuns`, `skipTimerWhenNoActionableWork`, `maxDailyRuns`, `maxDailyCostCents` | `server/src/services/heartbeat/queue.ts:393-425` | missing |
| Timer heartbeats: `claimDueTimerHeartbeat`, scheduler loop, `/instance/scheduler-heartbeats` | `services/heartbeat/queue.ts`, `scheduling.ts` | missing |
| Wake queue / wake reasons: `agent_wakeup_requests` (source, triggerDetail, reason, payload, status, `coalescedCount`, idempotencyKey). Reasons: `issue_assigned`, `issue_reassigned`, `issue_commented`, `issue_comment_mentioned`, `issue_children_completed`, `issue_continuation_needed`, `issue_dependencies_blocked`, `issue_reopened_via_comment`, `issue_cancelled`, `approval_approved`, `execution_review_requested`, `execution_changes_requested`, `execution_approval_requested`, `execution_recovery`, `execution_reconciliation_required`, `onboarding_first_task`, `scheduled_retry`, `retry_failed_run`, `timer`, `manual`, `automation`, `task_drain`, `worktree_execution_cutoff`, `source_scoped_recovery_action`, `native_status_decision`, `native_completion_review` | `packages/db/src/schema/agent_wakeup_requests.ts`, `services/heartbeat/queue.ts`, `modules/wake-queue/` | missing |
| Admission gates: `admitWakeBehindIssueExecution` → `proceed` / `coalesced` / `deferred`; issue-lock serialization; concurrency slot = `maxConcurrentRuns - runningCount`; daily run cap + daily cost cap; pause/lease/scope/ownership checks; responsible-user resolution; `dependency_gate`, `issue_tree_hold_active`, `issue_rewake_throttled`, `database_restore_in_progress`, suppression | `services/heartbeat/queue.ts:393-3750`, `modules/wake-queue/`, `middleware/idle-admission.ts` | missing |
| Run lifecycle: `heartbeat_runs` (scopeKind company/issue, invocationSource, status `queued→running→completed/failed/cancelled/scheduled_retry`, started/finished, `executionControlDeadlineAt`, exitCode/signal, usageJson/resultJson, runtimeMode + resolver reason, cost accounting) | `packages/db/src/schema/heartbeat_runs.ts`, `services/heartbeat/{run-lifecycle,run-state,run-completion,run-control}.ts` | missing |
| Logs / transcripts: `heartbeat_run_events`, `GET /heartbeat-runs/:runId/log` + `/events`, provider traces (`provider_trace_records`, `paperclip.provider_trace_frame.v1`), `ui/src/components/transcript/` | `services/heartbeat/run-log.ts`, `packages/shared/src/types/heartbeat.ts` | missing |
| Watchdog / timeouts: silence clock (`lastOutputAt → processStartedAt → startedAt → createdAt`), levels `not_applicable/ok/snoozed/suspicious/critical` via `SUSPICION_THRESHOLD_MS`/`CRITICAL_THRESHOLD_MS`; suppression reasons; `heartbeat_run_watchdog_decisions`; per-issue `issue_watchdogs` | `server/src/modules/active-run-watchdog/domain/policy.ts` | missing |
| Run dispatch / recovery | `modules/run-dispatch/`, `services/heartbeat/recovery.ts`, `retries.ts`, `native_run_finalizations`, `native_run_results` | missing |
| Delegation: `create_task`, `reassign_task`, `set_dependencies`, `block_task`, `report_progress`, `request_review`, `schedule_wake`, `hire_agent` | `packages/paperclip-runner/src/protocol-actions/` | missing (HOS has parent/child + relations data, no agent-initiated path) |
| Approvals: `approvals`, `issue_approvals`, `approval_comments`; request → decide → wake reason `approval_approved`; actions `request_approval`, `decide_approval`, `comment_on_approval`, `get_approval_context` | `routes/approvals.ts`, `packages/db/src/schema/approvals.ts` | missing |
| Budgets & cost accounting: `cost_events`, `cost_adjustments`, `run_usage_receipts`, `finance_events`, `budget_policies` (scope, metric `billed_cents`, window, amount, `reservationCents`, `warnPercent`, `hardStopEnabled`, `unpricedUsagePolicy`), `budget_reservations`, `budget_incidents`, `billing_invoices`/`_lines`, `provider_billing_snapshots`, `accounting_runtime_baselines`; per-agent `budgetMonthlyCents`/`spentMonthlyCents` | `packages/db/src/schema/{cost_events,budget_policies,accounting,finance_events}.ts`, `routes/costs.ts` | missing |
| Trust / permissions: presets `standard` / `low_trust_review` with `LOW_TRUST_TOOL_CLASSES` (`git.read`, `github.pr.read`, `tests.local`), `LowTrustBoundary`, `AssignmentAuthorizationPolicy`, `ProtectedAgentAuthorizationPolicy.blockAssignment`, per-agent `permissions`, `principal_permission_grants`, `issue_access_grants`, `connection_grants`/`_delegations`/`_members`, tool `requiredClaims` | `packages/shared/src/trust-policy.ts`, `routes/authz.ts`, `routes/access.ts` | missing |
| Agent → API callback: agent API keys (hashed, revocable, `responsibleUserId`), `middleware/auth.ts:364`, `middleware/agent-run-authentication.ts`, `GET /agents/me`, `/agents/me/inbox-lite`, `/agents/me/inbox/mine`, `/agents/me/secrets`, `/agents/me/secret-proposals`, `POST /agents/me/connections/:id/{start-authorization,token}` | see C | missing |

## A4. Harnesses / adapters

Registry `AGENT_ADAPTER_TYPES` in `packages/shared/src/constants.ts:27-43`. Built-ins in `server/src/adapters/`, external in `packages/adapters/*`. All conform to `ServerAdapterModule` (`packages/adapter-utils/src/types.ts:504-564`).

| Adapter type | Package / path | Drives | Config schema & UI |
|---|---|---|---|
| `process` | `server/src/adapters/process/` | Generic local subprocess; prompt on stdin, output from stdout | `getConfigSchema()`; `ui/src/adapters/process/` |
| `http` | `server/src/adapters/http/` | Remote HTTP/webhook agent endpoint | `ui/src/adapters/http/` |
| `claude_local` | `packages/adapters/claude-local/src/{index,server,cli,ui}` | Claude Code CLI (`@anthropic-ai/claude-code`); OAuth/setup-token login (`POST /agents/:id/claude-login`) | `ui/src/adapters/claude-local/` |
| `codex_local` | `packages/adapters/codex-local/` | OpenAI Codex CLI; models `server/src/adapters/codex-models.ts`; native contract `packages/paperclip-runner/src/contracts/codex.ts` | `ui/src/adapters/codex-local/` |
| `opencode_local` | `packages/adapters/opencode-local/` | `opencode-ai` CLI | |
| `gemini_local` | `packages/adapters/gemini-local/` | `@google/gemini-cli` (headless auth) | |
| `grok_local` | `packages/adapters/grok-local/` (+`shared/`) | Grok CLI; `services/grok-bot`, `routes/grok-bot.ts` | |
| `kimi_local` | `packages/adapters/kimi-local/` | Kimi CLI | |
| `pi_local` | `packages/adapters/pi-local/` | `@mariozechner/pi-coding-agent` | |
| `cursor` / `cursor-local` | `packages/adapters/cursor-local/` | Cursor CLI; models `server/src/adapters/cursor-models.ts` | |
| `cursor_cloud` | `packages/adapters/cursor-cloud/` | Cursor background/cloud agents (HTTP) | |
| `hermes_local` | `packages/adapters/hermes/` | Hermes Agent local CLI | |
| `hermes_gateway` | `packages/adapters/hermes/gateway` (+ deprecated `hermes-gateway/`) | Hermes Gateway HTTP/SSE; `server/src/adapters/hermes-gateway-doc.ts` | |
| `openclaw_gateway` | `packages/adapters/openclaw-gateway/` (+`shared/`) | OpenClaw gateway runs | |
| `paperclip_runner` | `packages/paperclip-runner/` (vendored `server/src/vendor/paperclip-runner/`) | Paperclip's native session runtime (providers incl. `openai_dot`, `grok_bot`); forced `maxConcurrentRuns: 1` (`queue.ts:403`) | |

Adapter plumbing: dynamic registry + install/reload (`server/src/adapters/registry.ts`, `plugin-loader.ts`, `routes/adapters.ts`, `services/adapter-registry-bootstrap.ts`), per-instance overrides, `GET /adapters/:type/config-schema`, `GET /adapters/:type/ui-parser.js` (server-rendered UI parser so adapters need not ship React), `agentConfigurationDoc` at `GET /llms/agent-configuration/:adapterType.txt`, `adapter_auth_sessions` table, `AGENTS.md`/`adapter-plugin.md`, `packages/adapters/AUTHORING.md`.

HOS status: all missing. `packages/db/src/schema.ts:105` has `agents.harness jsonb` typed `{ kind: string; config: Record<string, unknown> }` (`packages/shared/src/api/agents.ts:11-14`), a declared slot with no registry, executor, config schema, or UI.

## A5. Execution environments, Docker and sandboxing

| Paperclip | Where | HOS |
|---|---|---|
| Server/app image (Node 24 trixie-slim, tini, gosu, gh/git/ripgrep) | `Dockerfile` | partial: HOS has a dev compose only |
| Compose stacks: main (`postgres:17-alpine` + server, `pids_limit: 2048`, `stop_grace_period: 90s`, volume `paperclip-data:/paperclip`), quickstart, untrusted-review | `docker/docker-compose.yml`, `docker-compose.quickstart.yml`, `docker-compose.untrusted-review.yml` | partial |
| Agent runtime image family `agent-runtime-{base,claude,codex,gemini,opencode,pi,hermes}` → `ghcr.io/paperclipai/`; Ubuntu 22.04 + Node 24 + git + tini + non-root uid 1000, `WORKDIR /workspace`, `ENTRYPOINT tini --`, `CMD paperclip-agent-shim` | `docker/agent-runtime/{Dockerfile.base,Dockerfile.*,buildx-bake.hcl,README.md}` | missing (P4b) — the reason `claude_local` and `codex_local` declare `local` only: nothing in P4a puts a coding-agent CLI on a sandbox's PATH |
| Agent shim: Go binary reading `/run/paperclip/runtime-command.json` and exec-ing the harness CLI | `tools/agent-shim/`, `/usr/local/bin/paperclip-agent-shim` | missing (P4b) — arrives with the image family above |
| Untrusted-review sandbox image + bin | `docker/untrusted-review/` | missing (P4b) |
| Daytona runner image | `docker/daytona-runner/`, `server/src/services/daytona/operations.generated.json` | missing (P4b) — with the `daytona` provider |
| Podman quadlet units, ECS task def | `docker/quadlet/`, `docker/ecs-task-definition.json` | missing (P4b) |
| Environment drivers: `local`, `ssh`, `sandbox` (sandbox only for remote-managed adapters: claude/codex/paperclip_runner/cursor/gemini/grok/kimi/opencode/pi) | `packages/shared/src/environment-support.ts:66-96` | **exists** (P4a): all three drivers behind one `ExecutionBackend`; `local` is `spawnWithStreams` unchanged. The adapter matrix is **inverted** relative to Paperclip's and stays that way until the agent-runtime images land (P4b): only `process` and `fake` declare `ssh`/`sandbox`; `claude_local`, `codex_local` and `http` declare `local` only, because nothing in P4a puts their CLI on a remote PATH. Paperclip's fourth driver `plugin` is not modelled (the plugin system is P6) |
| Sandbox providers (plugins): `cloudflare`, `createos`, `daytona`, `e2b`, `exe-dev`, `kubernetes`, `modal`, `novita` + `SANDBOX-REQUIREMENTS.md` | `packages/plugins/sandbox-providers/` | **partial** (P4a): two of eight — `kubernetes` (Jobs over the HTTP API, no vendor account) and `modal` (verified against a live account by a test skipped unless `HOS_LIVE_MODAL=1`). **Still missing, named so "partial" is not read as "nearly all": `cloudflare`, `createos`, `daytona`, `e2b`, `exe-dev`, `novita` (all P4b, each needing an account to verify).** Both shipped providers are **ephemeral-lease only** (`reusableLeases: false`) and neither offers an egress control. First-party modules in one registry list, not plugins: the plugin system is P6, and a seventh provider is a file and a line |
| Provider capability model: saved/unsaved probe, run execution, reusable leases, interactive setup, template capture/delete, login PTY, config JSON schema | `packages/shared/src/environment-support.ts:36-64` | **exists** (P4a): the same eight booleans plus `configFields()`, served by `GET …/environments/capabilities` and the only thing the operator's forms are generated from. Four are `false` for both providers because the surfaces behind them are P4b (`interactiveSetup`, `templateCapture`, `templateDelete`, `loginTerminal`); a fifth, `reusableLeases`, is `false` for both because neither SDK gives a liveness check a `resume` could honour. `providers.test.ts` asserts a provider implements `resume`/`exec` if and only if it declares them |
| Environments API + leases + custom images | `routes/environments.ts`, `environment_leases`, `environment_custom_image_templates`, `environment_custom_image_setup_sessions` | **partial** (P4a): nine operator paths carrying twelve operations — list, create, read, patch, delete, delete-impact, probe, probe-config (the unsaved probe), capabilities, a lease by its own id, and release — over `environments` and `environment_leases`, company-scoped rather than instance-level, with a `Local` row every company gets at creation and a reaper phase that retries a teardown the provider refused. **Custom image templates and setup sessions are P4b** — the capability model declares both so the page hides them. No agent can read an environment: no claim, no MCP tool, no `AGENT_ALLOWLIST` entry |
| Execution/project/task workspaces: git worktrees, repositories, repo roots, runtime leases, runtime services, workspace operations + logs | `routes/execution-workspaces.ts`, `task-workspaces.ts`, `services/heartbeat/workspaces.ts`, `workspace-preparation.ts` | missing (P4b) — the whole row. A P4a lease has no workspace column at all; P4b adds one and nothing P4a wrote moves. With the workspace come Paperclip's two boundary surfaces (outbound synchronization and the in-sandbox HTTP bridge), which is why the low-trust sandbox gate waits for P4b |
| Sandbox network containment: Modal `blockNetwork` / `outboundCidrAllowlist`, Kubernetes `NetworkPolicy` | `packages/plugins/sandbox-providers/*`, `SANDBOX-REQUIREMENTS.md` | missing (P4b) — **deliberately, not by oversight.** These are controls over the in-sandbox bridge, which is P4b: nothing in a P4a sandbox calls the HOS API, so there is no egress requirement to state and P4a's probe (`sh -c 'printf hos-probe'`, no outbound call) cannot fail when one is set wrong. A green probe over a dead run is worse than no control |

## A6. Integrations, tool providers, MCP

| Paperclip | Where | HOS |
|---|---|---|
| App catalog `APP_DEFINITIONS` filtered by `CONNECTABLE_APP_SLUGS`: anthropic, openai, openrouter, xai, google, bedrock, responses-api, messages-api, chat-completions-api, local, agentmail, browser-use-cloud, daytona, cognee, monday, enterpret, zapier, arcade, executor, slack, notion, railway, posthog, linear, google-sheets, context7, shopify, composio, gmail, google-drive, google-docs, google-slides, google-calendar, google-chat, google-people, google-workspace-search, github, github-code-review-bot, discord, speko, microsoft-teams, telegram, imessage-photon, plus `SELF_SERVE_MCP_CANDIDATES`; hidden-but-recognized slugs (beehiiv, brex, candid, clickup, coda, …) | `packages/shared/src/app-definitions.ts`, `app-definitions.generated.ts`, `self-serve-mcp-research.ts` | missing (P5b) |
| Aggregators `AGGREGATOR_NAMES = { composio, arcade, executor }`; snapshots with freshness; discovery availability `available/setup_required/unsupported/disabled`; sync coverage; management URLs `dashboard.composio.dev` / `app.arcade.dev` | `packages/shared/src/aggregator-apps.ts`, `aggregator-app-catalog.ts`, `services/aggregator-app-discovery.ts` | missing (P5b) |
| Composio: toolkit listing/sync/refresh, per-toolkit setup + accounts, `composio_search_catalog.json`, app snapshots (`tool_connection_app_snapshots`, `_syncs`), retired-app map. `GET /tool-connections/:id/composio/apps`, `POST .../composio/apps/{refresh,sync}`, `POST .../composio/apps/:toolkit/{setup,accounts}` | `packages/shared/src/composio-app-setup.ts`, `retired-composio.ts`, `routes/tool-access.ts` | missing (P5b) |
| Arcade: remote-MCP connector (`method: "mcp"`), discovery setup `{ apiKey, userId }`, `GET /tool-connections/:id/aggregator/apps`, `POST .../aggregator/apps/{refresh,sync}`, `PUT .../aggregator/discovery` | `packages/shared/src/aggregator-apps.ts:30-35`, `remote-mcp-connectors.ts` | missing (P5b) |
| Remote-MCP connectors `{ zapier: "generated-url", arcade: "mcp", composio: "mcp", executor: "mcp" }` | `packages/shared/src/remote-mcp-connectors.ts:2-7` | missing (P5b) |
| Tool access model: `tool_connections`, `tool_applications`, `tool_catalog_entries`, `tool_profiles`/`_entries`/`_bindings`, `tool_policies`, `connection_grants` + `_members` + `_delegations`, `tool_invocations`, `tool_call_events`, `tool_access_audit_events`, `tool_action_requests`/`_deliveries` (approval-gated signed actions), `tool_rate_limit_counters`, `tool_runtime_slots`, `tool_stdio_command_templates`, `tool_oauth_states`. Routes: gallery, preflight, policies (CRUD/reorder/duplicate/test), profiles (effective-per-agent, new-tools review), trust rules + revoke, runtime health/slots, test calls, usage, activity | `routes/tool-access.ts` (~110 endpoints), `services/tool-access.ts` | **partial (P5a)**: applications, connections, catalogue entries, profiles/entries/bindings with effective-per-agent and the new-tools review, policies with ordering, duplicate and a test endpoint, grants and delegations, invocations, call events, the audit trail, approval-gated signed action requests, rate-limit counters, runtime slots and stdio templates all exist. **Six are not built, each for a stated reason.** `tool_action_request_deliveries` belongs with the channels (**P5b**). Call **preflight** and operator **test calls** are answered in this product by `POST /tool-policies/test`, which says what the rules would decide without making a call. The **usage** rollup is a report over `tool_invocations` nobody has asked for yet. `connection_grant_members` needs real users (**P6**). `tool_oauth_states` is the OAuth connect flow (**P5b**). Two undeclared renames: Paperclip's `tool_stdio_command_templates` is ours as **`tool_stdio_templates`**, and `company_secret_provider_configs` as **`secret_provider_configs`** — in both cases the dropped words carried no information (nothing else here is a "command template"; every table in this schema is already company-scoped by `company_id`) |
| MCP gateway: `tool_mcp_gateways`, tokens, sessions, rate limits; `GET/POST /mcp/gateways/:publicId`, `/tool-gateway/{tools,tools/call,audit,sessions,runtime-slots,action-requests/:id/{approve,decline}}` | `routes/tool-gateway.ts` | missing (P5b) |
| Public MCP server (inbound): OAuth device flow + consent, `mcp_oauth_*`, `mcp_event_*`, `mcp_mutation_receipts`, `mcp_file_tickets`, `mcp_attachment_uploads` | `routes/public-mcp.ts`, `services/public-mcp/` | missing (P5b) |
| Paperclip MCP server (outbound, for agents): stdio, env `PAPERCLIP_API_URL/API_KEY/COMPANY_ID/AGENT_ID/RUN_ID`, 44 tools (see C3) | `packages/mcp-server/src/` | exists: `packages/agent-mcp/src/` — stdio, env `HOS_API_URL/HOS_API_KEY/HOS_COMPANY_ID/HOS_AGENT_ID/HOS_RUN_ID`, 34 static tools plus (P5a) one dynamic tool per connected tool the agent may call, fetched from `GET /agents/me/tools` at start-up; a failed fetch registers the static catalogue alone and never fails the run |
| First-party MCP servers | `packages/google-sheets-mcp-server/`, `packages/kv-demo-mcp-server/` | missing (P5b) |
| GitHub: App setup/registration/verify, repositories, identity link, PR review ingestion (`chat_github_reviews`), draft/progress/configuration; `execution_workspace_repositories`, `github-credential-environment.ts` | `routes/chat-channels.ts`, `packages/db/src/schema/chat_github.ts`, `packages/shared/src/github-connectors.ts`, `github-app-setup.ts` | missing (P5b) |
| Slack: OAuth install (self + managed), registrations, manager grants, test message, search connector, app manifest | `routes/chat-channels.ts`, `slack-tools.ts`, `packages/shared/src/slack-app-manifest.ts`, `skills/slack/` | missing (P5b) |
| Email: AgentMail inbound webhook, endpoints/messages/sends, per-issue email tasks | `routes/email.ts`, `packages/db/src/schema/email.ts`, `skills/agentmail/` | missing (P5b) |
| Discord / Telegram / Microsoft Teams / iMessage (Photon) / Voice (phone lines, callbacks, reports, tool calls) | `routes/chat-channels.ts`, `voice-sessions.ts`, `services/photon/`, `services/voice/`, `chat_*` tables | missing (P5b) |
| Browser-use cloud | `routes/browser-use.ts`, `browser_use_*` | missing (P5b) |
| Hindsight memory | not in Paperclip | HOS-only: `packages/hindsight-client/src/*`, `GET /companies/{id}/memory`, `GET /agents/{id}/memory`, `hindsight_links` |

## A7. Onboarding, CLI, plugins, skills, notifications, auth

| Paperclip | Where | HOS |
|---|---|---|
| First-run flow: bootstrap claim → instance/company creation → `bootstrap_ceo` invite (`INVITE_TYPES = ["company_join","bootstrap_ceo"]`) → CEO agent hired with seeded instruction bundle → CEO hires the rest via `hire_agent` (approval-gated) → first task created, wake reason `onboarding_first_task` | `routes/access.ts` (`POST /bootstrap/claim`), `cli/src/commands/auth-bootstrap-ceo.ts`, `cli/src/onboard-service.ts`, `services/onboarding-greeting.ts` | partial: `/companies/new` creates the company; no CEO hire, no seeded task, no invites |
| Seed assets: `onboarding-assets/ceo/{AGENTS.md,HEARTBEAT.md,SOUL.md,TOOLS.md}`, `default/AGENTS.md`, `first-task/{README.md,brief.md,greeting.md,opening-question.json,chief-of-staff/,skills/}` | `server/src/onboarding-assets/` | missing |
| Cloud onboarding seed: idempotent revisioned `POST /companies/:id/onboarding-seed` creating goal+agent+issue+audit in one txn | `routes/onboarding-seed.ts`, `services/onboarding-seed.ts`, `company_onboarding_seeds` | missing |
| Bootstrap services | `services/adapter-registry-bootstrap.ts`, `execution-policy-bootstrap.ts`, `built-in-agents` | missing |
| Instance settings (`instance_settings` singleton; `general`, `experimental`, `defaultEnvironmentId`) | `routes/instance-settings.ts`, `InstanceGeneralSettings.tsx`, `InstanceExperimentalSettings.tsx` | missing |
| CLI `paperclipai`: `install`, `uninstall`, `update`, `onboard`, `configure`, `doctor`, `service`, `runtime`, `run`, `heartbeat-run`, `managed-agent`, `mcp`, `channels`, `routines`, `pipelines`, `env` / `env-lab`, `git-workspace`, `worktree` (+merge history), `db-backup`, `allowed-hostname`, `auth-bootstrap-ceo`, `test-drive`; device auth via `cli_auth_challenges` | `cli/src/commands/*`, `cli/src/{client,checks,prompts,services}` | missing |
| Plugin system: SDK + scaffolder + examples; tables `plugins`, `plugin_config`, `plugin_company_settings`, `plugin_state`, `plugin_entities`, `plugin_database_namespaces`, `plugin_migrations`, `plugin_jobs`/`_job_runs`, `plugin_logs`, `plugin_webhook_deliveries`, `plugin_managed_resources`, `plugin_lifecycle_acknowledgments`; UI contributions + static assets + bridge SSE | `packages/plugins/{sdk,create-paperclip-plugin,examples,plugin-llm-wiki,plugin-workspace-diff,paperclip-plugin-fake-sandbox}`, `routes/plugins.ts`, `routes/plugin-ui-static.ts` | missing |
| Skills: shipped skills `skills/{paperclip,paperclip-board,paperclip-create-agent,paperclip-converting-plans-to-tasks,para-memory-files,complain,suggestion-box,slack,agentmail}`; catalog builder + frontmatter contract; git-backed skill sources; Skill Studio with test inputs/runs/templates; stars/comments/versions; adapter `listSkills`/`syncSkills`; company skill policy; `skills-releases/` | `packages/skills-catalog/`, `routes/company-skills.ts`, `ui/src/pages/SkillStudio.tsx`, `packages/teams-catalog/` | missing |
| Notifications / inbox mechanics: inbox views + `issue_read_states`, `issue_inbox_archives`, `inbox_dismissals`, `user_inbox_agent_policies`, `sidebar-badges`, `attention` feed, `announcements` + dismissals, `decision_queues` + items + triage + retention | `routes/{attention,sidebar-badges,inbox-dismissals,inbox-agent-policy,announcements,decision-queues}.ts` | partial: inbox list only |
| Search: `GET /companies/:id/search` + `/search/extract`, `ui/src/pages/Search.tsx`, `ui/src/components/search/` | `routes/issues.ts:8166-8258` | partial: `GET /tasks?q=` + palette (tasks only) |
| Auth / users / roles: better-auth (`user`, `session`, `account`, `verification`), memberships with roles `owner/admin/operator/viewer/member`, `instance_user_roles = ["instance_admin"]`, invites, join requests (human/agent/both), board API keys, agent API keys, CLI auth | `server/src/auth/better-auth.ts`, `routes/access.ts`, `packages/shared/src/constants.ts:958-1000` | partial: `member_role` enum + `company_members` exist; resolver returns a seeded operator, no login |
| Multi-company | `companies`, `company_memberships`, `user_company_preferences`, `company_user_sidebar_preferences`, `/companies` | exists |
| Theming / design system | `ui/src/components/ui`, Storybook, `DESIGN.md` | exists |
| Evals / smoke lab / feature catalog | `evals/`, `packages/paperclip-eval-kernel/`, `routes/smoke-lab.ts`, `packages/shared/src/feature-catalog.ts`, `maps/` | missing |

## A8. Data model

Hindsight-OS when this was written, 12 tables (`packages/db/src/schema.ts`): `users`, `companies`, `company_members`, `agents`, `goals`, `documents`, `document_revisions`, `projects`, `tasks`, `task_relations`, `task_comments`, `task_activity`, `hindsight_links`. **61 after P4a** — the authoritative list is `EXPECTED_TABLES` in `packages/db/src/migrate.test.ts`, which the migration test asserts exactly.

Paperclip, 290 tables, by cluster (every cluster not in the HOS list is missing):

- Identity/auth/access: `user`, `session`, `account`, `verification`, `companies`, `company_memberships`, `instance_user_roles`, `invites`, `join_requests`, `board_api_keys`, `agent_api_keys`, `agent_identity_keys`, `cli_auth_challenges`, `principal_permission_grants`, `resource_lifecycle_events`, `user_company_preferences`, `user_sidebar_preferences`, `company_user_sidebar_preferences`, `instance_settings`, `company_logos`, `assets`.
- Agents: `agents`, `agent_memberships`, `agent_runtime_state`, `agent_config_revisions`, `agent_instruction_heads` / `_revisions` / `_working_copies`, `agent_task_sessions`, `agent_session_goal_actions`, `agent_wakeup_requests`, `agent_commentary`, `managed_agent_profiles`, `remote_agent_profiles`, `built_in_managed_resources`, `external_agent_holds`, `adapter_auth_sessions`.
- Runtime/runs: `heartbeat_runs`, `heartbeat_run_events`, `heartbeat_run_watchdog_decisions`, `run_identity_contexts`, `run_usage_receipts`, `runner_api_response_reservations`, `native_run_results`, `native_run_finalizations`, `provider_trace_records`, `work_assessments`, `completion_contracts`.
- Work items: `issues`, `issue_comments`, `issue_relations`, `issue_labels`, `labels`, `issue_documents`, `issue_attachments`, `issue_approvals`, `issue_access_grants`, `issue_read_states`, `issue_inbox_archives`, `issue_recovery_actions`, `issue_execution_decisions`, `issue_plan_decompositions`, `issue_reference_mentions`, `issue_thread_interactions`, `issue_question_response_deliveries`, `issue_tree_holds` + `_hold_members`, `issue_watchdogs`, `issue_work_products`, `issue_create_idempotency_keys`, `folders`, `goals`, `project_goals`, `projects`, `project_memberships`, `project_access_members`, `project_workspaces`.
- Documents: `documents`, `document_revisions`, `document_memberships`, `document_annotation_threads` / `_comments` / `_anchor_snapshots`, `routine_documents`, `case_documents`, `pipeline_documents`, `summary_slots`.
- Governance: `approvals`, `approval_comments`, `decisions`, `decision_bundles`, `decision_queues`, `decision_queue_items`, `decision_invocations`, `decision_effect_executions`, `decision_triage` + `_events`, `decision_retention`, `decision_target_issues`, `decision_training_examples`, `decision_archive_notification_outbox`, `company_decision_models`, `status_decisions`, `status_decision_effects`, `status_cards`, `status_card_updates`.
- Money: `cost_events`, `cost_adjustments`, `finance_events`, `budget_policies`, `budget_reservations`, `budget_incidents`, `billing_invoices` + `_lines`, `provider_billing_snapshots`, `accounting_runtime_baselines`, `ai_subscriptions`, `ai_subscription_connections`, `ai_subscription_prices`.
- Tools/connections: `tool_connections`, `tool_connection_installs`, `tool_connection_app_snapshots`/`_syncs`, `tool_applications`, `tool_catalog_entries`, `tool_profiles`/`_entries`/`_bindings`, `tool_policies`, `tool_invocations`, `tool_call_events`, `tool_access_audit_events`, `tool_action_requests`/`_deliveries`, `tool_rate_limit_counters`, `tool_runtime_slots`, `tool_runtime_metric_counters`, `tool_stdio_command_templates`, `tool_oauth_states`, `tool_mcp_gateways` + `_tokens`, `tool_gateway_sessions` + `_rate_limit_counters`, `connection_grants` + `_members` + `_delegations`, `connection_token_issuances`, `connection_event_deliveries`, `connection_intent_deliveries`, `mcp_*` (12 tables), `public_mcp`.
- Secrets: `company_secrets`, `company_secret_versions`, `company_secret_bindings`, `company_secret_proposals`, `company_secret_provider_configs`, `secret_access_events`, `user_secret_definitions`, `user_secret_declarations`.
- Environments/workspaces: `environments`, `environment_leases`, `environment_custom_image_templates` + `_setup_sessions`, `execution_workspaces`, `execution_workspace_repositories` + `_repository_access` + `_repository_roots` + `_runtime_leases`, `workspace_operations`, `workspace_runtime_services`. **`environments` and `environment_leases` exist after P4a** (company-scoped, and a lease carries an acquire-time snapshot of the environment's name, provider and config so it can still be torn down after the environment is deleted); the rest are P4b.
- Skills/plugins: `company_skills`, `company_skill_versions`, `company_skill_sources`, `company_skill_repository_snapshots`, `company_skill_policies`, `company_skill_comments`, `company_skill_stars`, `company_skill_test_inputs` / `_test_runs` / `_test_run_templates`, `plugins`, `plugin_config`, `plugin_company_settings`, `plugin_state`, `plugin_entities`, `plugin_database_namespaces`, `plugin_migrations`, `plugin_jobs` + `_job_runs`, `plugin_logs`, `plugin_webhook_deliveries`, `plugin_managed_resources`, `plugin_lifecycle_acknowledgments`.
- Channels: `chat_endpoints` + `_leases` + `_resources`, `chat_conversations`, `chat_deliveries`, `chat_publications`, `chat_message_links`, `chat_actions`, `chat_agent_routes`, `chat_identity_links`, `chat_external_principals`, `chat_task_handoffs`, `chat_sdk_state`, `chat_completion_deliveries`, `chat_github_configurations`/`_registrations`/`_reviews`, `chat_slack_registrations`/`_manager_grants`, `chat_discord_command_owners`, `chat_telegram_draft_ids`, `chat_teams_file_transfers`, `chat_voice_*` (7), `email_endpoints`/`_messages`/`_sends`.
- Pipelines/cases: `pipelines`, `pipeline_stages`, `pipeline_transitions`, `pipeline_cases`, `pipeline_case_events`/`_blockers`/`_documents`/`_issue_links`, `pipeline_automation_executions`, `cases`, `case_events`, `case_attachments`, `case_labels`, `case_issue_links`.
- Routines: `routines`, `routine_revisions`, `routine_runs`, `routine_triggers`, `routine_webhook_test_receipts`.
- Misc: `activity_log`, `announcement_publications` + `_dismissals`, `inbox_dismissals`, `user_inbox_agent_policies`, `feedback_votes`, `feedback_exports`, `external_objects` + `_mentions`, `browser_use_*` (4), `dot_*` (4), `muse_*` (7), `grok_bot_*` (2), `fast_response_requests`, `company_fast_responses`, `ai_connection_*` (4), `ai_provider_defaults`, `smoke_runs` + `_steps`, `company_transfer_runs`.

## B. Largest gaps, ordered by what a user notices first

1. No runtime: agents never do anything. Paperclip's heartbeat scheduler, wake queue, admission gates, run lifecycle, logs/transcripts and watchdog (`server/src/services/heartbeat/*`, `server/src/modules/{wake-queue,run-dispatch,active-run-watchdog}`) have no counterpart.
2. No harness/adapter layer: 15 adapter types, dynamic registry, per-adapter config schemas and UI parsers, model discovery, skill sync, login flows. HOS has `agents.harness jsonb` and nothing that reads it.
3. No agent-facing API or tool contract: no agent API keys, no `/agents/me/*`, no MCP server, no protocol actions.
4. No approvals and no human-in-the-loop interactions: `request_approval` / `decide_approval`, the approvals queue, thread interactions (ask-user-question, confirmations, verdicts), decision queues.
5. No auth: seeded local operator (`apps/server/src/auth/current-user.ts:15-22`); no login, sessions, invites, instance admins, API keys; `member_role` unenforced.
6. No cost/budget visibility: no spend per run/agent/project/provider, no caps, no hard stop. Paperclip gates admission on `maxDailyCostCents` and `budget_policies`.
7. No tool/integration layer: no app store, no Composio/Arcade/Zapier/Executor aggregators, no OAuth connect, no MCP gateway, no GitHub/Slack/email/voice channels, no secrets vault.
8. ~~No execution environments or sandboxing~~ — **partly closed by P4a**: the three drivers, the provider capability model, environments and leases, and two of the eight providers (`kubernetes`, `modal`). Still missing: workspaces and worktrees, the Docker agent-runtime images and the agent shim, the other six providers, custom image templates, and any network containment (all P4b).
9. No skills or plugins.
10. Thin onboarding: `create company` exists; `hire CEO → CEO hires` and the seeded first task do not.
11. Thin inbox/notifications and search: one inbox list, no read state/archive/dismissal/badges/announcements; search is tasks-only.
12. Missing surfaces users browse for: activity/audit hub, timeline, routines, cases/pipelines, board chat/artifacts, per-agent chat, company export/import, instance settings.

## C. Adapter list and the agent-facing contract a runtime clone must reproduce

### C1. Adapter list

`AGENT_ADAPTER_TYPES` (`packages/shared/src/constants.ts:27-43`; external adapters may register more at runtime, `packages/shared/src/adapter-type.ts`):

```
process, http, claude_local, codex_local, paperclip_runner, cursor_cloud,
gemini_local, grok_local, hermes_gateway, hermes_local, kimi_local,
opencode_local, pi_local, cursor, openclaw_gateway
```

Adapter module contract (`packages/adapter-utils/src/types.ts:504-564`):

```ts
interface ServerAdapterModule {
  type: string;
  execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult>;
  testEnvironment(ctx: AdapterEnvironmentTestContext): Promise<AdapterEnvironmentTestResult>;
  acp?; listSkills?; syncSkills?; sessionCodec?; sessionManagement?;
  supportsToolRefreshOnResume?; supportsLocalAgentJwt?; runtimeToolDelivery?;
  models?; listModels?; refreshModels?; detectModel?;
  agentConfigurationDoc?; onHireApproved?; getQuotaWindows?;
  getConfigSchema?(): AdapterConfigSchema | Promise<AdapterConfigSchema>;
}
```

Each adapter ships four surfaces: `src/index.ts` (manifest), `src/server/` (execute/test/config schema), `src/cli/` (local CLI probing/login), `src/ui/` (React or a server-served `ui-parser.js`). Environment eligibility: `local` always; `ssh` and `sandbox` only for the remote-managed set (`packages/shared/src/environment-support.ts:66-96`).

### C2. Agent-facing transport

All three authenticate with a per-agent API key (`agent_api_keys`, SHA-hashed, revocable, carries `responsibleUserId`; `server/src/middleware/auth.ts:355-470`, run binding `middleware/agent-run-authentication.ts`):

1. Paperclip MCP server (stdio): `packages/mcp-server/src/stdio.ts`; env `PAPERCLIP_API_URL`, `PAPERCLIP_API_KEY`, `PAPERCLIP_COMPANY_ID`, `PAPERCLIP_AGENT_ID`, `PAPERCLIP_RUN_ID`.
2. Native protocol actions: in-process semantic tools for `paperclip_runner` and tool-refresh-capable harnesses (`packages/paperclip-runner/src/{protocol-actions,semantic-tools,tools}`), delivered per `runtimeToolDelivery`.
3. Direct HTTP: `GET /agents/me`, `/agents/me/inbox-lite`, `/agents/me/inbox/mine`, `/agents/me/secrets`, `POST /agents/me/secrets/:key/value` (**missing, deliberate** — P5a grants no agent a secret value; see its Decisions), `/agents/me/secret-proposals`, `POST /agents/me/connections/:connectionId/{start-authorization,token}`, `POST /runtime-tools/connections/{request,search}`, `POST /runtime-tools/github/credentials`, `GET|POST /mcp/runtime-tools`.

### C3. MCP tool surface, 44 tools (`packages/mcp-server/src/tools.ts`)

Read: `paperclipMe`, `paperclipInboxLite`, `paperclipListAgents`, `paperclipGetAgent`, `paperclipListSkills`, `paperclipListIssues`, `paperclipGetIssue`, `paperclipGetHeartbeatContext`, `paperclipListComments`, `paperclipGetComment`, `paperclipListIssueApprovals`, `paperclipListDocuments`, `paperclipGetDocument`, `paperclipListDocumentRevisions`, `paperclipListProjects`, `paperclipGetProject`, `paperclipListGoals`, `paperclipGetGoal`, `paperclipListApprovals`, `paperclipGetApproval`, `paperclipGetApprovalIssues`, `paperclipListApprovalComments`, `paperclipGetIssueWorkspaceRuntime`.
Write/act: `paperclipCreateIssue`, `paperclipUpdateIssue`, `paperclipCheckoutIssue`, `paperclipReleaseIssue`, `paperclipAddComment`, `paperclipSuggestTasks`, `paperclipUpsertIssueDocument`, `paperclipRestoreIssueDocumentRevision`, `paperclipCreateApproval`, `paperclipLinkIssueApproval`, `paperclipUnlinkIssueApproval`, `paperclipApprovalDecision`, `paperclipAddApprovalComment`, `paperclipControlIssueWorkspaceServices`, `paperclipWaitForIssueWorkspaceService`, `paperclipApiRequest`.
Human-in-the-loop: `paperclipAskUserQuestions`, `paperclipRequestConfirmation`, `paperclipRequestCheckboxConfirmation`.
Connections: `connections_search`, `connection_request`.

### C4. Native protocol actions, 62 operations (`packages/paperclip-runner/src/protocol-actions/`)

`administer_company`, `answer_status_question`, `block_task`, `call_api`, `comment_on_approval`, `control_workspace_service`, `create_project`, `create_skill`, `create_task`, `decide_approval`, `export_company`, `finish_task`, `generic_api_request`, `get_agent`, `get_agent_instruction_history`, `get_approval`, `get_approval_context`, `get_task_context`, `get_task_history`, `get_workspace`, `get_workspace_runtime`, `hire_agent`, `inspect_operation_result`, `list_agents`, `list_approvals`, `list_cases`, `list_company_skills`, `list_document_revisions`, `list_documents`, `list_goals`, `list_project_repositories`, `list_projects`, `list_routines`, `list_secret_metadata`, `list_workspaces`, `manage_routine`, `prepare_repository`, `read_agent_instructions`, `read_document`, `read_secret_value`, `reassign_task`, `register_deliverable`, `report_progress`, `request_approval`, `request_human_input`, `request_review`, `restore_agent_instructions`, `schedule_wake`, `search_api`, `search_tasks`, `select_workspace`, `set_dependencies`, `set_task_monitor`, `set_task_title`, `submit_complaint`, `submit_suggestion`, `sync_company_skills`, `update_agent_instructions`, `update_skill`, `upsert_case`, `write_document`.

Each action is a frozen descriptor: `operationId`, `surfaces` (`scenario` | `live`), `placement`, `optionalGroup`, `requiredClaims`, `taskModes` (`standard` | `skill_test`), `sideEffectClass`, `idempotency`, `disabledByDefault`, `realServiceBinding`, `prpEvidence`, `legacyAliases` (MCP tool names), documentation and examples (`protocol-actions/create-task.ts:1-60`). Live catalog projected at `semantic-tools/catalog.ts`.

Claim namespace (`requiredClaims`): `api:call`, `api:discover`, `cases:read`, `cases:write`, `company:admin`, `delegation:agents:create`, `delegation:tasks:assign`, `delegation:tasks:create`, `dependencies:write`, `discovery:agents:read`, `discovery:goals:read`, `discovery:projects:read`, `discovery:tasks:read`, `governance:approvals:comment`, `governance:approvals:decide`, `governance:approvals:read`, `governance:approvals:request`, `portability:export`, `routines:read`, `routines:write`, `secrets:metadata:read`, `secrets:values:read`, `workspace:control`, `workspace:read`.

### C5. Scheduling and admission contract

Policy per agent (`runtimeConfig.heartbeat`, `server/src/services/heartbeat/queue.ts:393-425`): `enabled`, `intervalSec`, `wakeOnDemand`, `maxConcurrentRuns`, `skipTimerWhenNoActionableWork`, `maxDailyRuns`, `maxDailyCostCents`.
Admission: issue-lock serialization → `admitWakeBehindIssueExecution` → `proceed` | `coalesced` | `deferred`; then concurrency slot, daily run cap, daily cost cap, pause/lease/scope/process-ownership, responsible-user resolution, tree holds, dependency gate, drain/restore suppression.
Run record: `heartbeat_runs` with `scopeKind company|issue`, `invocationSource`, `status`, `executionControlDeadlineAt` (set only after provider execution settles, never a timeout on thinking), `usageJson`/`resultJson`, cost-accounting columns.
Watchdog: silence clock → `ok | snoozed | suspicious | critical` with suppression reasons `snoozed`, `recovery_origin_source`, `blocked_source`, `dismissed_false_positive` (`server/src/modules/active-run-watchdog/domain/policy.ts`).

Hindsight-OS reproduces none of section C. The only agent-adjacent artifacts on main are the inert `agents.harness` column and the Hindsight memory client, which is Paperclip's one absence and HOS's one addition.
