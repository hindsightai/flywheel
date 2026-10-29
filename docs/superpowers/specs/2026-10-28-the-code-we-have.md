# The code we have, and what happens to it

Written 28 October 2026, from an audit of this repository at commit 29a9ff4. Read
`2026-10-28-the-ux-we-are-building.md` first.

Every row says what happens to that thing and in which phase. Phases are in
`docs/superpowers/plans/2026-10-28-p12-program.md`.

First commit is 18 October 2026. There are 837 commits. Nothing here is old.

---

## 1. Size

About 172,000 lines of TypeScript. The server is twice the web app.

| Package | Lines | Files |
| --- | --- | --- |
| `apps/server/src` | 94,063 | 488 |
| `apps/web/src` | 49,476 | 532 |
| `packages/shared/src` | 12,623 | 111 |
| `packages/db/src` | 5,927 | 15 |
| `packages/cli` | 4,411 | 55 |
| `packages/ui/src` | 2,604 | 50 |
| `packages/agent-mcp/src` | 982 | 11 |

Largest file in the repository: `packages/db/src/schema.ts`, 5,149 lines, 172 tables, 66 migrations.
The web app has no large files. Its biggest component outside tests is 471 lines.

Tests: 407 unit and component files. vitest everywhere except `apps/web` (144 jest files) and
`packages/ui` (14 jest files). Plus 6 Playwright specs in `apps/web/e2e/` and 8 node-runner scripts.

---

## 2. Web routes, and what happens to each

All under `apps/web/src/app/[locale]/`. 

### Outside a company

| Route | Today | What happens | Phase |
| --- | --- | --- | --- |
| `auth` | Sign in | Keep | |
| `cli-auth` | Confirm a device code | Keep | |
| `onboarding` | 3-step wizard that creates the first company | **Rewrite.** Creates a company, then lands on the solution catalog | P6 |
| `me` | Own profile, password, API keys | Keep | |
| `invites/[token]` | Accept an invitation | Keep | |
| `instance/settings` | Instance admin, 8 experimental flags | **Change.** 7 of the 8 flags enforce nothing. Delete them | P1 |
| `instance/plugins` | Install plugins instance-wide | Keep | |
| `dev/design` | Design system showcase, dev only | Keep | |

### Inside a company, `c/[slug]/`

| Route | Today | What happens | Phase |
| --- | --- | --- | --- |
| `page.tsx` | Chief of Staff home, onboarding stepper | **Delete.** Becomes the team list or the catalog | P1, P6 |
| `overview` | Dashboard with objective scoreboard and charts | **Rewrite** as the team dashboard | P2 |
| `inbox` | 7 tabs: mine, recent, unread, blocked, approvals, decisions, all | **Rewrite** as Waiting on a person | P2 |
| `artifacts` | Deliverables gallery, company-wide | **Delete.** A deliverable belongs to a function | P1 |
| `goals` | Objectives board | **Delete** | P1 |
| `goals/[goalSlug]` | One objective, key results, reply box to the Chief | **Delete** | P1 |
| `tasks` | Task list, 5 quick views, list/board/grouped | **Keep**, renamed Task Board | P2 |
| `tasks/[identifier]` | One task, thread, property rail, sheets | Keep | |
| `projects` | Project table | Keep | |
| `projects/[projectId]` | One project, tasks, deliverables, budget | Keep, minus the deliverables block | P1 |
| `routines` | Routine list with on/off and next fire | Keep | |
| `routines/[id]/[section]` | 4 sections | Keep | |
| `routines/runs` | Every firing | Keep | |
| `agents` | Agent roster, list or org chart | **Move.** Reached from a business function, not the team rail | P2 |
| `agents/[agentId]/[section]` | 10 sections | Keep | |
| `agents/[agentId]/runs/[runId]` | One run, full transcript | Keep | |
| `skills` | Installed skills | Keep | |
| `skills/discover` | The catalog with install-all | Keep | |
| `skills/sources` | Git repositories | Keep | |
| `skills/studio/[skillId]` | Edit skill files, test runs | Keep | |
| `connectors` | 4 sections: connections, browse, channels, assistants | **Keep**, and reuse in the connect work item | P2 |
| `connectors/[connectionId]` | Health, tool catalog, per-agent grants, audit | Keep | |
| `browser` | The company browser, live on the page | **Keep**, and reuse for sign-in | P2 |
| `audit` | 8 tabs | Keep | |
| `approvals/[approvalId]` | One approval | **Rewrite** as review a deliverable | P2 |
| `decisions/queues/[key]` | One decision queue | Fold into Waiting on a person | P5 |
| `cases` | Case list, inline file-a-case form | **Keep.** Becomes the case work type | P4 |
| `cases/[id]` | One case, full lifecycle | **Keep** | P4 |
| `pipelines` | Pipelines with stages and counts | **Keep.** Becomes function stages | P4 |
| `pipelines/[id]/settings` | Stage editor, transition grid | **Keep** | P4 |
| `review-queue` | Unclaimed cases, needs-attention cases | **Merge** into Waiting on a person | P4 |
| `chats` | A card per agent, bounces to a task | Keep | |
| `plugins/[pluginKey]` | One plugin | Keep | |
| `p/[...pluginRoute]` | A plugin page in a sandboxed iframe | Keep | |
| `settings` | Company name, mission, budget, documents | Keep | |
| `settings/access` | Members, invitations, join requests | **Extend** with team roles | P5 |
| `settings/secrets` | The vault | Keep | |
| `settings/environments` | Environments and leases | Keep | |
| `settings/tools` | Policy table, profiles, trust rules | Keep | |
| `settings/export`, `settings/import` | Portability | Keep | |
| `settings/plugins`, `settings/supervisor` | Per-company config | Keep | |
| `u/[userSlug]` | A member's profile. No inbound link | Keep | |

