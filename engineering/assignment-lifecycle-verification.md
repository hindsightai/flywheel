# Assignment lifecycle verification

The runtime under test is fd82c487d on refactor/authority-delegation-delivery. The comparison starts at 5b1961fa3. No merge commits were added. Deploy the runtime and SQL changes together with old workers drained.

## Decision ownership by milestone

Paths below are relative to apps/server/src.

| Decision | Before | After | Check |
|---|---|---|---|
| Which assignments use review? | repos/runs.ts loaded review data to classify work. Batch and single reads could disagree. | repos/assignment-origin.ts owns classification. repos/assignment-review.ts validates stored review and spec records. | assignment-facts tests cover ordinary, delegated, reopened, current and legacy assignments. |
| Who may act, on which generation? | services/agent-api.ts chose handoffs and review outcomes. Runtime reread status. | services/assignment-lifecycle.ts evaluates facts and returns a transition. services/assignment-delivery.ts applies it under the task lock. executionForTask binds duty, generation and direction to a run. | Tests cover matching retries, conflicting retries, stale reviewers, read proof, product-specific correction limits and reviewer edits to frozen commitments. |
| Did the request change? | The text of the conversation contributed to review identity, even after an acknowledgment. | repos/assignment-replies.ts persists an ordered turn disposition with the reply. Pending direction blocks release. An amendment changes identity. The existing agent supplies the disposition and no extra model runs. | Direct comments and Inbox messages, scoped changes, queued steering and concurrent decisions. An agent can still misunderstand a reply. |
| Can I pause or resume? | Inbox reconstructed eligibility from activity. The command had separate conditions. | The query and locked command use the discussion policy in assignment-lifecycle.ts. The client renders the offered action. A capacity wait is distinct from a discussion hold. | Deferred work permits pause. Resume removes only the relevant hold. Tests exercise both transaction orders. |
| What can close? | Three task paths maintained different prerequisite lists. | services/tasks.ts uses prepareCloseWithin for task patch, internal completion and approved dispatch. onClosed applies effects. finishAssignment checks the accepted inventory, pins and sends a receipt within the transaction. | Required returns block all three paths. Rollback includes earlier products and messages. Send-out consent remains separate. |

## What changed in size

These are gross insertions and deletions. The last row compares the two trees directly. Intermediate edits therefore count only in the individual rows. Metadata consists of the Drizzle snapshot and journal.

| Commit | Runtime source | SQL | Tests | Generated metadata |
|---|---:|---:|---:|---:|
| e2fea9dbf | +143 / −108 | +0 / −0 | +34 / −18 | +0 / −0 |
| 0803f14c3 | +338 / −233 | +0 / −0 | +41 / −3 | +0 / −0 |
| 509ac1fc7 | +219 / −51 | +48 / −0 | +75 / −0 | +35712 / −0 |
| 9901864d0 | +48 / −23 | +0 / −0 | +17 / −2 | +0 / −0 |
| cd00a8ba7 | +6 / −2 | +0 / −0 | +0 / −0 | +0 / −0 |
| dd8f6c0a8 | +39 / −39 | +0 / −0 | +5 / −0 | +0 / −0 |
| 5da416bdf | +30 / −23 | +0 / −0 | +113 / −9 | +0 / −0 |
| 41e39190d | +0 / −0 | +0 / −0 | +3 / −2 | +0 / −0 |
| 68eb0ef37 | +3 / −1 | +0 / −0 | +2 / −0 | +0 / −0 |
| 7a3f7c328 | +0 / −0 | +0 / −0 | +14 / −3 | +0 / −0 |
| 6e510c766 | +101 / −38 | +0 / −0 | +63 / −2 | +0 / −0 |
| fd82c487d | +60 / −52 | +0 / −0 | +0 / −0 | +0 / −0 |
| overall | +876 / −459 | +48 / −0 | +390 / −62 | +35712 / −0 |

