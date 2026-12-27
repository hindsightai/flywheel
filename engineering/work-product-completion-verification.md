# Work-product completion verification

[Design](work-product-completion-consolidation.md) · baseline `999c20412` · runtime `3c6a309a3` · tests through `2cfb4a08a`

All four new teams ran sequentially on the same server process. The first team recorded HEAD 3c6a309a3. The remaining three recorded e40168563 after a receipt test commit. Both have the identical server source tree 512245d86b91f84efd1794913b0117494a41dc3d. Git comparison through 2cfb4a08a found no differences outside server tests since startup. No trial was discarded.

## Ownership and observed regressions

Paths are under apps/server/src.

| Entry | Owner and removal | Verification |
|---|---|---|
| Terminal move, stop and publication | `services/stage-moves.ts applyOutcomeWithin` replaces recordResultWithin. Removed independent capture and refresh sequences from goOut, stopWithin and both publication handlers. The SQL projection still determines completion time. Stop exits before successful result processing. | Removing capture in a disposable copy broke stage exit, owner receipt, confirmed publication and specialist assignment. Removing scheduling broke stage exit, owner receipt, confirmed publication and reconciled tool delivery. Restoring the code passed all five scenarios. During suppression the rollback test injected only the evidence fault so an absent downstream insert could reach the final assertions. |
| HTTP receipt | `services/work-products.ts recordReceipt` owns tenant authorization, evidence, task decisions and transaction ordering. Deleted WorkReceiptCompletion, route writes and route access to tasks and stages. The sibling route still needs tenancy for its own settings. | Zero, one, two and held task settlement cases passed. Trigger failures after evidence, lookback and task inserts rolled back the product, memory, document and activity counts, milestone, evidence, checks and reviews. Replaying the same request succeeded. |
| Duplicate and competing writers | Already sent work uses publication processing. An open stage proceeds through the existing task or ownerless finish path. | Held a product row until two confirmations and a competing stage retry were blocked on separate connections. Both requests received one document ID. Capture and scheduling each ran once. There was one send activity, review and check. A conflicting retry returned 409. |
| Verified tool delivery | `services/delivery-calls.ts verifyDeliveryResult` locks the product before the invocation, checks the binding and invokes the same effect owner supplied by tool-invocations. Removed direct capture. | A verified upload with completedAt, a reader and a 24-hour offset had zero scheduled checks before the fix. Lost acknowledgement recovery now leaves one write and one check. A verified draft is not automatically public. |
| Text correction | `services/stage-moves.ts pinCorrection` refreshes memory only after a changed pin. It does not repeat closure. | The delegated correction test returned false from isWorkMemoryCurrent before the fix. It now returns true and the original review generation and evidence key survive. |
| Reconciliation | Inventory and historical repair retain narrow capture calls for missing and historical reviews. Ordinary document edits still refresh memory independently. | Neither repair site calls the result scheduler. The compiler fixtures reject an aliased repository write from a route and an aliased scheduling call outside its owner. |

The stage service still relies on the existing type definitions, workOutcomeSql, captureLookbackWithin and putResultCheckWithin. No new storage, queue or service factory. This work did not move delivery authorization into outcome processing.

## End-to-end results

The same local Flywheel server ran fresh organizations in sequence. No work, approval, task status or prompt was edited by the operator.

| Team | Delivery check | Time | Runs | Tool calls | Failed calls | Products | Items per receipt | Lookbacks | Retained | Operator requests |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| [Marketing 23](http://localhost:3305/c/marketing-cutover-23/teams/marketing) | Pass | 25m 22s | 28 | 1214 | 7 | 9 | 9 | 9 | 7 | 0 |
| [Marketing 24](http://localhost:3305/c/marketing-cutover-24/teams/marketing) | Pass | 22m 37s | 23 | 1203 | 6 | 8 | 8 | 8 | 6 | 0 |
| [Competitive 18](http://localhost:3305/c/competitive-cutover-18/teams/new-team) | Pass | 12m 02s | 8 | 281 | 3 | 4 | 4, 1 | 4 | 1 | 0 |
| [Competitive 19](http://localhost:3305/c/competitive-cutover-19/teams/new-team) | Pass | 14m 34s | 8 | 342 | 5 | 4 | 4, 1 | 4 | 1 | 0 |

Time runs from team creation to the first observed idle state with delivery and lookbacks complete. Calls include research, document reads, tool discovery and retries. A failed call can be a correct rejection. Retained counts only findings. The other lookbacks explicitly recorded no finding.

- Marketing input SHA-256 `269c1ffa3b56d020f5dfe5a0400355559f8e1d54076107917b11adb3382a2918`
- Competitive input SHA-256 `d2e81d8c0ae6f21be671ead3380c09b241777554ea08bc9260ca626e9cb939fe`

## What the teams produced

- Marketing 23 proposed testing the last 90 days of company-domain signups before deciding between conversion and named accounts. It delivered an enterprise page, demo routing, three comparisons, two articles, target accounts and messages.
- Marketing 24 proposed switching to named accounts below 20 reachable companies, splitting effort at 20–59 and prioritizing existing users at 60 or more. Those thresholds were assumptions. It delivered four comparisons, a page, an article, a ranked account list and outreach guidance.
- Both proposed counting some demo requests as signups. No data source was connected. These trials demonstrate strategy, delivery and ongoing routines. They cannot establish qualified signup growth.
- Both competitive teams produced separately readable Mem0, Zep, Cognee and Letta cards. The second receipts corrected Zep in 18 and Letta in 19. Repetitive “Say this” framing remains, and 19 still emphasizes a retired Letta server. Vendor claims were not independently fact-checked.

All 25 approved products had a completed lookback. Fifteen findings were retained and ten reviews reported no finding. No work was marked sent externally. All 25 work memory cases reported delivered and passed isWorkMemoryCurrent in a separate read. Twenty-three used the product pin directly. Two Marketing 24 records used the current terminal-work-account narrative, for the Mem0 comparison and the target account list. No runtime change was needed for those.

The local review archive at `~/Downloads/Flywheel lifecycle review/completion-3c6a309a3/` includes the input, plans, approved work, revision IDs, run and call metadata, and 137 screenshots. The trial scheduler was paused after the final gate. All four URLs responded with HTTP 200 afterward.

## Test and release limits

The final server run passed 5,973 tests with 33 skipped across seven skipped files. Server typecheck and diff checks passed. The first full-suite launch overlapped another test database teardown and lost its connection. Two subsequent full runs passed in isolation. Both recorded an access_requests versus tasks deadlock in PostgreSQL, also observed in the earlier lifecycle review. The synchronized receipt test did not produce that deadlock. The full suite cannot be described as retry-free.

The unchanged migration checker still reports four compatibility errors in 0230 and 0232. Migration tests passed 91 of 92. [The existing release hold](../packages/db/assignment-upgrade.md) remains. This change adds no migration. Internal team trials did not perform real external publication, settlement or outreach. Those paths were exercised through local database and connector tests.
