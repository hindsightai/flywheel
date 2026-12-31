import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, company, ids, liveRunItem, me, profile, taskDetail } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { rememberRecentTask, resetRecentTasksCache } from "@/lib/recent-tasks";
import { usePaletteOpen } from "@/lib/palette-store";
import { businessFunction, deliverable, sreFunction, team, teamRoutes, waitingGroup, waitingQuestion, withTrait } from "@/components/teams/test-fixtures";
import { workProductDetail, workProductIds, publishedOutcome, workProductItem } from "@/components/work-products/test-fixtures";
import { ShellProvider } from "../../../src/components/shell/shell-context";
import { Sidebar } from "../../../src/components/shell/sidebar";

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
  ...(extra.tasks ?? []).map(item => ({ path: api(`/companies/${ids.company}/tasks/by-identifier/${item.identifier}`), body: taskDetail(item) })),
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

/** The switcher, which names the team the rail shows. */
const changeTeam = (name: string) => new RegExp(`^Change team\\. Now showing ${name} in Acme Video`);

const twoTeams = [team(), team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99", name: "Support", slug: "support", agentIds: [] })];

describe("Sidebar, the top-level menu", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("shows grouped counts for a custom team without fetching task or work-product lists", async () => {
    const support = twoTeams[1]!;
    mockFetch([
      { path: api(`/companies/${ids.company}/teams/work-counts`), body: {
        items: [{ teamId: support.id, boardCount: 518, workCount: 527, publishedCount: 0 }],
      } },
      ...routes({ teams: twoTeams }),
    ]);
    globalThis.__hosTestPathname = "/c/acme/teams/support";
    renderWithProviders(<Sidebar slug="acme" />, { company: company() });
    expect(await within(nav()).findByRole("link", { name: /^Tasks\s*, 518 items$/ })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: /^Work in progress\s*, 527 items$/ })).toBeInTheDocument();
    const urls = jest.mocked(global.fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter(url => /\/(tasks|work-products)(?:\?|$)/.test(url))).toEqual([]);
  });

  it("marks the team's lead in the rail, and in the row's accessible name", async () => {
    renderSidebar("/c/acme/overview", { teams: [team({ leadAgentId: ids.cmo })] });
    expect(await within(nav()).findByRole("link", { name: /^Casey Morgan, lead, idle/ })).toHaveTextContent("Lead");
  });

  it("draws the switcher, Search, Home, Inbox, then the team's rows, in that order", async () => {
    renderSidebar("/c/acme/overview");
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
    await within(nav()).findByRole("link", { name: /^Casey Morgan, idle/ });
    const links = within(nav()).getAllByRole("link").map((link) => link.getAttribute("href"));
    // Home opens the team's dashboard, so the team has no Dashboard row of its own.
    expect(links).toEqual([
      "/c/acme/teams/video-production",
      "/c/acme/inbox?team=video-production",
      "/c/acme/teams/video-production/work",
      "/c/acme/teams/video-production/board",
      "/c/acme/teams/video-production/published",
      "/c/acme/f/example-channel",
      `/c/acme/teams/video-production/agents/${ids.cmo}`,
      "/c/acme/teams/video-production/settings",
    ]);
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(nav()).getByText("Business functions")).toBeInTheDocument();
    expect(within(nav()).getByText("Agents")).toBeInTheDocument();
    // The organization overview is not Home, so Home is not marked there.
    expect(within(nav()).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(within(nav()).queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });

  it("has no New task row, and ⌘⇧N opens nothing", async () => {
    renderSidebar("/c/acme/overview");
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
    await userEvent.setup().keyboard("{Meta>}{Shift>}n{/Shift}{/Meta}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each team with a status dot in the switcher, then Add a team, then Create an organization", async () => {
    renderSidebar("/c/acme/overview", { teams: twoTeams });
    await userEvent.setup().click(await screen.findByRole("button", { name: changeTeam("Video Production") }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.getAttribute("href"))).toEqual(["/c/acme/teams/video-production", "/c/acme/teams/support", "/catalog/acme", null]);
    expect(items[3]).toHaveTextContent("Create an organization");
    expect(items[0]).toHaveTextContent("Video Production");
    expect(items[0]!.querySelector("[aria-hidden].rounded-full")).not.toBeNull();
    expect(items[2]).toHaveTextContent("Add a team");
  });

  it("shows only the team the page is inside when there are several teams", async () => {
    renderSidebar("/c/acme/teams/support", { teams: twoTeams });
    expect(await screen.findByRole("button", { name: changeTeam("Support") })).toBeInTheDocument();
    // Two teams: Home opens the shown team's dashboard, and the switcher keeps every team.
    await waitFor(() => expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/c/acme/teams/support"));
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: /Inbox/ })).toHaveAttribute("href", "/c/acme/inbox?team=support");
    expect(within(nav()).queryByRole("link", { name: "Video Production" })).toBeNull();
  });

  it("opens the organization overview from the organization's name, and marks it there", async () => {
    renderSidebar("/c/acme/overview", { teams: twoTeams });
    await screen.findByRole("button", { name: changeTeam("Video Production") });
    const overview = await screen.findByRole("link", { name: "Acme Video. Open the overview of every team" });
    expect(overview).toHaveAttribute("href", "/c/acme/overview");
    expect(overview).toHaveAttribute("aria-current", "page");
    // Home is the team's, so the overview does not mark it.
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(within(nav()).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("keeps Home on the team dashboard with one team, and marks it there", async () => {
    renderSidebar("/c/acme/teams/video-production");
    await screen.findByRole("button", { name: changeTeam("Video Production") });
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });

  it("shows the last team the person was inside on a page outside a team", async () => {
    window.localStorage.setItem("flywheel-last-team:acme", "support");
    renderSidebar("/c/acme/overview", { teams: twoTeams });
    expect(await screen.findByRole("button", { name: changeTeam("Support") })).toBeInTheDocument();
  });

  it("remembers the team the page is inside", async () => {
    renderSidebar("/c/acme/teams/support", { teams: twoTeams });
    await screen.findByRole("button", { name: changeTeam("Support") });
    expect(window.localStorage.getItem("flywheel-last-team:acme")).toBe("support");
  });

  it("shows the first team when the remembered team is gone", async () => {
    window.localStorage.setItem("flywheel-last-team:acme", "deleted-team");
    renderSidebar("/c/acme/overview", { teams: twoTeams });
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
  });

  it("offers Add a team in the rail when the organization has no team", async () => {
    renderSidebar("/c/acme/overview", { teams: [], functions: [] });
    expect(await within(nav()).findByRole("link", { name: "Add a team" })).toHaveAttribute("href", "/catalog/acme");
    expect(screen.queryByRole("button", { name: /Change team/ })).toBeNull();
    expect(within(nav()).queryByText("Agents")).toBeNull();
  });

  it("leaves Agents, Connectors, Audit, the plugin pages and Recent tasks out of the rail", async () => {
    rememberRecentTask(company().id, { identifier: "ACME-1", title: "Write the script" });
    renderSidebar("/c/acme/overview");
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
    for (const gone of ["Agents", "Connectors", "Audit", "Write the script"]) expect(within(nav()).queryByRole("link", { name: gone })).toBeNull();
    for (const gone of ["Organization", "Recent tasks"]) expect(within(nav()).queryByText(gone)).toBeNull();
    expect(screen.queryByTestId("recent-tasks")).toBeNull();
    expect(screen.queryByTestId("plugin-nav")).toBeNull();
  });

  it("writes the account menu's name and email in normal case", async () => {
    renderSidebar("/c/acme/overview");
    await userEvent.setup().click(await screen.findByRole("button", { name: /Account menu/ }));
    const menu = await screen.findByRole("menu");
    const header = within(menu).getByText("Local Operator").parentElement!;
    expect(header).toHaveClass("normal-case");
    expect(header.className).not.toMatch(/(^|\s)uppercase(\s|$)/);
  });

  it("says in words whether an agent of the team works now", async () => {
    renderSidebar("/c/acme/teams/video-production");
    const trigger = await screen.findByRole("button", { name: changeTeam("Video Production") });
    await waitFor(() => expect(trigger).toHaveAccessibleName(/No agent works now\.$/));
    expect(trigger).toHaveAttribute("title", expect.stringContaining("No agent works now"));
  });

  it("keeps Organization settings in the account menu and off the rail", async () => {
    renderSidebar("/c/acme/overview");
    await screen.findByRole("button", { name: changeTeam("Video Production") });
    expect(within(nav()).queryByRole("link", { name: "Organization settings" })).toBeNull();
    await userEvent.setup().click(await screen.findByRole("button", { name: /Account menu/ }));
    expect(await screen.findByRole("menuitem", { name: "Organization settings" })).toHaveAttribute("href", "/c/acme/settings");
  });

  it("counts an unread update and a read action request beside Inbox", async () => {
    renderSidebar("/c/acme/overview");
    const row = within(nav()).getByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(row).toHaveAttribute("href", "/c/acme/inbox?team=video-production"));
    await waitFor(() => expect(row).toHaveAccessibleName("Inbox, 2 unread or action-required messages"));
  });

  it("keeps a number on Inbox and a status dot on the team in the icon rail", async () => {
    window.localStorage.setItem("flywheel-sidebar", "collapsed");
    renderSidebar("/c/acme/overview");
    const row = within(nav()).getByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(row).toHaveAccessibleName("Inbox, 2 unread or action-required messages"));
    expect(within(row).getByText("2")).toHaveClass("text-warning-text");
    const trigger = await screen.findByRole("button", { name: changeTeam("Video Production") });
    expect(trigger.querySelector("[aria-hidden] > .rounded-full")).not.toBeNull();
  });

  it("fits the account control in the icon rail below 768px", async () => {
    renderSidebar("/c/acme/overview");
    const account = await screen.findByRole("button", { name: /Account menu/ });
    expect(await within(account).findByText("Local Operator")).toHaveClass("hidden", "md:block");
  });

  it("opens the palette from Search", async () => {
    renderSidebar("/c/acme/overview");
    await userEvent.setup().click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByTestId("palette-open")).toHaveTextContent("true");
  });

  it("is the icon rail when collapsed: the switcher, the organization rows, the team's rows, and no agents", async () => {
    window.localStorage.setItem("flywheel-sidebar", "collapsed");
    renderSidebar("/c/acme/overview");
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toHaveAttribute("title", "Video Production. No agent works now.");
    await within(nav()).findByRole("link", { name: "Example channel" });
    expect(within(nav()).getAllByRole("link").map((link) => link.getAttribute("title"))).toEqual([
      "Home",
      "Inbox",
      "Work in progress",
      "Tasks",
      "Published work",
      "Example channel",
      "Team settings",
    ]);
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(nav()).queryByText("Agents")).toBeNull();
    expect(nav().parentElement).toHaveClass("w-14");
  });
});

