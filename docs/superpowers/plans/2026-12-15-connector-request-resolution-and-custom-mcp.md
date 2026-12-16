# Connector request resolution and custom HTTP MCP implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close an access request when the team demonstrates the requested capability, including when access already exists. Let an organization register its own HTTP MCP servers and use them to fulfill the same requests.

**Architecture:** Deliver two independently releasable milestones. A makes the existing access request authoritative across Inbox, Connectors and agent work. B registers custom services in the existing tool application, connection, vault and permission models, then hands outstanding requests back to A for verification.

**Tech Stack:** TypeScript, Zod, PostgreSQL/Drizzle, Hono, the installed MCP SDK, React/Next.js, Vitest, Jest and Playwright.

**Spec:** [Resolving connector requests after access works](../specs/2026-12-15-connector-request-resolution.md). Code baseline is develop commit `59c69165`. Recheck the current migration head before generating any migration.

## Global constraints

- Use the same models for catalog teams and custom teams. Derive behavior from resource, operation, scope and permissions.
- Keep existing request IDs, inbox links, decisions, grants and sign-in callbacks usable during upgrade. Use additive schema changes and keep old payloads readable.
- Verification uses the team's existing authority. Never execute an external mutation merely to demonstrate permission. Export no secrets in receipts, diagnostics, URLs returned to the UI or audit events.
- Scope is reply-based verification and Streamable HTTP MCP setup. OpenAPI import is deferred.

## Review focus

1. A reply can be a question or a report of failure. Answering a person does not establish access (A2–A3).
2. Two people can ask privately for the same resource, and read and write are different needs (A1).
3. A successful check may arrive after a decline, account revocation or restart (A2–A3).
4. An OAuth callback, redirect or token-bearing URL can target the wrong account or origin (B1–B2).
5. Tool discovery can succeed while the account still cannot read the requested resource (B3).

## File and test map

- **Request contract and persistence.** Extend `packages/shared/src/api/access-requests.ts`, `packages/db/src/schema.ts`, generated migrations, and `apps/server/src/repos/access-requests.ts`. Keep request transition logic in `apps/server/src/services/access-requests.ts`. Add focused modules beside it for verification and reconciliation.
- **Request delivery and views.** Integrate with `apps/server/src/services/mailbox.ts`, existing request-thread commands and wake delivery, `apps/server/src/routes/access-requests.ts`, and `packages/agent-mcp/src/catalog.ts`. Update `apps/web/src/components/connectors/access-requests-list.tsx` and its API hook. Use the existing server projections for inbox counts.
- **Custom service setup.** Extend `packages/shared/src/api/connectors.ts` and `apps/server/src/routes/connectors.ts`. Add `apps/server/src/services/custom-mcp.ts`; reuse `connector-direct.ts`, `aggregator-oauth.ts`, `tool-connections.ts` and `apps/server/src/mcp/client.ts`. Add a custom setup dialog beside `apps/web/src/components/connectors/connectors-page.tsx`.
- Run commands below from the repository root. Use a disposable PostgreSQL database for server and migration suites. Each task starts by running its new assertions against the previous implementation, then reruns the same suite before committing.

## Milestone A — resolve existing access requests

### A1. Give each actionable need one identity and retain all dependents

- [ ] In `apps/server/test/routes/access-requests.test.ts`, race two creates for the same organization, team, visible audience, service, resource and operation. Assert one active request, two distinct dependent task links and one user prompt. Change the private recipient, operation, resource or explicitly required account and assert separate requests. Two legacy labels with missing resource IDs must stay distinct.
- [ ] Run `pnpm --filter @hindsight-os/server exec vitest run test/routes/access-requests.test.ts`. Confirm the new identity or dependent assertions fail.
- [ ] Introduce shared `AccessNeed` fields for service reference, resource scope (account-wide or exact resource ID), operation and optional required account. Keep the actual credential used for the read on its receipt. In the repository implement `findOrCreateAccessNeed(tx, scope, need, dependentTaskId)` under the organization lock, with uniqueness for active, fully identified needs and idempotent dependent links. Preserve the existing path for unclassified historical requests. Extend portability inventory for new state.
- [ ] Run the route suite, `pnpm --filter @hindsight-os/db test`, and `node --test scripts/check-migrations.test.mjs`. Verify seeded old rows retain their identifiers and dispositions. Commit the request identity and migration.

