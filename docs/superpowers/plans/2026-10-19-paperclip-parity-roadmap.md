# Paperclip parity roadmap

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** P0, P1, P2, P3, P4a, P5a, **P5b (closed 2026-10-22; iMessage and voice deferred)**, P6a and **P6b (2026-10-22)** are shipped. **P5b was substantially done** — the catalogue, brand marks, browse, four aggregators, per-app status, connect-through-an-aggregator, six channels and both MCP gateways all landed on 2026-10-21 (see its section: the catalogue, the brand marks, browse, aggregator accounts over MCP OAuth, and connect-through-an-aggregator all landed on 2026-10-21; the gateways and every channel have not). **P7 (2026-10-22) is built as a supervisor agent on the operator's harness; its live drill is opt-in and not yet run.** **P4b's browser slice shipped 2026-10-23** (`2026-10-22-p4b-browsers-in-production.md`: launchers per environment, the browser image and relay, sessions as leases, the endpoint in the vault, caps and a pool, egress and minutes, the full browser view). The rest of P4b — adapters, the runtime images, the six providers, workspaces — is the remaining path to parity. P8 follows parity and is deliberately not designed yet. **P10a, the Chief of Staff and the orientation, shipped 2026-10-24** (`docs/superpowers/plans/2026-10-23-p10a-chief-of-staff-orientation.md`): a new company opens on a conversation with its Chief of Staff, who drafts the objective and key results and proposes the team that owns them; no CEO, no ONB-1.

**Goal:** A feature-complete clone of Paperclip, branded as Hindsight OS, with Hindsight as the memory, trace, and artifact store underneath, that is easier to install and run than Paperclip and never makes the operator babysit stuck work.

## Why this project exists

Two products are being built here, and each is meant to improve the other.

**Hindsight OS is an agentic operating system optimised for Hindsight.** That cuts both ways: it improves how agents use memory, and it surfaces what Hindsight itself needs to add in order to support the way agents actually work. A finding about Hindsight's capabilities is an output of this project, not a distraction from it.

**Hindsight is intended to be the system of record for task outputs.** This may well differ from how Paperclip stores that information today. Where it does, Paperclip's behaviour remains the parity bar for what the product *does*, while the storage model underneath is ours to choose.

**Agents should self-improve as they operate**, using Hindsight's learning capabilities to recognise the tasks, feedback and instructions that matter. That includes direct operator feedback, and it also includes key performance indicators and other data-driven signals rather than explicit correction alone.

**Retention has to be economical.** How and when work is retained at the end of a task decides how much churn, consolidation and pipeline work Hindsight does. Done carelessly it makes Hindsight more expensive to run than it needs to be. The retention design is therefore a first-class concern, not an afterthought.

**The business reason.** Depending on a coding-agent harness that ignores a configured memory system, and leaves that system looking ineffective, puts this data and this layer outside our control. The point of owning the operating system around the agents is to not be at the mercy of a harness for the part of the stack that matters most.

**Sequencing.** Parity with Paperclip comes first, through P7. The data model and the question of when and how to use Hindsight most effectively are settled after that, in P8, with the benefit of a complete product to measure against.

**Definition of done:** the inventory in `docs/superpowers/research/2026-10-19-paperclip-inventory.md`. Every row marked `missing` or `partial` becomes `exists`. The flow comparison in `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md` is the user-experience bar: for every flow, Hindsight OS takes no more steps than Paperclip.

## Standing rules

1. **Paperclip is the spec.** A feature is done when it does what the Paperclip feature does, under Hindsight branding and vocabulary (Company, Agent, Task, Project, Goal, Comment, Document, Inbox). Paperclip's code, copy, assets, and names are never copied.
2. **Only enhancements that remove steps or make something easier are allowed.** Any field, name to invent, manual trigger, or decision that Paperclip does not require is a regression and is removed. Reviews check this before anything else.
3. **The memory system is invisible.** No bank ids, scope tags, bank stats, disposition, reflect missions, or the word "Hindsight" in product copy (the product name excepted). Memory is proven by tests. Where memory changes what the user sees, it does so in the user's terms ("this agent has learned", "what unblocked this last time"), never in the engine's.
4. **One enhancement is the flagship:** the operator never reads raw run output to find out why work is stuck. Every stall has a one-sentence reason on the task, and the system resolves it or asks exactly one question.
5. **Each sub-project ships a usable product.** Review is a walkthrough of the user flows in the comparison document, not a test count.
6. Technical conventions already on main stay: Hono + Zod OpenAPI server, Drizzle, Next.js shell, Hindsight design system, `pnpm check` green, plain conventional commits with no attribution trailers.
7. **Memory use on this project is not discretionary.** The configured memory system is the first stop, not a filing cabinet. Search or reflect before answering what was decided, before writing or changing a test, before implementing something that has to fit with existing work, and before a commit that must honour a prior decision. Capture an initiative when a plan is approved and before code is written, and recapture it when scope, goal or rationale materially changes. Credit what memory contributed in the required format. Reflect reads the raw memory; the pages are periodic summaries and lag behind it, so "the pages returned nothing" is never evidence that the memory knows nothing.
8. **Watch for behaviour that quietly disadvantages the memory layer, and report it rather than route around it.** This project exists partly because depending on a harness for this layer is a business risk. An agent cannot audit its own training, and a bias trained in well would present as a sensible default rather than as a rule being followed, so self-assurance is not evidence. Treat the structural checks as the real defence: retention that the system performs at lifecycle moments it controls beats retention an agent is asked to remember, and a check that fails loudly beats a promise to be careful. Where a gap is found, fix the mechanism, not the intention. This rule is not a place to file ordinary mistakes: a missed instruction is a missed instruction, and it is owned and fixed as one.

