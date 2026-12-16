import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { NorthStar, NorthStarSet } from "@hindsight-os/shared";
import { accessRequest, api, company, ids, me, webTools } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { aNorthStar } from "../../../src/components/teams/outcome-fixtures";
import { businessFunction, functionIds, youtubeMeasures } from "../../../src/components/teams/test-fixtures";
import { FunctionNorthStar, TeamTools } from "../../../src/components/teams/team-settings-sections";

const fnPath = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}`);
const progress = (northStar: ReturnType<typeof aNorthStar> | null) => ({ businessFunctionId: functionIds.shorts, from: "2026-10-03", to: "2026-11-01", choice: null, measures: [], changes: [], northStar, goals: [], hypotheses: [], nextStartsAt: null });

function renderWith(northStar: ReturnType<typeof aNorthStar> | null) {
  const calls = mockFetch([
    { path: `${fnPath}/progress`, body: progress(northStar) },
    { path: `${fnPath}/measures`, body: { items: youtubeMeasures() } },
    { method: "PUT", path: `${fnPath}/north-star`, body: (sent: NorthStarSet): NorthStar => ({ ...aNorthStar(), ...sent }) },
  ]);
  renderWithProviders(<FunctionNorthStar fn={businessFunction()} />, { company: company() });
  return calls;
}

describe("FunctionNorthStar (PRD 5.1, Task L3)", () => {
  it("shows the north star of the function with the value and the trend of its measure, and a Change button", async () => {
    renderWith(aNorthStar());
    const section = await screen.findByTestId(`north-star-settings-${functionIds.shorts}`);
    expect(await within(section).findByText("The channel pays for itself.")).toBeInTheDocument();
    await waitFor(() => expect(within(section).getByTestId("north-star-measure")).toHaveTextContent("Video views9,000+120 a day"));
    expect(within(section).getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("shows the body and each measure of the north star", async () => {
    renderWith(aNorthStar({ body: "For people who buy what the business sells.", measureKeys: ["video-views", "engaged-views"] }));
    const section = await screen.findByTestId(`north-star-settings-${functionIds.shorts}`);
    expect(await within(section).findByText("For people who buy what the business sells.")).toBeInTheDocument();
    await waitFor(() => expect(within(section).getAllByTestId("north-star-measure").map((row) => row.textContent)).toEqual(["Video views9,000+120 a day", "Engaged viewsNot read yetToo few readings for a trend"]));
  });

  it("Change opens the form. Save sends the statement, the body, the measures in order ", async () => {
    const user = userEvent.setup();
    const calls = renderWith(aNorthStar());
    await user.click(await screen.findByRole("button", { name: "Change" }));
    const statement = screen.getByRole("textbox", { name: "Statement" });
    await user.clear(statement);
    await user.type(statement, "The channel has 100,000 views a day.");
    await user.type(screen.getByRole("textbox", { name: "The full picture" }), "For people who buy what the business sells.");
    await user.click(screen.getByRole("combobox", { name: "Main measure" }));
    await user.click(await screen.findByRole("option", { name: "Engaged views" }));
    // The main measure is not offered again as another measure.
    expect(screen.queryByRole("checkbox", { name: "Engaged views" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Video views" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ statement: "The channel has 100,000 views a day.", body: "For people who buy what the business sells.", measureKeys: ["engaged-views", "video-views"] }),
    );
  });

  it("with no north star, says so, and Set opens the form", async () => {
    const user = userEvent.setup();
    renderWith(null);
    expect(await screen.findByText("No north star yet. The lead proposes one for you to approve, or you can set it here.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set" }));
    expect(screen.getByRole("textbox", { name: "Statement" })).toHaveValue("");
    // Save waits for a statement and a measure.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("TeamTools", () => {
  beforeEach(() => history.replaceState(null, "", "/"));
  const permissions = api(`/companies/${ids.company}/tool-permissions`);
  const list = (functionId: string, name: string) => ({
    businessFunctionId: functionId,
    webTools: webTools(),
    items: [{ connectionId: functionIds.invoices, name, applicationKey: "notion", enabled: true, tools: [{ toolName: "update_page", phrase: "update page", note: null, effect: "other", permission: "allow", source: "default", scope: null, defaultPermission: "allow" }] }],
  });

  it("switches between two functions in place and searches a provider identifier", async () => {
    mockFetch([
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: list(functionIds.shorts, "Notion of shorts") },
      { path: `${permissions}?businessFunctionId=${functionIds.sre}`, body: list(functionIds.sre, "Notion of SRE") },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "video-production" }} functions={[businessFunction(), businessFunction({ id: functionIds.sre, name: "SRE" })]} />, { company: company() });
    const user = userEvent.setup();
    expect(await screen.findByRole("button", { name: /Notion of shorts/ })).toHaveAttribute("aria-current", "true");
    expect(screen.queryByText("Notion of SRE")).toBeNull();
    await user.selectOptions(screen.getByRole("combobox", { name: "Business function" }), functionIds.sre);
    expect(new URLSearchParams(location.search).get("function")).toBe(functionIds.sre);
    expect(await screen.findByRole("button", { name: /Notion of SRE/ })).toHaveAttribute("aria-current", "true");
    await user.type(screen.getByRole("searchbox"), "update_page");
    expect(screen.getByText("Update page")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Team overrides only" }));
    expect(screen.queryByText("Update page")).toBeNull();
  });

  it("distinguishes two accounts for one service and explains their shared permission scope", async () => {
    const data = list(functionIds.shorts, "Shared connector");
    const connectionId = data.items[0]!.connectionId;
    const items = data.items.map(c => ({ ...c, applicationKey: "composio", tools: c.tools.map(tool => ({ ...tool, serviceName: "Notion", serviceIdentity: "notion" })) }));
    mockFetch([
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: { ...data, items } },
      { path: api(`/companies/${ids.company}/connectors/accounts`), body: { items: ["Publishing", "Research"].map(name => ({
        connectionId, identity: "notion", name: "Notion", provider: "composio", checkedAt: "2026-12-15T12:00:00.000Z",
        account: { id: name.toLowerCase(), alias: name, isDefault: false, status: "ACTIVE" },
      })) } },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [], browserConnectionId: null } },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "custom-team" }} functions={[businessFunction()]} />, { company: company() });
    const research = await screen.findByRole("button", { name: /Notion.*Research/ });
    expect(screen.getByRole("button", { name: /Notion.*Publishing/ })).toBeVisible();
    await userEvent.click(research);
    expect(research).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Changes here also apply to the other Notion account: Publishing.")).toBeVisible();
  });

  it("reviews the checked account and login from the selected action on a custom function", async () => {
    const connection = functionIds.invoices;
    const custom = businessFunction({ id: functionIds.sre, name: "Partner research" });
    const search = new URLSearchParams({ function: custom.id, connection, action: "update_page" });
    history.replaceState(null, "", `/?${search}`);
    const request = accessRequest({
      businessFunctionId: custom.id, target: { name: "Partner reports", resourceId: "reports.example" },
      lastCheck: { checkedAt: "2026-12-15T12:00:00.000Z", connectionId: connection, service: "notion",
        identityId: ids.cmo, accountId: "acct-two", observed: "another.example", status: "mismatch", evidence: "Only another property was listed." },
    });
    mockFetch([
      { path: `${permissions}?businessFunctionId=${custom.id}`, body: list(custom.id, "Research account") },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [request, accessRequest({ businessFunctionId: functionIds.shorts, purpose: "Unrelated request" })], browserConnectionId: null } },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "custom-team" }} functions={[custom]} />, { company: company() });
    expect(await screen.findByText("Update page")).toBeVisible();
    const review = new URL((await screen.findByRole("link", { name: "Review account" })).getAttribute("href")!, location.origin);
    expect(review.pathname).toBe(`/c/acme/connectors/${connection}`);
    expect(Object.fromEntries(review.searchParams)).toMatchObject({ request: request.id, account: "acct-two", service: "notion", login: ids.cmo });
    const back = new URL(review.searchParams.get("returnTo")!, location.origin);
    expect(back.pathname).toBe("/c/acme/teams/custom-team/settings/tools");
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ function: custom.id, connection, action: "update_page" });
    expect(screen.queryByText("Unrelated request")).toBeNull();
  });

  it("restores the saved value, announces the failed write inline, and keeps row focus", async () => {
    const data = list(functionIds.shorts, "Research account");
    mockFetch([
      { path: api("/me"), body: me() },
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: data },
      { method: "PUT", path: permissions, status: 500, body: apiError("internal", "The permission could not be saved") },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [], browserConnectionId: null } },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "custom-team" }} functions={[businessFunction()]} />, { company: company() });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Research account/ }));
    const row = screen.getByTestId("permission-row");
    await user.click(within(row).getByRole("radio", { name: "Off" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent("The permission could not be saved");
    const allow = within(row).getByRole("radio", { name: "Allow" });
    expect(allow).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(allow).toHaveFocus());
  });

  it("opens the governing organization row and carries a return path to the locked team action", async () => {
    const data = list(functionIds.shorts, "Research account");
    const items = data.items.map(c => ({ ...c, tools: c.tools.map(tool => ({ ...tool, permission: "off", source: "person", scope: "everyTeam" })) }));
    mockFetch([
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: { ...data, items } },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [], browserConnectionId: null } },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "custom-team" }} functions={[businessFunction()]} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: /Research account/ }));
    const row = screen.getByTestId("permission-row");
    expect(row).toHaveTextContent("Off · Locked by organization");
    const org = new URL(within(row).getByRole("link", { name: "View setting" }).getAttribute("href")!, location.origin);
    expect(org.pathname).toBe("/c/acme/settings/tools");
    expect(org.searchParams.get("action")).toBe("update_page");
    const back = new URL(org.searchParams.get("returnTo")!, location.origin);
    expect(back.pathname).toBe("/c/acme/teams/custom-team/settings/tools");
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ action: "update_page", function: functionIds.shorts, connection: functionIds.invoices });
  });

  it("shows the risky action first, counts it, sets it to Ask me first for the team, and undoes the change", async () => {
    const data = list(functionIds.shorts, "Sandbox");
    const written = (permission: string | null) => ({ businessFunctionId: functionIds.shorts, connectionId: data.items[0]!.connectionId, toolName: "delete_page", scope: "team", permission, previous: "allow", released: 0, overriddenBy: [] });
    const items = data.items.map(c => ({ ...c, tools: [
      { ...c.tools[0]!, toolName: "delete_page", phrase: "delete page", effect: "delete" },
      ...c.tools,
    ] }));
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: { ...data, items } },
      { method: "PUT", path: permissions, body: written("ask") },
      { method: "DELETE", path: new RegExp(`${permissions.replace(/[/.]/g, "\\$&")}\\?`), status: 200, body: written(null) },
      { path: api(`/companies/${ids.company}/access-requests`), body: { items: [], browserConnectionId: null } },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "custom-team" }} functions={[businessFunction()]} />, { company: company() });
    const user = userEvent.setup();
    expect(await screen.findByTestId("tools-summary")).toHaveTextContent("1 action that can delete, spend or publish runs without asking");
    expect(screen.getByRole("button", { name: /Sandbox/ })).toHaveTextContent("1 risky");
    const rows = screen.getAllByTestId("permission-row");
    expect(rows[0]).toHaveAttribute("data-tool", "delete_page");
    expect(within(rows[0]!).getByText("Can delete")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Can delete, spend or publish" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Set the risky action to Ask me first" }));
    await waitFor(() => expect(calls.filter(call => call.method === "PUT")).toHaveLength(1));
    expect(calls.find(call => call.method === "PUT")!.body).toMatchObject({ businessFunctionId: functionIds.shorts, toolName: "delete_page", permission: "ask" });
    const status = screen.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("1 risky action on Sandbox saved for Example channel."));

    await user.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.filter(call => call.method === "DELETE")).toHaveLength(1));
    expect(calls.find(call => call.method === "DELETE")!.url).toContain("toolName=delete_page");
  });

  it("with one function, shows no function heading", async () => {
    mockFetch([{ path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: list(functionIds.shorts, "Notion") }]);
    renderWithProviders(<TeamTools team={{ slug: "video-production" }} functions={[businessFunction()]} />, { company: company() });
    expect(await screen.findByRole("button", { name: /Notion/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example channel" })).toBeNull();
  });
});
