# Requested access implementation plan

Use the subagent-driven development workflow. The acceptance criteria are in the corresponding verifying-and-using-requested-access design.

- [ ] Reproduce the open retry-only attempt in the reconciliation tests. Change the shared retry state, owner-action projection and restart repair, then verify idempotence across two teams.
- [ ] Reproduce the hash-routed report read in browser evidence tests. Add trusted selected-resource and operation evidence, preserving exact account, service and run checks. Reject unrelated report data.
- [ ] Exercise a private bank from the connection UI. Reuse a named vault credential, pin a bank-specific endpoint, expose permitted MCP or REST reads and exercise the same path twice under team permissions.
- [ ] Bind explicitly required sources to work, verify research calls from the task and resume dependents independently. Exercise failure, delegation, permission and retry paths.
- [ ] Run checks, push the integrated changes, follow CI and release, then verify health and the live request transitions. Record actual blockers and distinguish verified access from pending work.