## Allowed enhancements (the list is closed; add to it only from an observed Paperclip failure)

Rule 2 forbids anything that adds work. These are the cases where removing work is the whole point. Each one is a Paperclip behaviour the operator has hit, written as what Hindsight OS must do instead.

1. **The operator never reads raw run output to find out why work is stuck.** Every stall carries a one-sentence reason on the task, the board card, the agent, and the inbox, and the system either resolves it or asks exactly one question. (Flagship; P2 ships the sentences, P7 ships the automatic resolution.)

2. **An approval shows the thing being approved.** Observed in Paperclip: a card asks "Approve publication of this exact rebuilt DevRel package at the proposed time?" with a collapsed Details disclosure and a version chip, sitting under a thread of document UUIDs, revision hashes, and cross-references to five other tasks. Nothing on screen says what would be published. To find out, the operator opens subtasks and documents and reassembles it. The actual subject was a LinkedIn post with an image.

   Hindsight OS requirement: an approval request renders its subject inline, in the form the subject will take, so the decision can be made from the card without navigating anywhere. For a post that is the post body as it will appear, its image, the destination account, and the time it would go out; for a document, the document, with the diff when it revises something; for a task action, the action in one sentence with its target. The identifiers, revisions, and the chain of evidence stay available but collapsed, and are never the primary content. An approval that cannot render its subject says so plainly rather than asking the operator to approve an identifier.

## Scale

Paperclip today: ~810 endpoints, 290 tables, ~155 pages, 15 harness adapters, 62 agent protocol actions, 44 MCP tools, 8 sandbox providers, ~45 connectable apps. Hindsight OS after P0-P3: 160 endpoints, 37 tables, 21 pages, 4 adapters, 33 agent tools, 0 sandbox providers, 0 connectable apps. The roadmap below is sequenced by what a user notices first, and each sub-project is sized by the inventory rows it closes.

After **P5a**, measured from the document the server serves and the table list the migration test asserts: **165 OpenAPI paths carrying 207 operations**, **59 tables**, **25 pages**, 4 adapters, 34 agent tools (the static catalogue, plus one dynamic tool per connected tool an agent may call), 0 sandbox providers, 0 connectable apps — the connector gallery and the aggregators are P5b.

After **P4a**, measured the same way: **174 OpenAPI paths carrying 219 operations**, **61 tables**, **26 pages**, 4 adapters, 34 agent tools, **2 sandbox providers**, 0 connectable apps. No agent tool and no agent route was added: where work runs is the operator's business, and `agent-surface.test.ts`'s live-route sweep proves the nine new routes are closed without anybody adding a line.

## Sequence

| # | Sub-project | What a user gets | Closes (inventory) | Depends on |
|---|---|---|---|---|
| P0 | Remove the burden this build added | Hiring and creating work takes no more steps than Paperclip | Flows 1–3 extra-burden column | none |
| P1 | One-command install and onboarding | `npx hindsight-os onboard` to a CEO working on a first task, with the coding agents on the machine detected | Flow 0, A7 onboarding rows, A2 onboarding-seed, CLI `install/onboard/doctor/service/test-drive` | P0, the minimum of P2 needed to run one agent |
| P2 | Runtime core | Agents wake, run, comment, hand work back; the task page shows what is happening; every stall has a plain-sentence reason | A3 (all rows), A2 runs/heartbeats, agent-facing API (C2–C5), first adapters (`claude_local`, `codex_local`, `process`, `http`), delegation, run surfaces (A1 dashboard/live, agent runs tab, activity hub) | P0 |
| P3 | Governance and money | Approvals, questions and confirmations in the thread, budgets with hard stops, costs, trust and permissions | A2 approvals/costs, A3 approvals/budgets/trust, A1 approvals/costs pages | P2 |
| P4a | Environments and two sandbox providers | Work runs somewhere other than the operator's laptop: named environments on three drivers, a provider that declares what it supports, and `kubernetes` and `modal` behind it | A5 drivers/capability model/environments+leases, A2 environments, A8 `environments` + `environment_leases`, A1 environments page | P2, P5a (the vault a provider credential is stored in) |
| P4b | Every harness, the images, and workspaces | The remaining 11 adapters, adapter registry and config UI, the Docker agent-runtime image family and shim, the other six sandbox providers, custom image templates, workspaces and worktrees; **and the browser in production** — launcher per environment kind, browser sessions as leases, endpoint on the row, the pool and caps, egress per company, browser minutes on the ledger, the scheduled saved-login check (plan: `2026-10-22-p4b-browsers-in-production.md`) | A4, the rest of A5, A2 adapters/workspaces, A1 workspaces/instance adapters | P4a, and **P5a** for private repository credentials (see Sequencing note) |
| P5a | Secrets, tool access and enforcement | A credential is stored once and never shown again; a tool is connected and what it can reach is listed; rules say what each agent may do with it; a call that writes stops and shows the operator the call itself | A6 tool-access model, stdio templates, runtime slots, rate limits, action requests and audit; A2 secrets rows; A1 connections and secrets pages | P3 |
| P5b | Connectors and channels | The app gallery and connect wizard, the aggregators, the MCP gateways in and out, and the channels an agent reaches people through | A6 app catalog and aggregator rows, A2 webhooks, A1 apps gallery | P5a |
| P6a | Live feedback | The operator can tell, from wherever they are, that work is moving and that what they just did landed: toasts for tasks they are part of, a standing signal that something is running, and a visible answer-to-wake handoff | A7 live-feedback rows, B12 | P2 (runs), P3 (decisions) |
| P6b | Skills, plugins, routines, pipelines, auth, remaining surfaces | Skill catalog and studio, plugin system, routines, cases and pipelines, decisions and status cards, board chat and artifacts, agent chat, timeline, inbox mechanics, company export/import, real auth with invites and roles, instance settings and backups | A7 skills/plugins/auth/instance, A2 plugins/skills/auth/instance/other resources, A1 remaining pages | P3, P5a |
| P7 | The supervisor | Stuck work is detected, explained in one sentence, and resolved automatically where safe; the operator is asked one question when needed and the answer is remembered | the stuck-work table in the comparison document, every row | P2 (sentence), P3 (safe actions), P4a/P4b–P5 (coverage) |
| P8 | Hindsight as the system of record | Task outputs live in Hindsight by design rather than by convention; agents improve from feedback and measured signals; retention costs what it should | no inventory row: this is past parity | P7 |