Plus 14 redirect-only stubs, each 9 lines. Delete the ones pointing at deleted screens in P1.

Navigation is defined once, in `apps/web/src/components/nav-items.ts`, 163 lines, with three
consumers: the sidebar, the command palette and the settings layout. **The new rail is a rewrite of
this one file.**

---

## 3. Entities, and what happens to each

One schema file, `packages/db/src/schema.ts`.

| Entity | Table | Cols | Line | What happens | Phase |
| --- | --- | --- | --- | --- | --- |
| Objective | `goals` | 12 | 383 | **Delete** | P1 |
| Key result | `keyResults` | 21 | 411 | **Delete.** Replaced by a KPI definition | P1, P3 |
| Measurement | `keyResultProgress` | 10 | 5031 | **Delete.** Replaced by the fact store | P1, P3 |
| Assumption | `assumptions` | 10 | 5099 | **Delete.** The idea returns as the experiment preset | P1 |
| Finding | `findings` | 14 | 5065 | **Delete** | P1 |
| Org proposal | no table | — | — | **Delete.** A jsonb subject on `approvals` | P1 |
| Workstream | no table | — | — | **Delete.** A Zod type in `api/workstreams.ts` | P1 |
| Project | `projects` | 20 | 507 | Keep. Drop `deliverable`, `deliverableArtifactId`, `keyResultId` | P1 |
| Routine | `routines` | 16 | 4237 | Keep | |
| Routine trigger | `routineTriggers` | 13 | 4320 | Keep. Already cron plus timezone | |
| Approval | `approvals` | 16 | 943 | **Rewrite.** Add the rule table and the decision record | P5 |
| Agent | `agents` | 26 | 334 | Keep. Add a link to a business function | P2 |
| Task | `tasks` | 26 | 549 | Keep. Becomes the work item | P2 |
| Connection | `toolConnections` | 19 | 1466 | Keep | |
| Skill | `skills` | 16 | 3715 | Keep | |
| Run | `runs` | 39 | 781 | Keep | |
| Decision | `decisions` | 17 | 4457 | Fold into the approval mechanism | P5 |
| Cases, 11 tables | 3953–4204 | | | **Keep.** Becomes the case work type | P4 |

New in P2 and P3: business function, work item traits, solution, commitment, fact, KPI definition,
approval rule, approval record, deliverable storage.

---

