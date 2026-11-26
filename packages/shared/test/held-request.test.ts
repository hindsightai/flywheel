import { actsThatCannotBeUndone, detailBeforeRule, explainHoldInstruction, heldActOf, heldRequestFacts, heldRequestTitle, heldSettingWords, heldTitleShape, isCodeArgument, ruleTextOf, type HeldToolCallFacts } from "../src/held-request";

/** The payload of WORKPR-46 on the local dev data, on 2026-11-06. The code is cut short here. */
const WORKPR_46 = {
  call: { agentId: "01a1a448-0497-7063-8351-167be2b48c91", ruleAct: "delete_outside", scopeKey: "function:01a1a448-0516-758d-9454-2bd1c5180434", versionHash: "64865f2e", connectionId: "01a1a943-92dd-7797-9c54-c5a1b76ddbaf", invocationId: "01a1b0f2-b0ad-76b8-86f5-3c1b560dd5ee", catalogEntryId: "01a1a943-9719-7342-be2f-5814a9c30a2a", ruleChangedDecision: true },
  title: "Approve Composio remote workbench for Marketing team",
  detail: "The rule says: Ask me before you delete or overwrite anything outside Hindsight OS.",
  effect: { kind: "run_tool_call", toolActionRequestId: "01a1b0f2-b0d1-700f-bef2-a6fdfe291735" },
  ruleId: "01a1a448-0524-7658-b8ac-63d55a0d46c6",
  subject: {
    kind: "tool_call",
    toolName: "composio__COMPOSIO_REMOTE_WORKBENCH",
    riskLevel: "destructive",
    connectionName: "Composio",
    argumentsPreview: [
      { key: "thought", value: "Compare pages by clicks and read the window with the routine's exact page filter." },
      { key: "session_id", value: "none" },
      { key: "code_to_execute", value: 'import json\nfd = json.load(open("/mnt/files/mex/find.json"))\n' },
    ],
  },
  closesTask: true,
};