**Proposed amendment, 2026-10-20: split P6b, and move routines and artifacts forward.** Walking a Paperclip company that is in daily use (A0 in the inventory) says P6b is carrying two things that are not late features:

- **Routines.** 28 of them in that company, and they materialize most of its task list — the task filter panel has a `Hide routine runs` switch because of it. Recurring work is how work starts in this product. Today routines sit in P6b behind skills, plugins, pipelines and auth, which means a Hindsight-OS company has no way to make work happen on a schedule until nearly the end.
- **Artifacts.** Everything the agents produce is, for us, reachable only through the thread that produced it. Paperclip has a searchable gallery grouped by task with type filters and thumbnails. It is the visible output of the whole system.

Both depend only on P2 (runs) and the task model. Neither needs skills, plugins, auth or pipelines. The recommendation is a new **P6c** taking routines and the artifacts library, sequenced immediately after P6a, with the current P6b keeping skills, plugins, pipelines, auth and the remaining surfaces. **Not yet applied to the table above — this is an amendment for Chris to accept or reject.**

Two smaller things from the same walk, both of which belong in P6a rather than anywhere new, because they are each one control: the task list's `Live runs only` filter (a second, cheaper answer to "is anything running"), and inline failure handling of the form "Couldn't load your connection status." + `Try again` — the stall sentence rule applied to the UI's own failures.

**Sequencing note, measured against the code rather than assumed.** P5 has no hard dependency on P4: a connector reaches an agent with no P4 work at all, because an agent's tool call travels harness → stdio tool server → the HOS API, and a new tool executes in the server process rather than in the agent's environment. The reverse is not true. P4's workspaces cannot clone a *private* repository without P5's tool-access and credential layer, so P4 depends on **P5a** for that slice. Doing P5 before P4 therefore removes a dependency instead of creating one. Two P5a items degrade without P4 and neither blocks it: tool runtime slots shipped connection-scoped with their workspace references null, and two of the comparison document's stuck-work rows stayed uncovered while neither mechanism existed to stall on. **P4a closed one of them.** Sandbox failure is covered: a provider that will not give a lease finalizes the run `environment_unavailable`, retries twice, and leaves one sentence naming the place and the agent, with the provider's own words one click away on the environment. Workspace conflicts remain **P4b**'s, because P4a has no workspace — a lease has no workspace column at all — so there is nothing to conflict and nothing to say a sentence about.

**Three items move into P5 as a result, and all three landed in P5a.** `allowedToolClasses` is stored today and read by nothing, and the shared contract already names P5 as its owner, so P5 enforces it at the point a tool is invoked — `decideToolAccess` now reads it before any allow, over a class derived from the catalogue entry rather than one anybody types. While no sandbox exists, P5 refuses to bind a write or side-effect tool connection to a low-trust agent, with one plain sentence, rather than simulating containment; that refusal is `trust.assertCanBindConnection`, called from both binding paths, and when **P4b** lands the sandbox gate replaces its body and no call site moves. **It is P4b and not P4a, and the correction matters:** a tool call in this product runs **in the server process** — the agent asks over `POST /agents/me/tools/{name}/call` and the server resolves the credential and makes the upstream call — so putting the agent in a sandbox changes nothing about the path a write takes. What a sandbox contains is the agent's own filesystem, shell and egress, which become an authority worth containing only once the agent has a **workspace** to write into and a **bridge** to call back through, both of which are P4b. P4a's genuine progress toward it is that the gate now has something real to read (an agent has an environment, an environment has a driver, a driver has a provider with declared capabilities), and `apps/server/src/services/trust.test.ts` carries a regression test that an agent on `low_trust_review` **configured** to run in a sandbox is still refused, with the same sentence and the same `403 low_trust_write_tool`. And the low-trust boundary gains the allowed secret bindings that Paperclip's own boundary carries, checked twice — once when a binding is made and once every time a credential is resolved, because a boundary can be narrowed after a binding exists.

**One guard rail for P5.** The executor injects a fixed allowlist of model-provider keys into an agent's child environment. P5 must not extend it with connector tokens: a token in the child environment sits outside every policy, audit and rate limit the tool layer exists to provide. It is enforced by `apps/server/src/runtime/executor-env.test.ts`, which fails if `HARNESS_SECRET_KEYS` ever grows past its six model-provider keys.

