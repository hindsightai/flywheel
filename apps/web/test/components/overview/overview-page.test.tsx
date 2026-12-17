import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me, overview, overviewTeam } from "@test/fixtures";
import { teamRoutes, waitingGroup } from "@/components/teams/test-fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import messages from "@/messages/en.json";
import { OverviewPage } from "../../../src/components/overview/overview-page";

const base = api(`/companies/${ids.company}`);
const routes = (data = overview(), groups = [waitingGroup()]): MockRoute[] => [{ path: `${base}/overview`, body: data }, {path:`${base}/mailbox`,body:{rows:[],needsActionCount:data.waitingCount}}, { path: api("/me"), body: me() }, ...teamRoutes({ groups })];

const render = (data = overview(), groups = [waitingGroup()]) => {
  mockFetch(routes(data, groups));
  return renderWithProviders(<OverviewPage />, { company: company() });
};

describe("OverviewPage", () => {
  it("is called Organization overview in the header and the palette", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Organization overview" })).toBeInTheDocument();
    expect(messages.nav.overview).toBe("Organization overview");
  });

  it("opens with what waits on you: the total, the oldest wait and the same Next for you as Home", async () => {
    render();
    const band = await screen.findByRole("region", { name: "Waiting on you" });
    expect(within(band).getByText("3")).toBeInTheDocument();
    expect(within(band).getByText(/The oldest has waited \d+ days?\./)).toBeInTheDocument();
    const next = await within(band).findByTestId("next-action");
    expect(next).toHaveTextContent("Send out the Ford video");
    expect(within(next).getByRole("link", { name: /Approve|Review|Open/ })).toBeInTheDocument();
    expect(within(band).getByRole("link", { name: "Open Inbox" })).toHaveAttribute("href", "/c/acme/inbox");
  });

  it("names a sign-in as Next for you when only a sign-in waits, and does not count it as a thing to answer", async () => {
    const signIn = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", kind: "sign_in" as const, account: "YouTube channel @example", purpose: "The team uploads to the channel.", seenInBrowser: null, agentId: ids.cmo, agentName: "Producer", since: "2026-11-18T20:08:17.617Z" };
    render(overview({ waitingCount: 1, oldestWaitingSince: signIn.since }), [waitingGroup({ questions: [], signIns: [signIn] })]);
    const band = await screen.findByRole("region", { name: "Waiting on you" });
    const next = await within(band).findByTestId("next-action");
    expect(next).toHaveTextContent("Sign in to YouTube channel @example");
    expect(within(next).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", `/c/acme/inbox?view=browser&item=access_request:${signIn.id}`);
    expect(within(band).getByText(/^The oldest has waited \d+ days?\.$/)).toBeInTheDocument();
    expect(within(band).queryByText(/to answer/)).toBeNull();
  });

  it("says plainly when nothing waits, and shows no Next for you", async () => {
    render(overview({ waitingCount: 0, oldestWaitingSince: null, teams: [overviewTeam({ waitingCount: 0, oldestWaitingSince: null })] }), []);
    const band = await screen.findByRole("region", { name: "Waiting on you" });
    expect(within(band).getByText("Nothing waits on you.")).toBeInTheDocument();
    expect(within(band).queryByTestId("next-action")).not.toBeInTheDocument();
  });

  it("draws one row per team in the order the server gives, and the whole row opens the team", async () => {
    render();
    const list = await screen.findByRole("list", { name: "Teams" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByRole("link", { name: "Open SEO team" })).toHaveAttribute("href", "/c/acme/teams/seo-team");
    expect(within(rows[1]!).getByRole("link", { name: "Open Support team" })).toHaveAttribute("href", "/c/acme/teams/support-team");
    expect(within(rows[2]!).getByRole("link", { name: "Open Video team" })).toHaveAttribute("href", "/c/acme/teams/video-team");
    expect(rows[0]).toHaveTextContent("Working now");
    expect(rows[2]).toHaveTextContent("Setting up");
  });

  it("links the waiting count of a team to its own Waiting on you, and says when nothing waits", async () => {
    render();
    const rows = within(await screen.findByRole("list", { name: "Teams" })).getAllByRole("listitem");
    expect(within(rows[0]!).getByRole("link", { name: "2 items wait on you in SEO team" })).toHaveAttribute("href", "/c/acme/teams/seo-team/waiting");
    expect(rows[1]).toHaveTextContent("Nothing waits");
    expect(within(rows[1]!).queryByRole("link", { name: /wait on you/ })).not.toBeInTheDocument();
  });

  it("shows the main measure with its latest reading, the change and a trend line with a text summary", async () => {
    render();
    const rows = within(await screen.findByRole("list", { name: "Teams" })).getAllByRole("listitem");
    const seo = rows[0]!;
    expect(seo).toHaveTextContent("Clicks from search");
    expect(seo).toHaveTextContent("1,412");
    expect(seo).toHaveTextContent("Up from 1,190");
    expect(seo).toHaveTextContent("Up 41% since Oct 11");
    expect(seo.querySelector("svg[data-trend]")).toHaveAttribute("aria-hidden", "true");
  });

  it("says No reading yet for a measure with no reading, and No measure yet for a team with none", async () => {
    render();
    const rows = within(await screen.findByRole("list", { name: "Teams" })).getAllByRole("listitem");
    expect(rows[1]).toHaveTextContent("Tickets closed");
    expect(rows[1]).toHaveTextContent("No reading yet");
    expect(rows[2]).toHaveTextContent("No measure yet");
    expect(rows[2]!.querySelector("svg[data-trend]")).toBeNull();
  });

  it("shows the spend this month, and why a zero is zero", async () => {
    render();
    const rows = within(await screen.findByRole("list", { name: "Teams" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("$12.34");
    expect(rows[1]).toHaveTextContent("$0.00");
    expect(rows[1]).toHaveTextContent("12 runs on your plan");
  });

  it("links to Audit once for all activity, and draws no run strip, chart or feed", async () => {
    render();
    expect(await screen.findByRole("link", { name: "All activity" })).toHaveAttribute("href", "/c/acme/audit");
    expect(screen.queryByRole("list", { name: "Agents" })).not.toBeInTheDocument();
    expect(screen.queryByText("Run activity")).not.toBeInTheDocument();
    expect(screen.queryByText("Recent activity")).not.toBeInTheDocument();
    expect(screen.queryByText("Recent tasks")).not.toBeInTheDocument();
  });

  it("shows skeleton rows while it loads", () => {
    pendingFetch();
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getAllByTestId("card-skeleton").length).toBeGreaterThanOrEqual(3);
  });

  it("offers a retry when the overview fails", async () => {
    mockFetch([{ path: `${base}/overview`, status: 500, body: { error: { code: "internal", message: "Boom", requestId: "r" } } }, ...routes().slice(1)]);
    renderWithProviders(<OverviewPage />, { company: company() });
    const alert = await screen.findByRole("alert");
    mockFetch(routes());
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Teams" })).toBeInTheDocument();
  });

  it("tells an organization with no team where to start", async () => {
    render(overview({ waitingCount: 0, oldestWaitingSince: null, teams: [] }), []);
    expect(await screen.findByText("No teams yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the catalog" })).toHaveAttribute("href", "/catalog/acme");
  });
});
