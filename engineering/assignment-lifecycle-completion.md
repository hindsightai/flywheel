# Assignment lifecycle verification

Runtime candidate `6f2314d31` on `refactor/authority-delegation-delivery`, compared with `62439948a`. See the [approved design](assignment-lifecycle-ownership.md).

**The tested paths depend on shared decisions. Rollout is blocked.** When the shared projection ignored one class of question, five consumers failed together on both team types. Disabling the worker guard broke seven write paths. Removing the continuation decision lost four required wakes. These checks establish concrete dependencies. They cannot establish that every future path will obey them.

Two fresh marketing runs passed. Of four fresh competitive runs, the first two each added a fifth item and the last two passed. The first four-run sequence therefore failed the exact-count requirement. All six used one unchanged runtime. No user intervention was needed. The quality review below separates delivery from the usefulness of the work. The migration checker still rejects 0230 and 0232 pending a published compatible predecessor.

## How the ownership checks were run

I exported the runtime commit with `git archive`, installed the frozen workspace offline and changed **one production rule at a time** in the isolated copy. Each experiment ran the real service tests against local PostgreSQL and restored the source file before changing the next rule. The running teams used an unmodified tree. All 346 tests in the 13 changed server test files passed after restoration. Running those same files against an export of `62439948a` gave 275 passes and 71 failures. Those failures include missing interfaces. They do not represent 71 distinct defects.

| Rule changed in isolation | Failure observed | What that tells us |
|---|---|---|
| Map invalid assignment modes to ordinary in `originSql` | The classification corpus disagreed and a malformed action resolved as ordinary instead of being rejected. | The SQL lookup and the refusal depend on the same classification. |
| Force `workerChanged` to return false | All seven write paths failed their protection assertions. Patch, lead change, rework and activation stopped rejecting. Checkout, release and forced release also ceased enforcing the invariant. Tests for partial changes and cross-team rebinds failed. | The last shared guard is the task repository. Individual command handlers cannot preserve the invariant by themselves. |
| Ignore unstamped user turns only in `projectTurns` | On custom and catalog teams Home moved to working, the agent read lost pending status, the executor omitted the source ID, completion reported a missing review instead of a pending question, and the sweep queued nothing. | Five surfaces changed when one rule changed. The original enqueue still ran. A separate experiment removing every turn failed earlier at wake admission. |
| Disable the actionable-head check in `decideResponse` | Reviewed questions and a prior human answer both returned 201 instead of 409. | Source authentication alone is insufficient. Both settlement exclusions flow through the projected prefix. |
| Suppress the wake returned by `continuation` | Amendment, resume, prerequisite release and cross-channel handoff each missed an expected wake. | The old eager schedulers did not independently rescue these four events. |
| Ignore the finish block in `deliveryTransition` | Both team kinds fell through to missing-spec validation instead of refusing the pending question. | The close adapter still checks inventory independently. It did not reconstruct pending-user policy. This experiment did not demonstrate a successful unauthorized release. |
| Recover the first prefix entry without checking exhaustion | The follow-up test observed two requests where one was allowed. | The sweep consumed the bad trigger. It did not apply an alternate budget rule to repair it. |
| Remove assignment title selection | A direct rename left both the preview and detail saying “Draft route”. | Both reads use the selected product name. |
| Suppress the authorized rename returned by `validateResultWrite` | The specialist's corrected version still said “Site map” rather than “Two entrances”. | The API did not manufacture a second rename decision. |

### Boundaries checked in addition to the fault experiments