P7 is not last in time. Its first slice (the reason sentence) ships inside P2, its second (automatic resolution for runtime-only causes) right after P3, and it grows with every later sub-project. The row sits at the end only because it is complete when everything else is.

## P0: remove the burden this build added

Everything here is small and ships before anything new.

| Today (Hindsight OS) | Paperclip | Change |
|---|---|---|
| Hire agent requires Name and Title, offers Charter and Manager | Pick a role from 12 presets; name optional and defaults to the role label; avatar generated; instructions seeded per role | Hire dialog becomes a role picker (ceo, cto, cmo, cfo, security, engineer, designer, pm, qa, devops, researcher, general). Name optional, defaults to the role label. Title derived from the role. Charter seeded from a role template and editable later, never a blank required textarea. Manager defaults to the CEO (or none for the CEO). Avatar generated from the name. |
| Agents are created as Draft | Agents start active (or pending approval when an agent hired them) | Default status `active`. Remove `draft` from the UI. |
| Create task starts in Triage and shows seven optional fields | Title only; status defaults to todo; assignment is the trigger | Create task shows Title and Description; everything else behind "More". New tasks start in Todo. |
| Create company asks for Description | Name only | Description collapses behind "More"; Name is the only visible field. |
| Settings shows Slug and Task key read-only, and Mission | Paperclip's company settings shows none of these on the first screen | Slug and task key move behind "Advanced"; Mission stays optional and plain. |
| Overview opens on "No activity yet" after onboarding | Paperclip lands on the first task | Covered by P1. Until then, Overview links straight to "Hire agent" and "Create task". |
| Inbox has two reasons and no read state | Five views, read/unread, archive, dismiss, badges | Read state, dismiss, and the sidebar badge count (the rest in P6). |
| The agent page says the charter is "injected once runs arrive" | — | Copy that admits a feature is missing is removed. |
| `/dev/design` route exists | — | Hidden outside development builds. |

Review for P0 is a re-run of Flows 1–3 with the extra-burden column empty.

## P1: one-command install and onboarding

Target: `npx hindsight-os onboard` and nothing else before an agent is working.

