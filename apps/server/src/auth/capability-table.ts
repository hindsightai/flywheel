import type { Capability } from "@hindsight-os/shared";

/**
 * Which capability each company-scoped write needs.
 *
 * A table rather than a call in each of forty route modules, for one reason: a route module can forget. The
 * middleware that reads this refuses any company-scoped write it cannot find here, and `capability-table.test.ts`
 * asserts the table's keys equal the mutating company routes in the OpenAPI document exactly — so adding a
 * route without deciding who may call it fails the suite rather than shipping an open door.
 *
 * Reads are not in here. Every `GET` under a company needs `company:read` and nothing finer, because a role
 * that can see the company can see all of it; confidentiality below company level is not a thing this product
 * has (`who-may-do-what.md` scenario 6 records that as a known gap, not as something W1 invents).
 *
 * Paths are written without the `/api/v1/companies/{companyId}/` prefix, exactly as the OpenAPI document
 * spells the rest, braces and all.
 */
/**
 * The company row itself, written as a path so it sits in the same table as everything under it.
 *
 * `PATCH /companies/{id}` and `DELETE /companies/{id}` reach the same guard as `…/{id}/tasks`, because the
 * middleware is mounted on `/companies/:companyId/*` and `*` matches an empty rest. They are the two sharpest
 * writes in the product — renaming a company and destroying one — so they are named here rather than skipped.
 */
export const COMPANY_ITSELF = ".";

