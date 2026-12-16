# Resolving connector requests after access works

**Proposed behavior.** When a person says “you should have access now,” Hindsight OS takes responsibility for checking. If the team can perform the requested operation on the requested resource, the original request closes, work can resume, and both Inbox and Connectors show the outcome. If the check finds a specific obstacle that the person can fix, the original conversation asks for that one action.

## Why the requests on vm2 survived

On the Substack team, the agent reported reading article data in Google Analytics and opening the subscriber dashboard. Its message said the access *tasks* had already closed. The organization still had four pending access-request rows. Two described the Analytics property and two described the coding-agent Hindsight bank. All had an answered conversation, no linked setup task and no recorded decision. The message supplied no evidence about either bank request. [Inbox conversation](https://two.hotsauce.omniproxy.com/c/my-organization/inbox?view=all&team=substack-team&item=01a27cde-5867-71a4-a8fb-ee04468cf4e7) · [Organization connectors](https://two.hotsauce.omniproxy.com/c/my-organization/connectors)

Three implementation details explain how that state persists in next.258.

- The access-request service excludes answered attempts from the inbox's pending list. The organization view returns access-request rows, and the Connectors component places every pending row under Needs attention. Those queries answer different questions about who owes the next action.
- The existing `verify_access` flow can already record a successful check, decide the request and publish the result in its thread. Its entry conditions require a structured target, a ready sign-in handoff, the owning agent and the original task context. A successful read using an account connected yesterday, from a new conversation about an old untargeted request, lacks that route to completion.
- When a request has no structured target, duplicate matching relies on stored account keys or labels. The two Analytics requests used different labels. One omitted even the service identity. Their wording suggests the same need but cannot establish an exact match for an automatic decision.

Implementation references at [the deployed access-request service](https://github.com/vectorize-io/hotsauce/blob/59c6916524bfb6c3d5ca59326b201a29a138049f/apps/server/src/services/access-requests.ts) and [the Connectors request list](https://github.com/vectorize-io/hotsauce/blob/59c6916524bfb6c3d5ca59326b201a29a138049f/apps/web/src/components/connectors/access-requests-list.tsx).

## One request owns the decision

Keep the existing access request as the authoritative record. Its lifecycle answers two questions separately: has this need been fulfilled, and who can move it forward now? Derive a single server projection for the request, its current attempt and verification work. Both screens consume it after applying their existing audience checks.

| Event | Next action | What the person sees |
|---|---|---|
| Access is missing and a person can grant it | Person connects an account, selects a resource or replies | One actionable inbox thread and a matching Connectors card linking to it |
| Person replies, finishes sign-in or asks for a recheck | Team verifies through the existing account | Inbox no longer requires action. Connectors shows “Team is checking access” outside Needs attention |
| Check proves the intended operation succeeds | Server fulfills the request and releases its dependents | The pending card disappears. The original thread shows a dated verification receipt |
| Check reaches the wrong account or lacks permission | Person takes the specific corrective action | Reopen the same thread with the observed resource and what is needed |
| Check times out or the worker restarts | Server retries the same check, with bounded backoff | Checking status persists. After retry exhaustion show the failed check and a retry action to its responsible operator |
| Owner declines or withdraws the need | Close with that disposition | Both surfaces show the decision in history. Dependent work receives the reason |

A question or an unsuccessful attempt can also be a reply. Route the reply to the team to answer or check. Only a supported transition can mark access fulfilled. Organization account health, effective team permissions and this request's history each retain their own meaning.

## Make verification reachable from ordinary work

1. Persist a verification assignment as part of the transaction accepting a reply or handoff. Reuse the current task/wakeup machinery and carry the request ID and attempt generation through retries. An authorized team agent responding in a different conversation can discover its team's outstanding requests and request a check by ID. The server dispatches it in the request's authorized context, including when the original task is closed or absent. The agent should never need the person to find an inbox URL.
2. Let verification start with an already authorized connector account, direct connection or saved browser identity. Reuse the existing sign-in verification path for new logins. Bind each check to the organization, team or private recipient, effective identity, current attempt, required capability and expected resource. Validate grants at execution and completion. Verification cannot grant access.
3. Accept a receipt from the actual read or authorized operation. Record the run/tool observation reference, account or browser identity, observed resource, capability and time. A successful login, a different property, an agent's prose or a completed task cannot prove resource access. For a read request, a successful read suffices. For write access use a permission probe or existing authorized operation receipt. Never publish or modify external content solely to test a permission.
4. In one transaction, lock and revalidate the request and attempt, record evidence, decide the request and settle its inbox attempt. Use the existing durable delivery path to wake dependent work and attach one receipt to the thread. A retried success returns the recorded result. Late checks cannot reverse a decline, fulfill a replacement attempt or reopen a verified request. A later loss of access starts a fresh incident with its own check.

## Prevent duplicate requests and repair old ones

For new requests, identify the need by organization, visibility and team scope, declared service, stable resource identifier and required operation. Include a particular account or provider when the need specifically requires it. Keep the credential used to prove access on the receipt. Where several authorized accounts could satisfy the need, selecting one should not create a second request. Serialize concurrent creation for the same need and attach each dependent task to the existing request. An account-wide request has its own explicit scope. Missing identity on an old request must never act as a wildcard.

On upgrade, inventory pending requests with answered threads, closed or missing tasks, duplicate identities, or missing verification work. Run reconciliation in resumable batches. Reuse a valid receipt only when it proves the same scope, resource and capability against a still-authorized identity. Otherwise schedule one verification. Preserve each historical thread and link exact duplicates to the canonical decision. Only one thread may request human action. For ambiguous old rows, the team first resolves the intended resource from the original request and authorized account inventory. If real ambiguity remains, ask one focused question in the existing thread.

**Vm2 acceptance case.** Recheck the Analytics requests against the actual property used to read the Substack articles. If both map to that property and reading succeeds, retire both pending cards with a shared receipt. Independently resolve which bank the two memory requests refer to and verify bank read access. Opening the subscriber dashboard settles neither bank request. The upgrade should produce an auditable disposition for each of the four rows without asking the owner to sign in again to a working account.

## When the requested service has no catalog entry

A request describes what the team needs to do. A connection is one reusable way to do it. Store the requested operation and resource independently of a catalog identity or connection ID. An optional binding records the means actually used. This lets a team satisfy a request using existing authorized access even when the organization has never installed a connector for the service.

For the coding bank, a reply naming the bank, the service address and an existing credential reference gives the agent a concrete next step. Resolve the reference using the team's effective permissions and try a scoped read of the named bank. Record the bank and the outcome of the read. A successful check can fulfill the request through that access path. If the bank is empty, a successful authorized response from that bank still counts. A reply containing only an explanation may instead answer an informational question. Record that disposition separately from verified access. If a necessary detail genuinely is missing, ask for that detail in the same thread. Keep secret values out of replies, receipts and logs.

The receipt should describe the demonstrated capability accurately. Reading a bank once proves read access at that time. It does not authorize installing an organization-wide integration, storing a new shared credential, writing memories, or granting another team access.

### Using an existing vault credential for a resource read

An administrator who has already stored an organization credential can declare the read it authorizes for an agent. Submit a binding to `POST /api/v1/companies/{companyId}/secret-bindings`. For example, a purchasing team could verify access to its supplier ledger with this binding. Replace the example agent ID, secret key, endpoint and field names with the values for that service.

```json
{
  "targetType": "agent",
  "targetId": "<agent UUID>",
  "key": "SUPPLIER_LEDGER_KEY",
  "configPath": "supplier.ledger",
  "resourceRead": {
    "serviceRef": "purchasing",
    "resourceId": "ledger-23",
    "url": "https://purchasing.example/ledgers/ledger-23",
    "resourceIdField": "ledger.id",
    "accountId": "branch-west",
    "accountIdField": "account.id",
    "auth": "bearer"
  }
}
```

The verifier sends a GET to the declared endpoint and compares the identifiers in its JSON response. The ledger can have zero entries and still demonstrate access. If the response identifies another ledger or account, the request stays open. A reference mentioned in a message needs an authorized binding before the server can use the credential.

### Custom connections in Organization → Connectors

Add “Add custom connection” alongside catalog browsing, and offer it from an unresolved request when there is no usable access path. The operator can link setup back to that request. Organization settings register the service and account. Team and agent tool views retain their existing permission roles.

**Start with the MCP endpoint.** Accept a Streamable HTTP endpoint and probe it from the server. Treat the entered URL as sensitive until the operator confirms it is public or selects “This URL contains a secret.” For a secret URL, vault the full value and display only the approved origin. Apply the same network destination policy to probes, discovery metadata, redirects and later calls. Allow self-hosted deployments to authorize a specific internal destination.

| Endpoint behavior | What the operator sees |
|---|---|
| Tool discovery succeeds anonymously | Show the available tools and “Continue without credentials.” Offer “Use credentials” for servers with additional protected tools. |
| Server advertises OAuth | Show “Sign in with [provider]” and the requested scopes. Discover metadata, use authorization code with PKCE, validate state and bind tokens to the intended resource. Reuse the connection's vault-backed OAuth store and refresh path. For providers requiring a pre-registered client, show the callback URL and ask for the client ID and, where required, client secret under advanced setup. |
| Service documentation supplies a token or key | Offer “Use an API key or token.” Choose a permitted vault reference or enter a secret once. Default to a bearer token. For a named API-key header, enter the documented header name. A bare 401 cannot determine that name. |
| Endpoint is unreachable, is not MCP, or needs an unsupported auth scheme | Show which step failed. Retry a network failure, correct the URL, or identify the unsupported scheme. Leave the original request with its current owner. |

Support the provider's advertised OAuth registration mechanism where the installed SDK supports it. Expose manual pre-registration as a fallback. Test discovery through both a challenge and well-known metadata, consent cancellation, expiration, refresh and reconnect. [MCP HTTP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

**Whose account will agents use?** Display the external account and credential owner before saving. For this release, installing a shared connection is an explicit organization-admin action. Label delegated credentials “Agents with access will act as this account.” Keep the credentials scoped to the connection ID so registering two accounts for the same server cannot overwrite either key. Organization setup discovers tools. Existing team and agent permissions govern each invocation. A personal-only credential cannot silently become a shared credential.

**Completion.** After setup, return to the original request and check the actual resource with the team's effective permissions. A public tool list and a successful OAuth callback can both precede a denied bank read. On insufficient scope, request additional consent only for the specific operation that needs it. Tool discovery never executes a write.

**Delivery order.** Ship reply-based verification and repair of existing requests first, then custom HTTP MCP setup. OpenAPI import is deferred. Acceptance cases include a bank read through existing authorized access, connecting a new MCP service to an existing request, two accounts on one endpoint, and a custom purchasing team whose authenticated account cannot read its requested supplier ledger.

## Verification before rollout

- Exercise reply, successful read, wrong resource, expired grant, declined request, worker restart and duplicate delivery through the normal server and UI entry points. Assert inbox action counts, Connectors attention counts, receipt count and exactly one continuation per dependent.
- Race two agents raising the same need and a late success against a decline. Repeat with different permissions on the same resource, two accounts with similar names and two private recipients. Assert independent decisions and no disclosure across scopes.
- Exercise a custom purchasing team reading a supplier ledger as well as the Substack case. Use declared operations and resource IDs across catalog and custom teams.
- Dry-run reconciliation on a copy of vm2, review the four proposed dispositions, then run twice. The second pass should produce no extra checks, cards, notifications or wakes. On rollout monitor aged requests by responsible party, checks with no runnable assignment, and verified requests still projected as actionable.
