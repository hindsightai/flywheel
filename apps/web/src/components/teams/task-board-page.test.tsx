import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stageIds } from "@/components/cases/test-fixtures";
import { api, company, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, routineRun, stagedFunction, teamRoutes, workProduct } from "@/components/teams/test-fixtures";
import { TaskBoardPage } from "./task-board-page";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes({ functions: [stagedFunction()], ...extra })];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TaskBoardPage teamSlug="video-production" />, { company: company() });
};

/** An open work item. `workProduct` is open already, so this names what the board is about. */
const open = workProduct;

describe("TaskBoardPage", () => {
  it("draws one column per stage of the function's pipeline, in the drawn order", async () => {
    render({ cases: [open()] });
    const columns = await screen.findAllByRole("region");
    expect(columns.map((column) => within(column).getByRole("heading").textContent)).toEqual(["Triage", "Working", "Done"]);
  });

  it("puts an open work item in the column of the stage it sits in", async () => {
    render({ cases: [open({ stageId: stageIds.working, stageName: "Working" })] });
    const column = await screen.findByTestId("task-board").then(() => screen.getByRole("region", { name: "Working" }));
    expect(within(column).getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Triage" })).getByText("Empty.")).toBeInTheDocument();
  });

  /** A finished work item belongs to the gallery. The board is what is still in flight. */
  it("leaves finished work items off the board", async () => {
    render({ cases: [deliverable()] });
    expect(await screen.findByRole("heading", { name: "Nothing is open" })).toBeInTheDocument();
    expect(screen.queryByText("Ford's $5 day came with home inspectors")).toBeNull();
  });

  it("filters to the work items that wait on a person", async () => {
    render({
      cases: [
        open({ asks: { verb: "decide", options: [{ key: "yes", label: "Yes", detail: "" }] } }),
        open({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389", title: "Script for the LEGO video" }),
      ],
    });
    expect(await screen.findByText("Script for the LEGO video")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Waiting on you/ }));
    expect(screen.getByText("Fact sheet for the Ford video")).toBeInTheDocument();
    expect(screen.queryByText("Script for the LEGO video")).toBeNull();
  });

  it("says a work item waits on a person, and on which verb", async () => {
    render({ cases: [open({ asks: { verb: "decide", options: [{ key: "yes", label: "Yes", detail: "" }] } })] });
    expect(await screen.findByText("Decide")).toBeInTheDocument();
  });

  /** A function still setting up has no stages, so there is nothing to draw and the page says so. */
  it("says the team has no stages rather than drawing an empty board", async () => {
    render({ functions: [businessFunction()], cases: [open()] });
    expect(await screen.findByText("This team has no stages yet")).toBeInTheDocument();
    expect(screen.queryByTestId("task-board")).toBeNull();
  });

  it("lists the routines that ran today for this team's functions", async () => {
    render({ runs: [routineRun({ createdAt: new Date().toISOString() })] });
    const runs = await screen.findByTestId("routine-runs");
    expect(within(runs).getByText("Daily start")).toBeInTheDocument();
    expect(within(runs).getByText("Started one video.")).toBeInTheDocument();
    expect(within(runs).getByText("Done")).toBeInTheDocument();
  });

  it("leaves a run from another day out of today's list", async () => {
    render({ runs: [routineRun({ createdAt: "2026-10-20T09:00:00.000Z" })] });
    expect(await screen.findByText("No routine has run today.")).toBeInTheDocument();
    expect(screen.queryByText("Daily start")).toBeNull();
  });
});
