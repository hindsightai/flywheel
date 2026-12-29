# Agent identity and execution policy

**Proposed design · December 24, 2026 · Architecture review item 3**

## Decision

An agent keeps one editable description of its responsibilities across assignments, Inbox replies, scheduled runs and lookbacks. Flywheel selects the execution rules for each run from the work already recorded in the database. Changing from author to reviewer changes the instructions and session for that run. It never changes the agent's job, reporting line or permissions.

Keep one agent, one task and the existing independent review turn for reviewed delivery. Keep plans optional on direct installs. This change adds no approval, agent, model call, background service or database table.

### A concrete example

A lead owns a company's acquisition pipeline. The user asks the team to grow qualified enterprise signups. Later the user says to exclude existing customers from the count.

| Moment | What the lead should see and do |
| --- | --- |
| First assignment | Its standing responsibility, the user's request and the owner instructions. It can research, recruit, decide how to measure progress and maintain a plan if useful. |
| Independent check | A fresh session checks the original request, the actual roster, active schedule and any promised outputs. It cannot accept its own author run. No second employee appears on the team. |
| Inbox reply | Answer the user in the existing conversation. Adopt the change in the measurement method through the existing feedback mechanism. No delivery checklist appears. |
| Weekly run | Apply the current definition, read the new numbers, compare them with prior results and decide what to change. The first assignment's review protocol stays off this task. |
| Lookback | Evaluate the result and record evidence. A finding can inform future work. It cannot silently rewrite the lead's charter or authorize outreach. |

A one-off research request uses the same owner and review rules. It needs no invented recurring responsibility, schedule, staffing plan or strategy document. The agent decides the scope of the work from the request. Flywheel enforces the actions it takes.

## What is broken today

Sources below are relative to `apps/server/src` unless specified. The baseline is `ccb901681`.

1. **Installation discards role content.** `services/solutions.ts` selects direct delivery for an eligible user install with a supported harness. It preserves the role key, title and permissions but passes the same `ASSIGNMENT_CHARTER` to every direct hire. `services/agents.ts` saves that text as revision one. Two leads with different specialties now have the same recorded responsibilities.
2. **Restoring the old text wholesale would reintroduce mandatory planning.** In `packages/shared/src/solutions/start-from-nothing.ts` both the role's job and charter describe planning first. The shipped team definition also tells the lead to ask for plan acceptance. Other packages mix expertise with instructions about preassigned roles and stages. `composeRoleCharter` concatenates both fields. Neither is safe to reuse blindly.
3. **The executor treats prose as a marker.** `runtime/executor.ts` chooses owner or reviewer using `assignmentPhase`, then compares the saved charter with two literal strings to decide whether to append it. An edit as small as a newline can bring generic owner instructions into a reviewer run. The comparison affects prompt composition. It does not select the phase or grant tool permissions.
4. **Different readers infer different things.** `services/skills.ts` reads the creation event again and checks only `directAssignment`. `repos/runs.ts` also requires `assignmentMode = delivery-v1` and checks the review document and direction. Skill selection happens before the executor resolves that phase. A historical direct task can therefore receive special skills without the matching delivery protocol.
5. **A package upgrade can split the two copies of the charter.** `services/package-upgrades.ts` computes its merge base from the old role template and directly updates `agents.charter`. Normal changes in `services/charter.ts` append a document revision and update the column together. A later comparison may see a false local edit or overwrite a real one.
6. **Session reuse needs an explicit boundary.** Review starts fresh today. The existing session pointer is keyed by agent and task, and finalization can store the reviewer's session there. Normal correction wakes already request a fresh session. A retry or another wake must also be safe when it lacks that flag. This is a risk to test, not a claim of a reproduced leak.

## Ownership of data

