import { screen, within } from "@testing-library/react";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { routine, teamRoutes } from "@/components/teams/test-fixtures";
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

  it("draws no such line when every routine is on time", async () => {
    renderWith([routine()]);
    expect(await screen.findByText("Daily start")).toBeInTheDocument();
    expect(screen.queryByText(/missed (its|their) time/)).toBeNull();
  });
});