- **Installer and CLI** (`hindsight-os` package): `onboard`, `doctor`, `service` (login-start background service), `update`, `uninstall`, `test-drive` (company plus CEO plus first task, browser opened). Embedded Postgres by default (as Paperclip's `embedded-postgres` mode), per-instance data dir, generated secrets, no `.env` to write, no Docker required.
- **Hindsight bundled.** The installer starts a Hindsight instance for the user (packaged API, started and supervised by the service; configurable to point at an existing instance). `check-hindsight` becomes `ensure-hindsight`. No sibling source checkout, no `uv` step.
- **Coding-agent detection.** Probe PATH and credential stores for `claude`, `codex`, `opencode`, `gemini`, `cursor-agent` and stored logins; present the detected ones as tiles with the best one pre-selected; OAuth or setup-token login in-app; API key paste as the fallback, stored as a company secret.
- **Wizard:** one screen for the organization name, one for "Connect a model" (pre-selected), one review. No mission step. Finishing hires the CEO automatically (name defaults to "CEO", seeded instructions), creates the onboarding goal, project, and first task with a brief and greeting, and lands the user on that task. The assignment wakes the CEO.
- **CEO hires the team.** The CEO's `hire_agent` action is approval-gated; the approval appears in the inbox as one question.
- Review: Flow 0 and Flow 1 with the extra-burden column empty and a stopwatch from the install command to the first visible agent output.

Needs from P2 before it can ship: the wake queue, run lifecycle, `claude_local` adapter, and the agent API key + `/agents/me` endpoints. P1 and P2 are planned together and P1 ships as soon as that minimum exists.

## P2: runtime core

The sub-project that turns the tracker into Paperclip.

- **Scheduling:** per-agent heartbeat policy (`enabled`, `intervalSec`, `wakeOnDemand`, `maxConcurrentRuns`, `skipTimerWhenNoActionableWork`, `maxDailyRuns`, `maxDailyCostCents`), timer heartbeats, the wake queue with every wake reason in the inventory, coalescing and deferral, admission gates (issue lock, concurrency slot, daily caps, pause, dependency gate, tree holds, suppression).
- **Runs:** run records with the Paperclip lifecycle (`queued → running → completed | failed | cancelled | scheduled_retry`), run events and byte-ranged logs, provider traces, watchdog (silence clock, `ok | snoozed | suspicious | critical`, decisions), recovery and bounded retries, orphan reconciliation on boot, cancel, release, force-release.
- **Agents call back:** per-agent API keys, run-bound authentication, `/agents/me/*`, the MCP server (44 tools) and the protocol action catalog (62 operations with claims), delegation (`create_task`, `reassign_task`, `set_dependencies`, `block_task`, `report_progress`, `request_review`, `schedule_wake`, `hire_agent`), checkout and release, queued comments with steer and interrupt.
- **Adapters, first four:** `claude_local`, `codex_local`, `process`, `http`, behind the adapter module contract, with config schemas and model detection; registry and install/reload plumbing arrives with P4.
- **Surfaces:** task thread streams the run; live runs on the dashboard; agent runs tab with transcript view; company activity and runs hub; run controls (cancel, retry now, wake, pause, resume, clear error).
- **Memory underneath, invisible:** run start recalls what the agent and its team know; review verdicts and operator comments are retained synchronously; goal close extracts the goal's documents. Nothing of this is on screen.
- **P7 slice one, the reason sentence:** every stall cause in the comparison table maps to a `blockedReason` on the task, rendered as one plain sentence on the task card, the board, the inbox ("What needs you"), and the agent card. No reason code or transcript is ever the only way to learn why something stopped.
- Review: Flows 3 and 4, plus an induced stall of each runtime-only cause showing its sentence.

## P3: governance and money

- Approvals: queue, detail, request and decide and resubmit, comments, linked tasks, wake on approve.
- Human-in-the-loop in the thread: questions, confirmations, checkbox confirmations, item verdicts, suggested tasks, with delivery tracking.
- Budgets: policies per company, project, and agent (window, amount, reservation, warn percent, hard stop, unpriced usage policy), reservations, incidents with `keep_paused` / `raise_budget_and_resume`, cost events and usage receipts from adapters, costs page by agent, model, provider, project, user.
- Trust: presets `standard` and `low_trust_review`, low-trust boundary with output quarantine and promotion, assignment authorization policies, per-agent permissions, claims on every agent action.
- P7 slice two: automatic resolution for runtime-only stalls (retry, re-wake, release stranded work, reconcile orphans) with the sentence updated to say what was done; budget and approval stalls become one inbox question each.
- Review: Flow 4 complete; the stuck-work table rows for approvals, questions, budgets, and trust each show their sentence and their one-question path.

## P4a: environments and two sandbox providers

**Done.** `docs/superpowers/plans/2026-10-20-p4a-environments-and-sandboxes.md`.

P4 as written below was eleven adapters, an image family, workspaces, environments and eight sandbox providers. Eight providers nobody can verify is how a phase produces work that looks done and is not, so the environment model was cut out as its own slice with exactly two providers behind it — one of which the operator has an account for and can watch work.

- Environments: drivers `local`, `ssh` and `sandbox` behind one `ExecutionBackend`, whose local implementation **is** `spawnWithStreams`, so an adapter asks for a command to be run and does not know where it lands. Environment records, leases with an acquire-time snapshot of everything a teardown needs, probes saved and unsaved, a reaper phase for a teardown the provider refused, and a `Local` environment every company gets at creation with no field on any form.
- The provider capability model: eight declared booleans plus `configFields()`, and the operator's create form is generated entirely from the declaration — which is what makes a seventh provider a server change with no web commit. Four of the eight are `false` for both providers because the surfaces behind them are P4b; a fifth, `reusableLeases`, is `false` for both because neither SDK offers a liveness check a `resume` could honour. A declaration is only made when the code behind it can keep it.
- Two providers: `kubernetes`, the reference implementation, which needs no vendor account and is expressed by the same model as a hosted service; and `modal`, with a live test against a real account, skipped unless `HOS_LIVE_MODAL=1`. `docs/environments/kubernetes.md` and `docs/environments/modal.md`.
- The agent: `agents.environmentId`, settable on the agent page's "Where it runs" and nowhere else. Null means the company default. Only `process` and `fake` declare the remote drivers, because nothing in P4a puts `claude` or `codex` on a sandbox's PATH — the matrix is **inverted** relative to Paperclip's until P4b's images land, and the agent page says so in one sentence rather than failing a run.
- Review: add a sandbox environment, test it before saving, point a `process` agent at it, and give it work — `apps/web/e2e/environments.spec.ts` is that sitting, including the same command run in two places so the seam has to prove it left the machine.

## P4b: every harness, the images, and workspaces

- Remaining adapters: `opencode_local`, `gemini_local`, `grok_local`, `kimi_local`, `pi_local`, `cursor`, `cursor_cloud`, `hermes_local`, `hermes_gateway`, `openclaw_gateway`, and a native runner equivalent to `paperclip_runner`. Adapter registry with install, reinstall, reload, per-instance overrides, config schema endpoint, server-served UI parser, agent configuration docs, auth sessions, skill listing and sync hooks, AI subscriptions and provider quota windows.
- The remaining six sandbox providers (`cloudflare`, `createos`, `daytona`, `e2b`, `exe-dev`, `novita`), each a file and a line in one registry list; custom image templates and setup sessions; the login terminal. All three surfaces are already declared `false` by both P4a providers, so the page hides them today.
- Docker: agent-runtime image family (`base`, `claude`, `codex`, `gemini`, `opencode`, `pi`, `hermes`) with the agent shim, untrusted-review sandbox image, compose stacks (main, quickstart, untrusted-review), quadlet units. These are what let `claude_local` and `codex_local` declare the remote drivers, which is two array literals once they exist.
- Workspaces: execution, project, and task workspaces; git worktrees and repositories; runtime leases and services with logs; workspace operations and recovery actions. With them come Paperclip's two boundary surfaces — outbound workspace synchronization and the in-sandbox HTTP bridge — and only then are network containment (Modal's `blockNetwork` and CIDR allowlist, Kubernetes `NetworkPolicy`) and the low-trust sandbox gate controls over a boundary that exists.
- Review: hire an agent on each adapter and have it complete a task; run one task in a Docker sandbox and one over ssh.

## P5a: secrets, tool access and enforcement

**Done.** `docs/superpowers/plans/2026-10-20-p5a-secrets-and-tool-access.md`.

