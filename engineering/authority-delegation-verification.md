# Authority, delegation and delivery cutover

[Design and acceptance criteria](authority-delegation-cutover.md) · [Mutation inventory](authority-mutation-inventory.md)

## Where a decision is made

Paths below are relative to `apps/server/src`. The baseline is `dd096dda1`. A source lookup should start at the operation in the last column.

| Operation | Before | After |
| --- | --- | --- |
| Agent write | Admission checked a run. Later writes could check only the destination or reacquire a connection. | `auth/run-authority.ts` locks the original principal and affected resources in the caller's transaction. `authorizeMutation` owns the grant. HTTP admission still rejects an invalid request early. |
| Task completion | A filer or a different task from the same run could receive the result. | `services/tasks.ts` admits obligations and applies close effects. `services/delegation.ts#completeDelegation` decides whether to wait, record, resume or use the existing stage or dependency wake. The scheduler consumes that signal. |
| Successor | Inference from other creations in the same run. | `transfer_delegation` transfers explicitly. Only required returns prevent coordinator closure. `resultAudience` on task creation separately records whether the recipient was promised work. |
| Human decision | Review and task adapters selected effects and searched for open requests independently. | `services/decision-policy.ts#resolveDecision` resolves authored requests. `resolveGovernedDecision` handles rule-owned commitments. `services/interactions.ts` persists the result and attempt. `claimApprovalDecision` is the database claim, not a second chooser. |
| Result selection | Reference prefixes and sibling scans selected products. | `services/result-writer.ts` resolves the producer and validates writes. `repos/task-results.ts` stores stable identities and revision sources. Stage primaries retain their stage association. |
| Review and release | A local inventory and later child joins could disagree. | `services/assignment-delivery.ts` assembles producer and reference items in `deliveryInventory`, verifies them in `inspectDelivery` and rechecks the snapshot in `finishAssignment`. Stage moves advance producer pins. The receipt consumes verified pairs. |
| Correction | A new draft or reparent could change what a previous recipient saw. | `collectResults` follows the original reference. Delivered child corrections inherit review from `runtime/execution-policy.ts`. Only recipient-visible changes enter the original thread. The original lookback survives. |

## Cases that exposed a second responsibility

- A repeated proposal for the same goal could replace an open approval when only its explanation changed. The decision owner refreshes the supporting context. A different target still creates a new attempt.
- A user may want an answer or may explicitly require approval. Compose records that choice on the original turn. A later question in the same thread cannot absorb the approval. Ordinary messages require no gate.
- A claimed answer after task completion may justify a follow-up. Its linked, current wake grants only task creation. The completed task remains in the history without becoming a coordinator again.
- Two identical evidence submissions raced. The winner could finish the task before the loser read its receipt. `authorizeRetry` reuses the same origin lock without caching write authority for a completed task. The observation must match the original actor, task, policy, key and payload. Different content conflicts and a fresh key cannot write.
- Connection completion now uses a transaction, including verified setup answers. An agent cannot use the internal answer recorder to bypass authority on ordinary documents.

## Deployment and rollback

Drain admission and workers before migrating. Restore a backup into an isolated database and run 0230 and 0231 before admitting writes. Resolve reported open delegation and live review ambiguities at their source. Never mark an unresolved current result accepted to get through migration. Inspect warnings about conflicting historical sources separately. The migration preserves old document history and only uses proven origins.

Before new writes, restore the backup and old application together to roll back. After new writes, stop admission and repair forward or explicitly reconcile the new records before restoring. An old application cannot recover new bindings from external identifiers.

The local copy had 24 producers, 11 references, 18 source edges and 29 historical links. The repeated backfill added zero rows. No unmatched link or unclassified producer remained. Historical source conflicts emitted identifiers. A separate restore reproduced the pre-cutover comparison of pending returns, wakes, decisions, pins, receipts and lookbacks. This copy had no active delegated tasks. The migration tests cover ambiguous live rows separately.

## What changed during verification

