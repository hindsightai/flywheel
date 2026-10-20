# Paperclip vs Hindsight-OS: user flows, stuck work, install-to-first-result

Companion to `2026-10-19-paperclip-inventory.md`. Paperclip read at its working-tree HEAD; Hindsight-OS at `f5d4b8f`. Paperclip file paths are relative to its repo root.

## 1. Flow-by-flow comparison

### Flow 0: install to first result

| Paperclip steps | Hindsight-OS steps | Extra burden in Hindsight-OS |
|---|---|---|
| Have Node ≥ 24.11. One command: `npx paperclipai@latest onboard --yes` (`README.md:356-362`). No clone, no Postgres, no Docker. | `git clone` the repo. | Clone step Paperclip does not have. |
| Nothing else to provision: `onboard` defaults to `mode: "embedded-postgres"` on port 54329 with a per-instance data dir, file storage, local encrypted secrets, server port 3100 (`cli/src/commands/onboard.ts:256-277`; prints "No environment overrides detected: embedded database, file storage, local encrypted secrets." at `:679`). | `pnpm install`; `docker compose up` for Postgres; obtain and run a Hindsight instance from a sibling source checkout via `uv` (`scripts/hindsight-dev.sh`, `scripts/check-hindsight.mjs`); write `.env`; `pnpm dev`. | Four extra prerequisites: package manager install, Docker, a second service from a different repository, a hand-written `.env`. `check-hindsight.mjs` only checks, it does not start. |
| `onboard` generates secrets (`ensureAgentJwtSecret`, `ensureToolActionSigningSecret`, `ensureLocalSecretsKeyFile`, `onboard.ts:31-32`) and optionally installs a login-start background service (`cli/src/onboard-service.ts:268`). | — | No service install; the user keeps a terminal open. |
| `onboard` generates the bootstrap CEO invite ("Generating bootstrap CEO invite", `onboard.ts:761-762`). | — | No invite, no CEO. |
| Browser opens on the wizard. Harness: a tile row of recommended adapters discovered from the live registry, default auto-corrected if absent (`ui/src/components/OnboardingWizard.tsx:1497-1535`); per-adapter model discovery `GET /companies/:id/adapters/:type/models` and `/detect-model`. For `claude_local` it detects a stored Claude login and saved keys and pre-selects subscription vs API key (`OnboardingWizard.tsx:708-714`, `:1216`). | — | The user must know which coding agents are on the machine; no registry, no detection, no model list. |
| Credentials: OAuth/setup-token sign-in in-app (`POST /companies/:id/setup-token-login-sessions`, `/code`, `/completion`; `POST /agents/:id/claude-login`) or paste an API key, stored as a company secret. | — | Nothing to authenticate because nothing runs. |
| Finish → wizard creates a goal, an onboarding project (`in_progress`, `buildOnboardingProjectPayload`), and the first task "Paperclip onboarding" (`todo`, assigned, `onboardingFirstTask: true`; `ui/src/lib/onboarding-launch.ts:27-66`, `OnboardingWizard.tsx:279,1753-1767`). Server writes the brief from `server/src/onboarding-assets/first-task/*` and seeds the greeting. | Open `/companies/new`, type a name. Agents → "Hire agent" → Name, Title, Charter, Manager. Tasks → "Create task" → Title, Assignee. | Three manual creation steps; no goal, project, brief, or greeting. |
| User is navigated straight into the first task's page (`OnboardingWizard.tsx:1787-1790`). Assignment enqueues a wake (`reason: "issue_assigned"`, `server/src/routes/issues.ts:12659`) and the agent starts with no further input. Time to first visible output ≈ one `npx` install plus the wizard. | Nothing happens. No runtime. | Infinite: no step the user can take makes an agent act. |
| One-command demo: `ANTHROPIC_API_KEY=... npx paperclipai test-drive` creates a company with a CEO already hired (`--agent-name` default "CEO", `role: "ceo"`, adapter default `claude_local`) and opens the browser (`cli/src/commands/test-drive.ts:242-249,368-388,468-484`). | No equivalent. | No one-command demo. |

Judgement: the target is one command and zero decisions before an agent moves. Concretely: (a) an installer (`npx hindsight-os onboard`) defaulting to embedded Postgres as `onboard.ts:256-259` does, so Docker and `.env` disappear; (b) Hindsight bundled or auto-started by the installer instead of a sibling `uv` checkout (`check-hindsight` becomes `ensure-hindsight`); (c) probe the machine for installed coding agents (`claude`, `codex`, `opencode`, `gemini`, `cursor-agent` on PATH plus credential files) and pre-select one, mirroring the registry tile row and `detectModel` (`packages/adapter-utils/src/types.ts:547`); (d) hire a CEO automatically with a generated name and charter (Paperclip falls back to `AGENT_ROLE_LABELS[agentRole]` when the name box is empty, `OnboardingWizard.tsx:2231`); (e) create the first task automatically and land the user on it. With (a)–(e), Hindsight-OS goes from 10 steps to 1 and beats Paperclip, which still asks for an org name and a harness tile.

