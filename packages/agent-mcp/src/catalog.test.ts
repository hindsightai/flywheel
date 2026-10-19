import { CATALOG, CLAIMS, liveTools } from "./catalog";

describe("tool catalog", () => {
  it("lists the P2 tool set with unique names, each with claims and a side-effect class", () => {
    expect(CATALOG.map((t) => t.name)).toEqual([
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "list_projects", "get_project", "list_goals", "get_goal",
      "create_task", "update_task", "checkout_task", "release_task", "add_comment", "report_progress", "upsert_document", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake", "reassign_task", "hire_agent", "ask_user_questions", "api_request",
    ]);
    expect(new Set(CATALOG.map((t) => t.name)).size).toBe(CATALOG.length);
    for (const t of CATALOG) {
      expect(t.input, t.name).toBeDefined();
      expect(t.claims.length, t.name).toBeGreaterThan(0);
      expect(["read", "write"]).toContain(t.sideEffect);
      for (const c of t.claims) expect(CLAIMS, `${t.name}:${c}`).toContain(c);
    }
  });
  it("hides the P3 stubs from the model and keeps the generic request last", () => {
    expect(liveTools().map((t) => t.name)).not.toContain("hire_agent");
    expect(liveTools().map((t) => t.name)).not.toContain("ask_user_questions");
    expect(liveTools().at(-1)?.name).toBe("api_request");
    expect(CATALOG.find((t) => t.name === "hire_agent")?.stub).toBe("P3");
  });
});
