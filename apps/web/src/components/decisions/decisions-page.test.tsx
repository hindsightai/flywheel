import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Decision, DecisionQueue } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DecisionsPage } from "./decisions-page";

const base = api(`/companies/${ids.company}`);
const idA = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1";
const idB = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb2";

const SHIP = [
  { id: "ship", label: "Ship it" },
  { id: "hold", label: "Hold for the release" },
];

const decision = (id: string, title: string, overrides: Partial<Decision> = {}): Decision => ({
  id,
  title,
  detail: "",
  options: SHIP,
  status: "open",
  urgency: "soon",
  taskId: null,
  taskIdentifier: null,
  raisedBy: null,
  chosenOptionId: null,
  reason: null,
  decidedAt: null,
  archivedAt: null,
  snoozedUntil: null,
  queueKeys: [],
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const queue = (overrides: Partial<DecisionQueue> = {}): DecisionQueue => ({
  key: "release-readiness",
  name: "Release readiness",
  description: "",
  seedRule: null,
  position: 0,
  openCount: 2,
  ...overrides,
});

const routes = (items: Decision[], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: new RegExp("/decisions\\?status="), body: { items } },
  { path: `${base}/decisions/stats`, body: { open: items.length, decidedToday: 1, oldestOpenAt: "2026-10-21T00:00:00.000Z" } },
  { path: `${base}/decision-queues`, body: { items: [queue()] } },
  { path: `${base}/decisions-retention`, body: { keepDecidedDays: 90, autoArchive: false, updatedAt: null } },
  { path: `${base}/decisions-model`, body: { current: null } },
  { path: `${base}/decisions-model/availability`, body: { items: [{ harnessKind: "claude_local", label: "Claude Code", configured: true }] } },
  { method: "POST" as const, path: `${base}/decisions/bundle-decide`, status: 200, body: { decided: [] } },
  { method: "POST" as const, path: `${base}/decisions`, status: 201, body: decision(idA, "Raised") },
];

describe("DecisionsPage", () => {
  it("lists what is waiting, with the counts above it", async () => {
    mockFetch(routes([decision(idA, "Ship on Friday?"), decision(idB, "Ship B?")]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Ship on Friday?" })).toBeInTheDocument();
    expect(screen.getByText("2 waiting")).toBeInTheDocument();
    expect(screen.getByText("1 answered today")).toBeInTheDocument();
  });

  it("says nothing is waiting rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    expect(await screen.findByText("Nothing is waiting on you.")).toBeInTheDocument();
  });

  /**
   * The bundle is an act, not an object.
   *
   * Paperclip builds a bundle and answers it second. Ticking two cards and pressing one button is the same
   * outcome with one step instead of two — and the bar only appears once more than one is ticked, because a
   * bundle of one is just answering it.
   */
  it("offers one answer for several once more than one is ticked", async () => {
    const calls = mockFetch(routes([decision(idA, "Ship A?"), decision(idB, "Ship B?")]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    await screen.findByRole("heading", { name: "Ship A?" });
    const [first, second] = screen.getAllByLabelText("Include in a bundle");

    await userEvent.click(first as HTMLElement);
    expect(screen.queryByText("1 selected")).toBeNull();

    await userEvent.click(second as HTMLElement);
    expect(await screen.findByText("2 selected")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Ship it" })[0] as HTMLElement);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/bundle-decide"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/bundle-decide"))?.body).toEqual({ decisionIds: [idA, idB], optionId: "ship", reason: "" });
  });

  /**
   * Only the answers every ticked decision offers.
   *
   * The server refuses a set whose members do not share the option, so offering a verb here that it would
   * refuse would be an error we chose to allow.
   */
  it("offers no shared verb when the ticked decisions do not agree on one", async () => {
    mockFetch(routes([decision(idA, "Ship A?"), decision(idB, "Different", { options: [{ id: "later", label: "Later" }] })]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    await screen.findByRole("heading", { name: "Ship A?" });
    for (const box of screen.getAllByLabelText("Include in a bundle")) await userEvent.click(box);
    expect(await screen.findByText("2 selected")).toBeInTheDocument();
    // The cards' own buttons are still there; the bundle bar offers none.
    expect(screen.queryByRole("button", { name: "Later" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Ship it" })).toHaveLength(1);
  });

  it("raises one from the question and the ask", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Raise a decision" }));
    await userEvent.type(screen.getByLabelText("The question"), "Ship on Friday?");
    await userEvent.type(screen.getByLabelText("The ask, in full"), "The migration is in.");
    await userEvent.type(screen.getByLabelText("The answers on offer"), "Ship it\nHold");
    await userEvent.click(screen.getByRole("button", { name: "Raise it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/decisions"))).toBe(true));
    expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/decisions"))?.body).toEqual({
      title: "Ship on Friday?",
      detail: "The migration is in.",
      urgency: "soon",
      options: [
        { id: "o1", label: "Ship it" },
        { id: "o2", label: "Hold" },
      ],
      taskId: null,
    });
  });

  it("lists the queues with how many are open in each", async () => {
    mockFetch(routes([]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    expect(await screen.findByText("Release readiness")).toBeInTheDocument();
    expect(screen.getByText("2 open")).toBeInTheDocument();
  });

  /** D5: nothing chosen is the default, and the page works. */
  it("says nothing writes the summary, and still shows everything else", async () => {
    mockFetch(routes([decision(idA, "Ship A?")]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Ship A?" })).toBeInTheDocument();
    expect(screen.getByTestId("decision-model-current")).toHaveTextContent("Nothing chosen");
  });

  /** The proposal is a query over every decided decision, so it is asked for when somebody opens it. */
  it("asks what archiving would do only when the panel is opened", async () => {
    const calls = mockFetch(routes([], [{ path: `${base}/decisions-retention/proposal`, body: { horizon: "2026-07-24T00:00:00.000Z", keepDecidedDays: 90, items: [] } }]));
    renderWithProviders(<DecisionsPage />, { company: company() });
    await screen.findByText("How long answers stay");
    expect(calls.some((call) => call.url.includes("retention/proposal"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "What archiving would do" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("retention/proposal"))).toBe(true));
    expect(await screen.findByText("Nothing is past the horizon.")).toBeInTheDocument();
  });
});