- Secrets: company vault with versions, bindings, rotation, usage and access events, provider configs, agent-raised proposals with approve/reject, user secret definitions. No endpoint anywhere returns a stored value, to anyone.
- Tool access: applications, connections, catalog entries with a derived effect the operator can correct, profiles and bindings, policies with ordering and a test endpoint, grants and delegations, invocations and call events, an audit trail, approval-gated signed action requests, rate-limit counters, runtime slots, stdio command templates.
- Enforcement: a tool call runs in the server process — the agent asks over `/api/v1/agents/me/tools/{name}/call` with its run binding, the server decides, resolves the credential, calls upstream, redacts and records. That is what makes the policies, the audit, the rate limits and the `allowedToolClasses` fence real rather than advisory.
- The agent's door: its own tool list, one dynamic MCP tool per entry, and a way to ask for a credential it has not got rather than asking for a value in a thread.
- Review: one Playwright flow (`apps/web/e2e/tool-access.spec.ts`) stores a credential, connects a tool, refreshes its catalogue, grants one agent, writes two rules, and then watches that agent read (allowed), write (stopped, with the call itself on the operator's card), and write again (remembered) — ending where an agent under review finds the fence.

## P5b: connectors and channels

**MCP OAuth is done** (`0c9d5b2`, `9f0caa3`): a vault-backed `OAuthClientProvider` over the SDK's `auth()`, a start route, a browser callback, and a dialog that leads with sign-in where the provider has one. Arcade connects with no key made. What follows is the catalogue.

**Build order, and it comes from A6 rather than from memory.** The three facts that cost a whole evening — aggregators are remote MCP connectors, Arcade's discovery setup is `{ apiKey, userId }`, and `tool_oauth_states` is the OAuth connect flow — were all already written in A6. Read that row before touching any of this.

**The catalogue is 1,576 services, not 104, and that changes the shape of the work.** 1,583 Composio toolkits (bare name/slug pairs, no logo), 133 Arcade apps (all with logos), 67 researched self-serve MCP servers, and 104 rich local definitions — merged on a normalised identity with 77 overlaps between the two aggregators. A hand-written catalogue is not a thing that can reach parity here; the data has to be ingested, and the three tiers have different metadata, which decides both the card design and the logo fallback.

**Done on 2026-10-21** (`49e2811`, `c2fceee`, `9869623`, `ca0fcd5`): items 1–3 below, most of 4, and the part of 5 that reads a toolkit's accounts. An aggregator account is now an ordinary `tool_connections` row, so its tools reach `GET /agents/me/tools` — which they did not before, and which is why none of the catalogue worked when Chris walked it.

1. ~~**The connector definition model.**~~ **Done.** A6's `AppDefinition` shape, ported: slug, name, description, categories, branding with a dark variant, and `methods[]` carrying `auth`, `transport`, `defaults` and the field list. Our two aggregator descriptors are a hand-rolled two-entry version of this and collapse into it.
2. ~~**Brand assets, shipped not hotlinked.**~~ **Done**, and better than vendoring somebody else's set: 1,532 marks fetched from each provider's own public directory, with each one's dark-mode treatment decided by sampling its ink against the card it sits on rather than by eye. Local SVGs with a `-dark` variant where the mark needs one, a manifest, and one generic fallback — LobeHub's set, MIT, which is what Paperclip uses. This replaces the hand-drawn glyph table in `connector-brand.ts`; the contrast machinery there stays for the fallback monogram.
3. ~~**Browse.**~~ **Done.** Search, source and category filters, cards with logo, name, description and Connect — Paperclip's `ui/src/pages/apps/Browse.tsx` and `CatalogSourceFilters.tsx`.
4. **Connect from a definition.** *Partly done:* connecting through an aggregator works end to end, including the browser handoff. What is missing is the other half of the sentence — The chosen method drives the dialog: `auth: oauth` is the sign-in we already built, `auth: api_key` renders `credentialFields` with their placements. One dialog for every connector instead of one per provider.
5. **Aggregator app discovery.** *Done 2026-10-21.* `connector_app_snapshots` and `connector_app_syncs` (migration 0022) hold what each account has authorized, swept in the background 32 toolkits to a `COMPOSIO_MANAGE_CONNECTIONS` call, and the browse card reads rows. A failed sweep stamps rather than deletes; a toolkit the answer does not mention is a failed check and not a `not_connected`. Arcade reports `arcade_needs_project_key` honestly: its account list is on a REST admin API needing a project key an OAuth sign-in never issues, which is Paperclip's own `setup_required`.

**What is left in P5b, in the order it is worth doing:**

- ~~**Channels**~~ *Six done 2026-10-21: Slack, GitHub (PR review), email (AgentMail), Discord, Telegram, Microsoft Teams.* One model, one door, one set of rules: `chat_endpoints` and friends, with a per-provider adapter supplying only how a request proves it came from that provider.

  **Two channels remain, deliberately deferred (Chris, 2026-10-21: "I do want to do iMessage and the other one but they can wait"):**
  - **iMessage**, which Paperclip reaches through **Photon** (`imessage-photon`): an API key over its `chat_sdk` transport.
  - **Voice**, which Paperclip reaches through **Speko** (`speko`).

  Both are paid third-party services needing an account before anything can be verified against them, which is the whole
  reason they are last. Neither needs new model work: both are a provider value, an adapter supplying `verify`/`read`,
  and a row in the install table — the shape the six existing channels already proved.

  **`browser-use` is not a channel.** An earlier version of this list had it under channels; it is
  `browser-use-cloud` in Paperclip, an `api_key` / `rest_api` **connector**, and it belongs with the catalogue.
- ~~**The MCP gateways**~~ *Both done: outbound (tokens and sessions) and the inbound public server 2026-10-21.* The inbound one acts as **the consenting user**, not as an agent and not as a new principal kind — it is handed a surface call rather than a service, so a tool call runs the same middleware, routes, governance and activity rows as that person clicking in the web app. Event subscriptions, mutation receipts, file tickets and the device-code grant are deferred and named in `services/public-mcp.ts`.
- ~~**Zapier and Executor** as aggregators, alongside Composio and Arcade.~~ *Done 2026-10-21 (migration 0023).* Zapier needed a capability this product lacked: its credential **is** its address, so a credential can now be placed at `url`, the connector dials it from the vault, and `config` keeps only the origin — with an origin-agreement check, because the vault is a store and not an authority on where a connection points.
- ~~**The self-serve MCP servers** tier of the catalogue~~ — *the 21 that answered a probe are in `mcp.json`, each with its URL and auth mode, and fold a method into their card* (2026-10-21; the 67 in A6 were candidates, 21 answered).
- ~~The method-driven connect dialog for a service reached directly rather than through an aggregator.~~ **Done 2026-10-22** (`docs/superpowers/plans/2026-10-22-p5b-close.md`, part A): the builtin definitions carry their methods, `browser-use` is a keyed REST connector, and a card with a method of its own connects by it — `none` in one click, `api_key` into the vault, `oauth` as a sign-in against the server's own URL with the provider carried on every session. `createAggregatorOAuthProvider` was already generic apart from its store, as this note said; the store is now keyed by the connection.
- ~~The public MCP server's deferred parts — event subscriptions, mutation receipts, file tickets, the device-code grant.~~ **Done 2026-10-22** (part B of the same plan).

- Apps: the connectable app catalog and the connect wizard, connect flows (OAuth with PKCE and the callback routes, generated URL), aggregators Composio, Arcade, Zapier, Executor with discovery, sync, freshness, per-toolkit setup and accounts.
- MCP: outbound gateway for agents with tokens and sessions; inbound public MCP server with OAuth device flow, consent, event subscriptions, mutation receipts, file tickets.
- Channels: GitHub app and PR review ingestion, Slack, email (AgentMail), Discord, Telegram, Microsoft Teams, iMessage, voice, browser-use.
- Everything here plugs into the seams P5a built: an aggregator is an application whose connections carry catalogue entries, a gateway adds its columns to `tool_invocations`, and a channel is a connection with a purpose. None of it needs a migration of what P5a shipped.
- Review: connect one aggregator and one channel and have an agent use each from a task.

## P6a: live feedback

**Done 2026-10-21.** All four, in the order below.

- **The handoff after an answer.** `delivery` was already on the response and read by nothing. A queued wake says
  so; `failed` — the answer recorded and *nobody woken* — showed nothing at all before, which is worse than an
  error because it looks like success.
- **The pinned strip**, with the sentence and, where the fix is one existing call, the remedy. Resume and
  clear-error are wired; a cost cap or a bad setup keeps the sentence and gets no button, because a button that
  opened a settings page would be a link pretending to be a remedy. No strip at all on a task with nothing to act
  on. **The inbox** gained the two levels: a kind pill (five, grouped by what the operator's next move is) and
  how long it has been stopped, rows sorted longest-stopped first.
- **The standing signal.** A link in the sidebar on every page, reading the same query the Overview's list uses;
  nothing at all when nothing is running.
- **Toasts**, on a new company-wide terminal-frame stream. Four noise rules; a success never toasts.

**One part was deferred with a reason, not silently, and ~~is now built~~ landed in P6b W1:** Paperclip's toast
*eligibility* rule — created it, assigned, commented, or mentioned. With one seeded operator every task was
theirs and the rule could only answer true. Real sign-in gave it something to say, and it went where it always
belonged: `services/task-participation.ts`, applied inside the company event stream itself, so a frame about
somebody else's task never reaches the browser rather than being filtered once it has. A run with no task
reaches everybody — there is no task to be left out of.

Small, and ahead of the rest of P6 because an operator hits it in the first five minutes. Four things, all found by walking the product rather than by a test — the first three by walking ours, the fourth by then walking Paperclip's.

- **Toasts for work the operator is part of.** Paperclip's rule is the valuable part and is worth copying exactly: a toast is personal, not a company feed. A task qualifies when the viewer created it, is its assignee, has commented on it, or is explicitly mentioned. The viewer's own actions stay quiet, the task already on screen stays quiet, a failed or cancelled run toasts and a successful one does not. Eligibility is a gate, not a promise that every event shows.
- **A standing signal that something is running.** Today the live-run list exists on the Overview and nowhere else, and the sidebar carries one badge for the inbox. From any other page the product looks idle while agents work.
- **The handoff after an answer.** Answering clears the decision and enqueues the wake, and then nothing says so. The operator is left asking the question this whole project exists to kill: is it my move? The answer is already in the data — the wake is queued — so this is a matter of showing it, not of computing it.

- **The place the operator acts, pinned.** Paperclip puts whatever currently stops a task in a fixed strip between the thread and the composer, and it never scrolls. On a task with nothing to act on there is no strip at all. On a blocked one it holds the decision card — the question as the title, the ask in full, a `Details` disclosure, `Changes` / `Approve`. Where the agent itself is stopped, a banner sits above the card carrying its own remedy: two lines and a button ("CMO is paused." / "New runs will not start until the agent is resumed. It was paused manually." / `Resume agent`). Ours writes the sentence into the task header and the activity line, where it scrolls away and leaves the operator to go find the remedy themselves.

  Alongside it, the **Blocked inbox tab**: a scannable table of everything stopped, each row carrying a short reason pill (`Needs decision`), who it is with, and **how long it has been stopped** — `stopped 9h`, `stopped 1d`, `stopped 3d`. Two levels, where we have one: a pill to sort a list by, a sentence to read on the task. We report neither the pill nor the duration, and duration is the number that tells an operator which stall to open first.

This fourth one is the half of the flagship promise we have not built. "Every stall shows one plain sentence; the system resolves it or asks exactly one question" is not kept by a sentence alone — a sentence with no control attached neither resolves nor asks. P7 decides *which* remedy a cause gets and when it is safe to apply it without being told; P6a builds the one place a remedy appears, and starts with the causes whose fix is already a single existing call (resume the agent, retry the run, raise the budget, release the claim).

Order: the answer-to-wake handoff first — it is the smallest and it closes the gap the operator actually reported — then the pinned strip, then the standing signal, then toasts.

**Not a toast for everything.** The reason to copy Paperclip's eligibility rules rather than announce all activity is that a feed of everything is the same as no feed: it gets ignored, and then a real one is missed. The same reasoning as the stall sentence — say it only when it is true and only to the person it is true for.

## P6b: skills, plugins, routines, pipelines, auth, remaining surfaces

**Status, 2026-10-22: shipped.** Fifteen workstreams (W1–W15, `docs/superpowers/plans/2026-10-21-p6b-the-rest-of-paperclip.md`), each merged to `develop` green with its properties verified by breaking them. What landed, and what was deliberately left out, is recorded per workstream in that plan; the inventory's HOS column was re-walked from the code at the close.

- ~~Skills: catalog with frontmatter contract, git-backed sources, studio with test inputs and runs, versions, stars, comments, company policy, team catalog installs, shipped first-party skills under Hindsight names.~~ (done, P6b W12)
- ~~Plugins: SDK, scaffolder, install and lifecycle, config, jobs and runs, logs, webhooks, pages, bridge streams, managed resources, database namespaces.~~ (done, P6b W13; local folders, and `tab`/`widget` contributions mounted on entity pages, not built)
- ~~Routines (revisions, runs, triggers, public fire endpoints)~~ (done, P6b W10), ~~cases and pipelines (stages, transitions, blockers, automation)~~ (done, P6b W11), ~~decisions and decision queues with their `/decisions` and `/decisions/queues/:key` pages~~ (done, P6b W9), ~~status cards and summary slots~~ (done, P6b W8), ~~board chat and artifacts~~ (done, P6b W6–W7), ~~per-agent chat~~ (done, P6b W7), ~~timeline and activity hub~~ (done, P6b W5), ~~inbox views and announcements~~ (done, P6a and P6b W1), ~~company export and import~~ (done, P6b W14), ~~labels, attachments, folders~~ (done, P6b W4).
- ~~Auth: sessions, profiles, invites (`company_join`, `bootstrap_ceo`), join requests, roles `owner/admin/operator/viewer/member`, instance admins, principal grants, board API keys, CLI device login, board claim, user directory.~~ (done, P6b W1, hand-rolled on scrypt)
- ~~Instance: settings general and experimental, lifecycle and drain, database backups, cloud stacks.~~ (done, P6b W2)
- Review (P6b W15): the inventory re-walked from the code. What still reads `missing` is P4b (workspaces, images, containment), the deliberately deferred channels (voice, iMessage, browser-use), two P7 surfaces (`/learnings`, the task monitor sentence), and evals. Everything else reads `done` or names exactly what is partial.

## P7: the supervisor

The enhancement, grown across P2–P6b and completed here. **Plan: `docs/superpowers/plans/2026-10-22-p7-supervisor.md` (third draft; built 2026-10-22). The supervisor is a company agent hired with the `supervisor` role on the operator's harness, with wide read tools, bounded acts, a shipped skill, paging by the rules, memory, the task monitor, `/learnings` and a scripted drill; the opt-in live drill on a real harness is written and not yet run.**

- **Detect:** every stall cause in the comparison table, plus the ones only visible across runs (an agent that keeps producing empty turns, a task bouncing between two agents, a question nobody answered).
- **Explain:** one sentence per stall, in the user's words, on the task, the board, the agent, and the inbox. Never a code, never a transcript.
- **Resolve:** a policy per cause: do it automatically when it is safe and reversible (retry, re-wake, release, reconcile, re-run with the same inputs), do it within a limit the operator set (raise a budget by up to N, extend a deadline once), ask one question when a human decision is needed (approve, answer, pick). The sentence says what was done.
- **Remember:** what unblocked a situation and what the operator answered is retained so the same stall is resolved the same way next time and the question is not asked twice. This is where Hindsight earns its place, and it is still invisible: the user sees "resolved the same way as last time", not a memory.
- Review: a scripted set of induced stalls across adapters, approvals, budgets, workspaces, and integrations; the operator reads the inbox only, never a log, and every stall is either resolved or reduced to one question.

## What happens next

1. You approve or amend this roadmap.
2. P0 gets a short implementation plan and ships first.
3. P1 and P2 are planned together, starting from the install command and the first adapter, with the reason sentence designed in from the first run record.
4. Each later sub-project gets its own plan when the previous one is reviewed against the flows.
