import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, company, ids, liveRunItem, me, profile, retiredAgent, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { rememberRecentTask, resetRecentTasksCache } from "@/lib/recent-tasks";
import { usePaletteOpen } from "@/lib/palette-store";
import { businessFunction, oneOfEach, sreFunction, team, teamRoutes, withTrait } from "@/components/teams/test-fixtures";
import { ShellProvider } from "./shell-context";
import { Sidebar } from "./sidebar";

function PaletteState() {
  return <output data-testid="palette-open">{String(usePaletteOpen())}</output>;
}

/** The runs that work now. The rail polls this, so a test that changes it sees the rail change. */
const livePath = api(`/companies/${ids.company}/runs/live`);

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}, live: MockRoute["body"] = { items: [] }): MockRoute[] => [
  { path: api("/companies"), body: { items: [company()] } },
  { path: livePath, body: live },
  { path: api("/me"), body: me() },
  { path: api("/me/profile"), body: profile() },
  { path: api(`/companies/${company().id}/plugins`), body: { items: [] } },
  ...teamRoutes(extra),
];

const renderSidebar = (pathname: string, extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  globalThis.__hosTestPathname = pathname;
  return renderWithProviders(
    <ShellProvider>
      <Sidebar slug="acme" />
      <PaletteState />
    </ShellProvider>,
    { company: company() },
  );
};

/** The functions route, answered with these functions in place of the default one. */
const withFunctions = (...items: ReturnType<typeof businessFunction>[]) => [
  ...routes().filter((route) => route.path !== api(`/companies/${company().id}/business-functions`)),
  { path: api(`/companies/${company().id}/business-functions`), body: { items } },
];

const nav = () => screen.getByRole("navigation", { name: "Navigation" });

describe("Sidebar, the top-level menu", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("draws Search, Home, Waiting on you, the teams by name, Add a team and Settings, in that order", async () => {
    renderSidebar("/c/acme/overview");
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    const links = within(nav()).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(["/c/acme/overview", "/c/acme/waiting", "/c/acme/teams/video-production", "/catalog/acme", "/c/acme/settings"]);
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(nav()).getByText("Teams")).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });

  it("has no New task row, and ⌘⇧N opens nothing", async () => {
    renderSidebar("/c/acme/overview");
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
    await userEvent.setup().keyboard("{Meta>}{Shift>}n{/Shift}{/Meta}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each team by name with a status dot, and draws no rows or functions under it", async () => {
    renderSidebar("/c/acme/overview");
    const row = await within(nav()).findByRole("link", { name: "Video Production" });
    expect(row.querySelector("[aria-hidden]")).toHaveClass("rounded-full");
    for (const gone of ["Dashboard", "Task Board", "Published work", "Routines", "Generated Genius AI"]) {
      expect(within(nav()).queryByRole("link", { name: new RegExp(gone) })).toBeNull();
    }
    expect(within(nav()).queryByText("Business functions")).toBeNull();
  });

  it("leaves Agents, Connectors, Audit, the plugin pages and Recent tasks out of the rail", async () => {
    rememberRecentTask(company().id, { identifier: "ACME-1", title: "Write the script" });
    renderSidebar("/c/acme/overview");
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    for (const gone of ["Agents", "Connectors", "Audit", "Write the script"]) expect(within(nav()).queryByRole("link", { name: gone })).toBeNull();
    for (const gone of ["Organization", "Recent tasks"]) expect(within(nav()).queryByText(gone)).toBeNull();
    expect(screen.queryByTestId("recent-tasks")).toBeNull();
    expect(screen.queryByTestId("plugin-nav")).toBeNull();
  });

  it("counts what the person owes beside Waiting on you", async () => {
    renderSidebar("/c/acme/overview");
    const row = within(nav()).getByRole("link", { name: /Waiting on you/ });
    expect(row).toHaveAttribute("href", "/c/acme/waiting");
    expect(await within(row).findByText("1")).toBeInTheDocument();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", async () => {
    renderSidebar("/c/acme/overview", oneOfEach());
    expect(await within(within(nav()).getByRole("link", { name: /Waiting on you/ })).findByText("2")).toBeInTheDocument();
  });

  it("opens the palette from Search", async () => {
    renderSidebar("/c/acme/overview");
    await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByTestId("palette-open")).toHaveTextContent("true");
  });

  it("is the icon rail when collapsed: Search, Home, Waiting on you, one icon per team, Settings", async () => {
    window.localStorage.setItem("hos-sidebar", "collapsed");
    renderSidebar("/c/acme/overview");
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toHaveAttribute("title", "Video Production");
    expect(within(nav()).getAllByRole("link").map((link) => link.getAttribute("title"))).toEqual(["Home", "Waiting on you", "Video Production", "Settings"]);
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(nav().parentElement).toHaveClass("w-14");
  });
});

