import { z } from "zod";
import { CATALOG, CLAIMS, liveTools } from "../src/catalog";
import { describeToolCall } from "@hindsight-os/shared";
import { ApiCallError } from "../src/client";

describe("tool catalog", () => {
  /** P29: one question was a paragraph about "HTTP 401" and a tool name. The tool says to use the person's words. */
  it("tells an agent to ask in the person's words", () => {
    expect(CATALOG.find((t) => t.name === "ask_user_questions")?.description).toContain("Ask in words the person uses. No status codes or tool names.");
  });

  /** Part E, Task E3: on 2026-11-21 an agent asked the person to restore its workspace. The person cannot do that. */
  it("tells an agent to ask the person only about their own work, never about its own runtime", () => {
    const description = CATALOG.find((t) => t.name === "ask_user_questions")?.description ?? "";
    expect(description).toContain("Ask the person only about their own work: content, priorities, accounts they own, or choices they can make in Hindsight OS.");
    expect(description).toContain("Never ask about your workspace, files, shell, sandbox, tokens or connections.");
    expect(description).toContain("Never ask about a browser profile, a lock, a session or the browser limit. The server handles those.");
  });

  /** P18: an agent reads every tool description. None of them calls the person "the Boss". */
  it("never calls the person the Boss in a tool description", () => {
    for (const t of CATALOG) expect(t.description, t.name).not.toMatch(/\bBoss\b/);
  });

  it("list_connections reads what the agent can reach, and names a kind when one is given", async () => {
    const tool = CATALOG.find((t) => t.name === "list_connections")!;
    expect(tool.sideEffect).toBe("read");
    expect(tool.claims).toEqual(["tools:read"]);
    expect(tool.description).not.toMatch(/YouTube|Stripe|Slack|Notion/);
    expect(tool.description).toContain("Call it before you name a tool in a plan, a charter or a task.");
    expect(tool.description).not.toContain("Use it to pick where the work is delivered.");
    const calls: { method: string; path: string }[] = [];
    const api = (async (method: string, path: string) => {
      calls.push({ method, path });
      return { connections: [], kind: null };
    }) as Parameters<typeof tool.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await tool.call({ kind: "crm" }, api, env);
    await tool.call({}, api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/connections?kind=crm" }, { method: "GET", path: "/api/v1/agents/me/connections" }]);
  });

  it("lists the P2 tool set with unique names, each with a declared claim set and a side-effect class", () => {
    expect(CATALOG.map((t) => t.name)).toEqual([
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "list_projects", "get_project",
      "create_task", "update_task", "cancel_task", "create_work_product", "move_work_product", "record_review", "stop_work_product", "list_work_products", "get_work_product", "update_work_product", "read_deliverable", "write_deliverable", "checkout_task", "release_task", "add_comment", "report_progress", "upsert_document", "attach_file", "hand_over", "suggest_tasks", "request_review", "block_task", "set_dependencies", "schedule_wake", "reassign_task", "hire_agent", "retire_agent", "create_team", "create_function", "install_catalog_entry", "ask_user_questions", "request_approval",
      "request_credential", "request_access", "list_connections",
      "company_status", "task_history", "run_transcript", "plan_tree", "supervisor_log",
      "wake_agent", "pause_agent", "resume_agent", "clear_agent_error", "cancel_run", "retry_run", "force_release", "raise_budget", "raise_agent_budget", "record_finding",
      "create_project",
      "propose_rule",
      "write_plan",
      "request_plan_approval",
      "change_testing",
      "change_pacing",
      "read_north_star",
      "propose_north_star_change",
      "list_hypotheses",
      "propose_hypothesis",
      "decide_hypothesis",
      "list_goals",
      "set_goal",
      "change_goal",
      "decide_goal",
      "hold_plan",
      "read_plan_needs",
      "start_team_test",
      "decide_team_test",
      "schedule_work",
      "change_scheduled_work",
      "list_team_pages",
      "read_team_page",
      "search_team_pages",
      "keep_team_page",
      "change_team_page",
      "retire_team_page",
      "suggest_connection",
      "open_pull_request",
      "get_pull_request",
      "merge_pull_request",
      "close_pull_request",
      "choose_repository",
      "record_reading",
      "record_lookback",
      "recall",
      "search_library",
      "use_skill",
      "record_reflection",
      "read_progress",
      "list_deliverable_types",
      "declare_deliverable_type",
      "create_routine",
      "list_routines",
      "update_routine",
      "delete_routine",
      "declare_measure",
      "set_target",
      "set_cadence",
      "start_experiment",
      "list_experiments",
      "decide_experiment",
      "list_skills",
      "get_skill",
      "write_skill",
      "api_request",
    ]);
    expect(new Set(CATALOG.map((t) => t.name)).size).toBe(CATALOG.length);
    for (const t of CATALOG) {
      expect(t.input, t.name).toBeDefined();
      expect(["read", "write"]).toContain(t.sideEffect);
      for (const c of t.claims) expect(CLAIMS, `${t.name}:${c}`).toContain(c);
    }
  });
  /** Task 3.18: one store for what a person must act on. No tool reads or raises the old approvals or decisions. */
  it("offers no decision tool and no approval reader", () => {
    for (const gone of ["raise_decision", "get_decisions", "get_approval_context"]) expect(CATALOG.some((t) => t.name === gone), gone).toBe(false);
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

  /** Part 9 pass test, M2: an agent could not find a deliverable type's ID. It reads its own team's types. */
  it("list_deliverable_types reads the types of the agent's own team", async () => {
    const list = CATALOG.find((t) => t.name === "list_deliverable_types")!;
    const calls: { method: string; path: string }[] = [];
    const api = (async (method: string, path: string) => {
      calls.push({ method, path });
      return { items: [] };
    }) as Parameters<typeof list.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await list.call(z.object(list.input).parse({}), api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/deliverable-types" }]);
    expect(list.sideEffect).toBe("read");
  });

  /** Part 9: the lead writes the plan and asks the person to accept it. The lead hires with a charter for the job. */
  it("write_plan and request_plan_approval reach the plan routes, and hire_agent carries the lead's charter", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const fn = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
    const write = CATALOG.find((t) => t.name === "write_plan")!;
    expect(write.description).toContain("Only the team lead may do this.");
    // Part F: the plan has no fixed headings.
    expect(write.description).toContain("Give body: the whole plan.");
    expect(write.description).toContain("With no rule, the plan is accepted when you write it");
    expect(write.description).not.toMatch(/seven headings|complete plan/);
    expect(z.object(write.input).safeParse({ businessFunctionId: fn, body: "# Plan" }).success).toBe(false);
    await write.call(z.object(write.input).parse({ businessFunctionId: fn, body: "# Plan", reason: "First version." }), api, env);
    // UX fixes, Task 5: the lead may name the function in its plan. The name applies when the person accepts the plan.
    expect(write.description).toContain("Give name");
    expect(write.description).toContain("Give tests only when the function starts from nothing");
    expect(write.description).toContain("leave tests out for a catalog function");
    expect(z.object(write.input).safeParse({ businessFunctionId: fn, body: "# Plan", reason: "x", name: "" }).success).toBe(false);
    await write.call(z.object(write.input).parse({ businessFunctionId: fn, body: "# Plan", reason: "Named.", name: "Field sales" }), api, env);
    const ask = CATALOG.find((t) => t.name === "request_plan_approval")!;
    expect(ask.description).toContain("The rules decide whether a person accepts the plan.");
    expect(ask.description).not.toMatch(/Ask the person to accept/);
    expect(ask.description).toContain("Write the plan first.");
    expect(ask.description).toContain("Then hire the agents the plan lists under Agents to hire, and put the first work of each goal on the schedule.");
    await ask.call(z.object(ask.input).parse({ businessFunctionId: fn }), api, env);
    const hire = CATALOG.find((t) => t.name === "hire_agent")!;
    expect(hire.description).toContain("Write the charter for this job");
    expect(z.object(hire.input).safeParse({ role: "researcher", charter: "x".repeat(2001) }).success).toBe(false);
    await hire.call(z.object(hire.input).parse({ role: "researcher", rationale: "Parallel work.", charter: "# Researcher" }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/plan", body: { businessFunctionId: fn, body: "# Plan", reason: "First version." } },
      { method: "POST", path: "/api/v1/agents/me/plan", body: { businessFunctionId: fn, body: "# Plan", reason: "Named.", name: "Field sales" } },
      { method: "POST", path: "/api/v1/agents/me/plan/approval", body: { businessFunctionId: fn } },
      { method: "POST", path: "/api/v1/agents/me/hires", body: { role: "researcher", rationale: "Parallel work.", charter: "# Researcher", taskId: "t1" } },
    ]);
  });

  /** An agent pushes through one tool. It holds no credential. */
  it("open_pull_request and get_pull_request reach the agent routes and need no claim", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const open = CATALOG.find((t) => t.name === "open_pull_request")!;
    const read = CATALOG.find((t) => t.name === "get_pull_request")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof open.call>[1];
    expect(open.claims).toEqual([]);
    expect(read.claims).toEqual([]);
    expect(open.sideEffect).toBe("write");
    expect(read.sideEffect).toBe("read");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof open.call>[2];
    await open.call({ taskId: "t1", title: "T", body: "B", previewPath: null }, api, env);
    await read.call({ taskId: "t1" }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/pull-requests", body: { taskId: "t1", title: "T", body: "B" } },
      { method: "GET", path: "/api/v1/agents/me/pull-requests/t1", body: undefined },
    ]);
  });

  /** Part C3: the server merges for the agent. The rules decide whether a person approves the merge. */
  it("merge_pull_request reaches the agent route with the method, and needs code access", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const merge = CATALOG.find((t) => t.name === "merge_pull_request")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof merge.call>[1];
    expect(merge.claims).toEqual([]);
    expect(merge.sideEffect).toBe("write");
    expect(merge.needsCodeAccess).toBe(true);
    expect(merge.description).toContain("The rules decide whether a person approves");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof merge.call>[2];
    await merge.call({ taskId: "t1", method: "squash" }, api, env);
    await merge.call({ taskId: "t1", method: null }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/pull-requests/t1/merge", body: { method: "squash" } },
      { method: "POST", path: "/api/v1/agents/me/pull-requests/t1/merge", body: {} },
    ]);
  });

  it("cancel_task reaches the agent route with the reason, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const cancel = CATALOG.find((t) => t.name === "cancel_task")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof cancel.call>[1];
    expect(cancel.claims).toEqual([]);
    expect(cancel.sideEffect).toBe("write");
    expect(cancel.description).toContain("The rules decide whether a person approves first.");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof cancel.call>[2];
    await cancel.call({ taskId: "t2", reason: "A duplicate of t3." }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks/t2/cancel", body: { reason: "A duplicate of t3." } }]);
  });

  it("change_testing reaches the agent route, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const change = CATALOG.find((t) => t.name === "change_testing")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof change.call>[1];
    expect(change.sideEffect).toBe("write");
    expect(change.description).toContain("The rules decide whether a person approves first.");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof change.call>[2];
    await change.call({ businessFunctionId: "f1", tests: true, reason: "Compare two openings." }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/testing", body: { businessFunctionId: "f1", tests: true, reason: "Compare two openings." } }]);
  });

  it("change_pacing reaches the agent route with only the keys given, takes any agent of the team, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const change = CATALOG.find((t) => t.name === "change_pacing")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof change.call>[1];
    expect(change.sideEffect).toBe("write");
    expect(change.description).toContain("The rules decide whether a person approves first.");
    expect(change.description).not.toContain("Only the team lead");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof change.call>[2];
    await change.call({ businessFunctionId: "f1", planAheadDays: 21, reason: "The review needs three weeks." }, api, env);
    expect(calls).toEqual([{ method: "PATCH", path: "/api/v1/agents/me/pacing", body: { businessFunctionId: "f1", planAheadDays: 21, reason: "The review needs three weeks." } }]);
  });

  it("read_north_star and propose_north_star_change reach the agent routes, take any agent of the team, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const read = CATALOG.find((t) => t.name === "read_north_star")!;
    const propose = CATALOG.find((t) => t.name === "propose_north_star_change")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof read.call>[1];
    expect(read.sideEffect).toBe("read");
    expect(propose.sideEffect).toBe("write");
    expect(propose.description).toContain("The rules decide whether a person approves first.");
    expect(propose.description).not.toContain("Only the team lead");
    expect(describeToolCall("read_north_star").known).toBe(true);
    expect(describeToolCall("propose_north_star_change").known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof read.call>[2];
    await read.call({ businessFunctionId: "f1" }, api, env);
    const body = { businessFunctionId: "f1", statement: "More readers each week", measureKey: "readers", doneValue: 5000, reason: "Readers say more than views." };
    await propose.call(body, api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/north-star?businessFunctionId=f1", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/north-star/changes", body },
    ]);
  });

  /** Plan Task M6, PRD 4.15.4 and 5.1: the six page tools. Any agent of the team keeps a page. The rules decide. */
  it("the page tools reach the agent routes, take any agent of the team, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const names = ["list_team_pages", "read_team_page", "search_team_pages", "keep_team_page", "change_team_page", "retire_team_page"];
    const tools = names.map((name) => CATALOG.find((t) => t.name === name)!);
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof tools)[number]["call"]>[1];
    expect(tools.map((tool) => tool.sideEffect)).toEqual(["read", "read", "read", "write", "write", "write"]);
    for (const tool of tools.slice(3)) {
      expect(tool.description).toContain("The rules decide whether a person approves first.");
      expect(tool.description).not.toContain("Only the team lead");
    }
    for (const name of names) expect(describeToolCall(name).known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<(typeof tools)[number]["call"]>[2];
    const [list, read, search, keep, change, retire] = tools;
    await list!.call({ businessFunctionId: "f1" }, api, env);
    await read!.call({ pageId: "p1" }, api, env);
    await search!.call({ businessFunctionId: "f1", q: "what holds" }, api, env);
    const body = { businessFunctionId: "f1", slug: "a-page", name: "A page", sourceQuery: "A question about the events of the team.", tags: [], readBy: "all" as const, reason: "The team asks it." };
    await keep!.call(body, api, env);
    await change!.call({ pageId: "p1", name: "A new name", reason: "Clearer." }, api, env);
    await retire!.call({ pageId: "p1", reason: "Answered." }, api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/pages?businessFunctionId=f1", body: undefined },
      { method: "GET", path: "/api/v1/agents/me/pages/p1", body: undefined },
      { method: "GET", path: "/api/v1/agents/me/pages/search?businessFunctionId=f1&q=what+holds", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/pages", body },
      { method: "PATCH", path: "/api/v1/agents/me/pages/p1", body: { name: "A new name", reason: "Clearer." } },
      { method: "POST", path: "/api/v1/agents/me/pages/p1/retire", body: { reason: "Answered." } },
    ]);
  });

  it("list_hypotheses, propose_hypothesis and decide_hypothesis reach the agent routes, take any agent of the team, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const list = CATALOG.find((t) => t.name === "list_hypotheses")!;
    const propose = CATALOG.find((t) => t.name === "propose_hypothesis")!;
    const decide = CATALOG.find((t) => t.name === "decide_hypothesis")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof list.call>[1];
    expect(list.sideEffect).toBe("read");
    expect(propose.sideEffect).toBe("write");
    expect(decide.sideEffect).toBe("write");
    expect(decide.description).toContain("The rules decide whether a person approves first.");
    for (const tool of [propose, decide]) expect(tool.description).not.toContain("Only the team lead");
    for (const name of ["list_hypotheses", "propose_hypothesis", "decide_hypothesis"]) expect(describeToolCall(name).known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof list.call>[2];
    await list.call({ businessFunctionId: "f1" }, api, env);
    await list.call({ businessFunctionId: "f1", status: "testing" }, api, env);
    const body = { businessFunctionId: "f1", title: "A short title", statement: "What the team believes, and why it believes it.", measureKey: "readers", expected: { direction: "up" as const, size: "a tenth more", showsBy: "2026-12-15" }, scope: "piece" as const };
    await propose.call(body, api, env);
    await decide.call({ hypothesisId: "h1", status: "held", decision: "The numbers rose.", reason: "Above the spread." }, api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/hypotheses?businessFunctionId=f1", body: undefined },
      { method: "GET", path: "/api/v1/agents/me/hypotheses?businessFunctionId=f1&status=testing", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/hypotheses", body },
      { method: "PATCH", path: "/api/v1/agents/me/hypotheses/h1", body: { status: "held", decision: "The numbers rose.", reason: "Above the spread." } },
    ]);
  });

  it("list_goals, set_goal, change_goal and decide_goal reach the agent routes, take any agent of the team, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
    const [list, set, change, decide] = [tool("list_goals"), tool("set_goal"), tool("change_goal"), tool("decide_goal")];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof list.call>[1];
    expect(list.sideEffect).toBe("read");
    for (const write of [set, change, decide]) {
      expect(write.sideEffect).toBe("write");
      expect(write.description).toContain("The rules decide whether a person approves first.");
      expect(write.description).not.toContain("Only the team lead");
    }
    for (const name of ["list_goals", "set_goal", "change_goal", "decide_goal"]) expect(describeToolCall(name).known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof list.call>[2];
    await list.call({ businessFunctionId: "f1", status: "active" }, api, env);
    const body = { businessFunctionId: "f1", hypothesisId: "h1", measureKey: "readers", target: 200, startOn: "2026-11-01", endOn: "2026-12-01", approach: "What the team does.", reason: "Why." };
    await set.call(body, api, env);
    await change.call({ goalId: "g1", target: 300, reason: "Why." }, api, env);
    await decide.call({ goalId: "g1", status: "missed", reason: "Why." }, api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/goals?businessFunctionId=f1&status=active", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/goals", body },
      { method: "PATCH", path: "/api/v1/agents/me/goals/g1", body: { target: 300, reason: "Why." } },
      { method: "POST", path: "/api/v1/agents/me/goals/g1/decide", body: { status: "missed", reason: "Why." } },
    ]);
  });

  /** Plan 2026-11-24, Task C2: step 1 of the routine "Plan the schedule" reads why the team needs a plan. */
  it("read_plan_needs calls GET /api/v1/agents/me/plan-needs with the business function id", async () => {
    const read = CATALOG.find((t) => t.name === "read_plan_needs")!;
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { reasons: [], goals: [] };
    }) as Parameters<typeof read.call>[1];
    expect(read.sideEffect).toBe("read");
    expect(read.claims).toEqual([]);
    expect(read.description).toBe("Read why your team needs a plan now. It lists goals with no work on the schedule. It lists result checks that finished since your last plan. It lists goals that ended with work in backlog. An empty list means nothing to plan.");
    expect(describeToolCall("read_plan_needs").known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof read.call>[2];
    await read.call({ businessFunctionId: "f1" }, api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/plan-needs?businessFunctionId=f1", body: undefined }]);
  });

  it("hold_plan reaches the agent route and takes any agent of the team (PRD 4.6)", async () => {
    const hold = CATALOG.find((t) => t.name === "hold_plan")!;
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof hold.call>[1];
    expect(hold.sideEffect).toBe("write");
    expect(hold.description).not.toContain("Only the team lead");
    expect(describeToolCall("hold_plan").known).toBe(true);
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof hold.call>[2];
    await hold.call({ goalId: "g1", reason: "Two results come in first." }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/goals/g1/hold-plan", body: { reason: "Two results come in first." } }]);
    expect(z.object(hold.input).safeParse({ goalId: "g1", reason: "" }).success).toBe(false);
  });

  it("write_skill, update_routine, write_plan and hire_agent pass the reason link of PRD 4.11", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<ReturnType<typeof tool>["call"]>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<ReturnType<typeof tool>["call"]>[2];
    for (const name of ["write_skill", "update_routine", "write_plan", "hire_agent"]) expect(tool(name).description).toContain("hypothesisId, goalId or experimentId");
    await tool("update_routine").call({ routineId: "r9", instructions: "Read the test.", reason: "The test needs it.", experimentId: "e1" }, api, env);
    await tool("write_plan").call({ businessFunctionId: "f1", body: "# Plan", reason: "It held.", hypothesisId: "h1" }, api, env);
    expect(calls[0]!.body).toMatchObject({ experimentId: "e1", summary: "The test needs it." });
    expect(calls[1]!.body).toMatchObject({ hypothesisId: "h1" });
  });

  it("start_team_test and decide_team_test reach the agent routes, take any agent of the team, and decide needs otherCausesChecked (PRD 4.10)", async () => {
    const [start, decide] = [CATALOG.find((t) => t.name === "start_team_test")!, CATALOG.find((t) => t.name === "decide_team_test")!];
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof start.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof start.call>[2];
    for (const tool of [start, decide]) {
      expect(tool.sideEffect).toBe("write");
      expect(tool.description).not.toContain("Only the team lead");
      expect(describeToolCall(tool.name).known).toBe(true);
    }
    await start.call({ businessFunctionId: "f1", hypothesisId: "h1", measureKey: "views", change: "Shorter titles.", startOn: "2026-12-01", periodDays: 14 }, api, env);
    await decide.call({ teamTestId: "t9", decision: "kept", otherCausesChecked: "No holiday in either period.", reason: "Views rose." }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/team-tests", body: { businessFunctionId: "f1", hypothesisId: "h1", measureKey: "views", change: "Shorter titles.", startOn: "2026-12-01", periodDays: 14 } },
      { method: "POST", path: "/api/v1/agents/me/team-tests/t9/decide", body: { decision: "kept", otherCausesChecked: "No holiday in either period.", reason: "Views rose." } },
    ]);
    expect(z.object(decide.input).safeParse({ teamTestId: "t9", decision: "kept", reason: "Views rose." }).success).toBe(false);
  });

  it("schedule_work and change_scheduled_work reach the agent routes, take any agent of the team, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
    const [put, change] = [tool("schedule_work"), tool("change_scheduled_work")];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof put.call>[1];
    for (const write of [put, change]) {
      expect(write.sideEffect).toBe("write");
      expect(write.description).toContain("The rules decide whether a person approves first.");
      expect(write.description).not.toContain("Only the team lead");
      expect(describeToolCall(write.name).known).toBe(true);
    }
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof put.call>[2];
    const items = [{ title: "Piece one", assignee: { kind: "agent", id: "a2" }, startsAt: "2026-11-21T09:00:00Z", goalId: "g1" }];
    await put.call({ businessFunctionId: "f1", items }, api, env);
    await change.call({ taskId: "t2", startsAt: "2026-11-22T09:00:00Z" }, api, env);
    await change.call({ taskId: "t3", cancel: true }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/schedule", body: { businessFunctionId: "f1", items } },
      { method: "PATCH", path: "/api/v1/agents/me/schedule/t2", body: { startsAt: "2026-11-22T09:00:00Z" } },
      { method: "PATCH", path: "/api/v1/agents/me/schedule/t3", body: { cancel: true } },
    ]);
  });

  it("choose_repository reaches the agent route, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const choose = CATALOG.find((t) => t.name === "choose_repository")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof choose.call>[1];
    expect(choose.sideEffect).toBe("write");
    expect(choose.needsCodeAccess).toBeFalsy();
    expect(choose.description).toContain("The rules decide whether a person approves first.");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof choose.call>[2];
    await choose.call({ businessFunctionId: "f1", owner: "acme", name: "site", reason: "The pages live here." }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/repository", body: { businessFunctionId: "f1", owner: "acme", name: "site", reason: "The pages live here." } }]);
  });

  it("retire_agent reaches the agent route with the reason, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const retire = CATALOG.find((t) => t.name === "retire_agent")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof retire.call>[1];
    expect(retire.sideEffect).toBe("write");
    expect(retire.description).toContain("The rules decide whether a person approves first.");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof retire.call>[2];
    await retire.call({ agentId: "a2", reason: "The plan no longer needs a writer." }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/agents/a2/retire", body: { reason: "The plan no longer needs a writer." } }]);
  });

  it("create_team, create_function and install_catalog_entry reach the agent routes, and say the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const tools = ["create_team", "create_function", "install_catalog_entry"].map((name) => CATALOG.find((t) => t.name === name)!);
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof tools)[number]["call"]>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<(typeof tools)[number]["call"]>[2];
    for (const tool of tools) {
      expect(tool.sideEffect).toBe("write");
      expect(tool.description).toContain("The rules decide whether a person approves first.");
    }
    await tools[0]!.call({ name: "Research", slug: "research", reason: "No team does research." }, api, env);
    await tools[1]!.call({ teamId: "t2", name: "Docs", slug: "docs", reason: "No function keeps the docs." }, api, env);
    await tools[2]!.call({ solutionKey: "watch-competitors", name: "Battlecards", reason: "Sales asks for battlecards." }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/teams", body: { name: "Research", slug: "research", reason: "No team does research." } },
      { method: "POST", path: "/api/v1/agents/me/business-functions", body: { teamId: "t2", name: "Docs", slug: "docs", reason: "No function keeps the docs." } },
      { method: "POST", path: "/api/v1/agents/me/solutions/install", body: { solutionKey: "watch-competitors", name: "Battlecards", team: null, reason: "Sales asks for battlecards." } },
    ]);
  });

  it("close_pull_request reaches the agent route, and needs code access", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const close = CATALOG.find((t) => t.name === "close_pull_request")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof close.call>[1];
    expect(close.claims).toEqual([]);
    expect(close.sideEffect).toBe("write");
    expect(close.needsCodeAccess).toBe(true);
    expect(close.description).toContain("The rules decide whether a person approves");
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof close.call>[2];
    await close.call({ taskId: "t1" }, api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/pull-requests/t1/close", body: {} }]);
  });

  /** Part 1, Task 6: a tool would make the work better. The agent says so, and goes on without it. */
  it("suggest_connection reaches the agent route, is open to every role, and says it never blocks", async () => {
    const tool = CATALOG.find((t) => t.name === "suggest_connection")!;
    expect(tool.sideEffect).toBe("write");
    expect(tool.claims).toEqual([]);
    expect(tool.description).toBe("Tell the person a tool would make this work better. Say what you could not do without it, and what it cost. Name the tool when you know which one the work needs. It never blocks your work. Do not wait for it.");
    const fn = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
    expect(z.object(tool.input).safeParse({ businessFunctionId: fn, slotKey: "keyword-data", why: "", cost: "x" }).success).toBe(false);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await tool.call(z.object(tool.input).parse({ businessFunctionId: fn, kind: "crm", slotKey: null, why: "No deal data.", cost: "12 leads have no stage." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/connection-suggestions", body: { businessFunctionId: fn, kind: "crm", why: "No deal data.", cost: "12 leads have no stage." } }]);
  });

  /** Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. */
  it("propose_rule proposes a rule with a reason and an effect, and says only the person makes it a rule", async () => {
    const propose = CATALOG.find((t) => t.name === "propose_rule")!;
    expect(propose.sideEffect).toBe("write");
    expect(propose.description).toContain("Only the person makes it a rule.");
    expect(propose.description).toMatch(/limit or a permission the person stated/);
    expect(propose.description).toMatch(/guardrail/);
    expect(propose.description).toContain("Use effect allow when the rule lets the team do something without asking.");
    expect(propose.description).toContain("The server cannot read code, so a condition in the sentence is yours to obey.");
    const shape = z.object(propose.input);
    // The reason and the effect are required, and the act is one of the act kinds the server holds.
    expect(shape.safeParse({ text: "Send nothing before 09:00." }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The person said so." }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The person said so.", effect: "maybe" }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The person said so.", effect: "hold", act: "not_an_act" }).success).toBe(false);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof propose.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await propose.call(shape.parse({ text: "Send nothing before 09:00.", reason: "The person said so.", effect: "hold", act: "send_out_deliverable", businessFunctionId: "f1" }), api, env);
    // An allow rule names its tool. A null connection or tool name widens the rule.
    const tool = { applicationKey: "composio", connectionId: null, toolName: "run_code" };
    await propose.call(shape.parse({ text: "The team may run code that only reads data.", reason: "The person said so.", effect: "allow", tool }), api, env);
    expect(shape.safeParse({ text: "x", reason: "y", effect: "allow", tool: { applicationKey: "composio" } }).success).toBe(false);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/rules", body: { text: "Send nothing before 09:00.", reason: "The person said so.", effect: "hold", act: "send_out_deliverable", businessFunctionId: "f1" } },
      { method: "POST", path: "/api/v1/agents/me/rules", body: { text: "The team may run code that only reads data.", reason: "The person said so.", effect: "allow", tool } },
    ]);
  });

  it("keeps the generic request last", () => {
    expect(liveTools()).toHaveLength(CATALOG.length);
    expect(liveTools().at(-1)?.name).toBe("api_request");
  });
  it("hire_agent is live: it asks at the agent door, hires from a role, and says a rule may hold the hire", async () => {
    const hire = CATALOG.find((t) => t.name === "hire_agent")!;
    expect(hire.stub).toBeUndefined();
    expect(liveTools().map((t) => t.name)).toContain("hire_agent");
    expect(hire.description).toMatch(/rule from the person holds hires/i);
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
    expect(Object.keys(ask.input).sort()).toEqual(["account", "identity", "kind", "origins", "purpose"]);
    expect(ask.description).toMatch(/account the team needs/i);
    expect(ask.description).toMatch(/request_credential/);
    expect(ask.description).not.toMatch(/YouTube|Stripe|Studio/);
    expect(ask.description).toMatch(/identity/);
    expect(ask.description).toMatch(/kind/);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "ar1", status: "pending" };
    }) as Parameters<typeof ask.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/access-requests", body: { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio", origins: [] } }]);
    calls.length = 0;
    await ask.call(z.object(ask.input).parse({ account: "Google Analytics", purpose: "Read the visits.", identity: "googleanalytics" }), api, env);
    await ask.call(z.object(ask.input).parse({ account: "web analytics", purpose: "Read the visits.", kind: "web-analytics" }), api, env);
    expect(calls.map((call) => call.body)).toEqual([
      { account: "Google Analytics", purpose: "Read the visits.", origins: [], identity: "googleanalytics" },
      { account: "web analytics", purpose: "Read the visits.", origins: [], kind: "web-analytics" },
    ]);
    expect(z.object(ask.input).safeParse({ account: "x", purpose: "y", kind: "no-such-kind" }).success).toBe(false);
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
 * Spec 2026-11-03: a deliverable is a work product. A task is one step of it, and the work product carries the stage.
 */
