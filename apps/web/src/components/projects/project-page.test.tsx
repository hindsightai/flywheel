import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, ids, me, project, thirdTask, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ProjectPage } from "./project-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/projects/${ids.project}`, body: project() },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/tasks?projectId=${ids.project}`, body: { items: [thirdTask()], nextCursor: null } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("ProjectPage", () => {
  it("shows the project, its goal, and its tasks", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(screen.getAllByText("OPS").length).toBeGreaterThan(0);
    expect(await screen.findByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    const row = (await screen.findByRole("link", { name: "OPS-1" })).closest("tr") as HTMLTableRowElement;
    expect(within(row).getByText("Book the studio")).toBeInTheDocument();
    expect(within(row).getByText("Done")).toBeInTheDocument();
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
