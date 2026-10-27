import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Project } from "@hindsight-os/shared";
import { api, artifact, cmo, company, goal, ids, me, project, thirdTask, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ProjectPage } from "./project-page";

const base = api(`/companies/${ids.company}`);
const routes = (overrides: Partial<Project> = {}): MockRoute[] => [
  { path: `${base}/projects/${ids.project}`, body: project(overrides) },
  { path: `${base}/projects`, body: { items: [project(overrides)] } },
  { path: `${base}/tasks?projectId=${ids.project}`, body: { items: [thirdTask()], nextCursor: null } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/artifacts`, body: { items: [artifact()], groups: [], total: 1 } },
  { path: api("/me"), body: me() },
];

describe("ProjectPage", () => {
  it("shows the project, its goal, and its tasks", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(screen.getAllByText("OPS").length).toBeGreaterThan(0);
    expect(await screen.findByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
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
 * P11d D4. This page was 183 lines and named neither half of the deliverable. The promise and the thing both
 * existed in the model and no page put them together, so the one moment the company hands something over was the
 * one moment the product did not show.
 */
describe("the deliverable", () => {
  it("leads the page with the promise and the project's state", async () => {
    mockFetch(routes({ deliverable: "A live channel and video one" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(card).toHaveTextContent("A live channel and video one");
    expect(within(card).getByText("Active")).toBeInTheDocument();
    // Above the summary, because the promise is why the project exists and the summary is the detail.
    expect(card.compareDocumentPosition(screen.getByTestId("markdown"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  /** A project that predates P10c hands nothing over, and the card says that rather than drawing an empty box. */
  it("says no deliverable is set, and says nothing is attached", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(card).toHaveTextContent("No deliverable set");
    expect(card).toHaveTextContent("Nothing attached yet");
    expect(screen.queryByTestId("project-deliverable-artifact")).toBeNull();
  });

  /** The thing itself, with its opening lines, and the document one click away. */
  it("shows the thing the project handed over and opens it", async () => {
    mockFetch([
      ...routes({ deliverable: "A printable field guide", deliverableArtifactId: ids.artifact }),
      {
        path: `${base}/artifacts/${ids.artifact}`,
        body: artifact({ kind: "document", title: "The field guide", documentId: ids.document, taskIdentifier: "ACME-7", body: null, preview: "Bull kelp is safe to eat raw." }),
      },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const thing = await screen.findByTestId("project-deliverable-artifact");
    expect(within(thing).getByRole("link", { name: "The field guide" })).toHaveAttribute("href", `/c/acme/tasks/ACME-7?tab=documents&document=${ids.document}`);
    expect(thing).toHaveTextContent("Bull kelp is safe to eat raw");
  });

  /** The field has been writable since P10c and no page sent it, so five projects on the walk had an empty promise. */
  it("writes the promise from the card", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(),
      { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ deliverable: "A live channel and video one" }) },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    await user.type(screen.getByRole("textbox", { name: "Deliverable" }), "A live channel and video one");
    await user.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deliverable saved"));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ deliverable: "A live channel and video one" });
  });

  /**
   * The id has been writable since P10c and nothing ever set it. This control is the Boss's: he may attach any
   * deliverable, replace one, and clear it. An agent may only attach, and only once (Task 8).
   */
  it("attaches a deliverable from what the company produced, and clears it again", async () => {
    const user = userEvent.setup();
    // The patch succeeds and then invalidates, so the project this test serves has to remember the last write.
    // A static body would hand the card the old id back and the control would never show what the Boss attached.
    let current = project();
    const calls = mockFetch([
      { path: `${base}/projects/${ids.project}`, body: () => current },
      ...routes(),
      { path: `${base}/artifacts/${ids.artifact}`, body: artifact() },
      {
        method: "PATCH",
        path: `${base}/projects/${ids.project}`,
        body: (patch: unknown) => {
          current = { ...current, ...(patch as Partial<Project>) };
          return current;
        },
      },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByTestId("project-deliverable");
    await user.click(screen.getByRole("combobox", { name: "The thing it hands over" }));
    await user.click(await screen.findByRole("option", { name: "The summary" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ deliverableArtifactId: ids.artifact });

    await screen.findByTestId("project-deliverable-artifact");
    await user.click(screen.getByRole("combobox", { name: "The thing it hands over" }));
    await user.click(await screen.findByRole("option", { name: "Nothing attached yet" }));
    await waitFor(() => expect(screen.queryByTestId("project-deliverable-artifact")).toBeNull());
    expect(calls.filter((call) => call.method === "PATCH").at(-1)?.body).toEqual({ deliverableArtifactId: null });
  });

  /** Six hundred characters is a deliverable; the shared schema refuses 601, so the control refuses it too. */
  it("stops the promise at the length the API accepts", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox", { name: "Deliverable" })).toHaveAttribute("maxLength", "600");
  });
});

/**
 * D5 with D4. When a project is due is part of its state, so it sits beside the status. Almost every project
 * carries no outside day, and the card used to show that as nothing at all.
 */
describe("the schedule", () => {
  it("says the schedule on the card, beside the status", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(within(card).getByText("Active")).toBeInTheDocument();
    expect(within(card).getByText("As soon as possible")).toBeInTheDocument();
  });

  it("names the day on a by_date project", async () => {
    mockFetch(routes({ scheduleKind: "by_date", targetDate: "2026-12-01" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(within(await screen.findByTestId("project-deliverable")).getByText("Due Dec 1, 2026")).toBeInTheDocument();
  });

  // One render each, because each render takes its own query client and its own fetch table.
  it("says the work repeats on a recurring project", async () => {
    mockFetch(routes({ scheduleKind: "recurring" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(within(await screen.findByTestId("project-deliverable")).getByText("Repeating work")).toBeInTheDocument();
  });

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
