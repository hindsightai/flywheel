import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me, profile } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { rememberRecentTask, resetRecentTasksCache } from "@/lib/recent-tasks";
import { usePaletteOpen } from "@/lib/palette-store";
import { businessFunction, oneOfEach, sreFunction, team, teamRoutes, withTrait } from "@/components/teams/test-fixtures";
import { workProductDetail, workProductIds, workProductItem } from "@/components/work-products/test-fixtures";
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

  it("draws Search, Home, Waiting on you, the teams with their rows, Add a team and Settings, in that order", async () => {
    renderSidebar("/c/acme/overview");
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    const links = within(nav()).getAllByRole("link").map((link) => link.getAttribute("href"));
    // One team, so it is open: its rows sit between its name and Add a team.
    expect(links).toEqual([
      "/c/acme/overview",
      "/c/acme/waiting",
      "/c/acme/teams/video-production",
      "/c/acme/teams/video-production",
      "/c/acme/teams/video-production/work",
      "/c/acme/teams/video-production/board",
      "/c/acme/teams/video-production/published",
      "/c/acme/f/generated-genius-ai",
      "/catalog/acme",
      "/c/acme/settings",
    ]);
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

  it("draws each team with a status dot, and closes and opens it with the caret", async () => {
    renderSidebar("/c/acme/overview");
    const row = await within(nav()).findByRole("link", { name: "Video Production" });
    expect(row.querySelector("[aria-hidden]")).toHaveClass("rounded-full");
    const user = userEvent.setup();
    await user.click(within(nav()).getByRole("button", { name: "Close Video Production" }));
    for (const gone of ["Dashboard", "Work", "Task Board", "Published work", "Generated Genius AI"]) {
      expect(within(nav()).queryByRole("link", { name: new RegExp(gone) })).toBeNull();
    }
    await user.click(within(nav()).getByRole("button", { name: "Open Video Production" }));
    expect(within(nav()).getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  });

  it("opens only the team the page is inside when there are several teams", async () => {
    mockFetch(routes({ teams: [team(), team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99", name: "Support", slug: "support", agentIds: [] })] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production/board";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: /Task Board/ })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("button", { name: "Close Video Production" })).toHaveAttribute("aria-expanded", "true");
    expect(within(nav()).getByRole("button", { name: "Open Support" })).toHaveAttribute("aria-expanded", "false");
    expect(within(nav()).getAllByRole("link", { name: "Dashboard" })).toHaveLength(1);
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

describe("Sidebar, the rows under a team", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("keeps the whole rail inside a team: Search, Home, the organization queue, the teams and Settings", async () => {
    // The Published work row counts the team's sent-out work products of PRODUCES types.
    renderSidebar("/c/acme/teams/video-production", { workProducts: [workProductItem({ sentOutAt: "2026-10-29T09:00:00.000Z" })] });
    expect(await within(nav()).findByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/c/acme/overview");
    // One queue row, the organization's. The team has no row for it.
    expect(within(nav()).getAllByRole("link", { name: /Waiting on you/ })).toHaveLength(1);
    expect(within(nav()).getByRole("link", { name: /Waiting on you/ })).toHaveAttribute("href", "/c/acme/waiting");
    await waitFor(() => expect(within(nav()).getByRole("link", { name: /Published work/ })).toHaveTextContent("Published work1"));
    expect(within(nav()).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/c/acme/settings");
    expect(within(nav()).getByRole("link", { name: "Add a team" })).toBeInTheDocument();
    // No back row, no Plan row, no agents and no labels inside the team.
    for (const gone of ["All teams", "Plan", "Casey Morgan"]) expect(within(nav()).queryByRole("link", { name: gone })).toBeNull();
    for (const gone of ["Business functions", "Agents"]) expect(within(nav()).queryByText(gone)).toBeNull();
  });

  /** Spec 2026-11-03, section 4: the Work row counts the team's open work products. */
  it("counts the open work products beside Work", async () => {
    mockFetch([
      { path: new RegExp(`^${api(`/companies/${ids.company}/work-products`)}\\?open=true`), body: { items: [workProductItem(), workProductItem({ id: workProductIds.second })] } },
      ...routes(),
    ]);
    globalThis.__hosTestPathname = "/c/acme/teams/video-production/work";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const row = await within(nav()).findByRole("link", { name: /^Work/ });
    expect(row).toHaveAttribute("href", "/c/acme/teams/video-production/work");
    expect(row).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(row).toHaveTextContent("Work2"));
  });

  /** Spec 2026-11-03: a work product's page sits under no team path. Its function names the team the rail opens. */
  it("opens the team of the work product on its page", async () => {
    renderSidebar(`/c/acme/work/${workProductIds.first}`, { teams: [team(), team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", slug: "other-team", name: "Other team", agentIds: [] })], workProductDetails: [workProductDetail()] });
    expect(await within(nav()).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    expect(await within(nav()).findByRole("link", { name: /^Work/ })).toHaveAttribute("href", "/c/acme/teams/video-production/work");
    expect(within(nav()).getByRole("button", { name: "Close Video Production" })).toBeInTheDocument();
    expect(within(nav()).getByRole("button", { name: "Open Other team" })).toBeInTheDocument();
  });

  it("counts the open tasks beside Task Board", async () => {
    renderSidebar("/c/acme/teams/video-production/board");
    const row = await within(nav()).findByRole("link", { name: /Task Board/ });
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row.textContent).toMatch(/^Task Board\d*$/);
  });

  it("marks the function row on the function's plan page", async () => {
    renderSidebar("/c/acme/f/generated-genius-ai/plan");
    expect(await within(nav()).findByRole("link", { name: "Generated Genius AI" })).toHaveAttribute("aria-current", "page");
  });

  it("lists every function of the team under it", async () => {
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
    expect(await within(nav()).findByRole("link", { name: "Keep the site up" })).toBeInTheDocument();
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
    expect(await within(nav()).findByRole("link", { name: "Generated Genius AI" })).toBeInTheDocument();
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

  it("is the icon rail inside a team too: the team is one icon, marked", async () => {
    window.localStorage.setItem("hos-sidebar", "collapsed");
    renderSidebar("/c/acme/teams/video-production");
    await waitFor(() => expect(within(nav()).getByRole("link", { name: "Video Production" })).toBeInTheDocument());
    expect(within(nav()).getAllByRole("link").map((link) => link.getAttribute("title"))).toEqual(["Home", "Waiting on you", "Video Production", "Settings"]);
    expect(within(nav()).getByRole("link", { name: "Video Production" }).className).toContain("bg-accent");
  });
});
