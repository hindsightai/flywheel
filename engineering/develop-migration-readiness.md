# Develop migration readiness • 27 December 2026

**Baseline before the compatibility release.** Candidate acf413a61 adds 0227–0236. GitHub develop and local origin/develop both point to 068785a2e. The candidate lacks six upstream commits. The local release/assignment-compatible-readers branch is one commit (e52e1b8b3) above that remote tip. That commit alone was insufficient. See the rollout record below.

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

## Original release plan

1. **Prepare a predecessor on current develop.** Start from e52e1b8b3. Resolve the document deletion cases and verify old worker behavior on parent returns and new assignment events. Ship a preflight that runs before changing the active installation. For unattended updates, a failed rehearsal must keep the old service usable and identify affected IDs. An operator-only checklist cannot protect users who skip the predecessor.
2. **Fix the automatic release path before adding contract migrations.** .github/workflows/next.yml publishes every develop push. .github/workflows/release.yml:50,156 rewrites version and notes only. scripts/release.mjs:109–117,154–158,212–213 computes flywheel.contractSince on the tagged path. packages/cli/src/commands/rollback.ts:126 reads that field. Both published tarballs lack a boundary. The 18 passing scripts/release.test.mjs cases do not exercise the automatic workflow.
3. **Use the correct version for each purpose.** The migration contract header names the actual published predecessor that stopped relying on old behavior. The CLI rollback floor names the first build containing the incompatible schema. They differ. Use a single packaging function in both workflow jobs. Compare the candidate migration set with the last successfully published channel artifact and carry forward its floor on later builds. Fail closed if prior metadata is unavailable. Test the first contracting build, an ordinary later build, a skipped predecessor and a failed publication. The last Git tag alone is unsuitable because next builds are untagged. Verify the packed manifest before publishing.
4. **Choose the rollback guarantee explicitly.** Under current scripts/release.mjs semantics a contracting release rejects keep-data rollback even to the prepared predecessor. That is safer than permitting an unproven rollback, but does not meet uninterrupted keep-data compatibility. If that guarantee is required, hold the feature release until a compatible predecessor passes packaged downgrade tests and the CLI can enforce that verified minimum across skipped versions. Do not insert a guessed contract version, exempt these files from CI or weaken constraints. Inventory applied ledgers before changing any existing SQL header.
5. **Rebase linearly and retest.** Once the predecessor is published, rebase the feature series onto its actual develop tip and reconcile overlapping reader changes. Recheck the remote journal for collisions. Run node scripts/check-migrations.mjs and node --test scripts/check-migrations.test.mjs scripts/release.test.mjs. Exercise the packed updater from both registry baselines and the predecessor with populated data, active assignments, old queued work, a pinned revision, completed reviews and pending replies. Verify failed startup recovery, backup restore, allowed and rejected keep-data rollback, and re-upgrade after old-version writes. Compare tasks, queued runs, product pins, assets, Inbox replies and lookback history. Reject publication if any check fails.

## Rollout record

The [predecessor workflow](https://github.com/hindsightai/flywheel/actions/runs/52181166082) built 0.1.1-next.313 from d82bcf784 on develop. The ledger still ends at 0226. The label on 0230, 0232 and 0235 records the reader release. **The first release containing those migrations becomes the keep-data rollback floor.** A rollback from it to .313 needs the backup. Later builds without a new contract inherit that floor. The header does not grant permission to run the old scheduler on newer state.

- e6e527c14 maps the first-delivery FK violation to a conflict on both delete paths and restricts writes to the database event type. d82bcf784 includes the e52e1b8b3 parent guard. When the feature code takes over, retireReturns and the coordinated transfer service own parent changes. The temporary guard was removed there after reproducing two failures in transfers and operator reparenting.
- ccf348151 compares the published next journal with the candidate and passes one manifest to packaging. It rejects a missing or divergent baseline. The tagged path still uses scripts/release.mjs. Verify registry visibility and integrity independently of the workflow status.
- d82bcf784 rehearses an embedded update crossing a contract on a second copy of the stopped cluster. It uses the staged SQL directory. It does not boot the backup itself. Failure before activation leaves the old manifest in place and the updater restarts a previously active service. A terminal instance must be stopped first. Embedded contract upgrades refuse --skip-backup.
- This is updater code. An old CLI jumping directly to the feature build cannot invoke the new rehearsal. For managed deployments install the predecessor first and verify the running CLI version. External databases still require an operator-managed backup and rehearsal. The CLI cannot copy them. Stop the old workers, test the exact candidate against an isolated restore, resolve flagged IDs and take a final backup before cutover. Do not treat a warning as a verified external backup.

### Verification

The packed tests used temporary homes, embedded PostgreSQL and the fake agent harness. The organization, task, completed run and installed catalog revision were read back through the API. The tests also checked the journal watermark and that the task drain had ended. Local candidate version numbers were test fixtures only.

| Starting package | Verified outcome |
| --- | --- |
| Registry latest .283 and next .312 | Upgrade to 0236, refuse unsafe keep-data downgrade, restore original ledger, create a task on restored code, upgrade again and read that task. These runs used the same migration bodies before adding the contract comments, with a local test floor. |
| Workflow package .313 | An active child of a closed parent blocked rehearsal. The error named the child. The old version restarted with the same parent and child and 0226 journal. Correcting the fixture allowed upgrade. Backup rollback and a second upgrade preserved the expected records. |
| Local post-contract patch | With the previous floor carried forward, keep-data rollback retained a task written by the patch. |

The repository snapshot test exposed missing entries for 0228, 0229 and 0233. The 0233 data conversion leaves the schema unchanged. The 0228 assignment foreign key uses PostgreSQL's installed name inbox_subjects_assignment_id_fkey. The model and snapshots now match that name. Drizzle generation reports no changes. No journal timestamps or existing executable statements were changed.

The npm pack download of @hindsightai/flywheel@0.1.1-next.313 matched the workflow tarball byte for byte (SHA-512 base64 `w8LGZ9EuoCD1O0YeuJYSjbopb5CldQuEpkf3IaqP3cGhHjgfYzDmQ6fp9Kz1+j2ijkBaL561aTPhgvKeyuMmNg==`). On .283 the old proxy lacks the newer redirect behavior, so the redirect assertion was excluded for that baseline. A separate managed-install smoke test forced a startup failure after activation and verified automatic backup recovery.

For embedded installs, update to .313 before crossing the boundary. Older updaters can skip that release and lack its preflight. Keep writes paused through verification. A backup restore discards writes made after the backup.

### Local checks

The server suite passed 5,998 tests with 33 skipped across 376 passing files and 7 skipped files. Two earlier runs timed out while rebuilding a separate database in the comment lock suite. That suite now resets the isolated worker database. The concurrent transactions and lock deadlines are unchanged.

The other workspace suites passed, including database (130), web (2,161) and CLI (384 passed, one skipped). All 210 script tests passed. Build, type checks, token, wording and dead-code checks passed. Lint reported 15 warnings and no errors. These checks cover local packages and isolated restores. They do not certify every external database or a future published feature artifact.
