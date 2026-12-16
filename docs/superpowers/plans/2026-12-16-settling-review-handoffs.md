# Settle review handoffs

1. Add terminal replies to the agent’s request tool. Validate current owner, thread, attempt, owner message and gate in the write transaction. Test duplicate, forbidden and stale submissions.
2. Validate returned decisions against the source scope and subject in request-thread-authorship. Test discretionary and mandatory decisions for catalog and custom teams.
3. Bound recovery for each owner message using durable wake history. Cover restarts, concurrency, reassignment and escalation. Keep internal incidents out of the inbox.
4. Add a dry-run-first maintenance command for an operator who has identified the obsolete attempt and the separate real gate. Lock both, verify their current states, withdraw the obsolete source and retain its audit history.
5. Run server, tool and CLI tests. Verify the original case against vm2 through the inbox and source state.
