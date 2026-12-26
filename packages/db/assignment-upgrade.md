# Assignment upgrade status, 26 December 2026

**Block rollout.** No published reader and writer covers both 0230 and 0232.
Keep the migration checks enabled.

## Release evidence

The upstream tag list ends at v0.1.0, which contains migration 0056.
The npm archive for @hindsightai/flywheel 0.1.1-next.312 ends at 0226.
Upstream develop at 068785a2e also ends at 0226.
The local origin lacks commit 509ac1fc7, which adds 0232 and 0233.
Only the local refactor branch contains that commit.

On the isolated test server, cutover_series ends at 0231.
The lifecycle_series trial ledger ends at 0233.
No production ledger was available for inspection.
Check the target ledger before deployment.
Stop if it already contains the old 0233.
Restore an isolated trial from the pre-0233 backup to repeat the conversion.
Never rerun the conversion against newer messages.
Drizzle stores the journal timestamp in created_at. It does not record the actual deployment time.

## Compatibility requirements

- 0230 supplies record for an omitted return mode. It rejects explicit null.
  The prior writer can remove a parent or delete the parent task.
  Either action can leave a parent return without a parent and trigger SQLSTATE 23514.
  The compatibility release must guard both writes on the expanded schema.
  Follow [the delegation upgrade](../../engineering/delegation-upgrade.md) before enabling the new writer.
- 0231 drops its own session helper. Version 0.1.1-next.312 never uses that helper.
  Keep the drop. The migrator reuses sessions, and the same session can repeat the backfill.
- 0232 introduces assignment_direction and a unique index for dispositions.
  The previous thread and run readers expose that label to a schema that rejects it.
  The compatibility release must accept the label and omit disposition writes.
- 0233 converts only historical answers. Stop writers during conversion.
  Rehearse from a backup with active reviews and compare revision bytes, approved pins and holds.
- 0234 adds nullable assignment_action. Older inserts leave it null.

Release the compatibility change separately on the previous schema.
Verify its actual package against both schemas before recording that version on 0230 and 0232.
Run both migration checks. Verify the release records the new rollback boundary in flywheel.contractSince.
