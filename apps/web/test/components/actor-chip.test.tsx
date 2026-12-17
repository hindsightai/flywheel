import { screen } from "@testing-library/react";
import { agent, api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { team, teamIds } from "@/components/teams/test-fixtures";
import { useActorLabel } from "../../src/components/actor-chip";

const base = api(`/companies/${ids.company}`);
const analyst = agent({ id: ids.cmo, name: "Analyst", title: "Analyst" });
const writer = agent({ id: ids.writer, name: "Writer", title: "Writer" });
const battlecards = team({ id: teamIds.video, name: "Battlecards", slug: "battlecards-team", agentIds: [ids.cmo, ids.writer] });
const social = team({ id: teamIds.marketing, name: "Run social media", slug: "run-social-media-team", agentIds: [] });

function Probe({ withTeam }: { withTeam?: boolean }) {
  const label = useActorLabel(ids.company, { withTeam });
  return <p data-testid="label">{label({ kind: "agent", id: ids.writer })}</p>;
}

describe("the agent label", () => {
  it("names an agent by its name alone when the organization has one team", async () => {
    mockFetch([
      { path: `${base}/agents`, body: { items: [analyst, writer] } },
      { path: `${base}/teams`, body: { items: [battlecards] } },
    ]);
    renderWithProviders(<Probe withTeam />, { company: company() });
    expect(await screen.findByText("Writer")).toBeInTheDocument();
  });

  it("adds the team on a screen that shows more than one team", async () => {
    mockFetch([
      { path: `${base}/agents`, body: { items: [analyst, writer] } },
      { path: `${base}/teams`, body: { items: [battlecards, social] } },
    ]);
    renderWithProviders(<Probe withTeam />, { company: company() });
    expect(await screen.findByText("Writer · Battlecards")).toBeInTheDocument();
  });

  it("leaves the team out on a screen that already names it", async () => {
    mockFetch([
      { path: `${base}/agents`, body: { items: [analyst, writer] } },
      { path: `${base}/teams`, body: { items: [battlecards, social] } },
    ]);
    renderWithProviders(<Probe />, { company: company() });
    expect(await screen.findByText("Writer")).toBeInTheDocument();
  });
});
