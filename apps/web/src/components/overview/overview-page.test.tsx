import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { activity, agent, api, cmo, company, ids, liveRunItem, me, overview, overviewSeries, task, taskSummary, writer } from "@/test/fixtures";
import { improvement, team, teamIds } from "@/components/teams/test-fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import messages from "@/messages/en.json";
import { OverviewPage } from "./overview-page";

const base = api(`/companies/${ids.company}`);
const routes = (data = overview()): MockRoute[] => [
  { path: `${base}/overview`, body: data },
  { path: `${base}/overview/series?days=14`, body: overviewSeries() },
  { path: /\/api\/v1\/companies\/[^/]+\/tasks(\?.*)?$/, body: { items: [task()], nextCursor: null } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
  { path: `${base}/improvements`, body: { items: [] } },
];

describe("OverviewPage", () => {
  /** The rail's Home opens the team's dashboard. This page is the organization overview, and it names itself so. */
  it("is called Organization overview in the header and the palette, so it does not compete with Home", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Organization overview" })).toBeInTheDocument();
    expect(messages.nav.overview).toBe("Organization overview");
    expect(messages.nav.home).toBe("Home");
  });

  /** Part 1: Home lists the ways to do better of the organization, under its own heading. Waiting on you keeps its count. */
  it("lists the ways to do better of the organization, and leaves Waiting on you at its count", async () => {
    mockFetch([{ path: `${base}/improvements`, body: { items: [improvement()] } }, ...routes()]);
    renderWithProviders(<OverviewPage />, { company: company() });
    const block = await screen.findByTestId("ways-to-do-better");
    expect(within(block).getByRole("heading", { name: "Ways to do better" })).toBeInTheDocument();
    expect(within(block).getByRole("link", { name: /Search Console/ })).toHaveAttribute("href", "/c/acme/tasks/MEDA-410");
    expect(screen.getByText("Waiting on you").parentElement).toHaveTextContent("1");
  });

  it("shows tile skeletons while loading", () => {
    pendingFetch();
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getAllByTestId("card-skeleton").length).toBeGreaterThanOrEqual(4);
  });

  /** P9 W3: the first thing on the dashboard is the company moving. */
  it("opens with the latest runs: who, on what, and when, live first, with how many more there were", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    const strip = await screen.findByRole("list", { name: "Agents" });
    const tiles = within(strip).getAllByRole("link");
    expect(tiles).toHaveLength(2);
    expect(tiles[0]).toHaveAccessibleName("Wren Ito ran ACME-1");
    expect(tiles[0]).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    expect(tiles[0]).toHaveTextContent(/Working for 4\ds/);
    expect(within(tiles[0] as HTMLElement).getByRole("img", { name: "Wren Ito" })).toHaveAttribute("data-identity-palette");
    expect(tiles[1]).toHaveTextContent(/Finished/);
    // P22: the link counts every run this week: the 2 tiles and the 7 more.
    expect(screen.getByRole("link", { name: "9 runs this week" })).toHaveAttribute("href", "/c/acme/audit?tab=runs");
  });

  /** Task 3.2: the overview shows every team, so a tile names the agent's team after its role. */
  it("names each agent in the strip by its role, with its team when there is more than one team", async () => {
    const roles = [
      { id: ids.cmo, name: "Analyst" },
      { id: ids.writer, name: "Writer" },
    ];
    const data = { ...overview(), recentRuns: roles.map((role, index) => liveRunItem({ run: { ...liveRunItem().run, id: index === 0 ? ids.run1 : ids.run2 }, agent: { id: role.id, name: role.name, slug: role.name.toLowerCase() } })) };
    const people = { path: `${base}/agents`, body: { items: roles.map((role) => agent({ id: role.id, name: role.name, title: role.name })) } };
    const teams = (count: number) => ({ path: `${base}/teams`, body: { items: [team({ id: teamIds.video, name: "Battlecards", agentIds: [ids.cmo, ids.writer] }), team({ id: teamIds.marketing, name: "Run social media", slug: "run-social-media-team", agentIds: [] })].slice(0, count) } });

    mockFetch([people, teams(1), ...routes(data)]);
    const first = renderWithProviders(<OverviewPage />, { company: company() });
    let strip = await screen.findByRole("list", { name: "Agents" });
    expect(within(strip).getByText("Analyst")).toBeInTheDocument();
    expect(within(strip).getByText("Writer")).toBeInTheDocument();
    first.unmount();

    mockFetch([people, teams(2), ...routes(data)]);
    renderWithProviders(<OverviewPage />, { company: company() });
    strip = await screen.findByRole("list", { name: "Agents" });
    expect(await within(strip).findByText("Analyst · Battlecards")).toBeInTheDocument();
    expect(within(strip).getByText("Writer · Battlecards")).toBeInTheDocument();
  });

  it("renders four tiles with the line under each that says what the number is made of", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("Agents enabled")).toBeInTheDocument();
    // Scoped to its own tile: "Work in hand" now also reads 2, and a bare title lookup matches both.
    expect(within(screen.getByText("Agents enabled").closest("div")!.parentElement!).getByTitle("2")).toHaveTextContent("2"); // active 2 + paused 0
    expect(screen.getByText("1 running, 0 paused, 0 in error")).toBeInTheDocument();
    /*
     * Work in hand counts every state where work is live, not `in_progress` alone.
     *
     * The tile read "Tasks in progress 0" while four agent cards directly above it said "Finished now".
     * Work sitting in review is work, and on a company here most of it is.
     */
    expect(screen.getByText("Work in hand")).toBeInTheDocument();
    expect(screen.getByText("1 running, 1 in review, 0 blocked")).toBeInTheDocument();
    expect(screen.getByText("Month spend")).toBeInTheDocument();
    expect(screen.getByText("$12.34")).toBeInTheDocument();
    expect(screen.getByText("No monthly budget set")).toBeInTheDocument();
    expect(screen.getByText("Waiting on you")).toBeInTheDocument();
    expect(screen.getByText("Work items and questions")).toBeInTheDocument();
  });

  it("names the budget when the company has one", async () => {
    mockFetch(routes(overview({ budgetMonthCents: 50_000 })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("of $500.00 budget")).toBeInTheDocument();
  });

  /** An explicit age: the window follows the company's own, so a fixture dated last week would drift with the clock. */
  it("draws three fourteen-day charts from the series", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company({ createdAt: "2026-01-01T00:00:00.000Z" }) });
    const charts = await screen.findByTestId("overview-charts");
    expect(within(charts).getByRole("img", { name: "Run activity" })).toBeInTheDocument();
    expect(within(charts).getByRole("img", { name: "Tasks by status" })).toBeInTheDocument();
    expect(within(charts).getByRole("img", { name: "Success rate" })).toBeInTheDocument();
    expect(within(charts).getAllByText("10/21").length).toBeGreaterThan(0);
  });

  it("puts the activity feed beside the tasks that moved last, each row with its mark and a relative time", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    const feed = await screen.findByRole("list", { name: "Recent activity" });
    const rows = within(feed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(await within(rows[0] as HTMLElement).findByText("Local Operator")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText("commented")).toBeInTheDocument();
    expect((rows[0] as HTMLElement).querySelector("time")).not.toBeNull();
    const tasks = await screen.findByRole("list", { name: "Tasks" });
    expect(within(tasks).getByRole("link", { name: /ACME-1/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  /** P26: ten rows of "Writer commented" read as noise. Consecutive rows of one kind on one task fold into one. */
  it("folds consecutive comments by one agent on one task into one row", async () => {
    const comment = (n: number) => ({ activity: activity({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${n}`, actor: { kind: "agent", id: ids.writer }, kind: "commented", data: {}, createdAt: `2026-10-18T12:0${n}:00.000Z` }), task: taskSummary(task()) });
    mockFetch(routes(overview({ recentActivity: [comment(4), comment(3), comment(2), comment(1), { activity: activity(), task: taskSummary(task()) }] })));
    renderWithProviders(<OverviewPage />, { company: company() });
    const feed = await screen.findByRole("list", { name: "Recent activity" });
    const rows = within(feed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    await waitFor(() => expect(rows[0]).toHaveTextContent(/Wren Ito · 4 comments on/));
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  it("offers Hire agent and Create task from the empty feed and opens each dialog in place", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(overview({ recentActivity: [], recentRuns: [], moreRuns: 0 }))]);
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Agents" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    expect(await screen.findByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Create task" }));
    expect(await screen.findByRole("dialog", { name: "Create task" })).toBeInTheDocument();
  });

  it("says the charts could not be loaded without taking the rest of the page down", async () => {
    mockFetch(routes().filter((route) => route.path !== `${base}/overview/series?days=14`));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("Agents enabled")).toBeInTheDocument();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  /**
   * A fortnight wide on a company two hours old.
   *
   * All three charts asked for fourteen days whatever the company's age, so a new one drew a single bar hard
   * against the right edge under a line reading "Last 14 days".
   */
  it("asks for no more history than the company has, and says so", async () => {
    const hoursOld = new Date(Date.now() - 3 * 3_600_000).toISOString();
    mockFetch([{ path: `${base}/overview/series?days=1`, body: overviewSeries() }, ...routes()]);
    renderWithProviders(<OverviewPage />, { company: company({ createdAt: hoursOld }) });
    // Run activity and success rate share one line. The tasks chart counts what was created, so it says so.
    expect(await screen.findAllByText("Since this organization started")).toHaveLength(2);
    expect(screen.getByText("Created since this organization started, by where they are now")).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/overview/series?days=1"), expect.anything()));
  });

  /** P25: one day drew one solid block per chart, and the success rate was a full green rectangle. */
  it("draws no chart with fewer than three days, and says the totals in one line", async () => {
    const hoursOld = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const oneDay = { days: [overviewSeries().days[2]!] };
    mockFetch([{ path: `${base}/overview/series?days=1`, body: oneDay }, ...routes()]);
    renderWithProviders(<OverviewPage />, { company: company({ createdAt: hoursOld }) });
    const totals = await screen.findByTestId("overview-totals");
    expect(totals).toHaveTextContent("5 runs and 3 tasks created since this organization started. 100% of finished runs succeeded.");
    expect(screen.queryByTestId("overview-charts")).toBeNull();
  });

  /** P25: a day with no finished run has no success rate. It draws a gap, and a day at 0% draws a line. */
  it("draws a gap for a day with no finished run, and a line for a day at zero", async () => {
    const [first, second, third] = overviewSeries().days;
    const days = [first!, second!, { ...third!, runs: { completed: 0, failed: 2, cancelled: 0 }, successRate: 0 }];
    mockFetch([...routes().filter((route) => route.path !== `${base}/overview/series?days=14`), { path: `${base}/overview/series?days=14`, body: { days } }]);
    renderWithProviders(<OverviewPage />, { company: company({ createdAt: "2026-01-01T00:00:00.000Z" }) });
    const chart = await screen.findByRole("img", { name: "Success rate" });
    const bars = chart.querySelectorAll("g");
    expect(bars[1]?.querySelector("title")).toHaveTextContent("10/22: No finished runs");
    expect(bars[1]?.querySelector("rect")).toBeNull();
    expect(bars[2]?.querySelector("title")).toHaveTextContent("10/23: Success rate 0%");
    expect(bars[2]?.querySelector("rect")).not.toBeNull();
  });

  /**
   * "Month spend $70.16 of $2,500.00" counted 26 Claude runs and silently left out 153 Codex ones, so a
   * Codex-only company could never reach its cap and the tile read as a full account of the month.
   */
  it("says how many of the month's runs the spend figure does not include, and drops the budget line to do it", async () => {
    mockFetch(routes(overview({ spendMonthCents: 7016, budgetMonthCents: 250000, unpricedRunsMonth: 153 })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("153 runs this month are not in this figure")).toBeInTheDocument();
    expect(screen.queryByText(/of .2,500.00/)).toBeNull();
  });

  it("says nothing extra when everything this month could be priced", async () => {
    mockFetch(routes(overview({ spendMonthCents: 7016, budgetMonthCents: 250000, unpricedRunsMonth: 0 })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText(/of .2,500.00/)).toBeInTheDocument();
    expect(screen.queryByText(/not in this figure/)).toBeNull();
  });

  /**
   * A tile reading $0.00 beside a working company looks broken. It is not: a plan the Boss already bought paid
   * for those runs, and the tile says so and says how many.
   */
  it("says what the subscription covered instead of reading zero for no reason", async () => {
    mockFetch(routes(overview({ spendMonthCents: 0, includedRunsMonth: 565, unpricedRunsMonth: 0, budgetMonthCents: 250000 })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("565 runs included in your plan")).toBeInTheDocument();
  });

  /** The unpriced count comes first: a figure that leaves runs out is the more urgent fact. */
  it("warns about unpriced runs before it names the plan", async () => {
    mockFetch(routes(overview({ spendMonthCents: 0, includedRunsMonth: 565, unpricedRunsMonth: 4, budgetMonthCents: 250000 })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("4 runs this month are not in this figure")).toBeInTheDocument();
    expect(screen.queryByText(/included in your plan/)).toBeNull();
  });
});
