import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import type { TaskThread } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { activity, agent, api, chiefState, comment, company, harnessList, ids, orgProposalApproval, retiredAgent, runEvent, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { THEME_STORAGE_KEY } from "@/lib/theme-init-script";
import { ChiefHome, GRIN_MS, isRunning, moodFor } from "./chief-home";
import { IDLE_THREAD_MS, LIVE_THREAD_MS } from "./chief-stage";

jest.mock("@/lib/run-stream", () => ({ useRunStream: jest.fn() }));
const useRunStream = jest.requireMock("@/lib/run-stream").useRunStream as jest.Mock;

const base = api(`/companies/${ids.company}`);
const greetingIds = ["019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a01", "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a02", "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a03"] as const;
const chiefSaid = (id: string, body: string, at = "2026-10-18T10:00:09.000Z") => comment({ id, author: { kind: "agent", id: ids.ceo }, body, createdAt: at, updatedAt: at });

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
const refreshChief = (client: QueryClient) => act(async () => void (await client.invalidateQueries({ queryKey: queryKeys.chief(ids.company) })));

describe("moodFor", () => {
  const turns = (...bodies: Array<[who: "chief" | "boss", body: string]>) => bodies.map(([who, body], i) => (who === "chief" ? chiefSaid(`019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c0${i}`, body) : comment({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c0${i}`, body })));

  it("smiles by default, through the objective and OKR stages", () => {
    expect(moodFor({ stage: "objective", turns: [] })).toBe("smile");
    expect(moodFor({ stage: "okr", turns: turns(["chief", "Here is a draft."]) })).toBe("smile");
    expect(moodFor({ stage: "team", turns: turns(["boss", "Looks good"]) })).toBe("smile");
  });

  it("grins while the team is at work, and for the grin window after an agreement or approval", () => {
    expect(moodFor({ stage: "running", turns: [] })).toBe("grin");
    expect(moodFor({ stage: "complete", turns: [] })).toBe("grin");
    expect(moodFor({ stage: "team_pending", turns: [], grinUntil: 1_000 + GRIN_MS, now: 1_000 })).toBe("grin");
    expect(moodFor({ stage: "team_pending", turns: [], grinUntil: 1_000 + GRIN_MS, now: 1_000 + GRIN_MS })).toBe("smile");
  });

  it("goes flat when the newest line declines or sends back her team, whoever said it", () => {
    expect(moodFor({ stage: "team", turns: turns(["chief", "Here is the team."], ["boss", "Declined the team proposal: too many hires."]) })).toBe("flat");
    expect(moodFor({ stage: "team", turns: turns(["boss", "Sent the team proposal back."]) })).toBe("flat");
    expect(moodFor({ stage: "team", turns: turns(["boss", "Declined the team proposal."], ["chief", "Understood. A smaller team, then."]) })).toBe("smile");
  });

  it("goes flat when her own newest words say someone is stuck or something needs the Boss, even while running", () => {
    expect(moodFor({ stage: "running", turns: turns(["chief", "Boss, one thing needs you."]) })).toBe("flat");
    expect(moodFor({ stage: "running", turns: turns(["chief", "Rhea has been stuck two days on a piece with no brief."]) })).toBe("flat");
    expect(moodFor({ stage: "running", turns: turns(["boss", "I'm stuck on the name."]) })).toBe("grin");
  });
});

describe("ChiefHome", () => {
  // jsdom has no canvas: the figure and the portraits draw nothing here, and must cope with a context of null.
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null) as unknown as HTMLCanvasElement["getContext"];
  });
  beforeEach(() => {
    useRunStream.mockReset();
    useRunStream.mockReturnValue({ events: [], transport: "sse" });
  });
  afterEach(() => {
    localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.classList.remove("dark");
  });

  it("once running, is the conversation with the Chief in the product's page: the stage names her and what she runs on; no HUD, no boards, no stepper", async () => {
    mockFetch(routes(chiefState({ stage: "running" })));
    renderHome();
    expect(await screen.findByRole("heading", { level: 2, name: "Chief" })).toBeInTheDocument();
    expect(screen.getByText("Chief of Staff")).toBeInTheDocument();
    expect(screen.getByTestId("game-home")).toHaveAttribute("data-stage", "running");
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByTestId("meter")).toBeNull();
    expect(screen.queryByTestId("okr-board")).toBeNull();
    expect(screen.queryByTestId("desk")).toBeNull();
    expect(screen.queryByTestId("process-stepper")).toBeNull();
    expect(screen.queryByTestId("onboarding-process")).toBeNull();
    expect(screen.queryByText(/budget/i)).toBeNull();
  });

  it("says why she is not answering, above the box, when something stops the conversation", async () => {
    mockFetch(routes(chiefState({ stage: "running", blocked: { code: "daily_cost_cap", params: { agent: "Chief" }, since: "2026-10-25T19:49:17.000Z" } })));
    renderHome();
    const line = await screen.findByRole("status");
    expect(line).toHaveAttribute("data-blocked-code", "daily_cost_cap");
    // The stored row carries no cap, so the sentence is told the plainer way rather than as "limit of $.".
    expect(line).toHaveTextContent("Chief has spent its daily limit.");
    expect(screen.getByLabelText(/Chief/)).toBeInTheDocument();
  });

  it("says nothing above the box while nothing stops her", async () => {
    mockFetch(routes(chiefState({ stage: "running" })));
    renderHome();
    expect(await screen.findByRole("heading", { level: 2, name: "Chief" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("before the team is approved, is the onboarding process: the stepper, the same stage, and the step's board; no team strip", async () => {
    mockFetch(routes(chiefState({ stage: "okr" })));
    renderHome();
    expect(await screen.findByRole("heading", { level: 2, name: "Chief" })).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-process")).toHaveAttribute("data-stage", "okr");
    expect(screen.queryByTestId("game-home")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Getting started" })).toHaveTextContent("3 of 5");
    expect(screen.getByTestId("stage")).toBeInTheDocument();
    expect(await screen.findByTestId("okr-board")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Your team" })).toBeNull());
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("data-mood", "smile");
  });

  it("switches from the process to the Chief view when the stage reaches running, and the team strip appears", async () => {
    mockFetch(routes(chiefState({ stage: "team", proposal: orgProposalApproval() })));
    const { client } = renderHome();
    expect(await screen.findByTestId("team-board")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-process")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Your team" })).toBeNull();

    mockFetch(routes(chiefState({ stage: "running", proposal: null })));
    await refreshChief(client);
    await waitFor(() => expect(screen.getByTestId("game-home")).toHaveAttribute("data-stage", "running"));
    expect(screen.queryByTestId("onboarding-process")).toBeNull();
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(screen.queryByTestId("process-stepper")).toBeNull();
    expect(screen.getByRole("list", { name: "Conversation with Chief" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Your team" })).toBeInTheDocument();
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("data-mood", "grin");
  });

  it("isRunning is true only from running on", () => {
    expect(isRunning("objective")).toBe(false);
    expect(isRunning("team")).toBe(false);
    expect(isRunning("running")).toBe(true);
    expect(isRunning("complete")).toBe(true);
  });

  it("holds its height: the stage, figure, talk and log carry the module classes that pin the card and scroll the lines", async () => {
    mockFetch(routes());
    renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(screen.getByTestId("stage")).toHaveClass("stage");
    expect(screen.getByTestId("figure")).toHaveClass("figure");
    expect(screen.getByTestId("figure")).toContainElement(screen.getByTestId("chief-figure"));
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("width", "560");
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("height", "1120");
    expect(screen.getByTestId("talk")).toHaveClass("talk");
    expect(screen.getByTestId("log")).toHaveClass("log");
    expect(screen.getByTestId("log")).toContainElement(screen.getByRole("list", { name: "Conversation with Chief" }));
  });

  it("renders the same structure with the dark theme saved, as the product's provider sets it: the module classes apply either way", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    mockFetch(routes());
    renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(document.documentElement).toHaveClass("dark");
    expect(screen.getByTestId("stage")).toHaveClass("stage");
    expect(screen.getByTestId("log")).toHaveClass("log");
    expect(screen.getAllByRole("article")[0]).toHaveClass("line");
    expect(screen.getByTestId("composer")).toHaveClass("inlineInput");
  });

  it("names the harness the Chief runs on when she has one, by the registry's label", async () => {
    const state = chiefState();
    mockFetch(routes({ ...state, chief: { ...state.chief, harness: { kind: "claude_local", config: {} } } }));
    renderHome();
    expect(await screen.findByText("Chief of Staff · runs on Claude Code")).toBeInTheDocument();
  });

  it("the team strip, above the stage, lists the general hires by first name with a drawn face each; not the engineer, not the retired", async () => {
    mockFetch(routes(chiefState({ stage: "running" })));
    renderHome();
    const strip = await screen.findByRole("region", { name: "Your team" });
    await waitFor(() => expect(within(strip).getAllByTestId("member")).toHaveLength(1));
    expect(within(strip).getByTestId("member")).toHaveTextContent("Mara");
    expect(within(strip).getByTestId("portrait")).toBeInTheDocument();
    expect(strip).not.toHaveTextContent("Wren");
    expect(strip).not.toHaveTextContent("Old");
    expect(strip.compareDocumentPosition(screen.getByTestId("stage")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("with nobody hired there is no strip at all", async () => {
    mockFetch(routes(chiefState({ stage: "running" }), greeting(), []));
    renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Your team" })).toBeNull());
    expect(screen.queryByText(/nobody yet/i)).toBeNull();
  });

  it("the Chief grins once the team is running, and nothing of the proposal is on this view", async () => {
    mockFetch(routes(chiefState({ stage: "running", proposal: orgProposalApproval() })));
    renderHome();
    expect(await screen.findByTestId("chief-figure")).toHaveAttribute("data-mood", "grin");
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(within(screen.getByTestId("talk")).getByRole("textbox", { name: "Message Chief" })).toBeInTheDocument();
  });

  it("grins when the stage moves to an agreement while the page is open", async () => {
    mockFetch(routes(chiefState({ stage: "okr" })));
    const { client } = renderHome();
    expect(await screen.findByTestId("chief-figure")).toHaveAttribute("data-mood", "smile");
    mockFetch(routes(chiefState({ stage: "team_pending", proposal: orgProposalApproval() })));
    await refreshChief(client);
    await waitFor(() => expect(screen.getByTestId("chief-figure")).toHaveAttribute("data-mood", "grin"));
  });

  it("goes flat when her newest line says something needs the Boss", async () => {
    const thread = greeting();
    thread.items.push({ type: "comment", comment: chiefSaid("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7a04", "Boss, one thing needs you.") });
    mockFetch(routes(chiefState({ stage: "running" }), thread));
    renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(screen.getByTestId("chief-figure")).toHaveAttribute("data-mood", "flat");
  });

  it("renders the thread as the log: the Chief's lines left under her name, the Boss's right under You, activity left out, in order, whole on first load", async () => {
    const thread = greeting();
    thread.items.push({ type: "comment", comment: comment({ body: "Build a video channel that brings us customers", createdAt: "2026-10-18T10:01:00.000Z" }) });
    mockFetch(routes(chiefState(), thread));
    renderHome();
    const list = await screen.findByRole("list", { name: "Conversation with Chief" });
    const turns = within(list).getAllByRole("article");
    expect(turns.map((turn) => turn.getAttribute("aria-label"))).toEqual(["Chief", "Chief", "Chief", "You"]);
    expect(turns.map((turn) => turn.getAttribute("data-side"))).toEqual(["left", "left", "left", "right"]);
    expect(turns.map((turn) => turn.querySelector(".say")?.textContent)).toEqual(["Hello. I am your Chief of Staff.", "We will set one objective together.", "What do you want to do?", "Build a video channel that brings us customers"]);
    expect(turns[3]).toHaveClass("boss");
    expect(list.querySelector(".cursor")).toBeNull();
    expect(screen.queryByText(/status/i)).toBeNull();
  });

  it("at the objective stage offers the two starters and Something else under the composer; a starter is sent as written and the chips go", async () => {
    const calls = mockFetch(routes(objective()));
    renderHome();
    const chips = await screen.findByRole("group", { name: "Start with" });
    expect(chips).toHaveClass("choices");
    expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual(["Win more deals against our closest competitor", "Build a video channel that brings us customers", "Something else"]);
    expect(chips.compareDocumentPosition(screen.getByRole("textbox", { name: "Message Chief" })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await userEvent.click(within(chips).getByRole("button", { name: "Win more deals against our closest competitor" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: "Win more deals against our closest competitor" }));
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

  it("shows no chips once the Boss has spoken, and none at any later stage", async () => {
    const spoken = greeting();
    spoken.items.push({ type: "comment", comment: comment({ body: "Something of my own", createdAt: "2026-10-18T10:01:00.000Z" }) });
    mockFetch(routes(objective(), spoken));
    const first = renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
    first.unmount();

    mockFetch(routes(chiefState({ stage: "okr" })));
    renderHome();
    await screen.findByRole("list", { name: "Conversation with Chief" });
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();
  });

  it("while the Chief is mid-reply: her live line in the log with the caret, her words so far, a disabled composer; all gone when the run ends", async () => {
    useRunStream.mockReturnValue({ events: [runEvent({ data: { text: "Let me think about that." } })], transport: "sse" });
    mockFetch(routes(chiefState({ stage: "objective", draftGoal: null, liveRunId: ids.run1 })));
    const { client } = renderHome();
    const live = await screen.findByTestId("live-reply");
    expect(useRunStream).toHaveBeenCalledWith(ids.company, ids.run1, { active: true });
    expect(screen.getByTestId("log")).toContainElement(live);
    expect(live).toHaveTextContent("Let me think about that.");
    expect(live.querySelector(".cursor")).toBeInTheDocument();
    expect(screen.queryByText("Chief is speaking…")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeDisabled();
    expect(screen.queryByRole("group", { name: "Start with" })).toBeNull();

    mockFetch(routes(chiefState({ stage: "objective", draftGoal: null, liveRunId: null })));
    await refreshChief(client);
    await waitFor(() => expect(screen.queryByTestId("live-reply")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeEnabled();
  });

  it("before her first word arrives the live line says she is speaking", async () => {
    mockFetch(routes(chiefState({ stage: "objective", draftGoal: null, liveRunId: ids.run1 })));
    renderHome();
    expect(await screen.findByText("Chief is speaking…")).toBeInTheDocument();
  });

  it("Command and Enter sends what was typed, a bare Enter breaks the line, and the box clears once the message is a comment", async () => {
    const calls = mockFetch(routes(chiefState({ stage: "okr" })));
    renderHome();
    const box = await screen.findByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "Two videos{Enter}a week");
    expect(box).toHaveValue("Two videos\na week");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await userEvent.type(box, "{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: "Two videos\na week" }));
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("polls the Chief briskly once a message is sent, since her run lands a moment after the send", async () => {
    mockFetch(routes(chiefState({ stage: "okr" })));
    const { client } = renderHome();
    const box = await screen.findByRole("textbox", { name: "Message Chief" });
    expect(pollEvery(client)).toBe(20000);
    await userEvent.type(box, "Two videos a week{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(box).toHaveValue(""));
    await waitFor(() => expect(pollEvery(client)).toBe(2000));
  });

  /**
   * The Boss answered her question, she went off and worked for minutes, and the page sat on the last thing she
   * had said before his answer. A reload brought in two messages and the live work board at once. There was
   * nothing wrong with the company: the conversation was simply never asking for her next line.
   */
  const threadEvery = async (live: boolean) => {
    mockFetch(routes(chiefState({ stage: "okr", ...(live ? { liveRunId: ids.run1 } : { liveRunId: null }) })));
    const { client } = renderHome();
    await screen.findByRole("textbox", { name: "Message Chief" });
    const query = client.getQueryCache().find({ queryKey: queryKeys.thread(ids.company, ids.task1) });
    return (query?.options as { refetchInterval?: number } | undefined)?.refetchInterval;
  };

  it("asks for her next line briskly while she is running", async () => {
    expect(await threadEvery(true)).toBe(LIVE_THREAD_MS);
  });

  // It still asks while she is idle, because a run can start without the Boss doing anything, but slowly.
  it("asks slowly while she is not running", async () => {
    expect(await threadEvery(false)).toBe(IDLE_THREAD_MS);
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