describe("work products and their tasks", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const record = (answer: (path: string) => unknown = () => ({})) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return answer(path);
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;

  it("names no tool after a case", () => {
    for (const t of CATALOG) expect(t.name, t.name).not.toMatch(/case/);
    for (const t of CATALOG) expect(t.description, t.name).not.toMatch(/\bcases?\b|_case\b|work item/i);
  });

  it("has no move_task, and no tool takes a deliverable type or a stage for a task", () => {
    expect(CATALOG.find((t) => t.name === "move_task")).toBeUndefined();
    const create = tool("create_task");
    for (const key of ["deliverableTypeId", "fields", "forStage"]) expect(Object.keys(create.input), key).not.toContain(key);
    expect(Object.keys(tool("update_task").input)).not.toContain("fields");
    for (const t of CATALOG) expect(t.description, t.name).not.toMatch(/move_task|forStage|deliverableTypeId/);
  });

  it("creates a work product at the agent door, by type key and function, with its fields", async () => {
    const { calls, api } = record();
    const create = tool("create_work_product");
    await create.call(z.object(create.input).parse({ title: "Mem0", businessFunctionId: "f1", typeKey: "battlecard", fields: { competitor: "Mem0" }, typeId: null }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/work-products", body: { title: "Mem0", functionId: "f1", typeKey: "battlecard", fields: { competitor: "Mem0" } } }]);
    expect(create.sideEffect).toBe("write");
    expect(create.description).toContain("That stage opens a task for its owner.");
    expect(create.description).toContain("no new one is made");
  });

  it("creates a task as one more step of a work product", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    await create.call(z.object(create.input).parse({ title: "Check the sources", workProductId: "wp1" }), api, env);
    expect(calls[0]?.body).toMatchObject({ title: "Check the sources", workProductId: "wp1" });
    // UX fixes, Task 2: the server picks the parent of work that names none. The tool sends none.
    expect(calls[0]?.body).not.toHaveProperty("parentTaskId");
    expect(create.description).toContain("Create it with create_work_product.");
  });

  it("moves a work product by stage key with its note, and throws the server's sentence on a refusal", async () => {
    const { calls, api } = record();
    const move = tool("move_work_product");
    await move.call(z.object(move.input).parse({ workProductId: "wp1", stageKey: "draft", stageId: null, note: "Cite the pricing page." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/work-products/wp1/move", body: { stageKey: "draft", note: "Cite the pricing page." } }]);
    expect(move.description).toContain("Send it back first, then mark your own task done.");
    expect(move.description).toContain("Do not move it forward when done on a task moves it.");
    // Part E: a move forward carries the task of the stage it enters.
    expect(move.description).toContain("To move it forward: write the task of the stage it enters in task");
    calls.length = 0;
    await move.call(z.object(move.input).parse({ workProductId: "wp1", stageKey: "script", task: { title: "Write the script", description: "Use Part 2 only." } }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/work-products/wp1/move", body: { stageKey: "script", task: { title: "Write the script", description: "Use Part 2 only." } } }]);
    const refused = new ApiCallError(400, { error: { code: "validation_failed", message: "Draft cannot go straight to Published", requestId: "r" } });
    const failing = (async () => {
      throw refused;
    }) as unknown as Parameters<typeof move.call>[1];
    await expect(move.call(z.object(move.input).parse({ workProductId: "wp1", stageKey: "published" }), failing, env)).rejects.toThrow("Draft cannot go straight to Published");
  });

  it("lists and reads work products at the agent door", async () => {
    const { calls, api } = record();
    const list = tool("list_work_products");
    await list.call(z.object(list.input).parse({ businessFunctionId: "f1", open: true, typeKey: null }), api, env);
    await list.call(z.object(list.input).parse({}), api, env);
    await tool("get_work_product").call({ workProductId: "wp1" }, api, env);
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(["GET /api/v1/agents/me/work-products?functionId=f1&open=true", "GET /api/v1/agents/me/work-products", "GET /api/v1/agents/me/work-products/wp1"]);
    expect(list.sideEffect).toBe("read");
  });

  it("reads and writes a work product's deliverable at the agent door", async () => {
    const { calls, api } = record();
    const read = tool("read_deliverable");
    const write = tool("write_deliverable");
    await read.call(z.object(read.input).parse({}), api, env);
    await read.call(z.object(read.input).parse({ workProductId: "wp1", revision: 2 }), api, env);
    await write.call(z.object(write.input).parse({ body: "Text", note: "Added the second section.", title: null }), api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/deliverable" },
      { method: "GET", path: "/api/v1/agents/me/deliverable?workProductId=wp1&revision=2" },
      { method: "PUT", path: "/api/v1/agents/me/deliverable", body: { body: "Text", note: "Added the second section." } },
    ]);
    expect(read.sideEffect).toBe("read");
    expect(write.sideEffect).toBe("write");
    expect(write.description).toContain("Read the deliverable first");
    expect(() => z.object(write.input).parse({ body: "Text" })).toThrow();
  });

  it("merges field values into a work product, and sends only what is set", async () => {
    const { calls, api } = record();
    const update = tool("update_work_product");
    await update.call(z.object(update.input).parse({ workProductId: "wp1", title: null, fields: { "where-we-win": "Recall across sessions." } }), api, env);
    expect(calls).toEqual([{ method: "PATCH", path: "/api/v1/agents/me/work-products/wp1", body: { fields: { "where-we-win": "Recall across sessions." } } }]);
    expect(update.description).toContain("The identity field does not change.");
  });

  /** Part 4: work nobody asked for names the number it moves. */
  it("create_task sends moves, and says top-level work nobody asked for needs it", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    await create.call(z.object(create.input).parse({ title: "Try a new format", parentTaskId: null, moves: "video-views" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks", body: expect.objectContaining({ title: "Try a new format", parentTaskId: null, moves: "video-views" }) }]);
    expect(create.description).toContain("Give moves when you start top-level work nobody asked for");
    expect(create.description).toContain("Such a task without moves is refused.");
  });

  it("says the child names its inputs, and the plan task is never its parent", () => {
    const create = tool("create_task");
    expect(create.description).toContain("Name in the description each input document by its key and each input task by its identifier.");
    // UX fixes, Task 2: the plan task is never the parent of work by default.
    expect(create.description).toContain("The plan task is never the parent of work that names no parent.");
  });

  it("says that done on a deliverable sends it out, and that a rule may hold it", () => {
    const description = tool("update_task").description;
    expect(description).toContain("Done on the last open task of a work product's stage moves the work product to its next stage.");
    expect(description).toContain("A rule may hold that done for the person first.");
    expect(description).toContain("Do not block the task for it.");
    expect(description).not.toContain("and stop");
  });

  /** The battlecards run on 2026-10-31: the Writer asked with request_approval, then resolved, and the person approved each card twice. */
  it("tells the agent to send out a deliverable by marking it done, not by asking for approval", () => {
    expect(tool("request_approval").description).toContain("Do not use it to send out a deliverable. Mark the task of its last step done with update_task.");
  });

  /** Task 3.15: a person acts by approving or answering. Each tool says which, and where the person sees it. */
  it("says request_review and request_approval ask the person to approve, and a change asked wakes the agent", () => {
    for (const name of ["request_review", "request_approval"]) {
      const description = tool(name).description;
      expect(description, name).toContain("Waiting on you");
      expect(description, name).toContain("If they ask for a change, you are woken with their note.");
      expect(description, name).toContain(`call ${name} again`);
    }
    expect(tool("request_review").description).toContain("Their yes marks the task done.");
  });

  /** Task 3.16: agents may hire unless a rule forbids it. */
  it("says a hire starts at once unless a rule holds hires", () => {
    expect(tool("hire_agent").description).toContain("The hire starts at once, unless a rule from the person holds hires.");
    expect(tool("hire_agent").description).not.toContain("inbox");
  });

  it("block_task takes needsPerson and sends it to the server, false by default", async () => {
    const block = tool("block_task");
    expect(block.description).toContain("Set needsPerson to true only when the person must answer before you can go on.");
    expect(block.description).toContain("Any other block wakes the lead of the task's business function, who clears it.");
    const { calls, api } = record();
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await block.call(z.object(block.input).parse({ reason: "Which plan do we compare against?", needsPerson: true }), api, env);
    await block.call(z.object(block.input).parse({ reason: "The docs site is down." }), api, env);
    expect(calls.map((c) => c.body)).toEqual([
      { reason: "Which plan do we compare against?", blockedByTaskIds: [], needsPerson: true },
      { reason: "The docs site is down.", blockedByTaskIds: [], needsPerson: false },
    ]);
  });

  it("reads a plain task with its thread and documents, and no work product", async () => {
    const { calls, api } = record();
    const context = tool("get_task_context");
    const read = (await context.call(z.object(context.input).parse({}), api, env)) as { workProduct: unknown };
    expect(calls.map((call) => call.path)).toEqual(["/api/v1/companies/c1/tasks/t1", "/api/v1/companies/c1/tasks/t1/thread", "/api/v1/companies/c1/documents?ownerKind=task&ownerId=t1"]);
    expect(read.workProduct).toBeNull();
  });

  it("reads the task's work product: its stage now, its stages with owners, and the stage the task served", async () => {
    const detail = {
      id: "wp1",
      title: "Mem0",
      type: { id: "ty1", key: "battlecard", label: "Battlecard", isDeliverable: true },
      fields: { competitor: "Mem0" },
      stage: { id: "s2", key: "review", name: "Review", position: 1, isTerminal: false },
      stages: [
        { id: "s1", key: "draft", name: "Draft", position: 0, isTerminal: false, ownerAgentId: "a1", ownerAgentName: "Writer" },
        { id: "s2", key: "review", name: "Review", position: 1, isTerminal: false, ownerAgentId: "a2", ownerAgentName: "Editor" },
        { id: "s3", key: "published", name: "Published", position: 2, isTerminal: true, ownerAgentId: null, ownerAgentName: null },
      ],
      tasks: { done: 1, total: 2, open: 1, items: [] },
    };
    const { calls, api } = record((path) => (path.endsWith("/tasks/t1") ? { id: "t1", workProductId: "wp1", workProductStageId: "s1" } : path.includes("/work-products/") ? detail : {}));
    const context = tool("get_task_context");
    const read = (await context.call(z.object(context.input).parse({}), api, env)) as { workProduct: Record<string, unknown> };
    expect(calls.at(-1)?.path).toBe("/api/v1/agents/me/work-products/wp1");
    expect(read.workProduct).toMatchObject({
      id: "wp1",
      title: "Mem0",
      stage: { key: "review", name: "Review" },
      stages: [{ key: "draft", name: "Draft", owner: { id: "a1", name: "Writer" } }, { key: "review", name: "Review", owner: { id: "a2", name: "Editor" } }, { key: "published", name: "Published", owner: null }],
      servedStage: { key: "draft", name: "Draft" },
      tasks: { done: 1, total: 2, open: 1 },
    });
    expect(context.description).toContain("the stage this task served");
  });
});

/**
 * P11c D3: the plan answers how. A model that is not told the field exists sends four questions and never the
 * fifth, and the server then refuses every proposal it writes.
 */

describe("record_reading", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const reading = CATALOG.find((t) => t.name === "record_reading")!;
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof reading.call>[1];
    return { calls, api };
  };

  /** Part 4: a number goes in by measure key for one deliverable. The server copies the choices. */
  it("records one reading for a deliverable at the agent door, with no dimensions from the agent", async () => {
    expect(reading.sideEffect).toBe("write");
    const { calls, api } = record();
    await reading.call(z.object(reading.input).parse({ measureKey: "video-views", value: 1200, taskId: "d1", readAt: "2026-11-01T12:00:00.000Z" }), api, env);
    await reading.call(z.object(reading.input).parse({ measureKey: "video-views", value: 1300, workProductId: "wp1", readAt: "2026-11-02T12:00:00.000Z" }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/facts", body: { measureKey: "video-views", value: 1200, taskId: "d1", readAt: "2026-11-01T12:00:00.000Z" } },
      { method: "POST", path: "/api/v1/agents/me/facts", body: { measureKey: "video-views", value: 1300, workProductId: "wp1", readAt: "2026-11-02T12:00:00.000Z" } },
    ]);
  });

  it("sends no task for a number about the whole function, and passes the sample size", async () => {
    const { calls, api } = record();
    await reading.call(z.object(reading.input).parse({ measureKey: "watch-time", value: 3.5, readAt: "2026-11-01T12:00:00.000Z", sampleSize: 40 }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/facts", body: { measureKey: "watch-time", value: 3.5, readAt: "2026-11-01T12:00:00.000Z", sampleSize: 40 } }]);
  });

  it("needs a read time, and says the reading takes the task's work product", () => {
    expect(z.object(reading.input).safeParse({ measureKey: "video-views", value: 1200 }).success).toBe(false);
    expect(reading.description).toContain("Or give taskId, and the reading takes the task's work product.");
    expect(reading.description).toContain("The server copies the work product's choices onto the reading.");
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

  /** Spec 2026-11-03: the wait on an outside party moved from move_task to update_task. An empty text ends it. */
  it("sends who outside holds the work, and an empty text ends the wait", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof update.call>[1];
    await update.call(z.object(update.input).parse({ taskId: "t2", waitingOn: "The printer" }), api, env);
    await update.call(z.object(update.input).parse({ taskId: "t2", waitingOn: "" }), api, env);
    expect(calls.map((call) => call.body)).toEqual([{ waitingOn: "The printer" }, { waitingOn: null }]);
    expect(update.description).toContain("To change a work product's fields, use update_work_product.");
  });

  it("any other failure is passed on as it arrived", async () => {
    const missing = new ApiCallError(404, { error: { code: "not_found", message: "Task not found", requestId: "r" } });
    await expect(update.call(z.object(update.input).parse({ status: "done" }), failing(missing), env)).rejects.toBe(missing);
  });
});

/** Task 4.6: an agent reads the medians per value of one choice to compare two values of it. */
describe("read_progress", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const progress = CATALOG.find((t) => t.name === "read_progress")!;
  const read = async (input: Record<string, unknown>) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof progress.call>[1];
    await progress.call(z.object(progress.input).parse(input), api, env);
    return calls;
  };

  it("reads the function's progress route, and writes nothing", async () => {
    expect(progress.sideEffect).toBe("read");
    expect(await read({ businessFunctionId: "f1" })).toEqual([{ method: "GET", path: "/api/v1/companies/c1/business-functions/f1/progress", body: undefined }]);
  });

  it("passes the choice and the window", async () => {
    expect(await read({ businessFunctionId: "f1", choice: "hook", from: "2026-10-01", to: "2026-10-14" })).toEqual([
      { method: "GET", path: "/api/v1/companies/c1/business-functions/f1/progress?from=2026-10-01&to=2026-10-14&choice=hook", body: undefined },
    ]);
  });

  it("refuses a window that is not a day", () => {
    expect(z.object(progress.input).safeParse({ businessFunctionId: "f1", from: "last week" }).success).toBe(false);
  });
});

/** Part 5, Task 5.3: the look-back after a bad outcome. */
describe("record_lookback", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const lookback = CATALOG.find((t) => t.name === "record_lookback")!;
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof lookback.call>[1];
    return { calls, api };
  };

  it("posts the three answers for the bound task at the agent door", async () => {
    expect(lookback.sideEffect).toBe("write");
    const { calls, api } = record();
    await lookback.call(z.object(lookback.input).parse({ whatWentWrong: "The pricing tier was missing.", why: "I did not read the pricing page.", nextTime: "I read the pricing page first." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/lookbacks", body: { taskId: "t1", whatWentWrong: "The pricing tier was missing.", why: "I did not read the pricing page.", nextTime: "I read the pricing page first." } }]);
  });

  it("takes another task by id, and needs all three answers", async () => {
    const { calls, api } = record();
    await lookback.call(z.object(lookback.input).parse({ taskId: "t9", whatWentWrong: "a", why: "b", nextTime: "c" }), api, env);
    expect(calls[0]!.body).toMatchObject({ taskId: "t9" });
    expect(z.object(lookback.input).safeParse({ whatWentWrong: "a", why: "b" }).success).toBe(false);
    expect(z.object(lookback.input).safeParse({ whatWentWrong: "", why: "b", nextTime: "c" }).success).toBe(false);
  });

  /** Part E1: a look-back on the result of one piece of work. The server adds the readings and the median. */
  it("posts a look-back on a result with the piece, the number and the parts, and no task", async () => {
    const { calls, api } = record();
    await lookback.call(z.object(lookback.input).parse({ workProductId: "w1", measureKey: "win-rate", parts: "The opening names the price.", nextTime: "Name the price first." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/lookbacks", body: { workProductId: "w1", measureKey: "win-rate", parts: "The opening names the price.", nextTime: "Name the price first." } }]);
    const text = lookback.description;
    for (const words of ["workProductId", "parts", "record_reading", "median", "result:high", "result:low"]) expect(text, words).toContain(words);
  });
});

/** Part 6, Task 6.2: the lead of a team shapes its work. Each tool names the function and gives a reason. */
describe("the tools a team's lead shapes its work with", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const callOf = async (name: string, input: Record<string, unknown>) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<ReturnType<typeof tool>["call"]>[1];
    await tool(name).call(z.object(tool(name).input).parse(input), api, env);
    return calls;
  };

  it("each writes, says only the team lead may use it, and needs a reason", () => {
    for (const name of ["declare_deliverable_type", "create_routine", "declare_measure"]) {
      expect(tool(name).sideEffect, name).toBe("write");
      expect(tool(name).description, name).toContain("Only the team lead may do this.");
      expect(tool(name).description, name).toMatch(/reason/);
      expect(Object.keys(tool(name).input), name).toContain("reason");
      expect(Object.keys(tool(name).input), name).toContain("businessFunctionId");
    }
    expect(z.object(tool("declare_deliverable_type").input).safeParse({ businessFunctionId: "f1", key: "summary", label: "Summary" }).success).toBe(false);
  });

  it("declare_deliverable_type posts the type with its fields and choices to the function's route", async () => {
    const calls = await callOf("declare_deliverable_type", {
      businessFunctionId: "f1",
      key: "summary",
      label: "Summary",
      fields: [{ name: "subject", kind: "text", required: true, identity: true }, { name: "angle", choice: true }],
      reason: "The person asked for one summary a week.",
    });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/companies/c1/business-functions/f1/deliverable-types",
        body: {
          key: "summary",
          label: "Summary",
          fields: [
            { name: "subject", kind: "text", required: true, identity: true, choice: false },
            { name: "angle", kind: "text", required: false, identity: false, choice: true },
          ],
          completedBy: null,
          reason: "The person asked for one summary a week.",
        },
      },
    ]);
  });

  it("create_routine posts a scheduled routine for the agent it names", async () => {
    const calls = await callOf("create_routine", {
      businessFunctionId: "f1",
      name: "Weekly summary",
      instructions: "Write this week's summary.",
      schedule: { cron: "0 9 * * 1", timezone: "America/Chicago" },
      assignTo: "a2",
      reason: "The person asked for it every Monday.",
    });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/companies/c1/routines",
        body: {
          name: "Weekly summary",
          instructions: "Write this week's summary.",
          taskTitle: "Weekly summary: {date}",
          agentId: "a2",
          businessFunctionId: "f1",
          trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "America/Chicago" }, enabled: true },
          reason: "The person asked for it every Monday.",
        },
      },
    ]);
  });

  it("create_routine and update_routine post skills when the agent gives them (plan 2026-11-24, Part B)", async () => {
    const base = { businessFunctionId: "f1", name: "Weekly summary", instructions: "Write this week's summary.", schedule: { cron: "0 9 * * 1" }, assignTo: "a2", reason: "The person asked for it." };
    const [created] = await callOf("create_routine", { ...base, skills: ["writing-summaries"] });
    expect(created?.body).toMatchObject({ skills: ["writing-summaries"] });
    const [plain] = await callOf("create_routine", base);
    expect(plain?.body).not.toHaveProperty("skills");
    const [updated] = await callOf("update_routine", { routineId: "r9", skills: [], reason: "The skill moved to the agent." });
    expect(updated?.body).toMatchObject({ skills: [] });
    const [unchanged] = await callOf("update_routine", { routineId: "r9", enabled: false, reason: "The work stopped." });
    expect(unchanged?.body).not.toHaveProperty("skills");
    for (const name of ["create_routine", "update_routine"]) {
      expect(tool(name).description, name).toContain("the slugs of the skills the routine's task uses");
      expect(z.object(tool(name).input).safeParse({ ...base, routineId: "r9", skills: Array.from({ length: 21 }, (_, i) => `s${i}`) }).success, name).toBe(false);
    }
  });

  it("declare_measure posts a number read by an agent or on one page", async () => {
    expect(await callOf("declare_measure", { businessFunctionId: "f1", key: "summaries-read", name: "Summaries read", source: "agent", reason: "The person wants to know who reads them." })).toEqual([
      {
        method: "POST",
        path: "/api/v1/companies/c1/business-functions/f1/measures",
        body: { key: "summaries-read", name: "Summaries read", unit: "count", source: "agent", from: "An agent of the team", origin: null, reason: "The person wants to know who reads them." },
      },
    ]);
    const [browser] = await callOf("declare_measure", { businessFunctionId: "f1", key: "visits", name: "Visits", unit: "count", source: "browser", origin: "https://stats.example.test", reason: "The person reads it there." });
    expect(browser?.body).toMatchObject({ source: "browser", origin: "https://stats.example.test", from: "stats.example.test" });
    expect(z.object(tool("declare_measure").input).safeParse({ businessFunctionId: "f1", key: "k", name: "K", source: "connector", reason: "r" }).success).toBe(false);
  });

  it("declare_measure sends settleDays, and declare_deliverable_type sends resultAfterHours, when the agent gives them (PRD 4.5)", async () => {
    const [measure] = await callOf("declare_measure", { businessFunctionId: "f1", key: "signups", name: "Sign-ups", source: "agent", settleDays: 2, reason: "The person counts sign-ups each week." });
    expect(measure?.body).toMatchObject({ settleDays: 2 });
    const [type] = await callOf("declare_deliverable_type", { businessFunctionId: "f1", key: "summary", label: "Summary", resultAfterHours: 48, reason: "The person asked for one summary a week." });
    expect(type?.body).toMatchObject({ resultAfterHours: 48 });
    expect(tool("declare_measure").description).toContain("settleDays");
    expect(tool("declare_deliverable_type").description).toContain("resultAfterHours");
  });
});