describe("Sidebar, what needs the person", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  const otherTeam = team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "Support", slug: "support", agentIds: [] });
  /** Two questions on Support, under no function. */
  const supportGroup = () =>
    waitingGroup({
      teamId: otherTeam.id,
      businessFunctionId: null,
      businessFunctionName: null,
      businessFunctionSlug: null,
      questions: [waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b72" }), waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b73" })],
    });

  it("keeps action counts off the team switcher and menu", async () => {
    renderSidebar("/c/acme/teams/video-production", { teams: [team(), otherTeam], groups: [waitingGroup()] });
    const trigger = await screen.findByRole("button", { name: /Change team/ });
    expect(within(trigger).queryByText("1")).toBeNull();
    await userEvent.setup().click(trigger);
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]).toHaveTextContent(/Video Production/);
    expect(items[0]).not.toHaveAccessibleName(/1 item/);
    // Nothing waits on Support, so its item carries no count.
    expect(items[1]).not.toHaveTextContent(/\d/);
  });

  it("scopes pending requests to the shown team", async () => {
    renderSidebar("/c/acme/teams/video-production", { teams: [team(), otherTeam], groups: [waitingGroup(), supportGroup()] });
    const row = within(nav()).getByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(row).toHaveAccessibleName("Inbox, 2 unread or action-required messages"));
    expect(row).toHaveAttribute("href", "/c/acme/inbox?team=video-production");
    expect(await screen.findByRole("button", { name: /Change team.*Video Production/ })).toBeInTheDocument();
  });

  it("keeps other teams accessible through the switcher without duplicate waiting badges", async () => {
    renderSidebar("/c/acme/teams/video-production", { teams: [team(), otherTeam], groups: [waitingGroup(), supportGroup()] });
    await userEvent.setup().click(await screen.findByRole("button", { name: /Change team/ }));
    expect(await screen.findByRole("menuitem", { name: /Support/ })).toHaveAttribute("href", "/c/acme/teams/support");
    expect(screen.queryByRole("list", { name: "Other teams with something waiting on you" })).toBeNull();
  });

  it("leaves another team's unread message out of Inbox even with a pending request", async () => {
    const signIn = waitingGroup({ teamId: null, businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, questions: [waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b72" })] });
    renderSidebar("/c/acme/teams/support", { teams: [team(), otherTeam], groups: [signIn] });
    const row = within(nav()).getByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(row).toHaveAttribute("href", "/c/acme/inbox?team=support"));
    expect(row).toHaveAccessibleName("Inbox");
  });

  it("distinguishes a provisional function from a command to create another team", async () => {
    const fn = businessFunction({ name: "New team 2", milestones: [{ key: "installed", reachedAt: "2026-12-20T00:00:00Z" }] });
    renderSidebar("/c/acme/teams/video-production", { teams: [team()], functions: [fn] });
    const link = await screen.findByRole("link", { name: "Function setup" });
    expect(link.getAttribute("href")).toContain(fn.slug);
    expect(link).not.toHaveAttribute("title", "New team 2");
  });

  it("marks a team working only while one of its agents has a running run", async () => {
    renderSidebar("/c/acme/teams/video-production", { teams: [team()], functions: [businessFunction({ status: "running" })] });
    const trigger = await screen.findByRole("button", { name: /Change team/ });
    await waitFor(() => expect(trigger.querySelector("[aria-hidden] > .rounded-full")).not.toBeNull());
    // The function runs, but no agent works now, so the dot is grey and agrees with the agent rows.
    expect(trigger.querySelector("[aria-hidden] > .rounded-full")).not.toHaveClass("bg-success");
  });

  it("marks the team green while one of its agents works now", async () => {
    mockFetch(routes({}, { items: [liveRunItem({ agent: { id: ids.cmo, name: "Casey Morgan", slug: "cmo" } })] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const trigger = await screen.findByRole("button", { name: /Change team/ });
    await waitFor(() => expect(trigger.querySelector("[aria-hidden] > .rounded-full")).toHaveClass("bg-success"));
  });

  it("shows the task's own team on a task page, and marks its Work row", async () => {
    window.localStorage.setItem("flywheel-last-team:acme", "support");
    renderSidebar("/c/acme/tasks/MEDA-387", { teams: [otherTeam, team()], tasks: [deliverable()] });
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: /^Work in progress/ })).toHaveAttribute("aria-current", "location");
  });

  it("marks the row the person came from on a task page", async () => {
    window.sessionStorage.setItem("flywheel-rail-origin:acme", "/c/acme/teams/video-production/board");
    renderSidebar("/c/acme/review/MEDA-387", { tasks: [deliverable()] });
    const board = await within(nav()).findByRole("link", { name: /^Tasks/ });
    await waitFor(() => expect(board).toHaveAttribute("aria-current", "location"));
    expect(within(nav()).getByRole("link", { name: /^Work in progress/ })).not.toHaveAttribute("aria-current");
  });

  it("marks Inbox when the person opened the task from it", async () => {
    window.sessionStorage.setItem("flywheel-rail-origin:acme", "/c/acme/inbox");
    renderSidebar("/c/acme/tasks/MEDA-387", { tasks: [deliverable()] });
    await waitFor(() => expect(within(nav()).getByRole("link", { name: /Inbox/ })).toHaveAttribute("aria-current", "location"));
  });

  it("remembers the rail row of the page as the origin", async () => {
    renderSidebar("/c/acme/teams/video-production/board");
    await within(nav()).findByRole("link", { name: /^Tasks/ });
    expect(window.sessionStorage.getItem("flywheel-rail-origin:acme")).toBe("/c/acme/teams/video-production/board");
  });
});

