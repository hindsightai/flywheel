import { z } from "zod";
import { CATALOG, CLAIMS, liveTools } from "../src/catalog";
import { ASK_PROMPT_MAX, ASK_SHORT_PROMPT, describeToolCall } from "@hindsightai/shared";
import { ApiCallError } from "../src/client";
import { toolsFor } from "../src/server";

const draft = { subject: "Choose a name for the launch", body: "We are preparing the launch page. Which name should we put on it?", deliveryKey: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e0001" };

describe("tool catalog", () => {
  it.each(["suggest_tasks", "request_review", "ask_user_questions", "request_approval", "request_access"])("%s requires a message from the agent", name => {
    const tool = CATALOG.find(tool => tool.name === name)!;
    const schema = z.object({ draft: tool.input.draft! });
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ draft }).success).toBe(true);
  });

  it("sends a readable document with an addressed private reply", async () => {
    const reply = CATALOG.find(tool => tool.name === "reply_to_message")!;
    const api = vi.fn().mockResolvedValue({});
    const env = { apiUrl: "http://flywheel.test", apiKey: "test", companyId: "c", agentId: "a", runId: "r", taskId: "t" };
    const address = { turnId: crypto.randomUUID(), deliveryKey: crypto.randomUUID(), intent: "final" };
    const document = { title: "Maintenance checklist", body: "# Before the inspection\n\nCheck the pressure." };
    const schema = z.object(reply.input);
    await reply.call(schema.parse({ ...address, body: "Here is the checklist.", document }), api, env);
    expect(api).toHaveBeenCalledWith("POST", "/api/v1/companies/c/tasks/t/comments", {
      body: "Here is the checklist.", privateReply: { ...address, document },
    });
    expect(schema.safeParse({ ...address, body: "Here it is.", document: { ...document, body: " " } }).success).toBe(false);
  });

  /** What to ask a person is in the skill asking-the-person-to-answer-or-approve. The description says what the call does. */
  it("ask_user_questions says what the call does, and leaves what to ask to the skill", () => {
    const description = CATALOG.find((t) => t.name === "ask_user_questions")?.description ?? "";
    expect(description).toContain("The task goes on while the boss answers, and you are woken on the task with the answers.");
    expect(description).toContain("Set stopsTheTask to true when the task cannot go on without the answer. The task then waits until the boss answers.");
    expect(description).not.toMatch(/Never ask|Ask in words/);
    expect(description).toContain("Inbox shows the prompts and options directly below draft.body");
    expect(description).not.toContain("personal message explaining the goal");
  });

  // Issue #10: the tool refuses a long prompt before the call, with the server's sentence.
  it("ask_user_questions refuses a prompt over 400 characters, and says what to cut", () => {
    const ask = CATALOG.find((t) => t.name === "ask_user_questions")!;
    const asked = (prompt: string) => z.object(ask.input).safeParse({ draft, title: "Which?", questions: [{ id: "q1", prompt, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }] });
    expect(asked("x".repeat(ASK_PROMPT_MAX)).success).toBe(true);
    expect(asked("x".repeat(ASK_PROMPT_MAX + 1)).error?.issues.map((issue) => issue.message)).toEqual([ASK_SHORT_PROMPT]);
  });

  it("withdraw_question closes the agent's own open question by its id", async () => {
    const tool = CATALOG.find((t) => t.name === "withdraw_question")!;
    expect(tool.claims).toEqual([]);
    expect(tool.sideEffect).toBe("write");
    expect(tool.description).toContain("You can withdraw only your own question, and only while the boss has not answered it.");
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "in1", status: "withdrawn" };
    }) as Parameters<typeof tool.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const message = "I found the answer in the brief, so I’m withdrawing my question.";
    expect(z.object(tool.input).safeParse({ interactionId: "in1" }).success).toBe(false);
    await tool.call(z.object(tool.input).parse({ interactionId: "in1", message }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/interactions/in1/withdraw", body: { message } }]);
  });

  it("retrieves a page of edits and submits the chosen citation alongside the lead's explanation", async () => {
    const context = CATALOG.find(tool => tool.name === "get_feedback_context")!;
    const record = CATALOG.find(tool => tool.name === "record_feedback_decision")!;
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c", agentId: "a", runId: "r", taskId: "t" };
    const api = vi.fn().mockResolvedValue({});
    const id = crypto.randomUUID();
    const selection = { sourceId: "comment:" + id, effect: { kind: "revision", id }, cursor: "page-2" };
    await context.call(z.object(context.input).parse({ selection }), api, env);
    const path = "/api/v1/agents/me/feedback-decisions";
    expect(api).toHaveBeenCalledWith("GET", path + "?" + new URLSearchParams({ sourceId: selection.sourceId, effectKind: "revision", effectId: id, cursor: selection.cursor }));
    const input = { sourceId: selection.sourceId, expectedRevision: 0, changes: [{
      entryId: crypto.randomUUID(), scope: "ongoing", stageIds: [], decidedBy: "lead",
      decisionQuote: "I chose daily checks.", change: "The team checks every morning.", reason: "Catch errors sooner.",
      effect: { ...selection.effect, citationId: "a".repeat(64) },
    }] };
    await record.call(z.object(record.input).parse(input), api, env);
    expect(api).toHaveBeenCalledWith("POST", path, input);
  });

  it("request_task_changes sends the instructions from the bound review", async () => {
    const tool = CATALOG.find(t => t.name === "request_task_changes");
    expect(tool).toBeDefined();
    const api = vi.fn().mockResolvedValue({});
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c", agentId: "a", runId: "r", taskId: "review" };
    await tool!.call({ authorTaskId: "draft", instructions: "Check the source." }, api, env);
    expect(api).toHaveBeenCalledWith("POST", "/api/v1/agents/me/tasks/review/request-changes", { authorTaskId: "draft", instructions: "Check the source." });
    expect(tool!.claims).toEqual([]);
  });

  it("lists create_task for an agent with no delegation claim", () => {
    expect(toolsFor({ claims: [] }).map((entry) => entry.name)).toContain("create_task");
  });

  /** P18: an agent reads every tool description. None of them calls the person "the Boss". */
  it("never calls the boss the Boss in a tool description", () => {
    for (const t of CATALOG) expect(t.description, t.name).not.toMatch(/\bBoss\b/);
  });

  it("list_connections reads what the agent can reach, and names a kind when one is given", async () => {
    const tool = CATALOG.find((t) => t.name === "list_connections")!;
    expect(tool.sideEffect).toBe("read");
    expect(tool.claims).toEqual(["tools:read"]);
    expect(tool.description).not.toMatch(/YouTube|Stripe|Slack|Notion/);
    expect(tool.description).toContain("To ask the boss to connect a tool, use request_access.");
    expect(tool.description).not.toContain("Use it to pick where the work is delivered.");
    const calls: { method: string; path: string }[] = [];
    const api = (async (method: string, path: string) => {
      calls.push({ method, path });
      return { connections: [], kind: null };
    }) as Parameters<typeof tool.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await tool.call({ kind: "crm" }, api, env);
    await tool.call({}, api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/connections?kind=crm" }, { method: "GET", path: "/api/v1/agents/me/connections" }]);
  });

  it("lists the P2 tool set with unique names, each with a declared claim set and a side-effect class", () => {
    expect(CATALOG.map((t) => t.name)).toEqual([
      "me", "inbox", "list_agents", "get_agent", "list_tasks", "get_task", "get_task_context", "list_comments", "list_documents", "get_document", "list_document_revisions", "read_document_review", "respond_to_review_comment",
      "create_task", "update_task", "cancel_task", "create_work_product", "move_work_product", "record_review", "stop_work_product", "list_work_products", "find_similar_work", "read_similar_work", "get_work_memory_context", "write_work_memory_source", "record_work_summary", "get_feedback_context", "record_feedback_decision", "read_feedback_decision", "reflect_on_feedback_decisions", "read_lookback_source", "reflect_on_lookbacks", "complete_lookback", "reconcile_publication", "record_work_product_evidence", "manage_work_definition", "configure_work_product_evidence", "get_work_product", "update_work_product", "request_delivery_review", "record_delivery_review", "read_delivery", "set_delivery_spec", "save_work_product", "read_deliverable", "write_deliverable", "checkout_task", "release_task", "reply_to_message", "add_comment", "report_progress", "upsert_document", "edit_document", "change_charter", "attach_file", "read_task_file", "hand_over", "suggest_tasks", "request_task_changes", "request_review", "block_task", "set_dependencies", "schedule_wake", "transfer_delegation", "reassign_task", "hire_agent", "retire_agent", "create_team", "create_function", "install_catalog_entry", "ask_user_questions", "reply_to_request", "withdraw_question", "request_approval",
      "request_credential", "request_access", "list_access_requests", "recheck_access_request", "acknowledge_access_answer", "classify_access_request", "verify_access", "list_connections",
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
      "suggest_connection",
      "collect_source_readings",
      "record_reading",
      "report_result_check",
      "use_skill",
      "read_dashboard_layout",
      "update_dashboard_layout",
      "read_progress",
      "list_deliverable_types",
      "declare_deliverable_type",
      "create_routine",
      "list_routines",
      "update_routine",
      "delete_routine",
      "declare_measure",
      "inspect_measures",
      "configure_metric_source",
      "rename_measure",
      "set_target",
      "set_cadence",
      "start_experiment",
      "list_experiments",
      "decide_experiment",
      "list_skills",
      "get_skill",
      "write_skill",
      "edit_skill",
      "list_stages",
      "update_stage",
      "add_stage",
      "remove_stage",
      "list_rules",
      "list_notes_of_the_person",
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
    expect(upsert.description).toContain("Assignment-specific evidence and decisions belong on the task or review");
    expect(CATALOG.find((t) => t.name === "list_documents")!.description).toContain("references used across assignments");
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof upsert.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await upsert.call(z.object(upsert.input).parse({ baseRevisionId: null, key: "competitor-list", title: "Competitor list", body: "# Competitor list", ownerKind: "pipeline", ownerId: "p1" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/documents", body: { baseRevisionId: null, key: "competitor-list", title: "Competitor list", body: "# Competitor list", ownerKind: "pipeline", ownerId: "p1" } }]);
  });

  it("create_task, update_task and move_work_product send the documents that the maker attaches", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const call = (name: string, args: Record<string, unknown>) => {
      const tool = CATALOG.find((t) => t.name === name)!;
      return tool.call(z.object(tool.input).parse(args) as never, api, env);
    };
    await call("create_task", { title: "Write the page", documentIds: ["d1", "d2"] });
    await call("create_task", { title: "Check the links", documentIds: null });
    await call("update_task", { documentIds: [] });
    await call("update_task", { priority: 2, documentIds: null });
    await call("move_work_product", { workProductId: "w1", stageKey: "draft", task: { title: "Write the page", description: "1. Write it.", documentIds: ["d1"] } });
    expect(calls.map((entry) => entry.body)).toEqual([
      expect.objectContaining({ title: "Write the page", documentIds: ["d1", "d2"] }),
      expect.not.objectContaining({ documentIds: expect.anything() }),
      { documentIds: [] },
      { priority: 2 },
      { stageKey: "draft", task: { title: "Write the page", description: "1. Write it.", documentIds: ["d1"] } },
    ]);
    for (const name of ["create_task", "update_task"]) {
      const tool = CATALOG.find((t) => t.name === name)!;
      expect(z.object(tool.input).safeParse({ title: "x", documentIds: Array.from({ length: 21 }, (_, n) => `d${n}`) }).success, name).toBe(false);
      expect(tool.description, name).toContain("documentIds");
    }
    expect(CATALOG.find((t) => t.name === "move_work_product")!.description).toContain("documentIds");
  });

  it("edit_document sends only the change and its note, and no field that the agent did not set", async () => {
    const edit = CATALOG.find((t) => t.name === "edit_document")!;
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof edit.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const call = (args: Record<string, unknown>) => edit.call(z.object(edit.input).parse(args), api, env);
    await call({ documentId: "d1", note: "A new row.", append: "| Blog | 1 |", replace: null });
    await call({ documentId: "d1", note: "Home has 4 links.", replace: { find: "| Home | 3 |", with: "| Home | 4 |" } });
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/documents/d1/edit", body: { note: "A new row.", append: "| Blog | 1 |" } },
      { method: "POST", path: "/api/v1/agents/me/documents/d1/edit", body: { note: "Home has 4 links.", replace: { find: "| Home | 3 |", with: "| Home | 4 |" } } },
    ]);
    expect(() => z.object(edit.input).parse({ documentId: "d1", append: "x" })).toThrow();
  });

  it("change_charter sends the reason, the 1 change and the agent when one is given to the charter route, and has a label", async () => {
    const tool = CATALOG.find((t) => t.name === "change_charter")!;
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof tool.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const call = (args: Record<string, unknown>) => tool.call(z.object(tool.input).parse(args), api, env);
    await call({ reason: "The boss asked.", replace: { find: "every claim", with: "each number" }, append: null, body: null });
    await call({ reason: "The boss asked.", append: "Lead with the number." });
    await call({ reason: "The boss asked.", body: "Write short." });
    await call({ agentId: "a2", reason: "The boss asked.", append: "Lead with the number." });
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/charter", body: { reason: "The boss asked.", replace: { find: "every claim", with: "each number" } } },
      { method: "POST", path: "/api/v1/agents/me/charter", body: { reason: "The boss asked.", append: "Lead with the number." } },
      { method: "POST", path: "/api/v1/agents/me/charter", body: { reason: "The boss asked.", body: "Write short." } },
      { method: "POST", path: "/api/v1/agents/me/charter", body: { agentId: "a2", reason: "The boss asked.", append: "Lead with the number." } },
    ]);
    expect(() => z.object(tool.input).parse({ append: "x" })).toThrow();
    expect(toolsFor({ claims: [] }).some((t) => t.name === "change_charter")).toBe(true);
    expect(describeToolCall("mcp__flywheel__flywheel_change_charter")).toMatchObject({ known: true, label: "Changed a charter" });
    for (const name of ["upsert_document", "edit_document"]) expect(CATALOG.find((t) => t.name === name)!.description, name).toContain("To change your charter, use change_charter.");
  });

  it("edit_document has the claims and the side effect of upsert_document, and a label", () => {
    const edit = CATALOG.find((t) => t.name === "edit_document")!;
    const upsert = CATALOG.find((t) => t.name === "upsert_document")!;
    expect(edit.claims).toEqual(upsert.claims);
    expect(edit.sideEffect).toBe(upsert.sideEffect);
    expect(edit.stub).toBe(upsert.stub);
    for (const claims of [[], ["discovery:tasks:read"]]) expect(toolsFor({ claims }).some((t) => t.name === "edit_document"), claims.join()).toBe(toolsFor({ claims }).some((t) => t.name === "upsert_document"));
    expect(describeToolCall("mcp__flywheel__flywheel_edit_document")).toMatchObject({ known: true, label: "Changed 1 part of a document" });
    expect(edit.description).toContain("To write the plan, use write_plan.");
  });

  it("get_document reads the whole document, its outline, or the sections under 1 heading", async () => {
    const get = CATALOG.find((t) => t.name === "get_document")!;
    const calls: string[] = [];
    const api = (async (method: string, path: string) => {
      calls.push(`${method} ${path}`);
      return {};
    }) as Parameters<typeof get.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const call = (args: Record<string, unknown>) => get.call(z.object(get.input).parse(args), api, env);
    await call({ documentId: "d1" });
    await call({ documentId: "d1", outline: false, section: null });
    await call({ documentId: "d1", outline: true });
    await call({ documentId: "d1", section: "Tone & voice" });
    expect(calls).toEqual([
      "GET /api/v1/companies/c1/documents/d1",
      "GET /api/v1/companies/c1/documents/d1",
      "GET /api/v1/companies/c1/documents/d1/outline",
      "GET /api/v1/companies/c1/documents/d1/sections?heading=Tone%20%26%20voice",
    ]);
    expect(() => call({ documentId: "d1", outline: true, section: "Voice" })).toThrow("A call takes outline or section.");
    expect(calls).toHaveLength(4);
    expect(get.sideEffect).toBe("read");
    expect(get.claims).toEqual([]);
  });

  it("distinguishes the reviewer note from the authorized delivery", () => {
    const update = CATALOG.find(t => t.name === "update_task")!;
    expect((update.input.reviewOffer as z.ZodType).description).toContain("Flywheel states what approval authorizes");
  });

  it("list_documents says that each document has its size, the day of its last change and the note of that change", () => {
    const description = CATALOG.find((t) => t.name === "list_documents")!.description;
    expect(description).toContain("pipelineId");
    expect(description).toContain("businessFunctionId");
    expect(CATALOG.find(t => t.name === "update_task")!.description).toContain("workProductId and stageKey");
    for (const field of ["chars", "changedOn", "note"]) expect(description, field).toContain(field);
  });

  /** Part 9 pass test, M2: an agent could not find a deliverable type's ID. It reads its own team's types. */
  it("list_deliverable_types reads the types of the agent's own team", async () => {
    const list = CATALOG.find((t) => t.name === "list_deliverable_types")!;
    expect(list.description).not.toContain("the role that creates one");
    const calls: { method: string; path: string }[] = [];
    const api = (async (method: string, path: string) => {
      calls.push({ method, path });
      return { items: [] };
    }) as Parameters<typeof list.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const fn = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
    const write = CATALOG.find((t) => t.name === "write_plan")!;
    expect(write.description).toContain("Only the team lead may do this.");
    expect(write.description).toContain("Optional plans require no approval or north star");
    expect(write.description).toContain("no permission to publish");
    expect((write.input.body as z.ZodType).description).toContain("strategy");

    expect(write.description).not.toMatch(/seven headings|complete plan/);
    expect(z.object(write.input).safeParse({ baseRevisionId: null, businessFunctionId: fn, body: "# Plan" }).success).toBe(false);
    await write.call(z.object(write.input).parse({ baseRevisionId: null, businessFunctionId: fn, body: "# Plan", reason: "First version." }), api, env);
    expect(write.description).toContain("Only explicit plan-first workflows support name, tests and hires");
    expect(z.object(write.input).safeParse({ baseRevisionId: null, businessFunctionId: fn, body: "# Plan", reason: "x", name: "" }).success).toBe(false);
    await write.call(z.object(write.input).parse({ baseRevisionId: null, businessFunctionId: fn, body: "# Plan", reason: "Named.", name: "Field sales" }), api, env);
    const ask = CATALOG.find((t) => t.name === "request_plan_approval")!;
    expect(ask.description).toContain("The rules decide whether the boss accepts the plan.");
    expect(ask.description).not.toMatch(/Ask the boss to accept/);
    expect(ask.description).toContain("Optional operating plans have no approval step.");
    expect(ask.description).not.toMatch(/Write the plan first|Then hire/);
    await ask.call(z.object(ask.input).parse({ businessFunctionId: fn }), api, env);
    const hire = CATALOG.find((t) => t.name === "hire_agent")!;
    expect(hire.description).toContain("Give charter: the charter of the agent for this job, at most 2,000 characters.");
    expect(z.object(hire.input).safeParse({ role: "researcher", charter: "x".repeat(2001) }).success).toBe(false);
    await hire.call(z.object(hire.input).parse({ role: "researcher", rationale: "Parallel work.", charter: "# Researcher" }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/plan", body: { baseRevisionId: null, businessFunctionId: fn, body: "# Plan", reason: "First version." } },
      { method: "POST", path: "/api/v1/agents/me/plan", body: { baseRevisionId: null, businessFunctionId: fn, body: "# Plan", reason: "Named.", name: "Field sales" } },
      { method: "POST", path: "/api/v1/agents/me/plan/approval", body: { businessFunctionId: fn } },
      { method: "POST", path: "/api/v1/agents/me/hires", body: { role: "researcher", rationale: "Parallel work.", charter: "# Researcher", taskId: "t1" } },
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
    expect(cancel.description).toContain("The rules decide whether the boss approves first.");
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof cancel.call>[2];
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
    expect(change.description).toContain("The rules decide whether the boss approves first.");
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof change.call>[2];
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
    expect(change.description).toContain("The rules decide whether the boss approves first.");
    expect(change.description).not.toContain("Only the team lead");
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof change.call>[2];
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
    expect(propose.description).toContain("The first key represents the closest available measure of the requested outcome");
    expect(propose.description).toContain("The team trend uses that first measure");
    expect(propose.description).toContain("The rules decide whether the boss approves first.");
    expect(propose.description).not.toContain("Only the team lead");
    expect(propose.description).toContain("one sentence naming who benefits and what improves");
    expect(propose.description).toContain("The body defaults to null");
    expect(propose.description).toContain("The Inbox lists the measures separately");
    expect(propose.description).toContain("Research, assumptions and operating details belong in the plan");
    expect(propose.description).toContain("If the outcome cannot be measured yet, state that limit in the body");
    expect(propose.description).not.toContain("the full picture");
    expect(describeToolCall("read_north_star").known).toBe(true);
    expect(describeToolCall("propose_north_star_change").known).toBe(true);
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof read.call>[2];
    await read.call({ businessFunctionId: "f1" }, api, env);
    const body = { businessFunctionId: "f1", statement: "More readers each week", body: "For people who buy.", measureKeys: ["readers", "replies"], reason: "Readers say more than views." };
    await propose.call(body, api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/north-star?businessFunctionId=f1", body: undefined },
      { method: "POST", path: "/api/v1/agents/me/north-star/changes", body },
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
    expect(decide.description).toContain("The rules decide whether the boss approves first.");
    for (const tool of [propose, decide]) expect(tool.description).not.toContain("Only the team lead");
    for (const name of ["list_hypotheses", "propose_hypothesis", "decide_hypothesis"]) expect(describeToolCall(name).known).toBe(true);
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof list.call>[2];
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
      expect(write.description).toContain("The rules decide whether the boss approves first.");
      expect(write.description).not.toContain("Only the team lead");
    }
    for (const name of ["list_goals", "set_goal", "change_goal", "decide_goal"]) expect(describeToolCall(name).known).toBe(true);
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof list.call>[2];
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof read.call>[2];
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof hold.call>[2];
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<ReturnType<typeof tool>["call"]>[2];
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof start.call>[2];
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
      expect(write.description).toContain("The rules decide whether the boss approves first.");
      expect(write.description).not.toContain("Only the team lead");
      expect(describeToolCall(write.name).known).toBe(true);
    }
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof put.call>[2];
    const items = [{ title: "Piece one", assignee: { kind: "agent", id: "a2" }, deliverableType: "article", fields: { "search-term": "agent memory" }, startsAt: "2026-11-21T09:00:00Z", goalId: "g1" }];
    expect((z.object(put.input).parse({ businessFunctionId: "f1", items }) as { items: unknown[] }).items[0]).toMatchObject({ fields: { "search-term": "agent memory" } });
    expect(put.description).toContain("Give fields when the item has a deliverable type: the values of the fields of the type.");
    await put.call({ businessFunctionId: "f1", items }, api, env);
    await change.call({ taskId: "t2", startsAt: "2026-11-22T09:00:00Z" }, api, env);
    await change.call({ taskId: "t3", cancel: true }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/schedule", body: { businessFunctionId: "f1", items } },
      { method: "PATCH", path: "/api/v1/agents/me/schedule/t2", body: { startsAt: "2026-11-22T09:00:00Z" } },
      { method: "PATCH", path: "/api/v1/agents/me/schedule/t3", body: { cancel: true } },
    ]);
  });

  it("retire_agent reaches the agent route with the reason, and says the rules decide", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const retire = CATALOG.find((t) => t.name === "retire_agent")!;
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof retire.call>[1];
    expect(retire.sideEffect).toBe("write");
    expect(retire.description).toContain("The rules decide whether the boss approves first.");
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<typeof retire.call>[2];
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" } as Parameters<(typeof tools)[number]["call"]>[2];
    for (const tool of tools) {
      expect(tool.sideEffect).toBe("write");
      expect(tool.description).toContain("The rules decide whether the boss approves first.");
    }
    await tools[0]!.call({ name: "Research", slug: "research", reason: "No team does research." }, api, env);
    await tools[1]!.call({ teamId: "t2", name: "Docs", slug: "docs", reason: "No function keeps the docs." }, api, env);
    await tools[2]!.call({ solutionKey: "watch-competitors", want: "Help the sellers win against Mem0.", name: "Battlecards", reason: "Sales asks for battlecards." }, api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/teams", body: { name: "Research", slug: "research", reason: "No team does research." } },
      { method: "POST", path: "/api/v1/agents/me/business-functions", body: { teamId: "t2", name: "Docs", slug: "docs", reason: "No function keeps the docs." } },
      { method: "POST", path: "/api/v1/agents/me/solutions/install", body: { solutionKey: "watch-competitors", want: "Help the sellers win against Mem0.", name: "Battlecards", team: null, reason: "Sales asks for battlecards." } },
    ]);
    // The entry's name says what the boss chose, so an install may give no words of the boss.
    await tools[2]!.call({ solutionKey: "automate-seo-strategy", reason: "The boss asked for more search traffic." }, api, env);
    expect(calls.at(-1)).toEqual({ method: "POST", path: "/api/v1/agents/me/solutions/install", body: { solutionKey: "automate-seo-strategy", team: null, reason: "The boss asked for more search traffic." } });
  });

  /** Part 1, Task 6: a tool would make the work better. The agent says so, and goes on without it. */
  it("suggest_connection reaches the agent route, is open to every role, and says it never blocks", async () => {
    const tool = CATALOG.find((t) => t.name === "suggest_connection")!;
    expect(tool.sideEffect).toBe("write");
    expect(tool.claims).toEqual([]);
    expect(tool.description).toContain("a step the team has tried");
    expect(tool.description).toContain("The suggestion blocks no task.");
    const fn = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
    expect(z.object(tool.input).safeParse({ businessFunctionId: fn, slotKey: "keyword-data", why: "", cost: "x" }).success).toBe(false);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as never;
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await tool.call(z.object(tool.input).parse({ businessFunctionId: fn, kind: "crm", slotKey: null, why: "No deal data.", cost: "12 leads have no stage." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/connection-suggestions", body: { businessFunctionId: fn, kind: "crm", why: "No deal data.", cost: "12 leads have no stage." } }]);
  });

  /** Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. */
  it("propose_rule proposes a rule with a reason and an effect, and says only the boss makes it a rule", async () => {
    const propose = CATALOG.find((t) => t.name === "propose_rule")!;
    expect(propose.sideEffect).toBe("write");
    expect(propose.description).toContain("Only the boss makes it a rule.");
    expect(propose.description).toContain("Give text: the rule as 1 sentence.");
    expect(propose.description).not.toMatch(/guardrail/);
    expect(propose.description).toContain("Give effect: allow when the rule lets the team act without asking, or hold when the team asks first.");
    expect(propose.description).toContain("The server cannot read a condition in the sentence, so the server does not enforce the condition.");
    const shape = z.object(propose.input);
    // The reason and the effect are required, and the act is one of the act kinds the server holds.
    expect(shape.safeParse({ text: "Send nothing before 09:00." }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The boss said so." }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The boss said so.", effect: "maybe" }).success).toBe(false);
    expect(shape.safeParse({ text: "Send nothing before 09:00.", reason: "The boss said so.", effect: "hold", act: "not_an_act" }).success).toBe(false);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<typeof propose.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await propose.call(shape.parse({ text: "Send nothing before 09:00.", reason: "The boss said so.", effect: "hold", act: "send_out_deliverable", businessFunctionId: "f1" }), api, env);
    // An allow rule names its tool. A null connection or tool name widens the rule.
    const tool = { applicationKey: "composio", connectionId: null, toolName: "run_code" };
    await propose.call(shape.parse({ text: "The team may run code that only reads data.", reason: "The boss said so.", effect: "allow", tool }), api, env);
    expect(shape.safeParse({ text: "x", reason: "y", effect: "allow", tool: { applicationKey: "composio" } }).success).toBe(false);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/rules", body: { text: "Send nothing before 09:00.", reason: "The boss said so.", effect: "hold", act: "send_out_deliverable", businessFunctionId: "f1" } },
      { method: "POST", path: "/api/v1/agents/me/rules", body: { text: "The team may run code that only reads data.", reason: "The boss said so.", effect: "allow", tool } },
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
    expect(hire.description).toMatch(/rule from the boss holds hires/i);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { agent: { id: "new", status: "pending_approval" }, approval: { id: "ap", status: "pending" } };
    }) as Parameters<typeof hire.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const parsed = z.object(hire.input).parse({ role: "engineer", rationale: "Ship the thing." });
    await hire.call(parsed, api, env);
    // The hire goes through the governance door, which opens the approval; the task of the run is the one it is for.
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/hires", body: { role: "engineer", rationale: "Ship the thing.", taskId: "t1" } }]);
    // A role is all the model has to decide; every other field defaults on the server, as a hire by hand does.
    expect(z.object(hire.input).safeParse({ role: "engineer" }).success).toBe(true);
    expect(z.object(hire.input).safeParse({ role: "chief_vibes" }).success).toBe(false);
  });

  it("exposes team task tools without any project controls", () => {
    expect(CATALOG.map(tool => tool.name)).not.toContain("create_project");
    expect(CATALOG.find(tool => tool.name === "hire_agent")!.input).not.toHaveProperty("hiredForProjectId");
  });

  it("asking and suggesting both go to the interactions door on the bound task, and a suggestion needs no key to invent", async () => {
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "in1", status: "pending" };
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];

    const ask = CATALOG.find((t) => t.name === "ask_user_questions")!;
    expect(ask.claims).toEqual([]);
    await ask.call(z.object(ask.input).parse({ draft, title: "Which name?", questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Polestar" }] }] }), api, env);
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/agents/me/tasks/t1/interactions",
        body: { draft, kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", selectionMode: "single", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Polestar" }] }], stopsTheTask: false } },
      },
    ]);
    calls.length = 0;
    await ask.call(z.object(ask.input).parse({ draft, title: "Which name?", stopsTheTask: true, questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Polestar" }] }] }), api, env);
    expect(calls[0]!.body).toMatchObject({ payload: { stopsTheTask: true } });

    calls.length = 0;
    const suggest = CATALOG.find((t) => t.name === "suggest_tasks")!;
    await suggest.call(z.object(suggest.input).parse({ draft, suggestions: [{ title: "Write the changelog" }, { title: "Email the customer" }] }), api, env);
    // The client keys are positional, so the model never has to invent one, and the title defaults.
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/agents/me/tasks/t1/interactions",
        body: { draft,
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
    expect(Object.keys(ask.input).sort()).toEqual(["account", "checked", "draft", "identity", "kind", "need", "origins", "purpose", "seenInBrowser", "target"]);
    expect(ask.description).toMatch(/account the team needs/i);
    expect(ask.description).toMatch(/request_credential/);
    // 2026-11-30: a lead asked for a new sign-in and never opened the browser with the saved login.
    expect(ask.description).toContain("The page in the browser shows what that sign-in reaches.");
    expect(ask.description).toContain("The boss expects an ask only for what that page shows is missing.");
    // 2026-11-30: a saved login closed a request for an account that the login could not reach, and each further ask was refused.
    expect(ask.description).toContain("Give seenInBrowser when a saved login already signs in to the site: which page the browser opened with that saved login, and what the page showed.");
    expect(ask.description).toContain("With seenInBrowser, the ask goes to the boss");
    expect(ask.description).toContain("target identifies its resourceId and display name");
    expect(ask.description).toContain("The verify_access tool reports which resource the service actually shows.");
    expect(ask.description).not.toMatch(/YouTube|Stripe|Studio/);
    expect(ask.description).toMatch(/identity/);
    expect(ask.description).toMatch(/kind/);
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "ar1", status: "pending" };
    }) as Parameters<typeof ask.call>[1];
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ draft, account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/access-requests", body: { draft, account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio", origins: [] } }]);
    calls.length = 0;
    await ask.call(z.object(ask.input).parse({ draft, account: "Google Analytics", purpose: "Read the visits.", identity: "googleanalytics" }), api, env);
    await ask.call(z.object(ask.input).parse({ draft, account: "web analytics", purpose: "Read the visits.", kind: "web-analytics" }), api, env);
    expect(calls.map((call) => call.body)).toEqual([
      { draft, account: "Google Analytics", purpose: "Read the visits.", origins: [], identity: "googleanalytics" },
      { draft, account: "web analytics", purpose: "Read the visits.", origins: [], kind: "web-analytics" },
    ]);
    expect(z.object(ask.input).safeParse({ draft, account: "x", purpose: "y", kind: "no-such-kind" }).success).toBe(false);
    calls.length = 0;
    await ask.call(z.object(ask.input).parse({ draft, account: "A channel", purpose: "Upload the videos.", identity: "youtube", seenInBrowser: "The page showed another channel." }), api, env);
    expect(calls[0]!.body).toEqual({ draft, account: "A channel", purpose: "Upload the videos.", origins: [], identity: "youtube", seenInBrowser: "The page showed another channel." });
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await ask.call(z.object(ask.input).parse({ draft, title: "Spend $200 on ads" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/approvals", body: { draft, title: "Spend $200 on ads", rationale: "", taskIds: ["t1"] } }]);
  });

  it("passes the decision key and the exact approval attempt to replace", async () => {
    const ask = CATALOG.find((t) => t.name === "request_approval")!;
    const api = vi.fn().mockResolvedValue({});
    const request = { decisionKey: "concept", replacesAttemptId: draft.deliveryKey, title: "Updated concept",
      draft: { ...draft, threadId: draft.deliveryKey } };
    await ask.call(z.object(ask.input).parse(request), api, { taskId: "task" } as Parameters<typeof ask.call>[2]);
    expect(api).toHaveBeenCalledWith("POST", "/api/v1/agents/me/approvals", expect.objectContaining(request));
  });

  /** Task 2.1: an agent shows the boss files on a request and on each choice of a question. */
  it("request_approval and ask_user_questions take files the agent handed over, and say that each one is handed over first", async () => {
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return { id: "in1", status: "pending" };
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    const file = (n: number) => `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e${String(n).padStart(4, "0")}`;
    const approval = CATALOG.find((t) => t.name === "request_approval")!;
    const ask = CATALOG.find((t) => t.name === "ask_user_questions")!;
    for (const tool of [approval, ask]) {
      expect(tool.description).toContain("Give attachments: the files that the boss sees with the request, at most 6.");
      expect(tool.description).toContain("A file goes in attachments after hand_over: give the id that hand_over returned as artifactId");
    }
    expect(ask.description).toContain("Give an option artifactId when the choice is a file");

    await approval.call(z.object(approval.input).parse({ draft, title: "Post the cover", attachments: [{ artifactId: file(1), caption: "The cover" }] }), api, env);
    expect(calls[0]!.body).toEqual({ draft, title: "Post the cover", rationale: "", attachments: [{ artifactId: file(1), caption: "The cover" }], taskIds: ["t1"] });

    calls.length = 0;
    const options = [{ id: "a", label: "Calm", artifactId: file(11) }, { id: "b", label: "Bright", artifactId: file(12) }];
    await ask.call(z.object(ask.input).parse({ draft, title: "Which voice?", questions: [{ id: "q1", prompt: "Which voice?", options }], attachments: [{ artifactId: file(2) }] }), api, env);
    expect(calls[0]!.body).toEqual({ draft, kind: "questions", title: "Which voice?", payload: { questions: [{ id: "q1", prompt: "Which voice?", selectionMode: "single", options }], stopsTheTask: false, attachments: [{ artifactId: file(2), caption: "" }] } });

    const seven = Array.from({ length: 7 }, (_, index) => ({ artifactId: file(20 + index) }));
    expect(z.object(approval.input).safeParse({ draft, title: "x", attachments: seven }).success).toBe(false);
    expect(z.object(ask.input).safeParse({ draft, title: "x", questions: [{ id: "q1", prompt: "x", options }], attachments: seven }).success).toBe(false);
  });

  /** Part 3, Task 3.5: a request can be the checkpoint of a getting-started step. */
  it("request_approval and ask_user_questions take the key of the step whose checkpoint the request is", async () => {
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    const calls: { body: unknown }[] = [];
    const api = (async (_method: string, _path: string, body?: unknown) => {
      calls.push({ body });
      return { id: "in1", status: "pending" };
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    const approval = CATALOG.find((t) => t.name === "request_approval")!;
    const ask = CATALOG.find((t) => t.name === "ask_user_questions")!;
    for (const tool of [approval, ask]) {
      expect(Object.keys(tool.input), tool.name).toContain("checkpoint");
      expect(tool.description, tool.name).toContain("checkpoint is the key of a getting-started step, on the open task of that step.");
      expect(tool.description, tool.name).toContain("Only the lead of the function asks for a checkpoint.");
    }
    await approval.call(z.object(approval.input).parse({ draft, title: "The first card", checkpoint: "first-card" }), api, env);
    expect(calls[0]!.body).toMatchObject({ title: "The first card", checkpoint: "first-card", taskIds: ["t1"] });
    const options = [{ id: "a", label: "Yes" }, { id: "b", label: "No" }];
    await ask.call(z.object(ask.input).parse({ draft, title: "This card?", questions: [{ id: "q1", prompt: "This card?", options }], checkpoint: "first-card" }), api, env);
    expect(calls[1]!.body).toMatchObject({ kind: "questions", payload: { checkpoint: "first-card" } });
    // With no checkpoint, the body carries none.
    await approval.call(z.object(approval.input).parse({ draft, title: "Post the cover" }), api, env);
    expect(calls[2]!.body).not.toHaveProperty("checkpoint");
  });
});

/**
 * Spec 2026-11-03: a deliverable is a work product. A task is one step of it, and the work product carries the stage.
 */
describe("work products and their tasks", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const record = (answer: (path: string) => unknown = () => ({})) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return answer(path);
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;

  /** What to hand over, and that a person gets no path, is in the skill handing-work-to-another-agent. */
  it("hand_over and attach_file say what the call does, and leave what to hand over to the skill", () => {
    expect(tool("hand_over").description).not.toContain("working notes");
    expect(tool("hand_over").description).toContain("Give exactly 1 of path, documentId or body.");
    expect(tool("attach_file").description).not.toContain("Never");
    expect(tool("attach_file").description).toContain("The boss cannot open a path on the server.");
  });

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
    const task = { title: "Watch Mem0", description: "Read the pricing page first." };
    await create.call(z.object(create.input).parse({ title: "Mem0", businessFunctionId: "f1", typeKey: "battlecard", fields: { competitor: "Mem0" }, typeId: null, task }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/work-products", body: { title: "Mem0", functionId: "f1", typeKey: "battlecard", fields: { competitor: "Mem0" }, task } }]);
    expect(create.sideEffect).toBe("write");
    expect(create.description).toContain("Give task: the title and the description of the task of the first stage. The owner of that stage gets that task.");
    expect(create.description).not.toContain("opens a task");
    expect(create.description).toContain("no new one is made");
  });

  it("creates a task as one more step of a work product", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    await create.call(z.object(create.input).parse({ title: "Check the sources", workProductId: "wp1" }), api, env);
    expect(calls[0]?.body).toMatchObject({ title: "Check the sources", workProductId: "wp1" });
    // UX fixes, Task 2: the server picks the parent of work that names none. The tool sends none.
    expect(calls[0]?.body).not.toHaveProperty("parentTaskId");
    expect(create.description).toContain("To create a new deliverable, use create_work_product.");
  });

  it("moves a work product by stage key with its note, and throws the server's sentence on a refusal", async () => {
    const { calls, api } = record();
    const move = tool("move_work_product");
    await move.call(z.object(move.input).parse({ workProductId: "wp1", stageKey: "draft", stageId: null, note: "Cite the pricing page." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/work-products/wp1/move", body: { stageKey: "draft", note: "Cite the pricing page." } }]);
    expect(move.description).not.toContain("Send it back first");
    expect(move.description).toContain("When a stage has 1 next stage, done on its last open task moves the work product.");
    // Part E: a move forward carries the task of the stage it enters.
    expect(move.description).toContain("Give task with each move: the title and the description of the task of that stage.");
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
    expect(write.description).toContain("requested output itself");
    expect(write.description).toContain("upsert_document");
    await read.call(z.object(read.input).parse({}), api, env);
    await read.call(z.object(read.input).parse({ workProductId: "wp1", revision: 2 }), api, env);
    const operationId = crypto.randomUUID();
    await write.call(z.object(write.input).parse({ baseRevisionId: null, operationId, body: "Text", note: "Added the second section.", title: null }), api, env);
    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/agents/me/deliverable" },
      { method: "GET", path: "/api/v1/agents/me/deliverable?workProductId=wp1&revision=2" },
      { method: "PUT", path: "/api/v1/agents/me/deliverable", body: { baseRevisionId: null, operationId, body: "Text", note: "Added the second section." } },
    ]);
    expect(read.sideEffect).toBe("read");
    expect(write.sideEffect).toBe("write");
    expect(write.description).not.toContain("Read the deliverable first");
    expect(() => z.object(write.input).parse({ body: "Text" })).toThrow();
  });

  it("merges field values into a work product, and sends only what is set", async () => {
    const { calls, api } = record();
    const update = tool("update_work_product");
    await update.call(z.object(update.input).parse({ workProductId: "wp1", title: null, fields: { "where-we-win": "Recall across sessions." } }), api, env);
    expect(calls).toEqual([{ method: "PATCH", path: "/api/v1/agents/me/work-products/wp1", body: { fields: { "where-we-win": "Recall across sessions." } } }]);
    expect(update.description).toContain("The identity field does not change.");
  });

  it("uses a separate, claimed command for all outstanding returns", async () => {
    const { calls, api } = record();
    const move = tool("transfer_delegation");
    expect(move.claims).toEqual(["delegation:tasks:assign"]);
    const successorTaskId = "12345678-1234-4234-8234-123456789010";
    const body = { expectedParentTaskId: "12345678-1234-4234-8234-123456789011",
      childTaskIds: ["12345678-1234-4234-8234-123456789012"], reason: "Reconcile the inventory." };
    const args = z.object(move.input);
    expect(args.safeParse({ successorTaskId, ...body, childTaskIds: [] }).success).toBe(false);
    await move.call(args.parse({ successorTaskId, ...body }), api, env);
    expect(calls).toEqual([{ method: "POST", path: `/api/v1/agents/me/tasks/${successorTaskId}/transfer-delegation`, body }]);
  });

  it("distinguishes default parent, explicit top-level work and a real parent ID", () => {
    const body = z.object(tool("create_task").input);
    const title = "Review the discrepancy";
    expect(body.parse({ title }).parentTaskId).toBeUndefined();
    expect(body.parse({ title, parentTaskId: null }).parentTaskId).toBeNull();
    expect(body.safeParse({ title, parentTaskId: "not-an-id" }).success).toBe(false);
    expect(body.safeParse({ title, parentTaskId: "12345678-1234-4234-8234-123456789012" }).success).toBe(true);
  });

  /** Part 4: work nobody asked for names the number it moves. */
  it("forwards the reason for independent work without inventing a parent", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    const schema = z.object(create.input);
    const intent = { title: "Archive", returnMode: "record", independenceReason: "Unrelated to pricing" };
    await create.call(schema.parse(intent), api, env);
    expect(calls[0]?.body).toMatchObject(intent);
    expect(calls[0]?.body).not.toHaveProperty("parentTaskId");
    expect(schema.safeParse({ ...intent, independenceReason: " " }).success).toBe(false);
  });

  it("create_task sends moves, and says top-level work nobody asked for needs it", async () => {
    const { calls, api } = record();
    const create = tool("create_task");
    await create.call(z.object(create.input).parse({ title: "Try a new format", parentTaskId: null, moves: "video-views" }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks", body: expect.objectContaining({ title: "Try a new format", parentTaskId: null, moves: "video-views" }) }]);
    expect(create.description).toContain("Give moves when you start top-level work nobody asked for");
    expect(create.description).toContain("When your team has a north star, such a task without moves is refused, and the refusal gives the keys. Before the team has a north star, leave moves out.");
  });

  it("leaves the inputs of a child to the skill, and says that the plan task is never its parent", () => {
    const create = tool("create_task");
    expect(create.description).not.toContain("Name in the description");
    // UX fixes, Task 2: the plan task is never the parent of work by default.
    expect(create.description).toContain("The plan task is never the parent of work that gives no parent.");
  });

  it("says that done on a deliverable sends it out, and that a rule may hold it", () => {
    const description = tool("update_task").description;
    expect(description).toContain("Done on the last open task of a work product's stage moves the work product to its next stage.");
    expect(description).toContain("A rule may hold that done for the boss first.");
    expect(description).not.toContain("Do not block");
    expect(description).not.toContain("and stop");
  });

  /** The battlecards run on 2026-10-31: the Writer asked with request_approval, then resolved, and the person approved each card twice. */
  it("keeps release authorization separate from content approval", () => {
    expect(tool("request_approval").description).toContain("Approval of material never authorizes a separate release.");
  });

  /** Task 3.15: a person acts by approving or answering. Each tool says which, and where the person sees it. */
  it("distinguishes internal review from human requests in both tools", () => {
    for (const name of ["request_review", "request_approval"]) {
      const description = tool(name).description;
      expect(description, name).toContain("inbox");
      expect(description, name).toContain("internal_review");
      expect(description, name).toContain("continue");
      expect(description, name).toContain("If the boss asks for a change, you are woken with the note.");
    }
    expect(tool("request_review").description).not.toContain("The yes of the boss marks the task done.");
  });

  /** Task 3.16: agents may hire unless a rule forbids it. */
  it("says a hire starts at once unless a rule holds hires", () => {
    expect(tool("hire_agent").description).toContain("The hire starts at once, unless a rule from the boss holds hires.");
    expect(tool("hire_agent").description).not.toContain("inbox");
  });

  it("block_task takes needsPerson and sends it to the server, false by default", async () => {
    const block = tool("block_task");
    expect(block.description).toContain("Set needsPerson to true only when the work cannot go on until the boss answers.");
    expect(block.description).toContain("Any other block wakes the lead of the task's business function, who clears it.");
    const { calls, api } = record();
    const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await block.call(z.object(block.input).parse({ draft, reason: "Which plan do we compare against?", needsPerson: true }), api, env);
    await block.call(z.object(block.input).parse({ reason: "The docs site is down." }), api, env);
    expect(calls.map((c) => c.body)).toEqual([
      { draft, reason: "Which plan do we compare against?", blockedByTaskIds: [], needsPerson: true },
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

  it("reads the task's work product: its stage now, its stages with owners, and the stage of the task as the prompt shows it", async () => {
    const detail = {
      id: "wp1",
      title: "Mem0",
      type: { id: "ty1", key: "battlecard", label: "Battlecard", isDeliverable: true },
      fields: { competitor: "Mem0" },
      stage: { id: "s2", key: "review", name: "Review", position: 1, isTerminal: false },
      stages: [
        { id: "s1", key: "draft", name: "Draft", description: "The draft has every section.", skillSlug: "writing-a-draft", position: 0, isTerminal: false, ownerAgentId: "a1", ownerAgentName: "Writer" },
        { id: "s2", key: "review", name: "Review", description: "", skillSlug: null, position: 1, isTerminal: false, ownerAgentId: "a2", ownerAgentName: "Editor" },
        { id: "s3", key: "published", name: "Published", description: "", skillSlug: null, position: 2, isTerminal: true, ownerAgentId: null, ownerAgentName: null },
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
      taskStage: { key: "draft", name: "Draft", owner: "Writer", description: "The draft has every section.", skill: "writing-a-draft" },
      tasks: { done: 1, total: 2, open: 1 },
    });
    expect(read.workProduct).not.toHaveProperty("servedStage");
    expect(context.description).toContain("the stage of this task: its key, name, owner, description and skill");
  });
});

/**
 * P11c D3: the plan answers how. A model that is not told the field exists sends four questions and never the
 * fifth, and the server then refuses every proposal it writes.
 */

describe("record_reading", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const update = CATALOG.find((t) => t.name === "update_task")!;
  const failing = (fail: unknown) => (async () => {
    throw fail;
  }) as unknown as Parameters<(typeof CATALOG)[number]["call"]>[1];

  it("a held done throws the server's sentence", async () => {
    const held = new ApiCallError(409, { error: { code: "held", message: "Send out the battlecard waits for the boss.", requestId: "r" } });
    await expect(update.call(z.object(update.input).parse({ status: "done", resolution: "The card is ready." }), failing(held), env)).rejects.toThrow("Send out the battlecard waits for the boss.");
  });

  it("offers only task updates permitted to the agent for external waits", () => {
    expect(update.input).not.toHaveProperty("waitingOn");
    expect(update.description).not.toContain("waitingOn");
    expect(update.description).toContain("To change a work product's fields, use update_work_product.");
  });

  it("any other failure is passed on as it arrived", async () => {
    const missing = new ApiCallError(404, { error: { code: "not_found", message: "Task not found", requestId: "r" } });
    await expect(update.call(z.object(update.input).parse({ status: "done" }), failing(missing), env)).rejects.toBe(missing);
  });
});

/** Task 4.6: an agent reads the medians per value of one choice to compare two values of it. */
describe("read_progress", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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

/** Part 6, Task 6.2: the lead of a team shapes its work. Each tool names the function and gives a reason. */
describe("the tools a team's lead shapes its work with", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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

  it("the lead can declare an incident that the team tracks internally", async () => {
    const [call] = await callOf("declare_deliverable_type", { businessFunctionId: "f1", key: "incident", label: "Incident", isDeliverable: false, reason: "Track service recovery." });
    expect(call?.body).toMatchObject({ key: "incident", isDeliverable: false });
  });

  it("declare_deliverable_type posts the type with its fields and choices to the function's route", async () => {
    const calls = await callOf("declare_deliverable_type", {
      businessFunctionId: "f1",
      key: "summary",
      label: "Summary",
      fields: [{ name: "subject", kind: "text", required: true, identity: true }, { name: "angle", choice: true }],
      reason: "The boss asked for one summary a week.",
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
          reason: "The boss asked for one summary a week.",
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
      reason: "The boss asked for it every Monday.",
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
          reason: "The boss asked for it every Monday.",
        },
      },
    ]);
  });

  it("can enable the schedule independently of the routine", async () => {
    const [updated] = await callOf("update_routine", { routineId: "r9", scheduleEnabled: true, reason: "Weekly reports requested." });
    expect(updated?.body).toEqual({ scheduleEnabled: true, summary: "Weekly reports requested." });
  });

  it("create_routine and update_routine post documentIds when the agent gives them", async () => {
    const base = { businessFunctionId: "f1", name: "Weekly summary", instructions: "Write this week's summary.", schedule: { cron: "0 9 * * 1" }, assignTo: "a2", reason: "The boss asked for it." };
    const [created] = await callOf("create_routine", { ...base, documentIds: ["d1", "d2"] });
    expect(created?.body).toMatchObject({ documentIds: ["d1", "d2"] });
    const [plain] = await callOf("create_routine", base);
    expect(plain?.body).not.toHaveProperty("documentIds");
    const [updated] = await callOf("update_routine", { routineId: "r9", documentIds: [], reason: "The check reads no document." });
    expect(updated?.body).toMatchObject({ documentIds: [] });
    const [unchanged] = await callOf("update_routine", { routineId: "r9", enabled: false, reason: "The work stopped." });
    expect(unchanged?.body).not.toHaveProperty("documentIds");
    for (const name of ["create_routine", "update_routine"]) {
      expect(tool(name).description, name).toContain("the ids of the documents that each task of the routine needs.");
      expect(z.object(tool(name).input).safeParse({ ...base, routineId: "r9", documentIds: Array.from({ length: 21 }, (_, i) => `d${i}`) }).success, name).toBe(false);
    }
  });

  it("create_routine and update_routine post skills when the agent gives them (plan 2026-11-24, Part B)", async () => {
    const base = { businessFunctionId: "f1", name: "Weekly summary", instructions: "Write this week's summary.", schedule: { cron: "0 9 * * 1" }, assignTo: "a2", reason: "The boss asked for it." };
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
    expect(await callOf("declare_measure", { businessFunctionId: "f1", key: "summaries-read", name: "Summaries read", source: "agent", reason: "The boss wants to know who reads them." })).toEqual([
      {
        method: "POST",
        path: "/api/v1/companies/c1/business-functions/f1/measures",
        body: { key: "summaries-read", name: "Summaries read", unit: "count", source: "agent", from: "An agent of the team", origin: null, reason: "The boss wants to know who reads them." },
      },
    ]);
    const [browser] = await callOf("declare_measure", { businessFunctionId: "f1", key: "visits", name: "Visits", unit: "count", source: "browser", origin: "https://stats.example.test", reason: "The boss reads it there." });
    expect(browser?.body).toMatchObject({ source: "browser", origin: "https://stats.example.test", from: "stats.example.test" });
    expect(z.object(tool("declare_measure").input).safeParse({ businessFunctionId: "f1", key: "weekly_total", name: "Weekly total", source: "agent", reason: "r" }).success).toBe(false);
    expect(z.object(tool("declare_measure").input).safeParse({ businessFunctionId: "f1", key: "key", name: "K", source: "connector", sourceBinding: { capability: "payment", accountId: "bank-1" }, reason: "r" }).success).toBe(true);
  });

  it("declare_measure sends settleDays, and declare_deliverable_type sends resultAfterHours, when the agent gives them (PRD 4.5)", async () => {
    const [measure] = await callOf("declare_measure", { businessFunctionId: "f1", key: "signups", name: "Sign-ups", source: "agent", settleDays: 2, reason: "The boss counts sign-ups each week." });
    expect(measure?.body).toMatchObject({ settleDays: 2 });
    const [type] = await callOf("declare_deliverable_type", { businessFunctionId: "f1", key: "summary", label: "Summary", resultAfterHours: 48, reason: "The boss asked for one summary a week." });
    expect(type?.body).toMatchObject({ resultAfterHours: 48 });
    expect(tool("declare_measure").description).toContain("settleDays");
    expect(tool("declare_measure").description).toContain("yes_no");
    expect(z.object(tool("declare_measure").input).safeParse({ businessFunctionId: "f1", key: "key", name: "K", unit: "yes_no", source: "agent", reason: "r" }).success).toBe(true);
    expect(tool("record_reading").description).toContain("1 for yes or 0 for no");
    expect(tool("declare_deliverable_type").description).toContain("resultAfterHours");
    const [early] = await callOf("declare_deliverable_type", { businessFunctionId: "f1", key: "summary", label: "Summary", resultAfterHours: 168, resultReadsAtHours: [24, 72, 168], reason: "The boss wants the first numbers after one day." });
    expect(early?.body).toMatchObject({ resultAfterHours: 168, resultReadsAtHours: [24, 72, 168] });
    expect(type?.body).not.toHaveProperty("resultReadsAtHours");
    for (const name of ["get_work_product", "list_work_products", "record_reading"]) expect(tool(name).description, name).toContain("early");
  });
});

/** Part 8: the transcript showed "Used move task" for a call it should name. Every tool reads as a sentence. */
describe("tool labels", () => {
  it("gives every tool of the catalog a sentence in the transcript", () => {
    const unnamed = CATALOG.map((t) => t.name).filter((name) => !describeToolCall(`mcp__flywheel__flywheel_${name}`).known);
    expect(unnamed).toEqual([]);
  });
});

/**
 * Run five: Codex sends null for each optional field it does not set. A tool refused that call, so the agent
 * could not file the work. On the task tools, null means the field is not set.
 */
describe("the task tools take null for a field that is not set", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const record = () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
    return { calls, api };
  };
  const required: Record<string, string[]> = { create_task: ["title"], update_task: [], create_work_product: ["title"], move_work_product: ["workProductId"], list_work_products: [], update_work_product: ["workProductId"], request_review: ["draft", "summary"] };

  it.each(Object.keys(required))("%s takes null for each field it does not require", (name) => {
    const t = tool(name);
    const given: Record<string, unknown> = { draft, title: "Check the pricing page", summary: "The card is ready.", workProductId: "wp1" };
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
    await review.call(z.object(review.input).parse({ draft, taskId: null, summary: "The card is ready." }), api, env);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/tasks/t1/request-review", body: { draft, summary: "The card is ready." } }]);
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
    const input = { businessFunctionId: "f1", kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", wipCap: 3, reason: "The boss's answer" };
    await tool.call(z.object(tool.input).parse(input), api, {} as never);
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/api/v1/agents/me/commitment",
        body: { businessFunctionId: "f1", commitment: { kind: "clock_slot", times: ["10:00", "16:00"], timezone: "Europe/Lisbon", count: null, periodMinutes: null, withinMinutes: null, wipCap: 3 }, reason: "The boss's answer" },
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
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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
    expect(await callOf("get_skill", { slug: "a-skill", path: "references/a file.md" })).toEqual([{ method: "GET", path: "/api/v1/agents/me/skills/a-skill?path=references%2Fa+file.md", body: undefined }]);
    expect(await callOf("get_skill", { slug: "a-skill", path: "SKILL.md", version: 2 })).toEqual([{ method: "GET", path: "/api/v1/agents/me/skills/a-skill?path=SKILL.md&version=2", body: undefined }]);
    expect(tool("get_skill").description).toContain("With no path, the answer gives the text of SKILL.md, and the path and the size in characters of each other file.");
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

describe("edit_skill", () => {
  const tool = (name: string) => CATALOG.find((t) => t.name === name)!;
  const callOf = async (name: string, args: Record<string, unknown>) => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const api = (async (method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return {};
    }) as Parameters<ReturnType<typeof tool>["call"]>[1];
    await tool(name).call(args as never, api, { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" });
    return calls;
  };

  it("posts the change of 1 file to the route of the slug, with no slug in the body, and needs the reason", async () => {
    const edit = tool("edit_skill");
    expect(edit.sideEffect).toBe("write");
    expect(edit.claims).toEqual([]);
    const change = { file: "SKILL.md", mode: "replace", find: "Open with the question.", text: "Open with the answer.", reason: "The boss sent 3 pieces back for the opening." };
    expect(await callOf("edit_skill", { slug: "a skill", ...change })).toEqual([{ method: "POST", path: "/api/v1/agents/me/skills/a%20skill/edit", body: change }]);
    expect(await callOf("edit_skill", { slug: "a-skill", file: "SKILL.md", mode: "append", text: "One more line.", reason: "Why." })).toEqual([{ method: "POST", path: "/api/v1/agents/me/skills/a-skill/edit", body: { file: "SKILL.md", mode: "append", text: "One more line.", reason: "Why." } }]);
    expect(z.object(edit.input).safeParse({ ...change, slug: "a-skill", reason: "" }).success).toBe(false);
    expect(z.object(edit.input).safeParse({ ...change, slug: "a-skill", mode: "insert" }).success).toBe(false);
    expect(edit.description).toContain("A find that matches 0 places, or 2 or more, is refused");
    expect(describeToolCall("mcp__flywheel__flywheel_edit_skill")).toMatchObject({ known: true, label: "Changed 1 part of a skill" });
  });
});

/** The skill of a task. */
describe("use_skill", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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

  it("record_review sends the checks", async () => {
    const t = tool("record_review");
    const { calls, api } = record();
    await t.call(z.object(t.input).parse({ workProductId: "wp1", checks: [{ ruleKey: "k1", passed: true }] }), api, env);
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/agents/me/work-products/wp1/review", body: { checks: [{ ruleKey: "k1", passed: true }] } },
    ]);
  });

  it("names no domain and gives no example output", () => {
    const words = tool("use_skill").description;
    expect(words).not.toMatch(/\b(video|channel|subscriber|follower|profile|views?)\b/i);
    expect(words).not.toMatch(/e\.g\.|for example|such as "/i);
  });
});

/** The setup of a team: its stages, its rules and the notes of the person. */
describe("the tools of the team setup", () => {
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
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

  it("list_stages reads the stages of the function of the call, or of the function given", async () => {
    expect(tool("list_stages").sideEffect).toBe("read");
    expect(await callOf("list_stages", {})).toEqual([{ method: "GET", path: "/api/v1/agents/me/stages", body: undefined }]);
    expect(await callOf("list_stages", { businessFunctionId: null })).toEqual([{ method: "GET", path: "/api/v1/agents/me/stages", body: undefined }]);
    expect(await callOf("list_stages", { businessFunctionId: "f1" })).toEqual([{ method: "GET", path: "/api/v1/agents/me/stages?businessFunctionId=f1", body: undefined }]);
  });

  it("add_stage posts the new stage with the stage it comes before, and remove_stage deletes a stage by its key", async () => {
    expect(tool("add_stage").sideEffect).toBe("write");
    expect(tool("remove_stage").sideEffect).toBe("write");
    expect(await callOf("add_stage", { key: "outline", name: "Outline", beforeStageKey: "review", ownerAgentId: null, skillSlug: null, typeKey: null, businessFunctionId: null, reason: "Drafts came back." })).toEqual([{ method: "POST", path: "/api/v1/agents/me/stages", body: { key: "outline", name: "Outline", beforeStageKey: "review", reason: "Drafts came back." } }]);
    expect(await callOf("remove_stage", { stageKey: "outline", typeKey: null, businessFunctionId: null, reason: "The plan comes with the task." })).toEqual([{ method: "DELETE", path: "/api/v1/agents/me/stages?stageKey=outline&reason=The+plan+comes+with+the+task.", body: undefined }]);
    expect(z.object(tool("add_stage").input).safeParse({ key: "outline", name: "Outline", reason: "Drafts came back." }).success).toBe(false);
    expect(z.object(tool("remove_stage").input).safeParse({ stageKey: "outline" }).success).toBe(false);
  });

  it("update_stage sends the stage key and each part that changes, and no part that the agent left out", async () => {
    expect(tool("update_stage").sideEffect).toBe("write");
    expect(await callOf("update_stage", { stageKey: "draft", description: "Write the draft.", ownerAgentId: null, skillSlug: null, typeKey: null, businessFunctionId: null })).toEqual([{ method: "PATCH", path: "/api/v1/agents/me/stages", body: { stageKey: "draft", description: "Write the draft." } }]);
    expect(await callOf("update_stage", { stageKey: "draft", typeKey: "piece", ownerAgentId: "a2", skillSlug: "writing-a-draft" })).toEqual([{ method: "PATCH", path: "/api/v1/agents/me/stages", body: { stageKey: "draft", typeKey: "piece", ownerAgentId: "a2", skillSlug: "writing-a-draft" } }]);
    expect(z.object(tool("update_stage").input).safeParse({ description: "Write the draft." }).success).toBe(false);
  });

  it("list_rules reads the rules of the team at the agent door", async () => {
    expect(tool("list_rules").sideEffect).toBe("read");
    expect(await callOf("list_rules", {})).toEqual([{ method: "GET", path: "/api/v1/agents/me/rules", body: undefined }]);
  });

  it("list_notes_of_the_person reads the notes of the function, with the cursor when the agent gives one", async () => {
    expect(tool("list_notes_of_the_person").sideEffect).toBe("read");
    expect(await callOf("list_notes_of_the_person", { businessFunctionId: null, before: null })).toEqual([{ method: "GET", path: "/api/v1/agents/me/notes", body: undefined }]);
    expect(await callOf("list_notes_of_the_person", { businessFunctionId: "f1", before: "d1" })).toEqual([{ method: "GET", path: "/api/v1/agents/me/notes?businessFunctionId=f1&before=d1", body: undefined }]);
  });
});

it("keeps assignment tools out of unmarked runs", () => {
  expect(toolsFor({claims:[]}).map(t=>t.name)).not.toContain("save_work_product");
  const names = toolsFor({claims:[],assignmentDelivery:true}).map(t=>t.name);
  expect(names).toContain("save_work_product");
  expect(names).not.toContain("write_deliverable");
  expect(names).not.toContain("create_work_product");
  expect(names).not.toContain("hand_over");
});