### Flow 1: first run, open the app → a working company with a running CEO

| Paperclip | Hindsight-OS | Extra burden |
|---|---|---|
| Step 1 "Name your organization" (`ui/src/components/onboarding/Stepper.tsx:36-41`; `OnboardingWizard.tsx:2617`). One field. | `/companies/new`: "Name" (required) and "Description". | Optional "Description" Paperclip does not ask for here. |
| Mission step is skipped on the default path ("onboarding no longer asks for the mission", `Stepper.tsx:27-33`). | Mission lives in Settings → "Mission" ("Optional. What the company is working toward."). | A second screen for a field Paperclip removed from the flow. |
| Step 3 "Create your first agent": one name box; blank falls back to the role label, e.g. "CEO" (`OnboardingWizard.tsx:2231`); appearance auto-assigned. | Agents → "Hire agent": "Name", "Title", "Charter", "Manager"; name and title required. | Two required fields and two optional ones where Paperclip requires zero. No role presets, no auto-name, no avatar. |
| Step 4 "Connect a model": adapter tiles from the live registry, saved keys and stored logins pre-selected, "Connect" → "Connecting" (`OnboardingWizard.tsx:1390-1406`). | — | No model/harness step; the agent is inert from birth. |
| Step 5 "Review": finishing creates goal + onboarding project + first task and navigates to the task. | Land on "Overview": "What the company is doing right now." with "No activity yet". | No goal, project, first task, or landing on work. The first screen is empty by construction. |
| The CEO hires the team via `hire_agent` (`packages/paperclip-runner/src/protocol-actions/hire-agent.ts`, claim `delegation:agents:create`), approval-gated (`POST /agents/:id/approve`, `pending_approval`). | Every agent is typed in by hand. | The whole org chart is manual labour. |

### Flow 2: hire an agent

| Paperclip | Hindsight-OS | Extra burden |
|---|---|---|
| `/agents/new` (`ui/src/pages/NewAgent.tsx`, `ui/src/components/new-agent/`), or the CEO calls `hire_agent`, or install a team template (`packages/teams-catalog/`, `POST /companies/:id/teams/catalog/installed`, `ui/src/pages/TeamCatalog.tsx`). | Agents → "Hire agent". | No templates, no catalog, no agent-initiated hire. |
| Role from a preset list of 12 (`AGENT_ROLES` = ceo, cto, cmo, cfo, security, engineer, designer, pm, qa, devops, researcher, general; `packages/shared/src/constants.ts:46-60`) with labels. | Free-text "Title" (required). | The user invents the title. |
| Name optional, falls back to the role label. Avatar auto-generated (`routes/agent-avatars.ts`). | "Name" (required). Avatar is `avatarSeed` only. | A required naming decision per agent. |
| Adapter defaults to the registry's recommended tile; model auto-detected; credentials reused. | — | No harness. |
| Budget: per-agent `budgetMonthlyCents`, `PATCH /agents/:agentId/budgets`; defaults to company policy. | — | No budget concept. |
| Instructions: seeded bundle (`server/src/onboarding-assets/{ceo,default}/AGENTS.md`, `agent_instruction_heads`/`_revisions`, `PATCH /agents/:id/instructions-bundle`). | Optional "Charter": "Persona and standing instructions, in markdown." Agent page hint: "Injected into the agent's prompt once runs arrive." | The user writes the persona from a blank textarea, for a prompt never sent. |
| Reporting line defaults from the org. | Pick "Manager". | An explicit choice (optional). |
| Agent starts `active` or `pending_approval` and heartbeats. | Created as `status: "draft"` (`packages/db/src/schema.ts:103`) and does nothing. | The default state is inert; "Draft"/"Active" is a label with no behaviour. |

### Flow 3: give work and have an agent pick it up

