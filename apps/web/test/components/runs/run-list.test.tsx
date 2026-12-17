import { screen, within } from "@testing-library/react";
import { ids, run } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { formatDateTime } from "@/lib/format";
import { RunList } from "../../../src/components/runs/run-list";

const rowFor = (trigger: string): HTMLElement => screen.getByText(trigger).closest("tr") as HTMLTableRowElement;

describe("RunList", () => {
  it("shows what the ledger booked, in the same money format as every other amount in the product", () => {
    // Two runs the adapter priced differently: one it reported a cent for, one it reported nothing for and the
    // ledger priced from its tokens. A subscription-backed login is the second case, and the row used to read "–"
    // for it while the card beside it read the estimate — the run row must say what the run actually cost.
    const reported = run({ invocationSource: "assigned", costCents: 1, billedCents: 1 });
    const estimated = run({ id: ids.run2, invocationSource: "timer", costCents: null, billedCents: 42 });
    renderWithProviders(<RunList runs={[reported, estimated]} slug="acme" hasMore={false} loadMore={() => {}} loading={false} />);
    expect(within(rowFor("Assigned")).getByText("$0.01")).toBeInTheDocument();
    expect(within(rowFor("Check-in")).getByText("$0.42")).toBeInTheDocument();
  });

  it("says nothing about a run with no cost event: an unpriced run is not a zero-cost run", () => {
    renderWithProviders(<RunList runs={[run({ costCents: null, billedCents: null })]} slug="acme" hasMore={false} loadMore={() => {}} loading={false} />);
    expect(within(rowFor("Assigned")).getByText("–")).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  /** P28: a subscription plan makes every cost zero. The column showed "$0.00" here and "–" on another page. */
  it("has no cost column when every finished run was paid by a subscription", () => {
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: null, provider: null, billing: "subscription" as const };
    renderWithProviders(<RunList runs={[run({ usage, billedCents: 0 }), run({ id: ids.run2, invocationSource: "timer", usage, billedCents: 0 })]} slug="acme" hasMore={false} loadMore={() => {}} loading={false} />);
    expect(screen.queryByRole("columnheader", { name: "Cost" })).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("keeps the cost column beside an API run, and shows no amount for the subscription run next to it", () => {
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: null, provider: null };
    renderWithProviders(<RunList runs={[run({ usage: { ...usage, billing: "api" }, billedCents: 3 }), run({ id: ids.run2, invocationSource: "timer", usage: { ...usage, billing: "subscription" }, billedCents: 0 })]} slug="acme" hasMore={false} loadMore={() => {}} loading={false} />);
    expect(screen.getByRole("columnheader", { name: "Cost" })).toBeInTheDocument();
    expect(within(rowFor("Assigned")).getByText("$0.03")).toBeInTheDocument();
    expect(within(rowFor("Check-in")).getByText("–")).toBeInTheDocument();
  });

  it("opens the run from the row's started time, with one link that covers the row", () => {
    const one = run({ invocationSource: "assigned" });
    renderWithProviders(<RunList runs={[one]} slug="acme" hasMore={false} loadMore={() => {}} loading={false} />);
    const links = within(rowFor("Assigned")).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", `/c/acme/agents/${one.agentId}/runs/${one.id}`);
    expect(links[0]).toHaveTextContent(formatDateTime(one.startedAt!));
  });
});