- **Classification.** The creation writer still sets the mode. Home and held-agent checks consume the repository predicate. The mail query narrows the candidate set with a disposition anti-join. It still rechecks the head under lock. A search of production code found no remaining `classifyOrigin`, `recordTurnEffect` or `actionableTurns` implementation.
- **Responses.** `services/tasks.ts:846–904` locks and authenticates the source and run, compares the concrete payload on replay, inserts the comment and records its ID in the disposition. `applyTurnWithin` gets the before-write decision. `continueAssignment` reads the suffix after the write inside that same transaction. This is intentionally two snapshots of different states. The existing transaction wrapper retries lock and serialization conflicts. The concurrent duplicate test returned the same comment ID to both callers. There is no generic retry of arbitrary unique violations.
- **Direction and review.** A digest identifies a version of the work. It does not select who can reply or who starts. `deliveryFacts` builds the inventory and frozen requirements. `deliveryState` compares them to the prior review. `assignment-spec.test.ts` checks serialized snapshot bytes and read counts. The compiler boundary tests deliberately exercise re-exports, aliases, copied keys, raw and interpolated SQL, worker updates and a new unhandled command result.
- **Where discretion remains.** The model still chooses the plan, goals, staffing, breadth of work and claims. The transaction layer validates authority, membership, reads, ordering and pins. No outcome classifier was added. Matching a receipt cannot establish factual quality, usefulness, or real lift in signups. Likewise, these experiments detect bypasses on the paths exercised. They cannot rule out every possible future caller.

## Decision owners and deletion review

Paths below are relative to `apps/server/src` at `6f2314d31`. [The previous review](assignment-lifecycle-ownership-verification.md) records the original cutover and its failed trials. Its references to `lockTaskForClose` and inline wake coverage describe the previous candidate.

| Decision | Earlier competing implementations | Current call path | Check that exposes the difference |
|---|---|---|---|
| Which assignment is this and who can perform it? | Home filters, assignment mode checks and worker checks could disagree. Partial edits inspected only the field being written. | `repos/assignment-origin.ts:22–55` classifies creation and producer history. `services/tasks.ts:568–578` checks the effective assignment and writes reassignment history. The common enforcement point is `repos/tasks.ts:208–225`, where `workerChanged` evaluates the effective change under lock. Checkout, activation, rework and lead changes reach that restriction. | `assignment-worker.test.ts` exercises malformed mode, missing creation, cross-team changes, reopening and ordinary unassignment. |
| Can an existing assignment run after upgrade or reopen? | Preflight SQL and the reopen path checked different subsets of staff. | `repos/assignment-origin.ts:63 assignmentOwners` returns reasons for one task or the active population. `scripts/check-assignment-owners.ts` only reports and sets the exit status. `repos/assignment-review.ts` provides declared staff. | Historical recipient, stage owner and staffing cases fail if the binding becomes invalid. The live preflight inspected one active assignment and found no block. |
| Who receives the first wake? | Intro, new mail and chat each built a task, then attached the conversation after scheduling. | `services/tasks.ts:1220 createConversationWithin` supplies both identities during insertion. Callers are `conversations.ts:93`, `mail-threads.ts:222`, `solutions.ts:962`. The solution still signs its own introduction. | `routes/conversations.test.ts` observed an unbound task at first enqueue. The full suite caught a second problem when authorship moved outside the approved writer. We restored the signature to the existing writer. |
| Which reply is due? | Home, execution policy, delivery and private recovery inferred finality independently. | `repos/assignment-replies.ts:25` loads ordered facts. `services/assignment-lifecycle.ts:107 projectTurns` chooses head, prefix, disposition and recovery trigger. `services/assignment-delivery.ts:236` supplies the projection. `tasks.ts:897` suppresses unaddressed agent comments on these threads. | `turn-routing.test.ts` drives the same unstamped question through five consumers on both catalog and custom teams, then exercises interrupted recovery and reopen. |
| Is this a replay, an amendment or an invalid reply? | Direct and Inbox paths could apply a second effect or accept a different scope. | `services/assignment-lifecycle.ts:130 decideResponse` compares source, thread, key, effect and normalized IDs. The transaction applies the decision. `repos/tasks.ts:188 lockTaskWithThreads` orders task locks. `auth/run-authority.ts:90` locks the related resource without granting new access. | Changed source, delayed pause retry after resume, duplicate without coverage, interrupted wake and older receipt thread races. |
| Should anything run next? | Separate branches scheduled amendments, dependency changes and replies. An existing queued job could mask a missing fresh session. | `services/assignment-lifecycle.ts:154 continuation` returns wait, handoff and wake. `assignment-delivery.ts:495` applies it. `services/wakes.ts:285 ensureTaskWake` verifies compatible coverage. The existing mail sweep handles unaddressed work, including exhausted triggers. | A dropped or refused wake consumes no attempt. A direct unanswered turn no longer starts immediate work. One later message can fund bounded recovery without skipping the earlier question. |
| Can the user discuss or accept the work? | Client action inference differed from the command. An ordinary thread could imply human approval. | `services/assignment-lifecycle.ts:51,95` supplies discussion actions and validation. `repos/request-reviews.ts:194` reads the original requirement. `deliveryState` and `deliveryTransition` at lines 66 and 179 select phase and explicit command outcome. The agent read and Home both expose missing disposition without asking for another answer. | Discussion matrix, acceptance versus correction, immutable review bytes, one spec read and missing-disposition tests. |
| How do we apply task and file changes? | Public and internal link and close paths repeated events and checks. Four API commands interpreted file input separately. | `services/tasks.ts:503 linkWithin` and `:712 closeWithin` apply shared mutations. `services/agent-api.ts:485 stageWorkspaceFile` bounds reads for lines 572, 638, 937 and 960. | Dependency release, close rollback and stored-file tests. A bare file named `txt` exposed a staging regression during consolidation. |

