import { bareToolName, describeToolCall } from "./tool-labels";

describe("tool call labels", () => {
  it("strips the MCP server and product prefixes the model sees", () => {
    expect(bareToolName("mcp__hindsight_os__hos_list_goals")).toBe("list_goals");
    expect(bareToolName("hos_me")).toBe("me");
    expect(bareToolName("mcp__hindsight-os__hos_notion__search_pages")).toBe("notion__search_pages");
    expect(bareToolName("ToolSearch")).toBe("ToolSearch");
  });

  it("reads as a sentence for the company's tools, the browser's and the harness's own", () => {
    expect(describeToolCall("mcp__hindsight_os__hos_me").label).toBe("Checked who it is");
    expect(describeToolCall("hos_company_status").label).toBe("Read the company's status");
    expect(describeToolCall("hos_list_goals").label).toBe("Listed the goals");
    expect(describeToolCall("hos_hindsight_browser__browser_navigate").label).toBe("Went to a page");
    expect(describeToolCall("ToolSearch").label).toBe("Looked up a tool");
    expect(describeToolCall("Bash")).toEqual({ label: "Ran a command", known: true, raw: "Bash" });
  });

  it("names the connection for a connection's tool and humanises anything else", () => {
    expect(describeToolCall("hos_notion__search_pages")).toEqual({ label: "Used Notion to search pages", known: false, raw: "hos_notion__search_pages" });
    expect(describeToolCall("hos_google_drive__list_files").label).toBe("Used Google Drive to list files");
    expect(describeToolCall("some_new_tool")).toEqual({ label: "Used some new tool", known: false, raw: "some_new_tool" });
  });
});

/** P10b: the evidence tools and the reading of a number read as what they put on the company's record. */
it("names the P10b evidence tools and the reading of a number", () => {
  expect(describeToolCall("mcp__hindsight_os__hos_record_fact").label).toBe("Recorded a fact");
  expect(describeToolCall("mcp__hindsight_os__hos_record_assumption").label).toBe("Recorded an assumption");
  expect(describeToolCall("mcp__hindsight_os__hos_resolve_assumption").label).toBe("Resolved an assumption");
  expect(describeToolCall("hos_report_key_result")).toEqual({ label: "Reported a key result", known: true, raw: "hos_report_key_result" });
  expect(describeToolCall("mcp__hindsight_os__hos_create_project").label).toBe("Created a project");
});

/** P11d D4: the call that points a project at the thing it handed over reads as that in a transcript. */
it("names the attach of a deliverable", () => {
  expect(describeToolCall("hos_attach_deliverable")).toEqual({ label: "Attached the deliverable", known: true, raw: "hos_attach_deliverable" });
});

/** P10b D7: the two doors read as what they are — one asks for a value, the other for an account. */
it("names the account ask beside the credential ask", () => {
  expect(describeToolCall("mcp__hindsight_os__hos_request_credential").label).toBe("Asked for a credential");
  expect(describeToolCall("hos_request_access")).toEqual({ label: "Asked for access to an account", known: true, raw: "hos_request_access" });
});

it("names the Chief of Staff's desk tools as what they put in front of the Boss", () => {
  expect(describeToolCall("mcp__hindsight_os__hos_draft_okr_tree").label).toBe("Put the objective tree on the desk");
  expect(describeToolCall("mcp__hindsight_os__hos_start_decomposition").label).toBe("Started the breakdown");
  expect(describeToolCall("mcp__hindsight_os__hos_set_shape").label).toBe("Changed the shape of the company");
  expect(describeToolCall("mcp__hindsight_os__hos_mark_okr_agreed").label).toBe("Marked the objective agreed");
  expect(describeToolCall("mcp__hindsight_os__hos_propose_team")).toMatchObject({ label: "Proposed a team", known: true });
});
