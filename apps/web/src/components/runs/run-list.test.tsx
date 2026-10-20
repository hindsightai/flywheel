import { screen, within } from "@testing-library/react";
import { ids, run } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { RunList } from "./run-list";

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
});