/** Part 8: the transcript showed "Used move task" for a call it should name. Every tool reads as a sentence. */
describe("tool labels", () => {
  it("gives every tool of the catalog a sentence in the transcript", () => {
    const unnamed = CATALOG.map((t) => t.name).filter((name) => !describeToolCall(`mcp__hindsight_os__hos_${name}`).known);
    expect(unnamed).toEqual([]);
  });
});

/**
 * Run five: Codex sends null for each optional field it does not set. A tool refused that call, so the agent
 * could not file the work. On the task tools, null means the field is not set.
 */
describe("the task tools take null for a field that is not set", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const required: Record<string, string[]> = { create_task: ["title"], update_task: [], create_work_product: ["title"], move_work_product: ["workProductId"], list_work_products: [], update_work_product: ["workProductId"], request_review: ["summary"] };

  it.each(Object.keys(required))("%s takes null for each field it does not require", (name) => {
    const t = tool(name);
    const given: Record<string, unknown> = { title: "Check the pricing page", summary: "The card is ready.", workProductId: "wp1" };
    const args = Object.fromEntries(Object.keys(t.input).map((key) => [key, required[name]!.includes(key) ? given[key] : null]));
    const parsed = z.object(t.input).safeParse(args);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("create_task sends no null work product, and keeps the null parent of top-level work", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    await create.call(z.object(create.input).parse({ title: "Check the pricing page", workProductId: null, assigneeAgentId: null, moves: null, description: null }), api, env);
    expect(calls[0]?.body).toEqual({ title: "Check the pricing page", priority: 0, blockedByTaskIds: [] });
    const root = record();
    await create.call(z.object(create.input).parse({ title: "Try a new format", parentTaskId: null, moves: "video-views", workProductId: null }), root.api, env);
    expect(root.calls[0]?.body).toMatchObject({ parentTaskId: null, moves: "video-views" });
    expect(root.calls[0]?.body).not.toHaveProperty("workProductId");
  });

  it("update_task sends only the fields that are set", async () => {
    const { calls, api } = record();
    const update = tool("update_task");
    await update.call(z.object(update.input).parse({ taskId: null, title: null, description: null, status: "done", priority: null, resolution: "The card is out.", waitingOn: null }), api, env);
    expect(calls).toEqual([{ method: "PATCH", path: "/api/v1/companies/c1/tasks/t1", body: { status: "done", resolution: "The card is out." } }]);
  });

  it("request_review asks on the bound task when taskId is null", async () => {
    const { calls, api } = record();
    const review = tool("request_review");
    await review.call(z.object(review.input).parse({ taskId: null, summary: "The card is ready." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks/t1/request-review", body: { summary: "The card is ready." } }]);
  });
});

describe("set_target", () => {
  it("posts its input to the target route, and refuses a day that is not a date", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const input = { businessFunctionId: "f1", measureKey: "clicks-from-search", target: 1000, targetBy: "2027-02-01", reason: "Up from 631 a week" };
    const tool = CATALOG.find((t) => t.name === "set_target")!;
    await tool.call(z.object(tool.input).parse(input), api, {} as never);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/kpi-targets", body: input }]);
    expect(z.object(tool.input).safeParse({ ...input, targetBy: "next spring" }).success).toBe(false);
    expect(tool.claims).toEqual([]);
  });
});

describe("set_cadence", () => {
  it("puts the promise on the cadence route, and refuses a time that is not a time of day", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const tool = CATALOG.find((t) => t.name === "set_cadence")!;
    const input = { businessFunctionId: "f1", kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3, reason: "The person's answer" };
    await tool.call(z.object(tool.input).parse(input), api, {} as never);
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/api/v1/agents/me/commitment",
        body: { businessFunctionId: "f1", commitment: { kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", count: null, periodMinutes: null, withinMinutes: null, wipCap: 3 }, reason: "The person's answer" },
      },
    ]);
    expect(z.object(tool.input).safeParse({ ...input, times: ["evening"] }).success).toBe(false);
    expect(tool.claims).toEqual([]);
    expect(tool.sideEffect).toBe("write");
  });
});

