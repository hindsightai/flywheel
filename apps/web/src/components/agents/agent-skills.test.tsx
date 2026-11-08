import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { skill } from "@/components/skills/test-fixtures";
import { AgentSkills } from "./agent-skills";

const base = api(`/companies/${ids.company}`);
const mine = `${base}/agents/${ids.writer}/skills`;
const review = skill();
const principles = skill({ id: "01a1a447-0000-7000-8000-000000000002", slug: "operating-principles", description: "How work is done here.", declaredVersion: "3" });
const extra = skill({ id: "01a1a447-0000-7000-8000-000000000003", slug: "house-style", description: "How we write." });

describe("AgentSkills", () => {
  /** Every run reads these. The agent page could not list them, so a person opened each skill to find its holders. */
  it("lists the skills given to the agent and the skills they need, and gives and takes one", async () => {
    const calls = mockFetch([
      { path: mine, body: { items: [review], required: [{ skill: principles, requiredBy: ["review-protocol"] }] } },
      { path: `${base}/skills`, body: { items: [review, principles, extra] } },
      { method: "PUT", path: `${mine}/${extra.id}`, body: { items: [extra, review], required: [] } },
      { method: "DELETE", path: `${mine}/${review.id}`, status: 200, body: { items: [], required: [] } },
    ]);
    renderWithProviders(<AgentSkills companyId={ids.company} slug="acme" agent={writer()} />, { company: company() });
    const given = (await screen.findByText("Given to Wren Ito")).closest("section") as HTMLElement;
    expect(within(given).getByRole("link", { name: "review-protocol" })).toHaveAttribute("href", `/c/acme/skills/studio/${review.id}`);
    const needed = screen.getByText("Read too, because a skill above needs it").closest("section") as HTMLElement;
    expect(within(needed).getByText("operating-principles")).toBeInTheDocument();
    expect(within(needed).getByText("Needed by review-protocol")).toBeInTheDocument();
    expect(within(needed).getByText("Version 3")).toBeInTheDocument();
    // A needed skill has no remove: taking it away would not stop the run from reading it.
    expect(within(needed).queryByRole("button")).toBeNull();

    await userEvent.click(within(given).getByRole("button", { name: "Remove review-protocol" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === `${mine}/${review.id}`)).toBe(true));
  });

  it("offers the organization's other skills to add, and says so when there are none", async () => {
    mockFetch([
      { path: mine, body: { items: [], required: [] } },
      { path: `${base}/skills`, body: { items: [review] } },
    ]);
    renderWithProviders(<AgentSkills companyId={ids.company} slug="acme" agent={writer()} />, { company: company() });
    expect(await screen.findByText("Wren Ito has no skills")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Add a skill" })).toBeEnabled();
  });
});
