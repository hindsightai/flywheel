import { aGrantedCatalog, bind } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("the operator reads one call back", () => {
  it("shows the six steps in order, with the credential, the arguments and the result absent from every one", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "a-very-private-answer" }] });
    const called = (await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "a-very-private-question" } }, key)).json()) as {
      invocationId: string;
    };

    const detail = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-invocations/${called.invocationId}`)).json()) as {
      status: string;
      connectionName: string;
      latencyMs: number;
      resultBytes: number;
      events: Array<{ seq: number; kind: string; data: Record<string, unknown> }>;
    };
    expect(detail.status).toBe("succeeded");
    expect(detail.connectionName).toBe("Notion (team)");
    expect(detail.resultBytes).toBeGreaterThan(0);
    expect(detail.events.map((e) => e.kind)).toEqual(["decided", "credential_resolved", "upstream_started", "upstream_finished"]);
    expect(detail.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    // The trail says a credential was resolved and which key it was, and holds no value of any kind.
    expect(detail.events[1]!.data).toMatchObject({ keys: ["NOTION_TOKEN"] });
    const dump = JSON.stringify(detail);
    for (const forbidden of ["notion-secret-value", "a-very-private-question", "a-very-private-answer", "headers.Authorization"]) {
      expect(dump).not.toContain(forbidden);
    }

    // And the same is true of the audit trail the Tools page reads, filtered to this connection.
    const audit = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-audit?connectionId=${connection.id}&type=call_completed`)).json()) as {
      items: Array<{ type: string; invocationId: string | null }>;
    };
    expect(audit.items.map((e) => e.type)).toEqual(["call_completed"]);
    expect(audit.items[0]!.invocationId).toBe(called.invocationId);
    expect(JSON.stringify(audit)).not.toContain("notion-secret-value");
  });
});