| Paperclip | Hindsight-OS | Extra burden |
|---|---|---|
| Create a task from the board, a chat, a routine, or an agent's `create_task`. Minimum is a title; `status` defaults to `todo`; `backlog` never wakes anyone (`protocol-actions/create-task.ts:33`). | Tasks → "Create task": "Title" plus Description, Project, Goal, Priority, Assignee, Parent, Due date (`new-task-dialog.tsx`). Status starts at "Triage". | Starts in "Triage", not actionable; seven optional fields on one dialog. |
| Assignment alone is the trigger: the route enqueues a wake `reason: "issue_assigned"`, `source: "assignment"` (`routes/issues.ts:12659`, `:12902`, `:13162`, `:15491`, `:17181`; `constants.ts:896-905`). | Assign via "Assignee". | Nothing is triggered. |
| Nothing else. Wake admitted (`admitWakeBehindIssueExecution`, `queue.ts:3696-3746`), `heartbeat_runs` row created, adapter executed. Other reasons keep it moving: `issue_commented`, `issue_comment_mentioned`, `issue_children_completed`, `issue_continuation_needed`, `approval_approved`, `timer`, `scheduled_retry`. | No step the user can take. No run, queue, or scheduler in `apps/server/src`. | The flow terminates. |
| The task page streams the agent's turn into the thread; the board row shows In progress. | The task sits in "Triage" or "Todo" forever. | — |

### Flow 4: watch and steer

| Paperclip | Hindsight-OS | Extra burden |
|---|---|---|
| `/dashboard/live`, `GET /companies/:id/live-runs`, `/agents/:id/runs/:runId`; SSE `heartbeat.run.queued|status|progress|event|log`, `agent.status` (`constants.ts:942-955`). | — | No run surface. |
| `RunTranscriptView` + `useLiveRunTranscripts` / `useNativeRunTranscripts` (`ui/src/components/transcript/`), `GET /heartbeat-runs/:runId/events` and `/log` (byte-ranged, `routes/agents.ts:7338-7354`). | — | — |
| Comment back mid-run; queued comments with `steer`, `interrupt`, `PUT /queued-comments/order`: steer a running agent without killing it. | `POST /tasks/{id}/comments`. The comment lands in a thread no one reads. | No steering, interrupt, or queueing. |
| `/approvals/pending`, `POST /approvals/:id/approve|reject|resubmit`; approving emits `approval_approved`. | — | No approvals. |
| `/activity/budgets`, `PATCH /companies/:id/budgets`, `PATCH /agents/:agentId/budgets`; incidents `keep_paused` / `raise_budget_and_resume` (`constants.ts:890-894`). | — | No budgets. |
| `POST /heartbeat-runs/:runId/cancel`, `POST /issues/:id/release`, `/admin/force-release`, `/scheduled-retry/retry-now`, `POST /agents/:id/{pause,resume,terminate,clear-error,wakeup}`. | — | No controls. |
| `/activity/runs`, `/activity/costs`, `GET /companies/:id/audit/agent-actions.csv`. | Per-task thread only. | No company-level activity, no export. |

### Flow 5: company settings and routine touches

| Paperclip | Hindsight-OS | Extra burden |
|---|---|---|
| Settings hub with ~20 sub-pages (`ui/src/App.tsx:165-269`). | One page: Company (Name, read-only Slug, read-only Task key, Description, Mission), Documents, Delete company. | None. The absent pages are absent features, not extra steps. |
| Inbox with five views + read/unread/archive/dismiss, sidebar badges, attention feed, decisions queue, approvals, costs, search across everything. | Inbox (one view, two reasons), Overview, palette search over tasks only. | No read state, dismissal, badges, or "what needs me". |
| Multi-company switch; theme; locale. | exists. | — |

## 2. How work gets stuck in Paperclip, and what the user sees

