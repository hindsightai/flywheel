import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { HindsightOsActSetting, ToolPermissionConnection, ToolPermissionList, ToolPermissionSetting, WebToolSetting } from "@hindsight-os/shared";
import { api, company, ids, me, webTools } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { rule } from "@/components/teams/test-fixtures";
import { PermissionTable } from "../../../src/components/tools/permission-table";

const fnId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f90";
const notionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f91";
const composioId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f92";
const base = api(`/companies/${ids.company}/tool-permissions`);

const tool = (over: Partial<ToolPermissionSetting> & { toolName: string }): ToolPermissionSetting => ({
  phrase: over.toolName.replaceAll("_", " "),
  note: null,
  effect: "other",
  permission: "allow",
  source: "default",
  scope: null,
  defaultPermission: "allow",
  ...over,
});

const notion = (tools: ToolPermissionSetting[]): ToolPermissionConnection => ({ connectionId: notionId, name: "Notion", applicationKey: "notion", enabled: true, tools });
const composio = (tools: ToolPermissionSetting[]): ToolPermissionConnection => ({ connectionId: composioId, name: "Composio", applicationKey: "composio", enabled: true, tools });
const everyOther = (): ToolPermissionSetting =>
  tool({ toolName: "*", phrase: "Every other tool", permission: null, defaultPermission: "eachTool" });

const withRole = (role: "owner" | "member"): MockRoute => ({ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role }] } });

/** A stateful server: a PUT and a DELETE change what the next GET answers. */
function serve(items: ToolPermissionConnection[], over: { role?: "owner" | "member"; overriddenBy?: Array<{ businessFunctionId: string; permission: "allow" | "ask" | "off" }> } = {}) {
  const state: ToolPermissionConnection[] = JSON.parse(JSON.stringify(items));
  const find = (connectionId: string, toolName: string) => state.find((one) => one.connectionId === connectionId)!.tools.find((one) => one.toolName === toolName)!;
  const result = (key: { businessFunctionId: string | null; connectionId: string; toolName: string }, permission: string | null) => ({
    ...key,
    scope: key.businessFunctionId === null ? "everyTeam" : "team",
    permission,
    previous: null,
    released: 0,
    overriddenBy: over.overriddenBy ?? [],
  });
  const calls = mockFetch([
    withRole(over.role ?? "owner"),
    { path: new RegExp(`^${base}(\\?businessFunctionId=.*)?$`), body: (): ToolPermissionList => ({ businessFunctionId: fnId, webTools: webTools(), items: state, hindsightOs: null }) },
    {
      method: "PUT",
      path: base,
      body: (sent: { businessFunctionId: string | null; connectionId: string; toolName: string; permission: "allow" | "ask" | "off" }) => {
        Object.assign(find(sent.connectionId, sent.toolName), { permission: sent.permission, source: "person", scope: sent.businessFunctionId === null ? "everyTeam" : "team" });
        return result(sent, sent.permission);
      },
    },
    {
      method: "DELETE",
      path: new RegExp(`^${base}\\?`),
      status: 200,
      body: (_: unknown, url: string) => {
        const query = new URL(url, "http://x").searchParams;
        const row = find(query.get("connectionId")!, query.get("toolName")!);
        Object.assign(row, { permission: row.defaultPermission, source: "default", scope: null });
        return result({ businessFunctionId: query.get("businessFunctionId"), connectionId: query.get("connectionId")!, toolName: query.get("toolName")! }, null);
      },
    },
  ]);
  return { calls };
}

const renderTable = (businessFunctionId: string | null = fnId) => renderWithProviders(<PermissionTable businessFunctionId={businessFunctionId} />, { company: company() });
const rowOf = async (toolName: string) => {
  await screen.findAllByTestId("permission-row");
  return screen.getAllByTestId("permission-row").find((row) => row.getAttribute("data-tool") === toolName)!;
};

