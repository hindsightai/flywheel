import { screen, within } from "@testing-library/react";
import { emptyTaskCounts, ids, structureProject } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { ProjectRow } from "./project-row";

const renderRow = (project = structureProject()) =>
  renderWithProviders(
    <ul>
      <ProjectRow project={project} slug="acme" />
    </ul>,
  );

describe("ProjectRow", () => {
  /**
   * The failure this phase exists to fix: four projects named after metrics, with no dates, no deliverable and
   * twenty-eight tasks between them. A project row that cannot say what the project hands over and when it ends
   * is the same filing cabinet with a nicer border, so all four are on the row.
   */
  it("says what the project hands over, when it runs, and how its tasks stand", () => {
    renderRow(
      structureProject({
        name: "Launch the channel",
        status: "active",
        startDate: "2026-10-27",
        targetDate: "2026-11-12",
        deliverable: "A live channel and video one",
        tasksByStatus: { ...emptyTaskCounts(), done: 1, in_progress: 1, blocked: 2 },
      }),
    );
    const row = screen.getByTestId("objective-project");
    expect(within(row).getByRole("link", { name: "Launch the channel" })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(row).toHaveTextContent("A live channel and video one");
    expect(row).toHaveTextContent("Oct 27, 2026 → Nov 12, 2026");
    expect(row).toHaveTextContent("1 Done");
    expect(row).toHaveTextContent("1 In progress");
    expect(row).toHaveTextContent("2 Blocked");
    // A status with no tasks in it is not a fact about this project; it is noise in a row the Boss has to scan.
    expect(row).not.toHaveTextContent("Triage");
    expect(row).not.toHaveTextContent("0 Todo");
  });

  /**
   * A temp is released when the project closes, so the Boss reading a row has to be able to tell who is still
   * there next month from who is not. Same names, different badge.
   */
  it("marks a temp differently from permanent staff, and names both", () => {
    renderRow(
      structureProject({
        agents: [
          { id: ids.cmo, name: "Casey Morgan", temporary: false },
          { id: ids.temp, name: "Rafa Linde", temporary: true },
        ],
      }),
    );
    const row = screen.getByTestId("objective-project");
    expect(row).toHaveTextContent("Casey Morgan");
    expect(row).toHaveTextContent("Rafa Linde");
    const temps = within(row).getAllByTestId("project-temp");
    expect(temps).toHaveLength(1);
    expect(temps[0]).toHaveTextContent("temp");
  });

  /**
   * The projects already on disk have null dates and an empty deliverable. They must read as what they are —
   * unbounded — rather than as an em dash or a date of nothing, because an em dash is something the Boss cannot
   * act on and "no dates set" is something he can.
   */
  it("says a project has no dates and nothing it hands over, rather than drawing a dash", () => {
    renderRow(structureProject({ startDate: null, targetDate: null, deliverable: "", tasksByStatus: emptyTaskCounts() }));
    const row = screen.getByTestId("objective-project");
    expect(row).toHaveTextContent("No dates set");
    expect(row).toHaveTextContent("Nothing named as the deliverable yet");
    expect(row).toHaveTextContent("No tasks yet");
    expect(row).not.toHaveTextContent("—");
  });

  it("names the start alone when a project has one and no end, and the end alone when it has one and no start", () => {
    const { unmount } = renderRow(structureProject({ startDate: "2026-11-16", targetDate: null }));
    expect(screen.getByTestId("objective-project")).toHaveTextContent("Starts Nov 16, 2026");
    unmount();
    renderRow(structureProject({ startDate: null, targetDate: "2026-12-01" }));
    expect(screen.getByTestId("objective-project")).toHaveTextContent("Due Dec 1, 2026");
  });
});
