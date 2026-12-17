# Flywheel rename and cutover

1. Rename workspace manifests, imports, lockfile, CLI, distribution metadata, update checks and release workflow. Build and install the actual archive in an empty npm environment.
2. Update the operator-facing identity, application-owned protocols, service configuration and agent runtime. Verify the web UI, agent tool handshake, and a clean database startup.
3. Publish updated catalog definitions as new catalog versions. Verify release digests, old organization imports and the new export format.
4. Rehearse the single-instance migration against a copy, retaining the role and table identities, migration journal, workspaces, browser data and external bank IDs.
5. After the public package is available, follow the [vm2 cutover and rollback procedure](../../../scripts/operations/flywheel-vm2.md). Verify both existing teams before reopening traffic.