| Stall cause | Detected by | UI shows | User must read | User must do | Automatic handling |
|---|---|---|---|---|---|
| Heartbeat disabled / interval 0 | `parseHeartbeatPolicy` (`queue.ts:398-399`) | Agent idle; no run rows | Agent configuration tab | Enable, or Wake (`POST /agents/:id/wakeup`) | None (configuration, not incident) |
| Timer skipped, nothing actionable | `skipTimerWhenNoActionableWork` (`queue.ts:406-411`) | Nothing | Invisible | Assign work or disable the flag | By design |
| Concurrency slot full | `maxConcurrentRuns - runningCount` (`queue.ts:1925`); runner pinned to 1 for `openai_dot`/`grok_bot` (`:403-405`) | Wake `queued`; issue untouched | `GET /issues/:id/diagnostics/wakes` | Wait or raise the cap | Drains as slots free |
| Wake coalesced into the active run | `admitWakeBehindIssueExecution` → `coalesced` (`queue.ts:3737`) | A second comment produces no second run | Wake diagnostics | Nothing | Absorbed into the running turn |
| Wake deferred behind issue execution | → `deferred` (`queue.ts:3743`) | Silence | Wake diagnostics | Wait | Re-admitted when the lock frees |
| Re-wake throttled | `services/issue-rewake-throttle.ts` | Silence after rapid comments | Wake diagnostics | Wait | Expires |
| Daily run / cost cap | `maxDailyRuns`, `maxDailyCostCents` (`queue.ts:412-423, 461-478`); `heartbeat_daily_cap_gate` | Agent idle; reason in run events | Run events | Raise the cap or wait for UTC midnight | Resets at day boundary; no notification |
| Budget hard stop | `budgets.ts:82`; `pauseReason: "budget"` (`services/budgets.ts:291-307`) | Entity paused; `budget_incidents`; attention `budget_incident` (`services/attention.ts:1823`) | Attention + `/activity/budgets` | `keep_paused` or `raise_budget_and_resume` | Pauses, raises incident, resumes on resolution (`budgets.ts:332`) |
| Agent paused / not invokable | `evaluateAgentInvokability`; `agent_paused`, `agent_not_invokable`, `owner_not_invokable`, `owner_budget_blocked` (`services/recovery/service.ts`) | Agent paused/error; attention `agent_error` | Agent error banner | `resume` or `clear-error` | Re-dispatch once invokable |
| Approval pending | `issue_approvals` + `approvals` | Issue blocked; attention `approval` / `plan_approval` | Approval detail | Approve or reject | Approve emits a wake; ignored approvals never escalate |
| Agent waiting on a question | `issue_thread_interactions`; attention `questions`, `confirmation`, `checkbox_confirmation`, `item_verdicts`, `suggested_tasks` | Interaction card in the thread; inbox item | The question | Answer it | Unanswered questions stall forever |
| Waiting on delegated children | `issue_children_completed`; parent held open | Parent in progress, no activity | Subtree diagnostics | Chase the child or force-release | Parent wakes when children finish |
| Dependency on another issue | `issue_relations` + `dependency_gate`; `issue_dependencies_blocked` | Issue blocked; attention `blocker` | Blockers diagnostics | Unblock or cut the dependency | Wakes when the blocker closes; `unassigned_blocker_recovery` |
| Issue tree hold | `issue_tree_holds` | Subtree frozen | `GET /issues/:id/tree-holds` | Release the hold | None |
| Adapter crash / harness exit | `adapter_failed`, `adapter_engine_unavailable`, `codex_harness_crash`, `native_runner_process_exited`, `process_gone`, `process_lost`, `setup_failed` | Run failed; attention `failed_run` | Run log + transcript: raw harness stderr, 64 KB chunks (`run-log.ts:4`) | Read the log, fix, retry | `scheduleBoundedRetryForRun` → `scheduled_retry`; `retry_exhausted` |
| Provider rate limit / quota | `provider_quota`, `claude_transient_upstream`, `codex_transient_upstream`, `provider_transport_failed`, `native_provider_overloaded` | Run `scheduled_retry`; quota windows | Run events | Usually nothing | Bounded backoff, automatic |
| Output inactivity (silent harness) | `codex_output_inactivity_monitor`; watchdog silence clock → `ok / snoozed / suspicious / critical` (`active-run-watchdog/domain/policy.ts:17-40`) | Run flagged suspicious then critical | The transcript, to judge | Snooze / dismiss / kill via watchdog-decisions | Detection automatic; the kill decision is not |
| Execution control deadline | `executionControlDeadlineAt` (never a timeout on thinking, `heartbeat_runs.ts:41`) | Run timed_out | Run log | Retry | Bounded retry |
| Orphaned running run (restart) | `orphaned_running_run`, `awaiting_runner_reattach`, `resuming_session` | Run stuck at running, no output | Recovery actions list | Usually nothing | Reconciled on boot |
| Workspace / git conflicts | `workspace_validation_failed`, `git_worktree_branch_incoherence`, `workspace_git_scan_*`, `workspace_finalize_reconciliation` | Recovery action on the issue; workspace operation log | `GET /workspace-operations/:id/log` + git state | `retry-workspace-export` / `resume-workspace-finalization`; sometimes fix the branch by hand | Named actions exist but must be pressed |
| Container / sandbox failure | Environment probes; `low_trust_isolation_unavailable`, `low_trust_requires_sandbox_environment` | Run fails at setup; environment unhealthy | Probe output | Fix or switch the environment | Lease reacquisition only |
| Workspace / sandbox egress blocked | `blockNetwork`, `outboundCidrAllowlist`, Kubernetes `NetworkPolicy` | Run fails inside the sandbox | The harness's own output | Widen the allowlist | None; the probe still reports healthy |
| Tool/connection missing | `connection_intents`; `ai_connection_unavailable`, `configuration_incomplete` | Attention `interaction`; Apps shows pending connect | The intent card | Complete the connect flow | Run waits; `adopt` resumes |
| Run completed but issue did not move | `RUN_LIVENESS_STATES` (`constants.ts:931-940`); `classifyIssueGraphLiveness`; `harness_liveness_escalation` | Issue still in progress; a review task may appear | Transcript | Comment, reassign, or set status by hand | `run_liveness_continuation` re-wakes; repeated no-ops escalate to `issue_productivity_review` / `stranded_issue_recovery` |
| Agent "done" but issue open | `stranded_assigned_issue`, `assigned_todo_liveness_dispatch`, `deliberate_wait_without_target` | Issue in progress, agent idle | Subtree + wake diagnostics | Close manually or release | Stranded-issue recovery creates a recovery task |
| Chat/channel binding denied | `chat_inbound_wakeup_binding_denied`, `chat_mention_required`, … | Inbound message produces nothing | Channel activity log | Fix the binding or grant | None |
| Admission lock contention | Bounded lock retries; "Run admission could not acquire its database locks … will not automatically retry" (`queue.ts:231`) | Run failed with that sentence | The message | Re-trigger by hand | Explicitly none |
| Scheduler suppressed | `getSchedulingSuppression`, `task_drain`, `database_restore_in_progress` | Everything idle | `/instance/task-drain`, `/instance/lifecycle` | `DELETE /instance/task-drain` | Auto-clears after restore |