| Observation | Change | Regression check |
| --- | --- | --- |
| One organization could target another organization's archived thread. | Scope the unarchive mutation to the authenticated organization (27418755d). | Negative organization test. |
| The first marketing pilot could define a schedule without a measure. A second rejection on a different item could also leave the assignment waiting. | Persist measure definitions separately from observations (bc8201fa7). In `services/delivery-review.ts`, `beginReview` and `requestCorrections` track affected keys and the prior assessment (ed0aecf16). Further correction opportunities are bounded by the original items. Exhaustion reports the gap on the recipient thread without releasing work. | Test independent corrections, repeated rejection and unknown readings. Inspect actual schedules and definitions on both fresh teams. |
| A post-release Markdown correction was refused as a media change. | `result-writer.ts` decodes a text correction from the workspace and sends it through the text writer with its base revision (edd4ff3c4). | Invalid UTF-8, retry with changed bytes, pinned version during review, unchanged lookback identity. A coached retry on marketing-cutover-4 went from v5 to reviewed v6. Excluded from the final series. |
| Competitive-cutover-1 announced four corrections for two text changes. Rebinding the shared evidence created fresh revisions for every card. The original check compared IDs alone and missed this. | `services/delivery-receipt.ts#notifyDelivery` compares title, media identity and exact body against the last delivered version per product in the recipient thread (f4933ff43). Review and approval still cover every new evidence revision. Comparing only the last delivery also permits a later revert. | The map and checklist integration test failed with two links before the fix. Both products now advance their approved pins but only the changed map is announced. The independent comparison rejected the old four-link update. Restarted the entire series. |

### Cleanup review

Compared with dd096dda1, server runtime code changed by +2,491 / −1,543 lines across 97 files. The net addition of 948 lines includes durable identity, transaction checks, review and correction handling. Generated schema snapshots account for another 71,075 lines outside runtime. This was a responsibility split and deletion of parallel paths, not an overall reduction in lines.

- Removed unused declarations, grouped filer scans, successor inference, prefix-based product selection and per-adapter approval lookup. No runtime switch between old and new writers. No changes to historical migrations.
- The remaining `requestFromAgent` is the interaction transaction entry point. It delegates to `resolveDecision`. Only the policy reads `authoredApprovals` to distinguish authored requests from system holds. `wouldSendOut` is the shared stage graph predicate.
- `requireActiveRun` handles admission and `revokeTaskRuns` handles invalidation. The transaction-level authority check still protects the gap between admission and commit. The mutation inventory stays in tests.
- No business-function names, competitor counts, marketing copy or retry exceptions were added to the receipt policy. The comparison loads prior and candidate bodies for changed revision IDs in one tenant-scoped query. Large text batches can therefore increase transaction memory.

### Automated checks

The full server suite on f4933ff43 passed 5,884 tests across 369 files. Seven files containing 33 tests were skipped. Server type checking, strict unused checks and diff whitespace checks passed. The focused 283 checks across seven files are part of the server suite. They cover the unrelated workflows and authority inventory. Database tests passed 129, shared 740, MCP 185 and skills catalog 431. The targeted web suites for request threads, assignment delivery and work boards passed 86 tests. Package checks preceded the last server-only receipt change. No live external dispatch was exercised.

## Sequential runs on the final code

Local Claude Code 2.1.218, Opus selection, runtime `f4933ff43c46da478fa3927c0e3e48fe2b5de51c`. Five fresh organizations ran sequentially on December 25, 2026 from 16:51 to 18:31 Mountain time. No coaching, manual wake, external publication or account connection. The original request payloads were byte-identical within each group. SHA-256 digests include the harness settings and internal-only constraints.

- Marketing — `269c1ffa3b56d020f5dfe5a0400355559f8e1d54076107917b11adb3382a2918`
- Competitive — `d2e81d8c0ae6f21be671ead3380c09b241777554ea08bc9260ca626e9cb939fe`

| Organization | Model runs | Searches | Fetches | Coordination | Other calls | Errors | Products | Links per message | Lookbacks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| marketing-cutover-7 | 27 | 160 | 495 | 158 | 359 | 4 | 9 | 9 | 9 |
| marketing-cutover-8 | 32 | 124 | 779 | 236 | 534 | 14 | 12 | 12 | 12 |
| competitive-cutover-2 | 8 | 11 | 105 | 44 | 136 | 6 | 4 | 4 + 2 | 4 |
| competitive-cutover-3 | 7 | 14 | 127 | 29 | 119 | 7 | 5 | 5 | 5 |
| competitive-cutover-4 | 8 | 16 | 119 | 34 | 132 | 3 | 4 | 4 + 2 | 4 |

