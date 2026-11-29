import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SetupChangeList } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { reasonChanges } from "../../../src/components/changes/test-fixtures";
import { SetupChanges } from "../../../src/components/teams/setup-changes";

/** The setup changes the lead made after a note or a rule of the person. The texts are placeholders. */
const TEAM = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const path = api(`/companies/${ids.company}/teams/${TEAM}/setup-changes`);

const list = (): SetupChangeList => ({
  items: [
    { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c01", identifier: "ACME-40", title: "Title one", kind: "note", status: "done", change: "The change of the lead", quote: "The words of the person", personName: "Local Operator", link: { kind: "task", identifier: "ACME-12" }, saidAt: "2026-11-20T10:00:00.000Z", doneAt: "2026-11-21T10:00:00.000Z" },
    { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c03", identifier: "ACME-42", title: "Title three", kind: "rule_changed", status: "done", change: "The third change", quote: "The words of the rule", personName: null, link: null, saidAt: "2026-11-22T09:00:00.000Z", doneAt: "2026-11-23T10:00:00.000Z" },
    { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c02", identifier: "ACME-41", title: "Title two", kind: "note", status: "done", change: "The second change", quote: null, personName: null, link: null, saidAt: null, doneAt: "2026-11-22T10:00:00.000Z" },
  ],
});

const render = (body: SetupChangeList = list()) => {
  const calls = mockFetch([{ path: api("/me"), body: me() }, { path, body }]);
  renderWithProviders(<SetupChanges teamId={TEAM} />, { company: company() });
  return calls;
};

describe("SetupChanges", () => {
  it("shows each change with what the lead changed, the person's quote and the dates", async () => {
    render();
    const one = (await screen.findByText("The change of the lead")).closest("li")!;
    expect(within(one).getByRole("link", { name: "“The words of the person”" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(within(one).getByText("Local Operator said it on Nov 20, 2026. The lead made the change on Nov 21, 2026.")).toBeInTheDocument();
    // The task shows by its title, as a link. The bare identifier does not show.
    expect(within(one).getByRole("link", { name: "Title one" })).toHaveAttribute("href", "/c/acme/tasks/ACME-40");
    expect(within(one).queryByText("ACME-40")).toBeNull();
    expect(within(one).getByText("From a note")).toBeInTheDocument();
    expect(screen.getByText("Each row is a note or a rule of a person that went to the team lead.")).toBeInTheDocument();
    expect(screen.getByText("Changes people asked for")).toBeInTheDocument();
  });

  it("claims no words when the note is gone", async () => {
    render();
    const two = (await screen.findByRole("link", { name: "Title two" })).closest("li")!;
    expect(within(two).getByText("The lead made the change on Nov 22, 2026.")).toBeInTheDocument();
    expect(within(two).queryByText(/said it/)).toBeNull();
  });

  it("shows a change from a rule with its kind and the text of the rule, with no writer", async () => {
    render();
    const three = (await screen.findByRole("link", { name: "Title three" })).closest("li")!;
    expect(within(three).getByText("From a changed rule")).toBeInTheDocument();
    expect(within(three).getByText("“The words of the rule”")).toBeInTheDocument();
    expect(within(three).getByText("The lead made the change on Nov 23, 2026.")).toBeInTheDocument();
    expect(within(three).queryByText(/said it/)).toBeNull();
  });

  it("shows a task that the lead has not finished, with its status and no date of a change", async () => {
    render({ items: [{ ...list().items[0]!, status: "in_progress", change: null, doneAt: null }] });
    const row = (await screen.findByRole("link", { name: "Title one" })).closest("li")!;
    expect(within(row).getByText("The lead has not finished this task.")).toBeInTheDocument();
    expect(within(row).getByText("In progress")).toBeInTheDocument();
    expect(within(row).getByText("Local Operator said it on Nov 20, 2026.")).toBeInTheDocument();
    expect(within(row).queryByText(/made the change/)).toBeNull();
  });

  it("opens the card of a row, and reads what the team did only then", async () => {
    const cardPath = api(`/companies/${ids.company}/reason-changes?taskId=${list().items[0]!.id}`);
    const calls = mockFetch([{ path: api("/me"), body: me() }, { path, body: list() }, { path: cardPath, body: reasonChanges() }]);
    renderWithProviders(<SetupChanges teamId={TEAM} />, { company: company() });
    const row = (await screen.findByRole("link", { name: "Title one" })).closest("li")!;
    expect(calls.some((call) => call.url.includes("/reason-changes"))).toBe(false);
    await userEvent.click(within(row).getByRole("button", { name: "What the team did" }));
    expect(await within(row).findByRole("heading", { name: "What the team did with your note" })).toBeInTheDocument();
    expect(within(row).getByText("The team changed nothing.")).toBeInTheDocument();
    expect(calls.filter((call) => call.url.includes("/reason-changes")).map((call) => call.url)).toEqual([cardPath]);
  });

  it("shows nothing for a team with no setup change", async () => {
    const calls = render({ items: [] });
    await waitFor(() => expect(calls.some((call) => call.url === path)).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("setup-changes")).toBeNull());
  });
});