## End-to-end results

The same local Flywheel server ran fresh organizations in sequence. No work, approval, task status or prompt was edited by the operator.

| Team | Delivery check | Time | Runs | Tool calls | Failed calls | Products | Items per receipt | Lookbacks | Retained | Operator requests |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| [Marketing 21](http://localhost:3305/c/marketing-cutover-21/teams/marketing) | Pass | 32m 42s | 26 | 1199 | 8 | 11 | 11 | 11 | 4 | 0 |
| [Marketing 22](http://localhost:3305/c/marketing-cutover-22/teams/marketing) | Pass | 51m 55s | 36 | 1527 | 5 | 13 | 13 | 13 | 11 | 0 |
| [Competitive 14](http://localhost:3305/c/competitive-cutover-14/teams/new-team) | **Failed exact four** | 16m 28s | 9 | 376 | 8 | 5 | 5, 2 | 5 | 2 | 0 |
| [Competitive 15](http://localhost:3305/c/competitive-cutover-15/teams/new-team) | **Failed exact four** | 12m 16s | 9 | 344 | 6 | 5 | 5, 2 | 5 | 2 | 0 |
| [Competitive 16](http://localhost:3305/c/competitive-cutover-16/teams/new-team) | Pass | 12m 08s | 8 | 310 | 6 | 4 | 4, 2 | 4 | 1 | 0 |
| [Competitive 17](http://localhost:3305/c/competitive-cutover-17/teams/new-team) | Pass | 13m 03s | 8 | 312 | 5 | 4 | 4, 1 | 4 | 1 | 0 |

Time runs from team creation to the first observed idle state with delivery and lookbacks complete. Calls include research, document reads, tool discovery and retries. A failed call can be a correct rejection. Retained counts only findings. The other lookbacks explicitly recorded no finding.

- Marketing input SHA-256 `269c1ffa3b56d020f5dfe5a0400355559f8e1d54076107917b11adb3382a2918`
- Competitive input SHA-256 `d2e81d8c0ae6f21be671ead3380c09b241777554ea08bc9260ca626e9cb939fe`

### What the teams actually delivered

The same signed-in local harness and byte-identical inputs ran on one candidate. No user approved work or modified a task. The test restricted work to internal delivery and public research. Marketing success here means an operating strategy, ongoing ownership, measures, work and a usable receipt. The trial cannot show an increase in real signups. The competitive check requires exactly four separate product records, one for each competitor. A useful fifth item still fails that check.

**Marketing 21.** The plan treated enterprise evaluation evidence as the limiting step. It proposed shifting to developer content if acquisition records show qualified companies came that way and skipped evaluation material. Five specialists produced a ranked account list, four comparisons, an evaluation guide, a page with booking questions and four unsent message packs. The reviewer explicitly dropped a fifth pack because of weak evidence. Three accounts were recommended now and the fourth draft was held. The team created weekly market and buyer-question routines.

The account list exposed the correction path under real use. Its title went from twelve ranked prospects to three worth approaching and eight to defer. At 20:26:26 and 20:27:35 the producer revised that name via `write_deliverable`. The final approved revision `01a2b58a-15cb-7794-bd26-8ecaee64ed04` and library and receipt agree. There was no manual field edit or taskless supervision. Two post-completion task updates were rejected, two fetches failed, and the other errors were an edit mismatch, an invalid additional-result request, a workspace permission refusal and a missing heading.

**Marketing 22.** The lead targeted enterprises moving from a single prototype to shared memory. It proposed tracking the first requirement in 20 conversations. If fewer than seven start with security and cost or scale leads, change the campaign. If accuracy leads, prioritize a buyer-run evaluation. The threshold was an assumption. Work included page copy, qualification and follow-up, buyer answers, four account briefs, an access-control article, two comparisons, a workshop and outreach drafts. The lead reopened four specialist tasks to reconcile wording about regulated data, then waited for the corrections. The team created two recurring checks. One source fetch, two document reads and two attempts to update an inactive run failed.

Both marketing leads expanded “signup” to include conversations. Marketing 21 counted a booked call. Marketing 22 allowed a booking or an enquiry. Both tracked an unknown value because there was no connected source. They did not independently establish that these are interchangeable with account creation. Marketing 22 also delivered four of the five briefs its lead assigned and opening messages for three. The lead disclosed this shortfall. The original user request specified neither number. Delivery checks passed, but internal scope and measurement fidelity are imperfect.

**Competitive 14 failed exact four.** Four named cards plus a fifth benchmark guide. The reviewer accepted all five. A second receipt pinned only the revised Cognee and benchmark items. The first web search was about practitioner battlecard methods. That research did not prevent repetitive “Say this” copy. Mem0 proposed a current-versus-prior fact test. Zep distinguished write volume from read volume. Cognee proposed a concurrency test. Letta still led with a generic platform distinction and leaned on retired infrastructure, which is irrelevant to a new deployment. I retained this attempt and ran the next fresh teams with the same input and code. No special product limit was introduced.

**Competitive 15 failed exact four.** The agent made four individual cards and a fifth quick sheet. Its second receipt covered only Mem0 and Zep. The Zep card used an example of where the relative cost flips. The cards acknowledged unfavorable comparisons and cited dated evidence. The Letta opener still reduced the choice to platform versus memory and leaned on an obsolete server. The extra item was an editorial choice, with its own key, review and receipt. It was not a duplicate publication.

**Competitive 16 passed the delivery check.** The four cards were separately readable. A second receipt corrected Mem0 and Letta. The Mem0 card distinguishes a stored date filter from matching time in a question. Cognee asks the buyer to check production licensing and sample size. Zep gives a concrete 351-byte billing example. Every card still opens with “Say this”. The Letta card repeats the platform-versus-memory opening and leads with a retired server. Its own warning about Letta’s SDK undermines the implication that an existing agent requires a rebuild. The stronger question concerns limits at one agent per customer. I would not use that opener in a deal.

**Competitive 17 passed the delivery check.** The reviewer caught an incorrect assumption that Letta required replacing an existing agent. The revised card asks for written support for the SDK and tells the rep when to drop that argument. Mem0 proposes changing ten facts and testing past and current answers. Cognee distinguishes managed and self-hosted buyers and gives the rep a reason to drop the extra-database objection. Zep compares equal token budgets and admits a read-heavy buyer may pay less with the competitor. The second receipt included only Mem0. The opening format is still repetitive. A star-count comparison offers little help to an enterprise buyer, and separate memory banks alone do not establish equivalence to process isolation. I examined the approved text, without independently auditing vendor claims.

Across Competitive 16 and 17, a literal search for the library name inside the reader failed on all eight cards. I checked each URL against its approved body. Each reader rendered its own heading, such as “Hindsight vs Letta”, while the library and receipt used “Battlecard: Hindsight vs Letta”. All eight headings matched the corresponding body. The two runs also had rejected stale source or review operations, reads of a closed lookback and, on 16, updates from inactive runs. These actions did not change the final pins. Both needed a correction receipt. There is no evidence here of one-shot delivery or predictable exact cardinality across attempts.

### Attempts before the final sequence

- [Previous series](assignment-lifecycle-ownership-verification.md) at `5b5d0037a` includes the competitive run that produced a fifth guide. The old review frontend on 3304 has since been stopped to free memory. Screenshots remain available.
- Marketing 15 at `cb6ecaa64` was interrupted after the full suite exposed an introduction signing violation. Three child tasks had started, with no delivery. This was a test interruption, not an observed failure by the marketing team.
- Marketing 16 at `55f2dcec4` passed in 23m 09s. Its 24 runs delivered six products in one receipt. Four of six lookbacks retained a finding. No user action. It targeted security and procurement barriers with a comparison, deployment alternatives, a security guide, website changes, accounts and instrumentation. The proposed metric allowed an attended call to count as a signup. There were eight failed tool calls, including three attempts after lookback completion and an overlong review retried successfully. Stopping the old local Hindsight service also stopped its embedded database. The database was restarted separately. The queued finding reached the working service on its second attempt.
- Marketing 17 at `55f2dcec4` **failed the library check** after 34 completed runs, 14 failed tool calls, 18 work products, one receipt, 18 lookbacks and 11 findings. No user action. The plan would inspect the last 20 enterprise calls and shift toward named accounts if fewer than a quarter had already used Cloud or open source. It counted a booked call as a signup. The six accounts, three comparisons, two articles, one page, one sequence and five replies were all available. Two gallery titles lagged behind their approved content.

On the failed run, the Bosch work product and Inbox said “hiring for a company-wide agent platform since 22 December”. The deliverable document still said “staffing a company-wide agent platform this week”. Its body was current. The preview selected `documents.title`, while assignment delivery changed only `work_products.title` after the document writer returned. That also allowed a retry of a past operation to change the title without a new revision.

The new route-map fixture in `assignment-delivery.test.ts` reproduced “Draft route” in the preview and “map” in the work product. In `8816f9539`, `assignment-lifecycle.ts:259` still enforces the declared name. The existing transactional revision writer in `agent-api.ts:398–463` applies that name to both rows after its replay check. The secondary rename in `assignment-delivery.ts` is gone. No change to ordinary documents, gallery components, templates or team prompts. The integration test re-declares the first title, replays the first operation, and checks the detail, body and library. This correction is prospective. The failed team's records were left untouched for diagnosis.

- Marketing 18 at `8816f9539` passed in 28m 23s. It delivered eight reviewed items in one receipt, with 24 runs, 1,106 tool calls, eight failed calls, eight retained findings and no operator action. Account research favored shared memory, acknowledged a search bias and set conditions for switching to coding-agent buyers. It did not rename a declared result.
- Marketing 19 at `8816f9539` **failed the library check**. It delivered 14 products in 38 completed runs with one receipt, nine failed calls, 14 lookbacks, ten findings and no operator action. The strategy proposed testing whether at least a tenth of recent signups fit the enterprise profile. An agent on MARKEA-4 used `update_work_product` after `write_deliverable`, outside the initial fix. Its AgentCore comparison still said “what must leave AWS” in the library and “where the memory must live” in Inbox.

**Final resolution.** The first correction assumed two names could stay synchronized by changing one writer. Marketing 19 disproved that. At `8fa1ee45f`, the document rename was removed. The work product retains the reviewed name. `repos/work-product-reads.ts:12 assignmentTitle` supplies the same rule to the list and standalone SQL readers. The list uses its existing deliverable-type join. `services/work-products.ts` consumes that column in preview and detail. The revision writer still returns before any rename on replay. No backfill. We reproduced the direct patch independently in the test and re-read the unchanged Marketing 17 and 19 organizations in Chrome. Before the correction, 2 of 18 and 1 of 14 library names disagreed with Inbox. After it, 0 of 18 and 0 of 14 disagreed. Both original failures stand. The saved replay screenshots have a separate prefix.

- Marketing 20 at `8fa1ee45f` **failed the task-bound run check**. The library, Inbox and database checks passed for 13 items in one receipt. Five of 13 lookbacks retained a finding. All 37 runs completed, including two supervision runs without tasks. There were 12 failed tool calls. The original strategy distinguished low signup volume from low booking and qualification rates. A specialist on MARKEA-4 corrected a claim about what a prospect planned to test. At 19:49:39 the correction supplied a new title and body. Only the body changed. At 19:49:43 the agent tried a separate field edit on the finished result. It was refused. Two supervision requests followed at 19:50:37 and 19:50:50. The stale claim survived in the title. We retained the failed run and the gate that detected it.

**Why the previous fix missed this.** `write_deliverable` on a delegated result has no coordinator specification. Checking for `input.declared` excluded a valid producer. The MCP description also said to send a title on creation only. `services/result-writer.ts:66 validateResultWrite` now determines the permitted rename under the existing producer, run, stage, authorization and text-correction checks. The API applies that value in the revision transaction after replay detection. `resolveProducer` no longer independently rejects the rename before validation. A general update or move of a finished product still cannot substitute for an authorized revision.

The delegated test in `solutions.test.ts` got “Site map” after a correction explicitly named “Two entrances”. The repaired test asserts the old run fails, the authorized new run can revise, the same operation replays, the previously pinned body stays pinned until completion, the parent must review again, the corrected receipt gets the name, a subsequent correction preserves the first receipt and only one lookback exists. The old failed team's content was left intact. Supervision itself remains available to handle unrelated stalls.

## Test coverage and rollout

- At the runtime commit the full server suite passed 5,970 tests with 33 skipped. Agent MCP passed 185. Both typechecks passed. The earlier unchanged web, shared, DB, catalog and CLI suites passed 2,161, 740, 130, 431 and 378 respectively, with one CLI skip. The isolated fault experiments above use the same 13 changed test files as the baseline comparison. They are not extra passes to add to the suite total.
- The [upgrade procedure](../packages/db/assignment-upgrade.md) requires a real compatible predecessor. The local rehearsal compared 2,082 rows across two passes, imported one evidenced answer and left the open question open. The historical checks are described in the [earlier verification](assignment-lifecycle-ownership-verification.md).
- The migration checker still reports four incompatibilities. Migration 0230 requires a non-null return mode and a valid parent for parent returns. Migration 0232 exposes a new activity value to older readers and requires unique assignment dispositions. The migration suite passed 91 of 92. The package checked, 0.1.1-next.312, ends at 0226. Staged commit `e52e1b8b3` on `release/assignment-compatible-readers` has no published release identity. No checker exception or invented release tag was used. Rollout must wait for that release, tests of the published package on both schemas and a clean migration check.
- Local evidence lives under `~/Downloads/Flywheel lifecycle review/6f2314d31/`. Each team directory includes approved bodies, revision IDs, run and tool metadata, the original input and UI captures. The sibling directories retain earlier candidate failures. Marketing 15 was interrupted on cb6ecaa64 and archived under 55f2dcec4/m15-aborted. The proof directory contains the isolated replacements, test filters and observed assertions. No raw harness sessions are needed to inspect them.

After the last run the isolated database had 253 completed runs and none active. The owner preflight consequently inspected zero active assignments. I paused scheduling on the test server and verified that all six team routes remained available.

## Appendix · Accounting from the approved baseline

The final cleanup after `5b5d0037a` removed 79 net production lines. Across the whole change the 15 touched service, runtime and authority files lost 10 lines (+706/−716). Excluding the two real conversation callers, `conversations.ts` and `solutions.ts`, that narrower subtotal **grew by 35**. Their 45-line saving comes from deleting the second write and wake repair at creation. Repositories grew by 55 and web, shared types and schema by 23. Runtime therefore grew by **68**, and the deployment preflight adds **16** more. Total handwritten production growth is **84**. No files were excluded as renames.

| Positive net change | Necessary invariant and counterexample | Why kept here |
|---|---|---|
| Origin +42, review +5, preflight +16 | Partial writes accepted invalid workers. The first preflight missed declared staff and first-stage drift. | One SQL expression for classification and one query for historical bindings. The command has no parallel SQL policy. |
| Task repository +27, authority +9, results +2 | Opposite receipt order caused lock cycles. A mismatched producer could pass a read. | One ordered lock primitive and a tenant-scoped source lookup. No new grant. |
| Lifecycle +58 | T2 could be skipped, an old answer could settle new work, and receipt feedback disappeared on reopen. | Pure decisions take the existing facts. The adapter loads and applies them under the existing transaction. |
| Wake repository +3, wake service +19 | A duplicate key could conceal a consumed wake, a scheduled job could cover a comment, or the second source ID could disappear. | Match reason and session requirements in queue coverage. Preserve IDs in the original queue. |
| Required review +3, held acts +4 | An ordinary conversation could imply approval or retirement could strand a protected assignment. | Read the creation fact and reject retirement while the worker is required. |
| Home +3, web +20, shared +2, schema +1 | A missing disposition looked like ordinary waiting. A delayed retry could change discussion intent. | Expose the existing phase and action decision. Persist intent with the message. No additional resolution control or state table. |
| Work product reads +6, service +2 | The name changed through either delivery save or direct product edit. A correct body appeared under a stale name. | One SQL expression selects the authoritative assignment title. Preview and detail consume it. Existing non-assignment document and legacy artifact titles still apply. |
| Result writer +2 | A reopened original producer could correct the text but the approved title still contradicted that text. | The same validation that authorizes the revision returns the permitted rename. Removing that output reproduces the stale title in the specialist test. |

| Commit | Runtime | Preflight | Tests | SQL | Generated | Docs |
|---|---:|---:|---:|---:|---:|---:|
| `cce1f8f7b` | – | – | – | – | – | +142/−0 |
| `e3cb080b9` | +2/−1 | – | +118/−1 | +50/−0 | +35711/−0 | +41/−0 |
| `36af19772` | +83/−36 | – | +182/−13 | – | – | – |
| `0156bc627` | +367/−363 | – | +336/−23 | – | – | – |
| `577dd2e05` | +117/−51 | – | +147/−0 | – | – | – |
| `c8317aaac` | +14/−19 | – | +40/−2 | – | – | – |
| `fe7716ecc` | +12/−17 | +41/−0 | – | – | – | – |
| `11e9c3fcb` | – | – | +59/−1 | – | – | – |
| `107618ade` | +2/−2 | – | – | – | – | – |
| `c73c5316e` | +33/−26 | – | – | – | – | – |
| `55e00a6fb` | +11/−20 | – | +5/−2 | – | – | – |
| `e1195cced` | +13/−3 | – | +14/−3 | – | – | – |
| `5b5d0037a` | +10/−4 | – | +28/−1 | – | – | – |
| `8680f8515` | – | – | – | – | – | +103/−0 |
| `192f83fe3` | +32/−31 | – | +41/−0 | – | – | – |
| `0edf06fef` | +61/−45 | – | +19/−5 | – | – | – |
| `8f2163e22` | +39/−62 | – | +5/−0 | – | – | – |
| `631ef3105` | +52/−84 | – | – | – | – | – |
| `6c51d54e5` | +46/−68 | – | – | – | – | – |
| `22745e61f` | +53/−97 | – | +23/−1 | – | – | – |
| `1185b7fe4` | +37/−15 | +3/−28 | +8/−2 | – | – | – |
| `ca2b209db` | +29/−14 | – | +38/−0 | – | – | – |
| `cb6ecaa64` | +6/−2 | – | +19/−1 | – | – | – |
| `55f2dcec4` | +3/−3 | – | – | – | – | – |
| `8816f9539` | +10/−9 | – | +19/−5 | – | – | – |
| `8fa1ee45f` | +16/−11 | – | +5/−0 | – | – | – |
| `6f2314d31` | +12/−9 | – | +9/−5 | – | – | – |
| **Total** | +912/−844 | +16/−0 | +1103/−53 | +50/−0 | +35711/−0 | +286/−0 |
