import { z } from "zod";
import { CATALOG, CLAIMS, liveTools } from "./catalog";
import { ApiCallError } from "./client";

describe("tool catalog", () => {
  /** P29: one question was a paragraph about "HTTP 401" and a tool name. The tool says to use the person's words. */
  it("tells an agent to ask in the person's words", () => {
    expect(CATALOG.find((t) => t.name === "ask_user_questions")?.description).toContain("Ask in words the person uses. No status codes or tool names.");
  });

  /** P18: an agent reads every tool description. None of them calls the person "the Boss". */
  it("never calls the person the Boss in a tool description", () => {
    for (const t of CATALOG) expect(t.description, t.name).not.toMatch(/\bBoss\b/);
  });

  it("lists the P2 tool set with unique names, each with a declared claim set and a side-effect class", () => {
    expect(CATALOG.map((t) => t.name)).toEqual([
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "list_projects", "get_project",
      "create_task", "update_task", "move_task", "checkout_task", "release_task", "add_comment", "report_progress", "upsert_document", "hand_over", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake", "reassign_task", "hire_agent", "ask_user_questions", "request_approval", "raise_decision", "get_decisions", "get_approval_context",
      "request_credential", "request_access",
      "company_status", "task_history", "run_transcript", "plan_tree", "supervisor_log",
      "wake_agent", "pause_agent", "resume_agent", "clear_agent_error", "cancel_run", "retry_run", "force_release", "raise_budget", "raise_agent_budget", "record_finding",
      "create_project",
      "read_case_context", "claim_case", "move_case", "block_case", "resolve_case", "file_case",
      "propose_rule",
      "api_request",
    ]);
    expect(new Set(CATALOG.map((t) => t.name)).size).toBe(CATALOG.length);
    for (const t of CATALOG) {
      expect(t.input, t.name).toBeDefined();
      expect(["read", "write"]).toContain(t.sideEffect);
      for (const c of t.claims) expect(CLAIMS, `${t.name}:${c}`).toContain(c);
    }
  });
  /**
   * The third way to involve a person, and the one that does not stop the run.
   *
   * `ask_user_questions` holds the task until somebody answers. `request_approval` asks about something the
   * agent has already prepared. This writes a choice down and leaves it — and the answer is kept, so the
   * next time the same question comes round there is one.
   */
  it("raise_decision leaves the question on the bound task without stopping the run, and reads its own answers back", async () => {
    const raise = CATALOG.find((t) => t.name === "raise_decision")!;
    expect(raise.stub).toBeUndefined();
    expect(raise.claims).toEqual(["governance:approvals:request"]);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof raise.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await raise.call(z.object(raise.input).parse({ title: "Ship on Friday?" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/decisions", body: { title: "Ship on Friday?", detail: "", options: [], urgency: "soon", taskId: "t1" } }]);

    // Reading them back is a read, and it is its own tool rather than a mode of the first.
    const read = CATALOG.find((t) => t.name === "get_decisions")!;
    expect(read.sideEffect).toBe("read");
    calls.length = 0;
    await read.call(z.object(read.input).parse({}), api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/decisions", body: undefined }]);
  });

  /** The prompt names the team's documents as pipeline-owned. A tool that refused the kind sent the Watcher to block_task. */
  it("upsert_document writes a pipeline document when the agent names the pipeline", async () => {
    const upsert = CATALOG.find((t) => t.name === "upsert_document")!;
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof upsert.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await upsert.call(z.object(upsert.input).parse({ key: "competitor-list", title: "Competitor list", body: "# Competitor list", ownerKind: "pipeline", ownerId: "p1" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/documents", body: { key: "competitor-list", title: "Competitor list", body: "# Competitor list", ownerKind: "pipeline", ownerId: "p1" } }]);
  });

  /** Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. */
  it("propose_rule proposes a rule with a reason, and says only the person makes it a rule", async () => {
    const propose = CATALOG.find((t) => t.name === "propose_rule")!;
    expect(propose.sideEffect).toBe("write");
    expect(propose.description).toContain("Only the person makes it a rule.");
    expect(propose.description).toMatch(/limit the person stated/);
    expect(propose.description).toMatch(/guardrail/);
    const shape = z.object(propose.input);
    // The reason is required, and the act is one of the act kinds the server holds.
    expect(shape.safeParse({ text: "Send nothing before 09:00." }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The person said so.", act: "not_an_act" }).success).toBe(false);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof propose.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await propose.call(shape.parse({ text: "Send nothing before 09:00.", reason: "The person said so.", act: "send_out_deliverable", businessFunctionId: "f1" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/rules", body: { text: "Send nothing before 09:00.", reason: "The person said so.", act: "send_out_deliverable", businessFunctionId: "f1" } }]);
  });

  it("keeps the generic request last", () => {
    expect(liveTools()).toHaveLength(CATALOG.length);
    expect(liveTools().at(-1)?.name).toBe("api_request");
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

  /**
   * P10c R13. The walk on 2026-10-24 opened four projects through this tool — named after metrics, with no dates —
   * and twenty-eight tasks went into them in one evening. The tool now asks for the fields that make a project
   * finishable, because a model that is told "a project" with no end makes a folder.
   */
  it("create_project asks for a start date and says a project is bounded work", async () => {
    const create = CATALOG.find((t) => t.name === "create_project")!;
    expect(create.stub).toBeUndefined();
    expect(create.claims).toEqual(["delegation:tasks:create"]);
    expect(Object.keys(create.input).sort()).toEqual(["key", "leadAgentId", "name", "parentProjectId", "startDate", "targetDate"]);
    expect(create.description).toMatch(/bounded piece of work/i);

    const input = z.object(create.input);
    // A name alone is what the walk sent: it is no longer a project.
    expect(input.safeParse({ name: "Production" }).success).toBe(false);
    expect(input.safeParse({ name: "Production", startDate: "2026-10-24", targetDate: "2026-11-21" }).success).toBe(true);
    // A date that is not one never reaches the server.
    expect(input.safeParse({ name: "Production", startDate: "next Friday", targetDate: "2026-11-21" }).success).toBe(false);

    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof create.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await create.call(input.parse({ name: "Pitch the ten brands", startDate: "2026-10-24", targetDate: "2026-11-21" }), api, env);
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/agents/me/projects",
        body: { name: "Pitch the ten brands", startDate: "2026-10-24", targetDate: "2026-11-21" },
      },
    ]);
  });

  /** P10c R20: a temp is an agent hired for one project; the tool is where the Chief says which project. */
  it("hire_agent can name the project a temp is hired for, and still hires without one", async () => {
    const hire = CATALOG.find((t) => t.name === "hire_agent")!;
    const input = z.object(hire.input);
    expect(input.parse({ role: "general" }).hiredForProjectId).toBeUndefined();
    expect(input.parse({ role: "general", hiredForProjectId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" }).hiredForProjectId).toBe("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50");
    expect(hire.description).toMatch(/retired when the project/i);
  });

  it("asking and suggesting both go to the interactions door on the bound task, and a suggestion needs no key to invent", async () => {
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "in1", status: "pending" };
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];

    const ask = CATALOG.find((t) => t.name === "ask_user_questions")!;
    expect(ask.claims).toEqual([]);
    await ask.call(z.object(ask.input).parse({ title: "Which name?", questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }] }] }), api, env);
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/agents/me/tasks/t1/interactions",
        body: { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", selectionMode: "single", allowOther: false, options: [{ id: "a", label: "Northstar" }] }] } },
      },
    ]);

    calls.length = 0;
    const suggest = CATALOG.find((t) => t.name === "suggest_tasks")!;
    await suggest.call(z.object(suggest.input).parse({ suggestions: [{ title: "Write the changelog" }, { title: "Email the customer" }] }), api, env);
    // The client keys are positional, so the model never has to invent one, and the title defaults.
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/agents/me/tasks/t1/interactions",
        body: {
          kind: "suggested_tasks",
          title: "Suggested tasks",
          payload: { tasks: [{ clientKey: "s1", title: "Write the changelog", description: "" }, { clientKey: "s2", title: "Email the customer", description: "" }] },
        },
      },
    ]);
  });

  /**
   * P10b D7: the sibling door. An account is asked for by name and connected by the Boss in their own interface;
   * no field on this call could carry a value, and the description says where a value does go instead.
   */
  it("request_access asks for an account, not a value, and says the Boss connects it in their own interface", async () => {
    const ask = CATALOG.find((t) => t.name === "request_access")!;
    expect(ask.stub).toBeUndefined();
    expect(ask.claims).toEqual(["tools:request"]);
    expect(ask.sideEffect).toBe("write");
    expect(Object.keys(ask.input).sort()).toEqual(["account", "origins", "purpose"]);
    expect(ask.description).toMatch(/account the team needs/i);
    expect(ask.description).toMatch(/request_credential/);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "ar1", status: "pending" };
    }) as Parameters<typeof ask.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/access-requests", body: { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio", origins: [] } }]);
  });

  it("request_credential is live, asks at the governance door for the bound task, and needs tools:request", async () => {
    const ask = CATALOG.find((t) => t.name === "request_credential")!;
    expect(ask.stub).toBeUndefined();
    expect(liveTools().map((t) => t.name)).toContain("request_credential");
    expect(ask.claims).toEqual(["tools:request"]);
    // There is no `value` field to send and no sibling tool that reads one: a credential is asked for, never seen.
    expect(Object.keys(ask.input)).not.toContain("value");
    expect(CATALOG.map((t) => t.name)).not.toContain("read_secret_value");
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "pr1", status: "pending" };
    }) as Parameters<typeof ask.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up needs the file." }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/secret-proposals", body: { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up needs the file.", taskId: "t1" } },
    ]);
    // A lower-case key is not an environment-variable name, so the model is told before the server has to be.
    expect(z.object(ask.input).safeParse({ key: "figma_token", justification: "x" }).success).toBe(false);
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

