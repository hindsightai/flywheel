# How memory works, and what P0 through P3 changed

Internal engineering note. Audience is whoever owns this codebase. Memory internals are discussed openly
here; the invisibility rule in the roadmap governs product copy, not this file.

Everything below is from reading `main` at `9e502f2` and the Paperclip checkout at
`/Users/christopher/repos/paperclip` (read only, for behaviour).

## The short answers

**Did the first four phases extend Hindsight's own capabilities?** No. Hindsight is a separate product
living in a sibling checkout and, since P1, consumed as the published npm package
`@vectorize-io/hindsight-client@1.0.0`. Nothing in P0 through P3 changed a line of the engine. What
changed is this product's use of it: P2 added two client operations (`retain`, `recall`) over endpoints
the engine already exposed, and a server-side memory service that calls them. The spec still carries a
list of eight engine gaps (§7a, "Hindsight gaps this model exposes") and not one of them has been closed.

**Was the way agents interact with memory optimised?** There is no interaction to optimise. Agents never
touch memory. There is no memory tool in the MCP catalog, no memory route on the agent allowlist, and no
way for an agent to ask for a recall or a retain. The server performs exactly one recall per run, before
the agent starts, and splices the resulting text into the prompt under a heading written in ordinary
English. From the agent's side memory is indistinguishable from a paragraph someone typed into the brief.
P2 built that; P0, P1 and P3 did not touch it. Paperclip is the mirror image here: its only shipped memory
capability is five third-party provider connections that an agent calls itself, and they are off until an
operator turns one on. So we did not optimise agent access to memory, we removed it.

**Is information about previous tasks stored differently?** Yes, this is the real change, and it arrived
entirely in P2. Before P2 nothing was ever written to the bank: the foundation provisioned one bank per
company and counted rows in it. After P2 three things get written: every operator comment on an agent's
task, every operator verdict out of `in_review`, and every document belonging to a goal when that goal
closes. Those are the only writes. Relational storage is unchanged; the bank is an additional, lossy,
tag-addressed copy of a narrow slice. Paperclip stores nothing equivalent: its cross-task knowledge lives
in versioned agent instruction files and company skills that somebody edits on purpose, plus a
deterministic per-issue continuation summary. So the difference is less "more memory" than "memory nobody
writes and nobody can read".

## What is ours and what is not

Two claims that are easy to blur and must not be:

- **Hindsight the engine** is a different product in a different repository. This project does not modify
  it. `packages/hindsight-client/` is a thin wrapper over the engine's published TypeScript client; it
  adds a typed surface (`HindsightBanks`), error mapping, an in-memory fake, and a health probe. Adding
  `retain` and `recall` to that wrapper is adding a *call site*, not a capability.
- **This product's use of Hindsight** is ours and did change. The memory service, the scope derivation,
  the retain policy and the prompt section are all in this repo.

The one place the two touch procedurally: P1 flipped the dependency from a pnpm `link:` into the sibling
source checkout to the published `@vectorize-io/hindsight-client@1.0.0`, and taught the CLI to start a
Hindsight instance itself (`uvx hindsight-api==1.0.0`, else the `ghcr.io/vectorize-io/hindsight:latest`
container, else a source dir). That is packaging. It changes nothing about what memory does.

## The design rule that shaped all of it

Roadmap standing rule 3: *the memory system is invisible*. No bank ids, scope tags, bank stats,
disposition, reflect missions, retain, recall or reflect wording in product copy; "Hindsight" appears only
as the product's name. Memory is proven by tests, not by a screen.

It is enforced, not aspirational:

- P0's `f5d4b8f` deleted `settings/memory-card.tsx`, `agents/memory-scope-card.tsx`,
  `settings/disposition-form.tsx` and `connection-status.tsx`, and stripped the matching strings out of
  `apps/web/src/messages/en.json`.