export const ROUTE_CAPABILITIES: readonly (readonly [method: string, path: string, capability: Capability])[] = [
  /**
   * P10b D7: answering an agent's ask for an *account*. `tools:configure` and not `secrets:write`: nothing here is
   * a credential — the decision binds a `tool_connections` row to the ask, which is the same hand that made the
   * connection in the first place.
   */
  ["POST", "access-requests/{id}/decide", "tools:configure"],
  /**
   * "Sign in once": the same capability as the decision, because it does the same kind of thing. It opens the
   * company's browser if there is none and makes a saved login, which is connecting a tool by another door.
   */
  ["POST", "access-requests/{id}/sign-in", "tools:configure"],
  /**
   * "Let it read the web": `agents:configure`, because that is what it changes. The capability's own comment names
   * the web-access switch as one of the decisions it covers, and this answer flips that switch on one agent. The
   * ask closing is the smaller half of what happens.
   */
  ["POST", "access-requests/{id}/allow-web", "agents:configure"],
  ["PATCH", COMPANY_ITSELF, "company:configure"],
  ["DELETE", COMPANY_ITSELF, "company:delete"],
  ["POST", "agents", "agents:hire"],
  ["PATCH", "agents/{id}", "agents:configure"],
  ["POST", "agents/{id}/api-keys", "agents:configure"],
  ["DELETE", "agents/{id}/api-keys/{keyId}", "agents:configure"],
  ["POST", "agents/{id}/approve", "agents:hire"],
  ["POST", "agents/{id}/clear-error", "agents:run"],
  ["POST", "agents/{id}/decline", "agents:hire"],
  ["POST", "agents/{id}/pause", "agents:run"],
  ["POST", "agents/{id}/resume", "agents:run"],
  ["POST", "agents/{id}/retire", "agents:run"],
  ["POST", "agents/{id}/test-environment", "agents:run"],
  ["PATCH", "agents/{id}/trust", "agents:configure"],
  ["POST", "agents/{id}/wakeup", "agents:run"],
  ["DELETE", "aggregators/{provider}", "connections:configure"],
  ["PUT", "aggregators/{provider}", "connections:configure"],
  ["POST", "aggregators/{provider}/check", "connections:configure"],
  ["POST", "aggregators/{provider}/oauth/start", "connections:configure"],
  ["POST", "approvals", "tasks:write"],
  ["POST", "approvals/{id}/approve", "approvals:decide"],
  ["POST", "approvals/{id}/comments", "tasks:write"],
  ["POST", "approvals/{id}/reject", "approvals:decide"],
  ["POST", "approvals/{id}/request-revision", "approvals:decide"],
  ["POST", "approvals/{id}/tasks", "tasks:write"],
  ["DELETE", "approvals/{id}/tasks/{taskId}", "tasks:write"],
  ["POST", "budget-incidents/{id}/resolve", "budgets:configure"],
  /**
   * P2: a team and a business function are both `agents:hire`.
   *
   * The same hand that hires. Making a team, putting agents in it, and standing up a function with its traits,
   * its types and its promise are the acts of picking a solution, and picking a solution hires a roster. The
   * work inside a function is still `tasks:write`, because a work item is a case.
   */
  /**
   * P3: writing one reading is `tasks:write`.
   *
   * A fact is the output of work, like an artifact and like a status card, and both of those are `tasks:write`.
   * It is not `company:configure`: a reading changes nothing about what the company is. It is not
   * `budgets:configure`, which `cost-events` has because money is the thing that table guards.
   *
   * The route itself admits only an agent. No web form writes a fact, so a person with this capability still
   * gets 401 from the route. The entry is here because the table is an allowlist of every company-scoped
   * write, and a write with no entry is refused with a sentence about this file rather than about the request.
   */
  ["POST", "facts", "tasks:write"],
  ["POST", "business-functions", "agents:hire"],
  ["PATCH", "business-functions/{id}", "agents:hire"],
  ["POST", "business-functions/{id}/deliverable-types", "agents:hire"],
  /**
   * P5.2: moving a stop is `approvals:decide`.
   *
   * The same hand that approves decides how often it is asked. The Boss moved governance out of scope on
   * 2026-10-28, so there are no roles here: any signed-in user with this claim is the person a stop waits for.
   * No agent holds the claim, so no agent moves a stop.
   */
  ["PUT", "business-functions/{id}/stops/{actKey}", "approvals:decide"],
  /**
   * P5.3: answering the offer to loosen a stop is `approvals:decide`.
   *
   * The same claim as moving a stop by hand, because the answer moves the same setting. No agent holds the claim,
   * so no agent answers an offer the product makes to a person.
   */
  ["POST", "business-functions/{id}/stops/{actKey}/offer", "approvals:decide"],
  /**
   * Rules: a person creates, changes, drops and accepts a rule with `approvals:decide`.
   *
   * Rules take the place of stops, so they take the claim that moves a stop. No agent holds the claim, and the
   * agent surface refuses an agent key on these routes before this table is read.
   */
  ["POST", "rules", "approvals:decide"],
  ["PATCH", "rules/{id}", "approvals:decide"],
  ["POST", "rules/{id}/drop", "approvals:decide"],
  ["POST", "rules/{id}/accept", "approvals:decide"],
  // The company's browser egress is a company setting with its address in the vault: the same hand as PATCH company.
  ["PUT", "browser-egress", "company:configure"],
  ["PUT", "budgets", "budgets:configure"],
  ["POST", "chat/endpoints/discord/install", "connections:configure"],
  ["POST", "chat/endpoints/email/install", "connections:configure"],
  ["POST", "chat/endpoints/github/install", "connections:configure"],
  ["POST", "chat/endpoints/slack/install", "connections:configure"],
  ["POST", "chat/endpoints/teams/install", "connections:configure"],
  ["POST", "chat/endpoints/telegram/install", "connections:configure"],
  ["PATCH", "chat/endpoints/{id}", "connections:configure"],
  ["POST", "chat/endpoints/{id}/identity-links", "connections:configure"],
  ["DELETE", "comments/{id}", "tasks:write"],
  ["PATCH", "comments/{id}", "tasks:write"],
  ["POST", "comments/{id}/reaction", "tasks:write"],
  ["POST", "connectors/apps/sync", "connections:configure"],
  ["POST", "connectors/{identity}/connect", "connections:configure"],
  ["POST", "cost-events", "budgets:configure"],
  /**
   * Decisions: raising one is work, answering one is authority, and the policy behind them is configuration.
   *
   * `decisions:answer` covers deciding, dismissing, cancelling and the filing that goes with it — archiving a
   * finished question, putting one in a queue by hand, applying the retention proposal. Those are all the same
   * decision: "I run this queue." What the queues *are*, how long answers stay, and which harness writes the
   * summary are `company:configure`, because they change the shape of the place rather than the state of one
   * question. Triage is `company:read`: snoozing is per person and changes nothing anybody else sees.
   */
  ["POST", "decision-examples", "decisions:answer"],
  ["PATCH", "decision-examples/{id}", "decisions:answer"],
  /** Deleting one removes the company's record of how it decides, which is not the same act as writing one. */
  ["DELETE", "decision-examples/{id}", "company:configure"],
  ["POST", "decision-queues", "company:configure"],
  ["PATCH", "decision-queues/{key}", "company:configure"],
  ["DELETE", "decision-queues/{key}", "company:configure"],
  ["POST", "decision-queues/{key}/reseed", "company:configure"],
  ["PUT", "decision-queues/{key}/items/{id}", "decisions:answer"],
  ["DELETE", "decision-queues/{key}/items/{id}", "decisions:answer"],
  ["POST", "decisions", "tasks:write"],
  ["POST", "decisions/bundle-decide", "decisions:answer"],
  ["POST", "decisions/{id}/archive", "decisions:answer"],
  ["DELETE", "decisions/{id}/archive", "decisions:answer"],
  ["POST", "decisions/{id}/cancel", "decisions:answer"],
  ["POST", "decisions/{id}/decide", "decisions:answer"],
  ["POST", "decisions/{id}/dismiss", "decisions:answer"],
  ["PUT", "decisions/{id}/triage", "company:read"],
  ["PUT", "decisions-model", "company:configure"],
  /** A POST that reads: it asks the adapter whether it is configured and writes nothing. */
  ["POST", "decisions-model/test", "company:read"],
  ["PATCH", "decisions-retention", "company:configure"],
  ["POST", "decisions-retention/archive", "decisions:answer"],
  ["POST", "documents", "tasks:write"],
  ["DELETE", "documents/{id}", "tasks:write"],
  ["PATCH", "documents/{id}", "tasks:write"],
  ["PUT", "documents/{id}", "tasks:write"],
  ["POST", "environment-leases/{id}/release", "runs:control"],
  ["POST", "environments", "company:configure"],
  ["POST", "environments/probe-config", "company:configure"],
  ["DELETE", "environments/{id}", "company:configure"],
  ["PATCH", "environments/{id}", "company:configure"],
  ["POST", "environments/{id}/probe", "company:configure"],
  ["POST", "interactions/{id}/accept", "decisions:answer"],
  ["POST", "interactions/{id}/reject", "decisions:answer"],
  ["POST", "interactions/{id}/respond", "decisions:answer"],
  ["POST", "interactions/{id}/verdicts", "decisions:answer"],
  ["POST", "invites", "members:invite"],
  ["POST", "join-requests/{requestId}/approve", "members:manage"],
  ["POST", "join-requests/{requestId}/reject", "members:manage"],
  ["PATCH", "members/{userId}", "members:manage"],
  ["POST", "members/{userId}/archive", "members:manage"],
  ["PATCH", "members/{userId}/grants", "grants:manage"],
  /**
   * P6b W3. Every one of these changes what *this person* sees, not what the company is, so they need only
   * the capability that lets them see it at all. A viewer who could not tidy their own inbox would have an
   * inbox they cannot use.
   */
  ["POST", "tasks/{id}/inbox-archive", "company:read"],
  ["DELETE", "tasks/{id}/inbox-archive", "company:read"],
  ["DELETE", "tasks/{id}/dismiss", "company:read"],
  ["PUT", "users/me/inbox-agent-policy", "company:read"],
  ["PUT", "resource-memberships/me/{resourceKind}/{resourceId}", "company:read"],
  // P6b W4. Labels and folders are how the company files its work, so they move with the work itself; an
  // upload is a write to the company's own storage and needs the same.
  ["POST", "labels", "tasks:write"],
  ["DELETE", "labels/{labelId}", "tasks:write"],
  ["PUT", "tasks/{id}/labels", "tasks:write"],
  ["POST", "assets", "tasks:write"],
  ["POST", "tasks/{id}/attachments", "tasks:write"],
  // Browsers: watching is reading; a presence ping keeps a browser open and starts nothing; the three controls act on the task.
  ["POST", "tasks/{id}/browsers/{browserId}/presence", "company:read"],
  ["POST", "tasks/{id}/browsers/{browserId}/control", "tasks:write"],
  ["POST", "tasks/{id}/browsers/{browserId}/viewport", "tasks:write"],
  ["POST", "tasks/{id}/browsers/{browserId}/input", "tasks:write"],
  /** The address bar: the same hand as the mouse and keyboard that are already replayed in that browser. */
  ["POST", "tasks/{id}/browsers/{browserId}/navigate", "tasks:write"],
  ["POST", "tasks/{id}/browsers/{browserId}/save-login", "tasks:write"],
  ["DELETE", "tasks/{id}/attachments/{attachmentId}", "tasks:write"],
  ["POST", "folders", "tasks:write"],
  ["PATCH", "folders/{id}", "tasks:write"],
  ["DELETE", "folders/{id}", "tasks:write"],
  ["POST", "folders/items/move", "tasks:write"],
  // P6b W5. A note on the company feed is a contribution, like a comment.
  ["POST", "timeline/notes", "tasks:write"],
  // P6b W6. An artifact is the output of work, so recording and removing one goes with the work.
  ["POST", "artifacts", "tasks:write"],
  ["DELETE", "artifacts/{id}", "tasks:write"],
  // P6b W7. Opening a conversation makes a task, so it needs what making a task needs.
  ["POST", "chats/{agentRef}", "tasks:write"],
  ["POST", "board-chat", "tasks:write"],
  // P6b W8. A status card is a view of the work and a summary is written about it; both go with the work.
  ["POST", "status-cards", "tasks:write"],
  ["PATCH", "status-cards/{id}", "tasks:write"],
  ["DELETE", "status-cards/{id}", "tasks:write"],
  ["POST", "status-cards/{id}/refresh", "tasks:write"],
  ["PUT", "status-cards/{id}/summary", "tasks:write"],
  ["PUT", "summaries/{scopeKind}/{scopeId}/{slotKey}", "tasks:write"],
    /**
   * Routines: writing one is work, and the clock behind it is configuration.
   *
   * `tasks:write` covers the definition and pressing Run now — a routine is a standing instruction about
   * work, and somebody who may create tasks may write one. The triggers are `company:configure`, because a
   * schedule and a public address are standing configuration of the instance rather than a piece of work:
   * a public trigger in particular is an unauthenticated door into this company, and minting one is not the
   * same decision as writing down what should happen daily.
   */
  /** Threads on a document are work about work: the same authority as writing the document they hang off. */
  ["POST", "documents/{id}/annotations", "tasks:write"],
  ["PATCH", "documents/{id}/annotations/{annotationId}", "tasks:write"],
  ["DELETE", "documents/{id}/annotations/{annotationId}", "tasks:write"],
  ["POST", "documents/{id}/annotations/{annotationId}/comments", "tasks:write"],
  /**
   * Cases and pipelines: filing and working a case is work; the pipeline's shape is configuration.
   *
   * A pipeline's stages, its transition graph and its intake form decide how every case routes, so they are
   * `company:configure` — changing them changes what happens to work nobody has looked at yet. Everything
   * about an individual case is `tasks:write`, because a case is a piece of work: filing one, claiming it,
   * moving it along an edge somebody already drew, and resolving it.
   */
  ["POST", "pipelines", "company:configure"],
  ["PATCH", "pipelines/{id}", "company:configure"],
  ["DELETE", "pipelines/{id}", "company:configure"],
  ["POST", "pipelines/{id}/stages", "company:configure"],
  ["PATCH", "pipelines/{id}/stages/{stageId}", "company:configure"],
  ["DELETE", "pipelines/{id}/stages/{stageId}", "company:configure"],
  ["PUT", "pipelines/{id}/transitions", "company:configure"],
  ["POST", "pipelines/{id}/cases", "tasks:write"],
  ["POST", "pipelines/{id}/cases/batch", "tasks:write"],
  ["POST", "cases", "tasks:write"],
  ["PATCH", "cases/{id}", "tasks:write"],
  ["DELETE", "cases/{id}", "tasks:write"],
  ["POST", "cases/{id}/claim", "tasks:write"],
  ["POST", "cases/{id}/release", "tasks:write"],
  ["POST", "cases/{id}/transition", "tasks:write"],
  ["POST", "cases/{id}/resolve", "tasks:write"],
  /**
   * P2: answering a work item needs `decisions:answer`.
   *
   * Every other write on a case is `tasks:write`, because a case is a piece of work. This write is the answer
   * to a question the team put to a person. The table already gives that act `decisions:answer`, for an
   * interaction's answer and for a decision's. The answer also decides what the function does next, which is
   * the authority `decisions:answer` names: "I run this queue."
   */
  ["POST", "cases/{id}/answer", "decisions:answer"],
  ["POST", "cases/{id}/reopen", "tasks:write"],
  ["POST", "cases/{id}/notes", "tasks:write"],
  ["POST", "cases/{id}/blockers", "tasks:write"],
  ["DELETE", "cases/{id}/blockers/{blockerId}", "tasks:write"],
  ["PUT", "cases/{id}/labels", "tasks:write"],
  ["PUT", "cases/{id}/tasks", "tasks:write"],
  ["DELETE", "cases/{id}/tasks/{taskId}", "tasks:write"],
  /** Re-running an automation makes a task, which is the same authority as making one by hand. */
  ["POST", "cases/{id}/automation/rerun", "tasks:write"],
  ["POST", "cases/{id}/automation/{executionId}/retry", "tasks:write"],
  /**
   * Skills: the company's doctrine. Writing, installing and giving a skill to agents is `agents:configure`
   * — it changes what every agent that has it will do, which is the same decision as changing an agent's
   * permissions. A source is a door into the instance's disk and `company:configure`. Stars, comments and
   * test inputs are the reader's own and `company:read`; a test run makes a task and is `tasks:write`.
   */
  ["POST", "skills", "agents:configure"],
  ["POST", "skills/install", "agents:configure"],
  ["POST", "skills/install-catalog", "agents:configure"],
  ["PUT", "skills/{id}", "agents:configure"],
  ["PATCH", "skills/{id}", "agents:configure"],
  ["DELETE", "skills/{id}", "agents:configure"],
  ["POST", "skills/{id}/rename", "agents:configure"],
  ["POST", "skills/{id}/fork", "agents:configure"],
  ["POST", "skills/{id}/versions/{n}/reset", "agents:configure"],
  ["POST", "skills/{id}/install-update", "agents:configure"],
  ["PUT", "skills/{id}/agents", "agents:configure"],
  ["PUT", "skills/{id}/star", "company:read"],
  ["DELETE", "skills/{id}/star", "company:read"],
  ["POST", "skills/{id}/comments", "company:read"],
  ["DELETE", "skills/{id}/comments/{commentId}", "company:read"],
  ["POST", "skills/{id}/test-inputs", "company:read"],
  ["PUT", "skills/{id}/test-inputs/{inputId}", "company:read"],
  ["DELETE", "skills/{id}/test-inputs/{inputId}", "company:read"],
  ["POST", "skills/{id}/test-runs", "tasks:write"],
  ["POST", "skills/{id}/test-runs/{testRunId}/cancel", "tasks:write"],
  ["DELETE", "skills/{id}/test-runs/{testRunId}", "tasks:write"],
  ["PUT", "skill-policy", "company:configure"],
  ["DELETE", "skill-policy", "company:configure"],
  ["POST", "skill-sources", "company:configure"],
  ["PATCH", "skill-sources/{sourceId}", "company:configure"],
  ["DELETE", "skill-sources/{sourceId}", "company:configure"],
  ["POST", "skill-sources/{sourceId}/refresh", "company:configure"],
  ["POST", "routines", "tasks:write"],
  ["PATCH", "routines/{id}", "tasks:write"],
  ["DELETE", "routines/{id}", "tasks:write"],
  ["POST", "routines/{id}/revisions/{n}/restore", "tasks:write"],
  ["POST", "routines/{id}/run", "tasks:write"],
  ["POST", "routines/{id}/triggers", "company:configure"],
  ["PATCH", "routines/{id}/triggers/{triggerId}", "company:configure"],
  ["DELETE", "routines/{id}/triggers/{triggerId}", "company:configure"],
  ["POST", "routines/{id}/triggers/{triggerId}/rotate-secret", "company:configure"],
  /** A test fire writes no task; it proves an address and a secret, which is a read of the configuration. */
  ["POST", "routines/{id}/triggers/{triggerId}/test", "company:read"],
["POST", "projects", "projects:write"],
  ["PATCH", "projects/{id}", "projects:write"],
  ["POST", "teams", "agents:hire"],
  ["PATCH", "teams/{id}", "agents:hire"],
  /**
   * P2: picking a solution is `agents:hire`, and it is the sharpest write in the table.
   *
   * One call makes a team, a business function, six agents, eight routines, four documents and seven work
   * items. The capability is the one that hires, because hiring a roster is the biggest part of what it does.
   */
  ["POST", "solutions/{key}/instantiate", "agents:hire"],
  /**
   * Plugins: turning one on for the company, its config and pressing Run now are the company's configuration.
   * The bridge is the plugin's own page talking to its own worker and is open to anybody who can see the
   * company; what the plugin does with it is the plugin's, gated by the capabilities it declared.
   */
  /** P6b W14: an export reads the whole company and an import writes it; both are configuration, not reading. */
  ["POST", "exports/preview", "company:configure"],
  ["POST", "exports", "company:configure"],
  ["POST", "imports/preview", "company:configure"],
  ["POST", "imports/apply", "company:configure"],
  ["POST", "plugins/{pluginKey}/enable", "company:configure"],
  ["POST", "plugins/{pluginKey}/disable", "company:configure"],
  ["PUT", "plugins/{pluginKey}/config", "company:configure"],
  ["POST", "plugins/{pluginKey}/config/test", "company:configure"],
  ["POST", "plugins/{pluginKey}/jobs/{jobKey}/run", "company:configure"],
  ["POST", "plugins/{pluginKey}/bridge/data", "company:read"],
  ["POST", "plugins/{pluginKey}/bridge/action", "company:read"],
  ["POST", "promotions/{id}/decide", "approvals:decide"],
  ["DELETE", "public-mcp/connections/{id}", "connections:configure"],
  ["DELETE", "public-mcp/subscriptions/{id}", "connections:configure"],
  ["DELETE", "queued-comments/{id}", "tasks:write"],
  ["DELETE", "relations/{id}", "tasks:write"],
  ["POST", "runs/{id}/cancel", "runs:control"],
  ["POST", "runs/{id}/retry-now", "runs:control"],
  ["POST", "runs/{id}/watchdog-decisions", "runs:control"],
  ["POST", "secret-bindings", "secrets:write"],
  ["DELETE", "secret-bindings/{id}", "secrets:write"],
  ["POST", "secret-proposals/{id}/approve", "secrets:write"],
  ["POST", "secret-proposals/{id}/reject", "secrets:write"],
  ["DELETE", "secrets/{key}", "secrets:write"],
  ["PUT", "secrets/{key}", "secrets:write"],
  ["POST", "secrets/{key}/rotate", "secrets:write"],
  ["POST", "tasks", "tasks:write"],
  ["DELETE", "tasks/{id}", "tasks:write"],
  ["PATCH", "tasks/{id}", "tasks:write"],
  ["POST", "tasks/{id}/comments", "tasks:write"],
  ["POST", "tasks/{id}/dismiss", "company:read"],
  ["POST", "tasks/{id}/force-release", "runs:control"],
  ["POST", "tasks/{id}/queued-comments", "tasks:write"],
  ["PUT", "tasks/{id}/queued-comments/order", "tasks:write"],
  ["PUT", "tasks/{id}/read", "company:read"],
  ["POST", "tasks/{id}/relations", "tasks:write"],
  ["POST", "tool-action-requests/{id}/approve", "approvals:decide"],
  ["POST", "tool-action-requests/{id}/reject", "approvals:decide"],
  ["POST", "tool-applications", "tools:configure"],
  ["DELETE", "tool-applications/{id}", "tools:configure"],
  ["PATCH", "tool-applications/{id}", "tools:configure"],
  ["POST", "tool-connections", "tools:configure"],
  ["DELETE", "tool-connections/{id}", "tools:configure"],
  ["PATCH", "tool-connections/{id}", "tools:configure"],
  ["POST", "tool-connections/{id}/catalog/refresh", "tools:configure"],
  ["PATCH", "tool-connections/{id}/catalog/{entryId}", "tools:configure"],
  ["POST", "tool-connections/{id}/grants", "tools:configure"],
  ["DELETE", "tool-connections/{id}/grants/{grantId}", "tools:configure"],
  ["POST", "tool-connections/{id}/grants/{grantId}/delegations", "tools:configure"],
  ["DELETE", "tool-connections/{id}/grants/{grantId}/delegations/{delegationId}", "tools:configure"],
  ["POST", "tool-connections/{id}/health-check", "tools:configure"],
  ["PUT", "tool-connections/{id}/browser-settings", "tools:configure"],
  // P7: what the supervisor agent may do on its own is the operator's to set.
  ["PUT", "supervisor-limits", "company:configure"],
  ["POST", "tasks/{id}/monitor/check", "tasks:write"],
  ["POST", "tool-connections/{id}/browser-identities", "tools:configure"],
  ["PATCH", "tool-connections/{id}/browser-identities/{identityId}", "tools:configure"],
  ["DELETE", "tool-connections/{id}/browser-identities/{identityId}", "tools:configure"],
  ["POST", "tool-connections/{id}/browser-identities/{identityId}/check", "tools:configure"],
  ["POST", "tool-connections/{id}/browser-identities/{identityId}/sign-in", "tools:configure"],
  /** Opening a browser as yourself: the same capability as signing a saved login in, because it is the same browser. */
  ["POST", "browsers", "tools:configure"],

  ["POST", "tool-gateways", "tools:configure"],
  ["DELETE", "tool-gateways/{id}", "tools:configure"],
  ["PATCH", "tool-gateways/{id}", "tools:configure"],
  ["POST", "tool-gateways/{id}/tokens", "tools:configure"],
  ["DELETE", "tool-gateways/{id}/tokens/{tokenId}", "tools:configure"],
  ["POST", "tool-policies", "tools:configure"],
  ["POST", "tool-policies/reorder", "tools:configure"],
  ["POST", "tool-policies/test", "tools:configure"],
  ["DELETE", "tool-policies/{id}", "tools:configure"],
  ["PATCH", "tool-policies/{id}", "tools:configure"],
  ["POST", "tool-policies/{id}/duplicate", "tools:configure"],
  ["POST", "tool-policies/{id}/revoke", "tools:configure"],
  ["POST", "tool-profiles", "tools:configure"],
  ["DELETE", "tool-profiles/{id}", "tools:configure"],
  ["PATCH", "tool-profiles/{id}", "tools:configure"],
  ["POST", "tool-profiles/{id}/bindings", "tools:configure"],
  ["DELETE", "tool-profiles/{id}/bindings/{bindingId}", "tools:configure"],
  ["POST", "tool-profiles/{id}/duplicate", "tools:configure"],
  ["POST", "tool-profiles/{id}/entries", "tools:configure"],
  ["DELETE", "tool-profiles/{id}/entries/{entryId}", "tools:configure"],
  ["POST", "tool-profiles/{id}/new-tools/review", "tools:configure"],
  ["POST", "tool-runtime-slots/{id}/restart", "tools:configure"],
  ["POST", "tool-runtime-slots/{id}/stop", "tools:configure"],
  ["POST", "tool-stdio-templates", "tools:configure"],
  ["DELETE", "tool-stdio-templates/{id}", "tools:configure"],
  ["PATCH", "tool-stdio-templates/{id}", "tools:configure"],
  ["POST", "user-secrets", "secrets:write"],
  ["DELETE", "user-secrets/{key}", "secrets:write"],
  ["PUT", "user-secrets/{key}/value", "secrets:write"],
];

