import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import type { TaskThread } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { activity, api, chiefState, comment, company, ids, orgProposalApproval, runEvent } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ChiefHome } from "./chief-home";

jest.mock("@/lib/run-stream", () => ({ useRunStream: jest.fn() }));
const useRunStream = jest.requireMock("@/lib/run-stream").useRunStream as jest.Mock;

const base = api(`/companies/${ids.company}`);
const greetingIds = ["019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a01", "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a02", "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a03"] as const;
const chiefSaid = (id: string, body: string, at: string) => comment({ id, author: { kind: "agent", id: ids.ceo }, body, createdAt: at, updatedAt: at });

/** The thread as the Chief leaves it after her first wake: a status row, then her three greeting comments. */
function greeting(): TaskThread {
  return {
    items: [
      { type: "activity", activity: activity() },
      { type: "comment", comment: chiefSaid(greetingIds[0], "Hello. I am your Chief of Staff.", "2026-10-18T10:00:01.000Z") },
      { type: "comment", comment: chiefSaid(greetingIds[1], "We will set one objective together.", "2026-10-18T10:00:02.000Z") },
      { type: "comment", comment: chiefSaid(greetingIds[2], "What do you want to do?", "2026-10-18T10:00:03.000Z") },
    ],
  };
}

function routes(state = chiefState(), thread = greeting()): MockRoute[] {
  return [
    { path: `${base}/chief`, body: state },
    { path: `${base}/tasks/${ids.task1}/thread`, body: thread },
    { method: "POST", path: `${base}/chief/messages`, body: (sent: unknown) => comment({ body: (sent as { body: string }).body, createdAt: "2026-10-18T10:05:00.000Z" }) },
  ];
}

const renderHome = () => renderWithProviders(<ChiefHome />, { company: company() });

/** The poll interval is a function of the last data, so it is read back from the query the page registered. */
const pollEvery = (client: QueryClient) => {
  const query = client.getQueryCache().find({ queryKey: queryKeys.chief(ids.company) });
  const interval = (query?.options as { refetchInterval?: number | false | ((q: never) => number | false | undefined) } | undefined)?.refetchInterval;
  return typeof interval === "function" ? interval(query as never) : interval;
};
const objective = () => chiefState({ stage: "objective", draftGoal: null });