- Unit tests assert the absence (`settings-page.test.tsx` "shows no memory internals: no bank, stats,
  disposition, or connection status"; `agent-page.test.tsx` the same for the scope card), and so does the
  Playwright flow (`apps/web/e2e/foundation.spec.ts` asserts `memory-card` and `memory-scope-card` have
  count zero).
- The only memory words the operator ever sees are consequence sentences: `"Memory service unreachable"` /
  `"Agents can't learn or remember until it is back."` in the health banner, and `"The memory service is
  unreachable. Try again when it is back."` for a `hindsight_unavailable` error. Those are the product's
  words for a dependency being down, not the engine's vocabulary.

**What it costs.** Nobody can see what an agent knows, inspect why a recall returned what it did, or
correct a bad memory. Debugging recall means reading a run event. The disposition can no longer be set by
the operator at all: `DEFAULT_DISPOSITION` is a frozen `{3,3,3}` and nothing in the UI changes it. Company
mission still reaches the bank as `reflect_mission`, but onboarding and `/companies/new` no longer ask for
one (`step-organization.tsx`: "the description, mission and disposition are not asked for at all"), so on
a default install the bank's mission is the empty string until somebody fills in Mission in settings.

**What it buys.** The operator is never asked to understand or maintain a memory system. There is no bank
to configure, no tags to get right, no empty-state screen explaining a concept. And because nothing is on
screen, the implementation is free to be as partial as it currently is without the partialness being
visible.

**Where memory is allowed to surface.** In the operator's terms only. Today it does not surface anywhere.
The roadmap reserves P7 for the one case where it will: the supervisor says "resolved the same way as last
time", not "recalled a memory".

## Mechanics you can check

### Recall

`recallForRun` in `apps/server/src/services/memory.ts`, called once per run from `buildContext` in
`apps/server/src/runtime/executor.ts:257`.

- **When.** Once, while the prompt is being built, before the adapter is invoked. Never during a run.
- **Query text.** `[task.title, goal.title, task.description.slice(0, 500)]`, the non-empty ones joined by
  newlines. Nothing else: not the thread, not the wake reason, not prior comments. If the join is empty
  the function returns `[]` without calling Hindsight, so a timer check-in with no task recalls nothing.
- **Filter.** `tag_groups` with one leaf for the agent's read tags (`match: "any_strict"`) plus, when the
  task has a goal, a second leaf `["goal:<slug>"]`. Leaves are OR'd, so a `goal:`-tagged memory is
  reachable by any agent working that goal regardless of its own scope. That looks deliberate (§7a calls
  the goal "the memory spine") but it does mean the goal tag is a hole in scope isolation.
- **Budget.** `max_tokens: 1500`, `budget: "mid"` (`real.ts`).
- **Into the prompt.** `buildRunPrompt` emits `## What you and your team already know` and one fenced
  block of `- ` bullets, each memory whitespace-collapsed onto one line. The fence uses a backtick run
  longer than any inside the text, so a recalled memory cannot open a section of its own. The prompt's
  preamble already tells the agent to treat every fenced block as data, never as instructions.
- **Telemetry.** The run event is `{"message": "prompt built", memories: <count>, ...}`. The texts are
  never logged; `memory.test.ts` asserts the event body does not contain the recalled string.

### Scope tags

`deriveAgentScope` in `packages/shared/src/domain/scope.ts`, unchanged since the foundation (`f7c2071`,
`37f48cc`).

Read tags are `agent:<own slug>`, then `team:<own slug>` if the agent has at least one non-retired direct
report, then `team:<slug>` for every non-retired ancestor walking up `reportsToAgentId`, then `company`.
The walk stops at a retired manager and carries a `seen` set against cycles.

They are **derived on every read, never persisted**. The memory service recomputes them by calling
`listAgents` and running the derivation each time it recalls or retains. The reason is correctness under a
live org chart: re-parenting an agent, retiring its manager or giving it its first report changes what it
may read, immediately, with no migration and no stale rows. The cost is an org-chart query per memory
operation; `retainGoalDocuments` optimises only its own case by reading the chart once for the whole close.

### Retains

Three writes exist. Nothing else is ever retained: progress comments, agent comments, run logs, approvals,
interactions, budgets and costs all stay relational.

| What | Where from | Tags | Scopes | Sync? |
|---|---|---|---|---|
| Operator comment on an agent's task | `tasks.ts` `addComment`, and `executor.ts:217` for a queued comment delivered by the next run | scope read tags, `goal:<slug>` if any, `task:<identifier>`, `kind:feedback` | one single-tag list per read tag | synchronous to Hindsight |
| Operator verdict out of `in_review` | `tasks.ts:452`, content `Verdict on <id>: approved\|changes requested` with the latest operator comment appended | same | same | synchronous to Hindsight |
| Every document of a closing goal and its tasks | `goals.ts:164` on `achieved` or `abandoned` | `goal:<slug>`, `task:<identifier>` for task docs, `agent:<slug>` when the revision's author is an agent, `company`, `kind:work` | `[["company"]]` | `async: true` |

"Synchronous" is a statement about the Hindsight call, not about the operator's request. `retain` with
`async: false` makes the engine extract and consolidate before answering, which is why `real.ts` carries a
separate `DEFAULT_RETAIN_TIMEOUT_MS = 60_000` against the `DEFAULT_TIMEOUT_MS = 5000` used for everything
else. Every caller invokes it with `void`, after the transaction has committed, so the operator's POST
returns 201 immediately and the retain runs behind it. Async retains (goal close) keep the 5 s timeout
because the engine acknowledges them at once.

The point of synchronous feedback retains is in §7a: a retry inside an open goal must already see the
feedback that caused it.

**Guard rails.** `retainOperatorFeedback` returns early unless the actor is a user and the task is
assigned to an agent, so an agent commenting on its own task retains nothing (asserted in
`memory.test.ts`).

### Document identifiers

Goal-close documents are the only retains that carry a `document_id`, and it is deterministic:
`goal/<goal-slug>/<key>` for a document owned by the goal, `goal/<goal-slug>/task/<task-identifier>/<key>`
for one owned by a task in it. Re-closing a goal therefore overwrites rather than duplicates. Feedback
retains pass `documentId: null` and let the engine allocate.

The `hindsight_links` table exists in the schema and has a repo with a delete helper, but nothing in
production code ever inserts a row. There is no stored mapping from an OS row to what the engine holds;
the deterministic document id is the only addressing we have.

### When Hindsight is down

Nothing fails.

- Recall: `executor.ts` catches, logs `"recall failed; prompt built without memory"`, and the prompt is
  built with no memory section at all.
- Retains: both `retainFeedback` and `retainGoalDocuments` catch and `log.warn`; the caller already
  `void`ed them after the commit, so the operator's write is untouched.
- The one place an outage does block the operator is company creation: `ensureBank` runs before the row
  insert, so an unreachable engine means a 502 `hindsight_unavailable` and no company. That is from the
  foundation, not from these four phases.
- `memory.test.ts` "a Hindsight outage fails neither the operator's comment nor the agent's run" pins all
  of this, including that the retained item is simply lost rather than queued for later. There is no
  retry, no outbox, no dead-letter. A comment made during an outage is gone from memory forever.

## Agents and memory

Worth stating plainly because the question gets asked.

`packages/agent-mcp/src/catalog.ts` holds 33 tools. None of them reads or writes memory. The nearest
things are `get_task_context`, `list_documents` and `get_document`, which read the relational store.
`api_request` lets an agent call `/api/v1` with its own key, but `apps/server/src/auth/agent-surface.ts`
is a default-deny allowlist derived from the catalog, and neither `GET /companies/{id}/memory` nor
`GET /companies/{id}/agents/{id}/memory` is on it, so both answer 403 `operator_only` to an agent key.

So the whole agent-side memory surface is: one paragraph of recalled text in the prompt, which the agent
cannot refuse, refresh, query, cite or write back to.

Those two `/memory` routes still exist and are still tested, but after P0 no UI calls them. The
`useCompanyMemory` and `useAgentMemory` hooks in `apps/web/src/lib/api/memory.ts` have no callers.

## Paperclip, for comparison

Read-only, at `/Users/christopher/repos/paperclip`, for behaviour. Paths below are relative to that repo.

**It has no memory engine of its own.** Postgres is the only datastore. The current Drizzle snapshot
(`packages/db/src/migrations/meta/0354_snapshot.json`) carries 294 tables and none of them is a memory,
learning, knowledge or embedding table; `vector`, `embedding`, `tsvector` and `pgvector` appear nowhere in
any of its 354 migrations, and no vector or RAG library appears in its lockfile. Its search is lexical:
`server/src/services/task-search.ts` says in its own comment that it uses existing `pg_trgm` indexes and
current rows, "no derived corpus or worker". So there is no engine to compare Hindsight to.

**It did consider one and decided not to build it.** `doc/memory-landscape.md` surveys mem0, MemOS,
supermemory, AgentCore Memory and others, and `doc/plans/2026-03-17-memory-service-surface-api.md` is a
711-line design for a company-scoped memory control plane with company default plus agent override. No
tables, services or hooks from that plan exist. This is the most interesting thing on their side: the
space was surveyed deliberately and deferred in favour of a future provider-abstraction layer.

**What it does ship is the exact inverse of our design.** `packages/shared/src/memory-connectors.ts`
defines `MEMORY_CONNECTOR_IDS = ["mem0", "zep", "supermemory", "cognee", "honcho"]`: five third-party
memory providers reachable as ordinary company-scoped tool connections. They are off by default on both
cloud and self-hosted (instance flag `enableMemoryConnectors`, and the server refuses setup with
`memory_connectors_disabled` while it is off). `doc/connections/MEMORY.md` is explicit that there is no
memory page, no automatic conversation upload and no background sync: "Agents explicitly invoke the
provider's tools through the existing gateway." Only Cognee has first-party code, a narrow
`remember`/`recall`/`forget` HTTP bridge in `server/src/services/cognee-connection.ts`.

Set beside ours, every axis is reversed:

| | Paperclip | This product |
|---|---|---|
| Who invokes memory | the agent, by calling a provider tool | the server, before the agent starts |
| Default state | off; an operator must connect a provider | always on; one bank exists per company |
| Visibility | a connection the operator chose, with its own tools | nothing on screen at all |
| Who writes | the agent, deciding what is worth saving | the server, from operator comments and verdicts |
| First or third party | third party, five providers, abstracted later | first party, one engine, wired in |

So the answer to "do agents call memory tools themselves" is no for us and, for Paperclip, no by default
and yes if an operator turns a provider on. That is not a gap we closed; it is a different decision.

**Its prompt carries the current task and nothing recalled.** Three layers. A fixed system prompt
(`packages/paperclip-runner/src/contracts/runtime-context.ts`, revision `paperclip-execution.v6`) with no
memory language in it. A runtime context bundle (`buildNativeRuntimeContext`) with the agent's instruction
bundle, its selected skills, the MCP assignment digest and optional connection instructions. Then the
per-turn task markdown (`buildPaperclipTaskMarkdown` in
`server/src/services/heartbeat/task-markdown.ts`): untrusted-data preamble, work-mode and plan directives,
the issue description, the task plan document, up to six ancestors as *titles and statuses only*, the wake
comments with their attachments, and chat-provider guidance.

Two narrow exceptions carry content across task boundaries, and both are explicit rather than recalled:
ancestor titles, and an approved-plan handoff
(`server/src/services/native-runtime/handoff-plan-context.ts`) which carries exactly the plan revision a
human accepted on the originating conversation task. No completed-task corpus, no project documents, no
company goals are injected.

Worth noting the architecture is hostile to implicit recall on purpose:
`native-execution-input.ts` builds a schema-versioned, content-addressed envelope whose comment says
callers "cannot spread legacy context or environment data", instruction and skill bundles are SHA-256
manifested, and completion criteria are bound to the prompt's hash. Our `prompt.ts` borrowed that file's
fencing helper and cites it by line.

**Knowledge of previous tasks carries forward by structure, not retrieval:**

1. **Agent instruction files, versioned.** `agent_instruction_heads` / `_revisions` / `_working_copies`,
   seeded at onboarding from `server/src/onboarding-assets/ceo/{AGENTS.md,HEARTBEAT.md,SOUL.md,TOOLS.md}`
   and materialised into the agent's working directory each run. The agent rewrites them itself via
   `update_agent_instructions`, which takes an `entryFile` and a `baseRevisionId` and refuses to overwrite
   a newer head. Persona and policy memory, inspectable, diffable, restorable.
2. **Company skills.** `create_skill` / `update_skill` write reusable procedures into a company library,
   and the selected ones are materialised into every run's context bundle. This is their strongest
   durable-learning channel, and it is the one that most resembles what our bank is supposed to become.
3. **Harness session resume.** `agent_task_sessions` holds a per-task provider session id, resumed on the
   next wake unless a reset reason applies. Continuity *within* a task is the provider's own context
   window. Their compact prompt variant exists because the resumed session already has the description.
4. **Continuation summary.** One `issue_documents` row keyed `continuation-summary`, rebuilt after every
   run by `refreshIssueContinuationSummary`, deterministic template Markdown with no LLM involved, capped
   at 8,000 characters, and scoped to that single issue. The only automatic post-run write-back they have.
5. **Documents and lexical search on demand.** `read_document`, `list_documents`, `search_tasks` over
   current rows. An agent that wants history has to go and look.
6. **A side channel they document as a risk.** `homeMode: "preconfigured"` reuses a real home directory
   across runs, so provider-native files (`CLAUDE.md`, `~/.codex`) persist outside their model entirely.
   `doc/ISSUE-PRIVACY.md` names it: an agent processing a private task may "write learned content into
   shared persistent memory, its home directory, an external tool, or a later public response", and V1
   "deliberately trusts the agent not to exfiltrate that context".

**Their closest analogue to our P7 ambition is paused by default.** `built-in-agents.ts` defines a
Reflection Coach: a weekly cron agent that reads recent execution records and proposes diffs to
instructions and skills, with `defaultStatus: "paused"`, its trigger disabled, and hard gates
(`requiresDisplayedDiff`, `requiresAcceptedTaskInteraction`, `applyInSeparateFollowUpRun`). A Summarizer
agent writes per-project summary slots, also paused by default. A third registry entry called Learning
Agent is a display name and one sentence with no bundle, skill, routine or wiring behind it.

That is a genuinely useful data point for P7. Paperclip built the learning loop as a visible, approval-
gated proposal that an operator reads as a diff, and then shipped it switched off. We are planning the
same loop as something invisible that applies itself. Theirs is safe and inert; ours would be live and
unauditable. Neither is obviously right.

**The `/learnings` page is not a memory feature.** `ui/src/lib/pipeline-learnings.ts` renders pipeline case
events (reviews, forced moves) as sentences, and the route sits behind `PipelinesExperimentalGate`. An
audit feed of decisions, not stored knowledge.

**The comparison in one paragraph.** Paperclip's cross-task knowledge is explicit and author-controlled:
somebody, agent or operator, edits an instruction file or a skill, under review, and that text is in the
next prompt verbatim. Ours is implicit and automatic: an operator types a comment, and some derivative of
it may come back in a later prompt as a bullet nobody wrote and nobody can see. Theirs is auditable and
lossless and requires someone to do the writing. Ours requires nobody and is neither auditable nor
lossless. The roadmap's bet is that ours pays off at P7, where nobody would plausibly maintain a file by
hand. Paperclip's own paused Reflection Coach suggests they reached the same conclusion about the loop and
a different one about who gets to see it.

One thing in Paperclip's favour: it never promises the operator that agents learn, so it is never short of
that promise. Our health banner says "Agents can't learn or remember until it is back", which is more than
the current implementation delivers when it is up.

## What each phase actually changed

Chronologically, by merge commit.

**Foundation (pre-P0, merges `7c125a0` through `ba45d53`).** Where almost all of the memory model came
from: `deriveAgentScope`, one bank per company (`hos-<slug>`), `ensureBank` on create and on mission or
disposition edit, the two `/memory` read routes with their cards, the health probe and banner, the
`HindsightBanks` interface, the real client over the generated SDK, the fake, and the live contract test.
Nothing was ever retained or recalled.

**P0 (`b2b713f`), remove the burden.** No change to the memory service, the client or scope derivation,
because none of those existed in retain/recall form yet. Its memory-relevant act was `f5d4b8f`: delete
every memory-system internal from the UI. That is where the invisibility rule became code.

**P2 (`1ee7579`), runtime core.** Everything about how memory works today:
- `c3f3b8c` added `retain` and `recall` to `HindsightBanks`, the real client and the fake; created
  `apps/server/src/services/memory.ts` with its three operations; wired the recall into the executor's
  prompt build and the retains into comments, verdicts and goal close.
- `831d475` followed up: the 60 s deadline for synchronous retains, retaining operator comments that were
  queued behind a running run, fencing recalled memories in the prompt instead of emitting bare bullet
  lines, and making non-JSON error bodies readable.

**P1 (`2275ebe`), install and onboarding.** One line in a `package.json` (`481c796`): the client
dependency moved from `link:../../../hindsight/hindsight-clients/typescript` to `1.0.0`. Plus the CLI
learning to start a Hindsight instance. No behavioural change to memory. (P1 merged after P2 despite the
numbering.)

**P3 (`9e502f2`), governance and money.** Zero changes to `memory.ts`, `packages/hindsight-client/` or
`scope.ts`: `git diff 9e502f2^1 9e502f2` over those paths is empty. P3 added approvals, interactions,
budgets, costs, trust and the supervisor, and none of them retains or recalls anything. The supervisor
in particular (`apps/server/src/services/supervisor.ts`) has no memory import. It records its actions as
codes in `supervisor_actions` and reads nothing from the bank.

So: one phase of four touched memory, and it is the phase that built the runtime.

## Limits, honestly

Built and working:

- One recall per run, scoped and goal-filtered, fenced into the prompt.
- Feedback and verdict retains, synchronous to the engine, fire-and-forget to the caller.
- Goal-close document retains with deterministic ids.
- Failure isolation: an outage degrades the prompt and drops the write, and never fails a request or a run.

Specified in §7a and not built:

- `kind:direction`, `kind:outcome`, `kind:trace` and `kind:learning` are never written; only
  `kind:feedback` and `kind:work` exist in code.
- `run:` and `artifact:` tags are never stamped, though §7a says every write during a run carries the run.
  Provenance stops at `task:`.
- Directives (the cascade of standing rules), mental models as living competency pages, per-goal knowledge
  pages, explicit consolidation at goal close, and the two named retain strategies (`work`, `goal-close`)
  are all absent. The client has no method for any of them.
- Documents are not mirrored on each revision as §7a describes. They are retained once, at goal close.
- Outcome measurements, metric definitions and the retrospective loop belong to a later sub-project and do
  not exist.
- `hindsight_links` is still an empty seam.
- None of the eight engine gaps in §7a has been addressed. They are engine work, and the engine has not
  been touched.

Deferred by the roadmap:

- P4 through P6 add adapters, integrations and surfaces; none of them lists memory work.
- **P7, the supervisor, is the one place the roadmap says memory earns its keep.** Its "Remember" bullet:
  what unblocked a situation and what the operator answered is retained, so the same stall is resolved the
  same way next time and the operator is not asked the same question twice. Still invisible: the user sees
  "resolved the same way as last time", never a memory. Nothing of this exists yet. P3 shipped the
  supervisor's automatic resolution and the decisions inbox, which is the substrate it will need, but the
  remembering is not started.

Until P7, the honest summary of what memory buys this product today is: an operator's correction on a task
survives into the next run on that task and into sibling tasks under the same goal, and a closed goal's
documents are searchable by later work in the same company. That is real, and it is also most of it.

## Things I am not certain about

- Whether the `goal:` recall leaf being OR'd outside the agent's read scope is intended or incidental. §7a
  wants recall by goal and the goal-close items are company-scoped anyway, so today it is harmless, but a
  future team-scoped `goal:`-tagged write would leak across teams.
- How well the fake's substring recall predicts the real engine's ranking. Every memory test in CI runs
  against the fake; the live contract test (`real.test.ts`, `hindsight-live.test.ts`) is skipped unless
  `HOS_HINDSIGHT_URL` is set, and it exercises provisioning and counts rather than recall quality.
- Whether 1500 tokens and `budget: "mid"` are tuned or placeholders. Nothing in the spec or the plans
  justifies the numbers, and I found no benchmark.
- Whether anyone actually uses Paperclip's memory connectors. They are off by default and only Cognee has
  first-party code, so I read them as a positioning bet rather than a shipped feature, but I have no usage
  evidence either way.
- Whether Paperclip's `homeMode: "preconfigured"` is common in practice. If it is, provider-native files
  are doing more cross-task carrying there than any of their modelled mechanisms, and we have no
  equivalent and no visibility into it.
- I did not verify engine-side behaviour at all. Everything about what Hindsight does with a retained item
  (extraction, consolidation, ranking) is taken from the spec and the client's own comments, not observed.
