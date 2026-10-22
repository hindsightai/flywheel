import { screen, within } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ReviewQueuePage } from "./review-queue-page";
import { caseId, caseRow } from "./test-fixtures";

const base = api(`/companies/${ids.company}`);

const routes = (queue = [caseRow()], attention: unknown[] = [], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/review-queue`, body: { items: queue } },
  { path: `${base}/case-attention`, body: { items: attention } },
];

describe("ReviewQueuePage", () => {
  it("lists every open case nobody has taken", async () => {
    mockFetch(routes());
    renderWithProviders(<ReviewQueuePage />, { company: company() });
    expect(await screen.findByRole("link", { name: "SUPPORT-1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "The printer is on fire" })).toBeInTheDocument();
  });

  it("says nothing is waiting rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<ReviewQueuePage />, { company: company() });
    expect(await screen.findByText("Nothing is waiting to be picked up.")).toBeInTheDocument();
  });

  /**
   * Two lists, deliberately separate: "what should I pick up" and "what needs something done about it" are
   * different questions, and often different people's.
   */
  it("names why each case needs somebody, and since when", async () => {
    mockFetch(
      routes(
        [],
        [
          { case: caseRow({ blockers: [{ id: ids.task1, cause: "waiting", detail: "", since: "2026-10-21T00:00:00.000Z", resolvedAt: null, createdBy: null }] }), reason: "blocked", since: "2026-10-21T00:00:00.000Z" },
          { case: caseRow({ id: ids.task2, identifier: "SUPPORT-2", title: "Late one" }), reason: "overdue", since: "2026-10-20T00:00:00.000Z" },
        ],
      ),
    );
    renderWithProviders(<ReviewQueuePage />, { company: company() });
    const blocked = await screen.findByTestId(`attention-${caseId}`);
    expect(within(blocked).getByText("Blocked")).toBeInTheDocument();
    const late = screen.getByTestId(`attention-${ids.task2}`);
    expect(within(late).getByText("Late")).toBeInTheDocument();
    expect(within(late).getByText(/Since/)).toBeInTheDocument();
  });

  it("shows no attention section when nothing needs anybody", async () => {
    mockFetch(routes([caseRow()], []));
    renderWithProviders(<ReviewQueuePage />, { company: company() });
    await screen.findByRole("link", { name: "SUPPORT-1" });
    expect(screen.queryByText("Needs somebody")).toBeNull();
  });
});
