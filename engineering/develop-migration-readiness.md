# Develop migration readiness • 27 December 2026

**Hold the feature push.** Candidate acf413a61 adds 0227–0236. GitHub develop and local origin/develop both point to 068785a2e. The candidate lacks six upstream commits. The local release/assignment-compatible-readers branch is one commit (e52e1b8b3) above that remote tip. It is not a published predecessor.

## Upgrade evidence

I fetched the registry tarballs for @hindsightai/flywheel and compared package/dist/migrations to packages/db/migrations. Every released SQL file matched byte for byte and both journal prefixes matched. Tests used isolated PostgreSQL, the candidate’s packages/db/src/migrate.ts and the SQL and journals from the packages. No installed instance was upgraded.

| Starting state | Operations | Result |
| --- | --- | --- |
| latest 0.1.1-next.283 / 0225 | Apply packaged migrations, then candidate twice, empty and with an active parent and child | 11 pending to zero. Parent record, child parent. Old insert omitting return_mode succeeded as record. |
| next 0.1.1-next.312 / 0226 | Same | 10 pending to zero. Same routing and old insert behavior. |
| Local 0229 trial backup restored into a separate database | Upgrade twice, compare row counts and ordered JSON digests of existing fields | Seven pending to zero. Matched 41 tasks, 94 wake requests, 302 document revisions, 73 comments and nine work products. |
| 0226 with open child of completed parent | Attempt migration, inspect journal, reopen synthetic parent, retry twice | 0230 refused with child ID. All ten migrations remained pending. Retry succeeded. Reopening is a fixture operation, not a general repair. |

The copy comparison excludes new return mode and first delivery fields. It does not prove historical reviews, external files or scheduled executions remain semantically correct. The tests exercised SQL directly, not a packaged CLI update or old workers. No customer backup was used.

## What actually breaks

| Boundary | Evidence | Required disposition |
| --- | --- | --- |
| 0230 required column and check | Old inserts pass. On both upgraded package fixtures deleting a parent invokes ON DELETE SET NULL and fails with 23514 tasks_return_mode_check. | Keep the invariant. e52e1b8b3 guards parent deletion and reparenting in repos/tasks.ts. Verify the old API returns a conflict and leaves the tree intact. |
| 0232 enum and partial unique index | Old schema readers lack assignment_direction. The unique index covers company, task and turn only for data containing assignmentEffect. | Predecessor adds the enum and UI label. Verify rendering, activity export, old ordinary comments and replay of the same effect. Check preexisting duplicate keys before enabling the index. Do not drop idempotency. |
| 0235 first delivery FK | On the restored copy an unpinned test document deleted successfully. After rolling back to a savepoint and referencing its revision from a product, the same delete failed with 23503. This was a synthetic SQL probe, not a confirmed end-user delete path. | Trace direct and owner deletion in apps/server/src/repos/documents.ts:143,159, including task removal. Protect pinned evidence on both versions with an explicit conflict on reachable paths. Test legitimate whole-product removal. e52e1b8b3 does not touch documents. Do not cascade away or silently clear first delivery evidence. |
| Startup with in-flight work | 0230 aborts on unresolved delegation or queued legacy wakes. 0231 can reject live review snapshots, ambiguous results and conflicting provenance. | Run the actual migrator against a restored backup before switching binaries. Drain on the previous version, reconcile unresolved IDs, rerun on a fresh copy. Use delegation-upgrade.md. Never set all exceptions to record or discard pending work. |

The static checker reports five findings across three files. SQL success on empty tables cannot clear them. The migrator commits batches at enum additions. A failure after 0232 can leave 0232 committed. Never assume an error restored the starting schema.

## Release path

1. **Prepare a predecessor on current develop.** Start from e52e1b8b3. Resolve the document deletion cases and verify old worker behavior on parent returns and new assignment events. Ship a preflight that runs before changing the active installation. For unattended updates, a failed rehearsal must keep the old service usable and identify affected IDs. An operator-only checklist cannot protect users who skip the predecessor.
2. **Fix the automatic release path before adding contract migrations.** .github/workflows/next.yml publishes every develop push. .github/workflows/release.yml:50,156 rewrites version and notes only. scripts/release.mjs:109–117,154–158,212–213 computes flywheel.contractSince on the tagged path. packages/cli/src/commands/rollback.ts:126 reads that field. Both published tarballs lack a boundary. The 18 passing scripts/release.test.mjs cases do not exercise the automatic workflow.
3. **Use the correct version for each purpose.** The migration contract header names the actual published predecessor that stopped relying on old behavior. The CLI rollback floor names the first build containing the incompatible schema. They differ. Use a single packaging function in both workflow jobs. Compare the candidate migration set with the last successfully published channel artifact and carry forward its floor on later builds. Fail closed if prior metadata is unavailable. Test the first contracting build, an ordinary later build, a skipped predecessor and a failed publication. The last Git tag alone is unsuitable because next builds are untagged. Verify the packed manifest before publishing.
4. **Choose the rollback guarantee explicitly.** Under current scripts/release.mjs semantics a contracting release rejects keep-data rollback even to the prepared predecessor. That is safer than permitting an unproven rollback, but does not meet uninterrupted keep-data compatibility. If that guarantee is required, hold the feature release until a compatible predecessor passes packaged downgrade tests and the CLI can enforce that verified minimum across skipped versions. Do not insert a guessed contract version, exempt these files from CI or weaken constraints. Inventory applied ledgers before changing any existing SQL header.
5. **Rebase linearly and retest.** Once the predecessor is published, rebase the feature series onto its actual develop tip and reconcile overlapping reader changes. Recheck the remote journal for collisions. Run node scripts/check-migrations.mjs and node --test scripts/check-migrations.test.mjs scripts/release.test.mjs. Exercise the packed updater from both registry baselines and the predecessor with populated data, active assignments, old queued work, a pinned revision, completed reviews and pending replies. Verify failed startup recovery, backup restore, allowed and rejected keep-data rollback, and re-upgrade after old-version writes. Compare tasks, queued runs, product pins, assets, Inbox replies and lookback history. Reject publication if any check fails.

No feature commit, tag, remote push, release, migration rewrite or checker exception was made in this investigation.