**What Hindsight-OS covers of these, where P4a changed it.** The table's columns are Paperclip's; this paragraph is the only place the two documents record coverage, because the roadmap's Sequencing note names these same two rows.

- **Container / sandbox failure: covered as of P4a.** A provider that will not give a lease stops the run before the adapter is reached. The run finalizes `environment_unavailable`, retries twice thirty seconds apart, and the task, the board card, the agents table and the Inbox all read one sentence: *"Cloud did not start for Runner; the run retries at 09:14."* It groups under **Waiting**, not **Needs you**, because the system is still trying; when the retry chain is exhausted the existing `retry_exhausted` sentence takes over and that one is a question. Nobody reads probe output to learn any of that — and the provider's own words (an HTTP status, an `ImagePullBackOff`, a Modal message) are one click away on the environment, verbatim and unparsed, on the lease row and behind the probe's "What the provider said" disclosure.
- **Workspace / git conflicts: still uncovered (P4b).** There is no workspace in P4a — a lease has no workspace column at all — so there is no conflict to stall on and nothing to say a sentence about.
- **Workspace / sandbox egress blocked: still uncovered (P4b), and deliberately not half-covered.** Neither shipped provider offers a network control, because a control over a boundary that does not exist is a green probe over a dead run: nothing in a P4a sandbox calls back to the HOS API, so there is no egress to allow and the probe (`printf hos-probe`, no outbound call) could not fail when an allowlist is wrong. The controls arrive in P4b beside the in-sandbox bridge, when there is traffic worth naming and a probe that can fail honestly.

Where the cryptic experience comes from: Paperclip detects nearly every one of these states and stores a precise machine reason. The recovery service carries well over a hundred distinct codes (`server/src/services/recovery/service.ts`), the queue another sixty, the watchdog its own vocabulary. The presentation layer collapses all of it into an issue status from a seven-value enum (`ISSUE_STATUSES`, `constants.ts:189-197`), an agent status from a seven-value enum (`AGENT_STATUSES:16-24`), and an attention item whose `kind` is one of ~20 buckets including a literal `"generic"`. The reason string is never rendered as a sentence; recovering it means opening the run transcript (`RunTranscriptView.tsx`), which replays raw harness output (64 KB chunks, 16 KB payload truncation, arrays clipped at 50, objects at 100 keys, `run-log.ts:4-8`), or hitting three diagnostic endpoints (`/issues/:id/diagnostics/{blockers,wakes,subtree}`) that return JSON with no UI. There is no "why is this blocked" panel; the attention feed says that something needs you, not what the runtime decided and why. The task says In progress, the agent says idle, nothing moves, and the only way to learn that a `heartbeat_daily_cap_gate` fired or that a wake was `deferred_issue_execution` is to read a transcript that is mostly the model thinking out loud. The information exists and is well modelled; it is never surfaced in prose. For Hindsight-OS the lesson is cheap to act on: build the "why is this blocked" surface as a first-class field on the task (one human sentence derived from the reason code) before building the runtime that generates those reasons.