| Concern | Authoritative input | Write path |
| --- | --- | --- |
| Agent identity | `flywheel.agents` name, title, role, team, reporting line and `solution_role_key`. The charter document in `flywheel.documents` has owner kind `agent`, owner ID equal to the agent ID and key `charter`. Its current `flywheel.document_revisions` row supplies the version. | Hire creates revision one. Subsequent edits use `reviseCharterWithin`. Keep `agents.charter` as the transactionally synchronized read copy. |
| Requested outcome | `flywheel.tasks` title and description, actual user replies from `assignmentReplies`, current function documents and optional plan. | Existing task, Inbox and document APIs. Never promote the initial brief into a permanent charter by copying it. |
| Assignment mode and current duty | `flywheel.task_activity` creation data plus task links, the current `assignment-review-v1` document and `directionHash`. | Existing creation and review transactions. No additional phase field on the agent, function or task. |
| How the team works | Existing installed skills and their revisions, scoped feedback decisions via `methodChanges`, and prior evidence retrieved through similar work. | Existing skill, feedback and lookback services. Current adopted instructions take precedence over historical examples. |
| Actual authority | Current agent claims, team access, tool restrictions, rules, review receipts and destination policies. | Existing service guards at action time. Prompt text is never evidence of permission. |
| Session and diagnostics | `flywheel.agent_task_sessions` and `flywheel.runs.result` plus existing run events. | Executor writes diagnostic facts about the run. No later decision may use an old run as authority for current task state. |

## 1. Give the lead a durable role

Introduce an optional `responsibility` field on the shared solution role schema in `packages/shared/src/api/solutions.ts`. It is a short, templatable statement of accountability, with the existing 500-character job limit. Omit it when absent so existing package digests remain stable. Check decoding, packaging and round trips before publishing a new release.

A valid example is “Own the quality of the acquisition pipeline and the evidence that prospects qualify.” It describes a continuing concern. The request, targets, tools, staffing choices, schedules and approval sequence live in their existing records. A general-purpose lead can own execution of the team's current objective without a permanent specialty.

For a team created from scratch, the initial charter can be generic. If the user gives a lasting mandate, the lead can use the existing `change_charter` tool to record it during normal work, with a reason and a link to the source task. For example, “Own enterprise acquisition” belongs in the charter. “Reach 40 qualified signups this quarter” belongs in the current objective. “Exclude existing customers” belongs in the measurement method. A single request to produce a report changes none of those standing responsibilities. Do not add a separate classification call or require a charter edit to finish setup.

Use one pure `initialRoleCharter(role, values, mode)` function for installation and package comparisons.

- **Direct lead with a declared responsibility.** Expand approved template variables. Save the responsibility as editable prose. Name, title and company already appear in the system heading.
- **Direct lead on an older package.** Use a short neutral fallback such as “You are accountable for the team's current objective and the quality of its work.” Keep the existing title, role key, domain skills, user brief and function context. Never infer a specialty from the entry key or extract sentences from the old charter. Missing specialty remains visible as a package authoring gap.
- **Plan-first installation or later specialist hire.** Preserve the existing composed role charter and the precedence of explicit hiring instructions. A lead who supplies a specialist charter still owns that decision. Existing custom charters stay editable. No new required field on the hiring API.

Use the pinned installed role and the function's stored planning mode for upgrade comparison. For an optional-planning function apply the direct template only to the originally installed lead, using the original role key and installation provenance. A promoted specialist or replacement lead keeps their own identity. Where provenance is ambiguous, preserve local text and report an upgrade conflict. Never consult today's feature flag to reconstruct yesterday's installation.

Author durable role text for current first-party direct leads in new package releases. Include the blank-team fallback and at least two unrelated specialist roles in the first rollout. Check every eligible entry for declared responsibility or intentional fallback. Do not bulk-edit historical release YAML. General catalog restructuring remains item 7.

## 2. Resolve execution once per run

Keep installation eligibility in `supportsAssignmentDelivery` and the existing harness and actor checks. Resolve runtime behavior after loading the task and before selecting skills. Split the current `assignmentPhase` read into a shared task classifier and a phase calculation. Existing service callers can keep the same public return type.