describe("the supervisor's read tools (P7)", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "sup", runId: "r1", taskId: null };
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  it("each needs supervision:read, reads, and reaches the agent-facing supervision routes with the agent's own key", async () => {
    const names = ["company_status", "task_history", "run_transcript", "plan_tree", "supervisor_log"];
    for (const name of names) {
      const tool = CATALOG.find((t) => t.name === name)!;
      expect(tool.claims, name).toEqual(["supervision:read"]);
      expect(tool.sideEffect, name).toBe("read");
    }
    const { calls, api } = record();
    const call = (name: string, args: Record<string, unknown>) => {
      const tool = CATALOG.find((t) => t.name === name)!;
      return tool.call(z.object(tool.input).parse(args), api, env);
    };
    await call("company_status", {});
    await call("task_history", { taskId: "t9" });
    await call("run_transcript", { runId: "r9", from: 40 });
    await call("plan_tree", { taskId: "t9" });
    await call("supervisor_log", {});
    expect(calls.map((c) => c.path)).toEqual([
      "/api/v1/agents/me/supervision/company",
      "/api/v1/agents/me/supervision/tasks/t9/history",
      "/api/v1/agents/me/supervision/runs/r9/transcript?from=40&limit=500",
      "/api/v1/agents/me/supervision/plan?taskId=t9",
      "/api/v1/agents/me/supervision/log?limit=100",
    ]);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("the supervisor's act tools (P7)", () => {
  it("each needs supervision:act, writes, and reaches the agent-facing supervision routes", async () => {
    const names = ["wake_agent", "pause_agent", "resume_agent", "clear_agent_error", "cancel_run", "retry_run", "force_release", "raise_budget", "record_finding"];
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "sup", runId: "r1", taskId: null };
    for (const name of names) {
      const tool = CATALOG.find((t) => t.name === name)!;
      expect(tool.claims, name).toEqual(["supervision:act"]);
      expect(tool.sideEffect, name).toBe("write");
    }
    const call = (name: string, args: Record<string, unknown>) => {
      const tool = CATALOG.find((t) => t.name === name)!;
      return tool.call(z.object(tool.input).parse(args), api, env);
    };
    await call("wake_agent", { agentId: "a1", taskId: "t1", instructions: "Read the brief again." });
    await call("pause_agent", { agentId: "a1", reason: "Deleting the wrong files." });
    await call("resume_agent", { agentId: "a1" });
    await call("retry_run", { runId: "r9" });
    await call("raise_budget", { incidentId: "i1", percent: 10 });
    await call("record_finding", { taskId: "t1", summary: "Writer answered a different question.", severity: "wrong" });
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/supervision/wake", body: { agentId: "a1", taskId: "t1", instructions: "Read the brief again." } },
      { method: "POST", path: "/api/v1/agents/me/supervision/agents/a1/pause", body: { reason: "Deleting the wrong files." } },
      { method: "POST", path: "/api/v1/agents/me/supervision/agents/a1/resume", body: {} },
      { method: "POST", path: "/api/v1/agents/me/supervision/runs/r9/retry", body: {} },
      { method: "POST", path: "/api/v1/agents/me/supervision/budget-incidents/i1/raise", body: { percent: 10 } },
      { method: "POST", path: "/api/v1/agents/me/supervision/findings", body: { taskId: "t1", summary: "Writer answered a different question.", severity: "wrong" } },
    ]);
  });
});

