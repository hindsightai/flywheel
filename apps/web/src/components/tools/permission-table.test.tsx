import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolPermissionConnection, ToolPermissionList, ToolPermissionSetting } from "@hindsight-os/shared";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { PermissionTable } from "./permission-table";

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
  tool({ toolName: "*", phrase: "Every other tool", effect: "includesRisky", permission: null, defaultPermission: "eachTool", note: "This row also holds each tool that deletes, spends or publishes. Each tool keeps its own default until you set this row." });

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
    { path: new RegExp(`^${base}(\\?businessFunctionId=.*)?$`), body: (): ToolPermissionList => ({ businessFunctionId: fnId, items: state }) },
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

  it("shows the note of the Composio row for every other tool, and Allow on it asks once before it sends confirmAllowsRisky", async () => {
    const user = userEvent.setup();
    const { calls } = serve([composio([everyOther()])]);
    renderTable();
    const row = await rowOf("*");
    expect(row).toHaveTextContent("Every other tool");
    expect(row).toHaveTextContent("This row also holds each tool that deletes, spends or publishes.");
    expect(within(row).getByRole("combobox")).toHaveTextContent("Each tool's default");

    await user.click(within(row).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Allow" }));
    const ask = await within(row).findByRole("group", { name: "Allow every other tool of Composio? Each tool that deletes, spends or publishes then runs with no request." });
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    // Keep sends nothing.
    await user.click(within(ask).getByRole("button", { name: "Keep as it is" }));
    expect(within(row).queryByRole("group")).toBeNull();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await user.click(within(row).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Allow" }));
    await user.click(await within(row).findByRole("button", { name: "Allow every other tool" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ businessFunctionId: fnId, connectionId: composioId, toolName: "*", permission: "allow", confirmAllowsRisky: true }));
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