```ts
type RunPolicy =
  | { kind: "standard"; skillMode: "standard" | "legacy-direct" }
  | { kind: "delivery"; phase: "owner" | "deliveryReview"; skillMode: "delivery" }
```

This is an in-memory return value. Use exhaustive switches. Keep one set of predicates and one set of instruction blocks. A version constant in code identifies the renderer for diagnostics and session compatibility.

| Recorded work | Policy and prompt |
| --- | --- |
| No task, conversation, stage task linked to a work product, routine, lookback or ordinary delegated task without a delivery marker | Standard. Existing context and tools for that work continue to apply. An agent's prior ownership confers no special mode on a new task. |
| Historical direct marker with no assignment mode | Standard with the historical built-in skill variant. No reviewed delivery API or delivery environment flag. Remove this branch only after retiring that format. |
| Eligible task with both direct and delivery-v1 markers, no current review or changed direction | Owner. Include the current brief, replies and any correction. Preserve the existing unresolved-review stop and correction limits. |
| Current reviewing record, or accepted record awaiting completion | Reviewer. Start fresh, use the current inventory and direction. Accepted work follows existing completion semantics without reopening review. |
| Malformed review or unknown explicit delivery version | Surface an actionable run error before executing delivery work. Preserve stored documents. Never silently downgrade a marked delivery to an unrestricted ordinary run. |

Use existing task ownership and organization checks. Preserve the completed-task branch in `assignmentPhase` for historical reads. Do not schedule a new run merely to classify a closed task. The classifier reads the same creation event once per build. It must not infer an assignment from a user's words, a role title, a charter, a team name or the currently selected catalog package.

Pass the resolved value to `skills.forAgent`, prompt assembly and the adapter setup. Remove the redundant creation-event lookup from the skill renderer. Preserve stage precedence, organization and team edits, safety rules and the existing digest check for unmodified built-ins. Only delivery runs receive `FLYWHEEL_DELIVERY_RUN`. Keep native harness subagents separate from Flywheel hiring and delegation permissions.

The run policy is a snapshot for building context. `services/agent-api.ts`, `services/tasks.ts` and `services/stage-moves.ts` must still re-read current state under their existing transaction and lock boundaries. A new user instruction during review invalidates stale acceptance even if the reviewer launched with a valid prompt. Item 4 can later consolidate persisted lifecycle state. This item adds no competing state machine.

## 3. Compose instructions without mutating identity

Extend `PromptInput` with a typed execution value, defaulting to standard for callers without a task. Keep `agent.charter` equal to its stored value. Move owner and reviewer prose from `services/single-owner.ts` into a runtime prompt module. Split the current generic owner paragraph into the durable fallback above and a delivery-only owner instruction. Delete the two charter equality checks.

| Prompt layer | Contents |
| --- | --- |
| System identity | Existing name, title, company and sanitized charter. Preserve `charterBody` length limits, fence handling and heading safety. |
| Server execution instructions | Independently rendered, trusted, phase-specific section after the charter. Apply its own budget so a long charter cannot truncate the review rules. Include one copy of the relevant instructions. |
| Current work | Existing attributed brief, user replies, task state, documents, current methods, relevant skills and retrieved evidence. Keep user-provided prose out of the trusted policy section. |

Owner instructions cover producing and saving work, staffing an ongoing responsibility when warranted, checking the actual result and requesting independent review. Reviewer instructions cover independently deriving requirements, reading the exact revisions, verifying staff and schedules, and recording acceptance or one consolidated correction. The reviewer sees the agent's expertise and responsibilities. The owner procedure is absent. Standard runs receive neither delivery procedure.

Keep the existing generic safety and external-action checks effective in every mode. An edited charter that asks to skip review or publish automatically has no effect on authorization. Preserve server enforcement of who may act, revision matching, review independence, current direction, and publication scope. Never rewrite user text to resolve an instruction conflict.