## 4. The Chief of Staff entry point

Delete in P1. These are the files.

| Thing | Path |
| --- | --- |
| Wizard | `apps/web/src/components/onboarding/wizard.tsx` plus 6 step components |
| Draft resume | `apps/web/src/lib/onboarding-draft.ts`, sessionStorage key `hos-onboarding` |
| Hire and seed | `apps/server/src/services/onboarding.ts` |
| Stage machine | `apps/server/src/services/orientation.ts` |
| Orientation brief | `apps/server/src/onboarding/orientation-brief.ts` |
| Charter asset | `apps/server/src/onboarding/assets/chief-charter.md` |
| Greeting asset | `apps/server/src/onboarding/assets/chief-greeting.md` |
| Agent routes | `apps/server/src/routes/agent-chief.ts` |
| Boss routes | `apps/server/src/routes/chief.ts` |
| Schemas | `packages/shared/src/api/chief.ts`, `api/onboarding.ts`, `api/shapes.ts`, `api/workstreams.ts` |
| Home UI | `apps/web/src/components/chief/`, 16 components |
| Tables | `company_onboarding` (schema.ts:1232), `chief_orientations` (schema.ts:1260) |

The brief is rendered into the prompt at `apps/server/src/runtime/prompt.ts:196`, fetched only when
`agent.role === "chief_of_staff"` at `runtime/executor.ts:318`.

The Chief is hired by company creation, not by the wizard's Finish. `services/companies.ts` `create()`
calls `onboarding.apply()` after commit. That hires the agent, seeds a budget, creates a conversation
task, inserts three greeting comments, creates the orientation row, and adds three skills. **The new
flow replaces this whole chain.**

Her MCP tools, all deleted or replaced: `start_decomposition`, `set_shape`, `draft_okr_tree`,
`mark_okr_agreed`, `propose_team`, `record_fact`, `record_assumption`, `amend_key_result`,
`report_key_result`, `ask_user_questions`, `request_access`.

---

## 5. Dead today. Delete in P1.

| Thing | Evidence |
| --- | --- |
| `budget_override` approval kind | Declared in two enums, has a subject variant and two renderers. Nothing creates one. |
| `measurementCadence` on `keyResults` | Stored, sent over the wire, read by nothing. No scheduler consults it. |
| The operator progress endpoint | OpenAPI-documented, capability-gated, no UI caller at all. |
| `keyResults.connectionId` | Existence-checked only. `services/access-requests.ts:352` writes a connection id onto its own row and never propagates it to `key_results.connection_id`. Attaching a connection switches off the `unmeasured` warning and does nothing else. |
| 7 of 8 experimental flags | `enableDecisions`, `enableRoutines`, `enablePipelines`, `enableSkills`, `enablePlugins`, `enableStatusCards`, `enableBoardChat` have no reader. Only `enableAgentChat` is enforced, at `services/conversations.ts:41`. |
| `pipeline_transitions.requiresApproval` | Written, read back, surfaced in `nextStages`. `transition()` never consults it. The settings page hardcodes it false. Implement in P4 or delete. |
| `working-a-case` skill | Teaches claim, move, resolve. Every action needs a tool that does not exist. Fix in P4. |

### What P1 left behind

P1 removed objectives, key results, measurements, assumptions and findings from the schema, the API
and the web. It did not touch the skills catalog. One skill still teaches the deleted model:
`packages/skills-catalog/skills/narrowing-the-objective/SKILL.md`. The catalog ships 12 skills and
`packages/skills-catalog/src/catalog.test.ts:11` asserts all 12 names, so deleting the skill also
edits that list.

P4 writes the skills a solution needs. Delete `narrowing-the-objective` there, in the same change
that fixes `working-a-case`. Until then an agent can read a skill about a table that no longer
exists.

---

## 6. Metrics today

`key_results.current` has four writers. Only one records a reading.

| Writer | File | Records a reading? | Reachable by |
| --- | --- | --- | --- |
| `recordProgress` | `services/key-results.ts:264` | yes | agent `report_key_result`, operator with `goals:write` |
| `patch` | `services/key-results.ts:199` | **no** | operator, and any agent with `objectives:write` |
| `create` | `services/key-results.ts:139` | **no** | whoever creates a key result |
| `replaceWithin` | `services/key-results.ts:171` | **no** | `draft_okr_tree` |