describe("the test tools", () => {
  it("start a test, list the tests of a function and decide one, all under the agent door", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const run = (name: string, input: Record<string, unknown>) => {
      const tool = CATALOG.find((t) => t.name === name)!;
      return tool.call(z.object(tool.input).parse(input), api, {} as never);
    };
    const test = { businessFunctionId: "f1", question: "Which kind wins", choiceField: "page-kind", values: ["a", "b"], measureKey: "clicks", expected: "A wins", reviewOn: "2026-12-09" };
    await run("start_experiment", test);
    await run("list_experiments", { businessFunctionId: "f1" });
    await run("decide_experiment", { experimentId: "e1", decision: "extended", result: "Too few pieces.", reviewOn: "2026-12-23" });
    await run("decide_experiment", { experimentId: "e1", decision: "kept", value: "a", result: "A won." });
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/experiments", body: test },
      { method: "GET", path: "/api/v1/agents/me/experiments?businessFunctionId=f1", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/experiments/e1/decide", body: { decision: "extended", result: "Too few pieces.", reviewOn: "2026-12-23" } },
      { method: "POST", path: "/api/v1/agents/me/experiments/e1/decide", body: { decision: "kept", value: "a", result: "A won." } },
    ]);
    const decide = CATALOG.find((t) => t.name === "decide_experiment")!;
    expect(decide.description).toContain("Give kept when one value won, dropped when neither won, and extended with a new review day when a side has too few pieces.");
    expect(decide.description).toContain("Give value");
    const start = CATALOG.find((t) => t.name === "start_experiment")!;
    expect(z.object(start.input).safeParse({ ...test, values: ["a", "b", "c"] }).success).toBe(false);
    expect(z.object(start.input).safeParse({ ...test, reviewOn: "next month" }).success).toBe(false);
  });
});

