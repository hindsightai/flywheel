import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, budgetIncident, budgetOverview, budgetPolicy, company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { BudgetSection } from "./budget-section";

const co = company();
const writer = agent({ name: "Writer" });

describe("BudgetSection", () => {
  it("shows the limit, what is spent, and the state, and saves a new limit", async () => {
    let amount = 1000;
    mockFetch([
      {
        path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`),
        body: () => budgetOverview({ policies: [budgetPolicy({ scopeId: writer.id, scopeName: "Writer", amountCents: amount, observedCents: 250 })] }),
      },
      { method: "PUT", path: api(`/companies/${co.id}/budgets`), body: (body: unknown) => ((amount = (body as { amountCents: number }).amountCents), budgetPolicy({ amountCents: amount })) },
    ]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByText("$10.00")).toBeInTheDocument();
    expect(screen.getByText("$2.50 spent")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Monthly limit"));
    await userEvent.type(screen.getByLabelText("Monthly limit"), "50");
    await userEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(screen.getByText("$50.00")).toBeInTheDocument());
  });

  it("shows a warning state and a hard stop with the two answers, and keeps paused", async () => {
    let resolved = false;
    mockFetch([
      {
        path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`),
        body: () =>
          budgetOverview({
            policies: [budgetPolicy({ scopeName: "Writer", amountCents: 500, observedCents: 500, state: "hard_stop", pausedForBudget: true })],
            incidents: resolved ? [] : [budgetIncident({ scopeId: writer.id, scopeName: "Writer", thresholdKind: "hard", amountLimitCents: 500, amountObservedCents: 520, suggestedAmountCents: 700 })],
          }),
      },
      { method: "POST", path: new RegExp("/budget-incidents/.*/resolve"), body: () => ((resolved = true), budgetIncident({ status: "resolved", resolution: "keep_paused" })) },
    ]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByText("Writer has spent its budget for the month and is paused.")).toBeInTheDocument();
    // The raise button proposes the amount; the operator never invents a number.
    expect(screen.getByRole("button", { name: "Raise to $7.00 and resume" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep paused" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep paused" })).not.toBeInTheDocument());
  });

  it("offers no budget fields the operator has to invent: one amount, and the rest behind More", async () => {
    mockFetch([{ path: api(`/companies/${co.id}/budgets?scopeKind=agent&scopeId=${writer.id}`), body: budgetOverview({ policies: [budgetPolicy({ scopeId: writer.id })] }) }]);
    renderWithProviders(<BudgetSection companyId={co.id} scopeKind="agent" scopeId={writer.id} />, { company: co });
    expect(await screen.findByLabelText("Monthly limit")).toBeInTheDocument();
    expect(screen.queryByLabelText("Warn at")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByLabelText("Warn at")).toBeInTheDocument();
    expect(screen.getByLabelText("Hold back for each run")).toBeInTheDocument();
  });
});
