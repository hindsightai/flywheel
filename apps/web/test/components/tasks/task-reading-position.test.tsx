import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskComment, TaskInteraction } from "@hindsight-os/shared";
import { api, cmo, comment, company, documentDetail, ids, inbox, interaction, me, project, revision, taskDetail, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TaskPage } from "../../../src/components/tasks/task-page";

/**
 * Issue 4: a person read a long request on a task page while agents kept working on the task, and the page moved
 * under him. The page scrolls by itself once, when it opens. After that new entries keep the text he reads where it
 * is, a notice says what arrived out of view, and a request the agent withdraws, or someone else answers, stays where
 * he reads it.
 */

const base = api(`/companies/${ids.company}`);
const newId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c01";
const otherPerson = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c0f";
const at = (minute: number) => new Date(Date.UTC(2026, 9, 18, 12, minute)).toISOString();

function page(state: { comments: TaskComment[]; requests: TaskInteraction[] }): MockRoute[] {
  return [
    { path: `${base}/tasks/by-identifier/ACME-1`, body: taskDetail({ assignee: { kind: "agent", id: ids.writer } }) },
    { path: `${base}/tasks/${ids.task1}/thread`, body: () => ({ items: [...state.comments.map((c) => ({ type: "comment", comment: c })), ...state.requests.map((r) => ({ type: "interaction", interaction: r }))], notes: [] }) },
    { path: `${base}/tasks/${ids.task1}/interactions`, body: () => ({ items: state.requests }) },
    { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
    { path: `${base}/projects`, body: { items: [project()] } },
    { path: api("/me"), body: me() },
    { path: `${base}/inbox`, body: inbox() },
    { method: "PUT", path: `${base}/tasks/${ids.task1}/read`, status: 204 },
    { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [], nextCursor: null } },
    { path: `${base}/tasks/${ids.task1}/runs/elsewhere`, body: { items: [] } },
    { path: new RegExp(`${base}/artifacts\\?taskId=${ids.task1}$`), body: { items: [], groups: [], total: 0 } },
  ];
}

const agentSays = (id: string, body: string, minute: number) => comment({ id, body, author: { kind: "agent", id: ids.writer }, createdAt: at(minute), updatedAt: at(minute) });
const script = (status: TaskInteraction["status"]) =>
  interaction({ title: "Approve the script", status, resolvedAt: status === "pending" ? null : at(30), payload: { prompt: "Approve the script.", details: "Scene one. A card stops a thief.", acceptLabel: "Approve it", rejectLabel: "Send it back", rejectRequiresReason: false } });

