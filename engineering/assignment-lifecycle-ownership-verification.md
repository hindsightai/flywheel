# Assignment lifecycle verification

Runtime candidate `5b5d0037a` on `refactor/authority-delegation-delivery`, compared with `62439948a`. See the [approved design](assignment-lifecycle-ownership.md).

## End-to-end results

The same local Flywheel server ran fresh organizations in sequence. Between the first two teams the server restarted on the same code to reconnect the trial to the same Hindsight bank after a provider credential was revoked. No work, approval, task status or prompt was edited by the operator.

| Team | Delivery check | Time | Runs | Tool calls | Failed calls | Products | Items per receipt | Lookbacks | Retained | Operator requests |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| [Marketing 13](http://localhost:3304/c/marketing-cutover-13/teams/marketing) | Pass | 29m 40s | 37 | 1423 | 5 | 10 | 10 | 10 | 8 | 0 |
| [Marketing 14](http://localhost:3304/c/marketing-cutover-14/teams/marketing) | Pass | 39m 36s | 47 | 1912 | 5 | 16 | 16 | 16 | 12 | 0 |
| [Competitive 10](http://localhost:3304/c/competitive-cutover-10/teams/new-team) | Pass | 15m 23s | 8 | 357 | 5 | 4 | 4, 2 | 4 | 1 | 0 |
| [Competitive 11](http://localhost:3304/c/competitive-cutover-11/teams/new-team) | **Failed exact four** | 15m 12s | 10 | 372 | 3 | 5 | 5, 4 | 5 | 4 | 0 |
| [Competitive 12](http://localhost:3304/c/competitive-cutover-12/teams/new-team) | Pass | 13m 04s | 8 | 291 | 5 | 4 | 4, 1 | 4 | 1 | 0 |
| [Competitive 13](http://localhost:3304/c/competitive-cutover-13/teams/new-team) | Pass | 6m 47s | 6 | 195 | 2 | 4 | 4 | 4 | 0 | 0 |

Time runs from team creation to the first observed idle state with delivery and lookbacks complete. Calls include research, document reads, tool discovery and retries. A failed call can be a correct rejection. Retained counts only findings. The other lookbacks explicitly recorded no finding.

- Marketing input SHA-256 `269c1ffa3b56d020f5dfe5a0400355559f8e1d54076107917b11adb3382a2918`
- Competitive input SHA-256 `d2e81d8c0ae6f21be671ead3380c09b241777554ea08bc9260ca626e9cb939fe`

### What actually reached the user

**Marketing 13** focused on converting developer interest into enterprise evaluations. The plan proposed measuring the last 90 days of Cloud signups by organization and testing enterprise conversations against that cohort. Low qualified traffic would shift effort to acquisition. High traffic with few conversations would keep the focus on conversion. The team produced a buyer evaluation test, two competitive references, an engineering article, website edits, a ranked account list and four follow-up or outreach drafts. The lead restarted work on several items before acceptance. The review API refused a change request for a result the reviewer had not read. The reviewer subsequently read it and the team completed the correction. The receipt contained ten links.

**Marketing 14** defined qualification around production intent, an enterprise requirement and evidence of evaluation. It prepared a routing specification, Enterprise page copy, a messaging guide, two technical guides, three competitive references and eight account briefs. The reviewer challenged a claim that there was no public customer story. The team corrected materials and marked Zillow as an account to avoid for now. The plan was more useful than the flat list of 16 links in the Inbox. A user has to open the individual briefs to distinguish active targets from accounts to skip.

Both teams registered qualified enterprise signups and enterprise calls booked, plus weekly routines. The dashboard reported the missing source. No marketing system was connected and no signups were attributed. These trials verified setup, delivery and correction. They cannot establish conversion lift or whether next week's routines will improve it. The two teams took 84 completed runs in total. The change does not demonstrate lower overall coordination cost.

**Competitive 10** issued four cards. The Mem0 lookback found contradictory cloud graph pricing claims. The team removed the contract claim, and its next reviewer clarified that Zep's comparison labeled both vendors' results self-reported. Only those two revisions appeared on the second receipt. The subject showed “Ready · 2 results” for the update. All four original links remained in the conversation.

**Competitive 11** failed the unchanged product count check. Its saved specification expressly added a fifth rep guide on risky claims. The four named cards remained separately readable and the later receipt updated all four. This was extra scope selected by the author. The count did not come from duplicate publication, a second writer, or a broken receipt. The failed run remains in the denominator. A product limit tied to competitor names would have hidden this variance.

**Competitive 12** delivered four separate cards. The Cognee lookback challenged the pricing detail and the correction went back through review. The next receipt contained one link to the corrected card.

**Competitive 13** completed in six runs. The lead produced four independently readable cards, followed by four lookbacks with no finding. Each card had seven to nine links. All four used the same “Say this” opening, and Letta again led with the agent versus memory distinction. The delivery mechanism passed. Editorial variety and factual accuracy remain separate concerns. These checks did not independently substantiate every claim.

### What the checks establish

- Each accepted inventory had a separate reviewer run on the same assignment with evidence of reading the pinned revisions. Each initial receipt covered the delivered inventory. The later receipts corresponded to changes in title, body or media. A reader was opened for each product, with titles checked against the team's completed work and Inbox. No reviewed product was sent outside Flywheel.
- Marketing 13 and 14 had four and eleven refused wakes respectively, all for closed tasks or dependencies. One and six requests respectively were coalesced. These counts are distinct from failed tool calls and failed runs. The traces include read-before-change conflicts, stale document revisions, research failures and one reflection call that encountered a revoked provider credential. No operator decisions or concurrent runs on the same task were recorded.
- The 43 lookbacks across these six organizations yielded 26 retained findings and 17 explicit no-finding outcomes. During Marketing 13, five findings were retained before the interruption. Three pending writes recovered through normal delivery after a same-bank reconnect. The trial process on port 18997 uses the existing database, with its own background worker disabled. Retention was verified, ongoing memory consolidation was not. The shared process on 8897 was left untouched. The review instance on port 3304 was restarted with scheduling off after the sample.
- Before this sample, Marketing 12 on `fe7716ecc` also completed, with 33 runs, 14 products, 14 lookbacks, one receipt and zero operator requests. It is excluded from the candidate counts. [Earlier runs and failures](assignment-lifecycle-verification.md) remain separately documented.
- On this candidate two out of two marketing trials passed and three out of four competitive trials passed. Competitive 12 and 13 passed consecutively. No rerun replaced Competitive 11 in the reported totals. No business-specific behavior was added to force four outputs.

## Where the decisions moved

Paths below are relative to `apps/server/src`. Each entry names the place to change a rule and the observable failure that would return if a caller bypassed it.

| Decision | Previous behavior | Owner and consumers on this revision | Evidence |
|---|---|---|---|
| Which task is a protected assignment | Direct work could be treated as commissioned. Corrected products and broken creation records could silently take ordinary paths. | `repos/assignment-origin.ts` defines `originSql` for single reads, selection and recovery. `deliveryOrigin` rejects invalid modes. `repos/tasks.ts:updateTask` compares the actual locked worker and function, then checks membership on reopen. | `assignment-worker.test.ts` exercises competing writers, rollback and historical corrections. The deleted-function reopen test initially admitted the reopen. |
| Which person or task produced this revision | A caller-supplied task within the team could substitute its identifier in history. | `repos/task-results.ts:producerOf` supplies the actual binding, function and public identifier to `services/assignment-delivery.ts:resultOrigin`. The agent reader reuses that result. | A mismatched same-team task returned COMPET-3 before the fix. `assignment-delivery.test.ts` checks the unrelated identity is absent. |
| Which message is owed | Separate reply, execution and recovery filters could skip a direct message, a question on another thread or a pending turn before first review. | `repos/assignment-replies.ts:loadTurnFacts` loads evidence. `services/assignment-lifecycle.ts:projectTurns` orders it and exposes the head, contiguous actionable IDs, previous disposition and recovery. `assignmentTurns` loads this once per decision. | A deliberate empty projection broke Home, agent read, execution, completion and recovery. Mixed-channel tests enforce exact order. |
| What an answer changes | An existing reply or the most recent run could be mistaken for direction. A reused ID could change the command. | `decideResponse` compares channel, ID, effect and normalized scope. `services/tasks.ts` calls `applyTurnWithin` on the same transaction as the comment. `continuation` decides which channel is owed next. The sender records the command with the message in `task_comments.assignment_action`. | 11 of the first 13 routing checks failed before the correction. Tests cover changing scope, replay after resume, stale links, approval sources, refused and duplicate handoff rollback. |
| How work continues | A final on the wrong thread could suppress recovery. Ineligible rows could starve a later message. | `services/mail-threads.ts` pages past ineligible rows, locks the pair and consults the same projection. Ordinary mail retains its existing final checks. Recovery uses the original channel and checks wake eligibility before charging an attempt. | Tests cover 51 ineligible rows, interrupted work, refused harnesses, lost wakes, exhaustion, later recovery and priority over carry-on work. |
| What approval permits | A thread could be treated as requiring acceptance without the recorded user request. | `repos/request-reviews.ts:requiredAcceptance` uses the creation fact. `deliveryTransition` takes facts, actor and command. The independent human approval and historical review checks remain in force. | Compiler fixtures reject bypasses, alias imports and invalid worker writes. `assignment-spec.test.ts` compares snapshot bytes and counts spec reads. |
| What survives races | Transaction start time could put a waiting message before reopen. A paused run could keep its lease. An older receipt thread could deadlock with internal completion. | `repos/task-comments.ts` uses insert time. Pause revokes authority inside the transaction. `auth/run-authority.ts:lockResources` locks both ends without adding a destination grant. `repos/tasks.ts:lockTaskForClose` locks the task and receipt threads in ascending ID order on internal close. | PostgreSQL reported a cycle between the title update and admission. Before the fix even a passing test could conceal a retry. Three repetitions of all five older-thread cases produced 15 passes and zero new database deadlocks. |

### Receipt follow-up

The second Opus 5.6 review identified a gap that the initial reopen test missed. A user could respond to a delivered revision while the assignment was closed. Reopening discarded the question and the final answer returned 409. The repository supplies the preceding close time alongside the existing reopen boundary. The same projection admits unanswered questions between those events. It still excludes older attempts, human and agent finals, and settled turns. The integration test completes delivery, posts to the actual receipt thread, reopens and verifies an amended answer returns 201. The policy test checks the exclusions and recovery target.

## Accounting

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
| **Total** | +622/−500 | +41/−0 | +925/−42 | +50/−0 | +35711/−0 | +183/−0 |

The existing orchestration for responses and recovery shrank by **8 lines** across `repos/assignment-replies.ts` (−38), `repos/task-comments.ts` (−8), `services/assignment-delivery.ts` (+16), `services/mail-threads.ts` (+19), and `services/tasks.ts` (+3). Executor, execution policy and agent API together were flat. This is a small reduction. Including admission locking (+9) makes that group **one line larger**. The broader change grew by **122 runtime lines plus 41 preflight lines**. The review should weigh those additions directly.

| Additional code | What fails without it | Check |
|---|---|---|
| +26 origin, +25 task repository, +2 result lookup | Wrong worker, removed function, unrelated producer or inverted receipt lock | Worker matrix, mismatched producer test, PostgreSQL release race |
| +36 lifecycle | Answer T1 resumes work before T2, repeated response changes scope, reopened feedback disappears | Routing tests, five-consumer mutation and receipt replay |
| +9 authority | Admission locks only one side of a conversation | Two UUID orderings under real contention |
| +3 request reviews and +4 held acts | Ordinary mail can trigger implicit review, or retirement can strand protected work | Reviewed-source and agent retirement tests |
| +3 dashboard, +19 web, +2 shared and +1 database | Client cannot distinguish an exhausted response from ordinary waiting, or persist message intent for retry | Home and Inbox component tests, delayed pause replay, nullable migration |
| +41 preflight, outside runtime | Enabling the worker guard can strand an already corrupt assignment | Run `FLYWHEEL_DATABASE_URL=… pnpm exec tsx scripts/check-assignment-owners.ts` from `apps/server`. An active commissioned task was inspected on the first candidate team with zero blocks. A clean local sample cannot certify a different deployment. |

The queue still owns wake admission. `continueAssignment` checks pending/deferred coverage for the selected channel. Removing that check entirely produced two wakes after resume. A carry-on wake cannot consume a direct message. Neither that check nor the sweep chooses the next message independently.

## Automated evidence and release status

- The final server run passed 5,962 tests in 374 files. 33 tests in seven files were skipped. An earlier run loaded the previous policy before the new receipt assertion and failed that assertion. A separate PostgreSQL cluster eliminated the shared connection limit seen in an earlier attempt.
- The database logged a separate lock retry involving a browser request and a task in the concurrent agent review suite. That suite passed. The query used the single-task lock. It did not use the new receipt lock. The whole server suite cannot be described as free of retries.
- Web passed 2,160 tests in 183 suites. Database passed 130. Shared passed 740. Skills catalog passed 431. Agent MCP passed 185. CLI passed 378 with one skipped. Server, web, database and those packages passed typechecking.
- Two migration passes preserved 2,082 compared rows, imported one evidenced answer and retained the unresolved sources. The historical review digest and pins were checked independently of the fresh install.
- **Release blocked.** The migration checker still rejects four operations. 0230 introduces a required return mode and parent constraint. 0232 adds an enum case and unique disposition index. Version 0.1.1-next.312 cannot safely read or write all of these. The compatible writer and reader are staged separately on `release/assignment-compatible-readers` at `e52e1b8b3`. The old and expanded schemas were exercised locally. No version was published, tagged or certified here. See [the rollback procedure](../packages/db/assignment-upgrade.md). The migration checker suite has 91 passes and one failing repository check. Until a compatible release is available, do not merge for rollout.