describe("PermissionTable (Task C1)", () => {
  it("groups the tools by connection. Each row shows the phrase, the connection's name for the tool and a menu", async () => {
    const user = userEvent.setup();
    serve([notion([tool({ toolName: "delete_file", effect: "delete", permission: "ask", defaultPermission: "ask" }), tool({ toolName: "update_page" })]), composio([everyOther()])]);
    renderTable();
    const groups = await screen.findAllByTestId("permission-connection");
    expect(groups.map((group) => within(group).getByRole("heading").textContent)).toEqual(["Notion", "Composio"]);
    const row = await rowOf("delete_file");
    expect(row).toHaveTextContent("Delete file");
    expect(row).toHaveTextContent("delete_file");
    const menu = within(row).getByRole("combobox", { name: "Permission of Delete file" });
    expect(menu).toHaveTextContent("Ask me first");
    await user.click(menu);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Allow", "Ask me first", "Off"]);
  });

  it("shows Default beside a default, and Reset to default and the scope beside a row the person set", async () => {
    serve([notion([tool({ toolName: "update_page" }), tool({ toolName: "create_page", permission: "ask", source: "person", scope: "team" }), tool({ toolName: "search", permission: "ask", source: "person", scope: "everyTeam" })])]);
    renderTable();
    const byDefault = await rowOf("update_page");
    expect(byDefault).toHaveTextContent("Default");
    expect(within(byDefault).queryByRole("button", { name: /Reset/ })).toBeNull();
    const team = await rowOf("create_page");
    expect(team).toHaveTextContent("This team");
    expect(within(team).getByRole("button", { name: "Reset Create page to its default" })).toHaveTextContent("Reset to default");
    const every = await rowOf("search");
    expect(every).toHaveTextContent("Every team");
    // On a team's page, a reset clears only the team's row. The row for every team is cleared on the organization's page.
    expect(within(every).queryByRole("button", { name: /Reset/ })).toBeNull();
  });

  it("shows a tool that is Off for every team as Off for every team on the team's page, with no menu and a link to the organization's page", async () => {
    serve([notion([tool({ toolName: "delete_file", permission: "off", source: "person", scope: "everyTeam" })])]);
    renderTable();
    const row = await rowOf("delete_file");
    expect(row).toHaveTextContent("Off for every team");
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).getByRole("link", { name: "Change it on the organization's Tools page" })).toHaveAttribute("href", "/c/acme/settings/tools");
  });

  it("on the page for every team, gives a tool that is Off for every team its menu and its reset", async () => {
    serve([notion([tool({ toolName: "delete_file", permission: "off", source: "person", scope: "everyTeam" })])]);
    renderTable(null);
    const row = await rowOf("delete_file");
    expect(within(row).getByRole("combobox")).toHaveTextContent("Off");
    expect(within(row).getByRole("button", { name: "Reset Delete file to its default" })).toBeInTheDocument();
  });

  it("a change calls PUT for the team and shows the new value. Reset calls DELETE", async () => {
    const user = userEvent.setup();
    const { calls } = serve([notion([tool({ toolName: "update_page" })])]);
    renderTable();
    await user.click(within(await rowOf("update_page")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Off" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ businessFunctionId: fnId, connectionId: notionId, toolName: "update_page", permission: "off" }));
    await waitFor(async () => expect(within(await rowOf("update_page")).getByRole("combobox")).toHaveTextContent("Off"));
    expect(await rowOf("update_page")).toHaveTextContent("This team");

    await user.click(within(await rowOf("update_page")).getByRole("button", { name: "Reset Update page to its default" }));
    await waitFor(() => expect(calls.find((call) => call.method === "DELETE")?.url).toBe(`${base}?connectionId=${notionId}&toolName=update_page&businessFunctionId=${fnId}`));
    await waitFor(async () => expect(within(await rowOf("update_page")).getByRole("combobox")).toHaveTextContent("Allow"));
    expect(await rowOf("update_page")).toHaveTextContent("Default");
  });

  it("sets Allow on the Composio row for every other tool with no confirm", async () => {
    const user = userEvent.setup();
    const { calls } = serve([composio([everyOther()])]);
    renderTable();
    const row = await rowOf("*");
    expect(row).toHaveTextContent("Every other tool");
    await user.click(within(row).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Allow" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ businessFunctionId: fnId, connectionId: composioId, toolName: "*", permission: "allow" }));
  });

  it("sets Ask me first and Off on the Composio row for every other tool with no confirm", async () => {
    const user = userEvent.setup();
    const { calls } = serve([composio([everyOther()])]);
    renderTable();
    await user.click(within(await rowOf("*")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ask me first" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ businessFunctionId: fnId, connectionId: composioId, toolName: "*", permission: "ask" }));
  });

  it("after a choice for every team, names each team that keeps its own setting", async () => {
    const user = userEvent.setup();
    const otherFn = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f93";
    serve([notion([tool({ toolName: "update_page" })])], { overriddenBy: [{ businessFunctionId: otherFn, permission: "ask" }] });
    renderTable(null);
    await user.click(within(await rowOf("update_page")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(await screen.findByTestId("permission-overridden")).toHaveTextContent("One team keeps its own setting: A team (Ask me first).");
  });

  it("gives a member without tools:configure the permissions and no menu", async () => {
    serve([notion([tool({ toolName: "update_page", permission: "ask", source: "person", scope: "team" })])], { role: "member" });
    renderTable();
    const row = await rowOf("update_page");
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).getByTestId("permission-value")).toHaveTextContent("Ask me first");
    expect(screen.getByText("Only an owner or an admin can change a permission.")).toBeInTheDocument();
  });

  it("a team with no connections shows one sentence and a link to Connectors", async () => {
    serve([]);
    renderTable();
    const empty = await screen.findByTestId("permission-table-empty");
    expect(empty).toHaveTextContent("This team has no connected tools.");
    expect(within(empty).getByRole("link", { name: "Open Connectors" })).toHaveAttribute("href", "/c/acme/connectors");
  });
});

describe("the group of the web tools", () => {
  const webBase = api(`/companies/${ids.company}/web-tool-permissions`);

  /** A stateful server: a PUT and a DELETE change what the next GET answers. */
  function serveWeb(start: WebToolSetting[] = webTools(), role: "owner" | "member" = "owner") {
    const state = start;
    const find = (toolName: string) => state.find((one) => one.toolName === toolName)!;
    return mockFetch([
      withRole(role),
      { path: new RegExp(`^${base}(\\?businessFunctionId=.*)?$`), body: (): ToolPermissionList => ({ businessFunctionId: fnId, webTools: state, items: [], hindsightOs: null }) },
      {
        method: "PUT",
        path: webBase,
        body: (sent: { businessFunctionId: string | null; toolName: string; permission: "allow" | "off" }) => Object.assign(find(sent.toolName), { permission: sent.permission, source: "person", scope: sent.businessFunctionId === null ? "everyTeam" : "team" }),
      },
      {
        method: "DELETE",
        path: new RegExp(`^${webBase}\\?`),
        status: 200,
        body: (_: unknown, url: string) => Object.assign(find(new URL(url, "http://x").searchParams.get("toolName")!), { permission: "allow", source: "default", scope: null }),
      },
    ]);
  }
  const webRow = async (toolName: string) => {
    await screen.findAllByTestId("web-tool-row");
    return screen.getAllByTestId("web-tool-row").find((row) => row.getAttribute("data-tool") === toolName)!;
  };

  it("lists web search and web fetch, each with its name, what the agent does with it, Allow and Default", async () => {
    serveWeb();
    renderTable();
    const group = await screen.findByTestId("web-tool-group");
    expect(within(group).getByRole("heading", { name: "Web" })).toBeInTheDocument();
    expect(within(group).getAllByTestId("web-tool-row").map((row) => row.getAttribute("data-tool"))).toEqual(["web_search", "web_fetch"]);
    const search = await webRow("web_search");
    expect(search).toHaveTextContent("Search the web");
    expect(search).toHaveTextContent("The agent searches the web and reads the results.");
    expect(search).toHaveTextContent("Default");
    expect(within(search).getByRole("combobox", { name: "Permission of Search the web" })).toHaveTextContent("Allow");
    expect(await webRow("web_fetch")).toHaveTextContent("Read a web page");
  });

  it("offers Allow and Off, and no Ask me first", async () => {
    const user = userEvent.setup();
    serveWeb();
    renderTable();
    await user.click(within(await webRow("web_fetch")).getByRole("combobox"));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Allow", "Off"]);
  });

  it("Off calls PUT for the team and shows Off. Reset calls DELETE and shows Allow again", async () => {
    const user = userEvent.setup();
    const calls = serveWeb();
    renderTable();
    await user.click(within(await webRow("web_search")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Off" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url === webBase)?.body).toEqual({ businessFunctionId: fnId, toolName: "web_search", permission: "off" }));
    await waitFor(async () => expect(within(await webRow("web_search")).getByRole("combobox")).toHaveTextContent("Off"));
    expect(await webRow("web_search")).toHaveTextContent("This team");
    await user.click(within(await webRow("web_search")).getByRole("button", { name: "Reset Search the web to its default" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.startsWith(`${webBase}?`) && call.url.includes("toolName=web_search") && call.url.includes(`businessFunctionId=${fnId}`))).toBe(true));
    await waitFor(async () => expect(await webRow("web_search")).toHaveTextContent("Default"));
  });

  it("on a team's page, a tool that is Off for every team keeps its menu, and has no reset", async () => {
    serveWeb([{ toolName: "web_search", permission: "off", source: "person", scope: "everyTeam" }, webTools()[1]!]);
    renderTable();
    const row = await webRow("web_search");
    expect(row).toHaveTextContent("Every team");
    expect(within(row).getByRole("combobox")).toHaveTextContent("Off");
    expect(within(row).queryByRole("button", { name: /Reset/ })).toBeNull();
  });

  it("gives a member without tools:configure the setting and no menu", async () => {
    serveWeb(webTools(), "member");
    renderTable();
    const row = await webRow("web_search");
    await waitFor(() => expect(within(row).queryByRole("combobox")).toBeNull());
    expect(within(row).getByTestId("permission-value")).toHaveTextContent("Allow");
  });
});

describe("the group Hindsight OS (Task C2)", () => {
  const rules = api(`/companies/${ids.company}/rules`);
  const testingRule = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa1";
  const droppedPlan = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa2";
  const guardrailOfRetire = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa3";
  const ownRetire = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa4";
  const act = (over: Partial<HindsightOsActSetting> & Pick<HindsightOsActSetting, "act" | "phrase">): HindsightOsActSetting => ({
    text: `Ask me before you ${over.phrase}.`,
    setting: null,
    permission: "ask",
    scope: "team",
    holdingRuleIds: [],
    ownRuleIds: [],
    restoreRuleId: null,
    ...over,
  });
  const acts = (): HindsightOsActSetting[] => [
    act({ act: "change_testing", phrase: "turn testing on or off", text: "Ask me before the lead turns testing on or off.", holdingRuleIds: [testingRule] }),
    act({ act: "accept_plan", phrase: "accept the team's plan", permission: "allow", scope: null, restoreRuleId: droppedPlan }),
    act({ act: "cancel_task", phrase: "cancel a task it did not create", permission: "allow", scope: null }),
    act({ act: "set_goal", phrase: "set or change a goal", scope: "everyTeam" }),
    act({ act: "retire_agent", phrase: "retire another agent", holdingRuleIds: [guardrailOfRetire], ownRuleIds: [ownRetire] }),
  ];

  /** A stateful server: a drop, a restore and a create of a rule change what the next GET answers. */
  function serveGroup(role: "owner" | "member" = "owner") {
    const state = acts();
    const find = (name: string) => state.find((one) => one.act === name)!;
    const set = (name: string, permission: "ask" | "allow") => Object.assign(find(name), { permission, scope: permission === "ask" ? "team" : null });
    return mockFetch([
      withRole(role),
      { path: new RegExp(`^${base}\\?businessFunctionId=`), body: (): ToolPermissionList => ({ businessFunctionId: fnId, webTools: webTools(), items: [], hindsightOs: { name: "Hindsight OS", acts: state } }) },
      { method: "POST", path: `${rules}/${testingRule}/drop`, status: 200, body: () => (set("change_testing", "allow"), rule({ id: testingRule, status: "dropped", source: "guardrail" })) },
      { method: "POST", path: `${rules}/${droppedPlan}/restore`, status: 200, body: () => (set("accept_plan", "ask"), rule({ source: "guardrail" })) },
      { method: "POST", path: rules, body: () => (set("cancel_task", "ask"), rule({ source: "person" })) },
    ]);
  }
  const renderGroup = () => renderWithProviders(<PermissionTable businessFunctionId={fnId} rulesHref="/c/acme/teams/video-production/settings/rules" />, { company: company() });
  const actRow = async (name: string) => {
    await screen.findAllByTestId("hindsight-os-row");
    return screen.getAllByTestId("hindsight-os-row").find((row) => row.getAttribute("data-act") === name)!;
  };

  it("shows one row for each act, with its phrase and its rule, and a menu with Allow and Ask me first and no Off", async () => {
    const user = userEvent.setup();
    serveGroup();
    renderGroup();
    const group = await screen.findByTestId("hindsight-os-group");
    expect(within(group).getByRole("heading", { name: "Hindsight OS" })).toBeInTheDocument();
    const row = await actRow("change_testing");
    expect(row).toHaveTextContent("Turn testing on or off");
    expect(row).toHaveTextContent("Rule: Ask me before the lead turns testing on or off.");
    expect(row).toHaveTextContent("Default");
    await user.click(within(row).getByRole("combobox", { name: "Permission of Turn testing on or off" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Allow", "Ask me first"]);
  });

  it("Allow drops the team's rule through the rules route and shows Allow", async () => {
    const user = userEvent.setup();
    const calls = serveGroup();
    renderGroup();
    await user.click(within(await actRow("change_testing")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Allow" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${rules}/${testingRule}/drop`)).toBe(true));
    await waitFor(async () => expect(within(await actRow("change_testing")).getByRole("combobox")).toHaveTextContent("Allow"));
    expect(await actRow("change_testing")).toHaveTextContent("Reset to default");
  });

  it("Ask me first restores the team's removed guardrail through the rules route", async () => {
    const user = userEvent.setup();
    const calls = serveGroup();
    renderGroup();
    await user.click(within(await actRow("accept_plan")).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ask me first" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${rules}/${droppedPlan}/restore`)).toBe(true));
    await waitFor(async () => expect(within(await actRow("accept_plan")).getByRole("combobox")).toHaveTextContent("Ask me first"));
  });

  it("Reset to default on an act with no removed guardrail writes the guardrail's rule again", async () => {
    const user = userEvent.setup();
    const calls = serveGroup();
    renderGroup();
    await user.click(within(await actRow("cancel_task")).getByRole("button", { name: "Reset Cancel a task it did not create to its default" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url === rules)?.body).toEqual({ businessFunctionId: fnId, text: "Ask me before you cancel a task it did not create.", act: "cancel_task", setting: null, effect: "hold" }));
  });

  it("an act that a rule for every team holds has no menu and links to the organization's rules", async () => {
    serveGroup();
    renderGroup();
    const row = await actRow("set_goal");
    expect(row).toHaveTextContent("Asks for every team");
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).getByRole("link", { name: "Change it on the organization's Rules page" })).toHaveAttribute("href", "/c/acme/settings#rules");
  });

  it("ends with one line that links to the team's Rules page for the outside acts", async () => {
    serveGroup();
    renderGroup();
    const line = await screen.findByTestId("hindsight-os-outside");
    expect(line).toHaveTextContent("Messages to many people, spending, account changes and terms stay on the Rules page.");
    expect(within(line).getByRole("link", { name: "Open Rules" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
  });

  it("gives a member who cannot change rules the setting of each act and no menu", async () => {
    serveGroup("member");
    renderGroup();
    const row = await actRow("change_testing");
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).getByTestId("permission-value")).toHaveTextContent("Ask me first");
  });

  it("an act that the person's own rule also holds shows Your rule with a link, says why, and offers no Allow", async () => {
    const user = userEvent.setup();
    const calls = serveGroup();
    renderGroup();
    const row = await actRow("retire_agent");
    expect(row).not.toHaveTextContent("Default");
    expect(within(row).getByRole("link", { name: "Your rule" })).toHaveAttribute("href", `/c/acme/teams/video-production/settings/rules#rule-${ownRetire}`);
    expect(row).toHaveTextContent("Your own rule asks for this. Change it on the Rules page.");
    await user.click(within(row).getByRole("combobox"));
    expect(await screen.findByRole("option", { name: "Allow" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("option", { name: "Allow" }));
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/drop"))).toBe(false);
  });
});