describe("held request facts", () => {
  it("reads a held code run from the payload of an old request", () => {
    const facts = heldRequestFacts(WORKPR_46);
    expect(facts).toEqual({
      kind: "tool_call",
      agentId: "01a1a448-0497-7063-8351-167be2b48c91",
      connectionName: "Composio",
      tool: "Composio remote workbench",
      riskLevel: "destructive",
      runsCode: true,
      reason: "Compare pages by clicks and read the window with the routine's exact page filter.",
      ruleAct: "delete_outside",
      ruleText: "Ask me before you delete or overwrite anything outside Hindsight OS.",
      remembers: false,
    });
    expect(heldRequestTitle(facts!, "Editor")).toBe("Editor wants to run code in Composio");
  });

  it("reads the application of a new payload, and an old payload has none", () => {
    expect(heldRequestFacts(WORKPR_46)).not.toHaveProperty("applicationKey");
    const payload = { ...WORKPR_46, call: { ...WORKPR_46.call, applicationKey: "composio" } };
    expect(heldRequestFacts(payload)).toMatchObject({ kind: "tool_call", applicationKey: "composio" });
  });

  it("names the act of a labelled tool call in the title", () => {
    const payload = { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "composio__GOOGLE_SEARCH_CONSOLE_LIST_SITES", label: "Google Search Console: list sites", argumentsPreview: [] } };
    expect(heldRequestTitle(heldRequestFacts(payload)!, "Editor")).toBe("Editor wants to list sites in Google Search Console");
  });

  it("names a built-in tool by its phrase", () => {
    const payload = { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "hindsight_browser__browser_end", label: "Hindsight Browser: close a browser window", connectionName: "Hindsight Browser", argumentsPreview: [] } };
    expect(heldTitleShape(heldRequestFacts(payload)!)).toEqual({ key: "toolAction", action: "close a browser window", where: "Hindsight Browser" });
    expect(heldRequestTitle(heldRequestFacts(payload)!, "Team lead")).toBe("Team lead wants to close a browser window in Hindsight Browser");
  });

  it("keeps the act of a label whose first word is a verb", () => {
    const payload = { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "composio__COMPOSIO_MULTI_EXECUTE_TOOL", label: "Gmail: send email", argumentsPreview: [] } };
    expect(heldRequestTitle(heldRequestFacts(payload)!, "Editor")).toBe("Editor wants to send email in Gmail");
  });

  it("quotes the label of a tool whose first word is not a verb", () => {
    const payload = { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "hindsight_browser__browser_end", label: "Hindsight Browser: browser end", connectionName: "Hindsight Browser", argumentsPreview: [] } };
    expect(heldTitleShape(heldRequestFacts(payload)!)).toEqual({ key: "useTool", tool: "browser end", connection: "Hindsight Browser" });
    expect(heldRequestTitle(heldRequestFacts(payload)!, "Team lead")).toBe('Team lead wants to use "browser end" in Hindsight Browser');
  });

  it("names the tool and its place for the card's setting, a code runner too", () => {
    const facts = (subject: Record<string, unknown>) => heldRequestFacts({ ...WORKPR_46, subject: { ...WORKPR_46.subject, ...subject } }) as HeldToolCallFacts;
    expect(heldSettingWords(facts({ label: "Hindsight Browser: close a browser window", argumentsPreview: [] }))).toEqual({ tool: "close a browser window", where: "Hindsight Browser" });
    expect(heldSettingWords(facts({ label: "Sandbox: run code" }))).toEqual({ tool: "run code", where: "Sandbox" });
    expect(heldSettingWords(facts({ label: "Gmail: send email; Slack: post message", argumentsPreview: [] }))).toEqual({ tool: "Gmail: send email; Slack: post message", where: "Composio" });
    expect(heldRequestFacts({ ...WORKPR_46, call: { ...WORKPR_46.call, ruleAct: null, permission: { permission: "ask", source: "default", effect: "delete" } } })).toMatchObject({ setting: { permission: "ask", source: "default", effect: "delete" } });
  });

  it("quotes a tool with no label, and says an agent when the name is unknown", () => {
    const payload = { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "notion__delete_page", connectionName: "Notion", argumentsPreview: [] } };
    expect(heldRequestTitle(heldRequestFacts(payload)!, null)).toBe('An agent wants to use "Delete page" in Notion');
  });

  it("reads a held hire, with the rationale apart from the rule", () => {
    const payload = {
      title: "Approve hiring Ana",
      detail: "The plan needs a second writer.\n\nThe rule says: Ask me before you hire.",
      effect: { kind: "hire_agent", agentId: "01a1a448-0497-7063-8351-167be2b48c92" },
      subject: { kind: "hire", name: "Ana", role: "general", title: "Writer", charter: "Writes." },
    };
    const facts = heldRequestFacts(payload);
    expect(facts).toEqual({ kind: "hire", name: "Ana", title: "Writer", reason: "The plan needs a second writer.", ruleText: "Ask me before you hire." });
    expect(heldRequestTitle(facts!, "Editor")).toBe("Editor wants to hire Ana as Writer");
  });

  it("gives no facts for any other request", () => {
    expect(heldRequestFacts({ title: "Send out the article: WORKPR-28", effect: { kind: "send_out", taskId: "01a1a448-0497-7063-8351-167be2b48c91" } })).toBeNull();
    expect(heldRequestFacts("nonsense")).toBeNull();
  });

  it("decides a code argument from its name only", () => {
    expect(isCodeArgument("code_to_execute")).toBe(true);
    expect(isCodeArgument("script")).toBe(true);
    expect(isCodeArgument("zip_code")).toBe(false);
    expect(isCodeArgument("country_code")).toBe(false);
  });

  it("finds the rule text after the last rule prefix", () => {
    expect(ruleTextOf("Why.\n\nThe rule says: Ask me first.")).toBe("Ask me first.");
    expect(ruleTextOf("Something needs your approval.")).toBeNull();
  });

  it("tells the agent to explain the hold on the request's task", () => {
    const text = explainHoldInstruction({ id: "01a1b0f2-b104-766b-bf05-559d1c6124c6", identifier: "WORKPR-46" }, "call");
    expect(text).toContain("task WORKPR-46");
    expect(text).toContain("taskId 01a1b0f2-b104-766b-bf05-559d1c6124c6");
    expect(text).toContain("hos_add_comment");
    expect(text).toContain("not technical");
  });
});