/** Lays the page out: an element the test names sits at a top it gives, and everything else sits above the screen. */
function layout(place: (element: Element) => number | null) {
  return jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = place(this) ?? -5000;
    return { top, bottom: top + 100, left: 0, right: 800, width: 800, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
}

let scrollTop = 0;
beforeEach(() => {
  scrollTop = 0;
  Object.defineProperty(document.documentElement, "scrollTop", { configurable: true, get: () => scrollTop, set: (value: number) => (scrollTop = value) });
});
afterEach(() => {
  jest.restoreAllMocks();
  delete (document.documentElement as { scrollTop?: number }).scrollTop;
});

describe("where the person reads on a task page", () => {
  it("scrolls once when the page opens, and never again when new entries arrive", async () => {
    const scroll = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const state = { comments: [agentSays(ids.comment, "First draft is up.", 1)], requests: [] as TaskInteraction[] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await waitFor(() => expect(scroll.mock.instances).toContain(screen.getByTestId("thread-end")));
    expect(scroll).toHaveBeenCalledTimes(1);

    state.comments = [...state.comments, agentSays(newId, "Second draft is up.", 2)];
    await client.invalidateQueries();
    expect(await screen.findByText("Second draft is up.")).toBeInTheDocument();
    state.comments = [...state.comments, agentSays("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c02", "Third draft is up.", 3)];
    await client.invalidateQueries();
    expect(await screen.findByText("Third draft is up.")).toBeInTheDocument();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("makes no opening scroll once the person has scrolled", async () => {
    const scroll = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    // The runs load late, so the thread shows before the page knows enough to make its opening scroll.
    let runsLoad: (body: unknown) => void = () => {};
    const runs = new Promise((resolve) => (runsLoad = resolve));
    const routes = page({ comments: [agentSays(ids.comment, "First draft is up.", 1)], requests: [] }).map((route) => (route.path === `${base}/tasks/${ids.task1}/runs` ? { ...route, body: () => runs } : route));
    mockFetch(routes);
    renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    expect(await screen.findByText("First draft is up.")).toBeInTheDocument();
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
    runsLoad({ items: [], nextCursor: null });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/runs/elsewhere"), expect.anything()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroll).not.toHaveBeenCalled();
  });

  it("keeps the request form where it is on the screen when a comment arrives above it", async () => {
    jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    // The form's top is 100 px down the screen. A new comment above it pushes it down by 200 px until the page scrolls.
    layout((element) => ((element as HTMLElement).dataset?.testid === "task-next-move" ? 100 + (document.querySelector(`[data-entry="comment-${newId}"]`) ? 200 : 0) - scrollTop : null));
    const state = { comments: [agentSays(ids.comment, "First draft is up.", 1)], requests: [script("pending")] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await screen.findByRole("button", { name: "Approve it" });
    await waitFor(() => expect(screen.getByText("First draft is up.")).toBeInTheDocument());

    state.comments = [...state.comments, agentSays(newId, "I am checking the facts.", 2)];
    await client.invalidateQueries();
    expect(await screen.findByText("I am checking the facts.")).toBeInTheDocument();
    expect(scrollTop).toBe(200);
    expect(screen.getByTestId("task-next-move").getBoundingClientRect().top).toBe(100);
  });

  it("says a new entry arrived out of view, and scrolls to it only when the person asks", async () => {
    const scroll = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    // The new comment lands below the screen. Everything else is in view.
    layout((element) => ((element as HTMLElement).dataset?.entry === `comment-${newId}` ? 2000 : 0));
    const state = { comments: [agentSays(ids.comment, "First draft is up.", 1)], requests: [script("pending")] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await screen.findByRole("button", { name: "Approve it" });
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "New activity" })).toBeNull();

    state.comments = [...state.comments, agentSays(newId, "I am checking the facts.", 2)];
    await client.invalidateQueries();
    const notice = await screen.findByRole("button", { name: "New activity" });
    expect(scroll).toHaveBeenCalledTimes(1);

    await userEvent.click(notice);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.instances[1]).toBe(document.querySelector(`[data-entry="comment-${newId}"]`));
    expect(screen.queryByRole("button", { name: "New activity" })).toBeNull();
  });

  it("shows no notice for a new entry the person can already see", async () => {
    jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    layout(() => 0);
    const state = { comments: [agentSays(ids.comment, "First draft is up.", 1)], requests: [] as TaskInteraction[] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await screen.findByText("First draft is up.");
    state.comments = [...state.comments, agentSays(newId, "Second draft is up.", 2)];
    await client.invalidateQueries();
    expect(await screen.findByText("Second draft is up.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New activity" })).toBeNull();
  });

  it("keeps a request the agent withdraws where the person reads it, marked as withdrawn, until he dismisses it", async () => {
    const scroll = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const state = { comments: [agentSays(ids.comment, "Here is the script.", 1)], requests: [script("pending")] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    expect(await screen.findByRole("button", { name: "Approve it" })).toBeEnabled();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    // The person opens the details to read the script.
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Scene one. A card stops a thief.")).toBeInTheDocument();

    state.requests = [script("withdrawn")];
    state.comments = [...state.comments, agentSays(newId, "I took the script back.", 31)];
    await client.invalidateQueries();
    expect(await screen.findByText("I took the script back.")).toBeInTheDocument();

    const move = screen.getByTestId("task-next-move");
    const kept = within(move).getByTestId("kept-request");
    expect(within(kept).getByRole("status")).toHaveTextContent("The agent took this back. Nothing waits on you here.");
    expect(within(kept).getByText("Scene one. A card stops a thief.")).toBeInTheDocument();
    expect(within(kept).getByRole("button", { name: "Approve it" })).toBeDisabled();
    expect(within(move).getByRole("heading", { name: "Taken back" })).toBeInTheDocument();
    // One card for the request: the thread draws its record once the person dismisses the form.
    expect(screen.getAllByRole("article", { name: "Approve the script" })).toHaveLength(1);
    expect(scroll).toHaveBeenCalledTimes(1);

    await userEvent.click(within(kept).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("kept-request")).toBeNull();
    expect(screen.getByRole("article", { name: "Approve the script" })).toHaveTextContent("The agent took this back.");
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("keeps a request someone else answers where the person reads it, says so, until he dismisses it", async () => {
    const scroll = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const state = { comments: [agentSays(ids.comment, "Here is the script.", 1)], requests: [script("pending")] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    expect(await screen.findByRole("button", { name: "Approve it" })).toBeEnabled();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Details" }));

    // Another person approves the script while this one reads it.
    state.requests = [{ ...script("accepted"), resolvedBy: { kind: "user", id: otherPerson } }];
    await client.invalidateQueries();

    const move = screen.getByTestId("task-next-move");
    const kept = await within(move).findByTestId("kept-request");
    expect(within(kept).getByRole("status")).toHaveTextContent("Someone else answered this. Nothing waits on you here.");
    expect(within(kept).getByText("Scene one. A card stops a thief.")).toBeInTheDocument();
    expect(within(kept).getByRole("button", { name: "Approve it" })).toBeDisabled();
    expect(within(move).getByRole("heading", { name: "Answered" })).toBeInTheDocument();
    expect(screen.getAllByRole("article", { name: "Approve the script" })).toHaveLength(1);
    expect(scroll).toHaveBeenCalledTimes(1);

    await userEvent.click(within(kept).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("kept-request")).toBeNull();
    expect(screen.getAllByRole("article", { name: "Approve the script" })).toHaveLength(1);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("names who answered when the page knows: the person himself in another tab, or an agent", async () => {
    jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const state = { comments: [agentSays(ids.comment, "Here is the script.", 1)], requests: [script("pending")] };
    mockFetch(page(state));
    const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await screen.findByRole("button", { name: "Approve it" });

    state.requests = [{ ...script("accepted"), resolvedBy: { kind: "user", id: ids.operator } }];
    await client.invalidateQueries();
    expect(await screen.findByRole("status")).toHaveTextContent("You answered this somewhere else. Nothing waits on you here.");

    state.requests = [{ ...script("accepted"), resolvedBy: { kind: "agent", id: ids.cmo } }];
    await client.invalidateQueries();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^Answered by .+\. Nothing waits on you here\./));
    expect(screen.getByRole("status")).not.toHaveTextContent("Answered by . ");
  });

  it("lets the person's own answer leave the page as before", async () => {
    jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const state = { comments: [agentSays(ids.comment, "Here is the script.", 1)], requests: [script("pending")] };
    const answered = { ...script("accepted"), resolvedBy: { kind: "user" as const, id: ids.operator } };
    mockFetch([
      ...page(state),
      {
        method: "POST",
        path: `${base}/interactions/${ids.interaction}/accept`,
        body: () => {
          state.requests = [answered];
          return answered;
        },
      },
    ]);
    renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Approve it" }));

    await waitFor(() => expect(within(screen.getByTestId("task-next-move")).queryByRole("button", { name: "Approve it" })).toBeNull());
    expect(screen.queryByTestId("kept-request")).toBeNull();
    expect(screen.queryByRole("status", { name: /Nothing waits on you here/ })).toBeNull();
    expect(screen.queryByText(/Nothing waits on you here/)).toBeNull();
  });

  describe("a request in the document decision bar", () => {
    const plan = (status: TaskInteraction["status"], resolvedBy: TaskInteraction["resolvedBy"] = null) =>
      interaction({
        kind: "approve",
        status,
        resolvedBy,
        resolvedAt: status === "pending" ? null : at(30),
        title: "Accept the plan of SEO content",
        payload: {
          title: "Accept the plan of SEO content",
          effect: { kind: "accept_plan", businessFunctionId: ids.task2, documentId: ids.document2, revisionId: ids.revision2 },
          subject: { kind: "plan", businessFunctionId: ids.task2, documentId: ids.document2, revisionNumber: 1, title: "Plan", body: "# The plan\n\nThe first line.", previousBody: null, previousRevisionNumber: null, northStar: null, hires: [] },
        },
      });
    const routes = (state: { comments: TaskComment[]; requests: TaskInteraction[] }): MockRoute[] => [
      ...page(state),
      { path: `${base}/documents?ownerKind=task&ownerId=${ids.task1}`, body: { items: [] } },
      { path: `${base}/documents/${ids.document2}`, body: documentDetail({ id: ids.document2, title: "Plan", currentRevision: revision({ documentId: ids.document2 }) }) },
      { path: `${base}/rules?businessFunctionId=${ids.task2}`, body: { items: [] } },
    ];

    it.each([
      ["the agent withdraws it", plan("withdrawn"), "The agent took this back. Nothing waits on you here."],
      ["the person answers it in another tab", plan("accepted", { kind: "user", id: ids.operator }), "You answered this somewhere else. Nothing waits on you here."],
    ])("keeps the bar in place when %s, until the person dismisses it", async (_, gone, notice) => {
      const state = { comments: [agentSays(ids.comment, "The plan is ready.", 1)], requests: [plan("pending")] };
      mockFetch(routes(state));
      const { client } = renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
      const bar = await screen.findByTestId("decision-bar");
      expect(within(bar).getByRole("button", { name: "Accept the plan" })).toBeEnabled();

      state.requests = [gone];
      await client.invalidateQueries();
      expect(await within(bar).findByRole("status")).toHaveTextContent(notice);
      expect(screen.getByTestId("decision-bar")).toBe(bar);
      expect(within(bar).getByText("Accept the plan of SEO content")).toBeInTheDocument();
      expect(within(bar).getByRole("button", { name: "Accept the plan" })).toBeDisabled();
      expect(within(bar).getByRole("button", { name: "Ask for a change" })).toBeDisabled();

      await userEvent.click(within(bar).getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByTestId("decision-bar")).toBeNull();
    });

    it("lets the person's own decision in the bar say what he did, as before", async () => {
      const state = { comments: [agentSays(ids.comment, "The plan is ready.", 1)], requests: [plan("pending")] };
      const accepted = plan("accepted", { kind: "user", id: ids.operator });
      mockFetch([
        ...routes(state),
        {
          method: "POST",
          path: `${base}/interactions/${ids.interaction}/accept`,
          body: () => {
            state.requests = [accepted];
            return accepted;
          },
        },
      ]);
      renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
      const bar = await screen.findByTestId("decision-bar");
      await userEvent.click(within(bar).getByRole("button", { name: "Accept the plan" }));
      expect(await screen.findByTestId("decided-bar")).toBeInTheDocument();
      expect(screen.queryByText(/Nothing waits on you here/)).toBeNull();
    });
  });
});