## 4. Bound session reuse and explain decisions

Use the current system prompt hash mechanism for charter changes. Include the review generation from the existing review document in the delivery run snapshot, using zero before the first request. Read it together with the phase. A correction after generation one must never resume the generation-zero author session, even though both runs are owners. Add a small `execution` object to the existing prompt-built event and successful run result containing policy version, kind, phase if applicable, skill mode and charter revision ID when known. Capture the revision with the charter snapshot. Store no extra copy of the brief, charter, credential or user reply.

- In `repos/sessions.ts`, expose the saved execution fields with `lastSessionRecordOf`. Resume only when agent, task, harness, policy version, kind, phase and review generation are compatible and existing context limits allow it. Start fresh once for older sessions lacking this metadata.
- A reviewer always starts fresh. Keep its run record for audit, but do not offer the reviewer session to a later owner. Respect existing forced-fresh correction wakes. Ensure a correction cannot fall back to an old pre-review owner context. Test a retry with the wake flag absent.
- A same-phase resume after a charter edit uses the existing system-prompt change path. Full and resumed prompts must derive from the same policy. Rebuild current direction and methods on every turn. Record a reason when a policy mismatch prevents resume.
- Keep current task-API permissions and the fresh reviewer check independent of any metadata returned by the adapter. On a stale run the API refuses the action even if the CLI retains old instructions.

## 5. Existing installations and package upgrades

The executor must make zero string comparisons against stock charters. A one-time conversion can use exact historical text as evidence when paired with installation provenance. Keep that recognition outside runtime code.

1. Add a dry-run command that lists counts and agent IDs by proposed action. Scope it by organization and function. Require a direct-install creation event, original lead ownership and matching agent/function linkage. Resolve the pinned role where available.
2. Convert only an untouched initial charter with a single corresponding revision whose body and cached column both equal a known shipped default. Freeze the two historical defaults in the conversion fixture. An identical phrase alone is insufficient. Skip custom hires, edited or reverted histories, missing documents, cache mismatches and ambiguous ownership. Report each reason without printing charter text.
3. In a transaction lock the company first, then the charter document, re-read the expected revision and provenance, then append one system-authored revision with an explicit migration reason through `reviseCharterWithin`. A second pass must write nothing. Concurrent edits win. No changes to assignments, rules, skills, published work, lookbacks or feedback records.
4. For upgrades, compute the prior and incoming generated values using the same role renderer as installation. Keep the current three-way merge. If the prior release lacks a responsibility, its direct lead base is the neutral fallback after conversion. Preview is read-only. On apply, write title changes normally and send charter changes through `reviseCharterWithin` in the same transaction. A local customization survives an upstream change or appears as an explicit conflict. A cache/document discrepancy blocks only that charter change until reconciled.
5. Roll out the renderer and compatibility checks with workers drained at a run boundary. Run the conversion preview before switching prompt composition. For ambiguous old defaults, leave their authored text intact and report possible duplicated instructions for review. Never suppress arbitrary prose at runtime. Retain a manifest of old and new revision IDs. Roll back only if the migration revision is still current, by appending a restoring revision. Roll back workers and the renderer together.

## Verification and rollout gates

Write failing tests before changing each path. Use `createTestContext()` for production behavior and the explicit legacy fixture for plan-first compatibility. Check what the adapter actually receives, what the service authorizes and what survives a restart.