### A2. Hand an answered request to a responsible verifier

- [ ] In the access-request and mailbox suites, reply “you should have access now” to a request with a closed source task, then repeat with no source task. Assert one durable assignment, the correct team/private audience and no further owner action. Submit the same reply twice and restart the worker before delivery. Assert exactly one runnable check. A question must reach the agent with its context and leave access unverified.
- [ ] Run `pnpm --filter @hindsight-os/server exec vitest run test/routes/access-requests.test.ts test/services/mailbox.test.ts` and confirm the missing assignment.
- [ ] Add `queueAccessCheck(tx, requestId, attemptId, cause)` in the verification module. Persist the assignment and its durable wake in the same transaction as acceptance of the reply, completed sign-in or explicit recheck. Reuse live authorized work where appropriate. When the original work is closed or absent, create a scoped verification assignment. Use request plus attempt generation as its idempotency key. Honor stopped teams, withdrawn needs and private visibility. Revalidate before dispatch.
- [ ] Expose scoped outstanding-request lookup and recheck by ID to the agent through the existing agent API and tool catalog. A new conversation can ask the server to dispatch the check without acquiring the original private thread's authority. Route a purely informational answer back to its thread with a distinct outcome. Use the existing retry policy for transient errors and give the responsible operator one retry action after exhaustion.
- [ ] Rerun both suites with restart, retry exhaustion and cross-team lookup cases. Commit the handoff.

### A3. Decide from evidence and make Inbox and Connectors agree

- [ ] Add tests for an authorized empty-bank read, wrong property, a login with no resource read, revoked permission, stale generation, a decline racing success, and two deliveries of the same success. Assert one receipt in the original conversation and one continuation for each dependent.
- [ ] Run the A2 command plus `pnpm --filter @hindsight-os/web test --runInBand test/components/connectors/access-requests-list.test.tsx`. Confirm the stale-card and receipt cases fail.
- [ ] Implement `finishAccessCheck(tx, assignmentId, observationRef)`. Resolve an actual run/tool observation and check its identity, scope, operation, target, freshness and current grants. Support existing authorized MCP, direct or browser access and an authorized read using a vault reference without registering a new connector. For a write need accept a permission probe or existing authorized operation receipt. Preserve the current sign-in verifier as an entry point to this transition.
- [ ] In the same transaction record the outcome, settle the attempt, enqueue dependent continuations and publish one receipt through durable delivery. A mismatch opens one corrective action in the original thread. A stale result has no effect on a newer decision.
- [ ] Implement one server projection, `accessRequestAttention(request, attempt, assignment)`, returning responsibility and disposition. Both the inbox action query and the connector cards consume it with their existing audience restrictions. Test that “Team is checking access” contributes zero owner actions and a mismatch contributes one. Keep unrelated account-health warnings visible. Rerun both suites and commit.

### A4. Repair pending records and release milestone A

- [ ] In new `apps/server/test/services/access-request-reconciliation.test.ts`, recreate the two differently named Analytics asks and two bank asks from vm2. Add a custom purchasing team requiring ledger read access. Assert distinct groups, preservation of all historical threads, and zero additional prompts, checks or wakes on a second pass.
- [ ] Run `pnpm --filter @hindsight-os/server exec vitest run test/services/access-request-reconciliation.test.ts` and confirm the pre-repair fixture remains stuck.
- [ ] Implement `reconcileAccessRequests(companyId, {dryRun, cursor, limit})` in `apps/server/src/services/access-request-reconciliation.ts`. Report each ID, reason and proposed action. Automatically attach only exact matches or valid, authorized receipts. For ambiguous records, send one scoped assignment to resolve identity from prior replies and authorized inventory. Persist the cursor on apply; resume after interruption. Wire apply to existing startup maintenance after migrations. Dry-run makes zero writes.
- [ ] Rehearse on a disposable populated copy. Compare counts before/after, interrupt and resume, then run again. Verify no sign-in prompt for an already readable bank, and no Analytics receipt fulfills a bank request. Run A1–A3 suites, commit and release through normal CI. Check the four vm2 IDs individually at authorized rollout.