/** Part C1: the agent changes its team's skills. */
describe("the skill tools", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const callOf = async (name: string, input: Record<string, unknown>) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<ReturnType<typeof tool>["call"]>[1];
    await tool(name).call(z.object(tool(name).input).parse(input), api, env);
    return calls;
  };

  it("list_skills and get_skill read the team's skills at the agent door", async () => {
    expect(tool("list_skills").sideEffect).toBe("read");
    expect(tool("get_skill").sideEffect).toBe("read");
    expect(await callOf("list_skills", {})).toEqual([{ method: "GET", path: "/api/v1/agents/me/skills", body: undefined }]);
    expect(await callOf("get_skill", { slug: "a-skill" })).toEqual([{ method: "GET", path: "/api/v1/agents/me/skills/a-skill", body: undefined }]);
    expect(await callOf("get_skill", { slug: "a-skill", version: 2 })).toEqual([{ method: "GET", path: "/api/v1/agents/me/skills/a-skill?version=2", body: undefined }]);
  });

  it("write_skill posts the slug, the files, the agents and the reason, and needs the reason", async () => {
    const write = tool("write_skill");
    expect(write.sideEffect).toBe("write");
    const body = { slug: "a-skill", files: [{ path: "SKILL.md", body: "---\nname: a-skill\ndescription: d\n---\n" }], agentIds: ["a2"], reason: "Four pieces show it." };
    expect(await callOf("write_skill", body)).toEqual([{ method: "POST", path: "/api/v1/agents/me/skills", body }]);
    expect(z.object(write.input).safeParse({ slug: "a-skill", files: body.files }).success).toBe(false);
    expect(z.object(write.input).safeParse({ ...body, reason: "" }).success).toBe(false);
    expect(write.description).toContain("Give reason: the findings behind the change");
  });
});

