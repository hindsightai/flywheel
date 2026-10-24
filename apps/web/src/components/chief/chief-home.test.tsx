import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import type { TaskThread } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { activity, agent, api, chiefState, comment, company, harnessList, ids, orgProposalApproval, overview, retiredAgent, runEvent, writer } from "@/test/fixtures";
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

/** The working team as the strip should read it: one general hire; the writer is an engineer and Old Hand has retired. */
const team = () => [agent({ id: ids.writer, slug: "mara", role: "general", name: "Mara Quinn", title: "Head of Content" }), writer({ id: ids.retired, slug: "wren" }), retiredAgent()];

function routes(state = chiefState(), thread = greeting(), agents = team()): MockRoute[] {
  return [
    { path: `${base}/chief`, body: state },
    { path: `${base}/tasks/${ids.task1}/thread`, body: thread },
    { path: `${base}/agents`, body: { items: agents } },
    { path: `${base}/overview`, body: overview({ budgetMonthCents: 2500 }) },
    { path: api(`/instance/harnesses?companyId=${ids.company}`), body: harnessList() },
    { method: "POST", path: `${base}/chief/messages`, body: (sent: unknown) => comment({ body: (sent as { body: string }).body, createdAt: "2026-10-18T10:05:00.000Z" }) },
  ];
}

const renderHome = (co = company()) => renderWithProviders(<ChiefHome />, { company: co });

/** The poll interval is a function of the last data, so it is read back from the query the page registered. */
const pollEvery = (client: QueryClient) => {
  const query = client.getQueryCache().find({ queryKey: queryKeys.chief(ids.company) });
  const interval = (query?.options as { refetchInterval?: number | false | ((q: never) => number | false | undefined) } | undefined)?.refetchInterval;
  return typeof interval === "function" ? interval(query as never) : interval;
};
const objective = () => chiefState({ stage: "objective", draftGoal: null });

describe("ChiefHome", () => {
  // jsdom has no canvas: the figure and the portraits draw nothing here, and must cope with a context of null.
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null) as unknown as HTMLCanvasElement["getContext"];
  });
  beforeEach(() => {
    useRunStream.mockReset();
    useRunStream.mockReturnValue({ events: [], transport: "sse" });
  });

  it("is a game screen: the HUD names the company, the stage names the Chief and what she runs on, the Back office link leads to the dashboard", async () => {
    mockFetch(routes(chiefState({ chief: chiefState().chief, stage: "okr" })));
    renderHome();
    expect(await screen.findByRole("heading", { level: 1, name: "Acme Video" })).toBeInTheDocument();
    const hud = screen.getByRole("banner", { name: "Status" });
    expect(hud).toHaveTextContent("Hotsauce · your company");
    expect(screen.getByRole("heading", { level: 2, name: "Chief" })).toBeInTheDocument();
    expect(screen.getByText("Chief of Staff")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back office" })).toHaveAttribute("href", "/c/acme/overview");
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("data-mood", "smile");
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("names the harness the Chief runs on when she has one, by the registry's label", async () => {
    const state = chiefState();
    mockFetch(routes({ ...state, chief: { ...state.chief, harness: { kind: "claude_local", config: {} } } }));
    renderHome();
    expect(await screen.findByText("Chief of Staff · runs on Claude Code")).toBeInTheDocument();
  });

  it("HUD meters: the draft's key results with current / target and a gauge, and 'not set' for the slot she has not filled", async () => {
    mockFetch(routes());
    renderHome();
    await screen.findByRole("heading", { level: 1, name: "Acme Video" });
    const meters = screen.getAllByTestId("meter");
    expect(meters).toHaveLength(3);
    expect(meters[0]).toHaveTextContent("Returning viewers per video");
    expect(meters[0]).toHaveTextContent("0/ 500");
    expect(meters[1]).toHaveTextContent("Average watch-through");
    expect(meters[1]).toHaveTextContent("0%/ 55%");
    expect(meters[2]).toHaveTextContent("Key result 3");
    expect(meters[2]).toHaveTextContent("—not set");
    expect(meters[0]?.querySelector("i")).toHaveStyle({ width: "0%" });
  });

  it("before a draft exists all three meters read Key result N · not set", async () => {
    mockFetch(routes(objective()));
    renderHome();
    await screen.findByRole("heading", { level: 1, name: "Acme Video" });
    expect(screen.getAllByTestId("meter").map((m) => m.textContent)).toEqual(["Key result 1—not set", "Key result 2—not set", "Key result 3—not set"]);
  });

  it("the Boss's pills: whole weeks since the company began, the month budget, and the gold rank", async () => {
    mockFetch(routes());
    renderHome(company({ createdAt: new Date(Date.now() - 22 * 24 * 60 * 60 * 1000).toISOString() }));
    expect(await screen.findByTestId("week")).toHaveTextContent("3");
    await waitFor(() => expect(screen.getByTestId("budget")).toHaveTextContent("$25.00"));
    const rank = screen.getByLabelText("Your rank");
    expect(rank).toHaveTextContent("You, the Boss");
    expect(rank).toHaveTextContent("Manager");
  });

  it("shows a dash for the budget, titled No budget set, when the company has no monthly policy", async () => {
    const list = routes();
    list.splice(list.findIndex((r) => r.path === `${base}/overview`), 1, { path: `${base}/overview`, body: overview({ budgetMonthCents: null }) });
    mockFetch(list);
    renderHome();
    await waitFor(() => expect(screen.getByTestId("budget")).toHaveTextContent("—"));
    expect(screen.getByTestId("budget").parentElement).toHaveAttribute("title", "No budget set");
  });

  it("the team strip lists the general hires by first name, with a drawn face each; not the engineer, not the retired", async () => {
    mockFetch(routes());
    renderHome();
    const strip = await screen.findByRole("region", { name: "Your team" });
    await waitFor(() => expect(within(strip).getAllByTestId("member")).toHaveLength(1));
    expect(within(strip).getByTestId("member")).toHaveTextContent("Mara");
    expect(within(strip).getByTestId("portrait")).toBeInTheDocument();
    expect(strip).not.toHaveTextContent("Wren");
    expect(strip).not.toHaveTextContent("Old");
  });

  it("with nobody hired the strip says so", async () => {
    mockFetch(routes(chiefState(), greeting(), []));
    renderHome();
    const strip = await screen.findByRole("region", { name: "Your team" });
    await waitFor(() => expect(strip).toHaveTextContent("Nobody yet. The objective comes first; the team follows it."));
  });

  it("the Chief grins once the team is running, and the boards sit on the desk under the talk", async () => {
    mockFetch(routes(chiefState({ stage: "running", proposal: orgProposalApproval() })));
    renderHome();
    expect(await screen.findByTestId("chief-figure")).toHaveAttribute("data-mood", "grin");
    const desk = screen.getByTestId("desk");
    expect(within(desk).getByTestId("okr-board")).toBeInTheDocument();
    expect(within(desk).getByTestId("team-board")).toBeInTheDocument();
    expect(within(screen.getByTestId("talk")).getByRole("textbox", { name: "Message Chief" })).toBeInTheDocument();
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
    expect(screen.getByRole("heading", { level: 2, name: "Chief" })).toBeInTheDocument();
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