## Milestone B — register custom HTTP MCP connections

### B1. Discover an endpoint and register a connection with explicit credentials

- [ ] Add `apps/server/test/routes/custom-mcp.test.ts` with controlled HTTP MCP fixtures for anonymous discovery, a bare 401, a bearer token, a named key header and a secret URL. Assert same-origin secret use, redacted diagnostics, independent secrets for two accounts on one endpoint, and no tool invocation or grant on discovery.
- [ ] Run `pnpm --filter @hindsight-os/server exec vitest run test/routes/custom-mcp.test.ts test/mcp/client.test.ts` and confirm the missing setup route.
- [ ] Implement admin-only draft/probe/save under the organization connector routes. Probe returns one of tools discovered, OAuth offered, credentials required, unsupported scheme, or connection failed. Support explicit key entry even for anonymously discoverable services. Use per-connection vault bindings or a permitted shareable vault reference. Store only the reviewed origin for a secret URL. Enforce destination policy on DNS resolution, redirects, metadata and subsequent calls; cover an explicitly authorized internal service and a disallowed redirect. Delete expired drafts and their temporary credentials.
- [ ] Save the reviewed application/connection through the existing tool inventory service. Respect selected operations and keep new or changed operations subject to current permission policy on refresh. Rerun B1 plus `test/routes/tool-connections.test.ts` and commit.

### B2. Sign in to servers that advertise OAuth

- [ ] Extend B1 fixtures with challenge and well-known discovery, pre-registered client details, supported SDK registration, denied consent, wrong or replayed state, insufficient scope, expired tokens and reconnect. Verify same-server accounts cannot exchange tokens or callbacks.
- [ ] Run the custom MCP suite and `test/routes/connector-direct.test.ts` together. Confirm the custom draft cannot yet complete sign-in.
- [ ] Reuse the installed SDK OAuth provider and existing vault-backed callback/refresh machinery. Bind the expiring attempt to organization, initiating administrator, connection, resource and redirect URI. Use authorization code with PKCE. Expose the callback URL and advanced client ID/secret fields when pre-registration is required. Report unsupported registration clearly. Request additional consent only for the challenged operation. Cancellation leaves the draft retryable and the access request unfulfilled.
- [ ] Rerun the two suites, including loss of permission during sign-in. Check logs, list responses and callback errors contain no credential values. Commit.

### B3. Finish setup from either Organization Connectors or an outstanding request

- [ ] Add `apps/web/test/components/connectors/custom-mcp-dialog.test.tsx` and `apps/web/e2e/custom-mcp.spec.ts`. Cover URL-first setup, anonymous preview, manual key/header, secret URL, provider sign-in, advanced registration, retry, and cancel. Assert the preview identifies the credential owner and shared account before saving. A personal-only credential cannot be shared silently.
- [ ] Run `pnpm --filter @hindsight-os/web test --runInBand test/components/connectors/custom-mcp-dialog.test.tsx`. Confirm no setup entry point exists.
- [ ] Add “Add custom connection” to Organization Connectors and link to the same dialog from an eligible request. Preserve its request ID and attempt across OAuth. Show discovered tools and explicit account confirmation. On save, display the installed account through the existing service list and dispatch A2 against the original need. If that attempt has since closed, keep the authorized installation and skip the stale handoff.
- [ ] Run the web suite and the new Playwright flow using the repository e2e harness with a controlled MCP server. Verify team and agent permission views through their normal entry points. Prove the bank read closes its request and the custom supplier account that lists tools but cannot read the ledger reopens its original thread. Commit.
- [ ] On the integrated candidate run `pnpm check` and `HOS_HINDSIGHT_MODE=fake pnpm e2e` against disposable data. At authorized deployment verify CI and release for the exact commit, inspect connector and inbox action counts, and verify repair metrics for aged requests, stranded verification assignments and completed requests still marked actionable.
