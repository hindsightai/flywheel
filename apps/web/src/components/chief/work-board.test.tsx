import { screen, waitFor, within } from "@testing-library/react";
import { ids, task } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { WorkBoard } from "./work-board";

const PROJECT = "01a17390-0000-7000-8000-00000000aa01";
const tasks = (items: unknown[]) => [{ path: /\/tasks(\?|$)/, body: { items, nextCursor: null } }];

const show = (projectId: string | null) => renderWithProviders(<WorkBoard companyId={ids.company} slug="acme" projectId={projectId} />);

describe("the work board", () => {
  /**
   * The handoff starts the work in the same breath as the sentence that announces it. Before this card the desk
   * at that moment was empty, so the Boss read "give me a few hours" over a blank screen.
   */
  it("shows every task in the objective's project, what state it is in, and how many are running", async () => {
    mockFetch(
      tasks([
        task({ id: ids.task1, identifier: "NFT-1", title: "Find out what this takes", status: "in_progress" }),
        task({ id: ids.task2, identifier: "NFT-2", title: "Draft the objective tree", status: "blocked" }),
      ]),
    );
    show(PROJECT);
    const board = await screen.findByTestId("work-board");
    expect(within(board).getByText("What is happening now")).toBeInTheDocument();
    const rows = await screen.findAllByTestId("work-row");
    expect(rows.map((row) => row.getAttribute("data-state"))).toEqual(["running", "stopped"]);
    expect(within(rows[0]!).getByRole("link", { name: "Find out what this takes" })).toHaveAttribute("href", "/c/acme/tasks/NFT-1");
    expect(within(rows[0]!).getByText("Running now")).toBeInTheDocument();
    /**
     * The line says what it counts. It counts tasks in the objective's own project; the sidebar counts live runs
     * across the company. Both were true at once and neither said so, so this page read "Nothing is running on
     * this just now" beside a sidebar reading "1 running", and the Boss had no way to tell which one lied.
     */
    expect(within(board).getByTestId("work-board-count")).toHaveTextContent("1 task on this objective is running right now.");
  });

  it("says nothing at all before the handoff has opened a project", async () => {
    mockFetch(tasks([]));
    show(null);
    await waitFor(() => expect(screen.queryByTestId("work-board")).toBeNull());
  });

  it("says nothing while the project it was given holds no tasks", async () => {
    mockFetch(tasks([]));
    show(PROJECT);
    await waitFor(() => expect(screen.queryByTestId("work-board")).toBeNull());
  });
});