| Test | Pass condition |
| --- | --- |
| Blank team, catalog team, unrelated custom role | One initial owner task. No plan gate. Declared responsibilities survive expansion. No name-based branch. No unrelated staff or routines appear. |
| One agent across owner, reviewer, correction, Inbox, weekly run and lookback | Same agent ID and charter revision throughout. Correct instruction block and skill variant on each run. No duplicate owner instructions, reviewer session reuse or review procedure on ordinary work. |
| Edited charter, whitespace changes, old stock wording entered manually, maximum-length charter | Text changes cannot select a mode, obscure server policy or grant access. User edits persist across resume, later tasks and package upgrade. |
| New direction during review, stale output, same-run acceptance, unapproved external action | Existing server checks refuse each invalid action. The next valid run sees the current direction. Internal delivery still produces visible work and a lookback. |
| Older direct task, plan-first install, unsupported harness, restart after changing defaults | Historical behavior is retained from saved records. Unsupported configurations cannot accidentally enter reviewed delivery. |
| Upgrade and conversion | Dry run has zero writes. Apply keeps document and column synchronized. Simultaneous edits and locally customized roles survive. Repeated apply is idempotent. Rollback preserves subsequent edits. |
| Two functions sharing a team | Only the active function's instructions, methods, evidence and permissions appear. Promoting or hiring another agent never transfers the original lead's assignment mode. |

Run the focused delivery suite, executor/session, skill, charter, package-upgrade and API authorization regressions, then the complete server suite. Separately replay a bounded deliverable and a continuing responsibility with a signed-in harness if authorized. Inspect actual artifacts and the next scheduled decision. Count extra runs, user interruptions, tool calls and prompt size against the baseline. Reject any new mandatory kickoff, automatic publication, lost feedback or loss of work visibility.

## Reviewable implementation order

1. Capture the failing prompt, resume and package-history cases. Add the shared role renderer and optional field with old-package digest tests.
2. Fix charter revision writes and upgrade merging. Ship the read-only conversion report and review its classifications before writing old records.
3. Resolve typed policy before skill selection. Separate the prompt layers. Add session compatibility and run diagnostics. Verify the owner-to-review-to-correction loop.
4. Release role content, migrate proven defaults and remove runtime string matching. Re-run compatibility, lifecycle and delivery tests before retiring any old fixture.

## Alternatives considered

- **Reuse the whole catalog charter.** This would preserve the most role detail, but also inject plan approval and staffing instructions into every direct run.
- **Keep one generic charter and add more role-specific prompts.** The profile and revision history would still omit the responsibility. Changing the title or editing the charter could leave those prompts contradictory.
- **Persist a mode on each agent.** One lead can answer an Inbox question, review an assignment and run a schedule in the same hour. An agent-level mode would require updates between runs and create races across tasks. The current task and review records already tell Flywheel what duty is active. The remaining lifecycle and work-product consolidation items should build on those records.

## Operator procedure

Run from `apps/server` in a shell with `FLYWHEEL_DATABASE_URL` pointing at the intended database. Supply the organization and business function UUIDs. The command never scans other functions.

```sh
pnpm exec tsx scripts/migrate-agent-charters.ts "$company" "$function_id"
```

Preview reports counts and agent IDs. Only `convert` rows are eligible. Investigate `mismatch`, `missing-document`, `missing-role` and `invalid-responsibility` before rollout. The `ownership` group includes ordinary specialists and leads whose original assignment cannot be proven. Edited, reverted or previously converted charters stay in `history`. Initial non-default prose stays in `custom`. Check skipped leads for obsolete instructions manually. The renderer respects the stored text even when it resembles old instructions.

Drain workers at a run boundary. Keep the JSON receipt from each application. The command checks eligibility again under lock. Use a new receipt filename on each run.

```sh
pnpm exec tsx scripts/migrate-agent-charters.ts "$company" "$function_id" --apply > "$receipt"
```

Each `converted` entry records the agent, old revision and new revision. Verify the new identity and restart workers with the matching renderer. An installed package without a responsibility receives the neutral charter. To adopt new role text later, use the normal package upgrade process.

For a rollback, drain workers again and use the `newRevisionId` of the conversion to restore. The command appends a revision only when that exact migration is still current. It leaves subsequent edits in place. Restore the matching worker version before resuming.

```sh
pnpm exec tsx scripts/migrate-agent-charters.ts "$company" "$function_id" --rollback "$new_revision_id"
```