/** Part D1: the agent reads its team's memory. */
describe("the recall tool", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const recall = () => CATALOG.find((t) => t.name === "recall")!;

  it("posts the query and the tags to the agent door, and reads only", async () => {
    expect(recall().sideEffect).toBe("read");
    expect(recall().claims).toEqual([]);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { items: [] };
    }) as Parameters<ReturnType<typeof recall>["call"]>[1];
    await recall().call(z.object(recall().input).parse({ query: "What opens a piece well?", tags: ["kind:lookback"] }), api, env);
    await recall().call(z.object(recall().input).parse({ query: "What opens a piece well?" }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/recall", body: { query: "What opens a piece well?", tags: ["kind:lookback"] } },
      { method: "POST", path: "/api/v1/agents/me/recall", body: { query: "What opens a piece well?", tags: [] } },
    ]);
    expect(z.object(recall().input).safeParse({ query: "" }).success).toBe(false);
  });

  it("says which tags narrow the search, and names no domain", () => {
    const text = recall().description;
    expect(text).toContain("Give tags to narrow the search");
    expect(text).toContain("fn:");
    expect(text).toContain("routine:");
    expect(text).toContain("kind:");
    expect(text).not.toMatch(/video|channel|subscriber|follower|YouTube/i);
  });
});