describe("the act a rule held", () => {
  const id = "01a1a448-0524-7658-b8ac-63d55a0d46c6";
  it("reads the act of every kind of held request from its payload", () => {
    expect(heldActOf(WORKPR_46)).toBe("delete_outside");
    expect(heldActOf({ ...WORKPR_46, call: { ...WORKPR_46.call, ruleAct: "new_kind_of_act" } })).toBe("new_kind_of_act");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "send_out", taskId: id } })).toBe("send_out_deliverable");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "send_out", taskId: id }, previewWorkProductId: id })).toBe("approve_preview");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "hire_agent", agentId: id } })).toBe("hire_agent");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "accept_plan", businessFunctionId: id, documentId: id, revisionId: id } })).toBe("accept_plan");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "merge_pull_request", taskId: id, workProductId: id, method: "squash" } })).toBe("merge_pull_request");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "cancel_task", taskId: id, agentId: id, reason: "Done twice." } })).toBe("cancel_task");
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "retire_agent", retireAgentId: id, agentId: id, reason: "Idle." } })).toBe("retire_agent");
  });

  it("reads the act of the rule that held a creation, which is a hire rule when a hire rule holds an install", () => {
    const install = { kind: "create_function", agentId: id, reason: "A second site.", target: "install:x:default", create: { what: "install", solutionKey: "x", pick: {} } };
    expect(heldActOf({ title: "x", ruleId: id, effect: install })).toBe("create_function");
    expect(heldActOf({ title: "x", ruleId: id, ruleAct: "hire_agent", effect: install })).toBe("hire_agent");
    expect(heldActOf({ title: "x", ruleId: id, ruleAct: "create_function", effect: install })).toBe("create_function");
  });

  it("reads no act when no rule held the request", () => {
    expect(heldActOf({ ...WORKPR_46, ruleId: undefined })).toBeNull();
    expect(heldActOf({ ...WORKPR_46, call: { ...WORKPR_46.call, ruleAct: null } })).toBeNull();
    expect(heldActOf({ title: "x", ruleId: id })).toBeNull();
    expect(heldActOf({ title: "x", ruleId: id, effect: { kind: "complete_task", taskId: id } })).toBeNull();
    expect(heldActOf({ nonsense: true })).toBeNull();
  });

  it("keeps the words before the rule, so the card quotes the rule once", () => {
    expect(detailBeforeRule("Revision 2. Nobody is hired yet.\n\nThe rule says: Ask me before a plan.")).toBe("Revision 2. Nobody is hired yet.");
    expect(detailBeforeRule("The rule says: Ask me.")).toBeNull();
    expect(detailBeforeRule("No rule here.")).toBe("No rule here.");
  });
});

describe("the acts nobody can undo", () => {
  const id = "01a1a448-0524-7658-b8ac-63d55a0d46c6";
  it("names each act among the held requests once, and leaves out the acts a person can undo", () => {
    const merge = { title: "x", ruleId: id, effect: { kind: "merge_pull_request", taskId: id, workProductId: id, method: "squash" } };
    const send = { title: "x", ruleId: id, effect: { kind: "send_out", taskId: id } };
    expect(actsThatCannotBeUndone([merge, send, merge, WORKPR_46])).toEqual(["merge_pull_request", "delete_outside"]);
    expect(actsThatCannotBeUndone([send, { nonsense: true }])).toEqual([]);
  });
});