describe("Sidebar, the team menu", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("shows only the team menu inside a team: back, the name, four rows with counts, the plan, the agents, Settings", async () => {
    renderSidebar("/c/acme/teams/video-production");
    expect(await within(nav()).findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: "Video Production" })).toBeNull();
    expect(await within(nav()).findByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
    const links = within(nav()).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual([
      "/c/acme/overview",
      "/c/acme/teams/video-production",
      "/c/acme/teams/video-production/waiting",
      "/c/acme/teams/video-production/board",
      "/c/acme/teams/video-production/published",
      "/c/acme/f/generated-genius-ai/plan",
      `/c/acme/teams/video-production/agents/${ids.cmo}/overview`,
      "/c/acme/teams/video-production/settings",
    ]);
    expect(within(nav()).getByRole("link", { name: "All teams" })).toHaveAttribute("href", "/c/acme/overview");
    expect(within(nav()).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    // One word for the queue in both menus.
    expect(within(nav()).getByRole("link", { name: /Waiting on you/ })).toHaveTextContent("Waiting on you1");
    expect(within(nav()).queryByText(/Waiting on a person/)).toBeNull();
    expect(within(nav()).getByRole("link", { name: /Published work/ })).toHaveTextContent("Published work1");
    // One function: the plan is one row, and no label lists the one function again.
    expect(within(nav()).getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai/plan");
    expect(within(nav()).queryByText("Business functions")).toBeNull();
    expect(within(nav()).getByText("Agents")).toBeInTheDocument();
    // The top-level menu is gone: no Search, no Home, no TEAMS list, no organization queue.
    expect(within(nav()).queryByRole("button", { name: "Search" })).toBeNull();
    expect(within(nav()).queryByText("Teams")).toBeNull();
    expect(within(nav()).getByRole("link", { name: /Waiting on you/ })).toHaveAttribute("href", "/c/acme/teams/video-production/waiting");
    expect(within(nav()).queryByRole("link", { name: "Add a team" })).toBeNull();
    expect(within(nav()).queryByRole("link", { name: "Routines" })).toBeNull();
  });

  it("counts the open tasks beside Task Board", async () => {
    renderSidebar("/c/acme/teams/video-production/board");
    const row = await within(nav()).findByRole("link", { name: /Task Board/ });
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row.textContent).toMatch(/^Task Board\d*$/);
  });

  it("shows its team's menu on the plan page, with Plan marked", async () => {
    renderSidebar("/c/acme/f/generated-genius-ai/plan");
    expect(await within(nav()).findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Plan" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings");
    expect(within(nav()).queryByText("Teams")).toBeNull();
  });

  it("marks Settings on the team settings page", async () => {
    renderSidebar("/c/acme/teams/video-production/settings");
    expect(await within(nav()).findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  });

  /** With several functions, each function row opens its function page, which leads with the plan. One Plan row would name one of them. */
  it("lists the functions under Business functions, and draws no Plan row, when the team has more than one", async () => {
    mockFetch(withFunctions(businessFunction(), sreFunction()));
    globalThis.__hosTestPathname = "/c/acme/f/keep-the-site-up";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Keep the site up" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: "Generated Genius AI" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    expect(within(nav()).getByText("Business functions")).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: "Plan" })).toBeNull();
  });

  /** Spec section 3: a function that was never going to fill a gallery gets no row for one. */
  it("drops Published work when no function in the team declares a deliverable type", async () => {
    mockFetch(withFunctions(sreFunction()));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Plan" })).toHaveAttribute("href", "/c/acme/f/keep-the-site-up/plan");
    expect(within(nav()).queryByRole("link", { name: /Published work/ })).toBeNull();
  });

  /**
   * Task 2.3: the menu hides a page the traits say is absent.
   *
   * The function still declares a short video type, so only `reviewableOutput` can take the row away.
   */
  it("drops Published work when the function reviews no output", async () => {
    const reviewsNothing = withTrait(businessFunction(), "reviewableOutput", false);
    mockFetch(withFunctions(reviewsNothing));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Plan" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: /Published work/ })).toBeNull();
    // The type still leaves the organization, so the trait is the only reason the row is gone.
    expect(reviewsNothing.deliverableTypes.some((type) => type.isDeliverable)).toBe(true);
  });

  it("marks a paused function", async () => {
    mockFetch(withFunctions(businessFunction({ status: "paused" }), sreFunction()));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: /Generated Genius AI/ })).toHaveTextContent("paused");
  });

  /** D14: "Video Production" over "Video Production Shorts" read the team's name twice. The row keeps the rest. */
  it("drops the team's words from a function named after it", async () => {
    mockFetch(withFunctions(businessFunction({ name: "Video Production Shorts" }), sreFunction()));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Shorts" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    expect(within(nav()).queryByRole("link", { name: "Video Production Shorts" })).toBeNull();
    expect(within(nav()).getByRole("link", { name: "Keep the site up" })).toBeInTheDocument();
  });

  /** The team's words end at a space. Team "Video" over "Videos weekly" once rendered "s weekly". */
  it("drops only a whole word of the team's name from a function row", async () => {
    mockFetch([
      ...routes().filter((route) => !route.path.toString().includes("/teams") && !route.path.toString().includes("/business-functions")),
      ...teamRoutes({ teams: [team({ name: "Video" })], functions: [businessFunction({ name: "Videos weekly" }), sreFunction()] }).filter(
        (route) => route.path.toString().includes("/teams") || route.path.toString().includes("/business-functions"),
      ),
    ]);
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Videos weekly" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: "s weekly" })).toBeNull();
  });

  it("is the icon rail when collapsed: back, the four rows, the plan, Settings", async () => {
    window.localStorage.setItem("hos-sidebar", "collapsed");
    renderSidebar("/c/acme/teams/video-production");
    await waitFor(() => expect(within(nav()).getByRole("link", { name: "Plan" })).toBeInTheDocument());
    expect(within(nav()).getAllByRole("link").map((link) => link.getAttribute("title"))).toEqual(["All teams", "Dashboard", "Waiting on you", "Task Board", "Published work", "Plan", "Settings"]);
    expect(within(nav()).queryByRole("heading")).toBeNull();
  });
});

