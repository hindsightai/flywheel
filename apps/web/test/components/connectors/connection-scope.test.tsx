import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolScope } from "@hindsight-os/shared";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ConnectionScope } from "../../../src/components/connectors/connection-scope";

const base = api(`/companies/${ids.company}`);
const MARKETING_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac41";
const SALES_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac42";
const at = "2026-11-02T09:00:00.000Z";
const team = (id: string, name: string) => ({ id, companyId: ids.company, name, slug: name.toLowerCase().replace(/ /g, "-"), leadAgentId: null, leadAgentName: null, agentIds: [], createdAt: at, updatedAt: at });

const renderScope = (scopes: ToolScope[]) => {
  const calls = mockFetch([
    { path: `${base}/tool-connections/${ids.connection}/scopes`, body: { items: scopes } },
    { path: `${base}/teams`, body: { items: [team(MARKETING_ID, "Marketing team"), team(SALES_ID, "Sales team")] } },
    { method: "PUT", path: new RegExp(`/tool-connections/${ids.connection}/scopes/[a-z0-9]+$`), body: (body: { scope: string; teamIds: string[] }, url: string) => ({ ...scopes.find((scope) => url.endsWith(`/${scope.identity}`)), ...body }) },
  ]);
  renderWithProviders(<ConnectionScope companyId={ids.company} connectionId={ids.connection} />, { company: company() });
  return { calls };
};

describe("ConnectionScope", () => {
  it("checks Available to every agent in the organization by default for each tool, and lists no teams", async () => {
    renderScope([
      { identity: "gmail", name: "Gmail", scope: "organization", teamIds: [] },
      { identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] },
    ]);
    for (const name of ["Gmail", "Google Analytics"]) {
      const row = await screen.findByTestId(`tool-scope-${name}`);
      expect(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" })).toBeChecked();
      expect(within(row).getByText(name)).toBeInTheDocument();
    }
    expect(screen.queryByRole("checkbox", { name: "Marketing team" })).toBeNull();
  });

  it("lists the teams for one tool when the person unchecks it, and sends that tool's teams", async () => {
    const { calls } = renderScope([{ identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] }]);
    const row = await screen.findByTestId("tool-scope-Google Analytics");
    await userEvent.click(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" }));
    await userEvent.click(await within(row).findByRole("checkbox", { name: "Marketing team" }));
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")).toMatchObject({ url: expect.stringContaining("/scopes/googleanalytics"), body: { scope: "teams", teamIds: [MARKETING_ID] } }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved. Google Analytics is available to 1 team."));
  });

  it("waits for one team before it saves a scope of teams", async () => {
    renderScope([{ identity: "notion", name: "Notion", scope: "organization", teamIds: [] }]);
    const row = await screen.findByTestId("tool-scope-Notion");
    await userEvent.click(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" }));
    expect(within(row).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows the teams a tool already reaches", async () => {
    renderScope([{ identity: "notion", name: "Notion", scope: "teams", teamIds: [SALES_ID] }]);
    const row = await screen.findByTestId("tool-scope-Notion");
    expect(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" })).not.toBeChecked();
    expect(await within(row).findByRole("checkbox", { name: "Sales team" })).toBeChecked();
    expect(within(row).getByRole("checkbox", { name: "Marketing team" })).not.toBeChecked();
  });
});