/**
 * P4.1: the five verbs `working-a-case` teaches.
 *
 * The paths are asserted here and the behaviour against a real pipeline is asserted in
 * `apps/server/src/routes/agent-mcp-live.test.ts`, which drives the stdio server over HTTP.
 */
describe("the case tools (P4.1)", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const record = (fail?: unknown) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      if (fail) throw fail;
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;

  it("each reaches its own company case route, and the claim carries this agent's id", async () => {
    const { calls, api } = record();
    const call = (name: string, args: Record<string, unknown>) => tool(name).call(z.object(tool(name).input).parse(args), api, env);
    await call("read_case_context", { caseId: "k1" });
    await call("claim_case", { caseId: "k1" });
    await call("move_case", { caseId: "k1", toStageId: "s2", note: "Fact sheet is sourced." });
    await call("block_case", { caseId: "k1", cause: "waiting on the customer" });
    await call("resolve_case", { caseId: "k1", resolution: "The invoice was paid on 28 October 2026." });
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/companies/c1/cases/k1/context-pack", body: undefined },
      { method: "POST", path: "/api/v1/companies/c1/cases/k1/claim", body: { agentId: "a1" } },
      { method: "POST", path: "/api/v1/companies/c1/cases/k1/transition", body: { toStageId: "s2", note: "Fact sheet is sourced." } },
      { method: "POST", path: "/api/v1/companies/c1/cases/k1/blockers", body: { cause: "waiting on the customer", detail: "" } },
      { method: "POST", path: "/api/v1/companies/c1/cases/k1/resolve", body: { resolution: "The invoice was paid on 28 October 2026." } },
    ]);
    expect(tool("read_case_context").sideEffect).toBe("read");
    expect(tool("read_case_context").claims).toEqual(["cases:read"]);
    for (const name of ["claim_case", "move_case", "block_case", "resolve_case"]) {
      expect(tool(name).sideEffect, name).toBe("write");
      expect(tool(name).claims, name).toEqual(["cases:write"]);
    }
  });

  it("a refused move throws the server's sentence, which names both stages", async () => {
    const refused = new ApiCallError(400, { error: { code: "validation_failed", message: "Triage does not lead to Done", requestId: "r" } });
    const { api } = record(refused);
    const move = tool("move_case");
    await expect(move.call(z.object(move.input).parse({ caseId: "k1", toStageId: "s3" }), api, env)).rejects.toThrow("Triage does not lead to Done");
  });

  it("a failure the server wrote no sentence for is passed on as it arrived", async () => {
    const broken = new ApiCallError(500, null);
    const { api } = record(broken);
    const move = tool("move_case");
    await expect(move.call(z.object(move.input).parse({ caseId: "k1", toStageId: "s3" }), api, env)).rejects.toBe(broken);
  });

  it("files a work item of a declared type under the function, on the company route", async () => {
    const { calls, api } = record();
    const file = tool("file_case");
    await file.call(z.object(file.input).parse({ title: "Mem0 battlecard", businessFunctionId: "f1", deliverableTypeId: "d1", fields: { competitor: "Mem0" } }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/companies/c1/cases", body: { title: "Mem0 battlecard", description: "", businessFunctionId: "f1", deliverableTypeId: "d1", fields: { competitor: "Mem0" } } }]);
    expect(file.sideEffect).toBe("write");
    expect(file.claims).toEqual(["cases:write"]);
  });

  /** The server answers 200 with `reused` when an open card of the same identity takes the new version. */
  it("tells the agent that filing a card that is already open updates it", () => {
    expect(tool("file_case").description).toContain("Filing a card that is already open updates it.");
  });

  it("a resolve that a rule holds throws the server's sentence", async () => {
    const sentence = "Send out the card waits for a person. The rule says: Hold every card for my approval before it goes out. Your task shows the person this approval, and you are woken when they approve. Do not block your task for it. Go on with your other work items.";
    const held = new ApiCallError(409, { error: { code: "held", message: sentence, requestId: "r" } });
    const { api } = record(held);
    const resolve = tool("resolve_case");
    await expect(resolve.call(z.object(resolve.input).parse({ caseId: "k1", resolution: "Published the Mem0 card." }), api, env)).rejects.toThrow(sentence);
  });

  /** The battlecards run on 2026-10-31: told to "say so on your task and stop", the Writer blocked its task on one card and never sent the other two. */
  it("tells the agent to go on with its other cases after a hold, and not to block its task", () => {
    const description = tool("resolve_case").description;
    expect(description).toContain("Do not block your task for it. Go on with your other cases.");
    expect(description).not.toContain("and stop");
  });

  /** The battlecards run on 2026-10-31: the Writer asked with request_approval, then resolved, and the person approved each card twice. */
  it("tells the agent to send out a case by resolving it, not by asking for approval", () => {
    expect(tool("request_approval").description).toContain("Do not use it to send out a case. Resolve the case with resolve_case");
  });

  it("a close with no sentence never leaves the tool", () => {
    const resolve = z.object(tool("resolve_case").input);
    expect(resolve.safeParse({ caseId: "k1", resolution: "" }).success).toBe(false);
    expect(resolve.safeParse({ caseId: "k1" }).success).toBe(false);
  });
});

