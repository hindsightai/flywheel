import { screen, waitFor, within } from "@testing-library/react";
import type { SetupChangeList } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SetupChanges } from "../../../src/components/teams/setup-changes";

/** Plan Task C5: the setup changes the lead made after a note of the person. The texts are placeholders. */
const TEAM = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const path = api(`/companies/${ids.company}/teams/${TEAM}/setup-changes`);

const list = (): SetupChangeList => ({
  items: [
    { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c01", identifier: "ACME-40", title: "Title one", change: "The change of the lead", quote: "The words of the person", personName: "Local Operator", link: { kind: "task", identifier: "ACME-12" }, saidAt: "2026-11-20T10:00:00.000Z", doneAt: "2026-11-21T10:00:00.000Z" },
    { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c02", identifier: "ACME-41", title: "Title two", change: "The second change", quote: null, personName: null, link: null, saidAt: null, doneAt: "2026-11-22T10:00:00.000Z" },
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
    expect(screen.getByText("Each change came from a note of a person on a task. The team lead made it.")).toBeInTheDocument();
    expect(screen.getByText("Changes people asked for")).toBeInTheDocument();
  });

  it("claims no words when the note is gone", async () => {
    render();
    const two = (await screen.findByRole("link", { name: "Title two" })).closest("li")!;
    expect(within(two).getByText("The lead made the change on Nov 22, 2026.")).toBeInTheDocument();
    expect(within(two).queryByText(/said it/)).toBeNull();
  });

  it("shows nothing for a team with no setup change", async () => {
    const calls = render({ items: [] });
    await waitFor(() => expect(calls.some((call) => call.url === path)).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("setup-changes")).toBeNull());
  });
});