describe("Sidebar, the agents in the team menu", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  const renderTeam = (agents: ReturnType<typeof agent>[], live: MockRoute["body"]) => {
    mockFetch(routes({ teams: [team({ agentIds: agents.map((one) => one.id) })], agents, functions: [businessFunction(), sreFunction()] }, live));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    return renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
  };

  const working = (id: string, name: string) => ({ items: [liveRunItem({ agent: { id, name, slug: name.toLowerCase() } })] });

  it("lists the team's agents under one Agents label, after the rows of work and before the functions", async () => {
    renderTeam([agent(), writer()], { items: [] });
    const row = await within(nav()).findByRole("link", { name: "Wren Ito" });
    expect(row).toHaveAttribute("href", `/c/acme/teams/video-production/agents/${ids.writer}/overview`);
    const labels = within(nav())
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(labels.indexOf("Casey Morgan")).toBeGreaterThan(labels.findIndex((label) => label?.startsWith("Published work")));
    expect(labels.indexOf("Wren Ito")).toBe(labels.indexOf("Casey Morgan") + 1);
    expect(labels.indexOf("Generated Genius AI")).toBeGreaterThan(labels.indexOf("Wren Ito"));
    // One flat group: the agent rows use the same row as the function rows.
    expect(row.className).toBe(within(nav()).getByRole("link", { name: "Generated Genius AI" }).className);
  });

  it("keeps the team menu on an agent page inside the team, with the agent's row active", async () => {
    mockFetch(routes({ agents: [agent(), writer()], teams: [team({ agentIds: [ids.cmo, ids.writer] })] }));
    globalThis.__hosTestPathname = `/c/acme/teams/video-production/agents/${ids.writer}/charter`;
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(await within(nav()).findByRole("link", { name: "Wren Ito" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: "Casey Morgan" })).not.toHaveAttribute("aria-current");
    expect(within(nav()).getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
  });

  it("leaves out an agent that is retired", async () => {
    renderTeam([agent(), retiredAgent()], { items: [] });
    expect(await within(nav()).findByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: /Old Hand/ })).toBeNull();
  });

  it("shows a dot beside an agent while it has a running run, and none beside an idle one", async () => {
    renderTeam([agent(), writer()], working(ids.writer, "Wren Ito"));
    expect(await within(nav()).findByRole("link", { name: "Wren Ito, working now" })).toBeInTheDocument();
    expect(within(nav()).getByRole("img", { name: "working now" })).toHaveClass("rounded-full");
    expect(within(nav()).getByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
    expect(within(nav()).getAllByRole("img", { name: "working now" })).toHaveLength(1);
  });

  it("shows the dot when a run starts, without a reload", async () => {
    jest.useFakeTimers({ advanceTimers: true });
    let live: { items: ReturnType<typeof liveRunItem>[] } = { items: [] };
    renderTeam([agent()], () => live);
    expect(await within(nav()).findByRole("link", { name: "Casey Morgan" })).toBeInTheDocument();
    live = working(ids.cmo, "Casey Morgan");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(16_000);
    });
    expect(await within(nav()).findByRole("link", { name: "Casey Morgan, working now" })).toBeInTheDocument();
  });

  it("draws no agents in the icon rail", async () => {
    window.localStorage.setItem("hos-sidebar", "collapsed");
    renderTeam([agent()], working(ids.cmo, "Casey Morgan"));
    await waitFor(() => expect(within(nav()).getByRole("link", { name: "Published work" })).toBeInTheDocument());
    expect(within(nav()).queryByRole("link", { name: /Casey Morgan/ })).toBeNull();
  });
});