describe("ChiefHome", () => {
  beforeEach(() => {
    useRunStream.mockReset();
    useRunStream.mockReturnValue({ events: [], transport: "sse" });
  });

  it("renders the thread as a transcript: the Chief on the left, the Boss on the right under You, activity left out, in order", async () => {
    const thread = greeting();
    thread.items.push({ type: "comment", comment: comment({ body: "Create a YouTube channel to make money", createdAt: "2026-10-18T10:01:00.000Z" }) });
    mockFetch(routes(chiefState(), thread));
    renderHome();
    const list = await screen.findByRole("list", { name: "Conversation with Chief" });
    const turns = within(list).getAllByRole("article");
    expect(turns.map((turn) => turn.getAttribute("aria-label"))).toEqual(["Chief", "Chief", "Chief", "You"]);
    expect(turns.map((turn) => turn.getAttribute("data-side"))).toEqual(["left", "left", "left", "right"]);
    expect(turns.map((turn) => turn.textContent)).toEqual([expect.stringContaining("Hello. I am your Chief of Staff."), expect.stringContaining("We will set one objective together."), expect.stringContaining("What do you want to do?"), expect.stringContaining("Create a YouTube channel to make money")]);
    expect(screen.queryByText(/status/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "Chief" })).toBeInTheDocument();
  });

  it("at the objective stage offers the two starters and Something else under the composer; a starter is sent as written and the chips go", async () => {
    const calls = mockFetch(routes(objective()));
    renderHome();
    const chips = await screen.findByRole("group", { name: "Start with" });
    expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual(["Use LinkedIn to advance my career", "Create a YouTube channel to make money", "Something else"]);
    expect(chips.compareDocumentPosition(screen.getByRole("textbox", { name: "Message Chief" })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await userEvent.click(within(chips).getByRole("button", { name: "Use LinkedIn to advance my career" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: "Use LinkedIn to advance my career" }));
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
  });

  it("Something else hides the chips and puts the cursor in the composer", async () => {
    const calls = mockFetch(routes(objective()));
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: "Something else" }));
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toHaveFocus();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("shows no chips once the Boss has spoken, and none at any later stage; the OKR board appears with the draft goal", async () => {
    const spoken = greeting();
    spoken.items.push({ type: "comment", comment: comment({ body: "Something of my own", createdAt: "2026-10-18T10:01:00.000Z" }) });
    mockFetch(routes(objective(), spoken));
    const first = renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
    expect(screen.queryByTestId("okr-board")).toBeNull();
    first.unmount();

    mockFetch(routes(chiefState({ stage: "okr" })));
    renderHome();
    const board = await screen.findByTestId("okr-board");
    expect(board).toHaveTextContent("Launch video 1");
    expect(board).toHaveAttribute("data-agreed", "false");
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
  });

  it("renders the team board when there is a proposal, with the OKR board agreed", async () => {
    mockFetch(routes(chiefState({ stage: "team_pending", proposal: orgProposalApproval() })));
    renderHome();
    expect(await screen.findByTestId("team-board")).toHaveTextContent("A team of 4 for the agreed objective");
    expect(screen.getByTestId("okr-board")).toHaveAttribute("data-agreed", "true");
  });

  it("while the Chief is mid-reply: the typing line, her run's stream, her words so far, a disabled composer; all gone when the run ends", async () => {
    useRunStream.mockReturnValue({ events: [runEvent({ data: { text: "Let me think about that." } })], transport: "sse" });
    mockFetch(routes(chiefState({ stage: "objective", draftGoal: null, liveRunId: ids.run1 })));
    const { client } = renderHome();
    expect(await screen.findByText("Chief is typing…")).toBeInTheDocument();
    expect(useRunStream).toHaveBeenCalledWith(ids.company, ids.run1, { active: true });
    expect(screen.getByTestId("live-reply")).toHaveTextContent("Let me think about that.");
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeDisabled();
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();

    mockFetch(routes(chiefState({ stage: "objective", draftGoal: null, liveRunId: null })));
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.chief(ids.company) });
    });
    await waitFor(() => expect(screen.queryByText("Chief is typing…")).toBeNull());
    expect(screen.queryByTestId("live-reply")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeEnabled();
  });

  it("Enter sends what was typed, Shift+Enter breaks the line, and the box clears once the message is a comment", async () => {
    const calls = mockFetch(routes(chiefState({ stage: "okr" })));
    renderHome();
    const box = await screen.findByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "Two videos{Shift>}{Enter}{/Shift}a week");
    expect(box).toHaveValue("Two videos\na week");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await userEvent.type(box, "{Enter}");
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: "Two videos\na week" }));
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("polls the Chief briskly once a message is sent, since her run lands a moment after the send", async () => {
    mockFetch(routes(chiefState({ stage: "okr" })));
    const { client } = renderHome();
    const box = await screen.findByRole("textbox", { name: "Message Chief" });
    expect(pollEvery(client)).toBe(20000);
    await userEvent.type(box, "Two videos a week{Enter}");
    await waitFor(() => expect(box).toHaveValue(""));
    await waitFor(() => expect(pollEvery(client)).toBe(2000));
  });

  it("passes the draft's key results to the team board so a hire can say which it owns", async () => {
    mockFetch(routes(chiefState({ stage: "team_pending", proposal: orgProposalApproval() })));
    renderHome();
    expect(await screen.findByTestId("team-board")).toHaveTextContent("Owns Returning viewers per video");
  });

  it("sends a company without a Chief on to the dashboard", async () => {
    mockFetch([{ path: `${base}/chief`, status: 404, body: apiError("not_found", "Chief not found") }]);
    renderHome();
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/c/acme/overview"));
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  it("shows the page skeleton while the Chief loads", () => {
    pendingFetch();
    renderHome();
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });
});
