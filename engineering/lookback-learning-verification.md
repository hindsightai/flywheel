# Lookback learning verification, 27 December 2026

Branch refactor/authority-delegation-delivery. [Contract](lookback-learning-design.md). [Upgrade hold](../packages/db/assignment-upgrade.md). Local test database learning_r1, web port 3305, API port 4905. Scheduler stopped after verification.

## What ran

Signed-in Claude Code, original marketing and competitive requests copied byte-for-byte for each fresh team. The first sequential series ran on 91818d0c2. The second ran after 646e75845 with the revised reviewer and source reread tracking. During that series the catalog changed from v9 to v10 for a wording correction about attribution. These are separate team runs, not identical model samples.

| Local team | Initial products | Observations |
|---|---:|---|
| marketing-cutover-25 | 7 | Preliminary release run |
| marketing-cutover-26 / 27 | 5 / 9 | Both passed |
| competitive-cutover-20 / 21 | 4 / 4 | Both passed structural checks |
| marketing-cutover-28 / 29 | 11 / 9 | Both passed. 28 had eleven specialist products and zero releases before the coordinator delivered. |
| competitive-cutover-22 | 4 | Passed structural checks. Mem0 opening overgeneralized an open-source claim. |
| competitive-cutover-23 | 5 | Failed exact-four assertion. Four separate cards and an extra comparison sheet. Kept the failure. |
| competitive-cutover-24 | 4 | Passed. Chrome failed to load a framework library. Repeated final UI capture with Playwright Chromium against unchanged data. |

62 initial assignment products had 62 first revision pins. All lookback closure timestamps matched the first release to the millisecond. One subsequent standalone Inbox product used its own closure time. All 63 had one generation, no archived replacements and a completion digest. Joining tool use to results by run and tool call ID showed exactly one successful completion per review, no subsequent tool use, and no production tool calls from reviews. A rejected submission could be retried. No pending retention rows remained. This checks application delivery, not Hindsight indexing.

## Later use and limits

[Team 22](http://localhost:3305/c/competitive-cutover-22/teams/new-team/published). NEW-7 was a new Inbox conversation, with no function on the task. It produced a separate graph-memory reference. Its trace did not show priorFindings. It cannot be counted as proof of retrieval.

The original NEW-2 delivery thread received a request to revise only Mem0 for a cloud buyer. NEW-1 read the earlier finding on edition scope in six tool results. The delivered revision dropped the general claim and qualified its free-plan statement. The buyer request itself named the cloud edition, so retrieval is proven but causal influence is not. Source validation rejected attempts and a fresh session was needed. No manual repair was made.

- Original four-item receipt included Mem0 revision 01a2b8d1-15b0-73db-af38-c81c8860ad62.
- The correction receipt contained only revision 01a2b8ed-7579-73d2-9252-1b3c0cf9ac21 of [that card](http://localhost:3305/c/competitive-cutover-22/work/01a2b8cd-966a-72e6-9956-44f7469cc6cf).
- Three peers kept their pins. Mem0 retained generation one and its original release pin.

Content quality remains variable. Team 20's Zep cost comparison did not account for ongoing storage. Team 22's finding caught an edition problem only after delivery. These trials do not establish reliable factual review or a guarantee of exactly four outputs.

## Regression and rollback evidence

Server typecheck and 5,976 server tests passed, 33 skipped. Agent MCP 186 passed. Skill catalog 431 passed. On disposable copies, suppressing the revision pin lost the later correction evidence, bypassing the route guard changed a direct denial from 403 to 409, and removing the MCP terminal flag allowed an extra request. Each caused its targeted test to fail. A separate signed-in Claude CLI probe with built-in tools disabled printed a requested shell command without creating the sentinel file. The probe did not use live production credentials.

On a restored database the first backfill pinned 126 records, the repeat updated zero, and review reconciliation scanned 126 with zero changes. This does not establish rollback compatibility. The migration guard still reports four issues across 0230 and 0232 and one new foreign key in 0235. No waiver applied.