/** Plan Task F1: the library of the team, the skill of a task, and the items of a reflection. */
describe("use_skill, record_reflection and search_library", () => {
  const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<ReturnType<typeof tool>["call"]>[1];
    return { calls, api };
  };

  it("use_skill names the skill of the bound task at the agent door", async () => {
    const { calls, api } = record();
    const t = tool("use_skill");
    expect(t.sideEffect).toBe("write");
    await t.call(z.object(t.input).parse({ skill: "doing-a" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks/t1/skill", body: { skill: "doing-a" } }]);
  });

  it("record_reflection takes at most three items, each a tool lesson or a text", async () => {
    const t = tool("record_reflection");
    const parse = (items: unknown[]) => z.object(t.input).safeParse({ items });
    expect(parse([{ tool: "x", mistake: "m", fix: "f" }, { text: "t" }]).success).toBe(true);
    expect(parse([{ text: "1" }, { text: "2" }, { text: "3" }, { text: "4" }]).success).toBe(false);
    expect(parse([]).success).toBe(false);
    expect(parse([{ tool: "x", mistake: "m" }]).success).toBe(false);
    const { calls, api } = record();
    await t.call(z.object(t.input).parse({ items: [{ text: "t" }] }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks/t1/reflection", body: { items: [{ text: "t" }] } }]);
    expect(t.description).toContain("only on a reflection task");
  });

  it("search_library reads the organization's library by the words given, and sends the team filter when given", async () => {
    const t = tool("search_library");
    expect(t.sideEffect).toBe("read");
    const { calls, api } = record();
    await t.call(z.object(t.input).parse({ query: "two words" }), api, env);
    await t.call(z.object(t.input).parse({ query: "two words", teams: ["team-a", "team-b"] }), api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/library?q=two+words", body: undefined },
      { method: "GET", path: "/api/v1/agents/me/library?q=two+words&teams=team-a%2Cteam-b", body: undefined },
    ]);
    expect(t.description).toContain("teams");
  });

  /** Plan Task F2: a reviewer that sends only checks sends the call it sent before. */
  it("record_review sends checks alone as before, and lessonChecks when given", async () => {
    const t = tool("record_review");
    const { calls, api } = record();
    await t.call(z.object(t.input).parse({ workProductId: "wp1", checks: [{ ruleKey: "k1", passed: true }] }), api, env);
    await t.call(z.object(t.input).parse({ workProductId: "wp1", lessonChecks: [{ lessonId: "l1", passed: false, note: "n" }] }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/work-products/wp1/review", body: { checks: [{ ruleKey: "k1", passed: true }] } },
      { method: "POST", path: "/api/v1/agents/me/work-products/wp1/review", body: { lessonChecks: [{ lessonId: "l1", passed: false, note: "n" }] } },
    ]);
  });

  it("names no domain and gives no example output", () => {
    for (const name of ["use_skill", "record_reflection", "search_library"]) {
      const words = tool(name).description;
      expect(words, name).not.toMatch(/\b(video|channel|subscriber|follower|profile|views?)\b/i);
      expect(words, name).not.toMatch(/e\.g\.|for example|such as "/i);
    }
  });
});
