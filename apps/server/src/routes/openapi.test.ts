import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

describe("OpenAPI document", () => {
  it("lists every foundation route and names every phase 3 response schema as a component", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/v1/agents/me",
      "/api/v1/agents/me/documents",
      "/api/v1/agents/me/inbox",
      "/api/v1/agents/me/tasks",
      "/api/v1/agents/me/tasks/{id}/block",
      "/api/v1/agents/me/tasks/{id}/checkout",
      "/api/v1/agents/me/tasks/{id}/dependencies",
      "/api/v1/agents/me/tasks/{id}/reassign",
      "/api/v1/agents/me/tasks/{id}/release",
      "/api/v1/agents/me/tasks/{id}/request-review",
      "/api/v1/agents/me/tasks/{id}/schedule-wake",
      "/api/v1/companies",
      "/api/v1/companies/by-slug/{slug}",
      "/api/v1/companies/{companyId}/activity",
      "/api/v1/companies/{companyId}/agents",
      "/api/v1/companies/{companyId}/agents/{id}",
      "/api/v1/companies/{companyId}/agents/{id}/api-keys",
      "/api/v1/companies/{companyId}/agents/{id}/api-keys/{keyId}",
      "/api/v1/companies/{companyId}/agents/{id}/clear-error",
      "/api/v1/companies/{companyId}/agents/{id}/memory",
      "/api/v1/companies/{companyId}/agents/{id}/pause",
      "/api/v1/companies/{companyId}/agents/{id}/resume",
      "/api/v1/companies/{companyId}/agents/{id}/retire",
      "/api/v1/companies/{companyId}/agents/{id}/runs",
      "/api/v1/companies/{companyId}/agents/{id}/test-environment",
      "/api/v1/companies/{companyId}/agents/{id}/wakes",
      "/api/v1/companies/{companyId}/agents/{id}/wakeup",
      "/api/v1/companies/{companyId}/comments/{id}",
      "/api/v1/companies/{companyId}/documents",
      "/api/v1/companies/{companyId}/documents/{id}",
      "/api/v1/companies/{companyId}/documents/{id}/revisions",
      "/api/v1/companies/{companyId}/documents/{id}/revisions/{n}",
      "/api/v1/companies/{companyId}/goals",
      "/api/v1/companies/{companyId}/goals/by-slug/{slug}",
      "/api/v1/companies/{companyId}/goals/tree",
      "/api/v1/companies/{companyId}/goals/{id}",
      "/api/v1/companies/{companyId}/inbox",
      "/api/v1/companies/{companyId}/memory",
      "/api/v1/companies/{companyId}/org-chart",
      "/api/v1/companies/{companyId}/overview",
      "/api/v1/companies/{companyId}/projects",
      "/api/v1/companies/{companyId}/projects/{id}",
      "/api/v1/companies/{companyId}/queued-comments/{id}",
      "/api/v1/companies/{companyId}/relations/{id}",
      "/api/v1/companies/{companyId}/runs",
      "/api/v1/companies/{companyId}/runs/live",
      "/api/v1/companies/{companyId}/runs/{id}",
      "/api/v1/companies/{companyId}/runs/{id}/cancel",
      "/api/v1/companies/{companyId}/runs/{id}/events",
      "/api/v1/companies/{companyId}/runs/{id}/events/stream",
      "/api/v1/companies/{companyId}/runs/{id}/log",
      "/api/v1/companies/{companyId}/runs/{id}/retry-now",
      "/api/v1/companies/{companyId}/runs/{id}/watchdog-decisions",
      "/api/v1/companies/{companyId}/tasks",
      "/api/v1/companies/{companyId}/tasks/by-identifier/{identifier}",
      "/api/v1/companies/{companyId}/tasks/{id}",
      "/api/v1/companies/{companyId}/tasks/{id}/blockers",
      "/api/v1/companies/{companyId}/tasks/{id}/comments",
      "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
      "/api/v1/companies/{companyId}/tasks/{id}/force-release",
      "/api/v1/companies/{companyId}/tasks/{id}/queued-comments",
      "/api/v1/companies/{companyId}/tasks/{id}/queued-comments/order",
      "/api/v1/companies/{companyId}/tasks/{id}/read",
      "/api/v1/companies/{companyId}/tasks/{id}/relations",
      "/api/v1/companies/{companyId}/tasks/{id}/runs",
      "/api/v1/companies/{companyId}/tasks/{id}/runs/stream",
      "/api/v1/companies/{companyId}/tasks/{id}/thread",
      "/api/v1/companies/{id}",
      "/api/v1/health",
      "/api/v1/instance/harnesses",
      "/api/v1/me",
    ]);
    const components = [
      "Actor",
      "Goal",
      "GoalDetail",
      "GoalList",
      "GoalTree",
      "GoalTreeNode",
      "TasksByStatus",
      "Project",
      "ProjectList",
      "Task",
      "TaskSummary",
      "TaskDetail",
      "TaskList",
      "TaskRelation",
      "TaskComment",
      "TaskActivity",
      "ThreadItem",
      "TaskThread",
      "Document",
      "DocumentDetail",
      "DocumentRevision",
      "DocumentRevisionSummary",
      "DocumentList",
      "DocumentRevisionList",
      "Inbox",
      "InboxItem",
      "Overview",
      "ActivityHub",
      "ActivityFeedItem",
      // P2 runtime: every response schema the runtime, the agent API, and the harness pages answer with.
      "BlockedReason",
      "TaskBlocker",
      "HeartbeatPolicy",
      "WakeupRequest",
      "WakeupResult",
      "Run",
      "RunList",
      "LiveRuns",
      "RunEvent",
      "RunLogChunk",
      "WatchdogDecision",
      "WatchdogDecisionList",
      "AgentApiKeyIssued",
      "AgentMe",
      "AgentInbox",
      "TaskCheckout",
      "QueuedComment",
      "DetectedHarness",
      "DetectedHarnessList",
      "EnvironmentTest",
    ];
    for (const name of components) expect(doc.components.schemas[name], name).toBeDefined();
    expect(doc.components.schemas.GoalTreeNode.properties.children.items).toEqual({ $ref: "#/components/schemas/GoalTreeNode" });
    expect(doc.components.schemas.ThreadItem.oneOf).toHaveLength(2);
    const status = doc.paths["/api/v1/companies/{companyId}/tasks"].get.parameters.find((p: { name: string }) => p.name === "status");
    expect(status.schema).toMatchObject({ type: "array", items: { type: "string" } });
    expect(doc.paths["/api/v1/companies/{companyId}/tasks/{id}"].delete.responses["204"]).toBeDefined();
    expect(doc.paths["/api/v1/companies/{companyId}/documents/{id}"].put.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/DocumentDetail",
    });
    // The two event streams are documented as SSE, not JSON, so a generated client never tries to parse one as a body.
    for (const path of ["/api/v1/companies/{companyId}/runs/{id}/events/stream", "/api/v1/companies/{companyId}/tasks/{id}/runs/stream"]) {
      expect(Object.keys(doc.paths[path].get.responses["200"].content), path).toEqual(["text/event-stream"]);
    }
  });
});