Runtime source grew by 417 lines. The API lost 147 net lines. The old delivery-review module is gone. The largest remaining concentration is assignment-delivery, which gained 201 lines for transaction execution, shared inventory and release checks. The new 208-line lifecycle module makes the decisions. The replies repository grew by 81 lines to store ordered answers instead of recomputing identity from text.

The first three commits add validated facts, replay decisions, run authority and turn history. The next two make discussion eligibility shared and compare references independently of property order. Close consolidation is line neutral. The boundary-test commit narrows the projection returned by the runtime. The last changes include delegated-only inventory, protection against lost steering, named findings and a batch query for revision headers. Those checks replace per-caller inspection. The transaction owner still manages several persistence effects and merits scrutiny if extended.

## Evidence

- The production scanner went from 41 locations to zero. The compiler guard resolves aliases and barrel exports. Temporary mutations restored a raw Home branch and transcript hashing. The affected checks failed and the mutations were removed.
- Rehearsed migrations on a restored copy. The 515-row comparison of task state, pins, wakes, review revisions and holds was unchanged. The copy had no open review, so a separate rollback fixture tested matching and mismatched open reviews. Historical deliveries stayed pinned.
- Two-connection barriers covered both orders of acceptance against direction and completion against pause, plus duplicate handoff. A winner that closes first preserves historical delivery. A turn or hold that commits first blocks stale release.
- Server suite passed 5,904 with 33 skipped. Shared passed 740, Agent MCP 185, skills catalog 431 and three focused web suites 21. Typechecks passed for those packages and the server. The full web suite was outside this verification.

The baseline guard measures known old syntax. The symbol-aware boundary suite is in apps/server/test/auth/assignment-boundary.test.ts. The concurrency and integration cases are in apps/server/test/services/assignment-delivery.test.ts. These tests do not guarantee that a future implementation cannot encode policy in a different representation.

## Trial identity

The local instance used Claude Code 2.1.218 with claude-opus-5-6. Input hashes below cover the actual request bytes including the internal-only restrictions. Web calls count WebFetch and WebSearch. Other calls include work, coordination and review. A tool call is not a model run.

| Team | Organization | Web calls | Other calls | Wake records |
|---|---|---:|---:|---:|
| marketing-cutover-9 | 01a2b328-a396-7487-a2a0-ec40c7d076c4 | 885 | 591 | 50 |
| marketing-cutover-10 | 01a2b34f-2174-776b-8b59-8b255b61015d | 857 | 516 | 29 |
| marketing-cutover-11 | 01a2b370-b02b-75cb-b090-a09671917a0e | 576 | 440 | 32 |
| competitive-cutover-5 | 01a2b391-08b0-708e-bc7a-e8e3b43ef0d9 | 108 | 103 | 6 |
| competitive-cutover-6 | 01a2b399-4657-71f9-89c4-22377e8dbeed | 136 | 191 | 9 |
| competitive-cutover-7 | 01a2b3a6-2977-70e5-821d-ffdab109593a | 111 | 161 | 8 |
| competitive-cutover-8 | 01a2b3b1-049d-7623-b1ab-055072da2a57 | 122 | 155 | 7 |
| competitive-cutover-9 | 01a2b3ba-c37b-7208-9137-22363612f15f | 107 | 156 | 9 |

Marketing SHA-256 `269c1ffa3b56d020f5dfe5a0400355559f8e1d54076107917b11adb3382a2918`

Competitive SHA-256 `d2e81d8c0ae6f21be671ead3380c09b241777554ea08bc9260ca626e9cb939fe`

## Sequential teams on the same runtime

