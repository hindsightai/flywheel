import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { LearningsPage } from "../../../src/components/learnings/learnings-page";

const co = company();
const base = api(`/companies/${ids.company}/learnings`);
const event = (over: Record<string, unknown>) => ({ id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81", at: "2026-10-22T12:00:00.000Z", kind: "finding", params: { agent: "Supervisor", task: "ACME-7", severity: "wrong" }, text: "Writer answered last week's brief.", taskId: ids.task1, agentId: ids.writer, href: "tasks/ACME-7", ...over });

describe("the learnings page", () => {
  it("groups what the company learned by day, says each thing in a sentence with its words, and pages older", async () => {
    mockFetch([
      { path: `${base}?limit=50`, body: { items: [event({}), event({ id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a82", at: "2026-10-21T09:00:00.000Z", kind: "system_action", params: { action: "retried", cause: "retry_exhausted", task: "ACME-3" }, text: null, href: "tasks/ACME-3" })], nextBefore: "2026-10-21T09:00:00.000Z" } },
      { path: `${base}?limit=50&before=${encodeURIComponent("2026-10-21T09:00:00.000Z")}`, body: { items: [event({ id: "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a83", at: "2026-10-20T09:00:00.000Z", kind: "decision_answered", params: { raisedBy: "Supervisor", task: "ACME-1" }, text: "Abandon the trailer?", href: "decisions" })], nextBefore: null } },
    ]);
    renderWithProviders(<LearningsPage />, { company: co });
    const list = await screen.findByTestId("learnings");
    expect(list.querySelectorAll("section")).toHaveLength(2);
    expect(screen.getByText("2026-10-22")).toBeInTheDocument();
    expect(screen.getByText("Supervisor on ACME-7: wrong")).toBeInTheDocument();
    expect(screen.getByText("Writer answered last week's brief.")).toBeInTheDocument();
    expect(screen.getByText("The rules: retried for retry_exhausted on ACME-3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Older" }));
    expect(await screen.findByText("Abandon the trailer?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Older" })).not.toBeInTheDocument();
  });

  it("says so when nothing has been learned", async () => {
    mockFetch([{ path: `${base}?limit=50`, body: { items: [], nextBefore: null } }]);
    renderWithProviders(<LearningsPage />, { company: co });
    expect(await screen.findByText("Nothing learned yet")).toBeInTheDocument();
  });
});
