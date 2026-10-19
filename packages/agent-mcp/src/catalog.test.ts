import { z } from "zod";
import { CATALOG, CLAIMS, liveTools } from "./catalog";

describe("tool catalog", () => {
  it("lists the P2 tool set with unique names, each with a declared claim set and a side-effect class", () => {
    expect(CATALOG.map((t) => t.name)).toEqual([
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "list_projects", "get_project", "list_goals", "get_goal",
      "create_task", "update_task", "checkout_task", "release_task", "add_comment", "report_progress", "upsert_document", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake", "reassign_task", "hire_agent", "ask_user_questions", "request_approval", "get_approval_context", "api_request",
    ]);
    expect(new Set(CATALOG.map((t) => t.name)).size).toBe(CATALOG.length);
    for (const t of CATALOG) {
      expect(t.input, t.name).toBeDefined();
      expect(["read", "write"]).toContain(t.sideEffect);
      for (const c of t.claims) expect(CLAIMS, `${t.name}:${c}`).toContain(c);
    }
  });
  it("hides the P3 stubs from the model and keeps the generic request last", () => {
    expect(liveTools().map((t) => t.name)).not.toContain("ask_user_questions");
    expect(liveTools().at(-1)?.name).toBe("api_request");
    expect(CATALOG.find((t) => t.name === "ask_user_questions")?.stub).toBe("P3");
  });
  it("hire_agent is live: it asks at the agent door, hires from a role, and says the hire waits for the operator", async () => {
    const hire = CATALOG.find((t) => t.name === "hire_agent")!;
    expect(hire.stub).toBeUndefined();
    expect(liveTools().map((t) => t.name)).toContain("hire_agent");
    expect(hire.description).toMatch(/approval/i);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { agent: { id: "new", status: "pending_approval" }, approval: { id: "ap", status: "pending" } };
    }) as Parameters<typeof hire.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const parsed = z.object(hire.input).parse({ role: "engineer", rationale: "Ship the thing." });
    await hire.call(parsed, api, env);
    // The hire goes through the governance door, which opens the approval; the task of the run is the one it is for.
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/hires", body: { role: "engineer", rationale: "Ship the thing.", taskId: "t1" } }]);
    // A role is all the model has to decide; every other field defaults on the server, as a hire by hand does.
    expect(z.object(hire.input).safeParse({ role: "engineer" }).success).toBe(true);
    expect(z.object(hire.input).safeParse({ role: "chief_vibes" }).success).toBe(false);
  });

  it("request_approval asks on the bound task and no tool decides an approval", async () => {
    const ask = CATALOG.find((t) => t.name === "request_approval")!;
    expect(ask.claims).toEqual(["governance:approvals:request"]);
    expect(CATALOG.map((t) => t.name)).not.toContain("decide_approval");
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "ap", status: "pending" };
    }) as Parameters<typeof ask.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ title: "Spend $200 on ads" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/approvals", body: { title: "Spend $200 on ads", rationale: "", taskIds: ["t1"] } }]);
  });
});
