import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PACING_DEFAULTS, PACING_LABELS, type BusinessFunction } from "@hindsight-os/shared";
import { agent, api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, functionIds, team, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamSettings } from "./team-settings";

const lead = agent({ id: ids.cmo, name: "Casey Morgan" });
const writer = agent({ id: ids.writer, name: "Wren Ito" });

const renderPacing = (fn: BusinessFunction = businessFunction()) => {
  const calls = mockFetch([
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
    { method: "PATCH", path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}`), body: () => fn },
    ...teamRoutes({ functions: [fn], teams: [team({ agentIds: [ids.cmo, ids.writer], leadAgentId: ids.cmo })], agents: [lead, writer] }),
  ]);
  renderWithProviders(<TeamSettings teamSlug="video-production" section="functions" />, { company: company() });
  return calls;
};

const patchBody = (calls: ReturnType<typeof mockFetch>) => calls.find((call) => call.method === "PATCH")?.body;

describe("The pacing of a function", () => {
  it("shows each setting with its value and its default", async () => {
    renderPacing(businessFunction({ pacing: { ...PACING_DEFAULTS, planAheadDays: 21 } }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    for (const key of Object.keys(PACING_LABELS) as Array<keyof typeof PACING_LABELS>) {
      expect(within(group).getByLabelText(PACING_LABELS[key])).toBeInTheDocument();
    }
    const days = within(group).getByLabelText("Days the team plans ahead");
    expect(days).toHaveValue(21);
    expect(days).toHaveAccessibleDescription("Default: 14");
    // The share shows as a percent.
    const share = within(group).getByLabelText("Share of the gap under which a goal is far behind");
    expect(share).toHaveValue(50);
    expect(share).toHaveAccessibleDescription("Default: 50%");
    expect(within(group).queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows Save for a changed field, and sends only the changed keys", async () => {
    const calls = renderPacing();
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const days = within(group).getByLabelText("Days the team plans ahead");
    await userEvent.clear(days);
    await userEvent.type(days, "21");
    const share = within(group).getByLabelText("Share of the gap under which a goal is far behind");
    await userEvent.clear(share);
    await userEvent.type(share, "40");
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ pacing: { planAheadDays: 21, farBehindShare: 0.4 } }));
  });

  it("sends the default value for a field set back to its default", async () => {
    const calls = renderPacing(businessFunction({ pacing: { ...PACING_DEFAULTS, planAheadDays: 21 } }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const days = within(group).getByLabelText("Days the team plans ahead");
    await userEvent.clear(days);
    await userEvent.type(days, "14");
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ pacing: { planAheadDays: 14 } }));
  });

  it("does not save a value outside the range of the setting", async () => {
    const calls = renderPacing();
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const days = within(group).getByLabelText("Days the team plans ahead");
    await userEvent.clear(days);
    await userEvent.type(days, "0");
    expect(within(group).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(days).toHaveAccessibleDescription("Use a whole number from 1 to 3,650.");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("chooses who reads results from the team's agents, with the lead first and not again by name", async () => {
    const calls = renderPacing();
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const reader = within(group).getByRole("combobox", { name: "Who reads results" });
    expect(reader).toHaveTextContent("The lead");
    await userEvent.click(reader);
    const options = await screen.findAllByRole("option");
    // Casey Morgan leads the team. The lead is chosen only as "The lead".
    expect(options.map((option) => option.textContent)).toEqual(["The lead", "Wren Ito"]);
    await userEvent.click(screen.getByRole("option", { name: "Wren Ito" }));
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ resultReaderAgentId: ids.writer }));
  });

  it("sends null when the person gives the results back to the lead", async () => {
    const calls = renderPacing(businessFunction({ resultReaderAgentId: ids.writer }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const reader = within(group).getByRole("combobox", { name: "Who reads results" });
    expect(reader).toHaveTextContent("Wren Ito");
    await userEvent.click(reader);
    await userEvent.click(await screen.findByRole("option", { name: "The lead" }));
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ resultReaderAgentId: null }));
  });

  /** A reader stored as the lead's own id, before the lead left the list, reads as "The lead" and is not a change. */
  it("shows The lead for a reader stored as the lead's id", async () => {
    const calls = renderPacing(businessFunction({ resultReaderAgentId: ids.cmo }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    expect(within(group).getByRole("combobox", { name: "Who reads results" })).toHaveTextContent("The lead");
    expect(within(group).queryByRole("button", { name: "Save" })).toBeNull();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  /** The screen shows a share as a percent. A share that the percent cannot show exactly is still no change. */
  it("keeps a stored share that the percent rounds, and sends the share of a typed percent", async () => {
    const calls = renderPacing(businessFunction({ pacing: { ...PACING_DEFAULTS, farBehindShare: 0.333 } }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const share = within(group).getByLabelText("Share of the gap under which a goal is far behind");
    expect(share).toHaveValue(33.3);
    expect(share).toHaveAttribute("step", "any");
    expect(within(group).queryByRole("button", { name: "Save" })).toBeNull();
    await userEvent.clear(share);
    await userEvent.type(share, "40.5");
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ pacing: { farBehindShare: 0.405 } }));
  });

  it("sends 0.333 for a typed 33.3", async () => {
    const calls = renderPacing();
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const share = within(group).getByLabelText("Share of the gap under which a goal is far behind");
    await userEvent.clear(share);
    await userEvent.type(share, "33.3");
    await userEvent.click(within(group).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchBody(calls)).toEqual({ pacing: { farBehindShare: 0.333 } }));
  });

  it("shows no Save on load for a share with more digits than the percent shows", async () => {
    renderPacing(businessFunction({ pacing: { ...PACING_DEFAULTS, farBehindShare: 0.12345 } }));
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    expect(within(group).getByLabelText("Share of the gap under which a goal is far behind")).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: "Save" })).toBeNull();
  });

  /** A reader can leave the team after the person chose it. The choice still names it, and says that it left. */
  it("shows a stored reader that is no longer on the team, with a note", async () => {
    const gone = agent({ id: ids.ceo, name: "Ari Gone" });
    mockFetch([
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
      ...teamRoutes({ functions: [businessFunction({ resultReaderAgentId: ids.ceo })], teams: [team({ agentIds: [ids.cmo, ids.writer], leadAgentId: ids.cmo })], agents: [lead, writer, gone] }),
    ]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="functions" />, { company: company() });
    const group = await screen.findByRole("region", { name: "Pacing of Example channel" });
    const reader = within(group).getByRole("combobox", { name: "Who reads results" });
    await waitFor(() => expect(reader).toHaveTextContent("Ari Gone"));
    expect(within(group).getByText("This agent is no longer on the team.")).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: "Save" })).toBeNull();
    await userEvent.click(reader);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["The lead", "Wren Ito", "Ari Gone"]);
  });
});
