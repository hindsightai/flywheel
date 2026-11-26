import { bareToolName, describeToolCall, toolDisplayName, toolNamesInWords } from "../src/tool-labels";

describe("tool call labels", () => {
  it("strips the MCP server and product prefixes the model sees", () => {
    expect(bareToolName("mcp__hindsight_os__hos_list_tasks")).toBe("list_tasks");
    expect(bareToolName("hos_me")).toBe("me");
    expect(bareToolName("mcp__hindsight-os__hos_notion__search_pages")).toBe("notion__search_pages");
    expect(bareToolName("ToolSearch")).toBe("ToolSearch");
  });

  it("reads as a sentence for the company's tools, the browser's and the harness's own", () => {
    expect(describeToolCall("mcp__hindsight_os__hos_me").label).toBe("Checked who it is");
    expect(describeToolCall("hos_company_status").label).toBe("Read the company's status");
    expect(describeToolCall("hos_list_tasks").label).toBe("Listed the tasks");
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

it("names the call that opens a project", () => {
  expect(describeToolCall("mcp__hindsight_os__hos_create_project").label).toBe("Created a project");
});

/** P10b D7: the two doors read as what they are — one asks for a value, the other for an account. */
it("names the account ask beside the credential ask", () => {
  expect(describeToolCall("mcp__hindsight_os__hos_request_credential").label).toBe("Asked for a credential");
  expect(describeToolCall("hos_request_access")).toEqual({ label: "Asked for access to an account", known: true, raw: "hos_request_access" });
});

/** Task 8.1: the names the Codex parser gives a search, a page open, a command and a file change. */
it("names the Codex research and work items", () => {
  expect(describeToolCall("web_search").label).toBe("Searched the web");
  expect(describeToolCall("web_open_page").label).toBe("Opened a web page");
  expect(describeToolCall("web_browse").label).toBe("Read web pages");
  expect(describeToolCall("web_find_in_page").label).toBe("Searched in a web page");
  expect(describeToolCall("command_execution").label).toBe("Ran a command");
  expect(describeToolCall("file_change").label).toBe("Edited files");
});

describe("a tool's name as a person reads it", () => {
  it("names Composio's own tools in words", () => {
    expect(toolDisplayName("composio__COMPOSIO_MANAGE_CONNECTIONS")).toBe("Manage Composio connections");
    expect(toolDisplayName("composio__COMPOSIO_MULTI_EXECUTE_TOOL")).toBe("Run Composio tools");
  });

  it("drops the connection and the harness prefixes, and writes the rest as words", () => {
    expect(toolDisplayName("notion__create_page")).toBe("Create page");
    expect(toolDisplayName("mcp__hindsight_os__hos_update_task")).toBe("Update task");
    expect(toolDisplayName("GOOGLE_SEARCH_CONSOLE_LIST_SITES")).toBe("Google search console list sites");
    expect(toolDisplayName("listMcpServers")).toBe("List MCP servers");
    expect(toolDisplayName("Bash")).toBe("Bash");
    expect(toolDisplayName("Google Search Console: list sites")).toBe("Google Search Console: list sites");
  });
});

describe("tool names inside stored text", () => {
  it("writes each tool name in a title or a sentence in words, and leaves the rest alone", () => {
    expect(toolNamesInWords("Approve composio__COMPOSIO_MANAGE_CONNECTIONS for Marketing team")).toBe("Approve Manage Composio connections for Marketing team");
    expect(toolNamesInWords("Editor used mcp__hindsight_os__hos_update_task and COMPOSIO_SEARCH_TOOLS.")).toBe("Editor used Update task and Find Composio tools.");
    expect(toolNamesInWords("Write the post for the team")).toBe("Write the post for the team");
  });
});
