import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, me, session } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { rememberRecentTask, resetRecentTasksCache } from "@/lib/recent-tasks";
import { usePaletteOpen } from "@/lib/palette-store";
import { businessFunction, oneOfEach, routine, sreFunction, team, teamRoutes, withTrait } from "@/components/teams/test-fixtures";
import { ShellProvider } from "./shell-context";
import { Sidebar } from "./sidebar";

function PaletteState() {
  return <output data-testid="palette-open">{String(usePaletteOpen())}</output>;
}

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/companies"), body: { items: [company()] } },
  { path: api("/me"), body: me() },
  { path: api("/auth/session"), body: session() },
  { path: api(`/companies/${company().id}/plugins`), body: { items: [] } },
  ...teamRoutes(extra),
];

describe("Sidebar", () => {
  beforeEach(() => {
    resetRecentTasksCache();
    window.localStorage.clear();
  });

  it("draws the rail the spec draws: Home, Waiting on you, the teams with their functions, then the company", async () => {
    mockFetch(routes());
    globalThis.__hosTestPathname = "/c/acme/connectors";
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(await screen.findByText("Acme Video")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: "Video Production" })).toBeInTheDocument();
    const links = within(nav).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual([
      "/c/acme/overview",
      "/c/acme/waiting",
      "/c/acme/teams/video-production",
      "/c/acme/teams/video-production",
      "/c/acme/teams/video-production/waiting",
      "/c/acme/teams/video-production/board",
      "/c/acme/teams/video-production/published",
      "/c/acme/routines",
      "/c/acme/f/generated-genius-ai",
      // The last row of the teams block, which the UX spec's rail draws as "Add a team". It opens the catalog,
      // because picking a solution is what makes a team.
      "/catalog/acme",
      "/c/acme/agents",
      "/c/acme/connectors",
      "/c/acme/audit",
      "/c/acme/settings",
    ]);
    expect(within(nav).getByText("Teams")).toBeInTheDocument();
    expect(within(nav).getByText("Business functions")).toBeInTheDocument();
    expect(within(nav).getByText("Organization")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Connectors" })).toHaveAttribute("aria-current", "page");
    // The rows the rail used to carry are reached from the palette and from inside pages.
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
    for (const gone of ["Inbox", "Tasks", "Projects", "Skills", "Browser"]) expect(within(nav).queryByRole("link", { name: gone })).toBeNull();
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });

  it("counts what the person owes beside Waiting on you, and beside the team's Waiting on you", async () => {
    mockFetch(routes());
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    // The team's row draws once the teams load, after the organization's row.
    const [organization, team] = await waitFor(() => {
      const rows = within(nav).getAllByRole("link", { name: /Waiting on you/ });
      expect(rows).toHaveLength(2);
      return rows;
    });
    expect(organization).toHaveAttribute("href", "/c/acme/waiting");
    expect(await within(organization!).findByText("1")).toBeInTheDocument();
    expect(team).toHaveAttribute("href", "/c/acme/teams/video-production/waiting");
    expect(team).toHaveTextContent("1");
    expect(within(nav).queryByRole("link", { name: /Needs you|Waiting on a person/ })).toBeNull();
  });

  it("counts the team's late routines beside Routines", async () => {
    mockFetch(routes({ routines: [routine({ late: true, lateSince: "2026-10-30T03:02:16.000Z" }), routine({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fc9", name: "Studio reading" })] }));
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    const row = await within(nav).findByRole("link", { name: /Routines/ });
    expect(row).toHaveAttribute("href", "/c/acme/routines");
    expect(await within(row).findByText("1")).toBeInTheDocument();
  });

  /** The rail, the team tile, the board chip and the overview all say 2 for this queue. */
  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", async () => {
    mockFetch(routes(oneOfEach()));
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    // The team's row draws once the teams load, after the organization's row.
    const [organization, team] = await waitFor(() => {
      const rows = within(nav).getAllByRole("link", { name: /Waiting on you/ });
      expect(rows).toHaveLength(2);
      return rows;
    });
    expect(await within(organization!).findByText("2")).toBeInTheDocument();
    expect(team).toHaveTextContent("2");
  });

  /** Spec section 3: a function that was never going to fill a gallery gets no row for one. */
  it("drops Published work when no function in the team declares a deliverable type", async () => {
    mockFetch([...routes().filter((route) => route.path !== api(`/companies/${company().id}/business-functions`)), { path: api(`/companies/${company().id}/business-functions`), body: { items: [sreFunction()] } }]);
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: "Keep the site up" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Published work" })).toBeNull();
  });

  /**
   * Task 2.3: the rail hides a page the traits say is absent.
   *
   * The function still declares a short video type, so only `reviewableOutput` can take the row away. The
   * function beside it answers the same question yes and keeps its row.
   */
  it("drops Published work when the function reviews no output", async () => {
    const reviewsNothing = withTrait(businessFunction(), "reviewableOutput", false);
    mockFetch([
      ...routes().filter((route) => route.path !== api(`/companies/${company().id}/business-functions`)),
      { path: api(`/companies/${company().id}/business-functions`), body: { items: [reviewsNothing] } },
    ]);
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: /Generated Genius AI/ })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /Published work/ })).toBeNull();
    // The type still leaves the company, so the trait is the only reason the row is gone.
    expect(reviewsNothing.deliverableTypes.some((type) => type.isDeliverable)).toBe(true);
  });

  it("keeps Published work for a function that reviews its output", async () => {
    mockFetch(routes());
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: /Published work/ })).toHaveAttribute("href", "/c/acme/teams/video-production/published");
  });

  it("marks a paused function in the rail", async () => {
    mockFetch([
      ...routes().filter((route) => route.path !== api(`/companies/${company().id}/business-functions`)),
      { path: api(`/companies/${company().id}/business-functions`), body: { items: [businessFunction({ status: "paused" })] } },
    ]);
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: /Generated Genius AI/ })).toHaveTextContent("paused");
  });

  /** D14: "Video Production" over "Video Production Shorts" read the team's name twice. The row keeps the rest. */
  it("drops the team's words from a function named after it, and keeps the team's full name in its title", async () => {
    mockFetch([
      ...routes().filter((route) => route.path !== api(`/companies/${company().id}/business-functions`)),
      { path: api(`/companies/${company().id}/business-functions`), body: { items: [businessFunction({ name: "Video Production Shorts" }), sreFunction()] } },
    ]);
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: "Shorts" })).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
    expect(within(nav).queryByRole("link", { name: "Video Production Shorts" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Keep the site up" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Video Production" })).toHaveAttribute("title", "Video Production");
  });

  /** The team's words end at a space. Team "Video" over "Videos weekly" once rendered "s weekly". */
  it("drops only a whole word of the team's name from a function row", async () => {
    mockFetch([
      ...routes().filter((route) => !route.path.toString().includes("/teams") && !route.path.toString().includes("/business-functions")),
      ...teamRoutes({ teams: [team({ name: "Video" })], functions: [businessFunction({ name: "Videos weekly" })] }).filter(
        (route) => route.path.toString().includes("/teams") || route.path.toString().includes("/business-functions"),
      ),
    ]);
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(await within(nav).findByRole("link", { name: "Videos weekly" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "s weekly" })).toBeNull();
  });

  it("opens the palette from Search and the task dialog from New task", async () => {
    mockFetch([...routes(), { path: api(`/companies/${company().id}/agents`), body: { items: [] } }, { path: api(`/companies/${company().id}/projects`), body: { items: [] } }]);
    const user = userEvent.setup();
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
        <PaletteState />
      </ShellProvider>,
      { company: company() },
    );
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByTestId("palette-open")).toHaveTextContent("true");
    await user.click(screen.getByRole("button", { name: "New task" }));
    expect(await screen.findByRole("dialog", { name: "New task" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "What needs doing" })).toBeInTheDocument();
  });

  it("lists the viewer's recent tasks, newest first", () => {
    mockFetch(routes());
    rememberRecentTask(company().id, { identifier: "ACME-1", title: "Write the script" });
    rememberRecentTask(company().id, { identifier: "ACME-2", title: "Cut the trailer" });
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const recents = within(screen.getByTestId("recent-tasks")).getAllByRole("link");
    expect(recents.map((link) => link.getAttribute("href"))).toEqual(["/c/acme/tasks/ACME-2", "/c/acme/tasks/ACME-1"]);
    expect(recents[0]).toHaveTextContent("Cut the trailer");
  });

  it("is the icon rail below md and when collapsed, every section still named by its title", () => {
    mockFetch(routes());
    window.localStorage.setItem("hos-sidebar", "collapsed");
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    expect(screen.getByRole("link", { name: "Connectors" })).toHaveAttribute("title", "Connectors");
    expect(screen.getByRole("navigation", { name: "Navigation" }).parentElement).toHaveClass("w-14");
  });
});
