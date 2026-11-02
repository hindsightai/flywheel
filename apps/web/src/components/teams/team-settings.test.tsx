import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
    expect(screen.getByText("Routines")).toBeInTheDocument();
    const header = screen.getByTestId("page-header");
    expect(within(header).getByRole("link", { name: "Video Production" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(within(header).getByText("Settings")).toBeInTheDocument();
    // The dashboard keeps the progress and what the team learned.
    expect(screen.queryByTestId("team-progress")).toBeNull();
    expect(screen.queryByTestId("team-learned")).toBeNull();
  });

  it("says how many of the team's routines missed their time, and links the routines page", async () => {
    renderWith([routine({ late: true, lateSince: "2026-10-30T03:02:16.000Z" }), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9", name: "Studio reading" })]);
    const line = await screen.findByRole("link", { name: "1 routine missed its time" });
    expect(line).toHaveAttribute("href", "/c/acme/routines");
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
});
