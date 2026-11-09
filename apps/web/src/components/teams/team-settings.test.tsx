import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { routine, team, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamSettings } from "./team-settings";

const renderWith = (routines: ReturnType<typeof routine>[]) => {
  mockFetch([{ path: api("/me"), body: me() }, { path: api(`/companies/${ids.company}/routines`), body: { items: routines } }, ...teamRoutes({ routines })]);
  return renderWithProviders(<TeamSettings teamSlug="video-production" />, { company: company() });
};

describe("TeamSettings", () => {
  it("shows the team's rules, its plans and its routines, under the team's name", async () => {
    renderWith([routine()]);
    expect(await screen.findByTestId("team-rules")).toBeInTheDocument();
    expect(await screen.findByTestId("team-plans")).toBeInTheDocument();
    // business-functions/plan.test.tsx draws the plan block on this page, with the routes a plan needs.
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Routines" })).toBeInTheDocument();
    // The page leads with the team: its name and lead, its agents, its functions, then a menu of every section.
    expect(screen.getByRole("heading", { level: 1, name: "Video Production settings" })).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("link").map((link) => link.textContent)).toEqual(["General", "Agents", "Business functions", "Rules", "Plans", "Routines", "Tools and delivery", "Spend", "Delete"]);
    const header = screen.getByTestId("page-header");
    expect(within(header).getByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(within(header).getByText("Settings")).toBeInTheDocument();
    // The dashboard keeps the progress and what the team learned.
    expect(screen.queryByTestId("team-progress")).toBeNull();
    expect(screen.queryByTestId("team-learned")).toBeNull();
  });

  it("says how many of the team's routines missed their time, and links each routine to its page", async () => {
    renderWith([routine({ late: true, lateSince: "2026-10-30T03:02:16.000Z" }), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9", name: "Studio reading" })]);
    expect(await screen.findByText("1 routine missed its time")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Studio reading/ })).toHaveAttribute("href", "/c/acme/routines/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9");
  });

  /** The list held every routine in the organization. Another team's routine is not this team's. */
  it("lists only the routines of the team's own functions", async () => {
    renderWith([routine(), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd1", name: "Another team's report", businessFunctionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fd2" })]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.queryByText("Another team's report")).toBeNull();
  });

  /** UX fixes, Task 5: the team keeps the function's name until the person renames it here. */
  it("renames the team with the team's PATCH", async () => {
    const calls = mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      { method: "PATCH", path: api(`/companies/${ids.company}/teams/${team().id}`), body: (patch: { name: string }) => team({ name: patch.name }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" />, { company: company() });
    const field = await screen.findByLabelText("Team name");
    expect(field).toHaveValue("Video Production");
    const save = screen.getByRole("button", { name: "Rename the team" });
    expect(save).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "Sales enablement");
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ name: "Sales enablement" }));
  });

  it("draws no such line when every routine is on time", async () => {
    renderWith([routine()]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.queryByText(/missed (its|their) time/)).toBeNull();
  });

  /** The delete plan of 2026-11-02, Task 7: the delete sits at the foot, and after it the page goes to Home. */
  it("deletes the team from the foot of the page, goes to Home, and the team list no longer holds it", async () => {
    let deleted = false;
    const teamPath = api(`/companies/${ids.company}/teams/${team().id}`);
    const preview = { name: "Video Production", agents: 2, openTasks: 1, closedTasks: 0, routines: 1, measures: 3, rules: 0, documents: 0, memoryDocuments: 4, toolsToOrganization: [] };
    mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [routine()] } },
      { path: `${teamPath}/removal`, body: preview },
      {
        method: "DELETE",
        path: teamPath,
        body: () => {
          deleted = true;
          return undefined;
        },
      },
      { path: api(`/companies/${ids.company}/teams`), body: () => ({ items: deleted ? [] : [team()] }) },
      ...teamRoutes({ routines: [routine()] }),
    ]);
    const { client } = renderWithProviders(<TeamSettings teamSlug="video-production" />, { company: company() });
    const section = await screen.findByTestId("delete-section");
    // The section is the last thing on the page.
    expect(section.parentElement?.lastElementChild).toBe(section);
    await userEvent.click(within(section).getByRole("button", { name: "Delete this team" }));
    expect(await screen.findByText("4 memory documents are deleted, with what the team learned from them.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Type Video Production to confirm"), "Video Production");
    await userEvent.click(screen.getByRole("button", { name: "Delete Video Production" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/overview"));
    // The sidebar reads this list, so it drops the team.
    await waitFor(() => expect(client.getQueryData<{ items: unknown[] }>(queryKeys.teams(ids.company))?.items).toEqual([]));
  });
});