describe("Sidebar, the rows under a team", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("keeps the top rows inside a team: Search, Home and the team's queue", async () => {
    // The Published work row counts the team's sent-out work products of PRODUCES types.
    renderSidebar("/c/acme/teams/video-production", { workProducts: [workProductItem({ sentOutAt: "2026-10-29T09:00:00.000Z", outcome: publishedOutcome("2026-10-30T09:00:00.000Z") })] });
    await waitFor(() => expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page"));
    expect(within(nav()).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/c/acme/teams/video-production");
    // One queue row, the team's, at the top. The team's own rows leave it out.
    expect(within(nav()).getAllByRole("link", { name: /Inbox/ })).toHaveLength(1);
    expect(within(nav()).getByRole("link", { name: /Inbox/ })).toHaveAttribute("href", "/c/acme/inbox?team=video-production");
    await waitFor(() => expect(within(nav()).getByRole("link", { name: /Published work/ })).toHaveTextContent("Published work1"));
    expect(within(nav()).getByRole("link", { name: "Team settings" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings");
    // No back row and no Plan row inside the team.
    for (const gone of ["All teams", "Plan"]) expect(within(nav()).queryByRole("link", { name: gone })).toBeNull();
  });

  /** Spec 2026-11-03, section 4: the Work row counts the team's open work products. */
  it("counts the open work products beside Work", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/teams/work-counts`), body: { items: [{ teamId: team().id, boardCount: 0, workCount: 2, publishedCount: 0 }] } },
      ...routes(),
    ]);
    globalThis.__hosTestPathname = "/c/acme/teams/video-production/work";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const row = await within(nav()).findByRole("link", { name: /^Work in progress/ });
    expect(row).toHaveAttribute("href", "/c/acme/teams/video-production/work");
    expect(row).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(row).toHaveTextContent(/^Work in progress2/));
    // The count has its own words, so the name never reads "Work2".
    expect(row).toHaveAccessibleName(/^Work in progress\s*, 2 items$/);
  });

  /** Spec 2026-11-03: a work product's page sits under no team path. Its function names the team the rail shows. */
  it("shows the team of the work product on its page", async () => {
    window.localStorage.setItem("flywheel-last-team:acme", "other-team");
    renderSidebar(`/c/acme/work/${workProductIds.first}`, { teams: [team({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", slug: "other-team", name: "Other team", agentIds: [] }), team()], workProductDetails: [workProductDetail()] });
    expect(await screen.findByRole("button", { name: changeTeam("Video Production") })).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: /^Work in progress/ })).toHaveAttribute("href", "/c/acme/teams/video-production/work");
  });

  it("counts the open tasks beside Tasks", async () => {
    renderSidebar("/c/acme/teams/video-production/board");
    const row = await within(nav()).findByRole("link", { name: /^Tasks/ });
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row.textContent).toMatch(/^Tasks\d*/);
  });

  it("marks the function row on the function's plan page", async () => {
    renderSidebar("/c/acme/f/example-channel/plan");
    expect(await within(nav()).findByRole("link", { name: "Example channel" })).toHaveAttribute("aria-current", "page");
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
    expect(within(nav()).getByRole("link", { name: "Example channel" })).toHaveAttribute("href", "/c/acme/f/example-channel");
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
    expect(await within(nav()).findByRole("link", { name: "Example channel" })).toBeInTheDocument();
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
    const row = await within(nav()).findByRole("link", { name: /Example channel/ });
    expect(row).toHaveTextContent("paused");
    expect(row).toHaveAccessibleName(/^Example channel\s*, paused$/);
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
    expect(await within(nav()).findByRole("link", { name: "Shorts" })).toHaveAttribute("href", "/c/acme/f/example-channel");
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

  it("is the icon rail inside a team too: the row of the page is marked", async () => {
    window.localStorage.setItem("flywheel-sidebar", "collapsed");
    renderSidebar("/c/acme/teams/video-production/settings");
    expect(await within(nav()).findByRole("link", { name: "Team settings" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: "Team settings" }).className).toContain("bg-accent");
  });
});

describe("Sidebar, the team's agents", () => {
  const many = Array.from({ length: 7 }, (_, index) =>
    agent({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4a7${index}`, name: `Agent ${index + 1}`, slug: `agent-${index + 1}` }),
  );

  it("shows five agents and an All agents link when the team has more", async () => {
    mockFetch(routes({ agents: many, teams: [team({ agentIds: many.map((entry) => entry.id) })], groups: [] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    await within(nav()).findByRole("link", { name: /^Agent 1,/ });
    expect(within(nav()).getAllByRole("link", { name: /^Agent \d,/ })).toHaveLength(5);
    // The count is the team's, so the link opens the team's own list.
    expect(within(nav()).getByRole("link", { name: /^All agents\s*, 7 items$/ })).toHaveAttribute("href", "/c/acme/teams/video-production/agents");
  });

  it("keeps an agent past the fifth on the rail while it needs the person", async () => {
    const helpless = { ...many[6]!, runtime: { ...many[6]!.runtime, lastError: "The harness exited." } };
    mockFetch(routes({ agents: [...many.slice(0, 6), helpless], teams: [team({ agentIds: many.map((entry) => entry.id) })], groups: [] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findByRole("link", { name: "Agent 7, needs help" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: /^Agent 6,/ })).toBeNull();
  });

  it("shows no All agents link for five agents or fewer", async () => {
    mockFetch(routes({ agents: many.slice(0, 5), teams: [team({ agentIds: many.slice(0, 5).map((entry) => entry.id) })], groups: [] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await within(nav()).findAllByRole("link", { name: /^Agent \d,/ })).toHaveLength(5);
    expect(within(nav()).queryByRole("link", { name: /All agents/ })).toBeNull();
  });

  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  const member = (overrides: Parameters<typeof agent>[0], pathname = "/c/acme/teams/video-production", live: MockRoute["body"] = { items: [] }) => {
    mockFetch(routes({ agents: [agent(overrides)] }, live));
    globalThis.__hosTestPathname = pathname;
    return renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
  };

  it("marks an agent with a running run as working", async () => {
    member({}, undefined, { items: [liveRunItem({ agent: { id: ids.cmo, name: "Casey Morgan", slug: "cmo" } })] });
    const row = await within(nav()).findByRole("link", { name: /^Casey Morgan, working/ });
    // The character reads the same running signal as the word.
    expect(within(row).getByRole("img", { name: "Casey Morgan, working" })).toBeInTheDocument();
    expect(row).toHaveTextContent("working");
  });

  it("marks every other active agent as idle", async () => {
    member({});
    const row = await within(nav()).findByRole("link", { name: /^Casey Morgan, idle/ });
    // The word carries the state. The character is a second signal.
    expect(within(row).getByRole("img", { name: "Casey Morgan, idle" })).toBeInTheDocument();
    expect(row).toHaveTextContent("idle");
  });

  it("says paused for a paused agent", async () => {
    member({ status: "paused", pauseReason: "manual" });
    expect(await within(nav()).findByRole("link", { name: /Casey Morgan/ })).toHaveTextContent("paused");
  });

  it("says needs help for an agent that stopped on an error", async () => {
    member({ runtime: { pausedAt: null, lastError: "The harness exited.", blockedReason: null, lastRunAt: null, nextCheckInAt: null, runningRuns: 0 } } as Parameters<typeof agent>[0]);
    const row = await within(nav()).findByRole("link", { name: /Casey Morgan/ });
    expect(row).toHaveTextContent("needs help");
    expect(within(row).getByText("needs help")).toHaveClass("text-warning-text");
    // The agent has no running run, so its character sleeps.
    expect(within(row).getByRole("img", { name: "Casey Morgan, idle" })).toBeInTheDocument();
  });

  it("says approval in the warning colour for an agent that waits for approval", async () => {
    member({ status: "pending_approval" });
    const row = await within(nav()).findByRole("link", { name: /Casey Morgan/ });
    expect(within(row).getByText("approval")).toHaveClass("text-warning-text");
  });

  it("shows agent activity without repeating its inbox action count", async () => {
    mockFetch(routes({ agents: [agent()], groups: [waitingGroup({ questions: [waitingQuestion(), waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b72" })] })] }));
    globalThis.__hosTestPathname = "/c/acme/teams/video-production";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const row = await within(nav()).findByRole("link", { name: "Casey Morgan, idle" });
    expect(within(row).queryByText("2")).toBeNull();
  });

  it("leaves a retired agent out", async () => {
    member({ status: "retired" });
    await within(nav()).findByRole("link", { name: "Team settings" });
    expect(within(nav()).queryByRole("link", { name: /Casey Morgan/ })).toBeNull();
  });

  it("marks the agent's row on its pages, which stay inside the team", async () => {
    member({}, `/c/acme/teams/video-production/agents/${ids.cmo}/overview`);
    expect(await within(nav()).findByRole("link", { name: /^Casey Morgan, idle/ })).toHaveAttribute("aria-current", "page");
  });
});