| Team | Result | Elapsed | Runs | Calls | Failed calls | Products | Receipts | Lookbacks |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Marketing 9 | Excluded | 41m 10s | 34 | 1476 | 8 | 6 | 2 | 6 |
| Marketing 10 | Passed | 35m 45s | 28 | 1373 | 1 | 6 | 1 | 6 |
| Marketing 11 | Passed | 34m 47s | 27 | 1016 | 6 | 4 | 1 | 4 |
| Battlecards 5 | Passed | 8m 24s | 6 | 211 | 3 | 4 | 1 | 4 |
| Battlecards 6 | Excluded | 13m 25s | 9 | 327 | 4 | 5 | 2 | 5 |
| Battlecards 7 | Passed | 11m 19s | 8 | 272 | 6 | 4 | 2 | 4 |
| Battlecards 8 | Excluded | 9m 56s | 7 | 277 | 5 | 5 | 1 | 5 |
| Battlecards 9 | Excluded | 8m 58s | 9 | 263 | 2 | 5 | 2 | 5 |

## What the runs showed

Every team started empty, using the original input for its scenario. The local Claude harness ran without manual steering. All work stayed internal. No external publishing or customer outreach was authorized. These trials verify delivery and learning records. They cannot demonstrate actual signup growth or the effect of a future scheduled run.

**Marketing 9** failed the organization-wide receipt check. The lead returned five reviewed assets, then sent one correction. It had also created MARKEA-13 as independent work with no parent and a record-only return. Its additional Azure account list was in Completed work with a lookback and no receipt. The trace retains this distinction. This run does not count toward the two consecutive passes.

**Marketing 10** defined qualification around company fit, an owned deployment and an enterprise need. Six assets connect account selection to evidence, evaluation, signup routing and follow-up. The lead requested three internal corrections. The final message linked all six. The archive fetch failed. A comment on a closed task did not restart it.

**Marketing 11** narrowed the campaign to teams sharing memory under access controls. The reviewer caught screening language that excluded buyers who needed enterprise identity controls alone. The next review accepted the revised page and its three companion assets. Three reads passed revision IDs as product IDs and recovered using the correct IDs. A stale plan write was refused. Two web fetches failed.

**Battlecards 5** produced separate Mem0, Zep, Cognee and Letta cards. Zep models when usage changes a cost comparison. Mem0 distinguishes hosted and self-hosted claims. Cognee proposes a test on the buyer's data. The Letta opening is generic and its incident claim relies on indirect evidence. Verify primary sources before use. Two redundant updates and one read after lookback completion were rejected.

**Battlecards 6** failed the exact-four check. It delivered the four competitor cards plus a fifth guide to answering objections about Hindsight. The team later revised Letta and announced only that change. All five readers and lookbacks passed the separate visibility check. This run is excluded from the consecutive pair.

**Battlecards 7** delivered four individual cards. A later correction changed the Mem0 card. The cards share a repetitive opening. Their proposed buyer tests differ, covering changed historical facts, read and write costs, concurrent access and the support burden of integrating memory into an existing agent. Three calls encountered source validation and three followed a closed lookback. All runs completed.

**Battlecards 8** delivered a separate comparison sheet in addition to the four cards. The reviewer tried to accept before reading every revision and was blocked. The reviewer completed the reads before accepting. The source validator rejected a stale selection. Three follow-up calls on completed lookbacks were refused.

**Battlecards 9** delivered a benchmark reference alongside the four requested cards. The follow-up message contained only the revised Letta card. Two lookback reads were refused after closure.

## How to read these results

The unchanged exact-four check passed on 5 and 7. They ran sequentially with 6 between them. The three supplemental sets failed that count and are excluded. Across all five competitive runs, each named competitor had its own distinct product, approved revision, read proof, Inbox link, working reader and completed lookback. All five sets still use similar openings. The lifecycle work did not solve editorial repetition or independently establish the accuracy of every competitive claim.

The first marketing trial and three supplemental sets remain visible to show variance. All eight teams completed their runs. No operator decision, overlapping run on the same task, late write after cancellation or external dispatch was recorded. Completion includes successful retries. The extra work in Marketing 9 shows why the organization-wide product count and the original assignment's inventory can differ.