`KeyResultPatch` accepts `current` (`packages/shared/src/api/key-results.ts:255`). So
`PATCH /api/v1/agents/me/key-results/{id}` moves a number and writes no progress row. The current
value and the latest reading can disagree.

`keyResultProgress.keyResultId` cascades on delete (`schema.ts:5038`), and `replaceWithin` calls
`deleteKeyResultsForGoal`. So a redraft destroys the measurement history.

`report_key_result` takes `source: "platform" | "agent_report" | "boss"`. Nothing checks that a
`platform` reading came from a connection.

No web form moves a metric. The only client mutation is `usePatchKeyResult`, and its two callers send
`{ target }` and `{ owner }`.

**Conclusion: no automated path moves any metric. Every number is a person or an agent asserting it.**

---

## 7. Approvals today

Three mechanisms.

**One.** `approvals`, 16 columns, 8 subject kinds in `packages/shared/src/api/approvals.ts:56-117`:
`post`, `document`, `task_action`, `hire`, `budget_override`, `tool_call`, `org_proposal`,
`unrenderable`.

Five creation doors. Only one takes a caller-supplied kind, and the posted body cannot name a
privileged one:

```ts
kind: ApprovalKind.exclude(["budget_override", "hire_agent", "tool_action", "org_proposal"])
  .default("generic")
```

Deciding needs `requireUser` plus the claim `approvals:decide`
(`apps/server/src/auth/capability-table.ts:65`). **An agent can never decide.** Keep this.

Two kinds carry a second record, so the approval row is not the whole decision. A `hire_agent`
approval has a matching pending agent row, and the web client bypasses the generic endpoint for it.
`tool_action` hands its decision to another service (`services/approvals.ts:112`).

**Two.** `pipeline_transitions.requiresApproval`. Declared, unenforced. See section 5.

**Three.** `decisions`, `schema.ts:4457`. Deliberately separate. The inbox computes approvals,
questions, incidents and proposals; this table holds only the asks nothing else owns.

P5 consolidates all three.

---

## 8. What already works, and we reuse

**Connections.** Two paths to a `tool_connections` row: via an aggregator (Composio, Arcade), or
direct with `none`, `api_key` or `oauth`. `apps/server/src/services/aggregator-oauth.ts` implements
discovery, dynamic client registration, PKCE, code exchange and refresh over our own storage.

**The vault.** Sealed-box format, `packages/db/src/secret-box.ts`. Seven tables. Values are never
read back. The API returns 503 with no key.

**The built-in browser.** A person clicks and types in it, and agents reuse the logins. Raw WebSocket
transport, `apps/server/src/routes/browser-live.ts`. Four launcher kinds: local, relay, ssh, sandbox.
Five tables. **This is what the P2 connect work item uses.**

**The connector catalog.** `packages/shared/src/connectors/catalogue.json`, 967 KB, 1,622 entries,
merged from composio (1,569), arcade (117), builtin (65) and mcp (21). Four server services import it
statically. 1,578 brand SVGs are checked in. **Only 44 entries carry a non-empty `methods[]`**, so
only 44 connect without an aggregator. `packages/agent-mcp` does not read this file at all; its
dynamic tools come from the live connection list.

**The runtime.** One in-process scheduler over a database queue. No external cron, no external queue.
`apps/server/src/runtime/scheduler.ts` runs one `setInterval`, default 30s, plus `kick()` for
immediate work. Twelve registered phases ride the same tick, wired in `app.ts:631-690`. Harness
preference order: `claude_local`, `codex_local`, `process`, `http`. **The setup queue creates ordinary
tasks, which this picks up with no change.**

**Cases and pipelines.** See `2026-10-28-what-the-product-stores.md`, section 8.1.

**The agent surface.** 65 MCP tools in `packages/agent-mcp/src/catalog.ts`, 47 KB. P1 removes the
Chief's eleven. P4 adds case tools.
