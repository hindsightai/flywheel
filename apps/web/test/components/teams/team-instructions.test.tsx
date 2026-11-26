import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TeamInstructionList } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TeamInstructions } from "../../../src/components/teams/team-instructions";

/** Plan Task B4: the team's instructions. The texts are placeholders. They say nothing about how any team works. */
const TEAM = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const LINE = { one: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b01", two: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b02" };
const base = api(`/companies/${ids.company}/teams/${TEAM}/instructions`);

const list = (): TeamInstructionList => ({
  items: [
    { id: LINE.one, teamId: TEAM, text: "Line one", quote: null, personName: "Local Operator", link: null, createdAt: "2026-11-20T10:00:00.000Z", read: false },
    { id: LINE.two, teamId: TEAM, text: "Line two", quote: "The words of the person", personName: "Local Operator", link: { kind: "task", identifier: "ACME-12" }, createdAt: "2026-11-21T10:00:00.000Z", read: true },
  ],
});

const withRole = (role: "owner" | "viewer"): MockRoute => ({ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role }] } });

const render = (role: "owner" | "viewer" = "owner", body: TeamInstructionList = list()) => {
  const calls = mockFetch([
    withRole(role),
    { path: base, body },
    { method: "POST", path: base, body: list().items[0] },
    { method: "PATCH", path: `${base}/${LINE.one}`, body: list().items[0] },
    { method: "DELETE", path: `${base}/${LINE.two}`, status: 204 },
  ]);
  renderWithProviders(<TeamInstructions teamId={TEAM} />, { company: company() });
  return calls;
};

const rowOf = async (text: string) => (await screen.findByText(text)).closest("li")!;

describe("TeamInstructions", () => {
  it("shows each line with the person's quote, who said it and the date", async () => {
    render();
    const two = await rowOf("Line two");
    expect(within(two).getByRole("link", { name: "“The words of the person”" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(within(two).getByText("Local Operator said it on Nov 21, 2026")).toBeInTheDocument();
    const one = await rowOf("Line one");
    expect(within(one).queryByRole("link")).toBeNull();
    // A line the person typed has no quote, so the row gives the date it was added and claims no words.
    expect(within(one).getByText("Local Operator added it on Nov 20, 2026")).toBeInTheDocument();
    expect(within(one).queryByText(/said it/)).toBeNull();
    // Plan Task F3: the run prompt holds the newest lines that fit. Each line says if an agent reads it.
    expect(within(two).getByText("An agent reads this line on every run of this team's work.")).toBeInTheDocument();
    expect(within(one).getByText("Agents do not read this line. The newer lines fill the 3,000 characters that a run reads.")).toBeInTheDocument();
  });

  it("adds, edits and removes a line", async () => {
    const calls = render();
    await userEvent.type(await screen.findByLabelText("Add an instruction"), "Line three");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ text: "Line three" }));

    const one = await rowOf("Line one");
    await userEvent.click(within(one).getByRole("button", { name: "Edit the instruction: Line one" }));
    const field = within(one).getByLabelText("Instruction");
    await userEvent.clear(field);
    await userEvent.type(field, "Line one, changed");
    await userEvent.click(within(one).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ text: "Line one, changed" }));

    await userEvent.click(screen.getByRole("button", { name: "Remove the instruction: Line two" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(LINE.two))).toBe(true));
  });

  it("gives a person with no skills:write no Add, no Edit and no Remove", async () => {
    const calls = render("viewer");
    await rowOf("Line one");
    await waitFor(() => expect(calls.some((call) => call.url === api("/me"))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByLabelText("Add an instruction")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit the instruction/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove the instruction/ })).toBeNull();
  });

  it("says what an instruction is when there is none", async () => {
    render("owner", { items: [] });
    expect(await screen.findByText("No instructions yet")).toBeInTheDocument();
  });
});