Coordination counts task operations, progress, comments, hiring, delegation, delivery specifications and review transitions. Other calls include authoring, document and evidence reads, schedules and lookbacks. Errors are a subset of calls. These counts do not measure model tokens or labor saved.

| Organization | Company ID | What the recipient got |
| --- | --- | --- |
| marketing-cutover-7 | `01a2af9d-b99d-7204-b170-042cedbee917` | A target list, five account briefs, evaluation guide, technical article and signup changes. The platform buyer strategy lives in the plan. Two measures and two custom schedules. |
| marketing-cutover-8 | `01a2afbb-4c75-75e0-92b2-153495a5620b` | Two evaluator sheets, two partner briefs, five account briefs, tracking specification, security guide and Enterprise page copy. Three measures and three custom schedules. |
| competitive-cutover-2 | `01a2afd8-0f88-779f-b398-7213291b79ff` | Four cards. A reviewed update linked Mem0 and Letta only. All four had new evidence versions. |
| competitive-cutover-3 | `01a2afe3-edad-70d3-b0aa-00acf635a43a` | Four independent cards plus a separately planned quick reference. Failed the exact-four total. All five passed the separate lifecycle and reader checks. This run is excluded from the two exact-four passes. |
| competitive-cutover-4 | `01a2afee-77dc-7589-bb18-52220f012b27` | Four cards. A reviewed update linked only Zep and Cognee. Same request and original exact-four check. |

### Observations and limits

The first marketing plan targeted firms choosing shared agent infrastructure. It separated public signs of need from evidence of buying intent. Review caught a booking question that counted basic access as an Enterprise trigger. The corrected question required distinct access within a shared bank. The second plan tested whether cost, security and proof were blocking evaluation. It proposed addressing those obstacles before broad promotion. Its shared fact document was corrected during the run. Both dashboards reported missing data sources rather than fabricated signups. Neither plan proves conversion lift. Scheduled future cycles were not run.

The comparison sheet appeared without a request for a fifth item. It split hosted and self-hosted Mem0 objections. The cards still repeat a sales opener and the Letta positioning across runs. The last Letta card acknowledged an alternative integration path and proposed comparing integration hours on the buyer's actual agent. The [Learning SDK](https://github.com/letta-ai/learning-sdk) labels its LangChain and CrewAI examples experimental. Other spot checks included [Mem0 platform and OSS](https://docs.mem0.ai/platform/platform-vs-oss), [Zep pricing](https://www.getzep.com/pricing) and [Cognee graph stores](https://docs.cognee.ai/setup-configuration/graph-stores). This is a sampling of claims. No vendor benchmark was reproduced. A dated security or pricing assertion still needs checking before external use. The trials establish delivery behavior, not sales effectiveness or parity with Paperclip.

### Failed calls and checks

- Marketing 7 had a DNS failure, a search provider domain restriction, one attempted comment after closure and one assessment over the 2,000-character limit. The reviewer resubmitted within the bound. The specialist waiting for account research resumed on dependency clearance.
- Marketing 8 had two network or size failures, a stale document base, six unsuccessful exact-text matches, four post-close writes and one closed lookback read. No rejected edit changed a revision. Five tasks had refused or coalesced signals. The refused or coalesced signals did not create concurrent runs for the same task.
- Competitive 2 rejected four saves and one review request against stale evidence. The team refreshed its sources before acceptance. One read targeted a closed lookback. Competitive 3 had one missing host, a stale specification, four closed reads and a post-close update. Competitive 4 had a stale specification, one closed read and a post-close comment. These are still wasted calls.
- Across the five runs, the checks joined each review read to a revision, each approved revision to a producing task, and every message link to an earlier accepted snapshot. Current content matched the last visible delivery. There were 34 distinct products and 34 generation-one lookbacks. No human decisions, unresolved run failures, same-task overlaps, writes after cancellation, external sends or pending returns were found. Chrome captured Home, Work in Progress, Completed Work, Inbox and the individual readers. The local trace archive contains the requests, screenshots, IDs, per-call errors and delivered text. It stays outside Git.
