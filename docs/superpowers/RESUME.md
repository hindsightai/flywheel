# Resume state

Updated at each handoff so a usage limit or a dead session costs one task, not a night.
A fresh session reads this file plus the named plan and continues without reconstructing anything.

## Now

- **Phase:** P5a, secrets vault and the tool-access model.
- **Plan:** `docs/superpowers/plans/2026-10-20-p5a-secrets-and-tool-access.md`, 5,311 lines, 15 tasks. Written AND reviewed: 31 findings applied at `8564e7b`. Execute it as written.
- **Branch / worktree:** `p5a-secrets-tool-access` in `.worktrees/p5a`, based on `main` at `9cd7a61`.
- **Test database:** `HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p5a`.
- **Next migration number:** `0008`.
- **In flight:** executing P5a, Task 15 of 15, the end-to-end flow and the full gate. Then merge to main.
- **Landed:** Task 1 `3022983` (shared contracts), Task 2 `8508a22` (schema and migration `0008`), Task 3 `97e4b9a` (the vault grows), Task 4 `0be84ee` (secret bindings and the reviewed agent's allowed keys), Task 5 `8521c43` (agent-raised secret proposals), Task 6 `c4bf4ae` (applications, connections, grants, the catalog read), Task 7 `46641e3` (profiles, entries, bindings, the new-tools review), Task 8 `b4c80f5` (ordered policies, the what-would-happen test, rate-limit counters), Task 9 `2cd23a9` (the invocation path: enforcement, the tool-class fence, redaction, audit), Task 10 `86654b2` (approval-gated calls signed over their arguments, and the remembered permission), Task 11 `1b4decc` (runtime slots and stdio templates), Task 12 `36b463c` (the agent's tool list is the server's), Task 13 `50fa728` (the Apps and Secrets pages), Task 14 `0746532` (rules page, audit, agent Tools tab, the two new inbox decisions). Counts after Task 14: shared 122, db 22, server 557 (+3 skipped), web 267, agent-mcp 22, ui 16, hindsight-client 32 (+1 skipped), cli 79, scripts 10.

### Carry forward between P5a tasks

- The three zod forms are named `ToolRiskLevelSchema`, `ToolPolicyTypeSchema`, `ToolRateWindowKindSchema`, because the unsuffixed names collide with the domain types in a star re-export (TS2308). Route and web code imports the suffixed names.
- The OpenAPI lists after Task 11: **165** paths and **220** components. (The branch point was 109 and 153; the plan's 109 was right and my earlier note of 113 was wrong.) Task 3 removed two component names, `CompanySecretSummary` and `CompanySecretList`, because the list route now answers the detail shape and nothing else references them.
- `aConnection(ctx, over?)` and `bind(ctx, companyId, input)` live in `apps/server/src/test/fixtures.ts` from Task 4; five later tasks call them. `aConnection` deliberately keeps inserting rows directly rather than using Task 6's create route, because that route answers a draft, disabled connection by design.
- The connector seam is `McpConnector` in `apps/server/src/mcp/client.ts`, injected as `AppDeps.mcp` and defaulting to `defaultConnector`, the only file importing the protocol SDK. The fake is `createFakeMcp` in `apps/server/src/test/fake-mcp.ts`, reached as `ctx.fakeMcp` and cleared by `ctx.reset()`.
- `repos/tool-audit-events.ts` was created in Task 6, not Task 9 as the plan says; Task 9 extends it rather than creating it.
- There is one loader and one decision: `snapshotFor` and `decide` in `services/tool-policies.ts`. The operator's "what would happen" endpoint is `decide` with empty counters; Task 9's invocation path calls the same `decide` with the counters it read, so the page and the call cannot drift.
- Two cautions about this repo's test harness, learned the hard way in Task 8. Two server suites run concurrently against the same database destroy each other, because the harness truncates every table before each test; run the server suite exclusively. And postgres.js opens connections lazily, so a `Promise.all` of two calls is not a race unless the pool is warmed first, which is why Task 8's atomicity test warms it before asserting.
- Pre-existing flake, untouched: `routes/activity.test.ts` "answers the 20 newest runs" can time out at 5s under IO contention. It passes alone and in a clean run.
- **Open question for P5b or P6:** `connection_grants` is read by nothing at invocation time. The decision is policies then profiles with default deny, and the agent's tool list is computed the same way, so adding a grant check at the call would make the list and the call disagree. The Decisions table implies grants belong in the access path; settle it deliberately.
- The remembered permission covers exactly one agent, connection and tool name, pinned to the tool's shape at the moment the operator was asked. It covers no other tool on the same connection, no other agent, and not the same tool after its shape changes. An explicit block still wins over it. Trust rules sit at the front of the rulebook, or they would sit behind the generic "ask before anything that writes" and never be reached.
- The web test helper `mockFetch` now passes the request URL as a second argument to a route's `body` function, so a stateful fixture can read a path parameter. The secrets fixture relies on it.
- `expectNoHorizontalOverflow(container, settled?)` in the web test helpers is async and takes optional text to await first, because a synchronous version measures the loading skeleton rather than the page.
- Every package typechecks clean as of Task 14; the five web errors carried since Task 1 are gone.
- A tool approval is approved at the tool door rather than the generic approvals route, because that route hard-codes the remember flag to false and would silently drop the operator's choice.
- Nobody has looked at the P5a pages in a browser. The mechanical half of the phone-width rule is asserted on every run and mutation-verified, but a real visual check at 390 and 1280 pixels is outstanding.
- The agent's tool list comes from one request to the same computation the call runs, so the list and the decision cannot drift. A tool that would ask for approval is deliberately still listed: hiding it makes an agent route around a fence it cannot see.
- Known window: the list is fetched once at child start-up, with no change notification wired. A permission revoked mid-run leaves a stale entry until that run ends, costing one turn, and the refusal is the server's own plain sentence rather than a protocol fault. A permission added mid-run is invisible until the next run.
- The schema converter wraps each tool's advertised shape with a catch-all, because the protocol library strips every undeclared key otherwise. Without it, a connector that advertises a loose object would have had every argument the model wrote silently deleted in transit. Do not remove the catch-all.
- A local tool server is spawned directly with no shell, from the protocol SDK's default environment allowlist plus the named credentials, never from this process's environment, which holds the vault key and the database URL. A template names an executable and literal arguments only: no interpolation syntax exists, a command containing shell punctuation is refused at save time, and an `envKeys` entry naming a loader variable such as `PATH` or `LD_PRELOAD` is refused too.
- Known limitation, recorded rather than guessed at: a runtime slot is one child per company and connection, and its environment is whatever the first caller resolved. That is correct while credentials are connection-scoped; when per-agent credentials grow teeth in P6, the slot key needs the credential identity in it.
- Second latent clock flake, same family as the one Task 9 fixed: `routes/task-thread.test.ts` compares a Postgres timestamp against a Node one and can fail by tens of milliseconds. Pin both sides to one clock when someone touches it.
- A tool call runs in the server process, which is what makes policy, audit and rate limits enforceable. `HARNESS_SECRET_KEYS` is the fixed six-key allowlist the executor injects into a child, and a test asserts it exactly and proves a connector token never reaches the child env or the harness spec. Never extend that list with connector credentials.
- Task 7 closed a real escalation: binding a profile to a reviewed agent, adding an entry to a profile that is already bound, or flipping a profile's default from deny to allow could each reach a write tool the grant route refuses. All three now call `trust.assertCanBindConnection` through one helper. The gate is per-connection, so it over-refuses a read-only profile on a connection that also offers a write tool, which matches the grant path and is deliberately conservative.
- No audit event exists for profile changes: the event-type enum is closed and has no member for it, while grant changes do write one. The trails are asymmetric; worth a line in a later task if the audit view should show profile edits.
- `CLAIM_VERBS` already carries the three `tools:*` verbs (added early, in Task 3's commit) and a test asserts one of them appears in a real 403 body.
- Both new blocked codes are in `GOVERNANCE_CODES` and `OPERATOR_OWED_CODES`, so a run advancing cannot clear a pending credential question. A test calls the real `release(RUN_RESOLVED_CODES, "run_advanced")` with the imported constant to prove it.
- Known wrinkle from Task 5, worth a reviewer's eye: with the asker's run still running on the task, an answer's wake defers behind it and writes the runtime's own `deferred` sentence, so the decision tests assert "nothing is owed" (not `secret_proposal_pending`, and not needs-you) rather than a null reason. The alternative is a task-less wake, which costs the agent its task context.
- The server typechecks clean from Task 3 onward. Web typecheck has 5 (`trust-section.tsx:15` plus four in `decision-list.tsx`/`decision-row.tsx` whose else-branches assume the union ends at `promotion`), all owned by Task 14.
- Migration `0008` is applied to `hindsight_os_p5a`, so later tasks start from a migrated database. The `company_secrets` unique constraint is now two partial unique indexes, and `services/secrets.ts` already carries the matching `targetWhere`; Task 3 Step 1's test for it will pass on arrival rather than failing first.
- `TaskActivityKind` in `packages/shared/src/api/tasks.ts` gained `tool_call` and `secret_proposal` in Task 2, because the Drizzle enum and the shared contract have to widen together.

## Order of work

1. ~~Write and review the P5a plan.~~ Done at `8564e7b`.
2. Execute P5a task by task, ticking the plan's checkboxes as each lands. Update the "In flight" line above at every handoff.
3. Merge P5a to `main`, run the gate, restart the dev stack.
4. Write and execute P5b: app catalog, the Composio, Arcade, Zapier and Executor aggregators, the MCP gateways in and out, and the channels.
5. P4, P6, P7, then P8.

## Shipped

P0, P1, P2, P3 are merged to `main`. The gate on `main` is green: server 449 (+3 skipped), web 232, shared 92, db 16, hindsight-client 32 (+1 skipped), agent-mcp 13, cli 79, scripts 10.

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