/**
 * P11c D3: the plan answers how. A model that is not told the field exists sends four questions and never the
 * fifth, and the server then refuses every proposal it writes.
 */


/** Part 3, Task 3.2: the move of a task through its function's stages. */
describe("move_task", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const record = (fail?: unknown) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      if (fail) throw fail;
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const move = CATALOG.find((t) => t.name === "move_task")!;

  it("moves the bound task by stage key on the company task route", async () => {
    const { calls, api } = record();
    await move.call(z.object(move.input).parse({ stageKey: "review", note: "The draft is sourced." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/companies/c1/tasks/t1/move", body: { stageKey: "review", note: "The draft is sourced." } }]);
    expect(move.sideEffect).toBe("write");
  });

  it("a refused move throws the server's sentence, which names both stages", async () => {
    const refused = new ApiCallError(400, { error: { code: "validation_failed", message: "Draft does not lead to Published", requestId: "r" } });
    const { api } = record(refused);
    await expect(move.call(z.object(move.input).parse({ taskId: "t2", stageKey: "published" }), api, env)).rejects.toThrow("Draft does not lead to Published");
  });
});

/** Part 3, Task 3.3: done on a deliverable may be held. The tool hands the model the server's sentence. */
describe("update_task", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const update = CATALOG.find((t) => t.name === "update_task")!;
  const failing = (fail: unknown) => (async () => {
    throw fail;
  }) as unknown as Parameters<(typeof CATALOG)[number]["call"]>[1];

  it("a held done throws the server's sentence", async () => {
    const held = new ApiCallError(409, { error: { code: "held", message: "Send out the battlecard waits for a person.", requestId: "r" } });
    await expect(update.call(z.object(update.input).parse({ status: "done", resolution: "The card is ready." }), failing(held), env)).rejects.toThrow("Send out the battlecard waits for a person.");
  });

  it("any other failure is passed on as it arrived", async () => {
    const missing = new ApiCallError(404, { error: { code: "not_found", message: "Task not found", requestId: "r" } });
    await expect(update.call(z.object(update.input).parse({ status: "done" }), failing(missing), env)).rejects.toBe(missing);
  });
});
