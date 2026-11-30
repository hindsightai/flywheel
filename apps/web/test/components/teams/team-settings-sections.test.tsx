import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { NorthStar, NorthStarSet } from "@hindsight-os/shared";
import { api, company, ids, webTools } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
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

describe("TeamTools (Task C1)", () => {
  const permissions = api(`/companies/${ids.company}/tool-permissions`);
  const list = (functionId: string, name: string) => ({
    businessFunctionId: functionId,
    webTools: webTools(),
    items: [{ connectionId: functionIds.invoices, name, applicationKey: "notion", enabled: true, tools: [{ toolName: "update_page", phrase: "update page", note: null, effect: "other", permission: "allow", source: "default", scope: null, defaultPermission: "allow" }] }],
  });

  it("reads one table for each function of the team, under the function's name, and links to Connectors", async () => {
    mockFetch([
      { path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: list(functionIds.shorts, "Notion of shorts") },
      { path: `${permissions}?businessFunctionId=${functionIds.sre}`, body: list(functionIds.sre, "Notion of SRE") },
    ]);
    renderWithProviders(<TeamTools team={{ slug: "video-production" }} functions={[businessFunction(), businessFunction({ id: functionIds.sre, name: "SRE" })]} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Notion of shorts" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Notion of SRE" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SRE" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Connectors" })).toHaveAttribute("href", "/c/acme/connectors");
  });

  it("with one function, shows no function heading", async () => {
    mockFetch([{ path: `${permissions}?businessFunctionId=${functionIds.shorts}`, body: list(functionIds.shorts, "Notion") }]);
    renderWithProviders(<TeamTools team={{ slug: "video-production" }} functions={[businessFunction()]} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Notion" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Example channel" })).toBeNull();
  });
});
