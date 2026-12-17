import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, costBreakdown, costRow, costSummary } from "@test/fixtures";
import { failingFetch, mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CostsPage } from "../../../src/components/costs/costs-page";

const co = company();
const base = api(`/companies/${co.id}`);
const breakdownPath = /\/costs\/breakdown\?by=/;

const rows = () => [
  costRow({ key: "casey", label: "Casey Morgan", costCents: 750, runCount: 5, eventCount: 5, inputTokens: 900, outputTokens: 600 }),
  costRow({ key: "wren", label: "Wren Ito", costCents: 250, runCount: 2, eventCount: 2, inputTokens: 300, outputTokens: 200 }),
];

const routes = (summary = costSummary(), breakdown = costBreakdown({ rows: rows() })): MockRoute[] => [
  { path: `${base}/costs/summary`, body: summary },
  { path: breakdownPath, body: breakdown },
];

const open = () => renderWithProviders(<CostsPage />, { company: co });

describe("CostsPage", () => {
  it("shows what the month cost, how many runs and tokens it took, and each group's share", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByText("$10.00")).toBeInTheDocument();
    expect(screen.getByText("Runs this month").parentElement).toHaveTextContent("7");
    expect(screen.getByText("Tokens this month").parentElement).toHaveTextContent("2k");
    const table = await screen.findByRole("table");
    const casey = within(table).getByRole("row", { name: /Casey Morgan/ });
    expect(within(casey).getByText("$7.50")).toBeInTheDocument();
    expect(within(casey).getByText("75%")).toBeInTheDocument();
    expect(within(within(table).getByRole("row", { name: /Wren Ito/ })).getByText("25%")).toBeInTheDocument();
  });

  it("regroups the breakdown and asks the server for the new grouping", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(routes());
    open();
    await screen.findByRole("table");
    expect(calls.some((c) => c.url.includes("/costs/breakdown?by=agent"))).toBe(true);
    await user.click(screen.getByRole("combobox", { name: "Group by" }));
    await user.click(await screen.findByRole("option", { name: "Model" }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/costs/breakdown?by=model"))).toBe(true));
  });

  it("says when usage could not be priced rather than counting it as nothing", async () => {
    const unpriced = costRow({ key: null, label: "Claude Code", costCents: 0, eventCount: 4, unpricedEventCount: 4, runCount: 4 });
    mockFetch(routes(costSummary({ unpricedEventCount: 4 }), costBreakdown({ rows: [...rows(), unpriced] })));
    const { unmount } = open();
    expect(await screen.findByText("Some usage could not be priced.")).toBeInTheDocument();
    const row = within(await screen.findByRole("table")).getByRole("row", { name: /Claude Code/ });
    expect(within(row).getByText("Not priced")).toBeInTheDocument();
    expect(within(row).queryByText("$0.00")).not.toBeInTheDocument();

    unmount();
    mockFetch(routes());
    open();
    await screen.findByRole("table");
    expect(screen.queryByText("Some usage could not be priced.")).not.toBeInTheDocument();
  });

  it("says a plan paid for the runs that cost zero, and keeps the unpriced warning first", async () => {
    const chief = costRow({ key: "chief", label: "Chief", costCents: 0, eventCount: 3, includedEventCount: 3, runCount: 3, inputTokens: 1_600_000, cachedInputTokens: 0, outputTokens: 0 });
    const included = costSummary({ costCents: 0, eventCount: 3, estimatedEventCount: 0, includedEventCount: 3, runCount: 3 });
    mockFetch(routes(included, costBreakdown({ rows: [chief] })));
    const { unmount } = open();

    expect(await screen.findByText("3 runs included in your plan")).toBeInTheDocument();
    const row = within(await screen.findByRole("table")).getByRole("row", { name: /Chief/ });
    expect(within(row).getByText("Included in your plan")).toBeInTheDocument();
    expect(within(row).getByText("$0.00")).toBeInTheDocument();

    // A figure that leaves runs out is the more urgent fact, so the unpriced warning replaces the included line.
    unmount();
    mockFetch(routes(costSummary({ ...included, unpricedEventCount: 2, eventCount: 5 }), costBreakdown({ rows: [chief] })));
    const second = open();
    expect(await screen.findByText("Some usage could not be priced.")).toBeInTheDocument();
    expect(screen.queryByText("3 runs included in your plan")).not.toBeInTheDocument();

    // Nothing included, nothing said.
    second.unmount();
    mockFetch(routes());
    open();
    await screen.findByRole("table");
    expect(screen.queryByText(/included in your plan/i)).not.toBeInTheDocument();
  });

  it("shows a skeleton while loading, the error state when the API is down, and the empty state before anything is spent", async () => {
    pendingFetch();
    const first = open();
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    first.unmount();

    failingFetch();
    const second = open();
    expect(await screen.findByText("The API is unreachable. Start it with pnpm dev.")).toBeInTheDocument();
    second.unmount();

    mockFetch(routes(costSummary({ costCents: 0, eventCount: 0, runCount: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }), costBreakdown({ rows: [] })));
    open();
    expect(await screen.findByText("Nothing has been spent yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
