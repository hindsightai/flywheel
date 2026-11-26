import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Project } from "@hindsight-os/shared";
import { api, cmo, company, ids, me, project, thirdTask, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ProjectPage } from "../../../src/components/projects/project-page";

const base = api(`/companies/${ids.company}`);
const routes = (overrides: Partial<Project> = {}): MockRoute[] => [
  { path: `${base}/projects/${ids.project}`, body: project(overrides) },
  { path: `${base}/projects`, body: { items: [project(overrides)] } },
  { path: `${base}/tasks?projectId=${ids.project}`, body: { items: [thirdTask()], nextCursor: null } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("ProjectPage", () => {
  it("shows the project and its tasks", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(screen.getAllByText("OPS").length).toBeGreaterThan(0);
    const row = await screen.findByRole("link", { name: /OPS-1/ });
    expect(within(row).getByText("Book the studio")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Done" })).toHaveAttribute("data-status", "done");
    expect(screen.getByTestId("markdown")).toHaveTextContent("Studio, gear, and bookings.");
  });

  it("changes the status from the context pane", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ status: "completed" }) }]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByRole("heading", { name: "Operations" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Completed" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "completed" });
  });
});

/**
 * D5 with D4. When a project is due is part of its state, so the Boss sets the pair he wants from the context pane.
 */
describe("the schedule", () => {
  /**
   * The Boss sets the pair he wants. The patch carries only the field he changed, and the date he typed earlier
   * stays on the page where he can read it and clear it.
   */
  it("changes the kind from the context pane and leaves his date alone", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes({ scheduleKind: "by_date", targetDate: "2026-12-01" }),
      { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ scheduleKind: "asap", targetDate: "2026-12-01" }) },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByRole("heading", { name: "Operations" });
    expect(screen.getByLabelText("Target date")).toHaveValue("2026-12-01");
    await user.click(screen.getByRole("combobox", { name: "Schedule" }));
    await user.click(await screen.findByRole("option", { name: "As soon as possible" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ scheduleKind: "asap" });
  });
});
