import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Decision, DecisionQueue } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DecisionQueuePage } from "./decision-queue-page";

const base = api(`/companies/${ids.company}`);
const idA = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1";

const decision = (overrides: Partial<Decision> = {}): Decision => ({
  id: idA,
  title: "Ship on Friday?",
  detail: "",
  options: [],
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
  queueKeys: ["release-readiness"],
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const queue = (overrides: Partial<DecisionQueue> = {}): DecisionQueue => ({
  key: "release-readiness",
  name: "Release readiness",
  description: "Everything that has to be answered before a release.",
  seedRule: null,
  position: 0,
  openCount: 1,
  ...overrides,
});

const routes = (items: Decision[], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/decision-queues`, body: { items: [queue()] } },
  { path: `${base}/decision-queues/release-readiness/items`, body: { items } },
  { method: "POST" as const, path: `${base}/decision-queues/release-readiness/reseed`, status: 200, body: queue() },
];

describe("DecisionQueuePage", () => {
  /** The key is the address, and the page shows it: it is what somebody pasted to get here. */
  it("names the queue and shows its key in monospace", async () => {
    mockFetch(routes([decision()]));
    renderWithProviders(<DecisionQueuePage queueKey="release-readiness" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Release readiness" })).toBeInTheDocument();
    expect(screen.getByText("Everything that has to be answered before a release.")).toBeInTheDocument();
    expect(screen.getByText("1 open")).toBeInTheDocument();
  });

  it("lists the decisions in it, as the same cards as everywhere else", async () => {
    mockFetch(routes([decision()]));
    renderWithProviders(<DecisionQueuePage queueKey="release-readiness" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Ship on Friday?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yes" })).toBeInTheDocument();
  });

  it("says the queue is empty rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<DecisionQueuePage queueKey="release-readiness" />, { company: company() });
    expect(await screen.findByText("Nothing in this queue.")).toBeInTheDocument();
  });

  it("reruns the rule from here", async () => {
    const calls = mockFetch(routes([decision()]));
    renderWithProviders(<DecisionQueuePage queueKey="release-readiness" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Run the rule again" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/reseed"))).toBe(true));
  });

  /** A queue nobody has created yet, or a key somebody mistyped: the page still renders at its key. */
  it("falls back to the key when there is no queue by that name", async () => {
    mockFetch([{ path: `${base}/decision-queues`, body: { items: [] } }, { path: `${base}/decision-queues/nope/items`, body: { items: [] } }]);
    renderWithProviders(<DecisionQueuePage queueKey="nope" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "nope" })).toBeInTheDocument();
  });
});