/**
 * Writes under a company that deliberately need no capability.
 *
 * `join-requests` is the only one and it has to be: it is how somebody who is *not* a member asks to become
 * one, so requiring standing in the company would make the route unreachable by everybody it exists for.
 */
export const UNGATED_COMPANY_WRITES: readonly (readonly [method: string, path: string])[] = [["POST", "join-requests"]];

export type RouteGate = { kind: "capability"; capability: Capability } | { kind: "ungated" } | { kind: "unmapped" };

interface Pattern {
  method: string;
  segments: string[];
  /** How many segments are literal. A request matching two patterns takes the one that guessed least. */
  literals: number;
  gate: RouteGate;
}

function pattern(method: string, path: string, gate: RouteGate): Pattern {
  const segments = path.split("/");
  return { method, segments, literals: segments.filter((segment) => !segment.startsWith("{")).length, gate };
}

/**
 * The matcher, over whatever table it is given.
 *
 * Takes the table rather than closing over the real one so a test can exercise it with two patterns that
 * genuinely collide. The shipped table has no same-length collision today, which means a test written against
 * it cannot prove the ordering rule works — and an ordering rule nothing proves is a rule that quietly stops
 * being true the first time somebody adds `secrets/import/rotate` beside `secrets/{key}/rotate`.
 *
 * Matching is segment by segment: a literal segment must be equal, a `{placeholder}` matches any one segment
 * and never a slash. Matching a normalised string instead would mean guessing which values are ids, and
 * `secrets/{key}`, `aggregators/{provider}` and `tools/{name}` are not ids and not UUIDs.
 *
 * Where two patterns of the same length could match, the one with more literal segments wins: the pattern
 * that guessed least is the one that meant this request.
 */
export function buildMatcher(
  entries: readonly (readonly [string, string, Capability])[],
  ungated: readonly (readonly [string, string])[],
): (method: string, pathAfterCompany: string) => RouteGate {
  const patterns = [
    ...entries.map(([method, path, capability]) => pattern(method, path, { kind: "capability" as const, capability })),
    ...ungated.map(([method, path]) => pattern(method, path, { kind: "ungated" as const })),
  ].sort((a, b) => b.literals - a.literals);
  return (method, pathAfterCompany) => {
    const wanted = method.toUpperCase();
    const segments = pathAfterCompany.split("/");
    for (const candidate of patterns) {
      if (candidate.method !== wanted || candidate.segments.length !== segments.length) continue;
      if (candidate.segments.every((segment, index) => segment.startsWith("{") || segment === segments[index])) return candidate.gate;
    }
    return { kind: "unmapped" };
  };
}

/** What the middleware should do with one company-scoped write. `unmapped` means refuse: the table is an allowlist. */
export const gateFor = buildMatcher(ROUTE_CAPABILITIES, UNGATED_COMPANY_WRITES);
