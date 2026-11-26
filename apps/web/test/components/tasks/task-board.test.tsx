import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Task } from "@hindsight-os/shared";
import { api, blocked, cmo, company, ids, secondTask, task, thirdTask, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TaskBoard } from "../../../src/components/tasks/task-board";

const base = api(`/companies/${ids.company}`);
const routes = (extra: MockRoute[] = []): MockRoute[] => [{ path: `${base}/agents`, body: { items: [cmo(), writer()] } }, { path: api("/me"), body: { user: null } }, ...extra];

/** A drag's payload, enough of DataTransfer for jsdom, which has none. */
function transfer(): DataTransfer {
  const store = new Map<string, string>();
  return {
    setData: (type: string, value: string) => void store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
    get types() {
      return [...store.keys()];
    },
    effectAllowed: "all",
    dropEffect: "none",
  } as unknown as DataTransfer;
}

function many(count: number, status: Task["status"]): Task[] {
  return Array.from({ length: count }, (_, i) => task({ id: `t${i}`, identifier: `ACME-${100 + i}`, title: `Task ${i}`, status }));
}

describe("TaskBoard", () => {
  it("is a card per task under a glyph-led header, with the pill and the mark instead of a sentence and a priority badge", async () => {
    mockFetch(routes());
    renderWithProviders(<TaskBoard tasks={[task({ blockedReason: blocked("slot_full", { agent: "Wren Ito" }) }), secondTask(), thirdTask()]} slug="acme" companyId={ids.company} />, { company: company() });
    const todo = screen.getByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("img", { name: "Todo" })).toHaveAttribute("data-status", "todo");
    const card = within(todo).getByRole("link", { name: /ACME-1/ });
    expect(card).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(card).toHaveAttribute("title", "Wren Ito is busy with another task; this one is queued behind it.");
    // The chip says which wait it is. "Waiting" alone read the same on a card queued behind an agent and a card
    // queued behind three other tasks, which is how nine blocked cards looked identical on a live board.
    expect(within(card).getByText("Wren Ito is busy")).toBeInTheDocument();
    expect(within(card).queryByText(/is busy with another task/)).toBeNull();
    expect(within(card).queryByText("High", { selector: "span" })).toBeNull();
    expect(await within(card).findByRole("img", { name: "Wren Ito" })).toBeInTheDocument();
    expect(within(card).getByText("Wren Ito", { selector: "span" })).toHaveClass("truncate");
  });

  it("folds an empty column into a rail that opens on a click", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<TaskBoard tasks={[task()]} slug="acme" companyId={ids.company} />, { company: company() });
    expect(screen.queryByRole("region", { name: "Blocked" })).toBeNull();
    const rail = screen.getByRole("button", { name: "Blocked: 0" });
    await user.click(rail);
    expect(screen.getByRole("region", { name: "Blocked" })).toBeInTheDocument();
  });

  /** P5: the Done column folded into a rail while it held 6 tasks. Only an empty column folds. */
  it("keeps a Done column that holds tasks open, and folds the empty ones", () => {
    mockFetch(routes());
    renderWithProviders(<TaskBoard tasks={[task(), task({ id: ids.task2, identifier: "ACME-2", status: "done" })]} slug="acme" companyId={ids.company} />, { company: company() });
    expect(screen.getByRole("region", { name: "Done" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelled: 0" })).toBeInTheDocument();
  });

  it("with warm lanes, keeps only In review and Blocked open", () => {
    mockFetch(routes());
    renderWithProviders(<TaskBoard tasks={[task(), secondTask(), thirdTask()]} slug="acme" companyId={ids.company} lanes="warm" />, { company: company() });
    expect(screen.getByRole("region", { name: "In review" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Blocked" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Todo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Todo: 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done: 1" })).toBeInTheDocument();
  });

  it("pages a column at ten and shows ten more on request", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    // Paging is the same in any lane, and a finished lane starts folded, so this uses one that does not.
    renderWithProviders(<TaskBoard tasks={many(23, "in_progress")} slug="acme" companyId={ids.company} />, { company: company() });
    const done = screen.getByRole("region", { name: "In progress" });
    expect(within(done).getAllByRole("link")).toHaveLength(10);
    expect(within(done).getByText("Showing 10 of 23")).toBeInTheDocument();
    await user.click(within(done).getByRole("button", { name: "Show 10 more" }));
    expect(within(done).getAllByRole("link")).toHaveLength(20);
    await user.click(within(done).getByRole("button", { name: "Show 3 more" }));
    expect(within(done).getAllByRole("link")).toHaveLength(23);
    expect(within(done).queryByRole("button", { name: /Show/ })).toBeNull();
  });

  it("dragging a card to another column patches the status and shows the move at once", async () => {
    const calls = mockFetch(routes([{ method: "PATCH", path: `${base}/tasks/${ids.task1}`, body: (body: unknown) => ({ ...task(), ...(body as object) }) }]));
    renderWithProviders(<TaskBoard tasks={[task(), secondTask()]} slug="acme" companyId={ids.company} />, { company: company() });
    const card = screen.getByRole("link", { name: /ACME-1/ }).closest("li") as HTMLElement;
    const review = screen.getByRole("region", { name: "In review" });
    const dataTransfer = transfer();
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(review, { dataTransfer });
    fireEvent.drop(review, { dataTransfer });
    expect(within(review).getByRole("link", { name: /ACME-1/ })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH" && call.url.endsWith(`/tasks/${ids.task1}`))).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "in_review" });
  });

  it("dropping a card on its own column asks nothing of the server", () => {
    const calls = mockFetch(routes());
    renderWithProviders(<TaskBoard tasks={[task()]} slug="acme" companyId={ids.company} />, { company: company() });
    const card = screen.getByRole("link", { name: /ACME-1/ }).closest("li") as HTMLElement;
    const todo = screen.getByRole("region", { name: "Todo" });
    const dataTransfer = transfer();
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(todo, { dataTransfer });
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(0);
  });
});
